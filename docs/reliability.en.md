# Service lifecycle and recovery

[简体中文](reliability.md) · **English**

The browser, panel and task host have separate lifetimes. Closing a page, losing the last viewer or changing networks leaves tasks running. Recovery does not replay input or approval decisions.

## What each service owns

| Service | Role | Effect of stopping or restarting it |
| --- | --- | --- |
| desktop or terminal | Owns the graphical desktop or terminal-only tasks, and private tmux | Affects the tasks it owns. Schedule maintenance first. |
| actions (desktop mode only) | Fixed window and remote clipboard actions | Window and selection operations pause. The host retains the tasks. |
| manager | Terminal, input and settings management | Management operations pause. The host is not rebuilt. |
| files | File service | Transfers pause. Terminal tasks continue. |
| panel | Login, viewer connections and protocol forwarding | Viewers reconnect. Helpers rebuild saved forwarding rules and TCP clients reconnect. |
| tunnel (optional) | Public connection from the node to Cloudflare | That public route goes offline. Tasks stay on the node. |
| selfhost-node (optional) | Reverse tunnel from the node's frpc to its center | This entry goes offline. Tasks remain. Failures retry every 15 seconds. |

Node user services use the name `codex-cloud-<name>.service`. The self-hosted node entry is `codex-cloud-selfhost-node.service`. The center's `codex-selfhost-*` units are system services. Restarting them or renewing a certificate can interrupt connections while node tasks keep running.

Temporary `codex-view-*` viewers can be reclaimed after they exit. Task panes have a separate lifetime. The permanent `codex-host` keepalive session accepts no web input and does not use a user terminal slot.

Both hosts create the keeper before the first interactive shell. Even after the last shell runs `exit`, the New terminal action opens a fresh shell on the same private server. Older desktops with live user terminals remain usable. The next normal desktop startup creates the keeper, so current tasks can continue.

The updated desktop manager and panel report `display` and `terminal` separately in `/readyz`. They check the virtual display and private tmux sessions. Either check failing sets `host` to `false`. The probes never recreate tasks. A temporarily split terminal still counts against capacity and its drafts survive stale draft cleanup.

## Recovery rules

The panel and file service have bounded automatic recovery. An unexpected exit triggers a restart after 5 seconds, with up to 3 starts in 60 seconds. A manual stop leaves the service stopped. Recovery of the task host requires explicit maintenance. A failure does not automatically recreate a Codex task.

Check status and logs, address the cause and recover the affected service.

```sh
npm run native:status
journalctl --user -u codex-cloud-panel.service -n 50 --no-pager
systemctl --user reset-failed codex-cloud-panel.service
systemctl --user start codex-cloud-panel.service
```

For the file service, substitute `codex-cloud-files.service`. A panel or file service failure can be addressed while the desktop keeps running.

## Connections and user actions

- A valid login can continue after panel recovery. If another page holds control, the user must explicitly take over.
- Reconnecting never resends typing, paste, Enter, approvals, creation or termination requests. If an outcome is unknown, check the current state first.
- A healthy connection to the original node may survive a change in the gateway's default. A new request cannot use another node's login to operate old tasks.
- **Fast switching** keeps a viewer and a bounded set of standby connections. Both views use the existing tasks. Locking, signing out and authorization expiry still revoke viewing access as usual.

For maintenance, see [Operations](operations.en.md). For HTTP, WSS and WebRTC behavior, see the [architecture](architecture.en.md) and [network guide](lan.en.md).

[Documentation](README.en.md) · [Deployment options](deployment.en.md) · [Operations and troubleshooting](operations.en.md)
