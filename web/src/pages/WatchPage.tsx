import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  ArrowDownUp,
  Bell,
  Captions,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Copy,
  Eye,
  EyeOff,
  Film,
  Image as ImageIcon,
  LayoutGrid,
  Lightbulb,
  List,
  Maximize,
  Mic,
  MoreVertical,
  Pause,
  Play,
  RotateCcw,
  RotateCw,
  Search,
  Settings,
  ThumbsDown,
  ThumbsUp,
  Volume2,
  VolumeX,
  X,
  Zap,
} from 'lucide-react';
import { toast } from 'sonner';
import { YouTubeEmbed } from '../components/YouTubeEmbed';
import {
  fetchAnimeDetail,
  fetchAnimeSeasonsChain,
  fetchWatchCommentsWeb,
  findStreamingEpisode,
  formatMediaFormat,
  formatMediaStatus,
  getDisplayTitle,
  isReleasedAnime,
  slugifyTitle,
  stripHtml,
} from '../api/anilist';
import { fetchTmdbEnrichment } from '../api/tmdb';
import { AddToListButton } from '../components/AddToListMenu';
import {
  WatchComments,
  type CommentSortMode,
  type CommentSourceMode,
  type TacUserSummary,
  type WatchCommentRow,
} from '../components/WatchComments';
import { SlidingPill } from '../components/ui/SlidingPill';
import { useEpisodeCatalog } from '../hooks/useEpisodeCatalog';
import { nearestEpisode } from '../../../src/api/episodeAvailability';
import { useApp } from '../context/AppContext';
import {
  bridgeCall,
  isNativeWebView,
  onNativeEvent,
  postNative,
} from '../lib/nativeBridge';
import type { AniListAnime, EpisodeListLayout, TmdbAnimeEnrichment } from '../types/anime';

interface ReactionState {
  likes: number;
  dislikes: number;
  userReaction: 'like' | 'dislike' | null;
  localOnly?: boolean;
}

const emptyReactions: ReactionState = { likes: 0, dislikes: 0, userReaction: null };

interface StreamUiState {
  animeId: number;
  episode: number;
  audio: 'sub' | 'dub';
  servers: string[];
  currentServer: string;
  isLoading: boolean;
  isPlaying: boolean;
  isMinimized?: boolean;
  qualityHeight: number;
  error: string | null;
}

function formatClock(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

function formatEpDate(dateStr?: string | null): string {
  if (!dateStr) return '';
  const parsed = new Date(`${dateStr}T00:00:00`);
  if (Number.isNaN(parsed.getTime())) return dateStr;
  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  }).format(parsed);
}

function formatAiringCountdown(airingAt: number): { countdown: string; dateLabel: string } {
  const diffSec = Math.max(0, Math.floor(airingAt - Date.now() / 1000));
  const days = Math.floor(diffSec / 86400);
  const hours = Math.floor((diffSec % 86400) / 3600);
  const mins = Math.floor((diffSec % 3600) / 60);
  const countdown = days > 0 ? `${days}d ${hours}h` : hours > 0 ? `${hours}h ${mins}m` : `${mins}m`;
  const d = new Date(airingAt * 1000);
  const monthDay = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' }).format(d);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return { countdown, dateLabel: `${monthDay}, ${hh}:${mm}` };
}

function extractSeasonLabel(anime: AniListAnime, index: number, total: number): string {
  const t = anime.title.english || anime.title.romaji || '';
  const match = t.match(/\bSeason\s+(\d+)\b/i);
  if (match) return `Season ${match[1]}`;
  if (/final\s+season/i.test(t)) return 'Final Season';
  if (anime.format === 'MOVIE') return 'Movie';
  if (total > 1) return `Season ${index + 1}`;
  return t;
}

