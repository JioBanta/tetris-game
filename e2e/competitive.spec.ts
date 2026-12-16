import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';

interface Pair {
  host: { context: BrowserContext; page: Page };
  guest: { context: BrowserContext; page: Page };
}

async function newGuest(browser: Browser): Promise<{ context: BrowserContext; page: Page }> {
  const context = await browser.newContext();
  const page = await context.newPage();
  page.on('pageerror', (error) => {
    throw new Error(`page error: ${error.message}`);
  });
  await page.goto('/');
  return { context, page };
}

/** Create a room, join via link, ready both players, and wait for live play. */
async function startMatch(browser: Browser): Promise<Pair> {
  const host = await newGuest(browser);
  const guest = await newGuest(browser);

  await host.page.getByTestId('mode-multi').click();
  await host.page.getByTestId('mp-create').click();
  const code = (await host.page.getByTestId('mp-room-code').innerText()).trim();

  await guest.page.goto(`/?room=${code}`);
  await expect(guest.page.getByTestId('mp-room-code')).toHaveText(code);

  await host.page.getByTestId('mp-ready').click();
  await expect
    .poll(async () => guest.page.getByTestId('mp-player-list').innerText())
    .toContain('Ready');
  await guest.page.getByTestId('mp-ready').click();

  await expect(host.page.getByTestId('mp-match')).toBeVisible();
  await expect(guest.page.getByTestId('mp-match')).toBeVisible();
  await expect(host.page.getByTestId('mp-countdown')).toBeVisible();
  await expect(host.page.getByTestId('mp-countdown')).toHaveCount(0, { timeout: 8000 });
  return { host, guest };
}

/** Hard-drop repeatedly until the match ends; returns both result titles. */
async function playUntilResult(pair: Pair): Promise<{ host: string; guest: string }> {
  const pressUntilResult = async (page: Page): Promise<void> => {
    for (let i = 0; i < 120; i += 1) {
      if ((await page.getByTestId('mp-result').count()) > 0) return;
      await page.keyboard.press('Space');
      await page.waitForTimeout(35);
    }
    throw new Error('match did not finish');
  };
  await Promise.all([pressUntilResult(pair.host.page), pressUntilResult(pair.guest.page)]);
  const host = (await pair.host.page.getByTestId('mp-result-title').innerText()).trim();
  const guest = (await pair.guest.page.getByTestId('mp-result-title').innerText()).trim();
  return { host, guest };
}

test('competitive match: countdown, live boards, opponent view, result, rematch', async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const pair = await startMatch(browser);

  // Both boards render and the opponent panel shows the rival's state.
  await expect(pair.host.page.getByTestId('mp-game-board')).toBeVisible();
  await expect(pair.host.page.getByTestId('mp-opponent-board')).toBeVisible();
  await expect(pair.guest.page.getByTestId('mp-opponent-board')).toBeVisible();
  await expect(pair.host.page.getByTestId('mp-my-score')).toBeVisible();

  // Play a real match with hard drops until someone tops out.
  const { host, guest } = await playUntilResult(pair);
  expect([host, guest].some((t) => t === 'VICTORY')).toBe(true);
  expect([host, guest].some((t) => t === 'DEFEAT')).toBe(true);
  if (host !== 'DRAW') expect(host).not.toBe(guest);
  await expect(pair.host.page.getByTestId('mp-result-title')).toBeVisible();
  await expect(pair.guest.page.getByTestId('mp-result-title')).toBeVisible();

  // Rematch: both vote -> fresh countdown and a playable board again.
  await pair.host.page.getByTestId('mp-rematch').click();
  await expect(pair.host.page.getByTestId('mp-rematch')).toHaveText(/WAITING/);
  await pair.guest.page.getByTestId('mp-rematch').click();
  await expect(pair.host.page.getByTestId('mp-result')).toHaveCount(0);
  await expect(pair.guest.page.getByTestId('mp-result')).toHaveCount(0);
  await expect(pair.host.page.getByTestId('mp-countdown')).toBeVisible();
  await expect(pair.host.page.getByTestId('mp-countdown')).toHaveCount(0, { timeout: 8000 });

  await pair.host.context.close();
  await pair.guest.context.close();
});

test('forfeit: leaving mid-match awards the opponent the win', async ({ browser }) => {
  test.setTimeout(120_000);
  const pair = await startMatch(browser);

  await pair.host.page.getByTestId('mp-forfeit').first().click();
  await expect(pair.guest.page.getByTestId('mp-result-title')).toHaveText('VICTORY');
  await expect(pair.guest.page.getByTestId('mp-result')).toContainText('Opponent left');
  await expect(pair.guest.page.getByTestId('mp-rematch')).toBeDisabled();

  await pair.host.context.close();
  await pair.guest.context.close();
});

test('simultaneous activity: both players input concurrently without divergence errors', async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const pair = await startMatch(browser);

  const act = async (page: Page): Promise<void> => {
    for (let i = 0; i < 12; i += 1) {
      await page.keyboard.press('ArrowLeft');
      await page.keyboard.press('ArrowRight');
      await page.keyboard.press('ArrowUp');
      await page.waitForTimeout(25);
    }
  };
  await Promise.all([act(pair.host.page), act(pair.guest.page)]);

  // Still live and consistent: no result overlay, scores readable.
  await expect(pair.host.page.getByTestId('mp-result')).toHaveCount(0);
  await expect(pair.host.page.getByTestId('mp-my-score')).toBeVisible();
  await expect(pair.host.page.getByTestId('mp-opp-score')).toBeVisible();

  await pair.host.context.close();
  await pair.guest.context.close();
});
