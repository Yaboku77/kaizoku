/**
 * Native client for The Anime Community (https://theanimecommunity.com).
 * Handles episode/series mediaItemID resolution, TipTap ProseMirror JSON <-> rich comment
 * text conversion, paginated comments & nested replies, reactions, and Firebase customToken auth.
 */
import axios from 'axios';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { getApps, initializeApp, type FirebaseApp } from 'firebase/app';
import * as FirebaseAuth from 'firebase/auth';
import type { Auth, Persistence, User } from 'firebase/auth';

const {
  getAuth,
  initializeAuth,
  onAuthStateChanged,
  signInWithCustomToken,
  signOut: firebaseSignOut,
} = FirebaseAuth;
const getReactNativePersistence = (FirebaseAuth as any).getReactNativePersistence as
  | ((storage: typeof AsyncStorage) => Persistence)
  | undefined;

const TAC_BASE = 'https://theanimecommunity.com';
const TAC_API = `${TAC_BASE}/api/v1`;
const TAC_CDN = 'https://cdn.theanimecommunity.com';
const TAC_USER_AGENT =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';

const TAC_FIREBASE_CONFIG = {
  apiKey: 'AIzaSyBz56PpbPJTvZ3IGl36LhLbO4ZpNk673GA',
  authDomain: 'the-anime-community.firebaseapp.com',
  projectId: 'the-anime-community',
  storageBucket: 'the-anime-community.firebasestorage.app',
  messagingSenderId: '391617196016',
  appId: '1:391617196016:web:17094fe535da7a0fa9f735',
  measurementId: 'G-1BKYW0KXEB',
};

const TAC_APP_NAME = 'theanimecommunity';

const http = axios.create({
  baseURL: TAC_API,
  timeout: 12000,
  headers: {
    'User-Agent': TAC_USER_AGENT,
    Accept: 'application/json',
  },
});

export type TacSortBy = 'Top' | 'Best' | 'New' | 'Old';

export interface TacUserSummary {
  userID: number;
  username: string;
  avatarUrl?: string;
  emailVerified: boolean;
  isBanned: boolean;
}

export interface TacMappedComment {
  id: string;
  userID?: number;
  displayName: string;
  photoURL?: string;
  text: string;
  createdAt?: number;
  updatedAt?: number;
  likeCount: number;
  dislikeCount: number;
  isLiked: boolean;
  isDisliked: boolean;
  replyCount: number;
  hasMoreReplies: boolean;
  replies: TacMappedComment[];
  imported?: boolean;
  isMine?: boolean;
  source: 'tac';
}

let tacAuthInstance: Auth | null = null;
let cachedTacUser: TacUserSummary | null = null;
const mediaItemCache = new Map<string, number>();

function getTacAuth(): Auth {
  if (tacAuthInstance) return tacAuthInstance;
  const existingApp = getApps().find((a) => a.name === TAC_APP_NAME);
  const app: FirebaseApp = existingApp || initializeApp(TAC_FIREBASE_CONFIG, TAC_APP_NAME);
  try {
    tacAuthInstance = getReactNativePersistence
      ? initializeAuth(app, {
          persistence: getReactNativePersistence(AsyncStorage),
        })
      : getAuth(app);
  } catch {
    tacAuthInstance = getAuth(app);
  }
  return tacAuthInstance;
}

async function waitForTacFirebaseUser(auth: Auth): Promise<User | null> {
  if (auth.currentUser) return auth.currentUser;
  return new Promise((resolve) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        unsub();
        resolve(auth.currentUser);
      }
    }, 1500);
    const unsub = onAuthStateChanged(auth, (u) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        unsub();
        resolve(u);
      }
    });
  });
}

async function getValidIdToken(forceRefresh = false): Promise<string | null> {
  try {
    const auth = getTacAuth();
    const user = await waitForTacFirebaseUser(auth);
    if (!user) return null;
    if (!user.emailVerified) {
      await user.reload().catch(() => {});
    }
    return await user.getIdToken(forceRefresh);
  } catch {
    return null;
  }
}

