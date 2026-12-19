import React from 'react';
import SupportInbox from './SupportInbox';
import SupportAnalytics from './SupportAnalytics';
import HelpArticleAdmin from './HelpArticleAdmin';
import FeedbackWorkspace from './FeedbackWorkspace';
import CustomerEmailComposer from './CustomerEmailComposer';
import CrmEmailContacts from './CrmEmailContacts';
import { useCrmEmailSync } from '../contexts/CrmEmailSyncContext';
export default function CommsPortal({ onSignOut, canBulkEdit, canDeleteTickets, canEscalate }: { onSignOut: () => Promise<void>; canBulkEdit: boolean; canDeleteTickets: boolean; canEscalate: boolean }) {
  const ticketing = useCrmEmailSync();
  const section = new URLSearchParams(window.location.search).get('section');
  const active = ['feedback','help','compose','contacts'].includes(section || '') ? section! : 'support';
  const [tab, setTab] = React.useState(active);
  const [composeVersion, setComposeVersion] = React.useState(0);
  return <main className="w-full min-w-0 text-slate-100">
    <header><h1 className="text-3xl font-bold">Communications</h1><p className="mt-2 text-sm text-slate-400">{ticketing?.ticketingEnabled === false ? 'Ticketing is disabled. The customer-service mailbox out-of-office or auto-responder should direct customers while support is unavailable.' : 'Every incoming CS email is tracked under tickets, including enquiries from people without a Q account.'}</p></header>
    <nav aria-label="Communications" className="my-6 flex flex-wrap gap-3">
      {([['support','Tickets'],['contacts','Email contacts'],['feedback','Feedback'],['help','Help']] as const).map(([id,label]) => <button type="button" key={id} onClick={() => setTab(id)} aria-pressed={tab === id} className="min-h-11 rounded-lg border border-slate-700 px-4 py-2">{label}</button>)}
      {canBulkEdit && <button type="button" onClick={() => setTab('analytics')} aria-pressed={tab === 'analytics'} className="min-h-11 rounded-lg border border-slate-700 px-4 py-2">Ticket analytics</button>}
      <a
        href="https://scotthwcouk.sharepoint.com/:l:/s/Q-AIIT/JAACvI8NRklNQIH0pnaP2i0uAXFl1GnezOKSRnj-ksGcuXI?nav=OTdmZTczZmEtMjUyMy00ZjMxLWJiZmMtODBkMmZjNDljMjdk"
        target="_blank"
        rel="noopener"
        className="inline-flex min-h-11 items-center rounded-lg border border-slate-700 px-4 py-2"
      >
        IT Incident Log<span className="sr-only"> (opens in a new tab)</span>
      </a>
      <button type="button" onClick={() => { setComposeVersion(version => version + 1); setTab('compose'); }} className="min-h-11 rounded-lg bg-violet-600 px-4 py-2">New email</button>
      <button type="button" onClick={() => void onSignOut()} className="min-h-11 px-4">Sign out</button>
    </nav>
    {tab === 'support' && <SupportInbox canBulkEdit={canBulkEdit} canDeleteTickets={canDeleteTickets} canEscalate={canEscalate} />}
    {tab === 'analytics' && canBulkEdit && <SupportAnalytics />}
    {tab === 'contacts' && <CrmEmailContacts />}
    {tab === 'feedback' && <FeedbackWorkspace />}
    {tab === 'help' && <HelpArticleAdmin />}
    {tab === 'compose' && <CustomerEmailComposer key={composeVersion} />}
  </main>;
}
