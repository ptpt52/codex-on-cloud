# Continuous integration

[简体中文](ci.md) · **English**

The [checks workflow](../.github/workflows/check.yml) runs on pushes to master, pull requests and manual dispatch. A newer run on the same branch cancels the older run. Use the result for the specific commit you are reviewing.

## Jobs and coverage

| Job | What it covers |
| --- | --- |
| backend | Script syntax, ESLint, flow-budget types, pinned versions and compatibility manifest, bilingual links, Node.js, Python, Go race checks, vet, module verification and actionlint |
| gateway | Pinned Wrangler/workerd, SQLite, HTTP/WSS and persistent routing |
| terminal | Minimal production dependencies, isolated tmux/PTY and terminal lifecycle |
| selfhost | Real Caddy and coturn, TLS and cookie routing, forced relay, forwarding through node paths with a real Go helper, and isolated Linux NAT traversal |
| browsers | Chromium desktop, phone and tablet, Firefox, and WebKit desktop, phone and tablet |
| chromium-regression | Full phone and desktop Chromium regression suite in a separate job |
| native | Isolated Xvfb, XFCE, tmux, noVNC, file handling, pointer input, forwarding and helper builds |

The workflow and lockfiles specify versions and time limits. Actions retains artifacts from failures, including screenshots and traces from temporary test instances. Tests use dedicated accounts and tokens.

If browser system dependencies fail to install, CI moves to the next mirror with a verified Ubuntu signature and refreshes the package indexes before trying again. There are at most three mirrors. CI downloads the pinned browser after the system dependencies are ready.

WebKit tablet runs in three shards. Chromium desktop, phone and tablet, Firefox desktop, and WebKit desktop and phone each run in two shards. Each shard uses one worker. Up to five browser jobs run at once. Documentation-only pull requests skip this matrix and the separate Chromium regression. Pushes after merges and manual runs still run both.

## Run checks locally

Start with [Testing and verification](verification.en.md) and [Browser compatibility](compatibility.en.md). For native checks, install the relevant system dependencies in an isolated development environment and run the commands you need.

```sh
npm run test:lifecycle
npm run test:supervision
npm run test:display
npm run test:viewport
npm run test:pointer
npm run test:terminal-only
npm run test:forward
npm run test:forward:agents
npm run test:serial
npm run test:forward:publication
npm run test:selfhost:edge
npm run test:turn
npm run test:rtc:nat
npm run test:forward:entry
```

`test:recovery` and `TERMINAL_TEST_SYSTEMD=1 npm run test:terminal-only` require a working systemd user manager. They use uniquely named temporary services. Process-group tests alone do not verify systemd cgroup behavior.

`test:display` also needs the Chromium build for your Playwright version. You can point `CHROME_PATH` to an existing Chrome installation. This test switches between web and desktop views five times with a real browser, an isolated Xterm/PTY and a `setsid` test program. Each round checks the dimensions, processes and input bytes the program actually receives. Authentication and desktop pixels use fixtures. Production Codex sessions are left alone. To exercise the actual service startup path with a systemd user manager, run:

```sh
TERMINAL_REDRAW_SYSTEMD=1 npm run test:display
TERMINAL_REDRAW_SYSTEMD=1 TERMINAL_ROUNDTRIP_DIRECT=1 npm run test:display
```

The second command repeats the continuous switching test over WebRTC. The default uses the relay. Both let the application repaint on its own, without clicking remote content or sending page keys.

Record separately what ran on a real browser, kernel or network and what used a simulated upstream. A cross-compiled package still needs testing on its target Windows or Mac machine and, where relevant, on USB hardware. [Historical records](archive/README.en.md)

## Investigate a failed run

1. Open the Actions run for the commit and locate the failed job and step. A run canceled by a newer commit has a separate status.
2. Find the first failing assertion or process exit. Download that job's screenshots or trace when available.
3. Choose the matching local command and reproduce in isolation. Check whether the failure comes from dependency or network setup, product code, or an assertion that describes an older behavior.
4. Run the affected spec after the fix, then its parent check. After pushing, check the new commit's workflow result.

Use bounded polling for browser animations and asynchronous transitions. For authorization expiry, use a controlled clock or advance time explicitly. Keep assertions in place and set a bounded deadline. Increasing retries can conceal a failure. For example, the find toolbar should stay open after program paging.

When testing fallback on an idle connection, wait for painting, batched consumption acknowledgments and the stream receipts for those acknowledgments. A successful paste or an input receipt alone does not show that output was consumed. The switching spec exercises this with delayed painting. If input is still unconfirmed, create a new logical session under the existing safety rules and leave resubmission to the user.

[Documentation](README.en.md) · [Deployment options](deployment.en.md) · [Operations and troubleshooting](operations.en.md)
