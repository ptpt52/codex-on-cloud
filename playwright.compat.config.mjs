import { defineConfig, devices } from '@playwright/test';
import base from './playwright.config.mjs';

const launch = name => process.env[name] ? { executablePath: process.env[name] } : {};
export default defineConfig({
  ...base,
  testMatch: ['terminal-attachment.spec.mjs', 'workbench-lifetime.spec.mjs', 'framebuffer-standby.spec.mjs', 'page-cache.spec.mjs', 'draft-safety.spec.mjs', 'file-transfer.spec.mjs', 'terminal-manager-ux.spec.mjs', 'tools-mode.spec.mjs', 'tools-ux.spec.mjs', 'sidebar-layout.spec.mjs', 'desktop-input.spec.mjs', 'desktop-touch-input.spec.mjs', 'ios-dictation.spec.mjs', 'terminal-history-drawer.spec.mjs', 'connection-ux.spec.mjs', 'terminal-program-paging.spec.mjs', 'terminal-selection.spec.mjs', 'helper-key-visibility.spec.mjs', 'forward-ux.spec.mjs', 'forward-agents.spec.mjs', 'forward.spec.mjs', 'serial-forward.spec.mjs', 'entry-path.spec.mjs', 'login-identities.spec.mjs', 'selfhost-center.spec.mjs', 'turn-ice.spec.mjs', 'rtc-route.spec.mjs', 'rtc-trickle.spec.mjs', 'rtc-hints.spec.mjs', 'rtc-recheck.spec.mjs', 'rtc-deadlines.spec.mjs', 'compatibility.spec.mjs', 'reverse-forward.spec.mjs', 'direct-panel.spec.mjs', 'relay-switch.spec.mjs', 'terminal-create-stream.spec.mjs', 'shared-entry.spec.mjs', 'gateway.spec.mjs', 'browser-preferences.spec.mjs', 'forward-hints.spec.mjs', 'helper-download.spec.mjs', 'service-rtc.spec.mjs', 'service-lifecycle.spec.mjs', 'service-files.spec.mjs', 'latency.spec.mjs', 'mode-standby.spec.mjs', 'mode-standby-recovery.spec.mjs', 'connection-trace.spec.mjs', 'connection-notice.spec.mjs', 'network-resilience.spec.mjs', 'stream-network.spec.mjs', 'path-quality.spec.mjs', 'compact-toolbar.spec.mjs', 'terminal-tab-overflow.spec.mjs', 'terminal-text-adjust.spec.mjs', 'terminal-history-regressions.spec.mjs', 'terminal-actions.spec.mjs', 'mobile-edges.spec.mjs', 'file-upload.spec.mjs', 'file-list.spec.mjs', 'file-pages.spec.mjs', 'large-file-download.spec.mjs'],
  outputDir: 'test-results/compatibility',
  use: { ...base.use, launchOptions: {}, trace: 'retain-on-failure' },
  projects: [
    { name: 'chromium-desktop', use: { browserName: 'chromium', viewport: { width: 1440, height: 900 }, launchOptions: launch('CHROME_PATH') } },
    { name: 'chromium-phone', use: { ...devices['Pixel 7'], browserName: 'chromium', launchOptions: launch('CHROME_PATH') } },
    { name: 'chromium-tablet', use: { browserName: 'chromium', viewport: { width: 1024, height: 1366 }, isMobile: true, hasTouch: true, launchOptions: launch('CHROME_PATH') } },
    // The isolated WebRTC fixture binds loopback, which Firefox excludes by
    // default. This changes only the test browser, not deployed ICE policy.
    { name: 'firefox-desktop', use: { browserName: 'firefox', viewport: { width: 1440, height: 900 }, launchOptions: { ...launch('FIREFOX_PATH'), firefoxUserPrefs: { 'media.peerconnection.ice.loopback': true } } } },
    { name: 'webkit-desktop', use: { browserName: 'webkit', viewport: { width: 1440, height: 900 }, launchOptions: launch('WEBKIT_PATH') } },
    { name: 'webkit-phone', use: { ...devices['iPhone 13'], browserName: 'webkit', launchOptions: launch('WEBKIT_PATH') } },
    { name: 'webkit-tablet', use: { ...devices['iPad Pro 11'], browserName: 'webkit', launchOptions: launch('WEBKIT_PATH') } },
  ],
});
