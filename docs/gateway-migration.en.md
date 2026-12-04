# Move an existing domain to a gateway

[简体中文](gateway-migration.md) · **English**

Use this guide when a workstation already has its own domain and Tunnel and you want to make it available through an existing fixed gateway. The migration changes the browser entry and the node identity. The workspace mode, terminal and desktop tasks, files and Codex sessions all stay on the same machine.

For a new deployment, start with [joining a gateway](gateway.en.md#3-register-and-select-the-first-node). For a privately hosted relay, follow [joining a self-hosted center](selfhost-node.en.md).

First record the existing configuration. Prepare the identity locally, verify the private backend, then register the node. Decide whether to change the default entry after testing. Keep the old entry available until you have a way back.

## Addresses and prerequisites

Replace the following examples with your own values.

| Purpose | Example |
| --- | --- |
| Existing standalone entry | `https://old.example.com` |
| Fixed gateway | `https://desk.example.com` |
| Node selector | `https://desk.example.com/__nodes/` |
| New private backend | `https://node-a-backend.example.com` |
| Node name | `node-a` |
| Cloudflare zone | `example.com` |

Before you begin:

- Open `https://desk.example.com/__nodes/` and make sure the gateway works. Have another working node to switch back to before making this one the default.
- Locate the standalone deployment's Tunnel, Tunnel token, `PUBLIC_ORIGIN` and login credentials. You will reuse the existing Tunnel.
- Choose a backend hostname in the gateway's `backendZone`. Check that no other DNS record, Worker, Access application or Tunnel ingress rule already uses it.
- Obtain a join code from the node selector. Save it only in the node's private `secrets/gateway_code` file.
- Give the gateway, standalone entry and backend distinct hostnames.
- To keep the standalone domain, add its exact hostname to `ALLOWED_HOSTS` in `.env`. Leave out the scheme, path, wildcards and private backend hostname.

See [setting up a fixed gateway](gateway.en.md) for initial installation and publication. An existing standalone deployment does not need a fresh `npm run deploy` with `--domain`.

## 1. Record the current configuration

In the node's deployment directory, as the ordinary Linux user who installed it, run:

```sh
npm run deploy -- --check
npm run native:status
```

Privately record the following details. Omit passwords, the Tunnel token, the node secret and API token values.

- The old DNS record's full name, type, content, proxy status, TTL and comment.
- The Tunnel ingress rules, Tunnel ID, private socket path and connection health.
- The original `PUBLIC_ORIGIN` and `ALLOWED_HOSTS` from `.env`.
- Main PIDs and start times for the panel, desktop or terminal host, actions, manager, files and Tunnel services.
- Whether `data/cloudflare-publication.json`, `data/cloudflare-activation.json` or any other outstanding migration records exist.
- Whether `data/gateway-join.json` exists. If it does, resume that join with the same identity.

Find the actual private upstream:

```sh
node --input-type=module -e 'import {maintenanceSettings} from "./native/config.mjs"; console.log("unix:" + maintenanceSettings().tunnelSocket)'
```

Record service PIDs to compare after migration:

```sh
systemctl --user show codex-cloud-panel.service \
  -p MainPID -p ExecMainStartTimestamp --no-pager
```

The panel may restart to load the node identity. If a helper's entry or identity changes, copy its key from the corresponding helper page and enter it again. Its saved rules survive. The migration should leave the desktop or terminal host, manager, files service and Tunnel running.

## 2. Prepare the node identity locally

Save the complete `cog1.` join code on the node, then run:

```sh
chmod 600 secrets/gateway_code
npm run gateway:join -- \
  --gateway https://desk.example.com \
  --backend https://node-a-backend.example.com \
  --name node-a \
  --prepare-only
```

This creates a local identity, writes the size-limited `data/gateway-join.json` and sets `PUBLIC_ORIGIN`, `NODE_ID` and `SHARED_ENTRY` in `.env`. Remote registration, DNS and the default route have yet to change.

Keep `PUBLIC_ORIGIN` set to the gateway. To keep using the standalone domain as well, include its exact hostname in `ALLOWED_HOSTS` before and after the join:

```sh
ALLOWED_HOSTS=old.example.com
```

Separate multiple hostnames with commas. Each host accepts only its matching HTTPS origin. Login, write requests, CSRF and WebSocket checks still apply to aliases.

Once prepared, leave `.env`, `secrets/credentials.txt`, `data/gateway-node.json` and the pending recovery record intact. Resume an interrupted join with the same target and node ID.

## 3. Configure the private backend

Reuse this node's original Tunnel and private Unix socket. The gateway will probe the backend and forward requests to it. Users continue to sign in at the public entry.

Make two changes in Cloudflare, using the dashboard or your own controlled API tooling:

1. Add a proxied CNAME for the backend, pointing to `<original Tunnel ID>.cfargotunnel.com`.
2. Add `node-a-backend.example.com` to that Tunnel's ingress. Use the `unix:` upstream printed in step 1. Keep the final `http_status:404` catch-all rule.

```text
node-a-backend.example.com -> <TUNNEL_ID>.cfargotunnel.com (proxied CNAME)

Tunnel ingress:
  node-a-backend.example.com -> unix:/run/user/<UID>/codex-on-cloud/tunnel.sock
  old.example.com            -> same private socket (retain until migration is complete)
  http_status:404
```

Keep the original domain's DNS and ingress during migration so you can roll back. The Tunnel, its token and the running services will also serve the new backend.

Keep Access login pages and other Workers out of the backend's path. The gateway must reach it directly with node identity headers. A Host or authentication rejection when opening the backend yourself is expected.

Once cloudflared loads the new configuration, check its log:

```sh
journalctl --user -u codex-cloud-tunnel.service -n 50 --no-pager
```

If the backend still returns an nginx 404 or another old service's response, fix the CNAME and ingress before registering.

## 4. Register the node

Run the same join command with the same arguments, omitting `--prepare-only`:

```sh
npm run gateway:join -- \
  --gateway https://desk.example.com \
  --backend https://node-a-backend.example.com \
  --name node-a
```

The command checks the private entry, task host and file service. It restarts the panel if needed to load the identity. The gateway then probes the backend from the public network and checks its identity, Host, readiness and proxy credentials before registration.

A successful result looks like this:

```json
{"registered":true,"nodeId":"...","origin":"https://desk.example.com","backendOrigin":"https://node-a-backend.example.com"}
```

Registration leaves the default node in place. On success, the command removes `data/gateway-join.json`. From that point on, use [restoring the standalone entry](#restore-the-standalone-entry-after-a-successful-join) if needed. To inspect the local identity without printing the secret:

```sh
node --input-type=module -e 'import{readGatewayConnection}from"./native/gateway-config.mjs";const c=readGatewayConnection(process.cwd());console.log({origin:c.origin,backendOrigin:c.backendOrigin,nodeId:c.nodeId,name:c.name,registered:Boolean(c.registeredAt)})'
```

If the command times out or loses the response, check before submitting again:

- Does `/__nodes/` already list the expected name and node ID?
- Does `data/gateway-join.json` show that a request was sent but local completion is still pending?
- Is the original Tunnel healthy, and is it running the new ingress?

If the node is absent remotely, resume with the same command and identity. If the remote registration succeeded, explicitly rerun the same command once. It reuses the node ID and secret and writes the missing local record. Avoid automatic retries or changing the ID, name, gateway or backend mid-join.

## 5. Verify and switch

Open `https://desk.example.com/__nodes/` with the old default still in place.

1. Check that the new node is registered and its backend reports ready.
2. Record the old default as your rollback target.
3. Check the target and switch to the new node.
4. Sign in with that node's existing account. The gateway password is managed separately.
5. Check `/healthz` and `/readyz`, open the terminal or desktop and file list, and try the network features you need.

The switch affects future page loads. Healthy WebSocket and WebRTC sessions stay attached to their original node. Tasks and files stay there too. An old page or download link cannot act on the new node, and the browser does not resubmit unconfirmed input, approvals or writes.

Keep the original default until the new node has passed these checks. If the migrated node is the gateway's only node, retain the standalone entry while you have no alternative node to switch back to.

## 6. Keep or retire the old entry

After verifying login and the features you use, choose how users will reach the workstation.

**Keep both entries**

1. Keep `PUBLIC_ORIGIN=https://desk.example.com` and include `old.example.com` in `ALLOWED_HOSTS`.
2. Keep the proxied CNAME and the ingress rule for `old.example.com` on the same Tunnel.
3. Restart the panel to load the configuration. Desktop and terminal tasks continue running. Enter a newly copied key if a helper's entry or identity changed.
4. Sign in separately at `https://old.example.com` and `https://desk.example.com`. The two hosts have separate cookies and accept the same node credentials.
5. The standalone page's switch-node button opens the fixed gateway, even if the standalone host does not serve `/__nodes/`.

Keep the private `node-a-backend.example.com` hostname out of `ALLOWED_HOSTS`. Use distinct Tunnel hostnames for the standalone entry and the gateway's private backend.

**Retire the standalone domain**

1. Delete the old proxied CNAME for `old.example.com`.
2. Remove only its ingress rule from the original Tunnel.
3. Remove `old.example.com` from `ALLOWED_HOSTS` and restart the panel.
4. Keep the CNAME and ingress for `node-a-backend.example.com`.
5. Keep the Tunnel, its token, panel, host and file service.

Browsers now use `https://desk.example.com`. Only the gateway uses the node backend. Gateway members reject ordinary publication with `npm run native:publish` or `--domain`.

## Rollback

First check for `data/gateway-join.json`. A node may already appear in the gateway directory while a lost response has left the local join unfinished.

### Undo a pending join

Use this procedure while `data/gateway-join.json` still exists. Preserve the node configuration and its recovery record.

| Stage | Action |
| --- | --- |
| Local preparation complete, no registration | Confirm the node is absent remotely, then run `npm run gateway:join -- --abort` to restore local files and reload the panel. |
| Registration sent, result unknown | Look up the node ID in `/__nodes/`. Remove any remote registration before aborting, or reuse the identity to finish joining. |
| Registered remotely, local record still pending | If it is the current node, switch to another healthy node. Remove the registration, then run `npm run gateway:join -- --abort`. |
| Old CNAME or ingress already removed | Restore the original DNS and ingress first, then follow the appropriate step above. |

`--abort` checks remote registration and restores only local files that still match its expectations. If you edited the environment, credentials or node configuration in the meantime, review the differences before proceeding.

### Restore the standalone entry after a successful join

Once you have seen `registered: true` and `data/gateway-join.json` has been removed, there is no pending join for `--abort` to undo. To leave the gateway:

1. **Test the standalone entry.** Restore the old DNS and ingress if necessary, pointing to the original Tunnel and socket. Keep the gateway as `PUBLIC_ORIGIN`, add the standalone hostname to `ALLOWED_HOSTS`, and restart the panel if needed. Sign in at `https://old.example.com` and check the host, files and tasks. You can keep both entries at this point.
2. **Remove the remote registration.** Switch the gateway's default to another healthy node first. If you cannot switch away, stop here with both entries and the registration intact. Continue only once the node is absent from the directory.
3. **Restore the local entry.** With no other deployment, join or domain work in progress, stop the panel:

   ```sh
   systemctl --user stop codex-cloud-panel.service
   ```

   In a private editor, restore the recorded standalone `PUBLIC_ORIGIN` in `.env`, for example `https://old.example.com`. Keep the existing `NODE_ID`, `SHARED_ENTRY=1` and required exact hosts. Restore the workstation URL in `secrets/credentials.txt` while retaining the existing account and password.

4. **Archive the local gateway configuration.** Run this in the node's deployment directory. It takes the deployment lock, refuses an unfinished join or an existing archive, and moves the expected active configuration out of service.

   ```sh
   node --input-type=module - <<'JS'
   import { acquireDeploymentLease } from './scripts/deployment-lease.mjs';
   import { readStateFile, writeStateFile, removeStateFile } from './scripts/state-files.mjs';
   const lease = await acquireDeploymentLease(process.cwd());
   const valid = () => lease.check();
   try {
     try {
       await readStateFile('data/gateway-join.json', 262144, true);
       throw Error('An enrollment is still pending. Follow the recovery procedure for an incomplete enrollment.');
     } catch (error) { if (error.code !== 'ENOENT') throw error; }
     const path = 'data/gateway-node.json';
     const text = await readStateFile(path, 4096, true);
     await writeStateFile('data/gateway-node.retired.json', text, { expected: null, valid });
     await removeStateFile(path, { expected: text, valid });
   } finally { await lease.release(); }
   JS
   ```

   Keep one private `data/gateway-node.retired.json`, at most 4 KiB with mode 0600. It contains the original proxy credentials and must stay out of Git. Inspect an existing archive privately before proceeding. If archiving fails and the active configuration remains, restore the gateway as `PUBLIC_ORIGIN` before starting the panel and use the verified standalone hostname.

5. **Start and verify.**

   ```sh
   systemctl --user start codex-cloud-panel.service
   npm run native:status
   curl -fsS --max-time 15 https://old.example.com/readyz
   ```

   Sign in again at the standalone entry and check the original tasks, files and features. Once they work, remove the unused private backend DNS and ingress. Keep the original Tunnel, token, task host and file service. After the panel reload, helpers recreate mappings from their saved rules. Clients must reconnect old TCP sessions.

## Troubleshooting

| Symptom | What to check |
| --- | --- |
| Backend returns an nginx 404 | Verify that both the CNAME and the ingress point to the original Tunnel before registering. |
| Backend returns 400 or 403 | Check the Host, identity, gateway secret and `PUBLIC_ORIGIN`. Use a public entry for browser login. |
| Standalone domain returns 400 | Add its exact host to `ALLOWED_HOSTS` and restart the panel. Omit the scheme, wildcards and path. |
| Standalone login or write returns 403 | Check that the browser's Origin matches the current host and that the host is in `ALLOWED_HOSTS`. |
| Switch-node button fails on the standalone domain | Update both panel frontend and backend. The button uses the fixed gateway URL in the node identity. |
| Panel says the local gateway identity has not loaded | Inspect its log and `.env`, then resume with the same command. Keep the private entry checks enabled. |
| Node missing from `/__nodes/` | Check the Tunnel, backend and pending record. Reuse the existing identity. |
| Gateway returns 502 or 503 after registration | Check backend CNAME, ingress, Tunnel connectivity and node readiness. |
| Blank page or login error after switching | Check the current default and use that node's original credentials. Avoid resubmitting switches between nodes. |
| Port mappings stop working | If the helper's entry or identity changed, copy and re-enter the key from its helper page. Saved rules are retained. |

Record the service PIDs, public entry, directory listing, DNS cleanup and feature checks individually. Verify a real browser login and that existing tasks survived.

[Documentation](README.en.md) · [Deployment options](deployment.en.md) · [Operations](operations.en.md)
