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
  await expect(guest.page.getByTestId('mp-countdown')).toHaveCount(0, { timeout: 8000 });
  return { host, guest };
}

const myScore = async (page: Page): Promise<number> =>
  Number((await page.getByTestId('mp-my-score').innerText()).replace(/[^0-9]/g, ''));

test('browser refresh during gameplay resumes the match and accepts input (sequence sync)', async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const pair = await startMatch(browser);

  // Score some points before refreshing.
  for (let i = 0; i < 2; i += 1) {
    await pair.guest.page.keyboard.press('Space');
    await pair.guest.page.waitForTimeout(120);
  }
  await expect.poll(() => myScore(pair.guest.page), { timeout: 5000 }).toBeGreaterThan(0);
  const before = await myScore(pair.guest.page);

  // Refresh mid-match: sessionStorage token must re-claim the seat.
  await pair.guest.page.reload();
  await expect(pair.guest.page.getByTestId('mp-match')).toBeVisible({ timeout: 10_000 });
  await expect(pair.guest.page.getByTestId('mp-countdown')).toHaveCount(0, { timeout: 8000 });

  // Inputs after a reload must be accepted by the server (sequence continues
  // from lastInputSeq — this is the regression check for seq desync).
  await expect
    .poll(
      async () => {
        await pair.guest.page.keyboard.press('Space');
        await pair.guest.page.waitForTimeout(200);
        return myScore(pair.guest.page);
      },
      { timeout: 15_000 },
    )
    .toBeGreaterThan(before);

  await expect(pair.host.page.getByTestId('mp-match')).toBeVisible();
  await pair.host.context.close();
  await pair.guest.context.close();
});

test('browser refresh during match completion restores the result overlay', async ({ browser }) => {
  test.setTimeout(120_000);
  const pair = await startMatch(browser);

  const pressUntilResult = async (page: Page): Promise<void> => {
    for (let i = 0; i < 120; i += 1) {
      if ((await page.getByTestId('mp-result').count()) > 0) return;
      await page.keyboard.press('Space');
      await page.waitForTimeout(35);
    }
    throw new Error('match did not finish');
  };
  await Promise.all([pressUntilResult(pair.host.page), pressUntilResult(pair.guest.page)]);
  const title = (await pair.guest.page.getByTestId('mp-result-title').innerText()).trim();

  await pair.guest.page.reload();
  await expect(pair.guest.page.getByTestId('mp-result')).toBeVisible({ timeout: 10_000 });
  await expect(pair.guest.page.getByTestId('mp-result-title')).toHaveText(title);
  await expect(pair.guest.page.getByTestId('mp-rematch')).toBeVisible();

  await pair.host.context.close();
  await pair.guest.context.close();
});

test('temporary network interruption auto-resumes without losing the match', async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const pair = await startMatch(browser);

  const before = await myScore(pair.guest.page);
  await pair.guest.context.setOffline(true);
  await pair.guest.page.waitForTimeout(1500);
  await pair.guest.context.setOffline(false);

  // Once the socket reconnects, the client must auto-resume the seat: inputs
  // sent after the interruption reach the server and snapshots resume.
  await expect
    .poll(
      async () => {
        await pair.guest.page.keyboard.press('Space');
        await pair.guest.page.waitForTimeout(250);
        return myScore(pair.guest.page);
      },
      { timeout: 25_000 },
    )
    .toBeGreaterThan(before);
  await expect(pair.guest.page.getByTestId('mp-match')).toBeVisible();

  await pair.host.context.close();
  await pair.guest.context.close();
});

test('forfeit before the first snapshot still resolves VICTORY for the opponent', async ({
  browser,
}) => {
  test.setTimeout(120_000);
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

  // Countdown is still running, so no match snapshot has reached either client.
  await expect(guest.page.getByTestId('mp-countdown')).toBeVisible();
  await host.page.getByTestId('mp-forfeit').first().click();

  // Regression: result identity must not depend on snapshot state.
  await expect(guest.page.getByTestId('mp-result-title')).toHaveText('VICTORY');
  await expect(guest.page.getByTestId('mp-result')).toContainText('Opponent left');
  await host.context.close();
  await guest.context.close();
});

test('disconnection grace-period expiry forfeits the match to the opponent', async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const pair = await startMatch(browser);

  // Drop the guest hard (context closed = socket gone, no reconnect).
  await pair.guest.context.close();

  // Before the grace window expires the host is warned that the opponent dropped.
  await expect(pair.host.page.getByTestId('mp-opp-disconnected')).toBeVisible({ timeout: 4000 });

  // Server holds the seat for the grace window, then the sweeper forfeits it.
  await expect(pair.host.page.getByTestId('mp-result-title')).toHaveText('VICTORY', {
    timeout: 20_000,
  });
  await expect(pair.host.page.getByTestId('mp-result')).toContainText('Opponent left');
  await expect(pair.host.page.getByTestId('mp-rematch')).toBeDisabled();

  await pair.host.context.close();
});

test('browser refresh during countdown resumes and accepts input once live', async ({
  browser,
}) => {
  test.setTimeout(120_000);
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
  await expect(guest.page.getByTestId('mp-match')).toBeVisible();

  // Refresh the guest right after the countdown begins.
  await guest.page.reload();
  await expect(guest.page.getByTestId('mp-match')).toBeVisible({ timeout: 10_000 });
  await guest.page.waitForTimeout(900); // countdown window has elapsed
  const before = await myScore(guest.page);
  await expect
    .poll(
      async () => {
        await guest.page.keyboard.press('Space');
        await guest.page.waitForTimeout(250);
        return myScore(guest.page);
      },
      { timeout: 15_000 },
    )
    .toBeGreaterThan(before);
  await expect(host.page.getByTestId('mp-match')).toBeVisible();
  await host.context.close();
  await guest.context.close();
});
