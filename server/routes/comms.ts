import { canManageSupportTickets } from '../../src/shared/crmRoles.js';
import {logCustomerOfficeEmail,syncOfficeEmailTickets} from '../crmEmailTickets.js';
import express from 'express';
import { combinedInboxFolders } from '../../src/services/mailFolders.js';
import { requireStaff } from './admin.js';
import { asyncHandler, getRequestId } from '../middleware.js';
import { requireExactObject } from '../security.js';
import { MailError, MAIL_SCOPES, mailConfig, sealMail, openMail, cookieValue, setMailCookie, mailId, mailRecipients, Microsoft365MailClient, boundedResponse, allowedMailOrigin } from '../microsoft365Mail.js';
import type { MailConfig, MailSession } from '../microsoft365Mail.js';
import { normalizeCrmEmailSignature, renderCrmEmailHtml } from '../../src/services/crmEmailSignature.js';
import { EmailBrandReviewUnavailable, isEmailBrandReviewEnabled, reviewCustomerEmail } from '../emailBrandReview.js';
import { sanitizeEmailBody } from '../../src/services/emailFormatting.js';
import { matchesApprovedEmailTemplate, ticketEmailSubject } from '../../src/services/approvedEmailTemplate.js';
import { isUuid } from '../security.js';
import { readTicketingEnabled, sendTicketingUnavailable } from '../ticketingAvailability.js';

