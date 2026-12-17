import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowBigUp,
  ArrowDown,
  ArrowUp,
  Check,
  Clock,
  Heart,
  MessageSquare,
  Pause,
  Play,
  Plus,
  Search,
  SlidersHorizontal,
  Trash2,
  X,
} from 'lucide-react';
import { getDisplayTitle, slugifyTitle } from '../api/anilist';
import { HistoryCard } from '../components/HistoryCard';
import { CustomSelect } from '../components/ui/CustomSelect';
import { SlidingPill } from '../components/ui/SlidingPill';
import { useApp } from '../context/AppContext';
import type { WatchlistStatus } from '../types/anime';

/* ==========================================================================
   /community — Categorized Discussion Forum (Latest | Hot | Top)
   ========================================================================== */
const FORUM_CATEGORIES = [
  'All',
  'General',
  'Recommendations',
  'Reviews',
  'Theories & Spoilers',
  'Content Requests',
  'Help & Support',
  'kaizoku Feedback',
] as const;

interface ForumPost {
  id: string;
  category: (typeof FORUM_CATEGORIES)[number];
  title: string;
  body: string;
  author: string;
  votes: number;
  voted: boolean;
  replies: number;
  createdAt: number;
}

const INITIAL_POSTS: ForumPost[] = [
  {
    id: 'p1',
    category: 'kaizoku Feedback',
    title: 'How the .pill-lens counter-scaled liquid glass works on drag',
    body: 'When dragging across segmented controls, .pill-lens applies an asymmetric spring to the outer bubble while scaling cloned inner labels by 1/N and 1/P so typography never stretches.',
    author: 'AnimationStudy',
    votes: 64,
    voted: false,
    replies: 14,
    createdAt: Date.now() - 1000 * 60 * 90,
  },
  {
    id: 'p2',
    category: 'Recommendations',
    title: 'Best Sakuga & atmospheric anime from recent AniList seasons?',
    body: 'Testing out the Discover trailer strip and Trending filters — drop your favorite atmospheric fantasy and sci-fi series below!',
    author: 'SakugaArchive',
    votes: 42,
    voted: false,
    replies: 9,
    createdAt: Date.now() - 1000 * 60 * 240,
  },
  {
    id: 'p3',
    category: 'General',
    title: 'Top Bar vs Side Rail navigation mode (Shift+M)',
    body: 'Switching to Left Side Rail expands Browse into dedicated Trending, Discover, and Schedule icons while centering the 432px search pill.',
    author: 'LayoutLab',
    votes: 29,
    voted: false,
    replies: 5,
    createdAt: Date.now() - 1000 * 60 * 400,
  },
];