export async function getCurrentTacUser(): Promise<TacUserSummary | null> {
  const token = await getValidIdToken(false);
  if (!token) {
    cachedTacUser = null;
    return null;
  }
  const auth = getTacAuth();
  const firebaseUser = auth.currentUser;
  if (cachedTacUser && firebaseUser) {
    cachedTacUser.emailVerified = Boolean(firebaseUser.emailVerified);
    return cachedTacUser;
  }
  try {
    const [curRes, avRes] = await Promise.all([
      http.get('/users/current', { headers: { Authorization: `Bearer ${token}` } }),
      http.get('/users/avatar', { headers: { Authorization: `Bearer ${token}` } }).catch(() => null),
    ]);
    const userID = Number(curRes.data?.userID || 0);
    const ts = Number(avRes?.data?.timestamp || 0);
    cachedTacUser = {
      userID,
      username: String(curRes.data?.username || 'User'),
      avatarUrl:
        userID > 0 && ts > 0
          ? `${TAC_CDN}/avatars/${userID}?v=${ts}`
          : `${TAC_CDN}/avatars/default.jpg`,
      emailVerified: Boolean(firebaseUser?.emailVerified),
      isBanned: Boolean(curRes.data?.banned),
    };
    return cachedTacUser;
  } catch {
    return cachedTacUser;
  }
}

export async function signInTacWithCustomToken(
  customToken: string
): Promise<TacUserSummary | null> {
  if (!customToken) return null;
  const auth = getTacAuth();
  await signInWithCustomToken(auth, customToken);
  cachedTacUser = null;
  return await getCurrentTacUser();
}

export async function signOutTac(): Promise<void> {
  cachedTacUser = null;
  try {
    const token = await getValidIdToken(false);
    if (token) {
      await http
        .post('/auth/logout', {}, { headers: { Authorization: `Bearer ${token}` } })
        .catch(() => {});
    }
    const auth = getTacAuth();
    await firebaseSignOut(auth);
  } catch {
    // Ignore sign-out errors
  }
}

export async function resolveTacMediaItemId({
  malId,
  animeId,
  epNum,
}: {
  malId?: number | null;
  animeId: number;
  epNum?: number | null;
}): Promise<number | null> {
  const chapter = epNum != null && Number.isFinite(epNum) && epNum >= 0 ? Math.floor(epNum) : 0;
  const cleanMal = malId && Number.isFinite(malId) && malId > 0 ? Math.floor(malId) : undefined;
  const cleanAl = animeId && Number.isFinite(animeId) && animeId > 0 ? Math.floor(animeId) : undefined;
  if (!cleanMal && !cleanAl) return null;

  const cacheKey = `${cleanMal || 0}:${cleanAl || 0}:${chapter}`;
  const cached = mediaItemCache.get(cacheKey);
  if (cached) return cached;

  const params: Record<string, string | number> = {
    mediaType: 'anime',
    episodeChapterNumber: chapter,
  };
  if (cleanMal) params.MAL_ID = cleanMal;
  if (cleanAl) params.AniList_ID = cleanAl;

  const res = await http.get<{ mediaItemID?: number }>('/episodes/mediaItemID', { params });
  const id = Number(res.data?.mediaItemID);
  if (Number.isFinite(id) && id > 0) {
    mediaItemCache.set(cacheKey, id);
    return id;
  }
  return null;
}

function parseIsoSec(iso?: string | null): number | undefined {
  if (!iso) return undefined;
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return undefined;
  return Math.floor(ms / 1000);
}

/**
 * Converts TipTap ProseMirror JSON stored in `postText` into Kaizoku CommentBody rich text.
 * Supports bold, italic, strike, code, timestamps, contiguous spoilers (`~! ... !~`),
 * quote blocks, hard breaks, and image/GIF embeds (`img220(url)`).
 */
