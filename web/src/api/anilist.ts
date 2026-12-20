import { airedLimit } from '../../../src/api/episodeAvailability';
import type {
  AiringScheduleItem,
  AniListAnime,
  CharacterSearchItem,
  MediaFormat,
  MediaSeason,
  MediaStatus,
  StaffSearchItem,
  TitleLanguage,
} from '../types/anime';
import { tursoCache } from './tursoClient';

const ANILIST_ENDPOINT = 'https://graphql.anilist.co';
const CACHE_TTL_MS = 5 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const WEEK_MS = 7 * DAY_MS;

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

interface AniListQueryOptions<T> {
  cacheKey?: string;
  category?: string;
  ttlMs?: number;
  staleMaxAgeMs?: number;
  skipTurso?: boolean;
  onFreshData?: (data: T) => void;
}

const memoryCache = new Map<string, CacheEntry<unknown>>();
const inflightRequests = new Map<string, Promise<unknown>>();
const backgroundRefreshes = new Set<string>();

const CORE_MEDIA_FIELDS = `
  id
  idMal
  title {
    romaji
    english
    native
    userPreferred
  }
  coverImage {
    extraLarge
    large
    medium
    color
  }
  bannerImage
  description(asHtml: false)
  format
  status
  episodes
  duration
  season
  seasonYear
  startDate {
    year
    month
    day
  }
  synonyms
  averageScore
  popularity
  trending
  isAdult
  genres
  nextAiringEpisode {
    airingAt
    timeUntilAiring
    episode
  }
  trailer {
    id
    site
    thumbnail
  }
`;

export function enrichAnimeCounts(anime: AniListAnime): AniListAnime {
  const subCount = airedLimit(anime) ?? 0;
  const dubCount = Math.min(anime.dubCount ?? 0, subCount);

  return {
    ...anime,
    subCount,
    dubCount,
  };
}

export function getDisplayTitle(
  anime: Pick<AniListAnime, 'title'>,
  lang: TitleLanguage = 'english'
): string {
  if (lang === 'native') {
    return (
      anime.title.native ||
      anime.title.english ||
      anime.title.romaji ||
      anime.title.userPreferred ||
      'Untitled'
    );
  }
  if (lang === 'romaji') {
    return (
      anime.title.romaji ||
      anime.title.userPreferred ||
      anime.title.english ||
      'Untitled'
    );
  }
  return (
    anime.title.english ||
    anime.title.romaji ||
    anime.title.userPreferred ||
    anime.title.native ||
    'Untitled'
  );
}

export function slugifyTitle(title: string): string {
  return (
    title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'anime'
  );
}

export function stripHtml(text?: string | null): string {
  if (!text) return 'No synopsis available.';
  return text
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/?[^>]+(>|$)/g, '')
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#039;/g, "'")
    .trim();
}

export function formatMediaFormat(format?: MediaFormat | null): string {
  switch (format) {
    case 'TV':
      return 'TV Series';
    case 'TV_SHORT':
      return 'TV Short';
    case 'MOVIE':
      return 'Movie';
    case 'SPECIAL':
      return 'Special';
    case 'OVA':
      return 'OVA';
    case 'ONA':
      return 'ONA';
    case 'MUSIC':
      return 'Music';
    default:
      return 'Anime';
  }
}

export function formatMediaStatus(status?: MediaStatus | null): string {
  switch (status) {
    case 'RELEASING':
      return 'Airing';
    case 'FINISHED':
      return 'Finished';
    case 'NOT_YET_RELEASED':
      return 'Upcoming';
    case 'CANCELLED':
      return 'Cancelled';
    case 'HIATUS':
      return 'Hiatus';
    default:
      return 'Unknown';
  }
}

export function getStatusDotColor(status?: MediaStatus | null): string {
  switch (status) {
    case 'RELEASING':
      return 'var(--status-airing)';
    case 'FINISHED':
      return 'var(--status-finished)';
    case 'NOT_YET_RELEASED':
      return 'var(--status-upcoming)';
    case 'CANCELLED':
    case 'HIATUS':
      return 'var(--status-cancelled)';
    default:
      return 'var(--muted-foreground)';
  }
}

/** Returns true when an anime entry has released (status is not NOT_YET_RELEASED). */
export function isReleasedAnime(media?: Pick<AniListAnime, 'status'> | null): boolean {
  return Boolean(media) && media!.status !== 'NOT_YET_RELEASED';
}

/** Finds a streamingEpisode entry matching `epNum`, even when AniList only lists recent episodes. */
export function findStreamingEpisode(
  episodes: AniListAnime['streamingEpisodes'],
  epNum: number
): { title?: string | null; thumbnail?: string | null } | undefined {
  if (!episodes?.length || epNum < 1) return undefined;
  const matched = episodes.find((item) => {
    const m = (item?.title || '').match(/(?:^|\b)(?:Episode|Ep\.?)\s*0*(\d+)\b/i);
    return m ? Number(m[1]) === epNum : false;
  });
  if (matched) return matched;
  const direct = episodes[epNum - 1];
  if (direct) {
    const m = (direct.title || '').match(/(?:^|\b)(?:Episode|Ep\.?)\s*0*(\d+)\b/i);
    if (!m || Number(m[1]) === epNum) return direct;
  }
  return undefined;
}

