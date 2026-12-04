> Archive. This document records an earlier proposal. For instructions that apply to the current release, start at the [documentation index](../README.en.md).

# Proposal for TURN and a public entry on a privately operated VPS

[简体中文](turn-selfhost-plan.md) · **English**

This was a design proposal, written before implementation. The project has since shipped a [self-hosted center](../selfhost-server.en.md), [node enrollment](../selfhost-node.en.md) and authenticated TURN. Consult those guides and the current code for what is supported today.

The analysis was based on commit `77502e1` on November 7, 2026. Configuration fields, interfaces, scripts and test names proposed here describe the plan at that time.

The proposed order was to **add authenticated TURN to existing installations first, then offer a Linux VPS entry as an alternative to Cloudflare**. Configuring STUN/TURN separately from the public entry would let the two phases ship independently.

## 1. Goals and scope

- Add TURN to an existing Cloudflare deployment without requiring a change of entry.
- Support desktop and terminal-only modes with Caddy, frps and coturn on the VPS, and frpc on the local host.
- Let the VPS supply HTTPS/WSS, the reverse tunnel and optional STUN/TURN. Keep the workspace, Codex credentials, tasks, frontend and application APIs on the local workstation.
- Support direct and TURN-relayed WebRTC, retaining HTTPS/WSS for the page, management APIs and fallback.
- In a fully self-hosted deployment, point DNS and STUN/TURN to the VPS without a runtime Cloudflare dependency.

The first release targeted one user, one local instance and one public domain. The plan excluded a multitenant platform, public TURN service, general-purpose open proxy and custom reverse tunnel. Public IPv4 hole punching, ICE-TCP and RFC 6062 TCP allocation were outside the scope of adding TURN.

## 2. Starting point in the code

| Component | Behavior at the time | Proposed change |
| --- | --- | --- |
| `panel/rtc-network.mjs` | One UDP STUN URL. Rejected relay and public IPv4 candidates. | Separate direct and relay policies and parse ICE configuration and candidates strictly. |
| `panel/rtc.mjs`, `panel/forward-rtc.mjs` | werift received empty `iceServers` and filtered candidate pairs and probe sources. | Configure ICE for both peers and adapt TURN transport, pairing and receive checks. |
| `panel/rtc-guard.mjs` | Cleared the dependency's implicit STUN and checked HMAC, ufrag and authorization on UDP receive. | Separate outer TURN traffic from the encapsulated ICE and DTLS traffic. |
| `panel/server.mjs`, `panel/config.mjs` | `/api/me` returned STUN. Negotiation required login, control and CSRF. | Issue short-lived credentials under authorization, bind them to negotiation and retain compatibility. |
| `panel/public/rtc.js`, `rtc-stats.js`, `viewer.js`, `terminal.js` | One STUN server, a 1.5-second gathering limit and mostly direct/WSS labels. | Add TURN credentials, gathering deadlines, actual path classification and switching policy. |
| `panel/forward.mjs`, `client/forward/direct.go` | `rtc_config` sent STUN only. Go/Pion also filtered public IPv4/relay and accepted configuration only once. | Negotiate capabilities, refresh temporary configuration and update Go candidate and route selection. |
| `scripts/deploy.mjs`, `native/tunnel.mjs`, `native/service-units.mjs` | Installation, startup and service definitions were tied to cloudflared. | Select a provider and support installing, running and migrating to frpc. |
| `panel/diagnostics.mjs`, `panel/public/app.js` | Read a fixed cloudflared diagnostics endpoint. | Use provider-specific diagnostics and show public entry, TURN and actual data path separately. |

The pinned dependencies were `werift@0.26.0` in Node and `pion/webrtc/v4@v4.2.26` in Go. The server explicitly disabled implicit default STUN. Adding TURN would require changes beyond a URL or an SDP filter.

## 3. Architecture in two phases

### Phase one: add TURN to existing entries

