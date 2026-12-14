# Network reliability review and design

[简体中文](network-reliability.md) · **English**

This review covers unified RTC/WSS terminal and desktop streams, legacy viewers, the separate service RTC connection, file transfers over HTTPS and RTC, native TCP and serial helpers, shared forwarding pools, gateways and self-hosted centers. It examines whether an action's outcome is known, whether a connection is making progress, and how much work can accumulate. A connected state or LAN path alone says little about throughput.

## Findings and fixes

| Priority | Earlier failure | Fix and regression coverage |
| --- | --- | --- |
| P1 | A center that kept sending small amounts of data could avoid the socket idle timeout indefinitely. | `centerRequest` has an overall deadline covering connect, TLS, headers and body. Tested with a real HTTP response that trickles data. |
| P2 | Supplying a caller's signal to a local helper request replaced the six-second deadline. | Combine the signals so either cancellation or the internal deadline ends the wait. |
| P1 | Reconstructing a gateway Request lost its cancellation signal. Routing and control waits lacked an end-to-end deadline. | Forward the signal at every hop. Routing gets four seconds, control forwarding ten, including the response body. Canceled requests are not dispatched to a node. |
| P1 | Service RTC waited for heartbeats while hidden or offline. Old callbacks could affect a new check. | Pause and cancel the heartbeat, discard stale connection/check generations, and use a new nonce on resume. Browser tests inject background and offline events. |
| P1 | Unified viewers and legacy terminals destroyed a working LAN peer when a browser reported offline. | Pause checks and new input, preserving ready paths. A real close or ICE failure can still trigger fallback. Tested with actual browser RTC. |
| P1 | After a Go helper closed, a select in ReadMessage could still return queued data. | Serialize enqueue, close and dequeue validation with the same mutex. Clear the queue on close and reject late callbacks. Concurrent race tests cover the sequence. |
| P2 | A Go write received a new 15-second budget at each flow window and credit wait. Expired requests could still receive credit. | Use one absolute deadline, reject expired admission and return already granted credit. A virtual clock verifies eight seconds spent on the window still leaves the write capped at 15 seconds overall. |
| P1 | A short PTY write followed by loss of the target was reported as rejected. The terminal bridge also lost the helper's outcome. | Report a partial write as unknown. The bridge accepts only an explicit rejection. A private tmux/PTY test forces a short write and revocation. |
| P1 | A legacy manager or desktop helper could return a 5xx without an outcome after dispatch and be misreported as having done nothing. | Both Unix socket clients treat dispatched writes as unknown in this case, retain rejection for reads and explicit refusals, and never retry automatically. |
| P1 | A center or gateway transaction could commit before a generic error handler reported rejection. | Unexpected write errors are unknown. Fault injection after commit verifies that lost acknowledgment still changes state exactly once. |

P1 denotes a possible false disconnect, incorrect operation outcome or access to a closed queue. P2 concerns inconsistent deadlines or resource release. These are engineering priorities, not reports of an external attack or production data loss.

Follow-up reviews covered late service replies, promotion, file outcomes and helper reconnects. Canceling a service RPC drains a late reply without closing a shared file connection. Promotion can be canceled before submission. After submission its existing eight-second RPC deadline governs takeover, while an explicit stop still closes the candidate immediately. File HTTP outcomes survive each layer, with channel recoverability tracked separately. A busy rejection never replays an upload. The helper resets backoff only after 30 verified stable seconds and adds jitter capped at 15 seconds. When a native RTC channel leaves the open state, the writer discards queued records and settles callbacks. It continues charging the native send buffer until closed and avoids scheduling an idle writer.

Path statistics share four native read slots in one browser execution context, with at most one per peer. A one-second timeout or closing the peer releases the application wait. The slot is held until the underlying `getStats()` settles. The budget is independent of the four native negotiation slots. When saturated, path statistics report unknown while heartbeats, service RPCs and files continue. Each peer records `rtc-stats-busy.pendingStats` at most once during persistent saturation, with a count only.

Browser regressions cover a late query overlapping a file transfer over real HTTP/DTLS, and hiding the page after the server closes the old peer but before the client sees promotion confirmation. A real DTLS test also checks explicit retry on the same service connection after HTTP admission returns 503. The [file performance benchmark](file-performance.en.md) distinguishes injected application delay from actual network conditions.

## Shared design rules

### Liveness and page lifecycle

When the browser reports offline, the workbench pauses new input and connection probes while keeping usable LAN or VPN channels. If the foreground page receives a valid authenticated response from the current node during its regular status poll, terminal and desktop connections can start even while `navigator.onLine` remains `false`. The workbench still checks ownership, the input target and channel health. It never replays input or approval decisions.

