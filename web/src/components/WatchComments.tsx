import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  Bold,
  Check,
  ChevronUp,
  ChevronsUpDown,
  Clock,
  CornerUpLeft,
  EyeOff,
  HelpCircle,
  Image as ImageIcon,
  Italic,
  Loader2,
  MessageSquare,
  MessagesSquare,
  PlusCircle,
  RotateCcw,
  Send,
  ThumbsDown,
  ThumbsUp,
  Trash2,
  X,
} from 'lucide-react';
import { SlidingPill } from './ui/SlidingPill';

declare global {
  interface Window {
    theAnimeCommunityConfig?: {
      MAL_ID?: string;
      AniList_ID?: string;
      episodeChapterNumber?: string;
      mediaType?: 'anime' | 'manga';
      removeBorder?: string;
      removePadding?: string;
      fontUrl?: string;
      customCSS?: string;
      colorScheme?: {
        primaryColor?: string;
        backgroundColor?: string;
        dropDownTextColor?: string;
        strongTextColor?: string;
        primaryTextColor?: string;
        secondaryTextColor?: string;
        iconColor?: string;
        accentColor?: string;
      };
    };
    theAnimeCommunity?: {
      reload: () => void;
    };
  }
}

export interface WatchCommentRow {
  id: string;
  userID?: number;
  displayName: string;
  photoURL?: string;
  text: string;
  createdAt?: number;
  updatedAt?: number;
  likeCount?: number;
  dislikeCount?: number;
  isLiked?: boolean;
  isDisliked?: boolean;
  replyCount?: number;
  hasMoreReplies?: boolean;
  replies?: WatchCommentRow[];
  isMine?: boolean;
  source?: 'tac' | 'anilist';
}

export interface TacUserSummary {
  userID: number;
  username: string;
  avatarUrl?: string;
  emailVerified: boolean;
  isBanned: boolean;
}

export type CommentSortMode = 'top' | 'best' | 'newest' | 'oldest';
export type CommentSourceMode = 'community' | 'anilist';

interface WatchCommentsProps {
  animeId: number;
  malId?: number | null;
  currentEp: number;
  currentTimeSec?: number;
  theme?: string;
  isNative?: boolean;
  commentScope: 'anime' | 'episode';
  onChangeScope: (scope: 'anime' | 'episode') => void;
  commentSource: CommentSourceMode;
  onChangeCommentSource: (source: CommentSourceMode) => void;
  sortMode: CommentSortMode;
  onChangeSortMode: (mode: CommentSortMode) => void;
  comments: WatchCommentRow[];
  totalCount: number;
  hasMore: boolean;
  loading: boolean;
  loadingMore?: boolean;
  posting: boolean;
  commentText: string;
  onChangeCommentText: (val: string) => void;
  spoilerTag: boolean;
  onChangeSpoilerTag: (val: boolean) => void;
  replyingTo: { id: string; name: string } | null;
  onReply: (target: { id: string; name: string } | null) => void;
  onSubmitComment: (e: React.FormEvent) => void;
  onToggleLike: (commentId: string) => void;
  onToggleDislike?: (commentId: string) => void;
  onDeleteComment?: (commentId: string) => void;
  onLoadMoreReplies?: (commentId: string) => Promise<void>;
  onSeekTimestamp: (seconds: number) => void;
  onLoadMore: () => void;
  onConnectAniList: () => void;
  anilistUser: { name: string; avatar?: { medium?: string; large?: string } } | null;
  tacUser?: TacUserSummary | null;
  onConnectCommunity?: (mode?: 'login' | 'register') => void;
  onSignOutCommunity?: () => void;
  mobileOpen: boolean;
  onOpenMobileDrawer: (focusComposer?: boolean) => void;
  onCloseMobileDrawer: () => void;
  onExpandedChange?: (expanded: boolean) => void;
  drawerTop: string;
}

function formatClockToken(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
  }
  return `${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

const AVATAR_PALETTE = [
  '#4f46e5',
  '#7c3aed',
  '#db2777',
  '#e11d48',
  '#059669',
  '#0284c7',
  '#d97706',
];

function formatRelativeAge(ts?: number): string {
  if (!ts) return 'recently';
  const diff = Math.max(1, Math.floor(Date.now() / 1000 - ts));
  if (diff < 60) return `${diff}s ago`;
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
  if (diff < 2592000) {
    const d = Math.floor(diff / 86400);
    return `${d} ${d === 1 ? 'day' : 'days'} ago`;
  }
  if (diff < 31536000) {
    const mo = Math.floor(diff / 2592000);
    return `${mo} ${mo === 1 ? 'month' : 'months'} ago`;
  }
  const yr = Math.floor(diff / 31536000);
  return `${yr} ${yr === 1 ? 'year' : 'years'} ago`;
}

function decodeEntities(raw: string): string {
  return raw
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'");
}

function parseTimestampToSeconds(token: string): number | null {
  const parts = token.split(':').map((n) => Number(n));
  if (parts.some((n) => !Number.isFinite(n) || n < 0)) return null;
  if (parts.length === 2) {
    const [m, s] = parts;
    if (s >= 60) return null;
    return m * 60 + s;
  }
  if (parts.length === 3) {
    const [h, m, s] = parts;
    if (m >= 60 || s >= 60) return null;
    return h * 3600 + m * 60 + s;
  }
  return null;
}

type BodySegment =
  | { kind: 'text'; value: string }
  | { kind: 'bold'; value: string }
  | { kind: 'italic'; value: string }
  | { kind: 'code'; value: string }
  | { kind: 'strike'; value: string }
  | { kind: 'spoiler'; value: string }
  | { kind: 'image'; src: string }
  | { kind: 'timestamp'; label: string; seconds: number };

function tokenizeRichComment(rawInput: string): BodySegment[] {
  if (!rawInput) return [];

  // Normalize AniList HTML formatting tags cleanly without DOM injection
  let normalized = rawInput
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>\s*<p[^>]*>/gi, '\n\n')
    .replace(/<\/?p[^>]*>/gi, '')
    .replace(/<(?:b|strong)>([\s\S]*?)<\/(?:b|strong)>/gi, '**$1**')
    .replace(/<(?:i|em)>([\s\S]*?)<\/(?:i|em)>/gi, '*$1*')
    .replace(/<(?:del|s)>([\s\S]*?)<\/(?:del|s)>/gi, '~~$1~~')
    .replace(/<code>([\s\S]*?)<\/code>/gi, '`$1`');

  // Convert HTML spoiler spans and img tags into compact inline markers before tokenizing
  normalized = normalized.replace(
    /<span[^>]*class=["'][^"']*spoiler[^"']*["'][^>]*>([\s\S]*?)<\/span>/gi,
    (_m, inner) => `~!\n${inner}\n!~`
  );
  normalized = normalized.replace(
    /<img[^>]+src=["']([^"'>]+)["'][^>]*>/gi,
    (_m, src) => `\n[[IMG:${src}]]\n`
  );
  normalized = normalized.replace(
    /img\d*\((https?:\/\/[^\s)]+)\)/gi,
    (_m, src) => `\n[[IMG:${src}]]\n`
  );
  normalized = normalized.replace(/!\[[^\]]*\]\((https?:\/\/[^\s)]+)\)/gi, (_m, src) => `\n[[IMG:${src}]]\n`);
  normalized = decodeEntities(normalized.replace(/<[^>]*>/g, '')).trim();

  const segments: BodySegment[] = [];
  const blockRegex = /(~!([\s\S]*?)!~|\[\[IMG:(https?:\/\/[^\]]+)\]\])/g;
  let lastIdx = 0;
  let match: RegExpExecArray | null;

  const pushTextWithTimestamps = (chunk: string) => {
    const tsRegex = /\b(\d{1,2}:\d{2}(?::\d{2})?)\b/g;
    let tLast = 0;
    let tMatch: RegExpExecArray | null;
    while ((tMatch = tsRegex.exec(chunk)) !== null) {
      if (tMatch.index > tLast) {
        segments.push({ kind: 'text', value: chunk.slice(tLast, tMatch.index) });
      }
      const sec = parseTimestampToSeconds(tMatch[1]);
      if (sec !== null) {
        segments.push({ kind: 'timestamp', label: tMatch[1], seconds: sec });
      } else {
        segments.push({ kind: 'text', value: tMatch[1] });
      }
      tLast = tsRegex.lastIndex;
    }
    if (tLast < chunk.length) {
      segments.push({ kind: 'text', value: chunk.slice(tLast) });
    }
  };

  const pushFormattedChunk = (chunk: string) => {
    const mdRegex =
      /(\*\*([^*\n]+)\*\*|__([^_\n]+)__|\*([^*\n]+)\*|_([^_\n]+)_|~~([^~\n]+)~~|`([^`\n]+)`)/g;
    let mLast = 0;
    let mMatch: RegExpExecArray | null;
    while ((mMatch = mdRegex.exec(chunk)) !== null) {
      if (mMatch.index > mLast) {
        pushTextWithTimestamps(chunk.slice(mLast, mMatch.index));
      }
      if (mMatch[2] || mMatch[3]) {
        segments.push({ kind: 'bold', value: mMatch[2] || mMatch[3] });
      } else if (mMatch[4] || mMatch[5]) {
        segments.push({ kind: 'italic', value: mMatch[4] || mMatch[5] });
      } else if (mMatch[6]) {
        segments.push({ kind: 'strike', value: mMatch[6] });
      } else if (mMatch[7]) {
        segments.push({ kind: 'code', value: mMatch[7] });
      }
      mLast = mdRegex.lastIndex;
    }
    if (mLast < chunk.length) {
      pushTextWithTimestamps(chunk.slice(mLast));
    }
  };

  while ((match = blockRegex.exec(normalized)) !== null) {
    if (match.index > lastIdx) {
      pushFormattedChunk(normalized.slice(lastIdx, match.index));
    }
    if (match[2] !== undefined) {
      const inner = match[2].trim();
      if (inner) segments.push({ kind: 'spoiler', value: inner });
    } else if (match[3]) {
      segments.push({ kind: 'image', src: match[3].trim() });
    }
    lastIdx = blockRegex.lastIndex;
  }

  if (lastIdx < normalized.length) {
    pushFormattedChunk(normalized.slice(lastIdx));
  }

  return segments;
}