```text
Browser ── HTTPS/WSS ── existing entry (Cloudflare or local HTTPS) ── local panel
   │                                                        │
   ├───────────────── direct WebRTC: ICE / DTLS / SCTP ────────────────┤
   │                                                        │
   └────────── TURN client connection ── coturn VPS ── TURN client ────┘
```

Browsers, the Node panel and Go helpers would use TURN as needed. Tests had to force both endpoints through TURN and verify actual data. First load, authentication and SDP signaling would still use the HTTPS entry.

### Phase two: move the public entry to the VPS

```text
Browser ── HTTPS/WSS :443 ── Caddy ── 127.0.0.1:37080 ── frps
                                                        ▲
                                        locally initiated TLS tunnel to :7000
                                                        │
                                                       frpc
                                                        │
                                              panel on 127.0.0.1:36080

Browser / Go helper ── direct WebRTC or coturn on the same VPS ── local panel
```

The local machine would initiate the tunnel and carry data in both directions. It would need neither a public IP nor a router port mapping. The VPS would not host Codex, the desktop stack or the workspace.

STUN discovers an address. TURN forwards encrypted DTLS traffic. frp forwards the panel's HTTP and WebSocket traffic. A TURN server alone cannot serve the page or its APIs.

## 4. Phase one: TURN

### 4.1 Configuration and compatibility

The proposal included these settings, with the exact schema to be fixed in the first implementation change:

```dotenv
# Keep the existing behavior when TURN is not configured.
WEBRTC_ENABLED=1
WEBRTC_STUN_URL=stun:stun.example.com:3478
# Application path policy: direct, auto or relay.
WEBRTC_ROUTE_POLICY=auto
# The server, relay address and credential file are configured on the host.
WEBRTC_TURN_CONFIG_FILE=./secrets/turn.json
```

| Policy | Proposed behavior |
| --- | --- |
| `direct` | Use allowed direct candidates, then WSS on failure. Do not request a TURN allocation. |
| `auto` | Offer both direct and TURN candidates and ordinarily prefer direct. Identify the actual path from the selected pair. Retain WSS fallback. |
| `relay` | Force relay-only ICE for restricted networks and acceptance tests. Fall back to WSS if it fails. |

Application policy `direct/auto/relay` would map onto the browser's standard `iceTransportPolicy` values `all/relay`. Direct mode would omit TURN and filter relay candidates. Unconfigured installations would default to `direct`. Explicit `auto/relay` would require valid TURN configuration and report invalid configuration rather than silently selecting another policy. `WEBRTC_ENABLED=0` would take precedence.

TURN configuration would specify known server URLs, allowed public relay IPs and ports, realm and a shared-secret file path. Proposed production forms were `turn:…?transport=udp`, `turn:…?transport=tcp` and `turns:…?transport=tcp`, each admitted only after testing pinned dependency support. URLs could not embed credentials or accept arbitrary paths, query parameters, redirects or client-selected servers.

The existing `WEBRTC_STUN_URL` could remain empty. TURN on IPv4-only networks would work independently of `WEBRTC_IPV6=1`. Phase one could use an existing coturn with manual instructions. Phase two would automate installation on both machines.

### 4.2 Verify dependencies first

Test the pinned releases before integration:

1. Allocate UDP relays from werift, Pion and the target browsers and exchange DataChannel traffic relay to relay.
2. Verify UDP, TCP and TLS from client to TURN and verify trusted certificates. TCP/TLS control can carry a UDP relay allocation independently of ICE-TCP.
3. Exercise the authentication challenge, Refresh, CreatePermission, ChannelBind and release on close. Cover timeout, bad credentials and bad certificates.
4. Trace werift's TURN socket and decapsulation relative to the existing ICE guard, identifying each wrapped receiver.
5. Test two allocations on the same coturn, IPv4/IPv6 relay addresses, the allowed port range and cleanup of background peers.