This confirmation applies only to the current page. A failed status check, another offline event or hiding the page clears it. The page checks again on return. A native close, failed ICE or an unsuccessful bounded health check can retire a path.

Manual reprobes follow the same lifecycle. Unified streams and legacy terminal and desktop viewers discard a candidate that has yet to take over when hidden or offline. They end that wait and preserve the working connection. If takeover was already submitted, its own acknowledgment and cleanup deadlines apply. Recovery sends no input and never recreates the desktop process.

Legacy viewers enter the commit phase before dispatching `activate`. After dispatch, even a short hide/visible or offline transition keeps the candidate until the eight-second RPC deadline settles the takeover. An explicit server refusal retains the original path. Lost confirmation enters normal recovery. Leaving the page still cancels the candidate, and a late confirmation cannot reinstall it. Real HTTP/DTLS tests exercise the case where the old connection has closed before the client processes activation.

An automatic path switch uses the same cancellation scope for parent permission, draining and server preparation. Hiding or going offline cancels an undispatched switch and releases its preparation lease, even if the page immediately returns. Once `activate` is sent, the existing 2.5-second deadline applies. Acknowledgments arriving in the background are retained, but new input waits for a fresh foreground heartbeat.

Each check is bound to the login and connection generation, peer identity and check generation. No stale success, failure or finally callback can overwrite the new check. Only the current nonce acknowledges a heartbeat. An old reply, an outbound buffer count or a stationary queue cannot establish progress.

On the file service, valid file data or ACKs in the last six seconds show that the shared SCTP association is working. Once progress stalls, normal heartbeats resume. Unified streams and helpers retain a single bounded grace period for congestion. Optional RTC stats have a one-second read budget. They are never a prerequisite for keeping the connection open.

### Overall deadlines, idle limits and cancellation

One control operation uses one absolute deadline across connection, queueing, credit, sending and reading the response. An idle deadline can be shorter. Trickle traffic cannot extend the total budget. The caller can cancel earlier, but supplying its signal cannot replace an internal limit.

| Resource | Deadline or limit |
| --- | --- |
| Node-to-center control HTTP | Ten seconds by default. Earlier cancellation, the 16 KiB response limit, separate CA trust and hostname validation remain in force. |
| Gateway routing and readiness | Four seconds per operation. Up to 2 KiB for routing and 4 KiB for readiness responses. |
| Gateway management API | Five seconds and 8 KiB for the incoming body, then ten seconds for control forwarding and up to 16 KiB for the response. |
| Panel TCP and private Tunnel listeners | Each allows 256 connections and 64 header fields, with a 15-second header deadline and a check every second. The same factory creates both. No new connection queue. |
| Ordinary panel JSON request bodies | Ten seconds from the start of the read, up to 16 reads per panel with no queue. Route-specific limits remain, including 4 KiB for login and 48 KiB for SDP. |
| Center JSON bodies and operations | Public and internal listeners each allow 16 JSON reads of ten seconds each, and 32 in-flight operations with no queue. Plugin bodies retain the 128 KiB limit. |
| Center HTTP connections | Separate listeners allow 224 public and 32 internal connections. Incomplete headers and idle keep-alives count. Headers have ten seconds and are checked every second. Legacy shared configurations allow 256 connections in total. |
| Panel to local file or legacy helper | Six seconds, or earlier caller cancellation. |
| Management Unix socket | Six seconds overall by default, with action-specific deadlines and response limits. |
| One default Go helper write | Fifteen seconds across application window, peer credit and native writer. An explicit deadline takes precedence. |
| File transfers | Ordinary transfers have five minutes, with per-chunk and buffer deadlines and confirmation for each transfer. Large downloads have a separate 30-minute deadline. |

Uploads, downloads and WebSockets forwarded by the gateway to a node keep streaming. They propagate caller cancellation without applying the short 4/10-second control deadlines. Canceling stops waiting or sending. An already dispatched operation can still complete, including a gateway storage operation. Check the actual state after an unknown outcome.

The Worker build uses compatibility date `2026-11-01` and explicitly enables `enable_request_signal` and `request_signal_passthrough`. Every control, routing and node `fetch` passes the signal. A real workerd test reads the generated configuration and sends TCP RST through a direct socket while waiting for control/routing headers or bodies, waiting for node download headers, receiving a streamed download, waiting after a full upload or sending a partial upload. It verifies cancellation, upstream release and absence of replay. Removing each flag reproduces the missing notification or propagation. A test `waitUntil` keeps the observation window open so automatic invocation cleanup cannot cause a false pass. Disconnect tests use isolated HTTP fixtures for Durable Object storage waits and node upstreams. The same native command separately exercises real SQLite, authentication and WSS. Rebuild and publish existing Workers to enable the flags. Production Cloudflare and physical device disconnects need separate verification.

