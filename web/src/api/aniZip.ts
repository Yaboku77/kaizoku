import { tursoCache } from './tursoClient';

export interface AniZipEpisode {
  id: string;
  episodeNumber: number;
  absoluteEpisodeNumber: number;
  seasonNumber: number | null;
  name: string;
  overview: string;
  airDate: string | null;
  tvdbImage: string | null;
  runtime: number | null;
}

export interface AniZipMapping {
  tmdbId: number | null;
  malId: number | null;
  titles: Record<string, string>;
  posterImage: string | null;
  bannerImage: string | null;
  fanartImage: string | null;
  episodes: AniZipEpisode[];
  episodeCount: number;
}

const ANIZIP_FRESH_MS = 12 * 60 * 60 * 1000;
const ANIZIP_STALE_MAX_MS = 30 * 24 * 60 * 60 * 1000;

const aniZipCache = new Map<number, AniZipMapping | null>();
const aniZipInflight = new Map<number, Promise<AniZipMapping | null>>();
const aniZipBgRefresh = new Set<number>();

async function fetchAniZipFromNetwork(anilistId: number): Promise<AniZipMapping | null> {
  const controller = new AbortController();
  const tid = setTimeout(() => controller.abort(), 6500);
  try {
    const res = await fetch(`https://api.ani.zip/mappings?anilist_id=${anilistId}`, {
      signal: controller.signal,
    });
    if (!res.ok) {
      return null;
    }
    const json = await res.json();
    const rawId = json?.mappings?.themoviedb_id;
    const tmdbId = rawId ? parseInt(String(rawId), 10) : null;
    const rawMal = json?.mappings?.mal_id;
    const malId = rawMal ? parseInt(String(rawMal), 10) : null;

    const images: Array<{ coverType?: string; url?: string }> = json?.images || [];
    const fanartImage = images.find((i) => i.coverType === 'Fanart')?.url || null;
    const posterImage = images.find((i) => i.coverType === 'Poster')?.url || null;
    const bannerImage = images.find((i) => i.coverType === 'Banner')?.url || null;

    const rawEps = Object.values(json?.episodes || {}) as Array<Record<string, any>>;
    const episodes: AniZipEpisode[] = rawEps
      .filter((ep) => {
        if (!ep || !ep.episode) return false;
        const n = parseInt(String(ep.episode), 10);
        return Number.isFinite(n) && n > 0 && /^\d+$/.test(String(ep.episode).trim());
      })
      .sort((a, b) => parseInt(String(a.episode), 10) - parseInt(String(b.episode), 10))
      .map((ep) => {
        const epNum = parseInt(String(ep.episode), 10);
        return {
          id: String(ep.tvdbId || ep.anidbEid || `ep-${epNum}`),
          episodeNumber: epNum,
          absoluteEpisodeNumber: ep.absoluteEpisodeNumber || epNum,
          seasonNumber: ep.seasonNumber != null ? parseInt(String(ep.seasonNumber), 10) : null,
          name:
            ep.title?.en ||
            ep.title?.['x-jat'] ||
            ep.title?.ja ||
            `Episode ${epNum}`,
          overview: ep.overview || ep.summary || '',
          airDate: ep.airDate || ep.airdate || null,
          tvdbImage: ep.image || null,
          runtime: ep.runtime || ep.length || null,
        };
      });

    const result: AniZipMapping = {
      tmdbId: Number.isFinite(tmdbId) ? tmdbId : null,
      malId: Number.isFinite(malId) ? malId : null,
      titles: json?.titles || {},
      posterImage,
      bannerImage,
      fanartImage,
      episodes,
      episodeCount: json?.episodeCount || episodes.length,
    };
    aniZipCache.set(anilistId, result);
    const ttl = result.episodeCount > 0 ? ANIZIP_FRESH_MS : 2 * 60 * 60 * 1000;
    void tursoCache.upsertAniZipMapping(anilistId, result, ttl);
    return result;
  } finally {
    clearTimeout(tid);
  }
}

export async function fetchAniZipMapping(anilistId: number): Promise<AniZipMapping | null> {
  if (!anilistId) return null;
  if (aniZipCache.has(anilistId)) {
    return aniZipCache.get(anilistId) ?? null;
  }
  const existing = aniZipInflight.get(anilistId);
  if (existing) return existing;

  const task = (async (): Promise<AniZipMapping | null> => {
    try {
      const dbHit = await tursoCache.getAniZipMapping<AniZipMapping>(
        anilistId,
        ANIZIP_STALE_MAX_MS
      );
      if (dbHit) {
        aniZipCache.set(anilistId, dbHit.value);
        if (dbHit.isStale && !aniZipBgRefresh.has(anilistId)) {
          aniZipBgRefresh.add(anilistId);
          void fetchAniZipFromNetwork(anilistId)
            .catch(() => null)
            .finally(() => {
              aniZipBgRefresh.delete(anilistId);
            });
        }
        return dbHit.value;
      }

      const fresh = await fetchAniZipFromNetwork(anilistId);
      if (!fresh) {
        const emergency = await tursoCache.getAniZipMapping<AniZipMapping>(
          anilistId,
          Number.MAX_SAFE_INTEGER
        );
        if (emergency) {
          aniZipCache.set(anilistId, emergency.value);
          return emergency.value;
        }
        aniZipCache.set(anilistId, null);
      }
      return fresh;
    } catch {
      const emergency = await tursoCache.getAniZipMapping<AniZipMapping>(
        anilistId,
        Number.MAX_SAFE_INTEGER
      );
      return emergency?.value ?? null;
    } finally {
      aniZipInflight.delete(anilistId);
    }
  })();

  aniZipInflight.set(anilistId, task);
  return task;
}
