import { LEGACY_TRANSFER_WINDOW, validTransferWindow } from './transfer-window.js';
export const FILE_CHUNK = 16380;
export const FILE_MAX = 50 * 1024 * 1024;
export const FILE_DOWNLOAD_MAX = 1024 * 1024 * 1024;
export const FILE_DOWNLOAD_TIMEOUT = 30 * 60 * 1000;
export const fileTimeoutCode = code => ['file_ack_timeout', 'file_buffer_timeout'].includes(code);
const BUFFER = 512 * 1024;
const DATA_BUFFER = BUFFER - 4096; // Keep one maximum control message available.
// Coalesce arbitrarily small network reads into at most 800 blocks (50 MiB).
export function createFileBuffer(size) {
  if (!Number.isSafeInteger(size) || size < 0 || size > FILE_MAX) throw Error('文件大小无效');
  const parts = []; let loaded = 0, block, used = 0;
  return {
    append(bytes) {
      if (!(bytes instanceof Uint8Array) || loaded + bytes.length > size) throw Error('文件大小已变化，请刷新列表');
      for (let offset = 0; offset < bytes.length;) {
        if (!block || used === block.length) { block = new Uint8Array(Math.min(65536, size - loaded)); parts.push(block); used = 0; }
        const length = Math.min(block.length - used, bytes.length - offset);
        block.set(bytes.subarray(offset, offset + length), used); offset += length; loaded += length; used += length;
      }
    },
    blob() { if (loaded !== size) throw Error('文件下载不完整，请手动重试'); return new Blob(parts, { type: 'application/octet-stream' }); },
  };
}
// One ordered stream in each direction, with a negotiated 4/8/16-chunk window.
// Sequence numbers last for the channel, so old chunks/ACKs cannot be replayed.
export function createFileWire(channel, { control, chunk, failed, timedOut, ackPressure, onAckPressure }, now = () => performance.now()) {
  let ended = false, stopping, sent = 0, acknowledged = 0, received = 0, queued = 0, chain = Promise.resolve(), window = LEGACY_TRANSFER_WINDOW, writable;
  let ackCount = 0, ackTotal = 0, maxAck = 0, bufferWait = 0;
  const pending = new Map();
  channel.binaryType = 'arraybuffer';
  const failure = message => Object.assign(Error(message || '文件直连已断开；请检查文件状态后手动重试'), { outcome: 'unknown' });
  function finishWritable(error) {
    if (!writable) return;
    const entry = writable; writable = undefined; clearTimeout(entry.timer); clearTimeout(entry.deadline);
    bufferWait = Math.min(2 ** 40, bufferWait + Math.max(0, now() - entry.started));
    error ? entry.reject(error) : entry.resolve();
  }
  function checkWritable() {
    if (!writable) return;
    clearTimeout(writable.timer);
    if (ended || stopping || channel.readyState !== 'open') { finishWritable(stopping || failure()); return; }
    if (channel.bufferedAmount + writable.length + 4 <= DATA_BUFFER) { finishWritable(); return; }
    // Native adapters may not expose bufferedamountlow; retain one bounded poll.
    writable.timer = setTimeout(checkWritable, 25);
  }
  channel.bufferedAmountLowThreshold = BUFFER / 2;
  channel.addEventListener('bufferedamountlow', checkWritable);
  function quiesce(reason = failure()) {
    stopping ||= reason;
    finishWritable(reason);
    for (const item of pending.values()) { clearTimeout(item.timer); item.reject(reason); } pending.clear();
  }
  function close(reason = failure()) {
    if (ended) return; ended = true;
    quiesce(reason);
    channel.removeEventListener?.('bufferedamountlow', checkWritable);
    channel.close(); failed(reason);
  }
  function timeout(message, code) {
    if (ended || stopping) return;
    const reason = Object.assign(failure(message), { code });
    quiesce(reason);
    // Keep control records and the ordered tail alive for the owner's bounded
    // cancel/error handshake. Only that file channel is then retired.
    try { timedOut ? timedOut(reason) : close(reason); } catch (err) { close(err); }
  }
  function send(value) {
    const text = JSON.stringify(value);
    const size = new TextEncoder().encode(text).length;
    if (ended || channel.readyState !== 'open' || size > 4096 || channel.bufferedAmount + size > BUFFER) throw failure();
    channel.send(text);
  }
  channel.addEventListener('message', event => {
    if (ended) return;
    try {
      if (typeof event.data === 'string') {
        if (event.data.length > 4096 || new TextEncoder().encode(event.data).length > 4096) throw failure('文件消息过大');
        const value = JSON.parse(event.data);
        if (!value || typeof value !== 'object' || Array.isArray(value)) throw failure('文件消息格式无效');
        if (value.type === 'ack') {
          const fields = Object.keys(value).sort().join(',');
          const hint = fields === 'pressure,seq,type' && onAckPressure && (value.pressure === 1 || value.pressure === 2);
          if ((!hint && fields !== 'seq,type') || value.seq !== acknowledged + 1 || value.seq > sent) throw failure('文件确认序号无效');
          acknowledged = value.seq;
          if (stopping) return;
          // Only a validated, in-order ACK can lower the next send limit.
          // The first ordinary ACK restores the negotiated cap.
          onAckPressure?.(hint ? value.pressure : 0);
          const item = pending.get(value.seq); pending.delete(value.seq); clearTimeout(item.timer);
          const elapsed = Math.max(0, now() - item.started); ackCount++; ackTotal = Math.min(2 ** 40, ackTotal + elapsed); maxAck = Math.max(maxAck, elapsed); item.resolve();
        } else Promise.resolve(control(value)).catch(close);
        return;
      }
      const bytes = event.data instanceof ArrayBuffer ? new Uint8Array(event.data) : ArrayBuffer.isView(event.data) ? new Uint8Array(event.data.buffer,event.data.byteOffset,event.data.byteLength) : null;
      if (!bytes || bytes.length < 5 || bytes.length > FILE_CHUNK + 4 || queued >= window) throw failure('文件分块大小或窗口无效');
      const seq = new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength).getUint32(0);
      if (seq !== received + 1 || seq > 2147483647) throw failure('文件分块序号无效'); received = seq; queued++;
      chain = chain.then(async () => {
        // ACK grants the sender a fresh slot. Release it before publishing
        // that credit, including when the peer can replenish immediately.
        try { if (!ended) await chunk(bytes.subarray(4)); } finally { queued--; }
        if (!ended) {
          const pressure = ackPressure?.();
          send({ type: 'ack', seq, ...(pressure === 1 || pressure === 2 ? { pressure } : {}) });
        }
      }).catch(close);
    } catch (err) { close(err); }
  });
  channel.addEventListener('close', () => close()); channel.addEventListener('error', () => close());
  return { close, send, quiesce, get ready() { return !ended && !stopping && channel.readyState === 'open'; }, get window() { return window; },
    get metrics() { return { windowChunks: window, chunkAckMs: ackCount ? Math.round(ackTotal / ackCount) : 0, chunkMaxAckMs: Math.round(maxAck), bufferWaitMs: Math.round(bufferWait) }; },
    resetMetrics() { if (pending.size || writable) throw failure('文件测量仍在进行'); ackCount = ackTotal = maxAck = bufferWait = 0; },
    setWindow(value) {
      if (!validTransferWindow(value) || ended || value !== window && (pending.size || queued)) throw failure('文件窗口协商无效');
      window = value;
    },
    waitWritable(length) {
      if (ended || stopping || channel.readyState !== 'open' || writable || !Number.isInteger(length) || length <= 0 || length > FILE_CHUNK) return Promise.reject(stopping || failure('文件发送窗口暂不可用'));
      if (channel.bufferedAmount + length + 4 <= DATA_BUFFER) return Promise.resolve();
      return new Promise((resolve, reject) => {
        writable = { length, resolve, reject, started: now(), deadline: setTimeout(() => timeout('文件发送缓冲等待超时', 'file_buffer_timeout'), 15000) };
        checkWritable();
      });
    },
    data(bytes) {
      if (ended || stopping || channel.readyState !== 'open' || !bytes.length || bytes.length > FILE_CHUNK || pending.size >= window || sent >= 2147483647 || channel.bufferedAmount + bytes.length + 4 > DATA_BUFFER) return Promise.reject(stopping || failure('文件发送窗口暂不可用'));
      const seq=++sent, frame=new Uint8Array(bytes.length+4);new DataView(frame.buffer).setUint32(0,seq);frame.set(bytes,4);
      return new Promise((resolve,reject)=>{
        pending.set(seq,{resolve,reject,started:now(),timer:setTimeout(()=>timeout('文件分块确认超时', 'file_ack_timeout'),15000)});
        try{channel.send(frame);}catch(err){close(err);}
      });
    },
  };
}
export async function sendFileChunks(source, wire, valid = () => true, progress, pressure = () => 0) {
  const pending=[];
  const limit = () => {
    const window = wire.window || LEGACY_TRANSFER_WINDOW;
    const level = pressure();
    return level === 2 ? Math.max(2, window / 4) : level === 1 ? window / 2 : window;
  };
  for await(const bytes of source) for(let offset=0;offset<bytes.length;offset+=FILE_CHUNK){
    if(!valid())throw Error('文件传输已取消');
    const part=bytes.subarray(offset,offset+FILE_CHUNK);
    // A shrinking cap can leave several valid chunks in flight. Let them
    // drain in order and re-evaluate after each ACK, including during recovery.
    do {
      while (pending.length >= limit()) {
        await pending.shift();
        if (!valid()) throw Error('文件传输已取消');
      }
      if(wire.waitWritable)await wire.waitWritable(part.length);
      if(!valid())throw Error('文件传输已取消');
    } while (pending.length >= limit());
    const result=wire.data(part);
    const sent=progress?result.then(()=>{if(valid())progress(part.length);}):result;void sent.catch(()=>{});pending.push(sent);
  }
  await Promise.all(pending);
}
