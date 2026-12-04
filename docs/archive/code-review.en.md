> Historical record. This page describes past reviews and test environments. For current installation instructions, see the [documentation index](../README.en.md).

# Code review log

[简体中文](code-review.md) · **English**

On November 8, 2026, we reviewed tool settings, target verification after a failed close, and optional standby for both views in `ebc26dd`, `1396c72`, `83bcaa0`, and `7ca79ff`. Two new tests reproduced standby recovery failures before the fixes and passed afterward.

| Priority | What happened | Fix and verification |
| --- | --- | --- |
| P1 | When a standby view lost its transport, the child paused input but kept its renderer. The parent ignored the pause. Switching back showed the view as online and enabled the input helper too early. | Each standby view now remembers whether input is paused. Switching back restores that state until the channel recovers. We disconnected the desktop and terminal relay WebSockets separately and held up reconnect authentication. The original iframe survived, Enter stayed disabled until recovery, and no input was sent inadvertently. |
| P2 | If the outcome of native input became uncertain while a view was parked, the parent ignored the child's notification. The warning was also missing when the user returned. | Each standby view retains one flag for an unknown outcome. It notifies the user once and restores the input warning on return. It stores no input text and queues nothing for replay. A same-origin notification test covered the warning and confirmed that ordinary background control requests were still ignored. |

No blocker remained in this review. Existing rules still governed controller ownership, stream limits across both views, replacement within a view, and revocation on lock, takeover, or sign-out. HTTP and WebSocket authentication and Host, Origin, and CSRF checks also remained in effect. The standby and recovery cases joined the cross-browser CI suite. See the [verification log](verification.en.md) for counts, test doubles, and deployment status.

---

On November 7, 2026, we reviewed the terminal history changes against `39f14f0`. The browser and new tmux panes default to 10,000 lines. Browser choices are 2,000, 5,000, 10,000, and 20,000 lines. History retrieval, search, copy, and explicit download cover up to 1 MiB.

- Older pages still request 64 KiB. The new page explicitly requests 1 MiB. The server accepts only those two limits and checks the format, offset, next offset, and completion flag on each chunk. Chunks remain 8 KiB, with one outstanding request per endpoint, a 60-second overall browser deadline, and no automatic retry.
- The helper scans at most 32 MiB for up to one second. It keeps a bounded tail and trims UTF-8 text and styling at complete character or line boundaries. Idle snapshots expire after 15 seconds. History stays off disk, and there is no new task queue.
- An older private tmux server updates the default for new panes before explicitly creating a terminal. An isolated live test confirmed that an existing 2,000-line main pane retained its token and initialization count, while a new auxiliary pane received 10,000 lines. Reducing the browser limit evicts the oldest lines from its local buffer.
- Search and copy still cap the number of style runs and matches. Larger local snapshots group text by contiguous style, which avoids generating CSS for each character. Download exports only the current snapshot as UTF-8 plain text. It neither sends input nor retrieves more history. At most one bounded Blob URL survives, for up to 30 seconds. Replacement, closing, hiding, and unloading release it earlier.
- The shared constants module was added to the versioned asset allowlist and offline shell. The terminal still requires authentication. History is not written to persistent browser storage.

No blocker remained. The [verification log](verification.en.md) distinguishes live and simulated checks. This review did not reload production, operate a real Codex session, or run deployment acceptance against Xvfb/x11vnc or Cloudflare.

---

On November 6, 2026, we reviewed screen lock, temporary accounts, file and helper downloads, port forwarding, browser requests, and the terminal-only host against `af08b4d`. Isolated regression tests reproduced each of the five problems before the fixes.

