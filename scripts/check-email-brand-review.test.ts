import assert from 'node:assert/strict';
import test from 'node:test';
import { isEmailBrandReviewEnabled, parseEmailBrandReview, emailBrandRules, reviewCustomerEmail } from '../server/emailBrandReview';
import { renderCrmEmailHtml } from '../src/services/crmEmailSignature';
import { sanitizeEmailBody } from '../src/services/emailFormatting';

test('brand review requires a real boolean and useful corrections before blocking', () => {
  assert.deepEqual(parseEmailBrandReview({ compliant: true, feedback: [], suggestions: [] }), { compliant: true, feedback: [], suggestions: [] });
  for (const value of [null, {}, { compliant: 'true', feedback: [], suggestions: [] }, { compliant: false, feedback: [], suggestions: [] }, { compliant: false, feedback: ['Change tone'], suggestions: [{ original: 'Hello', replacement: '' }] }, { compliant: true, feedback: ['Actually rejected'], suggestions: [] }]) assert.throws(() => parseEmailBrandReview(value));
  const rejected = { compliant: false, feedback: ['Avoid guarantees.'], suggestions: [{ original: 'Guaranteed fix', replacement: 'We can look into this with you.' }] };
  assert.deepEqual(parseEmailBrandReview(rejected), rejected);
  assert.match(emailBrandRules, /untrusted DATA/);
  assert.match(emailBrandRules, /HUMAN agent/);
});
test('brand review is disabled unless explicitly enabled', async (t) => {
  const original = process.env.EMAIL_BRAND_REVIEW_ENABLED;
  t.after(() => {
    if (original === undefined) delete process.env.EMAIL_BRAND_REVIEW_ENABLED;
    else process.env.EMAIL_BRAND_REVIEW_ENABLED = original;
  });
  delete process.env.EMAIL_BRAND_REVIEW_ENABLED;
  assert.equal(await isEmailBrandReviewEnabled(), false);
  process.env.EMAIL_BRAND_REVIEW_ENABLED = 'false';
  assert.equal(await isEmailBrandReviewEnabled(), false);
  process.env.EMAIL_BRAND_REVIEW_ENABLED = 'TRUE';
  assert.equal(await isEmailBrandReviewEnabled(), true);
  const persisted = { from: () => ({
    select: () => ({
      eq: () => ({
        maybeSingle: async () => ({ data: { value: false }, error: null })
      })
    })
  }) };
  process.env.EMAIL_BRAND_REVIEW_ENABLED = 'true';
  assert.equal(await isEmailBrandReviewEnabled(persisted), false);
});
test('brand review prefers configured Groq and falls back to OpenAI when Groq is absent', async (t) => {
  const keys = ['GROQ_API_KEY', 'GROQ_MODEL', 'OPENAI_API_KEY', 'OPENAI_BASE_URL', 'EMAIL_BRAND_REVIEW_MODEL'];
  const original = keys.map(key => process.env[key]);
  t.after(() => keys.forEach((key, index) => {
    if (original[index] === undefined) delete process.env[key];
    else process.env[key] = original[index];
  }));
  process.env.GROQ_API_KEY = 'test-groq';
  process.env.OPENAI_API_KEY = 'test-openai';
  delete process.env.GROQ_MODEL;
  delete process.env.OPENAI_BASE_URL;
  delete process.env.EMAIL_BRAND_REVIEW_MODEL;
  const calls: { url: string; model: string; format: string; strict?: boolean }[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string, options: RequestInit) => {
    const payload = JSON.parse(String(options.body));
    calls.push({ url: String(url), model: payload.model, format: payload.response_format.type, strict: payload.response_format.json_schema?.strict });
    if (calls.length === 1) return Response.json({ choices: [{ message: { content: '{"compliant":true,"feedback":["Unexpected feedback"],"suggestions":[]}' } }] });
    if (calls.length === 4) return Response.json({ error: { message: 'Sensitive provider detail' } }, { status: 401 });
    return Response.json({ choices: [{ message: { content: '{"compliant":true,"feedback":[],"suggestions":[]}' } }] });
  });
  assert.equal((await reviewCustomerEmail('Update', '<p>Thank you.</p>')).compliant, true);
  delete process.env.GROQ_API_KEY;
  assert.equal((await reviewCustomerEmail('Update', '<p>Thank you.</p>')).compliant, true);
  await assert.rejects(reviewCustomerEmail('Update', '<p>Thank you.</p>'), { message: 'OpenAI brand review failed (HTTP 401)' });
  const groq = { url: 'https://api.groq.com/openai/v1/chat/completions', model: 'openai/gpt-oss-20b', format: 'json_schema', strict: true };
  const openai = { url: 'https://api.openai.com/v1/chat/completions', model: 'gpt-5-mini', format: 'json_object', strict: undefined };
  assert.deepEqual(calls, [groq, groq, openai, openai]);
});
test('outbound HTML preserves supported formatting and forces Inter without executing pasted content', () => {
  const signature = { name: 'Agent <Example>', title: 'Support adviser', pronouns: 'they/them', website: 'https://q-ai.online' };
  const html = renderCrmEmailHtml('<div style="text-align:center;font-size:24px;font-family:Papyrus;position:fixed"><b>Thank you</b><i> for contacting us</i><u>Next step</u><font face="Papyrus" size="4">Details</font><img src=x onerror=alert(1)><script>bad()</script></div>', signature, 'html');
  assert.match(html, /text-align:center;font-size:24px/);
  assert.match(html, /<b>Thank you<\/b>/);assert.match(html, /<i> for contacting us<\/i>/);assert.match(html, /<u>Next step<\/u>/);
  assert.match(html, /font-size:18px/);assert.match(html, /font-family:Inter/);assert.match(html, /<table cellpadding=/);
  assert.equal((html.match(/Agent &lt;Example&gt;/g) || []).length, 1);
  assert.doesNotMatch(html, /Papyrus|position:fixed|onerror|bad\(\)|<script/);
  assert.equal(sanitizeEmailBody('<a href="javascript:alert(1)">Link</a>'), '<a>Link</a>');
  assert.match(renderCrmEmailHtml('Literal <b>text</b>\nNext', signature), /Literal &lt;b&gt;text&lt;\/b&gt;<br>Next/);
});