export function tiptapJsonToRichText(rawPostText?: string | null): string {
  if (!rawPostText) return '';
  let doc: any;
  try {
    doc = JSON.parse(rawPostText);
  } catch {
    return String(rawPostText);
  }
  if (!doc || typeof doc !== 'object') return String(rawPostText);

  const formatInlineNode = (node: any): { text: string; isSpoiler: boolean } => {
    if (!node || typeof node !== 'object') return { text: '', isSpoiler: false };
    if (node.type === 'hardBreak') return { text: '\n', isSpoiler: false };
    if (node.type === 'image' && node.attrs?.src) {
      return { text: `\nimg220(${String(node.attrs.src)})\n`, isSpoiler: false };
    }
    if (node.type !== 'text') {
      if (Array.isArray(node.content)) {
        return {
          text: renderInlineNodes(node.content),
          isSpoiler: false,
        };
      }
      return { text: '', isSpoiler: false };
    }

    let out = String(node.text || '');
    const marks = Array.isArray(node.marks) ? node.marks : [];
    let isSpoiler = false;

    for (const m of marks) {
      const mType = m?.type;
      if (mType === 'spoiler') {
        isSpoiler = true;
      } else if (mType === 'bold' && out.trim()) {
        out = `**${out}**`;
      } else if (mType === 'italic' && out.trim()) {
        out = `*${out}*`;
      } else if (mType === 'strike' && out.trim()) {
        out = `~~${out}~~`;
      } else if (mType === 'code' && out.trim()) {
        out = `\`${out}\``;
      } else if (mType === 'link' && m?.attrs?.href && !out.includes('http')) {
        out = `${out} (${m.attrs.href})`;
      }
    }
    return { text: out, isSpoiler };
  };

  const renderInlineNodes = (nodes: any[]): string => {
    let result = '';
    let spoilerBuffer = '';
    const flushSpoiler = () => {
      if (spoilerBuffer) {
        result += `~!${spoilerBuffer}!~`;
        spoilerBuffer = '';
      }
    };

    for (const child of nodes) {
      const token = formatInlineNode(child);
      if (token.isSpoiler) {
        spoilerBuffer += token.text;
      } else {
        flushSpoiler();
        result += token.text;
      }
    }
    flushSpoiler();
    return result;
  };

  const renderBlock = (node: any): string => {
    if (!node || typeof node !== 'object') return '';
    if (node.type === 'image' && node.attrs?.src) {
      return `img220(${String(node.attrs.src)})`;
    }
    if (node.type === 'paragraph') {
      return Array.isArray(node.content) ? renderInlineNodes(node.content) : '';
    }
    if (node.type === 'blockquote') {
      const inner = Array.isArray(node.content)
        ? node.content.map(renderBlock).filter(Boolean).join('\n')
        : '';
      return inner
        .split('\n')
        .map((line: string) => `> ${line}`)
        .join('\n');
    }
    if (Array.isArray(node.content)) {
      return node.content.map(renderBlock).filter(Boolean).join('\n\n');
    }
    return '';
  };

  const blocks = Array.isArray(doc.content) ? doc.content : [];
  return blocks.map(renderBlock).filter((b: string) => b.length > 0).join('\n\n').trim();
}

/**
 * Converts Kaizoku composer text (with markdown / `~!spoiler!~` / `img220(url)` / timestamps)
 * into a TipTap ProseMirror JSON document expected by `POST /api/v1/comments/comment`.
 */
