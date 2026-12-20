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
import { mergeCloudEntries, readCloudLibrary } from '../../../src/api/firebaseLibrary';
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
import {
  deleteAniListWatchlistEntry,
  extractAniListToken,
  fetchAniListViewerProfile,
  fetchAniListWatchlist,
  saveAniListWatchlistEntry,
  syncAniListEpisodeProgress,
  type AniListViewerProfile,
} from '../../../src/api/anilistSync';

const STORAGE_KEYS = {
  settings: 'kaizoku_study_settings_v251',
  watchlist: 'kaizoku_study_watchlist_v1',
  history: 'kaizoku_study_history_v1',
  announcements: 'kaizoku_study_announcements_v1',
  user: 'kaizoku_study_user_v1',
  webAnilistToken: 'kaizoku_web_anilist_token_v1',
  webAnilistUser: 'kaizoku_web_anilist_user_v1',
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

export type { AniListViewerProfile };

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
  anilistSyncing: boolean;
  syncAniListWatchlist: (options?: { silent?: boolean }) => Promise<void>;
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

function restoreSettings(raw: Record<string, any> = {}, base = DEFAULT_SETTINGS): AppSettings {
  const mapped = {
    ...raw,
    autoplay: raw.autoplay ?? raw.autoPlay,
    autoplayNext: raw.autoplayNext ?? raw.autoNext,
    autoSkipIntroOutro: raw.autoSkipIntroOutro ?? raw.autoSkip,
    adultContent: raw.adultContent ?? (typeof raw.hideAdult === 'boolean' ? !raw.hideAdult : undefined),
    preferredProvider: normalizePreferredProvider(raw.preferredProvider || raw.preferredServer),
  } as Partial<AppSettings>;
  const settings = { ...base };
  for (const key of Object.keys(settings) as (keyof AppSettings)[]) {
    if (typeof mapped[key] === typeof settings[key]) Object.assign(settings, { [key]: mapped[key] });
  }
  if (base === DEFAULT_SETTINGS && !raw.pinMigratedV2) settings.pinPlayerOnMobile = false;
  if (base === DEFAULT_SETTINGS && !raw.episodeLayoutMigratedV1) settings.episodeListLayout = 'image';
  return { ...settings, pinMigratedV2: true, episodeLayoutMigratedV1: true };
}

const historyById = (entries: HistoryItem[]): Record<number, HistoryItem> =>
  Object.fromEntries(entries.map(entry => [entry.anime.id, entry]));

function buildAniListUser(al: AniListViewerProfile): DemoUser {
  const cleanName = String(al.name || 'AniList User').trim() || 'AniList User';
  return {
    uid: al.id ? `anilist_${al.id}` : `anilist_${cleanName.toLowerCase()}`,
    username: cleanName,
    provider: 'anilist',
    avatarColor: '#02a9ff',
    avatarUrl: al.avatar?.large || al.avatar?.medium || null,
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
  const [anilistUser, setAnilistUser] = useState<AniListViewerProfile | null>(() =>
    isNativeWebView() ? null : loadJson<AniListViewerProfile | null>(STORAGE_KEYS.webAnilistUser, null)
  );
  const [anilistSyncing, setAnilistSyncing] = useState(false);
  const anilistUserRef = useRef<AniListViewerProfile | null>(anilistUser);
  anilistUserRef.current = anilistUser;
  const settingsRef = useRef<AppSettings>(settings);
  settingsRef.current = settings;
  const watchlistRef = useRef<Record<number, WatchlistEntry>>(watchlist);
  watchlistRef.current = watchlist;
  const syncingAnilistRef = useRef(false);
  const lastSyncedAlIdRef = useRef<number | null>(null);
  const autoSyncedEpsRef = useRef<Set<string>>(new Set());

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

  const [accountUid, setAccountUid] = useState<string | null | undefined>(undefined);
  const [cacheReadFailed, setCacheReadFailed] = useState(false);
  const [restoreAttempt, setRestoreAttempt] = useState(0);
  const [cacheUid, setCacheUid] = useState<string | null | undefined>(undefined);
  const activeUid = useRef<string | null | undefined>(undefined);
  const legacy = useRef({ uid: user?.provider === 'firebase' ? user.uid : null, settings, history, watchlist });
  const historyRef = useRef(history);
  historyRef.current = history;
  const previousList = useRef(watchlist);
  const previousSettings = useRef(settings);
  const historyClearVersion = useRef(0);
  const libraryReady = !isNativeWebView() || (cacheUid !== undefined && accountUid === cacheUid);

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
        const wasConnected = Boolean(anilistUserRef.current);
        anilistUserRef.current = nextAl;
        setAnilistUser(nextAl);
        if (wasConnected && !nextAl) {
          lastSyncedAlIdRef.current = null;
          autoSyncedEpsRef.current.clear();
          setWatchlist((prev) => {
            const next: Record<number, WatchlistEntry> = {};
            for (const [idStr, entry] of Object.entries(prev)) {
              if (!entry.fromAniList) next[Number(idStr)] = entry;
            }
            return next;
          });
        }
      }

      if (hasFirebaseKey) {
        activeUid.current = payload.firebaseUser?.uid ?? null;
        setAccountUid(activeUid.current);
        if (payload.firebaseUser) {
          const fu = payload.firebaseUser;
          setUser({
            uid: fu.uid,
            email: fu.email,
            username: fu.displayName || fu.email?.split('@')[0] || 'Kaizoku User',
            avatarUrl: fu.photoURL || nextAl?.avatar?.large || nextAl?.avatar?.medium || null,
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
            avatarUrl: prev.avatarUrl || nextAl?.avatar?.large || nextAl?.avatar?.medium || null,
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
      applyNativeChromeVars({
        safeTop: payload.safeTop,
        safeBottom: payload.safeBottom,
        miniplayerInset: payload.miniplayerActive ? 68 : 0,
      });
      if (payload.settings && payload.uid === activeUid.current) {
        setSettings(prev => {
          const next = { ...prev, ...payload.settings };
          previousSettings.current = next;
          return next;
        });
      }
      syncNativeAuthState(payload);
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
      completed?: boolean;
    }>('PLAYER_PROGRESS', (p) => {
      if (!p?.anime) return;
      if (!settingsRef.current.pauseHistory && (p.watchedSeconds > 0 || p.completed)) {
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
      }

      const pct =
        p.durationSeconds > 0 ? (p.watchedSeconds / p.durationSeconds) * 100 : 0;
      const reachedThreshold =
        Boolean(p.completed) ||
        (p.durationSeconds > 0 && pct >= settingsRef.current.syncThreshold);
      const syncKey = `${p.anime.id}:${p.episode}`;

      if (
        settingsRef.current.autoSync &&
        reachedThreshold &&
        !autoSyncedEpsRef.current.has(syncKey)
      ) {
        autoSyncedEpsRef.current.add(syncKey);
        const existingEntry = watchlistRef.current[p.anime.id];
        const totalEps =
          p.anime.episodes || p.anime.subCount || existingEntry?.anime?.episodes || null;
        const nextProgress = Math.max(existingEntry?.progress ?? 0, p.episode);
        const nextStatus: WatchlistStatus =
          totalEps && nextProgress >= totalEps && existingEntry?.status !== 'REWATCHING'
            ? 'COMPLETED'
            : !existingEntry || existingEntry.status === 'PLANNING'
              ? 'WATCHING'
              : existingEntry.status;

        if (
          !existingEntry ||
          nextProgress > existingEntry.progress ||
          existingEntry.status === 'PLANNING'
        ) {
          setWatchlist((prev) => {
            const cur = prev[p.anime.id];
            return {
              ...prev,
              [p.anime.id]: {
                anime: cur?.anime || p.anime,
                status: nextStatus,
                progress: nextProgress,
                score: cur?.score ?? 0,
                favorite: cur?.favorite ?? false,
                notes: cur?.notes ?? '',
                fromAniList: cur?.fromAniList ?? Boolean(anilistUserRef.current),
                updatedAt: Date.now(),
              },
            };
          });
        }

        if (anilistUserRef.current) {
          const syncPromise = isNativeWebView()
            ? bridgeCall<{
                synced: boolean;
                status: WatchlistStatus;
                progress: number;
              }>('ANILIST_SYNC_PROGRESS', {
                mediaId: p.anime.id,
                episode: p.episode,
                totalEpisodes: totalEps,
              })
            : (() => {
                const webToken = localStorage.getItem(STORAGE_KEYS.webAnilistToken);
                return webToken
                  ? syncAniListEpisodeProgress(webToken, {
                      mediaId: p.anime.id,
                      episode: p.episode,
                      totalEpisodes: totalEps,
                    })
                  : Promise.resolve(null);
              })();

          void syncPromise
            .then((res) => {
              if (res?.synced) {
                setWatchlist((prev) => {
                  const cur = prev[p.anime.id];
                  if (!cur) return prev;
                  return {
                    ...prev,
                    [p.anime.id]: {
                      ...cur,
                      status: res.status,
                      progress: res.progress,
                      fromAniList: true,
                      updatedAt: Date.now(),
                    },
                  };
                });
                toast.success(`Synced EP ${res.progress} to AniList`);
              }
            })
            .catch(() => {
              autoSyncedEpsRef.current.delete(syncKey);
            });
        }
      }
    });

    postNative('WEB_READY');

    return () => {
      unsubHydrate();
      unsubAuth();
      unsubProgress();
    };
  }, []);

  useEffect(() => {
    if (accountUid === undefined) return;
    let cancelled = false;
    const uid = accountUid;
    const stale = () => cancelled || uid !== activeUid.current;
    setCacheUid(undefined);
    setCacheReadFailed(false);
    async function restore() {
      const cached = await bridgeCall('READ_ACCOUNT_CACHE', { uid, legacyUid: legacy.current.uid })
        .catch(error => {
          if (!stale()) setCacheReadFailed(true);
          throw error;
        });
      if (stale()) return;
      const old = (legacy.current.uid ?? null) === uid ? legacy.current : null;
      const useLegacy = (slice: string) => old && cached.legacySlices?.includes(slice);
      const localSettings = restoreSettings(cached.settings || (useLegacy('settings') && old?.settings) || {});
      let localList: Record<number, WatchlistEntry> = cached.watchlist || {};
      let localHistory: HistoryItem[] = cached.history || [];
      // Older releases could persist a player update only in WebView storage.
      if (old && useLegacy('watchlist')) {
        localList = mergeCloudEntries(localList, localList, Object.values(old.watchlist), e => e.updatedAt);
      }
      if (old && useLegacy('history')) {
        const byId = historyById(localHistory);
        localHistory = Object.values(mergeCloudEntries(byId, byId, old.history, e => e.watchedAt))
          .sort((a, b) => b.watchedAt - a.watchedAt);
      }
      previousSettings.current = localSettings;
      previousList.current = localList;
      settingsRef.current = localSettings;
      watchlistRef.current = localList;
      historyRef.current = localHistory;
      setSettings(localSettings);
      setWatchlist(localList);
      setHistory(localHistory);
      setCacheUid(uid);
      if (!uid) return;
      const clearVersion = historyClearVersion.current;
      const remote = await bridgeCall('READ_FIREBASE_LIBRARY', { uid });
      if (stale()) return;
      if (remote.incomplete) toast.error('Some Firebase data could not be loaded');
      const initialHistory = historyById(localHistory);
      const cloud = readCloudLibrary(remote.list, remote.history, localList, initialHistory);
      const mergedList = mergeCloudEntries(localList, watchlistRef.current,
        Object.values(cloud.watchlist), e => e.updatedAt);
      previousList.current = mergedList;
      setWatchlist(mergedList);
      if (clearVersion === historyClearVersion.current) {
        const merged = mergeCloudEntries(initialHistory, historyById(historyRef.current),
          cloud.history, e => e.watchedAt);
        setHistory(Object.values(merged).sort((a, b) => b.watchedAt - a.watchedAt));
      }
      if (remote.settings) {
        const merged = { ...restoreSettings(remote.settings, localSettings),
          ...Object.fromEntries(Object.entries(settingsRef.current).filter(([key, value]) =>
            value !== localSettings[key as keyof AppSettings])) };
        previousSettings.current = merged;
        setSettings(merged);
      }
    }
    void restore().catch(() => {
      if (stale()) return;
      toast.error('Could not restore account data');
    });
    return () => { cancelled = true; };
  }, [accountUid, restoreAttempt]);

  useEffect(() => {
    if (!isNativeWebView()) {
      try { localStorage.setItem(STORAGE_KEYS.settings, JSON.stringify(settings)); } catch {}
    } else if (libraryReady && activeUid.current === cacheUid) {
      const patch = Object.fromEntries(Object.entries(settings).filter(([k, value]) =>
        previousSettings.current[k as keyof AppSettings] !== value));
      previousSettings.current = settings;
      postNative('SYNC_SETTINGS', { uid: cacheUid, settings, patch, lightsOff });
    }
  }, [settings, lightsOff, cacheUid, libraryReady]);

  useEffect(() => {
    if (!isNativeWebView()) {
      try { localStorage.setItem(STORAGE_KEYS.watchlist, JSON.stringify(watchlist)); } catch {}
    } else if (libraryReady && activeUid.current === cacheUid) {
      const changedIds = Object.keys(watchlist).filter(id =>
        previousList.current[Number(id)] !== watchlist[Number(id)]);
      previousList.current = watchlist;
      postNative('SYNC_WATCHLIST', { uid: cacheUid, watchlist, changedIds });
    }
  }, [watchlist, cacheUid, libraryReady]);

  useEffect(() => {
    if (!isNativeWebView()) {
      try { localStorage.setItem(STORAGE_KEYS.history, JSON.stringify(history)); } catch {}
    } else if (libraryReady && activeUid.current === cacheUid) {
      postNative('SYNC_HISTORY', { uid: cacheUid, history });
    }
  }, [history, cacheUid, libraryReady]);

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

  const syncAniListWatchlist = useCallback(
    async (options?: { silent?: boolean }) => {
      if (!anilistUserRef.current || syncingAnilistRef.current) return;
      const syncUid = activeUid.current;
      const viewerId = anilistUserRef.current.id;
      syncingAnilistRef.current = true;
      setAnilistSyncing(true);
      try {
        let remoteList: Record<number, WatchlistEntry> | null = null;
        if (isNativeWebView()) {
          const res = await bridgeCall<{ watchlist: Record<number, WatchlistEntry> }>(
            'ANILIST_FETCH_LIST'
          );
          remoteList = res?.watchlist || null;
        } else {
          const webToken = localStorage.getItem(STORAGE_KEYS.webAnilistToken);
          if (webToken) {
            remoteList = await fetchAniListWatchlist(webToken, anilistUserRef.current.id);
          }
        }
        if (remoteList && syncUid === activeUid.current && viewerId === anilistUserRef.current?.id) {
          setWatchlist((prev) => {
            const next: Record<number, WatchlistEntry> = {};
            for (const [idStr, entry] of Object.entries(prev)) {
              if (!entry.fromAniList) {
                next[Number(idStr)] = entry;
              }
            }
            for (const [idStr, remoteEntry] of Object.entries(remoteList!)) {
              next[Number(idStr)] = { ...remoteEntry, fromAniList: true };
            }
            return next;
          });
          if (!options?.silent) {
            toast.success(
              `Synced ${Object.keys(remoteList).length} anime from AniList`
            );
          }
        }
      } catch (err: any) {
        if (!options?.silent) {
          toast.error(err?.message || 'Failed to sync AniList watchlist');
        }
      } finally {
        syncingAnilistRef.current = false;
        setAnilistSyncing(false);
      }
    },
    []
  );

  useEffect(() => {
    if (!libraryReady) return;
    const alId = anilistUser?.id ?? null;
    if (!alId) {
      lastSyncedAlIdRef.current = null;
      return;
    }
    if (lastSyncedAlIdRef.current === alId) return;
    lastSyncedAlIdRef.current = alId;
    void syncAniListWatchlist({ silent: true });
  }, [anilistUser?.id, libraryReady, syncAniListWatchlist]);

  const pushAniListEntry = useCallback(
    (payload: {
      mediaId: number;
      status: WatchlistStatus;
      progress?: number;
      score?: number;
      notes?: string;
      favorite?: boolean;
    }) => {
      if (!anilistUserRef.current) return;
      if (isNativeWebView()) {
        void bridgeCall('ANILIST_SAVE_LIST_ENTRY', payload).catch((err: any) => {
          toast.error(err?.message || 'Failed to sync list entry to AniList');
        });
      } else {
        const webToken = localStorage.getItem(STORAGE_KEYS.webAnilistToken);
        if (webToken) {
          void saveAniListWatchlistEntry(webToken, payload).catch((err: any) => {
            toast.error(err?.message || 'Failed to sync list entry to AniList');
          });
        }
      }
    },
    []
  );

  const setWatchlistStatus = useCallback(
    (anime: AniListAnime, status: WatchlistStatus) => {
      const existing = watchlistRef.current[anime.id];
      const hasAl = Boolean(anilistUserRef.current);
      setWatchlist((prev) => {
        const cur = prev[anime.id];
        return {
          ...prev,
          [anime.id]: {
            anime,
            status,
            progress: cur?.progress ?? 0,
            score: cur?.score ?? 0,
            favorite: cur?.favorite ?? false,
            notes: cur?.notes ?? '',
            fromAniList: cur?.fromAniList ?? hasAl,
            updatedAt: Date.now(),
          },
        };
      });
      if (hasAl) {
        pushAniListEntry({
          mediaId: anime.id,
          status,
          ...(existing
            ? {
                progress: existing.progress,
                score: existing.score,
                notes: existing.notes,
              }
            : {}),
        });
      }
      const label = status.charAt(0) + status.slice(1).toLowerCase();
      toast.success(hasAl ? `Saved to AniList · ${label}` : `Added to ${label}`);
    },
    [pushAniListEntry]
  );

  const updateWatchlistEntry = useCallback(
    (
      anime: AniListAnime,
      patch: Partial<Omit<WatchlistEntry, 'anime' | 'updatedAt'>>
    ) => {
      const existing = watchlistRef.current[anime.id];
      const hasAl = Boolean(anilistUserRef.current);
      const merged = {
        status: patch.status ?? existing?.status ?? 'WATCHING',
        progress: patch.progress ?? existing?.progress ?? 0,
        score: patch.score ?? existing?.score ?? 0,
        favorite: patch.favorite ?? existing?.favorite ?? false,
        notes: patch.notes ?? existing?.notes ?? '',
      };
      setWatchlist((prev) => {
        const cur = prev[anime.id];
        return {
          ...prev,
          [anime.id]: {
            anime,
            status: cur?.status ?? 'WATCHING',
            progress: cur?.progress ?? 0,
            score: cur?.score ?? 0,
            favorite: cur?.favorite ?? false,
            notes: cur?.notes ?? '',
            ...patch,
            fromAniList: cur?.fromAniList ?? hasAl,
            updatedAt: Date.now(),
          },
        };
      });
      if (hasAl) {
        pushAniListEntry({
          mediaId: anime.id,
          ...merged,
        });
      }
    },
    [pushAniListEntry]
  );

  const removeWatchlistEntry = useCallback((animeId: number) => {
    setWatchlist((prev) => {
      const next = { ...prev };
      delete next[animeId];
      return next;
    });
    if (isNativeWebView()) {
      postNative('REMOVE_WATCHLIST_ITEM', { uid: activeUid.current, animeId });
    }
    if (anilistUserRef.current) {
      if (isNativeWebView()) {
        void bridgeCall('ANILIST_DELETE_LIST_ENTRY', { mediaId: animeId }).catch((err: any) => {
          toast.error(err?.message || 'Failed to remove entry from AniList');
        });
      } else {
        const webToken = localStorage.getItem(STORAGE_KEYS.webAnilistToken);
        if (webToken) {
          void deleteAniListWatchlistEntry(webToken, animeId).catch((err: any) => {
            toast.error(err?.message || 'Failed to remove entry from AniList');
          });
        }
      }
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
    postNative('REMOVE_HISTORY_ITEM', { uid: activeUid.current, animeId });
    toast('Removed from watch history');
  }, []);

  const clearHistory = useCallback(() => {
    setHistory([]);
    historyClearVersion.current++;
    postNative('CLEAR_HISTORY', { uid: activeUid.current });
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

  const clearAniListSyncedEntries = useCallback(() => {
    lastSyncedAlIdRef.current = null;
    autoSyncedEpsRef.current.clear();
    setWatchlist((prev) => {
      const next: Record<number, WatchlistEntry> = {};
      for (const [idStr, entry] of Object.entries(prev)) {
        if (!entry.fromAniList) next[Number(idStr)] = entry;
      }
      return next;
    });
  }, []);

  const logoutDemo = useCallback(() => {
    setUser(null);
    anilistUserRef.current = null;
    setAnilistUser(null);
    clearAniListSyncedEntries();
    if (isNativeWebView()) {
      postNative('AUTH_SIGN_OUT');
    } else {
      localStorage.removeItem(STORAGE_KEYS.webAnilistToken);
      localStorage.removeItem(STORAGE_KEYS.webAnilistUser);
    }
    toast('Signed out');
  }, [clearAniListSyncedEntries]);

  const openEditProfile = useCallback(() => {
    if (isNativeWebView()) {
      postNative('OPEN_EDIT_PROFILE');
    }
  }, []);

  const connectAniListToken = useCallback(async (rawToken: string) => {
    const cleanToken = extractAniListToken(rawToken);
    if (!cleanToken) throw new Error('Missing AniList token');
    let viewer: AniListViewerProfile | null = null;
    if (isNativeWebView()) {
      const res = await bridgeCall<{ anilistUser: AniListViewerProfile }>('ANILIST_CONNECT', {
        token: cleanToken,
      });
      viewer = res?.anilistUser || null;
    } else {
      viewer = await fetchAniListViewerProfile(cleanToken);
      localStorage.setItem(STORAGE_KEYS.webAnilistToken, cleanToken);
      localStorage.setItem(STORAGE_KEYS.webAnilistUser, JSON.stringify(viewer));
    }
    if (viewer) {
      anilistUserRef.current = viewer;
      setAnilistUser(viewer);
      setUser((prev) =>
        prev?.provider === 'firebase' ? prev : buildAniListUser(viewer!)
      );
      toast.success(`Connected AniList as ${viewer.name}`);
    }
  }, []);

  const disconnectAniList = useCallback(async () => {
    if (isNativeWebView()) {
      await bridgeCall('ANILIST_DISCONNECT');
    } else {
      localStorage.removeItem(STORAGE_KEYS.webAnilistToken);
      localStorage.removeItem(STORAGE_KEYS.webAnilistUser);
    }
    anilistUserRef.current = null;
    setAnilistUser(null);
    clearAniListSyncedEntries();
    setUser((prev) => (prev?.provider === 'anilist' ? null : prev));
    toast('Disconnected AniList');
  }, [clearAniListSyncedEntries]);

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
      anilistSyncing,
      syncAniListWatchlist,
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
      anilistSyncing,
      syncAniListWatchlist,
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

  if (!libraryReady) return (
    <div role="status" className="p-4 text-sm">
      {cacheReadFailed ? (
        <button onClick={() => setRestoreAttempt(attempt => attempt + 1)}>Retry loading library</button>
      ) : 'Loading library?'}
    </div>
  );
  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp() {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used inside AppProvider');
  return ctx;
}
