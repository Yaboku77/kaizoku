/**
 * Native Android in-app port of Kaizoku Fast API (MegaPlay + strm.cx + AniList ID cross-map)
 * paired with Kotlin LocalProxyModule (127.0.0.1 HLS/VTT CORS & Referer proxy).
 * Zero external worker proxies or third-party scraping servers required.
 */
import CryptoJS from 'crypto-js';
import { NativeModules, Platform } from 'react-native';
import type { VideoServer, VideoSource, VideoTrack, WatchData } from './scrapers/watch.scraper';
import type { QualitySource, SkipTime, SubtitleTrack } from './extractors';
import { mergeEpisodes, trackFlags, type EpisodeQuery, type EpisodeTrack } from './episodeAvailability';
import { tursoCache } from './tursoClient';

const DEFAULT_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const ANILIST_ENDPOINT = 'https://graphql.anilist.co';
const ANIZIP_ENDPOINT = 'https://api.ani.zip/mappings';
const STRMCX_AVAIL_URL = 'https://api.strm.cx/v1/availability';
const STRMCX_EMBED_BASE = 'https://strm.cx/stream';
const NETANIME_BASE = 'https://netanime.tv';
const NETANIME_PROXY_BASE = 'https://proxy.netanime.tv/p';

const ID_TTL_MS = 24 * 60 * 60 * 1000;
const STREAM_TTL_MS = 10 * 60 * 1000;
const AVAIL_TTL_MS = 10 * 60 * 1000;
const MISSING_TTL_MS = 90 * 1000;

// ── Bounded LRU/TTL Cache & In-Flight Request Deduplicator ───────────────────

class TtlCache<T = any> {
  private maxEntries: number;
  private store = new Map<string, { value: T; expiresAt: number }>();

  constructor(maxEntries = 500) {
    this.maxEntries = maxEntries;
  }

  get(key: string): T | undefined {
    const entry = this.store.get(key);
    if (!entry) return undefined;
    if (entry.expiresAt <= Date.now()) {
      this.store.delete(key);
      return undefined;
    }
    this.store.delete(key);
    this.store.set(key, entry);
    return entry.value;
  }

  set(key: string, value: T, ttlMs: number): void {
    if (this.store.has(key)) {
      this.store.delete(key);
    } else if (this.store.size >= this.maxEntries) {
      const oldestKey = this.store.keys().next().value;
      if (oldestKey !== undefined) this.store.delete(oldestKey);
    }
    this.store.set(key, { value, expiresAt: Date.now() + ttlMs });
  }

  clear(): void {
    this.store.clear();
  }
}

class InflightDedup {
  private pending = new Map<string, Promise<any>>();

  run<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const existing = this.pending.get(key);
    if (existing) return existing as Promise<T>;
    const promise = (async () => {
      try {
        return await fn();
      } finally {
        this.pending.delete(key);
      }
    })();
    this.pending.set(key, promise);
    return promise;
  }
}

const idCache = new TtlCache<{ anilistId: number | null; malId: number | null }>(1500);
const availCache = new TtlCache<StrmcxInfo>(1000);
const netanimeEpisodesCache = new TtlCache<NetAnimeEpisodesInfo>(100);
const skipCache = new TtlCache<{ intro: SkipTime | null; outro: SkipTime | null }>(250);
const streamCache = new TtlCache<RawResolutionResult>(600);
const confirmedMegaplay = new TtlCache<MegaplayExtraction>(32);
const dedup = new InflightDedup();

// ── Hermes-Safe Fetch & Promise Racing Helpers ───────────────────────────────

async function fetchWithTimeout(
  url: string,
  init: RequestInit = {},
  timeoutMs = 4500
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

function raceFirst<T>(promises: Promise<T>[]): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    if (!promises.length) {
      reject(new Error('No candidates available'));
      return;
    }
    let remaining = promises.length;
    let lastError: unknown = new Error('All candidates failed');
    promises.forEach((p) => {
      p.then(
        (val) => resolve(val),
        (err) => {
          lastError = err;
          remaining -= 1;
          if (remaining === 0) {
            reject(lastError instanceof Error ? lastError : new Error(String(lastError)));
          }
        }
      );
    });
  });
}

function settleWithin<T>(promise: Promise<T>, graceMs: number): Promise<T | null> {
  return Promise.race([
    promise.catch(() => null),
    new Promise<null>((resolve) => setTimeout(() => resolve(null), graceMs)),
  ]);
}

// ── Native On-Device Local Proxy Bridge ──────────────────────────────────────

let cachedProxyOrigin: string | null = null;
let proxyOriginInflight: Promise<string> | null = null;

export async function getLocalProxyOrigin(): Promise<string> {
  if (Platform.OS !== 'android') return '';
  if (cachedProxyOrigin) return cachedProxyOrigin;
  if (proxyOriginInflight) return proxyOriginInflight;

  const mod = (NativeModules as any)?.LocalProxy as
    | { getBaseUrl?: () => Promise<string> }
    | undefined;
  if (!mod?.getBaseUrl) return '';

  proxyOriginInflight = mod
    .getBaseUrl()
    .then((url) => {
      const clean = typeof url === 'string' ? url.replace(/\/$/, '') : '';
      if (clean) cachedProxyOrigin = clean;
      return clean;
    })
    .catch(() => '')
    .finally(() => {
      proxyOriginInflight = null;
    });

  return proxyOriginInflight;
}

export function buildLocalProxyUrl(
  proxyOrigin: string,
  targetUrl: string,
  referer = 'https://megaplay.buzz/'
): string {
  if (!targetUrl || !proxyOrigin) return targetUrl;
  const base = proxyOrigin.replace(/\/$/, '');
  const refParam = referer ? `&referer=${encodeURIComponent(referer)}` : '';
  return `${base}/proxy?url=${encodeURIComponent(targetUrl)}${refParam}`;
}

// ── AniList <-> MAL Cross-Mapping ────────────────────────────────────────────

export function getCachedIdPair({
  anilistId,
  malId,
}: {
  anilistId?: number | null;
  malId?: number | null;
}) {
  const ani = anilistId ? Number(anilistId) : null;
  const mal = malId ? Number(malId) : null;
  if (ani && mal) return { anilistId: ani, malId: mal };
  if (ani) {
    const c = idCache.get(`ani:${ani}`);
    if (c) return c;
  }
  if (mal) {
    const c = idCache.get(`mal:${mal}`);
    if (c) return c;
  }
  return null;
}

