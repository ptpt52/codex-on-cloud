# Switch nodes at a fixed Cloudflare domain

[简体中文](gateway.md) · **English**

A Worker in your account serves a permanent entry point. Each machine keeps its own tunnel and backend domain. Visit `/__nodes/` to see the node directory and choose a machine. The gateway checks readiness before updating the default route. Tasks stay on their original machines.

Desktop and terminal-only nodes can share a gateway. Enrollment and everyday switching leave DNS alone and do not read `cf_token`. Creating the Worker, tunnels and domains initially requires the appropriate account permissions.

## Plan your addresses

| Purpose | Example |
| --- | --- |
| Permanent browser entry | `https://desk.example.com` |
| Node selector | `https://desk.example.com/__nodes/` |
| Node A backend | `https://node-a.example.com` |
| Node B backend | `https://node-b.example.com` |

Replace all example addresses. Backends must differ from the permanent hostname and belong to the configured `backendZone`. After enrollment, the gateway uses the backend hostnames and browsers sign in at the permanent entry.

Choose an unused permanent hostname if possible. [Deploy each node](cloudflare.en.md) in the desired workspace mode with a separate tunnel. Joining a gateway preserves that mode. For an existing dedicated domain, follow the [migration procedure](gateway-migration.en.md) without reinstalling the workstation.

## 1. Initialize the gateway

On the maintenance machine, use a Git checkout, Node.js 22 or newer and Python 3.8 or newer. A gateway-only publisher needs no workstation, desktop, Go or Codex installation. Install workstations separately on their respective nodes. Run the following commands from the repository root. [Prerequisites](node-prerequisites.en.md)

```sh
npm run gateway:setup -- \
  --origin https://desk.example.com --backend-zone example.com
npm run gateway:build
```

Initialization creates private configuration in `data/gateway.json`, a password in `secrets/gateway_password` and a build directory at `data/gateway-build/`. Repeating initialization keeps the password and configuration and rejects an implicit rebind. Generate your own files for every independent deployment.

## 2. Publish to your Cloudflare account

Sign in to your own account with Wrangler. If you have several accounts, explicitly supply the account ID.

```sh
npx --yes wrangler@4.158.0 login
export CLOUDFLARE_ACCOUNT_ID=YOUR_ACCOUNT_ID
npx --yes wrangler@4.158.0 deploy --config data/gateway-build/wrangler.json \
  --durable-objects-code-update-mode immediate
npx --yes wrangler@4.158.0 secret bulk data/gateway-build/worker-secrets.json \
  --config data/gateway-build/wrangler.json
```

Without a browser, you can provide `CLOUDFLARE_API_TOKEN` through a protected environment. Wrangler does not automatically read the project's `secrets/cf_token`. [Cloudflare permissions](cloudflare.en.md#credentials-and-permissions). An account using Workers for the first time must first complete initialization in the dashboard.

Complete **both** publication commands before signing in. Between the first `deploy` and completion of `secret bulk`, the management API has no password digest and cannot register nodes. If the second command fails, keep the build configuration and private files, fix the permissions and publish the secrets to the same Worker.

The deployment uses pinned Wrangler, a SQLite Durable Object and a Worker Custom Domain. It disables `workers.dev` and preview endpoints. Make sure the default Worker name, `codex-cloud-gateway`, is free in your account.

