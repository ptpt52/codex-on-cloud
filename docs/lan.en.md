# Direct WebRTC connections, TURN and HTTPS fallback

[简体中文](lan.md) · **English**

Sign in through the workstation's usual website. When the network permits, the desktop, terminal and authorized services exchange data over WebRTC. HTTPS and WSS keep the workstation usable if a direct connection fails. Direct connections use the same task host and require no additional local HTTPS certificate.

```text
Browser ── HTTPS / WSS ── Cloudflare entry or self-hosted center ── node panel
   └──────── WebRTC / DTLS: directly or through self-hosted TURN ────────────┘
```

## Supported paths

| Path | When it works |
| --- | --- |
| Direct private IPv4 | The peers share a host or can reach one another over the LAN and both allow UDP. |
| IPv4 NAT traversal | Both peers can reach an IPv4 STUN server and their NAT and UDP policies allow peer traffic. |
| Direct public IPv4 | The public address is reachable and ICE checks succeed over UDP. |
| Direct public IPv6 | Both peers have globally reachable IPv6 addresses and their routes and firewalls allow UDP. |
| Encrypted TURN relay | The browser connects to a node registered with a [self-hosted center](selfhost-server.en.md#turn) that issues short-lived credentials. |
| HTTPS or WebSocket relay | The configured web entry is reachable even when a direct path is unavailable. |

The workstation supports IPv4 UDP hole punching with STUN and ICE. Production deployments do not offer ICE-TCP. A reachable public IPv4 candidate and successful bidirectional checks let traffic bypass the website relay. Symmetric NAT, multiple layers of NAT or a UDP block may still require a relay. TURN uses the center's fixed public IPv4. Its control connection can use UDP, TCP or TLS, while relay traffic to the peer uses UDP. Forwarding helpers have their own direct and WSS paths and do not inherit the browser's TURN credentials.

STUN discovers addresses. TURN forwards DTLS-encrypted WebRTC traffic. WSS carries fallback traffic through the HTTPS entry. Opening the page, signing in and negotiating when there is no existing connection all require a working website entry.

On a node with multiple network interfaces, automatic selection uses the primary IPv4 address for STUN and can also offer one IPv4 endpoint on another interface. It prefers a second interface on the client's candidate subnet, or uses route priority if mDNS hides the client's IP. Desktop, terminal, file and port-forwarding connections all use ICE to test the endpoints.

If the browser supplies a `.local` name, the node queries each selected LAN interface. A valid reply on either is sufficient, even if the other interface is offline.

## Configuration and ports

### Address hints in the browser

Open **Connection status → Direct address hints**. Both browser fields are optional. Enter bare IP addresses without ports, hostnames or URL schemes.

| Field | Address to use |
| --- | --- |
| Node host direct IP | The workstation actually running the desktop or terminal, including when you use a Cloudflare gateway or a self-hosted center. |
| Browser IP | A reachable address of the phone, tablet or computer running the browser. |
| Helper IP in a forwarding rule | The computer running that helper. A new rule leaves this field empty. Select an online interface reported by the helper or enter an address yourself. |

Private and ordinary public IPv4 addresses and global IPv6 addresses are supported. VPN addresses in `100.64.0.0/10` and IPv6 ULAs in `fc00::/7` require an explicit hint for the corresponding endpoint on that probe. If both ends use such addresses, enter both and check UDP routing. Link-local, multicast, documentation and reserved addresses and IPv6 zone identifiers are rejected.

| Network | Where to start |
| --- | --- |
| Same LAN | Leave the hints empty unless discovery fails. |
| Across VLANs or subnets without working mDNS | Enter each peer's reachable address. |
| Public IPv4 with NAT | Let STUN discover both the external address and the mapped port. An external IP alone cannot account for a changing port. |
| Public IPv6 or VPN | Use assigned, reachable addresses and allow UDP. Enable IPv6 on the node for IPv6 connections. |
| Node with multiple interfaces | Automatic selection probes up to two IPv4 endpoints. Specify a local interface address to pin IPv4 for this probe. An external alias uses the UDP port already bound on the node. |

**Save** applies the hint to the current node's next negotiation. **Save and probe again** verifies ICE, DTLS and a heartbeat, then compares path quality. You can also recheck a healthy WebRTC or TURN path. The UI distinguishes a saved hint, a probe in progress, waiting for idle, an active or standby path and retention of the previous path. It reports whether the selected endpoints match or whether the browser has hidden them.

Each probe tries one candidate at a time for up to 26 seconds. It waits while you are typing, selecting text or reviewing output, using the desktop, or transferring a file. A unified session can move to a healthy WSS standby while replacing the RTC connection and reuse its existing upstream. A failed probe leaves a usable path in place. Changing a helper hint applies to its rule. Other rules' existing TCP connections keep their original path.

Each browser stores hints by node ID, or by the full node path if the ID is unavailable. Nodes on the same domain have independent hints. You can import an older site-wide hint into the current node. **Restore automatic discovery** clears just that node's values. Hints stay out of `.env`, logs and persistent server configuration. NAT, routes and firewalls still determine whether a direct connection succeeds.

### Node settings

Set these values in the node's `.env`. The [configuration reference](deployment-config.en.md) lists accepted ranges and the services that use them.

```dotenv
WEBRTC_ENABLED=1
WEBRTC_IPV6=1
# Pin an IPv4 address assigned to this host, or leave it blank to select up to two interfaces.
# WEBRTC_LAN_ADDRESS=192.168.1.10
# Optionally pin a global unicast IPv6 address assigned to this host.
# WEBRTC_IPV6_ADDRESS=<your-global-ipv6-address>
WEBRTC_STUN_URL=stun:stun.cloudflare.com:3478
```

`WEBRTC_STUN_URL` supplies one UDP `stun:` address for the browser, node and helpers to discover NAT mappings. Leave it empty to disable this source of STUN discovery. A self-hosted center already provides STUN and TURN, so you can set it to `stun:desk.example.com:3478` instead of using Cloudflare STUN. This setting does not accept TURN credentials or a `turn:` URL.

Across networks, the browser, node and helpers each need access to the configured STUN service. The node's LAN bind address selects a local socket. The public NAT mapping still needs to be discovered, including in topologies where browser-only STUN access is insufficient.

Restart the panel to load the configuration:

```sh
systemctl --user restart codex-cloud-panel.service
```

Desktop and terminal tasks survive a panel restart. Helpers use their original keys to restore enabled rules. Clients reconnect their old TCP sessions. To turn off WebRTC set `WEBRTC_ENABLED=0`. For routine changes use the [maintenance procedure](operations.en.md) and leave dependencies alone while tasks are active.

### UDP and relay ports

| Location | Ports | Purpose |
| --- | --- | --- |
| Node | UDP 40000–40015 | Desktop and browser terminal |
| Node | UDP 40016–40047 | Direct port-forwarding data |
| Helper computer | UDP 40048–40111 | Direct connections from Windows and Mac helpers |
| Node | UDP 40112–40143 | Direct authorized services and files |
| Self-hosted center | TCP/UDP 3478, TCP 5349, UDP 49160–49223 | STUN, TURN control and relay traffic |

The node binds the ICE sockets it needs during negotiation. VNC stays on its private socket. These are local port ranges. NAT may choose different external ports, and normal hole punching does not require manual router port forwarding. Allow UDP on the relevant hosts and routers. The application does not change firewall rules. mDNS discovery may use UDP 5353, and STUN needs access to its configured server.

For WSL mirrored networking, also check `hostAddressLoopback` in the [WSL guide](wsl.en.md). IPv6 avoids NAT but may still be blocked by the host, router or ISP.

## Automatic switching and recovery

A relay can display the first frame while the browser probes a direct path. It switches once the encrypted channel works and input and desktop activity are idle. If the direct path fails, it can return to the working relay. New probes pause while the page is hidden and resume when it becomes visible or the network changes.

A unified session compares recent heartbeat latencies. It keeps the faster path, prefers direct when latencies are similar, and promotes a TURN path only if it is clearly faster. Repeated measurements and a cooldown avoid frequent switches. An alternate path stays on standby. Helpers also consider path quality for new TCP connections. Existing connections keep their paths. Heartbeat latency measures neither throughput nor packet loss.

Opening or switching terminals reuses an authenticated direct or WSS connection where possible. Inactive terminal tabs do not each need a permanent viewer connection. Tasks, drafts and display preferences are retained, and late output from an old target cannot appear in the newly selected terminal.

**Reconnecting never resends paste, Enter, prompts, approvals or a write whose outcome is unknown.** Check the remote state before deciding what to do. Detection, verification, handshaking and first-frame preparation have separate deadlines. See the [connection recovery reference](network-protocol.en.md) for the protocol and timing budgets.

Port forwarding has separate management and data channels. Healthy mappings can survive loss of helper management. If a single mapping loses its control connection, it suspends new clients during its recovery window and resumes under the original authorization. A broken TCP connection is never migrated or replayed. See [forwarding recovery](forward.en.md#connections-and-recovery).

## Identify the active path

Open **Connection status** and check the desktop or terminal, input assistant, authorized services, files and forwarding rules separately. Each can use a different path.

- **WebRTC path** shows LAN, IPv6, IPv4 NAT traversal, direct public IPv4 or TURN relay according to the selected address family and candidate types. A LAN peer-reflexive candidate can still be a LAN path. If the statistics are incomplete, the path is shown as unconfirmed. If either endpoint uses TURN, the connection uses relay bandwidth.
- **WebRTC network and endpoints** shows the selected IP family, protocol, address and candidate type at each end. Hidden addresses stay unknown. Both ends can show the center's IP with different ports on a TURN allocation.
- **Round-trip time** includes application queues and processing in a heartbeat or HTTPS probe. It does not measure ICMP latency or packet loss.
- **Network debug log** is off by default. Enable it in **Tools → Current browser → Network debug log** or **Connection status → Network log and current progress**. Recording begins immediately on existing connections. The setting follows other open pages of the same site in that browser. See [browser logging](browser-preferences.en.md#network-debug-log) for export and retention. “Channel ready” means setup succeeded. An active data channel is carrying application traffic. The log identifies active views, standby views and candidate paths. The interval from `view-start` to `view-ready` measures viewer loading and initialization. Connection and first-frame timing follow separately. The log also includes signaling HTTP status, heartbeats, the reason for a wait, unconfirmed bytes, the oldest pending input and the drain budget. See [continuous probing and switching](network-protocol.en.md#continuous-probing-and-switching) for switches during sustained output.
- **Action and channel notices** distinguish a failed connection from an action with an unknown outcome. Dismissing a notice does not release input or retry the action.

## Compare IPv4 UDP mappings with two STUN servers

On the affected node, substitute two trusted STUN hosts that resolve to different IPv4 addresses. On a machine with several interfaces, use `--bind` to choose a local address. The default is the outbound address for the first server.

```sh
npm run diagnose:nat -- --stun stun:HOST_A:3478 --stun stun:HOST_B:3478
```

The command sends Binding requests from the same local UDP address and port to both destinations. It tries each destination at most twice and waits up to three seconds for a response. It reports the result and number of valid replies. The observed public mappings are compared in memory.

| Result | Meaning |
| --- | --- |
| `stable` | Both destinations observed the same mapping on this run. Verify the connection with an encrypted channel and actual data to the intended peer. |
| `destination-dependent` | The destinations saw different mappings. An address learned from one STUN server may not work with another peer. |
| `unknown` | DNS failed, both names resolved to the same IP, or a server did not give a valid response. Check the destinations, outbound interface and UDP connectivity. |

Scripts can use `npm run --silent diagnose:nat` with `--json`. Exit code 0 means the comparison completed, 2 means evidence was insufficient, and 1 indicates an argument or local network error. The result covers only the machine and two destinations tested. Use **Connection status** for browser-side diagnostics.

## Troubleshooting

| Symptom | What to check |
| --- | --- |
| Website login fails | Verify the entry, HTTPS, Tunnel or frpc, and workstation credentials. |
| WebRTC negotiation request times out | Check HTTPS signaling, any outer login and completion of the network request. |
| UDP probe times out | Check both peer addresses, UDP routes, firewalls and the browser's local network permission. |
| UDP connects but the encrypted data channel times out | In the debug log, check ICE path selection, candidate types, DTLS, SCTP and control-channel state. The log records only states and types. If several devices on one subnet time out, temporarily disable Wi-Fi hardware forwarding on the router (such as WED) and repeat with the same devices and addresses. |
| Self-hosted TURN fails | Check the center ports, cloud security group, node availability and credential issuance, then test actual relayed traffic. |
| Direct connection fails but the relay works | Continue using the relay while diagnosing the intended network. Reinstalling the desktop is unnecessary. |

A successful ping on a Mac does not establish that Chrome has local network permission. See [Apple's local network settings](https://support.apple.com/guide/mac-help/mchla4f49138/mac).

## Verification and further reading

Verify the website and relay first. Then use LAN, cellular and public IPv6 connections to check the selected path, recovery and retention of the original task. For a center with TURN, test UDP, TCP and TLS control connections and relayed data.

Automated tests distinguish real WebRTC, DTLS and UDP from simulated RFB or PTY upstreams. Test the actual devices and carrier separately. See [testing and verification](verification.en.md) and the [protocol reference](network-protocol.en.md).

[Documentation](README.en.md) · [Deployment options](deployment.en.md) · [Operations](operations.en.md)
