import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';

const db = new PGlite();
try {
  await db.exec(`create role anon; create role authenticated; create role service_role bypassrls;
    create schema auth; create table auth.users(id uuid primary key);
    create table public.profiles(id uuid primary key references auth.users(id), role text, preferred_name text, staff_permissions text[],
      constraint profiles_role_check check (role in ('staff', 'partner_admin')));
    create function auth.uid() returns uuid language sql stable as $$ select null::uuid $$;
    create schema realtime;
    create table realtime.messages(extension text);
    create function realtime.topic() returns text language sql stable as $$ select null::text $$;`);
  for (const migration of [
    '20260828000003_contact_requests',
    '20260916170403_crm_communications',
    '20261001103919_support_inbox_archive',
    '20261008001518_support_conversations',
    '20261008131436_crm_ticket_workspace',
    '20261019154343_allow_slashes_in_microsoft_mail_ids',
    '20261124210735_all_email_tickets',
    '20261125115923_bulk_support_tickets',
    '20261125130724_crm_ticket_assignment_notifications',
    '20261001094314_online_users_presence',
    '20261125231231_support_ticket_analytics',
    '20261126094102_expand_support_ticket_performance',
    '20261130115415_staff_email_followups',
    '20261130121533_cs_manager',
  ]) {
    await db.exec(await readFile(`supabase/migrations/${migration}.sql`, 'utf8'));
  }

  const adminId = randomUUID();
  const staffId = randomUUID();
  const noAccessStaff = randomUUID();
  await db.query('insert into auth.users(id) values ($1), ($2), ($3)', [adminId, staffId, noAccessStaff]);
  await db.query(`insert into profiles(id, role, staff_permissions) values
    ($1,'partner_admin',null), ($2,'staff',array['support.read']), ($3,'staff',array['crm.read'])`,
    [adminId, staffId, noAccessStaff]);

  // The imported email, audit event and assignment notification are created together.
  const followUpEmail = 'follow-up@example.test';
  const importEmail = (messageId: string, received: string) => db.query(
    "select log_office_customer_email(null, $1, true, '1', 'inbox', $2, 'Follow-up fixture', $3)",
    [followUpEmail, messageId, received],
  );
  await importEmail('first', '2026-11-10T10:00:00Z');
  const emailTicket = async (key: string) => (await db.query<{ id: string; status: string; assigned_to: string | null; assignment_notification_id: string | null }>(
    'select id, status, assigned_to, assignment_notification_id from contact_requests where email_key = $1', [`1:${key}`],
  )).rows[0];
  const first = await emailTicket('first');
  assert.equal(first.status, 'new');
  assert.equal(first.assigned_to, null);
  assert.equal(first.assignment_notification_id, null);
  await db.query(`insert into crm_communications(contact_request_id, actor_id, direction, channel, status, recipient_email, subject, body, external_source, metadata, created_at)
    values ($1,$2,'outbound','email','sent',$4,'Older reply','Fixture','microsoft365_office','{"accountId":"1"}','2026-11-10T11:00:00Z'),
           ($1,$3,'outbound','email','sent',$4,'Latest reply','Fixture','microsoft365_office','{"accountId":"1","folderId":"sentitems","messageId":"sent-reply"}','2026-11-10T12:00:00Z'),
           ($1,$2,'outbound','email','sent',$4,'Future reply','Fixture','microsoft365_office','{"accountId":"1"}','2026-11-10T14:00:00Z')`,
    [first.id, adminId, staffId, followUpEmail]);
  await importEmail('before-first-reply', '2026-11-10T10:30:00Z');
  assert.equal((await emailTicket('before-first-reply')).status, 'new');
  await importEmail('follow-up', '2026-11-10T13:00:00Z');
  const followUp = await emailTicket('follow-up');
  assert.equal(followUp.status, 'staff_to_action');
  assert.equal(followUp.assigned_to, staffId);
  assert.ok(followUp.assignment_notification_id);
  await importEmail('follow-up', '2026-11-10T13:00:00Z');
  assert.deepEqual(await emailTicket('follow-up'), followUp);
  assert.deepEqual((await db.query('select status, assigned_to from support_events where request_id = $1', [followUp.id])).rows,
    [{ status: 'staff_to_action', assigned_to: staffId }]);
  const ownHistory = await db.query<{ subject: string }>('select * from ticket_email_conversation($1, $2, 0)', [followUp.id, staffId]);
  assert.deepEqual(ownHistory.rows.map(row => row.subject), ['Follow-up fixture', 'Latest reply']);
  assert.equal((await db.query('select * from ticket_email_conversation($1, $2, 0)', [followUp.id, noAccessStaff])).rows.length, 0);

  const managerId = randomUUID();
  await db.query('insert into auth.users(id) values ($1)', [managerId]);
  await db.query("update profiles set staff_permissions = array['support.read','support.write'] where id = $1", [staffId]);
  const escalate = (actorId: string) => db.query(
    "select change_support_request($1, $2, true, 'escalation')",
    [followUp.id, actorId],
  );
  await assert.rejects(escalate(staffId), /SUPPORT_NO_CS_MANAGER/);
  assert.deepEqual(await emailTicket('follow-up'), followUp);
  await db.query("insert into profiles(id, role) values ($1, 'cs_manager')", [managerId]);
  await assert.rejects(escalate(noAccessStaff), /SUPPORT_FORBIDDEN/);
  await db.query("update profiles set staff_permissions = array['support.write'] where id = $1", [noAccessStaff]);
  await assert.rejects(escalate(noAccessStaff), /SUPPORT_ESCALATION_UNAVAILABLE/);
  await escalate(staffId);
  await assert.rejects(escalate(staffId), /SUPPORT_ESCALATION_UNAVAILABLE/);
  await assert.rejects(db.query(
    "select change_support_request($1, $2, true, 'status', p_status => 'in_progress')",
    [followUp.id, staffId],
  ), /SUPPORT_NOT_FOUND/);
  const escalated = await emailTicket('follow-up');
  assert.equal(escalated.assigned_to, managerId);
  assert.equal(escalated.status, followUp.status);
  assert.ok(escalated.assignment_notification_id);
  assert.notEqual(escalated.assignment_notification_id, followUp.assignment_notification_id);
  assert.deepEqual((await db.query("select actor_id, assigned_to from support_events where request_id = $1 and action = 'escalation'", [followUp.id])).rows,
    [{ actor_id: staffId, assigned_to: managerId }]);
  const bulkAssign = (actorId: string, assigneeId: string) => db.query(
    "select bulk_change_support_requests(array[$1]::uuid[], $2, 'assignment', null, $3, null)",
    [followUp.id, actorId, assigneeId],
  );
  await assert.rejects(bulkAssign(staffId, managerId), /SUPPORT_FORBIDDEN/);
  await assert.rejects(db.query(
    "select bulk_change_support_requests(array[$1]::uuid[], $2, 'delete', null, null, null)",
    [followUp.id, managerId],
  ), /SUPPORT_FORBIDDEN/);
  await bulkAssign(managerId, staffId);
  assert.equal((await emailTicket('follow-up')).assigned_to, staffId);
  await bulkAssign(adminId, managerId);
  assert.equal((await emailTicket('follow-up')).assigned_to, managerId);

  console.log('PASS CRM email routing, scoped history, CS Manager escalation, assignment notifications and bulk permissions.');
} finally {
  await db.close();
}
