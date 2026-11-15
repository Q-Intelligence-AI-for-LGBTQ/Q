import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { AccountVault, PlaintextMigrationConflictError } from '../src/services/accountVault';
import { activatePrivateVault, deactivatePrivateVault } from '../src/services/privatePersistence';
import * as storage from '../src/services/encryptedAppStorage';
import type { JournalEntry, LifeGuide } from '../src/types';
import { clearAccountPrivateData } from '../src/services/privateDataLifecycle';

const phrase = 'Fixture application passphrase';
const { getMemoryProfile, saveMemoryProfile, getJournalEntries, saveJournalEntry, saveChatMessage, getChatHistory, saveLifeGuide, toggleGuideStep, getLifeGuides, exportAppDataJSON, importAppDataJSON, getSyncStatus } = storage.encryptedStorageFor('account-a');
const entry = (id:string):JournalEntry => ({id,date:'2026-11-15',time:'12:00',moodRating:3,moodTags:['Fixture'],title:'Private fixture',content:`Private content ${id}`,isPrivate:true,synced:false,updatedAt:'2026-11-15T12:00:00Z'});
beforeEach(() => {
  deactivatePrivateVault(); globalThis.indexedDB = new IDBFactory();
  Object.defineProperty(globalThis,'window',{value:new EventTarget(),configurable:true});
  Object.defineProperty(globalThis,'localStorage',{value:{getItem(){throw new Error('Plaintext storage was read.');},setItem(){throw new Error('Plaintext storage was written.');}},configurable:true});
});
async function open(owner='account-a') {
  const vault = await AccountVault.open(owner,phrase,'create'); activatePrivateVault(vault); return vault;
}
test('private app APIs fail closed while locked and never fall back to Web Storage', async () => {
  assert.throws(()=>storage.getMemoryProfile('account-a'),/Unlock/);
  assert.equal(await importAppDataJSON(JSON.stringify({version:'2.0.0',accountScope:'account-a'})),false);
  await assert.rejects(storage.saveJournalEntry(entry('one'),'account-a'),/Unlock/);
  const vault=await open();
  await saveMemoryProfile({...getMemoryProfile(),name:'Private A'});
  assert.equal(getMemoryProfile().name,'Private A');
  assert.throws(()=>storage.getMemoryProfile('account-b'),/matching account/);
  deactivatePrivateVault(vault);
  assert.throws(()=>storage.getMemoryProfile('account-a'),/Unlock/);
});
test('parallel journal and chat mutations retain every committed record', async () => {
  await open();
  await Promise.all([saveJournalEntry(entry('one')),saveJournalEntry(entry('two'))]);
  assert.deepEqual(new Set(getJournalEntries().map(item=>item.id)),new Set(['one','two']));
  await Promise.all([saveChatMessage({id:'user',sender:'user',text:'A question',timestamp:'now'}),saveChatMessage({id:'reply',sender:'q_ai',text:'A reply',timestamp:'now'})]);
  assert.equal(getChatHistory().length,2);
  await saveChatMessage({id:'reply',sender:'q_ai',text:'Updated reply',timestamp:'now'});
  assert.equal(getChatHistory().length,2);assert.equal(getChatHistory().find(item=>item.id==='reply')?.text,'Updated reply');
  assert.equal(getSyncStatus().pendingSyncCount,5);
});
test('save intents capture input and getters cannot mutate shared defaults or seeds', async () => {
  await open();
  const input=entry('captured'), original=input.content;
  const saving=saveJournalEntry(input);
  input.content='Changed after save'; input.moodTags.push('Changed tag');
  await saving;
  assert.equal(getJournalEntries()[0].content,original);
  assert.deepEqual(getJournalEntries()[0].moodTags,['Fixture']);
  const profile=getMemoryProfile();profile.savedGoals.push('Mutable default');
  assert.deepEqual(getMemoryProfile().savedGoals,[]);
  const guide=getLifeGuides()[0], title=guide.title;guide.title='Mutable seed';
  assert.equal(getLifeGuides()[0].title,title);
});
test('queued writes cannot escape into a newly unlocked account', async () => {
  const a=await open();
  const pending=saveJournalEntry(entry('late-a'));
  const outcome=assert.rejects(pending,/Unlock/);
  deactivatePrivateVault(a);
  await open('account-b');
  await outcome;
  assert.equal(storage.getJournalEntries('account-b').length,0);
  await assert.rejects(saveJournalEntry(entry('wrong-owner')),/matching account/);
});
test('quota failure does not report a successful application save or mutate cached data', async () => {
  await open();await saveJournalEntry(entry('original'));
  const put=IDBObjectStore.prototype.put;
  IDBObjectStore.prototype.put=()=>{throw new DOMException('Fixture quota','QuotaExceededError');};
  try {await assert.rejects(saveJournalEntry(entry('not-saved')),{name:'QuotaExceededError'});}
  finally {IDBObjectStore.prototype.put=put;}
  assert.deepEqual(getJournalEntries().map(item=>item.id),['original']);
});
test('backup restore validates every category before one atomic commit', async () => {
  const vault=await open();await saveJournalEntry(entry('original'));
  const continuity='q_continuity_v1:account-a';
  await vault.setItem(continuity,JSON.stringify({enabled:true,kinds:['journal'],baseline:'Original baseline',last:null}));
  const backup=JSON.parse(exportAppDataJSON());
  const malformed={...backup,profile:{...backup.profile,name:'Must not partially save'},journal:[{id:'invalid',content:'PRIVATE_BAD_SOURCE'}]};
  assert.equal(await importAppDataJSON(JSON.stringify(malformed)),false);
  assert.notEqual(getMemoryProfile().name,'Must not partially save');
  assert.deepEqual(getJournalEntries().map(item=>item.id),['original']);
  assert.equal(await importAppDataJSON(JSON.stringify({...backup,accountScope:'account-b'})),false);
  const replacement={...backup,profile:{...backup.profile,name:'Restored'},journal:[entry('restored')]};
  const put=IDBObjectStore.prototype.put;IDBObjectStore.prototype.put=()=>{throw new DOMException('Fixture quota','QuotaExceededError');};
  try {assert.equal(await importAppDataJSON(JSON.stringify(replacement)),false);}
  finally {IDBObjectStore.prototype.put=put;}
  assert.notEqual(getMemoryProfile().name,'Restored');
  assert.equal(JSON.parse(vault.getItem(continuity)!).enabled,true);
  assert.equal(await importAppDataJSON(JSON.stringify(replacement)),true);
  assert.equal(getMemoryProfile().name,'Restored');assert.deepEqual(getJournalEntries().map(item=>item.id),['restored']);
  assert.equal(JSON.parse(vault.getItem(continuity)!).enabled,false);
  assert.equal(JSON.parse(vault.getItem(continuity)!).baseline,null);
  assert.equal(getSyncStatus().pendingSyncCount,0);
});
test('corrupt typed records are retained for recovery rather than replaced with empty defaults', async () => {
  const vault=await open();
  const original=JSON.stringify([{id:'bad',content:'PRIVATE_RECOVERY_FIXTURE'}]);
  await vault.setItem('q_journal_entries_v1:account-a',original);
  assert.throws(()=>getJournalEntries(),error=>error instanceof Error&&/validated/.test(error.message)&&!error.message.includes('PRIVATE_RECOVERY_FIXTURE'));
  await assert.rejects(saveJournalEntry(entry('replacement')),/validated/);
  assert.equal(vault.exportPlaintext()['q_journal_entries_v1:account-a'],original);
});
test('parallel guide step updates recompute against the latest committed guide', async () => {
  await open();
  const guide:LifeGuide={id:'fixture-guide',title:'Fixture',category:'social',summary:'Fixture summary',steps:[{id:'one',text:'First',completed:false},{id:'two',text:'Second',completed:false}],savedOffline:true,updatedAt:'now'};
  await saveLifeGuide(guide);
  await Promise.all([toggleGuideStep(guide.id,'one'),toggleGuideStep(guide.id,'two')]);
  const saved=getLifeGuides().find(item=>item.id===guide.id)!;
  assert(saved.steps.every(step=>step.completed));assert.equal(saved.readProgressPct,100);
});
test('imported chat resources cannot persist executable or credential-bearing links', async () => {
  await open();
  const chat={id:'source',sender:'q_ai' as const,text:'Fixture reply',timestamp:'now'};
  for (const link of ['javascript:alert(1)','data:text/html,<script>alert(1)</script>','https://user:secret@example.test/']) {
    await assert.rejects(saveChatMessage({...chat,trustedSources:[{title:'Source',source:'Fixture',sourceUrl:link}]}),/validated/);
    assert.equal(await importAppDataJSON(JSON.stringify({version:'2.0.0',accountScope:'account-a',chat:[{...chat,suggestedResources:[{title:'Resource',category:'Fixture',link}]}]})),false);
  }
  assert.equal(getChatHistory().length,0);
  await saveChatMessage({...chat,trustedSources:[{title:'Source',source:'Fixture',sourceUrl:'https://example.test/source'}]});
  assert.equal(getChatHistory().length,1);
});

