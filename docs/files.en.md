# File transfer

[简体中文](files.md) · **English**

Open **File transfer** in the workstation to upload and download files in the node's `transfer` directory under `WORKSPACE_DIR`. Administrators and temporary users share this directory. Put only files intended for sharing here. The browser cannot request arbitrary workspace paths.

## Uploads, downloads and name conflicts

1. Select a local file or drag it into the transfer window. Upload one file at a time, up to 50 MiB. Folders and queued uploads are unsupported.
2. When a name already exists, the default is **Cancel**. Choose **Upload with a new name** to keep both files, or explicitly confirm **Replace file**. Neither Enter nor Escape confirms replacement.
3. Replacement checks the original version. If another program modified or removed the file, the operation leaves the current contents alone. Refresh the list and choose again.
4. Select a file in the current list to download it. With a ready WebRTC file channel and browser support for streaming to disk, existing files over 50 MiB and up to 1 GiB can download directly. The workstation shows progress and the browser saves the file. Choose **HTTPS download** if direct streaming is unavailable or the file exceeds 1 GiB. A stale listing is rejected. If the source changes during a download, the transfer stops. Check the browser's download list for an incomplete file.
5. After a disconnect or **Outcome unknown**, refresh the list and check what actually happened before retrying manually.

HTTP 200 is only part of upload confirmation. A valid completion message must include the name actually saved. A name conflict, version change or quota rejection ends this transfer without taking down the workstation or the service connection.

A refresh skips files that a task has just removed or moved. If the service cannot read a file's metadata, the list flags incomplete accounting and suspends temporary uploads until the quota can be checked.

The browser reads the list in pages over HTTPS or the direct service connection. It replaces the displayed list only after receiving the complete result. If any page fails, the previous list remains available. All pages belong to the same directory snapshot. Refresh manually if it expires after 30 seconds or is replaced by a newer read. Uploads and deletes always recheck the live directory, version and quota.

New upload names can contain up to 240 UTF-8 bytes and cannot include backslashes, control characters or path separators. Existing Linux filenames created by tasks can contain a literal backslash and up to 255 bytes. HTTPS downloads, WebRTC downloads and **Copy path** apply the same rules. Rename files with control characters or invalid encoding on the host before using those actions.

## Delete as an administrator

Choose **Delete** in the list, check the filename and confirm. Cancel has the initial focus and Escape cancels. Deletion removes the shared file from the node and cannot be undone in the browser. Temporary users have no delete button, and the server rejects their delete requests.

Deletion checks the selected version. If the file changed, was replaced or disappeared, a conflict leaves the current file intact. Confirmation expires after two minutes. The browser waits up to ten seconds for the request and does not queue it. Other file transfers from that page pause during deletion. Success refreshes the list. If the connection drops or the success reply is incomplete, refresh manually before deciding whether to retry. A screen lock or another page taking control of the display does not revoke an administrator's shared-file permissions.

## Progress and cancellation

The transfer window handles one transfer at a time and shows bytes, percentage and average speed. Choose **Cancel transfer** to stop it. Closing the window keeps the transfer running. Reopen it to see current progress.

HTTPS upload progress counts bytes received by the node. WebRTC counts bytes acknowledged by the receiver. At 100%, wait for the save confirmation. A cancellation or disconnect can reach the node after it has committed the file. Check the list when the outcome is unknown. The browser neither retries the upload nor undoes a file already saved.

Downloads up to 50 MiB show received bytes. Canceling before completion prevents creation of a partial browser download. For larger files the browser writes to disk. Its downloads list shows progress and cancellation. The workstation never needs to hold the entire large file in page memory.

Canceling a WebRTC transfer closes that file channel and prepares a replacement. The control connection and desktop tasks continue. Start another transfer explicitly if needed.

HTTPS upload cancellation also covers the directory check before the request body is sent. The operation holds its slot until cleanup completes, within the original five-minute deadline.

An uncommitted upload goes into a hidden `.upload-` temporary file in the shared directory. The final name is committed only after complete receipt. A close, receive timeout or cancellation removes the partial file and preserves the old file on replacement. If a disconnect is not reported, cleanup can wait for the 60-second idle timeout or the panel's five-minute total deadline.

A process kill or power loss can leave partial files behind. On startup the file service scans the entire directory in batches of up to 4,096 entries, 250 ms apart. It waits for any other uploader to release the directory lock and removes only regular files matching the internal temporary naming format. It never follows symlinks. A committed file whose confirmation was lost is retained.

