import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash, randomUUID } from 'node:crypto';
import express from 'express';
import { PGlite } from '@electric-sql/pglite';
import { createSupportRouter } from '../server/routes/support';
import { createCrmNotificationsRouter } from '../server/routes/crmNotifications';
import { sendSupportEmail } from '../server/supportMail';
import { readTicketingEnabled, validateTicketingUpdate } from '../server/ticketingAvailability';

const db = new PGlite();
await db.exec(`create role anon; create role authenticated; create role service_role bypassrls;
create schema auth; create table auth.users(id uuid primary key);
create table public.profiles(id uuid primary key references auth.users(id),role text,staff_permissions text[],preferred_name text);
create table public.password_reset_requests(status text,created_at timestamptz);
create table public.security_events(occurred_at timestamptz);
create table public.paypal_webhook_events(processed_at timestamptz);
create table public.privacy_requests(status text,completed_at timestamptz);
create table public.api_rate_limits(expires_at timestamptz);`);
await db.exec(await readFile('supabase/migrations/20260828000003_contact_requests.sql','utf8'));
await db.exec(await readFile('supabase/migrations/20260916170403_crm_communications.sql','utf8'));
await db.exec(await readFile('supabase/migrations/20261001103919_support_inbox_archive.sql','utf8'));
const legacy = randomUUID();
await db.query(`insert into contact_requests(id,email,subject,message,status,response_text) values($1,'legacy@example.test','Legacy question','Legacy question content','answered','Historical staff reply')`,[legacy]);
await db.exec(await readFile('supabase/migrations/20261008001518_support_conversations.sql','utf8'));
await db.exec(await readFile('supabase/migrations/20261008131436_crm_ticket_workspace.sql','utf8'));
await db.exec(await readFile('supabase/migrations/20261124210735_all_email_tickets.sql','utf8'));
await db.exec(await readFile('supabase/migrations/20261125030253_support_ticket_assignment_workflow.sql','utf8'));
await db.exec(await readFile('supabase/migrations/20261125130724_crm_ticket_assignment_notifications.sql','utf8'));
await db.exec(await readFile('supabase/migrations/20261125231231_support_ticket_analytics.sql','utf8'));
const performanceMigration = await readFile('supabase/migrations/20261126094102_expand_support_ticket_performance.sql','utf8');
await db.exec(performanceMigration);
await db.exec(performanceMigration);
await db.exec(await readFile('supabase/migrations/20261220120000_support_ticket_performance_range.sql','utf8'));
await db.exec(await readFile('supabase/migrations/20261220140000_staff_assigned_ticket_performance_range.sql','utf8'));
await db.exec(await readFile('supabase/migrations/20261126100622_scope_support_ticket_history_to_assignee.sql','utf8'));
await db.exec(`create table public.site_settings(key text primary key,value jsonb not null,updated_at timestamptz not null default now(),updated_by uuid references auth.users(id))`);
await db.exec(await readFile('supabase/migrations/20261219150000_ticketing_availability.sql','utf8'));
assert.equal((await db.query<{ status:string }>('select status from contact_requests where id=$1',[legacy])).rows[0].status,'resolved');
assert.equal((await db.query('select * from support_messages where request_id=$1',[legacy])).rows.length,1);
assert.equal((await db.query('select * from support_notifications')).rows.length,0);
const userA: string = randomUUID(), userB: string = randomUUID(), staffId: string = randomUUID(), otherStaff: string = randomUUID(), noAccessStaff: string = randomUUID(), adminId = randomUUID();
for (const id of [userA,userB,staffId,otherStaff,noAccessStaff,adminId]) await db.query('insert into auth.users(id) values($1)',[id]);
await db.query(`insert into profiles(id,role,staff_permissions) values($1,'staff',array['support.read','support.write']),($2,'staff',array['crm.read']),($3,'social_media_manager',array['support.read','support.write'])`,[staffId,noAccessStaff,otherStaff]);

