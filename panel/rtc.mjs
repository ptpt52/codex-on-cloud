import net from 'node:net';
import { RTCPeerConnection } from 'werift';
import { attachRTCControl } from './rtc-control.mjs';
import { attachRTCHealth } from './rtc-health.mjs';
import { peerAddress, relayAddress, rtcIceConfiguration } from './rtc-network.mjs';
import { createMDNSLookup } from './rtc-mdns.mjs';
import { guardIceAgent } from './rtc-guard.mjs';
import { guardSCTP } from './rtc-sctp.mjs';
import { createRTCWriter } from './rtc-writer.mjs';
import { createRTCAnswerTrickle, createRTCTrickle } from './rtc-trickle.mjs';
import { disconnectGrace, RTC_SIGNAL_TIMEOUT, RTC_CONNECT_TIMEOUT } from './public/transport-policy.js';
export { privateIPv4, rtcOffer, rtcIPv6Address, rtcAddress, rtcBindAddresses } from './rtc-network.mjs';

export const RTC_TIMEOUT = RTC_CONNECT_TIMEOUT;
const MAX_MESSAGE = 64 * 1024, HIGH_WATER = 256 * 1024;

export function createRTCBridge({ address, ipv6Address, alternateAddress, iceServers = [], remoteHints = [], localHint, answerTrickle = false, stunUrl = '', relay, turnCa, vncSocket, valid, closed, performControl, connectTerminal, connectStream, serviceOnly = false, connectFiles }) {
  const allowed = (host, port) => peerAddress(host, !!ipv6Address, remoteHints) || relayAddress(host, port, relay);
  const { stun, ...ice } = rtcIceConfiguration(stunUrl, iceServers);
  const pc = new RTCPeerConnection({
    ...ice, ...(answerTrickle ? { iceStunGatherTimeout: 4 } : {}), iceUseIpv4: true, iceUseIpv6: !!ipv6Address, iceUseTcp: false, turnTlsOptions: turnCa ? { ca: turnCa, rejectUnauthorized: true } : undefined,
    iceInterfaceAddresses: { udp4: address, ...(ipv6Address ? { udp6: ipv6Address } : {}) }, icePortRange: serviceOnly ? [40112, 40143] : [40000, 40015],
    iceFilterStunResponse: (_message, [host, port]) => allowed(host, port),
    iceFilterCandidatePair: pair => allowed(pair.remoteCandidate.host, pair.remoteCandidate.port),
    maxMessageSize: MAX_MESSAGE,
  });
  // One application m-section: prepare its transport before remote candidates
  // arrive, so Chrome's masked addresses use our bounded, multi-record lookup.
  pc.createSctpTransport();
  for (const transport of pc.iceTransports) transport.connection.lookup = createMDNSLookup({ address, alternateAddress, ipv6: !!ipv6Address });
  let channel, queuedStream, control, health, files, upstream, terminal, trickle, localTrickle, ended = false, closePromise, activated = false, videoReady = false, openVideo;
  const writer = serviceOnly || connectStream ? createRTCWriter({ valid: () => authorized(), failed: () => { void handle.destroy(); } }) : undefined;
  let timer = setTimeout(() => handle.destroy(), RTC_SIGNAL_TIMEOUT + RTC_TIMEOUT + 2000).unref();
  const handle = {
    get hasControlChannel() { return !!control; },
    get trickleId() { return trickle?.id || localTrickle?.id; },
    addCandidates(body) { return body.read ? localTrickle?.read() ?? false : trickle?.accept(body) ?? false; },
    activate() {
      if (ended || !valid()) throw new Error('连接控制权已变化');
      if (activated) return;
      activated = true;
      clearTimeout(timer);
      timer = setTimeout(() => handle.destroy(), 5000).unref();
      if (channel?.readyState === 'open') openVideo();
    },
    destroy() {
      if (ended) return closePromise;
      ended = true;
      clearTimeout(timer); grace.close(); trickle?.close(); localTrickle?.close();
      control?.close();
      health?.close();
      files?.close();
      terminal?.close();
      upstream?.destroy();
      writer?.close();
      closed();
      closePromise = pc.close().catch(() => {});
      return closePromise;
    },
    async answer(offer, initialTrickleOffer) {
      try {
        await pc.setRemoteDescription(offer);
        guardSCTP(pc.sctpTransport?.sctp, authorized, () => { void handle.destroy(); });
        for (const transport of pc.iceTransports) guardIceAgent(transport.connection, { valid: authorized, allowed, stun, alternateAddress });
        if (ended || !valid()) throw new Error('连接控制权已变化');
        let answer;
        if (answerTrickle && ice.iceServers.length) {
          const waitForRelay = iceServers.some(server => [server.urls].flat().some(url => /^turns?:/.test(url)));
          localTrickle = createRTCAnswerTrickle({ peer: pc, hints: localHint, ipv6: !!ipv6Address, waitForRelay, authorized });
          answer = await localTrickle.answer();
        } else {
          await pc.setLocalDescription(await pc.createAnswer());
          answer = pc.localDescription;
        }
        if (ended || !valid()) throw new Error('连接控制权已变化');
        if (initialTrickleOffer) trickle = createRTCTrickle({ peer: pc, id: localTrickle?.id, offer: initialTrickleOffer,
          hintedOffer: offer, policy: { ipv6: !!ipv6Address, relay, hints: remoteHints }, authorized });
        return { type: 'answer', sdp: answer.sdp, ...(trickle || answer.answerPending ? { trickleId: handle.trickleId } : {}),
          ...(answer.answerPending ? { answerPending: true } : {}) };
      } catch (error) { await handle.destroy(); throw error; }
    },
  };
  const authorized = () => !ended && valid();
  const grace = disconnectGrace(() => { void handle.destroy(); });
  pc.connectionStateChange.subscribe(state => grace.state(state));
  pc.onDataChannel.subscribe(value => {
    if (value.label === 'codex-health' && value.protocol === 'codex-health-v1' && value.ordered && value.maxRetransmits == null && value.maxPacketLifeTime == null) {
      if (health || !authorized()) { void handle.destroy(); return; }
      health = attachRTCHealth(writer ? writer.channel(value, { control: true }) : value, { valid: authorized, fail: () => { void handle.destroy(); } });
      return;
    }
    if (value.label === (serviceOnly ? 'codex-service' : 'codex-control') && value.protocol === (serviceOnly ? 'service-v1' : 'codex-control-v1') && value.ordered && value.maxRetransmits == null && value.maxPacketLifeTime == null) {
      if (control || !authorized()) { void handle.destroy(); return; }
      control = attachRTCControl(writer ? writer.channel(value, { control: true }) : value, { valid: authorized, perform: performControl, ...(serviceOnly ? { failureMessage: '服务操作结果未知，请刷新状态确认' } : {}) });
      if (serviceOnly && value.readyState === 'open') clearTimeout(timer);
      if (serviceOnly) value.stateChange.subscribe(state => { if (state === 'open') clearTimeout(timer); if (state === 'closed') void handle.destroy(); });
      return;
    }
    if (serviceOnly) {
      if (!files && connectFiles && value.label === 'codex-files' && value.protocol === 'files-v1' && value.ordered && value.maxRetransmits == null && value.maxPacketLifeTime == null && authorized()) {
        let queued; try { queued = writer.channel(value); } catch { void handle.destroy(); return; }
        files = connectFiles(queued, authorized, recoverable => { if (recoverable) files = undefined; else void handle.destroy(); });
      }
      else void handle.destroy();
      return;
    }
    const streamValid = connectStream ? value.label === 'codex-stream' && value.protocol === 'stream-v1' : connectTerminal ? value.label === 'codex-terminal' && value.protocol === 'terminal-v1'
      : value.label === 'codex-vnc' && ['rfb', 'rfb-ready-v1'].includes(value.protocol);
    if (channel || !authorized() || !streamValid || !value.ordered ||
        value.maxRetransmits != null || value.maxPacketLifeTime != null) { void handle.destroy(); return; }
    channel = value;
    if (connectStream) { try { queuedStream = writer.channel(value); } catch { void handle.destroy(); return; } }
    videoReady = value.protocol === 'rfb'; // Old clients retain their original protocol until refreshed.
    channel.bufferedAmountLowThreshold = writer ? 0 : HIGH_WATER / 2;
    channel.bufferedAmountLow.subscribe(() => { if (authorized()) upstream?.resume(); });
    channel.error.subscribe(() => { void handle.destroy(); });
    channel.stateChange.subscribe(state => {
      if (state === 'closed') void handle.destroy();
    });
    channel.onMessage.subscribe(bytes => {
      if (!videoReady) {
        if (!authorized() || !Buffer.isBuffer(bytes) || bytes.length !== 1 || bytes[0] !== 0) { void handle.destroy(); return; }
        videoReady = true;
        openVideo();
        return; // The fixed readiness byte never reaches VNC.
      }
      if (connectTerminal || connectStream) {
        if (!activated || !authorized() || !terminal || !Buffer.isBuffer(bytes) || bytes.length > 16384) { void handle.destroy(); return; }
        terminal.receive(bytes); return;
      }
      if (!activated || !authorized() || !Buffer.isBuffer(bytes) || bytes.length > MAX_MESSAGE || !upstream || upstream.writableLength + bytes.length > HIGH_WATER) {
        void handle.destroy(); return;
      }
      upstream.write(bytes);
    });
    openVideo = () => {
      if (!activated || !videoReady || channel.readyState !== 'open') return;
      if (connectTerminal || connectStream) {
        if (!authorized() || terminal) { void handle.destroy(); return; }
        terminal = (connectStream || connectTerminal)(queuedStream || channel, authorized, () => { void handle.destroy(); });
        clearTimeout(timer); return;
      }
      if (!authorized() || upstream) { void handle.destroy(); return; }
      upstream = net.createConnection({ path: vncSocket, highWaterMark: MAX_MESSAGE });
      upstream.once('connect', () => clearTimeout(timer));
      upstream.once('error', () => { void handle.destroy(); });
      upstream.once('close', () => { void handle.destroy(); });
      upstream.on('data', bytes => {
        if (!authorized() || channel.readyState !== 'open') { void handle.destroy(); return; }
        try {
          // Small SCTP messages keep a framebuffer burst from blocking input.
          for (let offset = 0; offset < bytes.length; offset += 16384) channel.send(bytes.subarray(offset, offset + 16384));
          if (channel.bufferedAmount >= HIGH_WATER) upstream.pause();
        } catch { void handle.destroy(); }
      });
    };
    if (channel.readyState === 'open') openVideo();
    else channel.stateChange.subscribe(state => { if (state === 'open') openVideo(); });
  });
  return handle;
}
