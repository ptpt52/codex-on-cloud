# Deployment checklist

[简体中文](deployment-checklist.md) · **English**

Use this checklist whether a person or an AI assistant carries out the installation. [Choose the deployment](deployment.en.md), follow the guide for that entry point, then check the features below on the actual installation.

## 1. Confirm the scope

For an existing installation, look up the following choices in the saved configuration and services. Keep credentials and private configuration out of transcripts and logs.

| Decision | What to establish |
| --- | --- |
| Role | Workstation node or self-hosted relay center. They are installed separately. |
| Workspace | Choose `desktop` or `terminal` for a new node. An existing node keeps its mode. A center on its own has no workspace mode. |
| Entry point | Local/SSH, one Cloudflare node, a Cloudflare gateway, or a self-hosted center. Record your domain and node path. |
| Forwarding helpers | TCP and serial use the same helper. If users need it, include building, publishing and checking the downloads. |
| Other features | Choose which features to verify, such as file transfer, screen lock, temporary accounts, WebRTC, TURN and startup at boot. |

- Use a regular Linux account with working systemd user services. Check Node/npm, Python, tmux and the other [prerequisites](node-prerequisites.en.md). Desktop mode needs the Codex CLI. Building the helpers requires Go 1.26.4.
- Clone the repository with Git, keep `.git`, and check the repository, branch and commit. Helper builds derive their identity from the Git commit. A source ZIP alone cannot supply it.
- Bring your own domain, accounts, certificates or enrollment credentials. Keep the Cloudflare API token in `secrets/cf_token` (0600) by default. Enter a self-hosted enrollment key at the hidden interactive prompt. See the [credential reference](access.en.md).
- For an existing instance, check the worktree, mode and entry point. Keep passwords, tasks, v2 helper keys and rules. `npm run deploy -- --check` inspects the environment without starting services. Public access and helper downloads have separate checks.
- For a new node, run `deploy` or [install manually](manual-deployment.en.md) in order: dependencies, initialization, checks, user service installation, startup and verification. `native:install` installs units; starting them is a separate step. `setup` keeps an existing `.env` even if you supply the URL or username again.

## 2. Complete the steps for the selected entry point

| Entry point | Procedure | What the helper must reach |
| --- | --- | --- |
| Local/SSH | Install the workstation. Establish SSH forwarding if needed. | The forwarded localhost URL on the helper computer |
| Single Cloudflare node | Install the workstation, configure your Tunnel and domain, then verify HTTPS. | The node's actual HTTPS domain |
| Cloudflare gateway | Prepare the gateway, install each node and its dedicated backend, run `gateway:join`, then check identity and switching. | The stable gateway domain and the authorized node identity |
| New self-hosted center | Install the center, issue a node authorization, install each node, run `server:join` and then `server:doctor`. | The complete URL, such as `https://desk.example.com/node/node-a/` |
| Existing center | Install your node, obtain its authorization, run `server:join` and then `server:doctor`. | The full node path assigned by the administrator |

Follow the guide for [Cloudflare single-node access](cloudflare.en.md), [the gateway](gateway.en.md), [center installation](selfhost-server.en.md) or [node enrollment](selfhost-node.en.md). Center installation uses sudo. Run node npm commands as the regular deployment user. Supply your own domain and credentials.

Finish setting up the final entry point before building helpers. A manifest pointing to localhost, an old domain or the center root cannot verify enrollment at a different URL. If the entry point changes, publish again and copy the key from the target node. The same Windows release can serve several entry points.

## 3. Build and publish the forwarding helpers

A plain `npm run deploy` does not build helper downloads. If you selected forwarding, choose the command that fits your entry point.

```sh
# Final entry known: install or update the workstation and build all four helpers
npm run deploy -- --build-forward

# After gateway:join or server:join: build only the helpers for the final entry
npm run build:forward
```

For a new dedicated Cloudflare node, you can append `--build-forward` to its deployment command. For a gateway or self-hosted center, join first and build afterwards. Build in the **workstation node's checkout**.

