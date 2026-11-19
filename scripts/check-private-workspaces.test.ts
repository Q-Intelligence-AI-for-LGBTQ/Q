import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { AccountVault } from '../src/services/accountVault';
import { activatePrivateVault, deactivatePrivateVault, readPrivateItem } from '../src/services/privatePersistence';
import * as app from '../src/services/encryptedAppStorage';
import { emptyWorkspace } from '../src/services/premiumWorkspace';
import { rawWorkspace, readEncryptedWorkspace, writeEncryptedWorkspace } from '../src/services/encryptedPremiumWorkspace';
import { captureContinuity, commitContinuity, defaultContinuityConfig, importConfirmedLegacy, readContinuityConfig, readEncryptedSnapshot, saveContinuityConfig, validateSnapshot } from '../src/services/encryptedContinuity';
import type { JournalEntry } from '../src/types';

const phrase='Fixture private workspaces passphrase';
const owner='account-a';
const display=new Map<string,string>();
const journal=(id:string):JournalEntry=>({id,date:'2026-11-15',time:'12:00',moodRating:3,moodTags:[],title:'Private fixture',content:`Private ${id}`,isPrivate:true,synced:false,updatedAt:'2026-11-15T12:00:00Z'});
beforeEach(()=>{
  deactivatePrivateVault();globalThis.indexedDB=new IDBFactory();display.clear();
  Object.defineProperty(globalThis,'window',{value:new EventTarget(),configurable:true});
  Object.defineProperty(globalThis,'localStorage',{value:{getItem(key:string){if(!['theme','q_language'].includes(key))throw new Error('Private plaintext storage was read');return display.get(key)??null;},setItem(key:string,value:string){if(!['theme','q_language'].includes(key))throw new Error('Private plaintext storage was written');display.set(key,value);}},configurable:true});
});
async function open(account=owner){const vault=await AccountVault.open(account,phrase,'create');activatePrivateVault(vault);return vault;}
async function config(kinds:('journal'|'moods'|'chat'|'preferences')[]=['journal']){return saveContinuityConfig(owner,{...defaultContinuityConfig(),enabled:true,kinds});}
function next(settings:Awaited<ReturnType<typeof config>>,snapshot:unknown){return {...settings,baseline:JSON.stringify(snapshot),last:'2026-11-15T12:00:00Z'};}
async function quota(operation:()=>Promise<unknown>){const put=IDBObjectStore.prototype.put;IDBObjectStore.prototype.put=()=>{throw new DOMException('Fixture quota','QuotaExceededError');};try{await assert.rejects(operation(),{name:'QuotaExceededError'});}finally{IDBObjectStore.prototype.put=put;}}

test('workspace writes are encrypted, captured before await, revision checked, and retained on quota failure',async()=>{
  await open();const draft=emptyWorkspace();draft.draft.title='Original draft';
  const pending=writeEncryptedWorkspace(owner,draft,null);draft.draft.title='Mutated after save';
  const first=await pending;assert.equal(readEncryptedWorkspace(owner).draft.title,'Original draft');
  const updated={...readEncryptedWorkspace(owner),draft:{...draft.draft,title:'Updated'}};
  await quota(()=>writeEncryptedWorkspace(owner,updated,first));assert.equal(rawWorkspace(owner),first);
  await writeEncryptedWorkspace(owner,updated,first);
  await assert.rejects(writeEncryptedWorkspace(owner,emptyWorkspace(),first),/workspace changed/);
  assert.equal(readEncryptedWorkspace(owner).draft.title,'Updated');
  const reopened=await AccountVault.open(owner,phrase,'unlock');assert.equal(JSON.parse(reopened.getItem(`q_premium_workspace_v1:${owner}`)!).draft.title,'Updated');
});

test('programme draft commits validate all records and cannot overwrite a newer progress edit',async()=>{
  await open();const storage=app.encryptedStorageFor(owner);
  const draft=[{id:'course-a',completed:[0],notes:{'0':'Private answer'}}];
  const write=storage.saveProgrammeProgressList(draft,'[]');draft[0].notes['0']='Changed caller';await write;
  const baseline=JSON.stringify(storage.getProgrammeProgress());
  assert.equal(storage.getProgrammeProgress()[0].notes['0'],'Private answer');
  await storage.saveProgrammeProgress({id:'course-b',completed:[],notes:{}});
  await assert.rejects(storage.saveProgrammeProgressList([],baseline),/progress changed/);
  assert.equal(storage.getProgrammeProgress().length,2);
  await assert.rejects(storage.saveProgrammeProgressList([{id:'bad',completed:[-1],notes:{}}],JSON.stringify(storage.getProgrammeProgress())),/validated/);
  assert.equal(storage.getProgrammeProgress().length,2);
});

test('a cloud pull commits selected data, recovery and baseline together and survives reload',async()=>{
  await open();await app.saveJournalEntry(journal('local'),owner);
  const settings=await config(),captured=captureContinuity(owner,settings.kinds),remote={journal:[journal('cloud')]};
  await commitContinuity(owner,captured,next(settings,remote),remote);
  assert.equal(app.getJournalEntries(owner)[0].id,'cloud');
  assert.deepEqual(JSON.parse(readPrivateItem(`q_continuity_recovery:${owner}`)!),captured.snapshot);
  assert.equal(readContinuityConfig(owner).baseline,JSON.stringify(remote));
  const reopened=await AccountVault.open(owner,phrase,'unlock');
  assert.equal(JSON.parse(reopened.getItem(`q_journal_entries_v1:${owner}`)!)[0].id,'cloud');
  assert.deepEqual(JSON.parse(reopened.getItem(`q_continuity_recovery:${owner}`)!),captured.snapshot);
});

