# Tools for a first deployment

[简体中文](node-prerequisites.md) · **English**

Run these commands as the ordinary Linux user who will own the node. Ubuntu 24.04 is recommended. The installation uses systemd user services. On Windows, [prepare WSL](wsl.en.md) first.

## Check what is already installed

```bash
command -v node npm python3 git flock
node --version
npm --version
# Go is required only to build forwarding helpers
if command -v go >/dev/null 2>&1; then go version; fi
systemctl --user is-system-running
```

A user manager reporting `running` or `degraded` is reachable. The latter may exit with status 1. Check which units have failed. If the command cannot reach the bus, log in normally or over SSH as the deployment user. On WSL, [enable systemd](wsl.en.md#enable-systemd) first. Running npm with sudo will not repair the user session.

| Tool | Requirement | Used for |
| --- | --- | --- |
| Node.js and npm | Node.js 22 or newer. The example below installs 24.22.2. | Every node |
| Python 3, tmux, util-linux/flock | Ubuntu 24.04 system packages | Terminal sessions, the file service and deployment locking |
| Git and CA certificates | System packages | Cloning the project, identifying helper builds and downloading over HTTPS |
| Go | Exactly **1.26.4** | Building the forwarding helpers |
| Codex CLI | Install it and sign in yourself. The installer leaves the version you chose in place. | Required by the desktop installation check, optional in terminal-only mode |
| x11-utils, including xdpyinfo, xprop and xwininfo | Installed by `--install-deps` for desktop mode | Checking display readiness, desktop size and focus for Chinese input |

`--install-deps` installs the workspace's base apt packages. Install Node.js, Go and Codex separately when required. Check the installed versions. Ubuntu's default `nodejs` and `golang-go` packages may be older than the versions the project needs.

If a command is missing, look in the repository's `data/host-tools` directory first. The PATH example below works with an existing installation, too. Keep any runtime still in use by a systemd service.

## Install the base packages and get the source

```bash
sudo apt-get update
sudo apt-get install -y --no-install-recommends \
  git ca-certificates curl tar xz-utils python3 tmux util-linux
```

Clone your repository and change into its root directory. The [project README](../README.en.md) lists the repository address. Helper builds use the commit ID in `.git`, so use a Git checkout when building them. Run the remaining installation commands from that directory. An existing Node.js 22 or newer with a working `npm --version` is fine.

You can now use the one-command installer or follow the [manual deployment guide](manual-deployment.en.md). Install Python before starting `deploy`. The deployment lock calls Python before `--install-deps` can install system packages.

## Install a pinned version if a tool is missing

This example works for an ordinary user on Ubuntu x86_64 or ARM64. It installs each version in its own directory under the Git-ignored `data/host-tools`, limits downloads to 160 MiB and removes temporary files on exit. If the target directory exists, the script verifies the version and leaves it in place. By default it installs Node.js. To build forwarding helpers, change `tool_install_go=0` to `tool_install_go=1`. Both desktop and terminal-only nodes can run without Go if they do not build helpers.

```bash
(
  set -eu
  tool_install_go=0
  case "$(uname -m)" in
    x86_64)
      tool_node_arch=x64
      tool_go_arch=amd64
      tool_node_sha=48cc0e21e048790e54c0cf5749c2725005313d652651c40b7a21feb9697aaf75
      tool_go_sha=1153d3d50e0ac764b447adfe05c2bcf08e889d42a02e0fe0259bd47f6733ad7f
      ;;
    aarch64|arm64)
      tool_node_arch=arm64
      tool_go_arch=arm64
      tool_node_sha=eb187837a2230d4047161ac0be008584e16b46f726e9c9490ee35dc6b17d9ba8
      tool_go_sha=ef758ae7c6cf9267c9c0ef080b8965f453d89ab2d25d9eb22de4405925238768
      ;;
    *) echo 'This example supports Linux x86_64 and ARM64 only' >&2; exit 1 ;;
  esac
  tool_root="$PWD/data/host-tools"
  mkdir -p "$tool_root"
  tool_tmp=$(mktemp -d "$tool_root/install-XXXXXXXX")
  trap 'rm -rf -- "$tool_tmp"' EXIT

  tool_node_dir="node-v24.22.2-linux-$tool_node_arch"
  if [ ! -e "$tool_root/$tool_node_dir" ]; then
    curl -fL --retry 3 --connect-timeout 15 --max-time 300 \
      --max-filesize 167772160 \
      "https://nodejs.org/dist/v24.22.2/$tool_node_dir.tar.xz" \
      -o "$tool_tmp/node.tar.xz"
    printf '%s  %s\n' "$tool_node_sha" "$tool_tmp/node.tar.xz" | sha256sum -c -
    tar -xJf "$tool_tmp/node.tar.xz" -C "$tool_tmp"
    mv -T "$tool_tmp/$tool_node_dir" "$tool_root/$tool_node_dir"
  fi
  test "$("$tool_root/$tool_node_dir/bin/node" --version)" = v24.22.2

  if [ "$tool_install_go" = 1 ]; then
    if [ ! -e "$tool_root/go1.26.4" ]; then
      curl -fL --retry 3 --connect-timeout 15 --max-time 300 \
        --max-filesize 167772160 \
        "https://go.dev/dl/go1.26.4.linux-$tool_go_arch.tar.gz" \
        -o "$tool_tmp/go.tar.gz"
      printf '%s  %s\n' "$tool_go_sha" "$tool_tmp/go.tar.gz" | sha256sum -c -
      tar -xzf "$tool_tmp/go.tar.gz" -C "$tool_tmp"
      mv -T "$tool_tmp/go" "$tool_root/go1.26.4"
    fi
    test "$(GOTOOLCHAIN=local "$tool_root/go1.26.4/bin/go" env GOVERSION)" = go1.26.4
  fi
)
```

After installation, or after locating an existing installation, set PATH in your current Bash session.

```bash
case "$(uname -m)" in
  x86_64) tool_node_arch=x64 ;;
  aarch64|arm64) tool_node_arch=arm64 ;;
esac
export PATH="$PWD/data/host-tools/node-v24.22.2-linux-$tool_node_arch/bin:$PWD/data/host-tools/go1.26.4/bin:$PATH"
hash -r
node --version
npm --version
if command -v go >/dev/null 2>&1; then go version; fi
```

Check the versions before continuing. Set PATH again in future shells, or add the **absolute installation paths** to your `~/.profile`. A literal `$PWD` in a login profile changes with the working directory. Keep the Node.js installation on disk because the systemd user service records its path.

The Node.js checksums are for the `.tar.xz` archives in the [Node.js 24.22.2 checksum list](https://nodejs.org/dist/v24.22.2/SHASUMS256.txt). The `.tar.gz` archives have different checksums. The Go hashes come from the Linux 1.26.4 entries in the [official Go download metadata](https://go.dev/dl/?mode=json&include=all).

To use the same development environment in your system and web Bash sessions, put the absolute paths in your [shared Bash configuration](shell-environment.en.md). The tools you choose for an interactive shell can differ from the Node.js executable pinned for background services.

## Set up a node for a self-hosted relay

Run the steps on the node. The [node registration and recovery guide](selfhost-node.en.md) includes the commands.

1. Deploy the chosen workspace mode as an ordinary user and verify the local workstation.
2. Get a key for the node slug from the center administrator. Run `server:join` and enter the key at the hidden prompt.
3. If you need helpers, run `npm run build:forward` once the final entry URL is set.
4. Run `server:doctor`, sign in through the full node URL and check all four downloads under **Port forwarding**.

Use `--build-forward` during deployment when the final entry is already known. The installer checks the pinned Go version before changing services. You can also check with `--check --build-forward`. For a new self-hosted node, deploy first, join second and build last. This keeps localhost or an old node address out of the packages.

Rebuild and download the helpers whenever the entry changes. A build leaves running workstation services alone. An online node or a working terminal alone does not verify that the helper packages were published. Follow the [deployment checklist](deployment-checklist.en.md) for the full procedure. A center uses its [own installer](selfhost-server.en.md#install-the-center) to bootstrap pinned runtimes.

[Documentation](README.en.md) · [Deployment options](deployment.en.md) · [Operations and troubleshooting](operations.en.md)