| Priority | What happened | Fix and verification |
| --- | --- | --- |
| P1 | An administrator saved a screen lock. The rename committed the file, but syncing the parent directory failed. The in-memory policy changed while the route skipped revocation, leaving an old VNC connection open. | The route synchronizes the policy, closes old viewer streams, and revokes invalid temporary grants in `finally`. With a simulated persistence error, the request returned 502, the old stream closed, and taking control again required a password. Existing reverse forwarding survived. |
| P2 | A FIFO in place of a manifest or helper could block a filesystem worker. Reading the entire manifest also defeated the 4 KiB limit if it grew after `stat`. | Opens are nonblocking and refuse symlinks. The manifest reader reads at most 4,097 bytes and rejects more than 4,096. A subprocess tested a real FIFO. A separate test grew a file after inspection. Both cases concerned abnormal local files. |
| P2 | A truncated HTTP 200 response became an empty object. Invalid settings were assigned to `current` before validation, re-enabling Save. After a successful write with a damaged response there was no prompt to verify server state. | An unreadable success response now reports an unknown result. The client validates access settings before using them. An uncertain write clears the credentials and disables resubmission. Reopening performs a read-only check. Tests covered invalid JSON, an empty object, a truncated committed response, and the absence of duplicate Enter or forwarding requests. |
| P2 | Reading access settings had no deadline. A connection that stayed open without returning data left the page loading indefinitely. | Reads have an eight-second timeout, cancellation, and a Chinese timeout message. Save stays disabled after failure and reopening permits recovery. Both phone and desktop layouts covered stalled reads. |
| P2 | On a poor connection, old HTML could load new scripts. The missing Mac help element led to a `null.hidden` access when refreshing mappings. | The new element is optional. Old markup with the current script covered creation, refresh, and error events. Current markup still has tests for the permanent hint and expandable Mac instructions. |

All 190 syntax checks, 210 Node tests, and 12 Python tests passed. The first browser run passed 60 relevant cases. After the request fixes we reran 14 access-settings cases, 82 input/forwarding/files/settings/takeover cases, and eight cache and Mac-help cases. Chrome and noVNC were real. RFB and administration used fixtures. The FIFO was real, while directory-sync failures and truncated responses were injected.

`TERMINAL_TEST_SYSTEMD=1 npm run test:terminal-only` used a uniquely named temporary service to check real tmux/PTYs, cgroups, the keeper session, survival of tasks after panel or manager shutdown, and cleanup after host shutdown or SIGKILL. A stand-in reported the Codex version. `npm audit --omit=dev` reported no known production dependency vulnerabilities. This review did not use the production desktop, real Codex, or physical devices, and the production panel had not yet loaded the fixes.

---

On November 5, 2026, we reviewed `e2a2730` and the compatibility changes in this round. Coverage included authentication and request handling, desktop and terminal controls, history and copy, session continuity and path switching, WebRTC/ICE/SCTP, forwarding and its Go helper, native desktop processes, and installation and recovery. The dependency review covered the pinned versions. Results apply to the environments described below.

## Fixes

| Priority | Issue | Fix and verification |
| --- | --- | --- |
| P2 | Startup read the entire login-state file and followed symlinks. Damaged or oversized JSON could exceed the intended resource budget. | `panel/auth.mjs` reads at most 16 KiB through a file descriptor. It accepts only regular files owned by the current user. Opening is nonblocking. Recovery takes at most the eight most recent valid records and drops unknown fields. Tests used real oversized files, symlinks, directories, and FIFOs. |
| P2 | Writing a fixed temporary login-state path could overwrite the target of an existing symlink. This was reproduced in an isolated directory. | Only a regular stale file owned by the current user is removed. The writer creates a mode-0600 file with `O_EXCL` and `O_NOFOLLOW`, syncs it, and replaces the destination atomically. Tests checked the original link target, concurrent creation and revocation, recovery, and permissions. The issue required local access to the state directory. |
| P2 | The desktop and terminal checked message length only after SCTP reassembly. Forwarding already applied limits earlier. | `panel/rtc-sctp.mjs` now shares receive-window and reassembly checks across all three paths. Limits are 32 streams, 1,024 fragments, 2,048 out-of-order records, 1,024 duplicate records, and a receive window of at most 1 MiB per fragment. A violation or expired grant closes the affected peer. Boundary tests and real UDP/DTLS/SCTP checks passed. The internal API must be rechecked when upgrading from werift 0.26.0. |
| P2 | In Firefox, opening the top-level history tools from the iframe or pressing Ctrl+F in history left focus in the iframe. | The owning browsing context now sets focus. Initial opening uses one bounded layout callback, canceled on close or reconnect. All three engines covered opening, Ctrl+F, focus restoration on close, and focus in the manual copy field. |

Shift+← and Shift+→ were also added to the native key allowlist and terminal encoder using fixed arguments and CSI sequences. Single delivery, separate paste, and separate Enter were preserved. Bytes recorded with real isolated Xvfb/xterm/tmux matched expectations.

## Boundaries checked