function CommentAvatar({ uri, name, sizeClass = 'size-8' }: { uri?: string; name: string; sizeClass?: string }) {
  const initial = (name || '?').trim().charAt(0).toUpperCase() || '?';
  const bg = AVATAR_PALETTE[initial.charCodeAt(0) % AVATAR_PALETTE.length];

  if (uri) {
    return (
      <img
        src={uri}
        alt={name}
        loading="lazy"
        className={`${sizeClass} shrink-0 rounded-full object-cover bg-secondary`}
      />
    );
  }
  return (
    <span
      className={`${sizeClass} shrink-0 rounded-full grid place-items-center text-xs font-bold text-white select-none`}
      style={{ backgroundColor: bg }}
    >
      {initial}
    </span>
  );
}

function CommentBody({
  text,
  onSeekTimestamp,
}: {
  text: string;
  onSeekTimestamp: (seconds: number) => void;
}) {
  const [revealedSpoilers, setRevealedSpoilers] = useState<Record<number, boolean>>({});
  const segments = useMemo(() => tokenizeRichComment(text), [text]);

  if (segments.length === 0) return null;

  return (
    <div className="text-[0.84375rem] leading-[1.48] text-foreground/95 break-words whitespace-pre-line">
      {segments.map((seg, idx) => {
        if (seg.kind === 'image') {
          return (
            <img
              key={idx}
              src={seg.src}
              alt="Comment attachment"
              loading="lazy"
              className="mt-2 mb-1 block max-h-48 max-w-full rounded-lg object-contain bg-black/30"
            />
          );
        }
        if (seg.kind === 'timestamp') {
          return (
            <button
              key={idx}
              type="button"
              onClick={() => onSeekTimestamp(seg.seconds)}
              className="text-sky-400 underline underline-offset-2 hover:text-sky-300 font-medium cursor-pointer"
            >
              {seg.label}
            </button>
          );
        }
        if (seg.kind === 'bold') {
          return (
            <strong key={idx} className="font-semibold text-foreground">
              {seg.value}
            </strong>
          );
        }
        if (seg.kind === 'italic') {
          return (
            <em key={idx} className="italic">
              {seg.value}
            </em>
          );
        }
        if (seg.kind === 'strike') {
          return (
            <del key={idx} className="line-through text-muted-foreground">
              {seg.value}
            </del>
          );
        }
        if (seg.kind === 'code') {
          return (
            <code
              key={idx}
              className="rounded bg-foreground/10 px-1 py-0.5 font-mono text-[0.78rem]"
            >
              {seg.value}
            </code>
          );
        }
        if (seg.kind === 'spoiler') {
          const isOpen = Boolean(revealedSpoilers[idx]);
          return (
            <button
              key={idx}
              type="button"
              onClick={() =>
                setRevealedSpoilers((prev) => ({ ...prev, [idx]: !prev[idx] }))
              }
              className={`inline rounded-md px-1.5 py-0.5 text-left transition-all cursor-pointer ${isOpen
                  ? 'bg-foreground/10 text-foreground'
                  : 'bg-foreground/15 text-transparent blur-[4px] hover:blur-[2px] select-none'
                }`}
              title={isOpen ? 'Hide spoiler' : 'Reveal spoiler'}
            >
              {seg.value}
            </button>
          );
        }
        return <React.Fragment key={idx}>{seg.value}</React.Fragment>;
      })}
    </div>
  );
}