export function formatRelativeAired(airingAtSeconds: number): string {
  const diffSec = Math.floor(Date.now() / 1000) - airingAtSeconds;
  if (diffSec < 0) {
    const abs = Math.abs(diffSec);
    const days = Math.floor(abs / 86400);
    const hours = Math.floor((abs % 86400) / 3600);
    const mins = Math.floor((abs % 3600) / 60);
    if (days > 0) return `In ${days}d ${hours}h`;
    if (hours > 0) return `In ${hours}h ${mins}m`;
    return `In ${Math.max(1, mins)}m`;
  }
  const mins = Math.floor(diffSec / 60);
  const hours = Math.floor(diffSec / 3600);
  const days = Math.floor(diffSec / 86400);
  if (days > 0) return `${days}d ago`;
  if (hours > 0) return `${hours}h ago`;
  return `${Math.max(1, mins)}m ago`;
}

function persistMediaSummaries(items: Array<AniListAnime | null | undefined>, ttlMs = 12 * 60 * 60 * 1000): void {
  const valid = items.filter((item): item is AniListAnime => Boolean(item && item.id));
  if (valid.length > 0) {
    void tursoCache.upsertAnimeMediaBatch(valid, ttlMs);
  }
}

async function fetchAniListRaw<T>(
  query: string,
  variables: Record<string, unknown>
): Promise<T> {
  const res = await fetch(ANILIST_ENDPOINT, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify({ query, variables }),
  });

  if (!res.ok) {
    throw new Error(`AniList API error (${res.status})`);
  }

  const json = (await res.json()) as {
    data?: T;
    errors?: Array<{ message: string }>;
  };

  if (json.errors?.length) {
    throw new Error(json.errors.map((e) => e.message).join('; '));
  }

  if (!json.data) {
    throw new Error('Empty response from AniList API');
  }

  return json.data;
}

async function queryAniList<T>(
  query: string,
  variables: Record<string, unknown> | (() => Record<string, unknown>) = {},
  cacheKeyOrOpts?: string | AniListQueryOptions<T>
): Promise<T> {
  const opts: AniListQueryOptions<T> =
    typeof cacheKeyOrOpts === 'string'
      ? { cacheKey: cacheKeyOrOpts }
      : cacheKeyOrOpts || {};

  const resolveVars = () =>
    typeof variables === 'function' ? variables() : variables;
  const initialVars = resolveVars();
  const key = opts.cacheKey || `${query}::${JSON.stringify(initialVars)}`;
  const now = Date.now();
  const cached = memoryCache.get(key) as CacheEntry<T> | undefined;
  if (cached && cached.expiresAt > now) {
    return cached.value;
  }

  const inflight = inflightRequests.get(key) as Promise<T> | undefined;
  if (inflight) {
    return inflight;
  }

  const ttlMs = opts.ttlMs ?? CACHE_TTL_MS;
  const staleMaxAgeMs = opts.staleMaxAgeMs ?? DAY_MS;
  const category = opts.category || 'anilist';
  const useTurso = !opts.skipTurso && tursoCache.isEnabled();

  const refreshFromNetwork = async (varsSnapshot?: Record<string, unknown>): Promise<T> => {
    const data = await fetchAniListRaw<T>(query, varsSnapshot ?? resolveVars());
    memoryCache.set(key, { value: data, expiresAt: Date.now() + Math.min(CACHE_TTL_MS, ttlMs) });
    if (useTurso) {
      void tursoCache.setApiCache(key, category, data, ttlMs);
    }
    opts.onFreshData?.(data);
    return data;
  };

  const promise = (async () => {
    if (useTurso) {
      const dbHit = await tursoCache.getApiCache<T>(key, staleMaxAgeMs);
      if (dbHit) {
        const memExpiry = Math.max(Date.now() + 30_000, Math.min(Date.now() + CACHE_TTL_MS, dbHit.expiresAt));
        memoryCache.set(key, { value: dbHit.value, expiresAt: memExpiry });
        if (dbHit.isStale && !backgroundRefreshes.has(key)) {
          backgroundRefreshes.add(key);
          void refreshFromNetwork()
            .catch(() => {})
            .finally(() => {
              backgroundRefreshes.delete(key);
            });
        }
        return dbHit.value;
      }
    }

    try {
      return await refreshFromNetwork(initialVars);
    } catch (err) {
      if (useTurso) {
        const emergencyHit = await tursoCache.getApiCache<T>(key, Number.MAX_SAFE_INTEGER);
        if (emergencyHit) {
          memoryCache.set(key, { value: emergencyHit.value, expiresAt: Date.now() + 60_000 });
          return emergencyHit.value;
        }
      }
      throw err;
    }
  })();

  inflightRequests.set(key, promise);
  try {
    return await promise;
  } finally {
    inflightRequests.delete(key);
  }
}

export interface HomeFeedData {
  hero: AniListAnime[];
  latestEpisodes: AiringScheduleItem[];
  topAiring: AniListAnime[];
  upcoming: AniListAnime[];
}

