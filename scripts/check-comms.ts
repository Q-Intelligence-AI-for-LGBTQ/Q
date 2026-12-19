import { appFetch } from './helpers/appFetch';
import assert from 'node:assert/strict';
import express from 'express';
import { randomBytes } from 'node:crypto';
import { createCommsRouter } from '../server/routes/comms';
import { createAdminDeleteUsersRouter } from '../server/routes/adminDeleteUsers';
import { sealMail, openMail, validMailSession, mailRecipients, Microsoft365MailClient, allowedMailOrigin, type MailConfig, type MailSession } from '../server/microsoft365Mail';
import { emailTemplates, fillEmailTemplate, templatePlaceholders } from '../src/data/emailTemplates';
import { combinedInboxFolders, visibleMailFolders, trashFolder } from '../src/services/mailFolders';
import { plainEmailHtml } from '../src/services/emailFormatting';
import { defaultTemplates } from '../src/data/supportReplyTemplates';

const originalBrandReviewEnabled = process.env.EMAIL_BRAND_REVIEW_ENABLED;
process.env.EMAIL_BRAND_REVIEW_ENABLED = 'true';
const owner = '00000000-0000-4000-8000-000000000001';
const target = '00000000-0000-4000-8000-000000000002';
const key = randomBytes(32);
const signature = { name: 'Alex <Support>', title: 'Customer service', pronouns: 'they/them', website: 'https://q-ai.online' };
const config: MailConfig = { clientId: 'fixture', tenantId: 'fixture', mailboxId: 'cs@q-ai.online', useSignedInUser: false, refreshToken: 'fixture-refresh', key, accountsOrigin: 'https://login.microsoftonline.com/fixture/oauth2/v2.0', mailOrigin: 'https://graph.microsoft.com/v1.0', redirectUri: '', appOrigin: '', secure: false };
const session: MailSession = { owner, access: 'fixture-access', refresh: 'fixture-refresh', expires: Date.now()+3600000, tokenExpires: Date.now()+3600000 };
const calls: { url: URL; init: RequestInit }[] = [];
let configured = true, providerStatus = 200, hasSignature = true, ticketingEnabled = true;
let brandReview: 'pass' | 'reject' | 'unavailable' = 'pass';
const folders = [ ['inbox','Inbox',7], ['sent','Sent Items',0], ['drafts','Drafts',0], ['trash','Deleted Items',0], ['notify','Notification',2], ['news','Newsletter',3] ].map(([id,displayName,unreadItemCount])=>({id,displayName,unreadItemCount}));
const message = (id: string, folder: string, from = 'visitor@example.test', to = 'cs@q-ai.online') => ({ id, parentFolderId: folder, subject: 'Help', from: {emailAddress:{address:from}}, toRecipients:[{emailAddress:{address:to}}], receivedDateTime:'2026-11-14T12:00:00Z', bodyPreview:'PRIVATE_BODY_NOT_HISTORY', isRead:false, hasAttachments:true });
const attachment = { '@odata.type':'#microsoft.graph.fileAttachment', id:'file', name:'example.txt', size:7, isInline:false };
const json = (body: unknown, status=200) => new Response(JSON.stringify(body), {status,headers:{'Content-Type':'application/json'}});
const fetcher = (async (input: any, init: RequestInit = {}) => {
  const url = new URL(String(input)); calls.push({url,init});
  if(url.pathname.endsWith('/token')) return json({access_token:'fixture-refreshed',refresh_token:'fixture-refresh',expires_in:3600});
  assert.equal(url.origin,'https://graph.microsoft.com');
  assert.ok(url.pathname.startsWith('/v1.0/users/cs%40q-ai.online/'),url.pathname);
  if(providerStatus!==200) return json({error:{message:'DO_NOT_LEAK_PROVIDER_BODY'}},providerStatus);
  const p = url.pathname;
  if(p.endsWith('/mailFolders')) return json({value:folders});
  if(p.endsWith('/attachments/file/$value')) return new Response('example',{headers:{'Content-Type':'text/html'}});
  if(p.endsWith('/messages/original/createReply')) return json({id:'reply-draft'});
  if(p.endsWith('/sendMail') || p.endsWith('/send')) return new Response(null,{status:202});
  if(p.endsWith('/move')) return json({id:'moved'});
  if(init.method==='PATCH') return new Response(null,{status:204});
  if(p.endsWith('/messages') && init.method==='POST') return json({id:'saved-draft'});
  if(p.endsWith('/messages/original')) return json({...message('original','inbox'),body:{content:'<p>Hello</p>'},attachments:[attachment]});
  if(p.endsWith('/messages') && url.searchParams.has('$search')) return json({value:[message('received','inbox'),message('sent','sent','cs@q-ai.online','visitor@example.test'),message('draft','drafts'),message('unrelated','sent','cs@q-ai.online','other@example.test')]});
  if(p.includes('/mailFolders/') && p.endsWith('/messages')) {
    const folder = p.split('/mailFolders/')[1].split('/')[0];
    return json({value:folder==='inbox'?[message('original','inbox')]:folder==='notify'?[message('notification','notify')]:folder==='news'?[message('newsletter','news')]:[]});
  }
  throw new Error(`Unexpected Graph fixture request: ${init.method||'GET'} ${url.pathname}`);
}) as typeof fetch;

