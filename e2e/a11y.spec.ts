import AxeBuilder from '@axe-core/playwright';
import { devices, expect, test, type Page } from '@playwright/test';

/** Fail on serious/critical axe violations; lower-impact findings are logged for the report. */
async function scan(page: Page, label: string): Promise<void> {
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  for (const violation of results.violations) {
    const target = violation.nodes[0]?.target?.join(' ') ?? '';
    console.log(
      `[axe:${label}] ${violation.impact ?? 'n/a'} ${violation.id}: ${violation.help} ` +
        `(${violation.nodes.length} nodes) e.g. ${target}`,
    );
  }
  const blocking = results.violations.filter(
    (violation) => violation.impact === 'serious' || violation.impact === 'critical',
  );
  expect(
    blocking.map((violation) => violation.id),
    `serious/critical axe violations in ${label}`,
  ).toEqual([]);
}

test('accessibility: single-player desktop states', async ({ page }) => {
  test.setTimeout(60_000);
  await page.goto('/');
  await scan(page, 'sp-idle');
  await page.getByTestId('audio-settings-toggle').click();
  await scan(page, 'audio-dialog');
  await page.keyboard.press('Escape');
  await page.getByTestId('handling-toggle').click();
  await scan(page, 'controls-dialog');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await page.keyboard.press('Space');
  await scan(page, 'sp-playing');
  await page.keyboard.press('KeyP');
  await scan(page, 'sp-paused');
});

test('accessibility: multiplayer lobby, countdown, live match and result', async ({ browser }) => {
  test.setTimeout(90_000);
  const hostContext = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const guestContext = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const host = await hostContext.newPage();
  const guest = await guestContext.newPage();
  await host.goto('/');
  await host.getByTestId('mode-multi').click();
  await scan(host, 'mp-join');
  await host.getByTestId('mp-create').click();
  await host.getByTestId('mp-room-code').waitFor();
  const code = (await host.getByTestId('mp-room-code').innerText()).trim();
  await guest.goto(`/?room=${code}`);
  await guest.getByTestId('mp-room-code').waitFor();
  await host.waitForTimeout(200);
  await scan(host, 'mp-lobby');

  await host.getByTestId('mp-ready').click();
  await guest.getByTestId('mp-ready').click();
  await expect(host.getByTestId('mp-countdown')).toBeVisible();
  await scan(host, 'mp-countdown');
  await expect(host.getByTestId('mp-countdown')).toHaveCount(0, { timeout: 8000 });
  await host.waitForTimeout(250);
  await scan(host, 'mp-match');

  for (let i = 0; i < 120; i += 1) {
    if ((await host.getByTestId('mp-result').count()) > 0) break;
    await Promise.all([host.keyboard.press('Space'), guest.keyboard.press('Space')]);
    await host.waitForTimeout(35);
  }
  await expect(host.getByTestId('mp-result')).toBeVisible();
  await scan(host, 'mp-result');
  await hostContext.close();
  await guestContext.close();
});

test('accessibility: mobile portrait idle and gameplay', async ({ browser }) => {
  test.setTimeout(60_000);
  const context = await browser.newContext({ ...devices['Pixel 7'] });
  const page = await context.newPage();
  await page.goto('/');
  await scan(page, 'mobile-idle');
  await page.getByRole('button', { name: 'Play', exact: true }).tap();
  await expect(page.getByTestId('touch-deck')).toBeVisible();
  await scan(page, 'mobile-playing');
  await context.close();
});
