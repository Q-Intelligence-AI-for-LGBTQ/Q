import { getSupabaseClient } from './supabase';
export class CrmMailError extends Error {
  feedback: string[];
  suggestions: { original: string; replacement: string }[];
  constructor(data: any) { super(data.error || 'Email is temporarily unavailable.'); this.feedback = data.feedback || []; this.suggestions = data.suggestions || []; }
}
export async function crmMail(path: string, body?: unknown, signal?: AbortSignal) {
  const session = (await getSupabaseClient()?.auth.getSession())?.data.session;
  if (!session) throw Error('Sign in to use customer email.');
  const response = await fetch(`/api/comms${path}`, { method: body === undefined ? 'GET' : 'POST', headers: { Authorization: `Bearer ${session.access_token}`, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) }, body: body === undefined ? undefined : JSON.stringify(body), cache: 'no-store', signal });
  const data = await response.json();
  if (!response.ok) throw new CrmMailError(data);
  return data;
}
export async function uploadCrmMailAttachment(account: string, file: File) {
  const session = (await getSupabaseClient()?.auth.getSession())?.data.session;
  if (!session) throw Error('Sign in to attach a file.');
  const response = await fetch(`/api/comms/accounts/${encodeURIComponent(account)}/attachments?${new URLSearchParams({ name: file.name })}`, { method: 'POST', headers: { Authorization: `Bearer ${session.access_token}`, 'Content-Type': 'application/octet-stream' }, body: await file.arrayBuffer() });
  const data = await response.json();
  if (!response.ok) throw new CrmMailError(data);
  return data.attachment as { name: string; proof: string };
}