function browserStore(records: Record<string,string>) {
  return { get length() { return Object.keys(records).length; }, key: (index:number) => Object.keys(records)[index] ?? null,
    getItem: (key:string) => records[key] ?? null, removeItem: (key:string) => { delete records[key]; } };
}
test('erasure commits current account data, preserves migration history and other accounts, and never resurrects old sources', async () => {
  const vault = await open();
  const journal = 'q_journal_entries_v1:account-a';
  const records = { [journal]: JSON.stringify([entry('old')]), 'q_journal_entries_v1:account-b': '["Other account"]', q_journal_entries_v1: '["Unknown owner"]', theme:'dark' };
  const session = { 'q-crm-draft-v1:account-a:mail:compose': '{}', 'q-crm-draft-v1:account-b:mail:compose': '{}' };
  await vault.migratePlaintextOnce(browserStore(records), [journal]);
  await saveJournalEntry(entry('new'));
  const originalMarker = vault.getItem('q_vault_migrations_v1:account-a');
  let notifications = 0;
  window.addEventListener('q-local-cleared', event => { assert.equal((event as CustomEvent).detail.owner,'account-a'); notifications++; });
  assert.deepEqual(await clearAccountPrivateData('account-a',[browserStore(records),browserStore(session)]), { retainedPlaintext:0, cleanupUnavailable:false });
  assert.equal(vault.getItem(journal),null);
  assert.equal(JSON.parse(vault.getItem('q_vault_migrations_v1:account-a')!)[journal],JSON.parse(originalMarker!)[journal]);
  assert.equal(records[journal],undefined); assert.equal(records['q_journal_entries_v1:account-b'],'["Other account"]');
  assert.equal(records.q_journal_entries_v1,'["Unknown owner"]'); assert.equal(records.theme,'dark');
  assert.equal(session['q-crm-draft-v1:account-a:mail:compose'],undefined);
  assert.equal(session['q-crm-draft-v1:account-b:mail:compose'],'{}'); assert.equal(notifications,1);
  vault.lock(); const reopened = await AccountVault.open('account-a',phrase,'unlock');
  await reopened.migratePlaintextOnce(browserStore(records),[journal]); assert.equal(reopened.getItem(journal),null);
});

