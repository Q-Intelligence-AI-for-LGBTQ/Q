import React, { useEffect, useState } from 'react';

type Endpoint = { id: string; name: string; url: string; active: boolean };
type IssuedTokens = { endpoint: Endpoint; readToken: string; writeToken: string };
const apiPath = '/api/v1/admin/it-hub/webhook-endpoints';
const inputClass = 'min-h-11 w-full rounded-lg border border-white/15 bg-slate-950 px-3 text-sm text-slate-100';
const buttonClass = 'min-h-11 rounded-lg border border-white/15 px-3 text-sm font-semibold text-slate-100 hover:bg-white/10 disabled:opacity-50';

export default function SiteWebhookEndpoints({ request }: { request: (path: string, options?: RequestInit) => Promise<any> }) {
  const [endpoints, setEndpoints] = useState<Endpoint[]>([]);
  const [issued, setIssued] = useState<IssuedTokens | null>(null);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(true);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    request(apiPath).then(data => {
      if (!active) return;
      setEndpoints(data.endpoints);
      setReady(true);
    }).catch(reason => {
      if (active) setError(reason instanceof Error ? reason.message : 'Unable to load webhook endpoints.');
    }).finally(() => {
      if (active) setBusy(false);
    });
    return () => { active = false; };
  }, [request]);

  async function save(path: string, options: RequestInit) {
    setBusy(true);
    setError('');
    try {
      const result = await request(`${apiPath}${path}`, options);
      const endpoint: Endpoint = result.endpoint;
      setEndpoints(current => current.some(item => item.id === endpoint.id)
        ? current.map(item => item.id === endpoint.id ? endpoint : item)
        : [endpoint, ...current]);
      if (result.readToken && result.writeToken) setIssued(result);
      if (path === '') setName('');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Unable to save the webhook endpoint.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <article className="rounded-2xl border border-white/10 bg-white/5 p-5" aria-labelledby="webhook-endpoints-heading" aria-busy={busy}>
      <h2 id="webhook-endpoints-heading" className="font-semibold text-white">Webhook endpoints</h2>
      <p className="mt-1 text-xs leading-5 text-slate-400">Generate a Q-hosted URL for an integration. Use its write token to send events to IT Hub and its read token to fetch recent Q publication events.</p>
      {error && <p role="alert" className="mt-3 text-sm text-rose-300">{error}</p>}
      <form className="mt-4 flex flex-wrap items-end gap-2" onSubmit={event => {
        event.preventDefault();
        void save('', { method: 'POST', body: JSON.stringify({ name: name.trim() }) });
      }}>
        <label className="min-w-48 flex-1 text-xs text-slate-300">
          Integration name
          <input className={`mt-1 ${inputClass}`} value={name} onChange={event => setName(event.target.value)} required minLength={3} maxLength={100} />
        </label>
        <button type="submit" disabled={busy || !ready || name.trim().length < 3} className={buttonClass}>Generate webhook URL</button>
      </form>
      {issued && (
        <section className="mt-4 grid gap-3 rounded-xl border border-cyan-400/30 bg-slate-950/70 p-4" aria-label="New webhook tokens">
          <p role="status" className="text-sm text-cyan-100">Copy the tokens for {issued.endpoint.name} now. IT Hub shows them once.</p>
          {([['Read token (GET)', issued.readToken], ['Write token (POST)', issued.writeToken]] as const).map(([label, token]) => (
            <label key={label} className="text-xs text-slate-300">
              {label}
              <input className={`mt-1 font-mono ${inputClass}`} value={token} readOnly onFocus={event => event.currentTarget.select()} />
            </label>
          ))}
          <button type="button" className={`justify-self-start ${buttonClass}`} onClick={() => setIssued(null)}>Hide tokens</button>
        </section>
      )}
      {ready && endpoints.length === 0 && <p className="mt-3 text-sm text-slate-400">No webhook endpoints yet.</p>}
      <ul className="mt-4 divide-y divide-white/10">
        {endpoints.map(endpoint => (
          <li key={endpoint.id} className="py-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <strong className="text-sm text-slate-100">{endpoint.name}</strong>
              <span className={`text-xs ${endpoint.active ? 'text-emerald-300' : 'text-slate-400'}`}>{endpoint.active ? 'Active' : 'Disabled'}</span>
            </div>
            <label className="mt-2 block text-xs text-slate-400">
              Webhook URL
              <input className={`mt-1 font-mono ${inputClass}`} value={endpoint.url} readOnly onFocus={event => event.currentTarget.select()} />
            </label>
            <div className="mt-2 flex flex-wrap gap-2">
              <button type="button" disabled={busy} className={buttonClass} onClick={() => void save(`/${endpoint.id}`, { method: 'PATCH', body: JSON.stringify({ active: !endpoint.active }) })}>{endpoint.active ? 'Disable' : 'Enable'}</button>
              <button type="button" disabled={busy} className={buttonClass} onClick={() => void save(`/${endpoint.id}/rotate`, { method: 'POST' })}>Replace both tokens</button>
            </div>
          </li>
        ))}
      </ul>
      <p className="mt-2 text-xs text-slate-400">Received events appear under Recent IT Hub events.</p>
    </article>
  );
}
