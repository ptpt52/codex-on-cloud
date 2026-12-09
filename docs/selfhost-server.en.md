# Deploy a self-hosted center on a public server

[简体中文](selfhost-server.md) · **English**

A center gives multiple workstations one public website and one administration page. It needs an Ubuntu 24.04 server and a domain. Each workstation runs its own Codex, desktop, terminal, file service and tasks. This setup works independently of Cloudflare.

Replace `desk.example.com`, the example public and private IP addresses, and the email address with your own.

[Deployment options](deployment.en.md) · [Connect a node](selfhost-node.en.md) · [Center administration](selfhost-admin.en.md)

## Choose the machine and certificate

| Your situation | What to do |
| --- | --- |
| Connect your computer to an existing center | Follow the [node guide](selfhost-node.en.md). Run the center installer only on the center server. |
| Create a public entry server | Check the [topology](#topology), [ports](#ports) and [DNS](#dns), then [install the center](#install-the-center). |
| Obtain a certificate automatically | Supply the domain, public IP and email. Open TCP 80 and 443. Certbot handles renewal. |
| Use an existing certificate and key | Import the PEM files with `--cert-file` and `--key-file`. Renew the certificate at its source and rerun the installer to load it. |
| Update an existing center | Reuse the original installation arguments. See [installation and recovery](#install-the-center) for services and [center administration](selfhost-admin.en.md) for authorizations. |

The center domain serves HTTPS for every node. The instructions below explain which certificate chain and key belong on the server and which CA certificate a node may need.

## Topology

```text
Browser
  | HTTPS / WSS :443
  v
Caddy  https://<domain>
  |- /             -> public home page: administration and online nodes
  |- /admin/       -> center administration service 127.0.0.1:36180
  `- /node/<slug>/ -> route auth 127.0.0.1:36181 -> frps 127.0.0.1:18080 -> frpc -> node panel

frpc on the node
  | outbound TLS connection to <domain>:7000
  v
frps
  `- Login / Ping / NewProxy / CloseProxy -> center internal API 127.0.0.1:36181

Browser <-> coturn :3478 / :5349 / UDP 49160-49223 <-> node
```

The center does not store workspaces, terminal output, file contents, Codex credentials or node panel passwords.

## Pinned dependencies

- Node.js `24.22.2`
- Caddy `2.6.2`
- frp `0.72.0`
- coturn `4.6.1`
- Certbot `2.9.0`
- Ubuntu 24.04 LTS with systemd
- Services run natively without Docker.

The installer verifies the pinned Node and frp download hashes and the Caddy version. For Caddy, coturn and Certbot, it accepts the Ubuntu repository's candidate when the upstream version matches, including distribution security revisions.

If the server cannot reach GitHub Releases, supply a local copy of the pinned `frps` with `--frps-file`. It must match the same SHA-256. By default Caddy comes from the Ubuntu repository. You can supply a binary of the same version with `--caddy-file`.

## Ports

| Port | Protocol | Use |
| --- | --- | --- |
| 443 | TCP | HTTPS, HTTP/2 and secure WebSocket traffic |
| 7000 | TCP | frpc reverse tunnel over TLS |
| 3478 | TCP/UDP | STUN/TURN |
| 5349 | TCP | TURN over TLS |
| 49160–49223 | UDP | TURN relay |
| 80 | TCP | HTTP-01 and redirection to HTTPS. Optional when importing a certificate. |
| 22 | TCP | SSH. Restrict to the VPN, bastion or administration subnet. |

Allow the required ports in the cloud security group. By default the installer prints UFW suggestions. It changes UFW only when you supply both `--configure-ufw` and `--ssh-cidr`.

The center's public-facing application listener on `36180`, internal callback listener on `36181`, frps HTTP relay on `18080` and frps management on `17500` all bind to loopback. Keep them private. The application allows 224 public connections and 32 internal connections. Caddy limits route authorization to 16 active and idle connections combined, rejects excess requests at 16 concurrent authorizations, and waits up to two seconds for response headers. The center also caps outstanding route authorizations at 16 to leave capacity for frps callbacks. Slow headers on the public listener cannot fill the internal pool. The public listener does not expose `/internal/*`.

## DNS

Point the production domain's A record to the server's public IPv4. The installer checks DNS before changing the system and exits on a mismatch.

```text
<domain>  A  <public-ipv4>
```

If Cloudflare hosts your DNS, set the record to **DNS only**. The installer must resolve `--public-ip`, and frpc on port 7000 and TURN need direct access to the center. If an AAAA record exists, verify HTTPS at that IPv6 address too.

## Install the center

Use a dedicated Ubuntu 24.04 server. The installer manages `/opt/codex-selfhost`, `/etc/codex-selfhost` and the associated system services. It disables the distribution's `caddy.service` and `coturn.service` and uses `codex-selfhost-*` units. Migrate existing sites or TURN services first if the host already serves them.

Install the basic tools and obtain the source:

```bash
sudo apt-get update
sudo apt-get install -y --no-install-recommends \
  git ca-certificates curl tar xz-utils util-linux python3 iproute2 openssl
git clone https://github.com/ptpt52/codex-on-cloud.git
cd codex-on-cloud
```

If you already have the repository, use that checkout. The installer needs `flock` and `prlimit` from util-linux, Python for the install lock, and `ip` to identify the local TURN address. It bootstraps its own pinned Node runtime. The workstation's npm dependencies and `npm run deploy` belong on the node. Keep the center checkout for upgrades, rollback and verification. From its root, run:

```bash
sudo ./scripts/selfhost-server.sh install \
  --domain desk.example.com \
  --public-ip 203.0.113.10 \
  --email ops@example.com
```

The default is Certbot HTTP-01. The server must be reachable from the public internet on TCP 80 and 443.

TURN currently uses IPv4. The installer detects the local private IPv4 from the default route. On a cloud NAT or a host with special routing, append `--private-ip 172.16.0.10` to the full `install` command, substituting the actual private address.

Browser-to-node IPv6 ICE still works. Clients that require an IPv6-only TURN relay, including those with no usable inbound IPv6 path and no IPv4 TURN access, fall back to HTTPS/WSS.

To import an existing chain and matching key, supply PEM files. Their extensions do not matter. In this example, `server.crt` contains the domain certificate and its intermediate chain, and `server.pem` is the private key:

```bash
sudo ./scripts/selfhost-server.sh install \
  --domain desk.example.com \
  --public-ip 203.0.113.10 \
  --cert-file /path/to/server.crt \
  --key-file /path/to/server.pem
```

Before replacing live configuration, the installer checks the domain, validity period, signatures along the chain, CA constraints and key match. Import mode leaves port 80 redirection disabled. Place the leaf certificate first, followed by intermediates. The system trust store can supply a public root. For a private CA, include the root at the end of the chain. A single self-signed certificate is also accepted. Renew imported certificates at their source, update the PEM files, then rerun the installer. Nodes using a private CA join with `--ca-file`.

Install and rollback health checks verify the center's domain, certificate validity and whether the server presents the installed certificate. For an imported private certificate, only that check trusts the supplied chain. The system trust store stays intact.

Caddy serves the center's certificate to browsers. Each node panel listens on loopback and frpc opens an outbound TLS tunnel. A node with a publicly trusted center uses the system trust store. For a private CA, give the node the CA's **public certificate** and keep the server's private key on the center. See [private CA setup](selfhost-node.en.md#private-cas).

In automatic mode the center serves HTTP-01 challenges at `/.well-known/acme-challenge/`. Initial issuance copies the certificate first and starts the full services once the final configuration is in place. The renewal hook restarts frps, Caddy and coturn. Caddy uses `admin off` and does not support `systemctl reload` here. Certificate renewal can briefly disconnect clients while node desktops, terminal hosts and tasks keep running.

To configure UFW, use the following options for SSH on **TCP 22**. For another SSH port, configure and test the firewall separately first. Configure the cloud security group independently.

```bash
sudo ./scripts/selfhost-server.sh install \
  --domain desk.example.com \
  --public-ip 203.0.113.10 \
  --email ops@example.com \
  --configure-ufw \
  --ssh-cidr 198.51.100.0/24
```

Optionally restrict the source networks that can reach the administration page while keeping `/node/<slug>/` available to node users:

```bash
sudo ./scripts/selfhost-server.sh install \
  --domain desk.example.com \
  --public-ip 203.0.113.10 \
  --email ops@example.com \
  --admin-cidr 198.51.100.0/24,192.0.2.10/32
```

The allowlist is saved to `/etc/codex-selfhost/server-settings.json`. Subsequent installs, upgrades and certificate changes reuse it if `--admin-cidr` is omitted. To clear it explicitly use `--admin-cidr none`.

Check service status:

```bash
sudo ./scripts/selfhost-server.sh status
```

Rerunning the original `install` command updates the center with pinned dependencies and retains the previous application directory.

When a release changes a pinned binary, append `--update-binaries` to the original `install` command when you are ready to update the center services. A failed update restores the existing configuration, application, services and executables. The backup covers the center's Node, frps and Caddy binaries. APT manages the Ubuntu system packages.

An application-only update preserves a legacy shared listener when `SELFHOST_INTERNAL_PORT` is absent. To migrate it, rerun the complete original installation. It writes `SELFHOST_INTERNAL_PORT=36181`, the corresponding Caddy authorization URL and the frps plugin URL together, then verifies the internal listener. Keep these settings in sync. Existing authorizations, credentials and node URLs survive. The full installation also updates Caddy's authorization connection limit and timeouts.

To roll back:

```bash
sudo ./scripts/selfhost-server.sh rollback
```

Rollback switches to the previous application and restarts the center and frps using a bounded transaction. It leaves certificates, configuration, Caddy and coturn alone, preserving concurrent certificate renewals and configuration edits. If the directory switch, service restart or health check fails, it restores the version in use before rollback. An interrupted or failed recovery leaves a record. Use `recover` below to restore only the recorded application scope. It does not repeat the version switch or delete authorizations, tasks or workspaces. Recovery from an interrupted full installation still restores its recorded configuration and services.

If the previous application cannot use a separate internal listener, `rollback` refuses before switching or restarting services. To return to that older version, use a separate checkout of the release and run the full original `install` command so the application, `server.env`, Caddyfile and frps.toml agree. Keep the current source and configuration available for recovery.

A dedicated lock serializes installs and updates. During a certificate change the old HTTPS entry remains available. Failed issuance restores the original configuration, application directory and service state. The private `/opt/codex-selfhost/update-backup` holds up to 32 configuration files totaling 8 MiB, up to three executables of at most 256 MiB each and a recovery manifest of at most 32 KiB. A completed install or recovery removes the backup. If recovery is incomplete, it retains the backup and prevents another installation. Resolve the underlying failure, then run:

```bash
sudo ./scripts/selfhost-server.sh recover
```

Runtime bootstrapping has a separate kernel lock. Downloads allow a 15-second connection timeout, at most 300 seconds per attempt and up to three attempts. Both curl and the kernel enforce a 128 MiB archive limit. Only the pinned Node executable is extracted, capped at 256 MiB. The installer verifies SHA-256 and the version before atomic publication. It cleans the single staging directory on failure or at the next install after a forced termination. `status`, `rollback` and `recover` use an already verified pinned runtime, including an existing installed binary. They do not download or upgrade dependencies.

Private files:

```text
/etc/codex-selfhost/admin_password
/etc/codex-selfhost/frp_token
/etc/codex-selfhost/frps_admin_password
/etc/codex-selfhost/turn_secret
```

Keep these files out of Git. The installer reads the administrator password only from `admin_password` and does not write it to the install log.

## Home page and administration

The public home page at `https://desk.example.com/` lists online nodes and links to administration. `/admin/` has its own administrator login. Each workstation is served under `/node/<slug>/`. See [center administration](selfhost-admin.en.md) for authorization, reauthorization, revocation, login identity and the same-origin trust boundary.

## Custom help page

Supply a UTF-8 HTML file with `--help-file /path/to/help.html`. The installer copies it to `/etc/codex-selfhost/help.html` (root owner, group `codex-selfhost`, mode 0640). The home page then links to `https://<domain>/help/`. Include a way back, such as `<a href="/">Home</a>`.

The file lives outside the application directory. Reinstalling without `--help-file` preserves it. To update it independently:

```bash
sudo install -o root -g codex-selfhost -m 0640 /path/to/help.html /etc/codex-selfhost/help.html
sudo systemctl restart codex-selfhost-center.service
```

Without the file the home page has no help link and `/help/` returns 404. To disable an existing page, remove the file and restart the center. The center loads it at startup. It must be a nonempty regular file, not a symlink, at most 512 KiB, and not writable by group or others. An invalid file causes startup to fail with an error.

Anyone can open the help page. Keep keys, passwords and internal workspace material out of it. Store deployment-specific instructions outside the repository. The page supports self-contained HTML, inline CSS, data images and ordinary links. A separate CSP sandbox blocks scripts, forms, external resources and frames, preserving the policies of the home and admin pages.

## Connect a node

Install the workstation locally as its ordinary user. Follow [joining and recovering a node](selfhost-node.en.md) to obtain a key and run `server:join`. If you need forwarding helpers, build them after joining, using the final node URL.

The center installer uses sudo. Workstation npm commands run as an ordinary user. A node needs neither its own domain and certificate nor a Cloudflare account or token.

## TURN

The center issues short-lived TURN credentials only for online nodes. Their maximum lifetime is one hour.

- `turn:<domain>:3478?transport=udp`
- `turn:<domain>:3478?transport=tcp`
- `turns:<domain>:5349?transport=tcp`

Revocation, administrator-initiated disconnection or an offline node stops renewal. coturn rejects loopback, private, link-local, multicast and reserved peer addresses. The separate WSS fallback stays available if WebRTC fails.

## systemd resource limits

- Center: `MemoryMax=768M`, `TasksMax=256`, `LimitNOFILE=8192`.
- frps: `MemoryMax=512M`, `TasksMax=1024`, `LimitNOFILE=65536`.
- coturn: `MemoryMax=512M`, `TasksMax=2048`, `LimitNOFILE=65536`.
- Caddy: `MemoryMax=512M`, `TasksMax=1024`, `LimitNOFILE=65536`.
- There is no fixed limit on the number of authorization records. Each state file is capped at 256 KiB, with up to 512 audit records. When space runs low, the center trims old audit records first and reserves room for revocation. It refuses additions or growth that would exceed capacity and preserves existing authorizations.
- At most 32 configuration writes may run or wait, with four slots reserved for revocation, disconnection and cleanup. Overload returns 503 without automatic retries. A node's join and leave requests must pass a credential check. Canceled requests that have not started are skipped, and credentials are checked again before persisting the change. These limits concern configuration writes, not the number of nodes or data connections.

Logs go to journald. The center and frps run as `codex-selfhost`, coturn as `turnserver`. The system Caddy unit currently runs as root with `NoNewPrivileges`, `PrivateTmp` and `ProtectSystem` restrictions. Workstations on the nodes still run as their ordinary users.

## Verify the deployment

Run the [center verification command](deployment-verification.en.md#self-hosted-centers) from the retained checkout. It checks the separate internal listener, HTTPS, the home page, admin subpath and public node list. It reports center and workstation verification separately. To narrow down a failure, check the system services on the center and test HTTPS from a client:

```sh
sudo ./scripts/selfhost-server.sh status
curl -fsS --max-time 15 https://desk.example.com/healthz
# Run on the center host. For a custom port, use SELFHOST_INTERNAL_PORT from server.env.
curl -fsS --max-time 3 http://127.0.0.1:36181/internal/healthz
```

The separate internal listener should return `ok: true` and `isolated: true`. If verification reports a shared legacy listener, repeat the full installation with the original arguments, then verify isolation again.

Inspect the deployed Caddy configuration for `max_conns_per_host 16`, `unhealthy_request_count 16`, `max_fails 1` and `response_header_timeout 2s` on route authorization. The node reverse proxy should omit `flush_interval -1`. With pinned Caddy 2.6.2 this setting can keep a request waiting for upstream headers after a client cancels, leaving a file slot occupied. The default flush policy propagates cancellation and still streams SSE, unknown-length bodies and WebSockets. Run the full original `install` command to update the Caddyfile. An application-only update or a healthy internal endpoint does not establish that these limits are deployed. `npm run test:selfhost:edge` uses real Caddy, an isolated center and a simulated storage wait to check concurrency, timeouts, recovery of all four file slots after cancellation, and streaming. It does not inject faults into a production node.

Check the workstation under its full node path:

```sh
curl -fsS --max-time 15 https://desk.example.com/node/node-a/readyz
```

The readiness response should report `ok`, `host` and `files` as true and include the expected node identity. Finish the following checks on the actual deployment. Development checks are described in [testing and verification](verification.en.md).

1. Verify HTTPS and WSS with the issued or imported certificate.
2. Connect two nodes with different slugs at the same time and check isolation of paths, cookies, drafts and service workers.
3. Confirm a second node using the same slug is refused.
4. After revoking a key, verify that new requests fail immediately and old WebSockets close within a heartbeat cycle.
5. Verify TURN over UDP, TCP and TLS and a relay-only data path.
6. Restart the center, frps or Caddy and confirm the nodes reconnect while their tasks keep running.

## TURN and forwarding helpers

The center returns short-lived credentials, its fixed public IPv4 and the UDP relay port range over HTTPS. Nodes accept public IPv4 relay candidates only inside that range. The same rule applies to SDP, candidate pairs and inbound packets. ICE message integrity and DTLS checks remain in force. Private IPv4, public IPv6 and HTTPS/WSS fallback remain available. TURN control supports UDP, TCP and TLS, with UDP between relay and peer.

Forwarding helper `0.9.0` supports entries such as `https://desk.example.com/node/node-a/`. TCP, serial, reverse mappings and recovery keep that node prefix, with `https://desk.example.com` as the Origin. After updating the node, run `npm run build:forward` and download the helper again. The build uses `PUBLIC_ORIGIN` and `ENTRY_BASE_PATH` from `.env` or accepts an explicit full node URL. Root-path entries are also supported.

This release provides [eight fixed helper slots and dynamic rules](forward.en.md#deploy-and-start-a-helper). A key includes the full node path. Helpers on different nodes of the same center keep their own authorizations, even when a browser switches nodes. Update the corresponding node backend and download the new helper. The center continues forwarding by the existing node path.

## What the tests cover

`npm run test:selfhost:edge` exercises local TLS, HTTP-01 routing and cookie filtering with real Caddy. Its renewal commands use local fixtures without systemd or public ACME. `npm run test:turn` uses real coturn to send data over forced relays with UDP, TCP and TLS control. `npm run test:forward:entry` builds a real Go helper and transfers TCP data through a node path, using a fixture for desktop management. Check DNS, cloud security groups, public CA issuance, FRP and any Cloudflare deployment separately on the intended server.

[Documentation](README.en.md) · [Deployment options](deployment.en.md) · [Operations](operations.en.md)
