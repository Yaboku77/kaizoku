import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createTursoCache,
  isReadOnlyTursoToken,
  normalizeTursoHttpUrl,
  TURSO_SCHEMA_STATEMENTS,
} from '../src/api/turso.ts';

function createMockTursoFetch() {
  const apiCache = new Map();
  const animeMedia = new Map();
  const tmdbTable = new Map();
  const anizipTable = new Map();
  const calls = [];
  let schemaReady = false;
  let failNextWithNoSuchTable = false;

  const okResult = (cols = [], rows = []) => ({
    type: 'ok',
    response: { type: 'execute', result: { cols, rows } },
  });

  const cell = (val) => {
    if (val === null || val === undefined) return { type: 'null' };
    if (typeof val === 'number') {
      return Number.isInteger(val)
        ? { type: 'integer', value: String(val) }
        : { type: 'float', value: val };
    }
    return { type: 'text', value: String(val) };
  };

  const argVal = (arg) => {
    if (!arg || arg.type === 'null') return null;
    if (arg.type === 'integer' || arg.type === 'float') return Number(arg.value);
    return arg.value;
  };

  const impl = async (url, init) => {
    const body = JSON.parse(init.body);
    const reqs = body.requests.filter((r) => r.type === 'execute');
    calls.push({ url, headers: init.headers, stmts: reqs.map((r) => r.stmt) });

    const results = [];
    for (const req of reqs) {
      const sql = req.stmt.sql.trim();
      const args = (req.stmt.args || []).map(argVal);

      if (sql.startsWith('CREATE TABLE') || sql.startsWith('CREATE INDEX')) {
        schemaReady = true;
        results.push(okResult());
        continue;
      }

      if (failNextWithNoSuchTable || !schemaReady) {
        failNextWithNoSuchTable = false;
        results.push({ type: 'error', error: { message: 'no such table: api_cache' } });
        continue;
      }

      if (sql.startsWith('SELECT payload_json, expires_at, updated_at FROM api_cache')) {
        const row = apiCache.get(args[0]);
        results.push(
          okResult(
            [{ name: 'payload_json' }, { name: 'expires_at' }, { name: 'updated_at' }],
            row ? [[cell(row.payload_json), cell(row.expires_at), cell(row.updated_at)]] : []
          )
        );
      } else if (sql.startsWith('INSERT INTO api_cache')) {
        apiCache.set(args[0], {
          cache_key: args[0],
          category: args[1],
          payload_json: args[2],
          expires_at: args[3],
          updated_at: args[4],
        });
        results.push(okResult());
      } else if (sql.startsWith('SELECT detail_json, detail_expires_at, updated_at') && sql.includes('FROM anime_media')) {
        const row = animeMedia.get(args[0]);
        results.push(
          okResult(
            [{ name: 'detail_json' }, { name: 'detail_expires_at' }, { name: 'updated_at' }],
            row && row.detail_json
              ? [[cell(row.detail_json), cell(row.detail_expires_at), cell(row.updated_at)]]
              : []
          )
        );
      } else if (sql.startsWith('INSERT INTO anime_media (') && sql.includes('summary_json, detail_json')) {
        const id = args[0];
        const prev = animeMedia.get(id) || {};
        animeMedia.set(id, {
          anilist_id: id,
          mal_id: args[1] ?? prev.mal_id ?? null,
          title_romaji: args[2] ?? prev.title_romaji ?? null,
          title_english: args[3] ?? prev.title_english ?? null,
          title_native: args[4] ?? prev.title_native ?? null,
          cover_extra_large: args[13] ?? prev.cover_extra_large ?? null,
          cover_large: args[14] ?? prev.cover_large ?? null,
          banner_image: args[17] ?? prev.banner_image ?? null,
          summary_json: args[19] ?? prev.summary_json ?? null,
          detail_json: args[20] ?? prev.detail_json ?? null,
          summary_expires_at: Math.max(args[21] || 0, prev.summary_expires_at || 0),
          detail_expires_at: Math.max(args[22] || 0, prev.detail_expires_at || 0),
          updated_at: args[23],
        });
        results.push(okResult());
      } else if (sql.startsWith('INSERT INTO anime_media (anilist_id, mal_id')) {
        const id = args[0];
        const prev = animeMedia.get(id) || {};
        animeMedia.set(id, {
          ...prev,
          anilist_id: id,
          mal_id: prev.mal_id ?? args[1],
          updated_at: args[2],
        });
        results.push(okResult());
      } else if (sql.includes('FROM anime_media WHERE anilist_id = ?1 AND mal_id IS NOT NULL')) {
        const row = animeMedia.get(args[0]) || anizipTable.get(args[0]);
        results.push(
          okResult(
            [{ name: 'anilist_id' }, { name: 'mal_id' }],
            row?.mal_id ? [[cell(row.anilist_id), cell(row.mal_id)]] : []
          )
        );
      } else if (sql.includes('FROM anime_media WHERE mal_id = ?1')) {
        const hit =
          Array.from(animeMedia.values()).find((r) => r.mal_id === args[0]) ||
          Array.from(anizipTable.values()).find((r) => r.mal_id === args[0]);
        results.push(
          okResult(
            [{ name: 'anilist_id' }, { name: 'mal_id' }],
            hit ? [[cell(hit.anilist_id), cell(hit.mal_id)]] : []
          )
        );
      } else if (sql.startsWith('SELECT has_episodes, payload_json, expires_at, updated_at')) {
        const row = tmdbTable.get(args[0]);
        results.push(
          okResult(
            [
              { name: 'has_episodes' },
              { name: 'payload_json' },
              { name: 'expires_at' },
              { name: 'updated_at' },
            ],
            row
              ? [[cell(row.has_episodes), cell(row.payload_json), cell(row.expires_at), cell(row.updated_at)]]
              : []
          )
        );
      } else if (sql.startsWith('SELECT anilist_id, has_episodes, payload_json, expires_at, updated_at')) {
        const rows = [];
        for (const id of args) {
          const row = tmdbTable.get(id);
          if (row) {
            rows.push([
              cell(row.anilist_id),
              cell(row.has_episodes),
              cell(row.payload_json),
              cell(row.expires_at),
              cell(row.updated_at),
            ]);
          }
        }
        results.push(
          okResult(
            [
              { name: 'anilist_id' },
              { name: 'has_episodes' },
              { name: 'payload_json' },
              { name: 'expires_at' },
              { name: 'updated_at' },
            ],
            rows
          )
        );
      } else if (sql.startsWith('INSERT INTO tmdb_enrichment')) {
        const id = args[0];
        const prev = tmdbTable.get(id);
        const keepPrevFull = prev && prev.has_episodes === 1 && args[9] === 0;
        tmdbTable.set(id, {
          anilist_id: id,
          tmdb_id: args[1] ?? prev?.tmdb_id ?? null,
          logo_url: args[4] ?? prev?.logo_url ?? null,
          backdrop_url: args[5] ?? prev?.backdrop_url ?? null,
          episode_count: keepPrevFull ? prev.episode_count : args[8],
          has_episodes: Math.max(args[9], prev?.has_episodes || 0),
          payload_json: keepPrevFull ? prev.payload_json : args[12],
          expires_at: keepPrevFull ? prev.expires_at : args[13],
          updated_at: args[14],
        });
        results.push(okResult());
      } else if (sql.startsWith('SELECT payload_json, expires_at, updated_at') && sql.includes('FROM anizip_mappings')) {
        const row = anizipTable.get(args[0]);
        results.push(
          okResult(
            [{ name: 'payload_json' }, { name: 'expires_at' }, { name: 'updated_at' }],
            row ? [[cell(row.payload_json), cell(row.expires_at), cell(row.updated_at)]] : []
          )
        );
      } else if (sql.startsWith('INSERT INTO anizip_mappings')) {
        anizipTable.set(args[0], {
          anilist_id: args[0],
          mal_id: args[1],
          tmdb_id: args[2],
          poster_image: args[3],
          banner_image: args[4],
          fanart_image: args[5],
          episode_count: args[6],
          payload_json: args[7],
          expires_at: args[8],
          updated_at: args[9],
        });
        results.push(okResult());
      } else {
        results.push(okResult());
      }
    }

    return {
      ok: true,
      status: 200,
      json: async () => ({ results: [...results, { type: 'ok', response: { type: 'close' } }] }),
      text: async () => '',
    };
  };

  return {
    impl,
    calls,
    apiCache,
    animeMedia,
    tmdbTable,
    anizipTable,
    setSchemaReady: (v) => {
      schemaReady = v;
    },
  };
}

