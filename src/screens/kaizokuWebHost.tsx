import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  BackHandler,
  DeviceEventEmitter,
  Linking,
  Modal,
  Platform,
  Pressable,
  StatusBar,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { signInAnonymously } from 'firebase/auth';
import { WebView } from 'react-native-webview';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  fetchAnimeThreads,
  fetchThreadCommentsPage,
  fetchViewer,
  saveThread,
  saveThreadComment,
  toggleThreadCommentLike,
} from '../api/anilistComments';
import {
  clearHistoryFromCloud,
  deleteHistoryItemFromCloud,
  getReactionState,
  removeFromListCloud,
  saveListToCloud,
  saveSettingsToCloud,
  toggleReaction,
} from '../api/firestore';
import {
  deleteTacComment,
  fetchTacComments,
  fetchTacReplies,
  getCurrentTacUser,
  postTacComment,
  signInTacWithCustomToken,
  signOutTac,
  toggleTacReaction,
} from '../api/theAnimeCommunity';
import { useAuth } from '../context/AuthContext';
import { auth } from '../firebase';
import {
  BRIDGE_STORAGE_KEYS as STORAGE_KEYS,
  usekaizokuBridge,
} from '../context/kaizokuBridgeContext';
import EditProfileModal from './EditProfileModal';

function sanitizeUser(u: any) {
  if (!u || u.isAnonymous) return null;
  return {
    uid: u.uid,
    email: u.email,
    displayName: u.displayName || null,
    photoURL: u.photoURL || null,
  };
}

function buildAniListActorUid(al: any): string | null {
  if (!al || typeof al !== 'object') return null;
  if (al.id) return `anilist_${al.id}`;
  const name = String(al.name || '').trim();
  return name ? `anilist_${name.toLowerCase()}` : null;
}

function isFirestorePermissionError(err: any): boolean {
  const code = String(err?.code || '').toLowerCase();
  const msg = String(err?.message || '').toLowerCase();
  return code.includes('permission-denied') || msg.includes('permission');
}

const BLOCK_ANDROID_LONG_PRESS_JS = `
(function(){
  try {
    document.documentElement.setAttribute('data-native-webview', 'true');
    function isEditable(t) {
      return t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable);
    }
    ['contextmenu', 'dragstart', 'selectstart'].forEach(function(evt) {
      window.addEventListener(evt, function(e) {
        if (!isEditable(e.target)) {
          e.preventDefault();
          if (evt === 'contextmenu') e.stopPropagation();
        }
      }, true);
    });
  } catch(_) {}
})();
true;
`;