export async function resolveIdPair({
  anilistId,
  malId,
}: {
  anilistId?: number | null;
  malId?: number | null;
}): Promise<{ anilistId: number | null; malId: number | null }> {
  const ani = anilistId ? Number(anilistId) : null;
  const mal = malId ? Number(malId) : null;

  const cached = getCachedIdPair({ anilistId: ani, malId: mal });
  if (cached) return cached;
  if (!ani && !mal) return { anilistId: null, malId: null };

  const dedupKey = ani ? `id:ani:${ani}` : `id:mal:${mal}`;
  return dedup.run(dedupKey, async () => {
    const dbPair = await tursoCache.resolveIdPair({ anilistId: ani, malId: mal });
    if (dbPair?.anilistId && dbPair?.malId) {
      idCache.set(`ani:${dbPair.anilistId}`, dbPair, ID_TTL_MS);
      idCache.set(`mal:${dbPair.malId}`, dbPair, ID_TTL_MS);
      return dbPair;
    }

    try {
      const query = ani
        ? `query ($id: Int) { Media(id: $id, type: ANIME) { id idMal } }`
        : `query ($idMal: Int) { Media(idMal: $idMal, type: ANIME) { id idMal } }`;
      const res = await fetchWithTimeout(
        ANILIST_ENDPOINT,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({ query, variables: ani ? { id: ani } : { idMal: mal } }),
        },
        3000
      );
      if (res.ok) {
        const json = await res.json();
        const m = json?.data?.Media;
        if (m) {
          const pair = { anilistId: m.id || ani || null, malId: m.idMal || mal || null };
          if (pair.anilistId) idCache.set(`ani:${pair.anilistId}`, pair, ID_TTL_MS);
          if (pair.malId) idCache.set(`mal:${pair.malId}`, pair, ID_TTL_MS);
          if (pair.anilistId && pair.malId) {
            void tursoCache.saveIdPair({ anilistId: pair.anilistId, malId: pair.malId });
          }
          return pair;
        }
      }
    } catch {
      // Fall back to ani.zip
    }

    try {
      const qs = ani ? `anilist_id=${ani}` : `mal_id=${mal}`;
      const res = await fetchWithTimeout(`${ANIZIP_ENDPOINT}?${qs}`, {}, 3000);
      if (res.ok) {
        const json = await res.json();
        const pair = {
          anilistId: Number(json?.mappings?.anilist_id) || ani || null,
          malId: Number(json?.mappings?.mal_id) || mal || null,
        };
        if (pair.anilistId) idCache.set(`ani:${pair.anilistId}`, pair, ID_TTL_MS);
        if (pair.malId) idCache.set(`mal:${pair.malId}`, pair, ID_TTL_MS);
        if (pair.anilistId && pair.malId) {
          void tursoCache.saveIdPair({ anilistId: pair.anilistId, malId: pair.malId });
        }
        return pair;
      }
    } catch {
      // Ignore fallback errors
    }

    return { anilistId: ani, malId: mal };
  });
}

// ── MegaPlay Direct HLS + VTT + Intro/Outro Extractor ────────────────────────

function decryptMegaplayEnc(enc: string): any | null {
  if (!enc || typeof enc !== 'string') return null;
  try {
    const E = 'i?LMTAx0Q6,:}50U' + '\0\0\0\0\0\0\0\0\0\0\0\0\0\0\0\0';
    const C = "W0;27ToaUpl_P%'c";
    let b64 = enc.replace(/-/g, '+').replace(/_/g, '/');
    while (b64.length % 4) b64 += '=';
    const decrypted = CryptoJS.AES.decrypt(b64, CryptoJS.enc.Utf8.parse(E), {
      iv: CryptoJS.enc.Utf8.parse(C),
      mode: CryptoJS.mode.CBC,
      padding: CryptoJS.pad.Pkcs7,
    });
    return JSON.parse(decrypted.toString(CryptoJS.enc.Utf8));
  } catch {
    return null;
  }
}

function fixCdnHost(url: string, tracks: any[]): string {
  if (!url) return url;
  if (url.includes('//cdn.imgnex.top')) {
    return url.replace('//cdn.imgnex.top', '//ncdn.imgnex.top');
  }
  if (url.includes('mewstream.buzz')) {
    let replacementHost = '1oe.lostproject.club';
    const firstTrack = (tracks || []).find((t) => t?.file && !t.file.includes('mewstream.buzz'));
    if (firstTrack) {
      try {
        replacementHost = new URL(firstTrack.file).host;
      } catch {
        // Keep fallback host
      }
    }
    try {
      const parsed = new URL(url);
      parsed.host = replacementHost;
      return parsed.toString();
    } catch {
      return url;
    }
  }
  return url;
}

function normalizeSkipWindow(win: any): SkipTime | null {
  if (!win || typeof win !== 'object') return null;
  const start = Number(win.start);
  const end = Number(win.end);
  if (!Number.isFinite(start) || start < 0 || !Number.isFinite(end) || end <= start) return null;
  return { start, end };
}

interface MegaplayExtraction {
  provider: 'MegaPlay';
  fileId: string;
  embedUrl: string;
  referer: string;
  type: string;
  m3u8: string;
  allSources: QualitySource[];
  tracks: SubtitleTrack[];
  subtitleTracks: SubtitleTrack[];
  thumbnailTracks: Array<{ file: string; kind: string }>;
  intro: SkipTime | null;
  outro: SkipTime | null;
  previewImage: string | null;
  resolvedVia?: string;
}

