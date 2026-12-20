import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowBigUp,
  ArrowDown,
  ArrowUp,
  Check,
  ChevronDown,
  ChevronUp,
  Clock,
  CornerDownRight,
  Eye,
  Heart,
  Loader2,
  MessageSquare,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Search,
  Send,
  Settings,
  SlidersHorizontal,
  Trash2,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  createCommunityThreadWeb,
  deleteCommunityCommentWeb,
  fetchCommunityThreadCommentsWeb,
  fetchCommunityThreadsWeb,
  getDisplayTitle,
  replyCommunityThreadWeb,
  slugifyTitle,
  stripHtml,
  toggleCommunityCommentLikeWeb,
  toggleCommunityThreadLikeWeb,
  type CommunityCategory,
  type CommunityComment,
  type CommunityThread,
} from '../api/anilist';
import { HistoryCard } from '../components/HistoryCard';
import { CustomSelect } from '../components/ui/CustomSelect';
import { SlidingPill } from '../components/ui/SlidingPill';
import { useApp } from '../context/AppContext';
import { bridgeCall, isNativeWebView } from '../lib/nativeBridge';
import { GuestIcon } from '../components/kaizokuIcons';
import type { WatchlistStatus } from '../types/anime';

/* ==========================================================================
   /community — Live Discussion Feed (AniList Forum API, Zero Dummy Data)
   ========================================================================== */
const DEFAULT_THREAD_CATEGORIES: CommunityCategory[] = [
  { id: 1, name: 'Anime' },
  { id: 5, name: 'General' },
  { id: 7, name: 'Recommendations' },
  { id: 8, name: 'Release Discussion' },
  { id: 4, name: 'News' },
  { id: 9, name: 'Site Feedback' },
];

const WEB_AL_TOKEN_KEY = 'kaizoku_web_anilist_token_v1';

function getWebAnilistToken(): string | null {
  try {
    return localStorage.getItem(WEB_AL_TOKEN_KEY);
  } catch {
    return null;
  }
}

function formatThreadTimeAgo(unixSec: number): string {
  if (!unixSec) return '';
  const diff = Math.max(0, Math.floor(Date.now() / 1000) - unixSec);
  if (diff < 60) return 'just now';
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
  if (diff < 86400 * 30) return `${Math.floor(diff / 86400)}d ago`;
  return new Date(unixSec * 1000).toLocaleDateString();
}

function formatCommentText(rawHtml: string): string {
  const withBreaks = String(rawHtml || '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n\n');
  return stripHtml(withBreaks).replace(/\n{3,}/g, '\n\n').trim();
}

