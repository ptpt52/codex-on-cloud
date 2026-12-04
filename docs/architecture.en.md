# Architecture and security boundaries

[简体中文](architecture.md) · **English**

Each deployment serves one administrator and runs under its own Linux user in its own workspace. The client is a browser. Workspace mode and access method can be chosen independently. [Deployment options](deployment.en.md)

## Components

```mermaid
flowchart LR
    B[Browser] --> E[Local / SSH / Cloudflare / self-hosted center]
    E --> P[Authenticated panel]
    P --> M[Manager and fixed actions]
    P --> F[File service]
    P --> H[Task host and private tmux]
    M --> H
    H --> D[Desktop mode: Xvfb / XFCE / x11vnc]
    H --> T[Terminal-only mode: tmux / PTY]
```

The panel and helper listen on loopback. A public tunnel reaches the panel over a private Unix socket. VNC has no public TCP listener. A desktop deployment has its own display, Xauthority, D-Bus, XFCE settings and tmux socket, separate from the physical desktop. **The workstation has the deploying user's filesystem permissions. There is no additional Linux user or filesystem sandbox.**

## Lifetimes

The host owns tasks. The panel and browser own viewing and input connections. Closing a tab, changing networks or reloading the panel leaves the task running. Explicitly ending a terminal or restarting its host can affect the program. Reconnecting never launches Codex, resubmits input or repeats an approval. [Service lifecycle](reliability.en.md)

The browser's [view controller](../panel/public/view-lifecycle.js) tracks at most one active and one standby view. Each keeps its own generation, confirmed and pending target, connection capabilities, dimensions and history state. Switching swaps those records. Both foreground and background messages pass the same state checks. Mismatched sources or generations are discarded, and input stays restricted until a target switch is confirmed. The existing StreamSession handles network path reuse.

The [terminal attachment controller](../panel/terminal-attachment.mjs) manages the PTY viewer independently of the StreamSession connection and tmux task. If a terminal exits or attachment fails, the page keeps the read-only screen and authenticated connection. Choosing another terminal reuses the connection. An unattached viewer is retained for at most 60 seconds, then only the viewing connection is reclaimed. The user must select a terminal to attach again. Old attachment callbacks are discarded by generation. Input is rejected while unattached and is never queued for replay. Locking, signing out and takeover still revoke the entire viewing session.

Short-lived operations have separate owners. The [file controller](../panel/public/workbench-files.js) owns one transfer, directory reads, replacement confirmation and two time-limited download URLs. The [clipboard controller](../panel/public/workbench-clipboard.js) owns an explicit read and a clearable preview. The [page lifecycle](../panel/public/workspace-lifetime.js) cleans up on leaving. On return, the workspace revalidates identity and control. Operation results and directory refreshes are tracked separately. Leaving cancels unsubmitted work, keeps confirmed results and prompts the user to check submitted operations without a receipt. Signing out clears the file list and results. After reconnection, the next operation requires user action.

Desktop installations run desktop, actions, files, manager and panel. Terminal-only installations run terminal, files, manager and panel. Optional cloudflared and self-hosted frpc provide entries to the node. The center uses a different set of services and privileges from a workstation. [Center deployment](selfhost-server.en.md) · [Service lifecycle](reliability.en.md)

## Authentication and permissions

HTTP and WebSocket paths enforce login, Host, Origin and CSRF checks. Cookies are HttpOnly and SameSite=Strict, with Secure over HTTPS. The server persists session hashes and keeps internal secrets out of VNC and browser responses.

Control is bound to a login, page and viewer generation. After another page takes over, the old one loses input. The server enforces screen-lock and temporary-account permissions for terminals, frames, the clipboard, files and forwarding. [Access control](access.en.md)

Internal helpers accept fixed actions. They never splice browser input into shell commands. Pasting text and pressing Enter are separate operations. An unknown execution outcome is never retried automatically.

## Network paths

