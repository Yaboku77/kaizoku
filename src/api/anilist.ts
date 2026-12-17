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

const ANILIST_ENDPOINT = 'https://graphql.anilist.co';
const CACHE_TTL_MS = 5 * 60 * 1000;

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

const memoryCache = new Map<string, CacheEntry<unknown>>();
const inflightRequests = new Map<string, Promise<unknown>>();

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
  const totalOrAired = anime.nextAiringEpisode
    ? Math.max(1, anime.nextAiringEpisode.episode - 1)
    : anime.episodes ?? 12;
  const subCount = Math.max(1, totalOrAired);
  const hasDub = anime.popularity ? anime.popularity > 18000 : anime.id % 2 === 0;
  const dubCount = hasDub
    ? anime.status === 'FINISHED'
      ? subCount
      : Math.max(0, subCount - (anime.id % 3 === 0 ? 1 : 2))
    : 0;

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
      anime.title?.native ||
      anime.title?.english ||
      anime.title?.romaji ||
      anime.title?.userPreferred ||
      'Untitled'
    );
  }
  if (lang === 'romaji') {
    return (
      anime.title?.romaji ||
      anime.title?.userPreferred ||
      anime.title?.english ||
      'Untitled'
    );
  }
  return (
    anime.title?.english ||
    anime.title?.romaji ||
    anime.title?.userPreferred ||
    anime.title?.native ||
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

async function queryAniList<T>(
  query: string,
  variables: Record<string, unknown> = {},
  cacheKey?: string
): Promise<T> {
  const key = cacheKey || `${query}::${JSON.stringify(variables)}`;
  const now = Date.now();
  const cached = memoryCache.get(key) as CacheEntry<T> | undefined;
  if (cached && cached.expiresAt > now) {
    return cached.value;
  }

  const inflight = inflightRequests.get(key) as Promise<T> | undefined;
  if (inflight) {
    return inflight;
  }

  const promise = (async () => {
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

    memoryCache.set(key, { value: json.data, expiresAt: Date.now() + CACHE_TTL_MS });
    return json.data;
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
  const nowSec = Math.floor(Date.now() / 1000);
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
  }>(query, { now: nowSec, isAdult }, `home-feed:${isAdult}`);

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
  const data = await queryAniList<{ Page: { media: AniListAnime[] } }>(query, {
    season,
    seasonYear,
    isAdult,
  });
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
  const data = await queryAniList<{ Page: { media: AniListAnime[] } }>(query, {
    page,
    isAdult,
  });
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
  }>(query, { start: weekStartSec, end: weekEndSec }, `schedule:${weekStartSec}:${weekEndSec}:${isAdult}`);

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
  const data = await queryAniList<{ Page: { media: AniListAnime[] } }>(query, {
    search,
    isAdult,
  });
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

  const data = await queryAniList<{
    Page: {
      pageInfo: { hasNextPage: boolean };
      media: AniListAnime[];
    };
  }>(query, variables);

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
    variables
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
    variables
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

  const data = await queryAniList<{ Media: AniListAnime }>(query, { id }, `detail:${id}`);
  return enrichAnimeCounts(data.Media);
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
  const data = await queryAniList<{ Page: { media: Array<{ id: number }> } }>(query, {
    page: randomPage,
    isAdult,
  });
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