const contactRows = [
  { id: owner, email: 'guest@example.test', user_id: null, last_email_at: '2026-11-15T12:00:00Z', inbound: [{ name: 'Guest', created_at: '2026-11-14T12:00:00Z' }] },
  { id: target, email: 'visitor@example.test', user_id: null, last_email_at: '2026-11-15T12:00:00Z', inbound: [{ name: null, created_at: '2026-11-14T12:00:00Z' }] },
  { id: 'outbound-only', email: 'outbound@example.test', user_id: null, last_email_at: '2026-11-15T12:00:00Z', inbound: [] },
];
const contactHistory = [
  { id: 'sent', direction: 'outbound', subject: 'Re: Help' },
  { id: 'received', direction: 'inbound', subject: 'Help' },
];
const ticketId = '00000000-0000-4000-8000-000000000003';
const ticket = { id: ticketId, subject: 'Email: Help', email: 'visitor@example.test', email_account_id: '1', email_message_id: 'original', assigned_to: owner };
const savedCommunications: { metadata: { brandChecked: boolean; approvedTemplate: boolean; folderId?: string } }[] = [];
async function communicationsRpc(name: string, args: unknown) {
  if (name === 'ticket_email_conversation') {
    assert.deepEqual(args, { p_ticket: ticketId, p_assignee: owner, p_offset: 20 });
    return { data: Array.from({ length: 21 }, (_, index) => ({ id: `email-${index}` })), error: null };
  }
  return { error: null };
}
function contactQuery(table: string) {
  if (table === 'contact_requests') {
    let visible = true;
    const chain = { select: () => chain, update: () => chain, eq: (column: string, id: string) => {
      if (column === 'assigned_to') visible = id === ticket.assigned_to;
      else assert.equal(id, ticketId);
      return chain;
    }, maybeSingle: async () => ({ data: visible ? ticket : null, error: null }) };
    return chain;
  }
  let rows = table === 'crm_email_contacts' ? contactRows : contactHistory;
  const chain = {
    select: () => chain,
    order: () => chain,
    limit: () => chain,
    not: () => { rows = contactRows.filter(row => row.inbound.length); return chain; },
    is: () => chain,
    or: () => chain,
    insert: async (record: typeof savedCommunications[number]) => { savedCommunications.push(record); return { error: null }; },
    eq: (column: string, id: string) => {
      if (column.endsWith('.assigned_to')) { assert.equal(id, owner); return chain; }
      if (table === 'crm_email_contacts') rows = contactRows.filter(row => row.id === id && row.inbound.length);
      else assert.equal(id, owner);
      return chain;
    },
    range: async (start: number, end: number) => ({ data: rows.slice(start, end + 1), error: null }),
    maybeSingle: async () => ({ data: rows[0] ?? null, error: null }),
  };
  return chain;
}

