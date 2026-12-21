/* Capture UI audit screenshots for all key states. Usage: node scripts/audit-screens.mjs <outDir> */
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';

import { devices, chromium } from '@playwright/test';

const outDir = process.argv[2] ?? 'test-results/audit';
await mkdir(outDir, { recursive: true });

const { createApp } = await import('../apps/server/dist/app.js');
process.env['MATCH_COUNTDOWN_MS'] = '900';
process.env['RECONNECT_GRACE_MS'] = '6000';
const app = createApp();
await new Promise((resolve) => app.httpServer.listen(0, resolve));
const base = `http://localhost:${app.httpServer.address().port}`;
const browser = await chromium.launch();
const pageErrors = [];

const shot = async (name, page) => {
  await page.screenshot({ path: join(outDir, `${name}.png`) });
};

const track = (page) => {
  page.on('pageerror', (e) => pageErrors.push(String(e)));
  page.on('console', (m) => {
    if (m.type() === 'error') pageErrors.push(m.text());
  });
};

// ---------- Single player (desktop) ----------
{
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  track(page);
  await page.goto(base);
  await shot('sp-idle', page);

  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await page.keyboard.press('Space');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('Space');
  await page.waitForTimeout(150);
  await shot('sp-playing', page);

  await page.keyboard.press('KeyP');
  await page.waitForTimeout(100);
  await shot('sp-paused', page);
  await page.keyboard.press('KeyP');

  for (let i = 0; i < 80; i += 1) {
    if ((await page.getByTestId('final-score').count()) > 0) break;
    await page.keyboard.press('Space');
    await page.waitForTimeout(35);
  }
  await shot('sp-gameover', page);
  await ctx.close();
}

// ---------- Multiplayer (desktop) ----------
{
  const ctxH = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const host = await ctxH.newPage();
  track(host);
  await host.goto(base);
  await host.getByTestId('mode-multi').click();
  await shot('mp-join', host);

  await host.getByTestId('mp-create').click();
  await host.getByTestId('mp-room-code').waitFor();
  const code = (await host.getByTestId('mp-room-code').innerText()).trim();

  const ctxG = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const guest = await ctxG.newPage();
  track(guest);
  await guest.goto(`${base}/?room=${code}`);
  await guest.getByTestId('mp-room-code').waitFor();
  await host.waitForTimeout(300);
  await shot('mp-lobby', host);

  await host.getByTestId('mp-ready').click();
  await guest.getByTestId('mp-ready').click();
  await host.getByTestId('mp-countdown').waitFor();
  await shot('mp-countdown', host);
  await host.getByTestId('mp-countdown').waitFor({ state: 'detached', timeout: 8000 });
  await host.keyboard.press('Space');
  await host.keyboard.press('Space');
  await host.waitForTimeout(250);
  await shot('mp-match', host);

  for (let i = 0; i < 120; i += 1) {
    if ((await host.getByTestId('mp-result').count()) > 0) break;
    await Promise.all([host.keyboard.press('Space'), guest.keyboard.press('Space')]);
    await host.waitForTimeout(35);
  }
  await shot('mp-result', host);
  await ctxH.close();
  await ctxG.close();
}

// ---------- Mobile (Pixel 7 portrait + landscape) ----------
{
  const ctx = await browser.newContext({ ...devices['Pixel 7'] });
  const page = await ctx.newPage();
  track(page);
  await page.goto(base);
  await page.getByRole('button', { name: 'Play', exact: true }).tap();
  await page.getByTestId('touch-deck').waitFor();
  await page.getByTestId('touch-deck').scrollIntoViewIfNeeded();
  await shot('mobile-sp-playing', page);
  await page.setViewportSize({ width: 915, height: 412 });
  await page.getByTestId('touch-deck').scrollIntoViewIfNeeded();
  await shot('mobile-sp-landscape', page);
  await ctx.close();
}

console.log(`screens written to ${outDir}`);
console.log('page errors:', JSON.stringify(pageErrors));
await browser.close();
await app.close();