export function CommunityPage() {
  const { anilistUser, settings, openSettings } = useApp();
  const [selectedCatId, setSelectedCatId] = useState<number>(0);
  const [sort, setSort] = useState<'latest' | 'hot' | 'top'>('hot');
  const [searchQuery, setSearchQuery] = useState('');
  const [threads, setThreads] = useState<CommunityThread[]>([]);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [composerOpen, setComposerOpen] = useState(false);
  const [draftTitle, setDraftTitle] = useState('');
  const [draftBody, setDraftBody] = useState('');
  const [draftCatId, setDraftCatId] = useState<number>(1);
  const [posting, setPosting] = useState(false);

  const [expandedThreadId, setExpandedThreadId] = useState<number | null>(null);
  const [threadComments, setThreadComments] = useState<Record<number, CommunityComment[]>>({});
  const [commentsLoadingId, setCommentsLoadingId] = useState<number | null>(null);
  const [replyDrafts, setReplyDrafts] = useState<Record<number, string>>({});
  const [replyParent, setReplyParent] = useState<Record<number, { id: string; author: string } | null>>({});
  const [replyBusyId, setReplyBusyId] = useState<number | null>(null);

  const loadThreads = useCallback(
    async (targetPage: number, append: boolean) => {
      if (append) setLoadingMore(true);
      else setLoading(true);
      setErrorMsg(null);

      try {
        const res = isNativeWebView()
          ? await bridgeCall<{ threads: CommunityThread[]; hasMore: boolean }>(
              'COMMUNITY_FETCH_THREADS',
              {
                page: targetPage,
                perPage: 25,
                sort,
                categoryId: selectedCatId > 0 ? selectedCatId : null,
              }
            )
          : await fetchCommunityThreadsWeb({
              page: targetPage,
              perPage: 25,
              sort,
              categoryId: selectedCatId > 0 ? selectedCatId : null,
              token: getWebAnilistToken(),
            });

        const incoming = Array.isArray(res?.threads) ? res.threads : [];
        setThreads((prev) => {
          if (!append) return incoming;
          const seen = new Set(prev.map((t) => t.id));
          return [...prev, ...incoming.filter((t) => !seen.has(t.id))];
        });
        setPage(targetPage);
        setHasMore(Boolean(res?.hasMore));
      } catch (err: any) {
        setErrorMsg(err?.message || 'Unable to load community discussions right now.');
      } finally {
        setLoading(false);
        setLoadingMore(false);
      }
    },
    [sort, selectedCatId]
  );

  useEffect(() => {
    void loadThreads(1, false);
  }, [loadThreads]);

  const categories = useMemo(() => {
    const map = new Map<number, string>();
    for (const c of DEFAULT_THREAD_CATEGORIES) map.set(c.id, c.name);
    for (const t of threads) {
      for (const c of t.categories || []) {
        if (c?.id && c?.name && !map.has(c.id)) map.set(c.id, c.name);
      }
    }
    return Array.from(map.entries()).map(([id, name]) => ({ id, name }));
  }, [threads]);

  const visibleThreads = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return threads;
    return threads.filter((t) => {
      const mediaNames = (t.mediaCategories || [])
        .map((m) => m.title?.english || m.title?.romaji || '')
        .join(' ')
        .toLowerCase();
      return (
        t.title.toLowerCase().includes(q) ||
        t.body.toLowerCase().includes(q) ||
        (t.user?.name || '').toLowerCase().includes(q) ||
        mediaNames.includes(q)
      );
    });
  }, [threads, searchQuery]);

  const ensureAnilistSignedIn = (): string | null | undefined => {
    if (!anilistUser) {
      toast('Connect AniList to participate in Community', {
        action: {
          label: 'Connect',
          onClick: () => openSettings('accounts'),
        },
      });
      openSettings('accounts');
      return undefined;
    }
    if (!isNativeWebView()) {
      const token = getWebAnilistToken();
      if (!token) {
        openSettings('accounts');
        return undefined;
      }
      return token;
    }
    return null;
  };

  const handleToggleThreadLike = async (thread: CommunityThread) => {
    const token = ensureAnilistSignedIn();
    if (token === undefined) return;
    try {
      const updated = isNativeWebView()
        ? await bridgeCall<{ id: number; likeCount: number; isLiked: boolean }>(
            'COMMUNITY_TOGGLE_LIKE',
            { threadId: thread.id }
          )
        : await toggleCommunityThreadLikeWeb(thread.id, token!);
      setThreads((prev) =>
        prev.map((t) =>
          t.id === thread.id
            ? {
                ...t,
                likeCount: updated?.likeCount ?? t.likeCount,
                isLiked: updated?.isLiked ?? !t.isLiked,
              }
            : t
        )
      );
    } catch (err: any) {
      toast.error(err?.message || 'Failed to update vote');
    }
  };

  const loadCommentsForThread = async (threadId: number) => {
    setCommentsLoadingId(threadId);
    try {
      const res = isNativeWebView()
        ? await bridgeCall<{ comments: CommunityComment[] }>('COMMUNITY_FETCH_COMMENTS', {
            threadId,
            page: 1,
          })
        : await fetchCommunityThreadCommentsWeb(
            threadId,
            1,
            getWebAnilistToken(),
            anilistUser?.id ?? null
          );
      setThreadComments((prev) => ({
        ...prev,
        [threadId]: res?.comments || [],
      }));
    } catch (err: any) {
      toast.error(err?.message || 'Failed to load replies');
    } finally {
      setCommentsLoadingId(null);
    }
  };

  const toggleExpandThread = (threadId: number) => {
    if (expandedThreadId === threadId) {
      setExpandedThreadId(null);
      return;
    }
    setExpandedThreadId(threadId);
    if (!threadComments[threadId]) {
      void loadCommentsForThread(threadId);
    }
  };

  const handleCreatePost = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!draftTitle.trim() || !draftBody.trim()) {
      toast.error('Please enter both a title and post content');
      return;
    }
    const token = ensureAnilistSignedIn();
    if (token === undefined) return;
    setPosting(true);
    try {
      let created: CommunityThread | null = null;
      if (isNativeWebView()) {
        const res = await bridgeCall<{ thread: CommunityThread }>('COMMUNITY_CREATE_THREAD', {
          title: draftTitle.trim(),
          body: draftBody.trim(),
          categoryIds: [draftCatId],
        });
        created = res?.thread || null;
      } else {
        created = await createCommunityThreadWeb(token!, {
          title: draftTitle.trim(),
          body: draftBody.trim(),
          categoryIds: [draftCatId],
        });
      }
      if (created) {
        setThreads((prev) => [created!, ...prev]);
      } else {
        void loadThreads(1, false);
      }
      setDraftTitle('');
      setDraftBody('');
      setComposerOpen(false);
      toast.success('Discussion published to AniList Community');
    } catch (err: any) {
      toast.error(err?.message || 'Failed to publish post');
    } finally {
      setPosting(false);
    }
  };

  const handlePostReply = async (threadId: number) => {
    const text = (replyDrafts[threadId] || '').trim();
    if (!text) return;
    const token = ensureAnilistSignedIn();
    if (token === undefined) return;
    setReplyBusyId(threadId);
    try {
      const parentId = replyParent[threadId]?.id || null;
      if (isNativeWebView()) {
        await bridgeCall('COMMUNITY_REPLY_THREAD', {
          threadId,
          text,
          parentCommentId: parentId,
        });
      } else {
        await replyCommunityThreadWeb(token!, {
          threadId,
          text,
          parentCommentId: parentId,
        });
      }
      setReplyDrafts((prev) => ({ ...prev, [threadId]: '' }));
      setReplyParent((prev) => ({ ...prev, [threadId]: null }));
      setThreads((prev) =>
        prev.map((t) => (t.id === threadId ? { ...t, replyCount: t.replyCount + 1 } : t))
      );
      await loadCommentsForThread(threadId);
      toast.success('Reply posted');
    } catch (err: any) {
      toast.error(err?.message || 'Failed to post reply');
    } finally {
      setReplyBusyId(null);
    }
  };

  const handleToggleCommentLike = async (threadId: number, commentId: string) => {
    const token = ensureAnilistSignedIn();
    if (token === undefined) return;
    try {
      const updated = isNativeWebView()
        ? await bridgeCall<{ id: string; likeCount: number; isLiked: boolean }>(
            'COMMENTS_TOGGLE_LIKE',
            { commentId }
          )
        : await toggleCommunityCommentLikeWeb(commentId, token!);

      const applyPatch = (rows: CommunityComment[]): CommunityComment[] =>
        rows.map((r) => ({
          ...r,
          ...(r.id === commentId
            ? {
                likeCount: updated?.likeCount ?? r.likeCount,
                isLiked: updated?.isLiked ?? !r.isLiked,
              }
            : {}),
          replies: r.replies ? applyPatch(r.replies) : [],
        }));

      setThreadComments((prev) => ({
        ...prev,
        [threadId]: applyPatch(prev[threadId] || []),
      }));
    } catch (err: any) {
      toast.error(err?.message || 'Failed to vote on reply');
    }
  };

  const handleDeleteComment = async (threadId: number, commentId: string) => {
    const token = ensureAnilistSignedIn();
    if (token === undefined) return;
    try {
      if (isNativeWebView()) {
        await bridgeCall('COMMENTS_DELETE', { commentId });
      } else {
        await deleteCommunityCommentWeb(token!, commentId);
      }
      await loadCommentsForThread(threadId);
      toast.success('Reply deleted');
    } catch (err: any) {
      toast.error(err?.message || 'Failed to delete reply');
    }
  };

  return (
    <div
      className="pt-[calc(58px+var(--tv-safe-top,0px)+var(--banner-height)+1.25rem)] min-[900px]:pt-[calc(var(--tv-nav-top)+var(--tv-nav-height)+var(--banner-height)+1.5rem)] pb-12 space-y-6"
      style={{
        paddingInline: 'var(--tv-gutter)',
        marginLeft: 'var(--rail-width)',
      }}
    >
      <div className="flex flex-wrap items-center justify-between gap-4 hz-rise">
        <div>
          <h1 className="tv-page-title">Community</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Live anime discussions, reviews, and recommendations powered by AniList
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative flex items-center">
            <Search className="pointer-events-none absolute left-3 size-3.5 text-muted-foreground" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Filter discussions..."
              className="h-9 w-48 sm:w-60 rounded-full border border-border bg-secondary/70 pl-8 pr-3 text-xs outline-none focus:border-foreground/40"
            />
          </div>

          <SlidingPill className="tv-segmented tv-compact-glass">
            {(['latest', 'hot', 'top'] as const).map((s) => (
              <button
                key={s}
                type="button"
                aria-pressed={sort === s}
                onClick={() => setSort(s)}
                className="capitalize !min-h-8 !px-3.5 !text-xs"
              >
                {s}
              </button>
            ))}
          </SlidingPill>

          <button
            type="button"
            onClick={() => void loadThreads(1, false)}
            aria-label="Refresh discussions"
            className="tv-control tv-glass tv-compact-glass grid size-9 place-items-center rounded-full cursor-pointer"
          >
            <RefreshCw className={`size-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>

          <button
            type="button"
            onClick={() => setComposerOpen((v) => !v)}
            className="tv-control inline-flex h-10 items-center gap-1.5 rounded-full bg-primary px-4 text-xs font-semibold text-primary-foreground cursor-pointer"
          >
            <Plus className="size-3.5" />
            <span>New post</span>
          </button>
        </div>
      </div>

      {/* Category Pills */}
      <div className="flex flex-wrap gap-1.5">
        <button
          type="button"
          onClick={() => setSelectedCatId(0)}
          className={`tv-control rounded-full px-3.5 py-1.5 text-xs font-semibold cursor-pointer ${
            selectedCatId === 0
              ? 'bg-primary text-primary-foreground'
              : 'tv-glass tv-compact-glass text-muted-foreground hover:text-foreground'
          }`}
        >
          All
        </button>
        {categories.map((cat) => (
          <button
            key={cat.id}
            type="button"
            onClick={() => setSelectedCatId(cat.id)}
            className={`tv-control rounded-full px-3.5 py-1.5 text-xs font-semibold cursor-pointer ${
              selectedCatId === cat.id
                ? 'bg-primary text-primary-foreground'
                : 'tv-glass tv-compact-glass text-muted-foreground hover:text-foreground'
            }`}
          >
            {cat.name}
          </button>
        ))}
      </div>

      {composerOpen && (
        <form onSubmit={handleCreatePost} className="tv-panel p-4 space-y-3 hz-rise">
          <div className="flex flex-wrap gap-2">
            <input
              type="text"
              value={draftTitle}
              onChange={(e) => setDraftTitle(e.target.value)}
              placeholder="Post title..."
              className="h-10 flex-1 min-w-[200px] rounded-xl border border-border bg-secondary/70 px-3.5 text-sm outline-none"
            />
            <CustomSelect
              ariaLabel="Post category"
              value={String(draftCatId)}
              minMenuWidth={184}
              onChange={(v) => setDraftCatId(Number(v) || 1)}
              options={categories.map((c) => ({
                value: String(c.id),
                label: c.name,
              }))}
              className="h-10 rounded-xl border border-border bg-secondary px-3 text-xs font-semibold"
            />
          </div>
          <textarea
            rows={4}
            value={draftBody}
            onChange={(e) => setDraftBody(e.target.value)}
            placeholder={
              anilistUser
                ? 'Share your thoughts with the AniList community...'
                : 'Connect your AniList account in Settings to publish live threads...'
            }
            className="w-full rounded-xl border border-border bg-secondary/70 p-3 text-sm outline-none resize-y"
          />
          <div className="flex items-center justify-between gap-2">
            <span className="text-[0.6875rem] text-muted-foreground">
              {anilistUser
                ? `Posting as ${anilistUser.name}`
                : 'AniList account required to post live threads'}
            </span>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setComposerOpen(false)}
                className="rounded-full bg-secondary px-4 py-1.5 text-xs font-semibold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={posting}
                className="inline-flex items-center gap-1.5 rounded-full bg-primary px-4 py-1.5 text-xs font-semibold text-primary-foreground cursor-pointer disabled:opacity-50"
              >
                {posting && <Loader2 className="size-3.5 animate-spin" />}
                <span>Publish</span>
              </button>
            </div>
          </div>
        </form>
      )}

      {errorMsg && (
        <div className="tv-panel p-5 flex items-center justify-between gap-4 border-destructive/40">
          <p className="text-sm text-destructive font-medium">{errorMsg}</p>
          <button
            type="button"
            onClick={() => void loadThreads(1, false)}
            className="rounded-full bg-secondary px-4 py-1.5 text-xs font-semibold cursor-pointer"
          >
            Retry
          </button>
        </div>
      )}

      {loading ? (
        <div className="space-y-3">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="skeleton h-32 w-full rounded-[var(--tv-radius-panel)]" />
          ))}
        </div>
      ) : visibleThreads.length === 0 ? (
        <div className="tv-panel p-10 text-center space-y-2">
          <p className="text-sm font-semibold">No live discussions found</p>
          <p className="text-xs text-muted-foreground">
            Try switching category/sort filters or clearing the search filter.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {visibleThreads.map((post) => {
            const expanded = expandedThreadId === post.id;
            const comments = threadComments[post.id] || [];
            const loadingComments = commentsLoadingId === post.id;
            const previewBody = post.body.trim();

            return (
              <article key={post.id} className="tv-panel p-4 sm:p-5 space-y-4">
                <div className="flex gap-4">
                  <button
                    type="button"
                    onClick={() => void handleToggleThreadLike(post)}
                    aria-label="Upvote discussion"
                    className={`tv-control flex h-14 w-11 shrink-0 flex-col items-center justify-center rounded-2xl text-xs font-bold cursor-pointer ${
                      post.isLiked
                        ? 'bg-primary text-primary-foreground'
                        : 'bg-secondary/80 text-muted-foreground hover:text-foreground'
                    }`}
                  >
                    <ArrowBigUp className={`size-4 ${post.isLiked ? 'fill-current' : ''}`} />
                    <span className="tabular-nums">{post.likeCount}</span>
                  </button>

                  <div className="min-w-0 flex-1 space-y-2">
                    <div className="flex flex-wrap items-center gap-2 text-[0.6875rem] text-muted-foreground">
                      {(post.categories || []).map((cat) => (
                        <span
                          key={cat.id}
                          className="rounded-full bg-secondary px-2.5 py-0.5 font-semibold text-foreground"
                        >
                          {cat.name}
                        </span>
                      ))}
                      {(post.mediaCategories || []).slice(0, 2).map((m) => (
                        <Link
                          key={m.id}
                          to={`/info/${m.id}/${slugifyTitle(m.title?.romaji || m.title?.english || 'anime')}`}
                          className="rounded-full bg-primary/15 px-2.5 py-0.5 font-semibold text-primary hover:underline"
                        >
                          {getDisplayTitle(m as any, settings.titleLanguage)}
                        </Link>
                      ))}
                      <span className="inline-flex items-center gap-1.5">
                        {post.user?.avatar?.medium && (
                          <img
                            src={post.user.avatar.medium}
                            alt=""
                            className="size-4 rounded-full object-cover"
                          />
                        )}
                        <span>by {post.user?.name || 'User'}</span>
                      </span>
                      <span>· {formatThreadTimeAgo(post.repliedAt || post.createdAt)}</span>
                    </div>

                    <button
                      type="button"
                      onClick={() => toggleExpandThread(post.id)}
                      className="text-left block w-full cursor-pointer group"
                    >
                      <h2 className="text-base font-bold tracking-tight group-hover:underline">
                        {post.title}
                      </h2>
                      {previewBody && (
                        <p
                          className={`mt-1 text-xs sm:text-sm text-muted-foreground leading-relaxed whitespace-pre-line ${
                            expanded ? '' : 'line-clamp-3'
                          }`}
                        >
                          {previewBody}
                        </p>
                      )}
                    </button>

                    <div className="pt-1 flex flex-wrap items-center gap-4 text-xs text-muted-foreground">
                      <button
                        type="button"
                        onClick={() => toggleExpandThread(post.id)}
                        className="inline-flex items-center gap-1.5 hover:text-foreground cursor-pointer font-semibold"
                      >
                        <MessageSquare className="size-3.5" />
                        <span>{post.replyCount} replies</span>
                        {expanded ? (
                          <ChevronUp className="size-3.5" />
                        ) : (
                          <ChevronDown className="size-3.5" />
                        )}
                      </button>
                      <span className="inline-flex items-center gap-1">
                        <Eye className="size-3.5" />
                        <span>{post.viewCount.toLocaleString()} views</span>
                      </span>
                    </div>
                  </div>
                </div>

                {expanded && (
                  <div className="border-t border-border/70 pt-4 pl-2 sm:pl-[60px] space-y-4">
                    {/* Reply Composer */}
                    <div className="space-y-2">
                      {replyParent[post.id] && (
                        <div className="flex items-center justify-between rounded-lg bg-secondary/70 px-3 py-1.5 text-xs">
                          <span className="inline-flex items-center gap-1.5 text-muted-foreground">
                            <CornerDownRight className="size-3.5" />
                            Replying to <strong>{replyParent[post.id]!.author}</strong>
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              setReplyParent((prev) => ({ ...prev, [post.id]: null }))
                            }
                            className="cursor-pointer text-muted-foreground hover:text-foreground"
                          >
                            <X className="size-3.5" />
                          </button>
                        </div>
                      )}
                      <div className="flex gap-2">
                        <input
                          type="text"
                          value={replyDrafts[post.id] || ''}
                          onChange={(e) =>
                            setReplyDrafts((prev) => ({ ...prev, [post.id]: e.target.value }))
                          }
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' && !e.shiftKey) {
                              e.preventDefault();
                              void handlePostReply(post.id);
                            }
                          }}
                          placeholder={
                            anilistUser
                              ? 'Write a reply...'
                              : 'Connect AniList to post replies...'
                          }
                          className="h-9 flex-1 rounded-full border border-border bg-secondary/60 px-4 text-xs outline-none"
                        />
                        <button
                          type="button"
                          disabled={replyBusyId === post.id}
                          onClick={() => void handlePostReply(post.id)}
                          className="inline-flex h-9 items-center gap-1.5 rounded-full bg-primary px-4 text-xs font-semibold text-primary-foreground cursor-pointer disabled:opacity-50"
                        >
                          {replyBusyId === post.id ? (
                            <Loader2 className="size-3.5 animate-spin" />
                          ) : (
                            <Send className="size-3.5" />
                          )}
                          <span>Reply</span>
                        </button>
                      </div>
                    </div>

                    {loadingComments ? (
                      <div className="flex items-center gap-2 text-xs text-muted-foreground py-2">
                        <Loader2 className="size-4 animate-spin" />
                        <span>Loading replies...</span>
                      </div>
                    ) : comments.length === 0 ? (
                      <p className="text-xs text-muted-foreground">
                        No replies yet — start the conversation!
                      </p>
                    ) : (
                      <div className="space-y-3">
                        {comments.map((c) => (
                          <div key={c.id} className="rounded-2xl bg-secondary/45 p-3 space-y-2">
                            <div className="flex items-center justify-between gap-2 text-xs">
                              <div className="flex items-center gap-2">
                                {c.photoURL && (
                                  <img
                                    src={c.photoURL}
                                    alt=""
                                    className="size-5 rounded-full object-cover"
                                  />
                                )}
                                <span className="font-bold">{c.displayName}</span>
                                {c.createdAt && (
                                  <span className="text-muted-foreground">
                                    {formatThreadTimeAgo(c.createdAt)}
                                  </span>
                                )}
                              </div>
                              <div className="flex items-center gap-2">
                                <button
                                  type="button"
                                  onClick={() => void handleToggleCommentLike(post.id, c.id)}
                                  className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 cursor-pointer ${
                                    c.isLiked
                                      ? 'bg-primary text-primary-foreground font-bold'
                                      : 'text-muted-foreground hover:text-foreground'
                                  }`}
                                >
                                  <ArrowBigUp className="size-3.5" />
                                  <span>{c.likeCount || 0}</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setReplyParent((prev) => ({
                                      ...prev,
                                      [post.id]: { id: c.id, author: c.displayName },
                                    }))
                                  }
                                  className="text-muted-foreground hover:text-foreground cursor-pointer font-semibold"
                                >
                                  Reply
                                </button>
                                {c.isMine && (
                                  <button
                                    type="button"
                                    onClick={() => void handleDeleteComment(post.id, c.id)}
                                    className="text-destructive hover:underline cursor-pointer"
                                  >
                                    Delete
                                  </button>
                                )}
                              </div>
                            </div>
                            <p className="text-xs leading-relaxed text-foreground/90 whitespace-pre-line">
                              {formatCommentText(c.text)}
                            </p>
                            {c.replies && c.replies.length > 0 && (
                              <div className="mt-2 space-y-2 border-l-2 border-border pl-3">
                                {c.replies.map((r) => (
                                  <div key={r.id} className="space-y-1">
                                    <div className="flex items-center gap-2 text-[0.6875rem] text-muted-foreground">
                                      <span className="font-semibold text-foreground">
                                        {r.displayName}
                                      </span>
                                      {r.createdAt && (
                                        <span>{formatThreadTimeAgo(r.createdAt)}</span>
                                      )}
                                    </div>
                                    <p className="text-xs text-foreground/85 whitespace-pre-line">
                                      {formatCommentText(r.text)}
                                    </p>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </article>
            );
          })}

          {hasMore && (
            <div className="flex justify-center pt-2">
              <button
                type="button"
                disabled={loadingMore}
                onClick={() => void loadThreads(page + 1, true)}
                className="tv-control tv-glass tv-compact-glass inline-flex items-center gap-2 rounded-full px-5 py-2 text-xs font-semibold cursor-pointer disabled:opacity-50"
              >
                {loadingMore && <Loader2 className="size-3.5 animate-spin" />}
                <span>Load more discussions</span>
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/* ==========================================================================
   /history — kaizoku Mobile & Desktop Watch History Page
   ========================================================================== */
export function HistoryPage() {
  const { history, clearHistory, settings, updateSettings } = useApp();
  const [sortBy, setSortBy] = useState<'lastWatched' | 'title' | 'progress'>('lastWatched');
  const [sortDir, setSortDir] = useState<'desc' | 'asc'>('desc');
  const [searchQuery, setSearchQuery] = useState('');

  const filteredAndSorted = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = q
      ? history.filter((item) => {
        const disp = getDisplayTitle(item.anime, settings.titleLanguage).toLowerCase();
        const rom = (item.anime.title.romaji || '').toLowerCase();
        const eng = (item.anime.title.english || '').toLowerCase();
        return disp.includes(q) || rom.includes(q) || eng.includes(q);
      })
      : [...history];

    list.sort((a, b) => {
      let cmp = 0;
      if (sortBy === 'title') {
        const ta = getDisplayTitle(a.anime, settings.titleLanguage).toLowerCase();
        const tb = getDisplayTitle(b.anime, settings.titleLanguage).toLowerCase();
        cmp = ta.localeCompare(tb);
      } else if (sortBy === 'progress') {
        const pa = a.watchedSeconds / Math.max(1, a.durationSeconds);
        const pb = b.watchedSeconds / Math.max(1, b.durationSeconds);
        cmp = pa - pb || a.episode - b.episode;
      } else {
        cmp = a.watchedAt - b.watchedAt;
      }
      return sortDir === 'desc' ? -cmp : cmp;
    });

    return list;
  }, [history, searchQuery, settings.titleLanguage, sortBy, sortDir]);

  const grouped = useMemo(() => {
    if (sortBy !== 'lastWatched') {
      return filteredAndSorted.length > 0
        ? [{ label: searchQuery.trim() ? 'Results' : 'All history', items: filteredAndSorted }]
        : [];
    }

    const todayStart = new Date();
    todayStart.setHours(0, 0, 0, 0);
    const yesterdayStart = todayStart.getTime() - 86400000;

    const groups: Array<{ label: string; items: typeof filteredAndSorted }> = [
      { label: 'Today', items: [] },
      { label: 'Yesterday', items: [] },
      { label: 'Earlier', items: [] },
    ];

    for (const item of filteredAndSorted) {
      if (item.watchedAt >= todayStart.getTime()) groups[0].items.push(item);
      else if (item.watchedAt >= yesterdayStart) groups[1].items.push(item);
      else groups[2].items.push(item);
    }
    const nonEmpty = groups.filter((g) => g.items.length > 0);
    return sortDir === 'asc' ? nonEmpty.reverse() : nonEmpty;
  }, [filteredAndSorted, searchQuery, sortBy, sortDir]);

  return (
    <div
      className="pt-[calc(58px+max(var(--tv-safe-top,0px),env(safe-area-inset-top,0px))+var(--banner-height)+1.125rem)] min-[900px]:pt-[calc(var(--tv-nav-top)+var(--tv-nav-height)+var(--banner-height)+1.5rem)] pb-12 space-y-5"
      style={{
        paddingInline: 'var(--tv-gutter)',
        marginLeft: 'var(--rail-width)',
      }}
    >
      <div className="space-y-3 hz-rise">
        <h1 className="tv-page-title">Watch history</h1>

        {/* Row 1: Sort select pill + Asc/Desc + Pause + Clear circle buttons */}
        <div className="flex items-center gap-2">
          <div className="min-w-0 flex-1 sm:flex-none sm:w-52">
            <CustomSelect
              value={sortBy}
              ariaLabel="Sort watch history"
              onChange={(next) => setSortBy(next)}
              className="tv-glass tv-compact-glass h-10 w-full rounded-full px-4 text-xs font-medium"
              options={[
                { value: 'lastWatched', label: 'Last watched' },
                { value: 'title', label: 'Title' },
                { value: 'progress', label: 'Progress' },
              ]}
            />
          </div>

          <button
            type="button"
            onClick={() => setSortDir((d) => (d === 'desc' ? 'asc' : 'desc'))}
            aria-label={sortDir === 'desc' ? 'Newest first' : 'Oldest first'}
            title={sortDir === 'desc' ? 'Descending' : 'Ascending'}
            className="tv-control tv-glass tv-compact-glass grid size-10 shrink-0 place-items-center rounded-full cursor-pointer"
          >
            {sortDir === 'desc' ? (
              <ArrowDown className="size-4" />
            ) : (
              <ArrowUp className="size-4" />
            )}
          </button>

          <button
            type="button"
            onClick={() => updateSettings({ pauseHistory: !settings.pauseHistory })}
            aria-label={settings.pauseHistory ? 'Resume history' : 'Pause history'}
            aria-pressed={settings.pauseHistory}
            title={settings.pauseHistory ? 'Resume history' : 'Pause history'}
            className={`tv-control grid size-10 shrink-0 place-items-center rounded-full cursor-pointer ${settings.pauseHistory
                ? 'bg-amber-500/20 text-amber-400 border border-amber-500/40'
                : 'tv-glass tv-compact-glass'
              }`}
          >
            {settings.pauseHistory ? (
              <Play className="size-4" />
            ) : (
              <Pause className="size-4" />
            )}
          </button>

          <button
            type="button"
            disabled={history.length === 0}
            onClick={clearHistory}
            aria-label="Clear watch history"
            title="Clear all history"
            className="tv-control tv-glass tv-compact-glass grid size-10 shrink-0 place-items-center rounded-full cursor-pointer disabled:opacity-40"
          >
            <Trash2 className="size-4" />
          </button>
        </div>

        {/* Row 2: Full-width rounded Search history bar */}
        <div className="flex h-10 items-center gap-2.5 rounded-full border border-white/10 bg-foreground/[0.04] px-3.5 focus-within:border-white/25">
          <Search className="size-4 shrink-0 text-muted-foreground" />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search history"
            aria-label="Search history"
            className="h-full min-w-0 flex-1 bg-transparent text-xs sm:text-sm text-foreground placeholder:text-muted-foreground outline-none [&::-webkit-search-cancel-button]:hidden"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              aria-label="Clear history search"
              className="grid size-6 shrink-0 place-items-center rounded-full text-muted-foreground hover:text-foreground cursor-pointer"
            >
              <X className="size-3.5" />
            </button>
          )}
        </div>
      </div>

      {grouped.length === 0 ? (
        <div className="tv-panel p-12 text-center space-y-3">
          <Clock className="mx-auto size-8 text-muted-foreground" />
          <p className="text-sm font-semibold">
            {searchQuery.trim() ? `No history matching "${searchQuery.trim()}"` : 'No watch history yet'}
          </p>
          <p className="text-xs text-muted-foreground">
            {searchQuery.trim()
              ? 'Try another anime title or clear the search filter.'
              : 'Open any anime and click Play to populate Continue Watching and History.'}
          </p>
          {searchQuery.trim() ? (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              className="tv-control inline-flex rounded-full bg-primary px-5 py-2 text-xs font-semibold text-primary-foreground cursor-pointer"
            >
              Clear search
            </button>
          ) : (
            <Link
              to="/trending"
              className="tv-control inline-flex rounded-full bg-primary px-5 py-2 text-xs font-semibold text-primary-foreground"
            >
              Browse Trending
            </Link>
          )}
        </div>
      ) : (
        <div className="space-y-6">
          {grouped.map((g) => (
            <section key={g.label} className="space-y-3">
              <h2 className="text-[1.0625rem] sm:text-lg font-bold tracking-tight">{g.label}</h2>
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
                {g.items.map((item) => (
                  <HistoryCard key={item.anime.id} item={item} variant="grid" />
                ))}
              </div>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}

/* ==========================================================================
   /profile — User Summary & Watchlist Tabs
   ========================================================================== */
export function ProfilePage() {
  const {
    user,
    anilistUser,
    anilistSyncing,
    syncAniListWatchlist,
    openAuth,
    openSettings,
    watchlist,
    openListEditor,
    settings,
  } = useApp();
  const [filter, setFilter] = useState<'ALL' | 'FAVORITES' | WatchlistStatus>('ALL');
  const activeProfile = user || (anilistUser
    ? {
        username: anilistUser.name,
        avatarUrl: anilistUser.avatar?.large || anilistUser.avatar?.medium || null,
        avatarColor: '#02a9ff',
      }
    : null);

  const entries = useMemo(() => Object.values(watchlist), [watchlist]);
  const filtered = useMemo(() => {
    if (filter === 'ALL') return entries;
    if (filter === 'FAVORITES') return entries.filter((e) => e.favorite);
    return entries.filter((e) => e.status === filter);
  }, [entries, filter]);

  return (
    <div
      className="pt-[calc(58px+var(--tv-safe-top,0px)+var(--banner-height)+1.25rem)] min-[900px]:pt-[calc(var(--tv-nav-top)+var(--tv-nav-height)+var(--banner-height)+1.5rem)] pb-12 space-y-6"
      style={{
        paddingInline: 'var(--tv-gutter)',
        marginLeft: 'var(--rail-width)',
      }}
    >
      <div className="tv-panel p-6 flex flex-wrap items-center justify-between gap-4 hz-rise">
        <div className="flex items-center gap-4">
          {!activeProfile ? (
            <GuestIcon className="size-16" />
          ) : activeProfile.avatarUrl ? (
            <img
              src={activeProfile.avatarUrl}
              alt={activeProfile.username}
              className="size-16 rounded-full object-cover"
            />
          ) : (
            <div
              className="grid size-16 place-items-center rounded-full text-2xl font-bold text-black"
              style={{ backgroundColor: activeProfile?.avatarColor || '#e8e8e8' }}
            >
              {activeProfile.username?.[0]?.toUpperCase() || 'K'}
            </div>
          )}
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-2xl font-bold tracking-tight">
                {activeProfile ? activeProfile.username : 'Guest Profile'}
              </h1>
              {anilistUser && (
                <span className="rounded-full bg-[#02a9ff]/15 px-2.5 py-0.5 text-[0.6875rem] font-semibold text-[#38bdf8]">
                  AniList Connected
                </span>
              )}
            </div>
            <p className="text-xs text-muted-foreground mt-0.5">
              {entries.length} titles in watchlist ·{' '}
              {entries.filter((e) => e.favorite).length} favorites
              {anilistUser?.statistics?.anime?.episodesWatched
                ? ` · ${anilistUser.statistics.anime.episodesWatched.toLocaleString()} eps watched`
                : ''}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {anilistUser && (
            <button
              type="button"
              disabled={anilistSyncing}
              onClick={() => void syncAniListWatchlist()}
              className="tv-control inline-flex items-center gap-1.5 rounded-full bg-[#02a9ff] px-4 py-2 text-xs font-semibold text-white cursor-pointer disabled:opacity-60"
            >
              <RefreshCw className={`size-3.5 ${anilistSyncing ? 'animate-spin' : ''}`} />
              <span>{anilistSyncing ? 'Syncing...' : 'Sync AniList'}</span>
            </button>
          )}
          {activeProfile ? (
            <button
              type="button"
              onClick={() => openSettings(anilistUser ? 'accounts' : 'profile')}
              className="tv-control inline-flex items-center gap-1.5 rounded-full bg-secondary px-4 py-2 text-xs font-semibold hover:bg-accent cursor-pointer"
            >
              <Settings className="size-3.5" />
              <span>Settings</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => openAuth('signin')}
              className="tv-control rounded-full bg-primary px-5 py-2.5 text-xs font-semibold text-primary-foreground cursor-pointer"
            >
              Sign in / Connect AniList
            </button>
          )}
        </div>
      </div>

      <div className="overflow-x-auto scrollbar-none pb-1">
        <SlidingPill className="tv-segmented tv-compact-glass">
          {(
            [
              ['ALL', 'All'],
              ['WATCHING', 'Watching'],
              ['PLANNING', 'Planning'],
              ['COMPLETED', 'Completed'],
              ['REWATCHING', 'Rewatching'],
              ['PAUSED', 'Paused'],
              ['DROPPED', 'Dropped'],
              ['FAVORITES', 'Favorites'],
            ] as Array<[typeof filter, string]>
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              aria-pressed={filter === id}
              onClick={() => setFilter(id)}
              className="!min-h-8 !px-3.5 !text-xs"
            >
              {label}
            </button>
          ))}
        </SlidingPill>
      </div>

      {filtered.length === 0 ? (
        <div className="tv-panel p-12 text-center text-sm text-muted-foreground">
          No entries in this list filter yet. Click the <span className="font-bold">+</span> icon on any anime card to add it!
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
          {filtered.map((entry) => {
            const title = getDisplayTitle(entry.anime, settings.titleLanguage);
            const slug = slugifyTitle(entry.anime.title.romaji || title);
            return (
              <div
                key={entry.anime.id}
                className="tv-panel p-3 flex items-center gap-3.5"
              >
                <Link
                  to={`/info/${entry.anime.id}/${slug}`}
                  className="h-20 w-14 shrink-0 overflow-hidden rounded-xl bg-muted"
                >
                  <img
                    src={
                      entry.anime.coverImage.medium ||
                      entry.anime.coverImage.large ||
                      ''
                    }
                    alt={title}
                    className="h-full w-full object-cover"
                  />
                </Link>
                <div className="min-w-0 flex-1">
                  <Link
                    to={`/info/${entry.anime.id}/${slug}`}
                    className="line-clamp-1 text-sm font-bold hover:underline"
                  >
                    {title}
                  </Link>
                  <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                    <span className="inline-flex items-center gap-1 rounded-full bg-secondary px-2 py-0.5 font-semibold text-foreground">
                      <Check className="size-3" />
                      {entry.status.toLowerCase()}
                    </span>
                    <span className="font-mono">EP {entry.progress}</span>
                    {entry.score > 0 && <span>★ {entry.score}</span>}
                    {entry.favorite && (
                      <Heart className="size-3.5 fill-pink-400 text-pink-400" />
                    )}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => openListEditor(entry.anime)}
                  aria-label={`Edit ${title}`}
                  className="tv-control grid size-9 shrink-0 place-items-center rounded-full bg-secondary hover:bg-accent cursor-pointer"
                >
                  <SlidersHorizontal className="size-3.5" />
                </button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
