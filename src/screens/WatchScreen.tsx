import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Animated,
  AppState,
  BackHandler,
  DeviceEventEmitter,
  Dimensions,
  FlatList,
  Image,
  LayoutAnimation,
  Modal,
  NativeModules,
  PanResponder,
  Platform,
  Pressable,
  ScrollView,
  StatusBar,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  TouchableOpacity,
  UIManager,
  View,
  useWindowDimensions,
} from 'react-native';
import { WebView } from 'react-native-webview';
import { LinearGradient } from 'expo-linear-gradient';
import * as ScreenOrientation from 'expo-screen-orientation';
import * as NavigationBar from 'expo-navigation-bar';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import {
  fetchAnimeDetail,
  formatMediaFormat,
  formatMediaStatus,
  getDisplayTitle,
  stripHtml,
} from '../api/anilist';
import { fetchAniListCommentsPreview } from '../api/anilistComments';
import {
  getReactionState,
  saveHistoryToCloud,
  toggleReaction,
  updateProgressInCloud,
} from '../api/firestore';
import { extractStreamUrl, extractVidstream } from '../api/extractors';
import { scrapeSearch } from '../api/scrapers/search.scraper';
import { scrapeWatch } from '../api/scrapers/watch.scraper';
import { fetchTmdbEnrichment } from '../api/tmdb';
import type { VideoSource, WatchData } from '../api/scrapers/watch.scraper';
import { AddToListButton } from '../components/AddToListMenu';
import { AnimeCard } from '../components/AnimeCard';
import { KaizokuPanel } from '../components/kaizokuGlass';
import { navigateToScreen } from '../components/SiteChrome';
import { SlidingPill } from '../components/ui/SlidingPill';
import { useApp } from '../context/AppContext';
import { useAuth } from '../context/AuthContext';
import { usePlayer } from '../context/PlayerContext';
import { saveToHistory, updateProgress } from '../data/constants';
import { getStatusDotHex, kaizoku_RADII } from '../theme/kaizokuTheme';
import type {
  AniListAnime,
  EpisodeListLayout,
  TmdbAnimeEnrichment,
  TmdbEpisodeInfo,
} from '../types/anime';
import CommentsSheet from './CommentsSheet';

if (Platform.OS === 'android' && UIManager.setLayoutAnimationEnabledExperimental) {
  UIManager.setLayoutAnimationEnabledExperimental(true);
}

let enterNativePip: ((opts?: { width?: number; height?: number }) => void) | null = null;
let useIsInPip: () => { isInPipMode: boolean } = () => ({ isInPipMode: false });
try {
  const ExpoPip = require('expo-pip');
  if (ExpoPip?.enterPipMode) enterNativePip = ExpoPip.enterPipMode;
  if (ExpoPip?.useIsInPip) useIsInPip = ExpoPip.useIsInPip;
} catch {
  // Native PiP module not present in JS-only preview
}

const safePip = (opts?: { width?: number; height?: number }) => {
  try {
    enterNativePip?.(opts);
  } catch {
    // Ignore unsupported PiP invocation
  }
};

const { PipActions } = NativeModules as {
  PipActions?: {
    updatePipActions: (isPlaying: boolean) => void;
    enterPipMode: (isPlaying: boolean) => void;
    disableAutoPip: () => void;
    setImmersiveMode: (enabled: boolean) => void;
  };
};

const PREFERRED_SERVERS = [
  'HD-2',
  'MegaPlay',
  'Vidstream',
  'VidPlay',
  'HD-1',
  'VidCloud',
  'Kiwi Stream',
];
const PREFERRED_SERVER_PATTERNS = [
  'hd-2',
  'megaplay',
  'vidstream',
  'vidplay',
  'hd-1',
  'vidcloud',
  'kiwi',
];
const PREFETCH_LEAD_SECONDS = 7 * 60;
const PREFETCH_TTL_MS = 15 * 60 * 1000;
const SPEED_OPTIONS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];

function formatClock(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '0:00';
  const total = Math.floor(sec);
  const hrs = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

function isProgressCompleted(progress: number, dur: number): boolean {
  if (!progress || progress <= 0 || !dur || dur <= 0) return false;
  return dur - progress <= 5 || progress / dur >= 0.99;
}

interface ResolvedStreamPayload {
  watchData: WatchData;
  chosen: VideoSource & { failed?: boolean };
  server: string;
  resolvedType: 'sub' | 'dub';
  userPrefType: 'sub' | 'dub';
  streamSrc: string;
  isEmbed: boolean;
  tracks: Array<{ file?: string; url?: string; label?: string; kind?: string }>;
  intro: { start: number; end: number } | null;
  outro: { start: number; end: number } | null;
  allSources: Array<{ file: string; label?: string }>;
  referer: string;
  refererBase: string;
}

interface QualityLevel {
  height: number | string;
  index: number;
  bitrate?: number;
  fileUrl?: string;
}

interface SubStyle {
  fontSize: number;
  bgOpacity: number;
  blur: number;
}

interface SliderRowProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  accentColor: string;
  formatValue?: (v: number) => string;
  onChange: (v: number) => void;
}

function PlayerSlider({
  label,
  value,
  min,
  max,
  step = 1,
  accentColor,
  formatValue,
  onChange,
}: SliderRowProps) {
  const [barWidth, setBarWidth] = useState(1);
  const barWidthRef = useRef(1);
  const startValRef = useRef(value);
  barWidthRef.current = barWidth;

  const snap = (raw: number) => {
    const clamped = Math.max(min, Math.min(max, raw));
    if (!step) return clamped;
    return parseFloat((Math.round(clamped / step) * step).toFixed(3));
  };

  const pan = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderGrant: (evt) => {
        const w = Math.max(1, barWidthRef.current);
        const p = Math.max(0, Math.min(1, evt.nativeEvent.locationX / w));
        const val = snap(min + p * (max - min));
        startValRef.current = val;
        onChange(val);
      },
      onPanResponderMove: (_evt, g) => {
        const w = Math.max(1, barWidthRef.current);
        const val = snap(startValRef.current + (g.dx / w) * (max - min));
        onChange(val);
      },
    })
  ).current;

  const pct = Math.max(0, Math.min(100, ((value - min) / Math.max(0.001, max - min)) * 100));

  return (
    <View style={{ marginBottom: 18 }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginBottom: 8 }}>
        <Text style={{ color: '#fff', fontSize: 13, fontWeight: '600' }}>{label}</Text>
        <Text style={{ color: '#b4b4b4', fontSize: 12.5 }}>
          {formatValue ? formatValue(value) : value}
        </Text>
      </View>
      <View
        style={{ height: 26, justifyContent: 'center' }}
        onLayout={(e) => setBarWidth(Math.max(1, e.nativeEvent.layout.width))}
        {...pan.panHandlers}
      >
        <View style={{ height: 4, borderRadius: 2, backgroundColor: 'rgba(255,255,255,0.2)' }}>
          <View
            style={{
              height: 4,
              width: `${pct}%`,
              borderRadius: 2,
              backgroundColor: accentColor,
            }}
          />
        </View>
        <View
          pointerEvents="none"
          style={{
            position: 'absolute',
            left: `${pct}%`,
            marginLeft: -7,
            width: 14,
            height: 14,
            borderRadius: 7,
            backgroundColor: '#fff',
          }}
        />
      </View>
    </View>
  );
}

