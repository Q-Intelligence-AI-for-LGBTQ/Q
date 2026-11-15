import React, { createContext, useContext, useEffect, useRef, useState } from 'react';
import { usePremium } from './PremiumContext';
import { useTheme } from './ThemeContext';
import { useLanguage, supportedLanguages } from './LanguageContext';
import { premiumRequest } from '../services/premium';
import { continuityKeys, downloadSnapshot, Kind, Snapshot, syncDecision } from '../services/continuity';
import { captureContinuity, commitContinuity, defaultContinuityConfig, exportContinuityRecovery, importConfirmedLegacy, readContinuityConfig, readDisplayPreferences, readEncryptedSnapshot as readSnapshot, saveContinuityConfig, validateSnapshot, type ContinuityConfig } from '../services/encryptedContinuity';
type Config=ContinuityConfig;
const Context=createContext<any>(null);
export function ContinuityProvider({children}:{children:React.ReactNode}) {
  const {userId,premium}=usePremium();
  const {theme,setTheme}=useTheme();const {language,setLanguage}=useLanguage();
  const [initial]=useState(()=>{try{return {config:readContinuityConfig(userId),blocked:false};}catch{return {config:defaultContinuityConfig(),blocked:true};}});
  const [config,setConfig]=useState<Config>(initial.config);
  const [blocked,setBlocked]=useState(initial.blocked),[saving,setSaving]=useState(false);
  const epoch=useRef(0),writing=useRef(false);
  const [status,setStatus]=useState('');const [conflict,setConflict]=useState(false);const busy=useRef(false);const alive=useRef(true);const configRef=useRef(config);configRef.current=config;
  useEffect(()=>{alive.current=true;return()=>{alive.current=false;epoch.current++;};},[]);
  const save=async(value:Config)=>{
    if(blocked||writing.current)return;
    epoch.current++;writing.current=true;setSaving(true);setStatus('Saving continuity settings…');
    try{const next=await saveContinuityConfig(userId,value);if(alive.current){configRef.current=next;setConfig(next);setStatus('Continuity settings saved.');}}
    catch{if(alive.current)setStatus('Continuity settings could not be saved. Unlock this account again or check browser storage, then retry.');}
    finally{writing.current=false;if(alive.current)setSaving(false);}
  };
  useEffect(()=>{window.dispatchEvent(new Event('q-local-change'));},[theme,language]);
  useEffect(()=>{const reload=(event:Event)=>{if(event instanceof CustomEvent&&event.detail?.owner!==userId)return;epoch.current++;try{const next=readContinuityConfig(userId);configRef.current=next;setConfig(next);setBlocked(false);setConflict(false);}catch{setBlocked(true);setStatus('Continuity data needs recovery. Export local recovery data before changing it.');}};for(const name of ['q-local-cleared','q-backup-imported','q-continuity-config-updated'])window.addEventListener(name,reload);return()=>{for(const name of ['q-local-cleared','q-backup-imported','q-continuity-config-updated'])window.removeEventListener(name,reload);};},[userId]);
  const run=async(resolution?:'push'|'pull')=>{
    const settings=configRef.current;
    if(busy.current||writing.current||blocked||!premium||!settings.enabled)return;
    const attempt=epoch.current;
    const current=()=>alive.current&&epoch.current===attempt&&configRef.current===settings;
    busy.current=true;setStatus('Syncing…');
    try{
      const captured=captureContinuity(userId,settings.kinds),local=captured.snapshot;
      const cloud=await premiumRequest('continuity','GET',undefined,userId);
      if(!current())return;
      if(!Number.isSafeInteger(cloud.revision)||cloud.revision<0)throw new Error('Cloud continuity revision is invalid. No local records were changed.');
      const cloudPayload=cloud.payload ? validateSnapshot(cloud.payload) : null;
      const remote:Snapshot|null=cloudPayload ? Object.fromEntries(settings.kinds.map(k=>[k,cloudPayload[k]||[]])) : null;
      const decision=resolution||syncDecision(local,remote,settings.baseline);
      if(decision==='conflict'){setConflict(true);setStatus('Both copies have changes. Choose which copy to keep.');return;}
      if(JSON.stringify(readSnapshot(userId,settings.kinds))!==JSON.stringify(local)){setStatus('New local edits are waiting to sync.');return;}
      let accepted=local;
      if(decision==='push')await premiumRequest('continuity','PUT',{payload:{...cloudPayload,...local},revision:cloud.revision},userId);
      if(!current())return;
      if(decision==='pull'&&remote)accepted=remote;
      const next={...settings,baseline:JSON.stringify(accepted),last:new Date().toISOString()};
      await commitContinuity(userId,captured,next,decision==='pull'?remote:null,current);
      if(!current())return;
      configRef.current=next;setConfig(next);
      if(decision==='pull' && remote){
        const display=remote.preferences?.[0] as {theme?:string;language?:keyof typeof supportedLanguages}|undefined;
        // Display preferences are non-sensitive device settings. Do not replace
        // a user change made while the encrypted transaction was committing.
        if(JSON.stringify(readDisplayPreferences())===JSON.stringify(captured.snapshot.preferences)){
          if(display?.theme==='light'||display?.theme==='dark'){localStorage.setItem('theme',display.theme);setTheme(display.theme);}
          if(display?.language&&display.language in supportedLanguages){localStorage.setItem('q_language',display.language);setLanguage(display.language);}
        }
        window.dispatchEvent(new CustomEvent('q-cloud-applied',{detail:{owner:userId}}));
      }
      setConflict(false);setStatus('Selected data is up to date.');
    }catch(e){if(alive.current)setStatus((e as Error).message);}finally{busy.current=false;}
  };
  useEffect(()=>{
    if(!config.enabled||!premium||blocked)return;
    const refresh=()=>{void run();};let debounce:ReturnType<typeof setTimeout>;
    const changed=()=>{clearTimeout(debounce);debounce=setTimeout(refresh,1500);};
    refresh();const timer=setInterval(refresh,30000);window.addEventListener('q-local-change',changed);window.addEventListener('online',refresh);window.addEventListener('focus',refresh);
    return()=>{clearInterval(timer);clearTimeout(debounce);window.removeEventListener('q-local-change',changed);window.removeEventListener('online',refresh);window.removeEventListener('focus',refresh);};
  },[config.enabled,config.kinds.join(','),premium,blocked]);
  const remove=async()=>{if(busy.current||writing.current){setStatus('A sync is finishing. Please retry deleting the cloud copy in a moment.');return;}await save({...configRef.current,enabled:false,baseline:null});if(!alive.current||configRef.current.enabled)return;writing.current=true;setSaving(true);try{await premiumRequest('continuity','DELETE',undefined,userId);if(alive.current){setConflict(false);setStatus('Cloud copy deleted. Local data remains.');}}catch{if(alive.current)setStatus('The cloud copy could not be deleted. Local data remains; reconnect and retry.');}finally{writing.current=false;if(alive.current)setSaving(false);}};
  return <Context.Provider value={{config,save,status,conflict,run,remove,blocked,saving}}>{children}</Context.Provider>;
}
export function ContinuitySettings(){
  const {premium,userId,upgrade}=usePremium();const {config,save,status,conflict,run,remove,blocked,saving}=useContext(Context);
  const [error,setError]=useState('');
  const [selectedKinds,setSelectedKinds]=useState<Kind[]>(config.kinds);
  useEffect(()=>setSelectedKinds(config.kinds),[config.kinds]);
  return <section className="my-5 rounded-2xl border border-violet-200 bg-white p-5"><h2 className="text-lg font-bold">Cross-device continuity <span className="text-xs text-violet-700">Premium</span></h2><p className="my-3 text-sm text-slate-600">Opt in on each device to keep selected data in your Q account. Selected content is stored in Q’s cloud; this is not end-to-end encryption. Device locks and passwords are never synced.</p>
    <p className="mb-3 text-xs text-slate-500">Local continuity settings and recovery copies are encrypted in this browser. Downloaded exports are plaintext; keep them somewhere safe.</p>
    {blocked&&<p role="alert" className="text-sm text-rose-800">Continuity data needs recovery. Export local recovery data before changing it.</p>}
    {!premium && <button onClick={upgrade} className="rounded-xl bg-violet-700 px-4 py-2 font-bold text-white">Explore Premium</button>}
    <fieldset disabled={config.enabled||!premium||blocked||saving} className="my-3 grid grid-cols-2 gap-3"><legend className="mb-2 text-sm font-semibold">Choose what to sync (pause to change)</legend>{(Object.keys(continuityKeys) as Kind[]).map(k=><label key={k} className="flex gap-2 text-sm"><input type="checkbox" checked={selectedKinds.includes(k)} onChange={e=>setSelectedKinds(e.target.checked?[...selectedKinds,k].sort():selectedKinds.filter(v=>v!==k))}/>{{journal:'Journal entries',moods:'Mood check-ins',guides:'Saved guides',chat:'Chat history',programmes:'Programme progress and reflections',preferences:'Language and appearance'}[k]}</label>)}</fieldset>
    <p className="mb-3 text-xs text-slate-500">Category changes are saved when you enable continuity.</p>
    <p className="mb-3 text-xs text-slate-500">Only selected categories sync on this device. Deselecting a category pauses its sync; previously uploaded data remains in your account until you delete the cloud copy.</p>
    <div className="flex flex-wrap gap-2"><button disabled={blocked||saving||!premium&&!config.enabled||selectedKinds.length===0} onClick={()=>save({...config,kinds:selectedKinds,enabled:!config.enabled})} className="rounded-lg border px-3 py-2 text-sm font-bold disabled:opacity-50">{config.enabled?'Pause continuity':'Enable selected continuity'}</button>{config.enabled&&premium&&<button onClick={()=>run()} className="rounded-lg border px-3 py-2 text-sm">Sync now</button>}<button onClick={async()=>{try{downloadSnapshot(await premiumRequest('continuity','GET',undefined,userId));}catch(e){setError((e as Error).message);}}} className="rounded-lg border px-3 py-2 text-sm">Export cloud copy</button><button onClick={()=>{if(window.confirm('Delete the cloud continuity copy? Local data will remain on your devices. Pause continuity on other devices first to prevent re-upload.'))void remove();}} className="rounded-lg border px-3 py-2 text-sm text-rose-700">Delete cloud copy</button></div>
    {config.enabled&&!premium&&<p className="mt-3 text-sm">Continuity is paused until premium access is available. Your existing data can still be exported or deleted.</p>}
    <p role="status" className="mt-3 text-sm">{status||'Continuity is off until you enable it.'}</p>{config.last&&<p className="text-xs text-slate-500">Last completed sync: {new Date(config.last).toLocaleString()}</p>}{error&&<p role="alert">{error}</p>}
    {conflict&&<div className="mt-4 rounded-xl border border-amber-300 bg-amber-100 p-4 text-sm text-amber-950"><p className="mb-3 font-medium">No data has been replaced. Export both copies before choosing. Using the cloud copy also keeps a recovery copy on this device.</p><div className="flex flex-wrap gap-2"><button className="rounded border border-amber-500 bg-white px-3 py-2 font-semibold text-slate-900 hover:bg-amber-50" onClick={()=>downloadSnapshot(readSnapshot(userId,config.kinds))}>Export this device</button><button className="rounded border border-amber-500 bg-white px-3 py-2 font-semibold text-slate-900 hover:bg-amber-50" onClick={()=>run('push')}>Keep this device’s copy</button><button className="rounded border border-amber-500 bg-white px-3 py-2 font-semibold text-slate-900 hover:bg-amber-50" onClick={()=>run('pull')}>Use cloud copy</button></div></div>}
    <button className="mt-3 text-xs underline" onClick={()=>{try{const recovery=exportContinuityRecovery(userId);if(recovery.config||recovery.recovery||recovery.previousRecovery)downloadSnapshot(recovery);else setError('No recovery copy has been needed on this device.');}catch{setError('Unlock this account again before exporting recovery data.');}}}>Export local recovery copy</button>
    <details className="mt-4 text-sm"><summary className="cursor-pointer font-semibold">Guides and chats saved before this update</summary><p className="my-2">Older guides and chat were shared by this browser. Import them only if they belong to you. Existing account data and the original source copies are kept.</p><button disabled={blocked||saving} className="rounded border p-2" onClick={async()=>{try{await importConfirmedLegacy(userId,localStorage);setError('Older device guides and chat copied into this account. Continuity is paused until you enable it again.');}catch{setError('Unable to import older device data. Both copies have been kept.');}}}>Import my older device guides and chat</button></details>
  </section>;
}
