import type { UserMemoryProfile, LifeGuide, LivedExperienceStory, JournalEntry, ChatMessage, DailyMoodLog, SyncStatusState } from '../types';
import { DEFAULT_USER_PROFILE, INITIAL_LIFE_GUIDES, INITIAL_LIVED_EXPERIENCES, INITIAL_JOURNAL_ENTRIES } from '../data/initialData';
import { modifyPrivateItems, readPrivateItem, writePrivateItems } from './privatePersistence';
import { localDate, validWorkspace } from './premiumWorkspace';

const keys = {
  profile: 'q_user_profile_v1', guides: 'q_life_guides_v1', experiences: 'q_lived_experiences_v1',
  journal: 'q_journal_entries_v1', chat: 'q_chat_history_v1', moods: 'q_daily_mood_logs_v1', sync: 'q_sync_state_v1'
} as const;
const text = (value: unknown, maximum = 50_000): value is string => typeof value === 'string' && value.length <= maximum;
const strings = (value: unknown): value is string[] => Array.isArray(value) && value.length <= 1000 && value.every(item => text(item));
const object = (value: unknown): value is Record<string, any> => !!value && typeof value === 'object' && !Array.isArray(value);
const rating = (value: unknown) => Number.isInteger(value) && Number(value) >= 1 && Number(value) <= 5;
const identity = (value: unknown): value is Record<string, any> => object(value) && text(value.id, 160) && value.id.length > 0;
const day = (value: unknown) => text(value, 10) && /^\d{4}-\d{2}-\d{2}$/.test(value) && localDate(new Date(`${value}T12:00:00`)) === value;
function webLink(value:unknown):boolean {
  if (!text(value,2000)) return false;
  if (!value) return true;
  try { const url=new URL(value);return ['https:','http:'].includes(url.protocol)&&!url.username&&!url.password; }
  catch { return false; }
}
function invalid(): never { throw new Error('Private data could not be validated. Export a recovery copy before changing it.'); }
function parse<T>(raw: string | undefined | null, fallback: T): T {
  if (raw == null) return structuredClone(fallback);
  try { return JSON.parse(raw) as T; } catch { return invalid(); }
}
function capture<T>(value:T, valid:(value:unknown)=>boolean):T {
  const copy = structuredClone(value);
  if (!valid(copy)) invalid();
  return copy;
}
function scoped(base: string, owner:string): string {
  if (!owner) throw new Error('Unlock your account vault before accessing private data.');
  return `${base}:${owner}`;
}
function list<T>(value: unknown, valid: (item: any) => boolean): T[] {
  if (!Array.isArray(value) || value.length > 10000 || !value.every(valid) || new Set(value.map(item => item.id)).size !== value.length) invalid();
  return value as T[];
}
export const validMemoryProfile = (value: unknown): value is UserMemoryProfile => object(value)
  && Object.keys(value).every(field => Object.hasOwn(DEFAULT_USER_PROFILE, field))
  && ['name','pronouns','locationRegion','lifeStage'].every(field => text(value[field], 1000))
  && strings(value.identityTags) && strings(value.savedGoals) && typeof value.optInMemory === 'boolean'
  && typeof value.crmSyncConsent === 'boolean' && ['high','standard'].includes(value.privacyLevel);
export const validJournalEntry = (value: unknown): value is JournalEntry => identity(value) && day(value.date)
  && text(value.time, 100) && rating(value.moodRating) && strings(value.moodTags) && text(value.title, 1000)
  && text(value.content) && typeof value.isPrivate === 'boolean' && typeof value.synced === 'boolean' && text(value.updatedAt, 100);
export const validMoodLog = (value: unknown): value is DailyMoodLog => identity(value) && day(value.date) && rating(value.rating)
  && text(value.moodLabel, 100) && text(value.timestamp, 100) && (value.note === undefined || text(value.note)) && (value.tags === undefined || strings(value.tags));
