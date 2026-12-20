import { useEffect, useMemo, useState } from 'react';
import { airedLimit, type EpisodeQuery, type EpisodeTrack } from '../../../src/api/episodeAvailability';
import { bridgeCall, isNativeWebView } from '../lib/nativeBridge';
import type { AniListAnime } from '../types/anime';

export function useEpisodeCatalog(anime: AniListAnime | null, requested = 1, audio?: 'sub' | 'dub') {
  const [catalog, setCatalog] = useState<{ id: number; requested: number; rows: EpisodeTrack[] } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const id = anime?.id;
  const malId = anime?.idMal;
  const finished = anime?.status === 'FINISHED';
  const limit = anime ? airedLimit(anime) : 0;
  const rows = id && catalog?.id === id &&
    (catalog.requested === requested || catalog.rows.some(row => row.number === requested))
    ? catalog.rows : null;
  const numbers = useMemo(() => rows?.map(r => r.number) || [], [rows]);
  const tracks = useMemo(() => new Map(rows?.map(r => [r.number, r])), [rows]);
  const subCount = rows?.filter(r => r.sub).length || 0;
  const dubCount = rows?.filter(r => r.dub).length || 0;

  useEffect(() => {
    if (!id) return;
    let active = true;
    const query: EpisodeQuery = { anilistId: id, malId, limit, requested, finished, audio };
    const load = async () => {
      if (limit === 0) return [];
      if (isNativeWebView()) return bridgeCall<EpisodeTrack[]>('EPISODE_CATALOG', query, 12000);
      // Browser-only layout preview has no native player or provider bridge.
      return Array.from({ length: limit ?? 0 }, (_, i) => ({ number: i + 1, sub: true, dub: false }));
    };
    void load().catch(() => []).then(result => {
      if (active) setCatalog({ id, requested, rows: result });
    });
    return () => { active = false; };
  }, [id, malId, limit, finished, requested, audio, attempt]);

  return {
    numbers, tracks, subCount, dubCount, pending: !rows,
    retry: () => { setCatalog(null); setAttempt(v => v + 1); },
  };
}