const authoriseStaff = (async (req:any,res:any) => {
  if(!req.headers.authorization) {res.status(401).json({error:'Authentication required'});return null;}
  if(!['Bearer staff','Bearer admin','Bearer limited'].includes(req.headers.authorization)) {res.status(403).json({error:'Staff required'});return null;}
  return {identity:{user:{id:owner,user_metadata:{crm_email_signature:hasSignature?signature:null}}},role:'staff',permissions:req.headers.authorization==='Bearer limited'?['support.read']:[],serviceSupabase:{from:contactQuery,rpc:communicationsRpc,auth:{admin:{listUsers:async()=>({data:{users:[{id:target,email:'Visitor@example.test'}]},error:null}),getUserById:async(id:string)=>({data:{user:id===target?{id:target,email:'visitor@example.test'}:null}})}}}};
}) as any;
const app=express(); app.use(express.json({limit:'256kb'}));
app.use('/api/comms',createCommsRouter({authoriseStaff,config:()=>configured?config:null,fetcher,ticketingEnabled:async()=>ticketingEnabled,reviewEmail:async()=>{
  if (brandReview === 'unavailable') throw Error('Provider unavailable');
  return brandReview === 'reject' ? {compliant:false,feedback:['Avoid guaranteed outcomes.'],suggestions:[{original:'Guaranteed fix',replacement:'We can look into this with you.'}]} : {compliant:true,feedback:[],suggestions:[]};
}}));
let deletionRole='user', subscriptionStatus='', deletes=0;
const audits:any[]=[];
const deletionDb={auth:{admin:{getUserById:async()=>({data:{user:{id:target,email:'visitor@example.test'}}}),deleteUser:async()=>{deletes++;return{error:null};}}},from(table:string){const result=table==='profiles'?{data:{role:deletionRole}}:{data:subscriptionStatus?[{status:subscriptionStatus}]:[]};const chain:any={select:()=>chain,eq:()=>chain,maybeSingle:async()=>result,then:(resolve:any)=>Promise.resolve(result).then(resolve),insert:async(event:any)=>{audits.push(event);return{error:null};}};return chain;}};
app.use('/api/admin/delete-users',createAdminDeleteUsersRouter((async(req:any,res:any)=>{if(req.headers.authorization!=='Bearer admin'){res.status(403).json({error:'Admin required'});return null;}return{identity:{user:{id:owner}},serviceSupabase:deletionDb};}) as any));
const fetch = appFetch(app);
const server=app.listen(0,'127.0.0.1');await new Promise<void>(resolve=>server.once('listening',resolve));
const origin=`http://127.0.0.1:${(server.address() as any).port}`;config.appOrigin=origin;
const request=(path:string,init:RequestInit={},auth='staff')=>fetch(`${origin}/api/comms${path}`,{...init,headers:{Authorization:`Bearer ${auth}`,'Content-Type':'application/json',...init.headers}});
const post=(body:unknown):RequestInit=>({method:'POST',body:JSON.stringify(body)});
const payload={to:'visitor@example.test',subject:'Help',content:'Hello <script>alert(1)</script>\nSecond line'};
const mutations=()=>calls.filter(c=>['POST','PATCH','DELETE'].includes(c.init.method||'')&&!c.url.pathname.endsWith('/token'));
try {
  assert.equal((await fetch(`${origin}/api/comms/status`)).status,401);
  assert.equal((await request('/accounts',{},'customer')).status,403);
  assert.equal((await request('/support-contacts', {}, 'customer')).status, 403);
  const directory = await (await request('/support-contacts', {}, 'limited')).json();
  assert.deepEqual(directory.contacts.map((contact: { email: string }) => contact.email), ['guest@example.test']);
  assert.deepEqual((await (await request('/support-contacts?search=missing')).json()).contacts, []);
  assert.equal((await request('/support-contacts/' + target)).status, 404);
  const record = await (await request('/support-contacts/' + owner)).json();
  assert.equal(record.contact.name, 'Guest');
  assert.deepEqual(record.communications, contactHistory);
  configured=false;assert.equal((await(await request('/status')).json()).configured,false);assert.equal((await request('/accounts')).status,503);configured=true;
  const status=await(await request('/status')).json();assert.equal(status.connected,true);assert.equal(status.mailbox,'cs@q-ai.online');assert(!JSON.stringify(status).includes('fixture-refresh'));
  assert.equal((await request('/oauth/start',{method:'POST'})).status,404);
  const accounts=await(await request('/accounts')).json();assert.deepEqual(accounts.accounts,[{accountId:'1',email:'cs@q-ai.online',name:'Q Customer Service'}]);
  assert.equal((await request('/accounts/other/folders')).status,403);
  assert.equal((await request('/tickets/sync',post({start:1}),'limited')).status,403);
  assert.equal((await request('/tickets/sync',post({start:-1}))).status,400);
  const listed=await(await request('/accounts/1/folders')).json();assert.equal(listed.folders[0].unreadCount,7);
  const page=await(await request('/accounts/1/messages?folder=inbox')).json();assert.equal(page.messages[0].messageId,'original');
  const combined=await(await request('/accounts/1/messages?folder=inbox&inbox=true')).json();assert.deepEqual(new Set(combined.messages.map((m:any)=>m.folderId)),new Set(['inbox','notify','news']));
  const history=await(await request(`/customers/${target}/history`)).json();assert.deepEqual(history.communications.map((m:any)=>m.direction),['inbound','outbound']);assert(!JSON.stringify(history).includes('PRIVATE_BODY_NOT_HISTORY'));
  assert.equal((await request('/customers/invalid/history')).status,400);
  assert.equal((await request(`/customers/${owner}/history`)).status,404);
  const detail=await(await request('/accounts/1/folders/inbox/messages/original')).json();assert.equal(detail.attachments[0].id,'file');
  const download=await request('/accounts/1/folders/inbox/messages/original/attachments/file');assert.equal(download.headers.get('content-type'),'application/octet-stream');assert.equal(await download.text(),'example');
  hasSignature=false;assert.equal((await request('/accounts/1/send',post(payload))).status,409);hasSignature=true;
  assert.equal((await request('/accounts/1/send',post({...payload,content:'Hello {{name}}'}))).status,400);
  assert.equal((await request('/accounts/1/send',post({...payload,fromAddress:'spoof@example.test'}))).status,400);
  assert.equal((await request('/accounts/1/send',post({...payload,to:'bad\r\n@example.test'}))).status,400);
  const before=mutations().length;
  assert.equal((await request('/accounts/1/send',{...post(payload),headers:{Origin:'https://evil.example.test'}})).status,403);
  assert.equal((await request('/accounts/other/send',post(payload))).status,403);assert.equal(mutations().length,before);
  assert.equal((await request('/accounts/1/send',post(payload),'limited')).status,403);
  brandReview='reject';
  const rejected=await request('/accounts/1/send',post({...payload,content:'Guaranteed fix'}));assert.equal(rejected.status,422);
  const feedback=await rejected.json();assert.equal(feedback.code,'EMAIL_BRAND_NONCOMPLIANT');assert.equal(feedback.suggestions[0].replacement,'We can look into this with you.');assert.equal(mutations().length,before);
  brandReview='unavailable';assert.equal((await request('/accounts/1/send',post(payload))).status,503);assert.equal(mutations().length,before);
  const builtIn = emailTemplates[0];
  const template = { id: builtIn.id, values: { name: 'Alex', topic: 'account access', update_date: 'Friday', staff_name: 'Support Team' } };
  const templateEmail = { ...payload, template, subject: fillEmailTemplate(builtIn.subject, template.values), content: plainEmailHtml(fillEmailTemplate(builtIn.body, template.values)), contentFormat: 'html' };
  assert.equal((await request('/accounts/1/send',post({ ...templateEmail, subject: 'Edited subject' }))).status,503);
  assert.equal((await request('/accounts/1/send',post({ ...templateEmail, content: `${templateEmail.content}<br>Added text` }))).status,503);
  assert.equal((await request('/accounts/1/send',post({ ...templateEmail, template: { ...template, id: 'custom-template' } }))).status,503);
  assert.equal(mutations().length,before);
  assert.equal((await request('/accounts/1/send',post(templateEmail))).status,200);
  assert.equal(mutations().length,before + 1);
  const quickReply = { ...payload, to: ticket.email, ticketId, replyTo: ticket.email_message_id, subject: 'Re: Help', contentFormat: 'html', content: plainEmailHtml(defaultTemplates[0].body) };
  ticketingEnabled=false;
  assert.equal((await request('/tickets/sync',post({start:1}))).status,503);
  assert.equal((await request(`/tickets/${ticketId}/history`)).status,503);
  assert.equal((await request('/accounts/1/send',post(quickReply))).status,503);
  ticketingEnabled=true;
  ticket.assigned_to = target;
  assert.equal((await request(`/tickets/${ticketId}/history`)).status, 404);
  assert.equal((await request('/accounts/1/send', post(quickReply))).status, 404);
  ticket.assigned_to = owner;
  const historyResponse = await request(`/tickets/${ticketId}/history?offset=20`);
  assert.equal(historyResponse.status, 200);
  const historyPage = await historyResponse.json();
  assert.equal(historyPage.communications.length, 20);
  assert.equal(historyPage.hasMore, true);
  assert.equal((await request('/accounts/1/send',post({ ...quickReply, subject: 'Re: Edited' }))).status,503);
  assert.equal((await request('/accounts/1/send',post(quickReply))).status,200);
  assert.equal(savedCommunications.at(-1)?.metadata.brandChecked,false);
  assert.equal(savedCommunications.at(-1)?.metadata.approvedTemplate,true);
  assert.equal(savedCommunications.at(-1)?.metadata.folderId, 'sentitems');
  const replyDraftCall = calls.find(call => call.url.pathname.endsWith('/messages/original/createReply'));
  assert.equal(new Headers(replyDraftCall?.init.headers).get('Prefer'), 'IdType="ImmutableId"');
  brandReview='pass';
  const formatted='<div style="text-align:center;font-family:Comic Sans MS;font-size:24px"><b>Thank you</b> <i>for</i> <u>contacting Q</u><script>alert(1)</script></div>';
  assert.equal((await request('/accounts/1/send',post({...payload,content:formatted,contentFormat:'html'}))).status,200);
  const formattedBody=JSON.parse(calls.at(-1)!.init.body as string).message.body.content;
  assert.match(formattedBody,/<b>Thank you<\/b>/);assert.match(formattedBody,/text-align:center;font-size:24px/);assert.match(formattedBody,/<i>for<\/i>/);assert.match(formattedBody,/<u>contacting Q<\/u>/);assert.match(formattedBody,/font-family:Inter/);assert.doesNotMatch(formattedBody,/Comic Sans|<script>|alert\(1\)/);assert.equal((formattedBody.match(/Alex &lt;Support&gt;/g)||[]).length,1);
  assert.equal((await request('/accounts/1/send',post(payload))).status,200);
  const sent=JSON.parse(calls.at(-1)!.init.body as string);assert.equal(sent.message.body.contentType,'HTML');assert.match(sent.message.body.content,/Alex &lt;Support&gt;/);assert.match(sent.message.body.content,/&lt;script&gt;/);assert.doesNotMatch(sent.message.body.content,/\[object Object\]|<script>/);assert.equal(sent.message.toRecipients[0].emailAddress.address,payload.to);
  assert.equal((await request('/accounts/1/send',post({...payload,draft:true}))).status,200);assert.ok(calls.at(-1)!.url.pathname.endsWith('/messages'));
  const replyStart=calls.length;assert.equal((await request('/accounts/1/send',post({...payload,replyTo:'original'}))).status,200);
  assert.deepEqual(calls.slice(replyStart).filter(c=>c.init.method).map(c=>[c.init.method,c.url.pathname.split('/messages/')[1]]),[['POST','original/createReply'],['PATCH','reply-draft'],['POST','reply-draft/send']]);
  const upload=await(await request('/accounts/1/attachments?name=test.txt',{method:'POST',headers:{'Content-Type':'application/octet-stream'},body:Buffer.from('test')})).json();
  assert.equal((await request('/accounts/1/send',post({...payload,attachments:[upload.attachment.proof]}))).status,200);assert.equal(JSON.parse(calls.at(-1)!.init.body as string).message.attachments[0].contentBytes,Buffer.from('test').toString('base64'));
  for(const action of ['read','unread','archive','move']) {
    const start=calls.length;const response=await request('/accounts/1/messages',{method:'PATCH',body:JSON.stringify({action,messageIds:['original','second','original'],...(action==='move'?{folderId:'trash'}:{})})});assert.equal(response.status,200);assert.equal((await response.json()).count,2);
    const changes=calls.slice(start).filter(c=>c.init.method==='POST'||c.init.method==='PATCH');assert.equal(changes.length,2);
    for(const change of changes){const body=JSON.parse(change.init.body as string);if(action==='read'||action==='unread')assert.equal(body.isRead,action==='read');else assert.equal(body.destinationId,action==='archive'?'archive':'trash');}
  }
  for(const body of [{action:'delete',messageIds:['original']},{action:'read',messageIds:[]},{action:'read',messageIds:Array(31).fill('original')},{action:'move',messageIds:['original']},{action:'read',messageIds:['original'],fromAddress:'spoof@example.test'}])assert.equal((await request('/accounts/1/messages',{method:'PATCH',body:JSON.stringify(body)})).status,400);
  providerStatus=403;const denied=await request('/accounts');assert.equal(denied.status,403);assert(!(await denied.text()).includes('DO_NOT_LEAK'));providerStatus=200;
  let refreshed=0;const client=new Microsoft365MailClient(config,{...session,tokenExpires:0},()=>refreshed++,fetcher);const tokenCount=calls.filter(c=>c.url.pathname.endsWith('/token')).length;await Promise.all([client.json('/accounts'),client.json('/accounts')]);assert.equal(refreshed,1);assert.equal(calls.filter(c=>c.url.pathname.endsWith('/token')).length,tokenCount+1);
  const sealed=sealMail(session,key,'session');assert.deepEqual(openMail(sealed,key,'session'),session);assert.equal(openMail(sealed,key,'state'),null);assert.equal(openMail(sealed.slice(0,-4)+'AAAA',key,'session'),null);assert.equal(validMailSession(session,target),false);assert.equal(validMailSession({...session,expires:0},owner),false);
  assert.throws(()=>mailRecipients('a@example.test\r\nBcc: b@example.test'),/valid/);
  assert(allowedMailOrigin('https://www.q-ai.online','https://q-ai.online'));assert.equal(allowedMailOrigin('https://q-ai.online.attacker.test','https://q-ai.online'),false);
  ticketingEnabled=false;
  assert.equal((await request('/accounts/1/send',post(payload))).status,200);
  ticketingEnabled=true;
  assert.equal(emailTemplates.length,30);assert.equal(new Set(emailTemplates.map(t=>t.id)).size,30);for(const template of emailTemplates){const fields=templatePlaceholders(template.subject,template.body);const values=Object.fromEntries(fields.map(f=>[f,'Example']));assert.equal(templatePlaceholders(fillEmailTemplate(template.subject,values),fillEmailTemplate(template.body,values)).length,0);}
  const sample=listed.folders.map((f:any)=>({...f,name:f.name}));assert.equal(combinedInboxFolders(sample).length,3);assert(!visibleMailFolders(sample).some((f:any)=>f.name==='Newsletter'));assert.equal(trashFolder([{folderId:'trash',name:'Deleted Items',type:'trash'}]),'trash');
  process.env.EMAIL_BRAND_REVIEW_ENABLED = 'false';
  brandReview='unavailable';
  assert.equal((await request('/accounts/1/send',post(payload))).status,200);
  assert.equal(savedCommunications.at(-1)?.metadata.brandChecked,false);
  process.env.EMAIL_BRAND_REVIEW_ENABLED = 'true';
  const remove=(id=target,confirmation='visitor@example.test',auth='admin')=>fetch(`${origin}/api/admin/delete-users/${id}`,{method:'DELETE',headers:{Authorization:`Bearer ${auth}`,'Content-Type':'application/json'},body:JSON.stringify({confirmation})});
  assert.equal((await remove(target,'visitor@example.test','staff')).status,403);assert.equal((await remove(owner)).status,409);assert.equal((await remove(target,'wrong@example.test')).status,400);deletionRole='partner_admin';assert.equal((await remove()).status,409);deletionRole='user';for(const state of ['APPROVAL_PENDING','APPROVED','ACTIVE','SUSPENDED']){subscriptionStatus=state;assert.equal((await remove()).status,409);}subscriptionStatus='CANCELLED';assert.equal((await remove()).status,200);assert.equal(deletes,1);assert(audits.some(a=>a.action==='admin.user.deleted'));
  console.log('PASS Microsoft Graph mailbox isolation, staff access, history privacy, signed HTML, send/draft/reply, attachment proofs, bulk actions, provider errors, refresh deduplication, templates and admin deletion guards. No live provider or database used.');
} finally {
  if (originalBrandReviewEnabled === undefined) delete process.env.EMAIL_BRAND_REVIEW_ENABLED;
  else process.env.EMAIL_BRAND_REVIEW_ENABLED = originalBrandReviewEnabled;
  await new Promise<void>((resolve,reject)=>server.close(error=>error?reject(error):resolve()));
}