export async function fetchHomeFeed(isAdult = false): Promise<HomeFeedData> {
  const query = `
    query HomeFeed($now: Int, $isAdult: Boolean) {
      heroPage: Page(page: 1, perPage: 18) {
        media(type: ANIME, sort: TRENDING_DESC, isAdult: $isAdult, status_in: [RELEASING, FINISHED]) {
          ${CORE_MEDIA_FIELDS}
        }
      }
      latestPage: Page(page: 1, perPage: 18) {
        airingSchedules(airingAt_lesser: $now, sort: TIME_DESC) {
          id
          airingAt
          timeUntilAiring
          episode
          media {
            ${CORE_MEDIA_FIELDS}
          }
        }
      }
      topAiringPage: Page(page: 1, perPage: 10) {
        media(type: ANIME, status: RELEASING, sort: POPULARITY_DESC, isAdult: $isAdult) {
          ${CORE_MEDIA_FIELDS}
        }
      }
      upcomingPage: Page(page: 1, perPage: 16) {
        media(type: ANIME, status: NOT_YET_RELEASED, sort: POPULARITY_DESC, isAdult: $isAdult) {
          ${CORE_MEDIA_FIELDS}
        }
      }
    }
  `;

  const data = await queryAniList<{
    heroPage: { media: AniListAnime[] };
    latestPage: { airingSchedules: AiringScheduleItem[] };
    topAiringPage: { media: AniListAnime[] };
    upcomingPage: { media: AniListAnime[] };
  }>(
    query,
    () => ({ now: Math.floor(Date.now() / 1000), isAdult }),
    {
      cacheKey: `home-feed:${isAdult}`,
      category: 'home_feed',
      ttlMs: 10 * 60 * 1000,
      staleMaxAgeMs: DAY_MS,
      onFreshData: (fresh) => {
        persistMediaSummaries(
          [
            ...(fresh.heroPage?.media || []),
            ...(fresh.latestPage?.airingSchedules || []).map((s) => s.media),
            ...(fresh.topAiringPage?.media || []),
            ...(fresh.upcomingPage?.media || []),
          ],
          6 * 60 * 60 * 1000
        );
      },
    }
  );

  const withBanner = data.heroPage.media.filter((m) => Boolean(m.bannerImage));
  const withoutBanner = data.heroPage.media.filter(
    (m) => !m.bannerImage && Boolean(m.coverImage.extraLarge || m.coverImage.large)
  );
  const heroWithBanners = [...withBanner, ...withoutBanner]
    .slice(0, 12)
    .map(enrichAnimeCounts);

  const seenMedia = new Set<number>();
  const latestEpisodes: AiringScheduleItem[] = [];
  for (const item of data.latestPage.airingSchedules) {
    if (!item.media) continue;
    if (!isAdult && item.media.isAdult) continue;
    if (seenMedia.has(item.media.id)) continue;
    seenMedia.add(item.media.id);
    latestEpisodes.push({
      ...item,
      media: enrichAnimeCounts(item.media),
    });
    if (latestEpisodes.length >= 12) break;
  }

  return {
    hero: heroWithBanners,
    latestEpisodes,
    topAiring: data.topAiringPage.media.map(enrichAnimeCounts),
    upcoming: data.upcomingPage.media.map(enrichAnimeCounts),
  };
}

export async function fetchSeasonalTrending(
  season: MediaSeason,
  seasonYear: number,
  isAdult = false
): Promise<AniListAnime[]> {
  const query = `
    query SeasonalTrending($season: MediaSeason, $seasonYear: Int, $isAdult: Boolean) {
      Page(page: 1, perPage: 24) {
        media(type: ANIME, season: $season, seasonYear: $seasonYear, sort: POPULARITY_DESC, isAdult: $isAdult) {
          ${CORE_MEDIA_FIELDS}
        }
      }
    }
  `;
  const isPastSeason = seasonYear < new Date().getFullYear();
  const data = await queryAniList<{ Page: { media: AniListAnime[] } }>(
    query,
    {
      season,
      seasonYear,
      isAdult,
    },
    {
      cacheKey: `trending:${season}:${seasonYear}:${isAdult}`,
      category: 'trending',
      ttlMs: isPastSeason ? WEEK_MS : 30 * 60 * 1000,
      staleMaxAgeMs: isPastSeason ? 30 * DAY_MS : DAY_MS,
      onFreshData: (fresh) => persistMediaSummaries(fresh.Page?.media || []),
    }
  );
  return data.Page.media.map(enrichAnimeCounts);
}

export async function fetchDiscoverFeed(
  page = 1,
  isAdult = false
): Promise<AniListAnime[]> {
  const query = `
    query DiscoverFeed($page: Int, $isAdult: Boolean) {
      Page(page: $page, perPage: 16) {
        media(type: ANIME, sort: [TRENDING_DESC, SCORE_DESC], isAdult: $isAdult, status_in: [RELEASING, FINISHED]) {
          ${CORE_MEDIA_FIELDS}
        }
      }
    }
  `;
  const data = await queryAniList<{ Page: { media: AniListAnime[] } }>(
    query,
    {
      page,
      isAdult,
    },
    {
      cacheKey: `discover:${page}:${isAdult}`,
      category: 'discover',
      ttlMs: 30 * 60 * 1000,
      staleMaxAgeMs: DAY_MS,
      onFreshData: (fresh) => persistMediaSummaries(fresh.Page?.media || []),
    }
  );
  return data.Page.media.map(enrichAnimeCounts);
}

export async function fetchWeeklySchedule(
  weekStartSec: number,
  weekEndSec: number,
  isAdult = false
): Promise<AiringScheduleItem[]> {
  const query = `
    query WeeklySchedule($start: Int, $end: Int) {
      page1: Page(page: 1, perPage: 50) {
        airingSchedules(airingAt_greater: $start, airingAt_lesser: $end, sort: TIME) {
          id
          airingAt
          timeUntilAiring
          episode
          media {
            ${CORE_MEDIA_FIELDS}
          }
        }
      }
      page2: Page(page: 2, perPage: 50) {
        airingSchedules(airingAt_greater: $start, airingAt_lesser: $end, sort: TIME) {
          id
          airingAt
          timeUntilAiring
          episode
          media {
            ${CORE_MEDIA_FIELDS}
          }
        }
      }
    }
  `;
  const data = await queryAniList<{
    page1: { airingSchedules: AiringScheduleItem[] };
    page2: { airingSchedules: AiringScheduleItem[] };
  }>(
    query,
    { start: weekStartSec, end: weekEndSec },
    {
      cacheKey: `schedule:${weekStartSec}:${weekEndSec}:${isAdult}`,
      category: 'schedule',
      ttlMs: 15 * 60 * 1000,
      staleMaxAgeMs: DAY_MS,
      onFreshData: (fresh) => {
        const items = [
          ...(fresh.page1?.airingSchedules || []),
          ...(fresh.page2?.airingSchedules || []),
        ].map((s) => s.media);
        persistMediaSummaries(items, 6 * 60 * 60 * 1000);
      },
    }
  );

  const combined = [...data.page1.airingSchedules, ...data.page2.airingSchedules];
  return combined
    .filter((item) => item.media && (isAdult || !item.media.isAdult))
    .map((item) => ({
      ...item,
      media: enrichAnimeCounts(item.media),
    }));
}