If the pinned werift proved insufficient, first submit a small compatibility adapter or a separately pinned upgrade with security regressions. Starting, recovering or retrying an install could never silently upgrade dependencies. UDP success would not qualify TCP/TLS for release. Untested transports would be explicitly rejected or marked unsupported.

### 4.3 Short-lived credentials and authorization

Use coturn's shared-secret mechanism. Keep the secret only in private files on the local panel and coturn. Give browsers and Go helpers a short-lived username/credential pair held in connection memory, outside URLs, browser storage and logs. Usernames would contain an expiry and scope identifier without a real account name. Use the pinned coturn version's REST HMAC scheme and synchronize clocks.

A proposed `POST /api/rtc/config` would reuse login, Host, Origin, CSRF, screen access and current-viewer checks. Terminal requests would also bind the slot and pane token. Responses, sent with `Cache-Control: no-store`, would include bounded `iceServers`, `policy`, `expiresAt`, a negotiation ID and capability version. Accounts without viewing rights could not obtain desktop or terminal credentials.

Bind configuration and the offer to one session, control generation, target and negotiation ID. Takeover, sign-out, changed authorization or timeout invalidates it. A consumed ID cannot establish another peer. The server would generate separate credentials for its own peer so the two ends do not share an allocation identity.

Issue helper credentials against existing mapping authorization independently of desktop control. A versioned extension to `rtc_config` on authenticated WSS would carry short-lived ICE configuration and a bounded refresh operation. Update Go's one-time configuration handling while keeping the original STUN field. Old helpers would retain their direct/WSS paths without gaining TURN implicitly.

The initial proposal suggested ten-minute credentials and a 30-second negotiation ID. Refresh two minutes before expiry and use the existing single candidate slot if an allocation needs replacement. Stop assigning new TCP streams to an expiring peer and route new connections through WSS or a new peer. Let old streams drain if possible or clearly disconnect them at expiry, without migrating or replaying bytes. Long-running tests would cross credential expiry.

Go renewals would share the global peer limit. With no free slot, WSS would serve new flows until the old peer drained and could be replaced. Real tests against the pinned coturn would establish how long existing allocations actually survive rotation.

Revoking application access closes peers and control/data access immediately. A copied TURN credential may still consume coturn resources until its expiry. Short lifetimes, issuance limits and global allocation quotas bound that exposure.

### 4.4 Candidate and receive policy

Keep the existing direct address rules without broadly enabling public IPv4 host/srflx. Accept public IPv4 or IPv6 relay candidates only within explicitly configured relay IPs and ports. Keep relay candidates disabled when TURN is off.

Production relay addresses would be ordinary, explicitly authorized public addresses. Exclude loopback, link-local, multicast, mapped and other special ranges. The administrator's configuration and controlled resolution establish the per-negotiation allowlist. A remote `typ relay` designation alone is insufficient. Configure the TURN control hostname separately from the relay addresses. Tests may inject isolated addresses explicitly.

Apply the same policy to SDP, actual candidate pairs, learned peer-reflexive addresses and the receive path. Require one data m-section, a SHA-256 DTLS fingerprint and valid ports and protocols throughout. A broader SDP filter with a runtime that still drops valid traffic cannot work. Making `peerAddress()` accept everything would lose the underlying protection.

Use two layers of receive checks:

- The outer layer admits only configured TURN server connections and matching transactions, and checks TURN authentication, transaction and connection state. STUN discovery also accepts valid replies only from the configured endpoint.
- After decapsulation, check the original ICE HMAC, both ufrags, session authorization and authenticated endpoint. Verify the negotiated DTLS fingerprint. Retain packet size, checks per second, early-check and endpoint limits.

TURN Allocate/Refresh responses and ChannelData need their own handling. They must neither be treated as ordinary ICE Binding requests nor bypass validation. Keep implicit dependency STUN disabled.