// A small query adapter executes actual PostgreSQL against the migration while
// the production Express router performs all ownership/capability checks.
const tables = new Set(['contact_requests','support_messages','support_events','support_access','support_notifications','profiles','site_settings']);
class Query {
  private fields = '*'; private conditions: string[] = []; private values: unknown[] = [];
  private mode = 'select'; private payload: any; private sorts: string[] = []; private maximum?: number; private single = false;
  constructor(private table: string) { assert.ok(tables.has(table)); }
  private name(value: string) { assert.match(value,/^[a-z_]+$/); return value; }
  select(fields='*') { this.fields = fields; return this; }
  private where(field: string, operator: string, value: unknown) { this.values.push(value); this.conditions.push(`${this.name(field)} ${operator} $${this.values.length}`); return this; }
  eq(field:string,value:unknown) { return this.where(field,'=',value); }
  neq(field:string,value:unknown) { return this.where(field,'<>',value); }
  gt(field:string,value:unknown) { return this.where(field,'>',value); }
  is(field:string,value:null) { assert.equal(value,null); this.conditions.push(`${this.name(field)} is null`); return this; }
  not(field:string,operator:string,value:null) { assert.equal(operator,'is'); assert.equal(value,null); this.conditions.push(`${this.name(field)} is not null`); return this; }
  in(field:string,values:unknown[]) { const positions=values.map(value=>{this.values.push(value);return `$${this.values.length}`;}); this.conditions.push(`${this.name(field)} in (${positions.join(',')})`); return this; }
  order(field:string,options?:{ascending?:boolean}) { this.sorts.push(`${this.name(field)} ${options?.ascending === false?'desc':'asc'}`); return this; }
  limit(value:number) { this.maximum=value; return this; }
  maybeSingle() { this.single=true; return this; }
  insert(payload:unknown) { this.mode='insert';this.payload=payload;return this; }
  update(payload:unknown) { this.mode='update';this.payload=payload;return this; }
  delete() { this.mode='delete';return this; }
  async run() {
    try {
      const where=this.conditions.length?` where ${this.conditions.join(' and ')}`:'';
      const fields=this.fields==='*'?'*':this.fields.split(',').map(field=>this.name(field)).join(',');
      let sql='';
      if (this.mode==='select') sql=`select ${fields} from public.${this.table}${where}${this.sorts.length?` order by ${this.sorts.join(',')}`:''}${this.maximum?` limit ${this.maximum}`:''}`;
      else if(this.mode==='delete') sql=`delete from public.${this.table}${where} returning ${fields}`;
      else {
        const names=Object.keys(this.payload).map(name=>this.name(name));
        const positions=names.map(name=>{this.values.push(this.payload[name]);return `$${this.values.length}`;});
        sql=this.mode==='insert'?`insert into public.${this.table}(${names.join(',')}) values(${positions.join(',')}) returning ${fields}`:`update public.${this.table} set ${names.map((name,index)=>`${name}=${positions[index]}`).join(',')}${where} returning ${fields}`;
      }
      const result=await db.query(sql,this.values as any[]);
      if(this.single && result.rows.length>1) throw new Error('Multiple rows');
      return { data:this.single?result.rows[0] || null:result.rows,error:null };
    } catch(error) { return { data:null,error:{message:(error as Error).message} }; }
  }
  then(resolve:any,reject:any) { return this.run().then(resolve,reject); }
}
const argTypes: Record<string,Record<string,string>> = {
  create_support_request:{p_id:'uuid',p_user_id:'uuid',p_email:'text',p_name:'text',p_category:'text',p_subject:'text',p_body:'text'},
  change_support_request:{p_request_id:'uuid',p_actor_id:'uuid',p_staff:'boolean',p_action:'text',p_message_id:'uuid',p_body:'text',p_status:'text',p_assignee:'uuid'},
  exchange_support_access:{p_link_hash:'text',p_session_hash:'text'},
  support_ticket_performance:{p_period:'text',p_date:'date'},
  support_ticket_performance_range:{p_from_date:'date',p_through_date:'date'},
  support_ticket_assigned_performance_range:{p_from_date:'date',p_through_date:'date',p_staff_id:'uuid'},
  support_assigned_contact_history:{p_request_id:'uuid',p_offset:'integer',p_include_crm:'boolean',p_assignee:'uuid'}
};
const service = {
  auth: { admin: {
    async getUserById(id: string) {
      const user = id === staffId ? { id, user_metadata: { full_name: 'Support Tester' } } : null;
      return { data: { user }, error: user ? null : { message: 'Fixture user not found' } };
    }
  } },
  from:(table:string)=>new Query(table), async rpc(name:string,args:Record<string,unknown>) {
  try {
    assert.ok(name in argTypes);const entries=Object.entries(args);entries.forEach(([key])=>assert.ok(key in argTypes[name]));
    const query=`select public.${name}(${entries.map(([key],index)=>`${key} => $${index+1}::${argTypes[name][key]}`).join(',')}) as result`;
    const result=await db.query<{result:unknown}>(query,entries.map(([,value])=>value) as any[]);
    return {data:result.rows[0].result,error:null};
  } catch(error) { return {data:null,error:{message:(error as Error).message}}; }
} };
let emailFailure = false, ticketingEnabled = true;
const deliveries:{ email:string;link:string }[]=[];
const app=express();app.use(express.json());
const staffAccess: NonNullable<Parameters<typeof createCrmNotificationsRouter>[0]> = async(req,res)=>{
  const id=req.headers.authorization?.replace('Bearer ','');
  if(!id){res.status(401).json({error:'Authentication required.'});return null;}
  if(![staffId,otherStaff,noAccessStaff,adminId].includes(id)){res.status(403).json({error:'Staff required.'});return null;}
  return {identity:{user:{id}},serviceSupabase:service,role:id===adminId?'partner_admin':id===otherStaff?'social_media_manager':'staff',permissions:id===noAccessStaff?['crm.read']:['support.read','support.write']} as any;
};
app.use('/api/crm/notifications',createCrmNotificationsRouter(staffAccess));
app.use('/api/support',createSupportRouter({ db:()=>service,
  ticketingEnabled:async()=>ticketingEnabled,
  authenticate:async req=>{
    const id=req.headers.authorization?.replace('Bearer ','');
    if(!id || ![userA,userB,staffId,noAccessStaff].includes(id)) return null;
    return {user:{id,email:id===userA?'user-a@example.test':'user-b@example.test',email_confirmed_at:'2026-10-08T00:00:00Z',is_anonymous:false},authClient:null} as any;
  },
  staff:staffAccess, email:async(email,link)=>{if(emailFailure)throw new Error('provider timeout');deliveries.push({email,link});},origin:()=>origin
}));
app.use((err:any,_req:any,res:any,_next:any)=>res.status(err.status || 500).json({error:err.message}));
const server=app.listen(0,'127.0.0.1');await new Promise<void>(resolve=>server.once('listening',resolve));
const origin=`http://127.0.0.1:${(server.address() as {port:number}).port}`;
async function request(path:string,options:{actor?:string;method?:string;body?:unknown;cookie?:string;origin?:string}={}) {
  return fetch(`${origin}/api/support${path}`,{method:options.method||'GET',headers:{...(options.actor?{Authorization:`Bearer ${options.actor}`}:{ }),...(options.cookie?{Cookie:options.cookie}:{}),...(options.origin?{Origin:options.origin}:{}),...(options.body!==undefined?{'Content-Type':'application/json'}:{})},body:options.body!==undefined?JSON.stringify(options.body):undefined});
}
async function json(path:string,options:Parameters<typeof request>[1]={},status=200) {const response=await request(path,options);const body=await response.text();assert.equal(response.status,status,`${path} ${body}`);return JSON.parse(body);}
async function assignments(actor: string) {
  const response = await fetch(`${origin}/api/crm/notifications/assignments`, {headers:{Authorization:`Bearer ${actor}`}});
  assert.equal(response.status,200);
  return (await response.json()).assignments;
}
try {
  assert.equal(await readTicketingEnabled(service), true);
  await db.query(`update site_settings set value = 'false'::jsonb where key = 'ticketing_enabled'`);
  assert.equal(await readTicketingEnabled(service), false);
  await db.query(`update site_settings set value = 'true'::jsonb where key = 'ticketing_enabled'`);
  assert.equal(validateTicketingUpdate({ enabled: false }), null);
  assert.equal(validateTicketingUpdate({ enabled: false, responderConfirmed: true })?.enabled, false);
  assert.equal(validateTicketingUpdate({ enabled: true })?.enabled, true);
  assert.equal(validateTicketingUpdate({ enabled: false, responderConfirmed: true, extra: true }), null);
  assert.deepEqual(await json('/status'), { enabled: true });
  assert.equal((await request('/requests')).status,401);
  assert.equal((await request('/staff/requests',{actor:userA})).status,403);
  assert.equal((await request('/staff/requests',{actor:noAccessStaff})).status,403);
  const id=randomUUID();const body={id,name:'Test',category:'technical',subject:'Test request',message:'A product support question'};
  await json('/requests',{actor:userA,method:'POST',body},201);
  await json('/requests',{actor:userA,method:'POST',body},201); // safe creation retry
  assert.equal((await json('/requests',{actor:userA})).length,1);
  assert.equal((await json('/requests',{actor:userB})).length,0);
  assert.equal((await request(`/requests/${id}`,{actor:userB})).status,404);
  assert.equal((await request(`/requests/${id}/messages`,{actor:userB,method:'POST',body:{id:randomUUID(),body:'Forbidden reply'}})).status,404);
  assert.equal((await request(`/requests/${id}`,{actor:userB,method:'PATCH',body:{status:'closed'}})).status,404);
  assert.equal((await request('/requests',{actor:userA,method:'POST',body:{...body,id:randomUUID(),user_id:userB}})).status,400);
  assert.equal((await request('/requests',{actor:userA,method:'POST',body:null})).status,400);
  assert.equal((await request('/requests',{actor:userA,method:'POST',body:{...body,id:randomUUID()}})).status,429);
  assert.deepEqual(await json('/staff/requests', { actor: staffId }), []);
  assert.equal((await request(`/staff/requests/${id}`, { actor: staffId })).status, 404);
  assert.ok((await json('/staff/requests?assigned=unassigned', { actor: adminId })).some((row: any) => row.id === id));
  await json(`/staff/requests/${id}`, {actor:adminId,method:'PATCH',body:{action:'assignment',assignedTo:staffId}});
  const note=randomUUID();await json(`/staff/requests/${id}/messages`,{actor:staffId,method:'POST',body:{id:note,body:'Private internal note',internal:true}},201);
  assert.equal(deliveries.length,0);
  assert.equal((await json(`/requests/${id}`,{actor:userA})).messages.length,0);
  assert.equal((await json(`/requests/${id}`,{actor:userA})).events.length,0);
  const message=randomUUID();const reply={id:message,body:'Customer-facing staff reply',internal:false};
  await json(`/staff/requests/${id}/messages`,{actor:staffId,method:'POST',body:reply},201);
  await json(`/staff/requests/${id}/messages`,{actor:staffId,method:'POST',body:reply},201);
  assert.equal((await request(`/staff/requests/${id}/messages/${message}`,{actor:staffId,method:'PATCH',body:{body:'Edited after sending'}})).status,404);
  assert.equal((await request(`/staff/requests/${id}/messages`,{actor:staffId,method:'POST',body:{...reply,body:'Edited after sending'}})).status,409);
  assert.equal(deliveries.length,1);assert.equal(deliveries[0].email,'user-a@example.test');assert.match(deliveries[0].link,/\/app\?tab=help&request=/);
  let conversation=await json(`/requests/${id}`,{actor:userA});assert.equal(conversation.messages.length,1);assert.equal(conversation.request.status,'waiting_for_user');assert.equal(conversation.request.email,undefined);assert.equal(conversation.request.user_id,undefined);
  assert.equal(conversation.messages[0].body,reply.body);
  assert.equal((await request(`/requests/${id}/messages`,{actor:userA,method:'POST',body:{id:randomUUID(),body:'Attempted internal note',internal:true}})).status,400);
  assert.equal((await request(`/staff/requests/${id}`,{actor:staffId,method:'PATCH',body:{action:'assignment',assignedTo:otherStaff}})).status,403);
  await json(`/staff/requests/${id}`,{actor:adminId,method:'PATCH',body:{action:'assignment',assignedTo:otherStaff}});
  assert.equal((await request(`/staff/requests/${id}`,{actor:staffId})).status,404);
  assert.equal((await request(`/staff/requests/${id}/attachments`,{actor:staffId})).status,404);
  assert.equal((await request(`/staff/requests/${id}/history`,{actor:staffId})).status,404);
  conversation=await json(`/staff/requests/${id}`,{actor:otherStaff});
  assert.equal(conversation.request.assigned_to,otherStaff);
  assert.equal(conversation.request.status,'waiting_for_user');
  const [firstAssignment] = await assignments(otherStaff);
  assert.deepEqual(Object.keys(firstAssignment).sort(), ['assignment_notification_id','id','status','subject']);
  assert.equal(firstAssignment.id,id);
  assert.ok(firstAssignment.assignment_notification_id);
  assert.deepEqual(await assignments(staffId),[]);
  assert.deepEqual(await assignments(noAccessStaff),[]);
  await json(`/staff/requests/${id}`,{actor:adminId,method:'PATCH',body:{action:'assignment',assignedTo:staffId}});
  assert.equal((await json('/staff/requests?assigned=me',{actor:staffId})).length,1);
  assert.equal((await request(`/staff/requests/${id}`,{actor:adminId,method:'PATCH',body:{action:'assignment',assignedTo:userB}})).status,400);
  assert.equal((await request(`/staff/requests/${id}`,{actor:otherStaff,method:'PATCH',body:{action:'status',status:'in_progress'}})).status,404);
  assert.equal((await json(`/staff/requests/${id}`,{actor:staffId})).request.assigned_to,staffId);
  await json(`/staff/requests/${id}`,{actor:adminId,method:'PATCH',body:{action:'assignment',assignedTo:otherStaff}});
  await json(`/staff/requests/${id}`,{actor:otherStaff,method:'PATCH',body:{action:'status',status:'resolved'}});
  conversation=await json(`/staff/requests/${id}`,{actor:adminId});
  assert.equal(conversation.request.status,'resolved');
  assert.equal(conversation.request.assigned_to,otherStaff);
  assert.ok(conversation.events.some((event:any)=>event.action==='status' && event.actor_id===otherStaff && event.assigned_to===otherStaff && event.status==='resolved'));
  const [reassignment] = await assignments(otherStaff);
  assert.notEqual(reassignment.assignment_notification_id,firstAssignment.assignment_notification_id);
  await json(`/staff/requests/${id}`,{actor:otherStaff,method:'PATCH',body:{action:'status',status:'new'}});
  const [newTicket] = await assignments(otherStaff);
  assert.equal(newTicket.status,'new');
  assert.equal(newTicket.assignment_notification_id,reassignment.assignment_notification_id);
  await json(`/staff/requests/${id}`,{actor:otherStaff,method:'PATCH',body:{action:'archive'}});
  assert.deepEqual(await assignments(otherStaff),[]);
  const userMessage=randomUUID();await json(`/requests/${id}/messages`,{actor:userA,method:'POST',body:{id:userMessage,body:'Please reopen this request.'}},201);
  conversation=await json(`/staff/requests/${id}`,{actor:adminId});assert.equal(conversation.request.status,'in_progress');assert.equal(conversation.request.archived_at,null);assert.equal(conversation.messages.length,3);
  assert.equal(conversation.request.assigned_to,otherStaff);
  assert.ok(conversation.events.some((event:any)=>event.action==='assignment' && event.actor_id===adminId && event.assigned_to===staffId));
  await json(`/staff/requests/${id}`,{actor:adminId,method:'PATCH',body:{action:'assignment',assignedTo:staffId}});
  await json(`/requests/${id}`,{actor:userA,method:'PATCH',body:{status:'closed'}});
  await json(`/requests/${id}`,{actor:userA,method:'PATCH',body:{status:'in_progress'}});
  emailFailure=true;await json(`/staff/requests/${id}/messages`,{actor:staffId,method:'POST',body:{id:randomUUID(),body:'Saved despite a provider failure',internal:false}},201);emailFailure=false;
  conversation=await json(`/staff/requests/${id}`,{actor:staffId});assert.ok(conversation.messages.some((message:any)=>message.notification_status==='failed'));
  const failedNotice=conversation.messages.find((message:any)=>message.notification_status==='failed');
  assert.equal((await request(`/staff/requests/${id}/notifications/${failedNotice.id}/retry`,{actor:staffId,method:'POST',body:{checkedSent:false}})).status,400);
  await json(`/staff/requests/${id}/notifications/${failedNotice.id}/retry`,{actor:staffId,method:'POST',body:{checkedSent:true}});
  assert.equal((await request(`/staff/requests/${id}/notifications/${failedNotice.id}/retry`,{actor:staffId,method:'POST',body:{checkedSent:true}})).status,409);
  conversation=await json(`/staff/requests/${id}`,{actor:staffId});assert.equal(conversation.messages.find((message:any)=>message.id===failedNotice.id).notification_status,'sent');
  assert.equal((await request(`/staff/requests/${legacy}/notifications/${failedNotice.id}/retry`,{actor:staffId,method:'POST',body:{checkedSent:true}})).status,404);
  // A matching account email never claims an old guest request.
  const guestId=randomUUID();await db.query(`insert into contact_requests(id,email,subject,message) values($1,'user-a@example.test','Guest question','Guest question content')`,[guestId]);
  await db.query(`insert into crm_communications(contact_request_id,direction,body) values($1,'inbound','Guest question content')`,[guestId]);
  assert.equal((await request(`/requests/${guestId}`,{actor:userA})).status,404);
  const before=deliveries.length;
  const wrong=await json('/access',{method:'POST',body:{id:guestId,email:'wrong@example.test'}},202);
  assert.equal(deliveries.length,before);
  const right=await json('/access',{method:'POST',body:{id:guestId,email:'user-a@example.test'}},202);assert.deepEqual(wrong,right);
  const token=new URLSearchParams(new URL(deliveries.at(-1)!.link).hash.slice(1)).get('access')!;
  const access=await request('/access/exchange',{method:'POST',body:{token}});assert.equal(access.status,200);
  const cookie=access.headers.get('set-cookie')!.split(';')[0];assert.match(access.headers.get('set-cookie')!,/HttpOnly/);assert.match(access.headers.get('set-cookie')!,/SameSite=Strict/i);
  assert.equal((await request('/access/exchange',{method:'POST',body:{token}})).status,401);
  assert.equal((await json('/requests',{cookie})).length,1);
  assert.equal((await request(`/requests/${id}`,{cookie})).status,404);
  assert.equal((await request(`/requests/${guestId}`,{actor:'invalid',cookie})).status,401);
  assert.equal((await request(`/requests/${guestId}/messages`,{cookie,origin:'https://foreign.example',method:'POST',body:{id:randomUUID(),body:'CSRF'}})).status,403);
  await json(`/requests/${guestId}/messages`,{cookie,method:'POST',body:{id:randomUUID(),body:'Verified guest reply'}},201);
  await json('/access/logout',{cookie,method:'POST'});assert.equal((await request('/requests',{cookie})).status,401);
  const expired='x'.repeat(43);await db.query(`insert into support_access(token_hash,request_id,kind,expires_at) values($1,$2,'link',now()-interval '1 minute')`,[createHash('sha256').update(expired).digest('hex'),guestId]);
  assert.equal((await request('/access/exchange',{method:'POST',body:{token:expired}})).status,401);
  // Database grants deny direct client access and privileged RPC execution.
  for(const role of ['anon','authenticated']) {
    await db.exec(`set role ${role}`);
    for(const table of tables) if(table!=='profiles') await assert.rejects(db.query(`select * from ${table}`),/permission denied/);
    await assert.rejects(db.query(`select public.change_support_request($1,$2,false,'reply',$3,'Unauthorized')`,[id,userB,randomUUID()]),/permission denied/);
    await assert.rejects(db.query(`select public.exchange_support_access('denied','denied')`),/permission denied/);
    await assert.rejects(db.query(`select public.create_support_request($1,$2,'forbidden@example.test',null,'general','Forbidden','Unauthorized request')`,[randomUUID(),userB]),/permission denied/);
    await db.exec('reset role');
  }
  // Retention uses last activity, preserves open/recent conversations and cascades.
  await db.query(`update contact_requests set status='closed',created_at=now()-interval '500 days',updated_at=now()-interval '366 days' where id=$1`,[guestId]);
  await db.query(`update contact_requests set status='resolved',created_at=now()-interval '500 days',updated_at=now() where id=$1`,[id]);
  await db.query('select purge_expired_operational_data()');
  assert.equal((await db.query('select * from contact_requests where id=$1',[guestId])).rows.length,0);
  assert.equal((await db.query('select * from support_messages where request_id=$1',[guestId])).rows.length,0);
  assert.equal((await db.query('select * from crm_communications where contact_request_id=$1',[guestId])).rows.length,0);
  assert.equal((await db.query('select * from contact_requests where id=$1',[id])).rows.length,1);
  const analytics = '/staff/analytics?date=2026-07-15&period=day';
  assert.equal((await request(analytics)).status, 401);
  for (const actor of [userA, staffId, otherStaff, noAccessStaff]) {
    assert.equal((await request(analytics, { actor })).status, 403);
  }
  assert.equal((await request('/staff/analytics?date=2026-02-30&period=day', { actor: adminId })).status, 400);
  const untouched = randomUUID(), waiting = randomUUID();
  await db.query(`insert into contact_requests(id,email,subject,message,assigned_to) values
    ($1,'test@example.test','Untouched ticket','Unassigned support request',null),
    ($2,'test@example.test','Assigned ticket','Assigned support request',$3)`, [untouched, waiting, otherStaff]);
  await db.query(`insert into support_messages(request_id,author_id,author_kind,internal,body,created_at) values
    ($1,$3,'staff',false,'First reply','2026-07-14T23:00:00Z'),
    ($1,$3,'staff',false,'Second reply','2026-07-15T12:00:00Z'),
    ($1,$3,'staff',false,'Next day reply','2026-07-15T23:00:00Z'),
    ($2,$3,'staff',true,'Internal note','2026-07-15T12:00:00Z'),
    ($2,$4,'user',false,'Customer message','2026-07-15T12:00:00Z')`, [id, waiting, staffId, userA]);
  await db.query(`insert into support_events(request_id,actor_id,action,status,assigned_to)
    values ($1,$2,'note','new',$3)`, [waiting, staffId, otherStaff]);
  await db.query(`insert into crm_communications(contact_request_id,actor_id,direction,channel,status,body,external_source,created_at) values
    ($1,$2,'outbound','email','sent','Sent reply','microsoft365_office','2026-07-15T12:30:00Z'),
    ($1,$3,'outbound','email','draft','Unsent draft','microsoft365_office','2026-07-15T12:30:00Z')`, [waiting, staffId, otherStaff]);
  await db.query(`update contact_requests set created_at='2026-07-15T12:00:00Z' where id=$1`, [waiting]);
  await db.query(`insert into support_events(request_id,actor_id,action,status,created_at) values
    ($1,$2,'status','resolved','2026-07-15T13:00:00Z'),
    ($1,$2,'status','closed','2026-07-15T14:00:00Z'),
    ($1,$3,'reply','in_progress','2026-07-15T15:00:00Z')`, [waiting, staffId, userA]);
  await db.query(`insert into support_events(request_id,actor_id,action,status,assigned_to,created_at)
    values ($1,$2,'assignment','in_progress',$3,'2026-07-15T11:00:00Z')`, [waiting, adminId, staffId]);
  const daily = await json(analytics, { actor: adminId });
  assert.deepEqual(daily.backlog, { untouched: 1, unassigned: 1, assignedUnanswered: 1 });
  assert.deepEqual(daily.agents.find((agent: any) => agent.id === staffId), {
    id: staffId, name: 'Support Tester', tickets: 2, replies: 3, completed: 1, assignedUnanswered: 0,
  });
  assert.deepEqual(daily.performance, {
    received: 1, responded: 1, completed: 1, reopened: 1,
    medianResponseMinutes: 30, p90ResponseMinutes: 30, medianCompletionMinutes: 60, p90CompletionMinutes: 60,
  });
  assert.deepEqual(daily.daily, [{ day: '2026-07-15', received: 1, completed: 1, reopened: 1 }]);
  assert.equal(daily.agents.find((agent: any) => agent.id === otherStaff).assignedUnanswered, 1);
  const rangeReport = await service.rpc('support_ticket_performance_range', {
    p_from_date: '2026-07-15', p_through_date: '2026-07-15',
  });
  assert.equal(rangeReport.error, null);
  assert.equal(rangeReport.data.fromDate, '2026-07-15');
  assert.deepEqual(rangeReport.data.performance, daily.performance);
  assert.deepEqual(rangeReport.data.daily, [{ day: '2026-07-15', received: 1, completed: 1, reopened: 1 }]);
  assert.deepEqual(rangeReport.data.agents.find((agent: any) => agent.id === staffId), {
    id: staffId, role: 'staff', preferred_name: null, tickets: 2, replies: 3, completed: 1,
  });
  const extendedRange = await service.rpc('support_ticket_performance_range', {
    p_from_date: '2026-07-15', p_through_date: '2026-07-16',
  });
  assert.equal(extendedRange.data.agents.find((agent: any) => agent.id === staffId).replies, 4);
  assert.equal(extendedRange.data.daily.length, 2);
  const assignedReport = await service.rpc('support_ticket_assigned_performance_range', {
    p_from_date: '2026-07-15', p_through_date: '2026-07-15', p_staff_id: staffId,
  });
  assert.equal(assignedReport.error, null);
  assert.equal(assignedReport.data.performance.assigned, 1);
  assert.deepEqual(assignedReport.data.performance, { ...daily.performance, assigned: 1 });
  assert.deepEqual(assignedReport.data.agents, [{
    id: staffId, role: 'staff', preferred_name: null, tickets: 1, replies: 1, completed: 1,
  }]);
  await assert.rejects(db.query("select public.support_ticket_performance_range('2026-07-15','2027-08-20')"), /400 days/);
  ticketingEnabled = false;
  assert.deepEqual(await json('/status'), { enabled: false });
  const disabledTicket = await request('/requests', { actor: userA, method: 'POST', body: { id: randomUUID(), name: 'Test', category: 'technical', subject: 'Paused request', message: 'A new support question' } });
  assert.equal(disabledTicket.status, 503);
  assert.equal((await disabledTicket.json()).code, 'TICKETING_DISABLED');
  assert.equal((await request('/staff/requests', { actor: adminId })).status, 503);
  assert.equal((await request('/access/logout', { method: 'POST' })).status, 200);
  ticketingEnabled = true;
  for (const [period, fromDate, throughDate] of [
    ['week', '2026-07-13', '2026-07-19'], ['month', '2026-07-01', '2026-07-31'],
  ]) {
    const report = await json(`/staff/analytics?date=2026-07-15&period=${period}`, { actor: adminId });
    assert.equal(report.fromDate, fromDate);
    assert.equal(report.throughDate, throughDate);
    assert.equal(report.agents.find((agent: any) => agent.id === staffId).replies, 4);
  }
  await db.exec('set role authenticated');
  await assert.rejects(db.query("select public.support_ticket_analytics('day','2026-07-15')"), /permission denied/);
  await assert.rejects(db.query("select public.support_ticket_performance('day','2026-07-15')"), /permission denied/);
  await assert.rejects(db.query("select public.support_ticket_performance_range('2026-07-15','2026-07-16')"), /permission denied/);
  await assert.rejects(db.query("select public.support_ticket_assigned_performance_range('2026-07-15','2026-07-16',$1)", [staffId]), /permission denied/);
  await assert.rejects(db.query('select public.support_contact_history($1,0,true)', [untouched]), /permission denied/);
  await db.exec('reset role');
  const historyPath = `/staff/requests/${untouched}/history`;
  assert.equal((await request(historyPath)).status, 401);
  assert.equal((await request(historyPath, { actor: noAccessStaff })).status, 403);
  const otherAccountTicket = randomUUID();
  await db.query(`insert into contact_requests(id,user_id,email,subject,message)
    values ($1,$2,'test@example.test','Other account','Unrelated conversation')`, [otherAccountTicket, userB]);
  const contact = randomUUID(), phoneLog = randomUUID();
  await db.query(`insert into crm_email_contacts(id,email) values ($1,'test@example.test')`, [contact]);
  await db.query(`insert into crm_communications(id,email_contact_id,direction,channel,body)
    values ($1,$2,'inbound','phone','Previous phone call')`, [phoneLog, contact]);
  assert.equal((await request(historyPath, { actor: staffId })).status, 404);
  const scopedHistory = await json(`/staff/requests/${waiting}/history`, { actor: otherStaff });
  assert.deepEqual(scopedHistory.entries, []);
  const history = await json(historyPath, { actor: adminId });
  assert.ok(history.entries.some((entry: any) => entry.body === 'Sent reply'));
  assert.ok(history.entries.some((entry: any) => entry.body === 'Assigned support request'));
  assert.equal(history.hasMore, false);
  assert.ok(history.entries.some((entry: any) => entry.id === phoneLog));
  await json(`/staff/requests/${untouched}`, { actor: adminId, method: 'PATCH', body: { action: 'assignment', assignedTo: otherStaff } });
  const assignedHistory = await json(`/staff/requests/${untouched}/history`, { actor: otherStaff });
  assert.deepEqual(assignedHistory.entries.map((entry: any) => entry.body), ['Sent reply', 'Assigned support request']);
  // Exercise the real office notification transport against fake Microsoft Graph endpoints.
  const mailEnv={M365_MAIL_CLIENT_ID:'fixture-client',M365_MAIL_TENANT_ID:'fixture-tenant',M365_MAIL_REFRESH_TOKEN:'fixture-refresh',M365_MAIL_COOKIE_KEY:'a'.repeat(64),M365_MAIL_MAILBOX_ID:'cs@q-ai.online',APP_URL:'https://www.q-ai.online'};
  const previousEnv=Object.fromEntries(Object.keys(mailEnv).map(key=>[key,process.env[key]]));
  Object.assign(process.env,mailEnv);
  let mailPayload:any;
  try {
    const fetcher:typeof fetch=async(input,init)=>{
      const url=String(input);
      if(url==='https://login.microsoftonline.com/fixture-tenant/oauth2/v2.0/token')return new Response(JSON.stringify({access_token:'fixture-access',expires_in:3600}),{status:200});
      if(url==='https://graph.microsoft.com/v1.0/users/cs%40q-ai.online/mailFolders?$top=1&$select=id')return new Response(JSON.stringify({value:[{id:'inbox'}]}),{status:200});
      assert.equal(url,'https://graph.microsoft.com/v1.0/users/cs%40q-ai.online/sendMail');
      assert.equal(init?.method,'POST');mailPayload=JSON.parse(String(init?.body));
      return new Response(null,{status:202});
    };
    const link='https://www.q-ai.online/support#access=fixture-private-token';
    await sendSupportEmail('recipient@example.test',link,fetcher);
    assert.equal(mailPayload.saveToSentItems,true);assert.equal(mailPayload.message.subject,'Your Q support request');assert.deepEqual(mailPayload.message.toRecipients,[{emailAddress:{address:'recipient@example.test'}}]);assert.deepEqual(mailPayload.message.ccRecipients,[]);assert.deepEqual(mailPayload.message.bccRecipients,[]);assert.equal(mailPayload.message.body.contentType,'Text');assert.ok(mailPayload.message.body.content.includes(link));assert.ok(!mailPayload.message.body.content.includes('Customer-facing staff reply'));
    await assert.rejects(sendSupportEmail('recipient@example.test',link,async()=>new Response('{}',{status:403})));
  } finally {for(const [key,value] of Object.entries(previousEnv)){if(value===undefined)delete process.env[key];else process.env[key]=value;}}
  console.log('PASS: migrated legacy replies; request ownership; staff capabilities; internal-note privacy; assignment/audit; close/reopen; atomic idempotent replies; notification failure; one-use/expired guest links; CSRF; logout revocation; direct DB denial; retention cascades. No hosted data or real email changed.');
} finally { server.close();await db.close(); }
