# Choose a deployment

[简体中文](deployment.md) · **English**

Choose a workspace, then an entry point, then any optional features. Tasks run on the node you installed, whichever entry point you use.

| What you need | Where to start |
| --- | --- |
| Try the workstation locally or use existing SSH access | Either workspace with local or SSH access. No domain needed. |
| Reach one machine through your own domain | Either workspace with a single Cloudflare node |
| Use one root URL and choose a default machine in the browser | A Cloudflare gateway with any mix of workspaces |
| Bookmark or open several nodes independently without Cloudflare | A self-hosted center and nodes in either mode |
| Join someone else's existing center | Deploy only your node and follow the [joining instructions](selfhost-node.en.md). |

Run the commands on this page on the workstation node. For a center machine, use the separate [center installation guide](selfhost-server.en.md).

Human operators and AI assistants use the same [deployment checklist](deployment-checklist.en.md). The basic commands below do not build the optional forwarding helpers. If you need TCP or serial forwarding, [build the four packages and verify their downloads](deployment-checklist.en.md#3-build-and-publish-the-forwarding-helpers).

## 1. Choose the workspace

| Mode | Features | Dependencies | Choose it for |
| --- | --- | --- | --- |
| `desktop` (default) | XFCE, web terminal, multiple sessions and file transfer | Xvfb, x11vnc, XFCE, Xterm and X11 tools. Installation checks require the Codex CLI. | Graphical applications or a full desktop |
| `terminal` | Web terminal, multiple sessions and file transfer | tmux, Python and util-linux. Codex CLI is optional. | Command-line work without graphical components |

A desktop workspace includes a web terminal view you can switch to at any time. Choose `--mode terminal` at installation for the smaller workspace with no desktop components.

The installer saves the mode in `.env` and reuses it on subsequent runs. Passing `--mode` cannot convert an existing deployment. Use separate hosts or separate Linux users if you need both installations.

## 2. Choose an entry point

| Entry | Requirements | Running components | Browser URL |
| --- | --- | --- | --- |
| Local | No domain or Cloudflare account | Workspace and panel | `http://localhost:36080` |
| SSH forwarding | SSH access | Same as local | localhost after opening the SSH forward |
| Single Cloudflare node | Your domain, zone and tunnel | Adds cloudflared | The node's own HTTPS domain |
| Fixed Cloudflare gateway | Stable domain, Worker and Durable Object, separate backend domain and tunnel per node | cloudflared per node plus the gateway | One domain. Choose the default node at `/__nodes/`. |
| Self-hosted relay center | One public IPv4 address and a domain | Caddy, frps and coturn on the center, frpc on nodes | One domain with a permanent `/node/<slug>/` path for each node |

You can start a gateway with one node and add others later. A desktop node and a terminal-only node can share the same gateway while keeping their tasks and files local. For a single machine, a standalone tunnel works without a Worker.

### Compare the two multi-node entries

| | Cloudflare gateway | Self-hosted relay center |
| --- | --- | --- |
| What you operate | A Cloudflare account, Worker and Durable Object, with a backend hostname and tunnel per node | Your own public Ubuntu server, one domain, Caddy, frps and coturn |
| Node address | Fixed root URL, with `/__nodes/` selecting a global default | A separate `/node/<slug>/` per node |
| Administration | `/__nodes/` with the gateway password | `/admin/` with the center admin password |
| Node login | Each node's existing workstation account | Each node's existing workstation account |
| Everyday switching | No Cloudflare management token or DNS changes | No Cloudflare account or token |
| TURN | No general TURN configuration in this mode | The center issues short-lived credentials to online nodes |

Both entries keep tasks and files on their original machines. Nodes under the same origin must trust each other. Choose one primary entry per node. To change an existing entry, follow its join or recovery procedure so configuration and identity stay consistent.

## 3. Install a common configuration

Clone the repository and change into it. For a new deployment, omit `--install-deps` if system packages are installed and omit `--enable-linger` if services need not run after logout.

Install Node.js and npm separately. Building helpers also requires Go 1.26.4. `--install-deps` does not install these tools. See [first-time prerequisites](node-prerequisites.en.md) for installation and PATH checks.

The examples use the installer. To run `npm ci`, `setup`, `native:doctor`, `native:install` and `native:start` separately, follow [manual deployment](manual-deployment.en.md). Both methods use the same services and configuration. Avoid reinstalling dependencies under an active task.

### Desktop over localhost or SSH

```sh
npm run deploy -- --mode desktop --install-deps --enable-linger
```

Open localhost on the node. For a remote node, run this on your own computer first.

```sh
ssh -N -L 36080:127.0.0.1:36080 user@your-server
```

### Terminal only over localhost or SSH

```sh
npm run deploy -- --mode terminal --install-deps --enable-linger
```

Use the same local or forwarded address as for desktop mode.

### Desktop with a single Cloudflare node

Prepare your domain and private token file as described in [Cloudflare setup](cloudflare.en.md), then run:

```sh
npm run deploy -- --mode desktop --install-deps --enable-linger \
  --domain desk.example.com --zone example.com
```

### Terminal only with a single Cloudflare node

```sh
npm run deploy -- --mode terminal --install-deps --enable-linger \
  --domain desk.example.com --zone example.com
```

Both examples read `secrets/cf_token` by default. To manage the tunnel in the Cloudflare dashboard and keep only its runtime credential on the node, follow [manual tunnel setup](cloudflare.en.md#connect-an-existing-tunnel-manually).

### Mixed nodes with a fixed gateway

Choose a workspace mode for each machine and give each node a different backend hostname.

```sh
# On node A
npm run deploy -- --mode desktop --install-deps --enable-linger \
  --domain node-a.example.com --zone example.com

# On node B
npm run deploy -- --mode terminal --install-deps --enable-linger \
  --domain node-b.example.com --zone example.com
```

Follow the [gateway procedure](gateway.en.md) to deploy `desk.example.com` as the permanent entry, then run `gateway:join` on each node. Each machine keeps its own tunnel token and join credential. Everyday web switching does not need the Cloudflare management token. To migrate an existing standalone node, [add a private backend and verify it before retiring the old entry](gateway-migration.en.md). Keep the permanent gateway hostname separate from node hostnames.

### Multiple nodes on your own public server

Prepare a public IPv4 address, domain and Ubuntu 24.04 server. [Install the center](selfhost-server.en.md). In the [management page](selfhost-admin.en.md), issue one key per slug. On each node, [install the local workstation and run `server:join`](selfhost-node.en.md). Its entry is `/node/<slug>/`. Center installation uses sudo. Run the node's npm commands as an ordinary user. Existing Cloudflare or gateway state stays in place by default. Explicit `--switch-existing` saves panel recovery information first. `server:leave` can restore the former entry.

If client devices need forwarding, run `npm run build:forward` **after** `server:join`. Then verify the four downloads in the browser. A build made before joining would use the previous entry. [Node registration and helper publication](selfhost-node.en.md)

## 4. Select optional features

| Feature | Availability | How to enable it | Requirements and effects |
| --- | --- | --- | --- |
| Direct WebRTC | Either mode, all entries | Enabled by default. Set `WEBRTC_ENABLED=0` to disable. | Browser-to-node UDP reachability. Relay is the fallback. |
| Cloudflare Access | Single Cloudflare node or fixed gateway | Configure an Access application and policy | Adds a login outside workstation authentication |
| TCP forwarding | Either mode, all entries | Start the helper with a fixed slot key | Build with Go 1.26.4 after finalizing the entry. An outer Access login can block a helper. [Limitations](forward.en.md#limits-and-troubleshooting) |
| Serial forwarding | Either mode, all entries | Use a fixed helper key and configure the rule on the web page | The helper computer needs the device, driver and permissions. [Serial guide](serial.en.md) |
| TURN | Browser connections on a node registered with a self-hosted center | Uses short-lived credentials from the center | Open the center ports and test an actual relayed connection. This feature does not provide general UDP port forwarding. |
| Screen lock and temporary accounts | Either mode, all entries | Configure **Access and screen lock** | No additional service. Temporary accounts have limited privileges. |
| Fast switching with standby | Desktop mode | Enable it in browser tools. Off by default. | Keeps a desktop and a web terminal viewer ready, consuming extra resources. |

For example, install a terminal-only Cloudflare node with helper downloads:

```sh
npm run deploy -- --mode terminal --install-deps --enable-linger \
  --domain desk.example.com --zone example.com --build-forward
```

Running services at boot does not resubmit Codex instructions after reconnecting. Keep the machine powered, connected and awake.

## 5. Verify the installation

Run `npm run verify:deployment` for the node and actual entry. Add `-- --forward` when helpers are required. Centers have a separate role-specific command. [Verification options and JSON output](deployment-verification.en.md)

Use the [acceptance checklist](deployment-checklist.en.md#4-check-the-deployment-before-handing-it-over) to verify the actual node's `/readyz`, login, task continuity and every selected feature. A center homepage or an active process alone cannot verify a workstation. For helpers, check all four downloads and then run the helper on the intended platform. Record unfinished checks. An optional feature you did not select need not pass a test.

## Platforms and independent installations

- The workstation installer requires Linux and systemd user services. Ubuntu and Debian support automatic system package installation. On Windows, use [WSL with systemd](wsl.en.md). Mac and Windows browsers can connect as clients.
- A managed container without systemd requires its own process supervision, credentials, persistent volume and restart policy. The [archived container setup](archive/README.en.md) records one environment outside the supported installer.
- Give each installation its own checkout, Linux user, secrets and Cloudflare resources. Default systemd service names are fixed, so use one instance per Linux user.
- The default Worker name is `codex-cloud-gateway`. Cloudflare accounts are independent. For several gateways in one account, change `name` to a unique name in each private `data/gateway-build/wrangler.json` after each build and before publishing. [Publishing a gateway](gateway.en.md#2-publish-to-your-cloudflare-account)
- A public VPS center uses Caddy, frps, coturn and systemd. Docker is not required. [Center deployment](selfhost-server.en.md)

[Configuration reference](deployment-config.en.md) · [Operations and troubleshooting](operations.en.md) · [Documentation](README.en.md)