- Panel HTTP and WebSocket routes check login, Host, and Origin. Writes also check CSRF and the current viewer and recheck control after asynchronous work. LAN clients have the same authorization requirements.
- The panel and helper listen on loopback. VNC uses a private mode-0600 Unix socket. ICE still checks address ranges, authenticated STUN, and queue limits before accepting traffic. Public IPv6 has the same login requirements.
- A resumed session has one upstream, bounded output, and no replay of input, prompts, approvals, keystrokes, or old TCP data.
- The terminal uses fixed slots, a target token, and focus checks. User text stays out of shell commands. On-demand history and selection copy each had a 64 KiB limit at this revision.
- Forwarding permits four mappings, eight connections per mapping, single-use pairing, and time-limited recovery. Custom targets accept an IP literal and a port. They do not execute a user-provided shell command.
- Application versions remain pinned. No persistent application log, credential cache, or disk queue was added. Session persistence uses one writer and one dirty flag to avoid adding another pending promise chain for every request.
- Installation and recovery preserve the pinned dependencies and the user's Codex configuration. Git ignores workspace contents, runtime files, browser test environments, and build artifacts.

## Verification and deployment

- All 156 syntax checks, 169 Node tests, and 10 Python tests passed.
- All 49 cross-engine compatibility cases and 380 full Chromium cases passed. Chromium ran 190 cases each on phone and desktop layouts. See `docs/verification.md`.
- `npm audit` reported zero known vulnerabilities. Go `test -race`, `vet`, and `mod verify` passed. Unpublished issues and untested paths remain outside their coverage.
- Isolated `test:display` used real X11 and PTYs to check 26 key encodings, Chinese paste, and separate Enter. Codex itself was not launched.
- Isolated `test:pointer` used real Xvfb/x11vnc/noVNC and UDP/DTLS. VNC, canvas identity, and key and drag release survived a path change.
- `test:forward` used the actual Linux helper built from the same source with TLS/WSS/TCP and UDP/DTLS/SCTP. It covered 8 MiB transfers, half-close, backpressure, resume deadlines, IPv4/IPv6 targets, and revocation. Desktop management was simulated.
- The original panel process had received SIGKILL at 23:31:52. The desktop and Tunnel stayed running during panel recovery. Before restarting the manager with its new key allowlist, two virtual terminal windows, two tmux clients and one xclip process were moved into the desktop service's cgroup. The two persistent tasks retained their PIDs and start times. The terminal directory, login-state file, and preference digest remained consistent. The actual resolution stayed at 1600×2700. Public and loopback health checks, hashes of three public assets, and unauthenticated 401 responses on three private routes passed. No production login was created and no test input was sent.

## Follow-up and remaining limits

By November 6, newly opened terminal windows and the clipboard owner ran under an independent desktop execution service. Bounded panel recovery passed isolated lifecycle and systemd/Chrome checks. A race on the first resize was reproduced, guarded during startup and before the first frame, and retested with consecutive resizes on the same RFB connection. An Android Chrome user confirmed normal operation. See [lifecycle and recovery](../reliability.en.md), [compatibility](../compatibility.en.md), and [automated checks](../ci.en.md).

1. Input methods, native selection, clipboard, and fullscreen still needed real-device testing on iOS and iPadOS.
2. The source of the original SIGKILL remained unknown. Bounded recovery improved availability.
3. Same-host fixtures, protocol tests, and Linux WebKit cannot establish behavior across devices, carriers, real Windows or Mac helpers, or Cloudflare interruptions. Restarting processes after a host reboot is also distinct from recovering tasks that were only in memory.

## November 7, 2026 — UI hot updates and forwarding diagnostics

The first review covered asset publication, the private maintenance endpoint, authorization sources, and copying reports. Startup now checks assets before creating the login writer. File opens are nonblocking and reject links. Publication serializes updates and validates module paths. The maintenance endpoint rejects nonprivate directories and an already running instance. The offline cache retains at most four generations. Diagnostics use a fixed set of error codes and never serialize arbitrary API objects.

Isolated tests showed that syntax errors, missing files, FIFOs, symlinks, oversized assets, and concurrent updates all preserved the current release. Versioned resources still required the usual HTTP login and path checks. Real loopback TCP/WebSocket tests kept the same forward and reverse connections across publication, retained the login, and sent no terminal input. Desktop behavior used a fixture. Actual Xvfb/Codex/Cloudflare deployment was outside this test. Serial support was implemented and reviewed in the second phase.

## November 7, 2026 — second review of reverse serial forwarding

We reviewed serial settings, capability negotiation at pairing, local confirmation, the scope of a resumed grant, bridging, child-process cleanup, and role permissions.

