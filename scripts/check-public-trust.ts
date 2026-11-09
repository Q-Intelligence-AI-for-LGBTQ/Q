import assert from 'node:assert/strict';
import express from 'express';
import { readFile } from 'node:fs/promises';
import { publicTrustRouter } from '../server/routes/publicTrust';
import { legalRouter } from '../server/routes/legal';
import { siteApiRouter } from '../server/routes/siteApi';
import { publicLegalPages, businessIdentity } from '../src/shared/businessIdentity';
import { siteApiPath } from '../src/shared/siteApi';

const app = express(); app.use(publicTrustRouter); app.use('/legal',legalRouter);
app.use(siteApiPath, siteApiRouter);
const server=app.listen(0,'127.0.0.1'); await new Promise<void>(resolve=>server.once('listening',resolve));
const origin=`http://127.0.0.1:${(server.address() as {port:number}).port}`;
try {
  for (const page of ['about','contact']) {
    const response=await fetch(`${origin}/${page}`); assert.equal(response.status,200);
    const html=await response.text(); assert.match(html,/<h1>/); assert.ok(html.includes(businessIdentity.operator));
    assert.ok(html.includes(`href="${businessIdentity.website}/${page}"`));
    assert.ok(html.includes('cs@q-ai.online')); assert.doesNotMatch(html,/<iframe|script src=/);
    assert.doesNotMatch(html,/AggregateRating|ReviewAction|ratingValue|MedicalOrganization/);
    const schema=JSON.parse(html.match(/<script type="application\/ld\+json">(.*?)<\/script>/s)![1]);
    assert.equal(schema.url,`${businessIdentity.website}/${page}`);
    const apiResponse = await fetch(`${origin}${siteApiPath}/${page}`);
    assert.equal(apiResponse.status, 200);
    const apiPage = await apiResponse.json();
    assert.equal(apiPage.url, schema.url);
    assert.ok(html.includes(apiPage.html));
  }
  const directory = await (await fetch(`${origin}${siteApiPath}`)).json();
  assert.equal(directory.site.website, businessIdentity.website);
  assert.ok(directory.resources.some((resource: { endpoint: string }) => resource.endpoint === '/api/feedback/roadmap'));
  const policies = await (await fetch(`${origin}${siteApiPath}/policies`)).json();
  assert.deepEqual(policies.policies.map((policy: { page: string }) => policy.page), publicLegalPages);
  for (const page of publicLegalPages) {
    const response=await fetch(`${origin}/legal/${page}`); assert.equal(response.status,200,`Missing public policy: ${page}`);
    const html = await response.text();
    assert.match(html, /<h1>/);
    const apiResponse = await fetch(`${origin}${siteApiPath}/policies/${page}`);
    assert.equal(apiResponse.status, 200);
    assert.ok(html.includes((await apiResponse.json()).html));
  }
  for (const page of ['threat-model','admin-checklist','scamadviser-review-request','support-inbox-archive']) {
    assert.equal((await fetch(`${origin}/legal/${page}`)).status,404);
    assert.equal((await fetch(`${origin}${siteApiPath}/policies/${page}`)).status,404);
  }
  const robots=await(await fetch(`${origin}/robots.txt`)).text(); assert.ok(robots.includes('Allow: /')); assert.ok(robots.includes(`Sitemap: ${businessIdentity.website}/sitemap.xml`));
  const sitemap=await(await fetch(`${origin}/sitemap.xml`)).text(); assert.ok(sitemap.includes('/about</loc>')); assert.ok(sitemap.includes('/legal/refund</loc>')); assert.doesNotMatch(sitemap,/<loc>[^<]*\/(crm|app|api)/);
  const html=await readFile('index.html','utf8'); assert.match(html,/<h1>Q Intelligence<\/h1>/); assert.doesNotMatch(html,/BrevoConversationsID|conversations-widget\.brevo\.com/);
  assert.match(await(await fetch(`${origin}/legal/accessibility`)).text(),/<h1>Accessibility<\/h1>/);
  assert.match(await(await fetch(`${origin}/legal/subscription_terms`)).text(),/<h1>Subscription Terms<\/h1>/);
  console.log('PASS: Public site API directory, About and Contact parity, public policies and allowlist, canonical URLs, sitemap/robots, and readable initial HTML.');
} finally { server.close(); }
