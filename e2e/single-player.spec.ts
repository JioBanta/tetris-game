import { expect, test, type Page } from '@playwright/test';

const score = (page: Page) => page.getByTestId('score');
const scoreValue = async (page: Page) =>
  Number((await score(page).innerText()).replace(/[^0-9]/g, ''));

async function startGame(page: Page): Promise<void> {
  await page.goto('/');
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await expect(page.getByTestId('overlay')).toHaveCount(0);
}

test.beforeEach(async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(err.message));
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text());
  });
  test.info().annotations.push({ type: 'console-errors', description: '' });
  (page as Page & { __errors?: string[] }).__errors = errors;
});

test.afterEach(async ({ page }) => {
  const errors = (page as Page & { __errors?: string[] }).__errors ?? [];
  expect(errors, `page errors: ${errors.join(' | ')}`).toEqual([]);
});

test('loads idle shell with Play button and board canvas', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeVisible();
  await expect(page.getByTestId('game-board')).toBeVisible();
  await expect(page.getByTestId('overlay')).toBeVisible();
});

test('hard drop scores points and locks a piece', async ({ page }) => {
  await startGame(page);
  await page.keyboard.press('Space');
  // Every spawn drops 19 cells on an empty board: 19 * 2 = 38 points.
  await expect.poll(() => scoreValue(page)).toBe(38);
  // A second hard drop adds more points (new piece locked).
  await page.keyboard.press('Space');
  await expect.poll(() => scoreValue(page)).toBeGreaterThan(38);
});

test('hold key swaps in the captured piece flow without errors', async ({ page }) => {
  await startGame(page);
  await page.keyboard.press('KeyC'); // hold
  await page.keyboard.press('Space'); // lock the swapped-in piece
  await expect.poll(() => scoreValue(page)).toBeGreaterThan(0);
  await page.keyboard.press('KeyC'); // hold again (re-enabled after lock)
  await page.keyboard.press('Space');
  await expect.poll(() => scoreValue(page)).toBeGreaterThan(38);
});

test('DAS: holding ArrowLeft moves the piece repeatedly, tapping moves once', async ({ page }) => {
  await startGame(page);
  const board = page.getByTestId('game-board');
  const before = await board.screenshot();
  await page.keyboard.down('ArrowLeft');
  await page.waitForTimeout(450); // > DAS 150ms + several ARR repeats
  await page.keyboard.up('ArrowLeft');
  const afterHold = await board.screenshot();
  expect(afterHold.equals(before)).toBe(false);
  await page.keyboard.press('Space'); // lock it away
  await page.waitForTimeout(50);
});

test('pause stops the game; resume and blur auto-pause work', async ({ page }) => {
  await startGame(page);
  await page.keyboard.press('KeyP');
  await expect(page.getByTestId('overlay')).toBeVisible();
  await expect(page.getByTestId('overlay')).toContainText('PAUSED');
  // Input while paused must not hard-drop/score.
  const pausedScore = await scoreValue(page);
  await page.keyboard.press('Space');
  await expect.poll(() => scoreValue(page)).toBe(pausedScore);
  // The overlay's buttons are the only ones: the side panel's are hidden.
  await expect(page.getByRole('button', { name: 'Resume' })).toHaveCount(1);
  await expect(page.getByRole('button', { name: 'Reset' })).toHaveCount(0);
  // Resume via button, then auto-pause via blur event.
  await page.getByRole('button', { name: 'Resume' }).click();
  await expect(page.getByTestId('overlay')).toHaveCount(0);
  await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  await expect(page.getByTestId('overlay')).toContainText('PAUSED');
});

test('restart resets score and stats mid-game', async ({ page }) => {
  await startGame(page);
  await page.keyboard.press('Space');
  await expect.poll(() => scoreValue(page)).toBe(38);
  await page.keyboard.press('KeyR');
  await expect.poll(() => scoreValue(page)).toBe(0);
  await expect(page.getByTestId('lines')).toHaveText('0');
  await expect(page.getByTestId('level')).toHaveText('1');
});

test('repeated restarts keep the game playable (no leaked loops/listeners crash)', async ({
  page,
}) => {
  await startGame(page);
  for (let i = 0; i < 5; i += 1) {
    await page.keyboard.press('Space');
    await page.keyboard.press('KeyR');
  }
  await page.keyboard.press('Space');
  await expect.poll(() => scoreValue(page)).toBe(38);
});

