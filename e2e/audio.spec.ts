import { expect, test } from '@playwright/test';

test('audio panel: volumes + adaptive persist and drive the shared gain graph', async ({
  page,
}) => {
  await page.addInitScript(() => {
    const Native = window.AudioContext;
    const gains: GainNode[] = [];
    (window as unknown as { __gains: GainNode[] }).__gains = gains;
    class Tracking extends Native {
      createGain() {
        const gain = super.createGain();
        gains.push(gain);
        return gain;
      }
    }
    Object.defineProperty(window, 'AudioContext', { value: Tracking, configurable: true });
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await page.keyboard.press('Space');
  await page.getByTestId('audio-settings-toggle').click();
  await expect(page.getByTestId('audio-panel')).toBeVisible();

  const setRange = async (id: string, value: string): Promise<void> => {
    await page.getByTestId(id).evaluate((el, v) => {
      const input = el as HTMLInputElement;
      input.value = v;
      input.dispatchEvent(new Event('input', { bubbles: true }));
    }, value);
  };
  await setRange('volume-master', '40');
  await setRange('volume-music', '30');
  await setRange('volume-sfx', '60');
  await expect(page.getByTestId('audio-panel')).toContainText('40');
  await page.getByTestId('adaptive-toggle').uncheck();

  const stored = await page.evaluate(() =>
    JSON.parse(localStorage.getItem('tetris.audio.v2') ?? '{}'),
  );
  expect(stored).toEqual({ master: 0.4, music: 0.3, sfx: 0.6, adaptive: false });
  const busValues = await page.evaluate(() =>
    (window as unknown as { __gains: GainNode[] }).__gains.map((g) =>
      Number(g.gain.value.toFixed(2)),
    ),
  );
  expect(busValues).toContain(0.4);
  expect(busValues).toContain(0.3);
  expect(busValues).toContain(0.6);

  await page.reload();
  await page.getByTestId('audio-settings-toggle').click();
  await expect(page.getByTestId('volume-master')).toHaveValue('40');
  await expect(page.getByTestId('volume-music')).toHaveValue('30');
  await expect(page.getByTestId('volume-sfx')).toHaveValue('60');
  await expect(page.getByTestId('adaptive-toggle')).not.toBeChecked();
});

test('music keeps scheduling across solo scene/pause changes without restart', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(String(error)));
  await page.addInitScript(() => {
    const Native = window.AudioContext;
    const track = { starts: 0 };
    (window as unknown as { __sound: typeof track }).__sound = track;
    class Tracking extends Native {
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
    Object.defineProperty(window, 'AudioContext', { value: Tracking, configurable: true });
  });
  const starts = (): Promise<number> =>
    page.evaluate(() => (window as unknown as { __sound: { starts: number } }).__sound.starts);

  await page.goto('/');
  await page.locator('h1').click(); // first gesture starts the music
  await expect(page.getByTestId('music-toggle')).toHaveText('MUSIC ON');
  await expect.poll(starts, { timeout: 4000 }).toBeGreaterThan(3);

  await page.getByRole('button', { name: 'Play', exact: true }).click(); // solo scene
  const a = await starts();
  await page.waitForTimeout(600);
  expect(await starts()).toBeGreaterThan(a);

  await page.keyboard.press('KeyP'); // paused -> menu scene (layer crossfade, no restart)
  await page.waitForTimeout(400);
  const b = await starts();
  await page.waitForTimeout(600);
  expect(await starts()).toBeGreaterThan(b);
  await expect(page.getByTestId('music-toggle')).toHaveText('MUSIC ON');
  expect(errors).toEqual([]);
});

test('audio dialog: modal over the game, closes via Escape/backdrop, pauses solo play', async ({
  page,
}) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await page.getByTestId('audio-settings-toggle').click();
  const dialog = page.getByRole('dialog', { name: 'AUDIO SETTINGS' });
  await expect(dialog).toBeVisible();
  await expect(page.getByTestId('audio-panel')).toBeVisible();
  await expect(page.getByTestId('overlay')).toContainText('PAUSED'); // solo paused behind dialog
  await expect(page.getByTestId('volume-master')).toBeFocused();

  await page.keyboard.press('Escape');
  await expect(page.getByTestId('audio-panel')).toHaveCount(0);
  await page.getByTestId('audio-settings-toggle').click();
  await expect(page.getByTestId('audio-panel')).toBeVisible();
  await page.getByTestId('audio-close').click();
  await expect(page.getByTestId('audio-panel')).toHaveCount(0);
  await page.getByTestId('audio-settings-toggle').click();
  await page.getByTestId('audio-backdrop').click({ position: { x: 6, y: 6 } });
  await expect(page.getByTestId('audio-panel')).toHaveCount(0);
});
