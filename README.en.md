# Codex on Cloud

[简体中文](README.md) · **English**

Turn your Linux machine into a workstation you can use from a browser. Open a terminal, a graphical desktop or Codex from a computer, tablet or phone. Tasks stay on the Linux host when you close the tab or lose the connection. Reconnecting never resubmits a prompt or an approval.

Each workstation runs natively as one regular Linux user and has one administrator. You supply the machine, accounts, domain and credentials. It runs independently of the project author's infrastructure and does not require Docker.

## Choose a workspace and a way to connect

| Workspace mode | What you get |
| --- | --- |
| `desktop` (default) | XFCE desktop, web terminal, multiple terminals and file transfer. The installation checks require the Codex CLI. |
| `terminal` | Web terminals and file transfer without a graphical stack. The Codex CLI is optional. |

Either mode works with any of these entry points. A multi-node installation can mix both modes. Optional features include a screen lock, temporary accounts, TCP and serial forwarding, and WebRTC.

| Entry point | What you need | How you connect |
| --- | --- | --- |
| Local or SSH | A Linux node and, for remote access, SSH | Open `http://localhost:36080`. |
| [Single Cloudflare node](docs/cloudflare.en.md) | Your Cloudflare account, a domain and a Tunnel | Open the node's own HTTPS domain. |
| [Cloudflare gateway](docs/gateway.en.md) | A Worker, a Durable Object, a stable domain and a separate backend and Tunnel per node | Use `/__nodes/` to choose the default node for everyone using the gateway. |
| [Self-hosted relay center](docs/selfhost-server.en.md) | A public Ubuntu 24.04 server and a domain name | Select a node on the home page or open its permanent `/node/<slug>/` path. |

For one machine, local access, SSH or a dedicated domain is a good starting point. With several machines, a Cloudflare gateway lets you switch a shared default. A self-hosted center lets you open several node URLs independently. Tasks and files always stay on their original node.

The [deployment guide](docs/deployment.en.md) covers the combinations and commands. Use the [deployment checklist](docs/deployment-checklist.en.md) to verify your installation. A relay center has its own installer. If someone already runs one for you, follow the [node enrollment guide](docs/selfhost-node.en.md).

## Install your first node

You need Linux with systemd user services, Node.js 22 or later with npm, and Python 3.8 or later. See [tools and prerequisites](docs/node-prerequisites.en.md) for versions and PATH. For desktop mode, install your own Codex CLI first. Sign in when you want to use Codex. The installer leaves your CLI installation and configuration to you.

```sh
git clone https://github.com/ptpt52/codex-on-cloud.git
cd codex-on-cloud
```

Run **one** of these commands as your regular Linux user.

```sh
# Full desktop, including the web terminal
npm run deploy -- --mode desktop --install-deps --enable-linger

# Terminal-only workstation
npm run deploy -- --mode terminal --install-deps --enable-linger
```

Omit `--install-deps` if you already have the system packages. Use `--enable-linger` if services should run while you are logged out. Only these options need sudo. Supply Node, Go and Codex separately. If you need the forwarding helpers, [build and verify all four downloads](docs/deployment-checklist.en.md#3-build-and-publish-the-forwarding-helpers) after the final entry point is ready.

Prefer to check each step yourself? The [manual installation guide](docs/manual-deployment.en.md) walks through dependencies, setup, services, SSH and verification. For an existing workstation, follow [maintenance and troubleshooting](docs/operations.en.md).

Open `http://localhost:36080`. On the deployment host, read your login details privately from `secrets/credentials.txt`. For a remote host, run this command on your own computer first.

```sh
ssh -N -L 36080:127.0.0.1:36080 user@your-server
```

The panel and helper listen on loopback. VNC uses a private Unix socket. You can keep both port 36080 and VNC closed to the internet.

After installation, enrollment or an update, run `npm run verify:deployment`. Add `-- --forward` if you need helper downloads, or `--login` to check the account explicitly. Complete the manual checks listed in the [verification report](docs/deployment-verification.en.md).

## Connect your own domain

- **One Cloudflare node.** Store your API token privately in `secrets/cf_token` (mode 0600), then run `npm run deploy -- --domain desk.example.com --zone example.com`. The [Cloudflare guide](docs/cloudflare.en.md) also covers token permissions and setup through the dashboard.
- **Several Cloudflare nodes.** [Set up the gateway](docs/gateway.en.md), then register each node. Switching nodes in the browser doesn't need a Cloudflare management token. To keep an existing dedicated domain during the move, follow the [migration guide](docs/gateway-migration.en.md).
- **An existing self-hosted center.** Obtain a node enrollment key and follow [the joining procedure](docs/selfhost-node.en.md) to run `server:join`. The center supplies public access and TLS. To operate your own center, start with [center installation](docs/selfhost-server.en.md).

Replace example domains, IP addresses and usernames with your own. Build the TCP and serial helpers at the final entry point using Go 1.26.4. See [publishing the helpers](docs/forward.en.md) and the [credential reference](docs/access.en.md) for the differences between enrollment credentials, a workstation password and a helper key.

## Use and maintain the workstation

[Using the workstation](docs/usage.en.md) · [File transfer](docs/files.en.md) · [Access control](docs/access.en.md) · [Port forwarding](docs/forward.en.md) · [Maintenance](docs/operations.en.md)

For the Windows helper's publisher, signature checks and distribution from a self-hosted node, see the [Code signing policy](docs/windows-signing.en.md).

Paste and Enter are separate actions. Use Ctrl+Shift+V to paste in a terminal. Routine updates preserve the process that owns your tasks. After the panel restarts, helpers rebuild their mappings from saved rules and clients reopen interrupted TCP connections. UI assets can be published while the panel runs. Documentation changes take effect without restarting services.

Reinstalling over a live workstation cannot switch its mode. The workstation runs with the deployment user's filesystem permissions. Nodes under the same origin must trust one another. Keep credentials, workspaces and runtime state out of Git.

## Ask an AI assistant to deploy it

Coding assistants that support `AGENTS.md` can read the [project instructions in English](AGENTS.en.md). With other assistants, explicitly ask them to read the instructions and the [shared checklist](docs/deployment-checklist.en.md). Fill in your choices in this example.

```text
Read AGENTS.md and docs/deployment-checklist.en.md before deploying this repository.
Workspace (for a node): desktop or terminal.
Entry point: local/SSH, single Cloudflare node, Cloudflare gateway, existing self-hosted center, or new self-hosted center.
TCP/serial forwarding helpers: required or not required.
Domain and node slug: use my values; reuse the saved settings for an existing installation.
Read credentials from private files or interactive input. Keep them out of chat and logs.
Verify the actual entry point and each selected feature. If I need helpers, build and check downloads for all four platforms.
Run verify:deployment and read the manual checks. For JSON use npm run --silent verify:deployment -- --json. Add --login and --forward when requested.
List any unfinished, unverified or user-operated steps. Report what worked on the actual deployment.
```

Human operators use the same checklist. Verify the actual device and network regardless of how the deployment was performed.

[Documentation index](docs/README.en.md) · [Configuration reference](docs/deployment-config.en.md) · [Architecture and security](docs/architecture.en.md) · [Tests and verification](docs/verification.en.md) · [License](docs/licenses.en.md)
