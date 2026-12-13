# Screen lock and temporary access

[简体中文](access.md) · **English**

Take control of the workstation, then open **Tools → Access and screen lock**. Both desktop and terminal-only workspaces support these settings. Screen locking and temporary accounts are off by default.

Save the screen lock and temporary account separately. Their fields become editable when enabled. The form checks the first password and requires a new password when you change the temporary username. The heading, close button and save feedback remain visible while the form scrolls.

Workstation login, screen lock, center or gateway administration and node enrollment use separate credentials. Keep the prefilled username when saving a workstation login. A self-hosted node uses `admin@node-<slug>`. A Cloudflare gateway node uses `admin@<node-name>-<first-eight-node-ID-characters>`, for example `admin@home-a1b2c3d4`. Custom administrator names keep their own prefix. The original username, old full-ID login and short login from before a rename still work with the existing password. [Center login](selfhost-admin.en.md#sign-in-and-save-passwords) · [Gateway login](gateway.en.md#4-add-and-switch-nodes)

## Credentials at a glance

| Credential | Where you use it | Where to get or change it |
| --- | --- | --- |
| Workstation account and password | One node's login page | Node's `secrets/credentials.txt`. See password reset below. |
| Screen-lock password | Unlock the view and take control of input | **Access and screen lock**. If lost, use `npm run reset-password -- --screen` or `--unlock`. |
| Center administrator password | Self-hosted center `/admin/` | `/etc/codex-selfhost/admin_password` on the center |
| Center node join key | `server:join` for `/node/<slug>/` | Create or reauthorize on the center management page. Each helper has a different key. |
| Gateway password / join code | Cloudflare gateway `/__nodes/` / `gateway:join` | `secrets/gateway_password` on the gateway maintenance machine / code created on the management page |
| Helper key | Windows or Mac forwarding helper | **Port forwarding → Helper 1–8** on the issuing node. Each long-lived key can be revoked. |
| Cloudflare API token / tunnel token | Manage Cloudflare resources / run the tunnel | [Cloudflare credentials](cloudflare.en.md#credentials-and-permissions). Browser sign-in uses a workstation account. |

Regenerating a helper key leaves the node password in place. Resetting a workstation password leaves center and gateway administrator passwords alone.

## Screen lock

1. Enable the lock, enter a separate 4–128-character password and save. The current page will require unlocking.
2. Enter the lock password again after logging in on a new page, refreshing or selecting **Use here** to take over.
3. Use **Lock now** in Tools to lock the current page. Changing the password revokes existing viewing grants. Turning the lock off restores the ordinary takeover flow.

Signing in elsewhere does not immediately take control from the current page. The other page must unlock first. After an error, cancellation, disconnect or unknown result, the password is never resubmitted automatically. A stored password cannot silently take back control.

The lock uses the fixed password you set. Setup and unlock fields ask the browser to suppress account autofill and password-saving suggestions. The normal login form still supports them. Browser and extension behavior can vary.

## Permissions

| Operation | Administrator, unlocked and in control | Administrator, locked or control taken elsewhere | Temporary account |
| --- | --- | --- | --- |
| Desktop, web terminal, history, clipboard, input | Yes | No | No |
| Workstation settings | Yes | No | No |
| Connection status | Yes | Yes | Yes |
| Shared file transfers | Yes | Yes | Yes |
| View and copy helper keys | Yes | No | Only slots shared by the administrator |
| Regenerate keys, manage rules, inspect interfaces or serial ports | Yes | No | No |

A temporary account cannot unlock the desktop even with the correct screen-lock password. All permitted accounts use the same transfer directory. [File access and quotas](files.en.md)

## Temporary accounts

After unlocking and taking control, set a username different from the administrator's, an 8–128-character password and an expiry from one hour to seven days. Use letters, digits, underscores or hyphens in the username. After saving a new password, **Copy access details** copies the full URL, including `/node/<slug>/` for a self-hosted center, plus the username, password and expiry. Saving clears the password field. Shareable details remain only until the dialog closes or the account is edited again. The server stores a salted hash. Set a new password if you need to share the account again and have lost the original.

The validity period begins each time you save. Changing, renewing or disabling an account requires confirmation and revokes old temporary logins. Administrator logins, tasks and helpers continue. Administrators and temporary users have separate pools of up to eight and four logins respectively.

A restricted page probes its authorized service connection separately. It does not claim desktop control, attach VNC or a PTY, or consume the administrator's viewing connection. It uses HTTPS if direct access fails. Signing out or account revocation or expiry closes that service connection. Locking the screen and taking over a desktop do not revoke this restricted service grant.

### Direct file transfer

Uploads and downloads use HTTPS or a separate WebRTC file channel with the same permissions and conflict rules. A request already sent is never automatically retried on another transport. [File transfers](files.en.md)

## Forwarding directions and lifetime

**Helper computer → node network** (forward) opens a listener on the helper computer. The node host connects to the target. **Node host → helper network or serial** (reverse) opens a listener on the machine running the web terminal or AI, and the helper connects to the target. Both listeners use their own machine's loopback address. For example, with a reverse rule a program on the node can use `127.0.0.1:22001` to reach a field device accessible from the helper computer.

Each fixed helper has an independent long-lived key. It remains valid across web logout, screen locks, takeover and administrator password resets. **Regenerate key** in the corresponding slot to invalidate the old key and disconnect the helper. Its saved rules remain.

**Allow temporary accounts to view this helper key** is off by default in every slot. A temporary account sees only shared slots and may read, copy or refresh the existing key. It cannot generate one, manage rules or inspect interfaces or serial devices. Turning visibility off stops future reads immediately. To invalidate an already copied key after hiding it or after a temporary account expires, regenerate that slot's key.

### Locking and revoking rules

Screen locking protects the web view and input. Existing forwarding authorizations in both directions remain valid for healthy TCP streams and new clients allowed by those rules. A locked page or one that lost control can still use file transfer and connection status. To view keys and inventories or edit rules, the administrator must unlock and take control again.

Loss of overall helper management pauses configuration and device updates. Healthy individual mappings can still accept new TCP connections. Loss of a single mapping's control connection starts its existing 30-second, eight-handshake recovery window. Healthy data streams stay open while new clients wait. A panel restart ends old TCP sessions. Running helpers rebuild enabled rules with their original keys and never replay application bytes or device commands. Temporary accounts do not create or take over mappings. [Connection recovery](forward.en.md#connections-and-recovery)

Disabling, editing or deleting a rule immediately revokes its former authorization and connections, including retained data connections during a control outage. Other rules keep running. Regenerating a helper key revokes all running authorizations for that helper.

## Reset a password on the node

Use the deployment's ordinary Linux account in the checkout, locally or over SSH. This resets a node workstation password or screen lock. Center, gateway and Codex accounts are separate. Run without sudo.

```bash
npm run reset-password
```

The menu offers administrator password reset, screen-lock reset and disabling the lock. You can also select the operation directly.

```bash
npm run reset-password -- --admin
npm run reset-password -- --screen
npm run reset-password -- --unlock
```

Enter the administrator password twice at the hidden prompts. Use 16–512 characters with no leading or trailing whitespace. A screen-lock password is 4–128 characters. `--screen` sets a new password and enables the lock immediately. `--unlock` turns off the lock. Mismatched entries, Ctrl+C and input timeout all cancel before any change is submitted. Keep passwords out of command-line arguments.

To generate an administrator password, including when no interactive terminal is available, run:

```bash
npm run reset-password -- --admin --generate
```

The new password is written to `secrets/panel_password` and synchronized to `secrets/credentials.txt`. Both files have mode 0600. The password does not appear in command output. If you have merely forgotten the current administrator password, you can read the private `secrets/panel_password` on the server without resetting it.

The command validates input, stops a running `codex-cloud-panel.service`, writes configuration, restores the panel and checks health on loopback. It operates only on a panel service whose project directory matches. Another deployment, an unexpected special file or a manually running panel still listening prevents the write. A panel that was stopped or failed stays in its previous state until you start it. Desktop, terminal host, manager, tunnel and Codex tasks keep running. Helpers reconnect and rebuild enabled rules. Old TCP sessions do not resume.

An administrator password reset invalidates old logins and preserves screen-lock and temporary-account configuration. If you have forgotten both passwords, handle each separately. Resetting or disabling the lock preserves the administrator password and temporary account configuration. When re-enabling the lock, enter a new lock password if you want to replace it. Leaving the field empty retains the prior configuration.

Resetting to the same password also revokes old logins. Once the panel is stopped, the command atomically replaces `data/panel/sessions.json` with a new session epoch and an empty list before writing the password. The temporary `sessions.json.reset.tmp` is limited to 256 bytes with mode 0600. You may need to sign in again even if a subsequent password write fails.

The command reads the account, entry and port from the project's `.env`, ignoring stale deployment variables inherited by an old Codex task. systemctl still runs with the deployment user's normal process environment. A self-hosted node keeps `ENTRY_BASE_PATH`, checks `/node/<slug>/healthz` on recovery and retains the full node URL in the credentials instructions. Root entries check `/healthz`. An invalid node path stops the operation before service shutdown or a password write.

## Implementation and limits

The private `data/panel/access.json` holds screen-lock and temporary-account settings. It is limited to 8 KiB and mode 0600. Corruption or unexpected permissions prevent startup. Use the reset command for a forgotten password and leave the state file intact. Rolling back to a panel that predates temporary roles requires a new login.

The restricted service accepts fixed operations with login, Host, Origin, CSRF and mapping-ownership checks. It cannot proxy arbitrary HTTP or commands. There are up to eight peers, including closing peers, with up to four each for administrators and temporary accounts and two per login. Each control channel allows one in-flight request. HTTPS remains available when a limit is reached. A POST with unknown outcome is never automatically replayed.

Password maintenance uses `data/panel/password-reset.lock`, mode 0600 and at most 256 bytes, with Python's standard-library flock. An empty fixed inode is normal. Leave the lock file in place. A live reset excludes concurrent resets and the lock is released on process exit or termination. Empty locks and partial old PID records are recoverable. A complete legacy record for a live PID is conservatively refused. No signals are sent to other reset processes. The command checks the lease before writing and immediately before rename. If the lease is lost, it stops changing the password and does not compete to restart the panel. The administrator password and its summary each use one fixed `.reset.tmp` file, with limits of 2 KiB and 4 KiB respectively and mode 0600. On success, each replaces its target atomically and the directory is synced. After a write failure, the command attempts to restore a previously running panel and reports changes that may already have committed. Check `secrets/panel_password` for the actual password before attempting another reset.

## Verification coverage

The `access-control`, `access-policy`, `file-transfers` and `reverse-forward` Node tests cover persistence, permission isolation, revocation, concurrency limits and actual TCP/WebSocket byte streams during locking and takeover. Browser `access.spec.mjs` uses real Chrome and noVNC against simulated RFB and management backends to exercise phone and desktop layouts and the login flow. Physical phones, actual X11 desktops and public networks require their own checks.

[Documentation](README.en.md) · [Deployment options](deployment.en.md) · [Operations and troubleshooting](operations.en.md)
