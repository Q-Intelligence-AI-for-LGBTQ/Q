import assert from 'node:assert/strict';
import test from 'node:test';
import { parseEmailBrandReview, emailBrandRules } from '../server/emailBrandReview';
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