test('normalizeTursoHttpUrl converts libsql/wss URLs to /v2/pipeline HTTPS endpoints', () => {
  assert.equal(
    normalizeTursoHttpUrl('libsql://anikai-animekaizoku.aws-ap-south-1.turso.io'),
    'https://anikai-animekaizoku.aws-ap-south-1.turso.io/v2/pipeline'
  );
  assert.equal(
    normalizeTursoHttpUrl('https://example.turso.io/'),
    'https://example.turso.io/v2/pipeline'
  );
  assert.equal(normalizeTursoHttpUrl(''), '');
});

test('createTursoCache disables cleanly when URL or token is missing', async () => {
  const db = createTursoCache({ url: '', authToken: '' });
  assert.equal(db.isEnabled(), false);
  assert.equal(await db.ensureSchema(), false);
  assert.equal(await db.getApiCache('home-feed:false'), null);
});

test('self-heals missing tables via ensureSchema and supports exact api_cache JSON + SWR', async () => {
  const mock = createMockTursoFetch();
  mock.setSchemaReady(false);
  const db = createTursoCache({
    url: 'libsql://test.turso.io',
    authToken: 'tok.1.2',
    fetchImpl: mock.impl,
  });

  // First read hits "no such table" -> ensureSchema runs -> retries read
  assert.equal(await db.getApiCache('home-feed:false'), null);
  assert.ok(
    mock.calls.some((c) => c.stmts.length === TURSO_SCHEMA_STATEMENTS.length),
    'should execute schema creation'
  );

  const sampleFeed = {
    heroPage: { media: [{ id: 1, title: { english: 'One Piece' } }] },
  };
  await db.setApiCache('home-feed:false', 'home_feed', sampleFeed, 60_000);
  const hit = await db.getApiCache('home-feed:false', 60_000);
  assert.deepEqual(hit?.value, sampleFeed);
  assert.equal(hit?.isStale, false);

  // Force expired entry within stale window
  const raw = mock.apiCache.get('home-feed:false');
  raw.expires_at = Date.now() - 1000;
  const staleHit = await db.getApiCache('home-feed:false', 60_000);
  assert.deepEqual(staleHit?.value, sampleFeed);
  assert.equal(staleHit?.isStale, true);
});