If an upload stalls, progress retains the last reported received-byte count. The UI identifies the five-minute deadline and an offline device. An HTTP 5xx or a non-JSON error from the entry leaves the outcome unknown. Enable the network debug log in **Connection status** before uploading to record the transport, total bytes, last reported bytes, duration, HTTP status and reason for stopping. Progress is sampled at most once every five seconds, plus the final byte count. Existing log bounds apply. Filenames, filesystem paths and contents are excluded. Received bytes alone do not confirm a save.

A local read error appears as `file_read_failed`. No raw error from the device's file provider is stored. Check the actual outcome before retrying.

A version or size conflict, HTTP 5xx, timeout or interrupted local HTTP read/write during WebRTC transfer retires only the file channel. If authorization is still valid, the browser waits for a fresh heartbeat on the original service connection before enabling a replacement. Independent RPCs keep waiting for their own replies. The transfer retains its explicit rejection or unknown outcome. Authentication or lock failures, malformed protocol messages and failed heartbeats can still close the service connection. No recovery path resends the file automatically.

HTTP 409 indicates an explicit rejection such as a busy file service or an existing name. New file services distinguish `file_busy` from `file_exists`. Both HTTPS and WebRTC logging show the reason and that this upload was not saved. There is no queue or automatic retry. Deployment verification uploads use the same upload lock, so schedule them around user transfers.

WebRTC upload logs include `windowChunks` (negotiated window), `chunkAckMs` and `chunkMaxAckMs` (mean and maximum application-level chunk acknowledgment time), `bufferWaitMs` (total send-buffer wait) and `fileReadMs` (total time reading the browser File). These are bounded, per-transfer aggregates. Acknowledgment time includes queueing, the network, receiver processing and the return path. The measurements can overlap and do not represent pure network RTT.

File data and service heartbeats share an SCTP connection. Valid file data or acknowledgments within the last six seconds count as evidence of life, so a heartbeat queued behind a healthy transfer cannot cause a false disconnect. Normal heartbeat detection resumes after six seconds without progress. The limit for a chunk acknowledgment or send-buffer wait is 15 seconds. Ordinary transfers allow five minutes, large downloads 30 minutes. A real disconnect or expired authorization ends the transfer.

The browser's `offline` event pauses new file actions and unsent confirmations. An already dispatched WebRTC upload or download may continue over a still-working LAN or VPN. Once the foreground page confirms that the current node is reachable again, you can start a new file operation manually. An actual channel close, chunk acknowledgment or read timeout, total deadline, loss of authorization or manual cancellation still ends it. Workstation-managed HTTPS transfers cancel on offline. The browser manages HTTPS downloads already handed to its download list.

## Pass a file to a terminal or AI

**Copy path** copies the full path on the node for server-side programs such as Codex. If clipboard access fails, the page displays the path as selectable text.

**Add to draft** appends the path to the current input assistant draft using POSIX single-quote escaping. Spaces, quotes and `$()` in the filename remain literal. Check the target and text, choose Paste, then press Enter separately. Adding a path sends no terminal input. If it would take the draft over 32 KiB, the original draft is preserved.

In desktop view, **Open directory on remote desktop** opens the deployment's fixed directory. Selecting it again focuses the existing file manager window and preserves its location. Opening remote windows and adding to an input draft require control. Temporary users and administrators who are locked or have lost control can still upload, download and copy shared paths under their file permissions. Terminal-only deployments omit the graphical directory button.

## Permissions and capacity

| Setting | Limit or behavior |
| --- | --- |
| Administrator who is locked or has lost display control | Retains access to shared file transfer. |
| Temporary account | Can upload and download in the shared directory. Cannot delete files or browse other workspace directories. |
| Temporary upload quota | Up to 1,000 files and 1 GiB for the whole shared directory, with one temporary upload at a time. |
| Global transfers | Four concurrent operations. Ordinary transfers get five minutes, large downloads up to 30 minutes. |
| List | Up to 1,000 metadata entries, with an explicit notice when the result is incomplete. |

If quota accounting is incomplete or the service lacks quota checks, temporary uploads are refused. An administrator can inspect the directory or upgrade the service. Administrator uploads do not use the temporary-user directory quota. Sign-out or loss of authorization cancels the corresponding transfers. The file service cleans up incomplete uploads.

