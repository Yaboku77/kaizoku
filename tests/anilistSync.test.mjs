import assert from 'node:assert/strict';
import test from 'node:test';
import {
  deleteAniListWatchlistEntry,
  extractAniListToken,
  fetchAniListViewerProfile,
  fetchAniListWatchlist,
  mapAniListStatusToWatchlist,
  mapWatchlistStatusToAniList,
  saveAniListWatchlistEntry,
  syncAniListEpisodeProgress,
} from '../src/api/anilistSync.ts';

function mockFetch(routes) {
  const calls = [];
  const impl = async (_url, init) => {
    const body = JSON.parse(init.body);
    calls.push({ headers: init.headers, query: body.query, variables: body.variables });
    for (const [pattern, responder] of routes) {
      if (body.query.includes(pattern)) {
        const res = typeof responder === 'function' ? responder(body.variables, calls.length) : responder;
        return {
          ok: true,
          status: 200,
          json: async () => ({ data: res }),
        };
      }
    }
    throw new Error(`Unexpected GraphQL query: ${body.query}`);
  };
  return { impl, calls };
}

test('extractAniListToken handles raw tokens, Bearer prefixes, and OAuth redirect URLs', () => {
  assert.equal(extractAniListToken('  abc.def.ghi  '), 'abc.def.ghi');
  assert.equal(extractAniListToken('Bearer tok_123'), 'tok_123');
  assert.equal(
    extractAniListToken('https://anilist.co/api/v2/oauth/pin#access_token=jwt_token_here&token_type=Bearer&expires_in=31536000'),
    'jwt_token_here'
  );
  assert.equal(extractAniListToken('"quoted_tok"'), 'quoted_tok');
});

test('maps AniList statuses <-> Kaizoku WatchlistStatus bidirectionally', () => {
  assert.equal(mapAniListStatusToWatchlist('CURRENT'), 'WATCHING');
  assert.equal(mapAniListStatusToWatchlist('REPEATING'), 'REWATCHING');
  assert.equal(mapAniListStatusToWatchlist('PLANNING'), 'PLANNING');
  assert.equal(mapWatchlistStatusToAniList('WATCHING'), 'CURRENT');
  assert.equal(mapWatchlistStatusToAniList('REWATCHING'), 'REPEATING');
  assert.equal(mapWatchlistStatusToAniList('COMPLETED'), 'COMPLETED');
});

test('fetchAniListViewerProfile returns full viewer profile and rejects invalid token', async () => {
  const { impl } = mockFetch([
    ['Viewer', { Viewer: { id: 99, name: 'Luffy', avatar: { large: 'L', medium: 'M' } } }],
  ]);
  const viewer = await fetchAniListViewerProfile('tok_ok', impl);
  assert.equal(viewer.id, 99);
  assert.equal(viewer.name, 'Luffy');

  const empty = mockFetch([['Viewer', { Viewer: null }]]);
  await assert.rejects(fetchAniListViewerProfile('tok_bad', empty.impl), /Invalid AniList token/);
});

test('fetchAniListWatchlist hydrates entries, favorites, and prioritizes standard status lists over custom lists', async () => {
  const sampleMedia = {
    id: 21,
    title: { romaji: 'One Piece', english: 'One Piece' },
    coverImage: { large: 'c.jpg' },
    format: 'TV',
    status: 'RELEASING',
    episodes: null,
    popularity: 500000,
  };
  const { impl } = mockFetch([
    [
      'MediaListCollection',
      {
        MediaListCollection: {
          lists: [
            {
              status: 'CURRENT',
              isCustomList: false,
              entries: [
                {
                  id: 1,
                  status: 'CURRENT',
                  progress: 1100,
                  score: 9.5,
                  notes: 'Peak',
                  updatedAt: 1700000000,
                  media: sampleMedia,
                },
              ],
            },
            {
              status: null,
              isCustomList: true,
              entries: [
                {
                  id: 2,
                  status: 'PLANNING',
                  progress: 0,
                  score: 0,
                  notes: 'Custom',
                  updatedAt: 1600000000,
                  media: sampleMedia,
                },
              ],
            },
          ],
        },
      },
    ],
    [
      'favourites',
      {
        User: {
          favourites: {
            anime: {
              pageInfo: { hasNextPage: false },
              nodes: [{ id: 21 }],
            },
          },
        },
      },
    ],
  ]);

  const list = await fetchAniListWatchlist('tok', 99, impl);
  assert.equal(list[21].status, 'WATCHING');
  assert.equal(list[21].progress, 1100);
  assert.equal(list[21].score, 9.5);
  assert.equal(list[21].favorite, true);
  assert.equal(list[21].notes, 'Peak');
});

