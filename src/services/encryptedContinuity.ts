import { continuityKeys, type Kind, type Snapshot } from './continuity';
import { validChatMessage, validJournalEntry, validLifeGuide, validMoodLog, validProgrammeProgress } from './encryptedAppStorage';
import { modifyPrivateItems, readPrivateItem } from './privatePersistence';

export type ContinuityConfig = { enabled:boolean; kinds:Kind[]; baseline:string|null; last:string|null };
export const defaultContinuityConfig = ():ContinuityConfig => ({enabled:false,kinds:['guides','programmes'],baseline:null,last:null});
const configKey=(owner:string)=>`q_continuity_v1:${owner}`;
const validators:Record<Exclude<Kind,'preferences'>,(value:unknown)=>boolean>={journal:validJournalEntry,moods:validMoodLog,guides:validLifeGuide,chat:validChatMessage,programmes:validProgrammeProgress};
const languages=['en','es','fr','de','pt','it','pl','ar','hi','zh'];
function invalid():never { throw new Error('Continuity data could not be validated. Export both copies before changing them.'); }
export function validateSnapshot(value:unknown):Snapshot {
  if(!value||typeof value!=='object'||Array.isArray(value)||new Blob([JSON.stringify(value)]).size>1024*1024)invalid();
  for(const [kind,items] of Object.entries(value)) {
    if(!Object.hasOwn(continuityKeys,kind)||!Array.isArray(items)||items.length>10000||new Set(items.map(item=>item?.id)).size!==items.length)invalid();
    if(kind==='preferences') {
      if(items.length>1||!items.every(item=>item&&item.id==='display'&&['light','dark'].includes(item.theme)&&languages.includes(item.language)&&Object.keys(item).every(key=>['id','theme','language'].includes(key))))invalid();
    } else if(!items.every(validators[kind as Exclude<Kind,'preferences'>]))invalid();
  }
  return structuredClone(value) as Snapshot;
}
function validateConfig(value:unknown):ContinuityConfig {
  const item=value as ContinuityConfig;
  if(!item||typeof item!=='object'||Array.isArray(item)||typeof item.enabled!=='boolean'||!Array.isArray(item.kinds)||item.kinds.some(kind=>!Object.hasOwn(continuityKeys,kind))||new Set(item.kinds).size!==item.kinds.length||item.enabled&&!item.kinds.length||!(item.baseline===null||typeof item.baseline==='string')||!(item.last===null||typeof item.last==='string'&&Number.isFinite(Date.parse(item.last)))||Object.keys(item).some(key=>!['enabled','kinds','baseline','last'].includes(key)))invalid();
  if(item.baseline!==null)validateSnapshot(parse(item.baseline,{}));
  return structuredClone(item);
}
function parse<T>(text:string|null|undefined,fallback:T):T {
  if(text==null)return structuredClone(fallback);
  try{return JSON.parse(text);}catch{return invalid();}
}
export function readContinuityConfig(owner:string):ContinuityConfig {return validateConfig(parse(readPrivateItem(configKey(owner)),defaultContinuityConfig()));}
export function rawContinuityConfig(owner:string):string|null{return readPrivateItem(configKey(owner));}
export function readDisplayPreferences(){
  const language=localStorage.getItem('q_language')||'en';
  return [{id:'display',theme:localStorage.getItem('theme')==='dark'?'dark':'light',language:languages.includes(language)?language:'en'}];
}
export function captureContinuity(owner:string,kinds:Kind[]) {
  const expected:Record<string,string|null>={},snapshot:Snapshot={};
  for(const kind of kinds){
    if(!Object.hasOwn(continuityKeys,kind))invalid();
    if(kind==='preferences')snapshot.preferences=readDisplayPreferences();
    else {const key=`${continuityKeys[kind]}:${owner}`;expected[key]=readPrivateItem(key);snapshot[kind]=parse(expected[key],[]);}
  }
  return {snapshot:validateSnapshot(snapshot),expected,config:rawContinuityConfig(owner)};
}
export function readEncryptedSnapshot(owner:string,kinds:Kind[]):Snapshot{return captureContinuity(owner,kinds).snapshot;}
export async function saveContinuityConfig(owner:string,desired:ContinuityConfig):Promise<ContinuityConfig>{
  const input=validateConfig(desired);let saved:ContinuityConfig;
  await modifyPrivateItems(configKey(owner),current=>{
    const latest=validateConfig(parse(current[configKey(owner)],defaultContinuityConfig()));
    saved={...latest,enabled:input.enabled,kinds:input.kinds,...(JSON.stringify(latest.kinds)!==JSON.stringify(input.kinds)?{baseline:null}:{})};
    return {[configKey(owner)]:JSON.stringify(saved)};
  });return saved!;
}
export async function commitContinuity(owner:string,captured:ReturnType<typeof captureContinuity>,next:ContinuityConfig,remote:Snapshot|null,isCurrent:()=>boolean=()=>true):Promise<void>{
  const input=validateConfig(next),before=validateSnapshot(captured.snapshot),replacement=remote===null?null:validateSnapshot(remote);
  const expected={...captured.expected};
  if(replacement&&Object.keys(replacement).some(kind=>!input.kinds.includes(kind as Kind)))invalid();
  await modifyPrivateItems(configKey(owner),current=>{
    if(!isCurrent()||(current[configKey(owner)]??null)!==captured.config||replacement&&Object.entries(expected).some(([key,text])=>(current[key]??null)!==text))throw new Error('Local records or continuity settings changed. Nothing was replaced; sync again after saving your edits.');
    if(replacement&&before.preferences&&JSON.stringify(readDisplayPreferences())!==JSON.stringify(before.preferences))throw new Error('Display settings changed. Nothing was replaced; sync again.');
    const changes:Record<string,string>={[configKey(owner)]:JSON.stringify(input)};
    if(replacement){
      changes[`q_continuity_recovery:${owner}`]=JSON.stringify(before);
      for(const kind of input.kinds)if(kind!=='preferences')changes[`${continuityKeys[kind]}:${owner}`]=JSON.stringify(replacement[kind]??[]);
    }
    return changes;
  });
}
export function exportContinuityRecovery(owner:string){
  return {config:rawContinuityConfig(owner),recovery:readPrivateItem(`q_continuity_recovery:${owner}`),previousRecovery:readPrivateItem(`q_continuity_recovery_v1:${owner}`)};
}
export async function importConfirmedLegacy(owner:string,source:Pick<Storage,'getItem'>):Promise<void>{
  const old=validateSnapshot(Object.fromEntries((['guides','chat'] as const).map(kind=>[kind,parse(source.getItem(continuityKeys[kind]),[])])));
  await modifyPrivateItems(configKey(owner),current=>{
    const changes:Record<string,string>={};
    for(const kind of ['guides','chat'] as const){
      const key=`${continuityKeys[kind]}:${owner}`,items=validateSnapshot({[kind]:parse(current[key],[])})[kind]!;
      const ids=new Set(items.map(item=>(item as {id:string}).id));
      changes[key]=JSON.stringify([...items,...old[kind]!.filter(item=>!ids.has((item as {id:string}).id))]);
    }
    const config=validateConfig(parse(current[configKey(owner)],defaultContinuityConfig()));
    changes[configKey(owner)]=JSON.stringify({...config,enabled:false,baseline:null});return changes;
  });
  window.dispatchEvent(new CustomEvent('q-cloud-applied',{detail:{owner}}));
  window.dispatchEvent(new CustomEvent('q-continuity-config-updated',{detail:{owner}}));
}
