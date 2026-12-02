import { test, expect } from '@playwright/test';
import { fixture } from '../fixture.mjs';

test.use({ serviceWorkers: 'block' });

for (const rollback of [null, 'reject', 'ignore']) test(rollback ?
  `a live browser downgrades a trickle offer after rollback (${rollback})` :
  'a browser can send an early offer and deliver real candidates after the answer', async ({ page }) => {
  const app = await fixture({ webrtc: true });
  const updates = [], offers = [];
  try {
    await page.route('**/trickle-check.html', route => route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Trickle ICE</title>' }));
    if (rollback) await page.route('**/api/me', async route => {
      const response = await route.fetch(), json = await response.json();
      delete json.rtcTrickle;
      await route.fulfill({ response, json });
    });
    const service = rollback !== 'ignore', endpoint = service ? '/api/service/rtc' : '/api/desktop/rtc';
    await page.route('**' + endpoint, async route => {
      const offer = route.request().postDataJSON();
      offers.push(offer);
      if (rollback === 'reject' && offer.trickle) {
        await page.evaluate(() => { window.releaseCandidates = true; });
        return route.fulfill({ status: 400, json: { error: 'unsupported offer' } });
      }
      const answer = await route.fetch();
      await page.evaluate(() => { window.releaseCandidates = true; });
      if (rollback === 'ignore' && offer.trickle) {
        const json = await answer.json();
        delete json.trickleId;
        return route.fulfill({ response: answer, json });
      }
      await route.fulfill({ response: answer });
    });
    await page.route('**' + endpoint + '/candidates', async route => {
      const response = await route.fetch();
      updates.push({ body: route.request().postDataJSON(), status: response.status() });
      await route.fulfill({ response });
    });
    await page.goto(app.config.origin + '/trickle-check.html');
    await page.evaluate(async ({ username, password, service }) => {
      const login = await fetch('/api/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username, password }) });
      const settings = await login.json();
      const viewer = 'a'.repeat(32);
      if (!service) {
        const claimed = await fetch('/api/desktop/claim', { method: 'POST',
          headers: { 'content-type': 'application/json', 'x-csrf-token': settings.csrf },
          body: JSON.stringify({ viewer }) });
        if (!claimed.ok) throw Error('claim failed');
      }
      window.RTCPeerConnection = class extends RTCPeerConnection {
        get iceGatheringState() { return window.releaseCandidates ? super.iceGatheringState : 'gathering'; }
        get localDescription() {
          const description = super.localDescription;
          if (!description || window.releaseCandidates) return description;
          return { type: description.type, sdp: description.sdp.split(/\r?\n/).filter(line => !line.startsWith('a=candidate:') && line !== 'a=end-of-candidates').join('\r\n') };
        }
      };
      const { desktopTransport } = await import('/rtc-transport.js');
      const transport = window.trickleTransport = await desktopTransport(viewer, () => {}, {
        service, probe: true, bootstrap: () => settings,
      });
      await transport.start();
      window.trickleReady = true;
    }, { username: app.config.username, password: app.config.password, service });
    expect(await page.evaluate(() => window.trickleReady)).toBe(true);
    expect(offers[0].trickle).toBe(true);
    expect(offers[0].sdp).not.toMatch(/a=candidate:|a=end-of-candidates/);
    if (rollback) {
      expect(offers).toHaveLength(2);
      expect(offers[1].trickle).toBeUndefined();
      expect(offers[1].sdp).toMatch(/a=candidate:/);
      expect(updates).toHaveLength(0);
    } else {
      expect(offers).toHaveLength(1);
      await expect.poll(() => updates.some(update => update.body.end && update.status === 200)).toBe(true);
      expect(updates.flatMap(update => update.body.candidates)).toEqual(expect.arrayContaining([expect.stringMatching(/^candidate:/)]));
      expect(updates.every(update => update.status === 200)).toBe(true);
    }
    expect(app.inputCalls).toEqual([]);
  } finally {
    await page.evaluate(() => window.trickleTransport?.close()).catch(() => {});
    await app.close();
  }
});