test('anime_media stores images, preserves detail_json across summary upserts, and flags passed airing', async () => {
  const mock = createMockTursoFetch();
  mock.setSchemaReady(true);
  const db = createTursoCache({
    url: 'libsql://test.turso.io',
    authToken: 'tok.1.2',
    fetchImpl: mock.impl,
  });

  const fullAnime = {
    id: 21,
    idMal: 21,
    title: { romaji: 'ONE PIECE', english: 'One Piece', native: 'ワンピース' },
    coverImage: {
      extraLarge: 'https://img.example/xl.jpg',
      large: 'https://img.example/l.jpg',
      medium: 'https://img.example/m.jpg',
      color: '#f1c40f',
    },
    bannerImage: 'https://img.example/banner.jpg',
    status: 'RELEASING',
    popularity: 500000,
    nextAiringEpisode: {
      airingAt: Math.floor(Date.now() / 1000) - 60,
      timeUntilAiring: -60,
      episode: 1123,
    },
    characters: { edges: [] },
  };

  await db.upsertAnimeDetail(fullAnime, 60_000);
  const stored = mock.animeMedia.get(21);
  assert.equal(stored.cover_extra_large, 'https://img.example/xl.jpg');
  assert.equal(stored.banner_image, 'https://img.example/banner.jpg');
  assert.ok(stored.detail_json);

  // Later summary upsert must NOT wipe detail_json
  await db.upsertAnimeMediaBatch(
    [{ id: 21, title: { english: 'One Piece' }, coverImage: { large: 'https://img.example/l.jpg' } }],
    60_000
  );
  assert.ok(mock.animeMedia.get(21).detail_json);

  const detailHit = await db.getAnimeDetail(21, 60_000);
  assert.equal(detailHit?.value.id, 21);
  assert.equal(detailHit?.isStale, true, 'passed nextAiringEpisode should flag stale');

  // ID pair cross-lookup works from anime_media
  const pair = await db.resolveIdPair({ malId: 21 });
  assert.deepEqual(pair, { anilistId: 21, malId: 21 });
});

