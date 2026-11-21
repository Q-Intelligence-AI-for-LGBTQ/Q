import { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, Clock3, RotateCcw, ShieldCheck } from 'lucide-react';

type Scenario = {
  title: string;
  service: string;
  report: string;
  evidence: { label: string; content: string }[];
  task: string;
  answer: string;
  checks: string[];
};

const scenarios: Scenario[] = [
  {
    title: 'Website outage', service: 'Vercel · deployment and DNS',
    report: '09:12 UTC — Users report HTTP 500 errors on the platform site.',
    evidence: [
      { label: 'Production deployment', content: '09:04 UTC · dpl_8c31 · Error. Previous deployment dpl_7ab0 was Ready yesterday at 16:40 UTC.' },
      { label: 'Build log', content: '09:05:15 Error: Missing required environment variable: PUBLIC_API_BASE_URL. Build failed: function configuration validation failed.' },
      { label: 'Environment inventory', content: 'Production: variable absent. Preview and Development: variable present. Values are redacted.' },
      { label: 'DNS check', content: 'www.example.invalid resolves to the expected Vercel target; no recent DNS change recorded.' },
    ],
    task: 'Identify whether the evidence points to DNS or production configuration. Record the safe correction, deployment step, approval boundary, and recovery checks.',
    answer: 'The Production deployment is missing PUBLIC_API_BASE_URL. DNS currently resolves to the expected target, so the evidence does not support DNS as the cause. Confirm the correct value with the service owner, restore it only in the approved environment, redeploy, and verify deployment status, HTTP responses, and runtime errors.',
    checks: ['Confirm project and Production environment', 'Check the expected value with its owner; do not guess or copy a secret', 'Restore the missing Production setting with authorized approval', 'Redeploy and verify healthy routes and runtime logs'],
  },
  {
    title: 'M365 admin lockout', service: 'Microsoft Entra · sign-in logs',
    report: '10:02 UTC — A team lead cannot access Microsoft 365 Admin.',
    evidence: [
      { label: 'Sign-in log', content: '09:48 and 09:50 — invalid password. 09:51 — blocked by smart lockout policy. 09:54 — Exchange Online sign-in blocked because account is locked.' },
      { label: 'Identity status', content: 'Account enabled; smart lockout state active. No successful sign-in after 09:47.' },
      { label: 'MFA methods', content: 'Authenticator app registered. This does not confirm that a new MFA challenge has succeeded.' },
      { label: 'Scope', content: 'No risky-sign-in evidence is included in this excerpt. Compromise is neither confirmed nor ruled out.' },
    ],
    task: 'Describe the identity checks and authorized recovery sequence. Distinguish password reset, session/token revocation, and successful MFA verification.',
    answer: 'Repeated invalid-password attempts led to smart lockout. Verify the requester out of band and confirm the tenant/account. An authorized admin follows policy to unlock or reset credentials, and revokes sessions when policy or risk warrants it. Confirm the registered MFA method works with a fresh sign-in; investigate further if risk signals appear.',
    checks: ['Verify requester using the approved out-of-band process', 'Review sign-in and risk evidence for suspicious activity', 'Have an authorized admin perform reset/unlock and session revocation as policy requires', 'Confirm a fresh sign-in and required MFA challenge succeed'],
  },
  {
    title: 'Welcome email delivery', service: 'Exchange · message trace and DNS',
    report: '11:20 UTC — Customers report missing welcome emails.',
    evidence: [
      { label: 'Message trace', content: 'MSG-441 and MSG-447: Quarantined by policy OutboundAuthCheck. A test from a different sender domain was Delivered.' },
      { label: 'Sender authentication', content: 'SPF: pass. DKIM selector s1: TXT record not found (NXDOMAIN). DMARC policy: quarantine; alignment depends on DKIM or SPF.' },
      { label: 'Quarantine', content: 'Both customer messages remain quarantined. Release is available to an authorized Exchange administrator.' },
      { label: 'Domain', content: 'Fictional sender domain: mail.northstar.example.invalid. Exact DKIM target must be confirmed with the mail provider.' },
    ],
    task: 'Record the likely cause and a safe DNS, controlled test, and quarantine-release plan. State what must be verified before release.',
    answer: 'The message trace confirms quarantine; the sender domain is missing the DKIM selector TXT record and DMARC is set to quarantine. Confirm the exact selector and target with the mail provider, publish it at the authoritative DNS host, verify resolution and authentication, then send a controlled test. Release only validated messages through the authorized process.',
    checks: ['Confirm quarantined message and sender legitimacy', 'Get exact DKIM selector/target from the mail provider', 'Publish TXT record and confirm DNS resolution and DKIM/DMARC results', 'Send a controlled test; release only validated held messages with authorization'],
  },
  {
    title: 'Frontend authentication block', service: 'Supabase · Auth and environment sync',
    report: '13:06 UTC — The site loads, but users receive authorization errors during sign-in.',
    evidence: [
      { label: 'Auth logs', content: '12:58 token_refresh: 401, JWT expired and refresh rejected. 13:01 get_user: 401, malformed bearer value. 13:03 sign_in: 200.' },
      { label: 'Production configuration', content: 'SUPABASE_URL points to project newref. SUPABASE_ANON_KEY belongs to the previous project. Values are redacted.' },
      { label: 'Preview configuration', content: 'URL and public anon/publishable key both correspond to newref.' },
      { label: 'Request sample', content: 'Authorization: Bearer Bearer <redacted> — duplicated bearer prefix.' },
    ],
    task: 'Separate the stale session from the project/key and header mismatches. Describe safe configuration sync, redeployment, and recovery verification.',
    answer: 'There are multiple symptoms: an expired session, a Production URL/key pair from different projects, and a duplicated Bearer prefix. Correct the matching public client configuration in the approved non-production environment and fix header construction. Never put a service-role/secret key in frontend configuration. Redeploy and verify a fresh sign-in, refresh, and authenticated request.',
    checks: ['Confirm the selected Supabase project and Vercel environment', 'Compare project references without copying key values into notes', 'Synchronize the matching public client key and URL; fix the duplicate bearer prefix', 'Redeploy, obtain a fresh session, and verify authenticated requests and Auth logs'],
  },
];

