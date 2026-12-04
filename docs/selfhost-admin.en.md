# Administer a self-hosted center and its nodes

[简体中文](selfhost-admin.md) · **English**

After [installing the center](selfhost-server.en.md), open its management page from the homepage and create an authorization for each node. Run the [node registration and recovery steps](selfhost-node.en.md) on the node itself.

Replace `desk.example.com` with your domain. The center administrator password lives on the center at `/etc/codex-selfhost/admin_password`. Node workstation passwords, join keys and screen-lock passwords are managed separately.

## Sign in and save passwords

Anyone can open `https://desk.example.com/` and select an online node at `/node/<slug>/`. The homepage publishes only names, types and entry paths and refreshes every 15 seconds. Nodes that are joining, recovering, offline, expired, revoked or missing fresh heartbeats are hidden. Each node still requires its own login and applies its own permissions.

Use the management link at the top of the homepage or open:

```text
https://desk.example.com/admin/
```

Under one domain, each entry prefills a distinct login name so the browser can save separate passwords.

| Entry | Default login name |
| --- | --- |
| `/admin/` center administration | `admin@center` |
| `/node/a/` | `admin@node-a` |
| `/node/b/` | `admin@node-b` |

Use the existing password for each entry. The original username `admin` still works. A node with `ADMIN_USER=operator` suggests `operator@node-a`. A temporary account may use `visitor@node-a` and keeps only temporary permissions. Login names follow the fixed path and survive renaming or reauthorizing a node.

Keep the prefilled login when saving a password. If the browser previously saved every entry as `admin`, edit or save those entries again in the browser. The site cannot migrate them for you. Your browser may still suggest other accounts from the same domain. Each node authenticates its own users.

## Create and manage node authorizations

The center administrator assigns each authorization to a fixed slug.

- One key identifies one logical node. It may have an expiry date or remain valid indefinitely.
- The plaintext key is shown once, at creation or reauthorization. Only its SHA-256 hash is stored on disk.
- Only one instance can connect for a given slug. Its connected instance may refresh its configuration. A disconnected node has a 60-second recovery window.
- Revocation blocks new connections immediately via Caddy route authorization. At the next five-second heartbeat, the node closes its existing tunnel.
- The center imposes no fixed node count or separate limit on business requests, active browsers or TURN sessions. Server resources and state-file capacity determine practical limits.
- If frps terminates unexpectedly without sending `CloseProxy`, the center queries the loopback frps Admin API on a new `Login`. Recovery is allowed if the previous proxy has disappeared. A live proxy still blocks duplicate registration.
- Each proxy may bind only the center's domain and its one `/node/<slug>/` location. Additional subdomains, HTTP Basic credentials, Host rewriting and injected request or response headers are rejected to keep a proxy within its own path.

Search the management list by name or path, or filter by connection state. Online nodes appear first. Expired and revoked records are hidden by default. Select **All (including history)** or a history filter to find them. On desktop, tablet and phone, each card offers **Open node**, **Copy address** and **More**.

| Action under More | Effect |
| --- | --- |
| View details | Shows the source, connection mode, creation time and recent activity. |
| Edit name or expiry | Keeps the fixed path. By default the current expiry is preserved. Editing a revoked record leaves it revoked. |
| Reauthorize | Keeps the node ID and path and issues a new key. The old key and node credentials become invalid immediately and the current tunnel closes. Use this for a lost, expired or revoked key. |
| Disconnect | Closes the current tunnel while keeping its authorization. The client may reconnect. |
| Revoke authorization | Invalidates the key and node credentials and prevents reconnects. You can later reauthorize the same record. |

Reauthorization and revocation block new requests immediately. Existing tunnels close on the next heartbeat, about five seconds later. Disconnect also takes effect on the next heartbeat. Terminals, desktops and tasks keep running on the node. After reauthorization, [rejoin on the target node](selfhost-node.en.md#reauthorize-a-node-or-switch-centers). The card keeps its original address and the same slug cannot be used for a second record.

The management page polls every five seconds. Polling pauses while a dialog or the **More** menu is open or while the page is in the background. A normal refresh keeps list focus. The online count includes only an active proxy with a fresh heartbeat. Joining and recovering nodes have separate counts. A **Configured** label for TURN indicates that configuration exists and says nothing about network reachability.

Choose a future date for a time-limited authorization. Errors appear in the current dialog. After a network interruption, server error or conflicting edit, refresh and inspect the list before deciding what to do. Writes are never replayed. If creation succeeded but the response containing the key was lost, reauthorize the existing record to issue another key.

Signing out or leaving the page clears one-time keys and join commands and discards old request callbacks. When the browser restores a cached page, it checks login and node state. It does not repeat creation, revocation or reauthorization. If a key was issued but never displayed, use the reauthorization procedure above.

The admin page and its APIs are under `/admin/`. The administrator cookie is scoped to that path. After upgrading from root-path admin sessions, sign in again. Caddy strips both old and new admin cookies when forwarding node requests. `--admin-cidr` restricts `/admin/` only. The public homepage and online list remain public. Node join, leave and TURN machine endpoints use their own credentials. `GET /api/public/nodes` returns all online nodes, excludes credentials, authorization IDs, source IPs and audit data, and has a separate per-client rate limit.

The nodes and admin page share one browser origin. Add only mutually trusted nodes controlled by the same administrator. Cookie paths and forwarding filters reduce accidental disclosure but cannot isolate a malicious script on the same origin.

The center trusts client addresses in `X-Forwarded-For` only when written by loopback Caddy. Admin login, node registration and TURN refresh each have independent per-client limits, so one operation or external address cannot consume another administrator's quota.

[Documentation](README.en.md) · [Deployment options](deployment.en.md) · [Operations and troubleshooting](operations.en.md)
