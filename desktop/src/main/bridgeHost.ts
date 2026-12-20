import fs from 'node:fs';
import { BrowserWindow, shell } from 'electron';
import {
  createUserWithEmailAndPassword,
  reload,
  signInAnonymously,
  signInWithEmailAndPassword,
  signOut as firebaseSignOut,
  updateProfile,
} from 'firebase/auth';
import AsyncStorage from '../shims/async-storage';
import { auth } from '../../../src/firebase';
import { accountStorageKey } from '../../../src/api/firebaseLibrary';
import {
  checkEpisodeTracks,
  fetchNetAnimeSkip,
  getEpisodeCatalog,
  getKaizokuWatchData,
  prefetchKaizokuEpisode,
} from '../../../src/api/kaizokuApi';
import { createReactionStore } from '../../../src/api/deviceReaction';
import {
  createCommunityThread,
  fetchAnimeThreads,
  fetchCommunityThreads,
  fetchThreadCommentsPage,
  saveThread,
  saveThreadComment,
  toggleThreadCommentLike,
  toggleThreadLike,
} from '../../../src/api/anilistComments';
import {
  deleteAniListThreadComment,
  deleteAniListWatchlistEntry,
  extractAniListToken,
  fetchAniListViewerProfile,
  fetchAniListWatchlist,
  saveAniListWatchlistEntry,
  syncAniListEpisodeProgress,
} from '../../../src/api/anilistSync';
import {
  clearHistoryFromCloud,
  deleteHistoryItemFromCloud,
  getGlobalNotification,
  getHistoryFromCloud,
  getListFromCloud,
  getReactionState,
  getSettingsFromCloud,
  removeFromListCloud,
  saveHistoryToCloud,
  saveListToCloud,
  saveSettingsToCloud,
  toggleReaction,
} from '../../../src/api/firestore';
import {
  deleteTacComment,
  fetchTacComments,
  fetchTacReplies,
  getCurrentTacUser,
  postTacComment,
  signInTacWithCustomToken,
  signOutTac,
  toggleTacReaction,
} from '../../../src/api/theAnimeCommunity';
import type { VideoSource } from '../../../src/api/scrapers/watch.scraper';
import { resolveStrmcxEmbed } from './strmcxResolver';

export const DESKTOP_STORAGE_KEYS = {
  settings: '@kaizoku_kaizoku_settings_v1',
  watchlist: '@kaizoku_kaizoku_watchlist_v1',
  history: '@kaizoku_kaizoku_history_v1',
  anilistToken: '@anilist_token',
  anilistUser: '@anilist_user',
  notifDismissPrefix: '@kaizoku_notification_dismissed_',
  updateDismissPrefix: '@kaizoku_update_dismissed_',
} as const;

const IMGBB_API_KEY = '37a30efe10d5c15e8893e7ef3cfd3496';
const GITHUB_API_URL = 'https://api.github.com/repos/Yaboku77/kaizoku/releases/latest';

const ACCOUNT_SCOPED_MESSAGES = new Set([
  'READ_ACCOUNT_CACHE',
  'READ_FIREBASE_LIBRARY',
  'SYNC_SETTINGS',
  'SYNC_WATCHLIST',
  'SYNC_HISTORY',
  'REMOVE_WATCHLIST_ITEM',
  'REMOVE_HISTORY_ITEM',
  'CLEAR_HISTORY',
]);

const DEFAULT_SETTINGS: Record<string, any> = {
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
  miniplayer: false,
  ambientMode: false,
  audioBoost: 100,
  defaultQuality: 'Auto',
};

export function sanitizeUser(u: any) {
  if (!u || u.isAnonymous) return null;
  const photoURL =
    u.photoURL ??
    u.reloadUserInfo?.photoUrl ??
    u.providerData?.find((p: any) => p?.photoURL)?.photoURL ??
    null;
  const displayName =
    u.displayName ??
    u.reloadUserInfo?.displayName ??
    u.providerData?.find((p: any) => p?.displayName)?.displayName ??
    null;
  return {
    uid: u.uid,
    email: u.email ?? null,
    displayName: displayName || null,
    photoURL: photoURL || null,
  };
}

function currentAccountUid(): string | null {
  const user = auth.currentUser;
  return user && !user.isAnonymous ? user.uid : null;
}

function buildAniListActorUid(al: any): string | null {
  if (!al || typeof al !== 'object') return null;
  if (al.id) return `anilist_${al.id}`;
  const name = String(al.name || '').trim();
  return name ? `anilist_${name.toLowerCase()}` : null;
}

function isNewerSemver(latest: string, current: string): boolean {
  const parse = (v: string) =>
    String(v || '')
      .replace(/^v/i, '')
      .split('.')
      .map((n) => Number.parseInt(n, 10) || 0);
  const [lMaj = 0, lMin = 0, lPat = 0] = parse(latest);
  const [cMaj = 0, cMin = 0, cPat = 0] = parse(current);
  if (lMaj !== cMaj) return lMaj > cMaj;
  if (lMin !== cMin) return lMin > cMin;
  return lPat > cPat;
}

