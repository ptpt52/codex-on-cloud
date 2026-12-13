import test from 'node:test';
import assert from 'node:assert/strict';
import { createFileWire,sendFileChunks,FILE_CHUNK } from '../panel/public/file-wire.js';
import { createFileClient } from '../panel/public/file-client.js';
class Wire extends EventTarget{readyState='open';bufferedAmount=0;send(data){queueMicrotask(()=>{if(this.peer.readyState==='open')this.peer.dispatchEvent(new MessageEvent('message',{data:typeof data==='string'?data:data.slice().buffer}));});}close(){if(this.readyState==='closed')return;this.readyState='closed';this.dispatchEvent(new Event('close'));}}
for (const buffer of [false, true]) test(`file ${buffer ? 'buffer' : 'ACK'} timeout quiesces data while preserving bounded control and validating late ACKs`, async t => {
 t.mock.timers.enable({ apis: ['setTimeout'] });
 const channel = new Wire(), controls = [], failures = [], timeouts = [];
 channel.send = data => { if (typeof data === 'string') controls.push(JSON.parse(data)); };
 const wire = createFileWire(channel, { control() {}, chunk() {}, failed: err => failures.push(err), timedOut: err => timeouts.push(err) });
 const send = value => channel.dispatchEvent(new MessageEvent('message', { data: JSON.stringify(value) }));
 const first = wire.data(new Uint8Array(1)); void first.catch(() => {});
 if (buffer) send({ type: 'ack', seq: 1 });
 channel.bufferedAmount = buffer ? 510 * 1024 : 0;
 const pending = buffer ? wire.waitWritable(FILE_CHUNK) : first; void pending.catch(() => {});
 t.mock.timers.tick(15000);
 const code = buffer ? 'file_buffer_timeout' : 'file_ack_timeout';
 await assert.rejects(pending, { code, outcome: 'unknown' });
 assert.equal(timeouts.length, 1); assert.equal(failures.length, 0); assert.equal(channel.readyState, 'open'); assert.equal(wire.ready, false);
 await assert.rejects(wire.data(new Uint8Array(1)), { code });
 channel.bufferedAmount = 0; wire.send({ type: 'cancel', id: 1 }); assert.equal(controls.at(-1).type, 'cancel');
 if (!buffer) { send({ type: 'ack', seq: 1 }); assert.equal(failures.length, 0); }
 send({ type: 'ack', seq: 1 }); assert.equal(failures.length, 1, 'replayed ACK remains a protocol failure during retirement');
 t.mock.timers.tick(300000); assert.equal(timeouts.length, 1);
});
test('file metrics separate chunk acknowledgement latency and buffer waits without changing credits or retaining prior transfers', async () => {
 const a=new Wire(),b=new Wire();a.peer=b;b.peer=a;let now=10;
 const wire=createFileWire(a,{control(){},chunk(){},failed(){}},()=>now);
 try{
  const pending=wire.data(new Uint8Array(1));assert.throws(()=>wire.resetMetrics(),/测量/);
  now=75;b.send(JSON.stringify({type:'ack',seq:1}));await pending;
  assert.deepEqual(wire.metrics,{windowChunks:4,chunkAckMs:65,chunkMaxAckMs:65,bufferWaitMs:0});
  a.bufferedAmount=512*1024;now=100;const waiting=wire.waitWritable(1);
  now=150;a.bufferedAmount=0;a.dispatchEvent(new Event('bufferedamountlow'));await waiting;
  assert.equal(wire.metrics.bufferWaitMs,50);wire.resetMetrics();
  assert.deepEqual(wire.metrics,{windowChunks:4,chunkAckMs:0,chunkMaxAckMs:0,bufferWaitMs:0});
 }finally{wire.close();}
});
test('file activity proves liveness for six seconds, renews only on valid progress and stops after completion', async t => {
 let now=100;t.mock.method(performance,'now',()=>now);
 const channel=Object.assign(new EventTarget(),{readyState:'open',bufferedAmount:0,send(){},close(){if(this.readyState==='closed')return;this.readyState='closed';this.dispatchEvent(new Event('close'));}});
 const client=createFileClient(channel),send=value=>channel.dispatchEvent(new MessageEvent('message',{data:typeof value==='string'?value:JSON.stringify(value)}));
 const pending=client.download('test',1);void pending.catch(()=>{});
 try{
  assert.equal(client.progressing,false);send({type:'ready',id:1,size:1});assert.equal(client.progressing,true);
  now=6099;assert.equal(client.progressing,true);now=6100;assert.equal(client.progressing,false);
  const bytes=new Uint8Array(5);new DataView(bytes.buffer).setUint32(0,1);bytes[4]=7;
  now=6200;channel.dispatchEvent(new MessageEvent('message',{data:bytes.buffer}));await new Promise(resolve=>setImmediate(resolve));assert.equal(client.progressing,true);
  send({type:'done',id:1,size:1});const blob=await pending;assert.deepEqual([...new Uint8Array(await blob.arrayBuffer())],[7]);assert.equal(client.progressing,false);
 }finally{client.close();}
});
test('each file ACK releases receive credit before an immediate peer replenishes the full window', async () => {
  const channel = new Wire(), acknowledgements = [], failures = [];
  let sent = 0, chunks = 0;
  const deliver = () => {
    const bytes = new Uint8Array(5); new DataView(bytes.buffer).setUint32(0, ++sent);
    channel.dispatchEvent(new MessageEvent('message', { data: bytes.buffer }));
  };
  channel.send = data => {
    const ack = JSON.parse(data); acknowledgements.push(ack.seq);
    if (sent < 64) deliver();
  };
  const receiver = createFileWire(channel, { control() {}, chunk() { chunks++; }, failed(reason) { failures.push(reason.message); } });
  receiver.setWindow(16);
  try {
    for (let i = 0; i < 16; i++) deliver();
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(failures, []); assert.equal(receiver.ready, true); assert.equal(chunks, 64);
    assert.deepEqual(acknowledgements, Array.from({ length: 64 }, (_, i) => i + 1));
  } finally { receiver.close(); }
});
test('file streaming waits for native buffers after application ACKs without exceeding its byte bound', async () => {
  const a = new Wire(), b = new Wire(); a.peer = b; b.peer = a;
  let peak = 0, drains = 0, received = 0, sent = 0;
  const original = a.send.bind(a);
  a.send = data => { if (typeof data !== 'string') { a.bufferedAmount += data.length; peak = Math.max(peak, a.bufferedAmount); sent++; } original(data); };
  const sender = createFileWire(a, { control() {}, chunk() {}, failed() {} });
  const receiver = createFileWire(b, { control() {}, chunk(bytes) { received += bytes.length; }, failed() {} });
  sender.setWindow(16); receiver.setWindow(16);
  const timer = setInterval(() => { if (a.bufferedAmount > 256 * 1024) { a.bufferedAmount = 0; drains++; a.dispatchEvent(new Event('bufferedamountlow')); } }, 5);
  try {
    const size = 1024 * 1024;
    await sendFileChunks((async function* () { yield new Uint8Array(size); })(), sender);
    assert.equal(received, size); assert.equal(sent, Math.ceil(size / FILE_CHUNK));
    assert.ok(drains > 0); assert.ok(peak <= 512 * 1024 - 4096);
    sender.send({ type: 'end', id: 1 });
  } finally { clearInterval(timer); sender.close(); receiver.close(); }
});
test('closing or revoking a transfer during native buffer wait sends no file bytes', async () => {
  for (const disconnect of [true, false]) {
    const a = new Wire(), b = new Wire(); a.peer = b; b.peer = a; a.bufferedAmount = 512 * 1024;
    let received = 0, valid = true;
    const sender = createFileWire(a, { control() {}, chunk() {}, failed() {} });
    const receiver = createFileWire(b, { control() {}, chunk(bytes) { received += bytes.length; }, failed() {} });
    const pending = sendFileChunks((async function* () { yield new Uint8Array(123); })(), sender, () => valid);
    try {
      await new Promise(resolve => setImmediate(resolve));
      valid = false;
      if (disconnect) sender.close(); else { a.bufferedAmount = 0; a.dispatchEvent(new Event('bufferedamountlow')); }
      await assert.rejects(pending); assert.equal(received, 0);
    } finally { sender.close(); receiver.close(); }
  }
});
test('upload byte progress advances only after the receiver acknowledges its chunks', async () => {
  const a = new Wire(), b = new Wire(); a.peer = b; b.peer = a; let release, entered;
  const hold = new Promise(resolve => { release = resolve; }), received = new Promise(resolve => { entered = resolve; }), progress = [];
  const sender = createFileWire(a, { control() {}, chunk() {}, failed() {} });
  const receiver = createFileWire(b, { control() {}, async chunk() { entered(); await hold; }, failed() {} });
  const source = async function* () { yield new Uint8Array(123); };
  const pending = sendFileChunks(source(), sender, () => true, bytes => progress.push(bytes));
  try { await received; assert.deepEqual(progress, []); release(); await pending; assert.deepEqual(progress, [123]); }
  finally { release(); sender.close(); receiver.close(); }
});
test('file wire limits in-flight chunks and rejects forged ACKs without freeing a window',async()=>{
 const a=new Wire(),b=new Wire();a.peer=b;b.peer=a;let failed=0;
 const wire=createFileWire(a,{control(){},chunk(){},failed(){failed++;}});
 const sent=Array.from({length:4},()=>wire.data(new Uint8Array(FILE_CHUNK)));for(const p of sent)void p.catch(()=>{});
 await assert.rejects(wire.data(new Uint8Array(1)),/窗口/);
 b.send(JSON.stringify({type:'ack',seq:999}));const results=await Promise.allSettled(sent);assert.ok(results.every(r=>r.status==='rejected'));assert.equal(failed,1);
});
test('file wire rejects repeated binary sequence numbers and oversized metadata',async()=>{
 for(const oversized of [false,true]){
  const a=new Wire(),b=new Wire();a.peer=b;b.peer=a;let failed=0,chunks=0;
  createFileWire(a,{control(){},chunk(){chunks++;},failed(){failed++;}});
  if(oversized)b.send('x'.repeat(4097));else{const bytes=new Uint8Array(5);new DataView(bytes.buffer).setUint32(0,1);b.send(bytes);b.send(bytes);}
  await new Promise(r=>setTimeout(r,10));assert.equal(failed,1);assert.ok(chunks<=1);
 }
});