test('saveAniListWatchlistEntry converts score to scoreRaw and only toggles favorite when changed', async () => {
  const { impl, calls } = mockFetch([
    [
      'SaveMediaListEntry',
      {
        SaveMediaListEntry: {
          id: 7,
          status: 'COMPLETED',
          progress: 24,
          score: 8.5,
          notes: 'Great',
        },
      },
    ],
    ['isFavourite', { Media: { isFavourite: false } }],
    ['ToggleFavourite', { ToggleFavourite: { anime: { nodes: [{ id: 5 }] } } }],
  ]);

  const res = await saveAniListWatchlistEntry(
    'tok',
    { mediaId: 5, status: 'COMPLETED', progress: 24, score: 8.5, notes: 'Great', favorite: true },
    impl
  );
  assert.equal(res.status, 'COMPLETED');
  assert.equal(res.favorite, true);
  assert.equal(calls[0].variables.scoreRaw, 85);
  assert.equal(calls[0].variables.status, 'COMPLETED');
  assert.equal(calls.length, 3);
});

test('deleteAniListWatchlistEntry skips deletion if no remote entry exists and deletes when present', async () => {
  const noEntry = mockFetch([['mediaListEntry', { Media: { mediaListEntry: null } }]]);
  await deleteAniListWatchlistEntry('tok', 10, noEntry.impl);
  assert.equal(noEntry.calls.length, 1);

  const hasEntry = mockFetch([
    ['mediaListEntry', { Media: { mediaListEntry: { id: 555 } } }],
    ['DeleteMediaListEntry', { DeleteMediaListEntry: { deleted: true } }],
  ]);
  const res = await deleteAniListWatchlistEntry('tok', 10, hasEntry.impl);
  assert.equal(res.deleted, true);
  assert.equal(hasEntry.calls[1].variables.id, 555);
});

test('syncAniListEpisodeProgress advances progress, converts PLANNING->CURRENT and final episode->COMPLETED', async () => {
  const planningToWatching = mockFetch([
    ['mediaListEntry', { Media: { episodes: 12, mediaListEntry: { id: 1, status: 'PLANNING', progress: 0 } } }],
    ['SaveMediaListEntry', { SaveMediaListEntry: { id: 1, status: 'CURRENT', progress: 1, score: 0 } }],
  ]);
  const r1 = await syncAniListEpisodeProgress('tok', { mediaId: 100, episode: 1 }, planningToWatching.impl);
  assert.equal(r1.synced, true);
  assert.equal(r1.status, 'WATCHING');
  assert.equal(r1.progress, 1);

  const finalEp = mockFetch([
    ['mediaListEntry', { Media: { episodes: 12, mediaListEntry: { id: 1, status: 'CURRENT', progress: 11 } } }],
    ['SaveMediaListEntry', { SaveMediaListEntry: { id: 1, status: 'COMPLETED', progress: 12, score: 0 } }],
  ]);
  const r2 = await syncAniListEpisodeProgress('tok', { mediaId: 100, episode: 12 }, finalEp.impl);
  assert.equal(r2.synced, true);
  assert.equal(r2.status, 'COMPLETED');
  assert.equal(r2.progress, 12);

  const alreadyWatched = mockFetch([
    ['mediaListEntry', { Media: { episodes: 12, mediaListEntry: { id: 1, status: 'CURRENT', progress: 8 } } }],
  ]);
  const r3 = await syncAniListEpisodeProgress('tok', { mediaId: 100, episode: 5 }, alreadyWatched.impl);
  assert.equal(r3.synced, false);
  assert.equal(r3.skipped, true);
  assert.equal(alreadyWatched.calls.length, 1);
});
