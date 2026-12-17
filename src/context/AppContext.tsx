import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useColorScheme } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import type {
  AniListAnime,
  AppSettings,
  HistoryItem,
  WatchlistEntry,
  WatchlistStatus,
} from '../types/anime';
import { resolvekaizokuPalette, type kaizokuPalette } from '../theme/kaizokuTheme';
import { useAuth } from './AuthContext';
import {
  clearHistoryFromCloud,
  deleteHistoryItemFromCloud,
  getHistoryFromCloud,
  getListFromCloud,
  getSettingsFromCloud,
  removeFromListCloud,
  saveHistoryToCloud,
  saveListToCloud,
  saveSettingsToCloud,
  updateProgressInCloud,
} from '../api/firestore';
import { fetchViewer } from '../api/anilistComments';

const STORAGE_KEYS = {
  settings: '@kaizoku_kaizoku_settings_v1',
  watchlist: '@kaizoku_kaizoku_watchlist_v1',
  history: '@kaizoku_kaizoku_history_v1',
  announcements: '@kaizoku_kaizoku_announcements_v1',
  anilistToken: '@anilist_token',
  anilistUser: '@anilist_user',
};

export const DEFAULT_SETTINGS: AppSettings = {
  theme: 'black',
  fullGlass: false,
  artworkBackdrop: true,
  backdropDarkening: 'light',
  navPosition: 'top',
  titleLanguage: 'english',
  characterLanguage: 'romaji',
  defaultAudio: 'sub',
  preferredProvider: 'Kaizoku 1',
  pinPlayerOnMobile: true,
  autoplay: true,
  autoplayNext: true,
  autoSkipIntroOutro: false,
  episodeListLayout: 'grid',
  showComments: true,
  pauseHistory: false,
  showContinueWatching: true,
  autoSync: true,
  syncThreshold: 80,
  spoilerProtection: false,
  adultContent: false,
  scoringSystem: '10',
  playerColorMode: 'default',
  customPlayerColor: '#f5f5f5',
  miniplayer: true,
  ambientMode: false,
  audioBoost: 100,
  defaultQuality: 'Auto',
};

export type SettingsTab =
  | 'profile'
  | 'accounts'
  | 'data'
  | 'browsing'
  | 'appearance'
  | 'language'
  | 'watching'
  | 'history'
  | 'shortcuts';

export interface AmbientSelection {
  src: string;
  color?: string | null;
  home?: boolean;
}

export interface AniListViewerUser {
  id: number;
  name: string;
  avatar?: { large?: string; medium?: string };
}

export interface ToastNotice {
  id: number;
  message: string;
  tone?: 'default' | 'success' | 'error';
}

interface AnnouncementsState {
  community: boolean;
  domains: boolean;
}

interface AppContextValue {
  settings: AppSettings;
  palette: kaizokuPalette;
  updateSettings: (patch: Partial<AppSettings>) => void;
  resetSettings: () => void;
  watchlist: Record<number, WatchlistEntry>;
  setWatchlistStatus: (anime: AniListAnime, status: WatchlistStatus) => void;
  updateWatchlistEntry: (
    anime: AniListAnime,
    patch: Partial<Omit<WatchlistEntry, 'anime' | 'updatedAt'>>
  ) => void;
  removeWatchlistEntry: (animeId: number) => void;
  history: HistoryItem[];
  recordHistory: (
    anime: AniListAnime,
    episode: number,
    watchedSeconds?: number,
    durationSeconds?: number,
    audio?: 'sub' | 'dub',
    episodeImage?: string | null,
    episodeTitle?: string | null
  ) => void;
  updateHistoryProgress: (
    animeId: number,
    episode: number,
    watchedSeconds: number,
    durationSeconds: number
  ) => void;
  removeHistoryItem: (animeId: number) => void;
  clearHistory: () => void;
  announcements: AnnouncementsState;
  dismissAnnouncement: (key: keyof AnnouncementsState) => void;
  ambientArtwork: AmbientSelection | null;
  setAmbientArtwork: (selection: AmbientSelection | null) => void;
  anilistUser: AniListViewerUser | null;
  anilistToken: string | null;
  connectAniListToken: (token: string) => Promise<void>;
  disconnectAniList: () => Promise<void>;
  settingsOpen: boolean;
  settingsTab: SettingsTab;
  openSettings: (tab?: SettingsTab) => void;
  closeSettings: () => void;
  authOpen: boolean;
  authTab: 'signin' | 'register';
  openAuth: (tab?: 'signin' | 'register') => void;
  closeAuth: () => void;
  whatsNewOpen: boolean;
  setWhatsNewOpen: (open: boolean) => void;
  listEditorAnime: AniListAnime | null;
  openListEditor: (anime: AniListAnime) => void;
  closeListEditor: () => void;
  trailerAnime: AniListAnime | null;
  setTrailerAnime: (anime: AniListAnime | null) => void;
  mobileSearchOpen: boolean;
  setMobileSearchOpen: (open: boolean) => void;
  lightsOff: boolean;
  setLightsOff: (v: boolean) => void;
  toastNotice: ToastNotice | null;
  showToast: (message: string, tone?: 'default' | 'success' | 'error') => void;
}