const reactions = createReactionStore({
  storage: AsyncStorage,
  getSession: () => auth.currentUser as any,
  signInAnonymously: async () => (await signInAnonymously(auth)).user as any,
  getReactionState,
  toggleReaction,
});

export interface BridgeHostContext {
  getMainWindow: () => BrowserWindow | null;
  getLocalOrigin: () => string;
  getStrmcxPreloadPath: () => string;
  appVersion: string;
}

export function createDesktopBridgeHost(ctx: BridgeHostContext) {
  let anilistUserCache: any = null;
  let cachedSettings: Record<string, any> = { ...DEFAULT_SETTINGS };
  let startupChecksStarted = false;
  let tacAuthWin: BrowserWindow | null = null;

  const emitToWeb = (type: string, payload?: unknown) => {
    const win = ctx.getMainWindow();
    if (!win || win.isDestroyed()) return;
    win.webContents.send('kaizoku:native-event', { type, payload });
  };

  const emitHostState = () => {
    const win = ctx.getMainWindow();
    if (!win || win.isDestroyed()) return;
    const fbUser = sanitizeUser(auth.currentUser);
    win.webContents.send('kaizoku:host-state', {
      firebaseUser: fbUser,
      anilistUser: anilistUserCache,
      settings: cachedSettings,
      proxyOrigin: ctx.getLocalOrigin(),
      appVersion: ctx.appVersion,
    });
  };

  const sendRpcResult = (reqId: string | undefined, ok: boolean, dataOrError: any) => {
    if (!reqId) return;
    const win = ctx.getMainWindow();
    if (!win || win.isDestroyed()) return;
    win.webContents.send(
      'kaizoku:native-event',
      ok
        ? { type: 'RPC_RESULT', reqId, ok: true, data: dataOrError }
        : {
            type: 'RPC_RESULT',
            reqId,
            ok: false,
            error: String(dataOrError?.message || dataOrError || 'Bridge error'),
          }
    );
  };

  const resolveReactionActor = async () => {
    await auth.authStateReady().catch(() => {});
    const fbUser = auth.currentUser;
    if (fbUser?.uid && !fbUser.isAnonymous) {
      return {
        uid: String(fbUser.uid),
        displayName: fbUser.displayName || fbUser.email?.split('@')[0] || 'User',
        isFirebase: true,
      };
    }

    let al = anilistUserCache;
    if (!al) {
      try {
        const rawAl = await AsyncStorage.getItem(DESKTOP_STORAGE_KEYS.anilistUser);
        if (rawAl) {
          al = JSON.parse(rawAl);
          if (al) anilistUserCache = al;
        }
      } catch {
        // Ignore storage read failures
      }
    }
    const alUid = buildAniListActorUid(al);
    if (alUid) {
      return {
        uid: alUid,
        displayName: al?.name || 'AniList User',
        isFirebase: false,
      };
    }

    const verifiedTac = await getCurrentTacUser();
    if (verifiedTac?.userID) {
      return {
        uid: `tac_${verifiedTac.userID}`,
        displayName: verifiedTac.username || 'User',
        isFirebase: false,
      };
    }
    return null;
  };

  const openTacAuthWindow = (mode: 'login' | 'register') => {
    const parent = ctx.getMainWindow();
    if (tacAuthWin && !tacAuthWin.isDestroyed()) {
      tacAuthWin.focus();
      return;
    }

    const targetUrl =
      mode === 'register'
        ? 'https://theanimecommunity.com/auth/register'
        : 'https://theanimecommunity.com/auth/login';

    const popup = new BrowserWindow({
      width: 520,
      height: 700,
      parent: parent || undefined,
      modal: Boolean(parent),
      autoHideMenuBar: true,
      backgroundColor: '#0b0b0f',
      title:
        mode === 'register'
          ? 'Sign Up — The Anime Community'
          : 'Log In — The Anime Community',
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false,
        partition: 'persist:tac-auth',
      },
    });
    tacAuthWin = popup;

    let exchanging = false;
    let pollTimer: NodeJS.Timeout | null = null;

    const cleanup = () => {
      if (pollTimer) {
        clearInterval(pollTimer);
        pollTimer = null;
      }
      if (tacAuthWin === popup) tacAuthWin = null;
    };

    const tryExchange = async () => {
      if (exchanging || popup.isDestroyed()) return;
      try {
        const hasCookie = await popup.webContents.executeJavaScript(
          `typeof document !== 'undefined' && document.cookie && document.cookie.indexOf('__u_auth_status=') !== -1`
        );
        if (!hasCookie) return;
        exchanging = true;
        const result = await popup.webContents.executeJavaScript(`
          fetch('https://theanimecommunity.com/api/v1/auth/exchange_session', {
            method: 'POST',
            credentials: 'include'
          }).then(function(r){ return r.ok ? r.json() : null; }).catch(function(){ return null; })
        `);
        if (result?.customToken) {
          const tacUser = await signInTacWithCustomToken(String(result.customToken));
          emitToWeb('TAC_AUTH_CHANGED', { tacUser });
          cleanup();
          if (!popup.isDestroyed()) popup.close();
        } else {
          exchanging = false;
        }
      } catch {
        exchanging = false;
      }
    };

    popup.webContents.setWindowOpenHandler(({ url }) => {
      if (url.startsWith('https://theanimecommunity.com')) {
        void popup.loadURL(url);
      } else if (/^https?:\/\//i.test(url)) {
        void shell.openExternal(url);
      }
      return { action: 'deny' };
    });

    popup.webContents.on('did-finish-load', () => {
      void tryExchange();
    });
    pollTimer = setInterval(() => {
      void tryExchange();
    }, 900);

    popup.on('closed', () => {
      cleanup();
      void getCurrentTacUser()
        .then((tacUser) => emitToWeb('TAC_AUTH_CHANGED', { tacUser }))
        .catch(() => {});
    });

    void popup.loadURL(targetUrl);
  };

  const runStartupNotificationsAndUpdates = async () => {
    if (startupChecksStarted) return;
    startupChecksStarted = true;

    try {
      const notif: any = await getGlobalNotification();
      if (notif?.active) {
        const key = notif.id ? `${DESKTOP_STORAGE_KEYS.notifDismissPrefix}${notif.id}` : '';
        const dismissed = key ? await AsyncStorage.getItem(key) : null;
        if (!notif.showOnce || dismissed !== 'true') {
          emitToWeb('DESKTOP_GLOBAL_NOTIFICATION', notif);
        }
      }
    } catch {
      // Ignore notification fetch failure
    }

    try {
      const res = await fetch(GITHUB_API_URL, {
        headers: { Accept: 'application/vnd.github+json' },
      });
      if (res.ok) {
        const data = (await res.json()) as {
          tag_name?: string;
          html_url?: string;
          body?: string;
        };
        if (data?.tag_name && isNewerSemver(data.tag_name, ctx.appVersion)) {
          const dismissed = await AsyncStorage.getItem(
            `${DESKTOP_STORAGE_KEYS.updateDismissPrefix}${data.tag_name}`
          );
          if (dismissed !== 'true') {
            emitToWeb('DESKTOP_APP_UPDATE', {
              ...data,
              currentVersion: ctx.appVersion,
            });
          }
        }
      }
    } catch {
      // Ignore update check failure
    }
  };

  const handleWebMessage = async (raw: string) => {
    let msg: { type?: string; reqId?: string; payload?: any };
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }
    const { type, reqId, payload } = msg;
    if (!type) return;

    try {
      if (ACCOUNT_SCOPED_MESSAGES.has(type) && payload?.uid !== currentAccountUid()) {
        throw new Error('Account changed');
      }

      switch (type) {
        case 'WEB_READY': {
          await auth.authStateReady().catch(() => {});
          let parsedAlUser = null;
          try {
            const rawAl = await AsyncStorage.getItem(DESKTOP_STORAGE_KEYS.anilistUser);
            parsedAlUser = rawAl ? JSON.parse(rawAl) : null;
          } catch {
            // Ignore malformed cache
          }
          anilistUserCache = parsedAlUser;

          const uid = currentAccountUid();
          try {
            const rawSettings = await AsyncStorage.getItem(
              accountStorageKey(DESKTOP_STORAGE_KEYS.settings, uid)
            );
            if (rawSettings) {
              cachedSettings = { ...DEFAULT_SETTINGS, ...JSON.parse(rawSettings) };
            }
          } catch {
            // Keep default settings
          }

          emitToWeb('NATIVE_HYDRATE', {
            safeTop: 0,
            safeBottom: 0,
            miniplayerActive: false,
            firebaseUser: sanitizeUser(auth.currentUser),
            anilistUser: parsedAlUser,
          });
          emitHostState();
          void runStartupNotificationsAndUpdates();
          break;
        }

        case 'READ_ACCOUNT_CACHE': {
          const uid = payload.uid;
          const ownerKey = '@kaizoku_legacy_library_owner_v1';
          let legacyOwner = await AsyncStorage.getItem(ownerKey);
          if (legacyOwner === null) {
            legacyOwner = accountStorageKey('library', payload.legacyUid || null);
            await AsyncStorage.setItem(ownerKey, legacyOwner);
          }
          const ownsLegacy = legacyOwner === accountStorageKey('library', uid);
          const parseCache = (rawJson: string | null) => {
            if (!rawJson) return null;
            try {
              return JSON.parse(rawJson);
            } catch {
              return null;
            }
          };
          const legacySlices: string[] = [];
          const readSlice = async (slice: 'settings' | 'watchlist' | 'history') => {
            const key = accountStorageKey(DESKTOP_STORAGE_KEYS[slice], uid);
            const cached = await AsyncStorage.getItem(key);
            if (cached !== null) return parseCache(cached);
            if (!ownsLegacy) return null;
            legacySlices.push(slice);
            const old =
              (await AsyncStorage.getItem(DESKTOP_STORAGE_KEYS[slice])) ??
              (await AsyncStorage.getItem(`@kaizoku_miruro_${slice}_v1`));
            return parseCache(old);
          };
          const [settings, watchlist, history] = await Promise.all([
            readSlice('settings'),
            readSlice('watchlist'),
            readSlice('history'),
          ]);
          if (currentAccountUid() !== uid) throw new Error('Account changed');
          if (settings) cachedSettings = { ...DEFAULT_SETTINGS, ...settings };
          emitHostState();
          sendRpcResult(reqId, true, { settings, watchlist, history, legacySlices });
          break;
        }

        case 'READ_FIREBASE_LIBRARY': {
          const uid = payload.uid;
          if (!uid) throw new Error('Sign in to restore your library');
          let incomplete = false;
          const unavailable = () => {
            incomplete = true;
            return null;
          };
          const [list, history, settings] = await Promise.all([
            getListFromCloud(uid, true).catch(unavailable),
            getHistoryFromCloud(uid, true).catch(unavailable),
            getSettingsFromCloud(uid, true).catch(unavailable),
          ]);
          if (currentAccountUid() !== uid) throw new Error('Account changed');
          sendRpcResult(reqId, true, {
            list: list || [],
            history: history || [],
            settings,
            incomplete,
          });
          break;
        }

        case 'SYNC_SETTINGS': {
          if (payload.settings) {
            cachedSettings = { ...DEFAULT_SETTINGS, ...payload.settings };
            if (payload.uid && payload.patch && Object.keys(payload.patch).length) {
              void saveSettingsToCloud(payload.uid, payload.patch);
            }
            await AsyncStorage.setItem(
              accountStorageKey(DESKTOP_STORAGE_KEYS.settings, payload.uid),
              JSON.stringify(payload.settings)
            );
            emitHostState();
          }
          break;
        }

        case 'SYNC_WATCHLIST': {
          if (payload.watchlist) {
            if (payload.uid) {
              for (const id of payload.changedIds || []) {
                const e = payload.watchlist[id];
                if (!e?.anime) continue;
                void saveListToCloud(payload.uid, {
                  animeId: e.anime.id,
                  animeTitle: e.anime.title?.english || e.anime.title?.romaji || 'Anime',
                  coverImage: e.anime.coverImage?.large || e.anime.coverImage?.medium || '',
                  status: e.status,
                  format: e.anime.format,
                  year: e.anime.seasonYear,
                  score: e.anime.averageScore,
                  userScore: e.score,
                  notes: e.notes,
                  favorite: e.favorite,
                  progress: e.progress,
                });
              }
            }
            await AsyncStorage.setItem(
              accountStorageKey(DESKTOP_STORAGE_KEYS.watchlist, payload.uid),
              JSON.stringify(payload.watchlist)
            );
          }
          break;
        }

        case 'REMOVE_WATCHLIST_ITEM': {
          if (payload.uid && payload.animeId) {
            void removeFromListCloud(payload.uid, payload.animeId);
          }
          break;
        }

        case 'SYNC_HISTORY': {
          if (payload.history) {
            await AsyncStorage.setItem(
              accountStorageKey(DESKTOP_STORAGE_KEYS.history, payload.uid),
              JSON.stringify(payload.history)
            );
          }
          break;
        }

        case 'REMOVE_HISTORY_ITEM': {
          if (payload.uid && payload.animeId) {
            void deleteHistoryItemFromCloud(payload.uid, payload.animeId);
          }
          break;
        }

        case 'CLEAR_HISTORY': {
          if (payload.uid) void clearHistoryFromCloud(payload.uid);
          break;
        }

        case 'ROUTE_CHANGE': {
          emitToWeb('DESKTOP_ROUTE_SYNC', payload || {});
          break;
        }

        case 'EPISODE_TRACKS': {
          sendRpcResult(
            reqId,
            true,
            await checkEpisodeTracks(payload.anilistId, payload.ep, payload.malId)
          );
          break;
        }

        case 'EPISODE_CATALOG': {
          sendRpcResult(reqId, true, await getEpisodeCatalog(payload));
          break;
        }

        case 'PLAYER_OPEN':
        case 'PLAYER_SESSION_META':
        case 'PLAYER_LAYOUT':
        case 'PLAYER_SCROLL_TOP':
        case 'PLAYER_SWITCH_SERVER':
        case 'PLAYER_SEEK': {
          emitToWeb(`DESKTOP_${type}`, payload || {});
          break;
        }

        case 'TMDB_PROXY_FETCH': {
          const rawUrl: string = payload?.url || '';
          const proxyUrl = rawUrl.replace(
            'https://api.themoviedb.org',
            'https://tmdb-proxy.bgtoons.workers.dev'
          );
          const res = await fetch(proxyUrl, {
            headers: {
              'X-Proxy-Secret':
                process.env.EXPO_PUBLIC_PROXY_SECRET || 'kaizoku_secret_key_123',
            },
          });
          if (!res.ok) throw new Error(`TMDB proxy HTTP ${res.status}`);
          const data = await res.json();
          sendRpcResult(reqId, true, data);
          break;
        }

        case 'AUTH_SIGN_IN': {
          const cred = await signInWithEmailAndPassword(
            auth,
            String(payload?.email || ''),
            String(payload?.password || '')
          );
          const clean = sanitizeUser(cred.user);
          emitHostState();
          sendRpcResult(reqId, true, { firebaseUser: clean });
          break;
        }

        case 'AUTH_SIGN_UP': {
          const cred = await createUserWithEmailAndPassword(
            auth,
            String(payload?.email || ''),
            String(payload?.password || '')
          );
          if (payload?.displayName) {
            await updateProfile(cred.user, {
              displayName: String(payload.displayName).trim(),
            });
            await reload(cred.user).catch(() => {});
          }
          const clean = sanitizeUser(auth.currentUser || cred.user);
          emitHostState();
          sendRpcResult(reqId, true, { firebaseUser: clean });
          break;
        }

        case 'AUTH_SIGN_OUT': {
          anilistUserCache = null;
          await Promise.all([
            firebaseSignOut(auth).catch(() => {}),
            AsyncStorage.removeItem(DESKTOP_STORAGE_KEYS.anilistToken).catch(() => {}),
            AsyncStorage.removeItem(DESKTOP_STORAGE_KEYS.anilistUser).catch(() => {}),
          ]);
          emitHostState();
          break;
        }

        case 'HEADER_TOGGLE_ACCOUNT': {
          emitToWeb('DESKTOP_ACCOUNT_MENU', { action: 'toggle' });
          break;
        }
        case 'HEADER_OPEN_ACCOUNT': {
          emitToWeb('DESKTOP_ACCOUNT_MENU', { action: 'open' });
          break;
        }
        case 'HEADER_CLOSE_ACCOUNT': {
          emitToWeb('DESKTOP_ACCOUNT_MENU', { action: 'close' });
          break;
        }

        case 'OPEN_EDIT_PROFILE': {
          emitToWeb('DESKTOP_OPEN_EDIT_PROFILE', {
            firebaseUser: sanitizeUser(auth.currentUser),
          });
          break;
        }

        case 'ANILIST_CONNECT': {
          const token = extractAniListToken(String(payload?.token || ''));
          if (!token) throw new Error('Missing AniList token');
          const viewer = await fetchAniListViewerProfile(token);
          await AsyncStorage.setItem(DESKTOP_STORAGE_KEYS.anilistToken, token);
          await AsyncStorage.setItem(
            DESKTOP_STORAGE_KEYS.anilistUser,
            JSON.stringify(viewer)
          );
          anilistUserCache = viewer;
          emitToWeb('AUTH_STATE', { anilistUser: viewer });
          emitHostState();
          sendRpcResult(reqId, true, { anilistUser: viewer });
          break;
        }

        case 'ANILIST_DISCONNECT': {
          await AsyncStorage.removeItem(DESKTOP_STORAGE_KEYS.anilistToken);
          await AsyncStorage.removeItem(DESKTOP_STORAGE_KEYS.anilistUser);
          anilistUserCache = null;
          emitToWeb('AUTH_STATE', { anilistUser: null });
          emitHostState();
          sendRpcResult(reqId, true, { ok: true });
          break;
        }

        case 'ANILIST_FETCH_LIST': {
          const token = await AsyncStorage.getItem(DESKTOP_STORAGE_KEYS.anilistToken);
          if (!token) throw new Error('Connect your AniList account first');
          let userId = anilistUserCache?.id;
          if (!userId) {
            const rawAl = await AsyncStorage.getItem(DESKTOP_STORAGE_KEYS.anilistUser);
            if (rawAl) userId = JSON.parse(rawAl)?.id;
          }
          const watchlist = await fetchAniListWatchlist(token, userId);
          sendRpcResult(reqId, true, { watchlist });
          break;
        }

        case 'ANILIST_SAVE_LIST_ENTRY': {
          const token = await AsyncStorage.getItem(DESKTOP_STORAGE_KEYS.anilistToken);
          if (!token) throw new Error('Connect your AniList account first');
          const entry = await saveAniListWatchlistEntry(token, {
            mediaId: Number(payload?.mediaId),
            status: payload?.status,
            progress: payload?.progress,
            score: payload?.score,
            notes: payload?.notes,
            favorite: payload?.favorite,
          });
          sendRpcResult(reqId, true, { entry });
          break;
        }

        case 'ANILIST_DELETE_LIST_ENTRY': {
          const token = await AsyncStorage.getItem(DESKTOP_STORAGE_KEYS.anilistToken);
          if (!token) throw new Error('Connect your AniList account first');
          const res = await deleteAniListWatchlistEntry(token, Number(payload?.mediaId));
          sendRpcResult(reqId, true, res);
          break;
        }

        case 'ANILIST_SYNC_PROGRESS': {
          const token = await AsyncStorage.getItem(DESKTOP_STORAGE_KEYS.anilistToken);
          if (!token) throw new Error('Connect your AniList account first');
          const res = await syncAniListEpisodeProgress(token, {
            mediaId: Number(payload?.mediaId),
            episode: Number(payload?.episode),
            totalEpisodes: payload?.totalEpisodes ?? null,
          });
          sendRpcResult(reqId, true, res);
          break;
        }

        case 'FIRESTORE_GET_REACTIONS': {
          const actor = await resolveReactionActor();
          sendRpcResult(reqId, true, await reactions.read(payload.animeId, actor));
          break;
        }

        case 'FIRESTORE_TOGGLE_REACTION': {
          const actor = await resolveReactionActor();
          const result = await reactions.toggle(
            payload.animeId,
            actor,
            payload.animeTitle || 'Anime',
            payload.reaction
          );
          sendRpcResult(reqId, true, result);
          break;
        }

        case 'COMMENTS_FETCH': {
          const token = await AsyncStorage.getItem(DESKTOP_STORAGE_KEYS.anilistToken);
          let viewerId = anilistUserCache?.id || null;
          if (!viewerId) {
            try {
              const rawAl = await AsyncStorage.getItem(DESKTOP_STORAGE_KEYS.anilistUser);
              if (rawAl) viewerId = JSON.parse(rawAl)?.id || null;
            } catch {
              // Ignore parse error
            }
          }
          const threads = await fetchAnimeThreads(payload.animeId);
          let targetThreads = threads || [];
          if (payload.epNum) {
            const ep = payload.epNum;
            targetThreads = targetThreads.filter((t: any) => {
              const lower = (t.title || '').toLowerCase();
              return (
                lower.includes(`episode ${ep}`) ||
                lower.includes(`ep ${ep}`) ||
                lower.includes(`ep. ${ep}`) ||
                lower.includes(`ep${ep}`)
              );
            });
          }
          targetThreads.sort((a: any, b: any) => (b.replyCount || 0) - (a.replyCount || 0));
          const mapCommentRow = (c: any): any => ({
            id: String(c.id),
            photoURL: c.user?.avatar?.medium,
            displayName: c.user?.name || 'User',
            createdAt: c.createdAt,
            updatedAt: c.updatedAt,
            text: c.comment || '',
            likeCount: c.likeCount || 0,
            isLiked: Boolean(c.isLiked),
            isMine: Boolean(
              viewerId && c.user?.id && Number(c.user.id) === Number(viewerId)
            ),
            source: 'anilist',
            replies: Array.isArray(c.childComments)
              ? c.childComments.map(mapCommentRow)
              : [],
          });
          const countAll = (rows: any[]): number =>
            rows.reduce((sum, r) => sum + 1 + countAll(r.replies || []), 0);
          const activeThreadId =
            targetThreads.length > 0
              ? targetThreads[0].id
              : payload?.fallbackThreadId || null;
          if (activeThreadId) {
            const page = Math.max(1, Number(payload.page) || 1);
            const res = await fetchThreadCommentsPage(activeThreadId, page, token);
            const mapped = (res.comments || []).map(mapCommentRow);
            const totalCount = Math.max(
              targetThreads[0]?.replyCount || 0,
              countAll(mapped)
            );
            sendRpcResult(reqId, true, {
              comments: mapped,
              threadId: activeThreadId,
              totalCount,
              hasMore: Boolean(res.pageInfo?.hasNextPage),
            });
          } else {
            sendRpcResult(reqId, true, {
              comments: [],
              threadId: null,
              totalCount: 0,
              hasMore: false,
            });
          }
          break;
        }

        case 'COMMENTS_TOGGLE_LIKE': {
          const token = await AsyncStorage.getItem(DESKTOP_STORAGE_KEYS.anilistToken);
          if (!token) throw new Error('Connect your AniList account first');
          const updated = await toggleThreadCommentLike(token, payload.commentId);
          sendRpcResult(reqId, true, {
            id: String(updated?.id || payload.commentId),
            likeCount: updated?.likeCount ?? 0,
            isLiked: Boolean(updated?.isLiked),
          });
          break;
        }

        case 'COMMENTS_POST': {
          const token = await AsyncStorage.getItem(DESKTOP_STORAGE_KEYS.anilistToken);
          if (!token) throw new Error('Connect your AniList account first');
          let tId = payload.threadId;
          if (!tId) {
            const title = payload.epNum
              ? `Episode ${payload.epNum} Discussion`
              : 'General Discussion';
            const body = payload.epNum
              ? `Discussion for ${payload.animeTitle || 'this anime'} Episode ${payload.epNum}`
              : `General discussion for ${payload.animeTitle || 'this anime'}`;
            const created = await saveThread(token, title, body, payload.animeId);
            tId = created.id;
          }
          await saveThreadComment(token, tId, payload.text, payload.parentCommentId || null);
          sendRpcResult(reqId, true, { ok: true, threadId: tId });
          break;
        }

        case 'COMMENTS_DELETE': {
          const token = await AsyncStorage.getItem(DESKTOP_STORAGE_KEYS.anilistToken);
          if (!token) throw new Error('Connect your AniList account first');
          await deleteAniListThreadComment(token, payload.commentId);
          sendRpcResult(reqId, true, { ok: true });
          break;
        }

        case 'TAC_FETCH_COMMENTS': {
          const res = await fetchTacComments({
            malId: payload?.malId,
            animeId: Number(payload?.animeId) || 0,
            epNum: payload?.epNum ?? 0,
            offset: Number(payload?.offset) || 0,
            sortBy: payload?.sortBy || 'Top',
            limit: Number(payload?.limit) || 15,
          });
          sendRpcResult(reqId, true, res);
          break;
        }

        case 'TAC_FETCH_REPLIES': {
          const res = await fetchTacReplies({
            commentId: String(payload?.commentId || ''),
            offset: Number(payload?.offset) || 0,
            sortBy: payload?.sortBy || 'Top',
            limit: Number(payload?.limit) || 10,
          });
          sendRpcResult(reqId, true, res);
          break;
        }

        case 'TAC_GET_USER': {
          const tacUser = await getCurrentTacUser();
          sendRpcResult(reqId, true, { tacUser });
          break;
        }

        case 'TAC_POST_COMMENT': {
          const comment = await postTacComment({
            mediaItemID: Number(payload?.mediaItemID),
            text: String(payload?.text || ''),
            spoiler: Boolean(payload?.spoiler),
            parentCommentId: payload?.parentCommentId
              ? String(payload.parentCommentId)
              : null,
          });
          sendRpcResult(reqId, true, { comment });
          break;
        }

        case 'TAC_TOGGLE_REACTION': {
          await toggleTacReaction({
            commentId: String(payload?.commentId || ''),
            reaction: payload?.reaction === 'dislike' ? 'dislike' : 'like',
          });
          sendRpcResult(reqId, true, { ok: true });
          break;
        }

        case 'TAC_DELETE_COMMENT': {
          await deleteTacComment(String(payload?.commentId || ''));
          sendRpcResult(reqId, true, { ok: true });
          break;
        }

        case 'TAC_OPEN_AUTH': {
          const mode = payload?.mode === 'register' ? 'register' : 'login';
          openTacAuthWindow(mode);
          sendRpcResult(reqId, true, { opened: true });
          break;
        }

        case 'TAC_SIGN_OUT': {
          await signOutTac();
          emitToWeb('TAC_AUTH_CHANGED', { tacUser: null });
          sendRpcResult(reqId, true, { ok: true });
          break;
        }

        case 'COMMUNITY_FETCH_THREADS': {
          const token = await AsyncStorage.getItem(DESKTOP_STORAGE_KEYS.anilistToken);
          const res = await fetchCommunityThreads({
            page: payload?.page || 1,
            perPage: payload?.perPage || 30,
            sort: payload?.sort || 'hot',
            categoryId: payload?.categoryId || null,
            token,
          });
          sendRpcResult(reqId, true, res);
          break;
        }

        case 'COMMUNITY_FETCH_COMMENTS': {
          const token = await AsyncStorage.getItem(DESKTOP_STORAGE_KEYS.anilistToken);
          let viewerId = anilistUserCache?.id || null;
          if (!viewerId) {
            try {
              const rawAl = await AsyncStorage.getItem(DESKTOP_STORAGE_KEYS.anilistUser);
              if (rawAl) viewerId = JSON.parse(rawAl)?.id || null;
            } catch {
              // Ignore parse error
            }
          }
          const res = await fetchThreadCommentsPage(payload?.threadId, payload?.page || 1, token);
          const mapRow = (c: any): any => ({
            id: String(c.id),
            photoURL: c.user?.avatar?.medium,
            displayName: c.user?.name || 'User',
            createdAt: c.createdAt,
            updatedAt: c.updatedAt,
            text: c.comment || '',
            likeCount: c.likeCount || 0,
            isLiked: Boolean(c.isLiked),
            isMine: Boolean(viewerId && c.user?.id && Number(c.user.id) === Number(viewerId)),
            replies: Array.isArray(c.childComments) ? c.childComments.map(mapRow) : [],
          });
          sendRpcResult(reqId, true, {
            comments: (res.comments || []).map(mapRow),
            hasMore: Boolean(res.pageInfo?.hasNextPage),
          });
          break;
        }

        case 'COMMUNITY_TOGGLE_LIKE': {
          const token = await AsyncStorage.getItem(DESKTOP_STORAGE_KEYS.anilistToken);
          if (!token) throw new Error('Connect your AniList account first');
          const updated = await toggleThreadLike(token, payload?.threadId);
          sendRpcResult(reqId, true, updated);
          break;
        }

        case 'COMMUNITY_CREATE_THREAD': {
          const token = await AsyncStorage.getItem(DESKTOP_STORAGE_KEYS.anilistToken);
          if (!token) throw new Error('Connect your AniList account first');
          const thread = await createCommunityThread(token, {
            title: String(payload?.title || '').trim(),
            body: String(payload?.body || '').trim(),
            categoryIds: Array.isArray(payload?.categoryIds) ? payload.categoryIds : [1],
            mediaIds: Array.isArray(payload?.mediaIds) ? payload.mediaIds : [],
          });
          sendRpcResult(reqId, true, { thread });
          break;
        }

        case 'COMMUNITY_REPLY_THREAD': {
          const token = await AsyncStorage.getItem(DESKTOP_STORAGE_KEYS.anilistToken);
          if (!token) throw new Error('Connect your AniList account first');
          const comment = await saveThreadComment(
            token,
            payload?.threadId,
            String(payload?.text || ''),
            payload?.parentCommentId || null
          );
          sendRpcResult(reqId, true, { comment });
          break;
        }
      }
    } catch (err) {
      sendRpcResult(reqId, false, err);
    }
  };

  const resolveStream = async (opts: {
    anilistId?: number | null;
    malId?: number | null;
    ep?: number;
    type?: 'sub' | 'dub';
    bypassCache?: boolean;
    preferredProvider?: string;
  }) => {
    const proxyOrigin = ctx.getLocalOrigin();
    return getKaizokuWatchData({
      anilistId: opts.anilistId,
      malId: opts.malId,
      ep: opts.ep ?? 1,
      type: opts.type ?? 'sub',
      fallbackToSub: true,
      prefetchNext: false,
      proxyOrigin,
      bypassCache: Boolean(opts.bypassCache),
      preferredProvider: opts.preferredProvider,
    });
  };

  const resolveStrmcx = async (source: VideoSource) => {
    return resolveStrmcxEmbed(
      source,
      ctx.getLocalOrigin(),
      ctx.getStrmcxPreloadPath()
    );
  };

  const prefetchEpisode = (opts: {
    anilistId?: number | null;
    malId?: number | null;
    ep: number;
    type?: 'sub' | 'dub';
    preferredProvider?: string;
  }) => {
    prefetchKaizokuEpisode(opts);
  };

  const getSkipTimings = (malId?: number | null, ep = 1) => {
    return fetchNetAnimeSkip(malId, ep);
  };

  const savePlaybackProgress = async (opts: {
    animeId: number;
    animeTitle: string;
    coverImage: string;
    episodeIndex: number;
    episodeTitle: string;
    totalEpisodes: number;
    progress: number;
    duration: number;
    audio: 'sub' | 'dub';
    episodeImage?: string;
  }) => {
    const uid = currentAccountUid();
    if (!uid || cachedSettings.pauseHistory) return;
    await saveHistoryToCloud(uid, opts);
  };

  const updateUserProfile = async (opts: {
    displayName?: string;
    photoBase64?: string | null;
    removePhoto?: boolean;
  }) => {
    const fbUser = auth.currentUser;
    if (!fbUser || fbUser.isAnonymous) {
      throw new Error('Sign in with a Kaizoku Cloud account first');
    }

    let nextPhotoUrl: string | undefined;
    if (opts.removePhoto) {
      nextPhotoUrl = '';
    } else if (opts.photoBase64) {
      const form = new URLSearchParams();
      form.set('image', opts.photoBase64);
      const uploadRes = await fetch(`https://api.imgbb.com/1/upload?key=${IMGBB_API_KEY}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: form.toString(),
      });
      const json = (await uploadRes.json()) as {
        success?: boolean;
        data?: { display_url?: string };
        error?: { message?: string };
      };
      if (!json.success || !json.data?.display_url) {
        throw new Error(json?.error?.message || 'Avatar upload failed');
      }
      nextPhotoUrl = json.data.display_url;
    }

    await updateProfile(fbUser, {
      ...(opts.displayName !== undefined ? { displayName: opts.displayName.trim() } : {}),
      ...(nextPhotoUrl !== undefined ? { photoURL: nextPhotoUrl } : {}),
    });
    await reload(fbUser).catch(() => {});
    const clean = sanitizeUser(auth.currentUser || fbUser);
    emitToWeb('AUTH_STATE', {
      firebaseUser: clean,
      anilistUser: anilistUserCache,
    });
    emitHostState();
    return clean;
  };

  const updateSettingsFromHost = async (patch: Record<string, any>) => {
    const uid = currentAccountUid();
    cachedSettings = { ...cachedSettings, ...patch };
    await AsyncStorage.setItem(
      accountStorageKey(DESKTOP_STORAGE_KEYS.settings, uid),
      JSON.stringify(cachedSettings)
    );
    if (uid) {
      void saveSettingsToCloud(uid, patch);
    }
    emitToWeb('NATIVE_HYDRATE', { uid, settings: patch });
    emitHostState();
    return cachedSettings;
  };

  const signOutAll = async () => {
    anilistUserCache = null;
    await Promise.all([
      firebaseSignOut(auth).catch(() => {}),
      AsyncStorage.removeItem(DESKTOP_STORAGE_KEYS.anilistToken).catch(() => {}),
      AsyncStorage.removeItem(DESKTOP_STORAGE_KEYS.anilistUser).catch(() => {}),
    ]);
    emitToWeb('AUTH_STATE', { firebaseUser: null, anilistUser: null });
    emitHostState();
  };

  const dismissNotice = async (kind: 'notification' | 'update', idOrTag: string) => {
    if (!idOrTag) return;
    const prefix =
      kind === 'notification'
        ? DESKTOP_STORAGE_KEYS.notifDismissPrefix
        : DESKTOP_STORAGE_KEYS.updateDismissPrefix;
    await AsyncStorage.setItem(`${prefix}${idOrTag}`, 'true');
  };

  const pickAvatarFile = async (filePath: string) => {
    const buf = await fs.promises.readFile(filePath);
    return buf.toString('base64');
  };

  return {
    handleWebMessage,
    resolveStream,
    resolveStrmcx,
    prefetchEpisode,
    getSkipTimings,
    savePlaybackProgress,
    updateUserProfile,
    updateSettingsFromHost,
    signOutAll,
    dismissNotice,
    pickAvatarFile,
    emitToWeb,
    emitHostState,
  };
}
