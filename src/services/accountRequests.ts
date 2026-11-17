import type { User } from '@supabase/supabase-js';
import { getSupabaseClient, getSupabaseEnvConfig } from './supabase';

type SessionClient = { auth: { getSession(): Promise<{ data: { session: { access_token: string; user: { id: string } } | null }; error?: unknown }> } };
type Options = {
  signal?: AbortSignal;
  client?: SessionClient | null;
  config?: { url: string; key: string; isConfigured: boolean };
  fetcher?: typeof fetch;
};

function abortable<T>(pending: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return pending;
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason);
    pending.then(value => { signal.removeEventListener('abort', abort); resolve(value); }, error => { signal.removeEventListener('abort', abort); reject(error); });
    if (signal.aborted) reject(signal.reason);
    else signal.addEventListener('abort', abort, { once: true });
  });
}

// Capture one account's token; never let an SDK read a later account's session
// when a queued request eventually executes. This does not replace server RLS.
export async function accountAuthHeaders(owner: string, options: Options = {}): Promise<Record<string, string>> {
  options.signal?.throwIfAborted();
  if (!/^[a-zA-Z0-9-]{1,128}$/.test(owner)) throw new Error('Invalid account.');
  const client = options.client === undefined ? getSupabaseClient() : options.client;
  if (!client) throw new Error('Secure account access is temporarily unavailable.');
  const { data, error } = await abortable(client.auth.getSession(), options.signal);
  options.signal?.throwIfAborted();
  if (error || !data.session?.access_token || data.session.user.id !== owner) throw new Error('Account changed. Please sign in to this account again.');
  return { 'Content-Type': 'application/json', Authorization: `Bearer ${data.session.access_token}` };
}

function projectOrigin(config: NonNullable<Options['config']>): string {
  if (!config.isConfigured || !config.key) throw new Error('Secure account access is temporarily unavailable.');
  const url = new URL(config.url);
  if (url.protocol !== 'https:' || !/^[a-z0-9-]+\.supabase\.co$/.test(url.hostname) || url.port || url.username || url.password || url.pathname !== '/' || url.search || url.hash) throw new Error('Secure account configuration is invalid.');
  return url.origin;
}

async function request(owner: string, path: string, body: string, method: string, options: Options, prefer?: string): Promise<unknown> {
  const config = options.config ?? getSupabaseEnvConfig();
  const origin = projectOrigin(config);
  const controller = new AbortController();
  const cancel = () => controller.abort(options.signal?.reason);
  options.signal?.throwIfAborted();
  options.signal?.addEventListener('abort', cancel, { once: true });
  const timeout = setTimeout(() => controller.abort(new DOMException('Account request timed out.', 'TimeoutError')), 20_000);
  try {
    const headers = await accountAuthHeaders(owner, { ...options, signal: controller.signal });
    controller.signal.throwIfAborted();
    const response = await (options.fetcher ?? fetch)(`${origin}${path}`, {
      method, body, headers: { ...headers, apikey: config.key, ...(prefer ? { Prefer: prefer } : {}) },
      signal: controller.signal, credentials: 'omit', redirect: 'error', cache: 'no-store'
    });
    const value: unknown = response.status === 204 ? null : await response.json().catch(() => null);
    controller.signal.throwIfAborted();
    if (!response.ok) {
      // Provider/proxy errors can echo submitted content. Do not surface raw
      // response text, credentials or private profile fields in UI/telemetry.
      const code = (value as { error_code?: string; code?: string } | null)?.error_code ?? (value as { code?: string } | null)?.code;
      if (response.status === 401 || code === 'reauthentication_needed' || code === 'session_not_found') throw new Error('Please sign in again before updating this account.');
      if (code === 'weak_password') throw new Error('Use a stronger password and try again.');
      if (response.status === 429) throw new Error('Too many attempts. Please wait before trying again.');
      throw new Error('Your account could not be updated. Please try again.');
    }
    return value;
  } finally {
    clearTimeout(timeout);
    options.signal?.removeEventListener('abort', cancel);
  }
}

// Auth REST contract: https://github.com/supabase/auth/blob/master/openapi.yaml
// No setSession/refreshSession here: a late response must not restore an old
// session or modify another account's SDK cache.
export async function updateAccountUser(owner: string, attributes: { data?: Record<string, unknown>; password?: string }, options: Options = {}): Promise<User> {
  const body = JSON.stringify(attributes);
  const user = await request(owner, '/auth/v1/user', body, 'PUT', options) as User | null;
  if (!user || user.id !== owner) throw new Error('The account response did not match this account.');
  return user;
}

export async function upsertAccountProfile(owner: string, row: Record<string, unknown>, options: Options = {}): Promise<void> {
  if (row.id !== owner) throw new Error('This profile belongs to another account.');
  const body = JSON.stringify(row);
  await request(owner, '/rest/v1/profiles?on_conflict=id', body, 'POST', options, 'resolution=merge-duplicates,return=minimal');
}
