# Install a workstation node manually

[简体中文](manual-deployment.md) · **English**

This guide breaks the base installation performed by `npm run deploy` into steps you can verify as you go. Use it for a **new workstation node**. For an existing installation, see [maintenance](operations.en.md). A public relay server has a [separate installer](selfhost-server.en.md).

The package commands below are for Ubuntu 24.04. On another Linux distribution, install the equivalent packages and ensure that systemd user services work.

Use the [deployment checklist](deployment-checklist.en.md) to choose a mode, final entry point and forwarding helpers. Complete each step before proceeding. Once the local workstation is running, follow the guide for your domain, gateway or self-hosted center.

## 1. Prepare the user, source and tools

Follow [node prerequisites](node-prerequisites.en.md) to install Git, Node.js 22 or later with npm, and Python 3.8 or later. Clone the repository and enter its root directory. Building forwarding helpers also requires Go 1.26.4. Desktop mode requires your own installation of the Codex CLI. Run npm as the regular Linux user who will own the workstation. The system package and linger commands below use sudo.

```sh
id -un
node --version
npm --version
python3 --version
systemctl --user is-system-running
```

The user manager should report `running` or `degraded`. A degraded manager may exit with status 1. Check its failed units separately. If you see `Failed to connect to bus`, log in as the deployment user locally or via SSH and try again. On WSL, [enable systemd](wsl.en.md#enable-systemd) first. Running npm with sudo would install the workstation for the wrong user.

Each Linux user has one set of service names. Keep the repository and tool directories at their installed paths because the services refer to them by absolute path.

## 2. Choose a mode and install its dependencies

Run the commands for **one** mode in this checkout.

### Web terminal only

```sh
sudo apt-get update
sudo apt-get install -y --no-install-recommends tmux python3 util-linux
npm ci --omit=dev --omit=optional
npm run setup -- --mode terminal
```

### Full desktop

```sh
sudo apt-get update
sudo apt-get install -y --no-install-recommends \
  xvfb x11vnc xfwm4 xfdesktop4 xfce4-panel xfce4-settings xterm \
  tmux xclip xdotool thunar xauth x11-utils dbus fontconfig fonts-noto-cjk python3 util-linux
npm ci --omit=dev
npm run setup -- --mode desktop
```

Desktop mode uses the noVNC bundle checked into the repository. Run a full `npm ci` for development or to rebuild the bundle. Follow [Operations](operations.en.md#update-the-project) when updating dependencies on an existing node.

Both modes initially use `http://localhost:36080`. For a new node with a known dedicated HTTPS domain, append `--origin https://desk.example.com` to the selected `setup` command, then [connect the Tunnel](cloudflare.en.md#connect-an-existing-tunnel-manually). For a gateway or self-hosted center, start with the local entry point. `gateway:join` or `server:join` writes the final settings.

`setup` creates `.env`, private files under `secrets/`, the workspace and helper slots. It preserves an existing `.env` and passwords. To update an existing installation, use the maintenance procedure. Repeating `setup` with `--origin` or `--username` will keep the stored values.

## 3. Check, install and start the user services

```sh
npm run native:doctor
npm run native:install
```

Resolve any errors from `native:doctor` first. `native:install` installs the systemd user services. They start in a separate step. Check PATH before installation because the services use the Node and tool paths from the installer environment.

If services should survive logout and run at boot, enable lingering once.

```sh
sudo loginctl enable-linger "$(id -un)"
loginctl show-user "$(id -un)" --property=Linger
```

Confirm `Linger=yes` if you chose this option. Start the workstation and inspect its status.

```sh
npm run native:start
npm run native:status
```

For the default local entry point, check readiness with this command.

```sh
curl -fsS --max-time 15 http://localhost:36080/readyz
```

If you set `https://desk.example.com` during `setup`, send the configured Host in the loopback request.

```sh
curl -fsS --max-time 15 -H 'Host: desk.example.com' http://127.0.0.1:36080/readyz
```

Replace the Host with your configured domain, including its port when nonstandard. This checks local readiness. After connecting the public entry point, check HTTPS, the Tunnel and login using the real domain and the complete node path.

In the `/readyz` response, `ok`, `host` and `files` should all be true. If startup is still in progress, repeat this read-only check shortly. For a persistent failure, inspect the service logs. Restarting the task host can terminate tasks.

| Mode | Core user services that should be running |
| --- | --- |
| `terminal` | terminal, files, manager, panel |
| `desktop` | desktop, actions, files, manager, panel |

Each unit has the prefix `codex-cloud-` and suffix `.service`. A local or SSH-only installation can run without a Tunnel. `native:start` starts the configured services. Install cloudflared and configure a domain separately if needed. Starting services never submits a Codex task.

## 4. Log in and connect the final entry point

Read `secrets/credentials.txt` privately on the host. Check `.env` for the actual address. For a local workstation, open `http://localhost:36080`. If the workstation is on another machine, establish an SSH tunnel **on your client computer** and leave it running.

```sh
ssh -N -L 36080:127.0.0.1:36080 user@your-server
```

Open the localhost address in the client browser. If you change the local port, also check the allowed Host in the [configuration reference](deployment-config.en.md). The panel and VNC ports can stay closed to the internet.

| Final entry point | Next step once local readiness passes |
| --- | --- |
| Local or SSH | Keep the current entry point and proceed to verification. |
| Dedicated Cloudflare domain, dashboard-managed Tunnel | [Connect an existing Tunnel manually](cloudflare.en.md#connect-an-existing-tunnel-manually). |
| Dedicated Cloudflare domain, API-managed Tunnel | Follow [automatic single-node setup](cloudflare.en.md#configure-a-single-node-automatically). Supplying `--origin` alone will keep the existing binding. |
| Stable Cloudflare gateway | Give each node a separate Tunnel backend, then [configure the gateway and register the node](gateway.en.md). |
| Existing self-hosted center | [Enroll the node](selfhost-node.en.md). Run center installation scripts only on the center host. |

Manual installation skips the WSL network adjustments in the deployment command. If you use mirrored networking and need LAN connectivity, [check the Windows settings](wsl.en.md#mirrored-networking-and-direct-connections). Save tasks before restarting the distribution.

## 5. Build the helpers and verify the installation

If you need TCP or serial forwarding helpers, run `npm run build:forward` **after the final entry point is ready**. Follow the [shared checklist](deployment-checklist.en.md#3-build-and-publish-the-forwarding-helpers) to check all four downloads, the entry point, the build and the target device.

```sh
npm run verify:deployment
# Use this when forwarding helpers are required
npm run verify:deployment -- --forward
```

Add `--login` when you want to check the actual account. Read the [automatic report](deployment-verification.en.md#what-the-verifier-checks), then complete the [manual checks](deployment-checklist.en.md#4-check-the-deployment-before-handing-it-over).

For later updates, follow [maintenance](operations.en.md). `npm run native:stop` stops the workstation and its tasks. Documentation and browser refreshes require no such stop.

[Documentation](README.en.md) · [Deployment choices](deployment.en.md) · [Deployment checklist](deployment-checklist.en.md)
