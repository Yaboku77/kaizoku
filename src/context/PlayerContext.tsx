import React, { createContext, useCallback, useContext, useState } from 'react';
import type { AniListAnime } from '../types/anime';

export interface WatchSessionData {
  anime: AniListAnime;
  episodeNumber: number;
  audio: 'sub' | 'dub';
  openComments?: boolean;
}

export interface PlayerState {
  isActive: boolean;
  isMinimized: boolean;
  data: WatchSessionData | null;
}

interface PlayerContextValue {
  playerState: PlayerState;
  openWatch: (
    anime: AniListAnime,
    episodeNumber?: number,
    audio?: 'sub' | 'dub',
    options?: { openComments?: boolean }
  ) => void;
  minimize: () => void;
  maximize: () => void;
  close: () => void;
}

const PlayerContext = createContext<PlayerContextValue | null>(null);

export function PlayerProvider({ children }: { children: React.ReactNode }) {
  const [playerState, setPlayerState] = useState<PlayerState>({
    isActive: false,
    isMinimized: false,
    data: null,
  });

  const openWatch = useCallback(
    (
      anime: AniListAnime,
      episodeNumber = 1,
      audio: 'sub' | 'dub' = 'sub',
      options?: { openComments?: boolean }
    ) => {
      setPlayerState({
        isActive: true,
        isMinimized: false,
        data: {
          anime,
          episodeNumber: Math.max(1, episodeNumber || 1),
          audio,
          openComments: options?.openComments,
        },
      });
    },
    []
  );

  const minimize = useCallback(() => {
    setPlayerState((prev) => ({ ...prev, isMinimized: true }));
  }, []);

  const maximize = useCallback(() => {
    setPlayerState((prev) => ({ ...prev, isMinimized: false }));
  }, []);

  const close = useCallback(() => {
    setPlayerState({ isActive: false, isMinimized: false, data: null });
  }, []);

  return (
    <PlayerContext.Provider value={{ playerState, openWatch, minimize, maximize, close }}>
      {children}
    </PlayerContext.Provider>
  );
}

export function usePlayer() {
  const ctx = useContext(PlayerContext);
  if (!ctx) throw new Error('usePlayer must be used inside PlayerProvider');
  return ctx;
}