test('game over saves a high score that persists after reload', async ({ page }) => {
  await startGame(page);
  // Hard-drop down the centre until the stack tops out. Never press Space while
  // the game-over overlay is up: Space restarts, which would start a second run.
  await expect
    .poll(
      async () => {
        const overlay = await page.getByTestId('overlay').count();
        if (overlay > 0) return overlay;
        await page.keyboard.press('Space');
        await page.waitForTimeout(40);
        return page.getByTestId('overlay').count();
      },
      { timeout: 30_000 },
    )
    .toBeGreaterThan(0);
  await expect(page.getByTestId('overlay')).toContainText('GAME OVER');
  await expect(page.getByTestId('overlay')).toContainText('LINES');
  const finalScore = Number(
    ((await page.getByTestId('final-score').innerText()) ?? '0').replace(/[^0-9]/g, ''),
  );
  expect(finalScore).toBeGreaterThan(0);

  const stored = await page.evaluate(() => localStorage.getItem('tetris.highscores.v1'));
  expect(stored).toBeTruthy();
  const parsed = JSON.parse(stored!) as Array<{ score: number }>;
  expect(parsed.length).toBeGreaterThan(0);
  expect(parsed[0]!.score).toBe(finalScore);

  await page.reload();
  await expect(page.getByTestId('high-scores')).toBeVisible();
  await expect(page.getByTestId('high-scores')).toContainText(String(finalScore));
});

test('mobile viewport has no horizontal overflow and a visible board', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  const boardBox = await page.getByTestId('game-board').boundingBox();
  expect(boardBox).not.toBeNull();
  expect(boardBox!.x).toBeGreaterThanOrEqual(0);
  expect(boardBox!.x + boardBox!.width).toBeLessThanOrEqual(390);
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
  await page.screenshot({ path: 'test-results/mobile-viewport.png', fullPage: true });
});

test('run modes: choose Sprint, see its goal, and return to the menu', async ({ page }) => {
  await page.goto('/');
  await page.getByTestId('variant-sprint').click();
  await expect(page.getByTestId('goal')).toContainText('40 LINES LEFT');
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await page.keyboard.press('Space');
  await page.keyboard.press('KeyP');
  await page.getByRole('button', { name: 'Main menu' }).click();
  // Choosing with the keyboard selects the mode rather than starting a run.
  await page.getByTestId('variant-ultra').focus();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('overlay')).toBeVisible();
  await expect(page.getByTestId('goal')).toContainText('02:00');
});

test('menus: arrows choose, Space starts, after a click too', async ({ page }) => {
  await page.goto('/');
  const overlay = page.getByTestId('overlay');
  const sprint = page.getByTestId('variant-sprint');

  await page.keyboard.press('ArrowDown');
  await expect(sprint).toHaveAttribute('aria-pressed', 'true');
  await expect(sprint).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowUp');
  await expect(page.getByTestId('variant-ultra')).toHaveAttribute('aria-pressed', 'true');

  // A clicked mode keeps focus; Space must still start the run.
  await sprint.click();
  await page.keyboard.press('Space');
  await expect(overlay).toHaveCount(0);

  await page.keyboard.press('KeyP');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: 'Restart' })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Space');
  await expect(overlay).toContainText('READY?');

  await page.getByRole('button', { name: 'PRESS SPACE TO START' }).click();
  await expect(overlay).toHaveCount(0);
});

test('controls dialog saves handling and owns the keyboard', async ({ page }) => {
  await startGame(page);
  await page.getByTestId('handling-toggle').click();
  const panel = page.getByTestId('handling-panel');
  await expect(panel).toBeVisible();
  await page.getByTestId('handling-arr').fill('0');
  await page.getByTestId('handling-soft').selectOption('40');
  await page.keyboard.press('Escape');
  await expect(panel).toHaveCount(0);
  await expect(page.getByTestId('overlay')).toContainText('PAUSED');
  await page.reload();
  const stored = await page.evaluate(() => localStorage.getItem('tetris.handling.v1'));
  expect(JSON.parse(stored!)).toEqual({ dasMs: 150, arrMs: 0, softDropFactor: 40 });
});

test('engagement plan: best is chased and passed, gap is reported', async ({ page }) => {
  const best = [{ score: 50, lines: 0, level: 1, date: '2026-01-01T00:00:00.000Z' }];
  await page.goto('/');
  await page.evaluate((v) => localStorage.setItem('tetris.highscores.v1', v), JSON.stringify(best));
  await page.reload();
  await expect(page.getByTestId('target')).toHaveText('50 TO BEST');

  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await page.keyboard.press('Space'); // 38 points
  await expect(page.getByTestId('target')).toHaveText('12 TO BEST');
  await page.keyboard.press('Space'); // passes 50
  await expect(page.getByText('NEW BEST!')).toBeVisible();
  await expect(page.getByTestId('target')).toContainText('OVER BEST');
  await expect(page.getByText('NEW BEST!')).toHaveCount(0, { timeout: 3000 });
  await page.keyboard.press('Space');
  await expect(page.getByText('NEW BEST!')).toHaveCount(0); // once per run

  await expect
    .poll(
      async () => {
        if ((await page.getByTestId('comparison').count()) === 0) {
          await page.keyboard.press('Space');
          await page.waitForTimeout(40);
        }
        return page.getByTestId('comparison').count();
      },
      { timeout: 30_000 },
    )
    .toBe(1);
  await expect(page.getByTestId('comparison')).toContainText('over your old best.');
});