Configure coturn authentication, realm and quotas. Reject loopback, private, link-local, metadata and multicast peer targets for IPv4 and IPv6. Preserve the necessary traffic between public relay addresses on this instance and verify relay-to-relay on one host. Keep management, metrics and debug interfaces private.

### 4.5 Scheduling and diagnostics

Keep WSS readily available. TURN allocation delays must not hold up the first usable connection. Direct and TURN candidates belong to the same ICE negotiation. A viewer would retain at most one active peer and one candidate, with idle input, two pings, reauthorization and explicit activation checks.

With TURN disabled the plan retained the then-current 1.5 seconds for gathering and 12 seconds overall. With TURN enabled it proposed up to four seconds for gathering and 20 seconds for credentials, both peers' gathering, signaling and the DataChannel. Client and server activation deadlines would need to agree. Candidate failure would leave WSS available.

After losing a direct path, first restore WSS, then probe a TURN-capable candidate in the background. While TURN is active, create another candidate only to find a better direct path or renew credentials. Retain 15/30/60-second backoff, suspension while hidden or offline, and switching cooldown.

Show direct WebRTC, TURN-relayed WebRTC and HTTPS/WSS separately. Classify a path as TURN if either selected candidate is a relay. Record candidate types, address family and RTT, plus `relayProtocol` when available. A UDP ICE candidate does not reveal whether the client talks to TURN over TCP/TLS. Display unknown when the data is absent.

Report server readiness, TURN authentication or allocation failures, ICE timeout, DTLS failure and signaling timeout separately. Keep current state and bounded error codes only, without persisting SDP, credentials, candidate history or terminal contents.

## 5. Phase two: public entry on a Linux VPS

### 5.1 Services and network

Use Caddy for trusted HTTPS and WebSockets, frps for the reverse tunnel, local frpc for forwarding to the fixed loopback panel and coturn from phase one.

| Location or service | Proposed ports | Purpose |
| --- | --- | --- |
| VPS Caddy | TCP 443, usually TCP 80 | Public entry, ACME and HTTPS redirect. First release independent of HTTP/3. |
| VPS frps | TCP 7000 | Verified TLS and tunnel authentication. |
| frps forwarding listener | `127.0.0.1:37080` | Caddy access only. Limit which remote ports can be requested. |
| VPS coturn | UDP/TCP 3478 and TCP 5349 | STUN, TURN UDP/TCP and TURN TLS, enabled only for verified transports. |
| VPS coturn relay | UDP 49160–49223 | Fixed initial allocation range with matching firewall, security group and candidate policy. |
| Local panel/helper | Existing loopback addresses | No public listener. VNC retains its private Unix socket. |
| Local WebRTC | Existing UDP ranges | Direct-path rules remain. Allow outbound access to configured TURN. |

STUN/TURN need direct public sockets outside the Caddy HTTP reverse proxy. TURN over TCP/TLS still requires UDP relay ports to reach peers. The proposal assigns 443, 7000 and 5349 separately. A corporate network allowing only outbound 443 may not support every path. Serving TURN TLS on 443 would require a distinct public IP or another explicit design. Caddy and coturn cannot both bind the same IP and port.

Panel and TURN domains may point to one VPS. Publish only reachable A/AAAA records. Configure an external relay address on a NATed VPS. Both HTTPS and TURN TLS must validate certificates. Plan and verify certificate renewal and safe service reload without terminating local tasks. The VPS requires synchronized time, systemd, open ports and sufficient bandwidth. Initial automated installation would target Ubuntu/Debian, with manual configuration for other distributions.

### 5.2 Provider selection and migration

The proposal added `INGRESS_PROVIDER=local|cloudflare|selfhost` independently of `DEPLOY_MODE=desktop|terminal` and TURN configuration. Examples included Cloudflare with private TURN, a self-hosted public entry with TURN, or self-hosted WSS alone.