type Dependencies = { authoriseStaff: typeof requireStaff; config: () => MailConfig | null; fetcher: typeof fetch; mailbox?: string; privateMailbox?: boolean; personalMailbox?: boolean; reviewEmail?: typeof reviewCustomerEmail; ticketingEnabled?: typeof readTicketingEnabled };
type AttachmentProof = { owner: string; account: string; expires: number; attachment: { storeName: string; attachmentName: string; attachmentPath: string } };
const sessionCookie = 'q_m365_mail';
const stateCookie = 'q_m365_state';
const personalAccessCookie = 'q_m365_personal_access';
const personalRefreshCookie = 'q_m365_personal_refresh';
const personalDeviceCookie = 'q_m365_personal_device';
const personalLifetime = 90 * 24 * 60 * 60;
type PersonalAccess = { owner: string; email: string; name: string; access: string; tokenExpires: number; expires: number };
type PersonalRefresh = { owner: string; refresh: string; expires: number };
type PersonalDevice = { owner: string; deviceCode: string; interval: number; expires: number };
const personalClients = new Map<string, { email: string; client: Microsoft365MailClient }>();
const jsonBody = (body: unknown) => ({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
const mailMessagePage = (messages: any[], hasMore: boolean) => ({ messages: messages.map(m => ({ messageId: String(m.messageId), folderId: String(m.folderId), subject: m.subject || '(No subject)', from: m.fromAddress || m.from || '', to: m.toAddress || m.to || '', summary: m.summary || '', receivedAt: String(m.receivedTime || m.sentDateInGMT || 0), unread: Boolean(m.unread), hasAttachment: Boolean(m.hasAttachment) })) , hasMore });

export function createCommsRouter(dependencies: Dependencies) {
  const router = express.Router();
  const ticketingEnabled = dependencies.ticketingEnabled || readTicketingEnabled;
  const mailbox = dependencies.mailbox || dependencies.config()?.mailboxId || 'cs@q-ai.online';
  router.use((_req, res, next) => { res.setHeader('Cache-Control', 'no-store, private'); res.setHeader('Pragma', 'no-cache'); res.setHeader('Referrer-Policy', 'no-referrer'); next(); });
  router.get('/oauth/callback', (_req, res) => res.redirect('/crm/comms?connection=setup'));
  let sharedClient: Microsoft365MailClient | null = null;
  let sharedConfig: MailConfig | null = null;
  router.use(asyncHandler(async (req, res, next) => {
    const context = await dependencies.authoriseStaff(req, res); if (!context) return;
    res.locals.mailOwner = context.identity.user.id;
    res.locals.mailStaff = context;
    if (req.method === 'POST' && req.path === '/tickets/sync') {
      if (!requireExactObject(req.body, ['start'])) return res.status(400).json({ error: 'Invalid sync fields.' });
      const start = Number(req.body.start || 1);
      if (!Number.isSafeInteger(start) || start < 1 || start > 100000) return res.status(400).json({ error: 'Invalid email page.' });
      if (context.role !== 'partner_admin' && context.permissions?.length && !context.permissions.includes('support.write')) {
        return res.status(403).json({ error: 'Support write access is required to sync email tickets.' });
      }
    }
    const ticketingRoute = req.path === '/tickets/sync' || /^\/tickets\/[^/]+\/history$/.test(req.path) ||
      (req.path.startsWith('/accounts/') && req.path.endsWith('/send') && Boolean(req.body?.ticketId));
    if (ticketingRoute) {
      const unavailable = sendTicketingUnavailable(res, await ticketingEnabled(context.serviceSupabase));
      if (unavailable) return unavailable;
    }
    const config = dependencies.config(); res.locals.mailConfig = config;
    if (req.method !== 'GET' && req.headers.origin && config && !allowedMailOrigin(req.headers.origin, config.appOrigin)) return res.status(403).json({ error: 'Open the communications portal on Q at the configured app origin.' });
    next();
  }));
  router.get('/status', (_req, res) => {
    const config: MailConfig | null = res.locals.mailConfig;
    return res.json({ configured: Boolean(config), connected: Boolean(config), shared: true, mailbox, staffEmail: res.locals.mailStaff?.identity?.user?.email || null, mailUrl: 'https://outlook.office.com/mail/', storage: 'microsoft365' });
  });
  router.get(['/support-contacts', '/support-contacts/:id'], asyncHandler(async (req, res) => {
    const staff: NonNullable<Awaited<ReturnType<typeof requireStaff>>> = res.locals.mailStaff;
    if (staff.role === 'social_media_manager' || (staff.role !== 'partner_admin' && staff.permissions.length && !staff.permissions.includes('support.read'))) {
      throw new MailError(403, 'Support read access is required.');
    }
    const id = req.params.id;
    const offset = Number(req.query.offset ?? 0);
    const search = typeof req.query.search === 'string' ? req.query.search.trim().toLowerCase() : '';
    if ((id && !isUuid(id)) || !Number.isSafeInteger(offset) || offset < 0 || search.length > 320) {
      throw new MailError(400, 'Invalid contact or page.');
    }

    const registered = new Set<string>();
    for (let page = 1; ; page++) {
      const { data, error } = await staff.serviceSupabase.auth.admin.listUsers({ page, perPage: 1000 });
      if (error) throw new MailError(503, 'Unable to check which contacts have registered.');
      for (const user of data.users) {
        if (user.email) registered.add(user.email.trim().toLowerCase());
      }
      if (data.users.length < 1000) break;
    }

    const db = staff.serviceSupabase;
    const findContacts = () => {
      let query = db.from('crm_email_contacts')
        .select('id,email,user_id,last_email_at,inbound:contact_requests!inner(name,created_at)')
        .not('inbound.email_key', 'is', null);
      if (!canManageSupportTickets(staff.role)) query = query.eq('inbound.assigned_to', staff.identity.user.id);
      return query.order('created_at', { referencedTable: 'inbound', ascending: true })
        .limit(1, { referencedTable: 'inbound' });
    };
    const contactDetails = (row: { id: string; email: string; last_email_at: string; inbound: { name: string | null; created_at: string }[] }) => ({
      id: row.id, email: row.email, last_email_at: row.last_email_at,
      name: row.inbound[0]?.name, first_email_at: row.inbound[0]?.created_at,
    });
    const pageSize = 50;
    if (id) {
      const { data: contact, error } = await findContacts().eq('id', id).maybeSingle();
      if (error) throw new MailError(503, 'Contact records are temporarily unavailable.');
      if (!contact || contact.user_id || registered.has(contact.email)) throw new MailError(404, 'Contact not found.');
      const columns = 'id,direction,channel,status,subject,created_at,contact_request_id,metadata';
      const history = canManageSupportTickets(staff.role)
        ? await db.from('crm_communications').select(columns).eq('email_contact_id', id)
          .order('created_at', { ascending: false }).order('id').range(offset, offset + pageSize)
        : await db.from('crm_communications').select(`${columns},ticket:contact_requests()`)
          .eq('email_contact_id', id).eq('ticket.assigned_to', staff.identity.user.id)
          .or('contact_request_id.is.null,ticket.not.is.null')
          .order('created_at', { ascending: false }).order('id').range(offset, offset + pageSize);
      if (history.error) throw new MailError(503, 'Communication history is temporarily unavailable.');
      return res.json({ contact: contactDetails(contact), communications: history.data.slice(0, pageSize), nextOffset: history.data.length > pageSize ? offset + pageSize : null });
    }

    const contacts: ReturnType<typeof contactDetails>[] = [];
    const batchSize = 100;
    for (let start = offset; ; start += batchSize) {
      const query = findContacts().is('user_id', null)
        .order('last_email_at', { ascending: false }).order('id')
        .range(start, start + batchSize - 1);
      const { data, error } = await query;
      if (error) throw new MailError(503, 'Contact records are temporarily unavailable.');
      for (const [index, contact] of data.entries()) {
        if (registered.has(contact.email) || !contact.email.includes(search)) continue;
        if (contacts.length === pageSize) return res.json({ contacts, nextOffset: start + index });
        contacts.push(contactDetails(contact));
      }
      if (data.length < batchSize) return res.json({ contacts, nextOffset: null });
    }
  }));
  router.use(asyncHandler(async (req, res, next) => {
    const config: MailConfig | null = res.locals.mailConfig;
    if (!config?.refreshToken) return res.status(503).json({ error: `An admin needs to configure the ${mailbox} Microsoft 365 connection in Q hosting settings.` });
    if (!sharedClient || !sharedConfig || sharedConfig.clientId !== config.clientId || sharedConfig.tenantId !== config.tenantId || sharedConfig.mailboxId !== config.mailboxId || sharedConfig.refreshToken !== config.refreshToken || sharedConfig.mailOrigin !== config.mailOrigin || !sharedConfig.key.equals(config.key)) {
      const session: MailSession = { owner: mailbox, access: '', refresh: config.refreshToken, tokenExpires: 0, expires: Number.MAX_SAFE_INTEGER };
      sharedClient = new Microsoft365MailClient(config, session, () => {}, dependencies.fetcher);
      sharedConfig = { ...config };
    }
    res.locals.mailClient = sharedClient;
    const accounts = await sharedClient.json('/accounts');
    const matching = (Array.isArray(accounts) ? accounts : []).filter(a => String(a.primaryEmailAddress || a.mailboxAddress || '').toLowerCase() === mailbox);
    if (matching.length !== 1) throw new MailError(403, `The configured Microsoft 365 connection must belong to the ${mailbox} mailbox. Ask an admin to check the server authorization.`);
    res.locals.officeMailbox = matching[0];
    const requestedAccount = req.path.match(/^\/accounts\/([^/]+)/)?.[1];
    if (requestedAccount && mailId(requestedAccount) !== String(matching[0].accountId)) throw new MailError(403, 'This account is not available in the selected mailbox.');
    next();
  }));
  router.get('/accounts', asyncHandler(async (_req, res) => {
    const a = res.locals.officeMailbox;
    return res.json({ accounts: [{ accountId: String(a.accountId), email: mailbox, name: 'Q Customer Service' }] });
  }));
  router.get('/contacts', asyncHandler(async (_req, res) => {
    const staff = res.locals.mailStaff;
    if (staff.role !== 'partner_admin' && staff.permissions?.length && !staff.permissions.includes('support.read')) return res.status(403).json({ error: 'Support read access is required.' });
    const { data, error } = await staff.serviceSupabase.from('crm_email_contacts').select('id,email,user_id,created_at,last_email_at').order('last_email_at', { ascending: false }).limit(200);
    if (error) throw new MailError(503, 'Email contacts are temporarily unavailable.');
    return res.json({ contacts: data || [] });
  }));
  router.get('/tickets/:id/history', asyncHandler(async (req, res) => {
    const staff = res.locals.mailStaff;
    if (staff.role !== 'partner_admin' && staff.permissions?.length && !staff.permissions.includes('support.read')) throw new MailError(403, 'Support read access is required.');
    if (!isUuid(req.params.id)) throw new MailError(400, 'Invalid ticket.');
    const offset = Number(req.query.offset ?? 0);
    if (!Number.isSafeInteger(offset) || offset < 0 || offset > 100000) throw new MailError(400, 'Invalid email history page.');
    const assignee = canManageSupportTickets(staff.role) ? null : staff.identity.user.id;
    let ticket = staff.serviceSupabase.from('contact_requests').select('id').eq('id', req.params.id);
    if (assignee) ticket = ticket.eq('assigned_to', assignee);
    const found = await ticket.maybeSingle();
    if (found.error) throw new MailError(503, 'Unable to verify email ticket.');
    if (!found.data) throw new MailError(404, 'Support request not found.');

    const { data, error } = await staff.serviceSupabase.rpc('ticket_email_conversation', {
      p_ticket: req.params.id, p_assignee: assignee, p_offset: offset,
    });
    if (error) throw new MailError(503, 'Email history is temporarily unavailable.');
    return res.json({ communications: (data || []).slice(0, 20), hasMore: (data || []).length > 20 });
  }));
  router.post('/tickets/sync', asyncHandler(async(req,res)=>{
    const staff=res.locals.mailStaff;if(staff.role!=='partner_admin'&&staff.permissions?.length&&!staff.permissions.includes('support.write'))return res.status(403).json({error:'Support write access is required to sync email tickets.'});
    if(!requireExactObject(req.body,['start']))return res.status(400).json({error:'Invalid sync fields.'});
    const start=Number(req.body.start||1);if(!Number.isSafeInteger(start)||start<1||start>100000)return res.status(400).json({error:'Invalid email page.'});
    try{return res.json(await syncOfficeEmailTickets(staff.serviceSupabase,res.locals.mailClient,String(res.locals.officeMailbox.accountId),start,mailbox));}catch(error){const requestId=getRequestId(req);console.warn(`[Communications] requestId=${requestId} ticket sync failed`);throw error;}}));
  router.get('/customers/:user/history', asyncHandler(async (req, res) => {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(req.params.user)) throw new MailError(400, 'Invalid customer.');
    const { data, error } = await res.locals.mailStaff.serviceSupabase.auth.admin.getUserById(req.params.user);
    if (error || !data?.user?.email) throw new MailError(404, 'Registered customer not found.');
    const email = String(data.user.email).toLowerCase();
    if (!/^[a-z0-9.!#$%&'*+\/=?^_`{|}~-]+@[a-z0-9.-]+$/i.test(email)) throw new MailError(400, 'This customer email cannot be searched in Microsoft 365.');
    const start = Number(req.query.start || 1);
    if (!Number.isSafeInteger(start) || start < 1 || start > 100000) throw new MailError(400, 'Invalid page.');
    const client = res.locals.mailClient as Microsoft365MailClient;
    const account = String(res.locals.officeMailbox.accountId);
    const query = new URLSearchParams({ searchKey: `sender:"${email}"::or:to:"${email}"::or:cc:"${email}"`, start: String(start), limit: '30', includeto: 'true', receivedTime: String(Date.now()) });
    const [messages, folders] = await Promise.all([client.json(`/accounts/${account}/messages/search?${query}`), client.json(`/accounts/${account}/folders`)]);
    if (!Array.isArray(messages) || !Array.isArray(folders)) throw new MailError(502, 'Microsoft 365 did not return valid customer email history.');
    const excluded = new Set(folders.filter(f => ['drafts', 'outbox', 'templates'].includes(String(f.folderType).toLowerCase())).map(f => String(f.folderId)));
    const addresses = (value: unknown) => (String(value || '').replace(/&lt;/gi, '<').replace(/&gt;/gi, '>').match(/[a-z0-9.!#$%&'*+\/=?^_`{|}~-]+@[a-z0-9.-]+/gi) || []).map(address => address.toLowerCase());
    const history = new Map<string, unknown>();
    for (const message of messages) {
      if (excluded.has(String(message.folderId))) continue;
      const from = addresses(message.fromAddress);
      const recipients = addresses([message.toAddress, message.ccAddress, message.bccAddress].filter(Boolean).join(','));
      const inbound = from.includes(email);
      if (!inbound && !(from.includes(mailbox) && recipients.includes(email))) continue;
      await logCustomerOfficeEmail(res.locals.mailStaff.serviceSupabase,{id:data.user.id,email},account,message,inbound);
      const id = String(message.messageId);
      const date = new Date(Number(message.receivedTime || message.receivedtime || message.sentDateInGMT));
      history.set(id, { id: `microsoft365-${id}`, messageId: id, folderId: String(message.folderId), accountId: account, direction: inbound ? 'inbound' : 'outbound', channel: 'email', status: inbound ? 'logged' : 'sent', address: email, subject: String(message.subject || ''), receivedAt: String(date.getTime() || Date.now()) });
    }
    return res.json({ communications: [...history.values()], hasMore: messages.length === 30, storage: 'microsoft365' });
  }));
  router.get('/accounts/:account/folders', asyncHandler(async (req, res) => {
    const folders = await (res.locals.mailClient as Microsoft365MailClient).json(`/accounts/${mailId(req.params.account)}/folders`);
    if (!Array.isArray(folders)) throw new MailError(502, 'Microsoft 365 did not return a valid folder list. Try refreshing or open Microsoft 365 Mail.');
    return res.json({ folders: folders.map(f => ({ folderId: String(f.folderId), name: f.folderName, type: String(f.folderType || ''), path: f.path, unreadCount: Math.max(0, Math.floor(Number(f.unreadCount || 0))) })) });
  }));
  router.get('/accounts/:account/messages', asyncHandler(async (req, res) => {
    const start = Number(req.query.start || 1);
    if (!Number.isSafeInteger(start) || start < 1 || start > 100000) throw new MailError(400, 'Invalid page.');
    const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
    if (search.length > 300) throw new MailError(400, 'Keep the search under 300 characters.');
    const query = new URLSearchParams({ start: String(start), limit: '30', includeto: 'true' });
    if (search) { query.set('searchKey', search); query.set('receivedTime', String(Date.now())); }
    else { query.set('folderId', mailId(req.query.folder)); query.set('includesent', 'true'); query.set('includearchive', 'true'); query.set('status', 'all'); query.set('sortBy', 'date'); query.set('sortOrder', 'desc'); }
    const client = res.locals.mailClient as Microsoft365MailClient;
    const accountPath = `/accounts/${mailId(req.params.account)}`;
    if (!search && req.query.inbox === 'true') {
      const rawFolders = await client.json(`${accountPath}/folders`);
      if (!Array.isArray(rawFolders)) throw new MailError(502, 'Microsoft 365 did not return a valid folder list.');
      const combined = combinedInboxFolders(rawFolders.map(f => ({folderId: String(f.folderId), name: String(f.folderName || ''), type: String(f.folderType || ''), path: f.path})));
      if (!combined.length) throw new MailError(404, 'Inbox is no longer available. Reload Communications.');
      const ids = new Set(combined.map(f => f.folderId));
      if (combined.some(f => !f.name || /["\r\n\\]/.test(f.name))) throw new MailError(502, 'Microsoft 365 returned a folder name that cannot be searched safely.');
      const mergedQuery = new URLSearchParams({start: String(start), limit: '30', includeto: 'true', receivedTime: String(Date.now()), searchKey: combined.map(f => `in:"${f.name}"`).join('::or:')});
      const results = await client.json(`${accountPath}/messages/search?${mergedQuery}`);
      if (!Array.isArray(results)) throw new MailError(502, 'Microsoft 365 did not return a valid message list.');
      const unique = new Map<string, any>();
      for (const message of results) if (ids.has(String(message.folderId))) unique.set(String(message.messageId), message);
      return res.json({ ...mailMessagePage([...unique.values()], results.length === 30), source: 'combined-inbox' });
    }
    let messages = await client.json(`${accountPath}/messages/${search ? 'search' : 'view'}?${query}`);
    if (!Array.isArray(messages)) throw new MailError(502, 'Microsoft 365 did not return a valid message list. Try refreshing or open Microsoft 365 Mail.');
    let source = search ? 'search' : 'folder';
    if (!search && messages.length === 0) {
      const basic = new URLSearchParams({ folderId: mailId(req.query.folder), start: String(start), limit: '30', includeto: 'true' });
      messages = await client.json(`${accountPath}/messages/view?${basic}`);
      if (!Array.isArray(messages)) throw new MailError(502, 'Microsoft 365 did not return a valid message list. Try refreshing or open Microsoft 365 Mail.');
      source = 'basic-folder';
      if (messages.length === 0) {
        const folders = await client.json(`${accountPath}/folders`);
        if (!Array.isArray(folders)) throw new MailError(502, 'Microsoft 365 did not return a valid folder list.');
        const folder = folders.find(f => String(f.folderId) === req.query.folder);
        if (!folder) throw new MailError(404, 'This folder is no longer available. Reload Communications.');
        const name = String(folder.folderName || '');
        if (name && !/["\r\n\\]/.test(name)) {
          const fallbackQuery = new URLSearchParams({ searchKey: `in:"${name}"`, receivedTime: String(Date.now()), start: String(start), limit: '30', includeto: 'true' });
          const results = await client.json(`${accountPath}/messages/search?${fallbackQuery}`);
          if (!Array.isArray(results)) throw new MailError(502, 'Microsoft 365 did not return a valid message list.');
          messages = results.filter(m => String(m.folderId) === req.query.folder);
          source = 'folder-search';
          return res.json({ ...mailMessagePage(messages, results.length === 30), source });
        }
      }
    }
    return res.json({ ...mailMessagePage(messages, messages.length === 30), source });
  }));
  const messagePath = (req: express.Request) => `/accounts/${encodeURIComponent(mailId(req.params.account))}/folders/${encodeURIComponent(mailId(req.params.folder))}/messages/${encodeURIComponent(mailId(req.params.message))}`;
  router.get('/accounts/:account/folders/:folder/messages/:message', asyncHandler(async (req, res) => {
    const client = res.locals.mailClient as Microsoft365MailClient;
    const [content, info] = await Promise.all([client.json(`${messagePath(req)}/content?includeBlockContent=true`), client.json(`${messagePath(req)}/attachmentinfo?includeInline=true`)]);
    const images: Record<string, string> = {};
    await Promise.all((info?.inline || []).slice(0, 10).map(async (image: any) => {
      if (typeof image.cid !== 'string' || image.cid.length > 1000 || Number(image.attachmentSize) > 3 * 1024 * 1024) return;
      try {
        const query = new URLSearchParams({ contentId: image.cid, fileName: String(image.attachmentName || '') });
        const response = await client.response(`${messagePath(req)}/inline?${query}`);
        const bytes = await boundedResponse(response, 3 * 1024 * 1024);
        const mime = bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) ? 'image/png' : bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255 ? 'image/jpeg' : ['GIF87a', 'GIF89a'].includes(bytes.subarray(0, 6).toString()) ? 'image/gif' : bytes.subarray(0, 4).toString() === 'RIFF' && bytes.subarray(8, 12).toString() === 'WEBP' ? 'image/webp' : null;
        if (mime) images[image.cid] = `data:${mime};base64,${bytes.toString('base64')}`;
      } catch { /* A missing image must not prevent reading the email. */ }
    }));
    return res.json({ content: content?.content || '', images, attachments: (info?.attachments || []).map((a: { attachmentId: string; attachmentName: string; attachmentSize: number }) => ({ id: String(a.attachmentId), name: a.attachmentName, size: a.attachmentSize })) });
  }));
  router.get('/accounts/:account/folders/:folder/messages/:message/attachments/:attachment', asyncHandler(async (req, res) => {
    const response = await (res.locals.mailClient as Microsoft365MailClient).response(`${messagePath(req)}/attachments/${encodeURIComponent(mailId(req.params.attachment))}`);
    const bytes = await boundedResponse(response, 20 * 1024 * 1024);
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Content-Disposition', 'attachment; filename="mail-attachment"');
    return res.send(bytes);
  }));
  router.post('/accounts/:account/attachments', express.raw({ type: 'application/octet-stream', limit: '3mb' }), asyncHandler(async (req, res) => {
    const account = mailId(req.params.account);
    const name = typeof req.query.name === 'string' ? req.query.name : '';
    if (!name || name.length > 180 || /[\x00-\x1f/\\]/.test(name) || !Buffer.isBuffer(req.body) || !req.body.length || req.body.length > 3 * 1024 * 1024) throw new MailError(400, 'Choose an attachment up to 3 MB.');
    const data = await (res.locals.mailClient as Microsoft365MailClient).json(`/accounts/${account}/messages/attachments?${new URLSearchParams({ fileName: name, isInline: 'false' })}`, { method: 'POST', body: Buffer.from(req.body), headers: { 'Content-Type': 'application/octet-stream' } });
    const result = Array.isArray(data) ? data[0] : data;
    if (!result?.storeName || !result?.attachmentPath || !result?.attachmentName) throw new MailError(502, 'Microsoft 365 did not confirm the attachment upload.');
    const proof: AttachmentProof = { owner: res.locals.mailOwner, account, expires: Date.now() + 60 * 60 * 1000, attachment: { storeName: result.storeName, attachmentName: result.attachmentName, attachmentPath: result.attachmentPath } };
    return res.json({ attachment: { name, proof: sealMail(proof, res.locals.mailConfig.key, 'attachment') } });
  }));
  router.post('/accounts/:account/send', asyncHandler(async (req, res) => {
    const staff = res.locals.mailStaff;
    if (staff.role !== 'partner_admin' && staff.permissions?.length && !staff.permissions.includes('support.write')) throw new MailError(403, 'Support write access is required to send customer email.');
    if (!requireExactObject(req.body, ['to', 'cc', 'bcc', 'subject', 'content', 'contentFormat', 'replyTo', 'attachments', 'draft', 'ticketId', 'template'])) throw new MailError(400, 'Invalid email fields.');
    const account = mailId(req.params.account);
    const { subject, content, replyTo, attachments = [], draft = false } = req.body;
    const format = req.body.contentFormat || 'text';
    if (!['text', 'html'].includes(format)) throw new MailError(400, 'Invalid email format.');
    if (typeof subject !== 'string' || !subject.trim() || subject.length > 300 || /[\r\n]/.test(subject) || typeof content !== 'string' || !content.trim() || content.length > 50000 || typeof draft !== 'boolean') throw new MailError(400, 'Invalid email content.');
    if (!draft && /\{\{[^{}]+\}\}/.test(`${subject}\n${content}`)) throw new MailError(400, 'Complete all template placeholders before sending.');
    const client = res.locals.mailClient as Microsoft365MailClient;
    const signature = normalizeCrmEmailSignature(res.locals.mailStaff.identity.user.user_metadata?.crm_email_signature);
    if (!signature) throw new MailError(409, 'Set up your CRM email signature before sending email.');
    if (format === 'html' && !sanitizeEmailBody(content).replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ').trim()) throw new MailError(400, 'Enter an email message.');
    const payload: any = { fromAddress: mailbox, toAddress: mailRecipients(req.body.to, true), ccAddress: mailRecipients(req.body.cc || ''), bccAddress: mailRecipients(req.body.bcc || ''), subject, content: renderCrmEmailHtml(content, signature, format), mailFormat: 'html' };
    let ticket: any = null;
    if (req.body.ticketId) {
      if (!isUuid(req.body.ticketId)) throw new MailError(400, 'Invalid ticket.');
      let query = staff.serviceSupabase.from('contact_requests').select('*').eq('id', req.body.ticketId);
      if (!canManageSupportTickets(staff.role)) query = query.eq('assigned_to', staff.identity.user.id);
      const found = await query.maybeSingle();
      if (found.error) throw new MailError(503, 'Unable to verify email ticket.');
      ticket = found.data;
      if (!ticket) throw new MailError(404, 'Support request not found.');
      if (ticket.email_account_id !== account || ticket.email_message_id !== replyTo || ticket.email.toLowerCase() !== payload.toAddress.toLowerCase() || payload.ccAddress || payload.bccAddress) throw new MailError(400, 'Reply using the email address and message linked to this ticket.');
    }
    if (!Array.isArray(attachments)) throw new MailError(400, 'Invalid attachments.');
    payload.attachments = attachments.map((proof: unknown) => {
      if (typeof proof !== 'string') throw new MailError(400, 'Invalid attachment.');
      const data = openMail<AttachmentProof>(proof, res.locals.mailConfig.key, 'attachment');
      if (!data || data.owner !== res.locals.mailOwner || data.account !== account || data.expires < Date.now()) throw new MailError(400, 'This attachment has expired or belongs to another mailbox.');
      return data.attachment;
    });
    if (!payload.attachments.length) delete payload.attachments;
    const approvedTemplate = format === 'html' && matchesApprovedEmailTemplate(subject, content, req.body.template, ticket ? ticketEmailSubject(ticket.subject) : undefined);
    const brandReviewEnabled = await isEmailBrandReviewEnabled(staff.serviceSupabase);
    if (!draft && !approvedTemplate && brandReviewEnabled) {
      let review;
      try { review = await (dependencies.reviewEmail || reviewCustomerEmail)(subject, payload.content); }
      catch (error) {
        const detail = error instanceof EmailBrandReviewUnavailable ? error.message : 'Review failed';
        console.warn(`[Email Brand Review] requestId=${getRequestId(req)} ${detail}`);
        throw new MailError(503, 'The Q Intelligence brand check is unavailable. Your email has not been sent. Please try again.');
      }
      if (!review.compliant) return res.status(422).json({ error: 'This does not comply with Q Intelligence brand guidelines. Please reword.', code: 'EMAIL_BRAND_NONCOMPLIANT', feedback: review.feedback, suggestions: review.suggestions });
    }
    if (draft) payload.mode = 'draft';
    if (replyTo) payload.action = 'reply';
    const sent = await client.json(`/accounts/${encodeURIComponent(account)}/messages${replyTo ? `/${encodeURIComponent(mailId(replyTo))}` : ''}`, jsonBody(payload));
    // Provider acceptance must never be reported as a send failure if CRM logging fails.
    let warning: string | undefined;
    if (!draft && ticket) {
      try {
      const logged = await staff.serviceSupabase.from('crm_communications').insert({ user_id: ticket.user_id, email_contact_id: ticket.email_contact_id, contact_request_id: ticket.id, direction: 'outbound', channel: 'email', status: 'sent', sender_email: mailbox, recipient_email: payload.toAddress, subject: subject.slice(0,160), body: 'Email reply sent through Microsoft 365. Content remains in the mailbox.', actor_id: staff.identity.user.id, external_source: 'microsoft365_office', external_id: sent?.messageId ? `${account}:${sent.messageId}` : null, metadata: { accountId: account, messageId: sent?.messageId, folderId: sent?.folderId, brandChecked: brandReviewEnabled && !approvedTemplate, approvedTemplate } });
      const updated = await staff.serviceSupabase.from('contact_requests').update({ status: 'waiting_for_user', updated_at: new Date().toISOString() }).eq('id', ticket.id);
      if (logged.error || updated.error) warning = 'Email sent. CRM history could not be fully updated; refresh email sync. Do not resend.';
      } catch { warning = 'Email sent. CRM history could not be fully updated; refresh email sync. Do not resend.'; }
    }
    return res.json({ success: true, draft, warning });
  }));
  router.patch('/accounts/:account/messages', asyncHandler(async (req, res) => {
    if (!requireExactObject(req.body, ['action', 'folderId', 'messageIds']) || !['read', 'unread', 'archive', 'move'].includes(req.body.action)) throw new MailError(400, 'Choose a valid email action.');
    if (!Array.isArray(req.body.messageIds) || !req.body.messageIds.length || req.body.messageIds.length > 30) throw new MailError(400, 'Select between 1 and 30 emails.');
    const messageIds = [...new Set(req.body.messageIds.map((id: unknown) => mailId(id)))];
    const mode = { read: 'markAsRead', unread: 'markAsUnread', archive: 'archiveMails', move: 'moveMessage' }[req.body.action as string];
    const payload = { mode, messageId: messageIds, ...(req.body.action === 'move' ? { destfolderId: mailId(req.body.folderId) } : {}) };
    await (res.locals.mailClient as Microsoft365MailClient).json(`/accounts/${mailId(req.params.account)}/updatemessage`, { ...jsonBody(payload), method: 'PUT' });
    return res.json({ success: true, count: messageIds.length });
  }));
  router.patch('/accounts/:account/messages/:message', asyncHandler(async (req, res) => {
    if (!requireExactObject(req.body, ['action', 'folderId']) || !['read', 'unread', 'archive', 'move'].includes(req.body.action)) throw new MailError(400, 'Choose a valid email action.');
    const mode = { read: 'markAsRead', unread: 'markAsUnread', archive: 'archiveMails', move: 'moveMessage' }[req.body.action as string];
    const payload = { mode, messageId: [mailId(req.params.message)], ...(req.body.action === 'move' ? { destfolderId: mailId(req.body.folderId) } : {}) };
    await (res.locals.mailClient as Microsoft365MailClient).json(`/accounts/${mailId(req.params.account)}/updatemessage`, { ...jsonBody(payload), method: 'PUT' });
    return res.json({ success: true });
  }));
  router.use((err: unknown, req: express.Request, res: express.Response, _next: express.NextFunction) => {
    const requestId = getRequestId(req);
    const tooLarge = (err as any)?.type === 'entity.too.large';
    if (err instanceof MailError) console.warn(`[Communications] requestId=${requestId} status=${err.status}: ${err.message}`);
    else if (tooLarge) console.warn(`[Communications] requestId=${requestId} request body exceeded the limit`);
    else console.error(`[Communications] requestId=${requestId} ${err instanceof Error ? err.name : 'UnknownError'}`);
    const status = tooLarge ? 413 : err instanceof MailError ? err.status : 502;
    const error = tooLarge ? 'Choose an attachment up to 3 MB.' : err instanceof MailError ? err.message : 'Microsoft 365 is temporarily unavailable. If you were sending, check Sent in Microsoft 365.';
    return res.status(status).json({ error, requestId });
  });
  return router;
}
export const commsRouter = createCommsRouter({ authoriseStaff: requireStaff, config: mailConfig, fetcher: fetch });