export async function quickSearchAnime(
  search: string,
  isAdult = false
): Promise<AniListAnime[]> {
  const query = `
    query QuickSearch($search: String, $isAdult: Boolean) {
      Page(page: 1, perPage: 6) {
        media(type: ANIME, search: $search, sort: SEARCH_MATCH, isAdult: $isAdult) {
          ${CORE_MEDIA_FIELDS}
        }
      }
    }
  `;
  const norm = search.trim().toLowerCase();
  const data = await queryAniList<{ Page: { media: AniListAnime[] } }>(
    query,
    {
      search,
      isAdult,
    },
    {
      cacheKey: `quick-search:${isAdult}:${norm}`,
      category: 'search',
      ttlMs: 60 * 60 * 1000,
      staleMaxAgeMs: DAY_MS,
      onFreshData: (fresh) => persistMediaSummaries(fresh.Page?.media || []),
    }
  );
  return data.Page.media.map(enrichAnimeCounts);
}

export interface SearchFiltersInput {
  search?: string;
  genres?: string[];
  tags?: string[];
  formats?: MediaFormat[];
  statuses?: MediaStatus[];
  seasonYear?: number | null;
  season?: MediaSeason | null;
  countryOfOrigin?: string | null;
  minScore?: number | null;
  sort?: string;
  isAdult?: boolean;
  page?: number;
}

export async function searchAnimeCatalog(
  filters: SearchFiltersInput
): Promise<{ items: AniListAnime[]; hasNextPage: boolean }> {
  const query = `
    query CatalogSearch(
      $page: Int
      $search: String
      $genre_in: [String]
      $tag_in: [String]
      $format_in: [MediaFormat]
      $status_in: [MediaStatus]
      $seasonYear: Int
      $season: MediaSeason
      $country: CountryCode
      $scoreGreater: Int
      $sort: [MediaSort]
      $isAdult: Boolean
    ) {
      Page(page: $page, perPage: 24) {
        pageInfo {
          hasNextPage
        }
        media(
          type: ANIME
          search: $search
          genre_in: $genre_in
          tag_in: $tag_in
          format_in: $format_in
          status_in: $status_in
          seasonYear: $seasonYear
          season: $season
          countryOfOrigin: $country
          averageScore_greater: $scoreGreater
          sort: $sort
          isAdult: $isAdult
        ) {
          ${CORE_MEDIA_FIELDS}
        }
      }
    }
  `;

  const variables: Record<string, unknown> = {
    page: filters.page || 1,
    isAdult: Boolean(filters.isAdult),
    sort: [filters.sort || (filters.search ? 'SEARCH_MATCH' : 'TRENDING_DESC')],
  };
  if (filters.search?.trim()) variables.search = filters.search.trim();
  if (filters.genres?.length) variables.genre_in = filters.genres;
  if (filters.tags?.length) variables.tag_in = filters.tags;
  if (filters.formats?.length) variables.format_in = filters.formats;
  if (filters.statuses?.length) variables.status_in = filters.statuses;
  if (filters.seasonYear) variables.seasonYear = filters.seasonYear;
  if (filters.season) variables.season = filters.season;
  if (filters.countryOfOrigin) variables.country = filters.countryOfOrigin;
  if (filters.minScore) variables.scoreGreater = filters.minScore;

  const canonicalKey = {
    p: variables.page,
    a: variables.isAdult,
    s: variables.sort,
    q: typeof variables.search === 'string' ? variables.search.toLowerCase() : undefined,
    g: filters.genres?.length ? [...filters.genres].sort() : undefined,
    t: filters.tags?.length ? [...filters.tags].sort() : undefined,
    f: filters.formats?.length ? [...filters.formats].sort() : undefined,
    st: filters.statuses?.length ? [...filters.statuses].sort() : undefined,
    y: variables.seasonYear,
    sn: variables.season,
    c: variables.country,
    sc: variables.scoreGreater,
  };

  const data = await queryAniList<{
    Page: {
      pageInfo: { hasNextPage: boolean };
      media: AniListAnime[];
    };
  }>(query, variables, {
    cacheKey: `catalog:${JSON.stringify(canonicalKey)}`,
    category: 'search',
    ttlMs: 60 * 60 * 1000,
    staleMaxAgeMs: DAY_MS,
    onFreshData: (fresh) => persistMediaSummaries(fresh.Page?.media || []),
  });

  return {
    items: data.Page.media.map(enrichAnimeCounts),
    hasNextPage: data.Page.pageInfo.hasNextPage,
  };
}

