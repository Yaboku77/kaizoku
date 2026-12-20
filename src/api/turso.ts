export type SqlArgValue = string | number | boolean | null | undefined;

export interface TursoAnimeRecord {
  id: number;
  idMal?: number | null;
  title?: {
    romaji?: string | null;
    english?: string | null;
    native?: string | null;
  } | null;
  format?: string | null;
  status?: string | null;
  episodes?: number | null;
  season?: string | null;
  seasonYear?: number | null;
  averageScore?: number | null;
  popularity?: number | null;
  isAdult?: boolean | null;
  coverImage?: {
    extraLarge?: string | null;
    large?: string | null;
    medium?: string | null;
    color?: string | null;
  } | null;
  bannerImage?: string | null;
  trailer?: {
    thumbnail?: string | null;
  } | null;
  nextAiringEpisode?: {
    airingAt: number;
  } | null;
}

export interface TursoTmdbRecord {
  tmdbId: number | null;
  mediaType: 'tv' | 'movie';
  seasonNumber: number | null;
  logoUrl: string | null;
  backdropUrl: string | null;
  backdropSmallUrl: string | null;
  artwork: unknown;
  tagline: string | null;
  episodes: Record<number, unknown>;
  episodeCount?: number;
}

export interface TursoAniZipRecord {
  tmdbId: number | null;
  malId: number | null;
  posterImage: string | null;
  bannerImage: string | null;
  fanartImage: string | null;
  episodeCount: number;
}

export interface TursoConfig {
  url?: string | null;
  authToken?: string | null;
  readOnly?: boolean;
  fetchImpl?: typeof fetch;
  readTimeoutMs?: number;
  writeTimeoutMs?: number;
}

export interface TursoCacheHit<T> {
  value: T;
  isStale: boolean;
  updatedAt: number;
  expiresAt: number;
}

interface HranaCell {
  type: 'null' | 'integer' | 'float' | 'text' | 'blob';
  value?: string | number;
  base64?: string;
}

interface HranaResult {
  cols: Array<{ name: string; decltype?: string | null }>;
  rows: HranaCell[][];
}

interface HranaStepResult {
  type: 'ok' | 'error';
  response?: {
    type: string;
    result?: HranaResult;
  };
  error?: {
    message?: string;
    code?: string;
  };
}