export function WatchScreen() {
  const insets = useSafeAreaInsets();
  const { width: winWidth, height: winHeight } = useWindowDimensions();
  const { playerState, openWatch, minimize, maximize, close } = usePlayer();
  const { isActive, isMinimized, data } = playerState;
  const {
    settings,
    palette,
    updateSettings,
    history,
    recordHistory,
    updateHistoryProgress,
    openListEditor,
    openSettings,
    setTrailerAnime,
    lightsOff,
    setLightsOff,
    showToast,
    setAmbientArtwork,
  } = useApp();
  const { user } = useAuth() as {
    user: { uid?: string; displayName?: string | null; photoURL?: string | null } | null;
  };
  const { isInPipMode: isInPip } = useIsInPip();

  const baseAnime = data?.anime || null;
  const animeId = baseAnime?.id || 0;
  const [fullAnime, setFullAnime] = useState<AniListAnime | null>(baseAnime);
  const activeAnime = fullAnime || baseAnime;

  const [currentEpNum, setCurrentEpNum] = useState<number>(data?.episodeNumber || 1);
  const [activeAudio, setActiveAudio] = useState<'sub' | 'dub'>(
    data?.audio || settings.defaultAudio || 'sub'
  );
  const [tmdb, setTmdb] = useState<TmdbAnimeEnrichment | null>(null);

  // Sync session payload into Watch state whenever user picks another anime or episode
  useEffect(() => {
    if (!data?.anime) return;
    setFullAnime(data.anime);
    setCurrentEpNum(Math.max(1, data.episodeNumber || 1));
    setActiveAudio(data.audio || settings.defaultAudio || 'sub');
  }, [data?.anime?.id, data?.episodeNumber, data?.audio]);

  const displayTitle = useMemo(
    () =>
      activeAnime
        ? getDisplayTitle(activeAnime, settings.titleLanguage)
        : 'Kaizoku Stream',
    [activeAnime, settings.titleLanguage]
  );
  const romajiTitle = activeAnime?.title?.romaji || activeAnime?.title?.english || '';
  const nativeTitle = activeAnime?.title?.native || '';
  const coverImage =
    activeAnime?.coverImage?.extraLarge || activeAnime?.coverImage?.large || '';
  const backdropImage =
    tmdb?.backdropUrl || activeAnime?.bannerImage || coverImage;

  const totalEpisodesCount = useMemo(() => {
    if (!activeAnime) return 1;
    const fromTmdb = tmdb?.episodeCount || 0;
    const fromAni =
      activeAnime.episodes ||
      (activeAnime.nextAiringEpisode
        ? Math.max(1, activeAnime.nextAiringEpisode.episode - 1)
        : 0);
    return Math.max(1, fromAni, fromTmdb, currentEpNum);
  }, [activeAnime, tmdb, currentEpNum]);

  const episodeList = useMemo<TmdbEpisodeInfo[]>(() => {
    const arr: TmdbEpisodeInfo[] = [];
    const map = tmdb?.episodes || {};
    for (let i = 1; i <= totalEpisodesCount; i++) {
      const found = map[i];
      if (found) {
        arr.push(found);
      } else {
        const aniStream = activeAnime?.streamingEpisodes?.[i - 1];
        arr.push({
          episodeNumber: i,
          name: aniStream?.title || `Episode ${i}`,
          overview: '',
          stillUrl: aniStream?.thumbnail || null,
          stillLargeUrl: aniStream?.thumbnail || null,
          airDate: null,
          runtime: activeAnime?.duration || 24,
          voteAverage: null,
        });
      }
    }
    return arr;
  }, [totalEpisodesCount, tmdb, activeAnime]);

  const currentEpInfo = episodeList[currentEpNum - 1] || {
    episodeNumber: currentEpNum,
    name: `Episode ${currentEpNum}`,
    overview: '',
    stillUrl: null,
    stillLargeUrl: null,
    airDate: null,
    runtime: activeAnime?.duration || 24,
    voteAverage: null,
  };

  // Player accent color matching kaizoku playerColorMode
  const playerAccent = useMemo(() => {
    if (settings.playerColorMode === 'custom' && settings.customPlayerColor) {
      return settings.customPlayerColor;
    }
    if (settings.playerColorMode === 'anime' && activeAnime?.coverImage?.color) {
      return activeAnime.coverImage.color;
    }
    return palette.primary || '#ffffff';
  }, [settings.playerColorMode, settings.customPlayerColor, activeAnime?.coverImage?.color, palette.primary]);

  // Ambient artwork update when watching
  useEffect(() => {
    if (!isActive || !activeAnime) return;
    setAmbientArtwork({
      src: backdropImage,
      color: activeAnime.coverImage?.color || null,
    });
  }, [isActive, activeAnime?.id, backdropImage]);

  // Hydrate full AniList metadata & TMDB episodes
  useEffect(() => {
    if (!isActive || !animeId) return;
    let cancelled = false;

    fetchAnimeDetail(animeId)
      .then((detail) => {
        if (!cancelled && detail) {
          setFullAnime(detail);
        }
      })
      .catch(() => { });

    fetchTmdbEnrichment(baseAnime!)
      .then((res) => {
        if (!cancelled && res) setTmdb(res);
      })
      .catch(() => { });

    return () => {
      cancelled = true;
    };
  }, [isActive, animeId]);

  // Comments & Firestore Reactions
  const [commentsTab, setCommentsTab] = useState<'episode' | 'anime'>('episode');
  const [commentsOpen, setCommentsOpen] = useState(false);
  const [commentCount, setCommentCount] = useState(0);
  const [topComment, setTopComment] = useState<{
    author?: string;
    avatar?: string;
    comment?: string;
  } | null>(null);
  const [reactionCounts, setReactionCounts] = useState({
    likes: 0,
    dislikes: 0,
    userReaction: null as 'like' | 'dislike' | null,
  });

  useEffect(() => {
    if (data?.openComments) {
      const t = setTimeout(() => setCommentsOpen(true), 450);
      return () => clearTimeout(t);
    }
  }, [data?.openComments]);

  useEffect(() => {
    if (!isActive || !animeId) return;
    let cancelled = false;
    fetchAniListCommentsPreview(animeId, commentsTab === 'episode' ? currentEpNum : null)
      .then((res: { totalComments?: number; topComment?: any }) => {
        if (cancelled) return;
        setCommentCount(res?.totalComments || 0);
        setTopComment(res?.topComment || null);
      })
      .catch(() => { });

    getReactionState(animeId, user?.uid || null)
      .then((state: any) => {
        if (cancelled || !state) return;
        setReactionCounts({
          likes: state.likes || 0,
          dislikes: state.dislikes || 0,
          userReaction: state.userReaction || null,
        });
      })
      .catch(() => { });

    return () => {
      cancelled = true;
    };
  }, [isActive, animeId, currentEpNum, commentsTab, user?.uid]);

  const handleToggleReaction = async (kind: 'like' | 'dislike') => {
    if (!user?.uid) {
      showToast('Sign in to react on episodes');
      return;
    }
    try {
      const res: any = await toggleReaction(
        animeId,
        user.uid,
        user.displayName || 'User',
        displayTitle,
        kind
      );
      if (res) {
        setReactionCounts({
          likes: res.likes ?? reactionCounts.likes,
          dislikes: res.dislikes ?? reactionCounts.dislikes,
          userReaction: res.userReaction ?? null,
        });
      }
    } catch {
      showToast('Failed to update reaction', 'error');
    }
  };

  // UI Drawers & Menus
  const [scrollY, setScrollY] = useState(0);
  const [episodesDrawerOpen, setEpisodesDrawerOpen] = useState(false);
  const [epSearch, setEpSearch] = useState('');
  const [epSortDesc, setEpSortDesc] = useState(false);
  const [epLayout, setEpLayout] = useState<EpisodeListLayout>(settings.episodeListLayout || 'grid');
  const [epPageIdx, setEpPageIdx] = useState(0);
  const [hideSpoilers, setHideSpoilers] = useState(settings.spoilerProtection);
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const [synopsisExpanded, setSynopsisExpanded] = useState(false);

  // Sync settings changes
  useEffect(() => {
    setEpLayout(settings.episodeListLayout || 'grid');
  }, [settings.episodeListLayout]);

  useEffect(() => {
    setHideSpoilers(settings.spoilerProtection);
  }, [settings.spoilerProtection]);

  // ── Core Kaizoku Player State ───────────────────────────────────────────────
  const [streamData, setStreamData] = useState<WatchData | null>(null);
  const [streamUrl, setStreamUrl] = useState<{ uri?: string; html?: string; baseUrl?: string } | null>(null);
  const [streamError, setStreamError] = useState<string | null>(null);
  const [isStreamLoading, setIsStreamLoading] = useState(true);
  const [isVideoLoading, setIsVideoLoading] = useState(true);
  const [isBuffering, setIsBuffering] = useState(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [bufferedTime, setBufferedTime] = useState(0);
  const [scrubTime, setScrubTime] = useState(0);
  const [isScrubbing, setIsScrubbing] = useState(false);
  const [scrubBarWidth, setScrubBarWidth] = useState(1);

  const [currentServer, setCurrentServer] = useState('');
  const [playbackSpeed, setPlaybackSpeed] = useState(1);
  const [qualityLevels, setQualityLevels] = useState<QualityLevel[]>([{ height: 'Auto', index: -1 }]);
  const [currentQuality, setCurrentQuality] = useState<number>(-1);
  const [audioBoost, setAudioBoost] = useState(settings.audioBoost || 100);
  const [mediaStats, setMediaStats] = useState<{
    bitrate?: number;
    height?: number;
    format?: string;
    duration?: number;
  } | null>(null);

  const [availableSubtitles, setAvailableSubtitles] = useState<Array<{ label?: string; file?: string; url?: string }>>([]);
  const [subtitlesEnabled, setSubtitlesEnabled] = useState(true);
  const [selectedSubtitleLabel, setSelectedSubtitleLabel] = useState('English');
  const [subStyle, setSubStyle] = useState<SubStyle>({ fontSize: 4.5, bgOpacity: 0.3, blur: 0 });

  const [introData, setIntroData] = useState<{ start: number; end: number } | null>(null);
  const [outroData, setOutroData] = useState<{ start: number; end: number } | null>(null);
  const [showSkip, setShowSkip] = useState(false);
  const [skipTarget, setSkipTarget] = useState(0);
  const [skipText, setSkipText] = useState('');

  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isLocked, setIsLocked] = useState(false);
  const [isControlsVisible, setIsControlsVisible] = useState(true);
  const [isHoldingSpeed, setIsHoldingSpeed] = useState(false);
  const [seekOverlay, setSeekOverlay] = useState<{ side: 'left' | 'right'; sec: number } | null>(null);

  // In-player settings bottom sheet/dialog
  const [playerSettingsOpen, setPlayerSettingsOpen] = useState(false);
  const [activeSettingsMenu, setActiveSettingsMenu] = useState<
    'main' | 'speed' | 'quality' | 'subtitles' | 'substyle' | 'server' | 'more' | 'stats'
  >('main');

  // Animated values
  const controlsOpacity = useRef(new Animated.Value(1)).current;
  const streamTranslateY = useRef(new Animated.Value(0)).current;
  const streamScale = useRef(new Animated.Value(1)).current;

  // Refs for fresh closures
  const webviewRef = useRef<WebView | null>(null);
  const progressRef = useRef<{ time: number; duration: number; _lastSave?: number }>({ time: 0, duration: 0 });
  const isPlayingRef = useRef(false);
  isPlayingRef.current = isPlaying;
  const isBufferingRef = useRef(false);
  isBufferingRef.current = isBuffering;
  const isStreamLoadingRef = useRef(true);
  isStreamLoadingRef.current = isStreamLoading;
  const isFullscreenRef = useRef(false);
  isFullscreenRef.current = isFullscreen;
  const isLockedRef = useRef(false);
  isLockedRef.current = isLocked;
  const isControlsVisibleRef = useRef(true);
  isControlsVisibleRef.current = isControlsVisible;
  const isScrubbingRef = useRef(false);
  isScrubbingRef.current = isScrubbing;
  const durationRef = useRef(0);
  durationRef.current = duration;
  const scrubBarWidthRef = useRef(1);
  scrubBarWidthRef.current = scrubBarWidth;
  const streamUrlRef = useRef(streamUrl);
  streamUrlRef.current = streamUrl;

  const animeIdRef = useRef(animeId);
  animeIdRef.current = animeId;
  const currentEpNumRef = useRef(currentEpNum);
  currentEpNumRef.current = currentEpNum;
  const activeAudioRef = useRef(activeAudio);
  activeAudioRef.current = activeAudio;
  const currentServerRef = useRef(currentServer);
  currentServerRef.current = currentServer;
  const preferredProviderRef = useRef(settings.preferredProvider);
  preferredProviderRef.current = settings.preferredProvider;
  const playbackSpeedRef = useRef(playbackSpeed);
  playbackSpeedRef.current = playbackSpeed;
  const subtitlesEnabledRef = useRef(subtitlesEnabled);
  subtitlesEnabledRef.current = subtitlesEnabled;
  const selectedSubtitleRef = useRef(selectedSubtitleLabel);
  selectedSubtitleRef.current = selectedSubtitleLabel;
  const subStyleRef = useRef(subStyle);
  subStyleRef.current = subStyle;
  const userUidRef = useRef(user?.uid || null);
  userUidRef.current = user?.uid || null;
  const totalEpisodesRef = useRef(totalEpisodesCount);
  totalEpisodesRef.current = totalEpisodesCount;

  const chosenAllSourcesRef = useRef<Array<{ file: string; label?: string }>>([]);
  const chosenTracksRef = useRef<Array<{ file?: string; url?: string; label?: string; kind?: string }>>([]);
  const chosenRefererRef = useRef('');
  const refererBaseRef = useRef('https://anikoto.net/');
  const resolvedSlugRef = useRef<{ animeId: number; title: string; slug: string } | null>(null);
  const streamRequestIdRef = useRef(0);
  const lastSkippedTargetRef = useRef(0);
  const lastSeekTimeRef = useRef(0);
  const hasEndedRef = useRef(false);
  const autoPlayNextRef = useRef(false);
  const dubFailCountRef = useRef(0);
  const usedPrefetchRef = useRef(false);
  const prefetchFallbackRetriedRef = useRef(false);

  const prefetchedRef = useRef<{
    animeId: number;
    epNum: number;
    wantType: 'sub' | 'dub';
    desiredServer: string;
    preparedAt: number;
    payload: ResolvedStreamPayload;
  } | null>(null);
  const prefetchInFlightRef = useRef<{ key: string; promise: Promise<ResolvedStreamPayload | null> } | null>(null);
  const prefetchAttemptedKeyRef = useRef('');
  const prefetchSeqRef = useRef(0);

  const controlsHideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const seekTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const longPressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const singleTapTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastTapRef = useRef(0);
  const isHoldingSpeedRef = useRef(false);
  const seekAccumRef = useRef(0);
  const lastSeekSideRef = useRef<'left' | 'right' | null>(null);

  const invalidatePrefetch = useCallback(() => {
    prefetchSeqRef.current += 1;
    prefetchedRef.current = null;
    prefetchInFlightRef.current = null;
    prefetchAttemptedKeyRef.current = '';
  }, []);

  // Populate initial progress from AppContext history when changing anime or episode
  useEffect(() => {
    if (!isActive || !animeId) return;
    const match = history.find((h) => h.anime.id === animeId && h.episode === currentEpNum);
    if (match && !isProgressCompleted(match.watchedSeconds, match.durationSeconds)) {
      progressRef.current = { time: match.watchedSeconds, duration: match.durationSeconds };
    } else {
      progressRef.current = { time: 0, duration: 0 };
    }
    setCurrentTime(progressRef.current.time);
    setScrubTime(progressRef.current.time);
    setDuration(progressRef.current.duration);
  }, [isActive, animeId, currentEpNum]);

  const saveCurrentProgress = useCallback(
    (explicitTime?: number, explicitDur?: number) => {
      if (!activeAnime || !animeIdRef.current) return;
      const t = explicitTime ?? progressRef.current.time ?? 0;
      const d = explicitDur ?? progressRef.current.duration ?? durationRef.current ?? 0;
      const ep = currentEpNumRef.current;
      const epInfo = episodeList[ep - 1];
      recordHistory(
        activeAnime,
        ep,
        t,
        d,
        activeAudioRef.current,
        epInfo?.stillUrl || coverImage,
        epInfo?.name || `Episode ${ep}`
      );
      updateHistoryProgress(animeIdRef.current, ep, t, d);
      // Mirror to Kaizoku AsyncStorage & Firestore cloud format (0-indexed episodeIndex)
      saveToHistory({
        animeId: animeIdRef.current,
        animeTitle: displayTitle,
        coverImage,
        bannerImage: backdropImage,
        episodeIndex: ep - 1,
        episodeTitle: epInfo?.name || `Episode ${ep}`,
        totalEpisodes: totalEpisodesRef.current,
        episodeImage: epInfo?.stillUrl || coverImage,
      }).catch(() => { });
      updateProgress({
        animeId: animeIdRef.current,
        episodeIndex: ep - 1,
        progress: t,
        duration: d,
      }).catch(() => { });
      if (userUidRef.current) {
        saveHistoryToCloud(userUidRef.current, {
          animeId: animeIdRef.current,
          animeTitle: displayTitle,
          coverImage,
          episodeIndex: ep - 1,
          episodeTitle: epInfo?.name || `Episode ${ep}`,
          totalEpisodes: totalEpisodesRef.current,
          progress: t,
          duration: d,
        }).catch(() => { });
        updateProgressInCloud(userUidRef.current, animeIdRef.current, ep - 1, t, d).catch(() => { });
      }
    },
    [activeAnime, episodeList, displayTitle, coverImage, backdropImage, recordHistory, updateHistoryProgress]
  );

  // Controls show/hide animations
  useEffect(() => {
    Animated.timing(controlsOpacity, {
      toValue: isControlsVisible ? 1 : 0,
      duration: 220,
      useNativeDriver: true,
    }).start();
  }, [isControlsVisible, controlsOpacity]);

  const hideControls = useCallback(() => {
    if (controlsHideTimerRef.current) clearTimeout(controlsHideTimerRef.current);
    setIsControlsVisible(false);
    isControlsVisibleRef.current = false;
  }, []);

  const showControls = useCallback(() => {
    if (controlsHideTimerRef.current) clearTimeout(controlsHideTimerRef.current);
    setIsControlsVisible(true);
    isControlsVisibleRef.current = true;
    controlsHideTimerRef.current = setTimeout(() => {
      if (isPlayingRef.current && !isScrubbingRef.current) {
        setIsControlsVisible(false);
        isControlsVisibleRef.current = false;
      }
    }, 3500);
  }, []);

  const postToWebView = useCallback((payload: Record<string, unknown>) => {
    webviewRef.current?.postMessage(JSON.stringify(payload));
  }, []);

  const togglePlayPause = useCallback(
    (force?: boolean) => {
      const next = force !== undefined ? force : !isPlayingRef.current;
      postToWebView({ type: next ? 'play' : 'pause' });
      setIsPlaying(next);
      isPlayingRef.current = next;
      showControls();
    },
    [postToWebView, showControls]
  );

  const applyPlaybackRate = useCallback(
    (speed: number) => {
      playbackSpeedRef.current = speed;
      postToWebView({ type: 'setSpeed', value: speed });
    },
    [postToWebView]
  );

  const handleProgressiveSkip = useCallback(
    (delta: number) => {
      const side: 'left' | 'right' = delta > 0 ? 'right' : 'left';
      if (lastSeekSideRef.current === side) {
        seekAccumRef.current += delta;
      } else {
        seekAccumRef.current = delta;
        lastSeekSideRef.current = side;
      }
      setSeekOverlay({ side, sec: Math.abs(seekAccumRef.current) });
      postToWebView({ type: 'seekBy', value: delta });
      if (seekTimerRef.current) clearTimeout(seekTimerRef.current);
      seekTimerRef.current = setTimeout(() => {
        setSeekOverlay(null);
        seekAccumRef.current = 0;
        lastSeekSideRef.current = null;
      }, 650);
    },
    [postToWebView]
  );

  // PipActions sync
  useEffect(() => {
    if (Platform.OS === 'android' && PipActions) {
      try {
        PipActions.updatePipActions(isPlaying);
      } catch {
        // Ignore
      }
    }
  }, [isPlaying]);

  useEffect(() => {
    if (Platform.OS !== 'android' || !PipActions) return;
    const sub = DeviceEventEmitter.addListener('onPipAction', (action: string) => {
      if (!webviewRef.current) return;
      if (action === 'play') postToWebView({ type: 'play' });
      else if (action === 'pause') postToWebView({ type: 'pause' });
      else if (action === 'prev') postToWebView({ type: 'seekBy', value: -10 });
      else if (action === 'next') postToWebView({ type: 'seekBy', value: 10 });
    });
    return () => sub.remove();
  }, [postToWebView]);

  // Auto-enter native Android PiP when backgrounded while actively playing
  useEffect(() => {
    const sub = AppState.addEventListener('change', (nextAppState) => {
      if (nextAppState === 'background' || nextAppState === 'inactive') {
        saveCurrentProgress();
      }
      if (
        nextAppState === 'background' &&
        isActive &&
        isPlayingRef.current &&
        !isBufferingRef.current &&
        !isStreamLoadingRef.current &&
        streamUrlRef.current &&
        Platform.OS === 'android'
      ) {
        safePip({ width: 16, height: 9 });
      }
    });
    return () => sub.remove();
  }, [isActive, saveCurrentProgress]);

  // Fullscreen toggle with Android immersive NavigationBar + ScreenOrientation
  const toggleFullscreenState = useCallback(async (force?: boolean) => {
    const next = force !== undefined ? force : !isFullscreenRef.current;
    isFullscreenRef.current = next;
    setIsFullscreen(next);
    showControls();
    if (Platform.OS !== 'web') {
      try {
        if (next) {
          if (Platform.OS === 'android') {
            PipActions?.setImmersiveMode(true);
            try {
              await NavigationBar.setVisibilityAsync('hidden');
              await NavigationBar.setBehaviorAsync('overlay-swipe');
              await NavigationBar.setPositionAsync('absolute');
            } catch {
              // Ignore nav bar errors
            }
          }
          await ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.LANDSCAPE);
        } else {
          if (Platform.OS === 'android') {
            PipActions?.setImmersiveMode(false);
            try {
              await NavigationBar.setVisibilityAsync('visible');
              await NavigationBar.setPositionAsync('relative');
            } catch {
              // Ignore nav bar errors
            }
          }
          await ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.PORTRAIT_UP);
        }
      } catch {
        // Ignore orientation lock failures
      }
    }
  }, [showControls]);

  // Ensure portrait is restored when player closes
  useEffect(() => {
    if (!isActive && isFullscreenRef.current) {
      toggleFullscreenState(false);
    }
  }, [isActive, toggleFullscreenState]);

  // Android Hardware Back Button handling
  useEffect(() => {
    if (!isActive || isMinimized || isInPip) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (episodesDrawerOpen) {
        setEpisodesDrawerOpen(false);
        return true;
      }
      if (playerSettingsOpen) {
        setPlayerSettingsOpen(false);
        return true;
      }
      if (moreMenuOpen) {
        setMoreMenuOpen(false);
        return true;
      }
      if (isFullscreenRef.current) {
        toggleFullscreenState(false);
        return true;
      }
      saveCurrentProgress();
      if (settings.miniplayer) {
        LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
        minimize();
      } else {
        close();
      }
      return true;
    });
    return () => sub.remove();
  }, [
    isActive,
    isMinimized,
    isInPip,
    episodesDrawerOpen,
    playerSettingsOpen,
    moreMenuOpen,
    settings.miniplayer,
    toggleFullscreenState,
    saveCurrentProgress,
    minimize,
    close,
  ]);

  // ── HTML5 + hls.js Player HTML Builder ──────────────────────────────────────
  const buildPlayerHTML = useCallback(
    (
      src: string,
      referer = '',
      tracks: Array<{ file?: string; url?: string; label?: string; kind?: string }> = [],
      initialSpeed = 1,
      initialTime = 0,
      initialSubtitles = true,
      intro: { start: number; end: number } | null = null,
      outro: { start: number; end: number } | null = null,
      initialAutoPlay = false,
      style: SubStyle = { fontSize: 4.5, bgOpacity: 0.3, blur: 0 },
      initialBoost = 100
    ) => {
      const subtitleTracks = (tracks || []).filter(
        (t) => t.kind === 'captions' || t.kind === 'subtitles'
      );

      let activeSub = selectedSubtitleRef.current;
      if (subtitleTracks.length > 0 && !subtitleTracks.find((s) => s.label === activeSub)) {
        const engSub = subtitleTracks.find(
          (s) =>
            s.label?.toLowerCase().includes('english') ||
            s.label?.toLowerCase().includes('eng')
        );
        activeSub = engSub ? engSub.label || 'English' : subtitleTracks[0].label || 'Sub';
        selectedSubtitleRef.current = activeSub;
        setTimeout(() => {
          setAvailableSubtitles(subtitleTracks);
          setSelectedSubtitleLabel(activeSub);
        }, 0);
      } else if (subtitleTracks.length > 0) {
        setTimeout(() => setAvailableSubtitles(subtitleTracks), 0);
      } else {
        setTimeout(() => setAvailableSubtitles([]), 0);
      }

      const trackTags = subtitleTracks
        .map((t, i) => {
          const trackSrc = t.file || t.url || '';
          let isDefault = t.label === activeSub;
          if (!subtitleTracks.some((x) => x.label === activeSub) && i === 0) isDefault = true;
          const safeLabel = (t.label || 'Sub').replace(/"/g, '&quot;');
          const safeSrc = trackSrc.replace(/"/g, '&quot;');
          return `<track kind="subtitles" src="${safeSrc}" label="${safeLabel}" srclang="en" ${isDefault && initialSubtitles ? 'default' : ''
            }>`;
        })
        .join('');

      const safeReferer = referer || '';
      const safeOrigin = (() => {
        try {
          return safeReferer ? new URL(safeReferer).origin : '';
        } catch {
          return '';
        }
      })();

      return `<!DOCTYPE html><html><head>
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no">
<style id="subStyle">
*{margin:0;padding:0;box-sizing:border-box;-webkit-tap-highlight-color:transparent;}
html,body{width:100%;height:100%;background:#000;overflow:hidden;}
#vid{position:absolute;inset:0;width:100%;height:100%;object-fit:contain;background:#000;}
::cue{font-family:sans-serif;font-weight:800;color:#ffffff;background:rgba(0,0,0,${style.bgOpacity});backdrop-filter:blur(${style.blur}px);text-shadow:0 2px 8px rgba(0,0,0,0.95),0 0 24px rgba(0,0,0,0.8),-1px -1px 0 rgba(0,0,0,0.6),1px -1px 0 rgba(0,0,0,0.6),-1px 1px 0 rgba(0,0,0,0.6),1px 1px 0 rgba(0,0,0,0.6);letter-spacing:0.02em;line-height:1.5;}
@media (orientation: landscape) { ::cue { font-size: calc(${style.fontSize}vw * 0.55) !important; } }
@media (orientation: portrait) { ::cue { font-size: ${style.fontSize}vw !important; } }
</style>
<script src="https://cdn.jsdelivr.net/npm/hls.js@1.5.13/dist/hls.min.js"></script>
</head><body>
<video id="vid" playsinline webkit-playsinline crossorigin="anonymous">${trackTags}</video>
<script>
(function(){
var vid=document.getElementById('vid');
var hls=null,src=${JSON.stringify(src)},spd=${initialSpeed || 1},startTime=${initialTime || 0};
var REFERER=${JSON.stringify(safeReferer)},ORIGIN=${JSON.stringify(safeOrigin)};
var introData=${JSON.stringify(intro)}, outroData=${JSON.stringify(outro)}, autoPlay=${Boolean(initialAutoPlay)};
var audioCtx=null, gainNode=null, mediaSrc=null;

function applyBoost(pct){
  var v=Math.max(0, Math.min(300, Number(pct)||100));
  try{ vid.volume = Math.max(0, Math.min(1, v/100)); }catch(e){}
  if(v > 100){
    try{
      if(!audioCtx){
        var AC = window.AudioContext || window.webkitAudioContext;
        if(AC){
          audioCtx = new AC();
          mediaSrc = audioCtx.createMediaElementSource(vid);
          gainNode = audioCtx.createGain();
          mediaSrc.connect(gainNode);
          gainNode.connect(audioCtx.destination);
        }
      }
      if(audioCtx && audioCtx.state === 'suspended') audioCtx.resume();
      if(gainNode) gainNode.gain.value = v / 100;
    }catch(e){}
  } else if(gainNode) {
    try{ gainNode.gain.value = 1; }catch(e){}
  }
}

applyBoost(${initialBoost || 100});

var _rnt={};
function rn(t,p){
  if(t==='timeUpdate'){var n=Date.now();if(_rnt[t]&&n-_rnt[t]<900)return;_rnt[t]=n;}
  try{window.ReactNativeWebView.postMessage(JSON.stringify({type:t,payload:p}));}catch(e){}
}

function emitTimeUpdate(){
  var d=vid.duration||0,t=vid.currentTime||0;
  var b=0; if(vid.buffered.length>0) b=vid.buffered.end(vid.buffered.length-1);
  var showSkip=false, skipTarget=0, skipText="";
  if(introData && t>=introData.start && t<=introData.end){ skipText="Skip Intro"; skipTarget=introData.end; showSkip=true; }
  else if(outroData && t>=outroData.start && t<=outroData.end){ skipText="Skip Outro"; skipTarget=outroData.end; showSkip=true; }
  rn('timeUpdate', {time:t, duration:d, buffered:b, showSkip:showSkip, skipTarget:skipTarget, skipText:skipText});
}

vid.addEventListener('play',function(){ rn('playbackState', {playing:true}); if(audioCtx && audioCtx.state==='suspended') try{audioCtx.resume();}catch(e){} });
vid.addEventListener('pause',function(){ rn('playbackState', {playing:false}); });
vid.addEventListener('waiting',function(){ rn('buffering', true); });
vid.addEventListener('playing',function(){ rn('buffering', false); });
vid.addEventListener('seeked',function(){ rn('buffering', false); _rnt.timeUpdate=0; emitTimeUpdate(); });
vid.addEventListener('canplay',function(){ rn('buffering', false); });
vid.addEventListener('ended',function(){ rn('ended', { time: vid.currentTime || 0, duration: vid.duration || 0 }); });
vid.addEventListener('error',function(){ rn('buffering', false); rn('error', {}); });
vid.addEventListener('timeupdate', emitTimeUpdate);
vid.addEventListener('loadedmetadata',function(){
  if(startTime>0 && vid.duration && startTime >= vid.duration - 3){ startTime=0; vid.currentTime=0; }
  else if(startTime>0){ vid.currentTime=startTime; startTime=0; }
  rn('loaded', {duration:vid.duration});
  rn('buffering', false);
});

setInterval(function() {
  if (hls && vid) {
    var lvl = hls.currentLevel;
    if (lvl === -1) lvl = hls.loadLevel;
    var level = (lvl >= 0 && hls.levels && hls.levels[lvl]) ? hls.levels[lvl] : null;
    rn('mediaStats', {
      bitrate: level ? (level.bitrate || 0) : 0,
      height: level ? (level.height || vid.videoHeight || 0) : (vid.videoHeight || 0),
      format: 'HLS',
      duration: vid.duration || 0
    });
  } else if (vid && vid.src) {
    rn('mediaStats', {
      format: vid.src.indexOf('.m3u8') !== -1 ? 'HLS (Native)' : 'MP4',
      height: vid.videoHeight || 0,
      duration: vid.duration || 0,
      bitrate: 0
    });
  }
}, 2500);

if ('mediaSession' in navigator) {
  try {
    navigator.mediaSession.metadata = new MediaMetadata({
      title: ${JSON.stringify(currentEpInfo.name || `Episode ${currentEpNum}`)},
      artist: ${JSON.stringify(displayTitle || 'Kaizoku')},
      artwork: [{ src: ${JSON.stringify(coverImage || '')}, sizes: '512x512', type: 'image/jpeg' }]
    });
    navigator.mediaSession.setActionHandler('play', function() { vid.play().catch(function(){}); });
    navigator.mediaSession.setActionHandler('pause', function() { vid.pause(); });
    navigator.mediaSession.setActionHandler('seekto', function(details) { if (details.seekTime !== undefined) vid.currentTime = details.seekTime; });
    navigator.mediaSession.setActionHandler('seekbackward', function() { vid.currentTime = Math.max(0, vid.currentTime - 10); });
    navigator.mediaSession.setActionHandler('seekforward', function() { vid.currentTime = Math.min(vid.duration || 0, vid.currentTime + 10); });
    navigator.mediaSession.setActionHandler('previoustrack', function() { rn('prevEpisode', {}); });
    navigator.mediaSession.setActionHandler('nexttrack', function() { rn('nextEpisode', {}); });
  } catch(e) {}
}

function loadSrc(url){
  if(hls){hls.destroy();hls=null;}
  if(autoPlay) rn('buffering', true);
  if(window.Hls && Hls.isSupported() && url.indexOf('.mp4') === -1){
    function getLevels(){
      return hls.levels.map(function(l,i){
        var h=l.height||0, w=l.width||0;
        if(h===0&&w>0) h=Math.round(w*9/16);
        if(h===0&&l.attrs&&l.attrs.RESOLUTION){
          var rMatch=(''+l.attrs.RESOLUTION).match(/x(\\d{3,4})/i);
          if(rMatch) h=parseInt(rMatch[1],10);
        }
        if(h===0&&l.bitrate){
          var kbps=Math.round(l.bitrate/1000);
          if(kbps>=3500) h=1080;
          else if(kbps>=1800) h=720;
          else if(kbps>=800) h=480;
          else if(kbps>=400) h=360;
          else h=240;
        }
        if(h===0) h=[1080,720,480,360,240][i]||Math.max(240,1080-i*240);
        return {height:h,index:i,bitrate:l.bitrate||0};
      });
    }
    hls=new Hls({enableWorker:false,maxBufferLength:30,startLevel:-1});
    hls.loadSource(url);
    hls.attachMedia(vid);
    hls.on(Hls.Events.MANIFEST_PARSED,function(){
      if(spd!==1)vid.playbackRate=spd;
      if(startTime>0 && (!vid.duration || startTime < vid.duration - 3)){vid.currentTime=startTime;startTime=0;}
      else if(startTime>0){startTime=0;}
      var levels=getLevels();
      rn('qualities',{levels:levels,count:levels.length});
      if(autoPlay) vid.play().catch(function(){});
    });
    hls.on(Hls.Events.LEVEL_LOADED,function(){
      var levels=getLevels();
      if(levels.length>0) rn('qualities',{levels:levels,count:levels.length});
    });
    hls.on(Hls.Events.ERROR,function(e,d){
      if(d.fatal){
        if (d.type === Hls.ErrorTypes.NETWORK_ERROR) hls.startLoad();
        else if (d.type === Hls.ErrorTypes.MEDIA_ERROR) hls.recoverMediaError();
        else { hls.destroy(); rn('error', {}); }
      }
    });
  } else {
    vid.src=url;
    if(spd!==1)vid.playbackRate=spd;
    if(autoPlay) vid.play().catch(function(){});
  }
}

function onMsg(e){
  try{
    var m=JSON.parse(e.data);
    if(m.type==='play')vid.play().catch(function(){});
    if(m.type==='pause')vid.pause();
    if(m.type==='seek')vid.currentTime=m.value;
    if(m.type==='seekBy')vid.currentTime=Math.max(0,Math.min(vid.duration||0,vid.currentTime+m.value));
    if(m.type==='setSpeed'){vid.playbackRate=m.value;spd=m.value;}
    if(m.type==='setSrc')loadSrc(m.value);
    if(m.type==='setQuality'&&hls){hls.currentLevel=m.value;}
    if(m.type==='setAudioBoost'){applyBoost(m.value);}
    if(m.type==='setSubtitleStyle'){var el=document.getElementById('subStyle');if(el)el.innerHTML='*{margin:0;padding:0;box-sizing:border-box;-webkit-tap-highlight-color:transparent;}html,body{width:100%;height:100%;background:#000;overflow:hidden;}#vid{position:absolute;inset:0;width:100%;height:100%;object-fit:contain;background:#000;}::cue{font-family:sans-serif;font-weight:800;color:#ffffff;background:rgba(0,0,0,'+m.value.bgOpacity+');backdrop-filter:blur('+m.value.blur+'px);text-shadow:0 2px 8px rgba(0,0,0,0.95),0 0 24px rgba(0,0,0,0.8),-1px -1px 0 rgba(0,0,0,0.6),1px -1px 0 rgba(0,0,0,0.6),-1px 1px 0 rgba(0,0,0,0.6),1px 1px 0 rgba(0,0,0,0.6);letter-spacing:0.02em;line-height:1.5;} @media (orientation: landscape) { ::cue { font-size: calc('+m.value.fontSize+'vw * 0.55) !important; } } @media (orientation: portrait) { ::cue { font-size: '+m.value.fontSize+'vw !important; } }';}
    if(m.type==='setSubtitle'){for(var i=0;i<vid.textTracks.length;i++){vid.textTracks[i].mode=(!m.value)?'hidden':(vid.textTracks[i].label===m.label?'showing':'hidden');}}
  }catch(_){}
}
window.addEventListener('message',onMsg);document.addEventListener('message',onMsg);
loadSrc(src);
})();
</script>
</body></html>`;
    },
    [currentEpInfo.name, currentEpNum, displayTitle, coverImage]
  );

  // ── Stream Scraping & Extractor Pipeline (Kaizoku Engine) ───────────────────
  const resolveAnimeSlug = useCallback(
    async (isCancelled?: () => boolean): Promise<string | null> => {
      if (!activeAnime) return null;
      const aid = activeAnime.id;
      const candidateTitle =
        activeAnime.title.english || activeAnime.title.romaji || displayTitle;

      if (
        resolvedSlugRef.current &&
        resolvedSlugRef.current.animeId === aid &&
        resolvedSlugRef.current.title === candidateTitle &&
        resolvedSlugRef.current.slug
      ) {
        return resolvedSlugRef.current.slug;
      }

      let searchData = await scrapeSearch(candidateTitle);
      if (isCancelled?.()) return null;

      if (!searchData?.results?.length && romajiTitle && romajiTitle !== candidateTitle) {
        searchData = await scrapeSearch(romajiTitle);
        if (isCancelled?.()) return null;
      }

      if (!searchData?.results?.length && candidateTitle.includes(':')) {
        searchData = await scrapeSearch(candidateTitle.split(':')[0].trim());
        if (isCancelled?.()) return null;
      }

      if (!searchData?.results?.length && /Season \d+/i.test(candidateTitle)) {
        const noSeason = candidateTitle.replace(/Season \d+/i, '').replace(':', '').trim();
        searchData = await scrapeSearch(noSeason);
        if (isCancelled?.()) return null;
      }

      if (!searchData?.results?.length && nativeTitle) {
        searchData = await scrapeSearch(nativeTitle);
        if (isCancelled?.()) return null;
      }

      const synonyms = activeAnime.synonyms || [];
      if (!searchData?.results?.length && synonyms.length > 0) {
        searchData = await scrapeSearch(synonyms[0]);
        if (isCancelled?.()) return null;
      }

      if (!searchData?.results?.length) return null;

      const results = searchData.results;
      const possibleTitles = [candidateTitle, romajiTitle, nativeTitle, ...synonyms]
        .filter(Boolean)
        .map((t) => t.toLowerCase().trim());

      let exactMatch = results.find((r) => {
        const rName = (r.title || '').toLowerCase().trim();
        const rJp = (r.titleJp || '').toLowerCase().trim();
        return possibleTitles.includes(rName) || possibleTitles.includes(rJp);
      });

      if (!exactMatch) {
        exactMatch = results.find((r) => {
          const cleanName = (r.title || '').toLowerCase().replace(/\s*\([^)]*\)/g, '').trim();
          const cleanJp = (r.titleJp || '').toLowerCase().replace(/\s*\([^)]*\)/g, '').trim();
          return possibleTitles.includes(cleanName) || possibleTitles.includes(cleanJp);
        });
      }

      if (!exactMatch) {
        let highestScore = -1;
        for (const r of results) {
          const rName = (r.title || '').toLowerCase().trim();
          const rJp = (r.titleJp || '').toLowerCase().trim();
          for (const t of possibleTitles) {
            if (rName.includes(t) || t.includes(rName) || rJp.includes(t) || t.includes(rJp)) {
              let score =
                1000 - Math.min(Math.abs(rName.length - t.length), Math.abs(rJp.length - t.length));
              if (!t.includes('movie') && rName.includes('movie')) score -= 100;
              if (!t.includes(' 0') && (rName.includes(' 0') || rName.endsWith(' 0'))) score -= 100;
              if (score > highestScore) {
                highestScore = score;
                exactMatch = r;
              }
            }
          }
        }
      }

      const bestMatch = exactMatch || results[0];
      const slug = bestMatch.slug || bestMatch.id || null;
      if (slug) {
        resolvedSlugRef.current = { animeId: aid, title: candidateTitle, slug };
      }
      return slug;
    },
    [activeAnime, displayTitle, romajiTitle, nativeTitle]
  );

  const pickSourceFromWatchData = (
    watchData: WatchData,
    opts: { isFinal: boolean; desiredServer: string; wantType: 'sub' | 'dub' }
  ): { wait: boolean; chosen: (VideoSource & { failed?: boolean }) | null } => {
    const validSources = (watchData.sources || []).filter((s) => s.m3u8 || s.url);
    const sources = (validSources.length > 0 ? validSources : watchData.sources || []) as Array<
      VideoSource & { failed?: boolean }
    >;

    const actuallyHasDub = watchData.episode?.hasDub || sources.some((s) => s.type === 'dub');
    let wantType = opts.wantType;

    if (wantType === 'dub' && !actuallyHasDub) {
      if (!opts.isFinal) return { wait: true, chosen: null };
      wantType = 'sub';
    }

    const isValid = (s: VideoSource & { failed?: boolean }) => {
      if (s.failed) return false;
      if (!s.m3u8 && !s.url) return false;
      if (wantType === 'dub' && s.type === 'dub') {
        const subVer = sources.find(
          (x) => x.server === s.server && x.type === 'sub' && (x.m3u8 || x.url)
        );
        if (subVer && s.m3u8 && subVer.m3u8 && s.m3u8 === subVer.m3u8) return false;
      }
      return true;
    };

    let chosen: (VideoSource & { failed?: boolean }) | null = null;
    if (opts.desiredServer) {
      const desiredLower = opts.desiredServer.toLowerCase().trim();
      chosen =
        sources.find(
          (s) =>
            (s.server || '').toLowerCase().trim() === desiredLower &&
            s.type === wantType &&
            isValid(s) &&
            s.m3u8
        ) ||
        sources.find(
          (s) =>
            (s.server || '').toLowerCase().trim() === desiredLower &&
            s.type === wantType &&
            isValid(s)
        ) ||
        null;

      if (!chosen && !opts.isFinal) {
        const serverListLoaded = Array.isArray(watchData.servers) && watchData.servers.length > 0;
        const exists =
          serverListLoaded &&
          watchData.servers.some(
            (srv) =>
              (srv.name || '').toLowerCase().trim() === desiredLower &&
              (wantType !== 'dub' || srv.type === 'dub')
          );
        if (!serverListLoaded || exists || desiredLower === 'kiwi stream') {
          return { wait: true, chosen: null };
        }
      }
    }

    if (!chosen) {
      for (const pat of PREFERRED_SERVER_PATTERNS) {
        chosen =
          sources.find(
            (s) => s.server?.toLowerCase().includes(pat) && s.type === wantType && isValid(s) && s.m3u8
          ) || null;
        if (chosen) break;
      }
      if (!chosen) {
        for (const pat of PREFERRED_SERVER_PATTERNS) {
          chosen =
            sources.find(
              (s) => s.server?.toLowerCase().includes(pat) && s.type === wantType && isValid(s)
            ) || null;
          if (chosen) break;
        }
      }
    }

    if (!chosen) {
      chosen =
        sources.find((s) => s.type === wantType && isValid(s) && s.m3u8) ||
        sources.find((s) => s.type === wantType && isValid(s)) ||
        null;
    }

    if (!chosen) {
      if (!opts.isFinal) return { wait: true, chosen: null };
      if (opts.desiredServer) {
        const desiredLower = opts.desiredServer.toLowerCase().trim();
        chosen =
          sources.find(
            (s) => (s.server || '').toLowerCase().trim() === desiredLower && isValid(s) && s.m3u8
          ) ||
          sources.find(
            (s) => (s.server || '').toLowerCase().trim() === desiredLower && isValid(s)
          ) ||
          null;
      }
      if (!chosen) {
        chosen =
          sources.find((s) => isValid(s) && s.m3u8) || sources.find((s) => isValid(s)) || null;
      }
    }

    return { wait: false, chosen };
  };

  const extractSourceStream = async (chosen: VideoSource & { failed?: boolean }) => {
    let streamSrc: string | null = chosen.m3u8 || null;
    if (!streamSrc && chosen.url && !chosen.url.includes('.m3u8')) {
      const serverNameLower = (chosen.server || '').toLowerCase();
      const isVidstreamLike =
        serverNameLower.includes('vidstream') ||
        serverNameLower.includes('vidplay') ||
        serverNameLower.includes('vid-');
      let extracted = isVidstreamLike
        ? await extractVidstream(chosen.url, chosen.referer).catch(() => null)
        : null;
      if (!extracted) {
        extracted = await extractStreamUrl(chosen.url).catch(() => null);
      }
      if (extracted) {
        streamSrc = extracted.m3u8;
        chosen.m3u8 = extracted.m3u8;
        if (extracted.referer) chosen.referer = extracted.referer;
        if (extracted.tracks) chosen.tracks = extracted.tracks;
        if (extracted.intro) chosen.intro = extracted.intro;
        if (extracted.outro) chosen.outro = extracted.outro;
        if (extracted.allSources) chosen.allSources = extracted.allSources;
      } else if (
        serverNameLower.includes('tryembed') ||
        serverNameLower.includes('cinexstream') ||
        serverNameLower.includes('nontongo')
      ) {
        streamSrc = chosen.url;
      }
    } else if (!streamSrc && chosen.url) {
      const serverNameLower = (chosen.server || '').toLowerCase();
      if (
        serverNameLower.includes('tryembed') ||
        serverNameLower.includes('cinexstream') ||
        serverNameLower.includes('nontongo')
      ) {
        streamSrc = chosen.url;
      }
    }
    if (!streamSrc && chosen.m3u8) streamSrc = chosen.m3u8;
    const isEmbed = Boolean(
      streamSrc && !streamSrc.includes('.m3u8') && !streamSrc.includes('.mp4')
    );
    return { streamSrc: streamSrc || null, isEmbed };
  };

  const buildResolvedPayload = (
    watchData: WatchData,
    chosen: VideoSource & { failed?: boolean },
    streamSrc: string,
    isEmbed: boolean,
    userPrefType: 'sub' | 'dub'
  ): ResolvedStreamPayload => {
    const referer = chosen.referer || '';
    let refererBase = 'https://anikoto.net/';
    try {
      if (referer) refererBase = new URL(referer).origin + '/';
    } catch {
      // Fallback origin
    }
    return {
      watchData: { ...watchData, sources: [...watchData.sources] },
      chosen,
      server: chosen.server || '',
      resolvedType: chosen.type === 'dub' ? 'dub' : 'sub',
      userPrefType,
      streamSrc,
      isEmbed,
      tracks: (chosen.tracks || []) as any,
      intro: chosen.intro || null,
      outro: chosen.outro || null,
      allSources: chosen.allSources || [],
      referer,
      refererBase,
    };
  };

  const runWatchPipeline = useCallback(
    async (params: {
      slug: string;
      epNum: number;
      desiredServer: string;
      wantType: 'sub' | 'dub';
      isCancelled?: () => boolean;
      onWatchData?: ((d: WatchData) => void) | null;
      onResolved: (payload: ResolvedStreamPayload) => void;
    }) => {
      let hasResolved = false;
      let isExtracting = false;
      let latestData: WatchData | null = null;
      let latestIsFinal = false;

      const processData = async (watchData: WatchData, isFinal = false) => {
        if (params.isCancelled?.() || !watchData) return;
        latestData = watchData;
        if (isFinal) latestIsFinal = true;
        if (!watchData.sources?.length) return;

        watchData.sources.sort((a: VideoSource & { quality?: string }, b: VideoSource & { quality?: string }) => {
          const aIsAuto = a.quality === 'auto' || a.quality === 'default';
          const bIsAuto = b.quality === 'auto' || b.quality === 'default';
          if (aIsAuto && !bIsAuto) return -1;
          if (!aIsAuto && bIsAuto) return 1;
          return 0;
        });

        params.onWatchData?.({ ...watchData, sources: [...watchData.sources] });
        if (hasResolved || isExtracting) return;

        const { wait, chosen } = pickSourceFromWatchData(watchData, {
          isFinal,
          desiredServer: params.desiredServer,
          wantType: params.wantType,
        });
        if (wait || !chosen) return;

        let streamSrc: string | null = null;
        let isEmbed = false;
        isExtracting = true;
        try {
          const extracted = await extractSourceStream(chosen);
          streamSrc = extracted.streamSrc;
          isEmbed = extracted.isEmbed;
        } finally {
          isExtracting = false;
        }

        if (params.isCancelled?.()) return;
        if (!streamSrc && chosen.m3u8) {
          streamSrc = chosen.m3u8;
          isEmbed = Boolean(streamSrc && !streamSrc.includes('.m3u8') && !streamSrc.includes('.mp4'));
        }

        if (!streamSrc) {
          if (!latestIsFinal) return;
          chosen.failed = true;
          await processData(latestData || watchData, true);
          return;
        }

        hasResolved = true;
        params.onResolved(
          buildResolvedPayload(latestData || watchData, chosen, streamSrc, isEmbed, params.wantType)
        );
      };

      const finalData = await scrapeWatch(
        params.slug,
        String(params.epNum),
        (partial) => {
          processData(partial, false);
        },
        activeAnime?.idMal || undefined
      );
      if (params.isCancelled?.()) return false;
      await processData(finalData, true);
      return hasResolved;
    },
    [activeAnime?.idMal]
  );

  const applyResolvedStream = useCallback(
    (resolved: ResolvedStreamPayload, usedPrefetch = false) => {
      setStreamData(resolved.watchData);
      setStreamError(null);
      setActiveAudio(resolved.userPrefType);
      activeAudioRef.current = resolved.userPrefType;

      if (resolved.userPrefType === 'dub' && resolved.resolvedType === 'sub') {
        dubFailCountRef.current += 1;
        if (dubFailCountRef.current >= 3) {
          showToast('Dub unavailable — playing Sub instead');
          dubFailCountRef.current = 0;
        }
      } else if (resolved.resolvedType === 'dub') {
        dubFailCountRef.current = 0;
      }

      currentServerRef.current = resolved.server;
      setCurrentServer(resolved.server);

      const rawInitialTime = progressRef.current.time || 0;
      const initialTime = isProgressCompleted(rawInitialTime, progressRef.current.duration)
        ? 0
        : rawInitialTime;
      const shouldAutoPlay =
        autoPlayNextRef.current || isPlayingRef.current || settings.autoplay;
      autoPlayNextRef.current = false;

      chosenAllSourcesRef.current = resolved.allSources || [];
      chosenRefererRef.current = resolved.referer || '';
      chosenTracksRef.current = resolved.tracks || [];
      refererBaseRef.current = resolved.refererBase || 'https://anikoto.net/';

      setIntroData(resolved.intro);
      setOutroData(resolved.outro);

      const nextStream = resolved.isEmbed
        ? { uri: resolved.streamSrc }
        : {
          html: buildPlayerHTML(
            resolved.streamSrc,
            resolved.referer,
            resolved.tracks,
            playbackSpeedRef.current,
            initialTime,
            subtitlesEnabledRef.current,
            resolved.intro,
            resolved.outro,
            shouldAutoPlay,
            subStyleRef.current,
            audioBoost
          ),
          baseUrl: resolved.refererBase,
        };

      usedPrefetchRef.current = usedPrefetch;
      streamUrlRef.current = nextStream;
      setStreamUrl(nextStream);
      isStreamLoadingRef.current = false;
      setIsStreamLoading(false);
    },
    [buildPlayerHTML, settings.autoplay, audioBoost, showToast]
  );

  const maybePrefetchNextEpisode = useCallback(
    (targetEpNum: number) => {
      const aid = animeIdRef.current;
      if (!aid || targetEpNum < 1 || targetEpNum > totalEpisodesRef.current) return;
      const wantType = activeAudioRef.current || 'sub';
      const desiredServer = preferredProviderRef.current || currentServerRef.current || '';
      const key = `${aid}:${targetEpNum}:${wantType}:${desiredServer.toLowerCase().trim()}`;

      const cached = prefetchedRef.current;
      if (
        cached &&
        cached.animeId === aid &&
        cached.epNum === targetEpNum &&
        cached.wantType === wantType &&
        Date.now() - cached.preparedAt < PREFETCH_TTL_MS
      ) {
        return;
      }
      if (prefetchInFlightRef.current?.key === key || prefetchAttemptedKeyRef.current === key) {
        return;
      }

      prefetchAttemptedKeyRef.current = key;
      const seq = ++prefetchSeqRef.current;
      const isCancelled = () => seq !== prefetchSeqRef.current || animeIdRef.current !== aid;

      const promise = (async (): Promise<ResolvedStreamPayload | null> => {
        try {
          const slug = await resolveAnimeSlug(isCancelled);
          if (!slug || isCancelled()) return null;
          let resolvedPayload: ResolvedStreamPayload | null = null;
          await runWatchPipeline({
            slug,
            epNum: targetEpNum,
            desiredServer,
            wantType,
            isCancelled,
            onWatchData: null,
            onResolved: (p) => {
              resolvedPayload = p;
            },
          });
          if (resolvedPayload && !isCancelled()) {
            prefetchedRef.current = {
              animeId: aid,
              epNum: targetEpNum,
              wantType,
              desiredServer,
              preparedAt: Date.now(),
              payload: resolvedPayload,
            };
          }
          return resolvedPayload;
        } catch {
          return null;
        } finally {
          if (prefetchInFlightRef.current?.key === key) {
            prefetchInFlightRef.current = null;
          }
        }
      })();

      prefetchInFlightRef.current = { key, promise };
    },
    [resolveAnimeSlug, runWatchPipeline]
  );

  const fetchStream = useCallback(
    async (
      desiredServerOverride?: string | null,
      options?: { bypassPrefetch?: boolean; audioOverride?: 'sub' | 'dub' }
    ) => {
      if (!isActive || !animeId) return;
      const reqId = ++streamRequestIdRef.current;
      const isCancelled = () => reqId !== streamRequestIdRef.current;

      setIsStreamLoading(true);
      isStreamLoadingRef.current = true;
      setIsVideoLoading(true);
      setStreamUrl(null);
      setStreamError(null);
      setQualityLevels([{ height: 'Auto', index: -1 }]);
      setCurrentQuality(-1);

      const desiredServer =
        desiredServerOverride || settings.preferredProvider || currentServerRef.current || '';
      const wantType = options?.audioOverride || activeAudioRef.current || settings.defaultAudio || 'sub';
      const bypassPrefetch = Boolean(options?.bypassPrefetch);

      if (!bypassPrefetch) {
        const cached = prefetchedRef.current;
        if (
          cached &&
          cached.animeId === animeId &&
          cached.epNum === currentEpNum &&
          cached.wantType === wantType &&
          Date.now() - cached.preparedAt < PREFETCH_TTL_MS
        ) {
          prefetchedRef.current = null;
          applyResolvedStream(cached.payload, true);
          return;
        }
      }

      try {
        const slug = await resolveAnimeSlug(isCancelled);
        if (isCancelled()) return;
        if (!slug) {
          setStreamError('Could not match anime source on Anikoto');
          setIsStreamLoading(false);
          setIsVideoLoading(false);
          return;
        }

        const ok = await runWatchPipeline({
          slug,
          epNum: currentEpNum,
          desiredServer,
          wantType,
          isCancelled,
          onWatchData: (wd) => {
            if (!isCancelled()) setStreamData(wd);
          },
          onResolved: (payload) => {
            if (!isCancelled()) applyResolvedStream(payload, false);
          },
        });

        if (!isCancelled() && !ok) {
          setStreamError('No playable stream found on available servers');
          setIsStreamLoading(false);
          setIsVideoLoading(false);
        }
      } catch {
        if (!isCancelled()) {
          setStreamError('Stream resolution failed — tap retry or switch server');
          setIsStreamLoading(false);
          setIsVideoLoading(false);
        }
      }
    },
    [
      isActive,
      animeId,
      currentEpNum,
      settings.preferredProvider,
      settings.defaultAudio,
      resolveAnimeSlug,
      runWatchPipeline,
      applyResolvedStream,
    ]
  );

  // Trigger initial stream fetch whenever active anime or episode changes
  useEffect(() => {
    if (!isActive || !animeId) return;
    hasEndedRef.current = false;
    lastSkippedTargetRef.current = 0;
    fetchStream();
  }, [isActive, animeId, currentEpNum]);

  const changeEpisode = useCallback(
    (nextEp: number, options?: { fromEnded?: boolean }) => {
      if (nextEp < 1 || nextEp > totalEpisodesRef.current) return;
      if (!options?.fromEnded) {
        saveCurrentProgress();
      }
      autoPlayNextRef.current = true;
      hasEndedRef.current = false;
      progressRef.current = { time: 0, duration: 0 };
      setCurrentTime(0);
      setScrubTime(0);
      setCurrentEpNum(nextEp);
      setEpisodesDrawerOpen(false);
    },
    [saveCurrentProgress]
  );

  const handleAudioSwitch = async (nextType: 'sub' | 'dub') => {
    if (nextType === activeAudio) return;
    setActiveAudio(nextType);
    activeAudioRef.current = nextType;
    updateSettings({ defaultAudio: nextType });
    invalidatePrefetch();

    if (!streamData) {
      fetchStream(null, { bypassPrefetch: true, audioOverride: nextType });
      return;
    }

    const sources = (streamData.sources || []) as Array<VideoSource & { failed?: boolean }>;
    const hasDub = streamData.episode?.hasDub || sources.some((s) => s.type === 'dub');
    if (nextType === 'dub' && !hasDub) {
      showToast('Dub not available for this episode');
    }

    let chosen = sources.find(
      (s) =>
        (s.server || '').toLowerCase() === (currentServerRef.current || '').toLowerCase() &&
        s.type === nextType
    );
    if (!chosen) {
      chosen = sources.find((s) => s.type === nextType);
    }
    if (chosen) {
      setIsStreamLoading(true);
      const { streamSrc, isEmbed } = await extractSourceStream(chosen);
      if (streamSrc) {
        applyResolvedStream(buildResolvedPayload(streamData, chosen, streamSrc, isEmbed, nextType));
        return;
      }
    }
    fetchStream(null, { bypassPrefetch: true, audioOverride: nextType });
  };

  const handleServerSwitch = async (serverName: string) => {
    invalidatePrefetch();
    updateSettings({ preferredProvider: serverName });
    if (streamData) {
      const target = (streamData.sources || []).find(
        (s) =>
          (s.server || '').toLowerCase() === serverName.toLowerCase() &&
          s.type === activeAudio
      );
      if (target) {
        setIsStreamLoading(true);
        const { streamSrc, isEmbed } = await extractSourceStream(target as any);
        if (streamSrc) {
          applyResolvedStream(
            buildResolvedPayload(streamData, target as any, streamSrc, isEmbed, activeAudio)
          );
          return;
        }
      }
    }
    fetchStream(serverName, { bypassPrefetch: true });
  };

  // Unique list of scraped servers for current audio (or all available)
  const serverButtons = useMemo(() => {
    const map = new Map<string, { name: string; type: string; hasM3u8: boolean }>();
    const srvs = streamData?.servers || [];
    for (const srv of srvs) {
      if (srv.type === activeAudio || srvs.every((x) => x.type !== activeAudio)) {
        const key = (srv.name || '').toLowerCase();
        if (key && !map.has(key)) {
          map.set(key, { name: srv.name, type: srv.type, hasM3u8: false });
        }
      }
    }
    const srcs = streamData?.sources || [];
    for (const s of srcs) {
      if (s.type === activeAudio || srcs.every((x) => x.type !== activeAudio)) {
        const key = (s.server || '').toLowerCase();
        if (key && !map.has(key)) {
          map.set(key, { name: s.server, type: s.type, hasM3u8: Boolean(s.m3u8) });
        }
      }
    }
    return Array.from(map.values());
  }, [streamData, activeAudio]);

  // ── Gesture Responders (Player, Scrubber, Draggable MiniPlayer) ─────────────
  const videoPanResponder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: (_, g) =>
        !isLockedRef.current && (Math.abs(g.dx) > 8 || Math.abs(g.dy) > 8),
      onPanResponderGrant: () => {
        if (isLockedRef.current) return;
        longPressTimerRef.current = setTimeout(() => {
          isHoldingSpeedRef.current = true;
          setIsHoldingSpeed(true);
          applyPlaybackRate(2);
        }, 400);
      },
      onPanResponderMove: (_, g) => {
        if (isLockedRef.current) return;
        if (Math.abs(g.dy) > 12 || Math.abs(g.dx) > 12) {
          if (longPressTimerRef.current) {
            clearTimeout(longPressTimerRef.current);
            longPressTimerRef.current = null;
          }
          if (isHoldingSpeedRef.current) {
            isHoldingSpeedRef.current = false;
            setIsHoldingSpeed(false);
            applyPlaybackRate(playbackSpeedRef.current);
          }
        }
        if (Math.abs(g.dy) > Math.abs(g.dx)) {
          if (!isFullscreenRef.current && g.dy < 0) {
            streamTranslateY.setValue(Math.max(-45, g.dy * 0.45));
          } else if (isFullscreenRef.current && g.dy > 0 && g.y0 >= 40) {
            streamTranslateY.setValue(Math.min(45, g.dy * 0.45));
          }
        }
      },
      onPanResponderRelease: (evt, g) => {
        if (longPressTimerRef.current) {
          clearTimeout(longPressTimerRef.current);
          longPressTimerRef.current = null;
        }
        if (isHoldingSpeedRef.current) {
          isHoldingSpeedRef.current = false;
          setIsHoldingSpeed(false);
          applyPlaybackRate(playbackSpeedRef.current);
          return;
        }

        if (!isLockedRef.current && (Math.abs(g.dx) > 22 || Math.abs(g.dy) > 22)) {
          if (Math.abs(g.dy) > Math.abs(g.dx) && g.dy > 28) {
            if (!isFullscreenRef.current) {
              Animated.spring(streamTranslateY, { toValue: 0, useNativeDriver: true }).start();
              saveCurrentProgress();
              if (settings.miniplayer) {
                LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
                minimize();
              } else {
                close();
              }
            } else if (g.y0 >= 40) {
              Animated.timing(streamTranslateY, {
                toValue: 36,
                duration: 120,
                useNativeDriver: true,
              }).start(() => streamTranslateY.setValue(0));
              toggleFullscreenState(false);
            } else {
              Animated.spring(streamTranslateY, { toValue: 0, useNativeDriver: true }).start();
            }
          } else if (Math.abs(g.dy) > Math.abs(g.dx) && g.dy < -28) {
            if (!isFullscreenRef.current) {
              Animated.timing(streamTranslateY, {
                toValue: -36,
                duration: 120,
                useNativeDriver: true,
              }).start(() => streamTranslateY.setValue(0));
              toggleFullscreenState(true);
            } else {
              Animated.spring(streamTranslateY, { toValue: 0, useNativeDriver: true }).start();
            }
          } else {
            Animated.spring(streamTranslateY, { toValue: 0, useNativeDriver: true }).start();
          }
          return;
        }

        Animated.parallel([
          Animated.spring(streamTranslateY, { toValue: 0, useNativeDriver: true }),
          Animated.spring(streamScale, { toValue: 1, useNativeDriver: true }),
        ]).start();

        const now = Date.now();
        if (!isLockedRef.current && now - lastTapRef.current < 290) {
          if (singleTapTimerRef.current) {
            clearTimeout(singleTapTimerRef.current);
            singleTapTimerRef.current = null;
          }
          const tapX = evt.nativeEvent.locationX;
          handleProgressiveSkip(tapX > Dimensions.get('window').width / 2 ? 10 : -10);
          lastTapRef.current = now;
        } else {
          lastTapRef.current = now;
          if (singleTapTimerRef.current) clearTimeout(singleTapTimerRef.current);
          singleTapTimerRef.current = setTimeout(() => {
            if (isControlsVisibleRef.current) hideControls();
            else showControls();
          }, 290);
        }
      },
      onPanResponderTerminate: () => {
        if (longPressTimerRef.current) {
          clearTimeout(longPressTimerRef.current);
          longPressTimerRef.current = null;
        }
        if (isHoldingSpeedRef.current) {
          isHoldingSpeedRef.current = false;
          setIsHoldingSpeed(false);
          applyPlaybackRate(playbackSpeedRef.current);
        }
        Animated.spring(streamTranslateY, { toValue: 0, useNativeDriver: true }).start();
      },
    })
  ).current;

  const scrubStartXRef = useRef(0);
  const scrubPan = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderGrant: (evt) => {
        if (controlsHideTimerRef.current) clearTimeout(controlsHideTimerRef.current);
        const w = Math.max(1, scrubBarWidthRef.current);
        const p = Math.max(0, Math.min(1, evt.nativeEvent.locationX / w));
        const target = p * (durationRef.current || 0);
        scrubStartXRef.current = evt.nativeEvent.locationX;
        isScrubbingRef.current = true;
        setIsScrubbing(true);
        setScrubTime(target);
      },
      onPanResponderMove: (_evt, g) => {
        const w = Math.max(1, scrubBarWidthRef.current);
        const p = Math.max(0, Math.min(1, (scrubStartXRef.current + g.dx) / w));
        setScrubTime(p * (durationRef.current || 0));
      },
      onPanResponderRelease: (_evt, g) => {
        const w = Math.max(1, scrubBarWidthRef.current);
        const p = Math.max(0, Math.min(1, (scrubStartXRef.current + g.dx) / w));
        const target = p * (durationRef.current || 0);
        isScrubbingRef.current = false;
        setIsScrubbing(false);
        setCurrentTime(target);
        lastSeekTimeRef.current = Date.now();
        postToWebView({ type: 'seek', value: target });
        showControls();
      },
    })
  ).current;

  // Miniplayer draggable position
  const miniWidth = 220;
  const miniHeight = 124;
  const miniPan = useRef(
    new Animated.ValueXY({
      x: Math.max(16, winWidth - miniWidth - 16),
      y: Math.max(80, winHeight - miniHeight - 88),
    })
  ).current;

  const miniPanResponder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => false,
      onMoveShouldSetPanResponder: (_e, g) => Math.abs(g.dx) > 5 || Math.abs(g.dy) > 5,
      onPanResponderGrant: () => {
        miniPan.setOffset({
          x: (miniPan.x as any)._value,
          y: (miniPan.y as any)._value,
        });
        miniPan.setValue({ x: 0, y: 0 });
      },
      onPanResponderMove: Animated.event([null, { dx: miniPan.x, dy: miniPan.y }], {
        useNativeDriver: false,
      }),
      onPanResponderRelease: () => {
        miniPan.flattenOffset();
        const curX = (miniPan.x as any)._value as number;
        const curY = (miniPan.y as any)._value as number;
        const clampedX = Math.max(12, Math.min(winWidth - miniWidth - 12, curX));
        const clampedY = Math.max(insets.top + 12, Math.min(winHeight - miniHeight - 16, curY));
        if (clampedX !== curX || clampedY !== curY) {
          Animated.spring(miniPan, {
            toValue: { x: clampedX, y: clampedY },
            useNativeDriver: false,
          }).start();
        }
      },
    })
  ).current;

  // Derived Episode Drawer rows
  const filteredEpisodes = useMemo(() => {
    const q = epSearch.trim().toLowerCase();
    let list = episodeList;
    if (q) {
      list = list.filter(
        (ep) =>
          String(ep.episodeNumber).includes(q) ||
          ep.name.toLowerCase().includes(q)
      );
    }
    return epSortDesc ? [...list].reverse() : list;
  }, [episodeList, epSearch, epSortDesc]);

  const epPagesCount = Math.max(1, Math.ceil(filteredEpisodes.length / 50));
  const pagedEpisodes = useMemo(() => {
    const safePage = Math.min(epPageIdx, epPagesCount - 1);
    return filteredEpisodes.slice(safePage * 50, (safePage + 1) * 50);
  }, [filteredEpisodes, epPageIdx, epPagesCount]);

  if (!isActive || !activeAnime) return null;

  const portraitVideoHeight = Math.round(Math.min(winWidth, winHeight) * (9 / 16));
  const effectiveDuration = duration > 0 ? duration : 1;
  const shownTime = isScrubbing ? scrubTime : currentTime;
  const progressPct = Math.max(0, Math.min(100, (shownTime / effectiveDuration) * 100));
  const bufferPct = Math.max(0, Math.min(100, (bufferedTime / effectiveDuration) * 100));

  // Unpinned player scrolls smoothly upward via transform without unmounting WebView
  const playerOffsetY =
    !isFullscreen && !isMinimized && !isInPip && !settings.pinPlayerOnMobile
      ? Math.max(-portraitVideoHeight - insets.top, -scrollY)
      : 0;

  const recommendations = (activeAnime.recommendations?.nodes || [])
    .map((n) => n.mediaRecommendation)
    .filter((m): m is AniListAnime => Boolean(m))
    .slice(0, 12);

  return (
    <View
      style={[
        StyleSheet.absoluteFillObject,
        {
          zIndex: isFullscreen || isInPip ? 300 : isMinimized ? 250 : 120,
          backgroundColor: isMinimized || isFullscreen || isInPip ? 'transparent' : palette.background,
        },
      ]}
      pointerEvents={isMinimized ? 'box-none' : 'auto'}
    >
      <StatusBar
        hidden={isFullscreen || isInPip}
        barStyle={palette.isDark ? 'light-content' : 'dark-content'}
      />

      {/* Backdrop tint / Lights off */}
      {!isFullscreen && !isMinimized && !isInPip && (
        <View
          style={[
            StyleSheet.absoluteFillObject,
            { backgroundColor: lightsOff ? 'rgba(0,0,0,0.92)' : palette.background },
          ]}
          pointerEvents="none"
        />
      )}

      {/* Scrollable kaizoku Watch Metadata UI */}
      {!isFullscreen && !isMinimized && !isInPip && (
        <ScrollView
          style={{ flex: 1 }}
          scrollEventThrottle={16}
          onScroll={(e) => setScrollY(e.nativeEvent.contentOffset.y)}
          showsVerticalScrollIndicator={false}
          contentContainerStyle={{
            paddingTop: insets.top + portraitVideoHeight + 12,
            paddingBottom: insets.bottom + 36,
            paddingHorizontal: 14,
            gap: 14,
          }}
        >
          {/* Dimmer touch target when Lights Off */}
          {lightsOff && (
            <Pressable
              onPress={() => setLightsOff(false)}
              style={{
                paddingVertical: 10,
                paddingHorizontal: 14,
                borderRadius: kaizoku_RADII.control,
                backgroundColor: 'rgba(255,255,255,0.08)',
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 8,
              }}
            >
              <Ionicons name="sunny-outline" size={16} color="#fff" />
              <Text style={{ color: '#fff', fontSize: 13, fontWeight: '600' }}>
                Lights Off Active — Tap to Restore
              </Text>
            </Pressable>
          )}

          {/* Episodes Drawer Trigger + Prev/Next */}
          <KaizokuPanel style={{ padding: 12 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
              <TouchableOpacity
                onPress={() => setEpisodesDrawerOpen(true)}
                activeOpacity={0.8}
                style={{
                  flex: 1,
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  backgroundColor: palette.secondary,
                  paddingHorizontal: 14,
                  paddingVertical: 11,
                  borderRadius: kaizoku_RADII.control,
                }}
              >
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <Ionicons name="albums-outline" size={17} color={palette.foreground} />
                  <Text style={{ color: palette.foreground, fontSize: 13.5, fontWeight: '700' }}>
                    Episodes
                  </Text>
                </View>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                  <Text style={{ color: palette.mutedForeground, fontSize: 12.5, fontWeight: '600' }}>
                    EP {currentEpNum} / {totalEpisodesCount}
                  </Text>
                  <Ionicons name="chevron-forward" size={16} color={palette.mutedForeground} />
                </View>
              </TouchableOpacity>

              <TouchableOpacity
                disabled={currentEpNum <= 1}
                onPress={() => changeEpisode(currentEpNum - 1)}
                style={[
                  styles.stepBtn,
                  {
                    backgroundColor: palette.secondary,
                    opacity: currentEpNum <= 1 ? 0.38 : 1,
                  },
                ]}
              >
                <Ionicons name="chevron-back" size={18} color={palette.foreground} />
              </TouchableOpacity>
              <TouchableOpacity
                disabled={currentEpNum >= totalEpisodesCount}
                onPress={() => changeEpisode(currentEpNum + 1)}
                style={[
                  styles.stepBtn,
                  {
                    backgroundColor: palette.secondary,
                    opacity: currentEpNum >= totalEpisodesCount ? 0.38 : 1,
                  },
                ]}
              >
                <Ionicons name="chevron-forward" size={18} color={palette.foreground} />
              </TouchableOpacity>
            </View>
          </KaizokuPanel>

          {/* Audio + Servers + Player Actions Panel */}
          <KaizokuPanel style={{ padding: 14, gap: 12 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
              <SlidingPill
                value={activeAudio}
                onChange={(v) => handleAudioSwitch(v as 'sub' | 'dub')}
                options={[
                  { key: 'sub', label: 'SUB' },
                  { key: 'dub', label: 'DUB' },
                ]}
              />

              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <View
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 5,
                    backgroundColor: palette.secondary,
                    paddingHorizontal: 10,
                    paddingVertical: 6,
                    borderRadius: 999,
                  }}
                >
                  <View
                    style={{
                      width: 7,
                      height: 7,
                      borderRadius: 3.5,
                      backgroundColor: isStreamLoading ? '#fbbf24' : '#4ade80',
                    }}
                  />
                  <Text style={{ color: palette.foreground, fontSize: 11.5, fontWeight: '700' }}>
                    {mediaStats?.height ? `${mediaStats.height}p` : 'HD'}
                  </Text>
                </View>

                <TouchableOpacity
                  onPress={() => setLightsOff(!lightsOff)}
                  style={[styles.circleIconBtn, { backgroundColor: palette.secondary }]}
                >
                  <Ionicons
                    name={lightsOff ? 'bulb' : 'bulb-outline'}
                    size={16}
                    color={lightsOff ? '#fbbf24' : palette.foreground}
                  />
                </TouchableOpacity>

                <TouchableOpacity
                  onPress={() => setMoreMenuOpen(true)}
                  style={[styles.circleIconBtn, { backgroundColor: palette.secondary }]}
                >
                  <Ionicons name="ellipsis-vertical" size={16} color={palette.foreground} />
                </TouchableOpacity>
              </View>
            </View>

            {/* Scraped Server Selector */}
            <View style={{ gap: 7 }}>
              <Text style={{ color: palette.mutedForeground, fontSize: 11.5, fontWeight: '600' }}>
                Streaming Servers
              </Text>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
                {serverButtons.length > 0 ? (
                  serverButtons.map((srv) => {
                    const selected =
                      srv.name.toLowerCase() === (currentServer || '').toLowerCase();
                    return (
                      <TouchableOpacity
                        key={`${srv.name}-${srv.type}`}
                        onPress={() => handleServerSwitch(srv.name)}
                        activeOpacity={0.8}
                        style={{
                          paddingHorizontal: 13,
                          paddingVertical: 8,
                          borderRadius: kaizoku_RADII.control,
                          backgroundColor: selected ? palette.primary : palette.secondary,
                          flexDirection: 'row',
                          alignItems: 'center',
                          gap: 6,
                        }}
                      >
                        <Ionicons
                          name="server-outline"
                          size={13}
                          color={selected ? palette.primaryForeground : palette.mutedForeground}
                        />
                        <Text
                          style={{
                            color: selected ? palette.primaryForeground : palette.foreground,
                            fontSize: 12.5,
                            fontWeight: '700',
                          }}
                        >
                          {srv.name}
                        </Text>
                      </TouchableOpacity>
                    );
                  })
                ) : (
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 6 }}>
                    {isStreamLoading ? (
                      <>
                        <ActivityIndicator size="small" color={palette.primary} />
                        <Text style={{ color: palette.mutedForeground, fontSize: 12 }}>
                          Scanning servers…
                        </Text>
                      </>
                    ) : (
                      <TouchableOpacity
                        onPress={() => fetchStream(null, { bypassPrefetch: true })}
                        style={{
                          paddingHorizontal: 12,
                          paddingVertical: 7,
                          borderRadius: 999,
                          backgroundColor: palette.secondary,
                        }}
                      >
                        <Text style={{ color: palette.foreground, fontSize: 12, fontWeight: '600' }}>
                          Retry Servers
                        </Text>
                      </TouchableOpacity>
                    )}
                  </View>
                )}
              </ScrollView>
            </View>
          </KaizokuPanel>

          {/* Current Episode Metadata Card (TMDB / ani.zip) */}
          <KaizokuPanel style={{ padding: 14, gap: 10 }}>
            <View style={{ flexDirection: 'row', gap: 12 }}>
              <Image
                source={{ uri: currentEpInfo.stillUrl || backdropImage || coverImage }}
                style={{
                  width: 118,
                  height: 68,
                  borderRadius: kaizoku_RADII.radius,
                  backgroundColor: palette.muted,
                }}
                resizeMode="cover"
              />
              <View style={{ flex: 1, justifyContent: 'center', gap: 3 }}>
                <Text style={{ color: palette.primary, fontSize: 11.5, fontWeight: '700' }}>
                  EPISODE {currentEpNum}
                  {currentEpInfo.runtime ? ` · ${currentEpInfo.runtime}m` : ''}
                  {currentEpInfo.airDate ? ` · ${currentEpInfo.airDate}` : ''}
                </Text>
                <Text
                  style={{ color: palette.foreground, fontSize: 14.5, fontWeight: '700' }}
                  numberOfLines={2}
                >
                  {hideSpoilers && !currentEpInfo.name.startsWith('Episode ')
                    ? `Episode ${currentEpNum} (Spoiler Protected)`
                    : currentEpInfo.name}
                </Text>
              </View>
            </View>
            {Boolean(currentEpInfo.overview) && (
              <Text
                style={{ color: palette.mutedForeground, fontSize: 12.5, lineHeight: 18 }}
                numberOfLines={hideSpoilers ? 2 : 4}
              >
                {hideSpoilers ? 'Synopsis hidden while Spoiler Protection is enabled.' : currentEpInfo.overview}
              </Text>
            )}
          </KaizokuPanel>

          {/* Anime Summary Card */}
          <KaizokuPanel style={{ padding: 14, gap: 12 }}>
            <View style={{ flexDirection: 'row', gap: 12 }}>
              <TouchableOpacity
                onPress={() => {
                  if (settings.miniplayer) minimize();
                  navigateToScreen('Info', { animeId: activeAnime.id, previewAnime: activeAnime });
                }}
              >
                <Image
                  source={{ uri: coverImage }}
                  style={{
                    width: 82,
                    height: 118,
                    borderRadius: kaizoku_RADII.control,
                    backgroundColor: palette.muted,
                  }}
                  resizeMode="cover"
                />
              </TouchableOpacity>

              <View style={{ flex: 1, gap: 6 }}>
                {tmdb?.logoUrl ? (
                  <Image
                    source={{ uri: tmdb.logoUrl }}
                    style={{ width: '85%', height: 38 }}
                    resizeMode="contain"
                  />
                ) : (
                  <Text
                    style={{ color: palette.foreground, fontSize: 17, fontWeight: '800' }}
                    numberOfLines={2}
                  >
                    {displayTitle}
                  </Text>
                )}

                <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
                  <View
                    style={{
                      width: 8,
                      height: 8,
                      borderRadius: 4,
                      backgroundColor: getStatusDotHex(activeAnime.status, palette),
                    }}
                  />
                  <Text style={{ color: palette.mutedForeground, fontSize: 12, fontWeight: '600' }}>
                    {formatMediaStatus(activeAnime.status)} · {formatMediaFormat(activeAnime.format)}
                    {activeAnime.seasonYear ? ` · ${activeAnime.seasonYear}` : ''}
                    {activeAnime.averageScore ? ` · ★ ${(activeAnime.averageScore / 10).toFixed(1)}` : ''}
                  </Text>
                </View>

                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 2 }}>
                  <AddToListButton anime={activeAnime} variant="pill" />

                  <TouchableOpacity
                    onPress={() => handleToggleReaction('like')}
                    style={[
                      styles.reactionBtn,
                      {
                        backgroundColor:
                          reactionCounts.userReaction === 'like'
                            ? palette.primary
                            : palette.secondary,
                      },
                    ]}
                  >
                    <Ionicons
                      name={reactionCounts.userReaction === 'like' ? 'thumbs-up' : 'thumbs-up-outline'}
                      size={14}
                      color={
                        reactionCounts.userReaction === 'like'
                          ? palette.primaryForeground
                          : palette.foreground
                      }
                    />
                    <Text
                      style={{
                        fontSize: 12,
                        fontWeight: '700',
                        color:
                          reactionCounts.userReaction === 'like'
                            ? palette.primaryForeground
                            : palette.foreground,
                      }}
                    >
                      {reactionCounts.likes}
                    </Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    onPress={() => handleToggleReaction('dislike')}
                    style={[
                      styles.reactionBtn,
                      {
                        backgroundColor:
                          reactionCounts.userReaction === 'dislike'
                            ? palette.destructive
                            : palette.secondary,
                      },
                    ]}
                  >
                    <Ionicons
                      name={
                        reactionCounts.userReaction === 'dislike'
                          ? 'thumbs-down'
                          : 'thumbs-down-outline'
                      }
                      size={14}
                      color={
                        reactionCounts.userReaction === 'dislike'
                          ? '#fff'
                          : palette.foreground
                      }
                    />
                    <Text
                      style={{
                        fontSize: 12,
                        fontWeight: '700',
                        color:
                          reactionCounts.userReaction === 'dislike'
                            ? '#fff'
                            : palette.foreground,
                      }}
                    >
                      {reactionCounts.dislikes}
                    </Text>
                  </TouchableOpacity>
                </View>
              </View>
            </View>

            {Boolean(activeAnime.description) && (
              <TouchableOpacity onPress={() => setSynopsisExpanded((v) => !v)} activeOpacity={0.85}>
                <Text
                  style={{ color: palette.mutedForeground, fontSize: 12.5, lineHeight: 19 }}
                  numberOfLines={synopsisExpanded ? undefined : 3}
                >
                  {stripHtml(activeAnime.description)}
                </Text>
                <Text style={{ color: palette.primary, fontSize: 12, fontWeight: '700', marginTop: 4 }}>
                  {synopsisExpanded ? 'Show Less' : 'Read More'}
                </Text>
              </TouchableOpacity>
            )}

            {Boolean(activeAnime.genres?.length) && (
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
                {activeAnime.genres!.map((g) => (
                  <View
                    key={g}
                    style={{
                      paddingHorizontal: 10,
                      paddingVertical: 5,
                      borderRadius: 999,
                      backgroundColor: palette.secondary,
                    }}
                  >
                    <Text style={{ color: palette.foreground, fontSize: 11.5, fontWeight: '600' }}>
                      {g}
                    </Text>
                  </View>
                ))}
              </ScrollView>
            )}
          </KaizokuPanel>

          {/* AniList Comments Section */}
          {settings.showComments && (
            <KaizokuPanel style={{ padding: 14, gap: 12 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                <Text style={{ color: palette.foreground, fontSize: 15, fontWeight: '800' }}>
                  Comments ({commentCount})
                </Text>
                <SlidingPill
                  value={commentsTab}
                  onChange={(v) => setCommentsTab(v as 'episode' | 'anime')}
                  options={[
                    { key: 'episode', label: `Ep ${currentEpNum}` },
                    { key: 'anime', label: 'Anime' },
                  ]}
                />
              </View>

              {topComment ? (
                <TouchableOpacity
                  onPress={() => setCommentsOpen(true)}
                  activeOpacity={0.85}
                  style={{
                    padding: 12,
                    borderRadius: kaizoku_RADII.control,
                    backgroundColor: palette.secondary,
                    gap: 6,
                  }}
                >
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                    {topComment.avatar ? (
                      <Image
                        source={{ uri: topComment.avatar }}
                        style={{ width: 22, height: 22, borderRadius: 11 }}
                      />
                    ) : (
                      <Ionicons name="person-circle" size={22} color={palette.mutedForeground} />
                    )}
                    <Text style={{ color: palette.foreground, fontSize: 12.5, fontWeight: '700' }}>
                      {topComment.author || 'AniList Member'}
                    </Text>
                  </View>
                  <Text style={{ color: palette.mutedForeground, fontSize: 12.5, lineHeight: 18 }} numberOfLines={3}>
                    {stripHtml(topComment.comment || '')}
                  </Text>
                </TouchableOpacity>
              ) : null}

              <TouchableOpacity
                onPress={() => setCommentsOpen(true)}
                activeOpacity={0.8}
                style={{
                  paddingVertical: 11,
                  borderRadius: kaizoku_RADII.control,
                  backgroundColor: palette.secondary,
                  alignItems: 'center',
                  flexDirection: 'row',
                  justifyContent: 'center',
                  gap: 8,
                }}
              >
                <Ionicons name="chatbubble-ellipses-outline" size={16} color={palette.foreground} />
                <Text style={{ color: palette.foreground, fontSize: 13, fontWeight: '700' }}>
                  {commentCount > 0 ? 'View Discussion & Reply' : 'Start Discussion on AniList'}
                </Text>
              </TouchableOpacity>
            </KaizokuPanel>
          )}

          {/* Recommendations Grid */}
          {recommendations.length > 0 && (
            <View style={{ gap: 10 }}>
              <Text style={{ color: palette.foreground, fontSize: 16, fontWeight: '800' }}>
                More Like This
              </Text>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 10 }}>
                {recommendations.map((rec) => (
                  <AnimeCard
                    key={rec.id}
                    anime={rec}
                    cardWidth={132}
                    onPress={() => {
                      saveCurrentProgress();
                      if (settings.miniplayer) minimize();
                      navigateToScreen('Info', { animeId: rec.id, previewAnime: rec });
                    }}
                  />
                ))}
              </ScrollView>
            </View>
          )}
        </ScrollView>
      )}

      {/* ── Single Mounted Video Container (Switches cleanly between Fullscreen, Portrait, & Miniplayer without unmounting WebView) ── */}
      <Animated.View
        style={[
          isMinimized
            ? {
              position: 'absolute',
              width: miniWidth,
              height: miniHeight,
              borderRadius: 12,
              overflow: 'hidden',
              backgroundColor: '#000',
              elevation: 18,
              borderWidth: 1,
              borderColor: 'rgba(255,255,255,0.16)',
              transform: miniPan.getTranslateTransform(),
            }
            : isFullscreen || isInPip
              ? {
                position: 'absolute',
                top: 0,
                left: 0,
                right: 0,
                bottom: 0,
                backgroundColor: '#000',
              }
              : {
                position: 'absolute',
                top: insets.top,
                left: 0,
                right: 0,
                height: portraitVideoHeight,
                backgroundColor: '#000',
                transform: [{ translateY: playerOffsetY + (0 as number) }],
                zIndex: 140,
              },
        ]}
        {...(isMinimized ? miniPanResponder.panHandlers : {})}
      >
        {/* Ambient Mode soft glow behind player */}
        {settings.ambientMode && !isMinimized && !isInPip && (
          <Image
            source={{ uri: backdropImage || coverImage }}
            blurRadius={40}
            style={[StyleSheet.absoluteFillObject, { opacity: 0.45, transform: [{ scale: 1.15 }] }]}
          />
        )}

        <Animated.View
          style={{
            flex: 1,
            backgroundColor: '#000',
            transform: isMinimized
              ? []
              : [{ translateY: streamTranslateY }, { scale: streamScale }],
          }}
        >
          {streamUrl ? (
            <WebView
              ref={webviewRef}
              source={streamUrl as any}
              style={{ flex: 1, backgroundColor: '#000' }}
              allowsFullscreenVideo
              allowsInlineMediaPlayback
              mediaPlaybackRequiresUserAction={false}
              javaScriptEnabled
              domStorageEnabled
              originWhitelist={['*']}
              mixedContentMode="always"
              injectedJavaScriptBeforeContentLoaded={`
                (function() {
                  if (window.__kaizokuInjected) return;
                  window.__kaizokuInjected = true;
                  var originalFetch = window.fetch;
                  window.fetch = function() {
                    var url = arguments[0];
                    if (typeof url === 'string' && url.indexOf('.m3u8') !== -1 && !window.__m3u8Sent) {
                      window.__m3u8Sent = true;
                      window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'm3u8_found', url: url }));
                    }
                    return originalFetch.apply(this, arguments);
                  };
                  var originalOpen = XMLHttpRequest.prototype.open;
                  XMLHttpRequest.prototype.open = function(method, url) {
                    if (typeof url === 'string' && url.indexOf('.m3u8') !== -1 && !window.__m3u8Sent) {
                      window.__m3u8Sent = true;
                      window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'm3u8_found', url: url }));
                    }
                    return originalOpen.apply(this, arguments);
                  };
                })();
                true;
              `}
              onMessage={(e) => {
                try {
                  const msg = JSON.parse(e.nativeEvent.data);
                  if (msg.type === 'm3u8_found' && streamUrl?.uri) {
                    let finalM3u8: string = msg.url;
                    const rawBase =
                      process.env.EXPO_PUBLIC_CF_WORKER_URL ||
                      'https://aonime-proxy.bgtoons.workers.dev/';
                    if (rawBase) {
                      const base = rawBase.trim().startsWith('http')
                        ? rawBase.trim()
                        : `https://${rawBase.trim()}`;
                      const sep = base.includes('?') ? '&' : '?';
                      finalM3u8 = `${base}${sep}url=${encodeURIComponent(msg.url)}&referer=${encodeURIComponent(
                        streamUrl.uri
                      )}`;
                    }
                    const resumeTime = isProgressCompleted(
                      progressRef.current.time,
                      progressRef.current.duration
                    )
                      ? 0
                      : progressRef.current.time;
                    const nextStream = {
                      html: buildPlayerHTML(
                        finalM3u8,
                        streamUrl.uri,
                        chosenTracksRef.current,
                        playbackSpeedRef.current,
                        resumeTime,
                        subtitlesEnabledRef.current,
                        introData,
                        outroData,
                        isPlayingRef.current || settings.autoplay,
                        subStyleRef.current,
                        audioBoost
                      ),
                      baseUrl: streamUrl.uri,
                    };
                    streamUrlRef.current = nextStream;
                    setStreamUrl(nextStream);
                  } else if (msg.type === 'playbackState') {
                    const playing = Boolean(msg.payload?.playing);
                    setIsPlaying(playing);
                    isPlayingRef.current = playing;
                    if (!playing) saveCurrentProgress();
                    else if (isControlsVisibleRef.current) showControls();
                  } else if (msg.type === 'buffering') {
                    setIsBuffering(Boolean(msg.payload));
                  } else if (msg.type === 'loaded') {
                    setDuration(msg.payload?.duration || 0);
                    durationRef.current = msg.payload?.duration || 0;
                    setIsVideoLoading(false);
                    showControls();
                  } else if (msg.type === 'timeUpdate' && msg.payload) {
                    const t = msg.payload.time || 0;
                    const d = msg.payload.duration || 0;
                    if (!isScrubbingRef.current && Date.now() - lastSeekTimeRef.current >= 800) {
                      setCurrentTime(t);
                    }
                    if (d) {
                      setDuration(d);
                      durationRef.current = d;
                    }
                    if (msg.payload.buffered !== undefined) setBufferedTime(msg.payload.buffered);
                    setShowSkip(Boolean(msg.payload.showSkip));
                    setSkipTarget(msg.payload.skipTarget || 0);
                    setSkipText(msg.payload.skipText || '');

                    if (
                      settings.autoSkipIntroOutro &&
                      msg.payload.showSkip &&
                      msg.payload.skipTarget > 0 &&
                      lastSkippedTargetRef.current !== msg.payload.skipTarget
                    ) {
                      lastSkippedTargetRef.current = msg.payload.skipTarget;
                      postToWebView({ type: 'seek', value: msg.payload.skipTarget });
                      setShowSkip(false);
                    }

                    progressRef.current.time = t;
                    progressRef.current.duration = d;
                    const now = Date.now();
                    if (!progressRef.current._lastSave || now - progressRef.current._lastSave > 15000) {
                      progressRef.current._lastSave = now;
                      saveCurrentProgress(t, d);
                    }

                    // Prefetch next episode 7 minutes before ending
                    const nextEp = currentEpNumRef.current + 1;
                    if (
                      d > 0 &&
                      t > 0 &&
                      d - t <= PREFETCH_LEAD_SECONDS &&
                      nextEp <= totalEpisodesRef.current &&
                      !isStreamLoadingRef.current &&
                      streamUrlRef.current
                    ) {
                      maybePrefetchNextEpisode(nextEp);
                    }
                  } else if (msg.type === 'ended') {
                    if (hasEndedRef.current) return;
                    hasEndedRef.current = true;
                    const dur = msg.payload?.duration || durationRef.current || 0;
                    saveCurrentProgress(0, dur);
                    if (settings.autoplayNext && currentEpNumRef.current + 1 <= totalEpisodesRef.current) {
                      changeEpisode(currentEpNumRef.current + 1, { fromEnded: true });
                    }
                  } else if (msg.type === 'prevEpisode') {
                    if (currentEpNumRef.current > 1) changeEpisode(currentEpNumRef.current - 1);
                  } else if (msg.type === 'nextEpisode') {
                    if (currentEpNumRef.current < totalEpisodesRef.current) {
                      changeEpisode(currentEpNumRef.current + 1);
                    }
                  } else if (msg.type === 'mediaStats') {
                    setMediaStats(msg.payload || null);
                  } else if (msg.type === 'qualities') {
                    const rawLevels: QualityLevel[] = Array.isArray(msg.payload)
                      ? msg.payload
                      : msg.payload?.levels || [];
                    const seen = new Set<number | string>();
                    const filtered: QualityLevel[] = [];
                    rawLevels.forEach((l, idx) => {
                      let h = Number(l.height) || 0;
                      if (seen.has(h)) {
                        const stds = [1080, 720, 480, 360, 240];
                        h = stds[idx] || h - 1;
                      }
                      seen.add(h);
                      filtered.push({ ...l, height: h });
                    });
                    if (filtered.length <= 1 && chosenAllSourcesRef.current.length > 1) {
                      chosenAllSourcesRef.current.forEach((s, i) => {
                        const m = (s.label || '').match(/(\d{3,4})/);
                        const h = m ? parseInt(m[1], 10) : 1080 - i * 240;
                        if (!seen.has(h)) {
                          seen.add(h);
                          filtered.push({ height: h, index: i, fileUrl: s.file });
                        }
                      });
                    }
                    setQualityLevels([{ height: 'Auto', index: -1 }, ...filtered]);
                  } else if (msg.type === 'error') {
                    if (usedPrefetchRef.current && !prefetchFallbackRetriedRef.current) {
                      prefetchFallbackRetriedRef.current = true;
                      usedPrefetchRef.current = false;
                      fetchStream(null, { bypassPrefetch: true });
                      return;
                    }
                    setIsVideoLoading(false);
                    setIsStreamLoading(false);
                    setIsBuffering(false);
                    setStreamError('Video failed to load — tap Retry');
                  }
                } catch {
                  // Ignore malformed bridge JSON
                }
              }}
            />
          ) : null}

          {/* Gesture Overlay (Portrait / Fullscreen) */}
          {!isMinimized && !isInPip && (
            <View style={StyleSheet.absoluteFillObject} {...videoPanResponder.panHandlers}>
              {/* Stream Resolving / Error Banner */}
              {(isStreamLoading || isVideoLoading || isBuffering) && !streamError && (
                <View style={styles.centerOverlay} pointerEvents="none">
                  <ActivityIndicator size="large" color={playerAccent} />
                  {isStreamLoading && (
                    <Text style={{ color: '#e5e7eb', fontSize: 12, marginTop: 8, fontWeight: '600' }}>
                      Resolving stream…
                    </Text>
                  )}
                </View>
              )}

              {streamError && (
                <View style={[styles.centerOverlay, { backgroundColor: 'rgba(0,0,0,0.75)' }]}>
                  <Ionicons name="alert-circle-outline" size={30} color="#f87171" />
                  <Text style={{ color: '#fff', fontSize: 13, marginTop: 6, textAlign: 'center', paddingHorizontal: 18 }}>
                    {streamError}
                  </Text>
                  <TouchableOpacity
                    onPress={() => fetchStream(null, { bypassPrefetch: true })}
                    style={{
                      marginTop: 12,
                      paddingHorizontal: 16,
                      paddingVertical: 8,
                      borderRadius: 999,
                      backgroundColor: playerAccent,
                    }}
                  >
                    <Text style={{ color: '#000', fontWeight: '700', fontSize: 12.5 }}>Retry</Text>
                  </TouchableOpacity>
                </View>
              )}

              {/* Double Tap Seek Feedback Pill */}
              {seekOverlay && (
                <View
                  pointerEvents="none"
                  style={[
                    styles.seekFeedbackPill,
                    seekOverlay.side === 'left' ? { left: 26 } : { right: 26 },
                  ]}
                >
                  <Ionicons
                    name={seekOverlay.side === 'left' ? 'play-back' : 'play-forward'}
                    size={18}
                    color="#fff"
                  />
                  <Text style={{ color: '#fff', fontSize: 13, fontWeight: '700' }}>
                    {seekOverlay.side === 'left' ? `-${seekOverlay.sec}s` : `+${seekOverlay.sec}s`}
                  </Text>
                </View>
              )}

              {/* 2x Long Press Pill */}
              {isHoldingSpeed && (
                <View style={styles.speedPill} pointerEvents="none">
                  <Text style={{ color: '#fff', fontSize: 12, fontWeight: '800' }}>2x Speed</Text>
                  <Ionicons name="play-forward" size={14} color="#fff" />
                </View>
              )}

              {/* Skip Intro / Outro Floating Button */}
              {showSkip && !isLocked && (
                <TouchableOpacity
                  onPress={() => {
                    postToWebView({ type: 'seek', value: skipTarget });
                    setShowSkip(false);
                  }}
                  style={[
                    styles.skipPill,
                    { bottom: isControlsVisible ? 64 : 18 },
                  ]}
                >
                  <Text style={{ color: '#fff', fontSize: 12.5, fontWeight: '700' }}>{skipText}</Text>
                  <Ionicons name="play-skip-forward" size={14} color="#fff" />
                </TouchableOpacity>
              )}

              {/* Locked indicator */}
              {isLocked && (
                <TouchableOpacity
                  onPress={() => setIsLocked(false)}
                  style={{
                    position: 'absolute',
                    top: 14,
                    right: 14,
                    paddingHorizontal: 12,
                    paddingVertical: 7,
                    borderRadius: 999,
                    backgroundColor: 'rgba(0,0,0,0.65)',
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 6,
                  }}
                >
                  <Ionicons name="lock-closed" size={14} color="#fff" />
                  <Text style={{ color: '#fff', fontSize: 12, fontWeight: '700' }}>Unlock</Text>
                </TouchableOpacity>
              )}

              {/* Full Interactive Controls Overlay */}
              {!isLocked && (
                <Animated.View
                  style={[StyleSheet.absoluteFillObject, { opacity: controlsOpacity }]}
                  pointerEvents={isControlsVisible ? 'box-none' : 'none'}
                >
                  <LinearGradient
                    colors={['rgba(0,0,0,0.72)', 'transparent', 'rgba(0,0,0,0.8)']}
                    style={StyleSheet.absoluteFill}
                    pointerEvents="none"
                  />

                  {/* Top Row */}
                  <View style={styles.playerTopBar}>
                    <TouchableOpacity
                      onPress={() => {
                        if (isFullscreen) {
                          toggleFullscreenState(false);
                        } else {
                          saveCurrentProgress();
                          if (settings.miniplayer) minimize();
                          else close();
                        }
                      }}
                      style={styles.playerIconBtn}
                    >
                      <Ionicons
                        name={isFullscreen ? 'arrow-back' : 'chevron-down'}
                        size={22}
                        color="#fff"
                      />
                    </TouchableOpacity>

                    <View style={{ flex: 1, marginHorizontal: 6 }}>
                      <Text style={{ color: '#fff', fontSize: 13.5, fontWeight: '700' }} numberOfLines={1}>
                        EP {currentEpNum} · {displayTitle}
                      </Text>
                      <Text style={{ color: 'rgba(255,255,255,0.72)', fontSize: 11 }} numberOfLines={1}>
                        {currentServer ? `${currentServer} · ` : ''}
                        {activeAudio.toUpperCase()}
                      </Text>
                    </View>

                    {Platform.OS === 'android' && (
                      <TouchableOpacity
                        onPress={() => {
                          saveCurrentProgress();
                          safePip({ width: 16, height: 9 });
                        }}
                        style={styles.playerIconBtn}
                      >
                        <Ionicons name="browsers-outline" size={18} color="#fff" />
                      </TouchableOpacity>
                    )}

                    <TouchableOpacity
                      onPress={() => setIsLocked(true)}
                      style={styles.playerIconBtn}
                    >
                      <Ionicons name="lock-open-outline" size={18} color="#fff" />
                    </TouchableOpacity>

                    <TouchableOpacity
                      onPress={() => {
                        setActiveSettingsMenu('main');
                        setPlayerSettingsOpen(true);
                      }}
                      style={styles.playerIconBtn}
                    >
                      <Ionicons name="settings-outline" size={19} color="#fff" />
                    </TouchableOpacity>
                  </View>

                  {/* Center Transport Row */}
                  <View style={styles.centerTransport} pointerEvents="box-none">
                    <TouchableOpacity
                      disabled={currentEpNum <= 1}
                      onPress={() => changeEpisode(currentEpNum - 1)}
                      style={[styles.centerSkipBtn, { opacity: currentEpNum <= 1 ? 0.35 : 1 }]}
                    >
                      <Ionicons name="play-skip-back" size={22} color="#fff" />
                    </TouchableOpacity>

                    <TouchableOpacity
                      onPress={() => togglePlayPause()}
                      style={styles.centerPlayBtn}
                    >
                      <Ionicons
                        name={isPlaying ? 'pause' : 'play'}
                        size={28}
                        color="#fff"
                        style={isPlaying ? undefined : { marginLeft: 3 }}
                      />
                    </TouchableOpacity>

                    <TouchableOpacity
                      disabled={currentEpNum >= totalEpisodesCount}
                      onPress={() => changeEpisode(currentEpNum + 1)}
                      style={[
                        styles.centerSkipBtn,
                        { opacity: currentEpNum >= totalEpisodesCount ? 0.35 : 1 },
                      ]}
                    >
                      <Ionicons name="play-skip-forward" size={22} color="#fff" />
                    </TouchableOpacity>
                  </View>

                  {/* Bottom Scrub Row */}
                  <View style={styles.playerBottomBar}>
                    <Text style={styles.timeText}>{formatClock(shownTime)}</Text>

                    <View
                      style={{ flex: 1, height: 28, justifyContent: 'center', marginHorizontal: 10 }}
                      onLayout={(e) => setScrubBarWidth(Math.max(1, e.nativeEvent.layout.width))}
                      {...scrubPan.panHandlers}
                    >
                      <View
                        pointerEvents="none"
                        style={{
                          height: 4,
                          borderRadius: 2,
                          backgroundColor: 'rgba(255,255,255,0.25)',
                          overflow: 'hidden',
                        }}
                      >
                        <View
                          style={{
                            position: 'absolute',
                            top: 0,
                            bottom: 0,
                            left: 0,
                            width: `${bufferPct}%`,
                            backgroundColor: 'rgba(255,255,255,0.35)',
                          }}
                        />
                        <View
                          style={{
                            position: 'absolute',
                            top: 0,
                            bottom: 0,
                            left: 0,
                            width: `${progressPct}%`,
                            backgroundColor: playerAccent,
                          }}
                        />
                      </View>
                      <View
                        pointerEvents="none"
                        style={{
                          position: 'absolute',
                          left: `${progressPct}%`,
                          marginLeft: -7,
                          width: 14,
                          height: 14,
                          borderRadius: 7,
                          backgroundColor: '#fff',
                        }}
                      />
                    </View>

                    <Text style={styles.timeText}>{formatClock(duration)}</Text>

                    <TouchableOpacity
                      onPress={() => toggleFullscreenState()}
                      style={{ padding: 6, marginLeft: 4 }}
                    >
                      <Ionicons
                        name={isFullscreen ? 'contract' : 'expand'}
                        size={19}
                        color="#fff"
                      />
                    </TouchableOpacity>
                  </View>
                </Animated.View>
              )}
            </View>
          )}

          {/* Miniplayer Touch Chrome */}
          {isMinimized && (
            <View style={StyleSheet.absoluteFillObject} pointerEvents="box-none">
              <Pressable
                style={StyleSheet.absoluteFill}
                onPress={() => maximize()}
              />
              <View style={styles.miniTopActions}>
                <TouchableOpacity
                  onPress={() => togglePlayPause()}
                  style={styles.miniCircleBtn}
                >
                  <Ionicons name={isPlaying ? 'pause' : 'play'} size={14} color="#fff" />
                </TouchableOpacity>
                <TouchableOpacity
                  onPress={() => {
                    saveCurrentProgress();
                    close();
                  }}
                  style={styles.miniCircleBtn}
                >
                  <Ionicons name="close" size={15} color="#fff" />
                </TouchableOpacity>
              </View>
              <View style={styles.miniBottomBar} pointerEvents="none">
                <Text style={{ color: '#fff', fontSize: 10.5, fontWeight: '700' }} numberOfLines={1}>
                  EP {currentEpNum} · {displayTitle}
                </Text>
                <View style={{ height: 2.5, backgroundColor: 'rgba(255,255,255,0.22)', marginTop: 4 }}>
                  <View
                    style={{
                      height: '100%',
                      width: `${progressPct}%`,
                      backgroundColor: playerAccent,
                    }}
                  />
                </View>
              </View>
            </View>
          )}
        </Animated.View>
      </Animated.View>

      {/* ── Episode Drawer Bottom Sheet (kaizoku Layouts: Grid / Compact / Image) ── */}
      <Modal
        visible={episodesDrawerOpen}
        transparent
        animationType="slide"
        statusBarTranslucent
        onRequestClose={() => setEpisodesDrawerOpen(false)}
      >
        <View style={styles.drawerBackdrop}>
          <Pressable style={StyleSheet.absoluteFill} onPress={() => setEpisodesDrawerOpen(false)} />
          <View
            style={[
              styles.drawerSheet,
              {
                backgroundColor: palette.popover,
                borderColor: palette.glassStroke,
                paddingBottom: Math.max(insets.bottom, 16),
              },
            ]}
          >
            <View style={styles.drawerHandleWrap}>
              <View style={{ width: 38, height: 4, borderRadius: 2, backgroundColor: palette.border }} />
            </View>

            <View style={styles.drawerHeader}>
              <Text style={{ color: palette.foreground, fontSize: 17, fontWeight: '800' }}>
                Episodes ({totalEpisodesCount})
              </Text>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <TouchableOpacity
                  onPress={() => setHideSpoilers((v) => !v)}
                  style={[styles.drawerChip, { backgroundColor: palette.secondary }]}
                >
                  <Ionicons
                    name={hideSpoilers ? 'eye-off-outline' : 'eye-outline'}
                    size={14}
                    color={palette.foreground}
                  />
                  <Text style={{ color: palette.foreground, fontSize: 11.5, fontWeight: '600' }}>
                    {hideSpoilers ? 'Spoilers Off' : 'Spoilers On'}
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  onPress={() => setEpSortDesc((v) => !v)}
                  style={[styles.drawerChip, { backgroundColor: palette.secondary }]}
                >
                  <Ionicons name="swap-vertical" size={14} color={palette.foreground} />
                  <Text style={{ color: palette.foreground, fontSize: 11.5, fontWeight: '600' }}>
                    {epSortDesc ? 'Newest' : '1 -> N'}
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity onPress={() => setEpisodesDrawerOpen(false)} style={{ padding: 4 }}>
                  <Ionicons name="close" size={22} color={palette.mutedForeground} />
                </TouchableOpacity>
              </View>
            </View>

            {/* Search & Layout Mode Bar */}
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 14, marginBottom: 10 }}>
              <View
                style={{
                  flex: 1,
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 6,
                  backgroundColor: palette.secondary,
                  borderRadius: kaizoku_RADII.control,
                  paddingHorizontal: 10,
                  height: 36,
                }}
              >
                <Ionicons name="search" size={15} color={palette.mutedForeground} />
                <TextInput
                  value={epSearch}
                  onChangeText={setEpSearch}
                  placeholder="Jump to episode..."
                  placeholderTextColor={palette.mutedForeground}
                  style={{ flex: 1, color: palette.foreground, fontSize: 13 }}
                />
              </View>
              <SlidingPill
                value={epLayout}
                onChange={(v) => {
                  const next = v as EpisodeListLayout;
                  setEpLayout(next);
                  updateSettings({ episodeListLayout: next });
                }}
                options={[
                  { key: 'grid', label: 'Grid' },
                  { key: 'compact', label: 'List' },
                  { key: 'image', label: 'Image' },
                ]}
              />
            </View>

            {epPagesCount > 1 && (
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                style={{ maxHeight: 38, marginBottom: 8 }}
                contentContainerStyle={{ paddingHorizontal: 14, gap: 6, alignItems: 'center' }}
              >
                {Array.from({ length: epPagesCount }).map((_, idx) => {
                  const start = idx * 50 + 1;
                  const end = Math.min(filteredEpisodes.length, (idx + 1) * 50);
                  const active = epPageIdx === idx;
                  return (
                    <TouchableOpacity
                      key={idx}
                      onPress={() => setEpPageIdx(idx)}
                      style={{
                        paddingHorizontal: 11,
                        paddingVertical: 6,
                        borderRadius: 999,
                        backgroundColor: active ? palette.primary : palette.secondary,
                      }}
                    >
                      <Text
                        style={{
                          fontSize: 12,
                          fontWeight: '700',
                          color: active ? palette.primaryForeground : palette.foreground,
                        }}
                      >
                        {start}-{end}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </ScrollView>
            )}

            <FlatList
              key={epLayout}
              data={pagedEpisodes}
              numColumns={epLayout === 'grid' ? 5 : 1}
              keyExtractor={(item) => String(item.episodeNumber)}
              contentContainerStyle={{ paddingHorizontal: 14, paddingBottom: 24, gap: 8 }}
              columnWrapperStyle={epLayout === 'grid' ? { gap: 8 } : undefined}
              renderItem={({ item }) => {
                const isCur = item.episodeNumber === currentEpNum;
                if (epLayout === 'grid') {
                  return (
                    <TouchableOpacity
                      onPress={() => changeEpisode(item.episodeNumber)}
                      style={{
                        flex: 1,
                        maxWidth: '20%',
                        aspectRatio: 1.35,
                        borderRadius: kaizoku_RADII.radius,
                        backgroundColor: isCur ? palette.primary : palette.secondary,
                        alignItems: 'center',
                        justifyContent: 'center',
                        borderWidth: 1,
                        borderColor: isCur ? palette.primary : palette.border,
                      }}
                    >
                      <Text
                        style={{
                          color: isCur ? palette.primaryForeground : palette.foreground,
                          fontSize: 13.5,
                          fontWeight: '800',
                        }}
                      >
                        {item.episodeNumber}
                      </Text>
                    </TouchableOpacity>
                  );
                }

                if (epLayout === 'compact') {
                  return (
                    <TouchableOpacity
                      onPress={() => changeEpisode(item.episodeNumber)}
                      style={{
                        flexDirection: 'row',
                        alignItems: 'center',
                        gap: 10,
                        paddingHorizontal: 12,
                        paddingVertical: 11,
                        borderRadius: kaizoku_RADII.control,
                        backgroundColor: isCur ? palette.primary : palette.secondary,
                      }}
                    >
                      <Text
                        style={{
                          color: isCur ? palette.primaryForeground : palette.primary,
                          fontSize: 13,
                          fontWeight: '800',
                          width: 44,
                        }}
                      >
                        EP {item.episodeNumber}
                      </Text>
                      <Text
                        style={{
                          flex: 1,
                          color: isCur ? palette.primaryForeground : palette.foreground,
                          fontSize: 13,
                          fontWeight: '600',
                        }}
                        numberOfLines={1}
                      >
                        {hideSpoilers ? `Episode ${item.episodeNumber}` : item.name}
                      </Text>
                      {item.runtime ? (
                        <Text
                          style={{
                            color: isCur ? palette.primaryForeground : palette.mutedForeground,
                            fontSize: 11.5,
                          }}
                        >
                          {item.runtime}m
                        </Text>
                      ) : null}
                    </TouchableOpacity>
                  );
                }

                return (
                  <TouchableOpacity
                    onPress={() => changeEpisode(item.episodeNumber)}
                    style={{
                      flexDirection: 'row',
                      gap: 12,
                      padding: 10,
                      borderRadius: kaizoku_RADII.control,
                      backgroundColor: isCur ? palette.primary : palette.secondary,
                    }}
                  >
                    <View style={{ width: 120, height: 68, borderRadius: 8, overflow: 'hidden' }}>
                      <Image
                        source={{ uri: item.stillUrl || backdropImage || coverImage }}
                        blurRadius={hideSpoilers && !isCur ? 18 : 0}
                        style={StyleSheet.absoluteFill}
                        resizeMode="cover"
                      />
                      <View
                        style={{
                          position: 'absolute',
                          bottom: 4,
                          left: 4,
                          backgroundColor: 'rgba(0,0,0,0.75)',
                          paddingHorizontal: 6,
                          paddingVertical: 2,
                          borderRadius: 4,
                        }}
                      >
                        <Text style={{ color: '#fff', fontSize: 10.5, fontWeight: '700' }}>
                          EP {item.episodeNumber}
                        </Text>
                      </View>
                    </View>
                    <View style={{ flex: 1, justifyContent: 'center', gap: 4 }}>
                      <Text
                        style={{
                          color: isCur ? palette.primaryForeground : palette.foreground,
                          fontSize: 13.5,
                          fontWeight: '700',
                        }}
                        numberOfLines={2}
                      >
                        {hideSpoilers && !isCur ? `Episode ${item.episodeNumber}` : item.name}
                      </Text>
                      {Boolean(item.overview) && (
                        <Text
                          style={{
                            color: isCur ? palette.primaryForeground : palette.mutedForeground,
                            fontSize: 11.5,
                          }}
                          numberOfLines={2}
                        >
                          {hideSpoilers && !isCur ? 'Spoiler hidden' : item.overview}
                        </Text>
                      )}
                    </View>
                  </TouchableOpacity>
                );
              }}
            />
          </View>
        </View>
      </Modal>

      {/* ── Overflow More Actions Menu Modal ── */}
      <Modal
        visible={moreMenuOpen}
        transparent
        animationType="fade"
        statusBarTranslucent
        onRequestClose={() => setMoreMenuOpen(false)}
      >
        <Pressable style={styles.moreBackdrop} onPress={() => setMoreMenuOpen(false)}>
          <Pressable
            onPress={() => { }}
            style={[
              styles.moreCard,
              { backgroundColor: palette.popover, borderColor: palette.glassStroke },
            ]}
          >
            <TouchableOpacity
              onPress={() => {
                setMoreMenuOpen(false);
                setLightsOff(!lightsOff);
              }}
              style={styles.moreRow}
            >
              <Ionicons name="bulb-outline" size={18} color={palette.foreground} />
              <Text style={{ color: palette.foreground, fontSize: 14, fontWeight: '600' }}>
                {lightsOff ? 'Turn Lights On' : 'Turn Lights Off'}
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              onPress={() => {
                updateSettings({ autoSkipIntroOutro: !settings.autoSkipIntroOutro });
                setMoreMenuOpen(false);
              }}
              style={styles.moreRow}
            >
              <Ionicons name="play-skip-forward-outline" size={18} color={palette.foreground} />
              <Text style={{ color: palette.foreground, fontSize: 14, fontWeight: '600' }}>
                Auto Skip Intro/Outro: {settings.autoSkipIntroOutro ? 'On' : 'Off'}
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              onPress={() => {
                updateSettings({ autoplayNext: !settings.autoplayNext });
                setMoreMenuOpen(false);
              }}
              style={styles.moreRow}
            >
              <Ionicons name="repeat-outline" size={18} color={palette.foreground} />
              <Text style={{ color: palette.foreground, fontSize: 14, fontWeight: '600' }}>
                Autoplay Next: {settings.autoplayNext ? 'On' : 'Off'}
              </Text>
            </TouchableOpacity>

            {Boolean(activeAnime.trailer?.id) && (
              <TouchableOpacity
                onPress={() => {
                  setMoreMenuOpen(false);
                  setTrailerAnime(activeAnime);
                }}
                style={styles.moreRow}
              >
                <Ionicons name="logo-youtube" size={18} color="#ef4444" />
                <Text style={{ color: palette.foreground, fontSize: 14, fontWeight: '600' }}>
                  Watch Trailer
                </Text>
              </TouchableOpacity>
            )}

            <TouchableOpacity
              onPress={() => {
                setMoreMenuOpen(false);
                setActiveSettingsMenu('main');
                setPlayerSettingsOpen(true);
              }}
              style={styles.moreRow}
            >
              <Ionicons name="options-outline" size={18} color={palette.foreground} />
              <Text style={{ color: palette.foreground, fontSize: 14, fontWeight: '600' }}>
                Player Settings
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              onPress={() => {
                setMoreMenuOpen(false);
                openSettings('watching');
              }}
              style={styles.moreRow}
            >
              <Ionicons name="settings-outline" size={18} color={palette.foreground} />
              <Text style={{ color: palette.foreground, fontSize: 14, fontWeight: '600' }}>
                All App Preferences
              </Text>
            </TouchableOpacity>
          </Pressable>
        </Pressable>
      </Modal>

      {/* ── In-Video Player Settings Sheet/Modal ── */}
      <Modal
        visible={playerSettingsOpen}
        transparent
        animationType="fade"
        statusBarTranslucent
        onRequestClose={() => setPlayerSettingsOpen(false)}
      >
        <View style={styles.drawerBackdrop}>
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={() => setPlayerSettingsOpen(false)}
          />
          <View
            style={[
              styles.settingsDialog,
              {
                backgroundColor: '#171717',
                borderColor: 'rgba(255,255,255,0.12)',
                maxHeight: winHeight * 0.78,
                width: isFullscreen ? Math.min(440, winWidth * 0.85) : winWidth - 28,
                alignSelf: 'center',
                marginBottom: isFullscreen ? 0 : Math.max(insets.bottom, 16),
              },
            ]}
          >
            <View style={styles.settingsHead}>
              {activeSettingsMenu !== 'main' ? (
                <TouchableOpacity
                  onPress={() => setActiveSettingsMenu('main')}
                  style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}
                >
                  <Ionicons name="arrow-back" size={18} color="#fff" />
                  <Text style={{ color: '#fff', fontSize: 15, fontWeight: '700' }}>
                    {activeSettingsMenu.toUpperCase()}
                  </Text>
                </TouchableOpacity>
              ) : (
                <Text style={{ color: '#fff', fontSize: 16, fontWeight: '800' }}>
                  Player Settings
                </Text>
              )}
              <TouchableOpacity onPress={() => setPlayerSettingsOpen(false)}>
                <Ionicons name="close" size={20} color="#9ca3af" />
              </TouchableOpacity>
            </View>

            <ScrollView style={{ paddingHorizontal: 16, paddingBottom: 16 }}>
              {activeSettingsMenu === 'main' && (
                <View style={{ gap: 4, paddingBottom: 16 }}>
                  <TouchableOpacity
                    onPress={() => {
                      handleAudioSwitch(activeAudio === 'sub' ? 'dub' : 'sub');
                      setPlayerSettingsOpen(false);
                    }}
                    style={styles.settingsRow}
                  >
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                      <Ionicons name="language-outline" size={18} color="#d4d4d8" />
                      <Text style={styles.settingsLabel}>Audio Language</Text>
                    </View>
                    <Text style={styles.settingsVal}>{activeAudio.toUpperCase()}</Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    onPress={() => setActiveSettingsMenu('speed')}
                    style={styles.settingsRow}
                  >
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                      <Ionicons name="speedometer-outline" size={18} color="#d4d4d8" />
                      <Text style={styles.settingsLabel}>Playback Speed</Text>
                    </View>
                    <Text style={styles.settingsVal}>{playbackSpeed}x ›</Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    onPress={() => setActiveSettingsMenu('quality')}
                    style={styles.settingsRow}
                  >
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                      <Ionicons name="options-outline" size={18} color="#d4d4d8" />
                      <Text style={styles.settingsLabel}>Video Quality</Text>
                    </View>
                    <Text style={styles.settingsVal}>
                      {currentQuality === -1
                        ? 'Auto'
                        : `${qualityLevels.find((q) => q.index === currentQuality)?.height || 'Auto'}p`}{' '}
                      ›
                    </Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    onPress={() => setActiveSettingsMenu('subtitles')}
                    style={styles.settingsRow}
                  >
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                      <Ionicons name="text-outline" size={18} color="#d4d4d8" />
                      <Text style={styles.settingsLabel}>Subtitles / CC</Text>
                    </View>
                    <Text style={styles.settingsVal}>
                      {subtitlesEnabled ? selectedSubtitleLabel : 'Off'} ›
                    </Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    onPress={() => setActiveSettingsMenu('server')}
                    style={styles.settingsRow}
                  >
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                      <Ionicons name="server-outline" size={18} color="#d4d4d8" />
                      <Text style={styles.settingsLabel}>Source Server</Text>
                    </View>
                    <Text style={styles.settingsVal}>{currentServer || 'Auto'} ›</Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    onPress={() => setActiveSettingsMenu('more')}
                    style={styles.settingsRow}
                  >
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                      <Ionicons name="volume-high-outline" size={18} color="#d4d4d8" />
                      <Text style={styles.settingsLabel}>Audio Boost & Toggles</Text>
                    </View>
                    <Text style={styles.settingsVal}>{audioBoost}% ›</Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    onPress={() => setActiveSettingsMenu('stats')}
                    style={styles.settingsRow}
                  >
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                      <Ionicons name="stats-chart-outline" size={18} color="#d4d4d8" />
                      <Text style={styles.settingsLabel}>Media Info / Stats</Text>
                    </View>
                    <Text style={styles.settingsVal}>›</Text>
                  </TouchableOpacity>
                </View>
              )}

              {activeSettingsMenu === 'speed' && (
                <View style={{ gap: 6, paddingBottom: 16 }}>
                  {SPEED_OPTIONS.map((spd) => (
                    <TouchableOpacity
                      key={spd}
                      onPress={() => {
                        setPlaybackSpeed(spd);
                        applyPlaybackRate(spd);
                        setActiveSettingsMenu('main');
                      }}
                      style={styles.settingsRow}
                    >
                      <Text style={styles.settingsLabel}>{spd === 1 ? 'Normal (1x)' : `${spd}x`}</Text>
                      {playbackSpeed === spd && <Ionicons name="checkmark" size={18} color={playerAccent} />}
                    </TouchableOpacity>
                  ))}
                </View>
              )}

              {activeSettingsMenu === 'quality' && (
                <View style={{ gap: 6, paddingBottom: 16 }}>
                  {qualityLevels.map((lvl) => (
                    <TouchableOpacity
                      key={`${lvl.index}-${lvl.height}`}
                      onPress={() => {
                        setCurrentQuality(lvl.index);
                        if (lvl.fileUrl) {
                          postToWebView({ type: 'setSrc', value: lvl.fileUrl });
                        } else {
                          postToWebView({ type: 'setQuality', value: lvl.index });
                        }
                        setActiveSettingsMenu('main');
                      }}
                      style={styles.settingsRow}
                    >
                      <Text style={styles.settingsLabel}>
                        {lvl.height === 'Auto' ? 'Auto' : `${lvl.height}p`}
                      </Text>
                      {currentQuality === lvl.index && (
                        <Ionicons name="checkmark" size={18} color={playerAccent} />
                      )}
                    </TouchableOpacity>
                  ))}
                </View>
              )}

              {activeSettingsMenu === 'subtitles' && (
                <View style={{ gap: 6, paddingBottom: 16 }}>
                  <TouchableOpacity
                    onPress={() => {
                      setSubtitlesEnabled(false);
                      subtitlesEnabledRef.current = false;
                      postToWebView({ type: 'setSubtitle', value: false, label: selectedSubtitleLabel });
                      setActiveSettingsMenu('main');
                    }}
                    style={styles.settingsRow}
                  >
                    <Text style={styles.settingsLabel}>Off</Text>
                    {!subtitlesEnabled && <Ionicons name="checkmark" size={18} color={playerAccent} />}
                  </TouchableOpacity>

                  {availableSubtitles.map((t, i) => {
                    const label = t.label || `Subtitle ${i + 1}`;
                    return (
                      <TouchableOpacity
                        key={`${label}-${i}`}
                        onPress={() => {
                          setSubtitlesEnabled(true);
                          subtitlesEnabledRef.current = true;
                          setSelectedSubtitleLabel(label);
                          selectedSubtitleRef.current = label;
                          postToWebView({ type: 'setSubtitle', value: true, label });
                          setActiveSettingsMenu('main');
                        }}
                        style={styles.settingsRow}
                      >
                        <Text style={styles.settingsLabel}>{label}</Text>
                        {subtitlesEnabled && selectedSubtitleLabel === label && (
                          <Ionicons name="checkmark" size={18} color={playerAccent} />
                        )}
                      </TouchableOpacity>
                    );
                  })}

                  <TouchableOpacity
                    onPress={() => setActiveSettingsMenu('substyle')}
                    style={[styles.settingsRow, { marginTop: 8, backgroundColor: '#262626' }]}
                  >
                    <Text style={styles.settingsLabel}>Customize Subtitle Style</Text>
                    <Ionicons name="chevron-forward" size={17} color="#9ca3af" />
                  </TouchableOpacity>
                </View>
              )}

              {activeSettingsMenu === 'substyle' && (
                <View style={{ paddingTop: 8, paddingBottom: 16 }}>
                  <PlayerSlider
                    label="Font Size"
                    value={subStyle.fontSize}
                    min={2.5}
                    max={8}
                    step={0.5}
                    accentColor={playerAccent}
                    formatValue={(v) => `${v}vw`}
                    onChange={(v) => {
                      const next = { ...subStyle, fontSize: v };
                      setSubStyle(next);
                      subStyleRef.current = next;
                      postToWebView({ type: 'setSubtitleStyle', value: next });
                    }}
                  />
                  <PlayerSlider
                    label="Background Opacity"
                    value={subStyle.bgOpacity}
                    min={0}
                    max={1}
                    step={0.1}
                    accentColor={playerAccent}
                    formatValue={(v) => `${Math.round(v * 100)}%`}
                    onChange={(v) => {
                      const next = { ...subStyle, bgOpacity: v };
                      setSubStyle(next);
                      subStyleRef.current = next;
                      postToWebView({ type: 'setSubtitleStyle', value: next });
                    }}
                  />
                  <PlayerSlider
                    label="Background Blur"
                    value={subStyle.blur}
                    min={0}
                    max={12}
                    step={1}
                    accentColor={playerAccent}
                    formatValue={(v) => `${v}px`}
                    onChange={(v) => {
                      const next = { ...subStyle, blur: v };
                      setSubStyle(next);
                      subStyleRef.current = next;
                      postToWebView({ type: 'setSubtitleStyle', value: next });
                    }}
                  />
                </View>
              )}

              {activeSettingsMenu === 'server' && (
                <View style={{ gap: 6, paddingBottom: 16 }}>
                  {serverButtons.map((srv) => (
                    <TouchableOpacity
                      key={`${srv.name}-${srv.type}`}
                      onPress={() => {
                        handleServerSwitch(srv.name);
                        setPlayerSettingsOpen(false);
                      }}
                      style={styles.settingsRow}
                    >
                      <Text style={styles.settingsLabel}>{srv.name}</Text>
                      {srv.name.toLowerCase() === currentServer.toLowerCase() && (
                        <Ionicons name="checkmark" size={18} color={playerAccent} />
                      )}
                    </TouchableOpacity>
                  ))}
                </View>
              )}

              {activeSettingsMenu === 'more' && (
                <View style={{ paddingTop: 8, paddingBottom: 16 }}>
                  <PlayerSlider
                    label="Audio Boost"
                    value={audioBoost}
                    min={0}
                    max={250}
                    step={10}
                    accentColor={playerAccent}
                    formatValue={(v) => `${v}%`}
                    onChange={(v) => {
                      setAudioBoost(v);
                      updateSettings({ audioBoost: v });
                      postToWebView({ type: 'setAudioBoost', value: v });
                    }}
                  />

                  <View style={styles.settingsRow}>
                    <Text style={styles.settingsLabel}>Autoplay Next Episode</Text>
                    <Switch
                      value={settings.autoplayNext}
                      onValueChange={(v) => updateSettings({ autoplayNext: v })}
                    />
                  </View>

                  <View style={styles.settingsRow}>
                    <Text style={styles.settingsLabel}>Auto Skip Intro/Outro</Text>
                    <Switch
                      value={settings.autoSkipIntroOutro}
                      onValueChange={(v) => updateSettings({ autoSkipIntroOutro: v })}
                    />
                  </View>

                  <View style={styles.settingsRow}>
                    <Text style={styles.settingsLabel}>Ambient Mode Glow</Text>
                    <Switch
                      value={settings.ambientMode}
                      onValueChange={(v) => updateSettings({ ambientMode: v })}
                    />
                  </View>
                </View>
              )}

              {activeSettingsMenu === 'stats' && (
                <View style={{ gap: 10, paddingVertical: 8 }}>
                  <Text style={styles.statLine}>Format: {mediaStats?.format || 'HLS'}</Text>
                  <Text style={styles.statLine}>
                    Resolution: {mediaStats?.height ? `${mediaStats.height}p` : 'Unknown'}
                  </Text>
                  <Text style={styles.statLine}>
                    Bitrate:{' '}
                    {mediaStats?.bitrate
                      ? `${Math.round(mediaStats.bitrate / 1000)} kbps`
                      : 'Adaptive'}
                  </Text>
                  <Text style={styles.statLine}>
                    Duration: {formatClock(mediaStats?.duration || duration)}
                  </Text>
                  <Text style={styles.statLine}>
                    Server: {currentServer || 'Auto'} ({activeAudio.toUpperCase()})
                  </Text>
                </View>
              )}
            </ScrollView>
          </View>
        </View>
      </Modal>

      {/* Kaizoku Native AniList Comments Bottom Sheet */}
      <CommentsSheet
        visible={commentsOpen}
        onClose={() => setCommentsOpen(false)}
        animeId={animeId}
        animeTitle={displayTitle}
        epNum={commentsTab === 'episode' ? currentEpNum : null}
        asModal
      />
    </View>
  );
}

const styles = StyleSheet.create({
  stepBtn: {
    width: 42,
    height: 42,
    borderRadius: kaizoku_RADII.control,
    alignItems: 'center',
    justifyContent: 'center',
  },
  circleIconBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
  },
  reactionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 999,
  },
  centerOverlay: {
    ...StyleSheet.absoluteFillObject,
    alignItems: 'center',
    justifyContent: 'center',
  },
  seekFeedbackPill: {
    position: 'absolute',
    top: '42%',
    backgroundColor: 'rgba(0,0,0,0.72)',
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 999,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  speedPill: {
    position: 'absolute',
    top: 14,
    alignSelf: 'center',
    backgroundColor: 'rgba(0,0,0,0.76)',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  skipPill: {
    position: 'absolute',
    right: 14,
    backgroundColor: 'rgba(18,18,18,0.88)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.22)',
    paddingHorizontal: 13,
    paddingVertical: 8,
    borderRadius: 999,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  playerTopBar: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 8,
    paddingTop: 6,
  },
  playerIconBtn: {
    padding: 8,
  },
  centerTransport: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 32,
  },
  centerSkipBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: 'rgba(0,0,0,0.48)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  centerPlayBtn: {
    width: 58,
    height: 58,
    borderRadius: 29,
    backgroundColor: 'rgba(0,0,0,0.62)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  playerBottomBar: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingBottom: 6,
  },
  timeText: {
    color: '#fff',
    fontSize: 11.5,
    fontWeight: '700',
  },
  miniTopActions: {
    position: 'absolute',
    top: 6,
    right: 6,
    flexDirection: 'row',
    gap: 6,
  },
  miniCircleBtn: {
    width: 26,
    height: 26,
    borderRadius: 13,
    backgroundColor: 'rgba(0,0,0,0.7)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  miniBottomBar: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    paddingHorizontal: 8,
    paddingVertical: 5,
    backgroundColor: 'rgba(0,0,0,0.58)',
  },
  drawerBackdrop: {
    flex: 1,
    justifyContent: 'flex-end',
    backgroundColor: 'rgba(0,0,0,0.6)',
  },
  drawerSheet: {
    height: '80%',
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    borderTopWidth: 1,
  },
  drawerHandleWrap: {
    alignItems: 'center',
    paddingTop: 10,
    paddingBottom: 4,
  },
  drawerHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  drawerChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 999,
  },
  moreBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.55)',
    justifyContent: 'center',
    paddingHorizontal: 28,
  },
  moreCard: {
    borderRadius: kaizoku_RADII.dialog,
    borderWidth: 1,
    paddingVertical: 6,
  },
  moreRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 13,
  },
  settingsDialog: {
    borderRadius: 18,
    borderWidth: 1,
    overflow: 'hidden',
  },
  settingsHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 13,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(255,255,255,0.08)',
  },
  settingsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 10,
    paddingVertical: 13,
    borderRadius: 10,
  },
  settingsLabel: {
    color: '#f4f4f5',
    fontSize: 13.5,
    fontWeight: '600',
  },
  settingsVal: {
    color: '#a1a1aa',
    fontSize: 13,
    fontWeight: '600',
  },
  statLine: {
    color: '#d4d4d8',
    fontSize: 13,
    fontWeight: '500',
  },
});