export async function searchCharacters(search?: string): Promise<CharacterSearchItem[]> {
  const query = `
    query SearchCharacters($search: String) {
      Page(page: 1, perPage: 24) {
        characters(search: $search, sort: FAVOURITES_DESC) {
          id
          name {
            full
            native
          }
          image {
            large
            medium
          }
          favourites
          media(page: 1, perPage: 1, sort: POPULARITY_DESC) {
            nodes {
              id
              title {
                romaji
                english
                userPreferred
              }
            }
          }
        }
      }
    }
  `;
  const variables: Record<string, unknown> = {};
  if (search?.trim()) variables.search = search.trim();
  const data = await queryAniList<{ Page: { characters: CharacterSearchItem[] } }>(
    query,
    variables,
    {
      cacheKey: `char-search:${(search || '').trim().toLowerCase()}`,
      category: 'search',
      ttlMs: 6 * 60 * 60 * 1000,
      staleMaxAgeMs: WEEK_MS,
    }
  );
  return data.Page.characters;
}

export async function searchStaff(search?: string): Promise<StaffSearchItem[]> {
  const query = `
    query SearchStaff($search: String) {
      Page(page: 1, perPage: 24) {
        staff(search: $search, sort: FAVOURITES_DESC) {
          id
          name {
            full
            native
          }
          image {
            large
            medium
          }
          primaryOccupations
          favourites
        }
      }
    }
  `;
  const variables: Record<string, unknown> = {};
  if (search?.trim()) variables.search = search.trim();
  const data = await queryAniList<{ Page: { staff: StaffSearchItem[] } }>(
    query,
    variables,
    {
      cacheKey: `staff-search:${(search || '').trim().toLowerCase()}`,
      category: 'search',
      ttlMs: 6 * 60 * 60 * 1000,
      staleMaxAgeMs: WEEK_MS,
    }
  );
  return data.Page.staff;
}

export async function fetchAnimeDetail(id: number): Promise<AniListAnime> {
  const query = `
    query AnimeDetail($id: Int) {
      Media(id: $id, type: ANIME) {
        ${CORE_MEDIA_FIELDS}
        meanScore
        favourites
        source
        countryOfOrigin
        studios(isMain: true) {
          nodes {
            id
            name
            isAnimationStudio
          }
        }
        tags {
          id
          name
          rank
          isMediaSpoiler
        }
        streamingEpisodes {
          title
          thumbnail
          url
          site
        }
        characters(sort: [ROLE, RELEVANCE], perPage: 16) {
          edges {
            role
            node {
              id
              name {
                full
                native
              }
              image {
                large
                medium
              }
            }
            voiceActors(language: JAPANESE, sort: RELEVANCE) {
              id
              name {
                full
                native
              }
              image {
                large
                medium
              }
            }
          }
        }
        staff(sort: RELEVANCE, perPage: 12) {
          edges {
            role
            node {
              id
              name {
                full
                native
              }
              image {
                large
                medium
              }
            }
          }
        }
        relations {
          edges {
            relationType(version: 2)
            node {
              ${CORE_MEDIA_FIELDS}
            }
          }
        }
        recommendations(sort: RATING_DESC, perPage: 12) {
          nodes {
            mediaRecommendation {
              ${CORE_MEDIA_FIELDS}
            }
          }
        }
      }
    }
  `;

  const memKey = `detail:${id}`;
  const mem = memoryCache.get(memKey) as CacheEntry<{ Media: AniListAnime }> | undefined;
  if (mem && mem.expiresAt > Date.now()) {
    return enrichAnimeCounts(mem.value.Media);
  }

  const inflight = inflightRequests.get(memKey) as Promise<AniListAnime> | undefined;
  if (inflight) {
    return inflight;
  }

  const fetchDetailFromNetwork = async (): Promise<AniListAnime> => {
    const res = await fetchAniListRaw<{ Media: AniListAnime }>(query, { id });
    const media = res.Media;
    memoryCache.set(memKey, {
      value: { Media: media },
      expiresAt: Date.now() + CACHE_TTL_MS,
    });
    if (tursoCache.isEnabled()) {
      const ttl =
        media.status === 'RELEASING' || media.status === 'NOT_YET_RELEASED'
          ? 60 * 60 * 1000
          : DAY_MS;
      void tursoCache.upsertAnimeDetail(media, ttl);
      const relatedNodes = [
        ...(media.relations?.edges || []).map((e) => e.node),
        ...(media.recommendations?.nodes || []).map((n) => n.mediaRecommendation),
      ];
      persistMediaSummaries(relatedNodes, DAY_MS);
    }
    return enrichAnimeCounts(media);
  };

  const task = (async () => {
    if (tursoCache.isEnabled()) {
      const dbHit = await tursoCache.getAnimeDetail<AniListAnime>(id, WEEK_MS);
      if (dbHit) {
        memoryCache.set(memKey, {
          value: { Media: dbHit.value },
          expiresAt: Date.now() + CACHE_TTL_MS,
        });
        if (dbHit.isStale && !backgroundRefreshes.has(memKey)) {
          backgroundRefreshes.add(memKey);
          void fetchDetailFromNetwork()
            .catch(() => {})
            .finally(() => {
              backgroundRefreshes.delete(memKey);
            });
        }
        return enrichAnimeCounts(dbHit.value);
      }
    }

    try {
      return await fetchDetailFromNetwork();
    } catch (err) {
      if (tursoCache.isEnabled()) {
        const emergency = await tursoCache.getAnimeDetail<AniListAnime>(
          id,
          Number.MAX_SAFE_INTEGER
        );
        if (emergency) {
          return enrichAnimeCounts(emergency.value);
        }
        const summaryFallback = await tursoCache.getAnimeSummary<AniListAnime>(id);
        if (summaryFallback) {
          return enrichAnimeCounts(summaryFallback);
        }
      }
      throw err;
    }
  })();

  inflightRequests.set(memKey, task);
  try {
    return await task;
  } finally {
    inflightRequests.delete(memKey);
  }
}