const AppContext = createContext<AppContextValue | null>(null);

export function AppProvider({ children }: { children: React.ReactNode }) {
  const systemScheme = useColorScheme();
  const { user } = useAuth() as { user: { uid?: string; displayName?: string; email?: string; photoURL?: string } | null };

  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [watchlist, setWatchlist] = useState<Record<number, WatchlistEntry>>({});
  const [history, setHistory] = useState<HistoryItem[]>([]);
  const [announcements, setAnnouncements] = useState<AnnouncementsState>({
    community: false,
    domains: false,
  });
  const [hydrated, setHydrated] = useState(false);

  const [anilistUser, setAnilistUser] = useState<AniListViewerUser | null>(null);
  const [anilistToken, setAnilistToken] = useState<string | null>(null);

  const [ambientArtwork, setAmbientArtwork] = useState<AmbientSelection | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState<SettingsTab>('appearance');
  const [authOpen, setAuthOpen] = useState(false);
  const [authTab, setAuthTab] = useState<'signin' | 'register'>('signin');
  const [whatsNewOpen, setWhatsNewOpen] = useState(false);
  const [listEditorAnime, setListEditorAnime] = useState<AniListAnime | null>(null);
  const [trailerAnime, setTrailerAnime] = useState<AniListAnime | null>(null);
  const [mobileSearchOpen, setMobileSearchOpen] = useState(false);
  const [lightsOff, setLightsOff] = useState(false);
  const [toastNotice, setToastNotice] = useState<ToastNotice | null>(null);

  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const uidRef = useRef<string | null>(null);
  uidRef.current = user?.uid || null;

  const palette = useMemo(
    () => resolvekaizokuPalette(settings.theme, systemScheme),
    [settings.theme, systemScheme]
  );

  const showToast = useCallback(
    (message: string, tone: 'default' | 'success' | 'error' = 'default') => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
      setToastNotice({ id: Date.now(), message, tone });
      toastTimerRef.current = setTimeout(() => {
        setToastNotice(null);
      }, 2800);
    },
    []
  );

  // Hydrate persisted state on mount
  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        const [rawSettings, rawWatchlist, rawHistory, rawAnn, rawAlToken, rawAlUser] =
          await Promise.all([
            AsyncStorage.getItem(STORAGE_KEYS.settings),
            AsyncStorage.getItem(STORAGE_KEYS.watchlist),
            AsyncStorage.getItem(STORAGE_KEYS.history),
            AsyncStorage.getItem(STORAGE_KEYS.announcements),
            AsyncStorage.getItem(STORAGE_KEYS.anilistToken),
            AsyncStorage.getItem(STORAGE_KEYS.anilistUser),
          ]);

        if (!mounted) return;
        if (rawSettings) {
          setSettings((prev) => ({ ...prev, ...JSON.parse(rawSettings) }));
        }
        if (rawWatchlist) {
          setWatchlist(JSON.parse(rawWatchlist));
        }
        if (rawHistory) {
          setHistory(JSON.parse(rawHistory));
        }
        if (rawAnn) {
          setAnnouncements(JSON.parse(rawAnn));
        }
        if (rawAlToken) setAnilistToken(rawAlToken);
        if (rawAlUser) setAnilistUser(JSON.parse(rawAlUser));
      } catch (e) {
        console.log('[AppContext] hydration error:', e);
      } finally {
        if (mounted) setHydrated(true);
      }
    })();
    return () => {
      mounted = false;
    };
  }, []);

  // Persist slices after hydration
  useEffect(() => {
    if (!hydrated) return;
    AsyncStorage.setItem(STORAGE_KEYS.settings, JSON.stringify(settings)).catch(() => { });
  }, [settings, hydrated]);

  useEffect(() => {
    if (!hydrated) return;
    AsyncStorage.setItem(STORAGE_KEYS.watchlist, JSON.stringify(watchlist)).catch(() => { });
  }, [watchlist, hydrated]);

  useEffect(() => {
    if (!hydrated) return;
    AsyncStorage.setItem(STORAGE_KEYS.history, JSON.stringify(history)).catch(() => { });
  }, [history, hydrated]);

  useEffect(() => {
    if (!hydrated) return;
    AsyncStorage.setItem(STORAGE_KEYS.announcements, JSON.stringify(announcements)).catch(() => { });
  }, [announcements, hydrated]);

  // Sync with Firebase Firestore when signed in
  useEffect(() => {
    if (!user?.uid || !hydrated) return;
    const uid = user.uid;

    getSettingsFromCloud(uid)
      .then((cloudPrefs) => {
        if (cloudPrefs) {
          setSettings((prev) => ({ ...prev, ...cloudPrefs }));
        }
      })
      .catch(() => { });

    getListFromCloud(uid)
      .then((cloudList) => {
        if (cloudList && cloudList.length > 0) {
          setWatchlist((prev) => {
            const next = { ...prev };
            for (const item of cloudList) {
              const aid = Number(item.animeId);
              if (!aid || next[aid]) continue;
              const statusMap: Record<string, WatchlistStatus> = {
                Watching: 'WATCHING',
                Planning: 'PLANNING',
                Completed: 'COMPLETED',
                Finished: 'COMPLETED',
                Rewatching: 'REWATCHING',
                'On hold': 'PAUSED',
                Paused: 'PAUSED',
                Dropped: 'DROPPED',
              };
              const normalizedStatus =
                statusMap[item.status] ||
                (item.status?.toUpperCase() as WatchlistStatus) ||
                'PLANNING';
              next[aid] = {
                anime: {
                  id: aid,
                  title: { english: item.animeTitle, romaji: item.animeTitle },
                  coverImage: { large: item.coverImage, extraLarge: item.coverImage },
                  format: item.format || 'TV',
                  seasonYear: item.year || null,
                  averageScore: item.score || null,
                },
                status: normalizedStatus,
                progress: 0,
                score: item.score ? Number(item.score) / 10 : 0,
                favorite: false,
                notes: '',
                updatedAt: (item.savedAt?.seconds || Math.floor(Date.now() / 1000)) * 1000,
              };
            }
            return next;
          });
        }
      })
      .catch(() => { });

    getHistoryFromCloud(uid)
      .then((cloudHist) => {
        if (cloudHist && cloudHist.length > 0) {
          setHistory((prev) => {
            const existingIds = new Set(prev.map((p) => p.anime.id));
            const merged = [...prev];
            for (const ch of cloudHist) {
              const aid = Number(ch.animeId);
              if (!aid || existingIds.has(aid)) continue;
              merged.push({
                anime: {
                  id: aid,
                  title: { english: ch.animeTitle, romaji: ch.animeTitle },
                  coverImage: { large: ch.coverImage, extraLarge: ch.coverImage },
                  bannerImage: ch.coverImage,
                },
                episode: (Number(ch.episodeIndex) || 0) + 1,
                totalEpisodes: ch.totalEpisodes || 12,
                watchedSeconds: ch.progress || 0,
                durationSeconds: ch.duration || 1440,
                audio: 'sub',
                watchedAt: (ch.savedAt?.seconds || Math.floor(Date.now() / 1000)) * 1000,
                episodeTitle: ch.episodeTitle || null,
              });
            }
            return merged.slice(0, 50);
          });
        }
      })
      .catch(() => { });
  }, [user?.uid, hydrated]);

  const updateSettings = useCallback((patch: Partial<AppSettings>) => {
    setSettings((prev) => {
      const next = { ...prev, ...patch };
      if (uidRef.current) {
        saveSettingsToCloud(uidRef.current, next).catch(() => { });
      }
      return next;
    });
  }, []);

  const resetSettings = useCallback(() => {
    setSettings(DEFAULT_SETTINGS);
    if (uidRef.current) {
      saveSettingsToCloud(uidRef.current, DEFAULT_SETTINGS).catch(() => { });
    }
    showToast('Settings restored to defaults', 'success');
  }, [showToast]);

  const setWatchlistStatus = useCallback(
    (anime: AniListAnime, status: WatchlistStatus) => {
      setWatchlist((prev) => {
        const existing = prev[anime.id];
        return {
          ...prev,
          [anime.id]: {
            anime,
            status,
            progress: existing?.progress ?? 0,
            score: existing?.score ?? 0,
            favorite: existing?.favorite ?? false,
            notes: existing?.notes ?? '',
            updatedAt: Date.now(),
          },
        };
      });
      if (uidRef.current) {
        saveListToCloud(uidRef.current, {
          animeId: anime.id,
          animeTitle: anime.title?.english || anime.title?.romaji || 'Unknown',
          coverImage: anime.coverImage?.extraLarge || anime.coverImage?.large || '',
          status,
          format: anime.format || 'TV',
          year: anime.seasonYear || null,
          score: anime.averageScore || null,
        }).catch(() => { });
      }
      const label = status.charAt(0) + status.slice(1).toLowerCase();
      showToast(`Added to ${label}`, 'success');
    },
    [showToast]
  );

  const updateWatchlistEntry = useCallback(
    (
      anime: AniListAnime,
      patch: Partial<Omit<WatchlistEntry, 'anime' | 'updatedAt'>>
    ) => {
      setWatchlist((prev) => {
        const existing = prev[anime.id];
        const nextEntry: WatchlistEntry = {
          anime,
          status: existing?.status ?? 'WATCHING',
          progress: existing?.progress ?? 0,
          score: existing?.score ?? 0,
          favorite: existing?.favorite ?? false,
          notes: existing?.notes ?? '',
          ...patch,
          updatedAt: Date.now(),
        };
        if (uidRef.current) {
          saveListToCloud(uidRef.current, {
            animeId: anime.id,
            animeTitle: anime.title?.english || anime.title?.romaji || 'Unknown',
            coverImage: anime.coverImage?.extraLarge || anime.coverImage?.large || '',
            status: nextEntry.status,
            format: anime.format || 'TV',
            year: anime.seasonYear || null,
            score: anime.averageScore || null,
          }).catch(() => { });
        }
        return { ...prev, [anime.id]: nextEntry };
      });
    },
    []
  );

  const removeWatchlistEntry = useCallback(
    (animeId: number) => {
      setWatchlist((prev) => {
        const next = { ...prev };
        delete next[animeId];
        return next;
      });
      if (uidRef.current) {
        removeFromListCloud(uidRef.current, animeId).catch(() => { });
      }
      showToast('Removed from list');
    },
    [showToast]
  );

  const recordHistory = useCallback(
    (
      anime: AniListAnime,
      episode: number,
      watchedSeconds = 0,
      durationSeconds = 1440,
      audio?: 'sub' | 'dub',
      episodeImage?: string | null,
      episodeTitle?: string | null
    ) => {
      if (settings.pauseHistory) return;
      const totalEpisodes = anime.episodes || anime.subCount || Math.max(episode, 12);
      setHistory((prev) => {
        const existing = prev.find((i) => i.anime.id === anime.id);
        const keepSeconds =
          watchedSeconds > 0
            ? watchedSeconds
            : existing && existing.episode === episode
              ? existing.watchedSeconds
              : 0;
        const filtered = prev.filter((item) => item.anime.id !== anime.id);
        const entry: HistoryItem = {
          anime,
          episode,
          totalEpisodes,
          watchedSeconds: keepSeconds,
          durationSeconds: durationSeconds || existing?.durationSeconds || 1440,
          audio: audio || settings.defaultAudio,
          watchedAt: Date.now(),
          episodeImage: episodeImage ?? existing?.episodeImage ?? null,
          episodeTitle: episodeTitle ?? existing?.episodeTitle ?? `Episode ${episode}`,
        };
        return [entry, ...filtered].slice(0, 50);
      });
      if (uidRef.current) {
        saveHistoryToCloud(uidRef.current, {
          animeId: anime.id,
          animeTitle: anime.title?.english || anime.title?.romaji || 'Unknown',
          coverImage: anime.coverImage?.extraLarge || anime.coverImage?.large || '',
          episodeIndex: Math.max(0, episode - 1),
          episodeTitle: episodeTitle || `Episode ${episode}`,
          totalEpisodes,
          progress: watchedSeconds,
          duration: durationSeconds,
        }).catch(() => { });
      }
    },
    [settings.pauseHistory, settings.defaultAudio]
  );

  const updateHistoryProgress = useCallback(
    (animeId: number, episode: number, watchedSeconds: number, durationSeconds: number) => {
      if (settings.pauseHistory) return;
      setHistory((prev) =>
        prev.map((item) =>
          item.anime.id === animeId
            ? {
              ...item,
              episode,
              watchedSeconds,
              durationSeconds: durationSeconds || item.durationSeconds,
              watchedAt: Date.now(),
            }
            : item
        )
      );
      if (uidRef.current) {
        updateProgressInCloud(
          uidRef.current,
          animeId,
          Math.max(0, episode - 1),
          watchedSeconds,
          durationSeconds
        ).catch(() => { });
      }
    },
    [settings.pauseHistory]
  );

  const removeHistoryItem = useCallback(
    (animeId: number) => {
      setHistory((prev) => prev.filter((item) => item.anime.id !== animeId));
      if (uidRef.current) {
        deleteHistoryItemFromCloud(uidRef.current, animeId).catch(() => { });
      }
      showToast('Removed from watch history');
    },
    [showToast]
  );

  const clearHistory = useCallback(() => {
    setHistory([]);
    if (uidRef.current) {
      clearHistoryFromCloud(uidRef.current).catch(() => { });
    }
    showToast('Watch history cleared', 'success');
  }, [showToast]);

  const dismissAnnouncement = useCallback((key: keyof AnnouncementsState) => {
    setAnnouncements((prev) => ({ ...prev, [key]: false }));
  }, []);

  const connectAniListToken = useCallback(
    async (token: string) => {
      const clean = token.trim();
      if (!clean) throw new Error('Token is required');
      const viewer = await fetchViewer(clean);
      await AsyncStorage.setItem(STORAGE_KEYS.anilistToken, clean);
      await AsyncStorage.setItem(STORAGE_KEYS.anilistUser, JSON.stringify(viewer));
      setAnilistToken(clean);
      setAnilistUser(viewer);
      showToast(`Connected AniList as ${viewer.name}`, 'success');
    },
    [showToast]
  );

  const disconnectAniList = useCallback(async () => {
    await AsyncStorage.removeItem(STORAGE_KEYS.anilistToken);
    await AsyncStorage.removeItem(STORAGE_KEYS.anilistUser);
    setAnilistToken(null);
    setAnilistUser(null);
    showToast('Disconnected AniList account');
  }, [showToast]);

  const openSettings = useCallback((tab: SettingsTab = 'appearance') => {
    setSettingsTab(tab);
    setSettingsOpen(true);
  }, []);

  const closeSettings = useCallback(() => setSettingsOpen(false), []);

  const openAuth = useCallback((tab: 'signin' | 'register' = 'signin') => {
    setAuthTab(tab);
    setAuthOpen(true);
  }, []);

  const closeAuth = useCallback(() => setAuthOpen(false), []);

  const openListEditor = useCallback((anime: AniListAnime) => {
    setListEditorAnime(anime);
  }, []);

  const closeListEditor = useCallback(() => setListEditorAnime(null), []);

  const value = useMemo<AppContextValue>(
    () => ({
      settings,
      palette,
      updateSettings,
      resetSettings,
      watchlist,
      setWatchlistStatus,
      updateWatchlistEntry,
      removeWatchlistEntry,
      history,
      recordHistory,
      updateHistoryProgress,
      removeHistoryItem,
      clearHistory,
      announcements,
      dismissAnnouncement,
      ambientArtwork,
      setAmbientArtwork,
      anilistUser,
      anilistToken,
      connectAniListToken,
      disconnectAniList,
      settingsOpen,
      settingsTab,
      openSettings,
      closeSettings,
      authOpen,
      authTab,
      openAuth,
      closeAuth,
      whatsNewOpen,
      setWhatsNewOpen,
      listEditorAnime,
      openListEditor,
      closeListEditor,
      trailerAnime,
      setTrailerAnime,
      mobileSearchOpen,
      setMobileSearchOpen,
      lightsOff,
      setLightsOff,
      toastNotice,
      showToast,
    }),
    [
      settings,
      palette,
      updateSettings,
      resetSettings,
      watchlist,
      setWatchlistStatus,
      updateWatchlistEntry,
      removeWatchlistEntry,
      history,
      recordHistory,
      updateHistoryProgress,
      removeHistoryItem,
      clearHistory,
      announcements,
      dismissAnnouncement,
      ambientArtwork,
      anilistUser,
      anilistToken,
      connectAniListToken,
      disconnectAniList,
      settingsOpen,
      settingsTab,
      openSettings,
      closeSettings,
      authOpen,
      authTab,
      openAuth,
      closeAuth,
      whatsNewOpen,
      listEditorAnime,
      openListEditor,
      closeListEditor,
      trailerAnime,
      mobileSearchOpen,
      lightsOff,
      toastNotice,
      showToast,
    ]
  );

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp() {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used inside AppProvider');
  return ctx;
}
