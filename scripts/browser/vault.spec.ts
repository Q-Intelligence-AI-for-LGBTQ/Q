import { expect, test, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { premiumTools } from '../../server/premium-tools';
import { programmes } from '../../server/premium-domain';

const phrase = 'Browser fixture passphrase 123';
const url = '/scripts/browser/vault.html';
const browserErrors = new WeakMap<Page, string[]>();
test('mobile tools menu and disclosures support keyboard, preserve drafts, and expand on desktop', async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route(target => target.origin !== 'http://127.0.0.1:4178', route => route.abort());
  await page.goto(`${url}?mobile=1`);
  const menu = page.locator('summary').filter({ hasText: 'Tools' });
  await expect(page.getByRole('navigation', { name: 'Mobile tools' })).not.toBeVisible();
  await menu.focus(); await menu.press('Enter');
  const navigation = page.getByRole('navigation', { name: 'Mobile tools' });
  await expect(navigation).toBeVisible();
  await navigation.getByRole('button', { name: 'Private Journal', exact: true }).click();
  await expect(menu).toBeFocused(); await expect(navigation).not.toBeVisible();
  await expect(page.getByRole('heading', { name: 'Mobile tools fixture: journal' })).toBeVisible();
  await menu.press('Enter'); await navigation.getByRole('button', { name: 'Life Guides', exact: true }).focus();
  await page.keyboard.press('Escape'); await expect(menu).toBeFocused(); await expect(navigation).not.toBeVisible();
  for (const title of ['Life Guide example', 'Guided programme example', 'Peer Knowledge example']) {
    const button = page.getByRole('button', { name: title, exact: true });
    const input = page.getByLabel(`${title} draft`);
    await expect(button).toHaveAttribute('aria-expanded', 'false'); await expect(input).not.toBeVisible();
    await button.focus(); await button.press('Space'); await expect(input).toBeVisible();
    await input.fill('Retain this draft'); await button.click(); await expect(input).not.toBeVisible();
    await button.click(); await expect(input).toHaveValue('Retain this draft'); await button.click();
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: 'test-results/mobile-tools-collapsed.png', fullPage: true });
  await menu.click(); await page.screenshot({ path: 'test-results/mobile-tools-menu.png', fullPage: true }); await menu.click();
  await page.setViewportSize({ width: 1280, height: 900 });
  await expect(menu).not.toBeVisible();
  for (const title of ['Life Guide example', 'Guided programme example', 'Peer Knowledge example']) await expect(page.getByLabel(`${title} draft`)).toBeVisible();
  await page.setViewportSize({ width: 320, height: 740 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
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

test('password reset accepts ordinary and tagged emails, rejects malformed input, and preserves failed request fields', async ({ page }) => {
  test.setTimeout(120_000);
  const requests: Array<{ email: string; message: string }> = []; let fail = true;
  await page.route(url => url.origin !== 'http://127.0.0.1:4178', route => route.abort());
  await page.route('**/api/v1/admin/password-reset-requests', route => {
    requests.push(route.request().postDataJSON());
    return route.fulfill({ status: fail ? 503 : 200, json: fail ? { error: 'Fixture unavailable. Please retry.' } : { ok: true } });
  });
  await page.goto(`${url}?auth=1`);
  await page.getByRole('button', { name: 'Forgot password?', exact: true }).click();
  const form = page.getByRole('form', { name: 'Password reset request', exact: true });
  const email = form.getByLabel('Email address', { exact: true });
  await email.fill('not-an-email');
  await form.getByRole('button', { name: 'Send request to admin', exact: true }).click();
  await expect(email).toBeFocused(); expect(requests).toEqual([]);
  await email.fill('scott@example.test');
  await form.locator('textarea').fill('Unable to sign in to the isolated test account.');
  await form.getByRole('button', { name: 'Send request to admin', exact: true }).click();
  await expect(form.getByRole('status')).toHaveText('Fixture unavailable. Please retry.');
  await expect(email).toHaveValue('scott@example.test');
  await expect(form.locator('textarea')).toHaveValue('Unable to sign in to the isolated test account.');
  expect(requests).toEqual([{ email: 'scott@example.test', message: 'Unable to sign in to the isolated test account.' }]);
  fail = false;
  await email.fill("o'hara+qa@example.co.uk");
  await form.getByRole('button', { name: 'Send request to admin', exact: true }).click();
  await expect.poll(() => requests.length).toBe(2);
  expect(requests[1].email).toBe("o'hara+qa@example.co.uk");
  await expect(form.getByRole('status')).toContainText('Your request has been sent');
});

test('availability waits for a real setting, supports keyboard retry and retains work during an outage', async ({ page }) => {
  test.setTimeout(120_000);
  let mode = 'pending'; let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/api/v1/admin/site-settings/launch', async route => {
    const captured = mode;
    if (captured === 'pending') await pending;
    if (captured === 'enabled' || captured === 'disabled') await route.fulfill({ json: { enabled: captured === 'enabled' } });
    else await route.fulfill({ status: 503, json: { error: 'Fixture service unavailable' } });
  });
  await page.goto(`${url}?availability=1`);
  await expect(page.getByRole('progressbar', { name: 'Checking app availability' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Fixture maintenance' })).toHaveCount(0);
  await expect(page.getByLabel('Unsent work')).toHaveCount(0);
  release();
  await expect(page.getByRole('alert')).toContainText('App availability could not be checked');
  await page.screenshot({ path: 'test-results/availability-retry-mobile.png', fullPage: true });
  mode = 'enabled';
  const retry = page.getByRole('button', { name: 'Try again', exact: true });
  await retry.focus(); await retry.press('Enter');
  await expect(page.getByRole('heading', { name: 'Fixture sign-in ready' })).toBeVisible();
  await page.getByLabel('Unsent work').fill('Do not discard this draft during a failed poll');
  mode = 'error';
  const failedPoll = page.waitForResponse(response => response.url().endsWith('/site-settings/launch') && response.status() === 503);
  await page.evaluate(() => window.dispatchEvent(new Event('focus'))); await failedPoll;
  await expect(page.getByLabel('Unsent work')).toHaveValue('Do not discard this draft during a failed poll');
  await expect(page.getByRole('heading', { name: 'Fixture maintenance' })).toHaveCount(0);
  mode = 'disabled'; await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(page.getByRole('heading', { name: 'Fixture maintenance' })).toBeVisible();
});

test('superseded availability replies cannot undo a newer read or an explicit setting change', async ({ page }) => {
  test.setTimeout(120_000);
  let mode = 'old'; let releaseOld!: () => void, releaseNew!: () => void;
  const oldGate = new Promise<void>(resolve => { releaseOld = resolve; });
  const newGate = new Promise<void>(resolve => { releaseNew = resolve; });
  let oldReceived!: () => void, newReceived!: () => void;
  const oldRequest = new Promise<void>(resolve => { oldReceived = resolve; });
  const newRequest = new Promise<void>(resolve => { newReceived = resolve; });
  await page.route('**/api/v1/admin/site-settings/launch', async route => {
    const captured = mode;
    if (captured === 'old') { oldReceived(); await oldGate; }
    if (captured === 'pending') { newReceived(); await newGate; }
    await route.fulfill({ json: { enabled: captured !== 'old' } }).catch(() => {});
  });
  await page.goto(`${url}?availability=1`); await oldRequest;
  mode = 'enabled'; await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(page.getByRole('heading', { name: 'Fixture sign-in ready' })).toBeVisible();
  releaseOld();
  await expect(page.getByRole('heading', { name: 'Fixture maintenance' })).toHaveCount(0);
  mode = 'pending'; await page.evaluate(() => window.dispatchEvent(new Event('focus'))); await newRequest;
  await page.getByRole('button', { name: 'Set maintenance' }).click();
  await expect(page.getByRole('heading', { name: 'Fixture maintenance' })).toBeVisible();
  const completed = page.waitForResponse(response => response.url().endsWith('/site-settings/launch'));
  releaseNew(); await completed;
  await expect(page.getByRole('heading', { name: 'Fixture maintenance' })).toBeVisible();
});

test('an unavailable startup times out with retry instead of repeatedly cancelling itself or showing maintenance', async ({ page }) => {
  test.setTimeout(120_000);
  let calls = 0; let release!: () => void;
  const blocked = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/api/v1/admin/site-settings/launch', async route => {
    calls++; await blocked; await route.fulfill({ json: { enabled: true } }).catch(() => {});
  });
  await page.goto(`${url}?availability=1`);
  await expect(page.getByRole('progressbar', { name: 'Checking app availability' })).toBeVisible();
  await expect.poll(() => calls).toBe(1);
  await expect(page.getByRole('alert')).toContainText('App availability could not be checked', { timeout: 25_000 });
  await expect(page.getByRole('button', { name: 'Try again', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Fixture maintenance' })).toHaveCount(0);
  expect(calls).toBe(1);
  await page.screenshot({ path: 'test-results/availability-retry-mobile.png', fullPage: true });
  release();
});

async function openProfile(page: Page) {
  await page.route(url => url.origin !== 'http://127.0.0.1:4178' && url.origin !== 'https://fixture.supabase.co', route => route.abort());
  await page.route('**/api/referrals/me', route => route.fulfill({ json: { currency: 'GBP', balanceMinor: 0, referrals: [] } }));
  await page.goto(`${url}?profile=1`);
  await page.getByLabel('Vault passphrase (required)').fill(phrase);
  await page.getByLabel('Confirm passphrase (required)').fill(phrase);
  await page.getByRole('button', { name: 'Create encrypted vault', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Personal context', exact: true })).toBeVisible();
}

test('actual profile retains failed encrypted saves and password edits, then retries using only its account token', async ({ page }) => {
  test.setTimeout(180_000);
  const requests: string[] = []; let passwordAttempts = 0; let reads = 0;
  await page.route('**/__fixture/profile/read?*', route => route.fulfill({ json: reads++ === 0 ? null : { privacy_level: 'high' } }));
  await page.route('https://fixture.supabase.co/rest/v1/profiles?on_conflict=id', route => {
    expect(route.request().headers().authorization).toBe('Bearer fixture-token-account-a');
    expect(route.request().postDataJSON().id).toBe('account-a'); requests.push('profile');
    return route.fulfill({ status: 204 });
  });
  await page.route('https://fixture.supabase.co/auth/v1/user', route => {
    expect(route.request().headers().authorization).toBe('Bearer fixture-token-account-a');
    const body = route.request().postDataJSON(); requests.push(body.password ? 'password' : 'metadata');
    if (body.password && passwordAttempts++ === 0) return route.fulfill({ status: 422, json: { error_code: 'weak_password', msg: body.password } });
    return route.fulfill({ json: { id: 'account-a', email: 'account-a@example.test', user_metadata: body.data ?? {} } });
  });
  await openProfile(page);
  await page.getByLabel('Preferred name').fill('Profile retained after quota');
  await page.getByLabel('Identity notes').fill('Private profile note');
  await page.getByRole('button', { name: 'standard', exact: true }).click();
  await expect(page.getByRole('button', { name: 'standard', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await failNextCommit(page);
  await page.getByRole('button', { name: 'Save profile', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('Your profile could not be saved');
  await expect(page.getByLabel('Preferred name')).toHaveValue('Profile retained after quota');
  await expect(page.getByLabel('Identity notes')).toHaveValue('Private profile note');
  expect(requests).toEqual([]);
  await page.getByRole('button', { name: 'Save profile', exact: true }).click();
  await expect(page.getByRole('status')).toHaveText('Profile saved securely.');
  expect(requests).toEqual(['profile', 'metadata']);
  expect(await page.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }))).not.toContain('Private profile note');
  await page.reload(); await unlock(page);
  await expect(page.getByLabel('Preferred name')).toHaveValue('Profile retained after quota');
  await expect(page.getByRole('button', { name: 'high', exact: true })).toHaveAttribute('aria-pressed', 'true');
  const password = 'Isolated password fixture 123';
  await page.getByLabel('New password', { exact: true }).fill(password);
  await page.getByLabel('Confirm password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Update password', exact: true }).click();
  await expect(page.getByRole('alert')).toHaveText('Use a stronger password and try again.');
  await expect(page.getByLabel('New password', { exact: true })).toHaveValue(password);
  await expect(page.getByLabel('Confirm password', { exact: true })).toHaveValue(password);
  await page.getByRole('button', { name: 'Update password', exact: true }).click();
  await expect(page.getByRole('status')).toHaveText('Password changed.');
  await expect(page.getByLabel('New password', { exact: true })).toHaveValue('');
  await expect(page.getByLabel('Confirm password', { exact: true })).toHaveValue('');
  await page.screenshot({ path: 'test-results/profile-encrypted-mobile.png', fullPage: true });
});

test('late profile reads preserve typed edits and account switching cancels a pending password update', async ({ page }) => {
  test.setTimeout(180_000);
  let releaseRead!: () => void; const readGate = new Promise<void>(resolve => { releaseRead = resolve; });
  await page.route('**/__fixture/profile/read?*', async route => {
    if (new URL(route.request().url()).searchParams.get('owner') === 'account-a') {
      await readGate; await route.fulfill({ json: { preferred_name: 'Stale server profile' } });
    } else await route.fulfill({ json: null });
  });
  let releasePassword!: () => void; const passwordGate = new Promise<void>(resolve => { releasePassword = resolve; });
  let received!: () => void; const passwordReceived = new Promise<void>(resolve => { received = resolve; });
  await page.route('https://fixture.supabase.co/auth/v1/user', async route => {
    expect(route.request().headers().authorization).toBe('Bearer fixture-token-account-a');
    received(); await passwordGate;
    await route.fulfill({ json: { id: 'account-a' } }).catch(() => {});
  });
  await openProfile(page);
  await page.getByLabel('Preferred name').fill('New unsaved draft');
  const readDone = page.waitForResponse(response => response.url().includes('/__fixture/profile/read?'));
  releaseRead(); await readDone;
  await expect(page.getByLabel('Preferred name')).toHaveValue('New unsaved draft');
  await page.getByLabel('New password', { exact: true }).fill('Isolated password fixture 123');
  await page.getByLabel('Confirm password', { exact: true }).fill('Isolated password fixture 123');
  await page.getByRole('button', { name: 'Update password', exact: true }).click(); await passwordReceived;
  const failed = page.waitForEvent('requestfailed', { predicate: request => request.url() === 'https://fixture.supabase.co/auth/v1/user' });
  await page.getByRole('button', { name: 'Switch account', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Protect your private data' })).toBeVisible();
  await failed; releasePassword();
  await page.getByLabel('Vault passphrase (required)').fill(phrase);
  await page.getByLabel('Confirm passphrase (required)').fill(phrase);
  await page.getByRole('button', { name: 'Create encrypted vault', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Fixture account-b', exact: true })).toBeVisible();
  await expect(page.getByLabel('New password', { exact: true })).toHaveValue('');
  expect(await page.evaluate(() => window.profileFixtureChanges ?? [])).toEqual([]);
});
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

test('migration conflict recovery exports both versions, retries failed commits and survives reload without replacing either copy', async ({ page }) => {
  test.setTimeout(180_000);
  await page.goto(`${url}?recovery=1`); await create(page);
  await page.getByLabel('Journal fixture').fill('Encrypted journal version');
  await page.getByRole('button', { name: 'Save journal', exact: true }).click();
  await expect(page.getByRole('status')).toHaveText('Saved');
  await page.getByRole('button', { name: 'Lock private data' }).click();
  await page.evaluate(() => {
    localStorage.setItem('q_journal_entries_v1:account-a', '["Older conflicting version"]');
    localStorage.setItem('q_journal_entries_v1:account-b', '["Other account private record"]');
  });
  await unlock(page);
  await expect(page.getByRole('heading', { name: 'Choose which private records to use' })).toBeVisible();
  await expect(page.getByLabel('Journal fixture')).toHaveCount(0);
  const keep = page.getByRole('button', { name: 'Keep encrypted versions and continue', exact: true });
  await expect(keep).toBeDisabled();
  const downloaded = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download both copies (plaintext)' }).click();
  const download = await downloaded;
  expect(download.suggestedFilename()).toContain('plaintext');
  const exported = JSON.parse(await readFile((await download.path())!, 'utf8'));
  expect(exported.owner).toBe('account-a');
  expect(exported.vaultRecords['q_journal_entries_v1:account-a']).toContain('Encrypted journal version');
  expect(exported.legacyRecords['q_journal_entries_v1:account-a']).toContain('Older conflicting version');
  expect(JSON.stringify(exported)).not.toContain('Other account private record');
  expect(JSON.stringify(exported)).not.toContain(phrase);
  await page.getByRole('checkbox', { name: /I saved the recovery file/ }).check();
  await page.evaluate(() => {
    const original = IDBObjectStore.prototype.put;
    Object.assign(window, { recoveryOriginalPut: original });
    IDBObjectStore.prototype.put = () => { throw new DOMException('Fixture recovery quota', 'QuotaExceededError'); };
  });
  await keep.click();
  await expect(page.getByRole('alert')).toContainText('Fixture recovery quota');
  await expect(page.getByLabel('Journal fixture')).toHaveCount(0);
  await page.evaluate(() => { IDBObjectStore.prototype.put = (window as unknown as { recoveryOriginalPut: typeof IDBObjectStore.prototype.put }).recoveryOriginalPut; });
  await keep.click();
  await expect(page.getByLabel('Journal fixture')).toHaveValue('Encrypted journal version');
  await page.reload(); await unlock(page);
  await expect(page.getByLabel('Journal fixture')).toHaveValue('Encrypted journal version');
  expect(await page.evaluate(() => localStorage.getItem('q_journal_entries_v1:account-a'))).toBe('["Older conflicting version"]');
  expect(await page.evaluate(() => localStorage.getItem('q_journal_entries_v1:account-b'))).toBe('["Other account private record"]');
});

test('recovery requires a fresh export after a source edit and account switching revokes the unlocked recovery handle', async ({ page }) => {
  test.setTimeout(180_000);
  await page.goto(`${url}?recovery=1`); await create(page);
  await page.getByRole('button', { name: 'Lock private data' }).click();
  await page.evaluate(() => localStorage.setItem('q_journal_entries_v1:account-a', '["Initial legacy conflict"]'));
  await unlock(page);
  await expect(page.getByRole('heading', { name: 'Choose which private records to use' })).toBeVisible();
  const downloaded = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download both copies (plaintext)' }).click();
  await downloaded;
  const confirmation = page.getByRole('checkbox', { name: /I saved the recovery file/ });
  await confirmation.check();
  await page.evaluate(() => localStorage.setItem('q_journal_entries_v1:account-a', '["Changed after export"]'));
  const keep = page.getByRole('button', { name: 'Keep encrypted versions and continue', exact: true });
  await keep.click();
  await expect(keep).toBeDisabled();
  await expect(confirmation).not.toBeChecked();
  await expect(confirmation).toBeDisabled();
  const freshDownload = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download both copies (plaintext)' }).click();
  const fresh = JSON.parse(await readFile((await (await freshDownload).path())!, 'utf8'));
  expect(fresh.legacyRecords['q_journal_entries_v1:account-a']).toBe('["Changed after export"]');
  await page.screenshot({ path: 'test-results/vault-conflict-recovery-mobile.png', fullPage: true });
  await page.getByRole('button', { name: 'Switch account', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Protect your private data' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Download both copies (plaintext)' })).toHaveCount(0);
  expect(await page.evaluate(() => window.vaultFixtureHandles.filter(handle => handle.owner === 'account-a').every(handle => {
    try { handle.exportPlaintext(); return false; } catch { return true; }
  }))).toBe(true);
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

const restoredJournal = { id:'restored-fixture', date:'2026-11-15', time:'12:00', moodRating:3, moodTags:[], title:'Restored encrypted journal', content:'Restored backup content', isPrivate:true, synced:false, updatedAt:'2026-11-15T12:00:00Z' };
test('backup UI retains failed restore input, retries atomically and downloads current encrypted records', async ({ page }) => {
  test.setTimeout(180_000);
  await openJournal(page);
  await page.getByRole('button', { name:'Open backup', exact:true }).click();
  const backup = JSON.stringify({ version:'2.0.0', accountScope:'account-a', journal:[restoredJournal] });
  await page.getByLabel('Backup JSON').fill(backup);
  await failNextCommit(page);
  await page.getByRole('button', { name:'Restore Q Data', exact:true }).click();
  await expect(page.getByRole('alert').filter({ hasText:'Restore failed' })).toBeVisible();
  await expect(page.getByLabel('Backup JSON')).toHaveValue(backup);
  await page.getByRole('button', { name:'Restore Q Data', exact:true }).click();
  await expect(page.getByRole('status').filter({ hasText:'Data imported successfully' })).toBeVisible();
  const downloaded = page.waitForEvent('download');
  await page.getByRole('button', { name:'Download Q Backup (.json)', exact:true }).click();
  const file = await downloaded;
  const exported = JSON.parse(await readFile((await file.path())!, 'utf8'));
  expect(exported.accountScope).toBe('account-a'); expect(exported.journal).toEqual([restoredJournal]);
  await page.getByLabel('Backup JSON').fill(JSON.stringify({ ...JSON.parse(backup), accountScope:'account-b' }));
  await page.getByRole('button', { name:'Restore Q Data', exact:true }).click();
  await expect(page.getByRole('alert').filter({ hasText:'Restore failed' })).toBeVisible();
  await page.getByRole('button', { name:'Close backup', exact:true }).click();
  await expect(page.getByRole('heading', { name:restoredJournal.title, exact:true })).toBeVisible();
});

test('account clear UI preserves data on failed commit then erases encrypted and matching plaintext records across reload', async ({ page }) => {
  test.setTimeout(180_000);
  await openJournal(page);
  await page.evaluate(async entry => {
    await window.vaultFixtureHandles[0].setItem('q_journal_entries_v1:account-a',JSON.stringify([entry]));
    localStorage.setItem('q_journal_entries_v1:account-a',JSON.stringify([entry]));
    localStorage.setItem('q_journal_entries_v1:account-b','["Other account"]');
    localStorage.setItem('q_journal_entries_v1','["Unconfirmed owner"]');
    window.dispatchEvent(new CustomEvent('q-backup-imported',{ detail:{owner:'account-a'} }));
  },restoredJournal);
  await expect(page.getByRole('heading', { name:restoredJournal.title, exact:true })).toBeVisible();
  await page.getByRole('button', { name:'Open security', exact:true }).click();
  page.on('dialog', dialog => dialog.accept());
  await failNextCommit(page);
  await page.getByRole('button', { name:'Clear This Account’s Local Data', exact:true }).click();
  await expect(page.getByText('Private records could not be cleared. No old browser copies were removed. Unlock this account again and retry.', { exact:true })).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('q_journal_entries_v1:account-a'))).not.toBeNull();
  await page.getByRole('button', { name:'Clear This Account’s Local Data', exact:true }).click();
  await expect(page.getByRole('button', { name:'Unlock private data', exact:true })).toBeVisible();
  await unlock(page);
  await expect(page.getByRole('heading', { name:'Q Private Journal & Mood', exact:true })).toBeVisible();
  await expect(page.getByRole('heading', { name:restoredJournal.title, exact:true })).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem('q_journal_entries_v1:account-a'))).toBeNull();
  expect(await page.evaluate(() => localStorage.getItem('q_journal_entries_v1:account-b'))).toBe('["Other account"]');
  expect(await page.evaluate(() => localStorage.getItem('q_journal_entries_v1'))).toBe('["Unconfirmed owner"]');
});

test('chat UI opens crisis support despite a failed save and retries messages without an AI call', async ({ page }) => {
  test.setTimeout(180_000);
  let aiRequests = 0;
  page.on('request', request => { if (request.url().includes('/api/q-ai/')) aiRequests++; });
  await page.route(url => url.origin !== 'http://127.0.0.1:4178', route => route.fulfill({ status:200, contentType:'application/json', body:'[]' }));
  await page.goto(`${url}?chat=1`);
  await page.getByLabel('Vault passphrase (required)').fill(phrase);
  await page.getByLabel('Confirm passphrase (required)').fill(phrase);
  await page.getByRole('button', { name:'Create encrypted vault', exact:true }).click();
  await expect(page.getByRole('heading', { name:'Q Intelligence', exact:true })).toBeVisible();
  await page.waitForFunction(() => window.vaultFixtureHandles[0].getItem('q_chat_history_v1:account-a')?.includes('msg-welcome'));
  await failNextCommit(page);
  const message = 'I am going to kill myself tonight'; // Synthetic safety fixture; never sent to any provider.
  await page.getByLabel('Message to Q').fill(message);
  await page.getByRole('button', { name:'Send message', exact:true }).click();
  await expect(page.getByText('Fixture crisis support open', { exact:true })).toBeVisible();
  await expect(page.getByRole('button', { name:'Retry saving messages', exact:true })).toBeVisible();
  await page.getByRole('button', { name:'Retry saving messages', exact:true }).click();
  // The button label changes while saving; wait for the persistence warning
  // to clear, which happens only after every pending commit completes.
  await expect(page.getByRole('alert').filter({ hasText:'Some chat messages are only in this open page' })).toHaveCount(0);
  const messages = await page.evaluate(() => JSON.parse(window.vaultFixtureHandles[0].getItem('q_chat_history_v1:account-a')!));
  expect(messages.filter((item:{text:string}) => item.text === message)).toHaveLength(1);
  expect(messages.some((item:{id:string}) => item.id.startsWith('q-safe-'))).toBe(true);
  expect(aiRequests).toBe(0);
  expect(await page.evaluate(() => localStorage.getItem('q_chat_history_v1:account-a'))).toBeNull();
});

async function openPremium(page:Page,mode:string,cloud={payload:null as unknown,revision:0},premium=true){
  await page.route(url=>url.origin!=='http://127.0.0.1:4178',route=>route.fulfill({status:200,contentType:'application/json',body:'[]'}));
  await page.route('**/__fixture/premium/**',route=>{
    expect(route.request().headers()['x-fixture-owner']).toBe('account-a');
    const path=new URL(route.request().url()).pathname.split('/').pop();
    const payload=path==='access'?{premium}:path==='tools'?premiumTools:path==='programmes'?[programmes[0]]:path==='continuity'?cloud:{error:'Unexpected fixture request'};
    return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify(payload)});
  });
  await page.goto(`${url}?premium=${mode}`);
  await page.getByLabel('Vault passphrase (required)').fill(phrase);
  await page.getByLabel('Confirm passphrase (required)').fill(phrase);
  await page.getByRole('button',{name:'Create encrypted vault',exact:true}).click();
}

test('encrypted premium workspace keeps a failed draft and recovers an explicitly saved goal after reload',async({page})=>{
  test.setTimeout(180_000);await openPremium(page,'workspace');
  await page.getByLabel('A small goal',{exact:true}).fill('Private fixture goal');
  await page.getByLabel('Why it matters to you',{exact:true}).fill('A private reason');
  expect(await page.evaluate(()=>window.vaultFixtureHandles[0].getItem('q_premium_workspace_v1:account-a'))).toBeNull();
  await failNextCommit(page);await page.getByRole('button',{name:'Save workspace',exact:true}).click();
  await expect(page.getByRole('alert').filter({hasText:'could not be saved'})).toBeVisible();
  await expect(page.getByLabel('A small goal',{exact:true})).toHaveValue('Private fixture goal');
  await page.getByRole('button',{name:'Save workspace',exact:true}).click();
  await expect(page.getByRole('status').filter({hasText:'Saved in this browser'})).toBeVisible();
  await page.getByRole('button',{name:'Add goal',exact:true}).click();
  await page.getByRole('button',{name:'Save workspace',exact:true}).click();
  await expect(page.getByRole('status').filter({hasText:'Saved in this browser'})).toBeVisible();
  await page.reload();await unlock(page);
  await expect(page.getByRole('heading',{name:'Private fixture goal',exact:true})).toBeVisible();
  expect(await page.evaluate(()=>localStorage.getItem('q_premium_workspace_v1:account-a'))).toBeNull();
  await page.screenshot({path:'test-results/premium-workspace-encrypted-mobile.png',fullPage:true});
});

test('encrypted programme answers retain failed edits and save completion across reload',async({page})=>{
  test.setTimeout(180_000);await openPremium(page,'programmes');
  const course=programmes[0];
  const choose=async()=>{const disclosure=page.getByRole('button',{name:course.title,exact:true});if(await disclosure.isVisible())await disclosure.click();await page.getByRole('button',{name:`Open programme ${course.title}`,exact:true}).click();await page.getByRole('button').filter({hasText:course.sessions[0].title}).first().click();};
  await choose();await page.getByRole('textbox').first().fill('Private programme fixture answer');
  await page.getByRole('button',{name:'Complete step',exact:true}).click();
  expect(await page.evaluate(()=>window.vaultFixtureHandles[0].getItem('q_programmes_v1:account-a'))).toBeNull();
  await failNextCommit(page);await page.getByRole('button',{name:'Save programme progress',exact:true}).click();
  await expect(page.getByRole('alert').filter({hasText:'Progress could not be saved'})).toBeVisible();
  await expect(page.getByRole('textbox').first()).toHaveValue('Private programme fixture answer');
  await page.getByRole('button',{name:'Save programme progress',exact:true}).click();
  await expect(page.getByRole('status').filter({hasText:'Saved in this browser'})).toBeVisible();
  await page.reload();await unlock(page);await choose();
  await expect(page.getByRole('textbox').first()).toHaveValue('Private programme fixture answer');
  await expect(page.getByRole('button',{name:'Mark incomplete',exact:true})).toBeVisible();
  expect(await page.evaluate(()=>localStorage.getItem('q_programmes_v1:account-a'))).toBeNull();
});

test('encrypted continuity conflict pull preserves all records on quota failure and exports its committed recovery copy',async({page})=>{
  test.setTimeout(180_000);const cloudEntry={...restoredJournal,id:'cloud-fixture',title:'Cloud fixture reflection'};
  await openPremium(page,'continuity',{payload:{journal:[cloudEntry]},revision:1});
  await page.getByRole('checkbox',{name:'Saved guides',exact:true}).uncheck();
  await page.getByRole('checkbox',{name:'Programme progress and reflections',exact:true}).uncheck();
  await page.getByRole('checkbox',{name:'Journal entries',exact:true}).check();
  await page.evaluate(async entry=>{await window.vaultFixtureHandles[0].setItem('q_journal_entries_v1:account-a',JSON.stringify([entry]));window.dispatchEvent(new CustomEvent('q-cloud-applied',{detail:{owner:'account-a'}}));},restoredJournal);
  await page.getByRole('button',{name:'Enable selected continuity',exact:true}).click();
  await expect(page.getByText('Both copies have changes. Choose which copy to keep.',{exact:true})).toBeVisible();
  await failNextCommit(page);await page.getByRole('button',{name:'Use cloud copy',exact:true}).click();
  await expect(page.getByRole('status').filter({hasText:'Fixture storage full'})).toBeVisible();
  await expect(page.getByRole('heading',{name:restoredJournal.title,exact:true})).toBeVisible();
  expect(await page.evaluate(()=>window.vaultFixtureHandles[0].getItem('q_continuity_recovery:account-a'))).toBeNull();
  await page.getByRole('button',{name:'Use cloud copy',exact:true}).click();
  await expect(page.getByRole('heading',{name:cloudEntry.title,exact:true})).toBeVisible();
  await expect(page.getByRole('heading',{name:restoredJournal.title,exact:true})).toHaveCount(0);
  const download=page.waitForEvent('download');await page.getByRole('button',{name:'Export local recovery copy',exact:true}).click();
  const recovery=JSON.parse(await readFile((await (await download).path())!,'utf8'));
  expect(JSON.parse(recovery.recovery).journal).toEqual([restoredJournal]);
  expect(await page.evaluate(()=>JSON.stringify({...localStorage}))).not.toContain(restoredJournal.content);
  await page.reload();await unlock(page);
  await expect(page.getByRole('heading',{name:cloudEntry.title,exact:true})).toBeVisible();
  await expect(page.getByRole('button',{name:'Pause continuity',exact:true})).toBeVisible();
});

test('expired Premium keeps encrypted programme answers readable and exportable without exposing course editing',async({page})=>{
  test.setTimeout(120_000);let programmeRequests=0;
  page.on('request',request=>{if(request.url().endsWith('/__fixture/premium/programmes'))programmeRequests++;});
  await openPremium(page,'programmes',{payload:null,revision:0},false);
  await expect(page.getByRole('button',{name:'Explore Premium',exact:true})).toBeVisible();
  await page.evaluate(async id=>{await window.vaultFixtureHandles[0].setItem('q_programmes_v1:account-a',JSON.stringify([{id,completed:[0],notes:{'0':'Saved private answer after expiry'}}]));window.dispatchEvent(new CustomEvent('q-backup-imported',{detail:{owner:'account-a'}}));},programmes[0].id);
  await expect(page.getByText('Saved private answer after expiry',{exact:true})).toBeVisible();
  await expect(page.getByRole('button',{name:'Save programme progress',exact:true})).toHaveCount(0);
  const download=page.waitForEvent('download');await page.getByRole('button',{name:'Export saved programme answers',exact:true}).click();
  const exported=JSON.parse(await readFile((await (await download).path())!,'utf8'));
  expect(exported.programmes[0].notes['0']).toBe('Saved private answer after expiry');expect(programmeRequests).toBe(0);
});
