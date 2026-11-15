import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { AccountVault } from '../src/services/accountVault';
import { activatePrivateVault, deactivatePrivateVault } from '../src/services/privatePersistence';
import * as storage from '../src/services/encryptedAppStorage';
import type { JournalEntry, LifeGuide } from '../src/types';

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
  await open();await saveJournalEntry(entry('original'));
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
  assert.equal(await importAppDataJSON(JSON.stringify(replacement)),true);
  assert.equal(getMemoryProfile().name,'Restored');assert.deepEqual(getJournalEntries().map(item=>item.id),['restored']);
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