export const TURSO_SCHEMA_STATEMENTS: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS api_cache (
    cache_key TEXT PRIMARY KEY,
    category TEXT NOT NULL,
    payload_json TEXT NOT NULL,
    expires_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_api_cache_category ON api_cache(category)`,
  `CREATE INDEX IF NOT EXISTS idx_api_cache_expires ON api_cache(expires_at)`,
  `CREATE TABLE IF NOT EXISTS anime_media (
    anilist_id INTEGER PRIMARY KEY,
    mal_id INTEGER,
    title_romaji TEXT,
    title_english TEXT,
    title_native TEXT,
    format TEXT,
    status TEXT,
    episodes INTEGER,
    season TEXT,
    season_year INTEGER,
    average_score INTEGER,
    popularity INTEGER,
    is_adult INTEGER NOT NULL DEFAULT 0,
    cover_extra_large TEXT,
    cover_large TEXT,
    cover_medium TEXT,
    cover_color TEXT,
    banner_image TEXT,
    trailer_thumbnail TEXT,
    summary_json TEXT,
    detail_json TEXT,
    summary_expires_at INTEGER NOT NULL DEFAULT 0,
    detail_expires_at INTEGER NOT NULL DEFAULT 0,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_anime_media_mal ON anime_media(mal_id)`,
  `CREATE INDEX IF NOT EXISTS idx_anime_media_popularity ON anime_media(popularity DESC)`,
  `CREATE TABLE IF NOT EXISTS tmdb_enrichment (
    anilist_id INTEGER PRIMARY KEY,
    tmdb_id INTEGER,
    media_type TEXT NOT NULL,
    season_number INTEGER,
    logo_url TEXT,
    backdrop_url TEXT,
    backdrop_small_url TEXT,
    tagline TEXT,
    episode_count INTEGER,
    has_episodes INTEGER NOT NULL DEFAULT 0,
    artwork_json TEXT,
    episodes_json TEXT,
    payload_json TEXT NOT NULL,
    expires_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_tmdb_enrichment_tmdb ON tmdb_enrichment(tmdb_id)`,
  `CREATE TABLE IF NOT EXISTS anizip_mappings (
    anilist_id INTEGER PRIMARY KEY,
    mal_id INTEGER,
    tmdb_id INTEGER,
    poster_image TEXT,
    banner_image TEXT,
    fanart_image TEXT,
    episode_count INTEGER,
    payload_json TEXT NOT NULL,
    expires_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_anizip_mal ON anizip_mappings(mal_id)`,
];

const B64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function decodeBase64UrlAscii(segment: string): string {
  const clean = segment.replace(/-/g, '+').replace(/_/g, '/').replace(/=+$/, '');
  let out = '';
  for (let i = 0; i < clean.length; i += 4) {
    const c1 = B64_CHARS.indexOf(clean[i]);
    const c2 = B64_CHARS.indexOf(clean[i + 1]);
    if (c1 < 0 || c2 < 0) break;
    const c3 = i + 2 < clean.length ? B64_CHARS.indexOf(clean[i + 2]) : -1;
    const c4 = i + 3 < clean.length ? B64_CHARS.indexOf(clean[i + 3]) : -1;
    const b1 = (c1 << 2) | (c2 >> 4);
    out += String.fromCharCode(b1);
    if (c3 >= 0) {
      const b2 = ((c2 & 15) << 4) | (c3 >> 2);
      out += String.fromCharCode(b2);
      if (c4 >= 0) {
        const b3 = ((c3 & 3) << 6) | c4;
        out += String.fromCharCode(b3);
      }
    }
  }
  return out;
}

export function isReadOnlyTursoToken(token?: string | null): boolean {
  const cleaned = String(token || '')
    .trim()
    .replace(/^['"]|['"]$/g, '');
  const parts = cleaned.split('.');
  if (parts.length !== 3 || !parts[1]) return false;
  try {
    const payload = JSON.parse(decodeBase64UrlAscii(parts[1])) as { a?: string };
    return payload?.a === 'ro';
  } catch {
    return false;
  }
}

export function normalizeTursoHttpUrl(rawUrl?: string | null): string {
  const cleaned = String(rawUrl || '')
    .trim()
    .replace(/^['"]|['"]$/g, '');
  if (!cleaned) return '';

  let httpUrl = cleaned;
  if (httpUrl.startsWith('libsql://')) {
    httpUrl = `https://${httpUrl.slice('libsql://'.length)}`;
  } else if (httpUrl.startsWith('wss://')) {
    httpUrl = `https://${httpUrl.slice('wss://'.length)}`;
  } else if (httpUrl.startsWith('ws://')) {
    httpUrl = `http://${httpUrl.slice('ws://'.length)}`;
  } else if (!/^https?:\/\//i.test(httpUrl)) {
    httpUrl = `https://${httpUrl}`;
  }

  httpUrl = httpUrl.replace(/\/+$/, '');
  return httpUrl.endsWith('/v2/pipeline') ? httpUrl : `${httpUrl}/v2/pipeline`;
}

function encodeArg(val: SqlArgValue): Record<string, unknown> {
  if (val === null || val === undefined) {
    return { type: 'null' };
  }
  if (typeof val === 'boolean') {
    return { type: 'integer', value: val ? '1' : '0' };
  }
  if (typeof val === 'number') {
    if (!Number.isFinite(val)) return { type: 'null' };
    if (Number.isInteger(val)) {
      return { type: 'integer', value: String(val) };
    }
    return { type: 'float', value: val };
  }
  return { type: 'text', value: String(val) };
}

function decodeCell(cell: HranaCell | undefined): unknown {
  if (!cell || cell.type === 'null') return null;
  if (cell.type === 'integer' || cell.type === 'float') {
    const n = Number(cell.value);
    return Number.isFinite(n) ? n : null;
  }
  if (cell.type === 'blob') return cell.base64 ?? null;
  return cell.value !== undefined ? String(cell.value) : null;
}

function decodeResultRows(result?: HranaResult): Array<Record<string, unknown>> {
  if (!result || !Array.isArray(result.cols) || !Array.isArray(result.rows)) {
    return [];
  }
  const colNames = result.cols.map((c) => c.name);
  return result.rows.map((cells) => {
    const row: Record<string, unknown> = {};
    for (let i = 0; i < colNames.length; i++) {
      row[colNames[i]] = decodeCell(cells[i]);
    }
    return row;
  });
}

function safeJsonParse<T>(raw: unknown): T | null {
  if (typeof raw !== 'string' || !raw) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

function isCacheValidWindow(
  updatedAt: number,
  expiresAt: number,
  now: number,
  maxStaleAgeMs: number
): { valid: boolean; isStale: boolean } {
  if (expiresAt > now) {
    return { valid: true, isStale: false };
  }
  if (maxStaleAgeMs > 0 && updatedAt + maxStaleAgeMs > now) {
    return { valid: true, isStale: true };
  }
  return { valid: false, isStale: true };
}

function buildAnimeUpsertStatement(
  anime: TursoAnimeRecord,
  ttlMs: number,
  isDetail: boolean,
  now: number
): { sql: string; args: SqlArgValue[] } {
  const json = JSON.stringify(anime);
  const expiresAt = now + Math.max(1000, ttlMs);
  return {
    sql: `INSERT INTO anime_media (
      anilist_id, mal_id, title_romaji, title_english, title_native,
      format, status, episodes, season, season_year,
      average_score, popularity, is_adult,
      cover_extra_large, cover_large, cover_medium, cover_color,
      banner_image, trailer_thumbnail,
      summary_json, detail_json, summary_expires_at, detail_expires_at, updated_at
    ) VALUES (
      ?1, ?2, ?3, ?4, ?5,
      ?6, ?7, ?8, ?9, ?10,
      ?11, ?12, ?13,
      ?14, ?15, ?16, ?17,
      ?18, ?19,
      ?20, ?21, ?22, ?23, ?24
    )
    ON CONFLICT(anilist_id) DO UPDATE SET
      mal_id = COALESCE(excluded.mal_id, anime_media.mal_id),
      title_romaji = COALESCE(excluded.title_romaji, anime_media.title_romaji),
      title_english = COALESCE(excluded.title_english, anime_media.title_english),
      title_native = COALESCE(excluded.title_native, anime_media.title_native),
      format = COALESCE(excluded.format, anime_media.format),
      status = COALESCE(excluded.status, anime_media.status),
      episodes = COALESCE(excluded.episodes, anime_media.episodes),
      season = COALESCE(excluded.season, anime_media.season),
      season_year = COALESCE(excluded.season_year, anime_media.season_year),
      average_score = COALESCE(excluded.average_score, anime_media.average_score),
      popularity = COALESCE(excluded.popularity, anime_media.popularity),
      is_adult = excluded.is_adult,
      cover_extra_large = COALESCE(excluded.cover_extra_large, anime_media.cover_extra_large),
      cover_large = COALESCE(excluded.cover_large, anime_media.cover_large),
      cover_medium = COALESCE(excluded.cover_medium, anime_media.cover_medium),
      cover_color = COALESCE(excluded.cover_color, anime_media.cover_color),
      banner_image = COALESCE(excluded.banner_image, anime_media.banner_image),
      trailer_thumbnail = COALESCE(excluded.trailer_thumbnail, anime_media.trailer_thumbnail),
      summary_json = COALESCE(excluded.summary_json, anime_media.summary_json),
      detail_json = COALESCE(excluded.detail_json, anime_media.detail_json),
      summary_expires_at = MAX(excluded.summary_expires_at, anime_media.summary_expires_at),
      detail_expires_at = MAX(excluded.detail_expires_at, anime_media.detail_expires_at),
      updated_at = excluded.updated_at`,
    args: [
      anime.id,
      anime.idMal ?? null,
      anime.title?.romaji ?? null,
      anime.title?.english ?? null,
      anime.title?.native ?? null,
      anime.format ?? null,
      anime.status ?? null,
      anime.episodes ?? null,
      anime.season ?? null,
      anime.seasonYear ?? null,
      anime.averageScore ?? null,
      anime.popularity ?? null,
      anime.isAdult ? 1 : 0,
      anime.coverImage?.extraLarge ?? null,
      anime.coverImage?.large ?? null,
      anime.coverImage?.medium ?? null,
      anime.coverImage?.color ?? null,
      anime.bannerImage ?? null,
      anime.trailer?.thumbnail ?? null,
      isDetail ? null : json,
      isDetail ? json : null,
      isDetail ? 0 : expiresAt,
      isDetail ? expiresAt : 0,
      now,
    ],
  };
}

export function createTursoCache(config: TursoConfig) {
  const endpoint = normalizeTursoHttpUrl(config.url);
  const authToken = String(config.authToken || '')
    .trim()
    .replace(/^['"]|['"]$/g, '');
  const readOnly = Boolean(config.readOnly) || isReadOnlyTursoToken(authToken);
  const fetchFn = config.fetchImpl || globalThis.fetch;
  const readTimeoutMs = config.readTimeoutMs ?? 2500;
  const writeTimeoutMs = config.writeTimeoutMs ?? 5000;

  let schemaInitialized = false;
  let schemaPromise: Promise<boolean> | null = null;
  const inflightReads = new Map<string, Promise<unknown>>();
  const recentWrites = new Map<string, number>();

  function isEnabled(): boolean {
    return Boolean(endpoint && authToken && typeof fetchFn === 'function');
  }

  function canWrite(): boolean {
    return isEnabled() && !readOnly;
  }

  function shouldSkipRecentWrite(writeKey: string, dedupWindowMs = 45_000): boolean {
    const now = Date.now();
    const last = recentWrites.get(writeKey);
    if (last && now - last < dedupWindowMs) {
      return true;
    }
    if (recentWrites.size > 400) {
      const oldest = recentWrites.keys().next().value;
      if (oldest !== undefined) recentWrites.delete(oldest);
    }
    recentWrites.set(writeKey, now);
    return false;
  }

  async function runRawPipeline(
    statements: Array<{ sql: string; args?: SqlArgValue[] }>,
    timeoutMs: number
  ): Promise<Array<Array<Record<string, unknown>>>> {
    if (!isEnabled() || statements.length === 0) return [];

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const body = JSON.stringify({
        requests: [
          ...statements.map((stmt) => ({
            type: 'execute',
            stmt: {
              sql: stmt.sql,
              ...(stmt.args && stmt.args.length > 0
                ? { args: stmt.args.map(encodeArg) }
                : {}),
            },
          })),
          { type: 'close' },
        ],
      });

      const res = await fetchFn(endpoint, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${authToken}`,
          'Content-Type': 'application/json',
        },
        body,
        signal: controller.signal,
      });

      if (!res.ok) {
        const text = await res.text().catch(() => '');
        throw new Error(`Turso HTTP ${res.status}: ${text.slice(0, 200)}`);
      }

      const json = (await res.json()) as { results?: HranaStepResult[] };
      const stepResults = Array.isArray(json.results) ? json.results : [];
      const out: Array<Array<Record<string, unknown>>> = [];

      for (let i = 0; i < statements.length; i++) {
        const step = stepResults[i];
        if (!step || step.type === 'error') {
          throw new Error(step?.error?.message || 'Turso SQL execution failed');
        }
        out.push(decodeResultRows(step.response?.result));
      }
      return out;
    } finally {
      clearTimeout(timer);
    }
  }

  async function ensureSchema(): Promise<boolean> {
    if (!canWrite()) return false;
    if (schemaInitialized) return true;
    if (schemaPromise) return schemaPromise;

    schemaPromise = (async () => {
      try {
        await runRawPipeline(
          TURSO_SCHEMA_STATEMENTS.map((sql) => ({ sql })),
          writeTimeoutMs
        );
        schemaInitialized = true;
        return true;
      } catch {
        return false;
      } finally {
        schemaPromise = null;
      }
    })();

    return schemaPromise;
  }

  async function pipeline(
    statements: Array<{ sql: string; args?: SqlArgValue[] }>,
    options: { timeoutMs?: number } = {}
  ): Promise<Array<Array<Record<string, unknown>>>> {
    if (!isEnabled() || statements.length === 0) return [];
    const timeoutMs = options.timeoutMs ?? readTimeoutMs;
    try {
      return await runRawPipeline(statements, timeoutMs);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (canWrite() && /no such table/i.test(msg)) {
        const ok = await ensureSchema();
        if (ok) {
          return await runRawPipeline(statements, timeoutMs);
        }
      }
      throw err;
    }
  }

  async function execute(
    sql: string,
    args: SqlArgValue[] = [],
    options: { timeoutMs?: number } = {}
  ): Promise<Array<Record<string, unknown>>> {
    const res = await pipeline([{ sql, args }], options);
    return res[0] || [];
  }

  function dedupRead<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const existing = inflightReads.get(key) as Promise<T> | undefined;
    if (existing) return existing;
    const task = fn().finally(() => {
      inflightReads.delete(key);
    });
    inflightReads.set(key, task);
    return task;
  }

  async function getApiCache<T>(
    cacheKey: string,
    maxStaleAgeMs = 0
  ): Promise<TursoCacheHit<T> | null> {
    if (!isEnabled() || !cacheKey) return null;
    return dedupRead(`api:${cacheKey}:${maxStaleAgeMs}`, async () => {
      try {
        const rows = await execute(
          `SELECT payload_json, expires_at, updated_at FROM api_cache WHERE cache_key = ?1 LIMIT 1`,
          [cacheKey],
          { timeoutMs: readTimeoutMs }
        );
        if (!rows.length) return null;
        const row = rows[0];
        const updatedAt = Number(row.updated_at || 0);
        const expiresAt = Number(row.expires_at || 0);
        const win = isCacheValidWindow(updatedAt, expiresAt, Date.now(), maxStaleAgeMs);
        if (!win.valid) return null;
        const parsed = safeJsonParse<T>(row.payload_json);
        if (parsed === null) return null;
        return {
          value: parsed,
          isStale: win.isStale,
          updatedAt,
          expiresAt,
        };
      } catch {
        return null;
      }
    });
  }

  async function setApiCache(
    cacheKey: string,
    category: string,
    value: unknown,
    ttlMs: number
  ): Promise<void> {
    if (!canWrite() || !cacheKey || value === undefined || value === null) return;
    if (shouldSkipRecentWrite(`api:${cacheKey}`)) return;
    try {
      const now = Date.now();
      const expiresAt = now + Math.max(1000, ttlMs);
      await pipeline(
        [
          {
            sql: `INSERT INTO api_cache (cache_key, category, payload_json, expires_at, updated_at)
                  VALUES (?1, ?2, ?3, ?4, ?5)
                  ON CONFLICT(cache_key) DO UPDATE SET
                    category = excluded.category,
                    payload_json = excluded.payload_json,
                    expires_at = excluded.expires_at,
                    updated_at = excluded.updated_at`,
            args: [cacheKey, category, JSON.stringify(value), expiresAt, now],
          },
        ],
        { timeoutMs: writeTimeoutMs }
      );
    } catch {
      // Cache persistence is best-effort
    }
  }

  async function getAnimeDetail<T extends TursoAnimeRecord = TursoAnimeRecord>(
    anilistId: number,
    maxStaleAgeMs = 0
  ): Promise<TursoCacheHit<T> | null> {
    if (!isEnabled() || !Number.isFinite(anilistId) || anilistId <= 0) return null;
    return dedupRead(`detail:${anilistId}:${maxStaleAgeMs}`, async () => {
      try {
        const rows = await execute(
          `SELECT detail_json, detail_expires_at, updated_at
           FROM anime_media
           WHERE anilist_id = ?1 AND detail_json IS NOT NULL
           LIMIT 1`,
          [anilistId],
          { timeoutMs: readTimeoutMs }
        );
        if (!rows.length) return null;
        const row = rows[0];
        const updatedAt = Number(row.updated_at || 0);
        const expiresAt = Number(row.detail_expires_at || 0);
        const now = Date.now();
        const win = isCacheValidWindow(updatedAt, expiresAt, now, maxStaleAgeMs);
        if (!win.valid) return null;

        const parsed = safeJsonParse<T>(row.detail_json);
        if (!parsed) return null;

        const airingPassed =
          parsed.status === 'RELEASING' &&
          parsed.nextAiringEpisode?.airingAt &&
          parsed.nextAiringEpisode.airingAt * 1000 <= now;

        return {
          value: parsed,
          isStale: win.isStale || Boolean(airingPassed),
          updatedAt,
          expiresAt,
        };
      } catch {
        return null;
      }
    });
  }

  async function getAnimeSummary<T extends TursoAnimeRecord = TursoAnimeRecord>(
    anilistId: number
  ): Promise<T | null> {
    if (!isEnabled() || !Number.isFinite(anilistId) || anilistId <= 0) return null;
    return dedupRead(`summary:${anilistId}`, async () => {
      try {
        const rows = await execute(
          `SELECT COALESCE(detail_json, summary_json) AS payload_json
           FROM anime_media
           WHERE anilist_id = ?1 AND (detail_json IS NOT NULL OR summary_json IS NOT NULL)
           LIMIT 1`,
          [anilistId],
          { timeoutMs: readTimeoutMs }
        );
        if (!rows.length) return null;
        return safeJsonParse<T>(rows[0].payload_json);
      } catch {
        return null;
      }
    });
  }

  async function upsertAnimeDetail<T extends TursoAnimeRecord>(
    anime: T,
    ttlMs: number
  ): Promise<void> {
    if (!canWrite() || !anime?.id) return;
    if (shouldSkipRecentWrite(`detail:${anime.id}`)) return;
    try {
      const stmt = buildAnimeUpsertStatement(anime, ttlMs, true, Date.now());
      await pipeline([stmt], { timeoutMs: writeTimeoutMs });
    } catch {
      // Best-effort persistence
    }
  }

  async function upsertAnimeMediaBatch<T extends TursoAnimeRecord>(
    animes: T[],
    ttlMs: number
  ): Promise<void> {
    if (!canWrite() || !animes.length) return;
    const now = Date.now();
    const deduped = new Map<number, T>();
    for (const item of animes) {
      if (!item?.id || deduped.has(item.id)) continue;
      if (shouldSkipRecentWrite(`summary:${item.id}`)) continue;
      deduped.set(item.id, item);
    }
    if (deduped.size === 0) return;

    const list = Array.from(deduped.values());
    const chunkSize = 30;
    try {
      for (let i = 0; i < list.length; i += chunkSize) {
        const chunk = list.slice(i, i + chunkSize);
        await pipeline(
          chunk.map((item) => buildAnimeUpsertStatement(item, ttlMs, false, now)),
          { timeoutMs: writeTimeoutMs }
        );
      }
    } catch {
      // Best-effort persistence
    }
  }

  async function resolveIdPair(ids: {
    anilistId?: number | null;
    malId?: number | null;
  }): Promise<{ anilistId: number | null; malId: number | null } | null> {
    if (!isEnabled()) return null;
    const ani = ids.anilistId ? Number(ids.anilistId) : null;
    const mal = ids.malId ? Number(ids.malId) : null;
    if (!ani && !mal) return null;

    const key = ani ? `id:ani:${ani}` : `id:mal:${mal}`;
    return dedupRead(key, async () => {
      try {
        const sql = ani
          ? `SELECT anilist_id, mal_id FROM anime_media WHERE anilist_id = ?1 AND mal_id IS NOT NULL
             UNION ALL
             SELECT anilist_id, mal_id FROM anizip_mappings WHERE anilist_id = ?1 AND mal_id IS NOT NULL
             LIMIT 1`
          : `SELECT anilist_id, mal_id FROM anime_media WHERE mal_id = ?1 AND anilist_id IS NOT NULL
             UNION ALL
             SELECT anilist_id, mal_id FROM anizip_mappings WHERE mal_id = ?1 AND anilist_id IS NOT NULL
             LIMIT 1`;
        const rows = await execute(sql, [ani ?? mal], { timeoutMs: readTimeoutMs });
        if (!rows.length) return null;
        const rAni = rows[0].anilist_id ? Number(rows[0].anilist_id) : ani;
        const rMal = rows[0].mal_id ? Number(rows[0].mal_id) : mal;
        if (!rAni || !rMal) return null;
        return { anilistId: rAni, malId: rMal };
      } catch {
        return null;
      }
    });
  }

  async function saveIdPair(pair: {
    anilistId: number;
    malId: number;
  }): Promise<void> {
    if (!canWrite() || !pair.anilistId || !pair.malId) return;
    if (shouldSkipRecentWrite(`idpair:${pair.anilistId}:${pair.malId}`, 300_000)) {
      return;
    }
    try {
      const now = Date.now();
      await pipeline(
        [
          {
            sql: `INSERT INTO anime_media (anilist_id, mal_id, updated_at)
                  VALUES (?1, ?2, ?3)
                  ON CONFLICT(anilist_id) DO UPDATE SET
                    mal_id = COALESCE(anime_media.mal_id, excluded.mal_id),
                    updated_at = excluded.updated_at`,
            args: [pair.anilistId, pair.malId, now],
          },
        ],
        { timeoutMs: writeTimeoutMs }
      );
    } catch {
      // Best-effort
    }
  }

  async function getTmdbEnrichment<T extends TursoTmdbRecord = TursoTmdbRecord>(
    anilistId: number,
    includeEpisodes: boolean,
    maxStaleAgeMs = 0
  ): Promise<TursoCacheHit<T> | null> {
    if (!isEnabled() || !Number.isFinite(anilistId) || anilistId <= 0) return null;
    return dedupRead(`tmdb:${anilistId}:${includeEpisodes ? 1 : 0}`, async () => {
      try {
        const rows = await execute(
          `SELECT has_episodes, payload_json, expires_at, updated_at
           FROM tmdb_enrichment
           WHERE anilist_id = ?1
           LIMIT 1`,
          [anilistId],
          { timeoutMs: readTimeoutMs }
        );
        if (!rows.length) return null;
        const row = rows[0];
        const hasEpisodes = Number(row.has_episodes || 0) === 1;
        if (includeEpisodes && !hasEpisodes) return null;

        const updatedAt = Number(row.updated_at || 0);
        const expiresAt = Number(row.expires_at || 0);
        const win = isCacheValidWindow(updatedAt, expiresAt, Date.now(), maxStaleAgeMs);
        if (!win.valid) return null;

        const parsed = safeJsonParse<T>(row.payload_json);
        if (!parsed) return null;
        return {
          value: parsed,
          isStale: win.isStale,
          updatedAt,
          expiresAt,
        };
      } catch {
        return null;
      }
    });
  }

  async function getTmdbEnrichmentBatch<T extends TursoTmdbRecord = TursoTmdbRecord>(
    anilistIds: number[],
    maxStaleAgeMs = 0
  ): Promise<Map<number, TursoCacheHit<T>>> {
    const out = new Map<number, TursoCacheHit<T>>();
    if (!isEnabled() || !anilistIds.length) return out;

    const uniqueIds = Array.from(
      new Set(anilistIds.filter((id) => Number.isInteger(id) && id > 0))
    );
    if (!uniqueIds.length) return out;

    const now = Date.now();
    const chunkSize = 50;
    try {
      for (let i = 0; i < uniqueIds.length; i += chunkSize) {
        const chunk = uniqueIds.slice(i, i + chunkSize);
        const placeholders = chunk.map((_, idx) => `?${idx + 1}`).join(', ');
        const rows = await execute(
          `SELECT anilist_id, has_episodes, payload_json, expires_at, updated_at
           FROM tmdb_enrichment
           WHERE anilist_id IN (${placeholders})`,
          chunk,
          { timeoutMs: readTimeoutMs }
        );
        for (const row of rows) {
          const id = Number(row.anilist_id || 0);
          const updatedAt = Number(row.updated_at || 0);
          const expiresAt = Number(row.expires_at || 0);
          const win = isCacheValidWindow(updatedAt, expiresAt, now, maxStaleAgeMs);
          if (!win.valid) continue;
          const parsed = safeJsonParse<T>(row.payload_json);
          if (!parsed) continue;
          out.set(id, {
            value: parsed,
            isStale: win.isStale,
            updatedAt,
            expiresAt,
          });
        }
      }
    } catch {
      // Fall back to individual/upstream fetches
    }
    return out;
  }

  async function upsertTmdbEnrichment<T extends TursoTmdbRecord>(
    anilistId: number,
    data: T,
    includeEpisodes: boolean,
    ttlMs: number
  ): Promise<void> {
    if (!canWrite() || !Number.isFinite(anilistId) || anilistId <= 0 || !data) return;
    const epCount = Object.keys(data.episodes || {}).length;
    const hasEpisodes = includeEpisodes && epCount > 0 ? 1 : 0;
    if (shouldSkipRecentWrite(`tmdb:${anilistId}:${hasEpisodes}`)) return;

    try {
      const now = Date.now();
      const expiresAt = now + Math.max(1000, ttlMs);
      await pipeline(
        [
          {
            sql: `INSERT INTO tmdb_enrichment (
              anilist_id, tmdb_id, media_type, season_number,
              logo_url, backdrop_url, backdrop_small_url, tagline,
              episode_count, has_episodes, artwork_json, episodes_json,
              payload_json, expires_at, updated_at
            ) VALUES (
              ?1, ?2, ?3, ?4,
              ?5, ?6, ?7, ?8,
              ?9, ?10, ?11, ?12,
              ?13, ?14, ?15
            )
            ON CONFLICT(anilist_id) DO UPDATE SET
              tmdb_id = COALESCE(excluded.tmdb_id, tmdb_enrichment.tmdb_id),
              media_type = excluded.media_type,
              season_number = COALESCE(excluded.season_number, tmdb_enrichment.season_number),
              logo_url = COALESCE(excluded.logo_url, tmdb_enrichment.logo_url),
              backdrop_url = COALESCE(excluded.backdrop_url, tmdb_enrichment.backdrop_url),
              backdrop_small_url = COALESCE(excluded.backdrop_small_url, tmdb_enrichment.backdrop_small_url),
              tagline = COALESCE(excluded.tagline, tmdb_enrichment.tagline),
              episode_count = CASE
                WHEN excluded.has_episodes = 0 AND tmdb_enrichment.has_episodes = 1
                THEN tmdb_enrichment.episode_count
                ELSE excluded.episode_count
              END,
              has_episodes = MAX(excluded.has_episodes, tmdb_enrichment.has_episodes),
              artwork_json = COALESCE(excluded.artwork_json, tmdb_enrichment.artwork_json),
              episodes_json = CASE
                WHEN excluded.has_episodes = 0 AND tmdb_enrichment.has_episodes = 1
                THEN tmdb_enrichment.episodes_json
                ELSE excluded.episodes_json
              END,
              payload_json = CASE
                WHEN excluded.has_episodes = 0 AND tmdb_enrichment.has_episodes = 1
                THEN tmdb_enrichment.payload_json
                ELSE excluded.payload_json
              END,
              expires_at = CASE
                WHEN excluded.has_episodes = 0 AND tmdb_enrichment.has_episodes = 1
                THEN tmdb_enrichment.expires_at
                ELSE excluded.expires_at
              END,
              updated_at = excluded.updated_at`,
            args: [
              anilistId,
              data.tmdbId ?? null,
              data.mediaType,
              data.seasonNumber ?? null,
              data.logoUrl ?? null,
              data.backdropUrl ?? null,
              data.backdropSmallUrl ?? null,
              data.tagline ?? null,
              data.episodeCount ?? epCount,
              hasEpisodes,
              JSON.stringify(data.artwork || {}),
              JSON.stringify(data.episodes || {}),
              JSON.stringify(data),
              expiresAt,
              now,
            ],
          },
        ],
        { timeoutMs: writeTimeoutMs }
      );
    } catch {
      // Best-effort persistence
    }
  }

  async function getAniZipMapping<T extends TursoAniZipRecord = TursoAniZipRecord>(
    anilistId: number,
    maxStaleAgeMs = 0
  ): Promise<TursoCacheHit<T> | null> {
    if (!isEnabled() || !Number.isFinite(anilistId) || anilistId <= 0) return null;
    return dedupRead(`anizip:${anilistId}:${maxStaleAgeMs}`, async () => {
      try {
        const rows = await execute(
          `SELECT payload_json, expires_at, updated_at
           FROM anizip_mappings
           WHERE anilist_id = ?1
           LIMIT 1`,
          [anilistId],
          { timeoutMs: readTimeoutMs }
        );
        if (!rows.length) return null;
        const row = rows[0];
        const updatedAt = Number(row.updated_at || 0);
        const expiresAt = Number(row.expires_at || 0);
        const win = isCacheValidWindow(updatedAt, expiresAt, Date.now(), maxStaleAgeMs);
        if (!win.valid) return null;
        const parsed = safeJsonParse<T>(row.payload_json);
        if (!parsed) return null;
        return {
          value: parsed,
          isStale: win.isStale,
          updatedAt,
          expiresAt,
        };
      } catch {
        return null;
      }
    });
  }

  async function upsertAniZipMapping<T extends TursoAniZipRecord>(
    anilistId: number,
    data: T,
    ttlMs: number
  ): Promise<void> {
    if (!canWrite() || !Number.isFinite(anilistId) || anilistId <= 0 || !data) return;
    if (shouldSkipRecentWrite(`anizip:${anilistId}`)) return;
    try {
      const now = Date.now();
      const expiresAt = now + Math.max(1000, ttlMs);
      await pipeline(
        [
          {
            sql: `INSERT INTO anizip_mappings (
              anilist_id, mal_id, tmdb_id,
              poster_image, banner_image, fanart_image,
              episode_count, payload_json, expires_at, updated_at
            ) VALUES (
              ?1, ?2, ?3,
              ?4, ?5, ?6,
              ?7, ?8, ?9, ?10
            )
            ON CONFLICT(anilist_id) DO UPDATE SET
              mal_id = COALESCE(excluded.mal_id, anizip_mappings.mal_id),
              tmdb_id = COALESCE(excluded.tmdb_id, anizip_mappings.tmdb_id),
              poster_image = COALESCE(excluded.poster_image, anizip_mappings.poster_image),
              banner_image = COALESCE(excluded.banner_image, anizip_mappings.banner_image),
              fanart_image = COALESCE(excluded.fanart_image, anizip_mappings.fanart_image),
              episode_count = excluded.episode_count,
              payload_json = excluded.payload_json,
              expires_at = excluded.expires_at,
              updated_at = excluded.updated_at`,
            args: [
              anilistId,
              data.malId ?? null,
              data.tmdbId ?? null,
              data.posterImage ?? null,
              data.bannerImage ?? null,
              data.fanartImage ?? null,
              data.episodeCount ?? 0,
              JSON.stringify(data),
              expiresAt,
              now,
            ],
          },
        ],
        { timeoutMs: writeTimeoutMs }
      );
    } catch {
      // Best-effort persistence
    }
  }

  return {
    endpoint,
    isEnabled,
    canWrite,
    ensureSchema,
    execute,
    pipeline,
    getApiCache,
    setApiCache,
    getAnimeDetail,
    getAnimeSummary,
    upsertAnimeDetail,
    upsertAnimeMediaBatch,
    resolveIdPair,
    saveIdPair,
    getTmdbEnrichment,
    getTmdbEnrichmentBatch,
    upsertTmdbEnrichment,
    getAniZipMapping,
    upsertAniZipMapping,
  };
}

export type TursoCacheClient = ReturnType<typeof createTursoCache>;
