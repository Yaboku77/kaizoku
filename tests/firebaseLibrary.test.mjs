import assert from 'node:assert/strict';
import test from 'node:test';
import { accountStorageKey, mergeCloudEntries, readCloudLibrary } from '../src/api/firebaseLibrary.ts';

test('restores legacy lists over 20 items and converts zero-based history and Firestore timestamps', () => {
  const rows = Array.from({ length: 28 }, (_, i) => ({
    animeId: String(i + 1), animeTitle: 'Saved title', status: i % 2 ? 'Finished' : 'On hold',
    score: 84, savedAt: { seconds: 120, nanoseconds: 500000000 },
  }));
  const { watchlist, history } = readCloudLibrary(rows, [
    { ...rows[20], episodeIndex: 4, progress: 100, duration: 1200 },
    { animeId: 'invalid' },
  ]);
  assert.equal(Object.keys(watchlist).length, 28);
  assert.equal(watchlist[28].status, 'COMPLETED');
  assert.equal(watchlist[21].status, 'PAUSED');
  assert.equal(watchlist[21].anime.averageScore, 84);
  assert.equal(watchlist[21].score, 0);
  assert.equal(history.length, 1);
  assert.equal(history[0].watchedAt, 120500);
  assert.equal(history[0].episode, 5);
  assert.equal(history[0].watchedSeconds, 100);
});

test('retains richer local fields absent from old documents and edits or removals during a read', () => {
  const rows = [1, 2, 3].map(animeId => ({ animeId, status: 'Planning', savedAt: { seconds: 1 } }));
  const initial = readCloudLibrary(rows, []).watchlist;
  initial[2].favorite = true;
  const current = { ...initial, 1: { ...initial[1], status: 'DROPPED' } };
  delete current[3];
  const remote = readCloudLibrary(rows.map(row => ({ ...row, status: 'Watching', savedAt: { seconds: 2 } })),
    [], initial).watchlist;
  const result = mergeCloudEntries(initial, current, Object.values(remote), e => e.updatedAt);
  assert.equal(result[1].status, 'DROPPED');
  assert.equal(result[2].status, 'WATCHING');
  assert.equal(result[2].favorite, true);
  assert.equal(result[3], undefined);
  assert.equal(new Set([null, 'guest', 'other'].map(uid => accountStorageKey('history', uid))).size, 3);
});
