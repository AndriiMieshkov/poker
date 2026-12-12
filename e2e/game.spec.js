import { expect, test } from '@playwright/test';

/** Registers through the real UI. Each browser context has its own cookie jar = its own user. */
async function register(page, nickname) {
  await page.goto('/register');
  await page.getByLabel('Nickname').fill(nickname);
  await page.getByLabel('Email').fill(`${nickname}@example.com`);
  await page.getByLabel('Password').fill('password123');
  await page.getByRole('button', { name: 'Register' }).click();
  await expect(page.getByRole('link', { name: nickname })).toBeVisible();
}

const toolbar = (page) => page.locator('.toolbar');

/** Resolves to whichever page currently has the action buttons. */
async function pageToAct(pages) {
  await expect.poll(async () => {
    for (const page of pages) if (await page.getByRole('button', { name: 'Fold' }).isVisible()) return true;
    return false;
  }).toBe(true);
  for (const page of pages) if (await page.getByRole('button', { name: 'Fold' }).isVisible()) return page;
  throw new Error('nobody can act');
}

test('two players in separate browsers play a hand', async ({ browser }) => {
  const host = await (await browser.newContext()).newPage();
  const guest = await (await browser.newContext()).newPage();
  await register(host, 'e2ehost');
  await register(guest, 'e2eguest');

  // Host creates a table and shares the invite link.
  await host.getByLabel('Table name').fill('E2E table');
  await host.getByRole('button', { name: 'Create table' }).click();
  await expect(host).toHaveURL(/\/game\/[\w-]+$/);
  await expect(host.getByText('Waiting for players')).toBeVisible();

  await guest.goto(host.url());
  await expect(guest.getByText('Waiting for the host to start')).toBeVisible();

  // Only the host can start.
  await expect(guest.getByRole('button', { name: 'Start game' })).toHaveCount(0);
  await host.getByRole('button', { name: 'Start game' }).click();

  for (const page of [host, guest]) {
    await expect(toolbar(page)).toContainText('Hand #1');
    // My two cards are face up, the opponent's two are face down — the server never sent them.
    await expect(page.getByAltText('Face-down card')).toHaveCount(2);
  }

  // Whoever is first to act folds; the other player takes the pot.
  const actor = await pageToAct([host, guest]);
  await actor.getByRole('button', { name: 'Fold' }).click();
  for (const page of [host, guest]) {
    await expect(page.getByText(/takes it/)).toBeVisible();
    await expect(page.locator('.log-panel')).toContainText('folds');
  }

  // The next hand is dealt automatically.
  await expect(toolbar(host)).toContainText('Hand #2', { timeout: 10_000 });

  // A full page reload restores the session from the httpOnly cookie and keeps the seat.
  await guest.reload();
  await expect(toolbar(guest)).toContainText('Hand #2');
  await expect(guest.getByRole('link', { name: 'e2eguest' })).toBeVisible();
});

test('protected pages redirect to sign-in and come back after registering', async ({ page }) => {
  await page.goto('/profile');
  await expect(page).toHaveURL(/\/sign-in\?redirect=(%2F|\/)profile$/);

  // The "Register" link keeps the redirect target.
  await page.getByRole('main').getByRole('link', { name: 'Register' }).click();
  await page.getByLabel('Nickname').fill('e2eprofile');
  await page.getByLabel('Email').fill('e2eprofile@example.com');
  await page.getByLabel('Password').fill('password123');
  await page.getByRole('button', { name: 'Register' }).click();

  await expect(page).toHaveURL(/\/profile$/);
  await expect(page.getByRole('heading', { name: 'e2eprofile' })).toBeVisible();
  await expect(page.getByText('Hands played')).toBeVisible();
});
