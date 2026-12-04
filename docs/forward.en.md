# Port forwarding with eight helper slots

[简体中文](forward.md) · **English**

The workstation provides eight fixed slots, labeled **助手1** through **助手8**. Run one helper on each computer and enter its slot key. You can then manage several TCP or serial rules from the browser. Downloads cover Windows x64 and ARM64, and Apple Silicon and Intel Macs. UDP port forwarding is unavailable. Check the full helper build ID, `0.9.0+<commit>`, when upgrading.

## Deploy and start a helper

1. [Deploy the node](deployment.en.md). The first initialization creates eight independent keys. Normal deployment and service restarts preserve them.
2. Once the final domain and node path are set, run `npm run build:forward`. The build needs Go **1.26.4**, Python, Git and the checkout's Git metadata. To update the services and build helpers together, use `npm run deploy -- --build-forward`. Plain `npm run deploy` does not build helpers. [Verify the four packages](deployment-checklist.en.md#3-build-and-publish-the-forwarding-helpers).
3. Sign in as the workstation administrator. Open **Port forwarding** and select a slot. An administrator page that is locked or has lost control cannot view keys or manage rules. Temporary accounts can view only keys the administrator has explicitly shared.
4. Download the package for the helper computer. On Windows, double-click the EXE. On Mac, unzip the package and double-click `Start.command`. Paste the slot key into the helper window and press Enter.
5. The helper prints the controlling node and its rules. Leave the window open. Ctrl+C ends all mappings on that computer. Enter the same key next time you start it.

The key includes the server entry, the full `/node/<slug>/` path when applicable and the node identity. A Windows download of the same version and architecture can serve several nodes. The key selects the actual entry at startup. The helper does not accept one-time pairing codes, `--server` or `--allow-reverse`. If another instance is already using a key, the second connection is refused. Choose another slot for a second computer.

## Manage helpers in the browser

Slots keep their numbers and cannot be added, renamed or removed. Tabs appear side by side when space permits. The rest go in a dropdown at the end, which shows the selected slot when it is outside the visible group. This behavior is the same on phones, tablets and computers.

Each page shows the slot selector, key, online state and rules. Expand download and installation instructions as needed. You can inspect the version and SHA256 separately. Each rule shows its direct or relay path, current connection count and target verification status.

When adding or editing a rule, the dialog previews which machine will listen and which will reach the target. Direct address hints are under **Advanced**. The node address can inherit the node's hint. Helper addresses default to automatic discovery, or you can select a reported interface or enter an address. The browser's own IP is not copied to the helper. You can save while offline. Changes apply when the helper reconnects. Editing, disabling or deleting a rule immediately revokes that rule's old authorization and connections, even if the helper's management channel is offline. Other rules keep running. No terminal input or device commands are generated.

Closing an unsaved form requires confirmation. Briefly switching windows keeps the form values but clears the displayed key. On return the page reads it again. Closing the page or losing management permission clears the form.

**Regenerate key** asks the administrator to confirm. It invalidates the old key immediately and disconnects that helper and its mappings. The saved rules remain. Restart or reconnect it with the new key. The other seven helpers are unaffected. An administrator can read or copy the current key at any time. Leaving or hiding the page or losing management access clears the key from the browser's memory. It is never saved in browser storage.

Each helper has a separate **Allow temporary accounts to view this helper key** option, off by default. Temporary accounts see only shared slots. They may read, copy or refresh the existing key. They cannot generate a key or view rules and devices. Hiding the key or letting a temporary account expire revokes web access to it. To invalidate a copy already taken, the administrator must regenerate that slot's key.

## Rule directions

New rules default to access **from the node to the helper side**. The form looks for an available listener starting at 22001, or at 2222 for the opposite direction. Node-side suggestions avoid all saved helper rules and node management ports. Helper-side suggestions check that helper's rules only. Disabled and offline rules still reserve their ports. A suggested name combines helper, connection type and listening port and avoids existing names on the same helper.

You can edit both the name and port. A subsequent direction or type change preserves manual choices. Editing an existing rule also preserves its name and listening port. Suggestions consider only known rules. Saving and actually opening a listener still check for concurrent changes and operating-system port conflicts. An unknown save outcome preserves the submitted values for inspection.

| Direction | Loopback listener on | Target reachable from | Example |
| --- | --- | --- | --- |
| Node host → helper network or serial (default) | Node host | Helper computer's network or local serial port | Node `127.0.0.1:22001` → helper-side `192.168.1.1:22` |
| Helper computer → node network | Helper computer | Node host's network | Helper `127.0.0.1:2222` → node-side `192.168.1.10:22` |

