import { expect, test, type Page } from '@playwright/test';

const phrase = 'Browser fixture passphrase 123';
const url = '/scripts/browser/vault.html';
const browserErrors = new WeakMap<Page, string[]>();
test.beforeEach(async ({ page }) => {
  const errors: string[] = []; browserErrors.set(page, errors);
  page.on('pageerror', error => errors.push(error.message));
  page.on('request', request => {
    if (request.postData()?.includes(phrase)) errors.push('The local vault passphrase was sent over the network.');
  });
});
test.afterEach(async ({ page }) => { expect(browserErrors.get(page)).toEqual([]); });
async function create(page: Page) {
  await expect(page.getByRole('heading', { name: 'Protect your private data' })).toBeVisible();
  await page.screenshot({ path: 'test-results/vault-setup-mobile.png', fullPage: true });
  await page.getByLabel('Vault passphrase (required)').fill(phrase);
  await page.getByLabel('Confirm passphrase (required)').fill(phrase);
  await page.getByRole('button', { name: 'Create encrypted vault', exact: true }).click();
  await expect(page.getByRole('heading', { name: /Private workspace for/ })).toBeVisible();
}
async function unlock(page: Page, value = phrase) {
  await page.getByLabel('Vault passphrase (required)').fill(value);
  await page.getByRole('button', { name: 'Unlock private data', exact: true }).click();
}
test('mobile setup, committed edit, lock and reload recovery use real browser storage', async ({ page }) => {
  await page.goto(url);
  await create(page);
  await page.screenshot({ path: 'test-results/vault-unlocked-mobile.png', fullPage: true });
  await page.getByLabel('Journal fixture').fill('Private browser fixture');
  await page.getByRole('button', { name: 'Save journal' }).click();
  await expect(page.getByRole('status')).toHaveText('Saved');
  await page.getByRole('button', { name: 'Lock private data' }).click();
  await expect(page.getByLabel('Journal fixture')).toHaveCount(0);
  await expect(page.getByLabel('Vault passphrase (required)')).toHaveValue('');
  await page.reload();
  await expect(page.getByRole('button', { name: 'Unlock private data', exact: true })).toBeVisible();
  await unlock(page);
  await expect(page.getByLabel('Journal fixture')).toHaveValue('Private browser fixture');
  expect(await page.evaluate(() => JSON.stringify({ local: { ...localStorage }, session: { ...sessionStorage } }))).not.toContain('Private browser fixture');
  expect(await page.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }))).not.toContain(phrase);
});
test('wrong passphrase keeps private content hidden and never offers a reset', async ({ page }) => {
  await page.goto(url); await create(page);
  await page.getByRole('button', { name: 'Lock private data' }).click();
  await unlock(page, 'Incorrect browser passphrase');
  await expect(page.getByRole('alert')).toContainText('Unable to unlock');
  await expect(page.getByRole('alert')).toBeFocused();
  await expect(page.getByLabel('Journal fixture')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Create encrypted vault', exact: true })).toHaveCount(0);
  await unlock(page);
  await expect(page.getByRole('heading', { name: /Private workspace/ })).toBeVisible();
});
test('validation follows submission; confirmation errors have focus and descriptions', async ({ page }) => {
  await page.goto(url);
  const password = page.getByLabel('Vault passphrase (required)');
  await expect(password).toHaveAttribute('aria-invalid', 'false');
  await expect(page.getByRole('alert')).toHaveCount(0);
  await password.focus(); await page.keyboard.press('Tab');
  await expect(page.getByRole('button', { name: 'Show passphrase' })).toBeFocused();
  await password.fill(phrase);
  await page.getByLabel('Confirm passphrase (required)').fill('A different long passphrase');
  await page.getByRole('button', { name: 'Create encrypted vault', exact: true }).click();
  const confirmation = page.getByLabel('Confirm passphrase (required)');
  await expect(confirmation).toBeFocused();
  await expect(confirmation).toHaveAttribute('aria-invalid', 'true');
  await expect(confirmation).toHaveAccessibleDescription('Please enter the same passphrase in both fields.');
  await confirmation.fill(phrase);
  await expect(confirmation).toHaveAttribute('aria-invalid', 'false');
  await page.getByRole('button', { name: 'Show passphrase' }).click();
  await expect(password).toHaveAttribute('type', 'text');
  await expect(page.getByRole('button', { name: 'Hide passphrase' })).toHaveAttribute('aria-pressed', 'true');
});
test('switching accounts while preparation is pending locks the old handle', async ({ page }) => {
  await page.goto(`${url}?slow=1`);
  await page.getByLabel('Vault passphrase (required)').fill(phrase);
  await page.getByLabel('Confirm passphrase (required)').fill(phrase);
  await page.getByRole('button', { name: 'Create encrypted vault', exact: true }).click();
  await page.waitForFunction(() => window.vaultFixtureHandles.length === 1);
  await page.getByRole('button', { name: 'Switch account' }).click();
  await expect(page.getByRole('heading', { name: 'Protect your private data' })).toBeVisible();
  expect(await page.evaluate(() => { try { window.vaultFixtureHandles[0].exportPlaintext(); return false; } catch { return true; } })).toBe(true);
  await expect(page.getByLabel('Journal fixture')).toHaveCount(0);
  await expect(page.getByLabel('Vault passphrase (required)')).toHaveValue('');
});
test('failed preparation preserves an unlockable vault and support remains reachable', async ({ page }) => {
  await page.goto(`${url}?fail=1`);
  await page.getByLabel('Vault passphrase (required)').fill(phrase);
  await page.getByLabel('Confirm passphrase (required)').fill(phrase);
  await page.getByRole('button', { name: 'Create encrypted vault', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('source retained');
  await expect(page.getByRole('button', { name: 'Unlock private data', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Open crisis support' }).click();
  await expect(page.getByText('Crisis support remains available')).toBeVisible();
  await page.getByRole('button', { name: 'Sign out', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Signed out' })).toBeVisible();
});

async function openJournal(page: Page) {
  // Real journal components, with every external service isolated from live data.
  await page.route(url => url.origin !== 'http://127.0.0.1:4178',
    route => route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }));
  await page.goto(`${url}?journal=1`);
  await page.getByLabel('Vault passphrase (required)').fill(phrase);
  await page.getByLabel('Confirm passphrase (required)').fill(phrase);
  await page.getByRole('button', { name: 'Create encrypted vault', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Q Private Journal & Mood' })).toBeVisible();
}
async function failNextCommit(page: Page) {
  await page.evaluate(() => {
    const original = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function () {
      IDBObjectStore.prototype.put = original;
      throw new DOMException('Fixture storage full', 'QuotaExceededError');
    };
  });
}

test('actual journal keeps failed-save text, retries once, and recovers the encrypted entry after reload', async ({ page }) => {
  // This story includes setup, failed/retried encryption and two cold reloads.
  test.setTimeout(120_000);
  await openJournal(page);
  await page.getByRole('button', { name: 'New Entry', exact: true }).click();
  const form = page.getByRole('form', { name: 'New private reflection' });
  await form.getByLabel('Title (required)', { exact: true }).fill('Encrypted reflection');
  await form.getByLabel('Reflection Content (required)', { exact: true }).fill('Retained through a failed commit');
  await failNextCommit(page);
  await form.getByRole('button', { name: 'Save Private Entry', exact: true }).click();
  await expect(form.getByRole('alert')).toContainText('Your text is still here');
  await expect(form.getByLabel('Reflection Content (required)', { exact: true })).toHaveValue('Retained through a failed commit');
  await form.getByRole('button', { name: 'Save Private Entry', exact: true }).click();
  await expect(form).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Encrypted reflection', exact: true })).toHaveCount(1);
  expect(await page.evaluate(() => localStorage.getItem('q_journal_entries_v1:account-a'))).toBeNull();
  await page.reload(); await unlock(page);
  await expect(page.getByText('Retained through a failed commit', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Delete Entry', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Encrypted reflection', exact: true })).toHaveCount(0);
  await page.reload(); await unlock(page);
  await expect(page.getByRole('heading', { name: 'Encrypted reflection', exact: true })).toHaveCount(0);
});

test('actual mood check-in saves selected tags explicitly and retains fields after quota failure', async ({ page }) => {
  test.setTimeout(120_000);
  await openJournal(page);
  await page.getByRole('button', { name: /Empowered/ }).click();
  await page.getByRole('button', { name: '#Family', exact: true }).click();
  await page.getByLabel('Daily mood note').fill('A private family note');
  expect(await page.evaluate(() => localStorage.getItem('q_daily_mood_logs_v1:account-a'))).toBeNull();
  await failNextCommit(page);
  await page.getByRole('button', { name: 'Save Check-in', exact: true }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'Your check-in could not be saved' })).toBeVisible();
  await expect(page.getByLabel('Daily mood note')).toHaveValue('A private family note');
  await expect(page.getByRole('button', { name: '#Family', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Save Check-in', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: /Saved/ })).toHaveText('Saved');
  await page.reload(); await unlock(page);
  await expect(page.getByLabel('Daily mood note')).toHaveValue('A private family note');
  await expect(page.getByRole('button', { name: '#Family', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByText('Today: Empowered', { exact: true })).toBeAttached();
  await page.screenshot({ path: 'test-results/journal-encrypted-mobile.png', fullPage: true });
});