export async function fetchRandomAnimeId(isAdult = false): Promise<number> {
  const randomPage = Math.floor(Math.random() * 40) + 1;
  const query = `
    query RandomAnime($page: Int, $isAdult: Boolean) {
      Page(page: $page, perPage: 10) {
        media(type: ANIME, sort: POPULARITY_DESC, isAdult: $isAdult) {
          id
        }
      }
    }
  `;
  const data = await queryAniList<{ Page: { media: Array<{ id: number }> } }>(
    query,
    {
      page: randomPage,
      isAdult,
    },
    { skipTurso: true }
  );
  const list = data.Page.media;
  if (!list.length) return 154587;
  return list[Math.floor(Math.random() * list.length)].id;
}

export const ANILIST_GENRES = [
  'Action',
  'Adventure',
  'Comedy',
  'Drama',
  'Ecchi',
  'Fantasy',
  'Horror',
  'Mahou Shoujo',
  'Mecha',
  'Music',
  'Mystery',
  'Psychological',
  'Romance',
  'Sci-Fi',
  'Slice of Life',
  'Sports',
  'Supernatural',
  'Thriller',
];

export const ANILIST_TAGS = [
  'Isekai',
  'Shounen',
  'Seinen',
  'Shoujo',
  'School',
  'Magic',
  'Swordplay',
  'Time Manipulation',
  'Revenge',
  'Super Power',
  'Demons',
  'Martial Arts',
  'Parody',
  'Anti-Hero',
  'Ensemble Cast',
  'Cyberpunk',
  'Post-Apocalyptic',
  'Survival',
  'Military',
  'Historical',
  'Music',
  'Tragedy',
  'Coming of Age',
  'Found Family',
];

const SEASON_FORMATS = new Set(['TV', 'TV_SHORT', 'OVA', 'ONA', 'SPECIAL', 'MOVIE']);

/**
 * Walks AniList PREQUEL / SEQUEL edges up to several hops to assemble a
 * chronological list of seasons (e.g. Season 1 -> Season 2 -> Season 3).
 */
export async function fetchAnimeSeasonsChain(
  rootAnime: AniListAnime
): Promise<AniListAnime[]> {
  const chainCacheKey = `seasons-chain:${rootAnime.id}`;
  const mem = memoryCache.get(chainCacheKey) as CacheEntry<AniListAnime[]> | undefined;
  if (mem && mem.expiresAt > Date.now()) {
    return mem.value;
  }

  if (tursoCache.isEnabled()) {
    const dbHit = await tursoCache.getApiCache<AniListAnime[]>(chainCacheKey, WEEK_MS);
    if (dbHit) {
      memoryCache.set(chainCacheKey, {
        value: dbHit.value,
        expiresAt: Date.now() + CACHE_TTL_MS,
      });
      return dbHit.value;
    }
  }

  const map = new Map<number, AniListAnime>();
  const visited = new Set<number>([rootAnime.id]);
  map.set(rootAnime.id, rootAnime);

  const queue: AniListAnime[] = [rootAnime];
  const neighborQuery = `
    query SeasonRelations($id: Int) {
      Media(id: $id, type: ANIME) {
        relations {
          edges {
            relationType(version: 2)
            node {
              ${CORE_MEDIA_FIELDS}
            }
          }
        }
      }
    }
  `;

  let steps = 0;
  while (queue.length > 0 && steps < 6 && map.size < 10) {
    const cur = queue.shift()!;
    let edges = cur.relations?.edges;

    if (!edges && steps < 5) {
      steps += 1;
      try {
        const res = await queryAniList<{
          Media: {
            relations?: {
              edges: Array<{ relationType: string; node: AniListAnime }>;
            };
          };
        }>(neighborQuery, { id: cur.id }, {
          cacheKey: `seasons:${cur.id}`,
          category: 'seasons',
          ttlMs: 12 * 60 * 60 * 1000,
          staleMaxAgeMs: WEEK_MS,
        });
        edges = res?.Media?.relations?.edges;
      } catch {
        edges = undefined;
      }
    }

    if (!edges) continue;
    for (const edge of edges) {
      const rel = edge.relationType;
      const node = edge.node;
      if (
        (rel === 'PREQUEL' || rel === 'SEQUEL') &&
        node?.id &&
        node.format &&
        SEASON_FORMATS.has(node.format) &&
        isReleasedAnime(node) &&
        !visited.has(node.id)
      ) {
        visited.add(node.id);
        const enriched = enrichAnimeCounts(node);
        map.set(node.id, enriched);
        queue.push(enriched);
      }
    }
  }

  const sorted = Array.from(map.values()).sort((a, b) => {
    const ya = a.startDate?.year || a.seasonYear || 9999;
    const yb = b.startDate?.year || b.seasonYear || 9999;
    if (ya !== yb) return ya - yb;
    const ma = a.startDate?.month || 13;
    const mb = b.startDate?.month || 13;
    if (ma !== mb) return ma - mb;
    return a.id - b.id;
  });

  memoryCache.set(chainCacheKey, {
    value: sorted,
    expiresAt: Date.now() + CACHE_TTL_MS,
  });
  if (tursoCache.isEnabled() && sorted.length > 0) {
    void tursoCache.setApiCache(chainCacheKey, 'seasons', sorted, 12 * 60 * 60 * 1000);
    persistMediaSummaries(sorted, DAY_MS);
  }
  return sorted;
}

export interface WebCommentRow {
  id: string;
  displayName: string;
  photoURL?: string;
  text: string;
  createdAt?: number;
  updatedAt?: number;
  likeCount?: number;
  isLiked?: boolean;
  replies?: WebCommentRow[];
}

