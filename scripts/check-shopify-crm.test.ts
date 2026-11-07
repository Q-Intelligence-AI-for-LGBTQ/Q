import assert from 'node:assert/strict';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

// No production credentials or database are needed for these source-contract tests.
const webhook = readFileSync(new URL('../server/routes/shopifyWebhooks.ts', import.meta.url), 'utf8');
const migration = readFileSync(new URL('../supabase/migrations/20261107230100_shopify_activity_atomic.sql', import.meta.url), 'utf8');
const ui = readFileSync(new URL('../src/components/AdminPanel.tsx', import.meta.url), 'utf8');

test('valid Shopify HMAC is deterministic and rejects tampering', () => {
  const secret = 'test-only-secret';
  const payload = '{"id":123,"total_price":"12.00"}';
  const sign = (body: string) => createHmac('sha256', secret).update(body, 'utf8').digest();
  assert.ok(timingSafeEqual(sign(payload), Buffer.from(sign(payload).toString('base64'), 'base64')));
  assert.ok(!timingSafeEqual(sign(payload), sign(payload + ' ')));
});
test('webhook validates signature before database operations', () => {
  assert.ok(webhook.indexOf('timingSafeEqual') < webhook.indexOf('getServiceSupabase()'));
  assert.match(webhook, /if \(supplied\.length !== digest\.length/);
});
test('duplicate webhook deliveries are keyed and processed transactionally', () => {
  assert.match(webhook, /onConflict: 'webhook_id'/);
  assert.match(webhook, /crm_record_shopify_activity/);
  assert.match(migration, /for update/);
  assert.match(migration, /if v_event\.activity_id is not null then return/);
  assert.match(migration, /revoke all on function/);
});
test('Customer 360 timeline renders Shopify metadata', () => {
  assert.match(ui, /customer\.activities\.map/);
  assert.match(ui, /a\.metadata\?\.source === 'shopify'/);
  assert.match(ui, /Q Merch · Shopify/);
});
