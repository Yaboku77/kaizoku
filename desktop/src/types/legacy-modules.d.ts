declare module '../../../src/firebase' {
  import type { Auth } from 'firebase/auth';
  import type { Firestore } from 'firebase/firestore';
  export const auth: Auth;
  export const db: Firestore;
}

declare module '../../../src/api/anilistComments' {
  export function fetchAnimeThreads(mediaId: number): Promise<any[]>;
  export function fetchThreadCommentsPage(
    threadId: number,
    page?: number,
    token?: string | null
  ): Promise<{ comments: any[]; pageInfo?: { hasNextPage?: boolean } }>;
  export function saveThread(
    token: string,
    title: string,
    body: string,
    mediaId: number
  ): Promise<{ id: number; title: string; body: string }>;
  export function saveThreadComment(
    token: string,
    threadId: number,
    comment: string,
    parentCommentId?: string | number | null
  ): Promise<any>;
  export function toggleThreadCommentLike(
    token: string,
    commentId: string | number
  ): Promise<{ id: number; likeCount: number; isLiked: boolean }>;
}

declare module '../../../src/api/firestore' {
  export function getGlobalNotification(): Promise<any>;
  export function saveHistoryToCloud(uid: string, entry: Record<string, any>): Promise<void>;
  export function getHistoryFromCloud(uid: string, throwOnError?: boolean): Promise<any[]>;
  export function deleteHistoryItemFromCloud(uid: string, animeId: string | number): Promise<void>;
  export function clearHistoryFromCloud(uid: string): Promise<void>;
  export function saveListToCloud(uid: string, entry: Record<string, any>): Promise<void>;
  export function getListFromCloud(uid: string, throwOnError?: boolean): Promise<any[]>;
  export function removeFromListCloud(uid: string, animeId: string | number): Promise<void>;
  export function saveSettingsToCloud(uid: string, prefs: Record<string, any>): Promise<void>;
  export function getSettingsFromCloud(uid: string, throwOnError?: boolean): Promise<any>;
  export function getReactionState(
    animeId: number,
    uid?: string | null
  ): Promise<{ likes: number; dislikes: number; userReaction: 'like' | 'dislike' | null }>;
  export function toggleReaction(
    animeId: number,
    uid: string,
    displayName: string,
    animeTitle: string,
    newReaction: 'like' | 'dislike'
  ): Promise<{ likes: number; dislikes: number; userReaction: 'like' | 'dislike' | null }>;
}
