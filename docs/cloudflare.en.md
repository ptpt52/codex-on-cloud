# Use your own Cloudflare account

[简体中文](cloudflare.md) · **English**

Both workspace modes support Cloudflare. Replace `desk.example.com` and the zone `example.com` with a domain in your account. To select machines in the browser, give each node its own backend hostname, such as `node-a.example.com`, then set up a [fixed gateway](gateway.en.md). To move an existing Cloudflare entry behind a gateway, follow the [single-domain migration guide](gateway-migration.en.md) before changing DNS.

## Credentials and permissions

| Credential | Where to keep it | Purpose |
| --- | --- | --- |
| Cloudflare API token | `secrets/cf_token`, or a file specified with `--api-token-file` | Creates and maintains tunnels and DNS |
| Tunnel token | `secrets/tunnel_token` on each machine | Lets cloudflared connect to that machine's tunnel |
| Gateway join code | `secrets/gateway_code` on the node | Registers a new node with a fixed gateway, if used |

For automatic setup of one node, grant **Cloudflare Tunnel: Edit** on the account, plus **Zone: Read** and **DNS: Edit** on the target zone. Restrict the token to your account and zone. Publishing a gateway also requires **Workers Scripts: Edit** on the account and **Workers Routes: Edit** on the zone, or a Wrangler login with equivalent permissions.

Store the API token on a single line in a file owned by the deployment user, mode 0600, at most 4 KiB. Keep it out of command-line arguments, documentation and Git.

```sh
mkdir -p secrets
chmod 700 secrets
# Save the token in secrets/cf_token using a private editor
chmod 600 secrets/cf_token
```

Use the permission names shown in the Cloudflare dashboard. For HTTP 403, check the account, zone and write permissions. Permission to list resources alone is insufficient to change them. [Cloudflare's Tunnel API guide](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/get-started/create-remote-tunnel-api/)

## Configure a single node automatically

Choose a workspace mode for a fresh installation. This example deploys a terminal-only node.

```sh
npm run deploy -- --mode terminal --install-deps --enable-linger \
  --domain desk.example.com --zone example.com
```

Use `--mode desktop` for a desktop. For an existing installation, keep its workspace mode. You can omit `--mode`, dependency installation and linger options.

```sh
npm run deploy -- --domain desk.example.com --zone example.com
```

The command installs the pinned version of cloudflared, prepares a dedicated tunnel and local configuration, then publishes DNS after the panel, host and file service are ready. It stops on unrelated DNS records or tunnels. To override the default `secrets/cf_token`, append `--api-token-file /path/to/private/file`.

With `--build-forward`, deployment builds all four helper packages and activates their downloads after the public entry commits. If the commit fails and configuration rolls back, the previous downloads remain available. Deployment restarts a previously running panel with its restored configuration and checks readiness. A previously stopped panel returns to its stopped state. If the entry committed but helper publication is unconfirmed, verify the entry and run `npm run build:forward` followed by `npm run verify:deployment -- --forward`.

Sign in at `https://desk.example.com` with the credentials in `secrets/credentials.txt` on the node. Once HTTPS is configured, verify login through the public HTTPS domain.

## Connect an existing tunnel manually

If you manage resources in the Cloudflare dashboard, the node can run without an API token. These steps apply to a standalone node. For a node already in a gateway or center, use its migration or leave procedure.

1. [Prepare the source, Node.js, npm, Python and systemd user services](node-prerequisites.en.md). In a fresh checkout, for example, run `npm run deploy -- --mode terminal --install-deps --enable-linger --origin https://desk.example.com`. For desktop mode, prepare the Codex CLI and change `terminal` to `desktop`. For [manual deployment](manual-deployment.en.md), specify the same `--origin` during the first `setup`.
2. In your account, create or select a remotely managed tunnel dedicated to this node. Give it the public hostname `desk.example.com`.
3. Set its upstream to the panel's private Unix socket. The command below prints the actual path for the current node and user.
4. Use a private editor to save the tunnel's runtime token in `secrets/tunnel_token`, set its permissions to 0600, then run the startup commands below.

For an existing standalone installation, edit `PUBLIC_ORIGIN` in `.env` to the same HTTPS root URL first. `setup --origin` preserves an existing `.env`. Once HTTPS is configured, use the final hostname for login. The public entry becomes reachable after tunnel setup is complete.

Print this node's private upstream.

```sh
node --input-type=module -e 'import {maintenanceSettings} from "./native/config.mjs"; console.log("unix:" + maintenanceSettings().tunnelSocket)'
```

Use the same `XDG_RUNTIME_DIR` as your systemd user services. Keep VNC private and point the tunnel only to your own trusted upstream.

Set the public hostname's service to the full `unix:/…/tunnel.sock` address printed above. The VNC socket and `http://localhost:36080` serve other purposes. Preserve the original Host header. Leave the HTTP Host Header override for localhost unset. [Cloudflare's Unix socket service reference](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/routing-to-tunnel/protocols/)

