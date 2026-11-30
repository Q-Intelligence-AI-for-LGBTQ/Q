import React, {useEffect, useRef, useState} from 'react';
import {Bell, X} from 'lucide-react';
import {getSupabaseClient} from '../services/supabase';
import {useCrmDraftState} from '../hooks/useCrmDraftState';
import {combinedInboxFolders, type MailFolder} from '../services/mailFolders';

const labels:Record<string,string>={ticket:'New Ticket',roadmap:'New Roadmap Item',mail:'New email in Inbox',personalMail:'New email in your personal Inbox'};
type TicketAssignment = {id: string; subject: string; status: string; assignment_notification_id: string | null};
const ticketLink = (id: string) => `/crm/comms?request=${encodeURIComponent(id)}`;

function playBell(audio: AudioContext | null) {
 if (audio?.state !== 'running') return;
 for (const [index, frequency] of [880, 1320].entries()) {
  const start = audio.currentTime + index * 0.12;
  const tone = audio.createOscillator();
  const volume = audio.createGain();
  tone.frequency.value = frequency;
  volume.gain.setValueAtTime(0.06, start);
  volume.gain.exponentialRampToValueAtTime(0.001, start + 0.26);
  tone.connect(volume).connect(audio.destination);
  tone.start(start);
  tone.stop(start + 0.27);
 }
}

