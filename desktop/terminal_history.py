"""Bounded, read-only snapshots of tmux scrollback."""
import collections
import os
import select
import subprocess
import time

HISTORY_BYTES = 1024 * 1024
HISTORY_ROWS = 10000
HISTORY_SCAN_BYTES = 32 * 1024 * 1024


def history_snapshot(socket, pane, styled=False, limit=HISTORY_BYTES, joined=False):
    """Read only a fixed pane, retaining a bounded tail without a disk log."""
    alternate = subprocess.run(['tmux', '-S', socket, 'display-message', '-p', '-t', pane, '#{alternate_on}'],
                               stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=1).stdout.strip() == b'1'
    child = subprocess.Popen(['tmux', '-S', socket, 'capture-pane', '-p', '-t', pane, '-S', '-' + str(HISTORY_ROWS)] + (['-e'] if styled else []) + (['-J'] if joined else []),
                             stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
    chunks = collections.deque()
    retained = 0
    total = 0
    deadline = time.monotonic() + 1
    try:
        os.set_blocking(child.stdout.fileno(), False)
        while True:
            if time.monotonic() >= deadline:
                raise ValueError('history deadline')
            if not select.select([child.stdout], [], [], 0.05)[0]:
                continue
            chunk = os.read(child.stdout.fileno(), 8192)
            if not chunk:
                break
            total += len(chunk)
            if total > HISTORY_SCAN_BYTES:
                raise ValueError('history scan limit')
            chunks.append(chunk)
            retained += len(chunk)
            while chunks and retained - len(chunks[0]) >= limit:
                retained -= len(chunks.popleft())
        if child.wait(timeout=0.5) != 0:
            raise ValueError('history unavailable')
        tail = b''.join(chunks)[-limit:]
        # tmux starts each captured row with its own attributes. Drop a partial
        # leading row when clipping styled output, so neither UTF-8 nor SGR
        # sequences start halfway through and the first complete row is faithful.
        if styled and total > limit:
            boundary = tail.find(b'\n')
            if 0 <= boundary < len(tail) - 1:
                tail = tail[boundary + 1:]
        return tail.decode('utf8', errors='ignore').encode('utf8'), alternate, total > limit
    finally:
        child.stdout.close()
        if child.poll() is None:
            child.kill()
            child.wait(timeout=0.5)
