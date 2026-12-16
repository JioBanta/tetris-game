/* Local browser measurement run. Usage: node scripts/measure-browser.mjs (requires built web + server dist). */
import { chromium } from '@playwright/test';

const { createApp } = await import('../apps/server/dist/app.js');

const app = createApp();
await new Promise((resolve) => app.httpServer.listen(0, resolve));
const url = `http://localhost:${app.httpServer.address().port}`;

const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await context.newPage();
const cdp = await context.newCDPSession(page);
await cdp.send('Performance.enable');

const heapBytes = async () => {
  await cdp.send('HeapProfiler.collectGarbage').catch(() => {});
  const { metrics } = await cdp.send('Performance.getMetrics');
  const m = metrics.find((metric) => metric.name === 'JSHeapUsedSize');
  return m ? m.value : 0;
};

await page.goto(url);
await page.getByRole('button', { name: 'Play', exact: true }).click();

// 1. Frame cadence over ~2s of active gameplay with heavy input.
const frames = await page.evaluate(async () => {
  const intervals = [];
  const press = (code) => {
    window.dispatchEvent(new KeyboardEvent('keydown', { code, bubbles: true }));
    window.dispatchEvent(new KeyboardEvent('keyup', { code, bubbles: true }));
  };
  let last = performance.now();
  const start = last;
  await new Promise((resolve) => {
    const tick = (now) => {
      intervals.push(now - last);
      last = now;
      if (Math.random() < 0.08)
        press(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'Space'][Math.floor(Math.random() * 4)]);
      if (now - start < 2000) requestAnimationFrame(tick);
      else resolve();
    };
    requestAnimationFrame(tick);
  });
  const sorted = [...intervals].sort((a, b) => a - b);
  const avg = intervals.reduce((sum, v) => sum + v, 0) / intervals.length;
  return {
    frames: intervals.length,
    avgMs: Number(avg.toFixed(2)),
    p95Ms: Number(sorted[Math.floor(sorted.length * 0.95)].toFixed(2)),
    maxMs: Number(sorted[sorted.length - 1].toFixed(2)),
    fps: Math.round(1000 / avg),
  };
});

// 2. Memory after repeated restarts and mode switches (listener/loop cleanup).
await page
  .getByRole('button', { name: 'Resume' })
  .first()
  .click()
  .catch(() => {});
const heapStart = await heapBytes();
for (let i = 0; i < 20; i += 1) {
  await page.keyboard.press('KeyR');
  await page.keyboard.press('Space');
  await page.waitForTimeout(25);
  if (i % 5 === 0) {
    await page.getByTestId('mode-multi').click();
    await page.waitForTimeout(60);
    await page.getByTestId('mode-single').click();
  }
}
const heapAfterRestarts = await heapBytes();
await page.keyboard.press('KeyP');
await page.keyboard.press('KeyR');
const heapIdle = await heapBytes();

console.log(
  JSON.stringify(
    {
      browser: browser.version(),
      viewport: '1440x900',
      frameCadence: frames,
      jsHeapKB: {
        start: Math.round(heapStart / 1024),
        after20RestartsAndSwitches: Math.round(heapAfterRestarts / 1024),
        backToIdle: Math.round(heapIdle / 1024),
      },
    },
    null,
    2,
  ),
);

await browser.close();
await app.close();
