# Terminal-only workstations

[简体中文](terminal-only.md) · **English**

On a fresh deployment, `--mode terminal` provides the web terminal, multiple terminal sessions, history, file transfers and TCP forwarding without installing a graphical desktop. Use it locally, through SSH, with a single-node tunnel, behind a Cloudflare gateway or on a self-hosted center. [Deployment options](deployment.en.md)

## Install

Use an ordinary Linux account with systemd user services and Node.js 22 or newer.

```sh
npm run deploy -- --mode terminal --install-deps --enable-linger
```

Omit `--install-deps` if the dependencies are already present. The system packages are tmux, Python and util-linux. npm uses the lockfile and omits development dependencies and noVNC. Codex CLI is optional. If you want it, install it and sign in separately.

For source, Node.js, npm and Python prerequisites, see [Tools for a first deployment](node-prerequisites.en.md). To run initialization and service startup yourself, follow the [manual terminal-only installation](manual-deployment.en.md#web-terminal-only).

Open `http://localhost:36080` on the node. Credentials are in `secrets/credentials.txt`. See [Cloudflare](cloudflare.en.md) for domain options and tokens, [Gateway](gateway.en.md) or [Self-hosted node](selfhost-node.en.md) for multi-node access, and [WSL](wsl.en.md) for Windows hosts.

## Compare workspace modes

| Feature | Desktop | Terminal only |
| --- | --- | --- |
| XFCE, Xvfb, x11vnc and Xterm | Installed and running | Omitted |
| Web terminal, terminal management and history | Available | Available |
| Files, direct connections, relay fallback and TCP forwarding | Available | Available |
| Remote desktop clipboard and resolution | Available | Not applicable |
| Task host | `codex-cloud-desktop.service` | `codex-cloud-terminal.service` |
| Other core services | actions, manager, files, panel | manager, files, panel |

Signing in opens the terminal directly, regardless of a desktop preference from an older browser session. Private tmux owns the shell. The page and panel handle viewing, input and management.

### Check the mouse wheel in Codex

The private tmux server enables mouse support by default. `npm run deploy` also applies that default to an existing private tmux server. A running Codex process may have read the previous setting. Once your current task is finished, choose **Fullscreen** in `/tui`, exit the CLI and reopen the same conversation with `codex resume`. In the web terminal tools, set **程序翻页时的滚轮** (mouse wheel during program paging) to **自动** (Auto). Open a conversation long enough to scroll and turn the wheel over the terminal text. The toolbar should report **滚轮按程序原生方式滚动** (native program scrolling), and the conversation should move. If the foreground program has not enabled a usable mouse mode, Auto reports that it will send PageUp/PageDown instead.

## Lifetime of a session

Closing the page, reconnecting or updating the panel or manager leaves the original shell running. Explicitly ending a terminal, restarting its host service or rebooting the machine can affect tasks. The host remains up when all user terminals close. A new shell is created only on request. Old work is never resubmitted automatically.

Choose the workspace mode at first deployment. An existing desktop cannot be converted to terminal-only mode while running. The default limit is 4 terminals, configurable up to 8. See [terminal limits](deployment-config.en.md#terminal-limit), [service lifecycle and locks](reliability.en.md) and [isolated verification](verification.en.md).

[Documentation](README.en.md) · [Deployment options](deployment.en.md) · [Operations and troubleshooting](operations.en.md)
