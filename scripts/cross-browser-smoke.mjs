/* Cross-engine smoke using installed Playwright browser builds. Usage: node scripts/cross-browser-smoke.mjs */
import { chromium, firefox, webkit } from '@playwright/test';

process.env['MATCH_COUNTDOWN_MS'] = '400';
const { createApp } = await import('../apps/server/dist/app.js');
const app = createApp();
await new Promise((resolve) => app.httpServer.listen(0, resolve));
const base = `http://localhost:${app.httpServer.address().port}`;

async function smoke(name, engine) {
  const errors = [];
  let version = 'n/a';
  try {
    const browser = await engine.launch();
    version = browser.version();
    const ctxH = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const host = await ctxH.newPage();
    const track = (page) => {
      page.on('pageerror', (e) => errors.push(String(e)));
      page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
    };
    track(host);
    await host.goto(base);
    // Single player: play and hard drop.
    await host.getByRole('button', { name: 'Play', exact: true }).click();
    await host.keyboard.press('Space');
    await host.waitForTimeout(200);
    const score = Number((await host.getByTestId('score').innerText()).replace(/[^0-9]/g, ''));
    if (!(score > 0)) throw new Error('SP hard drop did not score');
    await host.keyboard.press('KeyP');
    const paused = await host.getByTestId('overlay').innerText();
    if (!paused.includes('PAUSED')) throw new Error('pause overlay missing');
    // Multiplayer: create, join via link, ready, synchronised start.
    await host.getByTestId('mode-multi').click();
    await host.getByTestId('mp-create').click();
    const code = (await host.getByTestId('mp-room-code').innerText()).trim();
    const ctxG = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const guest = await ctxG.newPage();
    track(guest);
    await guest.goto(`${base}/?room=${code}`);
    await guest.getByTestId('mp-room-code').waitFor({ timeout: 8000 });
    await host.getByTestId('mp-ready').click();
    await guest.waitForTimeout(150);
    await guest.getByTestId('mp-ready').click();
    await host.getByTestId('mp-match').waitFor({ timeout: 8000 });
    await guest.getByTestId('mp-match').waitFor({ timeout: 8000 });
    await host.waitForTimeout(700);
    await host.keyboard.press('Space');
    await host.waitForTimeout(400);
    await ctxH.close();
    await ctxG.close();
    await browser.close();
    return { engine: name, version, pass: errors.length === 0, errors };
  } catch (error) {
    return { engine: name, version, pass: false, errors: [...errors, String(error)] };
  }
}

const results = [];
for (const [name, engine] of [
  ['chromium', chromium],
  ['firefox', firefox],
  ['webkit', webkit],
]) {
  results.push(await smoke(name, engine));
}
console.log(JSON.stringify({ results }, null, 2));
await app.close();
process.exit(results.every((r) => r.pass) ? 0 : 1);