HTTPS/WSS provides login, control and relay. Where connectivity allows, WebRTC uses authenticated signaling, DTLS and a reliable, ordered data channel. A failed direct path can fall back to relay. Input must execute at most once across both paths. See the [network guide](lan.en.md) for candidates and the UDP range, and the [protocol reference](network-protocol.en.md) for framing and backpressure. A self-hosted center can issue short-lived TURN credentials to online nodes, restricted to its designated public IPv4 address and relay port range. Ordinary Cloudflare mode has no general TURN configuration entry.

The fixed gateway adds a Worker and a separate SQLite Durable Object. The object holds the dynamic node directory and default route. Terminal and file streams pass through the Worker, which verifies backend identity before forwarding. A node accepts the gateway's proxy credential only at its private entry, then checks browser Origin, CSRF and node identity. An old page or download cannot operate another node after a route switch. The gateway management page probes up to four nodes concurrently in one batch. Refreshing, navigating or selecting a node cancels the previous browser batch. The server independently caps actual probes and coalesces requests for the same node. [Gateway](gateway.en.md)

A self-hosted center serves HTTPS and path routing through Caddy. frps and frpc deliver requests to the node's loopback panel. Center administration and node login use separate authorization. The center holds neither node workspaces nor Codex credentials. Nodes enforce their own Host, Origin, CSRF and identity checks. [Center topology](selfhost-server.en.md#topology)

Under one domain, the management page and nodes share a browser origin. Cookie paths, node IDs, request checks and per-node service workers protect against accidental crossover. They cannot isolate malicious same-origin scripts. Register only mutually trusted nodes controlled by the same administrator.

## Stored state and limits

| Location | Contents |
| --- | --- |
| `.env` and `secrets/` | This installation's configuration and private credentials |
| `data/` | Bounded settings, identities, sessions, publication and recovery records, and build artifacts |
| `WORKSPACE_DIR` | The user's projects and the `transfer` directory |
| Browser | Bounded display preferences and tab-local drafts. No terminal recording. |
| Your Cloudflare account, if used | Tunnel and DNS, plus the Worker and Durable Object in gateway mode |
| Self-hosted center, if used | Private configuration in `/etc/codex-selfhost` and authorization state in `/var/lib/codex-selfhost`. Workspaces stay on nodes. |

Keep runtime data out of Git. Define bounds for every persistent state file, queue, upload and log. The current limit is 50 MiB per uploaded file and up to 8 terminals. Code enforces input and protocol limits. Private state uses a kernel lease, an expected-content check and atomic publication to protect concurrent manual changes. [Configuration reference](deployment-config.en.md)

Lockfiles and installers pin dependencies. Recovery neither upgrades them silently nor edits the user's Codex configuration. The [verification guide](verification.en.md) distinguishes real components from fixtures.

## Maintenance commands and bounded state

A supervisor helper holds `data/deploy.lock` and launches state-changing commands during a full deployment. If the Node.js deployment parent exits, receives a signal or crashes, the helper terminates and reaps the command process group and detached descendants before releasing its kernel lease. Another deployment can acquire the lock only after cleanup. Short read-only probes are bounded and run outside the deployment command queue.

The supervisor maps the maintenance process's stdin, stdout and stderr separately from the lease protocol pipes. With a foreground controlling terminal, a command shares the caller's session, uses its own process group and gets the foreground during execution. The supervisor restores the previous foreground and terminal attributes afterward, allowing sudo to read from `/dev/tty` without echo. Without a controlling terminal the command runs in a separate session. A timeout returns 124 after reaping children. Releasing a lease does not forcibly kill a supervisor still cleaning up on a fixed short deadline. The lease stays held until descendants that could not initially be terminated have exited.

Bounded local state goes through `scripts/state-files.mjs`, sharing the kernel lease, expected-content check and atomic commit. Each operation returns at most 256 KiB of output. The legacy `.portal-lock` and `.portal-next-v2` suffixes survive for lock-protocol compatibility. Keep live lock inodes in place and runtime files out of Git. See the [build and publication protocol](forward-protocol.en.md#build-and-atomic-publication) for separate supervision of forwarding builds.

[Documentation](README.en.md) · [Deployment options](deployment.en.md) · [Operations and troubleshooting](operations.en.md)
