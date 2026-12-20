import { bridgeCall, isNativeWebView } from '../lib/nativeBridge';
import type {
  AniListAnime,
  TmdbAnimeEnrichment,
  TmdbArtworkItem,
  TmdbEpisodeInfo,
} from '../types/anime';
import { findStreamingEpisode } from './anilist';
import { fetchAniZipMapping } from './aniZip';
import { tursoCache } from './tursoClient';

const TMDB_BASE = 'https://api.themoviedb.org/3';
const TMDB_IMAGE_BASE = 'https://image.tmdb.org/t/p';
const STORAGE_KEY = 'kaizoku_tmdb_cache_v5';
const CACHE_TTL_MS = 12 * 60 * 60 * 1000;
const TMDB_AIRING_TTL_MS = 2 * 60 * 60 * 1000;
const TMDB_FINISHED_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const TMDB_STALE_MAX_MS = 30 * 24 * 60 * 60 * 1000;
let preferTmdbProxy = false;

function getTmdbKey(): string {
  const metaEnv =
    typeof import.meta !== 'undefined'
      ? (import.meta as unknown as { env?: Record<string, string | undefined> }).env
      : undefined;
  const nodeEnv = (
    globalThis as unknown as {
      process?: { env?: Record<string, string | undefined> };
    }
  ).process?.env;
  return (
    metaEnv?.VITE_TMDB_API_KEY ||
    nodeEnv?.VITE_TMDB_API_KEY ||
    '3dfa4bae246f35044e56a6dcd3294e3f'
  );
}

interface StoredCache {
  [anilistId: string]: TmdbAnimeEnrichment | null;
}

const memoryCache = new Map<number, TmdbAnimeEnrichment | null>();
const inflightMap = new Map<number, Promise<TmdbAnimeEnrichment | null>>();
const tmdbBgRefresh = new Set<number>();
let hydratedStorage = false;

function hydrateFromStorage() {
  if (hydratedStorage || typeof localStorage === 'undefined') return;
  hydratedStorage = true;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as StoredCache;
    const now = Date.now();
    for (const [idStr, val] of Object.entries(parsed)) {
      if (val && now - val.fetchedAt < CACHE_TTL_MS) {
        memoryCache.set(Number(idStr), val);
      }
    }
  } catch {
    // Ignore storage parse failures
  }
}

function persistToStorage(anilistId: number, value: TmdbAnimeEnrichment | null) {
  if (typeof localStorage === 'undefined' || !value) return;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    const current: StoredCache = raw ? (JSON.parse(raw) as StoredCache) : {};
    current[String(anilistId)] = value;
    // Keep cache bounded to ~40 entries
    const keys = Object.keys(current);
    if (keys.length > 40) {
      delete current[keys[0]];
    }
    localStorage.setItem(STORAGE_KEY, JSON.stringify(current));
  } catch {
    // Ignore quota limits
  }
}

interface TmdbSearchResult {
  id: number;
  name?: string;
  original_name?: string;
  title?: string;
  original_title?: string;
  first_air_date?: string;
  release_date?: string;
  genre_ids?: number[];
  origin_country?: string[];
  popularity?: number;
}

interface TmdbImageAsset {
  file_path: string;
  iso_639_1: string | null;
  vote_average: number;
  width: number;
  height: number;
}

interface TmdbSeasonSummary {
  season_number: number;
  name: string;
  air_date: string | null;
  episode_count: number;
}

interface TmdbShowResponse {
  id: number;
  name?: string;
  title?: string;
  tagline?: string;
  overview?: string;
  backdrop_path?: string | null;
  poster_path?: string | null;
  runtime?: number | null;
  release_date?: string | null;
  vote_average?: number | null;
  seasons?: TmdbSeasonSummary[];
  images?: {
    logos?: TmdbImageAsset[];
    backdrops?: TmdbImageAsset[];
    posters?: TmdbImageAsset[];
  };
}