export const validChatMessage = (value: unknown): value is ChatMessage => identity(value) && ['user','q_ai'].includes(value.sender)
  && text(value.text) && text(value.timestamp, 100) && (value.actionItems === undefined || strings(value.actionItems))
  && (value.category === undefined || text(value.category, 100)) && (value.isSaved === undefined || typeof value.isSaved === 'boolean')
  && (value.suggestedResources === undefined || Array.isArray(value.suggestedResources) && value.suggestedResources.length <= 100 && value.suggestedResources.every((item:any) => object(item) && text(item.title, 1000) && text(item.category, 100) && (item.link === undefined || webLink(item.link))))
  && (value.trustedSources === undefined || Array.isArray(value.trustedSources) && value.trustedSources.length <= 100 && value.trustedSources.every((item:any) => object(item) && text(item.title, 1000) && text(item.source, 1000) && (item.sourceUrl === undefined || webLink(item.sourceUrl))));
export const validLifeGuide = (value: unknown): value is LifeGuide => identity(value) && text(value.title, 1000) && text(value.summary)
  && ['healthcare','rights','social','mental_health','career','housing'].includes(value.category)
  && Array.isArray(value.steps) && value.steps.length <= 1000 && value.steps.every((step:any) => identity(step) && text(step.text) && typeof step.completed === 'boolean')
  && typeof value.savedOffline === 'boolean' && text(value.updatedAt, 100)
  && (value.keyContactsOrLinks === undefined || Array.isArray(value.keyContactsOrLinks) && value.keyContactsOrLinks.length <= 100 && value.keyContactsOrLinks.every((item:any) => object(item) && text(item.name, 1000) && text(item.detail, 2000)))
  && (value.aiGenerated === undefined || typeof value.aiGenerated === 'boolean') && (value.isBookmarked === undefined || typeof value.isBookmarked === 'boolean')
  && (value.bookmarkedStepId === undefined || text(value.bookmarkedStepId, 160)) && (value.lastReadAt === undefined || text(value.lastReadAt, 100))
  && (value.readProgressPct === undefined || Number.isFinite(value.readProgressPct) && value.readProgressPct >= 0 && value.readProgressPct <= 100);
export const validExperience = (value: unknown): value is LivedExperienceStory => identity(value) && text(value.title, 1000) && text(value.authorAlias, 1000)
  && strings(value.tags) && text(value.content) && strings(value.adviceKeyTakeaways) && Number.isFinite(value.upvotes)
  && value.upvotes >= 0 && typeof value.savedOffline === 'boolean' && text(value.category, 1000);
const seeded = <T extends {id:string}>(items: T[], seeds: T[]) => [...items, ...structuredClone(seeds.filter(seed => !items.some(item => item.id === seed.id)))];
const upsert = <T extends {id:string}>(items:T[], value:T):T[] => items.some(item => item.id === value.id) ? items.map(item => item.id === value.id ? value : item) : [value,...items];

