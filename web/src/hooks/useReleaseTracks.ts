import { useEffect, useState } from 'react';
import type { EpisodeTrack } from '../../../src/api/episodeAvailability';
import { bridgeCall, isNativeWebView } from '../lib/nativeBridge';
import type { AiringScheduleItem } from '../types/anime';

// Only check the visible feed/day. Two workers share the native playback cache.
// Publish each result as it arrives so a slow title cannot block the others.
export function useReleaseTracks(items?: AiringScheduleItem[]) {
  const [results, setResults] = useState<Record<number, EpisodeTrack>>({});
  const [checking, setChecking] = useState(false);
  useEffect(() => {
    let active = true;
    let cursor = 0;
    const released = items?.filter(item => item.airingAt * 1000 <= Date.now()) || [];
    setResults({});
    setChecking(released.length > 0);
    const worker = async () => {
      while (active && cursor < released.length) {
        const { id, episode, media } = released[cursor++];
        const tracks = isNativeWebView()
          ? await bridgeCall<EpisodeTrack>('EPISODE_TRACKS', {
              anilistId: media.id, malId: media.idMal, ep: episode,
            }, 6000).catch(() => null)
          : { number: episode, sub: true, dub: false };
        if (active && tracks && (tracks.sub || tracks.dub)) {
          setResults(prev => ({ ...prev, [id]: tracks }));
        }
      }
    };
    void Promise.all([worker(), worker()]).then(() => { if (active) setChecking(false); });
    return () => { active = false; };
  }, [items]);
  return { results, checking };
}
