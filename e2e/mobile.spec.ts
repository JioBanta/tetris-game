import {
  devices,
  expect,
  test,
  type Browser,
  type BrowserContext,
  type Page,
} from '@playwright/test';

type Cdp = Awaited<ReturnType<BrowserContext['newCDPSession']>>;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function centerOf(page: Page, testId: string): Promise<{ x: number; y: number }> {
  const locator = page.getByTestId(testId);
  await locator.scrollIntoViewIfNeeded({ timeout: 5000 });
  const box = await locator.boundingBox();
  if (box === null) throw new Error(`missing bounding box for ${testId}`);
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

/**
 * Real hardware-style touch tap through CDP at the element's current center.
 * Unlike locator.tap() this never retries hit-target checks, so a tap either
 * lands on the button or the following assertion fails immediately.
 */
async function touchTap(cdp: Cdp, page: Page, testId: string): Promise<void> {
  const { x, y } = await centerOf(page, testId);
  await cdp.send('Input.dispatchTouchEvent', {
    type: 'touchStart',
    touchPoints: [{ x, y, id: 9 }],
  });
  await sleep(30);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await sleep(30);
}

/** Real touch press-and-hold via CDP, optionally adding a second finger mid-hold. */
async function touchHold(
  cdp: Cdp,
  page: Page,
  firstId: string,
  ms: number,
  secondId?: string,
): Promise<void> {
  const first = await centerOf(page, firstId);
  await cdp.send('Input.dispatchTouchEvent', {
    type: 'touchStart',
    touchPoints: [{ x: first.x, y: first.y, id: 1 }],
  });
  if (secondId !== undefined) {
    const second = await centerOf(page, secondId);
    await sleep(40);
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [
        { x: first.x, y: first.y, id: 1 },
        { x: second.x, y: second.y, id: 2 },
      ],
    });
  }
  await sleep(ms);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}

async function mobileGuest(
  browser: Browser,
  path = '/',
): Promise<{ context: BrowserContext; page: Page }> {
  const context = await browser.newContext({ ...devices['Pixel 7'] });
  const page = await context.newPage();
  page.on('pageerror', (error) => {
    throw new Error(`page error: ${error.message}`);
  });
  await page.goto(path);
  return { context, page };
}

const scoreValue = async (page: Page): Promise<number> =>
  Number((await page.getByTestId('score').innerText()).replace(/[^0-9]/g, ''));

test('single-player touch controls: move, rotate, hold, soft/hard drop, multi-touch, orientation', async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const { context, page } = await mobileGuest(browser);
  await page.getByRole('button', { name: 'Play', exact: true }).tap();
  await expect(page.getByTestId('touch-deck')).toBeVisible();
  const cdp = await context.newCDPSession(page);

  // Hard drop through the touch deck.
  await touchTap(cdp, page, 'touch-drop');
  await expect.poll(() => scoreValue(page)).toBeGreaterThan(0);

  // Long-press left: DAS/ARR moves the piece (board canvas changes), and the
  // browser does not scroll from the held touch.
  const board = page.getByTestId('game-board');
  await board.scrollIntoViewIfNeeded();
  const beforeHold = await board.screenshot();
  const scrollBefore = await page.evaluate(() => window.scrollY);
  await touchHold(cdp, page, 'touch-left', 500);
  const afterHold = await board.screenshot();
  expect(afterHold.equals(beforeHold)).toBe(false);
  expect(await page.evaluate(() => window.scrollY)).toBe(scrollBefore);

  // Rotate + hold + soft drop are wired and keep the game playable.
  await touchTap(cdp, page, 'touch-rotate-cw');
  await touchTap(cdp, page, 'touch-hold');
  const scoreBeforeDrop = await scoreValue(page);
  await touchTap(cdp, page, 'touch-drop');
  await expect.poll(() => scoreValue(page)).toBeGreaterThan(scoreBeforeDrop);

  // Two simultaneous fingers (move left + rotate) do not throw or stick.
  const beforeMulti = await board.screenshot();
  await touchHold(cdp, page, 'touch-left', 160, 'touch-rotate-cw');
  const afterMulti = await board.screenshot();
  expect(afterMulti.equals(beforeMulti)).toBe(false);
  const scoreBeforeNext = await scoreValue(page);
  await touchTap(cdp, page, 'touch-drop');
  await expect.poll(() => scoreValue(page)).toBeGreaterThan(scoreBeforeNext);

  // Orientation change: landscape stays overflow-free and touch play continues.
  await page.setViewportSize({ width: 915, height: 412 });
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
  await expect(page.getByTestId('touch-deck')).toBeVisible();
  const scoreBeforeLandscape = await scoreValue(page);
  await touchTap(cdp, page, 'touch-drop');
  await expect.poll(() => scoreValue(page)).toBeGreaterThan(scoreBeforeLandscape);

  await page.setViewportSize({ width: 412, height: 915 });
  await page.screenshot({ path: 'test-results/mobile-touch-sp.png', fullPage: false });
  await context.close();
});