function defaultSync(): SyncStatusState {
  return { isOnline: typeof navigator === 'undefined' || navigator.onLine, lastSyncedAt: null, pendingSyncCount: 0, syncMode: 'auto', cloudConnected: false };
}
async function mutate<T>(base: string, fallback: T, change: (current:T)=>T, owner:string):Promise<T> {
  const key = scoped(base, owner);
  const account = key.slice(base.length + 1), syncKey = scoped(keys.sync, account);
  let result:T;
  await modifyPrivateItems(key, current => {
    result = change(parse(current[key], fallback));
    const status = parse(current[syncKey], defaultSync());
    const count = Number.isSafeInteger(status?.pendingSyncCount) && status.pendingSyncCount >= 0 ? status.pendingSyncCount : 0;
    return { [key]: JSON.stringify(result), [syncKey]: JSON.stringify({ ...defaultSync(), pendingSyncCount: count + 1, lastSyncedAt: new Date().toLocaleTimeString() }) };
  });
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('q-local-change', { detail: { key } }));
  return result!;
}
function readList<T>(base:string, fallback:T[], valid:(item:any)=>boolean, owner:string) {
  return list<T>(parse(readPrivateItem(scoped(base, owner)), fallback), valid);
}
export function getMemoryProfile(owner:string):UserMemoryProfile {
  const result = { ...structuredClone(DEFAULT_USER_PROFILE), ...parse<Partial<UserMemoryProfile>>(readPrivateItem(scoped(keys.profile, owner)), {}) };
  if (!validMemoryProfile(result)) invalid();
  return result;
}
export async function saveMemoryProfile(profile:UserMemoryProfile, owner:string):Promise<UserMemoryProfile> {
  const value = capture(profile,validMemoryProfile);
  return mutate(keys.profile, DEFAULT_USER_PROFILE, () => value, owner);
}
export function getLifeGuides(owner:string) { return seeded(readList<LifeGuide>(keys.guides, [], validLifeGuide, owner), INITIAL_LIFE_GUIDES); }
export async function saveLifeGuide(guide:LifeGuide, owner:string) {
  const value = capture(guide,validLifeGuide);
  return mutate<LifeGuide[]>(keys.guides, [], current => upsert(seeded(list<LifeGuide>(current, validLifeGuide), INITIAL_LIFE_GUIDES), { ...value, updatedAt: new Date().toISOString() }), owner);
}
export async function deleteGeneratedLifeGuide(id:string, owner:string) {
  return mutate<LifeGuide[]>(keys.guides, [], current => seeded(list<LifeGuide>(current, validLifeGuide), INITIAL_LIFE_GUIDES).filter(guide => guide.id !== id || !guide.aiGenerated), owner);
}
async function modifyGuide(id:string, change:(guide:LifeGuide)=>LifeGuide, owner:string) {
  return mutate<LifeGuide[]>(keys.guides, [], current => seeded(list<LifeGuide>(current, validLifeGuide), INITIAL_LIFE_GUIDES).map(guide => guide.id === id ? change(guide) : guide), owner);
}
export function toggleGuideStep(id:string, stepId:string, owner:string) {
  return modifyGuide(id, guide => { const steps = guide.steps.map(step => step.id === stepId ? { ...step, completed: !step.completed } : step); return { ...guide, steps, readProgressPct: steps.length ? steps.filter(step => step.completed).length / steps.length * 100 : 0, lastReadAt: new Date().toISOString(), updatedAt: new Date().toISOString() }; }, owner);
}
export function bookmarkGuideProgress(id:string, stepId:string | undefined, owner:string) {
  return modifyGuide(id, guide => { const removing = guide.bookmarkedStepId === stepId; return { ...guide, bookmarkedStepId: removing ? undefined : stepId, isBookmarked: removing ? false : !!stepId || !!guide.isBookmarked, lastReadAt: new Date().toISOString(), updatedAt: new Date().toISOString() }; }, owner);
}
export function toggleGuideBookmark(id:string, owner:string) {
  return modifyGuide(id, guide => ({ ...guide, isBookmarked: !guide.isBookmarked, bookmarkedStepId: guide.isBookmarked ? undefined : guide.bookmarkedStepId, updatedAt: new Date().toISOString() }), owner);
}
export function getLivedExperiences(owner:string) { return seeded(readList<LivedExperienceStory>(keys.experiences, [], validExperience, owner), INITIAL_LIVED_EXPERIENCES); }
export async function addLivedExperience(story:LivedExperienceStory, owner:string) {
  const value = capture(story,validExperience);
  return mutate<LivedExperienceStory[]>(keys.experiences, [], current => upsert(seeded(list<LivedExperienceStory>(current, validExperience), INITIAL_LIVED_EXPERIENCES), value), owner);
}
export function toggleSaveLivedExperience(id:string, owner:string) {
  return mutate<LivedExperienceStory[]>(keys.experiences, [], current => seeded(list<LivedExperienceStory>(current, validExperience), INITIAL_LIVED_EXPERIENCES).map(story => story.id === id ? { ...story, savedOffline: !story.savedOffline } : story), owner);
}
export function getJournalEntries(owner:string) { return readList<JournalEntry>(keys.journal, INITIAL_JOURNAL_ENTRIES, validJournalEntry, owner); }
export async function saveJournalEntry(entry:JournalEntry, owner:string) {
  const value = capture(entry,validJournalEntry);
  return mutate<JournalEntry[]>(keys.journal, INITIAL_JOURNAL_ENTRIES, current => upsert(list<JournalEntry>(current, validJournalEntry), { ...value, updatedAt: new Date().toISOString() }), owner);
}
export function deleteJournalEntry(id:string, owner:string) { return mutate<JournalEntry[]>(keys.journal, INITIAL_JOURNAL_ENTRIES, current => list<JournalEntry>(current, validJournalEntry).filter(entry => entry.id !== id), owner); }
export function getDailyMoodLogs(owner:string) { return readList<DailyMoodLog>(keys.moods, [], validMoodLog, owner); }
export async function saveDailyMoodLog(log:DailyMoodLog, owner:string) {
  const value = capture(log,validMoodLog);
  return mutate<DailyMoodLog[]>(keys.moods, [], current => [value, ...list<DailyMoodLog>(current, validMoodLog).filter(item => item.date !== value.date)], owner);
}
export function getPastWeekMoodLogs(owner:string) {
  const records = getDailyMoodLogs(owner), dates = new Set<string>(), today = new Date();
  for (let offset=0;offset<7;offset++) dates.add(localDate(new Date(today.getFullYear(), today.getMonth(), today.getDate()-offset)));
  return records.filter(record => dates.has(record.date)).sort((a,b) => a.date.localeCompare(b.date));
}
export function getChatHistory(owner:string) { return readList<ChatMessage>(keys.chat, [], validChatMessage, owner); }
export async function saveChatMessage(message:ChatMessage, owner:string) {
  const value = capture(message,validChatMessage);
  return mutate<ChatMessage[]>(keys.chat, [], current => [...list<ChatMessage>(current, validChatMessage).filter(item => item.id !== value.id), value], owner);
}
export function clearChatHistory(owner:string) { return mutate<ChatMessage[]>(keys.chat, [], () => [], owner); }
export function getSyncStatus(owner:string):SyncStatusState { return parse(readPrivateItem(scoped(keys.sync, owner)), defaultSync()); }