async function extractMegaplayPage(
  embedUrl: string,
  requestedType = 'sub',
  timeoutMs = 4500
): Promise<MegaplayExtraction> {
  const parsed = new URL(embedUrl);
  const host = parsed.host;
  const originReferer = `https://${host}/`;

  const htmlRes = await fetchWithTimeout(
    embedUrl,
    {
      headers: {
        'User-Agent': DEFAULT_USER_AGENT,
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.9',
        Referer: originReferer,
      },
    },
    timeoutMs
  );
  if (!htmlRes.ok) {
    throw new Error(`MegaPlay embed HTTP ${htmlRes.status}`);
  }

  const html = await htmlRes.text();
  const fileMatch =
    html.match(/<title>File ([0-9]+)/i) ||
    html.match(/id=["']megaplay-player["'][^>]*data-id=["']([0-9]+)["']/i) ||
    html.match(/data-id=["']([0-9]+)["']/i);

  if (!fileMatch) {
    throw new Error(`No fileId found at ${embedUrl}`);
  }

  const fileId = fileMatch[1];
  const sParam = parsed.searchParams.get('s');
  const sQs = sParam ? `&s=${encodeURIComponent(sParam)}` : '';

  const htmlTypeMatch =
    html.match(/type:\s*['"]([a-zA-Z0-9_-]+)['"]/i) ||
    html.match(/data-type=['"]([a-zA-Z0-9_-]+)['"]/i);
  const urlTypeMatch = embedUrl.match(/\/(sub|dub|hsub|raw)(?:[?#]|$)/i);
  const resolvedType = htmlTypeMatch?.[1] || requestedType || urlTypeMatch?.[1] || 'sub';
  const typeQs = `&type=${encodeURIComponent(resolvedType)}`;

  const srcUrl = `https://${host}/stream/getSources?id=${fileId}${sQs}${typeQs}`;
  const srcRes = await fetchWithTimeout(
    srcUrl,
    {
      headers: {
        'User-Agent': DEFAULT_USER_AGENT,
        Accept: 'application/json, text/javascript, */*',
        'X-Requested-With': 'XMLHttpRequest',
        Referer: embedUrl,
      },
    },
    timeoutMs
  );
  if (!srcRes.ok) {
    throw new Error(`MegaPlay getSources HTTP ${srcRes.status}`);
  }

  const data = await srcRes.json();
  const tracks = Array.isArray(data?.tracks) ? data.tracks : [];
  const decrypted = data?.enc ? decryptMegaplayEnc(data.enc) : null;

  const rawSources: any[] = Array.isArray(data?.sources)
    ? data.sources
    : data?.sources?.file
      ? [{ file: data.sources.file, label: data.sources.label || 'auto' }]
      : Array.isArray(decrypted)
        ? decrypted
        : decrypted?.file
          ? [{ file: decrypted.file, label: decrypted.label || 'auto' }]
          : [];

  const allSources: QualitySource[] = rawSources
    .map((s) => ({
      file: fixCdnHost(s?.file || s?.url || '', tracks),
      label: s?.label || s?.quality || 'auto',
    }))
    .filter((s) => Boolean(s.file));

  const m3u8 =
    fixCdnHost(data?.sources?.file || decrypted?.file || decrypted?.[0]?.file || '', tracks) ||
    allSources.find((s) => /auto|default/i.test(s.label || ''))?.file ||
    allSources[0]?.file ||
    null;

  if (!m3u8) {
    throw new Error('No playable m3u8 in MegaPlay response');
  }

  const cleanTracks: SubtitleTrack[] = tracks
    .filter((t: any) => Boolean(t?.file))
    .map((t: any) => ({
      file: t.file,
      label: t.label || 'Subtitles',
      kind: t.kind || 'captions',
      default: Boolean(t.default),
    }));

  const subtitleTracks = cleanTracks.filter(
    (t) => t.kind === 'captions' || t.kind === 'subtitles'
  );
  const thumbnailTracks = cleanTracks
    .filter((t) => t.kind === 'thumbnails')
    .map((t) => ({ file: t.file, kind: 'thumbnails' }));

  return {
    provider: 'MegaPlay',
    fileId,
    embedUrl,
    referer: originReferer,
    type: resolvedType,
    m3u8,
    allSources,
    tracks: cleanTracks,
    subtitleTracks,
    thumbnailTracks,
    intro: normalizeSkipWindow(data?.intro),
    outro: normalizeSkipWindow(data?.outro),
    previewImage: data?.image || null,
  };
}

async function resolveMegaplayStream({
  anilistId,
  malId,
  episodeId,
  ep = 1,
  type = 'sub',
  timeoutMs = 4500,
}: {
  anilistId?: number | null;
  malId?: number | null;
  episodeId?: string | null;
  ep?: number;
  type?: 'sub' | 'dub';
  timeoutMs?: number;
}): Promise<MegaplayExtraction> {
  const normalizedType = type === 'dub' ? 'dub' : 'sub';
  const candidates: Array<{ via: string; url: string }> = [];

  if (episodeId) {
    candidates.push({
      via: 's-2',
      url: `https://megaplay.buzz/stream/s-2/${encodeURIComponent(episodeId)}/${normalizedType}`,
    });
  }
  if (anilistId) {
    candidates.push({
      via: 'ani',
      url: `https://megaplay.buzz/stream/ani/${encodeURIComponent(anilistId)}/${encodeURIComponent(ep)}/${normalizedType}`,
    });
  }
  if (malId) {
    candidates.push({
      via: 'mal',
      url: `https://megaplay.buzz/stream/mal/${encodeURIComponent(malId)}/${encodeURIComponent(ep)}/${normalizedType}`,
    });
  }

  const crossIdPromise =
    (!anilistId || !malId) && (anilistId || malId)
      ? resolveIdPair({ anilistId, malId }).catch(() => null)
      : null;

  const raceCandidates = (list: Array<{ via: string; url: string }>) =>
    raceFirst(
      list.map(async (c) => {
        const res = await extractMegaplayPage(c.url, normalizedType, timeoutMs);
        return { ...res, resolvedVia: c.via };
      })
    );

  try {
    return await raceCandidates(candidates);
  } catch (initialErr) {
    if (!crossIdPromise) throw initialErr;
    const pair = await crossIdPromise;
    const extra: Array<{ via: string; url: string }> = [];
    if (pair?.anilistId && Number(pair.anilistId) !== Number(anilistId)) {
      extra.push({
        via: 'ani-mapped',
        url: `https://megaplay.buzz/stream/ani/${encodeURIComponent(pair.anilistId)}/${encodeURIComponent(ep)}/${normalizedType}`,
      });
    }
    if (pair?.malId && Number(pair.malId) !== Number(malId)) {
      extra.push({
        via: 'mal-mapped',
        url: `https://megaplay.buzz/stream/mal/${encodeURIComponent(pair.malId)}/${encodeURIComponent(ep)}/${normalizedType}`,
      });
    }
    if (!extra.length) throw initialErr;
    return await raceCandidates(extra);
  }
}

// ── strm.cx Availability + Embed URLs ────────────────────────────────────────

interface StrmcxInfo {
  available: boolean | null;
  pending?: boolean;
  tracks: string[];
  embedUrls: Record<string, string>;
  cached?: boolean;
  status?: number;
}

function buildStrmcxEmbedUrls({
  anilistId,
  malId,
  ep = 1,
  tracks = [],
}: {
  anilistId?: number | null;
  malId?: number | null;
  ep?: number;
  tracks?: string[];
}): Record<string, string> {
  let catalog: string | null = null;
  let id: string | null = null;
  if (anilistId) {
    catalog = 'anilist';
    id = String(anilistId);
  } else if (malId) {
    catalog = 'mal';
    id = String(malId);
  }
  if (!catalog || !id) return {};

  const map: Record<string, string> = {};
  for (const track of tracks) {
    map[track] = `${STRMCX_EMBED_BASE}/${catalog}/${encodeURIComponent(id)}/${encodeURIComponent(ep)}/${encodeURIComponent(track)}`;
  }
  return map;
}

function buildStrmcxCacheKey(anilistId?: number | null, malId?: number | null, ep = 1) {
  if (anilistId) return `strmcx:ani:${anilistId}:${ep}`;
  if (malId) return `strmcx:mal:${malId}:${ep}`;
  return null;
}

function getCachedStrmcxAvailability({
  anilistId,
  malId,
  ep = 1,
}: {
  anilistId?: number | null;
  malId?: number | null;
  ep?: number;
}): StrmcxInfo | undefined {
  const key = buildStrmcxCacheKey(anilistId, malId, ep);
  if (!key) return undefined;
  const cached = availCache.get(key);
  if (!cached) return undefined;
  return { ...cached, cached: true };
}

async function checkStrmcxAvailability({
  anilistId,
  malId,
  ep = 1,
  timeoutMs = 3000,
}: {
  anilistId?: number | null;
  malId?: number | null;
  ep?: number;
  timeoutMs?: number;
}): Promise<StrmcxInfo> {
  const cacheKey = buildStrmcxCacheKey(anilistId, malId, ep);
  if (!cacheKey) return { available: false, tracks: [], embedUrls: {}, cached: false };

  const cached = getCachedStrmcxAvailability({ anilistId, malId, ep });
  if (cached) return cached;

  return dedup.run(cacheKey, async () => {
    const queryAvailability = async (qs: string) => {
      const res = await fetchWithTimeout(
        `${STRMCX_AVAIL_URL}?${qs}`,
        { headers: { Accept: 'application/json' } },
        timeoutMs
      );
      return res;
    };

    try {
      let embedAniId = anilistId;
      let res = await queryAvailability(
        anilistId
          ? `anilist_id=${encodeURIComponent(anilistId)}&episode_number=${encodeURIComponent(ep)}`
          : `mal_id=${encodeURIComponent(malId!)}&episode_number=${encodeURIComponent(ep)}`
      );
      if (res.status === 404 && anilistId && malId) {
        embedAniId = null;
        res = await queryAvailability(
          `mal_id=${encodeURIComponent(malId)}&episode_number=${encodeURIComponent(ep)}`
        );
      }
      if (res.status === 404) {
        const empty = { available: false, tracks: [], status: 404, embedUrls: {} };
        availCache.set(cacheKey, empty, MISSING_TTL_MS);
        return { ...empty, cached: false };
      }
      if (!res.ok) {
        return {
          available: false,
          tracks: [],
          status: res.status,
          embedUrls: {},
          cached: false,
        };
      }
      const json = await res.json();
      const tracks: string[] = json?.available === true && Array.isArray(json.tracks)
        ? json.tracks.filter((t: unknown) => typeof t === 'string' && ['ssub', 'hsub', 'sub', 'dub'].includes(t))
        : [];
      const result = {
        available: Boolean(json?.available && tracks.length > 0),
        tracks,
        status: 200,
        embedUrls: json?.available && tracks.length
          ? buildStrmcxEmbedUrls({ anilistId: embedAniId, malId, ep, tracks }) : {},
      };
      availCache.set(cacheKey, result, result.available ? AVAIL_TTL_MS : MISSING_TTL_MS);
      return { ...result, cached: false };
    } catch {
      return {
        available: false,
        tracks: [],
        embedUrls: {},
        cached: false,
      };
    }
  });
}

// ── NetAnime (Kaizoku 3: Self-Hosted R2 HLS + Episodes/Stream API) ──────────

interface NetAnimeEpisodeRow {
  id: string;
  number: number;
  title?: string;
  isFiller?: boolean;
  hasSub?: boolean;
  hasDub?: boolean;
  selfHosted?: boolean;
  selfHostedDub?: boolean;
}

interface NetAnimeEpisodesInfo {
  gogoId: string | null;
  episodes: NetAnimeEpisodeRow[];
  hasDub: boolean;
  dubEpisodeCount: number;
}

interface NetAnimeExtraction {
  type: 'sub' | 'dub';
  m3u8: string;
  referer: string;
  isSelfHosted: boolean;
  tracks: SubtitleTrack[];
  intro: SkipTime | null;
  outro: SkipTime | null;
  hasSub?: boolean;
  hasDub?: boolean;
}

function safeHostname(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return '';
  }
}

function resolveNetAnimeAssetUrl(rawUrl?: string | null): string {
  const clean = typeof rawUrl === 'string' ? rawUrl.trim() : '';
  if (!clean) return '';
  if (clean.startsWith('/')) return `${NETANIME_BASE}${clean}`;
  return clean;
}

function buildNetAnimeProxyUrl(targetUrl: string, referer?: string): string {
  if (!targetUrl) return targetUrl;
  const refParam = referer ? `&referer=${encodeURIComponent(referer)}` : '';
  return `${NETANIME_PROXY_BASE}?url=${encodeURIComponent(targetUrl)}${refParam}`;
}

function mapNetAnimeSubtitles(rawSubs: any): SubtitleTrack[] {
  if (!Array.isArray(rawSubs)) return [];
  return rawSubs
    .map((t: any) => {
      const file = resolveNetAnimeAssetUrl(t?.url || t?.file);
      if (!file) return null;
      return {
        file,
        label: String(t?.lang || t?.label || 'English'),
        kind: String(t?.kind || 'captions'),
        default: Boolean(t?.default),
      } as SubtitleTrack;
    })
    .filter((t): t is SubtitleTrack => Boolean(t));
}

export async function fetchNetAnimeSkip(
  malId?: number | null,
  ep = 1,
  timeoutMs = 1600
): Promise<{ intro: SkipTime | null; outro: SkipTime | null }> {
  if (!malId) return { intro: null, outro: null };
  const key = 'skip:' + malId + ':' + ep;
  const cached = skipCache.get(key);
  if (cached) return cached;
  return dedup.run(key, async () => {
    const skip = await requestSkip(malId, ep, timeoutMs);
    skipCache.set(key, skip, skip.intro || skip.outro ? AVAIL_TTL_MS : MISSING_TTL_MS);
    return skip;
  });
}

async function requestSkip(malId: number, ep: number, timeoutMs: number) {
  try {
    const res = await fetchWithTimeout(
      `${NETANIME_BASE}/api/skip?malId=${encodeURIComponent(malId)}&episode=${encodeURIComponent(ep)}`,
      { headers: { Accept: 'application/json', 'User-Agent': DEFAULT_USER_AGENT } },
      timeoutMs
    );
    if (!res.ok) return { intro: null, outro: null };
    const json = await res.json();
    const list: any[] = Array.isArray(json?.results) ? json.results : [];
    let intro: SkipTime | null = null;
    let outro: SkipTime | null = null;
    for (const item of list) {
      const st = normalizeSkipWindow({
        start: item?.interval?.startTime,
        end: item?.interval?.endTime,
      });
      if (!st) continue;
      if (item?.skipType === 'op' && !intro) intro = st;
      else if (item?.skipType === 'ed' && !outro) outro = st;
    }
    return { intro, outro };
  } catch {
    return { intro: null, outro: null };
  }
}

async function fetchNetAnimeEpisodes({
  anilistId,
  malId,
  ep = 1,
  timeoutMs = 3500,
}: {
  anilistId: number;
  malId?: number | null;
  ep?: number;
  timeoutMs?: number;
}): Promise<NetAnimeEpisodesInfo | null> {
  const cacheKey = `na:ep:${anilistId}`;
  const cached = netanimeEpisodesCache.get(cacheKey);
  if (cached) return cached;

  return dedup.run(cacheKey, async () => {
    try {
      const qs = new URLSearchParams({
        anilistId: String(anilistId),
        expectedEpisode: String(ep),
      });
      if (malId) qs.set('malId', String(malId));
      const res = await fetchWithTimeout(
        `${NETANIME_BASE}/api/episodes?${qs.toString()}`,
        {
          headers: {
            Accept: 'application/json',
            Referer: `${NETANIME_BASE}/`,
            'User-Agent': DEFAULT_USER_AGENT,
          },
        },
        timeoutMs
      );
      if (!res.ok) return null;
      const json = await res.json();
      const rawEps: any[] = Array.isArray(json?.episodes) ? json.episodes : [];
      const episodes: NetAnimeEpisodeRow[] = rawEps
        .filter((e) => e && e.id && e.number !== undefined)
        .map((e) => ({
          id: String(e.id),
          number: Number(e.number),
          title: e.title ? String(e.title) : undefined,
          isFiller: Boolean(e.isFiller),
          hasSub: typeof e.hasSub === 'boolean' ? e.hasSub : undefined,
          hasDub: typeof e.hasDub === 'boolean' ? e.hasDub : undefined,
          selfHosted: e.selfHosted === true,
          selfHostedDub: e.selfHostedDub === true,
        }));
      const info: NetAnimeEpisodesInfo = {
        gogoId: json?.gogoId ? String(json.gogoId) : null,
        episodes,
        hasDub: Boolean(json?.hasDub || Number(json?.dubEpisodeCount) > 0 || episodes.some((e) => e.hasDub)),
        dubEpisodeCount: Number(json?.dubEpisodeCount) || 0,
      };
      if (episodes.length > 0 || info.gogoId) {
        netanimeEpisodesCache.set(cacheKey, info, MISSING_TTL_MS);
      }
      return info;
    } catch {
      return null;
    }
  });
}

export async function checkEpisodeTracks(anilistId: number, ep: number, malId?: number | null) {
  if (!Number.isSafeInteger(anilistId) || anilistId <= 0 || !Number.isSafeInteger(ep) || ep <= 0) {
    return trackFlags(ep, []);
  }
  const result = await checkStrmcxAvailability({ anilistId, malId, ep, timeoutMs: 2400 });
  const flags = trackFlags(ep, result.available ? result.tracks : []);
  const row = netanimeEpisodesCache.get(`na:ep:${anilistId}`)?.episodes.find(r => r.number === ep);
  if (row?.hasSub || row?.selfHosted) flags.sub = true;
  if (row?.hasDub || row?.selfHostedDub) flags.dub = true;
  return flags;
}

// Reuse the same index and per-episode requests as playback. A long-running
// show costs one index request and at most two track checks on a normal load.
export async function getEpisodeCatalog(query: EpisodeQuery): Promise<EpisodeTrack[]> {
  const { anilistId, malId, limit } = query;
  if (!Number.isSafeInteger(anilistId) || anilistId < 1 || limit === 0) return [];
  const requested = Math.min(query.requested || 1, limit ?? Infinity);
  const targets = new Set([requested]);
  if (limit && !query.finished) targets.add(limit);
  const check = (ep: number) => checkEpisodeTracks(anilistId, ep, malId);
  const [index, checks] = await Promise.all([
    fetchNetAnimeEpisodes({ anilistId, malId, ep: requested }),
    Promise.all(Array.from(targets, check)),
  ]);
  const rows = index?.episodes || [];
  const merge = () => mergeEpisodes(query, rows, index?.dubEpisodeCount || 0, checks);
  const indexed = mergeEpisodes(query, rows, index?.dubEpisodeCount || 0, []);
  // If the series index is missing, keep adjacent episodes reachable without
  // scanning an entire season. The next navigation reuses the positive cache.
  if (!indexed.length) {
    const adjacent = [requested - 1, requested + 1].filter(n => n > 0 && n <= (limit ?? Infinity) && !targets.has(n));
    checks.push(...await Promise.all(adjacent.map(check)));
  }
  // MegaPlay has no series index. Only resolve a single otherwise missing
  // episode when opening it, and reuse its source in the player.
  if (query.audio && !checks.some(row => row.number === requested && (row.sub || row.dub)) &&
      !indexed.some(row => row.number === requested)) {
    const type = query.audio;
    const key = buildStreamCacheKey({ anilistId, malId, ep: requested, type });
    const mp = confirmedMegaplay.get(key) || await dedup.run('confirm:' + key, () =>
      extractMegaplayPage(`https://megaplay.buzz/stream/ani/${anilistId}/${requested}/${type}`, type, 1800)
        .catch(() => null)
    );
    if (mp) {
      confirmedMegaplay.set(key, mp, MISSING_TTL_MS);
      checks.push(trackFlags(requested, [mp.type.toLowerCase()]));
    }
  }
  return merge();
}

async function fetchNetAnimeSelfHosted({
  anilistId,
  ep,
  type,
  timeoutMs = 3200,
}: {
  anilistId: number;
  ep: number;
  type: 'sub' | 'dub';
  timeoutMs?: number;
}): Promise<{ m3u8: string; tracks: SubtitleTrack[] } | null> {
  try {
    const res = await fetchWithTimeout(
      `${NETANIME_BASE}/api/selfhosted/${encodeURIComponent(anilistId)}/${encodeURIComponent(ep)}?audio=${type}`,
      {
        headers: {
          Accept: 'application/json',
          Referer: `${NETANIME_BASE}/watch/${anilistId}/${ep}`,
          'User-Agent': DEFAULT_USER_AGENT,
        },
      },
      timeoutMs
    );
    if (!res.ok) return null;
    const json = await res.json();
    const list: any[] = Array.isArray(json?.sources) ? json.sources : [];
    const match = list.find((s) => {
      if (!s?.url) return false;
      return type === 'dub' ? s.isDub === true : s.isDub !== true;
    });
    if (!match?.url) return null;
    const m3u8 = resolveNetAnimeAssetUrl(match.url);
    if (!m3u8) return null;
    return {
      m3u8,
      tracks: mapNetAnimeSubtitles(json?.subtitles),
    };
  } catch {
    return null;
  }
}

async function fetchNetAnimeUpstreamStream({
  episodeId,
  type,
  timeoutMs = 4200,
}: {
  episodeId: string;
  type: 'sub' | 'dub';
  timeoutMs?: number;
}): Promise<{
  m3u8: string;
  referer: string;
  tracks: SubtitleTrack[];
  intro: SkipTime | null;
  outro: SkipTime | null;
} | null> {
  try {
    const res = await fetchWithTimeout(
      `${NETANIME_BASE}/api/stream/${encodeURIComponent(episodeId)}?servers=true&audio=${type}`,
      {
        headers: {
          Accept: 'application/json',
          Referer: `${NETANIME_BASE}/`,
          'User-Agent': DEFAULT_USER_AGENT,
        },
      },
      timeoutMs
    );
    if (!res.ok) return null;
    const json = await res.json();
    const candidates: Array<{ url: string; referer: string; isDub?: boolean }> = [];
    const topRef = typeof json?.headers?.Referer === 'string' ? json.headers.Referer : 'https://megaplay.buzz/';

    if (Array.isArray(json?.servers)) {
      for (const srv of json.servers) {
        const srvRef = typeof srv?.headers?.Referer === 'string' ? srv.headers.Referer : topRef;
        if (Array.isArray(srv?.sources)) {
          for (const s of srv.sources) {
            if (s?.url) candidates.push({ url: String(s.url), referer: srvRef, isDub: s.isDub });
          }
        }
      }
    }
    if (Array.isArray(json?.sources)) {
      for (const s of json.sources) {
        if (s?.url) candidates.push({ url: String(s.url), referer: topRef, isDub: s.isDub });
      }
    }

    const picked =
      type === 'dub'
        ? candidates.find((c) => c.isDub === true)
        : candidates.find((c) => c.isDub !== true) || candidates[0];
    if (!picked?.url) return null;

    const m3u8 = resolveNetAnimeAssetUrl(picked.url);
    if (!m3u8) return null;

    return {
      m3u8,
      referer: picked.referer || 'https://megaplay.buzz/',
      tracks: mapNetAnimeSubtitles(json?.subtitles),
      intro: normalizeSkipWindow(json?.skipData?.intro),
      outro: normalizeSkipWindow(json?.skipData?.outro),
    };
  } catch {
    return null;
  }
}

async function resolveNetAnimeStream({
  anilistId,
  malId,
  ep = 1,
  type = 'sub',
  timeoutMs = 4500,
}: {
  anilistId?: number | null;
  malId?: number | null;
  ep?: number;
  type?: 'sub' | 'dub';
  timeoutMs?: number;
}): Promise<NetAnimeExtraction | null> {
  if (!anilistId) return null;
  const normalizedType: 'sub' | 'dub' = type === 'dub' ? 'dub' : 'sub';

  const selfHostedPromise = fetchNetAnimeSelfHosted({
    anilistId,
    ep,
    type: normalizedType,
    timeoutMs: Math.min(3400, timeoutMs),
  });
  const episodesPromise = fetchNetAnimeEpisodes({
    anilistId,
    malId,
    ep,
    timeoutMs: Math.min(3600, timeoutMs),
  });
  const skipPromise = malId
    ? fetchNetAnimeSkip(malId, ep, 1600)
    : Promise.resolve({ intro: null, outro: null });

  const selfHosted = await selfHostedPromise;
  if (selfHosted) {
    const [epInfo, skip] = await Promise.all([
      settleWithin(episodesPromise, 150),
      settleWithin(skipPromise, 400),
    ]);
    return {
      type: normalizedType,
      m3u8: selfHosted.m3u8,
      referer: `${NETANIME_BASE}/`,
      isSelfHosted: true,
      tracks: selfHosted.tracks,
      intro: skip?.intro || null,
      outro: skip?.outro || null,
      hasSub: normalizedType === 'sub' ? true : undefined,
      hasDub: normalizedType === 'dub' ? true : epInfo?.hasDub,
    };
  }

  const epInfo = await episodesPromise;
  if (!epInfo) return null;
  const matched = epInfo.episodes.find((item) => item.number === ep);
  const episodeId =
    matched?.id && !matched.id.startsWith('sh-')
      ? matched.id
      : epInfo.gogoId
        ? `${epInfo.gogoId}?ep=${ep}`
        : null;
  if (!episodeId) return null;
  if (
    normalizedType === 'dub' &&
    matched &&
    matched.hasDub === false &&
    !epInfo.hasDub
  ) {
    return null;
  }

  const upstream = await fetchNetAnimeUpstreamStream({
    episodeId,
    type: normalizedType,
    timeoutMs,
  });
  if (!upstream) return null;

  const skipFallback =
    !upstream.intro && !upstream.outro ? await settleWithin(skipPromise, 300) : null;

  return {
    type: normalizedType,
    m3u8: upstream.m3u8,
    referer: upstream.referer,
    isSelfHosted: upstream.m3u8.startsWith(`${NETANIME_BASE}/api/hls/`),
    tracks: upstream.tracks,
    intro: upstream.intro || skipFallback?.intro || null,
    outro: upstream.outro || skipFallback?.outro || null,
    hasSub: matched?.hasSub ?? (normalizedType === 'sub' ? true : undefined),
    hasDub: matched?.hasDub ?? (normalizedType === 'dub' ? true : epInfo.hasDub),
  };
}

// ── Unified Stream Service ───────────────────────────────────────────────────

interface RawResolutionResult {
  anilistId: number | null;
  malId: number | null;
  episodeId: string | null;
  ep: number;
  requestedType: 'sub' | 'dub';
  resolvedType: 'sub' | 'dub';
  megaplayType: 'sub' | 'dub';
  megaplay: MegaplayExtraction | null;
  netanime: NetAnimeExtraction | null;
  strmcxSnapshot: StrmcxInfo;
}

export interface KaizokuWatchResult extends WatchData {
  ok: boolean;
  cached: boolean;
  timingMs: number;
  strmcx?: StrmcxInfo;
  ids?: { anilistId: number | null; malId: number | null; ep: number };
}

function buildStreamCacheKey({
  anilistId,
  malId,
  ep,
  type,
}: {
  anilistId?: number | null;
  malId?: number | null;
  ep: number;
  type: 'sub' | 'dub';
}) {
  const idPart =
    anilistId && malId
      ? `ani:${anilistId}:mal:${malId}`
      : anilistId
        ? `ani:${anilistId}`
        : malId
          ? `mal:${malId}`
          : 'none';
  return `stream:${idPart}:e:${ep}:t:${type}`;
}

async function resolveCore({
  anilistId,
  malId,
  ep,
  type,
  fallbackToSub,
  preferredProvider,
}: {
  anilistId?: number | null;
  malId?: number | null;
  ep: number;
  type: 'sub' | 'dub';
  fallbackToSub: boolean;
  preferredProvider?: string;
}): Promise<RawResolutionResult> {
  const cachedPair = getCachedIdPair({ anilistId, malId });
  let ani = Number(anilistId || cachedPair?.anilistId) || null;
  let mal = Number(malId || cachedPair?.malId) || null;

  if (!ani && mal) {
    const resolved = await resolveIdPair({ anilistId: ani, malId: mal }).catch(() => null);
    if (resolved?.anilistId) ani = resolved.anilistId;
    if (resolved?.malId) mal = resolved.malId;
  }

  const preferKaizoku3 = (preferredProvider || '').toLowerCase().trim() === 'kaizoku 3';

  const strmcxPromise =
    ani || mal
      ? checkStrmcxAvailability({ anilistId: ani, malId: mal, ep })
      : Promise.resolve<StrmcxInfo>({ available: false, tracks: [], embedUrls: {} });

  const netanimePromise = resolveNetAnimeStream({
    anilistId: ani,
    malId: mal,
    ep,
    type,
  }).catch(() => null);

  const confirmed = confirmedMegaplay.get(buildStreamCacheKey({ anilistId: ani, malId: mal, ep, type }));
  const megaplayPromise = confirmed ? Promise.resolve(confirmed) : resolveMegaplayStream({
    anilistId: ani,
    malId: mal,
    ep,
    type,
  }).catch(() => null);

  let megaplay: MegaplayExtraction | null = null;
  let megaplayType: 'sub' | 'dub' = type;
  let netanime: NetAnimeExtraction | null = null;

  if (preferKaizoku3) {
    netanime = await netanimePromise;
    if (netanime) {
      megaplay = await settleWithin(megaplayPromise, 250);
    } else {
      megaplay = await megaplayPromise;
    }
  } else {
    megaplay = await megaplayPromise;
    if (megaplay) {
      netanime = await settleWithin(netanimePromise, 1100);
    } else {
      netanime = await netanimePromise;
    }
  }

  if (type === 'dub' && fallbackToSub && !megaplay && !netanime) {
    const [mpSub, naSub] = await Promise.all([
      resolveMegaplayStream({ anilistId: ani, malId: mal, ep, type: 'sub' }).catch(() => null),
      resolveNetAnimeStream({ anilistId: ani, malId: mal, ep, type: 'sub' }).catch(() => null),
    ]);
    megaplay = mpSub;
    netanime = naSub;
    megaplayType = 'sub';
  }

  let strmcx = getCachedStrmcxAvailability({ anilistId: ani, malId: mal, ep });
  if (!strmcx) {
    if ((!megaplay && !netanime) || /kaizoku 2|hard sub|strm\.cx/i.test(preferredProvider || '')) {
      strmcx = await strmcxPromise;
    } else {
      const settled = await settleWithin(strmcxPromise, 120);
      strmcx = settled || {
        available: null,
        pending: true,
        tracks: [],
        embedUrls: {},
      };
    }
  }

  const finalPair = getCachedIdPair({ anilistId: ani, malId: mal }) || {
    anilistId: ani,
    malId: mal,
  };

  const mpActualType: 'sub' | 'dub' =
    megaplay?.type?.toLowerCase() === 'dub' ? 'dub' : megaplay ? 'sub' : megaplayType;

  return {
    anilistId: finalPair.anilistId || ani,
    malId: finalPair.malId || mal,
    episodeId: null,
    ep,
    requestedType: type,
    resolvedType: megaplay
      ? mpActualType
      : netanime
        ? netanime.type
        : strmcx?.tracks?.includes('dub') && type === 'dub'
          ? 'dub'
          : 'sub',
    megaplayType: mpActualType,
    megaplay,
    netanime,
    strmcxSnapshot: strmcx,
  };
}

function formatWatchResult(
  raw: RawResolutionResult,
  proxyOrigin: string,
  strmcxInfo: StrmcxInfo,
  timingMs: number,
  cached: boolean
): KaizokuWatchResult {
  const mp = raw.megaplay;
  const referer = mp?.referer || 'https://megaplay.buzz/';
  const directM3u8 = mp?.m3u8 || null;
  const proxiedM3u8 =
    directM3u8 && proxyOrigin ? buildLocalProxyUrl(proxyOrigin, directM3u8, referer) : directM3u8;

  const urls = strmcxInfo.available ? strmcxInfo.embedUrls : {};
  const strmUrl = (raw.requestedType === 'dub' && urls.dub) || urls.ssub || urls.sub;
  const hardSubUrl = urls.hsub;
  const timings = {
    intro: mp?.intro || raw.netanime?.intro || undefined,
    outro: mp?.outro || raw.netanime?.outro || undefined,
  };

  const servers: VideoServer[] = [];
  const sources: VideoSource[] = [];

  if (mp && directM3u8) {
    servers.push({
      id: `kaizoku-1-${raw.megaplayType}`,
      name: 'Kaizoku 1',
      type: raw.megaplayType,
    });
    const tracks: VideoTrack[] = (mp.subtitleTracks || []).map((t) => ({
      file: proxyOrigin ? buildLocalProxyUrl(proxyOrigin, t.file, referer) : t.file,
      label: t.label,
      kind: t.kind,
      default: t.default,
    }));
    sources.push({
      server: 'Kaizoku 1',
      type: raw.megaplayType,
      url: directM3u8,
      m3u8: proxiedM3u8,
      referer,
      proxyUrl: proxiedM3u8,
      tracks,
      intro: mp.intro || undefined,
      outro: mp.outro || undefined,
      allSources: (mp.allSources || []).map((s) => ({
        file: proxyOrigin ? buildLocalProxyUrl(proxyOrigin, s.file, referer) : s.file,
        label: s.label || 'auto',
      })),
    });
  }

  if (strmUrl) {
    const embedTrackType =
      raw.requestedType === 'dub' && strmcxInfo?.embedUrls?.dub ? 'dub' : 'sub';
    servers.push({
      id: `kaizoku-2-${embedTrackType}`,
      name: 'Kaizoku 2',
      type: embedTrackType,
    });
    sources.push({
      server: 'Kaizoku 2',
      type: embedTrackType,
      url: strmUrl,
      ...timings,
      m3u8: null,
      referer: 'https://strm.cx/',
      proxyUrl: null,
      tracks: [],
    });
  }

  const na = raw.netanime;
  const naUrl = na?.m3u8 || null;
  if (na && naUrl) {
    const naReferer = na.referer || (na.isSelfHosted ? `${NETANIME_BASE}/` : 'https://megaplay.buzz/');
    const naDirect =
      na.isSelfHosted || /(^|\.)r2\.(dev|cloudflarestorage\.com)$/i.test(safeHostname(naUrl));
    const naPlayableM3u8 = naDirect
      ? naUrl
      : proxyOrigin
        ? buildLocalProxyUrl(proxyOrigin, naUrl, naReferer)
        : buildNetAnimeProxyUrl(naUrl, naReferer);
    servers.push({
      id: `kaizoku-3-${na.type}`,
      name: 'Kaizoku 3',
      type: na.type,
    });
    const naTracks: VideoTrack[] = (na.tracks || []).map((t) => {
      const trackDirect = na.isSelfHosted || t.file.startsWith(`${NETANIME_BASE}/api/hls/`);
      return {
        file: trackDirect
          ? t.file
          : proxyOrigin
            ? buildLocalProxyUrl(proxyOrigin, t.file, naReferer)
            : buildNetAnimeProxyUrl(t.file, naReferer),
        label: t.label || 'English',
        kind: t.kind || 'captions',
        default: Boolean(t.default),
      };
    });
    sources.push({
      server: 'Kaizoku 3',
      type: na.type,
      url: naUrl,
      m3u8: naPlayableM3u8,
      referer: naReferer,
      proxyUrl: naPlayableM3u8,
      tracks: naTracks,
      intro: na.intro || undefined,
      outro: na.outro || undefined,
      allSources: [],
    });
  }

  // Supplement provider-rendered captions with usable same-episode sidecars.
  const softSub = sources.find(s => s.server === 'Kaizoku 2' && s.type === 'sub');
  if (softSub) {
    softSub.tracks = sources.find(s => s.type === 'sub' && s.tracks?.length)?.tracks || [];
  }

  if (hardSubUrl && (raw.requestedType === 'sub' || !sources.length)) {
    servers.push({
      id: 'kaizoku-2-hsub',
      name: 'Hard Sub',
      type: 'sub',
    });
    sources.push({
      server: 'Hard Sub',
      type: 'sub',
      url: hardSubUrl,
      ...timings,
      m3u8: null,
      referer: 'https://strm.cx/',
      proxyUrl: null,
      tracks: [],
    });
  }

  const strmTracks = strmcxInfo?.tracks || [];
  return {
    ok: sources.length > 0,
    cached,
    timingMs,
    episode: {
      number: String(raw.ep),
      title: `Episode ${raw.ep}`,
      dataMal: raw.malId ? String(raw.malId) : undefined,
      hasSub:
        Boolean(mp && raw.megaplayType === 'sub') ||
        na?.type === 'sub' ||
        Boolean(na?.hasSub) ||
        strmTracks.some((t) => t !== 'dub'),
      hasDub:
        Boolean(mp && raw.megaplayType === 'dub') ||
        na?.type === 'dub' ||
        Boolean(na?.hasDub) ||
        strmTracks.includes('dub'),
    },
    servers,
    sources,
    strmcx: strmcxInfo,
    ids: { anilistId: raw.anilistId, malId: raw.malId, ep: raw.ep },
  };
}

export function prefetchKaizokuEpisode({
  anilistId,
  malId,
  ep,
  type = 'sub',
  preferredProvider,
}: {
  anilistId?: number | null;
  malId?: number | null;
  ep: number;
  type?: 'sub' | 'dub';
  preferredProvider?: string;
}): void {
  if (!anilistId && !malId) return;
  const cacheKey = buildStreamCacheKey({ anilistId, malId, ep, type });
  if (streamCache.get(cacheKey)) return;

  void dedup
    .run(cacheKey, async () => {
      const res = await resolveCore({
        anilistId,
        malId,
        ep,
        type,
        fallbackToSub: true,
        preferredProvider,
      });
      if (res.megaplay || res.netanime) streamCache.set(cacheKey, res, STREAM_TTL_MS);
      return res;
    })
    .catch(() => {});
}

export async function getKaizokuWatchData({
  anilistId,
  malId,
  ep = 1,
  type = 'sub',
  fallbackToSub = true,
  prefetchNext = false,
  proxyOrigin = '',
  bypassCache = false,
  preferredProvider,
}: {
  anilistId?: number | null;
  malId?: number | null;
  ep?: number;
  type?: 'sub' | 'dub';
  fallbackToSub?: boolean;
  prefetchNext?: boolean;
  proxyOrigin?: string;
  bypassCache?: boolean;
  preferredProvider?: string;
}): Promise<KaizokuWatchResult> {
  const t0 = Date.now();
  const normalizedEp = Math.max(1, Number(ep) || 1);
  const normalizedType: 'sub' | 'dub' = type === 'dub' ? 'dub' : 'sub';
  const ani = anilistId ? Number(anilistId) : null;
  const mal = malId ? Number(malId) : null;
  const cacheKey = buildStreamCacheKey({
    anilistId: ani,
    malId: mal,
    ep: normalizedEp,
    type: normalizedType,
  });

  const preferKaizoku3 = (preferredProvider || '').toLowerCase().trim() === 'kaizoku 3';

  if (!bypassCache) {
    const cachedRaw = streamCache.get(cacheKey);
    if (cachedRaw && !(preferKaizoku3 && !cachedRaw.netanime)) {
      const latestStrmcx = getCachedStrmcxAvailability({
        anilistId: cachedRaw.anilistId,
        malId: cachedRaw.malId,
        ep: normalizedEp,
      });
      const strmcxInfo = latestStrmcx || cachedRaw.strmcxSnapshot;
      if (prefetchNext && (cachedRaw.anilistId || cachedRaw.malId)) {
        prefetchKaizokuEpisode({
          anilistId: cachedRaw.anilistId,
          malId: cachedRaw.malId,
          ep: normalizedEp + 1,
          type: normalizedType,
          preferredProvider,
        });
      }
      return formatWatchResult(cachedRaw, proxyOrigin, strmcxInfo, Date.now() - t0, true);
    }
  }

  const raw = await dedup.run(cacheKey, async () => {
    const res = await resolveCore({
      anilistId: ani,
      malId: mal,
      ep: normalizedEp,
      type: normalizedType,
      fallbackToSub,
      preferredProvider,
    });
    if (res.megaplay || res.netanime) {
      streamCache.set(cacheKey, res, STREAM_TTL_MS);
      if (res.anilistId && res.malId) {
        const canonical = buildStreamCacheKey({
          anilistId: res.anilistId,
          malId: res.malId,
          ep: normalizedEp,
          type: normalizedType,
        });
        streamCache.set(canonical, res, STREAM_TTL_MS);
      }
    }
    return res;
  });

  if (prefetchNext && (raw.anilistId || raw.malId)) {
    prefetchKaizokuEpisode({
      anilistId: raw.anilistId,
      malId: raw.malId,
      ep: normalizedEp + 1,
      type: normalizedType,
      preferredProvider,
    });
  }

  return formatWatchResult(raw, proxyOrigin, raw.strmcxSnapshot, Date.now() - t0, false);
}

export function clearKaizokuApiCaches(): void {
  streamCache.clear();
  confirmedMegaplay.clear();
  availCache.clear();
  skipCache.clear();
  netanimeEpisodesCache.clear();
  idCache.clear();
}
