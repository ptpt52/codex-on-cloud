> Historical record of a specific environment. For current installation instructions, use the [documentation index](../README.en.md).

# Terminal-only deployment in a free Cloady container

[简体中文](cloady.md) · **English**

This installation ran `terminal` mode in a Cloady Void Linux container without Codex CLI, a graphical desktop or noVNC. The repository's `npm run deploy` and `native:install` expect systemd user services. Here the existing backend ran under separately configured runit services, without a stand-in Codex command or changes to Codex configuration.

## Components and directories

- The ordinary user was `cloud` and the application directory was `/var/lib/codex-cloud/app`. The panel and file helper listened on `127.0.0.1` only. Management and tmux used separate private Unix sockets.
- The container ran Bash, tmux, Python, pinned Node.js 24.22.2 and production packages from the lockfile: `npm ci --omit=dev --omit=optional --ignore-scripts --no-audit --no-fund`. It had no Codex, Go or graphical components. `MAX_TERMINALS=8` set the terminal limit.
- `terminal`, `manager`, `panel` and `tunnel` had separate runit services under `/var/lib/codex-cloud/services`. An exited terminal host stayed stopped. The panel and manager could recover at most three times per minute. Tunnel retries used a ten-second interval.
- Logs for each service lived under `/var/lib/codex-cloud/logs/<name>`. The current file was capped at 128 KiB with up to two rotated files. The application's `secrets/` directory held private keys and login details with file mode 0600, outside Git.
- Public access used a dedicated Cloudflare Tunnel, pinned cloudflared 2026.10.0 and a SHA256 check on the release archive. Only that tunnel's token was copied to the container. The Cloudflare account API token stayed outside it.

## Commands installed for this container

These shortcuts were installed by hand for this deployment. Run them in the Cloady Void service terminal. They are separate from the repository's systemd installer.

```sh
# Start the services. An existing terminal is left running.
codex-cloud-start

# Check the four services
codex-cloud-status

# Restart only the web panel. Terminal tasks survive. This older forwarding setup requires pairing again.
sv restart /var/lib/codex-cloud/services/panel

# Read the panel log
tail -n 50 /var/lib/codex-cloud/logs/panel/current

# Read this instance’s credentials in a trusted terminal only
cat /var/lib/codex-cloud/app/secrets/credentials.txt
```

Closing the browser or SSH session leaves the services running. The `terminal` service owns the real shell and tmux tasks. For a panel connection issue, leave that service alone. If the terminal host has stopped, check the logs before explicitly running `sv up /var/lib/codex-cloud/services/terminal`. This starts a new shell. It cannot recover an ended task or replay its input.

## Platform limits

The Void Linux template had a fixed startup command that did not run the project's service script. **After a container stop, restart or suspension, run `codex-cloud-start` from its terminal to start the services again.** This deployment had no platform startup hook. The data volume kept code, configuration and work files across restarts. Running processes ended with the container. Automatic startup would require a custom image or Compose deployment with an explicit entry command and a data migration. Writing systemd units into this container would not enable them.

The template did not publish public ports or provide an “allow all” security-group setting. The HTTPS entry used an outbound tunnel. Check the actual ICE negotiation to verify direct WebRTC access. A working domain alone tells you nothing about incoming TCP or UDP ports.

Consult the [Cloady free-tier terms](https://cloady.com/docs/free-tier) for resource and monthly usage limits and idle suspension. [Platform concepts](https://cloady.com/docs/concepts) describes container and port publication.

## Migrate to a separate file service

The four runit services above describe the original deployment. A newer terminal host no longer starts the Python helper itself. Before updating the manager and panel, add a dedicated files service that runs `node native/file-agent.mjs` as the same ordinary user, in the same working directory and with the original environment. Apply the manager's limit of three recoveries per minute and the same 128 KiB logs with two rotations. Give the files service an unused `FILE_AGENT_PORT` (for example 36904) and set that same value on the panel. Keep the old terminal and its required helpers running. After updating, verify that `host` and `files` are both true at `/readyz`. Include files in the container's start, status and stop scripts. The administrator must maintain these custom scripts on the deployed instance. The code change recorded here did not operate on that remote instance. A new tunnel can use `tunnel.sock` in the same user's private runtime directory. [Cloudflare setup](../cloudflare.en.md)