The center's node reverse proxy uses Caddy's default flushing. In pinned 2.6.2, `flush_interval -1` can ignore client disconnection while waiting for upstream headers. Cancellation should promptly release the panel's four file slots. Real Caddy tests separately cover low-latency SSE, unknown-length file streams and WebSockets. Existing centers need a full rerun of their original `install` command to update the Caddyfile.

The TURN credential endpoint shares loopback hostname checks with center control HTTP. Local HTTP is accepted for `localhost`, `127.0.0.1` and `[::1]`. Other addresses require HTTPS. If the node supplies a center URL, the endpoint must share its origin. Credential redirects are forbidden. The separate CA validation, five-second deadline and 16 KiB limit still apply. The IPv6 regression uses a real HTTP listener on `::1` and verifies that non-loopback HTTP is rejected before credentials are sent.

Panel JSON read slots are independent of password-verification slots and shared between the panel's TCP and private Tunnel listeners. A slow or unfinished body cannot renew its deadline. Timeout returns 408 and exhausted read slots return 429, both before dispatch. After sending an early response the server closes an unread declared body, including after successful no-body actions and redirects, rather than draining an unbounded stream. Success, malformed or oversized input, disconnect and panel shutdown all release read slots. Raw file bytes use file transfer deadlines.

Panel TCP, private Tunnel and center public/internal HTTP listeners all use a one-second expiry check instead of the native 30-second polling default. Physical closure may lag by one check cycle and event-loop scheduling. A slow trickle cannot renew the deadline. Real sockets test idle headers, slowly arriving headers and successful access after capacity is released. File request bodies keep their five-minute limit.

GET, HEAD and WebSocket upgrades reject request bodies. TCP and WebSocket upgrades reject a positive `Content-Length` or any `Transfer-Encoding` before dispatch. Only the panel's private Tunnel allows a proxy to forward empty GET / HEAD requests with `Transfer-Encoding: chunked`. After checking the gateway identity and Host, the panel uses one of the 16 shared control request slots to wait up to one second for the terminating chunk. It rejects payload bytes, trailers and other encodings and returns 408 if the terminator never arrives.

Ordinary bodyless requests, including `Content-Length: 0`, verified empty chunked requests, and fully consumed JSON bodies and uploads can reuse keep-alive. Both TCP and private Tunnel tests fill connection capacity, observe rejection, then confirm normal access after release.

The center shares the JSON reader and closes unread declared bodies even after a successful response. GET/HEAD reject declared bodies before dispatch. New installs put the public application on `127.0.0.1:36180` and frps plugins, Caddy route authorization and internal health on `127.0.0.1:36181`. The public port rejects internal routes and the internal port allows only fixed internal routes. Even if slow public headers occupy all 224 public connections, 32 internal slots remain. Caddy allows 16 active and idle route-authorization connections combined. It rejects extra authorizations at 16 concurrent requests, has no retry wait and allows two seconds for headers. The center independently caps unfinished route authorizations at 16. A disconnected caller holds its slot until the original storage read settles, preventing repeated timeouts from accumulating unbounded work. The remaining capacity on the internal listener (32 connections and 32 operations total) serves frps callbacks. Loopback source, node credential, Host, Origin, CSRF and rate checks still apply. There is no new queue.

Legacy installations without `SELFHOST_INTERNAL_PORT` keep one listener with a total limit of 256. After parsing, public requests count against 224 and internal requests against 32. Unparsed headers still share the total capacity. A full center `install` updates `server.env`, Caddy and frps together. An application-only update does not migrate listeners. The internal listener starts first. Failure of either closes both. Verification separately checks isolation at `/internal/healthz`. Application rollback checks that the old package supports the internal listener before switching. This avoids a healthy home page with broken node callbacks. A standalone package test starts both listeners outside the source checkout.

Concurrent readiness requests for the same node share the network probe and node configuration snapshot only. Each requester verifies its own session and CSRF before joining and before accepting the result. The first requester signing out cannot invalidate other authorized requests. A join identity or backend change invalidates the stale result. The limits remain four simultaneous network probes and a five-second result cache.

On a 404 or other error the frps management probe cancels the unread body immediately without waiting for the 1.5-second request deadline or blocking on cancellation. Success uses the existing bounded 16 KiB read and cleanup. A real HTTP test supplies an error response whose body never finishes.