function CommentThreadItem({
  comment,
  depth = 0,
  downvotedIds,
  onToggleDownvote,
  onToggleLike,
  onToggleDislike,
  onDeleteComment,
  onLoadMoreReplies,
  onReply,
  onSeekTimestamp,
}: {
  comment: WatchCommentRow;
  depth?: number;
  downvotedIds: Record<string, boolean>;
  onToggleDownvote: (id: string) => void;
  onToggleLike: (id: string) => void;
  onToggleDislike?: (id: string) => void;
  onDeleteComment?: (id: string) => void;
  onLoadMoreReplies?: (commentId: string) => Promise<void>;
  onReply: (target: { id: string; name: string }) => void;
  onSeekTimestamp: (seconds: number) => void;
}) {
  const replies = comment.replies || [];
  // Only 1 top-level reply is expanded by default; nested threads start collapsed.
  const defaultVisibleReplies = depth === 0 ? 1 : 0;
  const [visibleReplies, setVisibleReplies] = useState(defaultVisibleReplies);
  const [loadingReplies, setLoadingReplies] = useState(false);

  useEffect(() => {
    setVisibleReplies(defaultVisibleReplies);
  }, [comment.id, defaultVisibleReplies]);

  const shownReplies = replies.slice(0, visibleReplies);
  const hiddenLocalCount = Math.max(0, replies.length - shownReplies.length);
  const hasRemoteMore = Boolean(comment.hasMoreReplies && onLoadMoreReplies);
  const canExpandMore = hiddenLocalCount > 0 || hasRemoteMore;
  const totalHiddenHint = Math.max(
    hiddenLocalCount,
    Math.max(0, (comment.replyCount || 0) - shownReplies.length)
  );
  const canCollapseReplies =
    visibleReplies > defaultVisibleReplies && shownReplies.length > defaultVisibleReplies;

  const likes = Math.max(0, comment.likeCount || 0);
  const isDisvoted =
    comment.source === 'tac' ? Boolean(comment.isDisliked) : Boolean(downvotedIds[comment.id]);
  const dislikes =
    comment.source === 'tac'
      ? Math.max(0, comment.dislikeCount || 0)
      : isDisvoted
        ? 1
        : 0;
  const edited =
    Boolean(comment.updatedAt && comment.createdAt && comment.updatedAt - comment.createdAt > 120);

  return (
    <div className="relative">
      <div className="flex items-start gap-2.5">
        <CommentAvatar
          uri={comment.photoURL}
          name={comment.displayName}
          sizeClass={depth > 0 ? 'size-7' : 'size-8'}
        />

        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-1.5 text-xs leading-snug">
            <span className="font-bold text-foreground truncate max-w-[180px]">
              {comment.displayName}
            </span>
            <span className="text-muted-foreground/75">•</span>
            <span className="text-muted-foreground text-[0.75rem]">
              {formatRelativeAge(comment.createdAt)}
            </span>
            {edited && (
              <span className="text-muted-foreground/80 text-[0.7rem]">
                Edited {formatRelativeAge(comment.updatedAt)}
              </span>
            )}
          </div>

          <CommentBody text={comment.text} onSeekTimestamp={onSeekTimestamp} />

          {/* kaizoku-style compact inline action bar: 👍 count  👎  ↩ Reply */}
          <div className="flex items-center gap-4 pt-1 text-xs text-muted-foreground">
            <button
              type="button"
              onClick={() => onToggleLike(comment.id)}
              className={`inline-flex items-center gap-1.5 transition-colors cursor-pointer ${comment.isLiked
                  ? 'text-foreground font-semibold'
                  : 'hover:text-foreground'
                }`}
              aria-pressed={Boolean(comment.isLiked)}
              aria-label="Upvote comment"
            >
              <ThumbsUp className="size-3.5" />
              {likes > 0 && <span className="tabular-nums text-[0.75rem]">{likes}</span>}
            </button>

            <button
              type="button"
              onClick={() =>
                comment.source === 'tac' && onToggleDislike
                  ? onToggleDislike(comment.id)
                  : onToggleDownvote(comment.id)
              }
              className={`inline-flex items-center gap-1 transition-colors cursor-pointer ${isDisvoted ? 'text-rose-400 font-semibold' : 'hover:text-foreground'
                }`}
              aria-pressed={isDisvoted}
              aria-label="Downvote comment"
            >
              <ThumbsDown className="size-3.5" />
              {dislikes > 0 && <span className="tabular-nums text-[0.75rem]">{dislikes}</span>}
            </button>

            <button
              type="button"
              onClick={() => onReply({ id: comment.id, name: comment.displayName })}
              className="inline-flex items-center gap-1.5 font-medium hover:text-foreground transition-colors cursor-pointer"
            >
              <CornerUpLeft className="size-3.5" />
              <span>Reply</span>
            </button>

            {comment.isMine && onDeleteComment && (
              <button
                type="button"
                onClick={() => onDeleteComment(comment.id)}
                className="inline-flex items-center gap-1 text-muted-foreground hover:text-rose-400 transition-colors cursor-pointer ml-auto"
                aria-label="Delete comment"
              >
                <Trash2 className="size-3.5" />
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Curved Thread Connector Lines & Nested Replies */}
      {(replies.length > 0 || hasRemoteMore) && depth < 3 && (
        <div className="relative mt-2.5 pl-9 space-y-2.5">
          {shownReplies.map((child, idx) => {
            const hasSpineAfter = idx < shownReplies.length - 1 || canExpandMore;
            return (
              <div key={child.id} className="relative">
                {hasSpineAfter && (
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute -top-2.5 -bottom-2.5 -left-[20px] w-px bg-foreground/[0.15]"
                  />
                )}
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute -top-2.5 -left-[20px] h-[24px] w-[16px] rounded-bl-xl border-b border-l border-foreground/[0.15]"
                />
                <CommentThreadItem
                  comment={child}
                  depth={depth + 1}
                  downvotedIds={downvotedIds}
                  onToggleDownvote={onToggleDownvote}
                  onToggleLike={onToggleLike}
                  onToggleDislike={onToggleDislike}
                  onDeleteComment={onDeleteComment}
                  onLoadMoreReplies={onLoadMoreReplies}
                  onReply={onReply}
                  onSeekTimestamp={onSeekTimestamp}
                />
              </div>
            );
          })}

          {(canExpandMore || canCollapseReplies) && (
            <div className="relative pt-0.5 flex flex-wrap items-center gap-3">
              <span
                aria-hidden="true"
                className="pointer-events-none absolute -top-2.5 -left-[20px] h-[20px] w-[16px] rounded-bl-xl border-b border-l border-foreground/[0.15]"
              />
              {canExpandMore && (
                <button
                  type="button"
                  disabled={loadingReplies}
                  onClick={async () => {
                    if (hiddenLocalCount > 0) {
                      setVisibleReplies((c) => c + 5);
                      return;
                    }
                    if (hasRemoteMore && onLoadMoreReplies) {
                      setLoadingReplies(true);
                      try {
                        await onLoadMoreReplies(comment.id);
                        setVisibleReplies((c) => c + 10);
                      } finally {
                        setLoadingReplies(false);
                      }
                    }
                  }}
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground hover:text-foreground cursor-pointer py-0.5 disabled:opacity-50"
                >
                  {loadingReplies ? (
                    <Loader2 className="size-3.5 animate-spin" />
                  ) : (
                    <PlusCircle className="size-3.5" />
                  )}
                  <span>
                    {visibleReplies === 0
                      ? `View ${totalHiddenHint || 1} ${totalHiddenHint === 1 ? 'reply' : 'replies'}`
                      : `View More (${Math.max(1, totalHiddenHint)})`}
                  </span>
                </button>
              )}
              {canCollapseReplies && (
                <button
                  type="button"
                  onClick={() => setVisibleReplies(defaultVisibleReplies)}
                  className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground/80 hover:text-foreground cursor-pointer py-0.5"
                >
                  <ChevronUp className="size-3.5" />
                  <span>{defaultVisibleReplies === 0 ? 'Hide replies' : 'Show less'}</span>
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function CommentsSkeletonList() {
  return (
    <div aria-label="Loading comments" className="space-y-4 py-1">
      {[0, 1, 2].map((idx) => (
        <div key={idx} className="flex items-start gap-2.5">
          <div className="size-8 shrink-0 rounded-full skeleton" />
          <div className="flex-1 space-y-2 pt-0.5">
            <div className="h-3.5 w-32 rounded-full skeleton" />
            <div className="h-3.5 w-full rounded-full skeleton" />
            <div className="h-3.5 w-4/5 rounded-full skeleton" />
          </div>
        </div>
      ))}
    </div>
  );
}

function TheAnimeCommunityEmbed({
  animeId,
  malId,
  currentEp,
  commentScope,
  theme,
  retryKey,
  onSeekTimestamp,
  onUnavailable,
}: {
  animeId: number;
  malId?: number | null;
  currentEp: number;
  commentScope: 'anime' | 'episode';
  theme?: string;
  retryKey: number;
  onSeekTimestamp: (seconds: number) => void;
  onUnavailable: () => void;
}) {
  const [embedStatus, setEmbedStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [hasHeight, setHasHeight] = useState(false);
  const resolvedRef = useRef(false);
  const timerRef = useRef<number | null>(null);
  const onSeekRef = useRef(onSeekTimestamp);
  onSeekRef.current = onSeekTimestamp;
  const onUnavailableRef = useRef(onUnavailable);
  onUnavailableRef.current = onUnavailable;

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== 'https://theanimecommunity.com') return;
      const data = event.data;
      if (!data || typeof data !== 'object') return;
      if (data.type === 'anime-community:ready') {
        setEmbedStatus('ready');
      } else if (data.type === 'anime-community:resize') {
        const h = Number(data.height);
        if (Number.isFinite(h) && h > 0) {
          resolvedRef.current = true;
          if (timerRef.current !== null) {
            window.clearTimeout(timerRef.current);
            timerRef.current = null;
          }
          setHasHeight(true);
          setEmbedStatus('ready');
        }
      } else if (data.type === 'TAC-TIMESTAMP-CLICK') {
        const sec = Number(data.time);
        if (Number.isFinite(sec) && sec >= 0) {
          onSeekRef.current(Math.floor(sec));
        }
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, []);

  useLayoutEffect(() => {
    if (!animeId) return;
    let cancelled = false;
    resolvedRef.current = false;
    setEmbedStatus('loading');
    setHasHeight(false);

    const buildConfig = () => {
      const isDark = document.documentElement.classList.contains('dark');
      return {
        ...(malId ? { MAL_ID: String(malId) } : {}),
        AniList_ID: String(animeId),
        // The Anime Community expects "0" for overall anime discussion and 1..N for episodes.
        episodeChapterNumber: commentScope === 'episode' ? String(currentEp) : '0',
        mediaType: 'anime' as const,
        removeBorder: 'true',
        removePadding: 'true',
        colorScheme: isDark
          ? {
            backgroundColor: 'transparent',
            primaryColor: '#f5f5f5',
            primaryTextColor: '#e8e8e8',
            strongTextColor: '#ffffff',
            dropDownTextColor: '#e8e8e8',
            secondaryTextColor: '#a8a8a8',
            iconColor: '#a8a8a8',
            accentColor: 'rgba(245, 245, 245, 0.12)',
          }
          : {
            backgroundColor: 'transparent',
            primaryColor: '#202020',
            primaryTextColor: '#222222',
            strongTextColor: '#111111',
            dropDownTextColor: '#222222',
            secondaryTextColor: '#595959',
            iconColor: '#595959',
            accentColor: 'rgba(32, 32, 32, 0.14)',
          },
        customCSS: `
          .mantine-Paper-root {
            border-radius: 16px;
          }
          .mantine-Avatar-root {
            border-radius: 9999px;
          }
          .mantine-Button-root {
            border-radius: 999px;
          }
        `,
      };
    };

    const mountOrReload = () => {
      window.theAnimeCommunityConfig = buildConfig();
      const container = document.getElementById('anime-community-comment-section');
      if (!container) return;

      if (typeof window.theAnimeCommunity?.reload === 'function') {
        window.theAnimeCommunity.reload();
        return;
      }

      const scriptId = 'anime-community-script';
      let script = document.getElementById(scriptId) as HTMLScriptElement | null;
      if (!script) {
        script = document.createElement('script');
        script.id = scriptId;
        script.src = 'https://theanimecommunity.com/embed.js';
        script.async = true;
        script.addEventListener('load', () => {
          if (!cancelled && typeof window.theAnimeCommunity?.reload === 'function') {
            window.theAnimeCommunityConfig = buildConfig();
            const currentContainer = document.getElementById('anime-community-comment-section');
            if (currentContainer && !currentContainer.querySelector('iframe')) {
              window.theAnimeCommunity.reload();
            }
          }
        });
        script.addEventListener('error', () => {
          if (cancelled || resolvedRef.current) return;
          resolvedRef.current = true;
          setEmbedStatus('error');
          onUnavailableRef.current();
        });
        document.head.appendChild(script);
      } else {
        script.addEventListener(
          'load',
          () => {
            if (!cancelled && typeof window.theAnimeCommunity?.reload === 'function') {
              window.theAnimeCommunityConfig = buildConfig();
              window.theAnimeCommunity.reload();
            }
          },
          { once: true }
        );
      }
    };

    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      if (!cancelled && !resolvedRef.current) {
        resolvedRef.current = true;
        setEmbedStatus('error');
        onUnavailableRef.current();
      }
    }, 15000);

    mountOrReload();

    return () => {
      cancelled = true;
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      const container = document.getElementById('anime-community-comment-section') as
        | (HTMLElement & { __animeCommunityUnmount?: () => void })
        | null;
      container?.__animeCommunityUnmount?.();
    };
  }, [animeId, malId, currentEp, commentScope, theme, retryKey]);

  return (
    <div className="space-y-2">
      {!hasHeight && embedStatus !== 'error' && <CommentsSkeletonList />}
      <div
        id="anime-community-comment-section"
        className={
          hasHeight
            ? 'min-h-[260px] rounded-[var(--tv-radius-card)] overflow-hidden'
            : 'min-h-[220px] rounded-[var(--tv-radius-card)] overflow-hidden'
        }
      />
    </div>
  );
}

export function WatchComments({
  animeId,
  malId = null,
  currentEp,
  currentTimeSec = 0,
  theme,
  isNative = false,
  commentScope,
  onChangeScope,
  commentSource,
  onChangeCommentSource,
  sortMode,
  onChangeSortMode,
  comments,
  totalCount,
  hasMore,
  loading,
  loadingMore = false,
  posting,
  commentText,
  onChangeCommentText,
  spoilerTag,
  onChangeSpoilerTag,
  replyingTo,
  onReply,
  onSubmitComment,
  onToggleLike,
  onToggleDislike,
  onDeleteComment,
  onLoadMoreReplies,
  onSeekTimestamp,
  onLoadMore,
  onConnectAniList,
  anilistUser,
  tacUser,
  onConnectCommunity,
  onSignOutCommunity,
  mobileOpen,
  onOpenMobileDrawer,
  onCloseMobileDrawer,
  onExpandedChange,
  drawerTop,
}: WatchCommentsProps) {
  const [useWebWidget, setUseWebWidget] = useState(false);
  const [tacFallbackReason, setTacFallbackReason] = useState<string | null>(null);
  const [tacRetryKey, setTacRetryKey] = useState(0);
  const [isDesktopViewport, setIsDesktopViewport] = useState(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(min-width: 900px)').matches
      : true
  );
  const [sortMenuOpen, setSortMenuOpen] = useState(false);
  const [visibleRootCount, setVisibleRootCount] = useState(10);
  const [downvotedIds, setDownvotedIds] = useState<Record<string, boolean>>({});
  const [drawerDragY, setDrawerDragY] = useState(0);
  const [infoPanel, setInfoPanel] = useState<'rules' | 'faq' | null>(null);
  const [imagePickerOpen, setImagePickerOpen] = useState(false);
  const [imageUrlDraft, setImageUrlDraft] = useState('');

  const sortMenuRef = useRef<HTMLDivElement | null>(null);
  const mobileInputRef = useRef<HTMLInputElement | null>(null);
  const desktopInputRef = useRef<HTMLInputElement | null>(null);
  const dragStartYRef = useRef<number | null>(null);
  const scrollBodyRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(min-width: 900px)');
    const update = () => setIsDesktopViewport(mq.matches);
    update();
    mq.addEventListener('change', update);
    return () => mq.removeEventListener('change', update);
  }, []);

  useEffect(() => {
    setVisibleRootCount(10);
  }, [commentScope, currentEp]);

  useEffect(() => {
    setTacFallbackReason(null);
  }, [animeId, currentEp, commentScope]);

  useEffect(() => {
    if (!mobileOpen) {
      setDrawerDragY(0);
      setSortMenuOpen(false);
    }
  }, [mobileOpen]);

  useEffect(() => {
    onExpandedChange?.(false);
  }, [mobileOpen, onExpandedChange]);

  useEffect(() => {
    if (!sortMenuOpen) return;
    const closeOutside = (e: MouseEvent) => {
      if (!sortMenuRef.current?.contains(e.target as Node)) {
        setSortMenuOpen(false);
      }
    };
    window.addEventListener('mousedown', closeOutside);
    return () => window.removeEventListener('mousedown', closeOutside);
  }, [sortMenuOpen]);

  const sortedComments = useMemo(() => {
    if (commentSource === 'community' && isNative) {
      return comments;
    }
    const copy = [...comments];
    if (sortMode === 'top' || sortMode === 'best') {
      copy.sort(
        (a, b) =>
          (b.likeCount || 0) - (a.likeCount || 0) ||
          (b.createdAt || 0) - (a.createdAt || 0)
      );
    } else if (sortMode === 'newest') {
      copy.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
    } else {
      copy.sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
    }
    return copy;
  }, [comments, commentSource, isNative, sortMode]);

  const displayedComments =
    commentSource === 'community' && isNative
      ? sortedComments
      : sortedComments.slice(0, visibleRootCount);
  const hasMoreLocal =
    commentSource === 'community' && isNative
      ? false
      : sortedComments.length > visibleRootCount;
  const effectiveCount = totalCount > 0 ? totalCount : comments.length;
  const sortLabel =
    sortMode === 'best'
      ? 'Best'
      : sortMode === 'top'
        ? 'Top'
        : sortMode === 'newest'
          ? 'New'
          : 'Old';

  const handleToggleDownvote = (id: string) => {
    setDownvotedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const activeAccount = commentSource === 'community' ? tacUser : anilistUser;

  const handleReplyAction = (target: { id: string; name: string }) => {
    if (commentSource === 'community') {
      if (!tacUser) {
        onConnectCommunity?.('login');
        return;
      }
    } else if (!anilistUser) {
      onConnectAniList();
      return;
    }
    onReply(target);
    window.setTimeout(() => {
      if (mobileOpen) mobileInputRef.current?.focus();
      else desktopInputRef.current?.focus();
    }, 50);
  };

  const activeInputRef = mobileOpen && !isDesktopViewport ? mobileInputRef : desktopInputRef;

  const insertFormatSnippet = (prefix: string, suffix = '', fallback = '') => {
    const el = activeInputRef.current;
    const start = el?.selectionStart ?? commentText.length;
    const end = el?.selectionEnd ?? commentText.length;
    const selected = commentText.slice(start, end) || fallback;
    const needsSpace =
      !suffix && start > 0 && commentText[start - 1] !== ' ' && commentText[start - 1] !== '\n'
        ? ' '
        : '';
    const nextValue =
      commentText.slice(0, start) + needsSpace + prefix + selected + suffix + commentText.slice(end);
    onChangeCommentText(nextValue);
    window.setTimeout(() => {
      if (!el) return;
      el.focus();
      const cursorPos = start + needsSpace.length + prefix.length + selected.length;
      el.setSelectionRange?.(cursorPos, cursorPos);
    }, 20);
  };

  const handleAttachImage = () => {
    const cleanUrl = imageUrlDraft.trim();
    if (!/^https?:\/\//i.test(cleanUrl)) return;
    insertFormatSnippet(`img220(${cleanUrl}) `, '', '');
    setImageUrlDraft('');
    setImagePickerOpen(false);
  };

  const showTacEmbed =
    commentSource === 'community' &&
    (!isNative || useWebWidget) &&
    !tacFallbackReason &&
    Boolean(animeId);

  const availableSortModes: CommentSortMode[] =
    commentSource === 'community'
      ? ['top', 'best', 'newest', 'oldest']
      : ['top', 'newest', 'oldest'];

  const renderFeedBody = (isMobileDrawer: boolean, shouldMountEmbed: boolean) => (
    <div className="space-y-3">
      {/* Scope Segmented Switcher (Anime left | Ep X right — exact kaizoku.cx layout) */}
      <SlidingPill className="tv-segmented tv-compact-glass w-full">
        <button
          type="button"
          aria-pressed={commentScope === 'anime'}
          onClick={() => onChangeScope('anime')}
          className="flex-1 !min-h-10 !text-[0.875rem] !font-semibold"
        >
          <MessagesSquare className="size-4 shrink-0" />
          <span>Anime</span>
        </button>
        <button
          type="button"
          aria-pressed={commentScope === 'episode'}
          onClick={() => onChangeScope('episode')}
          className="flex-1 !min-h-10 !text-[0.875rem] !font-semibold"
        >
          <MessageSquare className="size-4 shrink-0" />
          <span>Ep {currentEp}</span>
        </button>
      </SlidingPill>

      {/* Source Switcher (The Anime Community vs AniList Threads) */}
      <div className="flex items-center justify-between gap-2 text-xs">
        <div className="inline-flex items-center rounded-full border border-white/12 bg-foreground/[0.04] p-0.5">
          <button
            type="button"
            onClick={() => {
              onChangeCommentSource('community');
              setUseWebWidget(false);
              if (tacFallbackReason) {
                setTacFallbackReason(null);
                setTacRetryKey((k) => k + 1);
              }
            }}
            className={`rounded-full px-2.5 py-1 text-[0.7rem] font-semibold transition-colors cursor-pointer ${commentSource === 'community' && !tacFallbackReason
                ? 'bg-primary text-primary-foreground'
                : 'text-muted-foreground hover:text-foreground'
              }`}
          >
            Community{commentSource === 'community' && effectiveCount > 0 ? ` (${effectiveCount})` : ''}
          </button>
          <button
            type="button"
            onClick={() => {
              setTacFallbackReason(null);
              setUseWebWidget(false);
              onChangeCommentSource('anilist');
            }}
            className={`rounded-full px-2.5 py-1 text-[0.7rem] font-semibold transition-colors cursor-pointer ${commentSource === 'anilist' || Boolean(tacFallbackReason)
                ? 'bg-primary text-primary-foreground'
                : 'text-muted-foreground hover:text-foreground'
              }`}
          >
            AniList{commentSource === 'anilist' && effectiveCount > 0 ? ` (${effectiveCount})` : ''}
          </button>
        </div>

        <div className="flex items-center gap-1.5">
          {commentSource === 'community' && isNative && !tacFallbackReason && (
            <button
              type="button"
              onClick={() => setUseWebWidget((v) => !v)}
              className={`rounded-full border px-2.5 py-1 text-[0.68rem] font-medium transition-colors cursor-pointer ${
                useWebWidget
                  ? 'border-white/25 bg-foreground/[0.14] text-foreground'
                  : 'border-white/12 bg-foreground/[0.04] text-muted-foreground hover:text-foreground'
              }`}
              title="Switch between integrated UI and embedded web widget"
            >
              {useWebWidget ? 'Native UI' : 'Web Widget'}
            </button>
          )}

          {tacFallbackReason && (
            <button
              type="button"
              onClick={() => {
                setTacFallbackReason(null);
                onChangeCommentSource('community');
                setUseWebWidget(false);
                setTacRetryKey((k) => k + 1);
              }}
              className="inline-flex items-center gap-1 rounded-full border border-white/15 bg-foreground/[0.06] px-2.5 py-1 text-[0.7rem] font-medium text-foreground hover:bg-foreground/[0.12] cursor-pointer"
            >
              <RotateCcw className="size-3" />
              <span>Retry</span>
            </button>
          )}
        </div>
      </div>

      {tacFallbackReason && (
        <div className="rounded-xl border border-amber-400/20 bg-amber-500/10 px-3 py-2 text-[0.72rem] text-foreground/85 leading-relaxed">
          {tacFallbackReason}
        </div>
      )}

      {showTacEmbed ? (
        shouldMountEmbed ? (
          <TheAnimeCommunityEmbed
            animeId={animeId}
            malId={malId}
            currentEp={currentEp}
            commentScope={commentScope}
            theme={theme}
            retryKey={tacRetryKey}
            onSeekTimestamp={onSeekTimestamp}
            onUnavailable={() => {
              if (isNative) {
                setUseWebWidget(false);
              } else {
                setTacFallbackReason(
                  'The Anime Community widget is unavailable in this view. Switched to AniList comments.'
                );
              }
            }}
          />
        ) : (
          <CommentsSkeletonList />
        )
      ) : (
        <>
          {/* Utility / Auth Bar + Divider */}
          <div className="flex items-center justify-between gap-2 border-b border-foreground/10 pb-2.5 text-xs">
            <div className="flex items-center gap-3 text-muted-foreground">
              <button
                type="button"
                onClick={() => setInfoPanel((v) => (v === 'rules' ? null : 'rules'))}
                className={`hover:text-foreground transition-colors cursor-pointer ${infoPanel === 'rules' ? 'text-foreground font-semibold' : ''
                  }`}
              >
                Rules
              </button>
              <button
                type="button"
                onClick={() => setInfoPanel((v) => (v === 'faq' ? null : 'faq'))}
                className={`inline-flex items-center gap-1 hover:text-foreground transition-colors cursor-pointer ${infoPanel === 'faq' ? 'text-foreground font-semibold' : ''
                  }`}
              >
                <HelpCircle className="size-3.5" />
                <span>FAQ</span>
              </button>
            </div>

            {commentSource === 'community' ? (
              !tacUser ? (
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => onConnectCommunity?.('login')}
                    className="tv-control rounded-lg bg-primary px-2.5 py-1.5 text-xs font-semibold text-primary-foreground cursor-pointer"
                  >
                    Log In
                  </button>
                  <button
                    type="button"
                    onClick={() => onConnectCommunity?.('register')}
                    className="tv-control rounded-lg border border-white/15 bg-foreground/[0.06] px-2.5 py-1.5 text-xs font-semibold text-foreground cursor-pointer"
                  >
                    Sign Up
                  </button>
                </div>
              ) : (
                <div className="flex items-center gap-2 text-muted-foreground">
                  {tacUser.avatarUrl && (
                    <img
                      src={tacUser.avatarUrl}
                      alt={tacUser.username}
                      className="size-5 rounded-full object-cover"
                    />
                  )}
                  <span className="font-semibold text-foreground truncate max-w-[110px]">
                    {tacUser.username}
                  </span>
                  {onSignOutCommunity && (
                    <button
                      type="button"
                      onClick={onSignOutCommunity}
                      className="text-[0.68rem] text-muted-foreground hover:text-foreground cursor-pointer"
                    >
                      Sign out
                    </button>
                  )}
                </div>
              )
            ) : !anilistUser ? (
              <button
                type="button"
                onClick={onConnectAniList}
                className="tv-control rounded-lg bg-primary px-3 py-1.5 text-xs font-semibold text-primary-foreground cursor-pointer"
              >
                Connect AniList
              </button>
            ) : (
              <div className="flex items-center gap-1.5 text-muted-foreground">
                {anilistUser.avatar?.medium && (
                  <img
                    src={anilistUser.avatar.medium}
                    alt={anilistUser.name}
                    className="size-5 rounded-full object-cover"
                  />
                )}
                <span className="font-semibold text-foreground truncate max-w-[120px]">
                  {anilistUser.name}
                </span>
              </div>
            )}
          </div>

          {infoPanel === 'rules' && (
            <div className="rounded-xl border border-white/10 bg-foreground/[0.04] px-3 py-2 text-[0.75rem] text-muted-foreground leading-relaxed">
              Be respectful and tag episode plot points using the Spoiler button (~!spoiler!~). Avoid spam or untagged manga spoilers.
            </div>
          )}

          {infoPanel === 'faq' && (
            <div className="rounded-xl border border-white/10 bg-foreground/[0.04] px-3 py-2 text-[0.75rem] text-muted-foreground leading-relaxed">
              Tap timestamps like <span className="text-sky-400 underline">07:00</span> to jump directly in the video. Use the toolbar for bold, italic, spoilers, current timestamp, or GIF/image URLs.
            </div>
          )}

          {/* Count & Sort Row */}
          <div className="flex items-center justify-between gap-2">
            <span className="text-[0.8125rem] font-medium text-muted-foreground tabular-nums">
              {effectiveCount} {effectiveCount === 1 ? 'Comment' : 'Comments'}
            </span>

            <div ref={sortMenuRef} className="relative flex items-center gap-2 text-xs">
              <span className="text-muted-foreground">Sort By:</span>
              <button
                type="button"
                onClick={() => setSortMenuOpen((v) => !v)}
                aria-expanded={sortMenuOpen}
                className="tv-control inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-foreground/[0.05] px-2.5 py-1 text-xs font-medium text-foreground hover:bg-foreground/[0.09] cursor-pointer"
              >
                <span>{sortLabel}</span>
                <ChevronsUpDown className="size-3.5 text-muted-foreground" />
              </button>

              {sortMenuOpen && (
                <div
                  data-state="open"
                  className="tv-menu tv-frosted-menu absolute right-0 top-[calc(100%+0.35rem)] z-30 min-w-[126px] rounded-xl p-1 text-xs"
                >
                  {availableSortModes.map((mode) => (
                    <button
                      key={mode}
                      type="button"
                      onClick={() => {
                        onChangeSortMode(mode);
                        setSortMenuOpen(false);
                      }}
                      className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left font-medium capitalize hover:bg-accent cursor-pointer"
                    >
                      <span>{mode === 'newest' ? 'New' : mode === 'oldest' ? 'Old' : mode}</span>
                      {sortMode === mode && <Check className="size-3.5" />}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Signed-Out Prompt OR Authenticated Rich Composer */}
          {!activeAccount ? (
            <div className="flex flex-wrap items-center justify-between gap-2 py-1">
              <button
                type="button"
                onClick={() =>
                  commentSource === 'community' ? onConnectCommunity?.('login') : onConnectAniList()
                }
                className="text-left text-[0.875rem] font-medium text-foreground/85 hover:text-foreground transition-colors cursor-pointer"
              >
                {commentSource === 'community'
                  ? 'Log in to The Anime Community to comment'
                  : 'Connect AniList to comment'}
              </button>
              {commentSource === 'community' && anilistUser && (
                <button
                  type="button"
                  onClick={() => onChangeCommentSource('anilist')}
                  className="tv-control rounded-full bg-[#02a9ff]/15 px-3 py-1 text-xs font-semibold text-[#38bdf8] hover:bg-[#02a9ff]/25 cursor-pointer"
                >
                  Use AniList ({anilistUser.name})
                </button>
              )}
            </div>
          ) : (
            <form onSubmit={onSubmitComment} className="space-y-2">
              {replyingTo && (
                <div className="flex items-center justify-between rounded-xl bg-foreground/[0.06] px-3 py-1.5 text-xs">
                  <span className="truncate">
                    Replying to <strong>{replyingTo.name}</strong>
                  </span>
                  <button
                    type="button"
                    onClick={() => onReply(null)}
                    className="text-muted-foreground hover:text-foreground cursor-pointer shrink-0 ml-2"
                  >
                    Cancel
                  </button>
                </div>
              )}
              <div className="flex items-center gap-2 rounded-full border border-white/12 bg-foreground/[0.05] px-3 py-1.5 focus-within:border-white/30">
                <input
                  ref={isMobileDrawer ? mobileInputRef : desktopInputRef}
                  type="text"
                  value={commentText}
                  onChange={(e) => onChangeCommentText(e.target.value)}
                  placeholder={
                    replyingTo
                      ? `Reply to ${replyingTo.name}...`
                      : `Add comment on ${commentScope === 'episode' ? `Ep ${currentEp}` : 'Anime'}...`
                  }
                  className="h-8 min-w-0 flex-1 bg-transparent text-xs sm:text-sm text-foreground placeholder:text-muted-foreground outline-none"
                />
                <button
                  type="button"
                  onClick={() => onChangeSpoilerTag(!spoilerTag)}
                  title="Mark whole comment as spoiler"
                  aria-pressed={spoilerTag}
                  className={`grid size-7 shrink-0 place-items-center rounded-full transition-colors cursor-pointer ${spoilerTag
                      ? 'bg-amber-400/20 text-amber-300'
                      : 'text-muted-foreground hover:text-foreground'
                    }`}
                >
                  <EyeOff className="size-3.5" />
                </button>
                <button
                  type="submit"
                  disabled={posting || !commentText.trim()}
                  aria-label="Post comment"
                  className="tv-control grid size-8 shrink-0 place-items-center rounded-full bg-primary text-primary-foreground cursor-pointer disabled:opacity-45"
                >
                  {posting ? <Loader2 className="size-3.5 animate-spin" /> : <Send className="size-3.5" />}
                </button>
              </div>

              {/* Compact Rich Formatting Toolbar */}
              <div className="flex flex-wrap items-center gap-1.5 px-1 text-[0.7rem] text-muted-foreground">
                <button
                  type="button"
                  onClick={() => insertFormatSnippet('**', '**', 'bold')}
                  title="Bold"
                  className="inline-flex items-center gap-1 rounded-full bg-foreground/[0.05] px-2 py-1 hover:bg-foreground/[0.1] hover:text-foreground cursor-pointer"
                >
                  <Bold className="size-3" />
                </button>
                <button
                  type="button"
                  onClick={() => insertFormatSnippet('*', '*', 'italic')}
                  title="Italic"
                  className="inline-flex items-center gap-1 rounded-full bg-foreground/[0.05] px-2 py-1 hover:bg-foreground/[0.1] hover:text-foreground cursor-pointer"
                >
                  <Italic className="size-3" />
                </button>
                <button
                  type="button"
                  onClick={() => insertFormatSnippet('~! ', ' !~', 'spoiler')}
                  title="Inline spoiler block"
                  className="inline-flex items-center gap-1 rounded-full bg-foreground/[0.05] px-2 py-1 hover:bg-foreground/[0.1] hover:text-foreground cursor-pointer"
                >
                  <EyeOff className="size-3" />
                  <span>Spoiler</span>
                </button>
                <button
                  type="button"
                  onClick={() => insertFormatSnippet(formatClockToken(currentTimeSec), ' ')}
                  title="Insert current playback timestamp"
                  className="inline-flex items-center gap-1 rounded-full bg-foreground/[0.05] px-2 py-1 text-sky-400 hover:bg-foreground/[0.1] cursor-pointer"
                >
                  <Clock className="size-3" />
                  <span>{formatClockToken(currentTimeSec)}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setImagePickerOpen((v) => !v)}
                  title="Embed GIF or image URL"
                  className={`inline-flex items-center gap-1 rounded-full px-2 py-1 cursor-pointer ${imagePickerOpen
                      ? 'bg-foreground/15 text-foreground'
                      : 'bg-foreground/[0.05] hover:bg-foreground/[0.1] hover:text-foreground'
                    }`}
                >
                  <ImageIcon className="size-3" />
                  <span>GIF / Img</span>
                </button>
              </div>

              {imagePickerOpen && (
                <div className="flex items-center gap-1.5 rounded-xl border border-white/12 bg-foreground/[0.04] px-2.5 py-1.5">
                  <input
                    type="url"
                    value={imageUrlDraft}
                    onChange={(e) => setImageUrlDraft(e.target.value)}
                    placeholder="Paste GIF or image URL (https://...)"
                    className="min-w-0 flex-1 bg-transparent text-xs text-foreground placeholder:text-muted-foreground outline-none"
                  />
                  <button
                    type="button"
                    onClick={handleAttachImage}
                    disabled={!/^https?:\/\//i.test(imageUrlDraft.trim())}
                    className="rounded-lg bg-primary px-2.5 py-1 text-[0.7rem] font-semibold text-primary-foreground disabled:opacity-40 cursor-pointer"
                  >
                    Insert
                  </button>
                </div>
              )}
            </form>
          )}

          {/* Threads List */}
          {loading ? (
            <CommentsSkeletonList />
          ) : displayedComments.length > 0 ? (
            <div className="space-y-4 pt-1">
              {displayedComments.map((c) => (
                <CommentThreadItem
                  key={c.id}
                  comment={c}
                  downvotedIds={downvotedIds}
                  onToggleDownvote={handleToggleDownvote}
                  onToggleLike={onToggleLike}
                  onToggleDislike={onToggleDislike}
                  onDeleteComment={onDeleteComment}
                  onLoadMoreReplies={onLoadMoreReplies}
                  onReply={handleReplyAction}
                  onSeekTimestamp={onSeekTimestamp}
                />
              ))}
            </div>
          ) : (
            <div className="py-6 text-center text-xs text-muted-foreground">
              {commentScope === 'episode'
                ? `No comments yet for Episode ${currentEp}.`
                : 'No comments yet for this anime.'}
            </div>
          )}

          {/* kaizoku-style View More + Footer Attribution Row */}
          <div className="flex items-center justify-between pt-2 border-t border-foreground/[0.08]">
            {hasMoreLocal || hasMore ? (
              <button
                type="button"
                disabled={loadingMore}
                onClick={() => {
                  if (hasMoreLocal) {
                    setVisibleRootCount((v) => v + 10);
                  } else {
                    onLoadMore();
                    setVisibleRootCount((v) => v + 10);
                  }
                }}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground hover:text-foreground cursor-pointer disabled:opacity-50"
              >
                {loadingMore ? (
                  <Loader2 className="size-3.5 animate-spin" />
                ) : (
                  <PlusCircle className="size-3.5" />
                )}
                <span>View More</span>
              </button>
            ) : (
              <span />
            )}

            <span className="text-xs font-bold tracking-tight text-foreground/85">
              {commentSource === 'community' ? 'THE ANIMECOMMUNITY' : 'AniList Community'}
            </span>
          </div>
        </>
      )}
    </div>
  );

  return (
    <>
      {/* ============================================================
          MOBILE COLLAPSED TRIGGER CARD (< 900px) — Exact kaizoku.cx
         ============================================================ */}
      <button
        type="button"
        onClick={() => onOpenMobileDrawer(false)}
        className="min-[900px]:hidden group w-full text-left tv-panel tv-watch-frosted tv-control p-3.5 grid gap-2.5 cursor-pointer"
      >
        <div className="flex items-baseline gap-2">
          <span className="text-base font-semibold tracking-tight text-foreground leading-6">
            Comments
          </span>
          {effectiveCount > 0 && (
            <span className="text-xs font-normal tabular-nums text-muted-foreground">
              {effectiveCount}
            </span>
          )}
        </div>

        <span className="flex min-h-[44px] w-full items-center gap-2 rounded-full border border-white/[0.06] bg-foreground/[0.05] px-3 text-[0.85rem] text-muted-foreground transition-colors group-hover:bg-foreground/[0.10]">
          <MessageSquare className="size-4 shrink-0" />
          <span>Add comment…</span>
        </span>
      </button>

      {/* ============================================================
          DESKTOP INLINE COMMENTS PANEL (>= 900px)
         ============================================================ */}
      <div className="hidden min-[900px]:block tv-panel tv-watch-frosted p-4 space-y-3.5">
        <div className="flex items-center gap-2">
          <MessageSquare className="size-4 text-muted-foreground" />
          <h3 className="font-bold text-base tracking-tight">
            Comments
            {effectiveCount > 0 && (
              <span className="ml-2 text-xs font-normal font-mono text-muted-foreground tabular-nums">
                {effectiveCount}
              </span>
            )}
          </h3>
        </div>
        {renderFeedBody(false, isDesktopViewport)}
      </div>

      {/* ============================================================
          MOBILE BOTTOM-SHEET COMMENTS DRAWER (< 900px)
         ============================================================ */}
      {mobileOpen && (
        <div
          role="presentation"
          className="fixed inset-0 z-[115] min-[900px]:hidden pointer-events-none"
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Comments"
            onClick={(e) => e.stopPropagation()}
            style={{
              top: drawerTop,
              left: '0.45rem',
              right: '0.45rem',
              bottom: 0,
              borderTopLeftRadius: 'var(--tv-radius-dialog)',
              borderTopRightRadius: 'var(--tv-radius-dialog)',
              transform: drawerDragY > 0 ? `translateY(${drawerDragY}px)` : undefined,
              transition:
                dragStartYRef.current === null
                  ? 'top 0.22s cubic-bezier(0.2, 0.9, 0.25, 1), left 0.22s cubic-bezier(0.2, 0.9, 0.25, 1), right 0.22s cubic-bezier(0.2, 0.9, 0.25, 1), border-radius 0.22s cubic-bezier(0.2, 0.9, 0.25, 1), transform 0.22s cubic-bezier(0.2, 0.9, 0.25, 1)'
                  : 'none',
            }}
            className="pointer-events-auto fixed tv-dialog-glass tv-modal tv-watch-drawer sheet-enter flex flex-col overflow-hidden shadow-[inset_0_1px_0_rgba(255,255,255,0.08),0_-12px_40px_rgba(0,0,0,0.34)]"
          >
            {/* Interactive Drag Handle & Header */}
            <div
              onTouchStart={(e) => {
                dragStartYRef.current = e.touches[0].clientY;
              }}
              onTouchMove={(e) => {
                if (dragStartYRef.current === null) return;
                const dy = e.touches[0].clientY - dragStartYRef.current;
                if (dy > 0) setDrawerDragY(dy);
              }}
              onTouchEnd={(e) => {
                const startY = dragStartYRef.current;
                dragStartYRef.current = null;
                const endY = e.changedTouches[0]?.clientY ?? startY ?? 0;
                const dy = startY !== null ? endY - startY : drawerDragY;
                if (dy > 75) {
                  onCloseMobileDrawer();
                }
                setDrawerDragY(0);
              }}
              className="relative shrink-0 touch-none select-none cursor-grab pt-[1.1rem] pr-[0.875rem] pb-[0.55rem] pl-4 flex items-center justify-between"
            >
              <span
                aria-hidden="true"
                className="absolute top-[0.45rem] left-1/2 -translate-x-1/2 h-1 w-8 rounded-full bg-muted-foreground/40"
              />
              <h2 className="text-[1.125rem] font-semibold leading-[1.6875rem] tracking-[-0.035em] text-foreground">
                Comments
              </h2>
              <button
                type="button"
                onClick={onCloseMobileDrawer}
                aria-label="Close comments"
                className="tv-glass tv-control grid size-10 place-items-center rounded-full cursor-pointer"
              >
                <X className="size-4" />
              </button>
            </div>

            {/* Scrollable Body (stays docked below the playing video like YouTube) */}
            <div
              ref={scrollBodyRef}
              className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-[0.875rem] pb-[calc(1rem+var(--tv-safe-bottom,0px))]"
            >
              {renderFeedBody(true, !isDesktopViewport)}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