interface TmdbSeasonDetailResponse {
  episodes?: Array<{
    episode_number: number;
    name: string;
    overview: string;
    still_path: string | null;
    air_date: string | null;
    runtime: number | null;
    vote_average: number | null;
  }>;
}

function stripSeasonSuffix(raw: string): { base: string; seasonHint: number | null } {
  let seasonHint: number | null = null;
  const ordinalMatch = raw.match(
    /\b(?:season\s*(\d+)|(\d+)(?:st|nd|rd|th)\s*season|part\s*(\d+)|cour\s*(\d+))\b/i
  );
  if (ordinalMatch) {
    const num = Number(
      ordinalMatch[1] || ordinalMatch[2] || ordinalMatch[3] || ordinalMatch[4]
    );
    if (Number.isFinite(num) && num > 0) seasonHint = num;
  }

  const base = raw
    .replace(
      /[:\-–—]?\s*\b(?:the\s+final\s+season|final\s+season|season\s*\d+|\d+(?:st|nd|rd|th)\s*season|part\s*\d+|cour\s*\d+)\b.*$/i,
      ''
    )
    .replace(/\s+(II|III|IV|V)$/i, (_, roman: string) => {
      const map: Record<string, number> = { II: 2, III: 3, IV: 4, V: 5 };
      if (!seasonHint) seasonHint = map[roman.toUpperCase()] || null;
      return '';
    })
    .replace(/[:\-–—]\s*$/, '')
    .trim();

  return { base: base || raw.trim(), seasonHint };
}

