// Test-only entry point. No authentication, providers, analytics or live data.
import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { AccountVaultGate, useAccountVault } from '../../src/contexts/AccountVaultContext';
import type { AccountVault } from '../../src/services/accountVault';
import { getJournalEntries, saveJournalEntry } from '../../src/services/encryptedAppStorage';
import '../../src/index.css';
import { JournalView } from '../../src/components/JournalView';
import { LanguageProvider } from '../../src/contexts/LanguageContext';
import { BackupModal } from '../../src/components/BackupModel';
import { SecuritySettingsModal } from '../../src/components/SecuritySettingsModal';
const QAssistantView = React.lazy(() => import('../../src/components/QAssistantView').then(module => ({ default:module.QAssistantView })));
const GuidedProgrammes=React.lazy(()=>import('../../src/components/GuidedProgrammes').then(module=>({default:module.GuidedProgrammes})));
const PremiumWorkspace=React.lazy(()=>import('../../src/components/PremiumWorkspace'));
const ProfileView=React.lazy(()=>import('../../src/components/ProfileView').then(module=>({default:module.ProfileView})));
import { PremiumProvider } from '../../src/contexts/PremiumContext';
import { ThemeProvider } from '../../src/contexts/ThemeContext';
import { ContinuityProvider, ContinuitySettings } from '../../src/contexts/ContinuityContext';
import { useLaunchAvailability } from '../../src/hooks/useLaunchAvailability';
import { LaunchAvailabilityNotice } from '../../src/components/LaunchAvailabilityNotice';
import { AuthScreen } from '../../src/components/AuthScreen';
import { MobileToolsFixture } from './MobileToolsFixture';