| Priority | Issue | Fix and test |
| --- | --- | --- |
| P2 | A blocked driver write could hang helper I/O indefinitely. | Serial I/O runs in a child process with a five-second open deadline and a 15-second write deadline. On timeout the helper closes the endpoint, terminates the child, and waits for it to exit. A non-reading simulated device confirmed that both endpoints finished and no old bytes were retried. |
| P2 | If the helper was killed while the child was inside a driver call, EOF on stdin alone could not guarantee exit. | The Unix child watches for a change of parent. The Windows child waits on a handle to the actual parent process. An isolated Linux subreaper test killed a simulated parent, confirmed the child exited independently, and reaped all descendants. Windows and Mac runtime behavior still needed real-device testing. |
| P2 | An old helper might not support serial. A changed device, baud rate, DTR, or RTS at resume would also exceed the original approval. | The server checks the separate serial capability before consuming the pairing code. Resume checks the protocol and every serial setting. Mixed-in TCP addresses or ports, ordinary files, control characters, and invalid communication parameters are rejected. TCP `--allow-reverse` cannot substitute for the serial `YES` confirmation. |
| P2 | Closing a device on normal client EOF could report a serial error. | The helper marks a normal shutdown before reaping the child. Tests confirmed that ordinary FIN produces no device-error record, while an actual disconnect can still be reported. |
| P2 | Concurrent clients could mix device commands. The redacted report also implied that the eight-client TCP limit applied to serial. | Each serial mapping accepts a single client and the helper enforces an exclusive lock. The UI and report show the single-client limit and omit paths and device names. |

In the first full browser run, 418 cases passed and two offline-cache assertions still expected 14 assets. The new public diagnostics module brought the fixed set to 15. Both layouts passed after the assertions checked the exact set, the diagnostics module, and the common version. Offline behavior and exclusion of private assets still worked.

Host, Origin, CSRF, temporary-account visibility, and grants retained on lock kept their existing semantics. The changes added no persistent device queue, content log, or password file. The real Linux helper covered refusal, the requirement for separate serial approval, deferred open, a missing device, child cleanup, and explicit stop. A real Linux PTY checked raw-byte transfers through the serial library. Physical USB serial hardware, DTR/RTS, and Cloudflare deployment were outside this check.

Final results were 206 syntax checks, 239 Node tests, 12 Python tests, and Go race, vet, and module verification. Both repaired assertions in the 420-case browser suite passed on rerun, as did ten separate serial, hot-update, and reverse-device cases. Four `CGO=0` builds succeeded for Windows x64/ARM64 and Mac Intel/Apple Silicon, as did both Mac ZIP packages. Production was not reloaded or deployed. Development artifacts, test configuration, and runtime data stayed out of Git.

## November 9, 2026 — repository-wide review

At `147d73f`, the review covered HTTP/WS and direct-service authentication, screen lock and temporary accounts, input delivery, TCP in both directions, serial, files and quotas, task and viewer lifetimes, browser state, the portal, builds, deployment, and CI. Four issues were reproduced in isolated directories and fixed separately. Locations in the table refer to the review baseline. No real password or Cloudflare entry was changed.

| Priority | Finding | Location and change proposed |
| --- | --- | --- |
| P2 | Old task environment variables overrode saved settings during maintenance. A session inherited the remote entry even though `.env` specified the home entry, and built helpers embedded the old server. Password reset could probe a stale port and Host and report failure after the password had already changed. | `scripts/build-forward.mjs:9` and `native/password-reset.mjs:134`. Use the same persistent configuration as deployment health checks and retain explicit build-address overrides. An isolated reset confirmed use of the wrong port and domain. |
| P2 | Helper builds replaced live files one platform at a time before publishing the manifest. A failure on a later platform left new files with old sizes or hashes. The download service rejected size mismatches, leaving the old download unavailable. | `scripts/build-forward.mjs:41` and `panel/forward-downloads.mjs:37`. Stage the whole release in a bounded version directory, publish it atomically, and keep the old release until commit. A synthetic compiler replaced the first binary and failed on the second, reproducing the stale manifest. |
| P2 | `.build.lock` had no crash recovery. A password reset could also leave an empty lock between creation and writing the PID. Repeated runs then failed until someone cleaned it up. | `scripts/build-forward.mjs:19` and `native/password-reset.mjs:62`. Use a kernel-backed lease and account for the old compiler, its children, and their staged files. Age alone is insufficient. Repeated tests with each empty lock confirmed the blockage. Reset did not call real systemctl. |
| P2 | Cloudflare prepare and rollback compared configuration outside the file lock. A manual edit made after the comparison could be overwritten by rename. The previous commit-time check missed this gap in `prepareLocal`. | `scripts/cloudflare-publication.mjs:62` and `scripts/portal-files.mjs:27`. Compare expected identity and bounded contents under the lease and immediately before commit, including deletions during recovery. An isolated Python wrapper inserted a manual edit before lease acquisition. Prepare overwrote it. All Cloudflare APIs were simulated. |