function normalizeTitle(str: string): string {
  return str
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function scoreCandidate(
  candidate: TmdbSearchResult,
  queryTitles: string[],
  targetYear?: number | null
): number {
  let score = 0;
  if (candidate.genre_ids?.includes(16)) score += 60; // Animation genre
  if (
    candidate.origin_country?.some((c) => c === 'JP' || c === 'KR' || c === 'CN')
  ) {
    score += 25;
  }

  const candTitles = [
    candidate.name,
    candidate.original_name,
    candidate.title,
    candidate.original_title,
  ]
    .filter((t): t is string => Boolean(t))
    .map(normalizeTitle);

  for (const q of queryTitles) {
    const nq = normalizeTitle(q);
    if (!nq) continue;
    for (const ct of candTitles) {
      if (ct === nq) {
        score += 55;
      } else if (ct.includes(nq) || nq.includes(ct)) {
        score += 28;
      }
    }
  }

  const airDate = candidate.first_air_date || candidate.release_date;
  if (airDate && targetYear) {
    const candYear = Number(airDate.slice(0, 4));
    if (candYear === targetYear) score += 25;
    else if (candYear < targetYear && targetYear - candYear <= 8) score += 12;
    else if (candYear > targetYear + 1) score -= 20;
  }

  score += Math.min(15, (candidate.popularity || 0) / 30);
  return score;
}

async function tmdbGet<T>(path: string, params: Record<string, string> = {}): Promise<T> {
  const apiKey = getTmdbKey();
  const url = new URL(`${TMDB_BASE}${path}`);
  url.searchParams.set('api_key', apiKey);
  for (const [k, v] of Object.entries(params)) {
    url.searchParams.set(k, v);
  }
  const fullUrl = url.toString();

  const fetchViaProxy = async (): Promise<T> => {
    if (isNativeWebView()) {
      return bridgeCall<T>('TMDB_PROXY_FETCH', { url: fullUrl });
    }
    const proxyUrl = fullUrl.replace(
      'https://api.themoviedb.org',
      'https://tmdb-proxy.bgtoons.workers.dev'
    );
    const proxyRes = await fetch(proxyUrl);
    if (!proxyRes.ok) {
      throw new Error(`TMDB proxy failed (${proxyRes.status})`);
    }
    return (await proxyRes.json()) as T;
  };

  if (preferTmdbProxy) {
    return fetchViaProxy();
  }

  try {
    const controller = new AbortController();
    const tid = window.setTimeout(() => controller.abort(), 2600);
    const res = await fetch(fullUrl, { signal: controller.signal });
    window.clearTimeout(tid);
    const ct = res.headers.get('content-type') || '';
    if (!res.ok || !ct.includes('application/json')) {
      throw new Error(`TMDB blocked or error (${res.status})`);
    }
    return (await res.json()) as T;
  } catch (err) {
    preferTmdbProxy = true;
    try {
      return await fetchViaProxy();
    } catch {
      throw err instanceof Error ? err : new Error('TMDB fetch failed');
    }
  }
}

function pickBestLogo(logos?: TmdbImageAsset[]): string | null {
  if (!logos?.length) return null;
  const raster = logos.filter(
    (l) => l.file_path && !l.file_path.toLowerCase().endsWith('.svg')
  );
  const pool = raster.length ? raster : [];
  if (!pool.length) return null;
  const sorted = [...pool].sort((a, b) => {
    const langRank = (iso: string | null) =>
      iso === 'en' ? 3 : iso === null ? 2 : iso === 'ja' ? 1 : 0;
    const lr = langRank(b.iso_639_1) - langRank(a.iso_639_1);
    if (lr !== 0) return lr;
    const vDiff = (b.vote_average || 0) - (a.vote_average || 0);
    if (Math.abs(vDiff) > 0.5) return vDiff;
    return (b.width || 0) * (b.height || 0) - (a.width || 0) * (a.height || 0);
  });
  const chosen = sorted[0];
  return chosen?.file_path ? `${TMDB_IMAGE_BASE}/w500${chosen.file_path}` : null;
}

function pickBestBackdropPath(
  backdrops?: TmdbImageAsset[],
  fallbackPath?: string | null
): string | null {
  if (backdrops?.length) {
    const sorted = [...backdrops].sort((a, b) => {
      // Prefer textless (iso_639_1 === null) highest-resolution artwork
      const textlessA = a.iso_639_1 === null ? 1 : 0;
      const textlessB = b.iso_639_1 === null ? 1 : 0;
      if (textlessA !== textlessB) return textlessB - textlessA;
      const areaDiff =
        (b.width || 0) * (b.height || 0) - (a.width || 0) * (a.height || 0);
      if (areaDiff !== 0) return areaDiff;
      return (b.vote_average || 0) - (a.vote_average || 0);
    });
    if (sorted[0]?.file_path) return sorted[0].file_path;
  }
  return fallbackPath || null;
}

function collectArtworkList(
  assets: TmdbImageAsset[] | undefined,
  limit: number,
  preferTextless = true
): TmdbArtworkItem[] {
  if (!assets?.length) return [];
  const sorted = [...assets].sort((a, b) => {
    if (preferTextless) {
      const ta = a.iso_639_1 === null ? 1 : 0;
      const tb = b.iso_639_1 === null ? 1 : 0;
      if (ta !== tb) return tb - ta;
    }
    const areaDiff = (b.width || 0) * (b.height || 0) - (a.width || 0) * (a.height || 0);
    if (areaDiff !== 0) return areaDiff;
    return (b.vote_average || 0) - (a.vote_average || 0);
  });
  const seen = new Set<string>();
  const out: TmdbArtworkItem[] = [];
  for (const item of sorted) {
    if (!item.file_path || seen.has(item.file_path)) continue;
    seen.add(item.file_path);
    out.push({
      url: `${TMDB_IMAGE_BASE}/original${item.file_path}`,
      width: item.width || 0,
      height: item.height || 0,
      lang: item.iso_639_1,
    });
    if (out.length >= limit) break;
  }
  return out;
}

type RawTmdbEpisode = NonNullable<TmdbSeasonDetailResponse['episodes']>[number];

function pickStartSeason(
  seasons: TmdbSeasonSummary[] | undefined,
  anime: AniListAnime,
  seasonHint: number | null,
  aniSeasonNum?: number | null
): number {
  const regular = (seasons || []).filter((s) => s.season_number > 0);
  if (!regular.length) return 1;

  const targetYear = anime.startDate?.year || anime.seasonYear;
  const targetMonth = anime.startDate?.month || 1;

  // 1. Match by air_date proximity to AniList startDate
  if (targetYear) {
    const targetEpoch = new Date(targetYear, targetMonth - 1, 15).getTime();
    let bestSeason: TmdbSeasonSummary | null = null;
    let bestDiffDays = Infinity;

    for (const s of regular) {
      if (!s.air_date) continue;
      const d = new Date(s.air_date).getTime();
      if (Number.isNaN(d)) continue;
      const diffDays = Math.abs(d - targetEpoch) / 86400000;
      if (diffDays < bestDiffDays) {
        bestDiffDays = diffDays;
        bestSeason = s;
      }
    }

    if (bestSeason && bestDiffDays <= 75) {
      return bestSeason.season_number;
    }
  }

  // 2. Match explicit season hint from title ("Season 2", "3rd Season")
  if (seasonHint) {
    const exact = regular.find((s) => s.season_number === seasonHint);
    if (exact) return exact.season_number;
  }

  // 3. Match AniZip starting season when valid
  if (aniSeasonNum != null) {
    const exactAni = regular.find((s) => s.season_number === aniSeasonNum);
    if (exactAni) return exactAni.season_number;
  }

  return regular[0].season_number;
}

async function fetchSeasonsBatched(
  tmdbId: number,
  seasonNumbers: number[],
  batchSize = 5
): Promise<TmdbSeasonDetailResponse[]> {
  const results: TmdbSeasonDetailResponse[] = [];
  for (let i = 0; i < seasonNumbers.length; i += batchSize) {
    const batch = seasonNumbers.slice(i, i + batchSize);
    const chunk = await Promise.all(
      batch.map((sn) =>
        tmdbGet<TmdbSeasonDetailResponse>(`/tv/${tmdbId}/season/${sn}`).catch(() => ({
          episodes: [],
        }))
      )
    );
    results.push(...chunk);
  }
  return results;
}

function cleanGenericEpTitle(title?: string | null): string {
  if (!title) return '';
  const trimmed = title.trim();
  if (!trimmed || /^Episode\s+\d+$/i.test(trimmed)) return '';
  return trimmed;
}

async function resolveTmdbForAnime(
  anime: AniListAnime,
  includeEpisodes: boolean
): Promise<TmdbAnimeEnrichment | null> {
  const aniZip = includeEpisodes ? await fetchAniZipMapping(anime.id) : null;
  const hasKey = Boolean(getTmdbKey());
  if (!hasKey && !aniZip) return null;

  const isMovie = anime.format === 'MOVIE';
  const searchType = isMovie ? 'movie' : 'tv';
  let tmdbId: number | null = aniZip?.tmdbId ?? null;
  let detectedSeasonHint: number | null = null;

  const rawTitles = [
    anime.title.english,
    anime.title.romaji,
    ...(anime.synonyms || []).slice(0, 2),
  ].filter((t): t is string => Boolean(t && t.trim()));

  const candidatesText: string[] = [];
  for (const t of rawTitles) {
    const { base, seasonHint } = stripSeasonSuffix(t);
    if (!detectedSeasonHint && seasonHint) detectedSeasonHint = seasonHint;
    if (!candidatesText.includes(base)) candidatesText.push(base);
    if (!candidatesText.includes(t)) candidatesText.push(t);
  }

  const targetYear = anime.startDate?.year || anime.seasonYear;

  if (!tmdbId && hasKey) {
    let bestResult: TmdbSearchResult | null = null;
    let bestScore = -1;

    for (const q of candidatesText.slice(0, 3)) {
      try {
        const searchRes = await tmdbGet<{ results?: TmdbSearchResult[] }>(
          `/search/${searchType}`,
          { query: q, include_adult: anime.isAdult ? 'true' : 'false' }
        );
        for (const item of searchRes.results || []) {
          const s = scoreCandidate(item, candidatesText, targetYear);
          if (s > bestScore) {
            bestScore = s;
            bestResult = item;
          }
        }
        if (bestScore >= 110) break;
      } catch {
        // Try next query candidate
      }
    }

    if (bestResult && bestScore >= 40) {
      tmdbId = bestResult.id;
    }
  }

  let details: TmdbShowResponse | null = null;
  if (tmdbId && hasKey) {
    try {
      details = await tmdbGet<TmdbShowResponse>(`/${searchType}/${tmdbId}`, {
        append_to_response: 'images',
        include_image_language: 'en,ja,null',
      });
    } catch {
      details = null;
    }
  }

  const logoUrl = details ? pickBestLogo(details.images?.logos) : null;
  const backdropPath = details
    ? pickBestBackdropPath(details.images?.backdrops, details.backdrop_path)
    : null;
  const backdropUrl = backdropPath
    ? `${TMDB_IMAGE_BASE}/original${backdropPath}`
    : aniZip?.fanartImage || aniZip?.bannerImage || null;
  const backdropSmallUrl = backdropUrl;
  const backdropSrcSet = null;
  const episodesMap: Record<number, TmdbEpisodeInfo> = {};
  let seasonNumber: number | null = null;

  if (includeEpisodes) {
    if (isMovie && details) {
      episodesMap[1] = {
        episodeNumber: 1,
        absoluteEpisodeNumber: 1,
        name: details.title || anime.title.english || anime.title.romaji || 'Movie',
        overview: details.overview || '',
        stillUrl: details.backdrop_path
          ? `${TMDB_IMAGE_BASE}/w500${details.backdrop_path}`
          : null,
        stillLargeUrl: details.backdrop_path
          ? `${TMDB_IMAGE_BASE}/original${details.backdrop_path}`
          : null,
        airDate: details.release_date || null,
        runtime: details.runtime || anime.duration || null,
        voteAverage: details.vote_average ? Number(details.vote_average.toFixed(1)) : null,
      };
    } else {
      const aniEps = aniZip?.episodes || [];
      const firstAniEp = aniEps[0];
      const regularSeasons = (details?.seasons || []).filter((s) => s.season_number > 0);
      const expectedEps =
        anime.episodes ||
        (anime.nextAiringEpisode ? Math.max(1, anime.nextAiringEpisode.episode - 1) : 0) ||
        aniEps.length ||
        anime.subCount ||
        0;

      let tmdbEps: RawTmdbEpisode[] = [];

      if (tmdbId && regularSeasons.length > 0) {
        try {
          seasonNumber = pickStartSeason(
            regularSeasons,
            anime,
            detectedSeasonHint,
            firstAniEp?.seasonNumber
          );
          const startIdx = Math.max(
            0,
            regularSeasons.findIndex((s) => s.season_number === seasonNumber)
          );
          const firstAbs = firstAniEp?.absoluteEpisodeNumber;

          if (firstAbs && firstAbs > 1 && regularSeasons.length === 1) {
            const single = await fetchSeasonsBatched(tmdbId, [regularSeasons[0].season_number], 1);
            const s1Eps = single[0]?.episodes || [];
            const sliceIdx = s1Eps.findIndex((e) => e.episode_number === firstAbs);
            if (sliceIdx !== -1) {
              tmdbEps = s1Eps.slice(sliceIdx, sliceIdx + (expectedEps || 24));
            }
          } else {
            const seasonsToFetch: number[] = [];
            let accumulated = 0;
            for (let i = startIdx; i < regularSeasons.length; i++) {
              seasonsToFetch.push(regularSeasons[i].season_number);
              accumulated += Math.max(1, regularSeasons[i].episode_count || 0);
              if (expectedEps > 0 && accumulated >= expectedEps - 2) break;
            }
            const results = await fetchSeasonsBatched(tmdbId, seasonsToFetch, 5);
            for (const sd of results) {
              if (sd.episodes?.length) {
                tmdbEps = tmdbEps.concat(sd.episodes);
              }
            }

            // Cour split inside a single TMDB season (e.g. Part 2 starting mid-Season 1)
            if (
              seasonsToFetch.length === 1 &&
              anime.episodes &&
              tmdbEps.length > anime.episodes + 4 &&
              anime.startDate?.year &&
              anime.startDate?.month
            ) {
              const alStartMs = new Date(
                anime.startDate.year,
                anime.startDate.month - 1,
                (anime.startDate.day || 1) - 14
              ).getTime();
              const filtered = tmdbEps.filter(
                (ep) => ep.air_date && new Date(ep.air_date).getTime() >= alStartMs
              );
              if (filtered.length >= Math.min(6, anime.episodes)) {
                tmdbEps = filtered;
              }
            }
          }
        } catch {
          // AniZip & AniList fallbacks still populate below
        }
      }

      const futureCutoffMs = Date.now() + 86400000;
      const tmdbByEpNum = new Map<number, RawTmdbEpisode>();
      for (const te of tmdbEps) {
        if (!tmdbByEpNum.has(te.episode_number)) {
          tmdbByEpNum.set(te.episode_number, te);
        }
      }
      const isTmdbContinuous =
        tmdbEps.length > 2 &&
        tmdbEps[tmdbEps.length - 1].episode_number >= Math.round(tmdbEps.length * 0.75);

      if (aniEps.length > 0) {
        aniEps.forEach((aEp, idx) => {
          const epNum = aEp.episodeNumber;
          if (anime.nextAiringEpisode && epNum >= anime.nextAiringEpisode.episode) return;
          const tmdbMatch = isTmdbContinuous
            ? tmdbByEpNum.get(aEp.absoluteEpisodeNumber) ||
            tmdbByEpNum.get(epNum) ||
            tmdbEps[idx]
            : tmdbEps[idx] ||
            tmdbByEpNum.get(aEp.absoluteEpisodeNumber) ||
            tmdbByEpNum.get(epNum);
          const airDate = aEp.airDate || tmdbMatch?.air_date || null;
          if (airDate && new Date(airDate).getTime() > futureCutoffMs) return;

          const streamEp = findStreamingEpisode(anime.streamingEpisodes, epNum);
          const still = tmdbMatch?.still_path
            ? `${TMDB_IMAGE_BASE}/w500${tmdbMatch.still_path}`
            : aEp.tvdbImage || streamEp?.thumbnail || null;
          const stillLarge = tmdbMatch?.still_path
            ? `${TMDB_IMAGE_BASE}/original${tmdbMatch.still_path}`
            : aEp.tvdbImage || streamEp?.thumbnail || null;
          const bestName =
            cleanGenericEpTitle(tmdbMatch?.name) ||
            cleanGenericEpTitle(aEp.name) ||
            cleanGenericEpTitle(streamEp?.title) ||
            `Episode ${epNum}`;

          episodesMap[epNum] = {
            episodeNumber: epNum,
            absoluteEpisodeNumber: aEp.absoluteEpisodeNumber,
            name: bestName,
            overview: tmdbMatch?.overview || aEp.overview || '',
            stillUrl: still,
            stillLargeUrl: stillLarge,
            airDate,
            runtime: aEp.runtime || tmdbMatch?.runtime || anime.duration || null,
            voteAverage: tmdbMatch?.vote_average
              ? Number(tmdbMatch.vote_average.toFixed(1))
              : null,
          };
        });
      }

      // Fill any additional TMDB episodes not yet present in AniZip (or when AniZip failed)
      tmdbEps.forEach((ep, idx) => {
        const epNum = idx + 1;
        if (anime.nextAiringEpisode && epNum >= anime.nextAiringEpisode.episode) return;
        if (ep.air_date && new Date(ep.air_date).getTime() > futureCutoffMs) return;
        const existing = episodesMap[epNum];
        const still = ep.still_path ? `${TMDB_IMAGE_BASE}/w500${ep.still_path}` : null;
        const stillLarge = ep.still_path
          ? `${TMDB_IMAGE_BASE}/original${ep.still_path}`
          : null;
        if (!existing) {
          const streamEp = findStreamingEpisode(anime.streamingEpisodes, epNum);
          episodesMap[epNum] = {
            episodeNumber: epNum,
            absoluteEpisodeNumber: ep.episode_number || epNum,
            name:
              cleanGenericEpTitle(ep.name) ||
              cleanGenericEpTitle(streamEp?.title) ||
              `Episode ${epNum}`,
            overview: ep.overview || '',
            stillUrl: still || streamEp?.thumbnail || null,
            stillLargeUrl: stillLarge || streamEp?.thumbnail || null,
            airDate: ep.air_date || null,
            runtime: ep.runtime || anime.duration || null,
            voteAverage: ep.vote_average ? Number(ep.vote_average.toFixed(1)) : null,
          };
        } else if (!existing.stillUrl && still) {
          existing.stillUrl = still;
          existing.stillLargeUrl = stillLarge;
        }
      });
    }
  }

  if (!details && !backdropUrl && Object.keys(episodesMap).length === 0) {
    return null;
  }

  const artwork = {
    backdrops: collectArtworkList(details?.images?.backdrops, 18, true),
    posters: collectArtworkList(details?.images?.posters, 18, false),
    logos: collectArtworkList(details?.images?.logos, 10, false),
  };
  if (!artwork.backdrops.length && backdropUrl) {
    artwork.backdrops.push({ url: backdropUrl, width: 1920, height: 1080, lang: null });
  }
  if (!artwork.posters.length && details?.poster_path) {
    artwork.posters.push({
      url: `${TMDB_IMAGE_BASE}/original${details.poster_path}`,
      width: 2000,
      height: 3000,
      lang: null,
    });
  }

  const epKeys = Object.keys(episodesMap).length;
  return {
    tmdbId,
    mediaType: searchType,
    seasonNumber,
    logoUrl,
    backdropUrl,
    backdropSmallUrl,
    backdropSrcSet,
    artwork,
    tagline: details?.tagline || null,
    tmdbOverview: details?.overview || null,
    episodes: episodesMap,
    episodeCount: epKeys > 0 ? epKeys : aniZip?.episodeCount,
    fetchedAt: Date.now(),
  };
}

function isMissingLatestAiringEpisode(
  anime: AniListAnime,
  cached: TmdbAnimeEnrichment | null | undefined,
  includeEpisodes: boolean
): boolean {
  return Boolean(
    includeEpisodes &&
      cached &&
      anime.status === 'RELEASING' &&
      anime.nextAiringEpisode &&
      anime.nextAiringEpisode.episode > 1 &&
      !cached.episodes[anime.nextAiringEpisode.episode - 1]
  );
}

function getTmdbTursoTtl(anime: AniListAnime): number {
  return anime.status === 'RELEASING' || anime.status === 'NOT_YET_RELEASED'
    ? TMDB_AIRING_TTL_MS
    : TMDB_FINISHED_TTL_MS;
}

export async function prefetchTmdbEnrichments(
  animes: AniListAnime[]
): Promise<Record<number, TmdbAnimeEnrichment>> {
  hydrateFromStorage();
  const out: Record<number, TmdbAnimeEnrichment> = {};
  const missingIds: number[] = [];

  for (const anime of animes) {
    if (!anime?.id) continue;
    const mem = memoryCache.get(anime.id);
    if (mem) {
      out[anime.id] = mem;
    } else if (mem === undefined) {
      missingIds.push(anime.id);
    }
  }

  if (missingIds.length > 0 && tursoCache.isEnabled()) {
    const hits = await tursoCache.getTmdbEnrichmentBatch<TmdbAnimeEnrichment>(
      missingIds,
      TMDB_STALE_MAX_MS
    );
    for (const [id, hit] of hits.entries()) {
      memoryCache.set(id, hit.value);
      persistToStorage(id, hit.value);
      out[id] = hit.value;
    }
  }

  return out;
}

export async function fetchTmdbEnrichment(
  anime: AniListAnime,
  includeEpisodes = true
): Promise<TmdbAnimeEnrichment | null> {
  hydrateFromStorage();

  const cached = memoryCache.get(anime.id);
  const missingLatestAiring = isMissingLatestAiringEpisode(anime, cached, includeEpisodes);
  if (
    cached !== undefined &&
    !missingLatestAiring &&
    (!includeEpisodes || (cached && Object.keys(cached.episodes).length > 0))
  ) {
    return cached;
  }

  const inflight = inflightMap.get(anime.id);
  if (inflight) return inflight;

  const task = (async (): Promise<TmdbAnimeEnrichment | null> => {
    try {
      const dbHit = await tursoCache.getTmdbEnrichment<TmdbAnimeEnrichment>(
        anime.id,
        includeEpisodes,
        TMDB_STALE_MAX_MS
      );
      if (dbHit && !isMissingLatestAiringEpisode(anime, dbHit.value, includeEpisodes)) {
        memoryCache.set(anime.id, dbHit.value);
        persistToStorage(anime.id, dbHit.value);
        if (dbHit.isStale && !tmdbBgRefresh.has(anime.id)) {
          tmdbBgRefresh.add(anime.id);
          void resolveTmdbForAnime(anime, includeEpisodes)
            .then((fresh) => {
              if (fresh) {
                memoryCache.set(anime.id, fresh);
                persistToStorage(anime.id, fresh);
                void tursoCache.upsertTmdbEnrichment(
                  anime.id,
                  fresh,
                  includeEpisodes,
                  getTmdbTursoTtl(anime)
                );
              }
            })
            .catch(() => {})
            .finally(() => {
              tmdbBgRefresh.delete(anime.id);
            });
        }
        return dbHit.value;
      }

      const res = await resolveTmdbForAnime(anime, includeEpisodes);
      if (res) {
        memoryCache.set(anime.id, res);
        persistToStorage(anime.id, res);
        void tursoCache.upsertTmdbEnrichment(
          anime.id,
          res,
          includeEpisodes,
          getTmdbTursoTtl(anime)
        );
        return res;
      }

      const fallback =
        (await tursoCache.getTmdbEnrichment<TmdbAnimeEnrichment>(
          anime.id,
          includeEpisodes,
          Number.MAX_SAFE_INTEGER
        )) ||
        (includeEpisodes
          ? await tursoCache.getTmdbEnrichment<TmdbAnimeEnrichment>(
              anime.id,
              false,
              Number.MAX_SAFE_INTEGER
            )
          : null);
      if (fallback) {
        return fallback.value;
      }

      if (!includeEpisodes) {
        memoryCache.set(anime.id, null);
      }
      return null;
    } catch {
      const fallback = await tursoCache.getTmdbEnrichment<TmdbAnimeEnrichment>(
        anime.id,
        false,
        Number.MAX_SAFE_INTEGER
      );
      return fallback?.value ?? null;
    } finally {
      inflightMap.delete(anime.id);
    }
  })();

  inflightMap.set(anime.id, task);
  return task;
}

export async function fetchTmdbLogo(anime: AniListAnime): Promise<string | null> {
  const res = await fetchTmdbEnrichment(anime, false);
  return res?.logoUrl ?? null;
}

export interface TmdbHeroMedia {
  logoUrl: string | null;
  backdropUrl: string | null;
  backdropSmallUrl: string | null;
  backdropSrcSet: string | null;
}

export async function fetchTmdbHeroMedia(
  anime: AniListAnime
): Promise<TmdbHeroMedia> {
  const res = await fetchTmdbEnrichment(anime, false);
  return {
    logoUrl: res?.logoUrl ?? null,
    backdropUrl: res?.backdropUrl ?? null,
    backdropSmallUrl: res?.backdropSmallUrl ?? null,
    backdropSrcSet: res?.backdropSrcSet ?? null,
  };
}