The **node host** runs the web terminal or AI. The **helper computer** runs the downloaded executable and may be a different device from the one with the browser.

Connect to `127.0.0.1:<listening-port>` on the machine in the listener column. The opposite end opens the target connection. A node-side target of `127.0.0.1` means the node host. A helper-side target of `127.0.0.1` means the helper computer. Either can also reach a LAN device on its own side.

Network targets accept literal IPv4 or IPv6 addresses. Domain names are not resolved. Listening ports range from 1024 to 65535, excluding workstation management ports.

Both directions use one connection-type selector for SSH, Telnet, Web/HTTP, HTTPS and custom TCP. Serial is available only from the node to the helper side. SSH, Telnet, HTTP and HTTPS suggest target ports 22, 23, 80 and 443 respectively. You can use a different port such as 8080 or 8443 and keep the chosen type for editing and AI prompts. HTTPS certificates and TLS termination belong to the target service. Forwarding carries its TCP bytes.

Each listener port on a given helper computer must be unique. Node listeners must be unique across the node. Different helper computers can use the same local port. Two enabled rules on the same helper cannot claim the same [serial device](serial.en.md).

### Copy a prompt for an AI

A node-to-helper rule offers **Copy AI prompt** for Codex or another assistant. It includes machine identities, node entry, direction, listener, target, serial settings, state at the time of copying and a connection example to run on the node. A helper-to-node rule offers **Copy connection details**.

Check where the command should run and what task it should perform. A helper-side `127.0.0.1` refers to the helper. The state snapshot alone does not prove the target service is reachable. HTTPS examples retain the hostname, SNI and certificate checks. The prompt contains no helper key or password. Copying executes nothing.

If clipboard access is unavailable, select and copy the displayed text manually. Editing the rule, hiding the page or switching helpers clears the old text so it cannot be mistaken for the new topology.

## Network interfaces and serial devices

Expand **Device information** to see interface names, enabled or disabled state, IPv4 addresses, prefix lengths, subnet masks and serial devices. The helper reports every 30 seconds. You can also request a refresh. Select a reported serial device or enter a valid path. Enumeration neither opens the port nor scans other LAN devices.

An offline helper shows the timestamp of its last report. Limits are 128 interfaces, 128 serial ports, 32 IPv4 addresses per interface and 1,024 addresses in total. A list over 32 KiB is marked as truncated.

Online status requires valid helper messages. After 75 seconds without a device report or equivalent message, the management connection is released. A proxy answering WebSocket heartbeats cannot extend that deadline. Normal exit appears on the next page refresh. A broken connection may take until timeout. If a status read fails, the page shows **Helper status unconfirmed**. A failed download-list request does not prevent status updates.

## Connections and recovery

Rules on one helper share a WebRTC direct connection and an authenticated WSS relay standby, but have separate authorization, counters and revocation. New TCP connections prefer a healthy UDP/DTLS path over LAN IPv4, public IPv6 or IPv4 NAT traversal. If direct is unavailable they reuse WSS without a new handshake per TCP connection. Helpers currently do not support TURN. One node allows up to eight forwarding peers, including closing peers. Each helper supports up to 24 simultaneous direct streams. Additional connections use WSS. Management and signaling use the existing website without a separate LAN certificate.

**New connections** shows the preferred route for the next TCP connection, distinguishing LAN, IPv6, NAT traversal and public IPv4. **Existing connections** counts sessions actually pinned to direct or relay. Existing TCP streams are never migrated. Probes do not open the application target. If opening a target has an unknown result, the helper does not retry over another path or resend bytes. Each rule has independent editable address hints. Editing a rule rebuilds its connections. [UDP ports and diagnostics](lan.en.md)

A page refresh, closing the browser, logout, screen lock or switching the gateway's default node leaves issued helper keys valid.

| Interrupted connection | What happens |
| --- | --- |
| Overall helper management | Configuration and inventories pause. Reconnects back off at 1, 2, 4, 8 and 15 seconds. Healthy individual mappings can still accept new TCP connections. |
| Shared WSS standby | Relayed TCP streams on it end and their clients reconnect. Healthy direct streams continue while WSS is rebuilt. |
| Shared WebRTC path | Direct TCP streams end and their clients reconnect. New TCP connections use healthy WSS while direct probing continues. |
| Control for one rule | Healthy data sessions can survive within the original 30-second, eight-handshake window. New clients wait. Expiry closes the old mapping. |
| Node panel process | Existing TCP streams end. The helper uses its original key to rebuild enabled rules and clients open new connections. |

Recovery never replays application bytes or serial operations. Rule edits, disabling and deletion still revoke the old mapping immediately while the overall management channel is offline.