export function richTextToTipTapDoc(input: string, wholeCommentSpoiler = false) {
  const lines = input.replace(/\r\n/g, '\n').split('\n');
  const content: any[] = [];
  const imgOnlyRegex = /^\s*img\d*\((https?:\/\/[^\s)]+)\)\s*$/i;
  const tokenRegex =
    /(~!([\s\S]*?)!~|\*\*([^*\n]+)\*\*|\*([^*\n]+)\*|~~([^~\n]+)~~|`([^`\n]+)`|\b(\d{1,2}:\d{2}(?::\d{2})?)\b)/g;

  const parseParagraphNodes = (rawLine: string, forceSpoiler: boolean) => {
    const nodes: any[] = [];
    let last = 0;
    let m: RegExpExecArray | null;
    tokenRegex.lastIndex = 0;

    const pushPlain = (txt: string, marks: any[]) => {
      if (!txt) return;
      const mergedMarks = forceSpoiler
        ? [...marks, { type: 'spoiler' }]
        : marks;
      nodes.push(
        mergedMarks.length > 0
          ? { type: 'text', text: txt, marks: mergedMarks }
          : { type: 'text', text: txt }
      );
    };

    while ((m = tokenRegex.exec(rawLine)) !== null) {
      if (m.index > last) {
        pushPlain(rawLine.slice(last, m.index), []);
      }
      if (m[2] !== undefined) {
        nodes.push({
          type: 'text',
          text: m[2].trim(),
          marks: [{ type: 'spoiler' }],
        });
      } else if (m[3] !== undefined) {
        pushPlain(m[3], [{ type: 'bold' }]);
      } else if (m[4] !== undefined) {
        pushPlain(m[4], [{ type: 'italic' }]);
      } else if (m[5] !== undefined) {
        pushPlain(m[5], [{ type: 'strike' }]);
      } else if (m[6] !== undefined) {
        pushPlain(m[6], [{ type: 'code' }]);
      } else if (m[7] !== undefined) {
        pushPlain(m[7], [{ type: 'timestamp' }]);
      }
      last = tokenRegex.lastIndex;
    }

    if (last < rawLine.length) {
      pushPlain(rawLine.slice(last), []);
    }
    return nodes;
  };

  for (const line of lines) {
    const imgMatch = line.match(imgOnlyRegex);
    if (imgMatch?.[1]) {
      content.push({
        type: 'image',
        attrs: { src: imgMatch[1].trim() },
      });
      continue;
    }
    const inlineImgMatch = line.match(/img\d*\((https?:\/\/[^\s)]+)\)/i);
    if (inlineImgMatch?.[1]) {
      const cleaned = line.replace(inlineImgMatch[0], '').trim();
      if (cleaned) {
        content.push({
          type: 'paragraph',
          content: parseParagraphNodes(cleaned, wholeCommentSpoiler),
        });
      }
      content.push({
        type: 'image',
        attrs: { src: inlineImgMatch[1].trim() },
      });
      continue;
    }
    const paraNodes = parseParagraphNodes(line, wholeCommentSpoiler);
    content.push({
      type: 'paragraph',
      content: paraNodes,
    });
  }

  return {
    type: 'doc',
    content: content.length > 0 ? content : [{ type: 'paragraph', content: [] }],
  };
}

function mapTacComment(raw: any, currentUserId: number | null): TacMappedComment {
  const rawUser = raw?.user || {};
  const uid = Number(rawUser.userID || 0);
  const imported = Boolean(raw?.imported);
  const deleted = Boolean(raw?.deleted);
  const removed = Boolean(raw?.removedByModerator);
  const ts = Number(rawUser.profileImageTimestamp || 0);

  const displayName = deleted
    ? '[deleted]'
    : imported
      ? String(rawUser.importedUsername || 'User')
      : String(rawUser.username || 'User');

  const photoURL =
    !deleted && !imported && uid > 0 && ts > 0
      ? `${TAC_CDN}/avatars/${uid}?v=${ts}`
      : undefined;

  const text = removed
    ? '[removed]'
    : deleted
      ? '[deleted]'
      : tiptapJsonToRichText(raw?.postText);

  const createdAt = parseIsoSec(raw?.createdAt);
  const updatedAt = raw?.edited ? parseIsoSec(raw?.updatedAt) : undefined;
  const reaction = rawUser.reaction;

  return {
    id: String(raw?.commentID ?? ''),
    userID: uid || undefined,
    displayName,
    photoURL,
    text,
    createdAt,
    updatedAt,
    likeCount: Math.max(0, Number(raw?.likes) || 0),
    dislikeCount: Math.max(0, Number(raw?.dislikes) || 0),
    isLiked: reaction === 'like',
    isDisliked: reaction === 'dislike',
    replyCount: Math.max(0, Number(raw?.replyCount) || 0),
    hasMoreReplies: Boolean(raw?.hasMoreReplies),
    replies: Array.isArray(raw?.replies)
      ? raw.replies.map((r: any) => mapTacComment(r, currentUserId))
      : [],
    imported,
    isMine: Boolean(currentUserId && !imported && uid === currentUserId && !deleted),
    source: 'tac',
  };
}

export async function fetchTacComments({
  malId,
  animeId,
  epNum,
  offset = 0,
  sortBy = 'Top',
  limit = 15,
}: {
  malId?: number | null;
  animeId: number;
  epNum?: number | null;
  offset?: number;
  sortBy?: TacSortBy;
  limit?: number;
}): Promise<{
  mediaItemID: number | null;
  comments: TacMappedComment[];
  totalCount: number;
  hasMore: boolean;
  tacUser: TacUserSummary | null;
}> {
  const tacUser = await getCurrentTacUser().catch(() => null);
  const idToken = tacUser ? await getValidIdToken(false) : null;
  const mediaItemID = await resolveTacMediaItemId({ malId, animeId, epNum });
  if (!mediaItemID) {
    return {
      mediaItemID: null,
      comments: [],
      totalCount: 0,
      hasMore: false,
      tacUser,
    };
  }

  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (idToken) headers.Authorization = `Bearer ${idToken}`;

  const [listRes, countRes] = await Promise.all([
    http.get(`/comments/${mediaItemID}`, {
      params: { offset, sortBy, limit },
      headers,
    }),
    offset === 0
      ? http.get('/comments/count', { params: { mediaItemID } }).catch(() => null)
      : Promise.resolve(null),
  ]);

  const rawComments = Array.isArray(listRes.data?.comments) ? listRes.data.comments : [];
  const mapped = rawComments.map((c: any) => mapTacComment(c, tacUser?.userID ?? null));
  const totalCount =
    countRes?.data?.count !== undefined
      ? Math.max(0, Number(countRes.data.count) || 0)
      : mapped.length;

  return {
    mediaItemID,
    comments: mapped,
    totalCount,
    hasMore: Boolean(listRes.data?.hasMore),
    tacUser,
  };
}

export async function fetchTacReplies({
  commentId,
  offset = 0,
  sortBy = 'Top',
  limit = 10,
}: {
  commentId: string;
  offset?: number;
  sortBy?: TacSortBy;
  limit?: number;
}): Promise<{ replies: TacMappedComment[]; hasMore: boolean }> {
  const tacUser = await getCurrentTacUser().catch(() => null);
  const idToken = tacUser ? await getValidIdToken(false) : null;
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (idToken) headers.Authorization = `Bearer ${idToken}`;

  const res = await http.get(`/comments/${encodeURIComponent(commentId)}/replies`, {
    params: {
      offset,
      sortBy,
      limit,
      parentCommentID: Number(commentId),
    },
    headers,
  });

  const rawReplies = Array.isArray(res.data?.comments) ? res.data.comments : [];
  return {
    replies: rawReplies.map((r: any) => mapTacComment(r, tacUser?.userID ?? null)),
    hasMore: Boolean(res.data?.hasMore),
  };
}

export async function postTacComment({
  mediaItemID,
  text,
  spoiler = false,
  parentCommentId = null,
}: {
  mediaItemID: number;
  text: string;
  spoiler?: boolean;
  parentCommentId?: string | null;
}): Promise<TacMappedComment> {
  const token = await getValidIdToken(true);
  if (!token) throw new Error('Sign in to The Anime Community first');
  const user = await getCurrentTacUser();
  if (user && !user.emailVerified) {
    throw new Error('Verify your email on The Anime Community before posting');
  }

  const doc = richTextToTipTapDoc(text, spoiler);
  const body = {
    mediaItemID,
    postText: JSON.stringify(doc),
    parentCommentID: parentCommentId ? Number(parentCommentId) : null,
  };

  const res = await http.post('/comments/comment', body, {
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
  });

  return mapTacComment(res.data, user?.userID ?? null);
}

export async function toggleTacReaction({
  commentId,
  reaction,
}: {
  commentId: string;
  reaction: 'like' | 'dislike';
}): Promise<void> {
  const token = await getValidIdToken(true);
  if (!token) throw new Error('Sign in to The Anime Community first');
  const user = await getCurrentTacUser();
  if (user && !user.emailVerified) {
    throw new Error('Verify your email on The Anime Community before voting');
  }

  await http.post(
    `/comments/${encodeURIComponent(commentId)}/reaction`,
    { reaction },
    {
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
    }
  );
}

export async function deleteTacComment(commentId: string): Promise<void> {
  const token = await getValidIdToken(true);
  if (!token) throw new Error('Sign in to The Anime Community first');

  await http.patch(
    `/comments/${encodeURIComponent(commentId)}/delete`,
    {},
    {
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
    }
  );
}
