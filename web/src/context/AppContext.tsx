import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { toast } from 'sonner';
import {
  applyNativeChromeVars,
  bridgeCall,
  isNativeWebView,
  onNativeEvent,
  postNative,
} from '../lib/nativeBridge';
import type {
  AniListAnime,
  AppSettings,
  HistoryItem,
  WatchlistEntry,
  WatchlistStatus,
} from '../types/anime';

const STORAGE_KEYS = {
  settings: 'kaizoku_study_settings_v251',
  watchlist: 'kaizoku_study_watchlist_v1',
  history: 'kaizoku_study_history_v1',
  announcements: 'kaizoku_study_announcements_v1',
  user: 'kaizoku_study_user_v1',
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
  pinPlayerOnMobile: false,
  autoplay: true,
  autoplayNext: true,
  autoSkipIntroOutro: false,
  episodeListLayout: 'image',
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
  pinMigratedV2: true,
  episodeLayoutMigratedV1: true,
};

export interface DemoUser {
  username: string;
  provider: 'local' | 'firebase' | 'anilist';
  avatarColor: string;
  avatarUrl?: string | null;
  email?: string | null;
  uid?: string | null;
}

export interface AniListViewerProfile {
  id: number;
  name: string;
  avatar?: { large?: string; medium?: string };
}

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

interface AnnouncementsState {
  community: boolean;
  domains: boolean;
}

export interface AmbientSelection {
  src: string;
  color?: string | null;
  home?: boolean;
}

interface AppContextValue {
  settings: AppSettings;
  updateSettings: (
    patch: Partial<AppSettings>,
    options?: { viewTransition?: boolean }
  ) => void;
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
    audio?: 'sub' | 'dub'
  ) => void;
  removeHistoryItem: (animeId: number) => void;
  clearHistory: () => void;
  announcements: AnnouncementsState;
  dismissAnnouncement: (key: keyof AnnouncementsState) => void;
  ambientArtwork: AmbientSelection | null;
  setAmbientArtwork: (selection: AmbientSelection | null) => void;
  user: DemoUser | null;
  anilistUser: AniListViewerProfile | null;
  loginDemo: (username: string, provider?: 'local' | 'anilist') => void;
  logoutDemo: () => void;
  signInFirebase: (email: string, password: string) => Promise<void>;
  signUpFirebase: (email: string, password: string, displayName: string) => Promise<void>;
  openEditProfile: () => void;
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
  theaterMode: boolean;
  setTheaterMode: (v: boolean) => void;
  lightsOff: boolean;
  setLightsOff: (v: boolean) => void;
}

const AppContext = createContext<AppContextValue | null>(null);

function loadJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function normalizePreferredProvider(rawPref?: string | null): string | undefined {
  if (!rawPref) return undefined;
  const lower = rawPref.toLowerCase().trim();
  if (lower === 'megaplay' || lower === 'hd-2' || lower === 'vidstream' || lower === 'kiwi stream') {
    return 'Kaizoku 1';
  }
  if (lower === 'strm.cx (embed)' || lower === 'strm.cx') {
    return 'Kaizoku 2';
  }
  if (lower === 'kaizoku 3' || lower === 'kaizoku3' || lower === 'netanime') {
    return 'Kaizoku 3';
  }
  if (lower === 'hard sub' || lower === 'hardsub' || lower === 'hsub') {
    return 'Hard Sub';
  }
  return rawPref;
}

