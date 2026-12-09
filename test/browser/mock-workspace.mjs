import { test as base, expect } from '@playwright/test';
import { browserFixture } from '../fixture.mjs';

// Tests using relative URLs own a gateway too. Parallel workers must never
// share the demo's desktop ownership, sessions or display state.
export const test = base.extend({
  legacyTransport: [false, { option: true }],
  mockWorkspace: async ({ legacyTransport }, use) => {
    const app = await browserFixture({ password: 'demo_password_for_tests', rfb: true, ...(legacyTransport ? { seamless: false, fastConnect: false } : {}) });
    try { await use(app); } finally { await app.close(); }
  },
  baseURL: async ({ mockWorkspace }, use) => use(mockWorkspace.config.origin),
});
export { expect };