test('failed pull commits leave local records, recovery and baseline unchanged',async()=>{
  const vault=await open();await app.saveJournalEntry(journal('local'),owner);
  await vault.setItem(`q_continuity_recovery:${owner}`,JSON.stringify({journal:[journal('earlier')]}));
  const settings=await config(),captured=captureContinuity(owner,settings.kinds),remote={journal:[journal('cloud')]};
  const before=vault.exportPlaintext();
  await quota(()=>commitContinuity(owner,captured,next(settings,remote),remote));
  assert.deepEqual(vault.exportPlaintext(),before);
});

test('local edits, pausing settings and cancellation during a pull prevent all replacement',async()=>{
  await open();await app.saveJournalEntry(journal('local'),owner);const settings=await config();
  const captured=captureContinuity(owner,settings.kinds),remote={journal:[journal('cloud')]};
  await app.saveJournalEntry(journal('new-edit'),owner);
  await assert.rejects(commitContinuity(owner,captured,next(settings,remote),remote),/records or continuity settings changed/);
  const newer=captureContinuity(owner,settings.kinds);
  await assert.rejects(commitContinuity(owner,newer,next(settings,remote),remote,()=>false),/records or continuity settings changed/);
  await saveContinuityConfig(owner,{...settings,enabled:false});
  await assert.rejects(commitContinuity(owner,newer,next(settings,remote),remote),/records or continuity settings changed/);
  assert.equal(app.getJournalEntries(owner).length,2);assert.equal(readPrivateItem(`q_continuity_recovery:${owner}`),null);
});

test('push acknowledgement advances only its baseline while preserving edits made during upload',async()=>{
  await open();await app.saveJournalEntry(journal('uploaded'),owner);const settings=await config();
  const captured=captureContinuity(owner,settings.kinds);
  await app.saveJournalEntry(journal('newer'),owner);
  await commitContinuity(owner,captured,next(settings,captured.snapshot),null);
  assert.equal(app.getJournalEntries(owner).length,2);
  assert.equal(readContinuityConfig(owner).baseline,JSON.stringify(captured.snapshot));
});

test('invalid cloud data and concurrent display changes never replace selected private data',async()=>{
  const vault=await open();await app.saveJournalEntry(journal('local'),owner);const settings=await config(['journal','preferences']);
  const captured=captureContinuity(owner,settings.kinds),remote={journal:[journal('cloud')],preferences:[{id:'display',theme:'dark',language:'en'}]};
  const before=vault.exportPlaintext();
  await assert.rejects(commitContinuity(owner,captured,next(settings,remote),{chat:[{id:'bad',sender:'q_ai',text:'x',timestamp:'now',suggestedResources:[{title:'x',category:'x',link:'javascript:alert(1)'}]}]}),/validated/);
  display.set('theme','dark');
  await assert.rejects(commitContinuity(owner,captured,next(settings,remote),remote),/Display settings changed/);
  assert.deepEqual(vault.exportPlaintext(),before);
  assert.throws(()=>validateSnapshot(JSON.parse('{"constructor":[]}')),/validated/);
});

test('legacy ownership-confirmed import validates both categories before one merge and retains source copies',async()=>{
  await open();await app.saveChatMessage({id:'existing',sender:'user',text:'Existing wins',timestamp:'now'},owner);
  const guide=app.getLifeGuides(owner)[0];const sources:Record<string,string>={q_life_guides_v1:JSON.stringify([guide]),q_chat_history_v1:JSON.stringify([{id:'old',sender:'user',text:'Older private chat',timestamp:'now'},{id:'existing',sender:'user',text:'Must not replace',timestamp:'now'}])};
  const original={...sources};
  await importConfirmedLegacy(owner,{getItem:key=>sources[key]??null});
  assert.deepEqual(sources,original);assert.equal(app.getChatHistory(owner).find(item=>item.id==='existing')!.text,'Existing wins');
  assert.equal(app.getChatHistory(owner).length,2);assert.equal(readContinuityConfig(owner).enabled,false);
  const before=JSON.stringify(readEncryptedSnapshot(owner,['guides','chat']));sources.q_life_guides_v1='[{"id":"broken"}]';
  await assert.rejects(importConfirmedLegacy(owner,{getItem:key=>sources[key]??null}),/validated/);
  assert.equal(JSON.stringify(readEncryptedSnapshot(owner,['guides','chat'])),before);
});

test('late workspace and continuity operations cannot read or write the next account',async()=>{
  await open();const settings=await config(),captured=captureContinuity(owner,settings.kinds);
  await open('account-b');
  assert.throws(()=>readEncryptedWorkspace(owner),/matching account/);
  await assert.rejects(writeEncryptedWorkspace(owner,emptyWorkspace(),null),/matching account/);
  await assert.rejects(commitContinuity(owner,captured,next(settings,{journal:[]}),{journal:[]}),/matching account/);
  assert.deepEqual(readEncryptedWorkspace('account-b'),emptyWorkspace());
});