An explicit choice would override old token detection. In selfhost or local mode, an existing `secrets/tunnel_token` could not install or start cloudflared. Infer the previous configuration only for installations without the new field. Persist the first explicit migration, preserve it on reruns and reject contradictory arguments.

Where possible retain `codex-cloud-tunnel.service`, with the runner selecting a fixed executable and arguments for each provider. Stop the previous connector before starting its successor. Connector restarts affect public connectivity independently of the task host.

Validate an entry change, stage configuration, replace atomically, start and check services, and restore on failure. Retain at most one private old configuration. Verify DNS propagation and DNS rollback separately from restoring local files.

At the time of the proposal a panel restart for `PUBLIC_ORIGIN` or backend configuration could interrupt viewing and require pairing existing mappings again. Tell operators what will happen. tmux/Codex keep running. A changed domain may require login. Reconnecting only the connector must not restart the panel or host.

### 5.3 Install on both machines

1. On the VPS, check OS, architecture, port conflicts, domain, certificates and firewall, then install pinned Caddy, frps and coturn, dedicated low-privilege accounts and systemd services.
2. Bind frps `proxyBindAddr` to loopback, restrict `allowPorts` and keep management private. Require verified TLS with a private CA, preferably mutual TLS, plus file-backed token authentication.
3. Export connection instructions without secrets. The administrator transfers CA material, client certificate/key, tunnel token and TURN secret privately. The installer does not SSH to another machine or expose secret configuration through download APIs.
4. On the workstation, read bounded configuration, install pinned frpc, verify the server name and certificate, start the reverse tunnel to the fixed panel target, and verify HTTPS, login and WSS.
5. Configure and test self-hosted STUN/TURN. Explicitly replace or clear Cloudflare STUN in a fully self-hosted installation.

frp enabling TLS encryption by default does not ensure frps certificate verification. Generated configuration must specify a trusted CA and name validation. Keep tunnel tokens out of arguments and logs.

At the time, the plan kept the local application's lockfile and Node.js 22+ requirement, plus tmux/Python for terminal-only. It proposed a VPS gateway without Node, Go, Codex or desktop prerequisites. Pin each new external component and its per-architecture SHA-256 before shipping the installer, with no `latest` downloads or uncontrolled upgrades.

### 5.4 Reverse proxy and trust boundaries

Proxy the full site, including `/session/connect`, `/terminal/connect`, `/desktop/websockify`, `/forward/*`, APIs, static files, uploads and helper downloads. Preserve the public Host, Origin, Cookie, Authorization and CSRF headers and WebSocket subprotocol. Authorization remains the local panel's responsibility.

Use loopback HTTP upstream and public `PUBLIC_ORIGIN=https://…` for Secure cookies. Support long connections, streaming and backpressure. Keep the existing 50 MiB upload limit and per-route bounds. Never automatically retry mutating requests or cache authenticated responses, negotiations or terminal data.

Login rate limits then used the socket peer address, so a reverse proxy could combine clients under one key. Keep that conservative behavior initially. Supporting distinct source addresses would need an explicit trusted proxy list, header replacement, bounded parsing and independent tests before using `X-Forwarded-For`.

Caddy terminates TLS and can see HTTPS/WSS contents. TURN forwards DTLS ciphertext. The page and fingerprint signaling still depend on trusting the public entry. A compromised page server is outside this design's protection. An untrusted intermediary would need a separate end-to-end identity or TLS passthrough design.

### 5.5 Diagnostics

Show the local task host, panel, connector, public HTTPS, TURN service and actual application path separately. A running frpc does not verify DNS or certificates. A running coturn does not verify allocation. A VPS outage can coexist with healthy local tasks.

Keep the Cloudflare diagnostics adapter and use a fixed local status source for the self-hosted connector. Management and metrics bind only to loopback. Return allowlisted summaries through the authenticated panel. Browsers cannot submit arbitrary diagnostics URLs.

## 6. Resource and lifecycle limits

