# Deploy on Windows with WSL

[简体中文](wsl.md) · **English**

The server runs inside WSL. You can use a Windows browser to connect to it. Enable systemd, use an ordinary Linux account and install a supported version of Node.js. Choose your workspace and entry in [Deployment options](deployment.en.md).

## Enable systemd

If WSL is new to this machine, open PowerShell as a Windows administrator. List the available distributions and install Ubuntu 24.04 using the name shown. Skip installation if you already have a distribution.

```powershell
wsl --list --online
wsl --install -d Ubuntu-24.04
```

Restart Windows if prompted. Create an ordinary Linux user the first time Ubuntu opens. Run `wsl --list --verbose` and check that your distribution shows VERSION 2. If an older version of WSL does not recognize the commands, follow [Microsoft's installation instructions](https://learn.microsoft.com/en-us/windows/wsl/install).

Run these checks inside Linux.

```sh
ps -p 1 -o comm=
systemctl --user is-system-running
```

PID 1 should be `systemd`. The user manager should report `running` or `degraded`. If systemd is disabled, run `sudoedit /etc/wsl.conf`. Keep your existing settings. Add the key to the existing `[boot]` section or create that section if needed.

```ini
[boot]
systemd=true
```

Save your work in **every running distribution** before running `wsl --shutdown` from Windows PowerShell. This stops the processes in all WSL distributions. Reopen the original distribution and repeat the checks. See [Microsoft's systemd guide](https://learn.microsoft.com/en-us/windows/wsl/systemd) for prerequisites and system packages.

## Install and start the workstation

Inside WSL, [prepare the Linux versions of Node.js, npm, Python and Git](node-prerequisites.en.md), then clone the repository. A location in your Linux home directory, such as `~/src`, gives configuration files and Unix sockets normal Linux semantics. Check that your shell runs the Linux tools rather than the Windows `node.exe` and `npm.cmd`. The example installs a terminal-only workspace.

```sh
npm run deploy -- --mode terminal --install-deps --enable-linger
```

For a full desktop, use `--mode desktop` and prepare your own Codex CLI. Login details are in `secrets/credentials.txt` inside WSL. Windows can connect through localhost. For a public entry, use a [Cloudflare domain](cloudflare.en.md), a [Cloudflare gateway](gateway.en.md) or a [self-hosted center](selfhost-node.en.md).

If you prefer [manual deployment](manual-deployment.en.md), complete each step, including npm dependencies, initialization, service installation and startup. `native:install` alone only installs the services.

Linger controls Linux user services. Windows controls when the WSL virtual machine starts and stops. A host or distribution restart ends existing processes. For unattended use, configure your Windows startup and keepalive arrangements, then verify what happens after closing the terminal and after rebooting Windows. [Microsoft's WSL systemd guide](https://learn.microsoft.com/en-us/windows/wsl/systemd)

## Mirrored networking and direct connections

In mirrored networking mode the installer checks the current Windows user's `.wslconfig`, adds `hostAddressLoopback=true` if needed and keeps a backup. Save your work and restart WSL for the setting to take effect. The installer leaves restart timing to you.

- `npm run deploy -- --check` inspects the configuration without writing it.
- `--skip-wsl-network` skips the adjustment and keeps your network settings.
- Keep your existing networking mode if you have no reason to change it. Relay access is available when a direct connection cannot be established.

Manual installation leaves this adjustment to you. If mirrored networking is active (check with `wslinfo --networking-mode` where available) and you need host loopback, merge the following into `.wslconfig` in your **Windows home directory**. Keep the existing sections and keys.

```ini
[experimental]
hostAddressLoopback=true
```

Windows reads `.wslconfig`. Each Linux distribution has its own `/etc/wsl.conf` for a different purpose. Save your work, shut down WSL, then reopen it to apply the change. See [Microsoft's configuration reference](https://learn.microsoft.com/en-us/windows/wsl/wsl-config).

The available modes depend on your Windows and WSL versions. You control system upgrades and your choice of Node.js installation.

## Troubleshooting order

1. Check sign-in and HTTPS/WSS relay access first.
2. Open **Connection status** and read the fallback reason. Check whether signaling failed or the UDP/DTLS connection failed after signaling.
3. Check the WSL networking mode, adapters, Windows browser permissions and UDP ports 40000–40015 on the selected node.
4. Test separately from another LAN device, over cellular and over public IPv6. A successful TCP request or ping does not verify a UDP connection.

See [Direct connections](lan.en.md) for network settings and [Verification coverage](verification.en.md) for the limits of the simulated Windows configuration tests. Windows and DrvFS behavior still require testing on the real system.

[Documentation](README.en.md) · [Deployment options](deployment.en.md) · [Operations and troubleshooting](operations.en.md)
