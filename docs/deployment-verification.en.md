# Verify a deployment

[简体中文](deployment-verification.md) · **English**

After installing, joining or upgrading, run the verifier from the source checkout on the machine you are verifying. It reads the saved deployment configuration, including the hostname and mode, independent of values inherited from an old shell. The checks do not install dependencies, edit configuration, restart services, take desktop control or send terminal input.

## Workstation nodes

As the deployment user, run this command for either workspace mode and for standalone or multi-node entries.

```sh
npm run verify:deployment
```

The default checks do not sign in. To verify a real account and published helpers, explicitly select the relevant options.

```sh
npm run verify:deployment -- --login --forward
```

`--login` reads the local private password file, creates one verification session, runs the checks and signs out. The default checks create no session. The verifier checks the entry's identity and the applicable Cloudflare relay before sending credentials. It attempts login once. The screen stays locked if already locked, and the verifier does not take control.

Updated nodes and self-hosted centers use an available administrator session slot. When all eight slots are occupied, verification returns HTTP 429 and preserves existing logins. Verification sessions live only in memory, expire within five minutes and end on service restart. When space is tight, a regular login replaces a verification session first. Older services may still treat verification as a regular login with the usual lifetime and replacement rules.

Pass `--forward` if you require helpers, so a missing build is reported. The verifier also checks previously published local packages when it finds a publication record, even without this option.

On nodes configured to use a signed Windows release, it checks the published manifest SHA256, full source commit and both Windows file digests against the saved configuration. Verify the publisher on the target computer as described in the [code signing policy](windows-signing.en.md).

### Cloudflare relay check

