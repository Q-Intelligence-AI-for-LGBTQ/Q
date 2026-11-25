import React, { useEffect, useState } from 'react';
import { crmMail } from '../services/crmMail';

type Contact = {
  id: string;
  email: string;
  name?: string | null;
  first_email_at?: string;
  last_email_at: string;
};

type Communication = {
  id: string;
  direction: string;
  channel: string;
  status: string;
  subject: string | null;
  created_at: string;
  contact_request_id: string | null;
  metadata?: { messageId?: string };
};

const directory = '/crm?view=contacts';
const link = 'text-violet-300 underline underline-offset-4';
const panel = 'rounded-xl border border-slate-700 bg-slate-900/70 p-4';
const button = 'min-h-11 rounded-lg border border-slate-700 px-4 py-2 disabled:opacity-50';
const date = (value?: string) => value ? new Date(value).toLocaleString('en-GB') : '—';

export default function CrmContacts() {
  const id = new URLSearchParams(window.location.search).get('contact');
  return id ? <ContactRecord key={id} id={id} /> : <ContactDirectory />;
}

function ContactDirectory() {
  const [input, setInput] = useState('');
  const [search, setSearch] = useState('');
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [offset, setOffset] = useState(0);
  const [nextOffset, setNextOffset] = useState<number | null>(null);
  const [revision, setRevision] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError('');
    const params = new URLSearchParams({ search, offset: String(offset) });
    void crmMail('/support-contacts?' + params, undefined, controller.signal)
      .then(data => {
        if (controller.signal.aborted) return;
        setContacts(current => offset ? [...new Map([...current, ...data.contacts].map((contact: Contact) => [contact.id, contact])).values()] : data.contacts);
        setNextOffset(data.nextOffset);
      })
      .catch(failure => { if (!controller.signal.aborted) setError(failure.message); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [search, offset, revision]);

  return <div className="space-y-4">
    <form className="flex flex-wrap items-end gap-2" onSubmit={event => {
      event.preventDefault();
      setContacts([]);
      setNextOffset(null);
      setOffset(0);
      setSearch(input.trim());
      setRevision(value => value + 1);
    }}>
      <label className="w-full max-w-sm text-sm">Search by email
        <input type="search" maxLength={320} value={input} onChange={event => setInput(event.target.value)} className="mt-1 block min-h-11 w-full rounded-lg border border-slate-700 bg-slate-900 px-3" />
      </label>
      <button className={button}>Search</button>
    </form>
    {!!contacts.length && <div role="region" aria-label="Contacts directory" tabIndex={0} className="max-h-[65vh] overflow-auto rounded-xl border border-slate-700">
      <table className="w-full text-left text-sm">
        <thead className="sticky top-0 bg-slate-900"><tr>
          <th scope="col" className="px-4 py-3">Contact</th>
          <th scope="col" className="whitespace-nowrap px-4 py-3">Last email</th>
        </tr></thead>
        <tbody>{contacts.map(contact => <tr key={contact.id} className="border-t border-slate-700">
          <th scope="row" className="px-4 py-3 font-normal">
            {contact.name && <span className="block font-semibold">{contact.name}</span>}
            <a href={directory + '&contact=' + encodeURIComponent(contact.id)} className={link + ' break-all'}>{contact.email}</a>
          </th>
          <td className="px-4 py-3">{date(contact.last_email_at)}</td>
        </tr>)}</tbody>
      </table>
    </div>}
    {loading && <p role="status" className="text-sm text-slate-400">Loading contacts…</p>}
    {error && <p role="alert" className="text-sm text-rose-300">{error}</p>}
    {!loading && !error && !contacts.length && <p className="text-sm text-slate-400">{search ? 'No contacts match that email.' : 'Contacts appear as inbound emails are synced from Customer Service.'}</p>}
    {nextOffset !== null && !error && <button type="button" className={button} disabled={loading} onClick={() => setOffset(nextOffset)}>Load more contacts</button>}
    {error && <button type="button" className={button} onClick={() => setRevision(value => value + 1)}>Retry</button>}
  </div>;
}

function ContactRecord({ id }: { id: string }) {
  const [contact, setContact] = useState<Contact | null>(null);
  const [history, setHistory] = useState<Communication[]>([]);
  const [offset, setOffset] = useState(0);
  const [nextOffset, setNextOffset] = useState<number | null>(null);
  const [revision, setRevision] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError('');
    void crmMail('/support-contacts/' + encodeURIComponent(id) + '?offset=' + offset, undefined, controller.signal)
      .then(data => {
        if (controller.signal.aborted) return;
        setContact(data.contact);
        setHistory(current => offset ? [...new Map([...current, ...data.communications].map((item: Communication) => [item.id, item])).values()] : data.communications);
        setNextOffset(data.nextOffset);
      })
      .catch(failure => { if (!controller.signal.aborted) setError(failure.message); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [id, offset, revision]);

  return <div className="space-y-4">
    <a href={directory} className={link}>Back to Contacts</a>
    {contact && <>
      <section className={panel} aria-labelledby="contact-record-title">
        <h2 id="contact-record-title" className="text-xl font-semibold">Contact 360</h2>
        {contact.name && <p className="mt-2 font-semibold">{contact.name}</p>}
        <dl className="mt-3 grid gap-3 text-sm sm:grid-cols-3">
          <div><dt className="text-slate-400">Email</dt><dd className="break-all">{contact.email}</dd></div>
          <div><dt className="text-slate-400">First email received</dt><dd>{date(contact.first_email_at)}</dd></div>
          <div><dt className="text-slate-400">Last email</dt><dd>{date(contact.last_email_at)}</dd></div>
        </dl>
        <a className={link + ' mt-4 inline-block text-sm'} href={'/crm/comms?' + new URLSearchParams({ section: 'support', contact: id })}>View support tickets</a>
      </section>
      <section aria-labelledby="contact-history-title" className="space-y-3">
        <h2 id="contact-history-title" className="text-lg font-semibold">Communication history</h2>
        {!history.length && !loading && !error && <p className="text-sm text-slate-400">No communications have been synced for this contact yet.</p>}
        {!!history.length && <ol className="space-y-2">{history.map(item => <li key={item.id} className={panel}>
          <div className="flex flex-wrap justify-between gap-2 text-xs text-slate-400">
            <span className="capitalize">{item.direction} · {item.channel} · {item.status}</span>
            <time dateTime={item.created_at}>{date(item.created_at)}</time>
          </div>
          <p className="mt-2 text-sm font-medium">{item.subject || '(No subject)'}</p>
          {item.contact_request_id && <a className={link + ' mt-2 inline-block text-xs'} href={'/crm/comms?' + new URLSearchParams({ section: 'support', contact: id, request: item.contact_request_id })}>Open ticket</a>}
          {!item.contact_request_id && item.direction === 'inbound' && item.metadata?.messageId && <a className={link + ' mt-2 inline-block text-xs'} href={'/crm/comms?' + new URLSearchParams({ section: 'support', message: item.metadata.messageId })}>Open email ticket</a>}
          {!item.contact_request_id && item.direction === 'outbound' && <a className={link + ' mt-2 inline-block text-xs'} href="https://outlook.office.com/mail/" target="_blank" rel="noreferrer">Open Outlook</a>}
        </li>)}</ol>}
      </section>
    </>}
    {loading && <p role="status" className="text-sm text-slate-400">Loading communication history…</p>}
    {error && <p role="alert" className="text-sm text-rose-300">{error}</p>}
    {error && <button type="button" className={button} onClick={() => setRevision(value => value + 1)}>Retry</button>}
    {nextOffset !== null && !error && <button type="button" className={button} disabled={loading} onClick={() => setOffset(nextOffset)}>Load older communications</button>}
  </div>;
}
