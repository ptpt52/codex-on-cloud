# Deployment configuration reference

[简体中文](deployment-config.md) · **English**

`npm run setup` creates `.env` in the project root on first setup. Later deployments preserve the existing file. For normal runtime configuration, process environment variables take precedence over `.env`. Maintenance commands deliberately use the saved deployment as described below. See the [example environment file](../.env.example). Keep real configuration, credentials in `secrets/`, workspaces and runtime state out of Git.

## Terminal limit

```dotenv
# Includes the main terminal. Excludes the internal codex-host keeper session.
MAX_TERMINALS=8
```

The default is 4. Both workspace modes support integers from 1 to 8. Eight slots allow the main terminal and up to seven auxiliary terminals. The setting limits creation without preallocating terminals. An invalid value fails startup validation.

After changing it, run:

```sh
systemctl --user restart codex-cloud-manager.service codex-cloud-panel.service
```

Save browser drafts and refresh. Restarting manager and panel retains tasks in private tmux. Keep the terminal or desktop task host running. Lowering the maximum leaves existing terminals visible and usable until their users exit. New ones cannot be created while the count is at or above the new limit. After a panel restart, helpers rebuild mappings from saved rules and application clients reconnect old TCP streams.

On the first upgrade from an old desktop release with only four fixed slots, first run `systemctl --user restart codex-cloud-actions.service` to load eight-slot support. Then restart manager and panel as above. Restarting actions closes graphical terminal windows it owns. Their private tmux tasks continue. Reopen a window from terminal management to attach without resubmitting the command. A terminal-only node has no actions service. Later changes to `MAX_TERMINALS` on an updated desktop need only manager and panel.

## Server settings

Service names such as panel, manager, terminal, desktop, actions and tunnel below refer to `codex-cloud-<name>.service`. Restarting a task host ends its tasks. Schedule maintenance before changing host paths, modes or display settings.

