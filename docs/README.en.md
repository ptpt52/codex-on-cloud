# Documentation

[简体中文](README.md) · **English**

Choose a workspace mode, an entry point and the features you need. Both desktop and terminal-only workstations support local access, Cloudflare and a self-hosted relay. Use your own accounts and credentials throughout.

## Where to start

| I want to… | Start here |
| --- | --- |
| Install a workstation for the first time | [Choose a deployment](deployment.en.md), read the [checklist](deployment-checklist.en.md) and [prepare the tools](node-prerequisites.en.md), then follow the guide for your entry point. |
| Run the installation commands one at a time | [Install a node manually](manual-deployment.en.md), then configure public access or enroll the node. |
| Have an AI assistant deploy a node, or verify a human installation | Use the [shared checklist](deployment-checklist.en.md) and [deployment verification](deployment-verification.en.md). Specify the mode, entry point and helper requirements. Assistants should read the [project instructions](../AGENTS.en.md) first. |
| Join a relay center that someone already operates | [Enroll or recover a node](selfhost-node.en.md). |
| Connect several nodes through my own public server | [Install a center](selfhost-server.en.md), [configure access](selfhost-admin.en.md), then [enroll the nodes](selfhost-node.en.md). |
| Use my Cloudflare domain | [Connect one node](cloudflare.en.md). For several nodes, continue to the [gateway guide](gateway.en.md). |
| Update a running workstation | See [maintenance and troubleshooting](operations.en.md) to find which services need to reload. |
| Reset a login or screen-lock password | [Identify which credential you need and reset it](access.en.md). |
| Diagnose a connection or transfer problem | Check [common problems](operations.en.md), the relevant feature guide and [verification at the actual entry point](verification.en.md). |

Run workstation commands as the regular Linux user who owns the deployment. Center installation commands use sudo. Replace example domains, IP addresses, usernames and paths with your own values.

## Installation and access

| Guide | What it covers |
| --- | --- |
| [Deployment choices](deployment.en.md) | Workspace modes, entry points, common combinations and their installation commands |
| [Manual node installation](manual-deployment.en.md) | System packages, npm dependencies, setup, starting user services and verification for both modes |
| [Deployment checklist](deployment-checklist.en.md) | A shared checklist for people and AI assistants, including final URLs, the four helper downloads and acceptance criteria |
| [Verify a deployment](deployment-verification.en.md) | Node and center checks, optional login and helper checks, and JSON reports |
| [Node prerequisites](node-prerequisites.en.md) | Pinned tools, PATH, and when you need Node, Go or system packages |
| [Terminal-only mode](terminal-only.en.md) | Installing and running a node without a graphical desktop |
| [Windows and WSL](wsl.en.md) | systemd, starting the distribution and mirrored networking |
| [Cloudflare access](cloudflare.en.md) | Your domain, token permissions and two ways to configure a Tunnel |
| [Cloudflare gateway](gateway.en.md) | Worker, Durable Object, node registration and choosing the shared default |
| [Migrate a domain to the gateway](gateway-migration.en.md) | Keep your old entry point, add a private backend, verify the move and roll back |
| [Install a self-hosted center](selfhost-server.en.md) | Public Ubuntu server, DNS, TLS, ports, updates and recovery |
| [Administer a center](selfhost-admin.en.md) | Public home page, administrator login, enrollment and node management |
| [Join a self-hosted center](selfhost-node.en.md) | Node installation, enrollment keys, reauthorization, leaving and recovery |

## Daily use and maintenance

| Guide | What it covers |
| --- | --- |
| [Using the workstation](usage.en.md) | Terminal tabs, renaming tasks, phone input, display settings and node URLs |
| [Browser preferences](browser-preferences.en.md) | Device-specific settings and settings shared on the server |
| [File transfer](files.en.md) | Uploads, downloads, name conflicts, temporary-account quotas, HTTPS and direct transfers |
| [Screen lock and temporary access](access.en.md) | Permissions, password prompts, forwarding rules and credential recovery |
| [Terminal shortcuts](shortcuts.en.md) | Input panel keys and sending scrolling or paging input to programs |
| [Shared Bash environment](shell-environment.en.md) | Align tools, PATH, locale and user settings across host and web terminals |
| [TCP port forwarding](forward.en.md) | Both directions of forwarding, AI prompts, Windows and Mac helpers and how to publish them |
| [Serial devices](serial.en.md) | Helper authorization, line settings, device permissions and hardware checks |
| [Direct and relayed connections](lan.en.md) | IPv4, IPv6, TURN, ports and network diagnostics |
| [Maintenance](operations.en.md) | Updates, status, logs, backups and troubleshooting |
| [Configuration reference](deployment-config.en.md) | Settings, where they are stored and which services use them |
| [Service recovery](reliability.en.md) | The lifetimes of the browser, panel and task host |
| [Updating the UI](ui-updates.en.md) | Publishing UI assets, matching versions and migrating the legacy file helper |
| [Windows Code signing policy](windows-signing.en.md) | Signatures, publisher identity, checksums and helper distribution |

## Development and further reading

- [Architecture and security boundaries](architecture.en.md)
- [WebRTC and connection recovery](network-protocol.en.md), [network reliability](network-reliability.en.md) and the [forwarding protocol](forward-protocol.en.md)
- [Tests and verification](verification.en.md), [CI](ci.en.md) and [browser compatibility](compatibility.en.md)
- [Legacy DNS switching](dns-switch.en.md) for existing single-node domains. For browser-based node switching, use the gateway or center guide.
- [Rank Cloudflare IPs by latency](cf-latency.en.md), a separate router tool.
- [License and third-party notices](licenses.en.md)
- [Historical archive](archive/README.en.md) for earlier tests, installations and design notes.

## Maintaining these documents

Keep user procedures in the feature guides and protocol parameters and limits in the development references. Chinese is the default. Each guide links to its English or Chinese counterpart. Update both when a command, feature or limit changes. Use relative links to the same-language page, and check version numbers against the lockfiles, scripts and CLI. Record test results with the environment they apply to. Keep deployment-specific domains, credentials, absolute paths and temporary artifacts out of the repository. Examples use placeholders.

[Deployment choices](deployment.en.md) explains the options. The [shared checklist](deployment-checklist.en.md) defines completion. [Deployment verification](deployment-verification.en.md) explains the command and report, while [tests and verification](verification.en.md) distinguishes development tests from real-device checks. For defaults see the [configuration reference](deployment-config.en.md). For updates and restarts use [maintenance](operations.en.md).