export function ITIncidentSimulation() {
  const [activeIndex, setActiveIndex] = useState(0);
  const [notes, setNotes] = useState<Record<number, string>>({});
  const [checked, setChecked] = useState<Record<number, number[]>>({});
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [seconds, setSeconds] = useState(30 * 60);
  const [showFacilitator, setShowFacilitator] = useState(false);
  const scenario = scenarios[activeIndex];
  const doneCount = scenarios.filter((_, index) => (checked[index]?.length ?? 0) === scenarios[index].checks.length).length;

  useEffect(() => {
    if (startedAt === null) return;
    const tick = () => setSeconds(Math.max(0, 30 * 60 - Math.floor((Date.now() - startedAt) / 1000)));
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [startedAt]);

  const startOrReset = () => {
    setStartedAt(Date.now());
    setSeconds(30 * 60);
    setActiveIndex(0);
    setNotes({});
    setChecked({});
    setShowFacilitator(false);
  };

  const toggleCheck = (itemIndex: number) => {
    setChecked(current => {
      const selected = current[activeIndex] ?? [];
      const next = selected.includes(itemIndex) ? selected.filter(index => index !== itemIndex) : [...selected, itemIndex];
      return { ...current, [activeIndex]: next };
    });
  };

  const formattedTime = `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;

  return <div className="mx-auto max-w-6xl space-y-5">
    <section className="rounded-2xl border border-amber-200 bg-amber-50 p-4" role="note">
      <div className="flex gap-3"><AlertTriangle size={20} className="mt-0.5 shrink-0 text-amber-700"/><div><h2 className="font-bold text-amber-950">Simulation only · no live systems are connected</h2><p className="mt-1 text-sm leading-6 text-amber-900">All incidents and evidence are fictional. The controls below only track practice in this browser. Do not enter real credentials, customer information, or key values.</p></div></div>
    </section>

    <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4">
      <div><p className="text-xs font-bold uppercase tracking-wider text-indigo-600">End-of-training practical</p><h2 className="mt-1 text-xl font-bold">Four incidents · 30 minutes</h2><p className="mt-1 text-sm text-slate-600">Completed action checklists: {doneCount} of 4</p></div>
      <div className="flex flex-wrap items-center gap-3"><span className="inline-flex items-center gap-2 rounded-xl bg-slate-100 px-3 py-2 font-mono text-lg font-bold tabular-nums" aria-live="off"><Clock3 size={18}/>{formattedTime}</span><button onClick={startOrReset} className="inline-flex min-h-10 items-center gap-2 rounded-xl bg-indigo-600 px-4 text-sm font-semibold text-white hover:bg-indigo-700"><RotateCcw size={16}/>{startedAt === null ? 'Start 30-minute exam' : 'Restart exam'}</button></div>
    </div>

    <div className="grid gap-5 lg:grid-cols-[250px_minmax(0,1fr)]">
      <nav aria-label="Incident scenarios" className="space-y-2">
        {scenarios.map((item, index) => <button key={item.title} onClick={() => setActiveIndex(index)} aria-current={activeIndex === index ? 'step' : undefined} className={`flex min-h-16 w-full items-center gap-3 rounded-xl border p-3 text-left ${activeIndex === index ? 'border-indigo-300 bg-indigo-50 text-indigo-900' : 'border-slate-200 bg-white text-slate-700 hover:border-indigo-200'}`}><span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-white text-sm font-bold">{(checked[index]?.length ?? 0) === item.checks.length ? <CheckCircle2 size={17} className="text-emerald-600"/> : index + 1}</span><span><span className="block text-sm font-bold">{item.title}</span><span className="block text-xs text-slate-500">{item.service}</span></span></button>)}
      </nav>

      <section className="min-w-0 rounded-2xl border border-slate-200 bg-white p-5 sm:p-7" aria-labelledby="simulation-scenario-title">
        <p className="text-xs font-bold uppercase tracking-wider text-indigo-600">Scenario {activeIndex + 1} of 4 · {scenario.service}</p>
        <h3 id="simulation-scenario-title" className="mt-2 text-2xl font-bold">{scenario.title}</h3>
        <p className="mt-3 rounded-xl bg-slate-50 p-4 text-sm leading-6 text-slate-700">{scenario.report}</p>
        <h4 className="mb-2 mt-6 font-bold">Simulated dashboard evidence</h4>
        <div className="space-y-2">{scenario.evidence.map(item => <details key={item.label} className="rounded-xl border border-slate-200"><summary className="cursor-pointer px-4 py-3 text-sm font-semibold">{item.label}</summary><p className="border-t border-slate-100 px-4 py-3 text-sm leading-6 text-slate-600">{item.content}</p></details>)}</div>

        <div className="mt-6 rounded-xl border border-indigo-100 bg-indigo-50/50 p-4"><h4 className="font-bold">Your task</h4><p className="mt-1 text-sm leading-6 text-slate-700">{scenario.task}</p><div className="mt-4 space-y-2">{scenario.checks.map((check, index) => <label key={check} className="flex cursor-pointer items-start gap-3 rounded-lg bg-white p-3 text-sm leading-5 text-slate-700"><input type="checkbox" className="mt-0.5 h-4 w-4 accent-indigo-600" checked={(checked[activeIndex] ?? []).includes(index)} onChange={() => toggleCheck(index)}/><span>{check}</span></label>)}</div>
          <label htmlFor="incident-notes" className="mt-4 block text-sm font-bold">Root cause and incident note</label><textarea id="incident-notes" rows={5} maxLength={1200} value={notes[activeIndex] ?? ''} onChange={event => setNotes(current => ({ ...current, [activeIndex]: event.target.value }))} placeholder="Record the evidence, likely cause, safe next steps, approval needed, and recovery checks. Use fictional details only." className="mt-2 w-full rounded-xl border border-slate-300 bg-white p-3 text-sm leading-6 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-200"/><p className="mt-1 text-right text-xs text-slate-500">{(notes[activeIndex] ?? '').length} / 1200</p>
        </div>

        <div className="mt-5 flex flex-wrap items-center justify-between gap-3"><button onClick={() => setShowFacilitator(value => !value)} className="min-h-10 rounded-xl border border-slate-300 px-3 text-sm font-semibold text-slate-700 hover:bg-slate-50"><ShieldCheck size={15} className="mr-2 inline"/>{showFacilitator ? 'Hide facilitator key' : 'Facilitator: reveal answer'}</button><div className="flex gap-2"><button disabled={activeIndex === 0} onClick={() => setActiveIndex(index => index - 1)} className="min-h-10 rounded-xl border border-slate-300 px-3 text-sm font-semibold disabled:opacity-40">Previous</button><button disabled={activeIndex === scenarios.length - 1} onClick={() => setActiveIndex(index => index + 1)} className="min-h-10 rounded-xl bg-indigo-600 px-3 text-sm font-semibold text-white disabled:opacity-40">Next incident</button></div></div>
        {showFacilitator && <aside className="mt-4 rounded-xl border border-emerald-200 bg-emerald-50 p-4"><h4 className="font-bold text-emerald-950">Facilitator answer key</h4><p className="mt-2 text-sm leading-6 text-emerald-950">{scenario.answer}</p></aside>}
      </section>
    </div>
    <p className="flex items-start gap-2 text-xs leading-5 text-slate-500"><ShieldCheck size={15} className="mt-0.5 shrink-0"/>Practice notes and checklist progress are held in temporary page state only; they are not submitted to the CRM or any provider.</p>
  </div>;
}