```sh
chmod 600 secrets/tunnel_token
npm run native:cloudflared
systemctl --user restart codex-cloud-panel.service
npm run native:tunnel
```

The panel and helper listen on loopback. The tunnel uses the private socket. Use one configuration method for a given entry so dashboard changes and API changes cannot overwrite each other.

A manual hostname change does not update `secrets/credentials.txt`. If needed, edit just the workstation address line and keep the username and password. The live entry comes from `.env` and the tunnel configuration. Build helpers against the final HTTPS entry, complete the checks below and run `npm run verify:deployment`.

## Automatic failover

Cloudflare standalone nodes and gateway members default to `failover` on initial deployment and updates. Existing explicit protocol choices are preserved. Local and self-hosted deployments do not enable this feature. The node starts QUIC (UDP) first. If the primary loopback `/ready` check stays unhealthy for 30 seconds, the node starts HTTP/2 (TCP) and keeps retrying QUIC. After 120 seconds of continuous QUIC readiness, HTTP/2 stops accepting new connections. Browsers or helpers may need to reconnect long-lived streams. Desktop and terminal tasks continue running.

Explicitly selecting `auto` delegates protocol selection to cloudflared. The `quic` and `http2` settings still pin a single protocol. Only `failover` uses the separate `cloudflared-failover` build. It fixes the missing URL host when version 2026.10.0 forwards WebSockets to a private Unix socket over HTTP/2. The original Host, Origin and authentication checks stay in place.

The first deployment builds the connector and later deployments reuse the verified build. Use `--install-deps` to install curl, tar, patch, flock and sha256sum. The build uses Go 1.26.8 from the host or its cache when available. Otherwise it downloads a temporary toolchain, checks the [official Go checksum](https://go.dev/dl/) and removes it after the build. Runtime switches require no downloads. Updates restart the tunnel and allow about 75 seconds for either protocol to become ready.

To migrate a node with an explicit protocol choice, you can build and test the connector separately before changing the configuration.

```sh
npm run build:tunnel
```

Record the previous local `.env` values and check for temporary systemd protocol overrides. Keep the entry, credentials and primary diagnostic port. Choose an unused backup port outside existing forwarding rules. Set these two values in `.env`.

```dotenv
TUNNEL_PROTOCOL=failover
TUNNEL_FALLBACK_METRICS_PORT=36905
```

Run these commands in order during a maintenance window. Restarting panel disconnects viewers. If you use forwarding helpers, append `--forward` to the verification command.

```sh
npm run deploy -- --check
systemctl --user restart codex-cloud-panel.service
systemctl --user restart codex-cloud-tunnel.service
npm run verify:deployment -- --login
```

Open **Connection status → Server uplink** at the actual entry. Check the protocol and failover state, then test desktop or terminal interaction. Each protocol runs at most one connector. The diagnostic listeners default to loopback ports 36903 and 36905 respectively. To roll back, restore the previous settings, restart panel followed by tunnel, then repeat verification. Keep the private Unix socket as the tunnel origin.

## Optional Access and direct connections

- **Access.** A self-hosted application in Cloudflare One can restrict access to specific identities. The workstation still requires its own login. A gateway backend must be reachable without an interactive Access login page. [Gateway and Access](gateway.en.md#combine-the-gateway-with-access)
- **WebRTC.** The browser tries a direct connection by default and falls back to HTTPS/WSS. To disable it, set `WEBRTC_ENABLED=0` in `.env` and reload the panel. Assess the browser-to-Cloudflare, host-to-Cloudflare and browser-to-node paths separately for IPv4 and IPv6. [Network guide](lan.en.md)
- **HTTPS.** Enable Always Use HTTPS in Cloudflare. HTTPS responses send HSTS. The private entry enforces authentication and Host, Origin and CSRF checks.

## Verify and troubleshoot

```sh
curl -fsS --max-time 15 https://desk.example.com/healthz
curl -fsS --max-time 15 https://desk.example.com/readyz
npm run native:status
journalctl --user -u codex-cloud-tunnel.service -n 50 --no-pager
```

At `/readyz`, check that `ok`, `host` and `files` all report true. Sign in from another network and test your selected terminal or desktop and the file service. An active process alone does not verify the public entry.

| Symptom | Check first |
| --- | --- |
| Host or Origin error | The browser address must exactly match `PUBLIC_ORIGIN`. |
| Error 1033 or no registered tunnel connections | Check the tunnel token, DNS resolution, outbound connectivity and recent connection logs. |
| The page opens but the desktop or terminal does not | Check WebSocket access, the Access policy and host readiness. |
| Relay works but a direct connection fails | Check [UDP and network diagnostics](lan.en.md) before changing the desktop. |
| Preparation or publication stops partway through | [Check the publication record and recover the domain](dns-switch.en.md) before continuing. |

See the [configuration reference](deployment-config.en.md) for DNS, tunnel address families and protocol options.

[Documentation](README.en.md) · [Deployment options](deployment.en.md) · [Operations and troubleshooting](operations.en.md)
