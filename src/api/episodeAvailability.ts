export type EpisodeTrack = { number: number; sub: boolean; dub: boolean };
export type EpisodeQuery = {
  anilistId: number;
  malId?: number | null;
  limit: number | null;
  requested?: number;
  finished?: boolean;
  audio?: 'sub' | 'dub';
};

type AiringInfo = {
  status?: string | null;
  episodes?: number | null;
  nextAiringEpisode?: { episode: number; airingAt: number } | null;
  format?: string | null;
};

// A season total is an upper bound. A null limit lets the provider supply
// the episode numbers for titles with no announced count.
export function airedLimit(anime: AiringInfo, now = Date.now() / 1000): number | null {
  if (anime.status === 'NOT_YET_RELEASED') return 0;
  const next = anime.nextAiringEpisode;
  const total = anime.episodes || (anime.format === 'MOVIE' ? 1 : null);
  if (!next) return total;
  const aired = Math.max(0, next.episode - (next.airingAt > now ? 1 : 0));
  return total ? Math.min(total, aired) : aired;
}

export function trackFlags(number: number, tracks: string[]): EpisodeTrack {
  return {
    number,
    sub: tracks.some(t => t === 'sub' || t === 'ssub' || t === 'hsub'),
    dub: tracks.includes('dub'),
  };
}

type IndexRow = {
  number: number;
  hasSub?: boolean;
  hasDub?: boolean;
  selfHosted?: boolean;
  selfHostedDub?: boolean;
};

export function mergeEpisodes(
  query: EpisodeQuery,
  rows: IndexRow[],
  dubEpisodeCount: number,
  checks: EpisodeTrack[]
): EpisodeTrack[] {
  const entries = new Map<number, EpisodeTrack>();
  const add = ({ number, sub, dub }: EpisodeTrack) => {
    if (!Number.isSafeInteger(number) || number < 1 || (query.limit != null && number > query.limit)) return;
    if (!sub && !dub) return;
    const prior = entries.get(number);
    entries.set(number, { number, sub: sub || !!prior?.sub, dub: dub || !!prior?.dub });
  };
  // Some completed catalogs give episode IDs and a series-level dub count
  // only. In a mixed index, unflagged rows at the end can be placeholders.
  const legacy = query.finished && !rows.some(r => r.hasSub != null || r.hasDub != null);
  for (const row of rows) {
    add({
      number: row.number,
      sub: !!(row.hasSub || row.selfHosted || legacy),
      dub: !!(row.hasDub || row.selfHostedDub || (legacy && row.number <= dubEpisodeCount)),
    });
  }
  checks.forEach(add);
  return [...entries.values()].sort((a, b) => a.number - b.number);
}

export function nearestEpisode(numbers: number[], requested: number) {
  for (let i = numbers.length - 1; i >= 0; i--) {
    if (numbers[i] <= requested) return numbers[i];
  }
  return numbers[0] || 0;
}
