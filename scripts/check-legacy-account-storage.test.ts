import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import * as storage from '../src/services/storage';
import type { LivedExperienceStory } from '../src/types';

const records = new Map<string, string>();
const story: LivedExperienceStory = {
  id: 'pending-fixture', title: 'Private reflection', authorAlias: 'Fixture',
  category: 'Family', tags: ['Pending moderation'], content: 'Account A only',
  adviceKeyTakeaways: [], upvotes: 0, savedOffline: true
};
beforeEach(() => {
  records.clear();
  Object.defineProperty(globalThis, 'window', { configurable: true, value: new EventTarget() });
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: (key: string) => records.get(key) ?? null,
    setItem: (key: string, value: string) => records.set(key, value)
  } });
  storage.setStorageUser('account-a');
});

test('a failed reflection request finishing after an account switch keeps the draft with its original owner', async () => {
  const originalOwner = 'account-a';
  let finish!: () => void;
  const request = new Promise<void>(resolve => { finish = resolve; });
  const fallback = request.then(() => storage.addLivedExperience(story, originalOwner));
  storage.setStorageUser('account-b');
  finish(); await fallback;
  assert.equal(storage.getLivedExperiences('account-a').find(item => item.id === story.id)?.content, story.content);
  assert.equal(storage.getLivedExperiences('account-b').some(item => item.id === story.id), false);
  assert.equal(storage.getSyncStatus('account-a').pendingSyncCount, 1);
  assert.equal(storage.getSyncStatus('account-b').pendingSyncCount, 0);
  assert.equal(records.has('q_lived_experiences_v1'), false);
});

test('explicit-owner profile, journal and mood writes never touch the current account sync counter', () => {
  storage.setStorageUser('account-b');
  storage.saveMemoryProfile({ ...storage.getMemoryProfile('account-b'), name: 'Private B' }, 'account-b');
  storage.saveMemoryProfile({ ...storage.getMemoryProfile('account-a'), name: 'Private A' }, 'account-a');
  storage.saveJournalEntry({ id: 'journal-a', date: '2026-11-15', time: '12:00', moodRating: 3, moodTags: [], title: 'A', content: 'A', isPrivate: true, synced: false, updatedAt: '2026-11-15T12:00:00Z' }, 'account-a');
  storage.saveDailyMoodLog({ id: 'mood-a', date: '2026-11-15', rating: 3, moodLabel: 'Okay', timestamp: '2026-11-15T12:00:00Z', tags: [], note: 'A' }, 'account-a');
  assert.equal(storage.getSyncStatus('account-a').pendingSyncCount, 3);
  assert.equal(storage.getSyncStatus('account-b').pendingSyncCount, 1);
  storage.markSynced('account-a');
  assert.equal(storage.getSyncStatus('account-a').pendingSyncCount, 0);
  assert.equal(storage.getSyncStatus('account-b').pendingSyncCount, 1);
});

test('bookmarking and restoring for an explicit owner leave other account records unchanged', () => {
  storage.addLivedExperience(story, 'account-a');
  storage.setStorageUser('account-b');
  storage.toggleSaveLivedExperience(story.id, 'account-a');
  const beforeB = storage.exportAppDataJSON('account-b');
  assert.equal(storage.getLivedExperiences('account-a').find(item => item.id === story.id)?.savedOffline, false);
  assert.equal(storage.importAppDataJSON(JSON.stringify({ version: '2.0.0', accountScope: 'account-a', chat: [] }), 'account-a'), true);
  assert.equal(storage.getSyncStatus('account-a').pendingSyncCount, 0);
  assert.equal(storage.getSyncStatus('account-b').pendingSyncCount, 0);
  assert.deepEqual(JSON.parse(storage.exportAppDataJSON('account-b')).experiences, JSON.parse(beforeB).experiences);
  assert.equal(records.has('q_sync_state_v1:account-b'), false);
});