These were initial product limits to validate under load before changing them.

| Resource | Proposed initial limit |
| --- | --- |
| ICE configuration | Four URLs of 256 characters each. Configuration file 16 KiB, response 8 KiB. |
| Credentials | Shared secret/token file up to 4 KiB, each certificate file up to 32 KiB. Directories 0700, private keys and secrets 0600. |
| SDP and candidates | SDP 32 KiB, negotiation body 48 KiB. With TURN, up to 12 candidates, eight direct and four relay, with room reserved by type and family. |
| Issuance and negotiation | Up to 16 pending records expiring in 30 seconds. Per authorization scope, six per minute with burst two. Globally, 32 per minute with burst eight. Keep stricter existing peer limits. |
| Active peers | One active viewer peer and one candidate. The then-current forwarding limit was four peers. Add no unbounded retry queue. |
| coturn | 32 allocations overall, four per temporary username. Issuance and global quotas must also hold across username rotation. |
| Relay bandwidth | Initially 8 MiB/s per allocation and 20 MiB/s per instance. Verify units, direction and enforcement on the pinned coturn before adjusting. |
| Processes and buffers | Each gateway service limited to 512 MiB and a finite connection count. Initially one frp connector, one proxy and 64 application connections. Verify native buffer settings against the pinned version. |
| State and logs | No persisted payload, SDP or credentials in logs. Keep current configuration and one rollback. New service logs up to 30 MiB each, rotating three 10 MiB files without changing global logging policy. |

Map each product limit to verified native settings, systemd limits or a dedicated quota. Revise a limit that cannot be implemented before presenting a configuration that claims to enforce it.

Retain PTY, SCTP, WebSocket, upload and forwarding backpressure. Release allocations, TLS sockets, timers and candidates with the peer. Backoff cannot accumulate requests. Closing a browser, changing networks, reconnecting TURN or tunnels, having no viewers or changing the entry must not end tasks.

Never replay prompts, approvals, paste, Enter or previously sent application input. Preserve existing stream recovery deduplication without introducing a proxy retry for input. Existing forwarded TCP streams never migrate or replay bytes. Terminal paste and Enter remain separate. Desktop terminal paste still uses Ctrl+Shift+V.

## 7. Milestones and delivery order

| Milestone | Deliverables | Exit criterion |
| --- | --- | --- |
| M0: establish TURN feasibility | Pinned-version matrix, isolated coturn, receive-check call order, certificate and quota experiments. | Real browser↔werift and Pion↔werift relay-to-relay traffic. Document UDP/TCP/TLS capability and required adaptations. |
| M1: configuration and authorization | Strict configuration, short-lived credentials, authorization and quotas, candidate policy and ICE guard changes. | Preserve direct-path restrictions and pass candidate, HMAC, revocation and over-limit checks. |
| M2: browser TURN | Desktop/terminal TURN, renewal, three path labels, WSS fallback and direct recovery. | Real browsers plus coturn. No duplicate input across switching or credential expiry. |
| M3: Go helper TURN | Capability negotiation, configuration refresh, Pion relay, draining and compatibility. | Both forwarding directions and serial never replay bytes. Old helpers retain their paths. Phase one complete. |
| M4: public entry abstraction | Provider choice, separate runner/systemd/diagnostics, migration and rollback. | Cloudflare regressions pass. A stale CF token cannot affect selfhost/local. |
| M5: install and connect the VPS | Pinned Caddy/frps/coturn, local frpc, TLS and port instructions. | HTTPS/WSS/STUN/TURN work together on a real VPS. Phase two core complete. |
| M6: deployment acceptance and release | Both modes, upgrade and rollback guides, network and fault matrix, recorded results. | Complete real deployment checks and identify remaining platform limits before release. |

Split changes by milestone for review. Begin M4–M6 once phase one passes. Diagnostics and quotas ship with their corresponding capabilities.

## 8. Verification matrix