export function WatchPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const animeId = Number(id);
  const inNative = isNativeWebView();

  const {
    settings,
    updateSettings,
    setAmbientArtwork,
    recordHistory,
    watchlist,
    history,
    theaterMode,
    setTheaterMode,
    lightsOff,
    setLightsOff,
    user,
    anilistUser,
    openAuth,
    openSettings,
    settingsOpen,
    authOpen,
    whatsNewOpen,
    listEditorAnime,
    trailerAnime,
    mobileSearchOpen,
  } = useApp();

  const requestedEp = Math.max(1, Math.floor(Number(searchParams.get('ep'))) || 1);
  const currentAudio =
    searchParams.get('audio') === 'dub' || searchParams.get('audio') === 'sub'
      ? (searchParams.get('audio') as 'sub' | 'dub')
      : settings.defaultAudio;

  const [anime, setAnime] = useState<AniListAnime | null>(null);
  const [seasons, setSeasons] = useState<AniListAnime[]>([]);
  const [tmdb, setTmdb] = useState<TmdbAnimeEnrichment | null>(null);
  const [loading, setLoading] = useState(true);
  const [playerMode, setPlayerMode] = useState<'stream' | 'trailer'>('stream');

  // Desktop browser preview fallback state
  const [playing, setPlaying] = useState(settings.autoplay);
  const [muted, setMuted] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [speed, setSpeed] = useState(1);

  const [nativeStream, setNativeStream] = useState<StreamUiState>({
    animeId: 0,
    episode: 1,
    audio: 'sub',
    servers: [],
    currentServer: '',
    isLoading: true,
    isPlaying: false,
    qualityHeight: 0,
    error: null,
  });

  const [moreOpen, setMoreOpen] = useState(false);
  const [serverMenuOpen, setServerMenuOpen] = useState(false);
  const [epDrawerOpen, setEpDrawerOpen] = useState(false);
  const [epDrawerTop, setEpDrawerTop] = useState<string | null>(null);
  const [commentsDrawerOpen, setCommentsDrawerOpen] = useState(false);
  const [commentsDrawerTop, setCommentsDrawerTop] = useState<string | null>(null);
  const [commentsDrawerExpanded, setCommentsDrawerExpanded] = useState(false);
  const [epSearch, setEpSearch] = useState('');
  const [epSort, setEpSort] = useState<'asc' | 'desc'>('asc');
  const [hideSpoilers, setHideSpoilers] = useState(settings.spoilerProtection);
  const [synopsisOpen, setSynopsisOpen] = useState(false);
  const [showAllRelated, setShowAllRelated] = useState(false);
  const [showAllRecs, setShowAllRecs] = useState(false);

  // Pull-down gesture state for YouTube description-box style Episodes sheet
  const [drawerDragY, setDrawerDragY] = useState(0);
  const drawerTouchStartRef = useRef<number | null>(null);
  const drawerListRef = useRef<HTMLDivElement | null>(null);

  // Firestore Reactions
  const [reactions, setReactions] = useState<ReactionState>(emptyReactions);
  const [reacting, setReacting] = useState(false);
  const reactionRequest = useRef(0);
  const pendingReaction = useRef<Promise<ReactionState> | null>(null);

  // Live Comments (The Anime Community primary + AniList fallback)
  const [commentSource, setCommentSource] = useState<CommentSourceMode>('community');
  const [commentSortMode, setCommentSortMode] = useState<CommentSortMode>('top');
  const [commentScope, setCommentScope] = useState<'anime' | 'episode'>('episode');
  const [commentText, setCommentText] = useState('');
  const [spoilerTag, setSpoilerTag] = useState(false);
  const [commentsLoading, setCommentsLoading] = useState(false);
  const [commentsLoadingMore, setCommentsLoadingMore] = useState(false);
  const [postingComment, setPostingComment] = useState(false);
  const [threadId, setThreadId] = useState<number | null>(null);
  const [tacMediaItemId, setTacMediaItemId] = useState<number | null>(null);
  const [tacUser, setTacUser] = useState<TacUserSummary | null>(null);
  const [comments, setComments] = useState<WatchCommentRow[]>([]);
  const [commentsTotalCount, setCommentsTotalCount] = useState(0);
  const [commentsHasMore, setCommentsHasMore] = useState(false);
  const [commentsPage, setCommentsPage] = useState(1);
  const [replyingTo, setReplyingTo] = useState<{ id: string; name: string } | null>(null);

  const [isDesktopEpisodeRail, setIsDesktopEpisodeRail] = useState(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(min-width: 1200px)').matches
      : false
  );
  const playerBoxRef = useRef<HTMLDivElement | null>(null);
  const moreRef = useRef<HTMLDivElement | null>(null);
  const serverRef = useRef<HTMLDivElement | null>(null);
  const commentsOpenRef = useRef(false);
  commentsOpenRef.current = commentsDrawerOpen;

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(min-width: 1200px)');
    const onChange = () => setIsDesktopEpisodeRail(mq.matches);
    onChange();
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  useEffect(() => {
    setHideSpoilers(settings.spoilerProtection);
  }, [settings.spoilerProtection]);

  useEffect(() => {
    setTheaterMode(false);
    setLightsOff(false);
    return () => {
      setTheaterMode(false);
      setLightsOff(false);
    };
  }, [animeId, setLightsOff, setTheaterMode]);

  useEffect(() => {
    if (!animeId) return;
    let cancelled = false;
    setLoading(true);
    setAnime(null);
    setTmdb(null);
    setSeasons([]);
    setShowAllRelated(false);
    setShowAllRecs(false);
    setCommentsDrawerOpen(false);
    setCommentsDrawerExpanded(false);

    fetchAnimeDetail(animeId)
      .then((res) => {
        if (!cancelled) {
          setAnime(res);
          setPlayerMode('stream');
          void fetchTmdbEnrichment(res, true).then((tmdbData) => {
            if (!cancelled) setTmdb(tmdbData);
          });
          void fetchAnimeSeasonsChain(res).then((chain) => {
            if (!cancelled) setSeasons(chain);
          });
        }
      })
      .catch(() => { if (!cancelled) setAnime(null); })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [animeId]);

  useEffect(() => {
    if (!anime) return;
    const art =
      anime.bannerImage || anime.coverImage.extraLarge || anime.coverImage.large || null;
    setAmbientArtwork(
      art ? { src: art, color: anime.coverImage.color, home: false } : null
    );
    return () => setAmbientArtwork(null);
  }, [anime, setAmbientArtwork]);

  const catalog = useEpisodeCatalog(anime?.id === animeId ? anime : null, requestedEp, currentAudio);
  const totalEpisodes = catalog.numbers.at(-1) || 0;
  const currentEp = nearestEpisode(catalog.numbers, requestedEp);
  const hasPrevious = catalog.tracks.has(currentEp - 1);
  const hasNext = catalog.tracks.has(currentEp + 1);

  useEffect(() => {
    if (!currentEp || currentEp === requestedEp) return;
    toast('Episode ' + requestedEp + ' is unavailable. Opening episode ' + currentEp + '.');
    setSearchParams({ ep: String(currentEp), audio: currentAudio }, { replace: true });
  }, [currentEp, requestedEp, currentAudio, setSearchParams]);

  const currentTmdbEp = tmdb?.episodes[currentEp];
  const durationSeconds = (currentTmdbEp?.runtime || anime?.duration || 24) * 60;

  // Trigger Kaizoku native player & scrapers
  useEffect(() => {
    if (!anime || !currentEp || !inNative || playerMode !== 'stream') return;
    postNative('PLAYER_OPEN', {
      anime,
      episode: currentEp,
      totalEpisodes,
      episodeNumbers: catalog.numbers,
      audio: currentAudio,
      preferredServer: settings.preferredProvider,
      episodeTitle: currentTmdbEp?.name || `Episode ${currentEp}`,
      episodeImage:
        currentTmdbEp?.stillLargeUrl ||
        currentTmdbEp?.stillUrl ||
        anime.bannerImage ||
        anime.coverImage.large,
      animeLogoUrl: tmdb?.logoUrl || null,
      scrollY: Math.round(window.scrollY || 0),
    });
  }, [anime?.id, currentEp, currentAudio, inNative, playerMode]);

  useEffect(() => {
    if (!anime || !currentEp || !inNative || playerMode !== 'stream') return;
    postNative('PLAYER_SESSION_META', {
      animeLogoUrl: tmdb?.logoUrl || null,
      episodeTitle: currentTmdbEp?.name || `Episode ${currentEp}`,
      episodeImage:
        currentTmdbEp?.stillLargeUrl ||
        currentTmdbEp?.stillUrl ||
        anime.bannerImage ||
        anime.coverImage.large,
      totalEpisodes,
      episodeNumbers: catalog.numbers,
    });
  }, [anime?.id, currentEp, tmdb, currentTmdbEp, totalEpisodes, catalog.numbers, inNative, playerMode]);

  useEffect(() => {
    if (!inNative) return;
    const unsubState = onNativeEvent<StreamUiState>('PLAYER_STREAM_STATE', (state) => {
      if (state) setNativeStream(state);
    });
    const unsubProg = onNativeEvent<{ watchedSeconds?: number }>('PLAYER_PROGRESS', (p) => {
      if (
        typeof p?.watchedSeconds === 'number' &&
        Number.isFinite(p.watchedSeconds) &&
        (commentsOpenRef.current || window.innerWidth >= 900)
      ) {
        const nextSec = Math.floor(p.watchedSeconds);
        setCurrentTime((prev) => (Math.floor(prev) === nextSec ? prev : nextSec));
      }
    });
    return () => {
      unsubState();
      unsubProg();
    };
  }, [inNative]);

  const isObscured =
    settingsOpen ||
    authOpen ||
    whatsNewOpen ||
    Boolean(listEditorAnime) ||
    Boolean(trailerAnime) ||
    mobileSearchOpen ||
    commentsDrawerExpanded ||
    playerMode === 'trailer';

  // Let native overlay render the floating Watch mobile header directly over scrolling stream
  useEffect(() => {
    if (!inNative || loading || !anime || !currentEp || playerMode !== 'stream' || isObscured || nativeStream.isMinimized) {
      document.documentElement.removeAttribute('data-native-watch-header');
      return;
    }
    const syncHeaderAttr = () => {
      if (window.innerWidth < 900) {
        document.documentElement.setAttribute('data-native-watch-header', 'true');
      } else {
        document.documentElement.removeAttribute('data-native-watch-header');
      }
    };
    syncHeaderAttr();
    window.addEventListener('resize', syncHeaderAttr);
    return () => {
      window.removeEventListener('resize', syncHeaderAttr);
      document.documentElement.removeAttribute('data-native-watch-header');
    };
  }, [inNative, loading, anime, currentEp, playerMode, isObscured, nativeStream.isMinimized]);

  // Sync exact .player-wrap coordinates cleanly (and stream 60fps scroll top when non-sticky)
  useEffect(() => {
    if (!inNative) return;
    if (loading || !anime || !currentEp) {
      postNative('PLAYER_LAYOUT', { visible: false, obscured: true });
      return;
    }

    let rafId = 0;
    let settleTimer = 0;
    let lastJson = '';
    const reportRect = () => {
      cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(() => {
        const el = playerBoxRef.current;
        if (!el) return;
        const rect = el.getBoundingClientRect();
        const isDesktop = window.innerWidth >= 900;
        const borderRadius = isDesktop || window.innerWidth >= 500 ? 18 : 0;
        const resolvedAccent =
          settings.playerColorMode === 'anime' && anime.coverImage.color
            ? anime.coverImage.color
            : settings.playerColorMode === 'custom'
              ? settings.customPlayerColor
              : '#ffffff';
        const payload = {
          visible: true,
          top: Math.round(rect.top),
          left: Math.round(rect.left),
          width: Math.round(rect.width),
          height: Math.round(rect.height),
          borderRadius,
          pinned: settings.pinPlayerOnMobile || commentsDrawerOpen || epDrawerOpen,
          lightsOff,
          obscured: isObscured,
          accentColor: resolvedAccent,
          scrollY: Math.round(window.scrollY || 0),
        };
        const serialized = JSON.stringify(payload);
        if (serialized !== lastJson) {
          lastJson = serialized;
          postNative('PLAYER_LAYOUT', payload);
        } else {
          postNative('PLAYER_SCROLL_TOP', {
            top: Math.round(rect.top),
            scrollY: Math.round(window.scrollY || 0),
          });
        }
      });
    };

    let scrollRafId = 0;
    let lastSentY = -1;
    const syncScrollTop = () => {
      scrollRafId = 0;
      const rawScrollY = Math.max(0, Math.round(window.scrollY || 0));
      if (window.innerWidth < 900 && !settings.pinPlayerOnMobile) {
        // Clamp offscreen scroll updates so long page scrolls don't flood the WebView bridge
        const maxOffscreenScroll = Math.max(460, Math.round((window.innerWidth * 9) / 16 + 140));
        const clampedScrollY = Math.min(maxOffscreenScroll, rawScrollY);
        if (clampedScrollY === lastSentY) return;
        lastSentY = clampedScrollY;
        postNative('PLAYER_SCROLL_TOP', {
          scrollY: clampedScrollY,
        });
        return;
      }
      const el = playerBoxRef.current;
      if (!el) return;
      postNative('PLAYER_SCROLL_TOP', {
        top: Math.round(el.getBoundingClientRect().top),
        scrollY: rawScrollY,
      });
    };

    const onScroll = () => {
      if (!scrollRafId) {
        scrollRafId = requestAnimationFrame(syncScrollTop);
      }
      window.clearTimeout(settleTimer);
      settleTimer = window.setTimeout(syncScrollTop, 90);
    };

    reportRect();
    const ro = new ResizeObserver(reportRect);
    if (playerBoxRef.current) ro.observe(playerBoxRef.current);
    ro.observe(document.documentElement);
    const unsubSafeArea = onNativeEvent('SAFE_AREA', reportRect);
    if (!settings.pinPlayerOnMobile) {
      window.addEventListener('scroll', onScroll, { passive: true });
      window.addEventListener('scrollend', syncScrollTop, { passive: true });
    }
    window.addEventListener('resize', reportRect);

    return () => {
      cancelAnimationFrame(rafId);
      cancelAnimationFrame(scrollRafId);
      window.clearTimeout(settleTimer);
      ro.disconnect();
      unsubSafeArea();
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('scrollend', syncScrollTop);
      window.removeEventListener('resize', reportRect);
    };
  }, [
    inNative,
    loading,
    anime?.id,
    currentEp,
    tmdb,
    nativeStream.isLoading,
    nativeStream.currentServer,
    settings.pinPlayerOnMobile,
    lightsOff,
    theaterMode,
    isObscured,
    epDrawerOpen,
    commentsDrawerOpen,
    settings.playerColorMode,
    settings.customPlayerColor,
  ]);

  useEffect(() => {
    if (!inNative) return;
    return () => {
      postNative('PLAYER_LAYOUT', { visible: false });
    };
  }, [inNative]);

  useEffect(() => {
    if (!anime || !currentEp) return;
    recordHistory(anime, currentEp, 0, durationSeconds, currentAudio);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [anime?.id, currentEp, currentAudio]);

  // The native host verifies the account. Web profile changes only trigger a refresh.
  const reactionActorUid = user?.uid || anilistUser?.id || anilistUser?.name || tacUser?.userID;

  useEffect(() => {
    if (!animeId) return;
    if (!inNative) {
      if (!reactionActorUid) {
        setReactions(emptyReactions);
        return;
      }
      try {
        const stored = localStorage.getItem(`kaizoku_web_rx_${reactionActorUid}_${animeId}`);
        const rx = stored === 'like' || stored === 'dislike' ? stored : null;
        setReactions({
          likes: Number(rx === 'like'),
          dislikes: Number(rx === 'dislike'),
          userReaction: rx,
          localOnly: true,
        });
      } catch {
        setReactions(emptyReactions);
      }
      return;
    }
    const request = ++reactionRequest.current;
    setReactions(emptyReactions);
    const refresh = async () => {
      // The profile may finish loading while the first tap is being saved.
      await pendingReaction.current?.catch(() => {});
      if (request !== reactionRequest.current) return;
      const state = await bridgeCall<ReactionState>('FIRESTORE_GET_REACTIONS', { animeId });
      if (request === reactionRequest.current) setReactions(state);
    };
    void refresh().catch(() => {});
    return () => {
      reactionRequest.current++;
    };
  }, [animeId, inNative, reactionActorUid]);

  const toTacSortBy = (mode: CommentSortMode) =>
    mode === 'best' ? 'Best' : mode === 'newest' ? 'New' : mode === 'oldest' ? 'Old' : 'Top';

  const loadComments = async (
    page = 1,
    append = false,
    fallbackThreadId?: number | null
  ) => {
    if (!animeId) return;
    if (append) setCommentsLoadingMore(true);
    else setCommentsLoading(true);
    try {
      if (commentSource === 'community' && inNative) {
        const offset = append ? comments.length : 0;
        const res = await bridgeCall<{
          mediaItemID: number | null;
          comments: WatchCommentRow[];
          totalCount?: number;
          hasMore?: boolean;
          tacUser?: TacUserSummary | null;
        }>('TAC_FETCH_COMMENTS', {
          malId: anime?.idMal ?? null,
          animeId,
          epNum: commentScope === 'episode' ? currentEp : 0,
          offset,
          sortBy: toTacSortBy(commentSortMode),
          limit: 15,
        });
        const nextRows = res?.comments || [];
        setTacMediaItemId(res?.mediaItemID ?? null);
        if (res?.tacUser !== undefined) {
          setTacUser(res.tacUser);
        }
        setComments((prev) => (append ? [...prev, ...nextRows] : nextRows));
        if (!append) {
          setCommentsTotalCount(res?.totalCount ?? nextRows.length);
        }
        setCommentsHasMore(Boolean(res?.hasMore));
        setCommentsPage(page);
      } else {
        const epNum = commentScope === 'episode' ? currentEp : null;
        const res = inNative
          ? await bridgeCall<{
              comments: WatchCommentRow[];
              threadId: number | null;
              totalCount?: number;
              hasMore?: boolean;
            }>('COMMENTS_FETCH', {
              animeId,
              epNum,
              page,
              ...(fallbackThreadId ? { fallbackThreadId } : {}),
            })
          : await fetchWatchCommentsWeb(animeId, epNum, page);
        const nextRows = res?.comments || [];
        setComments((prev) => (append ? [...prev, ...nextRows] : nextRows));
        setThreadId(res?.threadId || null);
        setCommentsTotalCount(res?.totalCount ?? nextRows.length);
        setCommentsHasMore(Boolean(res?.hasMore));
        setCommentsPage(page);
      }
    } catch {
      if (!append) {
        setComments([]);
        setCommentsTotalCount(0);
        setCommentsHasMore(false);
      }
    } finally {
      if (append) setCommentsLoadingMore(false);
      else setCommentsLoading(false);
    }
  };

  useEffect(() => {
    if (!inNative) return;
    bridgeCall<{ tacUser: TacUserSummary | null }>('TAC_GET_USER')
      .then((res) => {
        if (res && 'tacUser' in res) setTacUser(res.tacUser);
      })
      .catch(() => {});
    const unsub = onNativeEvent<{ tacUser?: TacUserSummary | null }>(
      'TAC_AUTH_CHANGED',
      (data) => {
        setTacUser(data?.tacUser ?? null);
        if (settings.showComments && commentSource === 'community') {
          void loadComments(1, false);
        }
      }
    );
    return unsub;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inNative]);

  useEffect(() => {
    if (currentEp && settings.showComments) {
      void loadComments(1, false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    animeId,
    anime?.idMal,
    currentEp,
    commentScope,
    commentSource,
    commentSortMode,
    settings.showComments,
  ]);

  const handleLoadMoreComments = () => {
    if (commentsLoadingMore || !commentsHasMore) return;
    void loadComments(commentsPage + 1, true);
  };

  const updateCommentInTree = (
    rows: WatchCommentRow[],
    commentId: string,
    updater: (row: WatchCommentRow) => WatchCommentRow
  ): WatchCommentRow[] =>
    rows.map((row) => {
      const updated = row.id === commentId ? updater(row) : row;
      return {
        ...updated,
        replies: updated.replies
          ? updateCommentInTree(updated.replies, commentId, updater)
          : undefined,
      };
    });

  const findCommentInTree = (rows: WatchCommentRow[], commentId: string): WatchCommentRow | null => {
    for (const r of rows) {
      if (r.id === commentId) return r;
      if (r.replies?.length) {
        const hit = findCommentInTree(r.replies, commentId);
        if (hit) return hit;
      }
    }
    return null;
  };

  const handleTacReaction = async (commentId: string, kind: 'like' | 'dislike') => {
    if (!inNative) return;
    if (!tacUser) {
      if (anilistUser) {
        toast('Community votes require a Community login', {
          action: {
            label: 'Use AniList',
            onClick: () => setCommentSource('anilist'),
          },
        });
      } else {
        toast('Log in to The Anime Community to vote');
        void bridgeCall('TAC_OPEN_AUTH', { mode: 'login' }).catch(() => {});
      }
      return;
    }
    if (!tacUser.emailVerified) {
      toast.error('Verify your email on The Anime Community first');
      return;
    }
    const existing = findCommentInTree(comments, commentId);
    if (!existing) return;

    const prevState = {
      isLiked: Boolean(existing.isLiked),
      isDisliked: Boolean(existing.isDisliked),
      likeCount: existing.likeCount || 0,
      dislikeCount: existing.dislikeCount || 0,
    };

    setComments((prev) =>
      updateCommentInTree(prev, commentId, (row) => {
        let likes = row.likeCount || 0;
        let dislikes = row.dislikeCount || 0;
        let liked = Boolean(row.isLiked);
        let disliked = Boolean(row.isDisliked);
        if (kind === 'like') {
          if (liked) {
            liked = false;
            likes = Math.max(0, likes - 1);
          } else {
            if (disliked) {
              disliked = false;
              dislikes = Math.max(0, dislikes - 1);
            }
            liked = true;
            likes += 1;
          }
        } else {
          if (disliked) {
            disliked = false;
            dislikes = Math.max(0, dislikes - 1);
          } else {
            if (liked) {
              liked = false;
              likes = Math.max(0, likes - 1);
            }
            disliked = true;
            dislikes += 1;
          }
        }
        return {
          ...row,
          isLiked: liked,
          isDisliked: disliked,
          likeCount: likes,
          dislikeCount: dislikes,
        };
      })
    );

    try {
      await bridgeCall('TAC_TOGGLE_REACTION', { commentId, reaction: kind });
    } catch (err: any) {
      setComments((prev) =>
        updateCommentInTree(prev, commentId, (row) => ({ ...row, ...prevState }))
      );
      toast.error(err?.message || 'Failed to update comment vote');
    }
  };

  const handleToggleCommentLike = async (commentId: string) => {
    if (commentSource === 'community' && inNative) {
      await handleTacReaction(commentId, 'like');
      return;
    }
    if (!inNative || !anilistUser) {
      toast('Connect your AniList account in Settings to vote on comments');
      return;
    }
    const existing = findCommentInTree(comments, commentId);
    if (!existing) return;
    const prevLiked = Boolean(existing.isLiked);
    const prevLikes = existing.likeCount || 0;
    const optimisticLiked = !prevLiked;
    const optimisticLikes = Math.max(0, prevLikes + (optimisticLiked ? 1 : -1));
    setComments((prev) =>
      updateCommentInTree(prev, commentId, (row) => ({
        ...row,
        isLiked: optimisticLiked,
        likeCount: optimisticLikes,
      }))
    );
    try {
      const res = await bridgeCall<{ id: string; likeCount: number; isLiked: boolean }>(
        'COMMENTS_TOGGLE_LIKE',
        { commentId }
      );
      if (res) {
        setComments((prev) =>
          updateCommentInTree(prev, commentId, (row) => ({
            ...row,
            isLiked: Boolean(res.isLiked),
            likeCount: res.likeCount ?? optimisticLikes,
          }))
        );
      }
    } catch {
      setComments((prev) =>
        updateCommentInTree(prev, commentId, (row) => ({
          ...row,
          isLiked: prevLiked,
          likeCount: prevLikes,
        }))
      );
      toast.error('Failed to update comment vote');
    }
  };

  const handleLoadMoreReplies = async (commentId: string) => {
    if (!inNative || commentSource !== 'community') return;
    const existing = findCommentInTree(comments, commentId);
    const offset = existing?.replies?.length || 0;
    const res = await bridgeCall<{ replies: WatchCommentRow[]; hasMore: boolean }>(
      'TAC_FETCH_REPLIES',
      {
        commentId,
        offset,
        sortBy: toTacSortBy(commentSortMode),
        limit: 10,
      }
    );
    if (!res) return;
    setComments((prev) =>
      updateCommentInTree(prev, commentId, (row) => {
        const seen = new Set((row.replies || []).map((r) => r.id));
        const merged = [...(row.replies || [])];
        for (const r of res.replies || []) {
          if (!seen.has(r.id)) merged.push(r);
        }
        return {
          ...row,
          replies: merged,
          hasMoreReplies: Boolean(res.hasMore),
        };
      })
    );
  };

  const handleDeleteComment = async (commentId: string) => {
    if (!inNative) return;
    try {
      if (commentSource === 'community') {
        await bridgeCall('TAC_DELETE_COMMENT', { commentId });
      } else {
        await bridgeCall('COMMENTS_DELETE', { commentId });
      }
      setComments((prev) =>
        updateCommentInTree(prev, commentId, (row) => ({
          ...row,
          text: '[deleted]',
          displayName: '[deleted]',
          isMine: false,
        }))
      );
      toast.success('Comment deleted');
    } catch (err: any) {
      toast.error(err?.message || 'Failed to delete comment');
    }
  };

  const handleSeekTimestamp = (seconds: number) => {
    if (!Number.isFinite(seconds) || seconds < 0) return;
    if (inNative) {
      postNative('PLAYER_SEEK', { seconds });
    } else {
      setCurrentTime(seconds);
    }
    toast(`Jumped to ${formatClock(seconds)}`);
  };

  const computeBelowPlayerTop = () => {
    const rect = playerBoxRef.current?.getBoundingClientRect();
    const safeTopPx =
      parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--tv-safe-top')) || 0;
    const minTop = Math.round(54 + safeTopPx);
    if (rect && rect.top >= minTop - 2) {
      return `${Math.max(minTop, Math.round(rect.bottom))}px`;
    }
    if (window.scrollY > 4) {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
    return 'calc(54px + var(--tv-safe-top, 0px) + 56.25vw)';
  };

  const handleToggleReaction = async (kind: 'like' | 'dislike') => {
    if (!inNative) {
      if (!reactionActorUid) {
        toast('Sign in to react to this anime', {
          action: { label: 'Sign in', onClick: () => openAuth('signin') },
        });
        return;
      }
      const nextReaction = reactions.userReaction === kind ? null : kind;
      try {
        const key = `kaizoku_web_rx_${reactionActorUid}_${animeId}`;
        if (nextReaction) localStorage.setItem(key, nextReaction);
        else localStorage.removeItem(key);
      } catch {
        // Ignore storage errors
      }
      setReactions({
        likes: Number(nextReaction === 'like'),
        dislikes: Number(nextReaction === 'dislike'),
        userReaction: nextReaction,
        localOnly: true,
      });
      return;
    }
    if (pendingReaction.current) return;
    const request = reactionRequest.current;
    setReacting(true);
    try {
      pendingReaction.current = bridgeCall<ReactionState>('FIRESTORE_TOGGLE_REACTION', {
        animeId,
        animeTitle: anime ? getDisplayTitle(anime, settings.titleLanguage) : 'Anime',
        reaction: kind,
      });
      const state = await pendingReaction.current;
      if (request === reactionRequest.current) {
        reactionRequest.current++;
        setReactions(state);
      }
      if (state.localOnly && state.userReaction) {
        toast('Reaction saved on this device only');
      }
    } catch (err) {
      if (err instanceof Error && err.message === 'Sign in to react to this anime') {
        toast(err.message, {
          action: { label: 'Sign in', onClick: () => openAuth('signin') },
        });
      } else {
        toast.error('Failed to update reaction');
      }
    } finally {
      pendingReaction.current = null;
      setReacting(false);
    }
  };

  const handlePostComment = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = commentText.trim();
    if (!trimmed || postingComment || !inNative) return;
    if (commentSource === 'community') {
      if (!tacUser) {
        void bridgeCall('TAC_OPEN_AUTH', { mode: 'login' }).catch(() => {});
        return;
      }
      if (!tacMediaItemId) {
        toast.error('Comment section is still loading');
        return;
      }
      setPostingComment(true);
      try {
        await bridgeCall('TAC_POST_COMMENT', {
          mediaItemID: tacMediaItemId,
          text: trimmed,
          spoiler: spoilerTag,
          parentCommentId: replyingTo?.id || null,
        });
        setCommentText('');
        setSpoilerTag(false);
        setReplyingTo(null);
        await loadComments(1, false);
        toast.success('Comment posted');
      } catch (err: any) {
        toast.error(err?.message || 'Failed to post comment');
      } finally {
        setPostingComment(false);
      }
      return;
    }

    if (!anilistUser) {
      toast.error('Connect your AniList account in Settings to post comments');
      return;
    }
    setPostingComment(true);
    try {
      const res = await bridgeCall<{ ok: boolean; threadId?: number }>('COMMENTS_POST', {
        animeId,
        animeTitle: anime ? getDisplayTitle(anime, settings.titleLanguage) : 'Anime',
        epNum: commentScope === 'episode' ? currentEp : null,
        threadId,
        text: spoilerTag ? `~!\n${trimmed}\n!~` : trimmed,
        parentCommentId: replyingTo?.id || undefined,
      });
      const nextThreadId = res?.threadId || threadId;
      if (nextThreadId) setThreadId(nextThreadId);
      setCommentText('');
      setSpoilerTag(false);
      setReplyingTo(null);
      await loadComments(1, false, nextThreadId);
      toast.success('Comment posted');
    } catch (err: any) {
      toast.error(err?.message || 'Failed to post comment');
    } finally {
      setPostingComment(false);
    }
  };

  // Close downward dropdowns on outside pointer down
  useEffect(() => {
    if (!moreOpen && !serverMenuOpen) return;
    const onDown = (e: MouseEvent) => {
      if (moreOpen && !moreRef.current?.contains(e.target as Node)) setMoreOpen(false);
      if (serverMenuOpen && !serverRef.current?.contains(e.target as Node)) {
        setServerMenuOpen(false);
      }
    };
    window.addEventListener('mousedown', onDown);
    return () => window.removeEventListener('mousedown', onDown);
  }, [moreOpen, serverMenuOpen]);

  const watchedMaxEp = useMemo(() => {
    const wlProg = (watchlist && anime?.id ? watchlist[anime.id]?.progress : 0) || 0;
    const histList = Array.isArray(history) ? history : [];
    const histEp = histList.find((h) => h?.anime?.id === anime?.id)?.episode || 0;
    return Math.max(wlProg, histEp);
  }, [watchlist, history, anime?.id]);

  const episodeNumbers = useMemo(() => {
    let arr = catalog.numbers.slice();
    const q = epSearch.trim().toLowerCase();
    if (q) {
      arr = arr.filter((ep) => {
        const t = (
          tmdb?.episodes[ep]?.name ||
          findStreamingEpisode(anime?.streamingEpisodes, ep)?.title ||
          ''
        ).toLowerCase();
        return String(ep).includes(q) || t.includes(q);
      });
    }
    return epSort === 'desc' ? arr.reverse() : arr;
  }, [catalog.numbers, epSort, epSearch, tmdb, anime]);

  const cycleEpisodeView = () => {
    const order: EpisodeListLayout[] = ['grid', 'compact', 'image'];
    const next = order[(order.indexOf(settings.episodeListLayout) + 1) % order.length];
    updateSettings({ episodeListLayout: next });
  };

  const selectEpisode = (epNum: number) => {
    if (!catalog.tracks.has(epNum)) return;
    setSearchParams({ ep: String(epNum), audio: currentAudio }, { replace: true });
    setCurrentTime(0);
    setEpDrawerOpen(false);
    setDrawerDragY(0);
  };

  if (loading || (anime && catalog.pending)) {
    return (
      <div
        className="pt-[calc(54px+var(--tv-safe-top,0px))] pb-12 space-y-4"
        style={{ paddingInline: 'var(--tv-gutter)', marginLeft: 'var(--rail-width)' }}
      >
        <div className="skeleton aspect-video w-full rounded-[var(--tv-radius-panel)]" />
        <div className="skeleton h-32 w-full rounded-[var(--tv-radius-panel)]" />
        <div className="skeleton h-12 w-full rounded-full" />
      </div>
    );
  }

  if (!anime) {
    return (
      <div
        className="pt-32 text-center text-sm text-muted-foreground"
        style={{ paddingInline: 'var(--tv-gutter)', marginLeft: 'var(--rail-width)' }}
      >
        Could not load anime stream details.
      </div>
    );
  }

  if (!currentEp) {
    return (
      <div className="pt-36 px-6 space-y-4 text-center">
        <h1 className="font-semibold">{getDisplayTitle(anime, settings.titleLanguage)}</h1>
        <p className="text-sm text-muted-foreground">No episodes are available to play right now.</p>
        <button type="button" onClick={catalog.retry} className="tv-control rounded-full bg-secondary px-5 py-2">Check again</button>
        <Link className="block text-sm underline" to={`/info/${anime.id}/${slugifyTitle(anime.title.romaji || 'anime')}`}>View details</Link>
      </div>
    );
  }

  const title = getDisplayTitle(anime, settings.titleLanguage);
  const slug = slugifyTitle(anime.title.romaji || title);
  const currentStreamEp = findStreamingEpisode(anime.streamingEpisodes, currentEp);
  const bgArt =
    currentTmdbEp?.stillLargeUrl ||
    currentTmdbEp?.stillUrl ||
    currentStreamEp?.thumbnail ||
    anime.bannerImage ||
    anime.coverImage.extraLarge ||
    '';

  const recommendations =
    anime.recommendations?.nodes
      .map((n) => n.mediaRecommendation)
      .filter((x): x is AniListAnime => Boolean(x)) ?? [];

  const relatedList = (anime.relations?.edges || []).filter((e) => {
    if (!e.node?.id || !e.node.format || !isReleasedAnime(e.node)) return false;
    if (seasons.some((s) => s.id === e.node.id && (e.relationType === 'PREQUEL' || e.relationType === 'SEQUEL'))) {
      return false;
    }
    return ['TV', 'TV_SHORT', 'OVA', 'ONA', 'SPECIAL', 'MOVIE', 'MUSIC'].includes(e.node.format);
  });

  const normalizedPrefProvider = (() => {
    const raw = (settings.preferredProvider || '').trim();
    const lower = raw.toLowerCase();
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
    return raw || 'Kaizoku 1';
  })();
  const streamMatchesCurrent =
    nativeStream.animeId === animeId &&
    nativeStream.episode === currentEp &&
    nativeStream.audio === currentAudio;
  const failed = streamMatchesCurrent && Boolean(nativeStream.error);
  const connecting = inNative && (!streamMatchesCurrent || nativeStream.isLoading);
  const availableServers = inNative
    ? (streamMatchesCurrent ? nativeStream.servers : [])
    : currentAudio === 'sub'
      ? ['Kaizoku 1', 'Kaizoku 2', 'Kaizoku 3', 'Hard Sub']
      : ['Kaizoku 1', 'Kaizoku 2', 'Kaizoku 3'];
  const candidateServer =
    (streamMatchesCurrent ? nativeStream.currentServer : '') ||
    normalizedPrefProvider ||
    availableServers[0];
  const activeServerName =
    currentAudio === 'dub' && candidateServer.toLowerCase() === 'hard sub'
      ? availableServers[0] || 'Kaizoku 1'
      : candidateServer;

  const renderEpisodeListBody = () => {
    if (settings.episodeListLayout === 'grid') {
      return (
        <div className="grid grid-cols-5 sm:grid-cols-6 xl:grid-cols-5 gap-2">
          {episodeNumbers.map((ep) => {
            const active = ep === currentEp;
            return (
              <button
                key={ep}
                type="button"
                onClick={() => selectEpisode(ep)}
                className={`tv-control h-10 rounded-xl font-mono text-xs font-semibold cursor-pointer ${active
                    ? 'bg-primary text-primary-foreground shadow-sm'
                    : 'bg-secondary/75 text-foreground hover:bg-accent'
                  }`}
              >
                {ep}
              </button>
            );
          })}
        </div>
      );
    }

    if (settings.episodeListLayout === 'compact') {
      return (
        <div className="space-y-1.5">
          {episodeNumbers.map((ep) => {
            const active = ep === currentEp;
            const tmdbEp = tmdb?.episodes[ep];
            const streamEp = findStreamingEpisode(anime.streamingEpisodes, ep);
            return (
              <button
                key={ep}
                type="button"
                onClick={() => selectEpisode(ep)}
                className={`tv-control flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2.5 text-left text-xs cursor-pointer ${active
                    ? 'bg-primary text-primary-foreground'
                    : 'bg-secondary/60 text-foreground hover:bg-accent'
                  }`}
              >
                <span className="truncate font-semibold">
                  <span className="font-mono mr-2 opacity-75">{ep}.</span>
                  {hideSpoilers
                    ? `Episode ${ep}`
                    : tmdbEp?.name || streamEp?.title || `Episode ${ep}`}
                </span>
                {active && <Play className="size-3.5 fill-current shrink-0" />}
              </button>
            );
          })}
        </div>
      );
    }

    return (
      <div className="space-y-2.5">
        {episodeNumbers.map((ep) => {
          const active = ep === currentEp;
          const isWatched = ep <= watchedMaxEp;
          const tmdbEp = tmdb?.episodes[ep];
          const streamEp = findStreamingEpisode(anime.streamingEpisodes, ep);
          const thumb =
            tmdbEp?.stillUrl ||
            streamEp?.thumbnail ||
            anime.bannerImage ||
            anime.coverImage.large ||
            '';
          const epTitle = hideSpoilers
            ? `Episode ${ep}`
            : tmdbEp?.name || streamEp?.title || `Episode ${ep}`;
          const epDesc = hideSpoilers
            ? 'Spoiler protection active — description hidden.'
            : tmdbEp?.overview ||
            (tmdbEp?.runtime ? `${tmdbEp.runtime} min` : `Watch Episode ${ep}`);
          const airLabel = formatEpDate(tmdbEp?.airDate);
          const hasSub = catalog.tracks.get(ep)?.sub;
          const hasDub = catalog.tracks.get(ep)?.dub;

          return (
            <button
              key={ep}
              type="button"
              onClick={() => selectEpisode(ep)}
              className={`tv-control flex w-full items-stretch overflow-hidden rounded-2xl border text-left cursor-pointer transition-colors ${active
                  ? 'border-white bg-white text-zinc-950 shadow-md'
                  : 'border-foreground/10 bg-foreground/[0.06] text-foreground hover:bg-foreground/[0.11]'
                }`}
            >
              <div className="relative w-[132px] sm:w-[140px] min-h-[78px] shrink-0 overflow-hidden bg-black/55">
                {thumb && (
                  <img
                    src={thumb}
                    alt={`Episode ${ep}`}
                    className={`h-full w-full object-cover ${hideSpoilers ? 'blur-sm scale-110' : ''
                      }`}
                  />
                )}
                {active && (
                  <span className="pointer-events-none absolute inset-0 grid place-items-center bg-black/20">
                    <Play className="size-6 fill-white text-white drop-shadow-[0_2px_8px_rgba(0,0,0,0.85)]" />
                  </span>
                )}
                <span className="absolute bottom-1.5 left-1.5 rounded-md bg-black/80 px-1.5 py-0.5 text-[0.625rem] font-bold tracking-wide text-white backdrop-blur-xs">
                  EP {ep}
                </span>
              </div>

              <div className="flex min-w-0 flex-1 flex-col justify-between gap-1 px-3 py-2">
                <div className="space-y-0.5">
                  <div className="flex items-start justify-between gap-2">
                    <p
                      className={`line-clamp-1 text-[0.8125rem] font-bold leading-snug ${active ? 'text-zinc-950' : 'text-foreground'
                        }`}
                    >
                      {epTitle}
                    </p>
                    {(active || isWatched) && (
                      <Check
                        className={`size-3.5 shrink-0 mt-0.5 ${active ? 'text-zinc-700' : 'text-muted-foreground/80'
                          }`}
                      />
                    )}
                  </div>
                  <p
                    className={`line-clamp-2 text-[0.6875rem] leading-[1.35] ${active ? 'text-zinc-600' : 'text-muted-foreground'
                      }`}
                  >
                    {epDesc}
                  </p>
                </div>

                <div
                  className={`flex items-center justify-between gap-2 pt-0.5 text-[0.625rem] ${active ? 'text-zinc-600' : 'text-muted-foreground'
                    }`}
                >
                  <span className="inline-flex items-center gap-1.5">
                    {hasSub && <Captions className="size-3.5" />}
                    {hasDub && <Mic className="size-3" />}
                  </span>
                  {airLabel && <span className="truncate font-medium">{airLabel}</span>}
                </div>
              </div>
            </button>
          );
        })}
      </div>
    );
  };

  return (
    <>
      {settings.pinPlayerOnMobile && (
        <div aria-hidden="true" className="fixed inset-x-0 top-0 z-[39] h-[calc(54px+var(--tv-safe-top,0px))] bg-background pointer-events-none min-[900px]:hidden" />
      )}
      {lightsOff && (
        <div
          onClick={() => setLightsOff(false)}
          className="fixed inset-0 z-[45] bg-[#000000db] backdrop-blur-[2px] transition-opacity duration-300"
        />
      )}

      <div
        className="pt-[calc(54px+var(--tv-safe-top,0px))] min-[900px]:pt-[calc(var(--tv-nav-top)+var(--tv-nav-height)+var(--banner-height)+1.25rem)] pb-14"
        style={{
          paddingInline: 'var(--tv-gutter)',
          marginLeft: 'var(--rail-width)',
        }}
      >
        <div className="watch-layout">
          {/* ============================================================
              1. LOCKED PLAYER SURFACE (.watch-player-area)
             ============================================================ */}
          <div
            className={`watch-player-area relative ${lightsOff ? 'z-[50]' : 'z-[30]'
              } ${settings.pinPlayerOnMobile
                ? 'max-[1199px]:sticky max-[1199px]:top-[calc(54px+var(--tv-safe-top,0px))] max-[1199px]:z-30'
                : ''
              } max-[499px]:-mx-[var(--tv-gutter)]`}
          >
            <div
              ref={playerBoxRef}
              className={`player-wrap relative w-full overflow-hidden ${inNative && playerMode === 'stream'
                  ? 'bg-transparent ring-0 shadow-none sm:rounded-[var(--tv-radius-panel)]'
                  : 'bg-black sm:rounded-[var(--tv-radius-panel)] ring-1 ring-white/10 shadow-2xl'
                } ${anime.format === 'MOVIE' ? 'aspect-[21/9] max-h-[70svh]' : ''}`}
            >
              {playerMode === 'trailer' && anime.trailer?.id ? (
                <>
                  <YouTubeEmbed
                    videoId={anime.trailer.id}
                    title={`${title} Official Trailer`}
                    autoplay
                    fallbackMode="card"
                    fallbackPosterUrl={bgArt}
                  />
                  <button
                    type="button"
                    onClick={() => setPlayerMode('stream')}
                    className="tv-control tv-glass tv-compact-glass absolute top-3 left-3 z-10 rounded-full px-3 py-1.5 text-xs font-semibold text-white cursor-pointer"
                  >
                    ← Back to Episode {currentEp}
                  </button>
                </>
              ) : inNative ? (
                <div className="h-full w-full select-none pointer-events-none" />
              ) : (
                <div className="relative h-full w-full select-none">
                  {bgArt && (
                    <img src={bgArt} alt="" className="h-full w-full object-cover opacity-35" />
                  )}
                  <div className="absolute inset-0 bg-gradient-to-t from-black via-black/45 to-black/65" />
                  <div className="absolute inset-0 flex flex-col justify-between p-4 text-white">
                    <div className="flex items-center justify-between">
                      <span className="rounded-full bg-white/15 px-3 py-1 text-xs font-semibold">
                        {title} — Episode {currentEp} ({currentAudio.toUpperCase()})
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <div className="flex items-center gap-2">
                        <button type="button" onClick={() => setPlaying((p) => !p)}>
                          {playing ? <Pause className="size-5" /> : <Play className="size-5" />}
                        </button>
                        <button type="button" onClick={() => setCurrentTime((t) => Math.max(0, t - 10))}>
                          <RotateCcw className="size-4" />
                        </button>
                        <button type="button" onClick={() => setCurrentTime((t) => t + 10)}>
                          <RotateCw className="size-4" />
                        </button>
                        <button type="button" onClick={() => setMuted((m) => !m)}>
                          {muted ? <VolumeX className="size-4" /> : <Volume2 className="size-4" />}
                        </button>
                        <span className="font-mono">{formatClock(currentTime)}</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => setSpeed((s) => (s === 1 ? 1.5 : s === 1.5 ? 2 : 1))}
                      >
                        {speed}x
                      </button>
                      <button
                        type="button"
                        onClick={() => void playerBoxRef.current?.requestFullscreen?.()}
                      >
                        <Maximize className="size-4" />
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* ============================================================
              2. STICKY DESKTOP EPISODE SIDEBAR (.watch-ep-area)
             ============================================================ */}
          <aside className="watch-ep-area hidden min-[1200px]:flex flex-col tv-panel tv-watch-frosted overflow-hidden">
            <div className="flex items-center justify-between gap-2 px-4 py-3 border-b border-border/80">
              <div>
                <h2 className="text-sm font-bold">Episodes</h2>
                <p className="text-[0.6875rem] text-muted-foreground tabular-nums">
                  {catalog.numbers.length} available · EP {currentEp} active
                </p>
              </div>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={cycleEpisodeView}
                  title={`Switch view (${settings.episodeListLayout})`}
                  className="tv-control grid size-8 place-items-center rounded-full bg-secondary hover:bg-accent cursor-pointer"
                >
                  {settings.episodeListLayout === 'grid' ? (
                    <LayoutGrid className="size-3.5" />
                  ) : settings.episodeListLayout === 'compact' ? (
                    <List className="size-3.5" />
                  ) : (
                    <ImageIcon className="size-3.5" />
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => setEpSort((s) => (s === 'asc' ? 'desc' : 'asc'))}
                  title="Reverse episode order"
                  className="tv-control grid size-8 place-items-center rounded-full bg-secondary hover:bg-accent cursor-pointer"
                >
                  <ArrowDownUp className="size-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setHideSpoilers((v) => !v)}
                  title="Toggle spoiler protection"
                  className={`tv-control grid size-8 place-items-center rounded-full cursor-pointer ${hideSpoilers
                      ? 'bg-primary text-primary-foreground'
                      : 'bg-secondary hover:bg-accent'
                    }`}
                >
                  <EyeOff className="size-3.5" />
                </button>
              </div>
            </div>
            <div className="flex-1 overflow-y-auto p-3.5">
              {isDesktopEpisodeRail ? renderEpisodeListBody() : null}
            </div>
          </aside>

          {/* ============================================================
              3. CONTROLS, EPISODE BAR, SEASONS & COMMENTS (.watch-controls-area)
             ============================================================ */}
          <div className="watch-controls-area space-y-3.5 mt-3">
            {/* Compact Top Info + Sub/Server Dropdown + Downward ⋮ Menu Card (Matches kaizoku Mobile!) */}
            <div
              className={`tv-panel p-3.5 space-y-3 relative ${moreOpen || serverMenuOpen ? 'z-[55]' : 'z-[25]'
                }`}
            >
              <div className="flex items-start gap-3">
                <Link
                  to={`/info/${anime.id}/${slug}`}
                  className="w-16 shrink-0 aspect-[2/3] overflow-hidden rounded-xl bg-muted ring-1 ring-border/60"
                >
                  <img
                    src={anime.coverImage.large || anime.coverImage.medium || ''}
                    alt={title}
                    className="h-full w-full object-cover"
                  />
                </Link>

                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex items-start justify-between gap-2">
                    <Link
                      to={`/info/${anime.id}/${slug}`}
                      className="text-sm sm:text-base font-bold tracking-tight leading-snug line-clamp-2 hover:underline"
                    >
                      {title}
                    </Link>
                    <AddToListButton anime={anime} variant="icon" />
                  </div>

                  <p className="text-[0.6875rem] text-muted-foreground tabular-nums">
                    {formatMediaFormat(anime.format)}
                    {anime.seasonYear ? ` · ${anime.seasonYear}` : ''}
                    {` · CC ${catalog.subCount}`}
                    {catalog.dubCount ? ` · Mic ${catalog.dubCount}` : ''}
                    {anime.status ? ` · ${formatMediaStatus(anime.status)}` : ''}
                  </p>

                  <div className="flex flex-wrap items-center gap-2 pt-0.5 text-[0.6875rem]">
                    <span className={`inline-flex items-center gap-1.5 font-semibold tabular-nums ${failed ? 'text-red-400' : 'text-emerald-400'}`}>
                      <span
                        className={`size-1.5 rounded-full ${connecting ? 'bg-amber-400 animate-pulse' : 'bg-current'
                          }`}
                      />
                      {failed ? 'Stream unavailable' : connecting
                        ? 'Connecting...'
                        : `Episode ${currentEp}${nativeStream.qualityHeight ? ` · ${nativeStream.qualityHeight}p` : ''
                        }`}
                    </span>
                  </div>
                </div>
              </div>

              {/* Compact Expandable Synopsis */}
              {anime.description && (
                <div>
                  <button
                    type="button"
                    onClick={() => setSynopsisOpen((v) => !v)}
                    className="w-full text-left cursor-pointer"
                  >
                    <p
                      className={`text-xs text-muted-foreground leading-relaxed ${synopsisOpen ? '' : 'line-clamp-2'
                        }`}
                    >
                      {stripHtml(anime.description)}
                    </p>
                  </button>
                </div>
              )}

              {/* Sub/Dub | Server Selector | Likes | Downward ⋮ Options */}
              <div className="flex items-center gap-2 pt-0.5 relative">
                <SlidingPill className="tv-segmented tv-compact-glass shrink-0">
                  {(['sub', 'dub'] as const).map((a) => (
                    <button
                      key={a}
                      type="button"
                      aria-pressed={currentAudio === a}
                      onClick={() => {
                        if (currentAudio !== a) {
                          setSearchParams({ ep: String(currentEp), audio: a }, { replace: true });
                        }
                        updateSettings({ defaultAudio: a });
                      }}
                      className="uppercase !min-h-8 !px-3 !text-xs"
                    >
                      {a}
                    </button>
                  ))}
                </SlidingPill>

                {/* Server Selector Pill Dropdown (Opens DOWNWARD cleanly below player!) */}
                <div ref={serverRef} className="relative flex-1 min-w-0">
                  <button
                    type="button"
                    disabled={!availableServers.length}
                    onClick={() => {
                      setMoreOpen(false);
                      setServerMenuOpen((v) => !v);
                    }}
                    className="tv-control tv-glass tv-compact-glass flex h-9 w-full items-center justify-center gap-1.5 rounded-full px-3 text-xs font-semibold cursor-pointer"
                  >
                    <Zap className="size-3.5 shrink-0" />
                    <span className="truncate">{availableServers.length ? activeServerName : nativeStream.error ? 'Unavailable' : 'Connecting...'}</span>
                    <ChevronDown
                      className={`size-3.5 shrink-0 transition-transform ${serverMenuOpen ? 'rotate-180' : ''
                        }`}
                    />
                  </button>

                  {serverMenuOpen && (
                    <div
                      data-state="open"
                      className="tv-menu absolute left-0 right-0 top-[calc(100%+0.45rem)] z-[65] rounded-[var(--tv-radius-panel)] p-1.5 text-xs space-y-0.5 shadow-2xl"
                    >
                      {availableServers.map((srv) => {
                        const isSel = activeServerName.toLowerCase() === srv.toLowerCase();
                        return (
                          <button
                            key={srv}
                            type="button"
                            onClick={() => {
                              updateSettings({ preferredProvider: srv });
                              if (inNative) postNative('PLAYER_SWITCH_SERVER', { server: srv });
                              setServerMenuOpen(false);
                              toast(`Switching to ${srv}`);
                            }}
                            className={`flex w-full items-center justify-between rounded-xl px-3 py-2 font-semibold cursor-pointer ${isSel ? 'bg-primary text-primary-foreground' : 'hover:bg-accent'
                              }`}
                          >
                            <span>{srv}</span>
                            {isSel && <Check className="size-3.5" />}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Like / Dislike */}
                <button
                  type="button"
                  onClick={() => void handleToggleReaction('like')}
                  aria-label="Like"
                  aria-pressed={reactions.userReaction === 'like'}
                  disabled={reacting}
                  className={`tv-control inline-flex h-9 items-center gap-1 rounded-full px-2.5 text-xs font-semibold cursor-pointer shrink-0 ${reactions.userReaction === 'like'
                      ? 'bg-primary text-primary-foreground'
                      : 'tv-glass tv-compact-glass'
                    }`}
                >
                  <ThumbsUp className="size-3.5" />
                  <span>{reactions.likes}</span>
                </button>

                <button
                  type="button"
                  onClick={() => void handleToggleReaction('dislike')}
                  aria-label="Dislike"
                  aria-pressed={reactions.userReaction === 'dislike'}
                  disabled={reacting}
                  className={`tv-control inline-flex h-9 items-center gap-1 rounded-full px-2.5 text-xs font-semibold cursor-pointer shrink-0 ${reactions.userReaction === 'dislike'
                      ? 'bg-destructive text-white'
                      : 'tv-glass tv-compact-glass'
                    }`}
                >
                  <ThumbsDown className="size-3.5" />
                </button>

                {/* 3-Dot Menu — ALWAYS Opens DOWNWARD (`top-[calc(100%+0.45rem)]`) so it NEVER hides under player! */}
                <div ref={moreRef} className="relative shrink-0">
                  <button
                    type="button"
                    aria-label="More playback options"
                    aria-expanded={moreOpen}
                    onClick={() => {
                      setServerMenuOpen(false);
                      setMoreOpen((v) => !v);
                    }}
                    className={`tv-control tv-glass tv-compact-glass grid size-9 place-items-center rounded-full cursor-pointer ${lightsOff ? 'relative z-[55]' : ''
                      }`}
                  >
                    <MoreVertical className="size-4" />
                  </button>

                  {moreOpen && (
                    <div
                      data-state="open"
                      className="tv-menu absolute right-0 top-[calc(100%+0.45rem)] z-[65] w-56 rounded-[var(--tv-radius-panel)] p-2 text-xs space-y-1 shadow-2xl"
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setLightsOff(!lightsOff);
                          setMoreOpen(false);
                        }}
                        className="flex w-full items-center justify-between rounded-xl px-3 py-2 font-semibold hover:bg-accent cursor-pointer"
                      >
                        <span className="flex items-center gap-2">
                          <Lightbulb className="size-3.5" />
                          <span>{lightsOff ? 'Lights on' : 'Lights off'}</span>
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          updateSettings({
                            autoSkipIntroOutro: !settings.autoSkipIntroOutro,
                          })
                        }
                        className="flex w-full items-center justify-between rounded-xl px-3 py-2 font-semibold hover:bg-accent cursor-pointer"
                      >
                        <span>Auto skip intro/outro</span>
                        <span className="font-mono text-muted-foreground">
                          {settings.autoSkipIntroOutro ? 'ON' : 'OFF'}
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          updateSettings({ autoplayNext: !settings.autoplayNext })
                        }
                        className="flex w-full items-center justify-between rounded-xl px-3 py-2 font-semibold hover:bg-accent cursor-pointer"
                      >
                        <span>Autoplay next ep</span>
                        <span className="font-mono text-muted-foreground">
                          {settings.autoplayNext ? 'ON' : 'OFF'}
                        </span>
                      </button>
                      {anime.trailer?.id && (
                        <button
                          type="button"
                          onClick={() => {
                            setMoreOpen(false);
                            setPlayerMode((m) => (m === 'trailer' ? 'stream' : 'trailer'));
                          }}
                          className="flex w-full items-center gap-2 rounded-xl px-3 py-2 font-semibold hover:bg-accent cursor-pointer"
                        >
                          <Film className="size-3.5" />
                          <span>{playerMode === 'trailer' ? 'Back to stream' : 'Watch trailer'}</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          setMoreOpen(false);
                          openSettings('watching');
                        }}
                        className="flex w-full items-center gap-2 rounded-xl px-3 py-2 font-semibold hover:bg-accent cursor-pointer"
                      >
                        <Settings className="size-3.5" />
                        <span>Playback settings</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          void navigator.clipboard?.writeText(window.location.href);
                          toast.success('Copied episode URL');
                          setMoreOpen(false);
                        }}
                        className="flex w-full items-center gap-2 rounded-xl px-3 py-2 font-semibold hover:bg-accent cursor-pointer"
                      >
                        <Copy className="size-3.5" />
                        <span>Copy link</span>
                      </button>
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* ============================================================
                kaizoku EPISODE BAR:  [ < Ep Prev ]  [ ☰ Episodes ]  [ Ep Next > ]
               ============================================================ */}
            <div className="min-[1200px]:hidden tv-panel tv-watch-frosted p-1.5 flex items-center gap-1.5 rounded-full">
              <button
                type="button"
                disabled={!hasPrevious}
                onClick={() => selectEpisode(currentEp - 1)}
                className="tv-control flex h-10 items-center justify-center gap-1 rounded-full px-3.5 text-xs font-semibold hover:bg-accent disabled:opacity-35 cursor-pointer shrink-0"
              >
                <ChevronLeft className="size-4" />
                <span>{hasPrevious ? `Ep ${currentEp - 1}` : 'Prev'}</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setDrawerDragY(0);
                  setCommentsDrawerOpen(false);
                  setEpDrawerTop(computeBelowPlayerTop());
                  setEpDrawerOpen(true);
                }}
                className="tv-control flex h-10 flex-1 items-center justify-center gap-2 rounded-full bg-secondary/75 px-3 text-xs font-bold hover:bg-accent cursor-pointer"
              >
                <List className="size-4" />
                <span>Episodes</span>
                <span className="font-mono text-[0.6875rem] text-muted-foreground">
                  ({currentEp}/{totalEpisodes})
                </span>
              </button>

              <button
                type="button"
                disabled={!hasNext}
                onClick={() => selectEpisode(currentEp + 1)}
                className="tv-control flex h-10 items-center justify-center gap-1 rounded-full px-3.5 text-xs font-semibold hover:bg-accent disabled:opacity-35 cursor-pointer shrink-0"
              >
                <span>{hasNext ? `Ep ${currentEp + 1}` : 'Next'}</span>
                <ChevronRight className="size-4" />
              </button>
            </div>

            {/* Current Episode Details (from TMDB / ani.zip) */}
            {currentTmdbEp && (
              <div className="tv-panel tv-watch-frosted p-4 flex flex-col sm:flex-row gap-4 items-start">
                {currentTmdbEp.stillUrl && (
                  <img
                    src={currentTmdbEp.stillUrl}
                    alt={currentTmdbEp.name}
                    className={`w-full sm:w-44 aspect-video shrink-0 rounded-xl object-cover bg-muted ${hideSpoilers ? 'blur-md' : ''
                      }`}
                  />
                )}
                <div className="min-w-0 flex-1 space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                    <span className="rounded-full bg-secondary px-2.5 py-0.5 font-mono font-semibold text-foreground">
                      EP {currentEp}
                    </span>
                    {currentTmdbEp.airDate && <span>{currentTmdbEp.airDate}</span>}
                    {currentTmdbEp.runtime && <span>· {currentTmdbEp.runtime} min</span>}
                    {currentTmdbEp.voteAverage ? (
                      <span className="text-amber-400 font-semibold">
                        · ★ {currentTmdbEp.voteAverage}
                      </span>
                    ) : null}
                  </div>
                  <h2 className="text-sm sm:text-base font-bold">
                    {hideSpoilers ? `Episode ${currentEp}` : currentTmdbEp.name}
                  </h2>
                  {!hideSpoilers && currentTmdbEp.overview && (
                    <p className="text-xs sm:text-sm leading-relaxed text-muted-foreground">
                      {currentTmdbEp.overview}
                    </p>
                  )}
                </div>
              </div>
            )}

            {/* kaizoku Mobile Trigger Card + Drawer / Desktop Inline Comments */}
            {settings.showComments && (
              <WatchComments
                animeId={animeId}
                malId={anime?.idMal ?? null}
                currentEp={currentEp}
                currentTimeSec={currentTime}
                theme={settings.theme}
                isNative={inNative}
                commentScope={commentScope}
                onChangeScope={setCommentScope}
                commentSource={commentSource}
                onChangeCommentSource={setCommentSource}
                sortMode={commentSortMode}
                onChangeSortMode={setCommentSortMode}
                comments={comments}
                totalCount={commentsTotalCount}
                hasMore={commentsHasMore}
                loading={commentsLoading}
                loadingMore={commentsLoadingMore}
                posting={postingComment}
                commentText={commentText}
                onChangeCommentText={setCommentText}
                spoilerTag={spoilerTag}
                onChangeSpoilerTag={setSpoilerTag}
                replyingTo={replyingTo}
                onReply={setReplyingTo}
                onSubmitComment={handlePostComment}
                onToggleLike={handleToggleCommentLike}
                onToggleDislike={(id) => {
                  void handleTacReaction(id, 'dislike');
                }}
                onDeleteComment={handleDeleteComment}
                onLoadMoreReplies={handleLoadMoreReplies}
                onSeekTimestamp={handleSeekTimestamp}
                onLoadMore={handleLoadMoreComments}
                onConnectAniList={() => openSettings('accounts')}
                anilistUser={anilistUser}
                tacUser={tacUser}
                onConnectCommunity={(mode = 'login') => {
                  void bridgeCall('TAC_OPEN_AUTH', { mode }).catch(() => {});
                }}
                onSignOutCommunity={() => {
                  void bridgeCall('TAC_SIGN_OUT').catch(() => {});
                }}
                mobileOpen={commentsDrawerOpen}
                onOpenMobileDrawer={() => {
                  setEpDrawerOpen(false);
                  setCommentsDrawerExpanded(false);
                  setCommentsDrawerTop(computeBelowPlayerTop());
                  setCommentsDrawerOpen(true);
                }}
                onCloseMobileDrawer={() => {
                  setCommentsDrawerExpanded(false);
                  setCommentsDrawerOpen(false);
                }}
                onExpandedChange={setCommentsDrawerExpanded}
                drawerTop={
                  commentsDrawerTop || 'calc(54px + var(--tv-safe-top, 0px) + 56.25vw)'
                }
              />
            )}

            {/* ============================================================
                SEASONS SELECTOR (Prequels / Sequels — Matches Image 4!)
               ============================================================ */}
            {seasons.length > 1 && (
              <div className="space-y-2.5 pt-1">
                <h3 className="text-sm font-bold tracking-tight px-1">Seasons</h3>
                <div className="grid grid-cols-2 gap-2.5">
                  {seasons.map((s, idx) => {
                    const isCurrent = s.id === anime.id;
                    const label = extractSeasonLabel(s, idx, seasons.length);
                    const sTitle = getDisplayTitle(s, settings.titleLanguage);
                    const sSlug = slugifyTitle(s.title.romaji || sTitle);
                    const thumb = s.bannerImage || s.coverImage.extraLarge || s.coverImage.large || '';
                    return (
                      <button
                        key={s.id}
                        type="button"
                        onClick={() => {
                          if (!isCurrent) {
                            navigate(`/watch/${s.id}/${sSlug}?ep=1&audio=${currentAudio}`);
                          }
                        }}
                        className={`tv-control tv-card-feedback group relative aspect-[16/8] w-full overflow-hidden rounded-2xl border text-left cursor-pointer ${isCurrent
                            ? 'border-white/75 ring-1 ring-white/40'
                            : 'border-white/10 hover:border-white/30'
                          } ${idx === seasons.length - 1 && seasons.length % 2 === 1 ? 'col-span-2 aspect-[16/5.5]' : ''}`}
                      >
                        {thumb && (
                          <img
                            src={thumb}
                            alt={sTitle}
                            className="tv-card-image h-full w-full object-cover"
                          />
                        )}
                        <div className="absolute inset-0 bg-gradient-to-t from-black/90 via-black/45 to-black/20" />
                        {isCurrent && (
                          <span className="absolute top-2 right-2 grid size-5 place-items-center rounded-full bg-white text-black shadow">
                            <Check className="size-3 stroke-[3]" />
                          </span>
                        )}
                        <div className="absolute inset-x-0 bottom-0 p-2.5">
                          <p className="truncate text-xs sm:text-sm font-bold text-white leading-tight">
                            {label}
                          </p>
                          <p className="text-[0.6875rem] text-white/75 font-medium">
                            {s.seasonYear || s.startDate?.year || formatMediaFormat(s.format)}
                          </p>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* ============================================================
                RELATED LIST (Matches Image 4!)
               ============================================================ */}
            {relatedList.length > 0 && (
              <div className="space-y-2.5 pt-1">
                <h3 className="text-sm font-bold tracking-tight px-1">Related</h3>
                <div className="space-y-2">
                  {(showAllRelated ? relatedList : relatedList.slice(0, 4)).map((edge) => {
                    const node = edge.node;
                    const rTitle = getDisplayTitle(node, settings.titleLanguage);
                    const rSlug = slugifyTitle(node.title.romaji || rTitle);
                    return (
                      <Link
                        key={`${edge.relationType}-${node.id}`}
                        to={`/info/${node.id}/${rSlug}`}
                        className="tv-control tv-panel flex items-center gap-3 p-2 rounded-2xl hover:bg-accent/50"
                      >
                        <img
                          src={node.coverImage.medium || node.coverImage.large || ''}
                          alt={rTitle}
                          className="h-14 w-10 shrink-0 rounded-xl object-cover bg-muted"
                        />
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-xs sm:text-sm font-semibold text-foreground">
                            {rTitle}
                          </p>
                          <p className="mt-0.5 text-[0.6875rem] text-muted-foreground tabular-nums">
                            {formatMediaFormat(node.format)}
                            {node.seasonYear ? ` · ${node.seasonYear}` : ''}
                            {node.episodes ? ` · ${node.episodes} EP` : ''}
                          </p>
                        </div>
                      </Link>
                    );
                  })}
                  {relatedList.length > 4 && (
                    <button
                      type="button"
                      onClick={() => setShowAllRelated((v) => !v)}
                      className="tv-control tv-panel flex w-full items-center justify-center gap-1.5 py-2.5 text-xs font-semibold text-muted-foreground hover:text-foreground cursor-pointer rounded-full"
                    >
                      <span>{showAllRelated ? 'Show less' : 'Show more'}</span>
                      <ChevronDown
                        className={`size-3.5 transition-transform ${showAllRelated ? 'rotate-180' : ''}`}
                      />
                    </button>
                  )}
                </div>
              </div>
            )}

            {/* ============================================================
                RECOMMENDATIONS LIST (Matches Image 4!)
               ============================================================ */}
            {recommendations.length > 0 && (
              <div className="space-y-2.5 pt-1">
                <h3 className="text-sm font-bold tracking-tight px-1">Recommendations</h3>
                <div className="space-y-2">
                  {(showAllRecs ? recommendations : recommendations.slice(0, 5)).map((rec) => {
                    const rTitle = getDisplayTitle(rec, settings.titleLanguage);
                    const rSlug = slugifyTitle(rec.title.romaji || rTitle);
                    return (
                      <Link
                        key={rec.id}
                        to={`/info/${rec.id}/${rSlug}`}
                        className="tv-control tv-panel flex items-center gap-3 p-2 rounded-2xl hover:bg-accent/50"
                      >
                        <img
                          src={rec.coverImage.medium || rec.coverImage.large || ''}
                          alt={rTitle}
                          className="h-14 w-10 shrink-0 rounded-xl object-cover bg-muted"
                        />
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-xs sm:text-sm font-semibold text-foreground">
                            {rTitle}
                          </p>
                          <p className="mt-0.5 text-[0.6875rem] text-muted-foreground tabular-nums">
                            {formatMediaFormat(rec.format)}
                            {rec.seasonYear ? ` · ${rec.seasonYear}` : ''}
                            {rec.averageScore ? ` · ★ ${(rec.averageScore / 10).toFixed(1)}` : ''}
                          </p>
                        </div>
                      </Link>
                    );
                  })}
                  {recommendations.length > 5 && (
                    <button
                      type="button"
                      onClick={() => setShowAllRecs((v) => !v)}
                      className="tv-control tv-panel flex w-full items-center justify-center gap-1.5 py-2.5 text-xs font-semibold text-muted-foreground hover:text-foreground cursor-pointer rounded-full"
                    >
                      <span>{showAllRecs ? 'Show less' : 'Show more'}</span>
                      <ChevronDown
                        className={`size-3.5 transition-transform ${showAllRecs ? 'rotate-180' : ''}`}
                      />
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* ============================================================
          YOUTUBE DESCRIPTION-BOX STYLE EPISODES DRAWER (Directly below player!)
         ============================================================ */}
      {epDrawerOpen && (
        <div
          role="presentation"
          onClick={() => {
            setEpDrawerOpen(false);
            setDrawerDragY(0);
          }}
          style={{
            top: epDrawerTop || 'calc(54px + var(--tv-safe-top, 0px) + 56.25vw)',
          }}
          className="fixed inset-0 z-[110] flex items-end justify-center bg-black/60 min-[1200px]:hidden"
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Episodes drawer"
            onClick={(e) => e.stopPropagation()}
            style={{
              transform: drawerDragY > 0 ? `translateY(${drawerDragY}px)` : undefined,
              transition: drawerTouchStartRef.current === null ? 'transform 0.22s var(--motion-ease)' : 'none',
            }}
            className="ep-drawer tv-dialog-glass tv-modal tv-watch-drawer sheet-enter w-full max-w-[540px] h-full rounded-t-[var(--tv-radius-dialog)] flex flex-col overflow-hidden"
          >
            {/* Interactive Swipe-Down Handle & Header (YouTube Description-box feel) */}
            <div
              onTouchStart={(e) => {
                drawerTouchStartRef.current = e.touches[0].clientY;
              }}
              onTouchMove={(e) => {
                if (drawerTouchStartRef.current === null) return;
                const dy = e.touches[0].clientY - drawerTouchStartRef.current;
                if (dy > 0) setDrawerDragY(dy);
              }}
              onTouchEnd={() => {
                drawerTouchStartRef.current = null;
                if (drawerDragY > 75) {
                  setEpDrawerOpen(false);
                }
                setDrawerDragY(0);
              }}
              className="touch-none select-none"
            >
              <div className="flex justify-center pt-2.5 pb-1">
                <span className="h-1 w-10 rounded-full bg-foreground/25" />
              </div>

              <div className="flex items-center justify-between px-4 pt-1 pb-3">
                <div>
                  <p className="font-bold text-base leading-tight">Episodes</p>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    Episode {currentEp}/ {totalEpisodes}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setEpSort((s) => (s === 'asc' ? 'desc' : 'asc'))}
                    title="Sort order"
                    className="grid size-9 place-items-center rounded-full border border-white/10 bg-white/10 hover:bg-white/15 cursor-pointer"
                  >
                    <ArrowDownUp className="size-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setHideSpoilers((v) => !v)}
                    title="Toggle spoilers"
                    className={`grid size-9 place-items-center rounded-full border cursor-pointer ${hideSpoilers
                        ? 'border-white bg-white text-zinc-950'
                        : 'border-white/10 bg-white/10 hover:bg-white/15'
                      }`}
                  >
                    {hideSpoilers ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                  </button>
                  <button
                    type="button"
                    onClick={cycleEpisodeView}
                    title="Switch view layout"
                    className="grid size-9 place-items-center rounded-full border border-white/10 bg-white/10 hover:bg-white/15 cursor-pointer"
                  >
                    {settings.episodeListLayout === 'grid' ? (
                      <LayoutGrid className="size-4" />
                    ) : settings.episodeListLayout === 'compact' ? (
                      <List className="size-4" />
                    ) : (
                      <ImageIcon className="size-4" />
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setEpDrawerOpen(false);
                      setDrawerDragY(0);
                    }}
                    aria-label="Close episodes"
                    className="grid size-9 place-items-center rounded-full border border-white/10 bg-white/10 hover:bg-white/15 cursor-pointer"
                  >
                    <X className="size-4" />
                  </button>
                </div>
              </div>
            </div>

            {(totalEpisodes > 24 || epSearch.length > 0) && (
              <div className="px-4 pb-2.5">
                <div className="relative">
                  <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 size-3.5 text-muted-foreground" />
                  <input
                    type="search"
                    value={epSearch}
                    onChange={(e) => setEpSearch(e.target.value)}
                    placeholder="Jump to episode number or title..."
                    className="h-9 w-full rounded-full border border-border bg-secondary/75 pl-8 pr-3 text-xs outline-none focus:border-ring"
                  />
                </div>
              </div>
            )}

            <div
              ref={drawerListRef}
              className="flex-1 overflow-y-auto px-3.5 pb-4"
            >
              {renderEpisodeListBody()}
            </div>

            {anime.nextAiringEpisode && (() => {
              const info = formatAiringCountdown(anime.nextAiringEpisode.airingAt);
              return (
                <div className="flex items-center justify-center gap-1.5 border-t border-white/10 bg-black/55 px-4 py-2.5 text-xs text-muted-foreground">
                  <Bell className="size-3.5 text-foreground/80 shrink-0" />
                  <span>
                    Episode {anime.nextAiringEpisode.episode} in{' '}
                    <strong className="font-bold text-foreground">{info.countdown}</strong> ·{' '}
                    {info.dateLabel}
                  </span>
                </div>
              );
            })()}
          </div>
        </div>
      )}
    </>
  );
}