A gateway management transaction reads state, checks the session and removes expired records inside the transaction. It writes storage only if serialized state changed. Node and join-code lookups can skip unchanged writes. Initialization, session revocation, expiry cleanup and mutations still commit atomically within the 128 KiB state limit. A storage fixture checks write counts, concurrent updates and revocation. Real workerd/SQLite checks persistence and route recovery. Neither test measures production Cloudflare throughput.

### Acknowledgment and replay

`rejected` means the operation was explicitly refused or is known not to have run. `unknown` covers disconnect or timeout after dispatch, an incomplete response, partial input, or a commit that was never acknowledged. Explicit helper and manager outcomes pass through each layer. A legacy 5xx by itself cannot establish that a write had no effect.

Uploads succeed only on complete confirmation. Terminal input succeeds only after a complete write. If sending a file completion record fails, the server immediately sends an `unknown` error and enters the existing three-second channel retirement process. If even the error cannot be sent, it closes the file channel immediately. A committed file is never resent. A client that did not receive a recoverable error rechecks the service connection as for an unknown disconnect. An uncertain paste, Enter, approval, file replacement or deletion, opening a target and center mutations cannot retry on another path. A read-only query can be fetched again after recovery.

For HTTPS uploads and deletes the panel marks the operation phase after preflight and before dispatching the single helper write. Loss of authorization before dispatch returns `rejected`. Loss of login after dispatch may prevent the panel from confirming a write the helper already completed. It returns 401 and `unknown`. Sign in again and verify the result.

### Backpressure, closure and throughput

Closing rejects new writes, drops undelivered received data and unsent queued records, and releases credit and waiters. Late callbacks cannot enqueue more work. An underlying system call already underway may still take effect and needs an application-level outcome.

When a file helper rejects an upload early for size, quota or contention, the panel sends the full structured result before closing the unfinished incoming request. At the end of upload it unpipes the body and destroys the transform. Releasing a slot must not leave an unlimited unfinished body. A completed upload can still reuse keep-alive. These rules cover direct HTTP error responses as well as thrown exceptions.

Transfers retain their negotiated 4/8/16-chunk windows, 512 KiB of peer credit, reserved credit for small control records and native SCTP congestion control. A file read batches 16 network chunks to avoid calling the file provider separately for each roughly 16 KiB message.

On both shared WSS and RTC, a Go helper can acknowledge received bytes while a write in the opposite direction on that stream is waiting for admission. This prevents bidirectional deadlock. WSS ACKs use the existing 128-entry control queue, five-second send limit and connection generation checks. One writer serializes physical WebSocket writes. Data and FIN retain their order and are never replayed.

A browser reads up to 256 KiB at a time with a 15-second limit. One execution context allows two outstanding native reads and no queue. Canceling an upload or closing the file channel ends the application wait, but the slot remains occupied until `Blob.arrayBuffer()` settles. Rebuilding the channel cannot bypass the limit. A new upload with no slot is rejected before sending its start record. Wait, or refresh and select the file again. A late read can neither send old contents nor affect a new upload. Debug logs distinguish read failure, read timeout and capacity exhaustion without names or contents.

Compare confirmed bytes divided by total time, `fileReadMs`, acknowledgment latency, window and buffer wait when investigating throughput. Validate a larger window with injected delay and interactive fairness tests before adopting it. A user's LAN measurements exceeded 3 MB/s and their VPN measured about 2 MB/s. These are observations on those networks, not minimum rates.

## Verification and release order

1. Cover trickled responses, cancellation, stale heartbeats, short writes, close/receive races and lost commit acknowledgments with regressions. Apply the four design rules above.
2. Run syntax checks, the full Node and Go suites, Python desktop tests, Go `-race` and `vet`. Exercise service RTC, unified streams, the legacy terminal and both file transports in browsers.
3. Run real workerd/SQLite for gateway control, HTTP file streaming, WSS and helper node binding. Node upstreams in this test are isolated fixtures. Production Cloudflare is a separate acceptance target.
4. Browser RTC tests use actual encrypted channels with isolated terminal, file and management upstreams. Forced PTY short writes use private tmux. Exercise Android file providers, cross-carrier networks and physical serial ports separately.
5. Publish the panel and management services, gateway, center and all four helper artifacts as appropriate. A web-only update cannot update the Go helpers or a separately deployed gateway. Retain v2 keys, rules and node identities. Mixed versions use existing capability negotiation without a new protocol version.
6. Follow the [deployment checklist](deployment-checklist.en.md) and [deployment verification](deployment-verification.en.md) for node identity, login, which entry the helpers were built for, and the selected features. Do not inject upload or deletion faults into production files. Test phones, VPNs, reconnection and serial on real equipment.

These changes add no persistent probing service, diagnostic files or replay queue. The existing network debug switch, event and byte limits, retention and redaction rules continue to apply.
