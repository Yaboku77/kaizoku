import AsyncStorage from '@react-native-async-storage/async-storage';
import type {
  AniListAnime,
  TmdbAnimeEnrichment,
  TmdbArtworkItem,
  TmdbEpisodeInfo,
} from '../types/anime';
import { fetchAniZipMapping } from './aniZip';
import { tursoCache } from './tursoClient';

const TMDB_BASE = 'https://api.themoviedb.org/3';
const TMDB_IMAGE_BASE = 'https://image.tmdb.org/t/p';
const STORAGE_KEY = '@kaizoku_kaizoku_tmdb_cache_v2';
const CACHE_TTL_MS = 12 * 60 * 60 * 1000;
const TMDB_AIRING_TTL_MS = 2 * 60 * 60 * 1000;
const TMDB_FINISHED_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const TMDB_STALE_MAX_MS = 30 * 24 * 60 * 60 * 1000;
let preferTmdbProxy = false;

function getTmdbKey(): string {
  return (
    process.env.EXPO_PUBLIC_TMDB_API_KEY ||
    '3dfa4bae246f35044e56a6dcd3294e3f'
  );
}

/**
 * ISP-resilient TMDB fetch from Kaizoku (`app/src/data/constants.js`):
 * tries api.themoviedb.org directly with a 2.5s timeout, falling back to the
 * Cloudflare worker proxy if blocked by ISP or network error.
 */
export async function tmdbFetchResilient(url: string): Promise<Response> {
  const timeoutMs = 2600;
  const fetchViaProxy = () => {
    const proxyUrl = url.replace(
      'https://api.themoviedb.org',
      'https://tmdb-proxy.bgtoons.workers.dev'
    );
    return fetch(proxyUrl, {
      headers: {
        'X-Proxy-Secret': process.env.EXPO_PUBLIC_PROXY_SECRET || 'kaizoku_secret_key_123',
      },
    });
  };
  if (preferTmdbProxy) {
    return fetchViaProxy();
  }
  try {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
    const res = await fetch(url, { signal: controller.signal });
    clearTimeout(timeoutId);
    const contentType = res.headers.get('content-type') || '';
    if (!res.ok || !contentType.includes('application/json')) {
      throw new Error('TMDB fetch failed or blocked');
    }
    return res;
  } catch {
    preferTmdbProxy = true;
    return fetchViaProxy();
  }
}

export function tmdbImgUrl(pathOrUrl: string | null | undefined, size: 'w300' | 'w500' | 'w780' | 'original' = 'original'): string | null {
  if (!pathOrUrl) return null;
  if (pathOrUrl.startsWith('http')) return pathOrUrl;
  return `${TMDB_IMAGE_BASE}/${size}${pathOrUrl}`;
}

interface StoredCache {
  [anilistId: string]: TmdbAnimeEnrichment | null;
}

const memoryCache = new Map<number, TmdbAnimeEnrichment | null>();
const inflightMap = new Map<number, Promise<TmdbAnimeEnrichment | null>>();
const tmdbBgRefresh = new Set<number>();
let hydratedStorage = false;
let hydratingPromise: Promise<void> | null = null;

async function hydrateFromStorage() {
  if (hydratedStorage) return;
  if (hydratingPromise) return hydratingPromise;
  hydratingPromise = (async () => {
    try {
      const raw = await AsyncStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as StoredCache;
        const now = Date.now();
        for (const [idStr, val] of Object.entries(parsed)) {
          if (val && now - val.fetchedAt < CACHE_TTL_MS) {
            memoryCache.set(Number(idStr), val);
          }
        }
      }
    } catch {
      // Ignore storage parse failures
    } finally {
      hydratedStorage = true;
    }
  })();
  return hydratingPromise;
}