export function CommunityPage() {
  const { user } = useApp();
  const [category, setCategory] = useState<(typeof FORUM_CATEGORIES)[number]>('All');
  const [sort, setSort] = useState<'latest' | 'hot' | 'top'>('hot');
  const [posts, setPosts] = useState<ForumPost[]>(INITIAL_POSTS);
  const [composerOpen, setComposerOpen] = useState(false);
  const [draftTitle, setDraftTitle] = useState('');
  const [draftBody, setDraftBody] = useState('');
  const [draftCat, setDraftCat] =
    useState<(typeof FORUM_CATEGORIES)[number]>('General');

  const visiblePosts = useMemo(() => {
    const filtered =
      category === 'All'
        ? posts
        : posts.filter((p) => p.category === category);
    return [...filtered].sort((a, b) => {
      if (sort === 'top') return b.votes - a.votes;
      if (sort === 'latest') return b.createdAt - a.createdAt;
      return b.votes + b.replies * 2 - (a.votes + a.replies * 2);
    });
  }, [category, posts, sort]);

  const createPost = (e: React.FormEvent) => {
    e.preventDefault();
    if (!draftTitle.trim()) return;
    setPosts((prev) => [
      {
        id: String(Date.now()),
        category: draftCat,
        title: draftTitle.trim(),
        body: draftBody.trim() || 'Shared a new discussion post.',
        author: user?.username || 'GuestStudent',
        votes: 1,
        voted: true,
        replies: 0,
        createdAt: Date.now(),
      },
      ...prev,
    ]);
    setDraftTitle('');
    setDraftBody('');
    setComposerOpen(false);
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
            Categorized discussion feed &amp; study notes
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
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
        {FORUM_CATEGORIES.map((cat) => (
          <button
            key={cat}
            type="button"
            onClick={() => setCategory(cat)}
            className={`tv-control rounded-full px-3.5 py-1.5 text-xs font-semibold cursor-pointer ${category === cat
                ? 'bg-primary text-primary-foreground'
                : 'tv-glass tv-compact-glass text-muted-foreground hover:text-foreground'
              }`}
          >
            {cat}
          </button>
        ))}
      </div>

      {composerOpen && (
        <form onSubmit={createPost} className="tv-panel p-4 space-y-3 hz-rise">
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
              value={draftCat}
              minMenuWidth={172}
              onChange={(v) => setDraftCat(v as (typeof FORUM_CATEGORIES)[number])}
              options={FORUM_CATEGORIES.filter((c) => c !== 'All').map((c) => ({
                value: c,
                label: c,
              }))}
              className="h-10 rounded-xl border border-border bg-secondary px-3 text-xs font-semibold"
            />
          </div>
          <textarea
            rows={3}
            value={draftBody}
            onChange={(e) => setDraftBody(e.target.value)}
            placeholder="Share your thoughts..."
            className="w-full rounded-xl border border-border bg-secondary/70 p-3 text-sm outline-none resize-none"
          />
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setComposerOpen(false)}
              className="rounded-full bg-secondary px-4 py-1.5 text-xs font-semibold cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="rounded-full bg-primary px-4 py-1.5 text-xs font-semibold text-primary-foreground cursor-pointer"
            >
              Publish
            </button>
          </div>
        </form>
      )}

      <div className="space-y-3">
        {visiblePosts.map((post) => (
          <article key={post.id} className="tv-panel p-4 sm:p-5 flex gap-4">
            <button
              type="button"
              onClick={() =>
                setPosts((prev) =>
                  prev.map((p) =>
                    p.id === post.id
                      ? {
                        ...p,
                        voted: !p.voted,
                        votes: p.voted ? p.votes - 1 : p.votes + 1,
                      }
                      : p
                  )
                )
              }
              className={`tv-control flex h-14 w-11 shrink-0 flex-col items-center justify-center rounded-2xl text-xs font-bold cursor-pointer ${post.voted
                  ? 'bg-primary text-primary-foreground'
                  : 'bg-secondary/80 text-muted-foreground hover:text-foreground'
                }`}
            >
              <ArrowBigUp className={`size-4 ${post.voted ? 'fill-current' : ''}`} />
              <span className="tabular-nums">{post.votes}</span>
            </button>

            <div className="min-w-0 flex-1 space-y-1.5">
              <div className="flex flex-wrap items-center gap-2 text-[0.6875rem] text-muted-foreground">
                <span className="rounded-full bg-secondary px-2.5 py-0.5 font-semibold text-foreground">
                  {post.category}
                </span>
                <span>by {post.author}</span>
              </div>
              <h2 className="text-base font-bold tracking-tight">{post.title}</h2>
              <p className="text-xs sm:text-sm text-muted-foreground leading-relaxed">
                {post.body}
              </p>
              <div className="pt-1 flex items-center gap-1.5 text-xs text-muted-foreground">
                <MessageSquare className="size-3.5" />
                <span>{post.replies} replies</span>
              </div>
            </div>
          </article>
        ))}
      </div>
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
  const { user, anilistUser, openAuth, watchlist, openListEditor, settings } = useApp();
  const [filter, setFilter] = useState<'ALL' | 'FAVORITES' | WatchlistStatus>('ALL');
  const activeProfile = user || (anilistUser
    ? {
        username: anilistUser.name,
        avatarUrl: anilistUser.avatar?.medium || null,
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
          {activeProfile?.avatarUrl ? (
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
              {activeProfile?.username?.[0]?.toUpperCase() || 'M'}
            </div>
          )}
          <div>
            <h1 className="text-2xl font-bold tracking-tight">
              {activeProfile ? activeProfile.username : 'Guest Study Profile'}
            </h1>
            <p className="text-xs text-muted-foreground mt-0.5">
              {entries.length} titles in watchlist ·{' '}
              {entries.filter((e) => e.favorite).length} favorites
            </p>
          </div>
        </div>

        {!activeProfile && (
          <button
            type="button"
            onClick={() => openAuth('signin')}
            className="tv-control rounded-full bg-primary px-5 py-2.5 text-xs font-semibold text-primary-foreground cursor-pointer"
          >
            Sign in / Connect AniList
          </button>
        )}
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