function mapAniListCommentTree(c: any): WebCommentRow {
  return {
    id: String(c.id),
    photoURL: c.user?.avatar?.medium,
    displayName: c.user?.name || 'User',
    createdAt: c.createdAt,
    updatedAt: c.updatedAt,
    text: c.comment || '',
    likeCount: c.likeCount || 0,
    isLiked: Boolean(c.isLiked),
    replies: Array.isArray(c.childComments) ? c.childComments.map(mapAniListCommentTree) : [],
  };
}

function countAllCommentNodes(rows: WebCommentRow[]): number {
  return rows.reduce((sum, r) => sum + 1 + countAllCommentNodes(r.replies || []), 0);
}

export async function fetchWatchCommentsWeb(
  mediaId: number,
  epNum: number | null,
  page = 1
): Promise<{
  comments: WebCommentRow[];
  threadId: number | null;
  totalCount: number;
  hasMore: boolean;
}> {
  const threadsQuery = `
    query ($mediaId: Int) {
      Page(page: 1, perPage: 25) {
        threads(mediaCategoryId: $mediaId) {
          id
          title
          replyCount
        }
      }
    }
  `;
  const tData = await queryAniList<{
    Page?: { threads?: Array<{ id: number; title: string; replyCount?: number }> };
  }>(threadsQuery, { mediaId }, { cacheKey: `threads:${mediaId}`, skipTurso: true });

  let targetThreads = tData.Page?.threads || [];
  if (epNum) {
    targetThreads = targetThreads.filter((t) => {
      const lower = (t.title || '').toLowerCase();
      return (
        lower.includes(`episode ${epNum}`) ||
        lower.includes(`ep ${epNum}`) ||
        lower.includes(`ep. ${epNum}`) ||
        lower.includes(`ep${epNum}`)
      );
    });
  }
  targetThreads = [...targetThreads].sort((a, b) => (b.replyCount || 0) - (a.replyCount || 0));

  if (targetThreads.length === 0) {
    return { comments: [], threadId: null, totalCount: 0, hasMore: false };
  }

  const topThread = targetThreads[0];
  const commentsQuery = `
    query ($threadId: Int, $page: Int) {
      Page(page: $page, perPage: 30) {
        pageInfo {
          hasNextPage
        }
        threadComments(threadId: $threadId) {
          id
          comment(asHtml: true)
          createdAt
          updatedAt
          likeCount
          childComments
          user {
            id
            name
            avatar {
              medium
            }
          }
        }
      }
    }
  `;
  const cData = await queryAniList<{
    Page?: {
      pageInfo?: { hasNextPage?: boolean };
      threadComments?: any[];
    };
  }>(commentsQuery, { threadId: topThread.id, page }, { cacheKey: `comments:${topThread.id}:${page}`, skipTurso: true });

  const mapped = (cData.Page?.threadComments || []).map(mapAniListCommentTree);
  return {
    comments: mapped,
    threadId: topThread.id,
    totalCount: Math.max(topThread.replyCount || 0, countAllCommentNodes(mapped)),
    hasMore: Boolean(cData.Page?.pageInfo?.hasNextPage),
  };
}

export interface CommunityCategory {
  id: number;
  name: string;
}

export interface CommunityThread {
  id: number;
  title: string;
  body: string;
  replyCount: number;
  viewCount: number;
  likeCount: number;
  isLiked: boolean;
  isLocked?: boolean;
  createdAt: number;
  repliedAt: number;
  user: {
    id: number;
    name: string;
    avatar?: { medium?: string | null; large?: string | null };
  };
  categories: CommunityCategory[];
  mediaCategories?: Array<{
    id: number;
    title: { romaji?: string | null; english?: string | null; userPreferred?: string | null };
    coverImage?: { large?: string | null; medium?: string | null };
  }>;
}

export interface CommunityComment extends WebCommentRow {
  isMine?: boolean;
}

async function fetchAniListAuth<T>(
  query: string,
  variables: Record<string, unknown>,
  token?: string | null
): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
  };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(ANILIST_ENDPOINT, {
    method: 'POST',
    headers,
    body: JSON.stringify({ query, variables }),
  });
  if (!res.ok) throw new Error(`AniList API error (${res.status})`);
  const json = (await res.json()) as { data?: T; errors?: Array<{ message: string }> };
  if (json.errors?.length) throw new Error(json.errors.map((e) => e.message).join('; '));
  if (!json.data) throw new Error('Empty response from AniList API');
  return json.data;
}

const WEB_THREAD_SORTS: Record<'latest' | 'hot' | 'top', string[]> = {
  latest: ['CREATED_AT_DESC'],
  hot: ['REPLIED_AT_DESC'],
  top: ['LIKES_DESC', 'REPLIES_DESC'],
};

export async function fetchCommunityThreadsWeb(opts: {
  page?: number;
  perPage?: number;
  sort?: 'latest' | 'hot' | 'top';
  categoryId?: number | null;
  token?: string | null;
} = {}): Promise<{ threads: CommunityThread[]; hasMore: boolean }> {
  const sort = WEB_THREAD_SORTS[opts.sort || 'hot'] || WEB_THREAD_SORTS.hot;
  const query = `
    query ($page: Int, $perPage: Int, $sort: [ThreadSort], $categoryId: Int) {
      Page(page: $page, perPage: $perPage) {
        pageInfo {
          hasNextPage
        }
        threads(sort: $sort, categoryId: $categoryId) {
          id
          title
          body(asHtml: false)
          replyCount
          viewCount
          likeCount
          isLiked
          isLocked
          createdAt
          repliedAt
          user {
            id
            name
            avatar {
              medium
              large
            }
          }
          categories {
            id
            name
          }
          mediaCategories {
            id
            title {
              romaji
              english
              userPreferred
            }
            coverImage {
              large
              medium
            }
          }
        }
      }
    }
  `;
  const variables: Record<string, unknown> = {
    page: opts.page || 1,
    perPage: opts.perPage || 30,
    sort,
  };
  if (opts.categoryId && opts.categoryId > 0) variables.categoryId = opts.categoryId;
  const data = await fetchAniListAuth<{
    Page?: { pageInfo?: { hasNextPage?: boolean }; threads?: CommunityThread[] };
  }>(query, variables, opts.token);
  return {
    threads: data.Page?.threads || [],
    hasMore: Boolean(data.Page?.pageInfo?.hasNextPage),
  };
}