The build pins `compatibility_date: "2026-11-01"` and explicitly enables `enable_request_signal` for client-disconnect notifications and `request_signal_passthrough` for cancellation of upstream `fetch` requests. JavaScript handlers for `request.signal` alone cannot enable these runtime features. The pinned date precedes the date when disconnect notifications become the default. Rebuild and publish the Worker and check its deployed date and flags when updating an existing gateway. Node updates and page reloads cannot change Worker configuration. [Cloudflare compatibility flags](https://developers.cloudflare.com/workers/configuration/compatibility-flags/#enable-requestsignal-for-incoming-requests)

Give each gateway in the same account a separate Worker name. `gateway:build` regenerates the default each time. After each build and before publication, change `name` in that gateway's private `data/gateway-build/wrangler.json`. Use the same file for deployment and secret publication. For an existing gateway, keep its Worker name, Durable Object class name and migration identity so its directory persists. Different Cloudflare accounts may use the same default Worker name.

## 3. Register and select the first node

Open `https://desk.example.com/__nodes/`, sign in with `secrets/gateway_password` from the maintenance machine and create a join code. Use a private editor to save the complete `cog1.` code in `secrets/gateway_code` on node A. On that node, run:

```sh
chmod 600 secrets/gateway_code
npm run gateway:join -- \
  --gateway https://desk.example.com \
  --backend https://node-a.example.com --name node-a
```

The command saves the node's own identity and proxy credential, updates the local entry, reloads the panel if needed and registers the node. The desktop, task host and tunnel stay up. If an existing helper's entry or node identity changes, copy the key from its slot page and re-enter it in the helper. Saved rules stay in place.

On the selector page choose **Check and switch**. Registration alone leaves the current default unchanged. Sign in to the workstation with the original credentials for that machine. The gateway password is separate.

For TCP or serial helpers, run `npm run build:forward` on the node **after** `gateway:join`. Verify all four downloads through the selected node on the gateway. Packages built for an old dedicated hostname must be replaced. Repeat this step for each new node that needs helpers. [Helper publication checklist](deployment-checklist.en.md#3-build-and-publish-the-forwarding-helpers)

## 4. Add and switch nodes

Deploy node B to `node-b.example.com` in desktop or terminal-only mode, save its join code, then run:

```sh
npm run gateway:join -- \
  --gateway https://desk.example.com \
  --backend https://node-b.example.com --name node-b
```

Use **Tools → Switch entry node** or open `/__nodes/` directly. The independent selector remains available when the current node is offline. The list shows 16 nodes per page. There is no fixed node count, but total state is limited to 128 KiB. A join code is reusable. Revoking a code prevents future registrations.

The gateway login suggests `admin@gateway` for password managers. Node logins suggest `admin@<node-name>-<first-eight-ID-characters>`, for example `admin@home-a1b2c3d4`. A custom administrator username keeps its own prefix. Spaces and special characters in names become hyphens. An empty name after formatting defaults to `node`. Only the login name uses the short ID. Autofill grouping, requests and sessions retain the full node ID.

After renaming a node, redeploy its panel to update the suggested username. The original username, the older `admin@nodeid-<full-ID>` format and pre-rename names with the same short ID remain valid with the same password. Existing password-manager entries retain their old names. Use an old entry or save the renamed one manually. A browser can suggest several accounts for the same site.

Switching changes the global default for subsequent visits. Healthy existing WebSocket and WebRTC connections may continue on the previous node. Tasks and files stay there. Old pages and download links cannot operate the newly selected node. Unconfirmed input, approvals and writes are never replayed.

## Updates and recovery

- **Update a node.** Run `npm run deploy`, adding `--build-forward` when helper code changes. Omit `--domain`. Members reject legacy DNS publication or takeover and incompatible `--origin` options.
- **Update the gateway.** Run `gateway:build`, confirm the original account and Worker, then run the deployment and secret commands above. Building alone does not publish.
- **Update persistent forwarding.** Update the Worker, node backend and 0.9.0 helper together. Helper control, data and recovery connections belong to the node that issued the key, even if the browser changes its default node. No Cloudflare management token is needed. An old Worker without fixed-node routing can send a helper to the wrong node, where identity checks reject it.
- **Upgrade the routing protocol.** Use the `immediate` option shown above to update the Durable Object routing logic with the Worker. Otherwise Cloudflare may defer it for five minutes. The newer gateway rechecks the fixed node identity. If an older object does not understand the new parameters, the gateway returns 503 instead of using the default route. The directory is retained. [Cloudflare Durable Object updates](https://developers.cloudflare.com/durable-objects/deployments/durable-objects-code-updates/)
- **Enrollment was interrupted.** Inspect `data/gateway-join.json`, fix connectivity and explicitly repeat the same join command. It reuses the node identity, preserves manual edits and does not retry automatically.
- **Abort an incomplete enrollment.** Use `npm run gateway:join -- --abort` only while `data/gateway-join.json` still exists. If registration was already sent, check the remote directory first. If the node is registered, select another node in the browser and remove this registration. For a completed enrollment, see [Restore a standalone entry](gateway-migration.en.md#restore-the-standalone-entry-after-a-successful-join).
- **The switch response was lost.** The page reads the current route without resubmitting. Open the workstation manually after confirming the result.
- **Remove a node.** Select another node first, then remove its registration. Tasks, files and the tunnel on the machine remain intact.

## Migrate an existing standalone domain

To move `https://old.example.com` behind an existing gateway at `https://desk.example.com`, use the [migration procedure](gateway-migration.en.md). It adds a separate backend to the existing tunnel and can register the same node identity while leaving the workstation and tasks in place. After verification, retire the old entry or add its exact hostname to `ALLOWED_HOSTS` to keep direct domain access alongside the gateway.

If the desired permanent hostname still points directly to a tunnel, replace that CNAME with a Worker Custom Domain. Cloudflare cannot create a Custom Domain on a hostname with an existing CNAME. Preserve the old record, tunnel ingress and private socket, then perform the takeover based on the actual state in the API or dashboard. Restore the saved record if binding fails. Avoid concurrent DNS takeover commands. [Cloudflare's Custom Domains guide](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/)

## Combine the gateway with Access

An outer Access policy on the permanent hostname can protect both the workstation and `/__nodes/`. Gateway administration and the node itself still require their own login.

The Worker must be able to probe each backend. An interactive Access page or another Worker route in front of the backend will block that probe. The project has no service-token configuration for a gateway behind Access at the backend. Preserve the backend hostname when forwarding through the tunnel. The panel accepts matching node and proxy credentials only on its private Unix entry and still checks Host, Origin and CSRF.

## Credentials and limits

The node proxy credential lives in private `data/gateway-node.json`. The gateway password lives on the initialization machine in `secrets/gateway_password`. The account's Durable Object holds the directory and route. Keep private files out of Git. Build artifacts contain neither the raw password nor a Cloudflare management token.

Gateway state is limited to 128 KiB, 16 join codes and 8 valid sessions. A probe has a four-second deadline. A switch has a 15-second lease so concurrent or expired results cannot replace a newer selection. Control requests are capped at 8 KiB. File and WebSocket streams stay out of the directory. Private node configuration is limited to 4 KiB and one join recovery record to 256 KiB. [Test coverage and deployment checks](verification.en.md)

[Documentation](README.en.md) · [Deployment options](deployment.en.md) · [Operations and troubleshooting](operations.en.md)
