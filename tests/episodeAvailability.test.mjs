import assert from 'node:assert/strict';
import test from 'node:test';
import { airedLimit, mergeEpisodes, trackFlags, nearestEpisode } from '../src/api/episodeAvailability.ts';

test('season totals, stale schedules and premieres do not create future episodes', () => {
  const show = { episodes: 24, nextAiringEpisode: { episode: 5, airingAt: 110 } };
  assert.equal(airedLimit(show, 100), 4);
  assert.equal(airedLimit(show, 110), 5);
  assert.equal(airedLimit({ ...show, status: 'NOT_YET_RELEASED' }, 115), 0);
  assert.equal(airedLimit({ nextAiringEpisode: { episode: 1, airingAt: 120 } }, 100), 0);
  assert.equal(airedLimit({ status: 'RELEASING' }), null);
});

test('merges real track flags, excluding holes, placeholders, invalid numbers and future episodes', () => {
  const entries = mergeEpisodes({ limit: 6 }, [
    { number: 1, hasSub: true }, { number: 2, hasDub: false, hasSub: false }, { number: 3 },
    { number: 4, selfHosted: true }, { number: 5, selfHostedDub: true }, { number: 6 },
    { number: 7, hasSub: true }, { number: 1.5, hasSub: true },
  ], 10, [trackFlags(1, ['dub']), trackFlags(3, ['hsub']), trackFlags(6, ['unknown']), trackFlags(7, ['ssub'])]);
  assert.deepEqual(entries, [
    { number: 1, sub: true, dub: true },
    { number: 3, sub: true, dub: false },
    { number: 4, sub: true, dub: false },
    { number: 5, sub: false, dub: true },
  ]);
  assert.equal(nearestEpisode(entries.map(e => e.number), 6), 5);
  assert.equal(nearestEpisode([1, 3, 5], 2), 1);
  assert.equal(nearestEpisode([], 12), 0);
});

test('a completed provider index without per-row flags retains only its actual episode IDs', () => {
  const entries = mergeEpisodes({ limit: 12, finished: true }, [{ number: 1 }, { number: 4 }], 1, []);
  assert.deepEqual(entries, [{ number: 1, sub: true, dub: true }, { number: 4, sub: true, dub: false }]);
  assert.deepEqual(mergeEpisodes({ limit: null }, [], 0, []), []);
})