export function KaizokuWebHost({ onWebReady }: { onWebReady?: () => void }) {
  const insets = useSafeAreaInsets();
  const safeTop = Math.max(
    insets.top || 0,
    Platform.OS === 'android' ? StatusBar.currentHeight || 0 : 0
  );
  const { user, loading: authLoading, signIn, signUp } = useAuth() as {
    user: any;
    loading: boolean;
    signIn: (email: string, pass: string) => Promise<any>;
    signUp: (email: string, pass: string, displayName?: string) => Promise<any>;
  };

  const {
    webViewRef,
    emitToWeb,
    palette,
    setSettings,
    setLightsOff,
    setLayoutSlot,
    layoutTopSV,
    scrollYSV,
    routeState,
    setRouteState,
    session,
    openPlayerSession,
    updateSessionMeta,
    requestServerSwitch,
    editProfileOpen,
    setEditProfileOpen,
    anilistUser,
    setAnilistUser,
    isInPip,
    openAccountMenu,
    closeAccountMenu,
    toggleAccountMenu,
    signOutAll,
  } = usekaizokuBridge();

  const userRef = useRef(user);
  userRef.current = user;
  const anilistUserRef = useRef(anilistUser);
  anilistUserRef.current = anilistUser;
  const authLoadingRef = useRef(authLoading);
  authLoadingRef.current = authLoading;
  const webReadyRef = useRef(false);
  const lastLayoutMetaRef = useRef<string>('');
  const [tacPopupUrl, setTacPopupUrl] = useState<string | null>(null);
  const [tacPopupMode, setTacPopupMode] = useState<'auth' | 'browse'>('auth');
  const [tacPopupTitle, setTacPopupTitle] = useState('The Anime Community');
  const tacModalRef = useRef<WebView | null>(null);

  const resolveReactionActor = useCallback(
    async (payloadTacUser?: { userID?: number; username?: string } | null) => {
      const fbUser =
        (userRef.current && !userRef.current.isAnonymous ? userRef.current : null) ||
        (auth.currentUser && !auth.currentUser.isAnonymous ? auth.currentUser : null);
      if (fbUser?.uid) {
        return {
          uid: String(fbUser.uid),
          displayName: fbUser.displayName || fbUser.email?.split('@')[0] || 'User',
          isFirebase: true,
        };
      }

      let al = anilistUserRef.current;
      if (!al) {
        try {
          const rawAl = await AsyncStorage.getItem(STORAGE_KEYS.anilistUser);
          if (rawAl) {
            al = JSON.parse(rawAl);
            if (al) anilistUserRef.current = al;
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

      if (payloadTacUser?.userID) {
        const verifiedTac = await getCurrentTacUser().catch(() => null);
        if (verifiedTac?.userID) {
          return {
            uid: `tac_${verifiedTac.userID}`,
            displayName: verifiedTac.username || 'User',
            isFirebase: false,
          };
        }
      }

      return null;
    },
    []
  );

  // Keep safe area synced cleanly on layout/rotation updates
  useEffect(() => {
    emitToWeb('SAFE_AREA', {
      safeTop,
      safeBottom: insets.bottom,
      miniplayerInset: 0,
    });
  }, [safeTop, insets.bottom, emitToWeb]);

  // Sync resolved Firebase + AniList auth state cleanly once AuthContext & WebView are both ready
  useEffect(() => {
    if (authLoading || !webReadyRef.current) return;
    const resolvedFbUser =
      (user && !user.isAnonymous ? user : null) ||
      (auth.currentUser && !auth.currentUser.isAnonymous ? auth.currentUser : null);
    emitToWeb('AUTH_STATE', {
      firebaseUser: sanitizeUser(resolvedFbUser),
      anilistUser,
    });
  }, [authLoading, user?.uid, user?.displayName, user?.photoURL, anilistUser, emitToWeb]);

  // Hardware Android BackButton navigates React Router history cleanly before closing app
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (!routeState.isHome) {
        emitToWeb('NAV_BACK_REQUEST');
        return true;
      }
      return false;
    });
    return () => sub.remove();
  }, [routeState.isHome, emitToWeb]);

  const sendRpcResult = useCallback(
    (reqId: string | undefined, ok: boolean, dataOrError: any) => {
      if (!reqId) return;
      const payload = JSON.stringify(
        ok
          ? { type: 'RPC_RESULT', reqId, ok: true, data: dataOrError }
          : {
            type: 'RPC_RESULT',
            reqId,
            ok: false,
            error: String(dataOrError?.message || dataOrError || 'Bridge error'),
          }
      );
      webViewRef.current?.injectJavaScript(
        `window.__kaizokuReceiveNative && window.__kaizokuReceiveNative(${JSON.stringify(
          payload
        )}); true;`
      );
    },
    [webViewRef]
  );

  const handleWebMessage = useCallback(
    async (event: { nativeEvent: { data: string } }) => {
      let msg: { type: string; reqId?: string; payload?: any };
      try {
        msg = JSON.parse(event.nativeEvent.data);
      } catch {
        return;
      }
      const { type, reqId, payload } = msg;
      if (!type) return;

      try {
        switch (type) {
          case 'WEB_READY': {
            const [rawSettingsNew, rawWatchlistNew, rawHistoryNew, rawAlUser] = await Promise.all([
              AsyncStorage.getItem(STORAGE_KEYS.settings),
              AsyncStorage.getItem(STORAGE_KEYS.watchlist),
              AsyncStorage.getItem(STORAGE_KEYS.history),
              AsyncStorage.getItem(STORAGE_KEYS.anilistUser),
            ]);
            const [rawSettingsOld, rawWatchlistOld, rawHistoryOld] = await Promise.all([
              rawSettingsNew ? Promise.resolve(null) : AsyncStorage.getItem('@kaizoku_miruro_settings_v1'),
              rawWatchlistNew ? Promise.resolve(null) : AsyncStorage.getItem('@kaizoku_miruro_watchlist_v1'),
              rawHistoryNew ? Promise.resolve(null) : AsyncStorage.getItem('@kaizoku_miruro_history_v1'),
            ]);
            const rawSettings = rawSettingsNew ?? rawSettingsOld;
            const rawWatchlist = rawWatchlistNew ?? rawWatchlistOld;
            const rawHistory = rawHistoryNew ?? rawHistoryOld;
            let parsedSettings = rawSettings ? JSON.parse(rawSettings) : null;
            if (
              parsedSettings &&
              (!parsedSettings.pinMigratedV2 ||
                !parsedSettings.episodeLayoutMigratedV1 ||
                parsedSettings.preferredProvider === 'MegaPlay' ||
                parsedSettings.preferredProvider === 'HD-2' ||
                parsedSettings.preferredProvider === 'Vidstream' ||
                parsedSettings.preferredProvider === 'Kiwi Stream' ||
                parsedSettings.preferredProvider === 'strm.cx (Embed)')
            ) {
              const mappedProvider =
                parsedSettings.preferredProvider === 'strm.cx (Embed)'
                  ? 'Kaizoku 2'
                  : parsedSettings.preferredProvider === 'MegaPlay' ||
                    parsedSettings.preferredProvider === 'HD-2' ||
                    parsedSettings.preferredProvider === 'Vidstream' ||
                    parsedSettings.preferredProvider === 'Kiwi Stream'
                    ? 'Kaizoku 1'
                    : parsedSettings.preferredProvider;
              parsedSettings = {
                ...parsedSettings,
                ...(mappedProvider ? { preferredProvider: mappedProvider } : {}),
                ...(!parsedSettings.pinMigratedV2 ? { pinPlayerOnMobile: false, pinMigratedV2: true } : {}),
                ...(!parsedSettings.episodeLayoutMigratedV1
                  ? { episodeListLayout: 'image', episodeLayoutMigratedV1: true }
                  : {}),
              };
              void AsyncStorage.setItem(
                STORAGE_KEYS.settings,
                JSON.stringify(parsedSettings)
              );
            }
            if (parsedSettings) setSettings((prev) => ({ ...prev, ...parsedSettings }));
            const parsedAlUser = rawAlUser ? JSON.parse(rawAlUser) : null;
            if (parsedAlUser) {
              anilistUserRef.current = parsedAlUser;
              setAnilistUser(parsedAlUser);
            }
            webReadyRef.current = true;
            const resolvedFbUser =
              (userRef.current && !userRef.current.isAnonymous ? userRef.current : null) ||
              (auth.currentUser && !auth.currentUser.isAnonymous ? auth.currentUser : null);
            emitToWeb('NATIVE_HYDRATE', {
              safeTop,
              safeBottom: insets.bottom,
              miniplayerActive: false,
              settings: parsedSettings,
              watchlist: rawWatchlist ? JSON.parse(rawWatchlist) : null,
              history: rawHistory ? JSON.parse(rawHistory) : null,
              ...(authLoadingRef.current
                ? {}
                : { firebaseUser: sanitizeUser(resolvedFbUser) }),
              anilistUser: parsedAlUser,
            });
            onWebReady?.();
            break;
          }

          case 'SYNC_SETTINGS': {
            if (payload?.settings) {
              setSettings((prev) => ({ ...prev, ...payload.settings }));
              await AsyncStorage.setItem(STORAGE_KEYS.settings, JSON.stringify(payload.settings));
              if (userRef.current?.uid) {
                void saveSettingsToCloud(userRef.current.uid, payload.settings);
              }
            }
            if (typeof payload?.lightsOff === 'boolean') {
              setLightsOff(payload.lightsOff);
            }
            break;
          }

          case 'SYNC_WATCHLIST': {
            if (payload?.watchlist) {
              await AsyncStorage.setItem(
                STORAGE_KEYS.watchlist,
                JSON.stringify(payload.watchlist)
              );
              if (userRef.current?.uid) {
                const entries = Object.values(payload.watchlist) as any[];
                for (const e of entries.slice(0, 20)) {
                  if (!e?.anime) continue;
                  void saveListToCloud(userRef.current.uid, {
                    animeId: e.anime.id,
                    animeTitle: e.anime.title?.english || e.anime.title?.romaji || 'Anime',
                    coverImage: e.anime.coverImage?.large || e.anime.coverImage?.medium || '',
                    status: e.status,
                    format: e.anime.format,
                    year: e.anime.seasonYear,
                    score: e.score,
                  });
                }
              }
            }
            break;
          }

          case 'REMOVE_WATCHLIST_ITEM': {
            if (userRef.current?.uid && payload?.animeId) {
              void removeFromListCloud(userRef.current.uid, payload.animeId);
            }
            break;
          }

          case 'SYNC_HISTORY': {
            if (payload?.history) {
              await AsyncStorage.setItem(STORAGE_KEYS.history, JSON.stringify(payload.history));
            }
            break;
          }

          case 'REMOVE_HISTORY_ITEM': {
            if (userRef.current?.uid && payload?.animeId) {
              void deleteHistoryItemFromCloud(userRef.current.uid, payload.animeId);
            }
            break;
          }

          case 'CLEAR_HISTORY': {
            if (userRef.current?.uid) {
              void clearHistoryFromCloud(userRef.current.uid);
            }
            break;
          }

          case 'ROUTE_CHANGE': {
            if (payload) {
              setRouteState({
                pathname: payload.pathname || '/',
                isHome: Boolean(payload.isHome),
                isWatch: Boolean(payload.isWatch),
              });
            }
            break;
          }

          case 'PLAYER_OPEN': {
            if (payload?.anime) {
              if (typeof payload.scrollY === 'number' && Number.isFinite(payload.scrollY)) {
                scrollYSV.value = Math.max(0, payload.scrollY);
              } else {
                scrollYSV.value = 0;
              }
              openPlayerSession({
                anime: payload.anime,
                episode: payload.episode || 1,
                totalEpisodes: payload.totalEpisodes,
                audio: payload.audio,
                preferredServer: payload.preferredServer,
                episodeTitle: payload.episodeTitle,
                episodeImage: payload.episodeImage,
                animeLogoUrl: payload.animeLogoUrl ?? null,
              });
            }
            break;
          }

          case 'PLAYER_SESSION_META': {
            if (payload) {
              updateSessionMeta({
                episodeTitle: payload.episodeTitle,
                episodeImage: payload.episodeImage,
                animeLogoUrl: payload.animeLogoUrl,
                totalEpisodes: payload.totalEpisodes,
              });
            }
            break;
          }

          case 'PLAYER_LAYOUT': {
            if (payload) {
              if (typeof payload.top === 'number') {
                layoutTopSV.value = payload.top;
              }
              if (typeof payload.scrollY === 'number' && Number.isFinite(payload.scrollY)) {
                scrollYSV.value = Math.max(0, payload.scrollY);
              } else if (payload.visible === false) {
                scrollYSV.value = 0;
              }
              const metaKey = JSON.stringify([
                payload.visible,
                payload.left,
                payload.width,
                payload.height,
                payload.borderRadius,
                payload.pinned,
                payload.lightsOff,
                payload.obscured,
                payload.accentColor,
              ]);
              if (metaKey !== lastLayoutMetaRef.current) {
                lastLayoutMetaRef.current = metaKey;
                setLayoutSlot((prev) => ({
                  ...prev,
                  ...payload,
                }));
              }
            }
            break;
          }

          case 'PLAYER_SCROLL_TOP': {
            if (typeof payload?.top === 'number') {
              layoutTopSV.value = payload.top;
            }
            if (typeof payload?.scrollY === 'number' && Number.isFinite(payload.scrollY)) {
              scrollYSV.value = Math.max(0, payload.scrollY);
            }
            break;
          }

          case 'PLAYER_SWITCH_SERVER': {
            if (payload?.server) {
              requestServerSwitch(payload.server);
            }
            break;
          }

          case 'PLAYER_SEEK': {
            const sec = Number(payload?.seconds);
            if (Number.isFinite(sec) && sec >= 0) {
              DeviceEventEmitter.emit('KAIZOKU_PLAYER_SEEK', sec);
            }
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
                'X-Proxy-Secret': process.env.EXPO_PUBLIC_PROXY_SECRET || 'kaizoku_secret_key_123',
              },
            });
            const data = await res.json();
            sendRpcResult(reqId, true, data);
            break;
          }

          case 'AUTH_SIGN_IN': {
            const credUser = await signIn(payload.email, payload.password);
            sendRpcResult(reqId, true, { firebaseUser: sanitizeUser(credUser) });
            break;
          }

          case 'AUTH_SIGN_UP': {
            const credUser = await signUp(
              payload.email,
              payload.password,
              payload.displayName
            );
            sendRpcResult(reqId, true, { firebaseUser: sanitizeUser(credUser) });
            break;
          }

          case 'AUTH_SIGN_OUT': {
            await signOutAll({ notifyWeb: false });
            break;
          }

          case 'HEADER_TOGGLE_ACCOUNT': {
            toggleAccountMenu();
            break;
          }

          case 'HEADER_OPEN_ACCOUNT': {
            openAccountMenu();
            break;
          }

          case 'HEADER_CLOSE_ACCOUNT': {
            closeAccountMenu();
            break;
          }

          case 'OPEN_EDIT_PROFILE': {
            setEditProfileOpen(true);
            break;
          }

          case 'ANILIST_CONNECT': {
            const token = String(payload?.token || '').trim();
            if (!token) throw new Error('Missing AniList token');
            const viewer = await fetchViewer(token);
            await AsyncStorage.setItem(STORAGE_KEYS.anilistToken, token);
            await AsyncStorage.setItem(STORAGE_KEYS.anilistUser, JSON.stringify(viewer));
            anilistUserRef.current = viewer;
            setAnilistUser(viewer);
            emitToWeb('AUTH_STATE', { anilistUser: viewer });
            sendRpcResult(reqId, true, { anilistUser: viewer });
            break;
          }

          case 'ANILIST_DISCONNECT': {
            await AsyncStorage.removeItem(STORAGE_KEYS.anilistToken);
            await AsyncStorage.removeItem(STORAGE_KEYS.anilistUser);
            anilistUserRef.current = null;
            setAnilistUser(null);
            emitToWeb('AUTH_STATE', { anilistUser: null });
            sendRpcResult(reqId, true, { ok: true });
            break;
          }

          case 'FIRESTORE_GET_REACTIONS': {
            const actor = await resolveReactionActor(payload?.tacUser);
            let state = await getReactionState(payload.animeId, actor?.uid || null);
            if (
              !state.userReaction &&
              actor &&
              !actor.isFirebase &&
              auth.currentUser?.isAnonymous &&
              auth.currentUser.uid !== actor.uid
            ) {
              const anonState = await getReactionState(payload.animeId, auth.currentUser.uid);
              if (anonState.userReaction) {
                state = anonState;
              }
            }
            sendRpcResult(reqId, true, state);
            break;
          }

          case 'FIRESTORE_TOGGLE_REACTION': {
            const actor = await resolveReactionActor(payload?.tacUser);
            if (!actor?.uid) throw new Error('Sign in required');
            const title = payload.animeTitle || 'Anime';
            const reaction = payload.reaction;
            try {
              const res = await toggleReaction(
                payload.animeId,
                actor.uid,
                actor.displayName,
                title,
                reaction
              );
              sendRpcResult(reqId, true, res);
            } catch (rxErr: any) {
              if (actor.isFirebase || !isFirestorePermissionError(rxErr)) {
                throw rxErr;
              }
              // Firestore rules require Firebase Auth: acquire a silent anonymous
              // session (ignored by AuthContext) so AniList/TAC users can react.
              let anonUid = auth.currentUser?.uid || null;
              if (!anonUid) {
                try {
                  const cred = await signInAnonymously(auth);
                  anonUid = cred.user?.uid || null;
                } catch {
                  throw new Error('Sign in with a Kaizoku email account to react to this anime');
                }
              }
              if (!anonUid) {
                throw new Error('Sign in with a Kaizoku email account to react to this anime');
              }
              try {
                const res = await toggleReaction(
                  payload.animeId,
                  actor.uid,
                  actor.displayName,
                  title,
                  reaction
                );
                sendRpcResult(reqId, true, res);
              } catch (retryErr: any) {
                if (!isFirestorePermissionError(retryErr) || anonUid === actor.uid) {
                  throw retryErr;
                }
                const res = await toggleReaction(
                  payload.animeId,
                  anonUid,
                  actor.displayName,
                  title,
                  reaction
                );
                sendRpcResult(reqId, true, res);
              }
            }
            break;
          }

          case 'COMMENTS_FETCH': {
            const token = await AsyncStorage.getItem(STORAGE_KEYS.anilistToken);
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
              replies: Array.isArray(c.childComments) ? c.childComments.map(mapCommentRow) : [],
            });
            const countAll = (rows: any[]): number =>
              rows.reduce((sum, r) => sum + 1 + countAll(r.replies || []), 0);
            if (targetThreads.length > 0) {
              const topThread = targetThreads[0];
              const page = Math.max(1, Number(payload.page) || 1);
              const res = await fetchThreadCommentsPage(topThread.id, page, token);
              const mapped = (res.comments || []).map(mapCommentRow);
              const totalCount = Math.max(
                topThread.replyCount || 0,
                countAll(mapped)
              );
              sendRpcResult(reqId, true, {
                comments: mapped,
                threadId: topThread.id,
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
            const token = await AsyncStorage.getItem(STORAGE_KEYS.anilistToken);
            if (!token) throw new Error('Connect your AniList account in Settings first');
            const updated = await toggleThreadCommentLike(token, payload.commentId);
            sendRpcResult(reqId, true, {
              id: String(updated?.id || payload.commentId),
              likeCount: updated?.likeCount ?? 0,
              isLiked: Boolean(updated?.isLiked),
            });
            break;
          }

          case 'COMMENTS_POST': {
            const token = await AsyncStorage.getItem(STORAGE_KEYS.anilistToken);
            if (!token) throw new Error('Connect your AniList account in Settings first');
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
              parentCommentId: payload?.parentCommentId ? String(payload.parentCommentId) : null,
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
            setTacPopupMode('auth');
            setTacPopupTitle(
              mode === 'register'
                ? 'Sign Up — The Anime Community'
                : 'Log In — The Anime Community'
            );
            setTacPopupUrl(
              mode === 'register'
                ? 'https://theanimecommunity.com/auth/register'
                : 'https://theanimecommunity.com/auth/login'
            );
            sendRpcResult(reqId, true, { opened: true });
            break;
          }

          case 'TAC_SIGN_OUT': {
            await signOutTac();
            emitToWeb('TAC_AUTH_CHANGED', { tacUser: null });
            sendRpcResult(reqId, true, { ok: true });
            break;
          }
        }
      } catch (err) {
        sendRpcResult(reqId, false, err);
      }
    },
    [
      safeTop,
      insets.bottom,
      setSettings,
      setLightsOff,
      setRouteState,
      openPlayerSession,
      updateSessionMeta,
      setLayoutSlot,
      layoutTopSV,
      scrollYSV,
      requestServerSwitch,
      signIn,
      signUp,
      setEditProfileOpen,
      emitToWeb,
      sendRpcResult,
      onWebReady,
      openAccountMenu,
      closeAccountMenu,
      toggleAccountMenu,
      signOutAll,
      resolveReactionActor,
    ]
  );

  return (
    <View
      style={[
        styles.container,
        { backgroundColor: palette.background, opacity: isInPip ? 0 : 1 },
      ]}
      pointerEvents={isInPip ? 'none' : 'auto'}
    >
      <WebView
        ref={webViewRef}
        source={{ uri: 'file:///android_asset/kaizoku/index.html' }}
        style={{ flex: 1, backgroundColor: palette.background }}
        injectedJavaScriptBeforeContentLoaded={BLOCK_ANDROID_LONG_PRESS_JS}
        allowsLinkPreview={false}
        dataDetectorTypes="none"
        allowFileAccess
        allowFileAccessFromFileURLs
        allowUniversalAccessFromFileURLs
        javaScriptEnabled
        domStorageEnabled
        originWhitelist={['*']}
        mixedContentMode="always"
        thirdPartyCookiesEnabled
        sharedCookiesEnabled
        allowsFullscreenVideo
        mediaPlaybackRequiresUserAction={false}
        overScrollMode="never"
        setBuiltInZoomControls={false}
        showsHorizontalScrollIndicator={false}
        showsVerticalScrollIndicator={false}
        androidLayerType={Platform.OS === 'android' ? 'hardware' : undefined}
        onLoadEnd={() => {
          emitToWeb('SAFE_AREA', {
            safeTop,
            safeBottom: insets.bottom,
            miniplayerInset: 0,
          });
        }}
        onMessage={(e) => {
          void handleWebMessage(e);
        }}
        onOpenWindow={(event) => {
          const targetUrl = String((event as any)?.nativeEvent?.targetUrl || '');
          if (!targetUrl) return;
          if (targetUrl.startsWith('https://theanimecommunity.com')) {
            const isAuth =
              targetUrl.includes('/auth/') ||
              targetUrl.includes('/embeddedAuth/') ||
              targetUrl.includes('/login') ||
              targetUrl.includes('/register');
            setTacPopupMode(isAuth ? 'auth' : 'browse');
            setTacPopupTitle(isAuth ? 'The Anime Community Sign In' : 'The Anime Community');
            setTacPopupUrl(targetUrl);
          } else if (targetUrl.startsWith('http://') || targetUrl.startsWith('https://')) {
            void Linking.openURL(targetUrl);
          }
        }}
        onShouldStartLoadWithRequest={(req) => {
          if (
            (req.url.startsWith('http://') || req.url.startsWith('https://')) &&
            (req as any).isTopFrame !== false &&
            !req.url.includes('youtube.com/embed')
          ) {
            void Linking.openURL(req.url);
            return false;
          }
          return true;
        }}
      />

      <Modal
        visible={Boolean(tacPopupUrl)}
        animationType="slide"
        transparent={false}
        onRequestClose={() => {
          setTacPopupUrl(null);
          if (tacPopupMode === 'auth') {
            void getCurrentTacUser().then((tacUser) => emitToWeb('TAC_AUTH_CHANGED', { tacUser }));
          }
        }}
      >
        <View style={[styles.popupContainer, { paddingTop: safeTop, backgroundColor: '#0b0b0f' }]}>
          <View style={styles.popupHeader}>
            <Text style={styles.popupTitle} numberOfLines={1}>
              {tacPopupTitle}
            </Text>
            <View style={styles.popupActions}>
              {tacPopupUrl && (
                <Pressable
                  onPress={() => void Linking.openURL(tacPopupUrl)}
                  style={styles.popupBtn}
                >
                  <Text style={styles.popupBtnText}>Browser</Text>
                </Pressable>
              )}
              <Pressable
                onPress={() => {
                  setTacPopupUrl(null);
                  if (tacPopupMode === 'auth') {
                    void getCurrentTacUser().then((tacUser) =>
                      emitToWeb('TAC_AUTH_CHANGED', { tacUser })
                    );
                  }
                }}
                style={styles.popupCloseBtn}
              >
                <Text style={styles.popupCloseText}>Done</Text>
              </Pressable>
            </View>
          </View>
          {tacPopupUrl && (
            <WebView
              ref={tacModalRef}
              source={{ uri: tacPopupUrl }}
              style={{ flex: 1, backgroundColor: '#0b0b0f' }}
              javaScriptEnabled
              domStorageEnabled
              sharedCookiesEnabled
              thirdPartyCookiesEnabled
              setSupportMultipleWindows={false}
              injectedJavaScript={
                tacPopupMode === 'auth'
                  ? `
                (function(){
                  try {
                    if (window.__tacAuthPoller) return;
                    var exchanging = false;
                    function attemptExchange() {
                      if (exchanging) return;
                      if (document.cookie && document.cookie.indexOf('__u_auth_status=') !== -1) {
                        exchanging = true;
                        fetch('https://theanimecommunity.com/api/v1/auth/exchange_session', {
                          method: 'POST',
                          credentials: 'include'
                        }).then(function(r) { return r.ok ? r.json() : null; })
                          .then(function(d) {
                            if (d && d.customToken && window.ReactNativeWebView) {
                              clearInterval(window.__tacAuthPoller);
                              window.ReactNativeWebView.postMessage(JSON.stringify({
                                type: 'TAC_CUSTOM_TOKEN',
                                customToken: d.customToken
                              }));
                            } else {
                              exchanging = false;
                            }
                          })
                          .catch(function() { exchanging = false; });
                      }
                    }
                    attemptExchange();
                    window.__tacAuthPoller = setInterval(attemptExchange, 900);
                  } catch(_) {}
                })();
                true;
              `
                  : undefined
              }
              onMessage={async (e) => {
                try {
                  const data = JSON.parse(e.nativeEvent.data);
                  if (data?.type === 'TAC_CUSTOM_TOKEN' && data?.customToken) {
                    const tacUser = await signInTacWithCustomToken(String(data.customToken));
                    emitToWeb('TAC_AUTH_CHANGED', { tacUser });
                    setTacPopupUrl(null);
                  }
                } catch {}
              }}
            />
          )}
        </View>
      </Modal>

      <EditProfileModal
        visible={editProfileOpen}
        onClose={() => setEditProfileOpen(false)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  popupContainer: {
    flex: 1,
  },
  popupHeader: {
    height: 52,
    paddingHorizontal: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: 'rgba(255,255,255,0.14)',
    backgroundColor: '#121218',
  },
  popupTitle: {
    flex: 1,
    color: '#f5f5f5',
    fontSize: 15,
    fontWeight: '600',
    marginRight: 10,
  },
  popupActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  popupBtn: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 999,
    backgroundColor: 'rgba(255,255,255,0.1)',
  },
  popupBtnText: {
    color: '#e5e5e5',
    fontSize: 12,
    fontWeight: '600',
  },
  popupCloseBtn: {
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 999,
    backgroundColor: '#ffffff',
  },
  popupCloseText: {
    color: '#0b0b0f',
    fontSize: 12,
    fontWeight: '700',
  },
});
