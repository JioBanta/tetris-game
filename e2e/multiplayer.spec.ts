import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';

async function newGuest(browser: Browser): Promise<{ context: BrowserContext; page: Page }> {
  const context = await browser.newContext();
  const page = await context.newPage();
  page.on('pageerror', (error) => {
    throw new Error(`page error: ${error.message}`);
  });
  await page.goto('/');
  return { context, page };
}

async function openMultiplayer(page: Page): Promise<void> {
  await page.getByTestId('mode-multi').click();
}

async function createRoom(page: Page): Promise<string> {
  await openMultiplayer(page);
  await page.getByTestId('mp-create').click();
  const code = page.getByTestId('mp-room-code');
  await expect(code).toBeVisible();
  return (await code.innerText()).trim();
}

test('full invite flow: create → share link → join → ready → synchronized start', async ({
  browser,
}) => {
  const host = await newGuest(browser);
  const guest = await newGuest(browser);

  const code = await createRoom(host.page);
  expect(code).toMatch(/^[0-9A-HJKMNP-TV-Z]{6}$/);

  const shareLink = await host.page.getByTestId('mp-share-link').inputValue();
  expect(shareLink).toContain(`?room=${code}`);
  await expect(host.page.getByTestId('mp-status')).toContainText('Share the invite link');

  // Guest joins through the shared invitation link in a second browser context.
  await guest.page.goto(`/?room=${code}`);
  await expect(guest.page.getByTestId('mp-room-code')).toHaveText(code);

  // Host sees the opponent appear in real time.
  await expect
    .poll(async () => host.page.getByTestId('mp-player-list').innerText())
    .not.toContain('Waiting for an opponent');

  // Ready states synchronize.
  await host.page.getByTestId('mp-ready').click();
  await expect
    .poll(async () => guest.page.getByTestId('mp-player-list').innerText())
    .toContain('Ready');

  // Both players ready → synchronized match start on both clients.
  await guest.page.getByTestId('mp-ready').click();
  await expect(host.page.getByTestId('mp-match')).toBeVisible();
  await expect(guest.page.getByTestId('mp-match')).toBeVisible();
  await expect(host.page.getByTestId('mp-countdown')).toBeVisible();

  await host.context.close();
  await guest.context.close();
});

test('invalid room code shows a clear error', async ({ browser }) => {
  const guest = await newGuest(browser);
  await openMultiplayer(guest.page);
  await guest.page.getByTestId('mp-join-input').fill('ZZZZZZ');
  await guest.page.getByTestId('mp-join-button').click();
  await expect(guest.page.getByTestId('mp-error')).toContainText('Room not found');
  await guest.context.close();
});

test('full room rejects a third player with a clear error', async ({ browser }) => {
  const host = await newGuest(browser);
  const second = await newGuest(browser);
  const third = await newGuest(browser);

  const code = await createRoom(host.page);
  await second.page.goto(`/?room=${code}`);
  await expect(second.page.getByTestId('mp-room-code')).toHaveText(code);

  await third.page.goto(`/?room=${code}`);
  await expect(third.page.getByTestId('mp-error')).toContainText('already full');

  await host.context.close();
  await second.context.close();
  await third.context.close();
});

test('host leaving migrates host and leaving the last player closes the room', async ({
  browser,
}) => {
  const host = await newGuest(browser);
  const guest = await newGuest(browser);

  const code = await createRoom(host.page);
  await guest.page.goto(`/?room=${code}`);
  await expect(guest.page.getByTestId('mp-room-code')).toHaveText(code);

  await host.page.getByTestId('mp-leave').click();
  // A fresh joiner can no longer find the closed room.
  await expect
    .poll(async () => {
      await guest.page.waitForTimeout(150);
      return guest.page.getByTestId('mp-player-list').innerText();
    })
    .toContain('host');

  // Guest is now host; leaving closes the room server-side.
  await guest.page.getByTestId('mp-leave').click();
  await expect(guest.page.getByTestId('mp-create')).toBeVisible();

  const late = await newGuest(browser);
  await late.page.goto(`/?room=${code}`);
  await expect(late.page.getByTestId('mp-error')).toContainText('Room not found');

  await host.context.close();
  await guest.context.close();
  await late.context.close();
});

test('reload rejoins the room through the stored session (reconnect)', async ({ browser }) => {
  const host = await newGuest(browser);
  const guest = await newGuest(browser);

  const code = await createRoom(host.page);
  await guest.page.goto(`/?room=${code}`);
  await expect(guest.page.getByTestId('mp-room-code')).toHaveText(code);

  // Guest reloads: the stored session resumes the same seat automatically.
  await guest.page.reload();
  await expect(guest.page.getByTestId('mp-room-code')).toHaveText(code);
  await expect(guest.page.getByTestId('mp-player-list')).toContainText('You');

  // Host still sees two players connected.
  await expect
    .poll(async () => host.page.getByTestId('mp-player-list').innerText())
    .not.toContain('Reconnecting');

  await host.context.close();
  await guest.context.close();
});

test('single-player mode is unaffected by switching modes', async ({ browser }) => {
  const guest = await newGuest(browser);

  // Start a solo game, gather points, then switch to multiplayer and back.
  await guest.page.getByRole('button', { name: 'Play', exact: true }).click();
  await guest.page.keyboard.press('Space');
  await expect.poll(async () => guest.page.getByTestId('score').innerText()).not.toBe('0');

  const scoreBefore = await guest.page.getByTestId('score').innerText();
  await openMultiplayer(guest.page);
  await expect(guest.page.getByTestId('mp-create')).toBeVisible();
  // Game keys must not leak into the hidden single-player session.
  await guest.page.keyboard.press('Space');
  await guest.page.keyboard.press('ArrowLeft');

  await guest.page.getByTestId('mode-single').click();
  await expect(guest.page.getByTestId('score')).toHaveText(scoreBefore);
  await guest.context.close();
});