export async function fetchCommunityThreadCommentsWeb(
  threadId: number,
  page = 1,
  token?: string | null,
  viewerId?: number | null
): Promise<{ comments: CommunityComment[]; hasMore: boolean }> {
  const query = `
    query ($threadId: Int, $page: Int) {
      Page(page: $page, perPage: 30) {
        pageInfo {
          hasNextPage
        }
        threadComments(threadId: $threadId) {
          id
          comment(asHtml: true)
          createdAt
          updatedAt
          likeCount
          isLiked
          childComments
          user {
            id
            name
            avatar {
              medium
            }
          }
        }
      }
    }
  `;
  const data = await fetchAniListAuth<{
    Page?: { pageInfo?: { hasNextPage?: boolean }; threadComments?: any[] };
  }>(query, { threadId, page }, token);
  const mapComment = (c: any): CommunityComment => ({
    ...mapAniListCommentTree(c),
    isMine: Boolean(viewerId && c.user?.id && Number(c.user.id) === Number(viewerId)),
    replies: Array.isArray(c.childComments) ? c.childComments.map(mapComment) : [],
  });
  return {
    comments: (data.Page?.threadComments || []).map(mapComment),
    hasMore: Boolean(data.Page?.pageInfo?.hasNextPage),
  };
}

export async function toggleCommunityThreadLikeWeb(
  threadId: number,
  token: string
): Promise<{ id: number; likeCount: number; isLiked: boolean }> {
  const mutation = `
    mutation ($id: Int) {
      ToggleLikeV2(id: $id, type: THREAD) {
        ... on Thread {
          id
          likeCount
          isLiked
        }
      }
    }
  `;
  const data = await fetchAniListAuth<{
    ToggleLikeV2: { id: number; likeCount: number; isLiked: boolean };
  }>(mutation, { id: threadId }, token);
  return data.ToggleLikeV2;
}

export async function toggleCommunityCommentLikeWeb(
  commentId: string,
  token: string
): Promise<{ id: string; likeCount: number; isLiked: boolean }> {
  const mutation = `
    mutation ($id: Int) {
      ToggleLikeV2(id: $id, type: THREAD_COMMENT) {
        ... on ThreadComment {
          id
          likeCount
          isLiked
        }
      }
    }
  `;
  const data = await fetchAniListAuth<{
    ToggleLikeV2: { id: number; likeCount: number; isLiked: boolean };
  }>(mutation, { id: parseInt(commentId, 10) }, token);
  return {
    id: String(data.ToggleLikeV2?.id || commentId),
    likeCount: data.ToggleLikeV2?.likeCount ?? 0,
    isLiked: Boolean(data.ToggleLikeV2?.isLiked),
  };
}

export async function createCommunityThreadWeb(
  token: string,
  opts: { title: string; body: string; categoryIds?: number[] }
): Promise<CommunityThread> {
  const mutation = `
    mutation ($title: String, $body: String, $categories: [Int]) {
      SaveThread(title: $title, body: $body, categories: $categories) {
        id
        title
        body(asHtml: false)
        replyCount
        viewCount
        likeCount
        isLiked
        isLocked
        createdAt
        repliedAt
        user {
          id
          name
          avatar {
            medium
            large
          }
        }
        categories {
          id
          name
        }
      }
    }
  `;
  const data = await fetchAniListAuth<{ SaveThread: CommunityThread }>(
    mutation,
    {
      title: opts.title,
      body: opts.body,
      categories: opts.categoryIds?.length ? opts.categoryIds : [1],
    },
    token
  );
  return data.SaveThread;
}

export async function replyCommunityThreadWeb(
  token: string,
  opts: { threadId: number; text: string; parentCommentId?: string | null }
): Promise<any> {
  const mutation = `
    mutation ($threadId: Int, $comment: String, $parentCommentId: Int) {
      SaveThreadComment(threadId: $threadId, comment: $comment, parentCommentId: $parentCommentId) {
        id
        comment(asHtml: true)
        createdAt
        user {
          id
          name
          avatar {
            medium
          }
        }
      }
    }
  `;
  const variables: Record<string, unknown> = { threadId: opts.threadId, comment: opts.text };
  if (opts.parentCommentId) variables.parentCommentId = parseInt(opts.parentCommentId, 10);
  const data = await fetchAniListAuth<{ SaveThreadComment: any }>(mutation, variables, token);
  return data.SaveThreadComment;
}

export async function deleteCommunityCommentWeb(token: string, commentId: string): Promise<boolean> {
  const mutation = `
    mutation ($id: Int) {
      DeleteThreadComment(id: $id) {
        deleted
      }
    }
  `;
  const data = await fetchAniListAuth<{ DeleteThreadComment?: { deleted?: boolean } }>(
    mutation,
    { id: parseInt(commentId, 10) },
    token
  );
  return Boolean(data.DeleteThreadComment?.deleted);
}