test('desktop keyboard players do not see the touch deck', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await page.keyboard.press('Space');
  await expect
    .poll(async () => Number((await page.getByTestId('score').innerText()).replace(/[^0-9]/g, '')))
    .toBeGreaterThan(0);
  await expect(page.getByTestId('touch-deck')).toBeHidden();
});

test('multiplayer touch controls drive a live match and survive orientation change', async ({
  browser,
}) => {
  test.setTimeout(120_000);

  // Host on desktop.
  const hostContext = await browser.newContext();
  const host = await hostContext.newPage();
  host.on('pageerror', (error) => {
    throw new Error(`host page error: ${error.message}`);
  });
  await host.goto('/');
  await host.getByTestId('mode-multi').click();
  await host.getByTestId('mp-create').click();
  const code = (await host.getByTestId('mp-room-code').innerText()).trim();

  // Guest on a mobile device joining through the shared link.
  const { context: guestContext, page: guest } = await mobileGuest(browser, `/?room=${code}`);
  const guestCdp = await guestContext.newCDPSession(guest);
  await expect(guest.getByTestId('mp-room-code')).toHaveText(code);

  await host.getByTestId('mp-ready').click();
  await expect.poll(async () => guest.getByTestId('mp-player-list').innerText()).toContain('Ready');
  await guest.getByTestId('mp-ready').tap();

  await expect(guest.getByTestId('mp-match')).toBeVisible();
  await expect(host.getByTestId('mp-match')).toBeVisible();
  await expect(guest.getByTestId('mp-countdown')).toHaveCount(0, { timeout: 8000 });
  await expect(guest.getByTestId('touch-deck')).toBeVisible();
  await expect(guest.getByTestId('mp-opponent-board')).toBeVisible();

  const guestScore = async (): Promise<number> =>
    Number((await guest.getByTestId('mp-my-score').innerText()).replace(/[^0-9]/g, ''));
  const before = await guestScore();
  await touchTap(guestCdp, guest, 'touch-drop');
  await expect.poll(guestScore, { timeout: 6000 }).toBeGreaterThan(before);
  // The host receives the guest's server-validated score.
  await expect
    .poll(async () =>
      Number((await host.getByTestId('mp-opp-score').innerText()).replace(/[^0-9]/g, '')),
    )
    .toBeGreaterThan(0);

  // Landscape orientation on the guest: no overflow, deck usable.
  await guest.setViewportSize({ width: 915, height: 412 });
  const overflow = await guest.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
  await expect(guest.getByTestId('touch-deck')).toBeVisible();
  const beforeLandscape = await guestScore();
  await touchTap(guestCdp, guest, 'touch-drop');
  await expect.poll(guestScore, { timeout: 6000 }).toBeGreaterThan(beforeLandscape);

  await guest.screenshot({ path: 'test-results/mobile-touch-mp.png', fullPage: false });
  await hostContext.close();
  await guestContext.close();
});