async function persistToStorage(anilistId: number, value: TmdbAnimeEnrichment | null) {
  if (!value) return;
  try {
    const raw = await AsyncStorage.getItem(STORAGE_KEY);
    const current: StoredCache = raw ? (JSON.parse(raw) as StoredCache) : {};
    current[String(anilistId)] = value;
    const keys = Object.keys(current);
    if (keys.length > 40) {
      delete current[keys[0]];
    }
    await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(current));
  } catch {
    // Ignore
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
  if (candidate.genre_ids?.includes(16)) score += 60;
  if (candidate.origin_country?.some((c) => c === 'JP' || c === 'KR' || c === 'CN')) {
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
      if (ct === nq) score += 55;
      else if (ct.includes(nq) || nq.includes(ct)) score += 28;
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
  if (!apiKey) throw new Error('TMDB API key not configured');
  const qs = new URLSearchParams({ api_key: apiKey, ...params }).toString();
  const url = `${TMDB_BASE}${path}?${qs}`;
  const res = await tmdbFetchResilient(url);
  if (!res.ok) throw new Error(`TMDB error (${res.status})`);
  return (await res.json()) as T;
}

function pickBestLogo(logos?: TmdbImageAsset[]): string | null {
  if (!logos?.length) return null;
  const sorted = [...logos].sort((a, b) => {
    const langRank = (iso: string | null) =>
      iso === 'en' ? 3 : iso === null ? 2 : iso === 'ja' ? 1 : 0;
    const lr = langRank(b.iso_639_1) - langRank(a.iso_639_1);
    if (lr !== 0) return lr;
    const isSvgA = a.file_path.endsWith('.svg') ? 1 : 0;
    const isSvgB = b.file_path.endsWith('.svg') ? 1 : 0;
    if (isSvgA !== isSvgB) return isSvgA - isSvgB;
    const vDiff = (b.vote_average || 0) - (a.vote_average || 0);
    if (Math.abs(vDiff) > 0.5) return vDiff;
    return (b.width || 0) * (b.height || 0) - (a.width || 0) * (a.height || 0);
  });
  const chosen = sorted[0];
  // Avoid SVGs in React Native Image
  const nonSvg = sorted.find((l) => l.file_path && !l.file_path.endsWith('.svg')) || chosen;
  return nonSvg?.file_path ? `${TMDB_IMAGE_BASE}/original${nonSvg.file_path}` : null;
}

function pickBestBackdropPath(
  backdrops?: TmdbImageAsset[],
  fallbackPath?: string | null
): string | null {
  if (backdrops?.length) {
    const sorted = [...backdrops].sort((a, b) => {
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
  preferTextless = true,
  skipSvg = false
): TmdbArtworkItem[] {
  if (!assets?.length) return [];
  const sorted = [...assets]
    .filter((a) => !skipSvg || !a.file_path?.endsWith('.svg'))
    .sort((a, b) => {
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

function pickBestSeason(
  seasons: TmdbSeasonSummary[] | undefined,
  anime: AniListAnime,
  seasonHint: number | null,
  aniSeasonNum?: number | null
): number {
  const regular = (seasons || []).filter((s) => s.season_number > 0);
  if (!regular.length) return 1;

  const targetYear = anime.startDate?.year || anime.seasonYear;
  const targetMonth = anime.startDate?.month || 1;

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

  if (seasonHint) {
    const exact = regular.find((s) => s.season_number === seasonHint);
    if (exact) return exact.season_number;
  }

  if (aniSeasonNum != null) {
    const exactAni = regular.find((s) => s.season_number === aniSeasonNum);
    if (exactAni) return exactAni.season_number;
  }

  return regular[0].season_number;
}

async function resolveTmdbForAnime(
  anime: AniListAnime,
  includeEpisodes: boolean
): Promise<TmdbAnimeEnrichment | null> {
  // Query ani.zip when loading full episode enrichment for accurate multi-season mapping
  const aniZip = includeEpisodes ? await fetchAniZipMapping(anime.id) : null;
  const isMovie = anime.format === 'MOVIE';
  const searchType = isMovie ? 'movie' : 'tv';

  let tmdbId: number | null = aniZip?.tmdbId ?? null;
  let detectedSeasonHint: number | null = null;

  const rawTitles = [
    anime.title?.english,
    anime.title?.romaji,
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

  if (!tmdbId && getTmdbKey()) {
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
        // Try next candidate
      }
    }

    if (bestResult && bestScore >= 40) {
      tmdbId = bestResult.id;
    }
  }

  let details: TmdbShowResponse | null = null;
  if (tmdbId && getTmdbKey()) {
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
  const backdropSmallUrl = backdropPath
    ? `${TMDB_IMAGE_BASE}/w780${backdropPath}`
    : backdropUrl;

  const episodesMap: Record<number, TmdbEpisodeInfo> = {};
  let seasonNumber: number | null = null;

  if (includeEpisodes) {
    if (isMovie && details) {
      episodesMap[1] = {
        episodeNumber: 1,
        absoluteEpisodeNumber: 1,
        name: details.title || anime.title?.english || anime.title?.romaji || 'Movie',
        overview: details.overview || '',
        stillUrl: details.backdrop_path
          ? `${TMDB_IMAGE_BASE}/w780${details.backdrop_path}`
          : anime.bannerImage || null,
        stillLargeUrl: details.backdrop_path
          ? `${TMDB_IMAGE_BASE}/original${details.backdrop_path}`
          : anime.bannerImage || null,
        airDate: details.release_date || null,
        runtime: details.runtime || anime.duration || null,
        voteAverage: details.vote_average ? Number(details.vote_average.toFixed(1)) : null,
      };
    } else {
      const seasons = (details?.seasons || []).filter((s) => s.season_number > 0);
      let tmdbEps: Array<{
        episode_number: number;
        name: string;
        overview: string;
        still_path: string | null;
        air_date: string | null;
        runtime: number | null;
        vote_average: number | null;
      }> = [];

      if (tmdbId && seasons.length > 0) {
        try {
          const aniEps = aniZip?.episodes || [];
          const firstAniEp = aniEps[0];
          const aniSeasonNum = firstAniEp?.seasonNumber;
          const firstAbs = firstAniEp?.absoluteEpisodeNumber;
          const expectedEps =
            anime.episodes ||
            (anime.nextAiringEpisode ? Math.max(1, anime.nextAiringEpisode.episode - 1) : 0) ||
            aniEps.length ||
            anime.subCount ||
            0;

          seasonNumber = pickBestSeason(seasons, anime, detectedSeasonHint, aniSeasonNum);
          const startIndex = Math.max(
            0,
            seasons.findIndex((s) => s.season_number === seasonNumber)
          );

          if (firstAbs && firstAbs > 1 && seasons.length === 1) {
            const s1 = await tmdbGet<TmdbSeasonDetailResponse>(
              `/tv/${tmdbId}/season/${seasonNumber}`
            );
            const s1Eps = s1.episodes || [];
            const startIdx = s1Eps.findIndex((e) => e.episode_number === firstAbs);
            if (startIdx !== -1) {
              tmdbEps = s1Eps.slice(startIdx, startIdx + (expectedEps || 24));
            }
          } else {
            const seasonsToFetch: number[] = [];
            let accumulated = 0;
            for (let i = startIndex; i < seasons.length; i++) {
              seasonsToFetch.push(seasons[i].season_number);
              accumulated += Math.max(1, seasons[i].episode_count || 0);
              if (expectedEps > 0 && accumulated >= expectedEps - 2) break;
            }
            for (let i = 0; i < seasonsToFetch.length; i += 5) {
              const chunk = await Promise.all(
                seasonsToFetch.slice(i, i + 5).map((sn) =>
                  tmdbGet<TmdbSeasonDetailResponse>(`/tv/${tmdbId}/season/${sn}`).catch(() => ({
                    episodes: [],
                  }))
                )
              );
              chunk.forEach((sd) => {
                if (sd.episodes?.length) tmdbEps = tmdbEps.concat(sd.episodes);
              });
            }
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
          // fallback below
        }
      }

      const futureCutoffMs = Date.now() + 86400000;
      const tmdbByEpNum = new Map<number, (typeof tmdbEps)[number]>();
      for (const te of tmdbEps) {
        if (!tmdbByEpNum.has(te.episode_number)) tmdbByEpNum.set(te.episode_number, te);
      }
      const isTmdbContinuous =
        tmdbEps.length > 2 &&
        tmdbEps[tmdbEps.length - 1].episode_number >= Math.round(tmdbEps.length * 0.75);

      const aniEps = aniZip?.episodes || [];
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
          const still = tmdbMatch?.still_path
            ? `${TMDB_IMAGE_BASE}/w500${tmdbMatch.still_path}`
            : aEp.tvdbImage || null;
          const stillLarge = tmdbMatch?.still_path
            ? `${TMDB_IMAGE_BASE}/original${tmdbMatch.still_path}`
            : aEp.tvdbImage || null;
          const tmdbTitle =
            tmdbMatch?.name && !/^Episode\s+\d+$/i.test(tmdbMatch.name.trim())
              ? tmdbMatch.name
              : '';
          const aniTitle =
            aEp.name && !/^Episode\s+\d+$/i.test(aEp.name.trim()) ? aEp.name : '';
          episodesMap[epNum] = {
            episodeNumber: epNum,
            absoluteEpisodeNumber: aEp.absoluteEpisodeNumber,
            name: tmdbTitle || aniTitle || `Episode ${epNum}`,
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
          episodesMap[epNum] = {
            episodeNumber: epNum,
            absoluteEpisodeNumber: ep.episode_number || epNum,
            name: ep.name || `Episode ${epNum}`,
            overview: ep.overview || '',
            stillUrl: still,
            stillLargeUrl: stillLarge,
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
    backdrops: collectArtworkList(details?.images?.backdrops, 18, true, true),
    posters: collectArtworkList(details?.images?.posters, 18, false, true),
    logos: collectArtworkList(details?.images?.logos, 10, false, true),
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
  await hydrateFromStorage();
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
      void persistToStorage(id, hit.value);
      out[id] = hit.value;
    }
  }

  return out;
}

export async function fetchTmdbEnrichment(
  anime: AniListAnime,
  includeEpisodes = true
): Promise<TmdbAnimeEnrichment | null> {
  await hydrateFromStorage();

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
        void persistToStorage(anime.id, dbHit.value);
        if (dbHit.isStale && !tmdbBgRefresh.has(anime.id)) {
          tmdbBgRefresh.add(anime.id);
          void resolveTmdbForAnime(anime, includeEpisodes)
            .then((fresh) => {
              if (fresh) {
                memoryCache.set(anime.id, fresh);
                void persistToStorage(anime.id, fresh);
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
        void persistToStorage(anime.id, res);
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
}

export async function fetchTmdbHeroMedia(
  anime: AniListAnime
): Promise<TmdbHeroMedia> {
  const res = await fetchTmdbEnrichment(anime, false);
  return {
    logoUrl: res?.logoUrl ?? null,
    backdropUrl: res?.backdropUrl ?? null,
    backdropSmallUrl: res?.backdropSmallUrl ?? null,
  };
}
