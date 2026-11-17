import assert from 'node:assert/strict';
import { test } from 'node:test';
import { assertPasswordResetEligible, SsoPasswordResetError } from '../server/passwordResetEligibility.js';

test('password reset excludes SSO accounts even when the admin API omits the SSO flag', () => {
  assert.throws(() => assertPasswordResetEligible({ is_sso_user: true }), SsoPasswordResetError);
  assert.throws(() => assertPasswordResetEligible({ identities: [{ provider: 'sso:organisation' }] }), SsoPasswordResetError);
  assert.doesNotThrow(() => assertPasswordResetEligible({ identities: [{ provider: 'email' }] }));
  assert.doesNotThrow(() => assertPasswordResetEligible({ identities: [{ provider: 'google' }] }));
});