for(const window of [8,16])test(`file wire admits exactly ${window} negotiated chunks and refuses window changes in flight`,async()=>{
 const a=new Wire(),b=new Wire();a.peer=b;b.peer=a;let release,failed=0,received=0;
 const gate=new Promise(resolve=>release=resolve);
 const left=createFileWire(a,{control(){},chunk(){},failed(){failed++;}}),right=createFileWire(b,{control(){},async chunk(){await gate;received++;},failed(){failed++;}});
 left.setWindow(window);right.setWindow(window);
 const pending=Array.from({length:window},()=>left.data(new Uint8Array(64)));
 for(const p of pending)void p.catch(()=>{});
 assert.throws(()=>left.setWindow(4),/协商/);
 await assert.rejects(left.data(new Uint8Array(1)),/窗口/);
 release();await Promise.all(pending);assert.equal(received,window);assert.equal(failed,0);
 const next=left.data(new Uint8Array(1));await next;assert.equal(received,window+1);
 left.close();right.close();
});

test('download pressure on ACKs drains the outstanding window in order and a plain ACK restores it', async () => {
  const channel = new Wire(), sent = [], levels = [];
  channel.send = bytes => sent.push(new DataView(bytes.buffer).getUint32(0));
  const wire = createFileWire(channel, { failed() {}, onAckPressure(level) { levels.push(level); } });
  wire.setWindow(16);
  const flush = () => new Promise(resolve => setImmediate(resolve));
  const transfer = sendFileChunks([new Uint8Array(28 * FILE_CHUNK)], wire, () => true, undefined, () => levels.at(-1));
  const ack = (seq, pressure) => channel.dispatchEvent(new MessageEvent('message', { data: JSON.stringify({ type: 'ack', seq, pressure }) }));
  try {
    await flush(); assert.equal(sent.length, 16);
    for (let seq = 1; seq <= 12; seq++) ack(seq, 2);
    await flush(); assert.equal(sent.length, 16);
    ack(13, 2); await flush(); assert.equal(sent.length, 17);
    ack(14, 1); await flush(); assert.equal(sent.length, 22);
    ack(15); await flush(); assert.equal(sent.length, 28);
    for (let seq = 16; seq <= 28; seq++) ack(seq);
    await transfer;
    assert.deepEqual(sent, Array.from({ length: 28 }, (_, i) => i + 1));
    assert.equal(wire.window, 16);
  } finally { wire.close(); }
});

test('invalid, unexpected or out-of-order pressure fields never acknowledge a chunk', async () => {
  for (const extra of [{ pressure: 0 }, { pressure: -1 }, { pressure: '1' }, { pressure: 3 }, { pressure: 2, seq: 2 }, { pressure: 1, other: 1 }, null]) {
    const channel = new Wire(), received = [];
    channel.send = () => {};
    const wire = createFileWire(channel, { failed() {}, onAckPressure: extra ? value => received.push(value) : undefined });
    const pending = wire.data(new Uint8Array(1));
    channel.dispatchEvent(new MessageEvent('message', { data: JSON.stringify({ type: 'ack', seq: 1, ...(extra || { pressure: 1 }) }) }));
    await assert.rejects(pending, /确认序号/);
    assert.deepEqual(received, []);
  }
});
