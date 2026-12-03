import assert from 'node:assert/strict';
import { createInterface } from 'node:readline';
import { chromium } from '@playwright/test';
import { RTCPeerConnection } from 'werift';
import { createRTCBridge } from '../panel/rtc.mjs';
import { createForwardPeer, forwardCandidateUpdate } from '../panel/forward-rtc.mjs';
import { rtcOffer, rtcAddress } from '../panel/rtc-network.mjs';

const [role, mode] = process.argv.slice(2), emit = value => process.stdout.write(JSON.stringify(value) + '\n');
const input = createInterface({ input: process.stdin }), token = 't'.repeat(43);
const reflexiveOnly = sdp => sdp.split(/\r?\n/).filter(line => !line.startsWith('a=candidate:') || / typ srflx(?: |$)/.test(line)).join('\r\n');
const tcpOnly = (sdp, passive = false) => sdp.split(/\r?\n/).filter(line => !line.startsWith('a=candidate:') ||
  / tcp /i.test(line) && (!passive || line.includes('tcptype passive'))).join('\r\n');
let peer, browser, ended = false;
let stage = 'startup';
const phase = value => { stage = value; emit({ type: 'stage', stage }); };
const timeout = setTimeout(() => { emit({ type: 'error', message: `NAT peer timeout (${role}: ${stage})` }); process.exitCode = 1; input.close(); void peer?.destroy(); void browser?.close(); }, 30000);
async function close() { if (ended) return; ended = true; clearTimeout(timeout); await peer?.destroy(); await browser?.close(); input.close(); }
input.on('close', () => { void close(); });
try {
  if (role === 'answer') {
    phase('waiting-for-offer');
    input.on('line', line => { void (async () => {
      assert.ok(Buffer.byteLength(line) <= 49152); const record = JSON.parse(line);
      if (record.type === 'rtc_candidates') { forwardCandidateUpdate(peer, peer.state.id, record); return; }
      if (record.type === 'answer_read') {
        assert.equal(record.id, peer.trickleId);
        const batch = await peer.addCandidates({ id: record.id, read: true });
        assert.equal(batch.end, true);
        emit({ type: 'answer_candidates', ...batch });
        return;
      }
      if (!['offer', 'rtc_offer'].includes(record.type)) return;
      phase('answering');
      const address = rtcAddress(); assert.equal(address, process.env.NAT_TEST_SERVER_ADDRESS);
      if (mode === 'tcp-pilot') {
        // Library interop in an isolated namespace. The panel's UDP ingress
        // guard and normal signaling policy deliberately do not admit TCP.
        const pc = new RTCPeerConnection({ iceServers: [], iceUseIpv4: true, iceUseIpv6: false, iceUseTcp: true,
          iceTcpPassive: true, iceInterfaceAddresses: { udp4: address }, icePortRange: [40200, 40201] });
        peer = { destroy: () => pc.close() };
        pc.createSctpTransport();
        for (const transport of pc.iceTransports) transport.connection.stunServer = undefined;
        pc.onDataChannel.subscribe(channel => channel.onMessage.subscribe(bytes => channel.send(bytes)));
        await pc.setRemoteDescription({ type: 'offer', sdp: tcpOnly(record.sdp).split(/\r?\n/).filter(line => line !== 'a=end-of-candidates').join('\r\n') });
        await pc.setLocalDescription(await pc.createAnswer());
        const answer = tcpOnly(pc.localDescription.sdp, true);
        assert.ok(answer.includes(' ' + address + ' 40200 typ host tcptype passive'));
        // Substitute only the exact ingress published by this fixture's DNAT.
        emit({ type: 'answer', sdp: answer.replaceAll(' ' + address + ' 40200 typ host', ' 11.0.0.2 40200 typ host') });
        phase('waiting-for-data');
        return;
      }
      const options = { address, stunUrl: 'stun:13.0.0.1:3478', valid: () => !ended, closed() {} };
      peer = mode.startsWith('go') ? createForwardPeer({ ...options, id: record.id, authenticate: value => value === token,
        status: value => emit({ type: 'rtc_status', ...value }), connect: socket => socket.on('message', (bytes, binary) => { assert.equal(binary, true); socket.send(bytes); }) })
        : createRTCBridge({ ...options, serviceOnly: true, answerTrickle: mode === 'browser-late', connectFiles: channel => {
          channel.onMessage.subscribe(bytes => channel.send(bytes)); return { close() { channel.close(); } };
        } });
      const offer = rtcOffer({ type: 'offer', sdp: reflexiveOnly(record.sdp), trickle: record.trickle });
      const answer = await peer.answer(offer, record.trickle ? offer : undefined);
      const sdp = reflexiveOnly(typeof answer === 'string' ? answer : answer.sdp);
      if (mode === 'browser-late') {
        assert.equal(answer.answerPending, true);
        assert.doesNotMatch(sdp, / typ srflx|a=end-of-candidates/);
      } else assert.match(sdp, /11\.0\.0\.2 45000 typ srflx/);
      emit({ type: mode.startsWith('go') ? 'rtc_answer' : 'answer', id: record.id, sdp, trickleId: peer.trickleId, answerPending: answer.answerPending });
      phase('waiting-for-data');
    })().catch(error => { emit({ type: 'error', message: error.message }); void close(); }); });
    emit({ type: 'ready' });
  } else {
    phase('launching-browser');
    browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, timeout: 15000, headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
    phase('creating-page');
    const page = await browser.newPage();
    page.on('pageerror', error => emit({ type: 'error', message: error.message }));
    await page.exposeFunction('natSignal', value => value.type === 'stage' ? phase(value.stage) : emit(value));
    input.on('line', line => {
      const value = JSON.parse(line);
      void page.evaluate(async record => {
        if (record.type === 'answer') {
          await window.natPeer.setRemoteDescription({ type: 'answer', sdp: record.sdp });
          if (record.answerPending) await window.natSignal({ type: 'answer_read', id: record.trickleId });
        } else if (record.type === 'answer_candidates') {
          for (const candidate of record.candidates) await window.natPeer.addIceCandidate({ candidate, sdpMLineIndex: 0 });
          await window.natPeer.addIceCandidate({ candidate: '', sdpMLineIndex: 0 });
        }
      }, value).catch(error => emit({ type: 'error', message: error.message }));
    });
    const result = await page.evaluate(async mode => {
      const blocked = mode === 'blocked';
      const started = performance.now(), timing = {};
      const mark = name => { timing[name] ??= Math.round(performance.now() - started); };
      await window.natSignal({ type: 'stage', stage: 'creating-offer' });
      const pc = window.natPeer = new RTCPeerConnection({ iceServers: [{ urls: 'stun:13.0.0.1:3478' }] });
      const channel = pc.createDataChannel('codex-files', { protocol: 'files-v1', ordered: true }); channel.binaryType = 'arraybuffer';
      const observe = () => {
        if (['connected', 'completed'].includes(pc.iceConnectionState)) mark('ice');
        if (pc.sctp?.transport?.state === 'connected') mark('dtls');
        if (pc.sctp?.state === 'connected') mark('sctp');
      };
      pc.addEventListener('iceconnectionstatechange', observe);
      let total = 0;
      const done = new Promise((resolve, reject) => {
        const timer = setTimeout(async () => {
          if (blocked) return resolve({ blocked: true, bytes: 0 });
          const stats = [...(await pc.getStats()).values()].filter(row => ['candidate-pair', 'local-candidate', 'remote-candidate'].includes(row.type));
          reject(Error(`NAT channel timeout: ICE ${pc.iceConnectionState}; ${JSON.stringify(stats)}`));
        }, blocked ? 5000 : 15000);
        channel.onopen = () => { observe(); if (blocked) { clearTimeout(timer); reject(Error('Blocked UDP unexpectedly connected')); } else channel.send(new Uint8Array(4096).fill(37)); };
        channel.onmessage = event => {
          const bytes = new Uint8Array(event.data); if (bytes.length !== 4096 || !bytes.every(value => value === 37)) { clearTimeout(timer); reject(Error('Corrupted NAT data')); return; }
          observe(); mark('firstEcho');
          total += bytes.length;
          if (total === 262144) { clearTimeout(timer); resolve({ bytes: total, timing }); } else channel.send(bytes);
        };
      });
      await pc.setLocalDescription(await pc.createOffer());
      pc.sctp?.addEventListener('statechange', observe);
      pc.sctp?.transport?.addEventListener('statechange', observe);
      await window.natSignal({ type: 'stage', stage: 'gathering-candidates' });
      await new Promise(resolve => { if (pc.iceGatheringState === 'complete') resolve(); else { const timer = setTimeout(resolve, 2000); pc.onicegatheringstatechange = () => { if (pc.iceGatheringState === 'complete') { clearTimeout(timer); resolve(); } }; } });
      if (!pc.localDescription.sdp.includes('12.0.0.2 45100 typ srflx')) throw Error('Browser STUN mapping missing');
      await window.natSignal({ type: 'offer', sdp: pc.localDescription.sdp });
      await window.natSignal({ type: 'stage', stage: 'waiting-for-data' });
      const result = await done;
      if (!blocked) {
        const rows = [...(await pc.getStats()).values()], pair = rows.find(row => row.type === 'candidate-pair' && row.nominated && row.state === 'succeeded');
        const remote = rows.find(row => row.id === pair?.remoteCandidateId);
        if (mode === 'tcp-pilot') {
          if (remote?.protocol !== 'tcp' || remote.address !== '11.0.0.2' || remote.port !== 40200) throw Error('Transfer bypassed the isolated TCP ingress');
        } else if (!['srflx', 'prflx'].includes(remote?.candidateType) || remote.address !== '11.0.0.2' || remote.port !== 45000) throw Error('Transfer bypassed the NAT candidate');
      }
      pc.close(); return result;
    }, mode);
    emit({ type: 'done', ...result }); await close();
  }
} catch (error) { emit({ type: 'error', message: error.message }); process.exitCode = 1; await close(); }