- Verify the pinned Go version and the build exit status. A missing compiler, failed publication or message saying that downloads are not ready leaves this step open.
- Sign in at the **actual node URL** and open Port forwarding → Download helper (端口映射 → 下载助手). Check Windows x64, Windows ARM64, Mac Apple Silicon and Mac Intel. All four should show the expected build and a SHA256 digest. Download and check the package for the target machine.
- Check that the manifest and key identify the final node. Self-hosted URLs must include the full node path. On Mac, `--version` also shows the embedded download entry point. Windows takes the URL from the key. For a project-signed Windows helper, check the publisher and the digest of the signed bytes. See the [Code signing policy](windows-signing.en.md).
- Check reachability from the helper computer, including any outer Access policy.
- Start the downloaded helper there, enter the key for its slot, verify the control node printed by the helper and its online status in the browser, then exercise a real TCP or serial rule. If the target device is unavailable, record package publication and device verification separately.

Updating the server leaves previously downloaded programs on users' computers. Download and run the new build when the helper changes. Routine v2 upgrades retain keys and rules. See [the helper guide](forward.en.md) for first launch on Mac and the legacy key migration exception.

## 4. Check the deployment before handing it over

On each node, run `npm run verify:deployment`. Use `npm run verify:deployment -- --forward` for helper verification and add `--login` when explicitly checking the real account. [Deployment verification](deployment-verification.en.md) covers the center command, JSON output and detailed checks. An exit code of `0` completes the automatic checks. Continue with the relevant manual checks below.

| Item | What to verify |
| --- | --- |
| Workstation | Services for the selected mode and entry point are running. The actual node's `/readyz` returns the expected identity and `ok`, `host` and `files` are true. |
| Center-only deployment | Follow [center verification](selfhost-server.en.md). Check the dedicated loopback listener, Caddy route-authorization connection/concurrency limits and timeouts, HTTPS, the home page, `/admin/` and each selected relay feature. Record any migration warning about a shared listener. Node and helper checks apply to the nodes themselves. |
| Actual entry point | Check the final domain, full node path and HTTPS certificate. For a self-hosted installation, test the node in addition to the center root and `/healthz`. |
| Login and tasks | Sign in with the workstation account. Verify the intended desktop or terminal and that reconnecting returns to the same task. Keep paste and Enter separate. Avoid typing test text into a working terminal. |
| Codex scrolling | On a terminal-only node with Codex installed, test native scrolling and automatic fallback in full-screen Codex through the actual web entry point. See [terminal-only mode](terminal-only.en.md). |
| Shared development environment, if selected | Apply the [shared Bash configuration](shell-environment.en.md) and reconcile prior declarations. Compare the tool paths, versions, locale and requested user settings in new host and web shells. Confirm display isolation, the original task PIDs and that a browser reconnect keeps the existing environment. |
| Desktop, terminal and file handoff | Switch existing tasks from the desktop sidebar and check the input target. Pick a terminal in the web view, return to the desktop and check the actual window and tab. With fast switching enabled, check viewer reuse and the target on return. Rotate the input panel and check its draft and the preview for restoring cleared text. If using file transfer, copy a path and add it to a draft without sending it. In desktop mode, open the shared folder, minimize it and restore it. See [file transfer](files.en.md). |
| Transfer and draft protection | Check progress, cancellation and the actual file after cancellation. Simulate a draft storage failure and verify the in-app navigation prompt, copy/export and recovery. See [browser preferences](browser-preferences.en.md). |
| Helpers, if selected | Verify all four packages, the entry point and the build. Record target-machine connectivity and rule operation separately. |
| Other selected features | Exercise upload and download, administrator deletion, rejection of deletion by a temporary account, version conflicts and interrupted uploads. Test node switching and the selected direct, relay or TURN paths. Record the actual route if direct negotiation falls back to relay. |
| Handover | Report the entry point, mode, selected features, private credential **file locations**, completed verification and outstanding steps. Keep passwords, keys and tokens private. |

Report completion when every selected feature has passed its applicable checks. Mark unused options as disabled. If permissions, external resources or a real device are missing, identify the outstanding check and what would allow it to run. A process state, visible login page, successful `--check`, online-node indicator or mock test covers only part of the installation.

A center-only installation need not create a workstation or build helpers unless requested. See [verification on your installation](verification.en.md) for health URLs and test boundaries, and [maintenance](operations.en.md) for updates. Documentation changes need no service restart. Save drafts before refreshing an open page to load a new UI.

[Documentation](README.en.md) · [Deployment choices](deployment.en.md) · [Maintenance](operations.en.md)