declare global { interface Window { vaultFixtureHandles: AccountVault[] } }
window.vaultFixtureHandles = [];
function Workspace() {
  const { vault, lock } = useAccountVault();
  const key = `q_journal_entries_v1:${vault.owner}`;
  const [text, setText] = useState(() => getJournalEntries(vault.owner).find(entry => entry.id === 'browser-fixture')?.content || '');
  const [status, setStatus] = useState('');
  async function save() {
    setStatus('Saving');
    try { await saveJournalEntry({ id:'browser-fixture', date:'2026-11-15', time:'12:00', moodRating:3, moodTags:[], title:'Browser fixture', content:text, isPrivate:true, synced:false, updatedAt:new Date().toISOString() },vault.owner); setStatus('Saved'); }
    catch (error) { setStatus((error as Error).message); }
  }
  return <main className="p-6"><h1>Private workspace for {vault.owner}</h1>
    <label htmlFor="journal">Journal fixture</label>
    <textarea id="journal" value={text} onChange={event => setText(event.target.value)} />
    <button type="button" onClick={() => void save()}>Save journal</button>
    <button type="button" onClick={lock}>Lock private data</button>
    <p role="status">{status}</p>
  </main>;
}
function Harness() {
  const [owner, setOwner] = useState<string | null>('account-a');
  window.profileFixtureOwner = owner ?? undefined;
  const [crisis, setCrisis] = useState(false);
  const params = new URLSearchParams(location.search);
  if (params.has('mobile')) return <MobileToolsFixture />;
  if (params.has('auth')) return <LanguageProvider><AuthScreen onUserSignedIn={()=>{}} /></LanguageProvider>;
  if (params.has('availability')) return <AvailabilityFixture />;
  async function prepare(vault: AccountVault) {
    window.vaultFixtureHandles.push(vault);
    if (params.has('slow')) await new Promise(resolve => setTimeout(resolve, 1000));
    if (params.has('fail')) throw new Error('Fixture migration unavailable; source retained.');
    if (params.has('migrate')) await vault.copyPlaintext(localStorage);
    if (params.has('recovery')) await vault.migratePlaintextOnce(localStorage, [`q_journal_entries_v1:${vault.owner}`, `q_daily_mood_logs_v1:${vault.owner}`]);
    if (params.has('journal')) await vault.migratePlaintextOnce(localStorage, [`q_journal_entries_v1:${vault.owner}`, `q_daily_mood_logs_v1:${vault.owner}`]);
  }
  return <><header className="p-4"><button type="button" onClick={() => setOwner(value => value === 'account-a' ? 'account-b' : 'account-a')}>Switch account</button></header>
    {crisis && <aside>Crisis support remains available</aside>}
    {owner ? <AccountVaultGate owner={owner} prepare={prepare} onSignOut={() => setOwner(null)} onOpenCrisis={() => setCrisis(true)}>{params.has('profile') ? <LanguageProvider><ProfileFixture owner={owner}/></LanguageProvider> : params.has('premium') ? <ThemeProvider><LanguageProvider><PremiumProvider userId={owner} upgrade={()=>{}}><ContinuityProvider><PremiumFixture /></ContinuityProvider></PremiumProvider></LanguageProvider></ThemeProvider> : params.has('journal') || params.has('chat') ? <LanguageProvider><JournalWorkspace owner={owner} /></LanguageProvider> : <Workspace />}</AccountVaultGate> : <main><h1>Signed out</h1></main>}
  </>;
}
function AvailabilityFixture() {
  const state = useLaunchAvailability();
  if (!state.resolved) return <LaunchAvailabilityNotice error={state.error} retry={state.retry} />;
  return <main><h1>{state.enabled ? 'Fixture sign-in ready' : 'Fixture maintenance'}</h1><label>Unsent work<input /></label><button type="button" onClick={() => state.setEnabled(false)}>Set maintenance</button></main>;
}
function ProfileFixture({owner}:{owner:string}) {
  const {lock}=useAccountVault(); const noop=()=>{};
  return <main><button type="button" onClick={lock}>Lock private data</button><React.Suspense fallback={<p>Loading profile…</p>}><ProfileView currentUser={{id:owner,name:`Fixture ${owner}`,email:`${owner}@example.test`}} onUserChanged={user=>{(window.profileFixtureChanges??=[]).push(user.id);}} onOpenAccount={noop} onOpenBackup={noop} onOpenSecurity={noop} onOpenSubscription={noop} onSignOut={lock}/></React.Suspense></main>;
}
function PremiumFixture(){
  const {lock,vault}=useAccountVault();const mode=new URLSearchParams(location.search).get('premium');
  return <main className="p-4"><button type="button" onClick={lock}>Lock private data</button><React.Suspense fallback={<p>Loading private tools…</p>}>{mode==='programmes'?<GuidedProgrammes/>:mode==='continuity'?<><ContinuitySettings/><JournalView userId={vault.owner}/></>:<PremiumWorkspace/>}</React.Suspense></main>;
}
function JournalWorkspace({ owner }: { owner: string }) {
  const { lock } = useAccountVault();
  const [backup, setBackup] = useState(false), [security, setSecurity] = useState(false);
  const [crisis, setCrisis] = useState(false);
  return <main><button type="button" onClick={lock}>Lock private data</button>
    <button type="button" onClick={() => setBackup(true)}>Open backup</button>
    <button type="button" onClick={() => setSecurity(true)}>Open security</button>
    {crisis && <aside>Fixture crisis support open</aside>}
    {new URLSearchParams(location.search).has('chat') ? <React.Suspense fallback={<p>Loading chat…</p>}><QAssistantView userId={owner} onOpenCrisis={() => setCrisis(true)} /></React.Suspense> : <JournalView userId={owner} />}
    <BackupModal isOpen={backup} userId={owner} onClose={() => setBackup(false)} onDataImported={() => {}} />
    <SecuritySettingsModal isOpen={security} onClose={() => setSecurity(false)} onSettingsUpdated={() => {}} onTestLock={lock} />
  </main>;
}
createRoot(document.getElementById('root')!).render(<Harness />);