For backend changes run `npm run check`, `npm test` and `npm run test:desktop`. For browser behavior run `npm run test:browser` and the compatibility matrix. For Go changes run the existing unit tests, race detector, vet, dependency verification and helper builds. Run native desktop, terminal-only, forwarding and serial tests for affected areas.

The proposal called for isolated integration tests for TURN and the VPS entry. Test names were to be settled at implementation. Use dedicated temporary directories, ports, credentials and services. Restrict network blocks to an isolated namespace or dedicated test machine, outside production firewalls, workspaces and task hosts.

| Scenario | Required observation |
| --- | --- |
| Existing instance without TURN | LAN IPv4, public IPv6 and Cloudflare/WSS keep working without a dependency's implicit STUN. |
| IPv4 only, no public IPv6, direct path disabled | Both ends select relay. Desktop and terminal work. Rule out a false pass via a local host candidate. |
| Client outbound UDP blocked | Supported TURN TCP/TLS actually works, or WSS remains available with the correct path shown. |
| TURN UDP/TCP/TLS and bad certificate | Verify each supported path and rejection of a bad certificate. Record results for each browser/dependency. |
| Issuance permissions, forged relay, excessive traffic | Unauthorized clients cannot obtain credentials or use arbitrary targets. Excess work releases resources. |
| Expiry, rotation and revocation | Exercise a long-lived connection across expiry. App revocation closes application traffic immediately. Allocation count stays bounded. |
| TURN outage and Wi-Fi/cellular switch | Fall back to WSS and select a better path when it returns. Preserve drafts and tasks with zero input replay. |
| Both mapping directions, active TCP and serial | New connections choose an available path. Existing streams do not migrate or retransmit bytes after failure. |
| Real Caddy/frps/frpc | Verify login, Host/Origin/CSRF, WSS subprotocol, terminal, desktop, files and helper pairing end to end. |
| Restart frpc/frps/Caddy/coturn independently | Shell/Codex process identities survive. Only affected connections rebuild. |
| Provider change, old CF token and DNS rollback | Honor explicit choices, retain bounded rollback and describe panel restart and re-pairing effects accurately. |
| VPS certificate renewal, long connections and load | New connections work after renewal. Establish effects on old connections, actual quota enforcement and bounded buffers and logs. |

Report fixture-based TURN/management tests separately from real browser protocols, coturn, systemd, Xvfb/x11vnc/noVNC, real Codex tasks, Cloudflare and cross-network VPS deployments. A relay candidate alone, a live process, a reachable port or a passing mock cannot verify an actual relayed connection.

## 9. Completion and documentation

Phase one would be complete when authorized desktop, terminal-only and Go helper sessions could use real TURN through the existing entry, including expiry, revocation, restricted networks and WSS fallback, while preserving task and input behavior.

Phase two would be complete when a user could install the entire public entry on a Linux VPS, connect a local workstation outbound, choose Cloudflare or selfhost, and verify install, diagnostics, renewal, upgrade and rollback. A fully self-hosted configuration would make no requests to default Cloudflare STUN.

The plan called for coordinated changes to `README.md`, `.env.example`, `docs/lan.md`, `docs/architecture.md`, `docs/terminal-only.md`, `docs/forward.md`, `docs/cloudflare.md`, `docs/reliability.md` and a dedicated selfhost operator guide. Record actual verification in `docs/verification.md` and move a capability into the user guides only after it passes.

References: [coturn](https://github.com/coturn/coturn), [TURN RFC 8656](https://www.rfc-editor.org/rfc/rfc8656), [TURN URI RFC 7065](https://www.rfc-editor.org/rfc/rfc7065), [frp TLS](https://gofrp.org/en/docs/features/common/network/network-tls/), [frp authentication](https://gofrp.org/en/docs/features/common/authentication/), [frps configuration](https://gofrp.org/en/docs/reference/server-configures/), [Caddy reverse_proxy](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy).