test('tmdb_enrichment supports batch lookup and prevents hero-only upsert from erasing full episodes', async () => {
  const mock = createMockTursoFetch();
  mock.setSchemaReady(true);
  const db = createTursoCache({
    url: 'libsql://test.turso.io',
    authToken: 'tok.1.2',
    fetchImpl: mock.impl,
  });

  const fullTmdb = {
    tmdbId: 37854,
    mediaType: 'tv',
    seasonNumber: 1,
    logoUrl: 'https://image.tmdb.org/t/p/w500/logo.png',
    backdropUrl: 'https://image.tmdb.org/t/p/original/bg.jpg',
    backdropSmallUrl: 'https://image.tmdb.org/t/p/original/bg.jpg',
    backdropSrcSet: null,
    artwork: { backdrops: [], posters: [], logos: [] },
    tagline: 'Set sail',
    tmdbOverview: 'Overview',
    episodes: {
      1: {
        episodeNumber: 1,
        name: "I'm Luffy!",
        overview: 'First ep',
        stillUrl: 'https://image.tmdb.org/t/p/w500/ep1.jpg',
        stillLargeUrl: 'https://image.tmdb.org/t/p/original/ep1.jpg',
        airDate: '1999-10-20',
        runtime: 24,
        voteAverage: 8.1,
      },
    },
    episodeCount: 1,
    fetchedAt: Date.now(),
  };

  await db.upsertTmdbEnrichment(21, fullTmdb, true, 60_000);

  // Subsequent hero-only write should not strip episode data
  const heroOnly = { ...fullTmdb, episodes: {}, episodeCount: undefined };
  await db.upsertTmdbEnrichment(21, heroOnly, false, 60_000);

  const epHit = await db.getTmdbEnrichment(21, true, 60_000);
  assert.ok(epHit?.value.episodes[1]);
  assert.equal(epHit?.value.logoUrl, fullTmdb.logoUrl);

  // Hero-only row (id=99) should NOT satisfy includeEpisodes=true, but SHOULD satisfy batch/hero lookup
  await db.upsertTmdbEnrichment(99, heroOnly, false, 60_000);
  assert.equal(await db.getTmdbEnrichment(99, true, 60_000), null);
  assert.ok(await db.getTmdbEnrichment(99, false, 60_000));

  const batch = await db.getTmdbEnrichmentBatch([21, 99, 999], 60_000);
  assert.equal(batch.size, 2);
  assert.ok(batch.get(21));
  assert.ok(batch.get(99));
});

test('read-only token sets canWrite=false and skips write HTTP requests while allowing reads', async () => {
  const mock = createMockTursoFetch();
  mock.setSchemaReady(true);
  mock.apiCache.set('home-feed:false', {
    cache_key: 'home-feed:false',
    category: 'home_feed',
    payload_json: JSON.stringify({ cached: true }),
    expires_at: Date.now() + 60_000,
    updated_at: Date.now(),
  });

  const roPayload = Buffer.from(JSON.stringify({ a: 'ro', iat: 1797571084 })).toString('base64url');
  const roToken = `eyJhbGciOiJFZERTQSJ9.${roPayload}.sig`;
  const rwPayload = Buffer.from(JSON.stringify({ a: 'rw', iat: 1797571084 })).toString('base64url');
  const rwToken = `eyJhbGciOiJFZERTQSJ9.${rwPayload}.sig`;

  assert.equal(isReadOnlyTursoToken(roToken), true);
  assert.equal(isReadOnlyTursoToken(rwToken), false);

  const db = createTursoCache({
    url: 'libsql://test.turso.io',
    authToken: roToken,
    fetchImpl: mock.impl,
  });

  assert.equal(db.isEnabled(), true);
  assert.equal(db.canWrite(), false);
  assert.equal(await db.ensureSchema(), false);

  await db.setApiCache('new-key', 'cat', { ok: true }, 60_000);
  await db.upsertAnimeDetail({ id: 999 }, 60_000);
  await db.upsertAnimeMediaBatch([{ id: 999 }], 60_000);
  await db.saveIdPair({ anilistId: 999, malId: 999 });
  await db.upsertTmdbEnrichment(
    999,
    {
      tmdbId: 1,
      mediaType: 'tv',
      seasonNumber: 1,
      logoUrl: null,
      backdropUrl: null,
      backdropSmallUrl: null,
      artwork: {},
      tagline: null,
      episodes: {},
    },
    false,
    60_000
  );
  await db.upsertAniZipMapping(
    999,
    {
      tmdbId: 1,
      malId: 1,
      posterImage: null,
      bannerImage: null,
      fanartImage: null,
      episodeCount: 0,
    },
    60_000
  );

  // Zero HTTP calls should have been made by any of the write/schema calls above
  assert.equal(mock.calls.length, 0);

  // Reads still work normally
  const hit = await db.getApiCache('home-feed:false');
  assert.deepEqual(hit?.value, { cached: true });
  assert.equal(mock.calls.length, 1);
});

test('gracefully swallows network errors instead of crashing callers', async () => {
  const db = createTursoCache({
    url: 'libsql://test.turso.io',
    authToken: 'tok.1.2',
    fetchImpl: async () => {
      throw new Error('Network down');
    },
  });

  assert.equal(await db.getApiCache('k'), null);
  assert.equal(await db.getAnimeDetail(1), null);
  assert.equal(await db.getTmdbEnrichment(1, true), null);
  assert.equal(await db.getAniZipMapping(1), null);
  await db.setApiCache('k', 'cat', { ok: true }, 1000);
});
