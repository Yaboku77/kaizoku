import type { AniListAnime, HistoryItem, WatchlistEntry, WatchlistStatus } from '../types/anime';

export function accountStorageKey(key: string, uid: string | null) {
  return uid ? `${key}:user:${uid}` : `${key}:guest`;
}

type Row = Record<string, any>;

function savedTime(row: Row) {
  return Number(row.savedAt?.seconds) * 1000 + (Number(row.savedAt?.nanoseconds) || 0) / 1e6
    || Number(row.savedAt) || 0;
}

function readAnime(row: Row): AniListAnime | null {
  const id = Number(row.animeId);
  if (!Number.isSafeInteger(id) || id <= 0) return null;
  const title = typeof row.animeTitle === 'string' ? row.animeTitle
    : row.animeTitle?.english || row.animeTitle?.romaji || 'Anime';
  const cover = typeof row.coverImage === 'string' ? row.coverImage
    : row.coverImage?.extraLarge || row.coverImage?.large || row.coverImage?.medium || null;
  return {
    id,
    title: { english: title, romaji: title },
    coverImage: { large: cover, extraLarge: cover },
    format: row.format || null,
    seasonYear: row.year || null,
    episodes: row.totalEpisodes || null,
  };
}

const statuses: Record<string, WatchlistStatus> = {
  WATCHING: 'WATCHING', PLANNING: 'PLANNING', FINISHED: 'COMPLETED', COMPLETED: 'COMPLETED',
  'ON HOLD': 'PAUSED', PAUSED: 'PAUSED', REWATCHING: 'REWATCHING', DROPPED: 'DROPPED',
};

export function readCloudLibrary(
  listRows: Row[],
  historyRows: Row[],
  localList: Record<number, WatchlistEntry> = {},
  localHistory: Record<number, HistoryItem> = {}
) {
  const watchlist: Record<number, WatchlistEntry> = {};
  for (const row of listRows) {
    const anime = readAnime(row);
    if (!anime) continue;
    // Older clients stored a title's average (0–100) in the score field.
    const local = localList[anime.id];
    const score = Number(row.score) || 0;
    if (score > 10) anime.averageScore = score;
    watchlist[anime.id] = {
      anime,
      status: statuses[String(row.status).trim().toUpperCase()] || 'PLANNING',
      progress: Number(row.progress ?? local?.progress) || 0,
      score: Number(row.userScore ?? local?.score ?? (score > 10 ? 0 : score)),
      favorite: Boolean(row.favorite ?? local?.favorite),
      notes: row.notes ?? local?.notes ?? '',
      updatedAt: savedTime(row),
    };
  }
  const history: HistoryItem[] = [];
  for (const row of historyRows) {
    const anime = readAnime(row);
    if (!anime) continue;
    const local = localHistory[anime.id];
    const episode = Math.max(1, (Number(row.episodeIndex) || 0) + 1);
    history.push({
      anime,
      episode,
      totalEpisodes: Number(row.totalEpisodes) || local?.totalEpisodes || episode,
      watchedSeconds: Number(row.progress) || 0, durationSeconds: Number(row.duration) || 0,
      watchedAt: savedTime(row), audio: (row.audio ?? local?.audio) === 'dub' ? 'dub' : 'sub',
      episodeTitle: row.episodeTitle || null, episodeImage: row.episodeImage || null,
    });
  }
  return { watchlist, history: history.sort((a, b) => b.watchedAt - a.watchedAt) };
}

// Keep edits/deletions made since the read started and the newer copy of each entry.
export function mergeCloudEntries<T extends { anime: AniListAnime }>(
  initial: Record<number, T>, current: Record<number, T>, remote: T[], time: (entry: T) => number
) {
  const merged = { ...current };
  for (const entry of remote) {
    const id = entry.anime.id;
    const local = current[id];
    if (local !== initial[id] || (local && time(local) >= time(entry))) continue;
    merged[id] = local ? { ...local, ...entry, anime: { ...entry.anime, ...local.anime } } : entry;
  }
  return merged;
}