export default function CrmNotifications({userId}: {userId: string}){
 const [enabled,setEnabled]=useCrmDraftState('crmDeviceNotifications',false);
 const [baseline,setBaseline]=useCrmDraftState<Record<string,string|number|null>>('crmNotificationBaseline',{});
 const latest=useRef(baseline);latest.current=baseline;
 const enabledRef=useRef(enabled);enabledRef.current=enabled;
 const [toasts,setToasts]=useState<{id:number;text:string;href?:string}[]>([]);
 const [announcement,setAnnouncement]=useState('');
 const toastRegion=useRef<HTMLDivElement>(null);
 const [assignments,setAssignments]=useState<TicketAssignment[]>([]);
 const [assignmentError,setAssignmentError]=useState('');
 const [assignmentsLoaded,setAssignmentsLoaded]=useState(false);
 const audio=useRef<AudioContext | null>(null);
 const [notice,setNotice]=useState('');
 const [health,setHealth]=useState('');
 const sequence=useRef(0),notifications=useRef(new Map<string, Notification>());
 const timers=useRef<Set<number>>(new Set());
 useEffect(()=>()=>{timers.current.forEach(window.clearTimeout);notifications.current.forEach(item=>item.close());},[]);
 useEffect(()=>{
  const region=toastRegion.current;
  if (!region?.showPopover) return;
  if (toasts.length && !region.matches(':popover-open')) region.showPopover();
  if (!toasts.length && region.matches(':popover-open')) region.hidePopover();
 },[toasts]);
 useEffect(()=>{
  const unlock = () => {
   if (!window.AudioContext || audio.current?.state === 'running') return;
   audio.current ??= new AudioContext();
   void audio.current.resume().catch(()=>undefined);
  };
  document.addEventListener('pointerdown',unlock);
  document.addEventListener('keydown',unlock);
  return ()=>{
   document.removeEventListener('pointerdown',unlock);
   document.removeEventListener('keydown',unlock);
   if (audio.current) void audio.current.close().catch(()=>undefined);
   audio.current=null;
  };
 },[]);

 function announce(text:string, href?:string){
  const id=++sequence.current;
  playBell(audio.current);
  setAnnouncement(href ? `${text} Link available in the alert.` : text);
  setToasts(items=>[...items,{id,text,href}]);
  const scheduleDismissal = (delay: number) => {
   const timer=window.setTimeout(()=>{
    timers.current.delete(timer);
    const activeToast=document.activeElement?.closest('[data-crm-toast]');
    if (activeToast?.getAttribute('data-crm-toast') === String(id)) scheduleDismissal(2000);
    else setToasts(items=>items.filter(item=>item.id!==id));
   },delay);
   timers.current.add(timer);
  };
  scheduleDismissal(12000);
  if(enabledRef.current && 'Notification' in window && Notification.permission==='granted') {
   const options = {body:text,tag:href ? 'q-crm-assignment' : 'q-crm-activity',data:{href}};
   try {
    const notification=new Notification('Q CRM',options);
    notification.onclick=()=>{window.focus();notification.close();if(href)window.location.assign(href);};
    notifications.current.get(options.tag)?.close();
    notifications.current.set(options.tag,notification);
   } catch {
    if ('serviceWorker' in navigator) {
     void navigator.serviceWorker.register('/crm-notifications-sw.js', {scope:'/crm/'})
      .then(async registration => {
       const worker = registration.installing || registration.waiting;
       if (!registration.active && worker) await new Promise<void>((resolve, reject) => {
        const check = () => {
         if (worker.state !== 'activated' && worker.state !== 'redundant') return;
         worker.removeEventListener('statechange', check);
         if (worker.state === 'activated') resolve();
         else reject(new Error('Device notification worker failed to activate.'));
        };
        worker.addEventListener('statechange', check);
        check();
       });
       await registration.showNotification('Q CRM',options);
      }).catch(()=>undefined);
    }
   }
  }
 }

 useEffect(()=>{
  const controller = new AbortController();
  const storageKey = `q-crm-ticket-notifications:${userId}`;
  let seen = new Set<string>();
  let pending = false;
  async function pollAssignments() {
   if (pending || controller.signal.aborted) return;
   pending = true;
   try {
    const session = (await getSupabaseClient()?.auth.getSession())?.data.session;
    if (session?.user.id !== userId) return;
    const response = await fetch('/api/crm/notifications/assignments', {
     headers: {Authorization: `Bearer ${session.access_token}`}, signal: controller.signal, cache: 'no-store',
    });
    if (!response.ok) {
     if (response.status === 401 || response.status === 403) setAssignments([]);
     throw new Error();
    }
    const {assignments: rows}: {assignments: TicketAssignment[]} = await response.json();
    if (controller.signal.aborted) return;
    setAssignments(rows.filter(row => row.status === 'new' || row.status === 'staff_to_action'));
    setAssignmentsLoaded(true);
    setAssignmentError('');

    const notify = () => {
     if (controller.signal.aborted) return;
     try {
      const saved = JSON.parse(localStorage.getItem(storageKey) || '[]');
      if (Array.isArray(saved)) for (const id of saved) if (typeof id === 'string') seen.add(id);
     } catch { /* Keep deduplication in this tab if storage is unavailable. */ }
     const added = rows.filter(row => row.assignment_notification_id && !seen.has(row.assignment_notification_id));
     if (!added.length) return;
     for (const row of added) seen.add(row.assignment_notification_id!);
     const currentIds = rows.flatMap(row => row.assignment_notification_id ? [row.assignment_notification_id] : []);
     seen = new Set([...Array.from(seen).slice(-2000), ...currentIds]);
     try { localStorage.setItem(storageKey, JSON.stringify([...seen])); } catch { /* Keep the in-memory set. */ }
     announce(added.length === 1
      ? added[0].status === 'staff_to_action' ? 'A customer emailed you back.' : 'You have been assigned a ticket.'
      : `You have ${added.length} new ticket notifications.`,
      added.length === 1 ? ticketLink(added[0].id) : '/crm?notifications=open');
    };
    if (navigator.locks) await navigator.locks.request(storageKey, notify);
    else notify();
   } catch {
    if (!controller.signal.aborted) setAssignmentError('Ticket notifications are temporarily unavailable.');
   } finally { pending = false; }
  }
  const refresh = () => void pollAssignments();
  refresh();
  const interval = window.setInterval(refresh, 10000);
  window.addEventListener('focus',refresh);
  window.addEventListener('q-ticket-changed',refresh);
  return ()=>{
   controller.abort();
   window.clearInterval(interval);
   window.removeEventListener('focus',refresh);
   window.removeEventListener('q-ticket-changed',refresh);
  };
 },[userId]);
 async function toggle(){
  if(enabled){setEnabled(false);notifications.current.forEach(item=>item.close());return;}
  if(!('Notification' in window)||!window.isSecureContext){setNotice('Device notifications are unavailable here. CRM toasts remain enabled.');return;}
  try{const permission=await Notification.requestPermission();if(permission==='granted'){setEnabled(true);setNotice('Device notifications enabled while Q CRM is open.');}else setNotice('Allow notifications in this site’s browser settings to enable device alerts. CRM toasts remain enabled.');}catch{setNotice('Device notifications could not be enabled. CRM toasts remain enabled.');}
 }
 useEffect(()=>{
  const controller=new AbortController();let pending=false,stopped=false;
  async function get(path:string){const client=getSupabaseClient();const session=client?(await client.auth.getSession()).data.session:null;if(!session){stopped=true;throw new Error('Sign in to receive CRM notifications.');}const response=await fetch(path,{headers:{Authorization:`Bearer ${session.access_token}`},signal:controller.signal,cache:'no-store',credentials:'same-origin'});if(response.status===401||response.status===403){if(path==='/api/crm/notifications')stopped=true;throw new Error('CRM notification access is unavailable.');}if(!response.ok)throw new Error('CRM notifications are temporarily unavailable.');return response.json();}
  async function poll(){
   if(pending||stopped)return;pending=true;
   const next:Record<string,string|number|null>={};let failed=false;
   try{
    const data=await get('/api/crm/notifications');Object.assign(next,data.activity);failed=!!data.unavailable?.length;
    // Mail access remains enforced by the existing office/personal mailbox APIs.
    const status=await get('/api/comms/status');
    const modes = [...(status.connected?[{path:'',key:'mail'}]:[]),...(status.personalAvailable?[{path:'/personal',key:'personalMail'}]:[])];
    await Promise.all(modes.map(async mode=>{try{const accounts=await get(`/api/comms${mode.path}/accounts`);const account=accounts.accounts?.[0]?.accountId;if(account){const data=await get(`/api/comms${mode.path}/accounts/${account}/folders`);next[mode.key]=combinedInboxFolders(data.folders as MailFolder[]).reduce((sum,item)=>sum+(item.unreadCount||0),0);}}catch{failed=true;}}));
   }catch{failed=true;}
   finally{
    if(!controller.signal.aborted){const previous=latest.current;const changed=Object.keys(next).filter(key=>['ticket','roadmap','mail','personalMail'].includes(key)&&key in previous&&next[key]!==null&&((key==='mail'||key==='personalMail')?Number(next[key])>Number(previous[key]):Date.parse(String(next[key]))>(previous[key]?Date.parse(String(previous[key])):0)));if(changed.length)announce(changed.map(key=>labels[key]).join(" · "));const merged={...previous,...next};latest.current=merged;setBaseline(merged);setHealth(failed?'Some CRM notifications are temporarily unavailable.':'');}pending=false;
   }
  }
  void poll();const timer=window.setInterval(()=>void poll(),30000);const visible=()=>{if(document.visibilityState==='visible')void poll();};document.addEventListener('visibilitychange',visible);
  return()=>{controller.abort();window.clearInterval(timer);document.removeEventListener('visibilitychange',visible);};
 },[setBaseline]);
 return <>
  <section aria-label="CRM notifications" className="bg-slate-950 px-4 py-2 text-sm text-slate-200">
   <details open={new URLSearchParams(window.location.search).get('notifications') === 'open' || undefined}>
    <summary id="crm-notifications-summary" className="min-h-11 w-fit cursor-pointer rounded-lg px-3 py-3 hover:bg-white/10">
     <Bell aria-hidden="true" className="mr-2 inline size-4" />
     Notifications <span className="ml-1 rounded-full bg-violet-600 px-2 py-0.5 text-white">{assignments.length}</span>
    </summary>
    <div className="mt-2 max-w-2xl space-y-3 rounded-xl border border-slate-700 p-4">
     <button type="button" aria-pressed={enabled} onClick={()=>void toggle()} className="min-h-11 rounded-xl border border-white/20 px-3 py-2">
      {enabled?'Device notifications on':'Enable device notifications'}
     </button>
     {notice && <p role="status" className="text-xs">{notice}</p>}
     {health && <p className="text-xs text-amber-200">{health}</p>}
     {assignmentError && <p role="status" className="text-xs text-amber-200">{assignmentError}</p>}
     {assignments.length > 0 ? <ul className="max-h-72 divide-y divide-slate-800 overflow-y-auto">
      {assignments.map(ticket => <li key={ticket.id}>
       <a href={ticketLink(ticket.id)} className="block rounded-lg px-3 py-2 hover:bg-white/10">
        <span className="block font-semibold">{ticket.status === 'staff_to_action' ? 'Staff to action � Customer follow-up' : 'You have been assigned a ticket'}</span>
        <span className="block break-words text-slate-300">{ticket.subject}</span>
       </a>
      </li>)}
     </ul> : !assignmentError && <p className="text-slate-400">{assignmentsLoaded ? 'No assigned tickets awaiting action.' : 'Loading ticket notifications…'}</p>}
    </div>
   </details>
  </section>
  <div role="status" className="sr-only">{announcement}</div>
  <div ref={toastRegion} popover="manual" role="region" aria-label="CRM alerts" className="fixed inset-auto bottom-4 right-4 z-[100] m-0 max-h-[75dvh] max-w-[calc(100vw-2rem)] space-y-2 overflow-y-auto border-0 bg-transparent p-0">
   {toasts.map(toast=><aside key={toast.id} data-crm-toast={toast.id} className="flex items-center gap-3 rounded-2xl border border-violet-300/40 bg-slate-900 p-4 text-sm text-white shadow-xl">
    <Bell aria-hidden="true" className="size-5 shrink-0"/>
    <div><p>{toast.text}</p>{toast.href && <a href={toast.href} className="text-violet-300 underline">{toast.href.includes('request=') ? 'Open ticket' : 'Open notifications'}</a>}</div>
    <button type="button" aria-label="Dismiss CRM notification" className="flex min-h-11 min-w-11 shrink-0 items-center justify-center" onClick={()=>{
     const nextButton=Array.from(toastRegion.current?.querySelectorAll('button') || []).find(button=>button.closest('[data-crm-toast]')?.getAttribute('data-crm-toast') !== String(toast.id));
     (nextButton || document.getElementById('crm-notifications-summary'))?.focus();
     setToasts(items=>items.filter(item=>item.id!==toast.id));
    }}><X className="size-5"/></button>
   </aside>)}
  </div>
 </>;
}