export type ProgrammeProgress = { id:string; completed:number[]; notes:Record<string,string> };
export const validProgrammeProgress = (value:unknown):value is ProgrammeProgress => identity(value)
  && Array.isArray(value.completed) && value.completed.length <= 1000 && value.completed.every((index:unknown) => Number.isSafeInteger(index) && Number(index) >= 0 && Number(index) < 1000)
  && object(value.notes) && Object.keys(value.notes).length <= 1000 && Object.entries(value.notes).every(([key,note]) => /^\d{1,3}$/.test(key) && text(note))
  && Object.keys(value).every(key => ['id','completed','notes'].includes(key));
export function getProgrammeProgress(owner:string) { return readList<ProgrammeProgress>('q_programmes_v1', [], validProgrammeProgress, owner); }
export async function saveProgrammeProgress(value:ProgrammeProgress, owner:string) {
  const captured = capture(value,validProgrammeProgress);
  return mutate<ProgrammeProgress[]>('q_programmes_v1', [], current => upsert(list<ProgrammeProgress>(current, validProgrammeProgress), captured), owner);
}
export async function saveProgrammeProgressList(values:ProgrammeProgress[], expected:string, owner:string) {
  const captured=structuredClone(list<ProgrammeProgress>(values,validProgrammeProgress));
  return mutate<ProgrammeProgress[]>('q_programmes_v1',[], current => {
    if (JSON.stringify(current) !== expected) throw new Error('Saved programme progress changed. Export your answers before reloading the saved copy.');
    return captured;
  },owner);
}
export async function markSynced(owner:string):Promise<SyncStatusState> {
  const result = { ...defaultSync(), lastSyncedAt: new Date().toLocaleTimeString() };
  await writePrivateItems({ [scoped(keys.sync, owner)]: JSON.stringify(result) });
  if(typeof window!=='undefined')window.dispatchEvent(new CustomEvent('q-local-change',{detail:{owner}}));
  return result;
}
export function exportAppDataJSON(owner:string):string {
  if (!owner) invalid();
  const workspace = parse<unknown>(readPrivateItem(scoped('q_premium_workspace_v1', owner)), null);
  if (workspace !== null && !validWorkspace(workspace)) invalid();
  return JSON.stringify({ version:'2.0.0', exportedAt:new Date().toISOString(), accountScope:owner,
    profile:getMemoryProfile(owner), guides:getLifeGuides(owner), experiences:getLivedExperiences(owner), journal:getJournalEntries(owner),
    moodLogs:getDailyMoodLogs(owner), chat:getChatHistory(owner), programmes:getProgrammeProgress(owner), premiumWorkspace:workspace }, null, 2);
}
export async function importAppDataJSON(json:string, owner:string):Promise<boolean> {
  try {
    if (!owner || new Blob([json]).size > 2 * 1024 * 1024) return false;
    const value = JSON.parse(json);
    if (!object(value) || !['1.0.0','2.0.0'].includes(value.version) || Object.keys(value).some(key => !['version','exportedAt','accountScope','profile','guides','experiences','journal','moodLogs','chat','programmes','premiumWorkspace'].includes(key))) return false;
    if (value.accountScope != null && value.accountScope !== owner) return false;
    const changes:Record<string,string> = {};
    if (value.profile !== undefined) { if (!validMemoryProfile(value.profile)) return false; changes[scoped(keys.profile,owner)] = JSON.stringify(value.profile); }
    const arrays = [['guides',keys.guides,validLifeGuide],['experiences',keys.experiences,validExperience],['journal',keys.journal,validJournalEntry],['moodLogs',keys.moods,validMoodLog],['chat',keys.chat,validChatMessage],['programmes','q_programmes_v1',validProgrammeProgress]] as const;
    for (const [field,key,valid] of arrays) if (value[field] !== undefined) changes[scoped(key,owner)] = JSON.stringify(list(value[field],valid));
    if (value.premiumWorkspace != null) { if (!validWorkspace(value.premiumWorkspace)) return false; changes[scoped('q_premium_workspace_v1',owner)] = JSON.stringify(value.premiumWorkspace); }
    if (!Object.keys(changes).length) return false;
    changes[scoped(keys.sync,owner)] = JSON.stringify(defaultSync());
    // A deliberate restore must not be uploaded or replaced by an automatic
    // cloud run using the old baseline. The user can re-enable continuity.
    changes[scoped('q_continuity_v1',owner)] = JSON.stringify({ enabled:false, kinds:['guides','programmes'], baseline:null, last:null });
    // One transaction restores the entire backup, or no category changes.
    await writePrivateItems(changes);
    if (typeof window !== 'undefined') { window.dispatchEvent(new CustomEvent('q-backup-imported', { detail: { owner } })); window.dispatchEvent(new Event('q-local-change')); }
    return true;
  } catch { return false; }
}