## HTTPS and direct file transfers

The transfer window identifies the actual content path. HTTPS and the dedicated WebRTC file channel apply the same identity, directory, quota and conflict rules. Opening the window as an administrator also prepares the direct service connection on demand. HTTPS is available while the direct path is unready. A dispatched direct request is never resubmitted on another transport.

Lists use the fixed `files` service action. New clients advertise `pageItems: 1000`, or `X-Codex-File-Page-Items: 1000` for HTTPS. Pages contain up to 1,000 entries within a 192 KiB budget, below the 240 KiB RPC response limit. Older web clients receive up to 128 entries per page. New clients also accept old services' smaller pages. A node holds at most four in-memory snapshots, two per login, up to 4 MiB total and 2 MiB per snapshot. Snapshots expire after 30 seconds. Two can be created concurrently with no queue. The browser reads up to 32 pages or 1,000 entries, eight seconds per page and 20 seconds for the entire list including pre-upload confirmation checks. The legacy complete-list endpoint remains compatible. Node-side upload and delete checks bypass cached snapshots.

Network debugging records a single `file-list-ended` summary for each list read, with pages, entries, duration and reason. `page-timeout` and `list-timeout` distinguish a page timeout from the total deadline. No filename, directory, cursor or file contents are logged. Normal event, byte and age limits apply.

**This transfer** stays on the HTTPS or WebRTC path chosen at start. A direct connection that comes up during an HTTPS upload does not relabel or reroute it. When idle, **Available for next transfer** describes a future choice. The debug log records the actual choice in `file-start.route`.

For a direct download over 50 MiB, the browser prepares a streaming save channel before requesting the file. Data arrives over WebRTC and is passed to the browser's download system in fixed chunks with backpressure. The payload bypasses the HTTPS gateway, whole-file Blob buffering, offline cache and IndexedDB. Keep the page open. Canceling in either the workstation or browser, signing out, or losing the channel ends the download without automatic HTTPS fallback or replay. Check the downloads list for a temporary partial file. The original on the node is untouched. If save preparation fails you can explicitly choose **HTTPS download**. Older nodes without the large-file capability use HTTPS. Update the panel backend and UI assets, then save drafts and refresh. A static-only UI update cannot add the backend capability.

Workstation-managed downloads produce bounded `file-start / file-progress / file-ended` events with `direction: download`. End reasons distinguish rejection, timeout, failure to save in the browser and cancellation. Browser-managed HTTPS downloads emit `file-handoff`. Their progress and final result appear in the browser's download list. The log excludes names, versions, download tokens and contents.

