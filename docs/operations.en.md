# Operations and troubleshooting

[简体中文](operations.md) · **English**

Run the node commands from the deployment directory as the ordinary Linux user who installed it. Keep the host powered, online and awake. The center uses separate system services and sudo commands. See [center maintenance](selfhost-server.en.md#install-the-center) when working on that machine.

## Check status

```sh
npm run deploy -- --check
npm run verify:deployment
npm run native:status
journalctl --user -u codex-cloud-panel.service -n 50 --no-pager
```

`deploy --check` checks the local environment. `verify:deployment` reuses the relevant environment checks and also tests the actual entry, node identity, UI revision and published helpers. Both commands leave packages, configuration and services as they are. Verification skips login by default. Even after automated checks pass, complete the manual items in the [verification report](deployment-verification.en.md).

| Entry | Additional checks |
| --- | --- |
| Standalone Cloudflare node or gateway member | Check the tunnel status and run `journalctl --user -u codex-cloud-tunnel.service -n 50 --no-pager`. |
| Node on a self-hosted center | Run `npm run server:status` and `npm run server:doctor`. Check the full `/node/<slug>/` path. |
| Self-hosted center | In the center checkout run `sudo ./scripts/selfhost-server.sh status`. |

## Update the project

From the node directory, run:

```sh
git pull --ff-only
npm run deploy
npm run verify:deployment
```

A routine update keeps the workspace mode, passwords and `.env`. It can update files, manager and panel while desktop and terminal task hosts keep running. A panel restart closes viewer connections and existing forwarded TCP streams. Helpers reconnect with their existing keys and recreate enabled rules. Application clients open new connections. Old bytes are never replayed, and existing desktop and terminal tasks stay on the host.

When updating a running node, the deployment script checks the full production dependency tree for the workspace mode and loads the panel in a separate process. A failed check stops deployment before any configuration changes or service restarts. Run the following command when you are ready to install the dependencies pinned by this release.

```bash
npm run deploy -- --update-deps
```

Deployment installs the locked production dependencies in a private staging directory, switches to the new tree and runs the same checks. A failed installation leaves the original tree in place. A failed check restores it. Deployment only restarts the affected services after the checks pass. The desktop or terminal host and its tasks keep running. Schedule a separate maintenance window for changes to the Node runtime or host scripts.

| Changed component | Procedure |
| --- | --- |
| Standalone Cloudflare workstation | `npm run deploy` reuses the existing entry. Use publication options only when configuring or renaming a domain. |
| Cloudflare gateway member | Run `npm run deploy` without `--domain`. A normal update preserves the global default route. |
| Node on a self-hosted center | Run `npm run deploy` without Cloudflare options. A retained token will not start the old Cloudflare entry. |
| Cloudflare Worker gateway | [Rebuild and publish the same Worker](gateway.en.md#updates-and-recovery), preserving the account, name and Durable Object identity. |
| Self-hosted center application | [Repeat the center installation](selfhost-server.en.md#install-the-center) with the original domain, certificate mode and parameters. Consult the recovery record on failure. |
| Existing HTML, CSS or browser scripts only | Run `npm run reload-ui`, save drafts and refresh manually. Adding an entry to the backend asset registry requires a panel update. [UI updates](ui-updates.en.md) |
| Desktop actions service | Schedule `systemctl --user restart codex-cloud-actions.service`. Its window and clipboard operations are affected. tmux tasks and the desktop host keep running. |
| Terminal initialization or user development environment | Follow the [shared Bash guide](shell-environment.en.md). New terminals read the changes. Existing tasks and services keep running. |
| Repository documentation only | No service deployment is required. To update your own center HTML help page, use the [custom help procedure](selfhost-server.en.md#custom-help-page). |

A newer web UI needs a backend that supports its protocol. [UI and backend compatibility](ui-updates.en.md)

### Forwarding helpers

Rebuild when helper code or the entry URL changes, after finalizing the node entry. To update both the backend and helper packages, run:

```sh
npm run deploy -- --build-forward
```

For a build alone use `npm run build:forward`. It leaves the node running. Use Go 1.26.4. Sign in through the final entry, [verify all four downloads](deployment-checklist.en.md#3-build-and-publish-the-forwarding-helpers), then download and start the relevant build on the helper computer. Ordinary deployment or a browser refresh cannot replace a downloaded EXE or ZIP.

Routine upgrades of a fixed-slot v2 installation preserve its eight keys and rules. Only use the [clean replacement procedure](forward.en.md#builds-and-clean-replacements) when explicitly retiring an older format. Match the backend and helper builds using `0.9.0+<commit>` in the download list and executable. The base `0.9.0` alone cannot identify a build. Update the gateway Worker too when its helper-routing code changes.

The private `data/panel/forward-agents.json` is limited to 128 KiB and contains the eight slot secrets and their rules. Treat it as a credential. Keep it out of Git and do not copy it across nodes. Keys are generated at initialization. Routine deployment retains them until an administrator explicitly regenerates a key. Each helper page controls whether temporary accounts can see its key. **Refresh key** reads the current value.

## Passwords and configuration

Workstation, screen-lock, center administrator and gateway passwords and node join keys have distinct roles. For node password maintenance, run:

```sh
# Select the administrator password or screen lock interactively
npm run reset-password

# Generate an administrator password and save it in a private local file
npm run reset-password -- --admin --generate
```

Use `--screen` to reset a forgotten screen lock or `--unlock` to turn it off. Password reset stops and restores the panel. Helpers can reconnect and recreate their rules. This command leaves center and gateway passwords and the Codex login alone. [Password reset](access.en.md#reset-a-password-on-the-node)

Read `.env` as configuration data. Do not execute it as a shell script. Check the [configuration reference](deployment-config.en.md) for the service affected by a setting. If the Node.js path changes, run `npm run native:install` again to generate the new service paths and load them during scheduled maintenance. Keep the old runtime installed while any running service uses it.

## Backups and migration

| Data | Handling |
| --- | --- |
| Node `.env` and `secrets/` | Keep these deployment-specific files private and out of Git. |
| Node `data/` | Preserve permissions on settings, identity, sessions, recovery records and artifacts. Keep separate instances independent. |
| Workspace | Back up projects and shared transfer files under `WORKSPACE_DIR`. |
| Cloudflare gateway Durable Object | The node directory and default route live in your own Cloudflare account, outside local backups. |
| Self-hosted center | Keep its private configuration and authorization state separate from node workspaces. [Center deployment](selfhost-server.en.md) |

Initialize each new instance from source with its own settings and secrets. Copying files cannot move a running tmux process. Use the [Cloudflare gateway migration guide](gateway-migration.en.md) or [self-hosted node procedure](selfhost-node.en.md#reauthorize-a-node-or-switch-centers) when changing an entry.

Leave `data/deploy.lock` and other active lock files in place. An empty lock file can be normal. If publication or joining is interrupted, inspect the recovery record first. [Domain recovery](dns-switch.en.md) · [Gateway recovery](gateway.en.md#updates-and-recovery) · [Self-hosted node recovery](selfhost-node.en.md#leave-and-recover-from-failure)

## Common problems

| Symptom | Check |
| --- | --- |
| Cannot reach systemd user services | Log in normally as the deployment user. On WSL enable systemd first. Containers without it need their own supervisor. |
| Local access works but the Cloudflare domain fails | [Tunnel, DNS and outer authentication](cloudflare.en.md#verify-and-troubleshoot) |
| A self-hosted node is online but its entry is not ready | Run `server:doctor` and check the full path, identity, host and file service. |
| Localhost login fails after configuring HTTPS | Sign in at the configured HTTPS entry. A plaintext page cannot verify a Secure cookie. |
| The display or terminal is not ready | Check the host and manager logs. Reinstalling the panel cannot restore a terminated task. |
| Direct connection fails but relay works | Check [network diagnostics](lan.en.md#troubleshooting), UDP and browser permissions. |
| File service failure | Maintain the files service on its own. Leave the task host running. |
| Unknown command or upload outcome | Inspect remote state or refresh the file list before deciding whether to retry. Avoid repeated writes. |
| The browser reports that a draft could not be saved | Copy or export from the input panel or navigation dialog. The browser controls its own refresh and close prompts. [Draft storage](browser-preferences.en.md#refresh-multiple-pages-and-storage-failures) |
| A relay unit reports “Invalid slot” or “specifier” | Check for systemd-special characters such as `%` or `$` in the installation path. Deploy in a conventional path, regenerate the unit and verify the result. |

## Recover or explicitly stop a service

If the panel has exhausted its automatic restarts, fix the cause shown in its logs, then run:

```sh
systemctl --user reset-failed codex-cloud-panel.service
systemctl --user start codex-cloud-panel.service
```

For files, substitute `codex-cloud-files.service`. [Service lifecycle and optional entries](reliability.en.md)

`npm run native:stop` stops the workstation. Save work and schedule maintenance before restarting a desktop/terminal host or rebooting the machine. Closing a browser or reloading the panel leaves the task host running.

[Documentation](README.en.md) · [Deployment options](deployment.en.md)