// Capture ownership when a screen mounts, not when a delayed callback fires.
export function encryptedStorageFor(owner:string) {
  if (!owner || !/^[a-zA-Z0-9-]{1,128}$/.test(owner)) throw new Error('A signed-in account is required for private storage.');
  return {
    getMemoryProfile:()=>getMemoryProfile(owner), saveMemoryProfile:(value:UserMemoryProfile)=>saveMemoryProfile(value,owner),
    getLifeGuides:()=>getLifeGuides(owner), saveLifeGuide:(value:LifeGuide)=>saveLifeGuide(value,owner),
    deleteGeneratedLifeGuide:(id:string)=>deleteGeneratedLifeGuide(id,owner), toggleGuideStep:(id:string,step:string)=>toggleGuideStep(id,step,owner),
    bookmarkGuideProgress:(id:string,step?:string)=>bookmarkGuideProgress(id,step,owner), toggleGuideBookmark:(id:string)=>toggleGuideBookmark(id,owner),
    getLivedExperiences:()=>getLivedExperiences(owner), addLivedExperience:(value:LivedExperienceStory)=>addLivedExperience(value,owner), toggleSaveLivedExperience:(id:string)=>toggleSaveLivedExperience(id,owner),
    getJournalEntries:()=>getJournalEntries(owner), saveJournalEntry:(value:JournalEntry)=>saveJournalEntry(value,owner), deleteJournalEntry:(id:string)=>deleteJournalEntry(id,owner),
    getDailyMoodLogs:()=>getDailyMoodLogs(owner), saveDailyMoodLog:(value:DailyMoodLog)=>saveDailyMoodLog(value,owner), getPastWeekMoodLogs:()=>getPastWeekMoodLogs(owner),
    getChatHistory:()=>getChatHistory(owner), saveChatMessage:(value:ChatMessage)=>saveChatMessage(value,owner), clearChatHistory:()=>clearChatHistory(owner),
    getProgrammeProgress:()=>getProgrammeProgress(owner), saveProgrammeProgress:(value:ProgrammeProgress)=>saveProgrammeProgress(value,owner), saveProgrammeProgressList:(values:ProgrammeProgress[],expected:string)=>saveProgrammeProgressList(values,expected,owner),
    getSyncStatus:()=>getSyncStatus(owner), markSynced:()=>markSynced(owner), exportAppDataJSON:()=>exportAppDataJSON(owner), importAppDataJSON:(json:string)=>importAppDataJSON(json,owner)
  };
}
