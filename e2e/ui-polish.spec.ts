import { devices, expect, test } from '@playwright/test';

test('desktop: control hints, SFX toggle persists across reload', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'KEYS' })).toBeVisible();
  await expect(page.getByTestId('touch-hint')).toBeHidden();

  const toggle = page.getByTestId('sfx-toggle');
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  await expect(toggle).toHaveText('SFX OFF');

  await page.reload();
  await expect(page.getByTestId('sfx-toggle')).toHaveAttribute('aria-pressed', 'false');
  await page.getByTestId('sfx-toggle').click();
  await expect(page.getByTestId('sfx-toggle')).toHaveAttribute('aria-pressed', 'true');
});

test('paused overlay explains how to resume', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await page.keyboard.press('KeyP');
  await expect(page.getByTestId('overlay')).toContainText('PAUSED');
  await expect(page.getByTestId('overlay')).toContainText('P or Enter to resume');
});

test('mobile: touch hint replaces keyboard hint', async ({ browser }) => {
  const context = await browser.newContext({ ...devices['Pixel 7'] });
  const page = await context.newPage();
  page.on('pageerror', (error) => {
    throw new Error(`page error: ${String(error)}`);
  });
  await page.goto('/');
  await expect(page.getByTestId('touch-hint')).toBeVisible();
  await context.close();
});

test('SFX schedules audio after a gesture, goes silent when muted, confirms on re-enable', async ({
  page,
}) => {
  await page.addInitScript(() => {
    localStorage.setItem('tetris.music.v1', 'off'); // count effects only
    const Native = window.AudioContext;
    const track = { starts: 0 };
    (window as unknown as { __sound: typeof track }).__sound = track;
    class TrackingAudioContext extends Native {
      createOscillator() {
        const osc = super.createOscillator();
        const start = osc.start.bind(osc);
        osc.start = (when?: number) => {
          track.starts += 1;
          start(when);
        };
        return osc;
      }
    }
    Object.defineProperty(window, 'AudioContext', {
      value: TrackingAudioContext,
      configurable: true,
    });
  });
  const starts = (): Promise<number> =>
    page.evaluate(() => (window as unknown as { __sound: { starts: number } }).__sound.starts);

  await page.goto('/');
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await page.keyboard.press('Space'); // hard drop -> beep
  await expect.poll(starts).toBeGreaterThan(0);

  // Mute: further gameplay is silent (no confirmation beep when switching off).
  await page.getByTestId('sfx-toggle').click();
  await expect(page.getByTestId('sfx-toggle')).toHaveAttribute('aria-pressed', 'false');
  await page.evaluate(() => {
    (window as unknown as { __sound: { starts: number } }).__sound.starts = 0;
  });
  await page.keyboard.press('Space');
  await page.waitForTimeout(300);
  expect(await starts()).toBe(0);

  // Re-enabling plays an audible confirmation tone.
  await page.getByTestId('sfx-toggle').click();
  await expect.poll(starts).toBeGreaterThan(0);
});

test('background music toggles on/off, persists and schedules oscillators only while on', async ({
  page,
}) => {
  await page.addInitScript(() => {
    const Native = window.AudioContext;
    const track = { starts: 0 };
    (window as unknown as { __sound: typeof track }).__sound = track;
    class TrackingAudioContext extends Native {
      createOscillator() {
        const osc = super.createOscillator();
        const start = osc.start.bind(osc);
        osc.start = (when?: number) => {
          track.starts += 1;
          start(when);
        };
        return osc;
      }
    }
    Object.defineProperty(window, 'AudioContext', {
      value: TrackingAudioContext,
      configurable: true,
    });
  });
  const starts = (): Promise<number> =>
    page.evaluate(() => (window as unknown as { __sound: { starts: number } }).__sound.starts);
  const reset = (): Promise<void> =>
    page.evaluate(() => {
      (window as unknown as { __sound: { starts: number } }).__sound.starts = 0;
    });

  await page.goto('/');
  const toggle = page.getByTestId('music-toggle');
  // On by default; browsers hold audio back until the first gesture.
  await expect(toggle).toHaveText('MUSIC ON');
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  await page.locator('h1').click();
  await expect.poll(starts, { timeout: 3000 }).toBeGreaterThan(0);
  await page.waitForTimeout(500); // loop keeps scheduling
  const whileOn = await starts();
  expect(whileOn).toBeGreaterThan(2);

  // Turning it off persists across reload, with no new oscillators.
  await toggle.click();
  await expect(toggle).toHaveText('MUSIC OFF');
  await page.reload();
  await expect(toggle).toHaveText('MUSIC OFF');
  await page.locator('h1').click();
  await reset();
  await page.waitForTimeout(700);
  expect(await starts()).toBe(0);
});