For [automatic failover](cloudflare.en.md#automatic-failover), check the active protocol under **Connection status → Server uplink**. Verify WebSocket upgrades and two-way interaction after login when the backup takes over. If UDP remains unreliable and stock HTTP/2 reports the Host error below, follow that guide to build the failover connector.

For standalone Tunnels and Cloudflare gateway nodes, `relay-upgrade` sends one anonymous WebSocket upgrade request to `/session/connect` at the active entry. It expects HTTP 401 and checks the node identity. It sends no credentials and never claims a viewer. If the check fails, verification skips the subsequent login. A pass confirms that the upgrade reached the authentication boundary. Verify bidirectional traffic after login in a browser.

If `/readyz` succeeds but `relay-upgrade` returns 502, check the Tunnel logs for the same time. If the Tunnel uses a private Unix socket and HTTP/2 and reports `http: no Host in request URL`, first confirm that outbound UDP for Cloudflare Tunnel is allowed. Record the previous value, set `TUNNEL_PROTOCOL=quic` in the node's local `.env`, then run the commands below. Restarting the tunnel briefly interrupts public connections while tasks keep running.

```sh
systemctl --user restart codex-cloud-tunnel.service
npm run verify:deployment -- --login
```

If QUIC cannot register, restore the previous value, restart the tunnel again and check outbound connectivity. Keep the private socket and Host and Origin checks in place. See [Cloudflare's protocol settings](https://developers.cloudflare.com/tunnel/advanced/run-parameters/#protocol).

## Self-hosted centers

Verify the center separately from its nodes. From the **center source checkout**, use the pinned Node.js installed on that machine.

```sh
sudo /opt/codex-selfhost/bin/node \
  scripts/verify-deployment.mjs --role center
```

Add `--login` to verify the center administrator account. By default the verifier reads `/etc/codex-selfhost/server.env`. For a different configuration directory pass `--config-dir /path/to/config`. Reading that directory and the administrator password may require root. Verify forwarding packages on each workstation node.

When `SELFHOST_INTERNAL_PORT` is set, the verifier checks `/internal/healthz` on the separate loopback port. Both `ok` and `isolated` must be true. A passing public `/healthz` does not cover this check. For an older shared listener the report calls for manual migration. Rerun the center's full `install` with its original parameters to synchronize Caddy and frps, then verify again.

Use the installed `/opt/codex-selfhost/bin/node`. The installer may reuse that runtime directly, so `bootstrap/node/bin/node` might not exist. The script path in the example is relative to the retained center checkout.

For private CAs, a node uses its saved `SELFHOST_CA_FILE`. To specify a trusted CA explicitly, add `--ca-file /path/to/ca.pem`. Supply the CA explicitly on a center with a private certificate. Every HTTPS request checks the chain, validity period and hostname without changing system trust.

## What the verifier checks

| Check | Workstation node | Center |
| --- | --- | --- |
| Configuration | Mode, fixed identity, final hostname and full node path, consistency with gateway or center settings | Center role, hostname and configuration |
| Services and environment | User services for the mode, applicable tunnel or frpc. Reuses `deploy --check`, including `native:doctor` and applicable WSL checks, plus `server:doctor` on a self-hosted node. | Center, frps, Caddy and coturn system services |
| Actual entry | `/readyz` on the full path, node identity, task host and file service | HTTPS `/healthz`, public homepage, `/admin/` login page and anonymous node list |
| Cloudflare relay | Anonymous WebSocket upgrade returns 401 and matches the expected node identity | N/A |
| UI | `/ui-version` matches the UI revision generated from the checkout | Admin subpath is reachable |
| Optional login | Node admin login, workspace mode and logout | Center admin login and logout |
| Backend revision (with `--login`) | Panel, management and file services, plus execution service in desktop mode | Center service |
| Forwarding helpers | All four packages exist, share a build and use the final entry. Each local SHA256 matches. With login, checks all four download paths and their metadata at the real entry. Each link's `generation` must match the release verified locally. Legacy manifests without a generation require links without query parameters. | Verified on each node |

Plain HTTP is allowed only on loopback. For an HTTPS deployment the verifier tests the actual HTTPS entry. A self-hosted node uses its full `/node/<slug>/` path. A Cloudflare gateway checks its current global default node. If that is another machine, verification reports an identity mismatch and leaves routing alone. When Access or an admin network allowlist blocks the request, run verification from an allowed environment.

For a standalone HTTPS node, the tunnel service check runs only if the tunnel token file has content. The empty file created by `setup` also supports local, SSH and privately managed HTTPS deployments.

The local commit identifies the **checkout**. The report lists uncommitted source changes, the UI revision, service activity and whether running backend code matches as separate checks. See [Operations](operations.en.md) for which services a change affects.

With `--login`, the verifier reads `/api/backend-version` on the actual node or `/admin/api/backend-version` on the center. Each Node.js service hashes the modules reachable from its entry point, the project manifest and the locked production dependencies. Changes confined to development dependency declarations and packages marked as development-only in npm lockfile v3 leave the digest unchanged. Shared, transitive and optional runtime dependencies still count. The panel includes the web terminal's Python helper, and the file service hashes its Python source. Each process records its digest, start time and PID at startup. A UI reload leaves those records intact. The verifier compares them to local source and reports `match`, `mismatch` or `unavailable` per component in `deployment.backend`. An older service without the endpoint cannot pass. Use the maintenance procedure to update the affected service and rerun the check. Verification does not require restarting the existing desktop or terminal task.

When upgrading to this digest format, Node.js services still running the previous version will report a mismatch. In desktop mode, schedule a separate update of the actions service as described in [Operations](operations.en.md).

Backend digests cover service startup code. They exclude UI-only assets, runtime configuration, credentials, workspaces and helper packages. Device input, actual network paths and downloaded binaries have separate checks.

All four helpers must share one build. A frontend or documentation commit may be newer. To require a particular build:

```sh
npm run verify:deployment -- --helper-build 0.9.0+abcdef0 --login
```

Replace the example with the build you require. This option also enables `--forward`. Comparing local hashes to public metadata leaves the full public download, execution on the target Windows or Mac machine and serial hardware checks to the manual steps.

## JSON and exit codes

For an automated consumer, run:

```sh
npm run --silent verify:deployment -- --json
# Explicitly verify login and helpers
npm run --silent verify:deployment -- --json --login --forward
```

The report contains `version`, `deployment`, `checks` and `summary`. Checks use `pass`, `fail`, `manual` or `skip`. The output excludes passwords, cookies, CSRF tokens, helper keys, proxy credentials and terminal contents. No log file is written automatically.

Recognized failures include a stable `reason` and, for HTTP failures, a numeric `httpStatus`. These distinguish timeouts, DNS errors, certificate failures, wrong nodes and stale UI versions without including server error bodies. Network checks report the result of a single attempt.

| Exit code or field | Meaning |
| --- | --- |
| `0` | Automated checks passed. Read the manual items. |
| `1` | An automated check failed or did not complete. |
| `2` | Invalid arguments. |
| `summary.automatedOk` | True when there are no automated failures. |
| `summary.manual` | Number of items left for manual verification. |
| `summary.acceptanceComplete` | True when there are no failures or manual items. Usually `false` because actual interaction is a manual check. |

After an exit code of `0`, work through the [deployment checklist](deployment-checklist.en.md#4-check-the-deployment-before-handing-it-over). Test the actual desktop or terminal, input, files, reconnection, selected network paths and target devices. Development and simulated checks are described in [Testing and verification](verification.en.md).

## Related commands

| Command | When to use it |
| --- | --- |
| `npm run deploy -- --check` | Check the environment before installing or while troubleshooting. Public entry and helper checks come later. |
| `npm run native:doctor` | Check local node dependencies. |
| `npm run server:doctor` | Inspect the self-hosted node's relay, CA, membership and recovery state. |
| `npm run verify:deployment` | Combine applicable local checks with tests of the actual entry after deployment. |
| `npm test` and other development suites | Verify code behavior in a development environment. |

Limits are 64 checks, 64 KiB of configuration, a 4 KiB password file, a 16–512-character password and a 256 KiB CA. Network requests have a 6-second deadline, a 512 KiB response limit and no redirects. Child commands get 12 seconds and 16 KiB of output. Helpers are verified one at a time with the existing four-platform limit, 32 MiB per package and a 4 KiB manifest. The verifier creates no persistent queue or background task and schedules no retries.

Backend revision checks read at most 256 source files, 1 MiB per file and 8 MiB in total. Dependency parsing runs in a separate process without executing source code, with a 5-second deadline and 128 KiB response limit. The diagnostics endpoint reads only fixed local services with bounded responses and wait times. It leaves services and tasks in their current state.

[Documentation](README.en.md) · [Deployment checklist](deployment-checklist.en.md) · [Operations](operations.en.md)