The same file channel can download a [published forwarding helper](forward.en.md#downloads-and-first-use-on-a-mac), up to 32 MiB per artifact. A same-named file in the shared directory cannot substitute for it.

See [direct connections and relay](lan.en.md) for paths and ports and [access control](access.en.md) for accounts and screen lock.

## Upgrade an older deployment

Keep the file service and panel on compatible versions. Refreshing a page cannot load changes to Python or the backend. On older deployments the file helper may be a critical child of the task host. Killing it directly can bring down the host.

Transfer progress and cancellation need a panel update, including the service file channel and UI asset registry. `reload-ui` alone is insufficient. If the old backend cannot report HTTPS upload progress, the UI shows a wait without inventing a percentage.

Administrator deletion needs both the panel and the Python file service. A service that does not advertise the delete protocol disables the button and rejects the request. Startup cleanup in batches also runs in the Python service.

Opening the shared directory on the desktop needs an updated panel, manager, desktop actions service and Thunar. New deployments with `--install-deps` install it. On an existing node run `npm run native:doctor` and install the reported missing components. See [UI and service updates](ui-updates.en.md). Restarting actions closes its graphical windows while tmux tasks continue. You can reopen the terminal windows without restarting the whole desktop.

To preserve tasks, follow [migration to the standalone file service](ui-updates.en.md#file-services-and-older-task-hosts). Install and verify the new files service, then choose an unused `FILE_AGENT_PORT`. Leave the old helper running. Schedule task-host updates for a separate maintenance window.

## Protocol and resource limits

| Resource | Constraint |
| --- | --- |
| Request scope | A single regular file in the shared directory. Paths, URLs, device ports and commands are rejected. |
| Data channel | Reliable, ordered `codex-files` / `files-v1`. One file channel per peer and one active transfer per channel. |
| Transfer window | Up to 16,380 bytes per chunk. Negotiated window of 4, 8 or 16 chunks. New clients use 16, up to about 256 KiB each of unacknowledged or pending chunks. The send buffer is capped at 512 KiB. Acknowledgment follows writing or receiving the chunk. |
| Browser upload reads | Up to 256 KiB per File read, split into protocol chunks. One outstanding read, up to two read blocks during handoff to the sender. The full file is never read ahead. A late read after cancellation is discarded. |
| Metadata | Up to 4 KiB, with strictly increasing sequence numbers. A duplicate chunk, forged acknowledgment or window overrun closes the channel. |
| Errors | File errors distinguish `outcome: rejected / unknown`. Legacy responses infer rejection only for known statuses. `recoverable` means the file channel can be rebuilt. A busy 503 can preserve the service connection, without implying that a write was not executed or that file contents can be retried. |
| Upload confirmation | One pending File. Two minutes for confirmation and five minutes for the whole attempt. |
| Delete confirmation | One pending or in-flight delete. Two minutes to confirm, ten seconds for the browser request and eight seconds for the panel's upstream request. Shares the four global slots. |
| Automatic naming | Up to 100 candidate names, up to 240 bytes per name, preserving the extension where possible. |
| Directory scan | Up to 4,096 directory entries and 1,000 metadata results. `truncated` reports an incomplete result. |
| Browser download | Up to 50 MiB buffered before creating a Blob. At most two download URLs, revoked after 30 seconds, page exit or sign-out. |
| Large direct download | Up to 1 GiB and 30 minutes. One transfer and one reusable hidden save frame per page. The separate download worker handles up to two transfers, bound to the source page and a one-time 128-bit token. An unused save channel expires after ten seconds. Fifteen seconds without consumer progress ends it. |
| Cancellation and lifecycle | Up to 1.5 seconds to acknowledge save cancellation. An active save frame sends an empty wakeup every five seconds until completion, without extending idle or overall deadlines. |
| HTTP downloads | At most three of the four transfer slots, leaving one for upload or deletion. The 30-minute deadline applies only after the response confirms a size over 50 MiB. Otherwise five minutes. Sixty seconds without progress waiting for a response or sending its body aborts the request. |
| Streaming save buffer | One 256 KiB block each on the page and download worker. Sending credit is released after consumption. The separate WebRTC receive window stays at up to 16 chunks regardless of file size. No persistent file cache is added. |
| Download buffer | At most 800 blocks of 64 KiB. Small chunks are combined to bound per-packet memory overhead. |
| WebRTC send buffer | 512 KiB, including 4 KiB reserved for control messages. One buffer wait. Fifteen seconds without recovery ends the transfer without replay. |
| HTTPS upload progress | Attached only to the four active transfer slots and readable by the original login session. Removed at completion with no history table. The browser has one outstanding query at most, every 500 ms, with a 2.5-second timeout. |

See the [file transfer benchmark](file-performance.en.md) for isolated measurements and throughput troubleshooting.

`GET /api/files` advertises `uploadProtocol: 1` and returns a file `version`. The panel also advertises `fileProgressProtocol: 1`. An HTTPS upload may include a random 32-hex-digit `X-Codex-Transfer-Id`. The original session can query the read-only `/api/file-progress/<id>` for bytes received by the node.

For HTTPS downloads, use the HTTP status and `code` to identify invalid parameters (`400 invalid_file_name` and `400 invalid_file_version`) or a changed file version (`412 file_version_changed`). Refresh the directory before choosing a version again.

Services that support deletion advertise `deleteProtocol: 1`. The administrator sends `{name, version}` as JSON in a POST to `/api/files/delete` with session, Origin and CSRF checks. An existing direct service connection uses the fixed `file-delete` control action to reach the same API. The panel sends DELETE to the private file service with the exact `If-Match` version. Extra fields or a missing version return 400. A changed or missing file returns 412. An upload holding the lock returns 409. A successful response includes `ok: true` and the original filename. A sent request never retries on another channel.

Both upload transports use the same modes.

| Mode | HTTP condition | Result |
| --- | --- | --- |
| Create, `create` | `X-Codex-Upload-Mode: create` and `If-None-Match: *` | A name that appeared after the listing is preserved and returns 409. |
| Rename, `rename` | Upload mode `rename` | Creates a new file, charging the full temporary quota where applicable. |
| Replace, `replace` | Upload mode `replace` and `If-Match: "<version>"` | Requires the exact version. Changes or removal return 412. Quota credits only the original file's size. |

WebRTC sends the same mode and version in start metadata. The completion reply names the actual file. The browser accepts completion only after all chunks are acknowledged and the end marker has been sent, including for an empty file. Older services that do not advertise the protocol return 503. The browser checks capability before sending contents. An invalid success reply leaves the outcome unknown, without guessing the name or reverting to silent overwrite.

The service `ping` advertises `filesWindow`, the client requests `start.window`, and the service confirms `ready.window`. Without negotiation, the window stays at four chunks. It cannot change mid-transfer. On the node a bounded fair sender serves file and service control channels, giving priority to ACKs, heartbeats and service responses. Desktop and terminal viewers keep their own peers.

Direct uploads and downloads yield to the foreground desktop or terminal on the same page. The unified session uses up to eight recent heartbeats on its active path as a baseline and observes heartbeats, input acknowledgments and queued bytes. Two pressure signals at least 350 ms apart within four seconds reduce the sender limit. Continued congestion can reduce it to a quarter of the negotiated window, with a two-chunk minimum. After four quiet seconds one step recovers, and after eight the full window returns. Outstanding chunks drain in order. Receive credits, acknowledgment timing and deadlines stay unchanged. Each file starts fresh. HTTPS is unaffected.

Only when the server advertises `filesAckPressure: 1` in `ping` can the browser include optional `pressure` in download chunk ACKs. Values 1 and 2 request half and quarter limits respectively. A plain ACK restores the negotiated limit. Older servers keep receiving the original ACK format. No extra control messages are sent.

`filesDownloadVersion: 1` advertises version-checked WebRTC downloads. The browser passes the listed version in `start.version` or the HTTPS link's `version` parameter. The panel converts it to `If-Match` for the private file helper. Versioned downloads use HTTPS if WebRTC lacks this capability. A changed version or advertised size returns a recoverable 412. The helper holds the last block (up to 64 KiB) and rechecks the same opened file before sending it. Older clients can still request an unversioned download. Update both the panel and helper for full verification.

Cancellation uses `{type:"cancel", id}` and `{type:"cancelled", id}` for the current or just-completed transfer ID. The browser stops waiting immediately. The file channel allows up to 1.5 seconds for acknowledgment before closing. A committed file is not rolled back and the request is never replayed.

The file version incorporates inode, device, size and nanosecond modification and change times. It needs neither a content read nor a stored version table. API uploads and deletes share a lock and recheck before commit. Create and rename commit with atomic hard links. Replace uses an atomic replacement after verification. External shell writes do not participate in this lock.

The helper binds its loopback port before cleaning unfinished uploads. A second listener that fails to bind cannot clean the directory. Upload, delete and startup cleanup share a nonblocking kernel lock on the directory without creating a lock file. Once the desktop and standalone file helpers are both updated, even helpers on different ports allow only one API upload or delete. Busy returns 409. Process exit releases the lock. One background thread and scan cursor process up to 4,096 entries per batch, release the lock, then wait 250 ms. Scanning pauses for another uploader and resumes until the directory is exhausted or the service exits.

Temporary uploads also require `quotaProtocol: 1`. The panel attaches the internal quota marker. Under the single-upload lock the service checks the entire directory before and after receipt. A truncated listing is insufficient. Incomplete accounting refuses the upload without falling back to a legacy implementation. There is no persistent upload queue or new history file.

Helper downloads accept only the four platform identifiers and an optional fixed version through the authenticated download API. Arbitrary paths and URLs are rejected. Up to two helper downloads share the existing 32 MiB and five-minute limits and the browser Blob URL budget.

An offline event cancels pending confirmations and managed HTTPS requests. A dispatched WebRTC transfer follows the channel rules above. Sign-out or loss of authorization cancels the corresponding requests. Screen lock or display takeover leaves authorized file operations in place. Uploads read the File in chunks. Protocol violations, invalid authorization, a network failure or an uncertain outcome retire the affected connection without retransmission. An explicit file rejection can replace just its file channel and keep the control peer. The server waits up to three seconds for that channel to finish.

[Documentation](README.en.md) · [Deployment options](deployment.en.md) · [Operations](operations.en.md)