function buildAniListUser(al: AniListViewerProfile): DemoUser {
  const cleanName = String(al.name || 'AniList User').trim() || 'AniList User';
  return {
    uid: al.id ? `anilist_${al.id}` : `anilist_${cleanName.toLowerCase()}`,
    username: cleanName,
    provider: 'anilist',
    avatarColor: '#02a9ff',
    avatarUrl: al.avatar?.medium || null,
  };
}

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [settings, setSettings] = useState<AppSettings>(() => {
    const saved = loadJson<Partial<AppSettings>>(STORAGE_KEYS.settings, {});
    const migratedPref = normalizePreferredProvider(saved.preferredProvider);
    const merged: AppSettings = {
      ...DEFAULT_SETTINGS,
      ...saved,
      ...(migratedPref ? { preferredProvider: migratedPref } : {}),
    };
    if (!saved.pinMigratedV2) {
      merged.pinPlayerOnMobile = false;
      merged.pinMigratedV2 = true;
    }
    return merged;
  });

  const [watchlist, setWatchlist] = useState<Record<number, WatchlistEntry>>(() =>
    loadJson<Record<number, WatchlistEntry>>(STORAGE_KEYS.watchlist, {})
  );

  const [history, setHistory] = useState<HistoryItem[]>(() =>
    loadJson<HistoryItem[]>(STORAGE_KEYS.history, [])
  );

  const [announcements, setAnnouncements] = useState<AnnouncementsState>(() =>
    loadJson<AnnouncementsState>(STORAGE_KEYS.announcements, {
      community: false,
      domains: false,
    })
  );

  const [user, setUser] = useState<DemoUser | null>(() =>
    loadJson<DemoUser | null>(STORAGE_KEYS.user, null)
  );
  const [anilistUser, setAnilistUser] = useState<AniListViewerProfile | null>(null);
  const anilistUserRef = useRef<AniListViewerProfile | null>(null);
  anilistUserRef.current = anilistUser;

  const [ambientArtwork, setAmbientArtwork] = useState<AmbientSelection | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState<SettingsTab>('appearance');
  const [authOpen, setAuthOpen] = useState(false);
  const [authTab, setAuthTab] = useState<'signin' | 'register'>('signin');
  const [whatsNewOpen, setWhatsNewOpen] = useState(false);
  const [listEditorAnime, setListEditorAnime] = useState<AniListAnime | null>(null);
  const [trailerAnime, setTrailerAnime] = useState<AniListAnime | null>(null);
  const [mobileSearchOpen, setMobileSearchOpen] = useState(false);
  const [theaterMode, setTheaterMode] = useState(false);
  const [lightsOff, setLightsOff] = useState(false);

  const suppressingNativeEchoRef = useRef(false);

  // Hydrate initial native storage, auth & safe area on mount
  useEffect(() => {
    const syncNativeAuthState = (payload: any) => {
      if (!payload || typeof payload !== 'object') return;
      const hasFirebaseKey = 'firebaseUser' in payload;
      const hasAnilistKey = 'anilistUser' in payload;
      if (!hasFirebaseKey && !hasAnilistKey) return;

      const nextAl: AniListViewerProfile | null = hasAnilistKey
        ? payload.anilistUser || null
        : anilistUserRef.current;

      if (hasAnilistKey) {
        anilistUserRef.current = nextAl;
        setAnilistUser(nextAl);
      }

      if (hasFirebaseKey) {
        if (payload.firebaseUser) {
          const fu = payload.firebaseUser;
          setUser({
            uid: fu.uid,
            email: fu.email,
            username: fu.displayName || fu.email?.split('@')[0] || 'Kaizoku User',
            avatarUrl: fu.photoURL || nextAl?.avatar?.medium || null,
            provider: 'firebase',
            avatarColor: '#4ade80',
          });
        } else if (nextAl) {
          setUser(buildAniListUser(nextAl));
        } else {
          setUser((prev) =>
            isNativeWebView() || prev?.provider === 'firebase' ? null : prev
          );
        }
        return;
      }

      setUser((prev) => {
        if (prev?.provider === 'firebase') {
          return {
            ...prev,
            avatarUrl: prev.avatarUrl || nextAl?.avatar?.medium || null,
          };
        }
        if (nextAl) {
          return buildAniListUser(nextAl);
        }
        return prev?.provider === 'anilist' ? null : prev;
      });
    };

    const unsubHydrate = onNativeEvent<any>('NATIVE_HYDRATE', (payload) => {
      if (!payload) return;
      suppressingNativeEchoRef.current = true;
      try {
        applyNativeChromeVars({
          safeTop: payload.safeTop,
          safeBottom: payload.safeBottom,
          miniplayerInset: payload.miniplayerActive ? 68 : 0,
        });
        if (payload.settings) {
          setSettings((prev) => {
            const incoming = payload.settings as Partial<AppSettings>;
            const next: AppSettings = { ...prev, ...incoming };
            const mapped = normalizePreferredProvider(next.preferredProvider);
            if (mapped) next.preferredProvider = mapped;
            if (!incoming.pinMigratedV2 && !prev.pinMigratedV2) {
              next.pinPlayerOnMobile = false;
              next.pinMigratedV2 = true;
            }
            if (!incoming.episodeLayoutMigratedV1 && !prev.episodeLayoutMigratedV1) {
              next.episodeListLayout = 'image';
              next.episodeLayoutMigratedV1 = true;
            }
            return next;
          });
        }
        if (payload.watchlist && Object.keys(payload.watchlist).length > 0) {
          setWatchlist(payload.watchlist);
        }
        if (Array.isArray(payload.history) && payload.history.length > 0) {
          setHistory(payload.history);
        }
        syncNativeAuthState(payload);
      } finally {
        window.setTimeout(() => {
          suppressingNativeEchoRef.current = false;
        }, 50);
      }
    });

    const unsubAuth = onNativeEvent<any>('AUTH_STATE', (payload) => {
      syncNativeAuthState(payload);
    });

    const unsubProgress = onNativeEvent<{
      anime: AniListAnime;
      episode: number;
      watchedSeconds: number;
      durationSeconds: number;
      audio: 'sub' | 'dub';
    }>('PLAYER_PROGRESS', (p) => {
      if (!p?.anime) return;
      suppressingNativeEchoRef.current = true;
      setHistory((prev) => {
        const filtered = prev.filter((item) => item.anime.id !== p.anime.id);
        const totalEpisodes =
          p.anime.episodes || p.anime.subCount || Math.max(p.episode, 12);
        const entry: HistoryItem = {
          anime: p.anime,
          episode: p.episode,
          totalEpisodes,
          watchedSeconds: p.watchedSeconds,
          durationSeconds: p.durationSeconds,
          audio: p.audio,
          watchedAt: Date.now(),
        };
        return [entry, ...filtered].slice(0, 40);
      });
      window.setTimeout(() => {
        suppressingNativeEchoRef.current = false;
      }, 40);
    });

    postNative('WEB_READY');

    return () => {
      unsubHydrate();
      unsubAuth();
      unsubProgress();
    };
  }, []);

  // Persist state slices to localStorage & native storage
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.settings, JSON.stringify(settings));
    } catch {
      // Ignore storage quota errors
    }
    if (!suppressingNativeEchoRef.current) {
      postNative('SYNC_SETTINGS', { settings, lightsOff });
    }
  }, [settings, lightsOff]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.watchlist, JSON.stringify(watchlist));
    } catch {
      // Ignore
    }
    if (!suppressingNativeEchoRef.current) {
      postNative('SYNC_WATCHLIST', { watchlist });
    }
  }, [watchlist]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.history, JSON.stringify(history));
    } catch {
      // Ignore
    }
    if (!suppressingNativeEchoRef.current) {
      postNative('SYNC_HISTORY', { history });
    }
  }, [history]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.announcements, JSON.stringify(announcements));
    } catch {
      // Ignore
    }
  }, [announcements]);

  useEffect(() => {
    try {
      if (user) {
        localStorage.setItem(STORAGE_KEYS.user, JSON.stringify(user));
      } else {
        localStorage.removeItem(STORAGE_KEYS.user);
      }
    } catch {
      // Ignore
    }
  }, [user]);

  // Apply root DOM classes and CSS variables matching kaizoku.cx
  useEffect(() => {
    const html = document.documentElement;
    const applyTheme = () => {
      const resolved =
        settings.theme === 'system'
          ? window.matchMedia('(prefers-color-scheme: dark)').matches
            ? 'black'
            : 'light'
          : settings.theme;

      html.classList.remove('dark', 'theme-black');
      if (resolved === 'black') {
        html.classList.add('dark', 'theme-black');
      } else if (resolved === 'dark') {
        html.classList.add('dark');
      }
    };

    applyTheme();

    if (settings.theme === 'system') {
      const mql = window.matchMedia('(prefers-color-scheme: dark)');
      mql.addEventListener('change', applyTheme);
      return () => mql.removeEventListener('change', applyTheme);
    }
  }, [settings.theme]);

  useEffect(() => {
    const html = document.documentElement;
    if (settings.fullGlass) {
      html.setAttribute('data-full-glass', 'true');
    } else {
      html.removeAttribute('data-full-glass');
    }
  }, [settings.fullGlass]);

  useEffect(() => {
    document.documentElement.setAttribute('data-desktop-navigation', settings.navPosition);
  }, [settings.navPosition]);

  useEffect(() => {
    const html = document.documentElement;
    if (theaterMode) {
      html.setAttribute('data-theater', 'true');
    } else {
      html.removeAttribute('data-theater');
    }
  }, [theaterMode]);

  useEffect(() => {
    const html = document.documentElement;
    if (mobileSearchOpen) {
      html.classList.add('mobile-search-open');
    } else {
      html.classList.remove('mobile-search-open');
    }
  }, [mobileSearchOpen]);

  useEffect(() => {
    const count =
      (announcements.community ? 1 : 0) + (announcements.domains ? 1 : 0);
    const bannerHeight = count === 2 ? '106px' : count === 1 ? '52px' : '0px';
    document.documentElement.style.setProperty('--banner-height', bannerHeight);
  }, [announcements]);

  const updateSettings = useCallback(
    (
      patch: Partial<AppSettings>,
      options?: { viewTransition?: boolean }
    ) => {
      const apply = () => setSettings((prev) => ({ ...prev, ...patch }));
      const doc = document as Document & {
        startViewTransition?: (cb: () => void) => { finished: Promise<void> };
      };
      if (
        options?.viewTransition &&
        typeof doc.startViewTransition === 'function' &&
        !window.matchMedia('(prefers-reduced-motion: reduce)').matches
      ) {
        doc.startViewTransition(apply);
      } else {
        apply();
      }
    },
    []
  );

  const resetSettings = useCallback(() => {
    setSettings(DEFAULT_SETTINGS);
    toast.success('Settings restored to defaults');
  }, []);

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
      const label = status.charAt(0) + status.slice(1).toLowerCase();
      toast.success(`Added to ${label}`);
    },
    []
  );

  const updateWatchlistEntry = useCallback(
    (
      anime: AniListAnime,
      patch: Partial<Omit<WatchlistEntry, 'anime' | 'updatedAt'>>
    ) => {
      setWatchlist((prev) => {
        const existing = prev[anime.id];
        return {
          ...prev,
          [anime.id]: {
            anime,
            status: existing?.status ?? 'WATCHING',
            progress: existing?.progress ?? 0,
            score: existing?.score ?? 0,
            favorite: existing?.favorite ?? false,
            notes: existing?.notes ?? '',
            ...patch,
            updatedAt: Date.now(),
          },
        };
      });
    },
    []
  );

  const removeWatchlistEntry = useCallback((animeId: number) => {
    setWatchlist((prev) => {
      const next = { ...prev };
      delete next[animeId];
      return next;
    });
    if (isNativeWebView()) {
      postNative('REMOVE_WATCHLIST_ITEM', { animeId });
    }
    toast.success('Removed from list');
  }, []);

  const recordHistory = useCallback(
    (
      anime: AniListAnime,
      episode: number,
      watchedSeconds = 0,
      durationSeconds = 1440,
      audio?: 'sub' | 'dub'
    ) => {
      if (settings.pauseHistory) return;
      const totalEpisodes =
        anime.episodes || anime.subCount || Math.max(episode, 12);
      setHistory((prev) => {
        const filtered = prev.filter((item) => item.anime.id !== anime.id);
        const entry: HistoryItem = {
          anime,
          episode,
          totalEpisodes,
          watchedSeconds,
          durationSeconds,
          audio: audio || settings.defaultAudio,
          watchedAt: Date.now(),
        };
        return [entry, ...filtered].slice(0, 40);
      });
    },
    [settings.pauseHistory, settings.defaultAudio]
  );

  const removeHistoryItem = useCallback((animeId: number) => {
    setHistory((prev) => prev.filter((item) => item.anime.id !== animeId));
    postNative('REMOVE_HISTORY_ITEM', { animeId });
    toast('Removed from watch history');
  }, []);

  const clearHistory = useCallback(() => {
    setHistory([]);
    postNative('CLEAR_HISTORY');
    toast.success('Watch history cleared');
  }, []);

  const dismissAnnouncement = useCallback((key: keyof AnnouncementsState) => {
    setAnnouncements((prev) => ({ ...prev, [key]: false }));
  }, []);

  const loginDemo = useCallback(
    (username: string, provider: 'local' | 'anilist' = 'local') => {
      const cleanName = username.trim() || 'KaizokuUser';
      setUser({
        username: cleanName,
        provider,
        avatarColor: provider === 'anilist' ? '#02a9ff' : '#4ade80',
      });
      setAuthOpen(false);
      toast.success(`Signed in as ${cleanName}`);
    },
    []
  );

  const signInFirebase = useCallback(async (email: string, password: string) => {
    if (!isNativeWebView()) {
      loginDemo(email.split('@')[0] || 'User', 'local');
      return;
    }
    const res = await bridgeCall<{ firebaseUser: any }>('AUTH_SIGN_IN', {
      email,
      password,
    });
    if (res?.firebaseUser) {
      const fu = res.firebaseUser;
      setUser({
        uid: fu.uid,
        email: fu.email,
        username: fu.displayName || fu.email?.split('@')[0] || 'Kaizoku User',
        avatarUrl: fu.photoURL || null,
        provider: 'firebase',
        avatarColor: '#4ade80',
      });
      setAuthOpen(false);
      toast.success(`Signed in as ${fu.displayName || fu.email}`);
    }
  }, [loginDemo]);

  const signUpFirebase = useCallback(
    async (email: string, password: string, displayName: string) => {
      if (!isNativeWebView()) {
        loginDemo(displayName || 'User', 'local');
        return;
      }
      const res = await bridgeCall<{ firebaseUser: any }>('AUTH_SIGN_UP', {
        email,
        password,
        displayName,
      });
      if (res?.firebaseUser) {
        const fu = res.firebaseUser;
        setUser({
          uid: fu.uid,
          email: fu.email,
          username: fu.displayName || displayName || 'Kaizoku User',
          avatarUrl: fu.photoURL || null,
          provider: 'firebase',
          avatarColor: '#4ade80',
        });
        setAuthOpen(false);
        toast.success(`Welcome, ${fu.displayName || displayName || 'Explorer'}!`);
      }
    },
    [loginDemo]
  );

  const logoutDemo = useCallback(() => {
    setUser(null);
    anilistUserRef.current = null;
    setAnilistUser(null);
    if (isNativeWebView()) {
      postNative('AUTH_SIGN_OUT');
    }
    toast('Signed out');
  }, []);

  const openEditProfile = useCallback(() => {
    if (isNativeWebView()) {
      postNative('OPEN_EDIT_PROFILE');
    }
  }, []);

  const connectAniListToken = useCallback(async (token: string) => {
    if (!isNativeWebView()) return;
    const res = await bridgeCall<{ anilistUser: AniListViewerProfile }>('ANILIST_CONNECT', {
      token,
    });
    if (res?.anilistUser) {
      anilistUserRef.current = res.anilistUser;
      setAnilistUser(res.anilistUser);
      setUser((prev) =>
        prev?.provider === 'firebase' ? prev : buildAniListUser(res.anilistUser)
      );
      toast.success(`Connected AniList as ${res.anilistUser.name}`);
    }
  }, []);

  const disconnectAniList = useCallback(async () => {
    if (isNativeWebView()) {
      await bridgeCall('ANILIST_DISCONNECT');
    }
    anilistUserRef.current = null;
    setAnilistUser(null);
    setUser((prev) => (prev?.provider === 'anilist' ? null : prev));
    toast('Disconnected AniList');
  }, []);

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
      updateSettings,
      resetSettings,
      watchlist,
      setWatchlistStatus,
      updateWatchlistEntry,
      removeWatchlistEntry,
      history,
      recordHistory,
      removeHistoryItem,
      clearHistory,
      announcements,
      dismissAnnouncement,
      ambientArtwork,
      setAmbientArtwork,
      user,
      anilistUser,
      loginDemo,
      logoutDemo,
      signInFirebase,
      signUpFirebase,
      openEditProfile,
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
      theaterMode,
      setTheaterMode,
      lightsOff,
      setLightsOff,
    }),
    [
      settings,
      updateSettings,
      resetSettings,
      watchlist,
      setWatchlistStatus,
      updateWatchlistEntry,
      removeWatchlistEntry,
      history,
      recordHistory,
      removeHistoryItem,
      clearHistory,
      announcements,
      dismissAnnouncement,
      ambientArtwork,
      user,
      anilistUser,
      loginDemo,
      logoutDemo,
      signInFirebase,
      signUpFirebase,
      openEditProfile,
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
      theaterMode,
      lightsOff,
    ]
  );

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp() {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used inside AppProvider');
  return ctx;
}
