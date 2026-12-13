# Testing and verification

[简体中文](verification.md) · **English**

Use this guide to choose checks for your changes or deployment. Results apply to a particular commit and environment. Consult the [CI workflow](../.github/workflows/check.yml) for the current jobs and the [verification archive](archive/verification.en.md) for previous runs.

## Development checks

Install the locked dependencies in an isolated development checkout and run:

```sh
npm ci
npm run test:env
npm run check
npm test
npm run test:desktop
```

`npm run test:env` reports local capabilities. It compares Node.js and Go with CI, locates tmux, script, Xvfb and x11vnc, and probes interface enumeration, IPv4 and IPv6 loopback listeners and Chromium local WebRTC candidates. Warnings leave all tests enabled and their results unchanged. The diagnostic installs no tools and contacts no external STUN server.

Run all three checks for backend changes. For browser behavior, add the browser tests below. Use the development checkout rather than installing a full set of development dependencies on a live terminal-only deployment.

```sh
# Use an installed Chrome, or install the browser for the pinned Playwright version.
CHROME_PATH=/usr/bin/google-chrome npm run test:browser -- --workers=2
npm run test:compat
```

See [browser compatibility](compatibility.en.md) for the engine matrix, system dependencies and checks that need a physical device.

## Desktop IME input and focus

```sh
CHROME_PATH=/usr/bin/google-chrome npm run test:browser -- test/browser/desktop-input.spec.mjs
npm run test:browser -- test/browser/desktop-touch-input.spec.mjs
npm run test:browser -- test/browser/ios-dictation.spec.mjs
npm run test:desktop-input
DESKTOP_IME_TEST_DIRECT=1 npm run test:desktop-input
DESKTOP_IME_TEST_STANDBY=1 npm run test:desktop-input
DESKTOP_IME_TEST_CACHE=1 DESKTOP_IME_TEST_DIRECT=1 npm run test:desktop-input
DESKTOP_IME_TEST_IOS=1 npm run test:desktop-input
DESKTOP_IME_TEST_IOS=1 DESKTOP_IME_TEST_DIRECT=1 npm run test:desktop-input
```

Browser tests check that composed Chinese text is sent once, Enter used to choose a candidate stays local, and later keystrokes arrive in order. They also cover focus restoration, preferences, queue limits and stopping after an unknown outcome. Only an acknowledgment from the parent page can release the input queue. Exercise this asynchronous acknowledgment path on WebKit too. Panel tests check that Escape during composition preserves the draft and that closing the input normally returns focus to its button. Native tests use isolated Xvfb, x11vnc, noVNC and xterm with the project's paste binding. They check the actual Chinese and emoji bytes, English keystrokes and a separate Enter. Desktop management and authentication use fixtures.

Input-specific cases include inserting the same text again after composition ends, a delayed composition echo, dead keys or unrecognized IME key events and returning to input while a request is pending. The X11 focus check keeps the actual child window ID. It walks up to 16 parent windows only to establish window type. Each check has a 1.5-second budget and each read command is limited to 500 ms and 16 KiB of output.

Touch tests cover one-tap focus, Chinese and English input at an anchor, soft-keyboard backspace without a key event, candidate selection, soft-keyboard Enter, ordering of shortcuts and paste, long drafts, and confirmation before sending Ctrl+C to the current focus. They check layouts from 320 to 1024 px and that simulated visual viewport changes leave the remote desktop size intact. Android Chinese keyboards, iPhone and iPad keyboards, dictation and physical keyboards need device tests because browser emulation cannot open the system keyboard.

Dictation tests treat the entire DOM value as the native edit. They exercise cumulative recognition, deliberate repetition, resuming after a pause, replacing words, inserting an earlier comma, deletion alone and single delivery for `keyCode 229` and composition events. Updates coalesce while waiting for acknowledgment. Sending over the WebRTC control channel does not trigger a second HTTP delivery. `DESKTOP_IME_TEST_IOS=1` checks the actual incremental bytes and backspaces in isolated X11. These injected events complement testing with real iPad dictation.

Standby tests cover suspension of both incremental updates and ContinuousUpdates while hidden, input suppression until a full repaint, and the number of connections after repeated switches. The native `STANDBY` option exercises one real Xvfb/x11vnc/noVNC viewer connection. `CACHE` injects cache lifecycle events into a real viewer and verifies only the viewer is rebuilt, xterm survives and no input is replayed. The browser suite also navigates back. A real BFCache hit depends on browser policy and must be checked separately on the device.

Set `DESKTOP_IME_TEST_TK_PYTHON` to a Python interpreter with Tk and rerun the native tests to exercise Ctrl+V in a real GUI application and rejection if the target window changes while the clipboard is being prepared. That part is explicitly skipped without Tk. The suite injects composition events and does not certify an operating system's candidate window, a phone keyboard or production Codex.

