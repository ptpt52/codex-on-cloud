# Browser compatibility testing

[简体中文](compatibility.md) · **English**

The commit, pinned Playwright release, browser binaries and test environment together define a compatibility result. Previous browser versions and pass counts are recorded in the [verification archive](archive/verification.en.md).

## Automated matrix

`npm run test:compat` runs selected cross-engine specs using the [compatibility configuration](../playwright.compat.config.mjs).

| Engine | Projects | Device profiles |
| --- | --- | --- |
| Chromium | `chromium-desktop`, `chromium-phone`, `chromium-tablet` | Desktop, emulated Pixel 7, touch tablet |
| Firefox | `firefox-desktop` | Desktop |
| WebKit | `webkit-desktop`, `webkit-phone`, `webkit-tablet` | Desktop, emulated iPhone 13 and iPad Pro 11 |

Coverage includes narrow screens and rotation, Chinese IME composition, focus, finding and copying text, terminal tabs and actions, files, device forwarding, recovery, multi-node login and self-hosted center administration. Check `testMatch` in the configuration for the exact set of files. The number of tests changes with the features.

`npm run test:browser` runs the separate, full phone and desktop Chromium regression suite. See [Continuous integration](ci.en.md) for job groups, deadlines and artifacts.

## Run the matrix

Install locked dependencies in an isolated development directory, then install the browser binaries for that Playwright version.

```sh
npm ci
npx playwright install chromium firefox webkit
npm run test:compat
```

All three engines need their system libraries. Use an Ubuntu 24.04 development environment matching CI where possible. Leave production system libraries and application dependencies under their normal upgrade policy.

`CHROME_PATH`, `FIREFOX_PATH` and `WEBKIT_PATH` can each point to the matching engine's executable or launcher. Set only the paths for the engines you intend to use. To isolate a project or list its tests:

```sh
npm run test:compat -- --project=firefox-desktop
npm run test:compat -- --list
```

Artifacts go in the ignored `test-results/compatibility/` directory. Failures retain screenshots and traces. Use test accounts, temporary browser profiles and isolated nodes for fault injection. Record user-space isolation, browser emulation and physical-device tests separately. A temporary launcher on a development machine is not a runtime dependency.

## Verify on a physical device

Use a dedicated test instance from Android, iPhone, iPad or another target device.

1. Check login, account and password autofill, setting a screen lock and unlocking it. Verify the browser's native “save password” prompt yourself.
2. In both the desktop and the web terminal, check Chinese composition, cumulative dictation, word corrections, punctuation and resuming after a pause. Rotate the device, open the soft keyboard and check for obscured text or lost drafts. Confirming an IME candidate should leave the command unsubmitted. On the desktop use Enter in the shortcut bar. In the input helper, paste and press Enter separately.
3. Select history in the web terminal, use the system copy menu, test clipboard permission and try the manual fallback.
4. Check tile and dropdown terminal selectors, the actions menu, renaming and canceling. On multi-node entries, check that each node uses its own login identity.
5. Enter and leave fullscreen, wake the screen, background and resume the page, then switch between Wi-Fi and cellular.
6. Enable the file, device or forwarding features you need. Check their permissions and confirm the original task is still running.

Send test input only to an idle test terminal. Linux WebKit exercises a different environment from iOS Safari. Synthetic composition and visualViewport events do not exercise a real IME, soft keyboard or system permission prompt.

[Documentation](README.en.md) · [Deployment options](deployment.en.md) · [Operations and troubleshooting](operations.en.md)