test('failed erasure commits remove no plaintext and retain the encrypted records for retry', async () => {
  const vault=await open(); await saveJournalEntry(entry('original'));
  const records={'q_journal_entries_v1:account-a':'["Old source"]'};
  const put=IDBObjectStore.prototype.put; IDBObjectStore.prototype.put=()=>{throw new DOMException('Fixture quota','QuotaExceededError');};
  try { await assert.rejects(clearAccountPrivateData('account-a',[browserStore(records)]),{name:'QuotaExceededError'}); }
  finally { IDBObjectStore.prototype.put=put; }
  assert.equal(getJournalEntries()[0].id,'original'); assert.equal(records['q_journal_entries_v1:account-a'],'["Old source"]');
  assert.equal(vault.getItem('q_vault_migrations_v1:account-a'),null);
  assert.equal((await clearAccountPrivateData('account-a',[browserStore(records)])).retainedPlaintext,0);
});

test('erasure reports changed or inaccessible plaintext sources without deleting them or resurrecting encrypted data', async () => {
  const vault=await open(); await saveJournalEntry(entry('original'));
  const journal='q_journal_entries_v1:account-a'; let reads=0;
  const source={length:1,key:()=>journal,getItem:()=>++reads===1?'["Captured"]':'["Changed"]',removeItem:()=>assert.fail('Changed source must be retained')};
  const blocked={length:1,key:()=>{throw new Error('Unavailable browser store');},getItem:()=>null,removeItem:()=>assert.fail('Unavailable store')};
  assert.deepEqual(await clearAccountPrivateData('account-a',[source,blocked]),{retainedPlaintext:1,cleanupUnavailable:true});
  assert.equal(vault.getItem(journal),null);
  await assert.rejects(vault.migratePlaintextOnce(source,[journal]),PlaintextMigrationConflictError);
});

test('a delayed erasure for another owner fails before any browser cleanup', async () => {
  await open('account-b');
  const records={'q_journal_entries_v1:account-a':'["Private A"]'};
  await assert.rejects(clearAccountPrivateData('account-a',[browserStore(records)]),/matching account/);
  assert.equal(records['q_journal_entries_v1:account-a'],'["Private A"]');
});

test('erasure reports a newly created plaintext key that was absent before the encrypted commit', async () => {
  const vault=await open();
  const journal='q_journal_entries_v1:account-a'; let scans=0;
  const appearing={get length(){return scans++===0?0:1;},key:()=>journal,getItem:()=>'["Concurrent new source"]',removeItem:()=>assert.fail('A new source must not be removed without matching capture')};
  assert.deepEqual(await clearAccountPrivateData('account-a',[appearing]),{retainedPlaintext:1,cleanupUnavailable:false});
  assert.equal(vault.getItem(journal),null);
  await assert.rejects(vault.migratePlaintextOnce(appearing,[journal]),PlaintextMigrationConflictError);
});
