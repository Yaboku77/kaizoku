import type { AniListAnime, WatchlistEntry, WatchlistStatus } from '../types/anime';

const ANILIST_ENDPOINT = 'https://graphql.anilist.co';

export type AniListMediaListStatus =
  | 'CURRENT'
  | 'PLANNING'
  | 'COMPLETED'
  | 'REPEATING'
  | 'PAUSED'
  | 'DROPPED';

export interface AniListViewerStats {
  count?: number;
  episodesWatched?: number;
  minutesWatched?: number;
  meanScore?: number;
}

export interface AniListViewerProfile {
  id: number;
  name: string;
  bannerImage?: string | null;
  about?: string | null;
  siteUrl?: string | null;
  avatar?: { large?: string; medium?: string };
  statistics?: {
    anime?: AniListViewerStats | null;
  } | null;
}

const CORE_LIST_MEDIA_FIELDS = `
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
  averageScore
  popularity
  isAdult
  genres
  nextAiringEpisode {
    airingAt
    timeUntilAiring
    episode
  }
`;

export function extractAniListToken(rawInput: string): string {
  const trimmed = String(rawInput || '')
    .trim()
    .replace(/^["']+|["']+$/g, '');
  if (!trimmed) return '';

  const tokenMatch = trimmed.match(/(?:^|[#?&])access_token=([^&#\s]+)/i);
  if (tokenMatch?.[1]) {
    try {
      return decodeURIComponent(tokenMatch[1]).trim();
    } catch {
      return tokenMatch[1].trim();
    }
  }

  return trimmed.replace(/^Bearer\s+/i, '').trim();
}

export function mapAniListStatusToWatchlist(status?: string | null): WatchlistStatus {
  switch (String(status || '').toUpperCase()) {
    case 'CURRENT':
      return 'WATCHING';
    case 'PLANNING':
      return 'PLANNING';
    case 'COMPLETED':
      return 'COMPLETED';
    case 'REPEATING':
      return 'REWATCHING';
    case 'PAUSED':
      return 'PAUSED';
    case 'DROPPED':
      return 'DROPPED';
    default:
      return 'WATCHING';
  }
}

export function mapWatchlistStatusToAniList(
  status?: WatchlistStatus | string | null
): AniListMediaListStatus {
  switch (String(status || '').toUpperCase()) {
    case 'WATCHING':
    case 'CURRENT':
      return 'CURRENT';
    case 'PLANNING':
      return 'PLANNING';
    case 'COMPLETED':
      return 'COMPLETED';
    case 'REWATCHING':
    case 'REPEATING':
      return 'REPEATING';
    case 'PAUSED':
      return 'PAUSED';
    case 'DROPPED':
      return 'DROPPED';
    default:
      return 'CURRENT';
  }
}

function enrichAnimeCounts(anime: AniListAnime): AniListAnime {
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

export async function requestAniList<T>(
  query: string,
  variables: Record<string, unknown> = {},
  token?: string | null,
  fetchImpl: typeof fetch = fetch
): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
  };
  const cleanToken = token ? extractAniListToken(token) : '';
  if (cleanToken) {
    headers.Authorization = `Bearer ${cleanToken}`;
  }

  const res = await fetchImpl(ANILIST_ENDPOINT, {
    method: 'POST',
    headers,
    body: JSON.stringify({ query, variables }),
  });

  let json: { data?: T; errors?: Array<{ message?: string; status?: number }> } | null = null;
  try {
    json = (await res.json()) as {
      data?: T;
      errors?: Array<{ message?: string; status?: number }>;
    };
  } catch {
    json = null;
  }

  if (res.status === 401) {
    throw new Error('AniList session expired — please reconnect your AniList token');
  }
  if (!res.ok) {
    const msg = json?.errors?.map((e) => e.message).filter(Boolean).join('; ');
    throw new Error(msg || `AniList API error (${res.status})`);
  }
  if (json?.errors?.length) {
    const msg = json.errors.map((e) => e.message).filter(Boolean).join('; ');
    throw new Error(msg || 'AniList API error');
  }
  if (!json?.data) {
    throw new Error('Empty response from AniList API');
  }
  return json.data;
}

export async function fetchAniListViewerProfile(
  token: string,
  fetchImpl: typeof fetch = fetch
): Promise<AniListViewerProfile> {
  const clean = extractAniListToken(token);
  if (!clean) throw new Error('Missing AniList token');

  const query = `
    query {
      Viewer {
        id
        name
        bannerImage
        about(asHtml: false)
        siteUrl
        avatar {
          large
          medium
        }
        statistics {
          anime {
            count
            episodesWatched
            minutesWatched
            meanScore
          }
        }
      }
    }
  `;
  const data = await requestAniList<{ Viewer: AniListViewerProfile | null }>(
    query,
    {},
    clean,
    fetchImpl
  );
  if (!data.Viewer?.id) {
    throw new Error('Invalid AniList token');
  }
  const viewer = data.Viewer;
  return {
    ...viewer,
    avatar: viewer.avatar
      ? {
          ...(viewer.avatar.large ? { large: viewer.avatar.large } : {}),
          ...(viewer.avatar.medium ? { medium: viewer.avatar.medium } : {}),
        }
      : undefined,
  };
}

async function fetchAniListFavoriteIds(
  token: string,
  userId: number,
  fetchImpl: typeof fetch = fetch
): Promise<Set<number>> {
  const ids = new Set<number>();
  const query = `
    query ($userId: Int, $page: Int) {
      User(id: $userId) {
        favourites {
          anime(page: $page, perPage: 50) {
            pageInfo {
              hasNextPage
            }
            nodes {
              id
            }
          }
        }
      }
    }
  `;

  for (let page = 1; page <= 5; page += 1) {
    const data = await requestAniList<{
      User?: {
        favourites?: {
          anime?: {
            pageInfo?: { hasNextPage?: boolean };
            nodes?: Array<{ id?: number }>;
          };
        };
      };
    }>(query, { userId, page }, token, fetchImpl);

    const favAnime = data.User?.favourites?.anime;
    for (const node of favAnime?.nodes || []) {
      if (node?.id) ids.add(node.id);
    }
    if (!favAnime?.pageInfo?.hasNextPage) break;
  }

  return ids;
}

export async function fetchAniListWatchlist(
  token: string,
  userId?: number | null,
  fetchImpl: typeof fetch = fetch
): Promise<Record<number, WatchlistEntry>> {
  const clean = extractAniListToken(token);
  if (!clean) throw new Error('Connect your AniList account first');

  const resolvedUserId =
    userId && Number.isFinite(userId)
      ? Number(userId)
      : (await fetchAniListViewerProfile(clean, fetchImpl)).id;

  const listQuery = `
    query ($userId: Int) {
      MediaListCollection(userId: $userId, type: ANIME) {
        lists {
          status
          isCustomList
          entries {
            id
            status
            progress
            score(format: POINT_10_DECIMAL)
            notes
            updatedAt
            media {
              ${CORE_LIST_MEDIA_FIELDS}
            }
          }
        }
      }
    }
  `;

  const [listData, favoriteIds] = await Promise.all([
    requestAniList<{
      MediaListCollection?: {
        lists?: Array<{
          status?: string | null;
          isCustomList?: boolean | null;
          entries?: Array<{
            id?: number;
            status?: string | null;
            progress?: number | null;
            score?: number | null;
            notes?: string | null;
            updatedAt?: number | null;
            media?: AniListAnime | null;
          }>;
        }>;
      };
    }>(listQuery, { userId: resolvedUserId }, clean, fetchImpl),
    fetchAniListFavoriteIds(clean, resolvedUserId, fetchImpl).catch(() => new Set<number>()),
  ]);

  const out: Record<number, WatchlistEntry> = {};
  const lists = listData.MediaListCollection?.lists || [];
  // Process standard status lists after custom lists so standard status wins if an item is in both.
  const orderedLists = [
    ...lists.filter((l) => Boolean(l.isCustomList)),
    ...lists.filter((l) => !l.isCustomList),
  ];

  for (const list of orderedLists) {
    for (const rawEntry of list.entries || []) {
      const media = rawEntry?.media;
      if (!media?.id) continue;
      const anime = enrichAnimeCounts(media);
      const updatedMs =
        typeof rawEntry.updatedAt === 'number' && rawEntry.updatedAt > 0
          ? rawEntry.updatedAt * 1000
          : Date.now();
      out[media.id] = {
        anime,
        status: mapAniListStatusToWatchlist(rawEntry.status || list.status),
        progress: Math.max(0, Number(rawEntry.progress || 0)),
        score: Math.max(0, Math.min(10, Number(rawEntry.score || 0))),
        favorite: favoriteIds.has(media.id),
        notes: rawEntry.notes || '',
        updatedAt: updatedMs,
      };
    }
  }

  return out;
}

export async function saveAniListWatchlistEntry(
  token: string,
  input: {
    mediaId: number;
    status: WatchlistStatus;
    progress?: number;
    score?: number;
    notes?: string;
    favorite?: boolean;
  },
  fetchImpl: typeof fetch = fetch
): Promise<{
  id: number;
  status: WatchlistStatus;
  progress: number;
  score: number;
  notes: string;
  favorite?: boolean;
}> {
  const clean = extractAniListToken(token);
  if (!clean) throw new Error('Connect your AniList account first');

  const variables: Record<string, unknown> = {
    mediaId: Math.floor(input.mediaId),
    status: mapWatchlistStatusToAniList(input.status),
  };
  if (typeof input.progress === 'number' && Number.isFinite(input.progress)) {
    variables.progress = Math.max(0, Math.floor(input.progress));
  }
  if (typeof input.score === 'number' && Number.isFinite(input.score)) {
    variables.scoreRaw = Math.round(Math.max(0, Math.min(10, input.score)) * 10);
  }
  if (typeof input.notes === 'string') {
    variables.notes = input.notes;
  }

  const mutation = `
    mutation SaveMediaListEntry(
      $mediaId: Int
      $status: MediaListStatus
      $progress: Int
      $scoreRaw: Int
      $notes: String
    ) {
      SaveMediaListEntry(
        mediaId: $mediaId
        status: $status
        progress: $progress
        scoreRaw: $scoreRaw
        notes: $notes
      ) {
        id
        status
        progress
        score(format: POINT_10_DECIMAL)
        notes
        updatedAt
      }
    }
  `;

  const savedData = await requestAniList<{
    SaveMediaListEntry: {
      id: number;
      status: string;
      progress: number;
      score: number;
      notes?: string | null;
    };
  }>(mutation, variables, clean, fetchImpl);

  if (typeof input.favorite === 'boolean') {
    const favCheck = await requestAniList<{
      Media?: { isFavourite?: boolean | null } | null;
    }>(
      `query ($id: Int) { Media(id: $id, type: ANIME) { isFavourite } }`,
      { id: Math.floor(input.mediaId) },
      clean,
      fetchImpl
    );
    if (Boolean(favCheck.Media?.isFavourite) !== input.favorite) {
      await requestAniList(
        `mutation ($animeId: Int) { ToggleFavourite(animeId: $animeId) { anime { nodes { id } } } }`,
        { animeId: Math.floor(input.mediaId) },
        clean,
        fetchImpl
      );
    }
  }

  const entry = savedData.SaveMediaListEntry;
  return {
    id: entry.id,
    status: mapAniListStatusToWatchlist(entry.status),
    progress: Number(entry.progress || 0),
    score: Number(entry.score || 0),
    notes: entry.notes || '',
    ...(typeof input.favorite === 'boolean' ? { favorite: input.favorite } : {}),
  };
}

export async function deleteAniListWatchlistEntry(
  token: string,
  mediaId: number,
  fetchImpl: typeof fetch = fetch
): Promise<{ deleted: boolean }> {
  const clean = extractAniListToken(token);
  if (!clean) throw new Error('Connect your AniList account first');

  const check = await requestAniList<{
    Media?: { mediaListEntry?: { id?: number | null } | null } | null;
  }>(
    `query ($id: Int) { Media(id: $id, type: ANIME) { mediaListEntry { id } } }`,
    { id: Math.floor(mediaId) },
    clean,
    fetchImpl
  );

  const entryId = check.Media?.mediaListEntry?.id;
  if (!entryId) return { deleted: true };

  const del = await requestAniList<{ DeleteMediaListEntry?: { deleted?: boolean } }>(
    `mutation ($id: Int) { DeleteMediaListEntry(id: $id) { deleted } }`,
    { id: entryId },
    clean,
    fetchImpl
  );
  return { deleted: Boolean(del.DeleteMediaListEntry?.deleted ?? true) };
}

export async function syncAniListEpisodeProgress(
  token: string,
  input: { mediaId: number; episode: number; totalEpisodes?: number | null },
  fetchImpl: typeof fetch = fetch
): Promise<{
  synced: boolean;
  skipped: boolean;
  status: WatchlistStatus;
  progress: number;
}> {
  const clean = extractAniListToken(token);
  if (!clean) throw new Error('Connect your AniList account first');

  const mediaId = Math.floor(input.mediaId);
  const targetEp = Math.max(1, Math.floor(input.episode));

  const check = await requestAniList<{
    Media?: {
      episodes?: number | null;
      mediaListEntry?: {
        id?: number;
        status?: string | null;
        progress?: number | null;
      } | null;
    } | null;
  }>(
    `query ($id: Int) {
      Media(id: $id, type: ANIME) {
        episodes
        mediaListEntry {
          id
          status
          progress
        }
      }
    }`,
    { id: mediaId },
    clean,
    fetchImpl
  );

  const existing = check.Media?.mediaListEntry;
  const prevProgress = Math.max(0, Number(existing?.progress || 0));
  const prevAlStatus = existing?.status ? String(existing.status).toUpperCase() : null;

  if (prevProgress >= targetEp && prevAlStatus && prevAlStatus !== 'PLANNING') {
    return {
      synced: false,
      skipped: true,
      status: mapAniListStatusToWatchlist(prevAlStatus),
      progress: prevProgress,
    };
  }

  const total = input.totalEpisodes || check.Media?.episodes || null;
  let nextAlStatus: AniListMediaListStatus;
  if (total && targetEp >= total && prevAlStatus !== 'REPEATING') {
    nextAlStatus = 'COMPLETED';
  } else if (!prevAlStatus || prevAlStatus === 'PLANNING') {
    nextAlStatus = 'CURRENT';
  } else {
    nextAlStatus = mapWatchlistStatusToAniList(mapAniListStatusToWatchlist(prevAlStatus));
  }

  const nextProgress = Math.max(prevProgress, targetEp);
  const saved = await saveAniListWatchlistEntry(
    clean,
    {
      mediaId,
      status: mapAniListStatusToWatchlist(nextAlStatus),
      progress: nextProgress,
    },
    fetchImpl
  );

  return {
    synced: true,
    skipped: false,
    status: saved.status,
    progress: saved.progress,
  };
}

export async function deleteAniListThreadComment(
  token: string,
  commentId: string | number,
  fetchImpl: typeof fetch = fetch
): Promise<{ deleted: boolean }> {
  const clean = extractAniListToken(token);
  if (!clean) throw new Error('Connect your AniList account first');

  const data = await requestAniList<{ DeleteThreadComment?: { deleted?: boolean } }>(
    `mutation ($id: Int) { DeleteThreadComment(id: $id) { deleted } }`,
    { id: Number(commentId) },
    clean,
    fetchImpl
  );
  return { deleted: Boolean(data.DeleteThreadComment?.deleted ?? true) };
}