`7d6bf1b` standardized reads of persistent deployment settings. `64c86e8` built complete versions before publishing and retained previous downloads. `e4962f9` added kernel leases and supervised, terminated, and reaped compiler children. `2d1886c` checked expected contents inside the lease and before commit for preparation, rollback replacements and deletions, recovery records, and publication. Follow-up `0f37496` returned HTTP 410 if a version was retired after a client read its manifest. The current version remained available.

Fault injection confirmed preservation of the old configuration and manual edits. Real SIGKILL tests confirmed that compiler process groups and descendants were reaped before the lock was released. Real four-platform builds and download-hash checks joined `test:forward:publication` and the CI native job. These local checks did not run the Windows or Mac programs, publish to real Cloudflare, reset a production password, or reload production. See the [maintenance verification record](verification.en.md#november-9-2026--verifying-four-maintenance-tool-fixes).

A user confirmed that a phone screenshot initially appeared shifted because of pinch zoom. Native zoom was retained. Fixed side gaps after returning to normal scale and the tall footer on wide screens were addressed separately. Phone views dropped the outer margin and side card borders while respecting safe areas. Wide screens retained horizontal margins with a smaller footer. The terminal dropped its 240 px minimum height. A 320 px viewport with a configured portal no longer widened the page. The old layout reproduced a scroll width of 332 px. See [UI updates](../ui-updates.en.md).

All seven jobs in [GitHub Actions run 37](https://github.com/ptpt52/codex-on-cloud/actions/runs/42506417340) passed, including three-engine compatibility, full Chromium coverage, and native tests. The original suite had no coverage for the four maintenance and concurrency cases above.

## November 9, 2026 — repository review after reload (6830fa2)

`6830fa2` had been pushed and loaded on the home panel. The four helpers were rebuilt as `0.7.2+6830fa29e211`. A real public login verified diagnostics, the file directory, and four versioned downloads with SHA-256 values matching the manifest. The verification account then signed out. Only the panel and the migration-era files service linked by `PartOf` restarted. Desktop, actions, manager, and Tunnel retained their PIDs and start times. Main, aux1, and keeper pane identities were stable. Digests for `.env`, passwords, internal keys, the Tunnel token, and lock configuration matched. The review neither claimed desktop control nor sent input or changed a live Cloudflare route.

We revisited authentication, roles, screen lock, HTTP/WS and direct service access, session handoff and input delivery, forward and reverse TCP and serial, file protocols and quotas, desktop/tmux lifetimes, browser state and offline assets, portal registration, maintenance builds, deployment rollback, and CI. The previous four fixes and the retired-download fix still held. No P0/P1 was reproduced. The four P2 findings below were later fixed separately.

| Priority | Finding and evidence | Location and proposed fix |
| --- | --- | --- |
| 1, P2 | Deployment B could roll back A's pending publication after B's preparation was refused for a different domain. B set `prepared` before making the call and then ran global rollback. The real publication module with a substitute deploy executor revoked A's preparation and deleted its recovery record in an isolated test. The test needed neither concurrent timing nor Cloudflare requests. | `scripts/deploy.mjs:156`, `scripts/deploy.mjs:181`, `scripts/provision-cloudflare.mjs:28`. Lease the whole deployment and tie rollback to its operation ID and target. Moving the assignment until after success would miss an error after a partial commit. |
| 2, P2 | After the second `readConfig` returned, asynchronous handle closes still separated the final WSL snapshot from rename. An isolated FileHandle test changed `memory=4GB` to 12GB and added a comment. The function reported success while restoring 4GB and dropping the comment. | `scripts/wsl-network.mjs:86`. Check identity and bounded contents synchronously before replacement, use exclusive publication when the file was absent, and share a lease with cooperating writers. Windows editors need not honor a Linux lock. |
| 3, P2 | Interrupting `writeFile(wx)` before the PID was written could leave an empty `terminal.pid`. The actual terminal-only host rejected that lock twice in a temporary runtime directory, without starting tmux or touching production. | `native/terminal-host.mjs:42` and `native/terminal-host.mjs:71`. Use a kernel lease or an equivalent complete initialization protocol. Preserve the protection against taking over active private tmux or rebuilding tasks. Do not decide ownership from file age. |
| 4, P2 | WSL used its staging file as its lock. Killing a real isolated Node process after the temporary write preserved the old configuration but made two subsequent `updateWSLConfig` calls fail with `EEXIST`. Deployment could not reach normal service updates. Earlier tests covered active or unknown temporary files only. | `scripts/wsl-network.mjs:73`. Separate a verifiably released lease from bounded staging. Reclaim known leftovers under the lease, keep the fixed backup, refuse links, and never run `wsl --shutdown`. |

`133db0c` bound publication and rollback to an operation ID under a deployment-wide lease, including recovery when preparation's acknowledgment was lost. `2d2ec1c` synchronously compared the original WSL bytes after all asynchronous closes and conditionally published the update. In `3e027b2`, Node itself holds the terminal kernel lock and recovers an empty old PID record without taking over live tmux or depending on a Python helper's lifetime. `10bb077` recovered WSL staging under a Linux user lease, atomically created the fixed backup, and recognized leftovers after hard-link publication. Terminal-only installation and doctor now check util-linux/flock. A real missing-Python failure in the file helper still leaves the task host alive.

All 299 syntax checks, 415 Node tests, 24 Python tests, and four phone/desktop terminal-only browser cases passed. Real tmux, PTYs, and systemd cgroups covered empty-lock recovery, contention, independent file-service failure, host shutdown and crashes, and task ownership. Tests injected real SIGKILL during WSL backup/config writes and manual edits during final close, protected unrelated hard links, and checked same-domain and cross-domain Cloudflare rollback ownership and old recovery records. WSL ran on a Linux filesystem and Cloudflare used a simulated API. Production hosts and entries were untouched. See [second-round recovery verification](verification.en.md#november-9-2026--second-round-of-maintenance-recovery-fixes).

The initial reproductions used temporary directories and synthetic configurations. The empty-lock reproduction only tested refusal. None required stopping a production desktop or editing the user's Windows settings. See [post-reload verification](verification.en.md#november-9-2026--repository-review-after-push-and-panel-reload).

The baseline also passed 295 syntax checks, 398 Node tests, 24 Python tests, 638 full Chromium cases, and isolated native and protocol checks. All seven implementation-commit Actions jobs passed, including the three-engine matrix. A separate CI concern remained. About 14 minutes of compatibility tests ran before the full Chromium suite under a shared 35-minute budget. The review recommended splitting the jobs.

## November 7, 2026 — settings loading and terminal tests in f587660

A P2 regression affected settings after a font-size or window operation had left an old job in memory. Refreshing settings returned 503 or hit its eight-second timeout, but `renderDesktopSettings` in the new `finally` block immediately overwrote the error from `catch` with the old `job.message`. The parent revision retained the error. `f587660` incorrectly showed “Terminal display updated.”

Read errors now have their own bounded state and take precedence in rendering until the next read or explicit operation. Fields remain disabled while loading. Phone and desktop tests covered HTTP errors and timeouts, ordinary polling while the error is visible, and successful manual retry. They checked for extra saves, restarts, or terminal input.

The review covered the commit's four files. All 40 existing browser settings/history cases, 239 Node tests, 12 Python tests, and 206 syntax checks passed. The repaired settings UI passed 16 cases. Isolated real Xvfb/xterm/tmux/PTY checks retained pixel checks for black text on gray, 26 key encodings, session continuity, and auxiliary terminal targeting. One old negative control was removed because newer tmux could not reliably construct its precondition. These were local checks.

## November 9, 2026 — another repository review after push and reload (36cae6f)

`36cae6f` and the previous four recovery fixes had been pushed and loaded. The review covered HTTP/WS and direct-service authentication, screen lock and temporary accounts, terminal handoff and input delivery, forward/reverse TCP and serial, file protocols and quotas, task and viewer lifetimes, browser state and preferences, portal persistence, maintenance tools, and CI. No P0/P1 was reproduced.

### Fixed in this review

P2. Switching terminals over an existing connection could briefly send the status poll over HTTPS. While attaching the new PTY, the child reported `connecting`. The parent temporarily disabled direct reads, but four-second polling and the `online` event could still call `poll()` and issue an HTTP `/api/state` request. If HTTPS was unavailable, a healthy direct peer could appear offline or lose its controls. The [WebKit job](https://github.com/ptpt52/codex-on-cloud/actions/runs/42535445192) for the earlier docs commit `d2c8ce1` caught the race, so that run was not fully successful.

`panel/public/app.js` now cancels read-only polling at the start of a switch, refuses new polls while attaching, and waits for both the connection-state and management-capability messages. It resumes checks on either transport afterward. It does not replay the switch, paste, or any key. New fixtures paused just before the new PTY became ready and again between the connection-state and capability messages. A simulated network recovery in each interval produced an unwanted `/api/state` on the old code, on both direct and relay transports. Both cases now pass, including the original strict assertion that switching with HTTPS unavailable keeps the same peer and iframe and sends zero additional HTTP requests.

### Still open at the time

| Priority | Finding | Location and recommended change |
| --- | --- | --- |
| P2 | The deployment lease did not cover surviving installer children. The executor used `spawn(..., stdio:'inherit')` for npm, initialization, and service installation. Killing the Node parent released the lease on pipe EOF while the old step could still change dependencies, settings, or service files alongside a new deployment. | `scripts/deploy.mjs:62`, `scripts/deploy.mjs:112`, and `scripts/deployment-lease.mjs:7`. Have the lock holder supervise bounded installation steps and reap its own children before releasing the lease. User tasks independently owned by systemd, including the desktop and tmux, must survive. |

The real `deploy()` and default executor reproduced the race with fixed substitutes for systemctl and npm in a temporary directory. After the parent was killed, a second lease was obtained while the old npm could still write a temporary artifact. A Linux subreaper reaped all test descendants. The test installed no dependency, touched no production unit, and made no Cloudflare request. The existing operation-ID rollback protection still covered ordinary in-process exceptions.

A separate P3 recommendation was to split Chromium compatibility and full regression jobs so they would not share a 35-minute limit. See the [verification log](verification.en.md) for complete results, live task continuity, and Actions status.

## November 9, 2026 — isolating helper WebSocket errors (72955df)

A P1 affected the reverse TCP and serial control connection while waiting for initial local confirmation or renewed approval on resume. It lacked a WebSocket `error` listener. A malformed or oversized message from an authenticated paired client in this interval could raise an uncaught `WS_ERR_EXPECTED_MASK` or `WS_ERR_UNSUPPORTED_MESSAGE_LENGTH` and terminate Node, dropping unrelated views and mappings. The relevant message limit was 48 KiB. The initial review described all forwarding connections too broadly. Forward connections and confirmed reverse connections already had heartbeat error handlers, and reverse data streams had their own handlers.

`control()` in `panel/forward.mjs` now registers an error handler on connection and terminates only the affected WebSocket. Its existing `close` handler removes an unconfirmed grant or enters the original bounded recovery period. Pairing, resume scope, delivery rules, heartbeat timing, and resource limits retained their existing behavior. Errors are handled at the connection, without a process-wide exception handler.

Six real Node subprocess tests covered invalid and oversized frames during first reverse TCP pairing, first reverse serial pairing, and reverse TCP recovery. All six previously exited on an uncaught error. After the fix, HTTP and the process remained available, temporary-account scope was preserved, the affected grant was cleaned up or could resume, another TCP stream kept exchanging data, and no terminal input or desktop restart occurred. HTTP, WebSocket, and TCP were real. Desktop, PTY, and manager were fixtures. Serial cases tested pairing without opening hardware.

Two issues were recorded for later at the user's request.

| Priority | Open issue | Status at this revision |
| --- | --- | --- |
| P2 | An installer child could survive SIGKILL of its deployment parent and continue writing after the lease was released. | The preceding reproduction still applied to `scripts/deploy.mjs:62` and `scripts/deployment-lease.mjs:7`. |
| P2 | A network-interface enumeration error could prevent a WebRTC-enabled panel from starting and reaching its WebSocket fallback. | In `panel/rtc-network.mjs:33` and `panel/config.mjs:35`, this task process received `uv_interface_addresses` error 97 from `networkInterfaces()`. Turning off `WEBRTC_IPV6` still required IPv4 enumeration. A separate systemd unit on the same host enumerated interfaces successfully. This was insufficient evidence of missing IPv6 on the production host. |

## November 9, 2026 — six follow-up fixes after 9c2689b

After fast-forwarding from `9c2689b`, we addressed six findings in the requested order. No P0/P1 was reproduced. Items 1–4 were committed separately. Items 5 and 6 shared a test-tooling commit.

| Priority | Issue | Fix |
| --- | --- | --- |
| P2 | The HTTPS entry also accepted plain HTTP, and HTTPS responses lacked HSTS. | `341d68b` sends one-year HSTS on secure deployment responses. Only the private Tunnel entry trusts Cloudflare's `CF-Visitor`. HTTP receives a 308 redirect to the same allowed Host. A locally supplied header does not trigger a redirect. |
| P2 | Maintenance commands inherited old Codex task settings that overrode persistent `.env`. | `d42e0e6` makes saved deployment settings authoritative and removes inherited deployment variables. Isolated tests without `.env` can still supply an explicit environment. The WSL deployment decision also reads persistent settings. |
| P2 | A lease could be released before surviving installer children stopped writing. | In `9dadd0f` and `85e0f94` the lease holder starts commands directly and watches the parent on a separate control pipe. On parent loss it terminates the command group, adopts and reaps descendants, and releases the lease after they all exit. |
| P2 | Browser recovery tests forced detection and connection establishment into one strict six-second wall-clock limit. | `e3942b5` and `eef48dc` budget separately for three-second scheduling, two to six seconds of probing, one to two seconds of confirmation, and connection setup. They remove an assertion that remeasured the same deadline after polling had succeeded. |
| P3 | Isolated terminal-only tests inherited `FILE_AGENT_PORT`, conflicting with a deployed host. | `e6c3f5f` allocates separate panel, agent, files, and metrics ports and removes inherited deployment variables. Both the default and real systemd cgroup variants can run from an active Codex terminal. |
| P3 | Recovery tests depended on `/usr/bin/google-chrome`, and systemd 255 rejected an untargeted SIGKILL. | `e6c3f5f` uses pinned Playwright Chromium and `--kill-who=main` for the temporary unit's main process. The full Chromium suite has its own 40-minute CI job. |

Two test races were also fixed. `02c857f` used a real touch trajectory with time between events to verify local scrolling on mobile. `e22d1a6` paused real frame reports while delivering a stale scale report, making the ordering deterministic. Deployment tests checked both a child in the original process group and a detached descendant. Neither could write when a new lease became available.

Terminal input, pairing, file quotas, desktop/tmux lifetimes, and existing grants kept their original semantics. The public entry needed a panel reload for HSTS and routing changes. This round performed no deployment, reload, password reset, Cloudflare publication, or production terminal input. Interface enumeration remained an independent open P2.

## November 9, 2026 — three deployment-supervision fixes and recheck (0389cd5)

Reviewing the latest ten commits identified three further issues. Fix `e82c7c0` was pushed and the panel reloaded. See the [live verification record](verification.en.md#november-9-2026--deploying-and-verifying-the-supervision-fix-e82c7c0) for the deployed result and task continuity.

| Issue | Fix and verification |
| --- | --- |
| Using `inherit` at extra positions passed Node's internal descriptors 3/4/5, causing EINVAL on command standard streams. | `native/file-lock.mjs` explicitly passes descriptors 0/1/2. An isolated child checked stdin, stdout, and stderr byte for byte and verified that lease JSON stayed out of command output. |
| A timeout returned 124 and cleared the process before the old installer and detached descendants stopped writing. | `native/deploy_commands.py` now reaps the process group and adopted descendants on normal completion and timeout before replying or clearing process identity. On return of 124 the test checked the leader and detached descendant were both gone from `/proc` and a new lease was available. |
| `start_new_session=True` deprived password-prompting sudo of `/dev/tty`. | With a controlling terminal, commands now run in a separate process group in the same session. The supervisor hands them the foreground and recovers from an early SIGTTIN stop. Completion, Ctrl+C, or timeout restores foreground ownership and echo. Abnormal termination clears pending input. Commands without a controlling terminal retain a separate session. An isolated real PTY simulated a password reader with echo off, without invoking sudo or reading a real password. |

The interactive supervisor now finishes cleanup after EOF. A former 1.5-second release timer could kill it early. Protocol errors also request cleanup through EOF. A temporary test copy delayed cleanup by 2.2 seconds. It refused a competing lease beyond the old deadline and reaped every test process before exit. The lease remains held if a descendant cannot yet be signaled. A permission error no longer counts as successful cleanup, and the old process-group ID is not signaled again after the leader has been reaped. One bounded request may span multiple pipe reads, and an incomplete PID in a truncated list is never used as a target.

Five new core cases for standard streams, timeout, and TTY input, Ctrl+C, and timeout failed on the old implementation. After the fix, those five plus parent SIGKILL, slow cleanup, and fragmented requests all passed. The PTY tests now drain output to EOF after driver exit. Application versions, authentication, terminal input protocols, production tasks and configuration, passwords, and Cloudflare routes remained as before.