## Downloads and first use on a Mac

Helper downloads can use a separate WebRTC file channel. If it is not ready, the browser waits up to an extra 1.5 seconds, then uses HTTPS. Each package is limited to 32 MiB. Direct downloads verify size and SHA256 before saving. A transfer that fails after starting needs a manual retry. Downloading does not attach a VNC or PTY viewer.

Locally compiled Windows EXEs are unsigned by default. The project has applied to SignPath Foundation for open-source code signing. When a matching signed release is available, an administrator can publish its original files on a node. Check the signature in Windows file properties and compare the SHA256 on the download page. [Code signing policy](windows-signing.en.md)

After updating the node and helper, a new TCP connection can fall back to shared WSS **before** opening the target if the direct quota is full. Existing direct connections continue and small messages have reserved capacity. Once a target-open request has been sent, the connection will never switch routes to retry.

The Mac helper requires macOS 12 or newer. Choose Apple Silicon for an M-series machine or Intel for an Intel Mac. The ZIP contains the executable, `Start.command` and `README.txt`, with executable permissions on the program and launcher. From the extracted directory you can also run:

```sh
./codex-cloud-forward
./codex-cloud-forward --version
./codex-cloud-forward --licenses
```

The Mac packages currently have no Developer ID distribution signature or Apple notarization. If macOS says it cannot verify the program, check the source, version and SHA256. Follow [Apple's instructions](https://support.apple.com/en-us/102445) to open **System Settings → Privacy & Security** and select **Open Anyway** for the recently blocked file. If the launcher is also blocked, confirm it separately. The project provides no script to disable Gatekeeper or automatically remove quarantine attributes.

## Builds and clean replacements

### Routine builds and upgrades

```sh
npm run build:forward
# Or specify the full entry URL
npm run build:forward -- https://desk.example.com/node/node-a/
```

The build reads `PUBLIC_ORIGIN` and `ENTRY_BASE_PATH` from the persistent `.env`. A standalone build leaves the workstation running. Client devices need no Go, Node.js or Python. After an entry change, republish the node's download manifest and copy the target node's key. The Windows executable from the same signed release can still be used. For helper code changes, download the new build. Existing v2 keys and rules remain valid. Update the Cloudflare gateway as well when `/forward/transport` needs [fixed-node helper routing](gateway.en.md#updates-and-recovery).

An ordinary fixed-slot v2 upgrade needs no cleanup. The HTTP and HTTPS connection types require a matching updated helper. Documentation edits alone need no helper rebuild.

### Explicit reset of an old format

This procedure is for retiring an earlier storage format. Old keys, rules and device inventories are not migrated to the new format. A clean installation initializes directly. Only when you intend to discard those old authorizations and rules, end the mappings, stop the panel, remove just the old forwarding configuration and deploy again.

```sh
systemctl --user stop codex-cloud-panel.service
rm -f -- data/panel/forward-agents.json data/panel/devices.json
npm run deploy -- --build-forward
```

This discards the former helper authorizations and rules while retaining workstation accounts, files and terminal tasks. Private `data/panel/forward-agents.json` is limited to 128 KiB with mode 0600 and contains the eight slot secrets and rules. Keep it out of Git. The helper computer stores neither keys nor traffic logs.

## Limits and troubleshooting

Each helper can save 16 rules. A node supports 32 active mappings. Each TCP rule allows up to eight clients and 32 connection attempts per ten seconds. Each serial rule accepts one client.

| Symptom | What to check |
| --- | --- |
| Helper offline | Process, network, node entry, whether the key was regenerated and whether the complete build ID matches the node |
| Key already online | Choose another slot to keep the existing connection. |
| Rule inactive | Inspect the rule's error, port conflicts, IP, serial path and permissions. |
| Save outcome unknown | Refresh the rule list before deciding whether to resubmit. |
| Direct fails but relay works | Continue over relay and check UDP, firewall and local network permissions. |
| An outer Access policy rejects the helper | Helpers do not use browser cookies or complete an interactive Access login. |

`TCP_FORWARD_PORTS=*` allows all non-management target ports by default. Set at most 16 ports to restrict TCP targets, or leave the value empty to disable them. Rules check the current restrictions when reapplied. Serial rules are independent of this TCP list. Restart the panel after an environment change.

**Copy diagnostic report** includes enumerated states and counts and omits keys, addresses, ports, rule names and serial paths. [Protocol, publication and test coverage](forward-protocol.en.md)

[Documentation](README.en.md) · [Deployment options](deployment.en.md) · [Operations and troubleshooting](operations.en.md)
