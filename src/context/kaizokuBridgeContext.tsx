import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useColorScheme } from 'react-native';
import { useSharedValue, type SharedValue } from 'react-native-reanimated';
import type { WebView } from 'react-native-webview';
import { accountStorageKey } from '../api/firebaseLibrary';
import { saveSettingsToCloud } from '../api/firestore';
import { resolvekaizokuPalette, type kaizokuPalette } from '../theme/kaizokuTheme';
import type { AniListAnime, AppSettings } from '../types/anime';
import { useAuth } from './AuthContext';

export const BRIDGE_STORAGE_KEYS = {
  settings: '@kaizoku_kaizoku_settings_v1',
  watchlist: '@kaizoku_kaizoku_watchlist_v1',
  history: '@kaizoku_kaizoku_history_v1',
  anilistToken: '@anilist_token',
  anilistUser: '@anilist_user',
} as const;

export const DEFAULT_BRIDGE_SETTINGS: AppSettings = {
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

export interface PlayerLayoutSlot {
  visible: boolean;
  top: number;
  left: number;
  width: number;
  height: number;
  borderRadius: number;
  pinned: boolean;
  lightsOff: boolean;
  obscured: boolean;
  accentColor?: string;
}

export interface PlayerSession {
  isActive: boolean;
  isMinimized: boolean;
  anime: AniListAnime | null;
  episodeNumber: number;
  totalEpisodes: number;
  episodeNumbers?: number[];
  audio: 'sub' | 'dub';
  preferredServer: string;
  episodeTitle?: string;
  episodeImage?: string | null;
  animeLogoUrl?: string | null;
}

export interface RouteSyncState {
  pathname: string;
  isHome: boolean;
  isWatch: boolean;
}

export interface BridgeAniListUser {
  id?: number;
  name?: string;
  bannerImage?: string | null;
  about?: string | null;
  siteUrl?: string | null;
  avatar?: { large?: string; medium?: string };
  statistics?: {
    anime?: {
      count?: number;
      episodesWatched?: number;
      minutesWatched?: number;
      meanScore?: number;
    } | null;
  } | null;
}

interface kaizokuBridgeContextValue {
  webViewRef: React.MutableRefObject<WebView | null>;
  emitToWeb: (type: string, payload?: unknown) => void;
  settings: AppSettings;
  setSettings: React.Dispatch<React.SetStateAction<AppSettings>>;
  updateNativeSettings: (patch: Partial<AppSettings>) => void;
  palette: kaizokuPalette;
  lightsOff: boolean;
  setLightsOff: React.Dispatch<React.SetStateAction<boolean>>;
  layoutSlot: PlayerLayoutSlot;
  setLayoutSlot: React.Dispatch<React.SetStateAction<PlayerLayoutSlot>>;
  layoutTopSV: SharedValue<number>;
  scrollYSV: SharedValue<number>;
  routeState: RouteSyncState;
  setRouteState: React.Dispatch<React.SetStateAction<RouteSyncState>>;
  session: PlayerSession;
  openPlayerSession: (opts: {
    episodeNumbers?: number[];
    anime: AniListAnime;
    episode: number;
    totalEpisodes?: number;
    audio?: 'sub' | 'dub';
    preferredServer?: string;
    episodeTitle?: string;
    episodeImage?: string | null;
    animeLogoUrl?: string | null;
  }) => void;
  updateSessionMeta: (meta: {
    episodeNumbers?: number[];
    episodeTitle?: string;
    episodeImage?: string | null;
    animeLogoUrl?: string | null;
    totalEpisodes?: number;
  }) => void;
  minimizePlayer: () => void;
  maximizePlayer: () => void;
  closePlayer: () => void;
  updateSessionEpisode: (ep: number, total?: number) => void;
  updateSessionAudio: (audio: 'sub' | 'dub') => void;
  requestedServer: { name: string; nonce: number } | null;
  requestServerSwitch: (name: string) => void;
  editProfileOpen: boolean;
  setEditProfileOpen: (open: boolean) => void;
  anilistUser: BridgeAniListUser | null;
  setAnilistUser: React.Dispatch<React.SetStateAction<BridgeAniListUser | null>>;
  isInPip: boolean;
  setIsInPip: (inPip: boolean) => void;
  accountMenuOpen: boolean;
  setAccountMenuOpen: React.Dispatch<React.SetStateAction<boolean>>;
  accountMenuView: 'menu' | 'settings' | 'detail';
  setAccountMenuView: React.Dispatch<React.SetStateAction<'menu' | 'settings' | 'detail'>>;
  openAccountMenu: () => void;
  closeAccountMenu: () => void;
  toggleAccountMenu: () => void;
  signOutAll: (options?: { notifyWeb?: boolean }) => Promise<void>;
}

const kaizokuBridgeContext = createContext<kaizokuBridgeContextValue | null>(null);

export function KaizokuBridgeProvider({ children }: { children: React.ReactNode }) {
  const systemScheme = useColorScheme();
  const webViewRef = useRef<WebView | null>(null);
  const { user: authUser, signOut: firebaseSignOut } = useAuth() as {
    user: { uid?: string } | null;
    signOut: () => Promise<void>;
  };

  const [settings, setSettings] = useState<AppSettings>(DEFAULT_BRIDGE_SETTINGS);
  const settingsRef = useRef<AppSettings>(settings);
  settingsRef.current = settings;
  const [lightsOff, setLightsOff] = useState(false);
  const [editProfileOpen, setEditProfileOpen] = useState(false);
  const [anilistUser, setAnilistUser] = useState<BridgeAniListUser | null>(null);
  const [isInPip, setIsInPip] = useState(false);
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const [accountMenuView, setAccountMenuView] = useState<'menu' | 'settings' | 'detail'>('menu');
  const [requestedServer, setRequestedServer] = useState<{
    name: string;
    nonce: number;
  } | null>(null);

  const [layoutSlot, setLayoutSlot] = useState<PlayerLayoutSlot>({
    visible: false,
    top: 88,
    left: 0,
    width: 360,
    height: 202,
    borderRadius: 0,
    pinned: false,
    lightsOff: false,
    obscured: false,
  });
  const layoutTopSV = useSharedValue(88);
  const scrollYSV = useSharedValue(0);

  const [routeState, setRouteState] = useState<RouteSyncState>({
    pathname: '/',
    isHome: true,
    isWatch: false,
  });

  const [session, setSession] = useState<PlayerSession>({
    isActive: false,
    isMinimized: false,
    anime: null,
    episodeNumber: 1,
    totalEpisodes: 12,
    audio: 'sub',
    preferredServer: 'Kaizoku 1',
  });

  const palette = resolvekaizokuPalette(settings.theme, systemScheme);

  const emitToWeb = useCallback((type: string, payload?: unknown) => {
    const msg = JSON.stringify({ type, payload });
    webViewRef.current?.injectJavaScript(
      `window.__kaizokuReceiveNative && window.__kaizokuReceiveNative(${JSON.stringify(
        msg
      )}); true;`
    );
  }, []);

  // Hydrate persisted AniList viewer eagerly so RN menus & headers match WebView from first render
  useEffect(() => {
    let active = true;
    AsyncStorage.getItem(BRIDGE_STORAGE_KEYS.anilistUser)
      .then((raw) => {
        if (!active || !raw) return;
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') {
          setAnilistUser(parsed);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const openAccountMenu = useCallback(() => {
    setAccountMenuView('menu');
    setAccountMenuOpen(true);
  }, []);

  const closeAccountMenu = useCallback(() => {
    setAccountMenuOpen(false);
    setAccountMenuView('menu');
  }, []);

  const toggleAccountMenu = useCallback(() => {
    setAccountMenuView('menu');
    setAccountMenuOpen((prev) => !prev);
  }, []);

  useEffect(() => {
    setAccountMenuOpen(false);
    setAccountMenuView('menu');
  }, [routeState.pathname, isInPip]);

  const signOutAll = useCallback(
    async (options?: { notifyWeb?: boolean }) => {
      try {
        if (authUser) {
          await firebaseSignOut();
        }
      } catch {
        // Ignore Firebase sign-out errors
      }
      await Promise.all([
        AsyncStorage.removeItem(BRIDGE_STORAGE_KEYS.anilistToken).catch(() => {}),
        AsyncStorage.removeItem(BRIDGE_STORAGE_KEYS.anilistUser).catch(() => {}),
      ]);
      setAnilistUser(null);
      if (options?.notifyWeb !== false) {
        emitToWeb('AUTH_STATE', { firebaseUser: null, anilistUser: null });
      }
    },
    [authUser, firebaseSignOut, emitToWeb]
  );

  const updateNativeSettings = useCallback(
    (patch: Partial<AppSettings>) => {
      const next = { ...settingsRef.current, ...patch };
      settingsRef.current = next;
      setSettings(next);
      void AsyncStorage.setItem(accountStorageKey(BRIDGE_STORAGE_KEYS.settings, authUser?.uid || null), JSON.stringify(next)).catch(
        () => {}
      );
      if (authUser?.uid) {
        void saveSettingsToCloud(authUser.uid, patch);
      }
      emitToWeb('NATIVE_HYDRATE', { uid: authUser?.uid || null, settings: patch });
    },
    [emitToWeb, authUser?.uid]
  );

  const openPlayerSession = useCallback(
    (opts: {
      episodeNumbers?: number[];
      anime: AniListAnime;
      episode: number;
      totalEpisodes?: number;
      audio?: 'sub' | 'dub';
      preferredServer?: string;
      episodeTitle?: string;
      episodeImage?: string | null;
      animeLogoUrl?: string | null;
    }) => {
      scrollYSV.value = 0;
      setSession({
        isActive: true,
        isMinimized: false,
        anime: opts.anime,
        episodeNumber: Math.max(1, opts.episode || 1),
        totalEpisodes: Math.max(1, opts.totalEpisodes || opts.episode || 1),
        episodeNumbers: opts.episodeNumbers,
        audio: opts.audio || settings.defaultAudio || 'sub',
        preferredServer: opts.preferredServer || settings.preferredProvider || 'Kaizoku 1',
        episodeTitle: opts.episodeTitle,
        episodeImage: opts.episodeImage,
        animeLogoUrl: opts.animeLogoUrl ?? null,
      });
    },
    [scrollYSV, settings.defaultAudio, settings.preferredProvider]
  );

  const updateSessionMeta = useCallback(
    (meta: {
      episodeNumbers?: number[];
      episodeTitle?: string;
      episodeImage?: string | null;
      animeLogoUrl?: string | null;
      totalEpisodes?: number;
    }) => {
      setSession((prev) => ({
        ...prev,
        ...(meta.episodeTitle !== undefined ? { episodeTitle: meta.episodeTitle } : {}),
        ...(meta.episodeNumbers ? { episodeNumbers: meta.episodeNumbers } : {}),
        ...(meta.episodeImage !== undefined ? { episodeImage: meta.episodeImage } : {}),
        ...(meta.animeLogoUrl !== undefined ? { animeLogoUrl: meta.animeLogoUrl } : {}),
        ...(meta.totalEpisodes ? { totalEpisodes: Math.max(1, meta.totalEpisodes) } : {}),
      }));
    },
    []
  );

  const minimizePlayer = useCallback(() => {
    setSession((prev) => ({ ...prev, isMinimized: true }));
  }, []);

  const maximizePlayer = useCallback(() => {
    setSession((prev) => {
      if (prev.anime) {
        const slug = (prev.anime.title?.romaji || prev.anime.title?.english || 'anime')
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/(^-|-$)/g, '');
        emitToWeb('PLAYER_OPEN_WATCH', {
          animeId: prev.anime.id,
          slug: slug || 'anime',
          episode: prev.episodeNumber,
          audio: prev.audio,
        });
      }
      return { ...prev, isMinimized: false };
    });
  }, [emitToWeb]);

  const closePlayer = useCallback(() => {
    setSession({
      isActive: false,
      isMinimized: false,
      anime: null,
      episodeNumber: 1,
      totalEpisodes: 12,
      audio: 'sub',
      preferredServer: 'Kaizoku 1',
    });
    emitToWeb('SAFE_AREA', { miniplayerInset: 0 });
  }, [emitToWeb]);

  const updateSessionEpisode = useCallback((ep: number, total?: number) => {
    setSession((prev) => ({
      ...prev,
      episodeNumber: Math.max(1, ep),
      totalEpisodes: total ? Math.max(1, total) : prev.totalEpisodes,
    }));
  }, []);

  const updateSessionAudio = useCallback((audio: 'sub' | 'dub') => {
    setSession((prev) => ({ ...prev, audio }));
  }, []);

  const requestServerSwitch = useCallback((name: string) => {
    setRequestedServer({ name, nonce: Date.now() });
  }, []);

  return (
    <kaizokuBridgeContext.Provider
      value={{
        webViewRef,
        emitToWeb,
        settings,
        setSettings,
        updateNativeSettings,
        palette,
        lightsOff,
        setLightsOff,
        layoutSlot,
        setLayoutSlot,
        layoutTopSV,
        scrollYSV,
        routeState,
        setRouteState,
        session,
        openPlayerSession,
        updateSessionMeta,
        minimizePlayer,
        maximizePlayer,
        closePlayer,
        updateSessionEpisode,
        updateSessionAudio,
        requestedServer,
        requestServerSwitch,
        editProfileOpen,
        setEditProfileOpen,
        anilistUser,
        setAnilistUser,
        isInPip,
        setIsInPip,
        accountMenuOpen,
        setAccountMenuOpen,
        accountMenuView,
        setAccountMenuView,
        openAccountMenu,
        closeAccountMenu,
        toggleAccountMenu,
        signOutAll,
      }}
    >
      {children}
    </kaizokuBridgeContext.Provider>
  );
}

export function usekaizokuBridge() {
  const ctx = useContext(kaizokuBridgeContext);
  if (!ctx) throw new Error('usekaizokuBridge must be used inside KaizokuBridgeProvider');
  return ctx;
}

export const kaizokuBridgeProvider = KaizokuBridgeProvider;