| Setting | Default and values | How a change takes effect |
| --- | --- | --- |
| `DEPLOY_MODE` | `desktop` (default) or `terminal` | Set on a fresh deployment. An existing installation requires a separate migration to change mode. |
| `MAX_TERMINALS` | 4, range 1–8 including the main terminal | Restart manager and panel. The task host stays up. |
| `PUBLIC_ORIGIN` | `http://localhost:36080`, an HTTP(S) root URL | Restart panel. Update Cloudflare routing/DNS for public access and keep gateway members aligned with the permanent entry. |
| `ALLOWED_HOSTS` | Empty. Comma-separated exact Host values, optionally with port, without scheme or wildcard | Restart panel. The main entry host is already allowed. For an HTTPS entry, an allowed HTTPS host can accept same-origin logins. A gateway node can retain a dedicated domain here. Keep its private backend host off the list. |
| `ADMIN_USER` | `admin` | Restart panel. Change the password through password management. |
| `PANEL_PORT` | 36080, range 1024–65535 | Restart panel and update allowed local entry settings. A new tunnel uses a private Unix socket. Update a legacy TCP upstream if it uses the old port. |
| `AGENT_PORT` | 36902, range 1024–65535 | Legacy helper port. New installations use it for files unless `FILE_AGENT_PORT` overrides it. |
| `FILE_AGENT_PORT` | Defaults to `AGENT_PORT`, range 1024–65535 | Restart files and panel. Manager checks the task host separately. When migrating a live older host, choose a free port and retain its old helper. Errors do not fall back to the old files API. Both ports are excluded from forward mapping. |
| `WORKSPACE_DIR` | `./workspaces` relative to the project root | Root for tasks and file transfers. Coordinate the host and affected services. Existing tasks are not moved. |
| `RUNTIME_DIR` | `$XDG_RUNTIME_DIR/codex-on-cloud`, or `data/runtime/codex-on-cloud` when unset | Private sockets, locks and Xauthority. Moving it requires maintenance of the host and associated services. |
| `TZ` | Installer sets `Asia/Shanghai` | Restart services that need the new zone. Existing shells retain their environment. |
| `WEBRTC_ENABLED` | 1, accepts 0 or 1 | Restart panel. When disabled, traffic uses HTTPS/WebSocket relay. |
| `WEBRTC_LAN_ADDRESS` | Automatically selects a primary IPv4 and at most one alternate interface IPv4 | Restart panel. You may pin an assigned private, public unicast or carrier-shared IPv4 address. |
| `WEBRTC_IPV6` | 1, accepts 0 or 1 | Restart panel. Controls direct connections using public or explicitly configured VPN IPv6. |
| `WEBRTC_IPV6_ADDRESS` | Automatically selects a public IPv6 address | Restart panel. You can pin a public or VPN IPv6 address assigned to this host. |
| `WEBRTC_STUN_URL` | Ordinary nodes default to `stun:stun.cloudflare.com:3478`. An unconfigured self-hosted node uses its center on 3478. An empty value disables this discovery. | Restart panel. Browsers, nodes and helpers use it for IPv4 NAT traversal independently of the IPv6 setting. |
| `TCP_FORWARD_PORTS` | `*`, up to 16 comma-separated ports, or empty to disable | Restart panel. Management ports are always excluded. |
| `TUNNEL_EDGE_IP_VERSION` | `auto`, `4` or `6` | Restart tunnel. Controls the connection to the Cloudflare edge. |
| `TUNNEL_PROTOCOL` | [`failover`](cloudflare.en.md#automatic-failover) (Cloudflare default), `auto`, `quic` or `http2` | Restart tunnel. Also restart panel when entering or leaving failover mode. |
| `TUNNEL_DNS_SERVERS` | Empty, up to 3 comma-separated DNS server IPs | Restart tunnel. Requires working user and mount namespaces. Only tunnel DNS is overridden. |
| `TUNNEL_METRICS_PORT` | 36903, range 1024–65535 | Restart tunnel and panel. Diagnostics stay on loopback. |
| `TUNNEL_FALLBACK_METRICS_PORT` | 36905, range 1024–65535, only for `failover` | Restart tunnel and panel. Backup diagnostics stay on loopback. Both diagnostic ports are excluded from forwarding. |
| `DISPLAY_NUMBER` | 93, range 10–199, desktop only | Virtual display number. Schedule maintenance for desktop, actions, manager and panel. |
| `DESKTOP_SIZE` | `1600x3200`, dimensions 320–4096 each, desktop only | Initial size. Saved desktop settings take priority. Use server display settings for routine changes. |

Running services use their startup environment. Maintenance commands such as `npm run native:install` and `npm run native:start` use the persistent `.env` and ignore stale deployment values inherited from an old Codex terminal. Only isolated tests without `.env` use explicit environment values. After editing the file, reload the affected services.

See the [architecture reference](architecture.en.md#maintenance-commands-and-bounded-state) for deployment locking and child-process supervision.

`PORT` is a lower-level compatibility override and takes precedence over `PANEL_PORT`. Use just `PANEL_PORT` in ordinary deployments. `PATH`, `HOME` and `XDG_RUNTIME_DIR` belong to the host environment. Installing systemd units records absolute executable paths, so regenerate the units after moving Node.js. Host tools, installers and lockfiles control Node.js, Codex, cloudflared, frontend libraries and helper versions. A legacy `CODEX_VERSION` in `.env` does not control native upgrades.

## User development environment

Run `npm run shell:setup` explicitly to share `~/.config/shell/dev-env.sh` between system and web Bash sessions. It preserves an existing shared file, backs up startup files and inserts a bounded loader. Move development declarations from their old locations into the shared file yourself. Keep real personal shell settings out of the project's `.env` and Git. [Bash loading order, PATH, locale and rollback](shell-environment.en.md)

The web terminal follows the user's tool selection. Project helper tools are appended as a fallback. Background runtime paths and virtual desktop identities stay separate. Changes to shared configuration or initialization affect new shells. Existing tasks and their environment survive. Reconnection does not reload the shell. Deployment and recovery never run `shell:setup` or rewrite personal shell configuration.

## Entry settings managed by enrollment

`gateway:join`, `server:join` and their recovery procedures maintain these fields. They must match private node configuration. Follow the enrollment procedure when changing centers, domains or node identity.

| Setting | Purpose |
| --- | --- |
| `NODE_ID` | Stable 32-character hexadecimal node ID used to verify requests, sessions, drafts and downloads |
| `SHARED_ENTRY` | `1` for a shared Cloudflare root entry, set to `0` by self-hosted path enrollment |
| `ENTRY_BASE_PATH` | Defaults to `/`. Self-hosted nodes use `/node/<slug>/` for both assets and APIs. |
| `SELFHOST_NODE_CONFIG_FILE` | Private node credential configuration. Enrollment sets it to `./data/selfhost-node/connection.json`. |
| `SELFHOST_CA_FILE` | Local path to the public certificate for a private center CA. May be empty for a public CA. |

See [gateway migration](gateway-migration.en.md) for a standalone Cloudflare domain, or [node maintenance](selfhost-node.en.md#reauthorize-a-node-or-switch-centers) to reauthorize, switch or leave a center. A center stores its own configuration under `/etc/codex-selfhost` and does not take management settings from a node's `.env`.

## Secrets, system configuration and persistent settings

| Item | Storage or management | Application |
| --- | --- | --- |
| Administrator password | `secrets/panel_password`, use `npm run reset-password` | The reset procedure revokes previous logins. Keep passwords out of `.env`. |
| Internal helper secret | `secrets/agent_secret` | Panel, manager and helper/actions must agree. Coordinate rotation with those services. |
| Tunnel runtime token | `secrets/tunnel_token` | Restart tunnel. Keep the token out of arguments and logs. |
| Cloudflare API token | Private file such as `secrets/cf_token` | Used for configuration API calls. The running tunnel has a separate token. |
| Cloudflare hostname, DNS and tunnel routes | Deployment arguments and your Cloudflare account | Entry settings must match `PUBLIC_ORIGIN`. |
| Gateway enrollment and node directory | `gateway:join`, `data/gateway-node.json` and the gateway Durable Object | Persistent configuration and node credentials are separate from browser preferences. |
| Self-hosted node identity, CA and recovery records | `server:join` / `server:leave` and private `data/selfhost-node/` | Use the [join and recovery procedure](selfhost-node.en.md). Leave the credential files to it. |
| Center administration, FRP and TURN secrets | `/etc/codex-selfhost/` on the center | Separate from node passwords. [Center deployment](selfhost-server.en.md) |
| Screen lock, temporary accounts and device access | Corresponding management actions in the browser | Take effect according to the feature. Avoid editing live state files. |
| Shared desktop resolution | Server display settings, `data/desktop-settings.json` | Save and apply explicitly. Browser font size and zoom are independent. |
| WSL mirrored networking | `networkingMode` and `hostAddressLoopback` in the Windows user's `.wslconfig` | Deployment checks or adds loopback support. Save work and restart WSL to apply. |
| Run at boot | systemd user enable, loginctl linger and, on WSL, distribution startup | A host setting. The browser's keep-screen-awake option controls only its own screen. |

## Settings outside the deployment

Browser font size, zoom, width fitting, terminal history length, screen wake preference and collapsed panels belong to this browser. Terminal selection and drafts belong to the tab. Connection diagnostics, actual control ownership, active wake locks and online status are runtime state. [Browser preferences](browser-preferences.en.md)

The node-host and browser IP hints in **Connection status** belong to the browser and node identity. They are not written to `.env`. During a new negotiation, a node address present on a local interface can favor that interface, with at most one host socket per address family. External aliases only add target candidates on existing ports and require a real reachable forwarding path. [Manual hints, VPN addresses and reprobes](lan.en.md#address-hints-in-the-browser)

Each draft is limited to 32,768 characters, up to 9 drafts per node. One tab can persist up to 16 nodes and 2 MiB in total. These are browser draft limits. Center enrollment capacity is separate. File uploads, concurrent transfers, WebRTC ports and backpressure have code-enforced bounds. See [Files](files.en.md), [Networking](lan.en.md) and the [forwarding protocol](forward-protocol.en.md). The internal terminal keepalive session does not consume a `MAX_TERMINALS` slot.

[Documentation](README.en.md) · [Deployment options](deployment.en.md) · [Operations and troubleshooting](operations.en.md)