The ordering of Chinese text, digits, spaces and full-width punctuation, input cleanup and candidate placement near a click draw on [WechatOnCloud's IME implementation](https://github.com/Gloridust/WechatOnCloud/blob/86d82519c5e6b28aae7ef3caa279086afa244d4d/panel/web/src/pages/Desktop.tsx#L27). The pending input queue allows 64 items and 32 KiB of unsent text. On iOS, the before and after snapshots each allow 32 KiB per segment, up to 64 items and 4 MiB of snapshot text in total. An unknown outcome clears subsequent input. The existing remote clipboard shortcut remains available. Replacing text is a separate action from paste. Older backends reject it rather than silently ignoring the deletion and appending the replacement. Update both the panel and desktop manager. The panel builds its offline cache list from registered UI assets.

Touch behavior also draws on `FUNC_KEYS` and `sendImeText` in that revision of `Desktop.tsx`. The backspace button has an explicit text label. Pasting with the input assistant keeps local focus, and tests check digits, spaces and full-width punctuation immediately after Chinese text. The workstation uses its own input field and bounded queue. Paste and Enter are separate actions. After an unknown result subsequent keystrokes are held back.

## Port-forwarding regressions

To reproduce rule revocation while the helper management channel is offline, run:

```sh
node --test test/forward-agent-policy.test.mjs
```

This test uses real panel HTTP and WebSockets plus TCP echo. It checks editing, disabling and deleting rules in both directions, rejection of old authorizations and continued use of other rules. Desktop management is a fixture. `npm run test:forward:agents` separately exercises real Go helpers and direct networking. By injecting a full budget to simulate a slow endpoint, it tests admission refusal in real Pion/werift, WSS fallback for a new connection, opening the target once and continued small messages on an established direct connection. Test real slow networks separately.

To measure throughput and interactive latency, run the benchmark without other heavy workloads:

```sh
npm run test:forward:bench
FORWARD_BENCH_WINDOW=4 npm run test:forward:bench
FORWARD_BENCH_WINDOW=16 npm run test:forward:bench
```

It uses an isolated panel, real Go/Pion and werift, and one, four or eight concurrent 8 MiB TCP echo streams. It also measures P95 latency for small messages on a separate stream, CPU and aggregate throughput. It verifies content hashes and confirms RTC carried every stream. The default window is eight chunks. Compare four, eight and sixteen over repeated runs. This is a loopback measurement. Test physical LAN and WAN behavior on your equipment because RTT, CPU and SCTP congestion control affect the result. The benchmark does not contact a production desktop or Cloudflare.

## Direct address hints and reprobes

```sh
node --test test/rtc-hints.test.mjs test/rtc-network.test.mjs test/service-rtc.test.mjs
npm run test:browser -- test/browser/rtc-hints.spec.mjs test/browser/rtc-recheck.spec.mjs test/browser/forward-hints.spec.mjs
```

Check isolation across nodes on the same origin, manual import of legacy hints, fair distribution of candidate slots, selection of helper interfaces and use of a healthy path when a probe fails. Browser regressions verify that healthy desktop and terminal reprobes reuse the renderer and unified upstream, wait for held keys to be released, and preserve the original service peer while a file upload is unconfirmed. Browser statistics fixtures cover TURN classification. `npm run test:turn` tests an actual relayed data channel.

VPN cases are skipped by default. Allocate the test addresses in a clean network namespace for an actual ICE, DTLS and heartbeat check:

```sh
unshare --user --map-root-user --net -- sh -ec '
  ip link set lo up
  for test_address in 100.64.0.2/32 100.64.0.3/32 fd00::2/128 fd00::3/128
  do
    ip addr add "$test_address" dev lo nodad
  done
  RTC_VPN_TEST=1 node --test --test-name-pattern="assigned VPN hints" test/rtc-hints.test.mjs
'
```

This topology uses isolated loopback and synthetic addresses with a fixture upstream. Test real VPN routing, firewall policy, phones and helper computers separately.

## What each environment exercises

| Check | What actually runs | What needs separate verification |
| --- | --- | --- |
| Node and Python unit tests | Application logic, temporary files, some real networking and locks | Production Cloudflare and desktop behavior |
| Browser specs | Actual engines and protocols, many fixture upstreams | System keyboards and real Codex interactions |
| `test:gateway:worker` | Real workerd, SQLite, HTTP/WSS and a private panel entry | Terminal and file hosts are fixtures. No production Cloudflare access. |
| `test:terminal-only` | Isolated tmux and PTY, minimal dependencies and task lifecycle | Production terminals and other distributions |
| `test:selfhost:edge` | Real Caddy, local TLS, HTTP-01 routing and cookie filtering | Renewal commands are fixtures. Check public ACME and production systemd separately. |
| `test:turn` | Real coturn, UDP/TCP/TLS control and forced relay round trips | Cloud security groups, carrier paths and production node networks |
| `test:forward:entry` | A real Go helper transfers TCP through a full node path | Desktop management is a fixture. FRP and the production center need separate tests. |
| `test:forward:agents` | Two real Linux helpers, TCP, loopback WebSockets, Pion/werift direct connections, rule isolation and panel restart recovery | Desktop management is a fixture. Test physical USB serial, Windows, Mac and public networks separately. |
| `test:rtc:nat` | Isolated Linux SNAT, firewall, STUN, Chromium/werift and Go/Pion. Covers two LANs with mDNS reachable only on a secondary interface, candidates delayed two seconds in both directions, encrypted echo, blocked UDP and mapping diagnosis at two destinations. | Physical routers, ISPs and the production entry |
| Native display, pointer and recovery checks | Isolated Xvfb, x11vnc and noVNC. Some tests also need systemd. | Use a dedicated acceptance instance for fault injection. |

To run the Worker checks:

```sh
npm install --prefix /tmp/codex-worker-tools --no-save --ignore-scripts \
  --no-audit --no-fund wrangler@4.158.0
WORKER_TOOLS=/tmp/codex-worker-tools npm run test:gateway:worker
```

The suite reads the compatibility date and flags from the build. A direct socket to real workerd injects TCP RST while waiting for control or routing headers and bodies, waiting for node download headers, canceling a streamed download, waiting for a response to a completed upload, and interrupting a partial upload. It checks upstream release, absence of replay and the next successful request. Control runs remove `enable_request_signal` and `request_signal_passthrough` individually and must reproduce the missing behavior. Disconnect cases use isolated HTTP fixtures for Durable Object waits and node upstreams. A test-only `waitUntil` keeps the observation window open. Other cases use the actual SQLite Durable Object and private panel entry. Production Cloudflare and phone or VPN disconnects require separate verification.

`npm run test:rtc:nat` requires Linux `iproute2` and `nftables`, the pinned Go toolchain and Chromium for the installed Playwright version (`npx playwright install chromium`). Set `CHROME_PATH` to use a chosen Chrome executable. Missing network isolation produces an explicit skip. Other missing dependencies fail the test. `NAT_TEST_REQUIRED=1` makes missing isolation a failure too. CI uses `NAT_TEST_ROOT=1` with sudo only to create the isolated network. It resolves and passes the browser path before privilege elevation, without relying on root's cache or a system browser version.

Each successful scenario must receive and check 256 KiB of encrypted echo and verify the selected path within a single negotiation. Output fields `ice`, `dtls`, `sctp` and `firstEcho` report milliseconds from connection start to the first observed state or first echo block. The browser uses events. The native helper samples while waiting for its data channel. Compare repeated runs of the same topology to separate discovery, handshake and application readiness.

Both `blocked` and `tcp-pilot` block UDP between peers. The pilot gives the isolated node a reachable TCP entry and uses the pinned werift version and real Chromium to test passive ICE-TCP. Production signaling and inbound filtering admit only supported transports. A public ICE-TCP entry would also need session validation, connection limits and handshake deadlines comparable to the UDP path, plus deployment-specific acceptance.

See [CI](ci.en.md) for native checks and dependencies. `test:native` operates the target desktop, sends test text and reloads the panel. Run it only on a dedicated acceptance instance.

## Verify your own deployment

Use the shared [deployment checklist](deployment-checklist.en.md) for the procedure and completion criteria. Start with [automated deployment verification](deployment-verification.en.md) to check role, final entry, identity, interface and required helpers. Then test interaction, reconnection and the target devices.

1. Pick the actual workstation entry from the table below. Confirm `ok`, `host` and `files` are all true at the node's `/readyz` and check its identity.
2. Sign in with your account and use the terminal or desktop. Try paste and Enter separately.
3. Close and reopen the browser. Verify the original task survives without duplicate input and test takeover by another page.
4. Test files, the chosen network path and enabled optional features. For TCP or serial forwarding, check all four downloads and their builds at the final entry, then record helper connection and rule results on the platform you use.
5. On a gateway, verify each real node's registration, target readiness and switching. Confirm the original node's tasks survive a switch.

| Entry | Addresses and checks |
| --- | --- |
| Local or SSH | `http://localhost:36080/healthz` and `http://localhost:36080/readyz` |
| Cloudflare single node | `https://desk.example.com/healthz` and `https://desk.example.com/readyz` |
| Cloudflare gateway | The fixed entry's `/readyz` describes the current global default node. Test the directory and switching at `/__nodes/`. |
| Self-hosted center | Root `/healthz` checks only the center. Use a full node URL such as `https://desk.example.com/node/node-a/readyz` to check the workstation. |

After configuring HTTPS, sign in at the real entry. For a private CA, have the verification client trust that CA so certificate errors remain visible. Test phone keyboards, clipboard, background recovery and physical cross-machine networking separately. Keep fault injection away from active production tasks.

[Documentation](README.en.md) · [Deployment options](deployment.en.md) · [Operations](operations.en.md)
