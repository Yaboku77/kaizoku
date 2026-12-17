import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated as RNAnimated,
  AppState,
  BackHandler,
  DeviceEventEmitter,
  Dimensions,
  Easing as RNEasing,
  Image,
  NativeModules,
  PanResponder,
  Platform,
  Pressable,
  ScrollView,
  StatusBar,
  StyleSheet,
  Switch,
  Text,
  TouchableOpacity,
  View,
  useWindowDimensions,
} from 'react-native';
import { WebView } from 'react-native-webview';
import { BlurView } from 'expo-blur';
import { LinearGradient } from 'expo-linear-gradient';
import * as ScreenOrientation from 'expo-screen-orientation';
import * as NavigationBar from 'expo-navigation-bar';
import Animated, {
  Easing,
  interpolate,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import {
  buildLocalProxyUrl,
  getKaizokuWatchData,
  getLocalProxyOrigin,
  prefetchKaizokuEpisode,
} from '../api/kaizokuApi';
import { saveHistoryToCloud, updateProgressInCloud } from '../api/firestore';
import type { VideoSource, WatchData } from '../api/scrapers/watch.scraper';
import { useAuth } from '../context/AuthContext';
import { usekaizokuBridge } from '../context/kaizokuBridgeContext';
import { saveToHistory, updateProgress } from '../data/constants';
import { kaizoku_RADII } from '../theme/kaizokuTheme';

let enterNativePip: ((opts?: { width?: number; height?: number }) => void) | null = null;
let setNativePipParams:
  | ((opts: { autoEnterEnabled?: boolean; width?: number; height?: number }) => void)
  | null = null;
let queryNativeIsInPip: (() => boolean) | null = null;
let useIsInPip: () => { isInPipMode: boolean } = () => ({ isInPipMode: false });
try {
  const ExpoPip = require('expo-pip');
  if (ExpoPip?.enterPipMode) enterNativePip = ExpoPip.enterPipMode;
  if (ExpoPip?.setPictureInPictureParams) setNativePipParams = ExpoPip.setPictureInPictureParams;
  if (ExpoPip?.isInPipMode) queryNativeIsInPip = ExpoPip.isInPipMode;
  if (ExpoPip?.useIsInPip) useIsInPip = ExpoPip.useIsInPip;
} catch {
  // PiP module unavailable in non-native host
}

const safePip = (opts?: { width?: number; height?: number }) => {
  try {
    enterNativePip?.(opts);
  } catch {
    // Ignore
  }
};

const safeSetPipParams = (opts: {
  autoEnterEnabled?: boolean;
  width?: number;
  height?: number;
}) => {
  try {
    setNativePipParams?.(opts);
  } catch {
    // Ignore
  }
};

const { PipActions } = NativeModules as {
  PipActions?: {
    updatePipActions: (isPlaying: boolean) => void;
    setPipState?: (isPlaying: boolean, canAutoEnter: boolean) => void;
    enterPipMode: (isPlaying: boolean) => void;
    disableAutoPip: () => void;
    setImmersiveMode: (enabled: boolean) => void;
  };
};

const PREFERRED_SERVER_PATTERNS = [
  'kaizoku 1',
  'kaizoku 2',
  'kaizoku 3',
  'megaplay',
  'strm.cx',
];

function normalizeServerAlias(name?: string | null): string {
  const lower = (name || '').toLowerCase().trim();
  if (!lower) return '';
  if (lower === 'megaplay' || lower === 'hd-2' || lower === 'vidstream' || lower === 'kiwi stream') {
    return 'Kaizoku 1';
  }
  if (lower === 'strm.cx (embed)' || lower === 'strm.cx') return 'Kaizoku 2';
  if (lower === 'kaizoku 3' || lower === 'kaizoku3' || lower === 'netanime') return 'Kaizoku 3';
  if (lower === 'hard sub' || lower === 'hardsub' || lower === 'hsub') return 'Hard Sub';
  return (name || '').trim();
}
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

function getTitleForLang(anime: any, lang: string): string {
  if (!anime?.title) return 'Episode';
  if (lang === 'romaji') return anime.title.romaji || anime.title.english || 'Anime';
  if (lang === 'native') return anime.title.native || anime.title.romaji || 'Anime';
  return anime.title.english || anime.title.romaji || 'Anime';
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

function PlayerSlider({
  label,
  value,
  min,
  max,
  step = 1,
  accentColor,
  formatValue,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  accentColor: string;
  formatValue?: (v: number) => string;
  onChange: (v: number) => void;
}) {
  const barWidthRef = useRef(1);
  const startValRef = useRef(value);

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
        onChange(snap(startValRef.current + (g.dx / w) * (max - min)));
      },
    })
  ).current;

  const pct = Math.max(0, Math.min(100, ((value - min) / Math.max(0.001, max - min)) * 100));

  return (
    <View style={{ marginBottom: 16 }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginBottom: 8 }}>
        <Text style={{ color: '#f4f4f5', fontSize: 13, fontWeight: '600' }}>{label}</Text>
        <Text style={{ color: '#a1a1aa', fontSize: 12.5 }}>
          {formatValue ? formatValue(value) : value}
        </Text>
      </View>
      <View
        style={{ height: 26, justifyContent: 'center' }}
        onLayout={(e) => {
          barWidthRef.current = Math.max(1, e.nativeEvent.layout.width);
        }}
        {...pan.panHandlers}
      >
        <View style={{ height: 4, borderRadius: 2, backgroundColor: 'rgba(255,255,255,0.2)' }}>
          <View style={{ height: 4, width: `${pct}%`, borderRadius: 2, backgroundColor: accentColor }} />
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

function FrostedBackdrop({
  intensity = 34,
  tintOpacity = 0.46,
  blur = false,
}: {
  intensity?: number;
  tintOpacity?: number;
  blur?: boolean;
}) {
  if (!blur) {
    // Hardware-lightweight translucent smoked glass for live video controls & overlays
    const fastAlpha = Math.min(0.92, +(tintOpacity + 0.14).toFixed(2));
    return (
      <View
        pointerEvents="none"
        style={[
          StyleSheet.absoluteFill,
          { backgroundColor: `rgba(12, 12, 16, ${fastAlpha})` },
        ]}
      />
    );
  }
  return (
    <>
      <BlurView
        tint="dark"
        intensity={intensity}
        experimentalBlurMethod="dimezisBlurView"
        style={StyleSheet.absoluteFill}
      />
      <View
        pointerEvents="none"
        style={[
          StyleSheet.absoluteFill,
          { backgroundColor: `rgba(12, 12, 16, ${tintOpacity})` },
        ]}
      />
    </>
  );
}

function AnimeLogoLoader({
  backdropUri,
  logoUri,
  title,
  accentColor,
  showBackdrop,
}: {
  backdropUri?: string | null;
  logoUri?: string | null;
  title: string;
  accentColor: string;
  showBackdrop: boolean;
}) {
  const sweep = useRef(new RNAnimated.Value(0)).current;
  const [logoFailed, setLogoFailed] = useState(false);
  const [boxWidth, setBoxWidth] = useState(220);

  useEffect(() => {
    setLogoFailed(false);
  }, [logoUri]);

  useEffect(() => {
    sweep.setValue(0);
    const anim = RNAnimated.loop(
      RNAnimated.timing(sweep, {
        toValue: 1,
        duration: 500,
        easing: RNEasing.inOut(RNEasing.ease),
        useNativeDriver: true,
      })
    );
    anim.start();
    return () => anim.stop();
  }, [sweep, boxWidth]);

  const bandWidth = 88;
  const bandTranslateX = sweep.interpolate({
    inputRange: [0, 1],
    outputRange: [-bandWidth, boxWidth],
  });
  const innerCounterX = sweep.interpolate({
    inputRange: [0, 1],
    outputRange: [bandWidth, -boxWidth],
  });

  const validLogo =
    Boolean(logoUri) && !logoFailed && !/\.svg(\?|$)/i.test(String(logoUri));

  const titleTextStyle = {
    color: '#fff',
    fontSize: 17,
    fontWeight: '800' as const,
    textAlign: 'center' as const,
    letterSpacing: 0.3,
    textShadowColor: 'rgba(0,0,0,0.9)',
    textShadowOffset: { width: 0, height: 2 },
    textShadowRadius: 10,
  };

  return (
    <View
      pointerEvents="none"
      style={[
        styles.centerBox,
        { backgroundColor: showBackdrop ? 'rgba(10,10,12,0.88)' : 'rgba(0,0,0,0.32)' },
      ]}
    >
      {showBackdrop && Boolean(backdropUri) && (
        <Image
          source={{ uri: backdropUri! }}
          style={[StyleSheet.absoluteFillObject, { opacity: 0.48 }]}
          resizeMode="cover"
        />
      )}
      {showBackdrop && (
        <LinearGradient
          colors={['rgba(0,0,0,0.35)', 'rgba(0,0,0,0.2)', 'rgba(0,0,0,0.58)']}
          style={StyleSheet.absoluteFillObject}
        />
      )}
      <View
        style={{
          width: '66%',
          maxWidth: 230,
          alignItems: 'center',
          justifyContent: 'center',
          gap: 8,
        }}
      >
        <View
          onLayout={(e) => {
            const w = Math.round(e.nativeEvent.layout.width);
            if (w > 0 && w !== boxWidth) setBoxWidth(w);
          }}
          style={{
            width: '100%',
            height: validLogo ? 86 : undefined,
            minHeight: validLogo ? 86 : 44,
            justifyContent: 'center',
            alignItems: 'center',
            overflow: 'hidden',
          }}
        >
          {/* Base static logo/title (same fixed size & still) */}
          {validLogo ? (
            <Image
              source={{ uri: logoUri! }}
              style={{ width: boxWidth, height: 86, opacity: 0.45 }}
              resizeMode="contain"
              onError={() => setLogoFailed(true)}
            />
          ) : (
            <Text numberOfLines={2} style={[titleTextStyle, { opacity: 0.45 }]}>
              {title}
            </Text>
          )}

          {/* Moving 0.5s left-to-right shimmer highlight clipped to logo contours */}
          <RNAnimated.View
            style={{
              position: 'absolute',
              top: 0,
              bottom: 0,
              left: 0,
              width: bandWidth,
              overflow: 'hidden',
              transform: [{ translateX: bandTranslateX }],
            }}
          >
            <RNAnimated.View
              style={{
                width: boxWidth,
                height: '100%',
                justifyContent: 'center',
                alignItems: 'center',
                transform: [{ translateX: innerCounterX }],
              }}
            >
              {validLogo ? (
                <>
                  <Image
                    source={{ uri: logoUri! }}
                    style={{ width: boxWidth, height: 86 }}
                    resizeMode="contain"
                  />
                  <Image
                    source={{ uri: logoUri! }}
                    style={{
                      position: 'absolute',
                      width: boxWidth,
                      height: 86,
                      tintColor: '#ffffff',
                      opacity: 0.28,
                    }}
                    resizeMode="contain"
                  />
                </>
              ) : (
                <Text numberOfLines={2} style={titleTextStyle}>
                  {title}
                </Text>
              )}
            </RNAnimated.View>
          </RNAnimated.View>
        </View>

        {!validLogo && <ActivityIndicator size="small" color={accentColor} />}
      </View>
    </View>
  );
}

export function YouTubePlayerOverlay() {
  const insets = useSafeAreaInsets();
  const { width: winWidth, height: winHeight } = useWindowDimensions();
  const [overlaySize, setOverlaySize] = useState<{ width: number; height: number } | null>(null);
  const [screenSize, setScreenSize] = useState(() => Dimensions.get('screen'));
  const { isInPipMode: expoIsInPip } = useIsInPip();
  const [nativeIsInPip, setNativeIsInPip] = useState(false);
  const isInPip = expoIsInPip || nativeIsInPip;
  const safeTop = Math.max(
    insets.top || 0,
    Platform.OS === 'android' ? StatusBar.currentHeight || 0 : 0
  );
  const { user } = useAuth() as {
    user: {
      uid?: string;
      email?: string | null;
      displayName?: string | null;
      photoURL?: string | null;
    } | null;
  };

  useEffect(() => {
    const sub = Dimensions.addEventListener('change', ({ screen }) => {
      if (screen) setScreenSize(screen);
    });
    return () => sub?.remove?.();
  }, []);

  const {
    emitToWeb,
    settings,
    updateNativeSettings,
    palette,
    layoutSlot,
    layoutTopSV,
    scrollYSV,
    routeState,
    session,
    minimizePlayer,
    maximizePlayer,
    closePlayer,
    updateSessionEpisode,
    updateSessionAudio,
    requestedServer,
    anilistUser,
    setIsInPip: setBridgeIsInPip,
    toggleAccountMenu,
    closeAccountMenu,
  } = usekaizokuBridge();

  useEffect(() => {
    setBridgeIsInPip(isInPip);
  }, [isInPip, setBridgeIsInPip]);

  const { isActive, isMinimized, anime, episodeNumber, totalEpisodes, audio } = session;
  const animeId = anime?.id || 0;
  const displayTitle = getTitleForLang(anime, settings.titleLanguage);
  const romajiTitle = anime?.title?.romaji || anime?.title?.english || '';
  const nativeTitle = anime?.title?.native || '';
  const coverImage = anime?.coverImage?.extraLarge || anime?.coverImage?.large || '';

  const playerAccent = useMemo(() => {
    if (layoutSlot.accentColor) return layoutSlot.accentColor;
    if (settings.playerColorMode === 'custom' && settings.customPlayerColor) {
      return settings.customPlayerColor;
    }
    if (settings.playerColorMode === 'anime' && anime?.coverImage?.color) {
      return anime.coverImage.color;
    }
    return '#ff0033'; // Fallback crisp highlight if no custom accent
  }, [
    layoutSlot.accentColor,
    settings.playerColorMode,
    settings.customPlayerColor,
    anime?.coverImage?.color,
  ]);

  const effectiveAccent =
    playerAccent === '#ffffff' || playerAccent === '#f5f5f5' ? '#f5f5f5' : playerAccent;

  // Player stream state
  const [streamData, setStreamData] = useState<WatchData | null>(null);
  const [streamUrl, setStreamUrl] = useState<{ uri?: string; html?: string; baseUrl?: string } | null>(null);
  const [streamWebViewKey, setStreamWebViewKey] = useState(0);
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

  const [availableSubtitles, setAvailableSubtitles] = useState<
    Array<{ label?: string; file?: string; url?: string }>
  >([]);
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
  const [isLockHintVisible, setIsLockHintVisible] = useState(false);
  const [isControlsVisible, setIsControlsVisible] = useState(true);
  const [isHoldingSpeed, setIsHoldingSpeed] = useState(false);
  const [seekOverlay, setSeekOverlay] = useState<{ side: 'left' | 'right'; sec: number } | null>(
    null
  );
  const [playerSettingsOpen, setPlayerSettingsOpen] = useState(false);
  const [activeSettingsMenu, setActiveSettingsMenu] = useState<
    'main' | 'speed' | 'quality' | 'subtitles' | 'substyle' | 'server' | 'more' | 'stats'
  >('main');
  const [headerAvatarFailed, setHeaderAvatarFailed] = useState(false);

  // Reanimated YouTube UI Animations
  const controlsAlpha = useSharedValue(1);
  const lockHintAlpha = useSharedValue(0);
  const dragDownY = useSharedValue(0);
  const overlayWidthSV = useSharedValue(winWidth);
  const overlayHeightSV = useSharedValue(winHeight);
  const miniDismissX = useSharedValue(0);
  const initMiniW = Math.min(220, Math.max(180, winWidth - 32));
  const initMiniH = Math.round((initMiniW * 9) / 16);
  const miniPosX = useSharedValue(Math.max(16, winWidth - initMiniW - 16));
  const miniPosY = useSharedValue(
    Math.max(safeTop + 16, winHeight - initMiniH - Math.max(insets.bottom + 64, 80))
  );
  const miniPosInitializedRef = useRef(false);
  const miniDragStartRef = useRef({ x: 16, y: 120 });
  const scrubActiveScale = useSharedValue(0);

  useEffect(() => {
    if (!isInPip) {
      overlayWidthSV.value = winWidth;
      overlayHeightSV.value = winHeight;
    } else if (overlaySize) {
      overlayWidthSV.value = overlaySize.width;
      overlayHeightSV.value = overlaySize.height;
    }
  }, [winWidth, winHeight, isInPip, overlaySize, overlayWidthSV, overlayHeightSV]);

  // Never keep video loading veil stuck if an embed/player misses loadedmetadata
  useEffect(() => {
    if (!streamUrl || !isVideoLoading) return;
    const t = setTimeout(() => setIsVideoLoading(false), 4500);
    return () => clearTimeout(t);
  }, [streamUrl, isVideoLoading]);

  // Refs for fresh closures
  const webviewRef = useRef<WebView | null>(null);
  const progressRef = useRef<{ time: number; duration: number; _lastSave?: number }>({
    time: 0,
    duration: 0,
  });
  const isPlayingRef = useRef(false);
  isPlayingRef.current = isPlaying;
  const isMinimizedRef = useRef(false);
  isMinimizedRef.current = isMinimized;
  const isBufferingRef = useRef(false);
  isBufferingRef.current = isBuffering;
  const isStreamLoadingRef = useRef(true);
  isStreamLoadingRef.current = isStreamLoading;
  const isFullscreenRef = useRef(false);
  isFullscreenRef.current = isFullscreen;
  const isLockedRef = useRef(false);
  isLockedRef.current = isLocked;
  const isLockHintVisibleRef = useRef(false);
  const isControlsVisibleRef = useRef(true);
  isControlsVisibleRef.current = isControlsVisible;
  const isScrubbingRef = useRef(false);
  isScrubbingRef.current = isScrubbing;
  const durationRef = useRef(0);
  durationRef.current = duration;
  const scrubBarWidthRef = useRef(1);
  scrubBarWidthRef.current = scrubBarWidth;
  const currentPlayerWidthRef = useRef(winWidth);
  const streamUrlRef = useRef(streamUrl);
  streamUrlRef.current = streamUrl;

  const animeRef = useRef(anime);
  animeRef.current = anime;
  const animeIdRef = useRef(animeId);
  animeIdRef.current = animeId;
  const epNumRef = useRef(episodeNumber);
  epNumRef.current = episodeNumber;
  const totalEpsRef = useRef(totalEpisodes);
  totalEpsRef.current = totalEpisodes;
  const audioRef = useRef(audio);
  audioRef.current = audio;
  const currentServerRef = useRef(currentServer);
  currentServerRef.current = currentServer;
  const preferredServerRef = useRef(session.preferredServer || settings.preferredProvider);
  preferredServerRef.current = session.preferredServer || settings.preferredProvider;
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

  const chosenAllSourcesRef = useRef<Array<{ file: string; label?: string }>>([]);
  const chosenTracksRef = useRef<Array<{ file?: string; url?: string; label?: string; kind?: string }>>([]);
  const refererBaseRef = useRef('https://megaplay.buzz/');
  const localProxyOriginRef = useRef('');
  const streamRequestIdRef = useRef(0);
  const lastSkippedTargetRef = useRef(0);
  const lastSeekTimeRef = useRef(0);
  const hasEndedRef = useRef(false);
  const autoPlayNextRef = useRef(false);
  const usedPrefetchRef = useRef(false);
  const prefetchFallbackRetriedRef = useRef(false);
  const freshFallbackRetriedRef = useRef(false);
  const failoverInFlightRef = useRef(false);
  const failedServersRef = useRef<Set<string>>(new Set());
  const streamDataRef = useRef<WatchData | null>(null);
  streamDataRef.current = streamData;

  const prefetchedRef = useRef<{
    animeId: number;
    epNum: number;
    wantType: 'sub' | 'dub';
    desiredServer: string;
    preparedAt: number;
    payload: ResolvedStreamPayload;
  } | null>(null);
  const prefetchInFlightRef = useRef<{
    key: string;
    promise: Promise<ResolvedStreamPayload | null>;
  } | null>(null);
  const prefetchAttemptedKeyRef = useRef('');
  const prefetchSeqRef = useRef(0);

  const controlsHideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lockHintTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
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

  // Push live stream state back to kaizoku Web WatchPage
  const serversList = useMemo(() => {
    const map = new Map<string, string>();
    const srvs = streamData?.servers || [];
    for (const s of srvs) {
      if (s.type === audio || srvs.every((x) => x.type !== audio)) {
        const name = normalizeServerAlias(s.name) || s.name;
        const key = name.toLowerCase();
        if (key && (audio === 'sub' || key !== 'hard sub') && !map.has(key)) {
          map.set(key, name);
        }
      }
    }
    const srcs = streamData?.sources || [];
    for (const s of srcs) {
      if (s.type === audio || srcs.every((x) => x.type !== audio)) {
        const name = normalizeServerAlias(s.server) || s.server;
        const key = name.toLowerCase();
        if (key && (audio === 'sub' || key !== 'hard sub') && !map.has(key)) {
          map.set(key, name);
        }
      }
    }
    return Array.from(map.values());
  }, [streamData, audio]);

  useEffect(() => {
    if (!isActive || !animeId) return;
    emitToWeb('PLAYER_STREAM_STATE', {
      animeId,
      episode: episodeNumber,
      audio,
      servers: serversList,
      currentServer,
      isLoading: isStreamLoading,
      isPlaying,
      isMinimized,
      qualityHeight: mediaStats?.height || 0,
      error: streamError,
    });
  }, [
    isActive,
    animeId,
    episodeNumber,
    audio,
    serversList,
    currentServer,
    isStreamLoading,
    isPlaying,
    isMinimized,
    mediaStats?.height,
    streamError,
    emitToWeb,
  ]);

  // Floating 16:9 corner miniplayer never needs full-width bottom tab padding
  useEffect(() => {
    emitToWeb('SAFE_AREA', { miniplayerInset: 0 });
  }, [isActive, isMinimized, emitToWeb]);

  // Minimize cleanly when user navigates off /watch while miniplayer enabled
  useEffect(() => {
    if (!isActive) return;
    if (!routeState.isWatch && !layoutSlot.visible && !isMinimized && !isFullscreen && !isInPip) {
      if (settings.miniplayer !== false) {
        minimizePlayer();
      } else {
        closePlayer();
      }
    }
  }, [
    isActive,
    routeState.isWatch,
    layoutSlot.visible,
    isMinimized,
    isFullscreen,
    isInPip,
    settings.miniplayer,
    minimizePlayer,
    closePlayer,
  ]);

  // Save playback progress locally + cloud + sync back to kaizoku WebView
  const saveCurrentProgress = useCallback(
    (explicitTime?: number, explicitDur?: number) => {
      const a = animeRef.current;
      if (!a || !animeIdRef.current) return;
      const t = explicitTime ?? progressRef.current.time ?? 0;
      const d = explicitDur ?? progressRef.current.duration ?? durationRef.current ?? 0;
      const ep = epNumRef.current;
      const epTitle = session.episodeTitle || `Episode ${ep}`;
      const epImg = session.episodeImage || coverImage;

      emitToWeb('PLAYER_PROGRESS', {
        anime: a,
        episode: ep,
        watchedSeconds: t,
        durationSeconds: d,
        audio: audioRef.current,
      });

      saveToHistory({
        animeId: a.id,
        animeTitle: displayTitle,
        coverImage,
        bannerImage: a.bannerImage || coverImage,
        episodeIndex: ep - 1,
        episodeTitle: epTitle,
        totalEpisodes: totalEpsRef.current,
        episodeImage: epImg,
      }).catch(() => { });

      updateProgress({
        animeId: a.id,
        episodeIndex: ep - 1,
        progress: t,
        duration: d,
      }).catch(() => { });

      if (userUidRef.current) {
        saveHistoryToCloud(userUidRef.current, {
          animeId: a.id,
          animeTitle: displayTitle,
          coverImage,
          episodeIndex: ep - 1,
          episodeTitle: epTitle,
          totalEpisodes: totalEpsRef.current,
          progress: t,
          duration: d,
        }).catch(() => { });
        updateProgressInCloud(userUidRef.current, a.id, ep - 1, t, d).catch(() => { });
      }
    },
    [displayTitle, coverImage, session.episodeTitle, session.episodeImage, emitToWeb]
  );

  // Smooth controls animation
  const hideControls = useCallback(() => {
    if (controlsHideTimerRef.current) clearTimeout(controlsHideTimerRef.current);
    setIsControlsVisible(false);
    isControlsVisibleRef.current = false;
    controlsAlpha.value = withTiming(0, { duration: 180, easing: Easing.out(Easing.quad) });
  }, [controlsAlpha]);

  const showControls = useCallback(() => {
    if (controlsHideTimerRef.current) clearTimeout(controlsHideTimerRef.current);
    const liveT = progressRef.current.time || 0;
    setCurrentTime((prev) => (Math.abs(prev - liveT) >= 0.4 ? liveT : prev));
    setIsControlsVisible(true);
    isControlsVisibleRef.current = true;
    controlsAlpha.value = withTiming(1, { duration: 160, easing: Easing.out(Easing.quad) });
    controlsHideTimerRef.current = setTimeout(() => {
      if (isPlayingRef.current && !isScrubbingRef.current) {
        setIsControlsVisible(false);
        isControlsVisibleRef.current = false;
        controlsAlpha.value = withTiming(0, { duration: 220 });
      }
    }, 3200);
  }, [controlsAlpha]);

  const hideLockHint = useCallback(() => {
    if (lockHintTimerRef.current) {
      clearTimeout(lockHintTimerRef.current);
      lockHintTimerRef.current = null;
    }
    isLockHintVisibleRef.current = false;
    setIsLockHintVisible(false);
    lockHintAlpha.value = withTiming(0, { duration: 180, easing: Easing.out(Easing.quad) });
  }, [lockHintAlpha]);

  const showLockHint = useCallback(() => {
    if (lockHintTimerRef.current) clearTimeout(lockHintTimerRef.current);
    isLockHintVisibleRef.current = true;
    setIsLockHintVisible(true);
    lockHintAlpha.value = withTiming(1, { duration: 160, easing: Easing.out(Easing.quad) });
    lockHintTimerRef.current = setTimeout(() => {
      isLockHintVisibleRef.current = false;
      setIsLockHintVisible(false);
      lockHintAlpha.value = withTiming(0, { duration: 220, easing: Easing.out(Easing.quad) });
    }, 2500);
  }, [lockHintAlpha]);

  const lockPlayer = useCallback(() => {
    if (controlsHideTimerRef.current) clearTimeout(controlsHideTimerRef.current);
    isLockedRef.current = true;
    setIsLocked(true);
    showLockHint();
  }, [showLockHint]);

  const unlockPlayer = useCallback(() => {
    hideLockHint();
    isLockedRef.current = false;
    setIsLocked(false);
    showControls();
  }, [hideLockHint, showControls]);

  useEffect(() => {
    return () => {
      if (lockHintTimerRef.current) clearTimeout(lockHintTimerRef.current);
      if (controlsHideTimerRef.current) clearTimeout(controlsHideTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (!isActive || isMinimized) {
      hideLockHint();
      isLockedRef.current = false;
      setIsLocked(false);
    }
  }, [isActive, isMinimized, hideLockHint]);

  const postToWebView = useCallback((payload: Record<string, unknown>) => {
    webviewRef.current?.postMessage(JSON.stringify(payload));
  }, []);

  useEffect(() => {
    postToWebView({ type: 'setPip', value: isInPip, playing: isPlayingRef.current });
  }, [isInPip, postToWebView]);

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

  // Android PiP hooks (RemoteActions + Native onPipModeChanged + Android 12+ auto-enter)
  const wasInPipRef = useRef(false);
  useEffect(() => {
    if (Platform.OS !== 'android') return;
    const subPip = DeviceEventEmitter.addListener('onPipModeChanged', (val) => {
      const nextPip = val === true || val === 'true';
      setNativeIsInPip(nextPip);
      if (wasInPipRef.current && !nextPip) {
        setTimeout(() => {
          if (AppState.currentState !== 'active' && isPlayingRef.current) {
            postToWebView({ type: 'pause' });
            setIsPlaying(false);
            isPlayingRef.current = false;
            saveCurrentProgress();
          }
        }, 400);
      }
      wasInPipRef.current = nextPip;
    });
    return () => subPip.remove();
  }, [postToWebView, saveCurrentProgress]);

  useEffect(() => {
    if (Platform.OS !== 'android') return;
    const canAutoPip = Boolean(
      isActive &&
      streamUrl &&
      !isStreamLoading &&
      (isPlaying || isMinimized) &&
      settings.miniplayer !== false
    );
    try {
      if (PipActions?.setPipState) {
        PipActions.setPipState(isPlaying, canAutoPip);
      } else {
        PipActions?.updatePipActions(isPlaying);
        safeSetPipParams({ autoEnterEnabled: canAutoPip, width: 16, height: 9 });
      }
    } catch {
      // Ignore
    }
  }, [isActive, isPlaying, isStreamLoading, streamUrl, isMinimized, settings.miniplayer]);

  useEffect(() => {
    return () => {
      if (Platform.OS === 'android') {
        try {
          PipActions?.disableAutoPip();
          if (!PipActions?.setPipState) {
            safeSetPipParams({ autoEnterEnabled: false });
          }
        } catch {
          // Ignore
        }
      }
    };
  }, []);

  useEffect(() => {
    const seekSub = DeviceEventEmitter.addListener('KAIZOKU_PLAYER_SEEK', (seconds: number) => {
      if (!webviewRef.current || !Number.isFinite(seconds) || seconds < 0) return;
      lastSeekTimeRef.current = Date.now();
      setCurrentTime(seconds);
      postToWebView({ type: 'seek', value: seconds });
    });
    return () => seekSub.remove();
  }, [postToWebView]);

  useEffect(() => {
    if (Platform.OS !== 'android' || !PipActions) return;
    const sub = DeviceEventEmitter.addListener('onPipAction', (action: string) => {
      if (!webviewRef.current) return;
      if (action === 'play') {
        postToWebView({ type: 'play' });
        setIsPlaying(true);
        isPlayingRef.current = true;
      } else if (action === 'pause') {
        postToWebView({ type: 'pause' });
        setIsPlaying(false);
        isPlayingRef.current = false;
        saveCurrentProgress();
      } else if (action === 'prev') postToWebView({ type: 'seekBy', value: -10 });
      else if (action === 'next') postToWebView({ type: 'seekBy', value: 10 });
    });
    return () => sub.remove();
  }, [postToWebView, saveCurrentProgress]);

  useEffect(() => {
    const sub = AppState.addEventListener('change', (nextAppState) => {
      if (nextAppState === 'active' && Platform.OS === 'android') {
        try {
          setNativeIsInPip(Boolean(queryNativeIsInPip?.()));
        } catch {
          setNativeIsInPip(false);
        }
      }
      if (nextAppState === 'background' || nextAppState === 'inactive') {
        saveCurrentProgress();
      }
      if (
        nextAppState === 'background' &&
        isActive &&
        !isInPip &&
        !queryNativeIsInPip?.() &&
        settings.miniplayer !== false &&
        (isPlayingRef.current || isMinimizedRef.current) &&
        !isStreamLoadingRef.current &&
        streamUrlRef.current &&
        Platform.OS === 'android'
      ) {
        try {
          if (PipActions?.enterPipMode) {
            PipActions.enterPipMode(isPlayingRef.current);
          } else {
            safePip({ width: 16, height: 9 });
          }
        } catch {
          safePip({ width: 16, height: 9 });
        }
      }
    });
    return () => sub.remove();
  }, [isActive, isInPip, settings.miniplayer, saveCurrentProgress]);

  const toggleFullscreenState = useCallback(
    async (force?: boolean) => {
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
                // Ignore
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
                // Ignore
              }
            }
            await ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.PORTRAIT_UP);
          }
        } catch {
          // Ignore
        }
      }
    },
    [showControls]
  );

  useEffect(() => {
    if (!isActive && isFullscreenRef.current) {
      void toggleFullscreenState(false);
    }
  }, [isActive, toggleFullscreenState]);

  // Hardware back priority: settings sheet -> fullscreen -> minimize on Watch
  useEffect(() => {
    if (!isActive || isInPip) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (playerSettingsOpen) {
        setPlayerSettingsOpen(false);
        return true;
      }
      if (isFullscreenRef.current) {
        void toggleFullscreenState(false);
        return true;
      }
      if (!isMinimized && routeState.isWatch) {
        saveCurrentProgress();
        if (settings.miniplayer !== false) {
          minimizePlayer();
          emitToWeb('NAV_BACK_REQUEST');
        } else {
          closePlayer();
          emitToWeb('NAV_BACK_REQUEST');
        }
        return true;
      }
      return false;
    });
    return () => sub.remove();
  }, [
    isActive,
    isInPip,
    isMinimized,
    routeState.isWatch,
    playerSettingsOpen,
    settings.miniplayer,
    toggleFullscreenState,
    saveCurrentProgress,
    minimizePlayer,
    closePlayer,
    emitToWeb,
  ]);

  // ── HTML5 + hls.js Player HTML Builder ─────────────────────────────────────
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
            s.label?.toLowerCase().includes('english') || s.label?.toLowerCase().includes('eng')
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
          const trackSrc = (t.file || t.url || '').replace(/"/g, '&quot;');
          let isDefault = t.label === activeSub;
          if (!subtitleTracks.some((x) => x.label === activeSub) && i === 0) isDefault = true;
          const safeLabel = (t.label || 'Sub').replace(/"/g, '&quot;');
          return `<track kind="subtitles" src="${trackSrc}" label="${safeLabel}" srclang="en" ${isDefault && initialSubtitles ? 'default' : ''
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
#vid{position:fixed;inset:0;width:100%;height:100%;object-fit:contain;background:#000;}
#vid::-webkit-media-text-track-container{transform:translateY(-18px);}
body.in-pip #vid::-webkit-media-text-track-container{transform:translateY(-6px);}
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
  if(t==='timeUpdate'){var n=Date.now();if(_rnt[t]&&n-_rnt[t]<850)return;_rnt[t]=n;}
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
      title: ${JSON.stringify(session.episodeTitle || `Episode ${episodeNumber}`)},
      artist: ${JSON.stringify(displayTitle || 'Kaizoku')},
      artwork: [{ src: ${JSON.stringify(coverImage || '')}, sizes: '512x512', type: 'image/jpeg' }]
    });
    navigator.mediaSession.setActionHandler('play', function() { vid.play().catch(function(){}); });
    navigator.mediaSession.setActionHandler('pause', function() { vid.pause(); });
    navigator.mediaSession.setActionHandler('seekto', function(d) { if (d.seekTime !== undefined) vid.currentTime = d.seekTime; });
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
    var netErrCount = 0;
    hls.loadSource(url);
    hls.attachMedia(vid);
    hls.on(Hls.Events.MANIFEST_PARSED,function(){
      netErrCount = 0;
      if(spd!==1)vid.playbackRate=spd;
      if(startTime>0 && (!vid.duration || startTime < vid.duration - 3)){vid.currentTime=startTime;startTime=0;}
      else if(startTime>0){startTime=0;}
      var levels=getLevels();
      rn('qualities',{levels:levels,count:levels.length});
      if(autoPlay) vid.play().catch(function(){});
    });
    hls.on(Hls.Events.LEVEL_LOADED,function(){
      netErrCount = 0;
      var levels=getLevels();
      if(levels.length>0) rn('qualities',{levels:levels,count:levels.length});
    });
    hls.on(Hls.Events.ERROR,function(e,d){
      if(d.fatal){
        var httpCode = (d && d.response && d.response.code) ? Number(d.response.code) : 0;
        if (httpCode === 503 || httpCode === 502 || httpCode === 504 || httpCode === 403 || httpCode >= 500) {
          netErrCount++;
          if (netErrCount >= 2) {
            hls.destroy();
            rn('error', { statusCode: httpCode, kind: 'http' });
            return;
          }
          hls.startLoad();
        } else if (d.type === Hls.ErrorTypes.NETWORK_ERROR) {
          netErrCount++;
          if (netErrCount >= 3) {
            hls.destroy();
            rn('error', { statusCode: httpCode, kind: 'network' });
            return;
          }
          hls.startLoad();
        }
        else if (d.type === Hls.ErrorTypes.MEDIA_ERROR) hls.recoverMediaError();
        else { hls.destroy(); rn('error', { statusCode: httpCode, kind: 'fatal' }); }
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
    if(m.type==='setPip'){document.body.classList.toggle('in-pip',!!m.value);window.dispatchEvent(new Event('resize'));if(m.value&&m.playing&&vid.paused){try{vid.play();}catch(_e){}}}
    if(m.type==='setSubtitleStyle'){var el=document.getElementById('subStyle');if(el)el.innerHTML='*{margin:0;padding:0;box-sizing:border-box;-webkit-tap-highlight-color:transparent;}html,body{width:100%;height:100%;background:#000;overflow:hidden;}#vid{position:fixed;inset:0;width:100%;height:100%;object-fit:contain;background:#000;}#vid::-webkit-media-text-track-container{transform:translateY(-18px);}body.in-pip #vid::-webkit-media-text-track-container{transform:translateY(-6px);}::cue{font-family:sans-serif;font-weight:800;color:#ffffff;background:rgba(0,0,0,'+m.value.bgOpacity+');backdrop-filter:blur('+m.value.blur+'px);text-shadow:0 2px 8px rgba(0,0,0,0.95),0 0 24px rgba(0,0,0,0.8),-1px -1px 0 rgba(0,0,0,0.6),1px -1px 0 rgba(0,0,0,0.6),-1px 1px 0 rgba(0,0,0,0.6),1px 1px 0 rgba(0,0,0,0.6);letter-spacing:0.02em;line-height:1.5;} @media (orientation: landscape) { ::cue { font-size: calc('+m.value.fontSize+'vw * 0.55) !important; } } @media (orientation: portrait) { ::cue { font-size: '+m.value.fontSize+'vw !important; } }';}
    if(m.type==='setSubtitle'){for(var i=0;i<vid.textTracks.length;i++){vid.textTracks[i].mode=(!m.value)?'hidden':(vid.textTracks[i].label===m.label?'showing':'hidden');}}
  }catch(_){}
}
window.addEventListener('message',onMsg);document.addEventListener('message',onMsg);
loadSrc(src);
})();
</script>
</body></html>`;
    },
    [session.episodeTitle, episodeNumber, displayTitle, coverImage]
  );

  // ── Native Kaizoku API Stream Pipeline (MegaPlay + strm.cx + LocalProxy) ─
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
      const srvKey = normalizeServerAlias(s.server).toLowerCase().trim();
      if (srvKey && failedServersRef.current.has(srvKey)) return false;
      return true;
    };

    let chosen: (VideoSource & { failed?: boolean }) | null = null;
    const allowedForAudio = (s: VideoSource) =>
      !(wantType === 'dub' && normalizeServerAlias(s.server).toLowerCase().trim() === 'hard sub');

    if (opts.desiredServer) {
      const desiredLower = normalizeServerAlias(opts.desiredServer).toLowerCase().trim();
      if (!(wantType === 'dub' && desiredLower === 'hard sub')) {
        chosen =
          sources.find(
            (s) =>
              normalizeServerAlias(s.server).toLowerCase().trim() === desiredLower &&
              s.type === wantType &&
              isValid(s) &&
              s.m3u8
          ) ||
          sources.find(
            (s) =>
              normalizeServerAlias(s.server).toLowerCase().trim() === desiredLower &&
              s.type === wantType &&
              isValid(s)
          ) ||
          sources.find(
            (s) =>
              normalizeServerAlias(s.server).toLowerCase().trim() === desiredLower &&
              allowedForAudio(s) &&
              isValid(s)
          ) ||
          null;
      }
    }

    if (!chosen) {
      for (const pat of PREFERRED_SERVER_PATTERNS) {
        chosen =
          sources.find(
            (s) =>
              s.server?.toLowerCase().includes(pat) &&
              s.type === wantType &&
              allowedForAudio(s) &&
              isValid(s) &&
              s.m3u8
          ) || null;
        if (chosen) break;
      }
      if (!chosen) {
        for (const pat of PREFERRED_SERVER_PATTERNS) {
          chosen =
            sources.find(
              (s) =>
                s.server?.toLowerCase().includes(pat) &&
                s.type === wantType &&
                allowedForAudio(s) &&
                isValid(s)
            ) || null;
          if (chosen) break;
        }
      }
    }

    if (!chosen) {
      chosen =
        sources.find((s) => s.type === wantType && allowedForAudio(s) && isValid(s) && s.m3u8) ||
        sources.find((s) => s.type === wantType && allowedForAudio(s) && isValid(s)) ||
        sources.find((s) => allowedForAudio(s) && isValid(s) && s.m3u8) ||
        sources.find((s) => allowedForAudio(s) && isValid(s)) ||
        sources.find((s) => isValid(s)) ||
        null;
    }

    return { wait: false, chosen };
  };

  const buildResolvedPayload = (
    watchData: WatchData,
    chosen: VideoSource & { failed?: boolean },
    userPrefType: 'sub' | 'dub'
  ): ResolvedStreamPayload | null => {
    const streamSrc = chosen.m3u8 || chosen.url || '';
    if (!streamSrc) return null;
    const isEmbed = Boolean(!chosen.m3u8 && streamSrc && !streamSrc.includes('.m3u8') && !streamSrc.includes('.mp4'));
    const referer = chosen.referer || 'https://megaplay.buzz/';
    let refererBase = 'https://megaplay.buzz/';
    if (!isEmbed && streamSrc.startsWith('http://127.0.0.1:')) {
      try {
        refererBase = new URL(streamSrc).origin + '/';
      } catch {
        // Keep default
      }
    } else if (referer) {
      try {
        refererBase = new URL(referer).origin + '/';
      } catch {
        // Keep default
      }
    }
    return {
      watchData: { ...watchData, sources: [...watchData.sources] },
      chosen,
      server: chosen.server || 'Kaizoku 1',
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

  const applyResolvedStream = useCallback(
    (resolved: ResolvedStreamPayload, usedPrefetch = false) => {
      setStreamData(resolved.watchData);
      setStreamError(null);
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
      chosenTracksRef.current = resolved.tracks || [];
      refererBaseRef.current = resolved.refererBase || 'https://megaplay.buzz/';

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
      failoverInFlightRef.current = false;
      streamUrlRef.current = nextStream;
      setStreamWebViewKey((k) => k + 1);
      setStreamUrl(nextStream);
      isStreamLoadingRef.current = false;
      setIsStreamLoading(false);
    },
    [buildPlayerHTML, settings.autoplay, audioBoost]
  );

  const maybePrefetchNextEpisode = useCallback((targetEpNum: number) => {
    const aid = animeIdRef.current;
    if (!aid || targetEpNum < 1 || targetEpNum > totalEpsRef.current) return;
    const wantType = audioRef.current || 'sub';
    prefetchKaizokuEpisode({
      anilistId: aid,
      malId: animeRef.current?.idMal || undefined,
      ep: targetEpNum,
      type: wantType,
      preferredProvider: preferredServerRef.current || currentServerRef.current || undefined,
    });
  }, []);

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
        desiredServerOverride || preferredServerRef.current || currentServerRef.current || '';
      const wantType = options?.audioOverride || audioRef.current || 'sub';
      const bypassCache = Boolean(options?.bypassPrefetch);

      try {
        const proxyOrigin = await getLocalProxyOrigin();
        localProxyOriginRef.current = proxyOrigin;
        const watchData = await getKaizokuWatchData({
          anilistId: animeId,
          malId: animeRef.current?.idMal || undefined,
          ep: episodeNumber,
          type: wantType,
          fallbackToSub: true,
          prefetchNext: true,
          proxyOrigin,
          bypassCache,
          preferredProvider: desiredServer,
        });
        if (isCancelled()) return;

        setStreamData(watchData);
        const { chosen } = pickSourceFromWatchData(watchData, {
          isFinal: true,
          desiredServer,
          wantType,
        });
        const payload = chosen ? buildResolvedPayload(watchData, chosen, wantType) : null;

        if (!payload) {
          setStreamError('No playable stream found — tap Retry or switch server');
          setIsStreamLoading(false);
          setIsVideoLoading(false);
          return;
        }
        applyResolvedStream(payload, watchData.cached);
      } catch {
        if (!isCancelled()) {
          setStreamError('Stream resolution failed — tap Retry or switch server');
          setIsStreamLoading(false);
          setIsVideoLoading(false);
        }
      }
    },
    [isActive, animeId, episodeNumber, applyResolvedStream]
  );

  useEffect(() => {
    if (!isActive || !animeId) return;
    hasEndedRef.current = false;
    lastSkippedTargetRef.current = 0;
    failedServersRef.current.clear();
    failoverInFlightRef.current = false;
    freshFallbackRetriedRef.current = false;
    prefetchFallbackRetriedRef.current = false;
    progressRef.current = { time: 0, duration: 0 };
    setCurrentTime(0);
    setScrubTime(0);
    void fetchStream();
  }, [isActive, animeId, episodeNumber, audio]);

  // Handle server switch requested from kaizoku WatchPage buttons
  const handleServerSwitch = useCallback(
    async (serverName: string) => {
      const targetName = normalizeServerAlias(serverName) || serverName;
      failedServersRef.current.delete(targetName.toLowerCase().trim());
      failoverInFlightRef.current = false;
      invalidatePrefetch();
      preferredServerRef.current = targetName;
      updateNativeSettings({ preferredProvider: targetName });
      if (streamData) {
        const lower = targetName.toLowerCase().trim();
        const target =
          (streamData.sources || []).find(
            (s) =>
              normalizeServerAlias(s.server).toLowerCase().trim() === lower &&
              s.type === audioRef.current
          ) ||
          (lower !== 'hard sub'
            ? (streamData.sources || []).find(
              (s) => normalizeServerAlias(s.server).toLowerCase().trim() === lower
            )
            : undefined);
        if (target) {
          const payload = buildResolvedPayload(streamData, target as any, audioRef.current);
          if (payload) {
            setIsVideoLoading(true);
            applyResolvedStream(payload);
            return;
          }
        }
      }
      void fetchStream(targetName, { bypassPrefetch: true });
    },
    [invalidatePrefetch, updateNativeSettings, streamData, applyResolvedStream, fetchStream]
  );

  const handleStreamFailover = useCallback(
    (reason?: string) => {
      if (failoverInFlightRef.current) return;
      failoverInFlightRef.current = true;

      // Immediately discard broken stream surface while keeping the loading logo visible
      setStreamError(null);
      setIsBuffering(false);
      setIsVideoLoading(true);
      streamUrlRef.current = null;
      setStreamUrl(null);

      if (usedPrefetchRef.current && !prefetchFallbackRetriedRef.current) {
        prefetchFallbackRetriedRef.current = true;
        usedPrefetchRef.current = false;
        failoverInFlightRef.current = false;
        void fetchStream(null, { bypassPrefetch: true });
        return;
      }

      const curKey = normalizeServerAlias(currentServerRef.current).toLowerCase().trim();
      if (curKey) {
        failedServersRef.current.add(curKey);
      }

      const curData = streamDataRef.current;
      if (curData) {
        const { chosen } = pickSourceFromWatchData(curData, {
          isFinal: true,
          desiredServer: '',
          wantType: audioRef.current || 'sub',
        });
        const nextPayload = chosen
          ? buildResolvedPayload(curData, chosen, audioRef.current || 'sub')
          : null;
        if (nextPayload) {
          applyResolvedStream(nextPayload);
          return;
        }
      }

      if (!freshFallbackRetriedRef.current) {
        freshFallbackRetriedRef.current = true;
        failoverInFlightRef.current = false;
        void fetchStream(null, { bypassPrefetch: true });
        return;
      }

      failoverInFlightRef.current = false;
      setIsVideoLoading(false);
      setIsStreamLoading(false);
      setStreamError(
        reason && /50[234]|cloudflare/i.test(reason)
          ? 'Servers returned 503 — tap Retry to try again'
          : 'Video failed to load — tap Retry'
      );
    },
    [applyResolvedStream, fetchStream]
  );

  useEffect(() => {
    if (!requestedServer) return;
    void handleServerSwitch(requestedServer.name);
  }, [requestedServer]);

  const changeEpisode = useCallback(
    (nextEp: number, options?: { fromEnded?: boolean }) => {
      if (nextEp < 1 || nextEp > totalEpsRef.current || !animeRef.current) return;
      if (!options?.fromEnded) {
        saveCurrentProgress();
      }
      autoPlayNextRef.current = true;
      hasEndedRef.current = false;
      updateSessionEpisode(nextEp);
      const slug = romajiTitle
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/(^-|-$)/g, '');
      emitToWeb('PLAYER_NAVIGATE_EPISODE', {
        animeId: animeRef.current.id,
        slug: slug || 'anime',
        episode: nextEp,
        audio: audioRef.current,
      });
    },
    [saveCurrentProgress, updateSessionEpisode, romajiTitle, emitToWeb]
  );

  // Sync audio boost from web Settings live
  useEffect(() => {
    if (typeof settings.audioBoost === 'number' && settings.audioBoost !== audioBoost) {
      setAudioBoost(settings.audioBoost);
      postToWebView({ type: 'setAudioBoost', value: settings.audioBoost });
    }
  }, [settings.audioBoost]);

  // ── UI Gestures (Portrait drag-to-miniplayer, Fullscreen swipe-up, Double-tap, Hold 2x) ──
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
          // Keep portrait player locked in its page slot (use chevron button to dock miniplayer)
          dragDownY.value = 0;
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
          if (Math.abs(g.dy) > Math.abs(g.dx) && g.dy > 55) {
            if (isFullscreenRef.current) {
              dragDownY.value = withSpring(0);
              if (g.y0 >= 40) void toggleFullscreenState(false);
            } else {
              dragDownY.value = 0;
            }
            return;
          }
          if (Math.abs(g.dy) > Math.abs(g.dx) && g.dy < -38) {
            dragDownY.value = withSpring(0);
            if (!isFullscreenRef.current) {
              void toggleFullscreenState(true);
            }
            return;
          }
          dragDownY.value = withSpring(0);
          return;
        }

        dragDownY.value = withSpring(0);
        if (isLockedRef.current) {
          if (singleTapTimerRef.current) {
            clearTimeout(singleTapTimerRef.current);
            singleTapTimerRef.current = null;
          }
          if (isLockHintVisibleRef.current) {
            hideLockHint();
          } else {
            showLockHint();
          }
          return;
        }
        const now = Date.now();
        if (now - lastTapRef.current < 280) {
          if (singleTapTimerRef.current) {
            clearTimeout(singleTapTimerRef.current);
            singleTapTimerRef.current = null;
          }
          const tapX = evt.nativeEvent.locationX;
          handleProgressiveSkip(tapX > currentPlayerWidthRef.current / 2 ? 10 : -10);
          lastTapRef.current = now;
        } else {
          lastTapRef.current = now;
          if (singleTapTimerRef.current) clearTimeout(singleTapTimerRef.current);
          singleTapTimerRef.current = setTimeout(() => {
            if (isControlsVisibleRef.current) hideControls();
            else showControls();
          }, 280);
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
        dragDownY.value = withSpring(0);
      },
    })
  ).current;

  // Old-app style 16:9 floating draggable miniplayer dimensions (220x124)
  const miniW = Math.min(220, Math.max(180, winWidth - 32));
  const miniH = Math.round((miniW * 9) / 16);
  const miniMinX = 16;
  const miniMaxX = Math.max(miniMinX, winWidth - miniW - 16);
  const miniMinY = safeTop + 16;
  const miniMaxY = Math.max(miniMinY, winHeight - Math.max(insets.bottom, 16) - miniH - 16);
  const defaultMiniY = Math.max(
    miniMinY,
    Math.min(miniMaxY, winHeight - miniH - Math.max(insets.bottom + 64, 80))
  );

  const miniDimsRef = useRef({
    miniW,
    miniMinX,
    miniMaxX,
    miniMinY,
    miniMaxY,
    defaultMiniX: miniMaxX,
    defaultMiniY,
  });
  miniDimsRef.current = {
    miniW,
    miniMinX,
    miniMaxX,
    miniMinY,
    miniMaxY,
    defaultMiniX: miniMaxX,
    defaultMiniY,
  };

  useEffect(() => {
    if (!isActive) {
      miniPosInitializedRef.current = false;
    }
  }, [isActive]);

  useEffect(() => {
    if (isMinimized && !isInPip) {
      miniDismissX.value = 0;
      if (!miniPosInitializedRef.current) {
        miniPosInitializedRef.current = true;
        miniPosX.value = miniMaxX;
        miniPosY.value = defaultMiniY;
      } else {
        miniPosX.value = withSpring(
          Math.max(miniMinX, Math.min(miniMaxX, miniPosX.value)),
          { damping: 20, stiffness: 220 }
        );
        miniPosY.value = withSpring(
          Math.max(miniMinY, Math.min(miniMaxY, miniPosY.value)),
          { damping: 20, stiffness: 220 }
        );
      }
    }
  }, [isMinimized, isInPip, miniMinX, miniMaxX, miniMinY, miniMaxY, defaultMiniY, miniDismissX, miniPosX, miniPosY]);

  // Free 2D draggable corner miniplayer (matches original app)
  const miniPanResponder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => false,
      onMoveShouldSetPanResponder: (_, g) => Math.abs(g.dx) > 6 || Math.abs(g.dy) > 6,
      onPanResponderGrant: () => {
        miniDragStartRef.current = { x: miniPosX.value, y: miniPosY.value };
      },
      onPanResponderMove: (_, g) => {
        miniPosX.value = miniDragStartRef.current.x + g.dx;
        miniPosY.value = miniDragStartRef.current.y + g.dy;
      },
      onPanResponderRelease: (_, g) => {
        const d = miniDimsRef.current;
        const clampedX = Math.max(d.miniMinX, Math.min(d.miniMaxX, miniDragStartRef.current.x + g.dx));
        const clampedY = Math.max(d.miniMinY, Math.min(d.miniMaxY, miniDragStartRef.current.y + g.dy));
        miniPosX.value = withSpring(clampedX, { damping: 18, stiffness: 220 });
        miniPosY.value = withSpring(clampedY, { damping: 18, stiffness: 220 });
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
        scrubActiveScale.value = withTiming(1, { duration: 120 });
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
        scrubActiveScale.value = withTiming(0, { duration: 140 });
        setCurrentTime(target);
        lastSeekTimeRef.current = Date.now();
        postToWebView({ type: 'seek', value: target });
        showControls();
      },
    })
  ).current;

  // Target geometry for Reanimated smooth transitions
  const showMiniCard = isMinimized && !isInPip;

  const isOverlayHidden =
    !isActive ||
    !anime ||
    (!showMiniCard && !isFullscreen && !isInPip && (layoutSlot.obscured || !layoutSlot.visible));

  const pinnedTopFloor = Math.round(safeTop + 54);
  const isPortraitDocked = !isFullscreen && !isInPip && !showMiniCard && winWidth < 900;
  // Let video scroll seamlessly up behind the translucent Watch header & status bar
  const clipOffsetTop = 0;

  const fullScreenWidth = Math.max(winWidth, overlaySize?.width || 0, screenSize.width);
  const fullScreenHeight = Math.max(winHeight, overlaySize?.height || 0, screenSize.height);

  const targetLeft = isInPip || isFullscreen ? 0 : showMiniCard ? 0 : layoutSlot.left;
  const targetWidth = isInPip
    ? Math.max(1, overlaySize?.width || winWidth)
    : isFullscreen
      ? fullScreenWidth
      : showMiniCard
        ? miniW
        : Math.max(200, layoutSlot.width);
  currentPlayerWidthRef.current = targetWidth;
  const targetHeight = isInPip
    ? Math.max(1, overlaySize?.height || winHeight)
    : isFullscreen
      ? fullScreenHeight
      : showMiniCard
        ? miniH
        : Math.max(112, layoutSlot.height);
  const targetRadius =
    isFullscreen || isInPip ? 0 : showMiniCard ? 12 : layoutSlot.borderRadius || 0;

  const containerAnimStyle = useAnimatedStyle(() => {
    if (isInPip) {
      return {
        top: 0,
        left: 0,
        width: Math.max(1, overlayWidthSV.value),
        height: Math.max(1, overlayHeightSV.value),
        borderRadius: 0,
        opacity: 1,
        transform: [{ translateX: 0 }],
      };
    }

    if (showMiniCard) {
      return {
        top: miniPosY.value,
        left: miniPosX.value,
        width: miniW,
        height: miniH,
        borderRadius: 12,
        opacity: 1,
        transform: [{ translateX: 0 }],
      };
    }

    const rawTop = isFullscreen ? 0 : layoutTopSV.value;
    const clippedTop = isPortraitDocked
      ? layoutSlot.pinned
        ? pinnedTopFloor
        : Math.round(pinnedTopFloor - scrollYSV.value)
      : rawTop;
    const isScrolledOff =
      isPortraitDocked && !layoutSlot.pinned && pinnedTopFloor - scrollYSV.value + targetHeight <= 0;

    return {
      top: clippedTop,
      left: targetLeft,
      width: targetWidth,
      height: targetHeight,
      borderRadius: targetRadius,
      opacity: isOverlayHidden || isScrolledOff ? 0 : 1,
      transform: [{ translateX: 0 }],
    };
  }, [
    targetLeft,
    targetWidth,
    targetHeight,
    targetRadius,
    miniW,
    miniH,
    pinnedTopFloor,
    isPortraitDocked,
    layoutSlot.pinned,
    isFullscreen,
    isInPip,
    showMiniCard,
    isOverlayHidden,
  ]);

  const ambientAnimStyle = useAnimatedStyle(() => {
    const clippedTop = isPortraitDocked
      ? layoutSlot.pinned
        ? pinnedTopFloor
        : Math.round(pinnedTopFloor - scrollYSV.value)
      : layoutTopSV.value;
    const isScrolledOff =
      isPortraitDocked && !layoutSlot.pinned && pinnedTopFloor - scrollYSV.value + targetHeight <= 0;
    return {
      top: clippedTop - 22,
      opacity: isScrolledOff ? 0 : 0.36,
    };
  }, [pinnedTopFloor, isPortraitDocked, layoutSlot.pinned, targetHeight]);

  const controlsAnimStyle = useAnimatedStyle(() => ({
    opacity: controlsAlpha.value,
  }));

  const lockHintAnimStyle = useAnimatedStyle(() => ({
    opacity: lockHintAlpha.value,
  }));

  const scrubTrackStyle = useAnimatedStyle(() => ({
    height: interpolate(scrubActiveScale.value, [0, 1], [3, 6]),
  }));

  const scrubThumbStyle = useAnimatedStyle(() => ({
    transform: [{ scale: interpolate(scrubActiveScale.value, [0, 1], [1, 1.45]) }],
  }));

  const watchAvatarUri = !headerAvatarFailed
    ? user?.photoURL || anilistUser?.avatar?.medium || null
    : null;
  const watchUserName = user?.displayName || anilistUser?.name || user?.email || null;

  useEffect(() => {
    setHeaderAvatarFailed(false);
  }, [user?.photoURL, anilistUser?.avatar?.medium]);

  const showNativeWatchHeader =
    routeState.isWatch &&
    isPortraitDocked &&
    isActive &&
    Boolean(anime) &&
    !layoutSlot.obscured;

  const prevShowNativeWatchHeaderRef = useRef(showNativeWatchHeader);
  useEffect(() => {
    if (prevShowNativeWatchHeaderRef.current && !showNativeWatchHeader) {
      closeAccountMenu();
    }
    prevShowNativeWatchHeaderRef.current = showNativeWatchHeader;
  }, [showNativeWatchHeader, closeAccountMenu]);

  if (!isActive || !anime) return null;

  const effectiveDuration = duration > 0 ? duration : 1;
  const shownTime = isScrubbing ? scrubTime : currentTime;
  const progressPct = Math.max(0, Math.min(100, (shownTime / effectiveDuration) * 100));
  const bufferPct = Math.max(0, Math.min(100, (bufferedTime / effectiveDuration) * 100));

  const introLeftPct =
    introData && duration > 0 ? Math.max(0, Math.min(100, (introData.start / duration) * 100)) : 0;
  const introWidthPct =
    introData && duration > 0
      ? Math.max(0, Math.min(100 - introLeftPct, ((introData.end - introData.start) / duration) * 100))
      : 0;
  const outroLeftPct =
    outroData && duration > 0 ? Math.max(0, Math.min(100, (outroData.start / duration) * 100)) : 0;
  const outroWidthPct =
    outroData && duration > 0
      ? Math.max(0, Math.min(100 - outroLeftPct, ((outroData.end - outroData.start) / duration) * 100))
      : 0;

  const showLogoLoader =
    (isStreamLoading || (isVideoLoading && !isPlaying) || (isBuffering && !isPlaying && currentTime <= 0.5)) &&
    !streamError;
  const headerGutter = Math.max(12, Math.min(64, Math.round(winWidth * 0.035)));

  return (
    <View
      style={StyleSheet.absoluteFillObject}
      pointerEvents="box-none"
      onLayout={(e) => {
        const { width, height } = e.nativeEvent.layout;
        if (width > 0 && height > 0) {
          overlayWidthSV.value = width;
          overlayHeightSV.value = height;
          setOverlaySize((prev) =>
            prev && Math.abs(prev.width - width) < 1 && Math.abs(prev.height - height) < 1
              ? prev
              : { width, height }
          );
        }
      }}
    >
      <StatusBar
        hidden={isFullscreen || isInPip}
        translucent
        backgroundColor="transparent"
        barStyle="light-content"
      />

      {(isFullscreen || isInPip) && (
        <View
          pointerEvents="auto"
          style={[
            StyleSheet.absoluteFillObject,
            { backgroundColor: '#000', zIndex: isInPip ? 9998 : 170 },
          ]}
        />
      )}

      <View
        pointerEvents="box-none"
        style={{
          position: 'absolute',
          top: clipOffsetTop,
          left: 0,
          right: 0,
          bottom: 0,
          overflow: isPortraitDocked ? 'hidden' : 'visible',
          zIndex: isInPip ? 9999 : showMiniCard ? 240 : 180,
        }}
      >
        {/* YouTube-Style Soft Ambient Mode Glow */}
        {settings.ambientMode && !showMiniCard && !isFullscreen && !isInPip && !isOverlayHidden && (
          <Animated.View
            pointerEvents="none"
            style={[
              {
                position: 'absolute',
                left: targetLeft - 14,
                width: targetWidth + 28,
                height: targetHeight + 44,
                borderRadius: 28,
                overflow: 'hidden',
              },
              ambientAnimStyle,
            ]}
          >
            <Image
              source={{ uri: anime.bannerImage || coverImage }}
              blurRadius={46}
              style={StyleSheet.absoluteFillObject}
              resizeMode="cover"
            />
          </Animated.View>
        )}

        <Animated.View
          pointerEvents={isOverlayHidden ? 'none' : 'auto'}
          style={[
            styles.playerContainer,
            containerAnimStyle,
            isInPip && {
              zIndex: 9999,
              elevation: 0,
              borderWidth: 0,
            },
            showMiniCard && {
              elevation: 10,
              shadowColor: '#000',
              shadowOffset: { width: 0, height: 4 },
              shadowOpacity: 0.3,
              shadowRadius: 8,
              zIndex: 240,
            },
          ]}
          {...(showMiniCard ? miniPanResponder.panHandlers : {})}
        >
          {/* Single Mounted Video WebView (Seamless across Docked / Miniplayer / Fullscreen / PiP!) */}
          <View style={StyleSheet.absoluteFillObject}>
            {streamUrl ? (
              <WebView
                key={`player-wv-${streamWebViewKey}`}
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
                injectedJavaScriptForMainFrameOnly={false}
                onHttpError={(e) => {
                  const code = Number(e?.nativeEvent?.statusCode || 0);
                  const errUrl = String(e?.nativeEvent?.url || '');
                  const activeUri = streamUrlRef.current?.uri;
                  if (!activeUri) return;
                  const isStaticAsset = /\.(?:png|jpe?g|webp|gif|svg|ico|css|woff2?|ttf|map)(?:\?|$)/i.test(
                    errUrl
                  );
                  let relatedHost = !errUrl;
                  if (errUrl) {
                    try {
                      const errHost = new URL(errUrl).hostname;
                      const activeHost = new URL(activeUri).hostname;
                      relatedHost =
                        errHost === activeHost ||
                        errHost.endsWith(`.${activeHost}`) ||
                        activeHost.endsWith(`.${errHost}`);
                    } catch {
                      relatedHost = errUrl === activeUri;
                    }
                  }
                  const isGatewayOrCfError =
                    code === 503 || code === 502 || code === 504 || (code >= 520 && code <= 530);
                  if (!isStaticAsset && (isGatewayOrCfError || (relatedHost && code === 500))) {
                    handleStreamFailover(`HTTP ${code}`);
                  }
                }}
                onError={() => {
                  if (streamUrlRef.current?.uri) {
                    handleStreamFailover('Embed connection failed');
                  }
                }}
                onLoadEnd={() => {
                  if (streamUrlRef.current?.uri) {
                    webviewRef.current?.injectJavaScript(`
                    (function() {
                      try {
                        if (window.__kaizokuInspectEmbed && window.__kaizokuInspectEmbed()) return true;
                        if (window.ReactNativeWebView && !window.__kaizokuOkSent) {
                          window.__kaizokuOkSent = true;
                          window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'embed_ok' }));
                        }
                      } catch(_) {}
                      return true;
                    })();
                  `);
                  }
                }}
                injectedJavaScriptBeforeContentLoaded={`
                (function() {
                  if (window.__kaizokuInjected) return;
                  window.__kaizokuInjected = true;
                  var sendErr = function(reason) {
                    if (window.ReactNativeWebView && !window.__kaizokuErrSent) {
                      window.__kaizokuErrSent = true;
                      try {
                        document.documentElement.style.background = '#000';
                        if (document.body) document.body.style.display = 'none';
                      } catch(_e) {}
                      window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'embed_http_error', reason: reason || '503 Cloudflare Error' }));
                    }
                  };
                  window.__kaizokuInspectEmbed = function() {
                    try {
                      var title = (document.title || '').toLowerCase();
                      var bodyText = (document.body ? document.body.innerText : '') || '';
                      var trimmed = bodyText.trim();
                      var lower = trimmed.toLowerCase();
                      var hasMedia = !!document.querySelector('video, iframe');
                      var combined = title + '\\n' + lower;
                      var isCfOr503 =
                        /\\berror\\s*50[234]\\b|\\b50[234]\\s+(service|bad|gateway)|service\\s+temporarily\\s+unavailable|attention required!\\s*\\|\\s*cloudflare|sorry,\\s*you\\s+have\\s+been\\s+blocked|cloudflare\\s+ray\\s+id/i.test(combined);
                      var shortCfPage = !hasMedia && trimmed.length > 0 && trimmed.length < 1800 && (
                        isCfOr503 ||
                        /\\b(502|503|504|520|521|522|523|524|525|526)\\b/.test(title) ||
                        (lower.indexOf('cloudflare') !== -1 && (lower.indexOf('error') !== -1 || lower.indexOf('503') !== -1 || lower.indexOf('unavailable') !== -1))
                      );
                      if (isCfOr503 || shortCfPage) {
                        sendErr(title || '503 Cloudflare Error');
                        return true;
                      }
                    } catch(_) {}
                    return false;
                  };
                  document.addEventListener('DOMContentLoaded', function() {
                    window.__kaizokuInspectEmbed();
                  });
                  setTimeout(function() {
                    window.__kaizokuInspectEmbed();
                  }, 180);
                  var sendM3u8 = function(u) {
                    if (typeof u === 'string' && u.indexOf('.m3u8') !== -1 && !window.__m3u8Sent && window.ReactNativeWebView) {
                      window.__m3u8Sent = true;
                      window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'm3u8_found', url: u }));
                    }
                  };
                  var originalFetch = window.fetch;
                  window.fetch = function() {
                    var url = arguments[0];
                    sendM3u8(typeof url === 'string' ? url : (url && url.url));
                    return originalFetch.apply(this, arguments);
                  };
                  var originalOpen = XMLHttpRequest.prototype.open;
                  XMLHttpRequest.prototype.open = function(method, url) {
                    sendM3u8(url);
                    return originalOpen.apply(this, arguments);
                  };
                  var scanTries = 0;
                  var scanTimer = setInterval(function() {
                    scanTries++;
                    var vids = document.querySelectorAll('video');
                    for (var i = 0; i < vids.length; i++) {
                      var s = vids[i].currentSrc || vids[i].src || '';
                      if (s && s.indexOf('.m3u8') !== -1) sendM3u8(s);
                    }
                    if (window.__m3u8Sent || scanTries > 25) clearInterval(scanTimer);
                  }, 400);
                })();
                true;
              `}
                onMessage={(e) => {
                  try {
                    const msg = JSON.parse(e.nativeEvent.data);
                    if (msg.type === 'm3u8_found' && streamUrl?.uri) {
                      const proxyOrigin = localProxyOriginRef.current;
                      const finalM3u8 = proxyOrigin
                        ? buildLocalProxyUrl(proxyOrigin, msg.url, streamUrl.uri)
                        : msg.url;
                      const nextBase = proxyOrigin ? `${proxyOrigin}/` : streamUrl.uri;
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
                        baseUrl: nextBase,
                      };
                      streamUrlRef.current = nextStream;
                      setStreamUrl(nextStream);
                    } else if (msg.type === 'playbackState') {
                      const playing = Boolean(msg.payload?.playing);
                      setIsPlaying(playing);
                      isPlayingRef.current = playing;
                      if (playing) setIsVideoLoading(false);
                      if (!playing) saveCurrentProgress();
                      else if (isControlsVisibleRef.current) showControls();
                    } else if (msg.type === 'buffering') {
                      const b = Boolean(msg.payload);
                      setIsBuffering(b);
                      if (!b && streamUrl?.html) setIsVideoLoading(false);
                    } else if (msg.type === 'loaded') {
                      setDuration(msg.payload?.duration || 0);
                      durationRef.current = msg.payload?.duration || 0;
                      setIsVideoLoading(false);
                      showControls();
                    } else if (msg.type === 'timeUpdate' && msg.payload) {
                      const t = msg.payload.time || 0;
                      const d = msg.payload.duration || 0;
                      if (t > 0 || d > 0) setIsVideoLoading((prev) => (prev ? false : prev));
                      if (
                        isControlsVisibleRef.current &&
                        !isScrubbingRef.current &&
                        Date.now() - lastSeekTimeRef.current >= 800
                      ) {
                        setCurrentTime((prev) => (Math.abs(prev - t) >= 0.4 ? t : prev));
                      }
                      if (d) {
                        durationRef.current = d;
                        setDuration((prev) => (Math.abs(prev - d) > 0.5 ? d : prev));
                      }
                      if (isControlsVisibleRef.current && msg.payload.buffered !== undefined) {
                        const nextBuf = msg.payload.buffered;
                        setBufferedTime((prev) => (Math.abs(prev - nextBuf) >= 1 ? nextBuf : prev));
                      }
                      const nextShowSkip = Boolean(msg.payload.showSkip);
                      const nextSkipTarget = msg.payload.skipTarget || 0;
                      const nextSkipText = msg.payload.skipText || '';
                      setShowSkip((prev) => (prev === nextShowSkip ? prev : nextShowSkip));
                      setSkipTarget((prev) => (prev === nextSkipTarget ? prev : nextSkipTarget));
                      setSkipText((prev) => (prev === nextSkipText ? prev : nextSkipText));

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

                      const nextEp = epNumRef.current + 1;
                      if (
                        d > 0 &&
                        t > 0 &&
                        d - t <= PREFETCH_LEAD_SECONDS &&
                        nextEp <= totalEpsRef.current &&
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
                      if (settings.autoplayNext && epNumRef.current + 1 <= totalEpsRef.current) {
                        changeEpisode(epNumRef.current + 1, { fromEnded: true });
                      }
                    } else if (msg.type === 'prevEpisode') {
                      if (epNumRef.current > 1) changeEpisode(epNumRef.current - 1);
                    } else if (msg.type === 'nextEpisode') {
                      if (epNumRef.current < totalEpsRef.current) changeEpisode(epNumRef.current + 1);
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
                    } else if (msg.type === 'embed_ok' && streamUrlRef.current?.uri) {
                      setIsVideoLoading(false);
                    } else if (msg.type === 'embed_http_error') {
                      handleStreamFailover(String(msg.reason || '503 Cloudflare Error'));
                    } else if (msg.type === 'error') {
                      const code = msg?.payload?.statusCode;
                      handleStreamFailover(code ? `HTTP ${code}` : 'Stream error');
                    }
                  } catch {
                    // Ignore
                  }
                }}
              />
            ) : null}
          </View>

          {/* Full / Docked YouTube Player Touch Controls */}
          {!isMinimized && !isInPip && (
            <View style={StyleSheet.absoluteFillObject} {...videoPanResponder.panHandlers}>
              {showLogoLoader && (
                <AnimeLogoLoader
                  backdropUri={session.episodeImage || anime.bannerImage || coverImage}
                  logoUri={session.animeLogoUrl}
                  title={displayTitle}
                  accentColor={effectiveAccent}
                  showBackdrop={isStreamLoading || (isVideoLoading && !streamUrl?.uri && !isPlaying)}
                />
              )}

              {streamError && (
                <View style={[styles.centerBox, { backgroundColor: 'rgba(0,0,0,0.78)' }]}>
                  <Ionicons name="alert-circle-outline" size={28} color="#f87171" />
                  <Text style={{ color: '#fff', fontSize: 12.5, marginTop: 6, textAlign: 'center', paddingHorizontal: 18 }}>
                    {streamError}
                  </Text>
                  <TouchableOpacity
                    onPress={() => {
                      failedServersRef.current.clear();
                      failoverInFlightRef.current = false;
                      freshFallbackRetriedRef.current = false;
                      prefetchFallbackRetriedRef.current = false;
                      void fetchStream(null, { bypassPrefetch: true });
                    }}
                    style={{
                      marginTop: 10,
                      paddingHorizontal: 16,
                      paddingVertical: 7,
                      borderRadius: 999,
                      backgroundColor: effectiveAccent,
                    }}
                  >
                    <Text style={{ color: '#000', fontWeight: '700', fontSize: 12 }}>Retry</Text>
                  </TouchableOpacity>
                </View>
              )}

              {/* YouTube-style Radial Double-Tap Seek Ripples */}
              {seekOverlay && (
                <View
                  pointerEvents="none"
                  style={[
                    styles.seekRippleArc,
                    seekOverlay.side === 'left'
                      ? { left: 0, borderTopRightRadius: 180, borderBottomRightRadius: 180 }
                      : { right: 0, borderTopLeftRadius: 180, borderBottomLeftRadius: 180 },
                  ]}
                >
                  <Ionicons
                    name={seekOverlay.side === 'left' ? 'play-back' : 'play-forward'}
                    size={22}
                    color="#fff"
                  />
                  <Text style={{ color: '#fff', fontSize: 13, fontWeight: '800', marginTop: 4 }}>
                    {seekOverlay.side === 'left' ? `-${seekOverlay.sec}s` : `+${seekOverlay.sec}s`}
                  </Text>
                </View>
              )}

              {/* 2x Speed Pill */}
              {isHoldingSpeed && (
                <View style={styles.speedPill} pointerEvents="none">
                  <FrostedBackdrop intensity={36} tintOpacity={0.48} />
                  <Text style={{ color: '#fff', fontSize: 12, fontWeight: '800' }}>2x Speed</Text>
                  <Ionicons name="play-forward" size={14} color="#fff" />
                </View>
              )}

              {/* Skip Intro / Outro Floating Contrast Pill */}
              {showSkip && !isLocked && (
                <TouchableOpacity
                  onPress={() => {
                    postToWebView({ type: 'seek', value: skipTarget });
                    setShowSkip(false);
                  }}
                  style={[styles.skipPill, { bottom: isControlsVisible ? 58 : 14 }]}
                >
                  <Text style={{ color: '#080808', fontSize: 12, fontWeight: '800' }}>{skipText}</Text>
                  <Ionicons name="play-skip-forward" size={13} color="#080808" />
                </TouchableOpacity>
              )}

              {/* Lock Screen Unlock Pill (auto-hides and returns on touch) */}
              {isLocked && (
                <Animated.View
                  style={[
                    { position: 'absolute', top: 12, right: 12, zIndex: 35 },
                    lockHintAnimStyle,
                  ]}
                  pointerEvents={isLockHintVisible ? 'auto' : 'none'}
                >
                  <TouchableOpacity
                    onPress={unlockPlayer}
                    style={[styles.unlockBtn, { position: 'relative', top: 0, right: 0 }]}
                  >
                    <FrostedBackdrop intensity={36} tintOpacity={0.48} />
                    <Ionicons name="lock-closed" size={14} color="#fff" />
                    <Text style={{ color: '#fff', fontSize: 12, fontWeight: '700' }}>Tap to unlock</Text>
                  </TouchableOpacity>
                </Animated.View>
              )}

              {/* Clean back/dismiss button while initial Anime Logo loader plays */}
              {showLogoLoader && (
                <View
                  style={[styles.topBar, { position: 'absolute', top: 0, left: 0, right: 0, zIndex: 20 }]}
                  pointerEvents="box-none"
                >
                  <TouchableOpacity
                    onPress={() => {
                      if (isFullscreen) {
                        void toggleFullscreenState(false);
                      } else {
                        saveCurrentProgress();
                        minimizePlayer();
                        if (routeState.isWatch) emitToWeb('NAV_BACK_REQUEST');
                      }
                    }}
                    style={styles.topIconBtn}
                  >
                    <Ionicons
                      name={isFullscreen ? 'arrow-back' : 'chevron-down'}
                      size={21}
                      color="#fff"
                    />
                  </TouchableOpacity>
                </View>
              )}

              {/* Controls Overlay (Hidden while initial loading logo is active so progress bar never overlaps logo) */}
              {!isLocked && !showLogoLoader && (
                <Animated.View
                  style={[StyleSheet.absoluteFillObject, controlsAnimStyle]}
                  pointerEvents={isControlsVisible ? 'box-none' : 'none'}
                >
                  <LinearGradient
                    colors={['rgba(0,0,0,0.72)', 'rgba(0,0,0,0.08)', 'rgba(0,0,0,0.84)']}
                    style={StyleSheet.absoluteFill}
                    pointerEvents="none"
                  />

                  {/* Top Controls Row (YouTube style) */}
                  <View style={styles.topBar}>
                    <TouchableOpacity
                      onPress={() => {
                        if (isFullscreen) {
                          void toggleFullscreenState(false);
                        } else {
                          saveCurrentProgress();
                          minimizePlayer();
                          if (routeState.isWatch) emitToWeb('NAV_BACK_REQUEST');
                        }
                      }}
                      style={styles.topIconBtn}
                    >
                      <Ionicons
                        name={isFullscreen ? 'arrow-back' : 'chevron-down'}
                        size={21}
                        color="#fff"
                      />
                    </TouchableOpacity>

                    <View style={{ flex: 1, marginHorizontal: 4 }}>
                      <Text style={{ color: '#fff', fontSize: 13, fontWeight: '700' }} numberOfLines={1}>
                        {isFullscreen ? `EP ${episodeNumber} · ${displayTitle}` : displayTitle}
                      </Text>
                      <Text style={{ color: 'rgba(255,255,255,0.72)', fontSize: 10.5 }} numberOfLines={1}>
                        EP {episodeNumber}
                        {currentServer ? ` · ${currentServer}` : ''} · {audio.toUpperCase()}
                      </Text>
                    </View>

                    {/* CC Quick Button */}
                    <TouchableOpacity
                      onPress={() => {
                        const next = !subtitlesEnabled;
                        setSubtitlesEnabled(next);
                        subtitlesEnabledRef.current = next;
                        postToWebView({
                          type: 'setSubtitle',
                          value: next,
                          label: selectedSubtitleLabel,
                        });
                      }}
                      style={styles.topIconBtn}
                    >
                      <MaterialCommunityIcons
                        name={subtitlesEnabled ? 'closed-caption' : 'closed-caption-outline'}
                        size={20}
                        color={subtitlesEnabled ? '#fff' : 'rgba(255,255,255,0.55)'}
                      />
                    </TouchableOpacity>

                    {Platform.OS === 'android' && (
                      <TouchableOpacity
                        onPress={() => {
                          saveCurrentProgress();
                          safePip({ width: 16, height: 9 });
                        }}
                        style={styles.topIconBtn}
                      >
                        <Ionicons name="browsers-outline" size={17} color="#fff" />
                      </TouchableOpacity>
                    )}

                    <TouchableOpacity onPress={lockPlayer} style={styles.topIconBtn}>
                      <Ionicons name="lock-open-outline" size={17} color="#fff" />
                    </TouchableOpacity>

                    <TouchableOpacity
                      onPress={() => {
                        setActiveSettingsMenu('main');
                        setPlayerSettingsOpen(true);
                      }}
                      style={styles.topIconBtn}
                    >
                      <Ionicons name="settings-outline" size={18} color="#fff" />
                    </TouchableOpacity>
                  </View>

                  {/* Center Transport (Keep flex: 1 spacer so bottom seekbar never jumps up!) */}
                  {isBuffering && !isPlaying && !isScrubbing ? (
                    <View style={styles.centerRow} pointerEvents="none">
                      <ActivityIndicator size="large" color={effectiveAccent} />
                    </View>
                  ) : !streamError ? (
                    <View style={styles.centerRow} pointerEvents="box-none">
                      <TouchableOpacity
                        disabled={episodeNumber <= 1}
                        onPress={() => changeEpisode(episodeNumber - 1)}
                        style={[styles.skipCircle, { opacity: episodeNumber <= 1 ? 0.35 : 1 }]}
                      >
                        <FrostedBackdrop intensity={32} tintOpacity={0.42} />
                        <Ionicons name="play-skip-back" size={20} color="#fff" />
                      </TouchableOpacity>

                      <TouchableOpacity onPress={() => togglePlayPause()} style={styles.playCircle}>
                        <FrostedBackdrop intensity={36} tintOpacity={0.48} />
                        <Ionicons
                          name={isPlaying ? 'pause' : 'play'}
                          size={27}
                          color="#fff"
                          style={isPlaying ? undefined : { marginLeft: 2 }}
                        />
                      </TouchableOpacity>

                      <TouchableOpacity
                        disabled={episodeNumber >= totalEpisodes}
                        onPress={() => changeEpisode(episodeNumber + 1)}
                        style={[
                          styles.skipCircle,
                          { opacity: episodeNumber >= totalEpisodes ? 0.35 : 1 },
                        ]}
                      >
                        <FrostedBackdrop intensity={32} tintOpacity={0.42} />
                        <Ionicons name="play-skip-forward" size={20} color="#fff" />
                      </TouchableOpacity>
                    </View>
                  ) : (
                    <View style={{ flex: 1 }} pointerEvents="none" />
                  )}

                  {/* Floating Live Scrub Time Bubble */}
                  {isScrubbing && (
                    <View
                      pointerEvents="none"
                      style={{
                        position: 'absolute',
                        bottom: 44,
                        left: Math.max(12, Math.min(targetWidth - 76, (progressPct / 100) * targetWidth - 32)),
                        backgroundColor: 'rgba(18,18,18,0.92)',
                        paddingHorizontal: 10,
                        paddingVertical: 4,
                        borderRadius: 999,
                        borderWidth: 1,
                        borderColor: 'rgba(255,255,255,0.16)',
                      }}
                    >
                      <Text style={{ color: '#fff', fontSize: 11.5, fontWeight: '800' }}>
                        {formatClock(shownTime)}
                      </Text>
                    </View>
                  )}

                  {/* Bottom YouTube Seekbar Row */}
                  <View style={styles.bottomBar}>
                    <Text style={styles.clockLabel}>
                      {formatClock(shownTime)} <Text style={{ color: 'rgba(255,255,255,0.55)' }}>/ {formatClock(duration)}</Text>
                    </Text>

                    <View
                      style={{ flex: 1, height: 28, justifyContent: 'center', marginHorizontal: 10 }}
                      onLayout={(e) => {
                        const w = Math.max(1, e.nativeEvent.layout.width);
                        scrubBarWidthRef.current = w;
                        setScrubBarWidth(w);
                      }}
                      {...scrubPan.panHandlers}
                    >
                      <Animated.View
                        pointerEvents="none"
                        style={[
                          {
                            borderRadius: 3,
                            backgroundColor: 'rgba(255,255,255,0.24)',
                            overflow: 'hidden',
                          },
                          scrubTrackStyle,
                        ]}
                      >
                        <View
                          style={{
                            position: 'absolute',
                            top: 0,
                            bottom: 0,
                            left: 0,
                            width: `${bufferPct}%`,
                            backgroundColor: 'rgba(255,255,255,0.38)',
                          }}
                        />
                        {introWidthPct > 0 && (
                          <View
                            style={{
                              position: 'absolute',
                              top: 0,
                              bottom: 0,
                              left: `${introLeftPct}%`,
                              width: `${introWidthPct}%`,
                              backgroundColor: 'rgba(251, 191, 36, 0.8)',
                            }}
                          />
                        )}
                        {outroWidthPct > 0 && (
                          <View
                            style={{
                              position: 'absolute',
                              top: 0,
                              bottom: 0,
                              left: `${outroLeftPct}%`,
                              width: `${outroWidthPct}%`,
                              backgroundColor: 'rgba(251, 191, 36, 0.8)',
                            }}
                          />
                        )}
                        <View
                          style={{
                            position: 'absolute',
                            top: 0,
                            bottom: 0,
                            left: 0,
                            width: `${progressPct}%`,
                            backgroundColor: effectiveAccent,
                          }}
                        />
                      </Animated.View>

                      <Animated.View
                        pointerEvents="none"
                        style={[
                          {
                            position: 'absolute',
                            left: `${progressPct}%`,
                            marginLeft: -6,
                            width: 12,
                            height: 12,
                            borderRadius: 6,
                            backgroundColor: effectiveAccent,
                          },
                          scrubThumbStyle,
                        ]}
                      />
                    </View>

                    <TouchableOpacity
                      onPress={() => void toggleFullscreenState()}
                      style={{ padding: 6 }}
                    >
                      <Ionicons
                        name={isFullscreen ? 'contract' : 'expand'}
                        size={18}
                        color="#fff"
                      />
                    </TouchableOpacity>
                  </View>
                </Animated.View>
              )}
            </View>
          )}

          {/* Old-App Style Floating Draggable 16:9 Corner Miniplayer */}
          {showMiniCard && (
            <View style={[StyleSheet.absoluteFillObject, { zIndex: 20 }]} pointerEvents="box-none">
              <TouchableOpacity
                activeOpacity={1}
                style={StyleSheet.absoluteFillObject}
                onPress={() => maximizePlayer()}
              />

              {isStreamLoading && (
                <View
                  pointerEvents="none"
                  style={[
                    StyleSheet.absoluteFillObject,
                    {
                      alignItems: 'center',
                      justifyContent: 'center',
                      backgroundColor: 'rgba(0,0,0,0.45)',
                    },
                  ]}
                >
                  <ActivityIndicator size="small" color={effectiveAccent} />
                </View>
              )}

              <TouchableOpacity
                onPress={() => {
                  saveCurrentProgress();
                  closePlayer();
                }}
                style={{
                  position: 'absolute',
                  top: 6,
                  right: 6,
                  padding: 6,
                  borderRadius: 12,
                  backgroundColor: 'rgba(0,0,0,0.7)',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <Ionicons name="close" size={16} color="#fff" />
              </TouchableOpacity>

              <TouchableOpacity
                onPress={() => togglePlayPause()}
                style={{
                  position: 'absolute',
                  bottom: 6,
                  right: 6,
                  padding: 6,
                  borderRadius: 12,
                  backgroundColor: 'rgba(0,0,0,0.7)',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <Ionicons
                  name={isPlaying ? 'pause' : 'play'}
                  size={16}
                  color="#fff"
                />
              </TouchableOpacity>
            </View>
          )}
        </Animated.View>
      </View>

      {/* Transparent Floating Mobile Header over scrolling Watch stream */}
      {showNativeWatchHeader && (
        <View
          pointerEvents="box-none"
          style={{
            position: 'absolute',
            top: Math.round(safeTop + 8),
            left: 0,
            right: 0,
            paddingHorizontal: headerGutter,
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            zIndex: 220,
          }}
        >
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <TouchableOpacity
              onPress={() => {
                closeAccountMenu();
                emitToWeb('NAV_BACK_REQUEST');
              }}
              activeOpacity={0.75}
              style={styles.nativeHeaderPill}
            >
              <FrostedBackdrop intensity={40} tintOpacity={0.4} />
              <Ionicons name="arrow-back" size={18} color="#f5f5f7" />
            </TouchableOpacity>
            <TouchableOpacity
              onPress={() => emitToWeb('HEADER_GO_HOME')}
              activeOpacity={0.8}
              style={{
                flexDirection: 'row',
                alignItems: 'flex-start',
                paddingHorizontal: 4,
                paddingVertical: 4,
              }}
            >
              <Text
                style={{
                  color: '#f5f5f7',
                  fontSize: 18,
                  fontWeight: '900',
                  letterSpacing: -0.9,
                  lineHeight: 24,
                  textShadowColor: 'rgba(0,0,0,0.48)',
                  textShadowOffset: { width: 0, height: 1 },
                  textShadowRadius: 6,
                }}
              >
                KAIZOKU
              </Text>
              <Text
                style={{
                  color: 'rgba(245,245,247,0.85)',
                  fontSize: 8.5,
                  fontWeight: '800',
                  letterSpacing: 0.35,
                  marginLeft: 2,
                  marginTop: 5,
                  textShadowColor: 'rgba(0,0,0,0.48)',
                  textShadowOffset: { width: 0, height: 1 },
                  textShadowRadius: 4,
                }}
              >
                TV
              </Text>
            </TouchableOpacity>
          </View>

          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <TouchableOpacity
              onPress={() => {
                closeAccountMenu();
                emitToWeb('HEADER_OPEN_SEARCH');
              }}
              activeOpacity={0.75}
              style={styles.nativeHeaderPill}
            >
              <FrostedBackdrop intensity={40} tintOpacity={0.4} />
              <Ionicons name="search" size={18} color="#f5f5f7" />
            </TouchableOpacity>
            <TouchableOpacity
              onPress={toggleAccountMenu}
              activeOpacity={0.75}
              style={styles.nativeHeaderPill}
            >
              <FrostedBackdrop intensity={40} tintOpacity={0.4} />
              {watchAvatarUri ? (
                <Image
                  source={{ uri: watchAvatarUri }}
                  onError={() => setHeaderAvatarFailed(true)}
                  style={{ width: 26, height: 26, borderRadius: 13 }}
                />
              ) : watchUserName ? (
                <View
                  style={{
                    width: 26,
                    height: 26,
                    borderRadius: 13,
                    backgroundColor: user ? '#4ade80' : '#02a9ff',
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  <Text style={{ color: '#080808', fontSize: 12, fontWeight: '800' }}>
                    {watchUserName.charAt(0).toUpperCase()}
                  </Text>
                </View>
              ) : (
                <Ionicons name="person-circle-outline" size={22} color="#f5f5f7" />
              )}
            </TouchableOpacity>
          </View>
        </View>
      )}

      {/* In-Player Smoked Glass Settings Sheet (inline overlay avoids Android Modal blur lag over video) */}
      {playerSettingsOpen && (
        <View
          style={[StyleSheet.absoluteFillObject, styles.sheetBackdrop, { zIndex: 320 }]}
          pointerEvents="box-none"
        >
          <Pressable style={StyleSheet.absoluteFill} onPress={() => setPlayerSettingsOpen(false)} />
          <View
            style={[
              styles.sheetCard,
              {
                backgroundColor: 'transparent',
                borderColor: 'rgba(255,255,255,0.18)',
                maxHeight: winHeight * 0.78,
                width: isFullscreen ? Math.min(440, winWidth * 0.82) : winWidth - 20,
                marginBottom: isFullscreen ? 0 : Math.max(insets.bottom, 12),
              },
            ]}
          >
            <FrostedBackdrop intensity={36} tintOpacity={0.78} />
            <View style={styles.sheetHeader}>
              {activeSettingsMenu !== 'main' ? (
                <TouchableOpacity
                  onPress={() => setActiveSettingsMenu('main')}
                  style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}
                >
                  <Ionicons name="arrow-back" size={18} color="#fff" />
                  <Text style={{ color: '#fff', fontSize: 15, fontWeight: '700' }}>
                    {activeSettingsMenu.toUpperCase()}
                  </Text>
                </TouchableOpacity>
              ) : (
                <Text style={{ color: '#fff', fontSize: 15.5, fontWeight: '800' }}>
                  Player Settings
                </Text>
              )}
              <TouchableOpacity onPress={() => setPlayerSettingsOpen(false)}>
                <Ionicons name="close" size={20} color="#9ca3af" />
              </TouchableOpacity>
            </View>

            <ScrollView style={{ paddingHorizontal: 16, paddingBottom: 18 }}>
              {activeSettingsMenu === 'main' && (
                <View style={{ gap: 2, paddingBottom: 14 }}>
                  <TouchableOpacity
                    onPress={() => {
                      const nextAudio = audio === 'sub' ? 'dub' : 'sub';
                      updateSessionAudio(nextAudio);
                      emitToWeb('PLAYER_NAVIGATE_EPISODE', {
                        animeId,
                        slug: romajiTitle.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'anime',
                        episode: episodeNumber,
                        audio: nextAudio,
                      });
                      setPlayerSettingsOpen(false);
                    }}
                    style={styles.sheetRow}
                  >
                    <View style={styles.sheetLeft}>
                      <Ionicons name="language-outline" size={18} color="#d4d4d8" />
                      <Text style={styles.sheetLabel}>Audio</Text>
                    </View>
                    <Text style={styles.sheetVal}>{audio.toUpperCase()}</Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    onPress={() => setActiveSettingsMenu('quality')}
                    style={styles.sheetRow}
                  >
                    <View style={styles.sheetLeft}>
                      <Ionicons name="options-outline" size={18} color="#d4d4d8" />
                      <Text style={styles.sheetLabel}>Quality</Text>
                    </View>
                    <Text style={styles.sheetVal}>
                      {currentQuality === -1
                        ? 'Auto'
                        : `${qualityLevels.find((q) => q.index === currentQuality)?.height || 'Auto'}p`}{' '}
                      ›
                    </Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    onPress={() => setActiveSettingsMenu('speed')}
                    style={styles.sheetRow}
                  >
                    <View style={styles.sheetLeft}>
                      <Ionicons name="speedometer-outline" size={18} color="#d4d4d8" />
                      <Text style={styles.sheetLabel}>Playback Speed</Text>
                    </View>
                    <Text style={styles.sheetVal}>{playbackSpeed}x ›</Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    onPress={() => setActiveSettingsMenu('subtitles')}
                    style={styles.sheetRow}
                  >
                    <View style={styles.sheetLeft}>
                      <Ionicons name="text-outline" size={18} color="#d4d4d8" />
                      <Text style={styles.sheetLabel}>Captions / Subtitles</Text>
                    </View>
                    <Text style={styles.sheetVal}>
                      {subtitlesEnabled ? selectedSubtitleLabel : 'Off'} ›
                    </Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    onPress={() => setActiveSettingsMenu('server')}
                    style={styles.sheetRow}
                  >
                    <View style={styles.sheetLeft}>
                      <Ionicons name="server-outline" size={18} color="#d4d4d8" />
                      <Text style={styles.sheetLabel}>Server</Text>
                    </View>
                    <Text style={styles.sheetVal}>{currentServer || 'Auto'} ›</Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    onPress={() => setActiveSettingsMenu('more')}
                    style={styles.sheetRow}
                  >
                    <View style={styles.sheetLeft}>
                      <Ionicons name="volume-high-outline" size={18} color="#d4d4d8" />
                      <Text style={styles.sheetLabel}>Audio Boost &amp; Toggles</Text>
                    </View>
                    <Text style={styles.sheetVal}>{audioBoost}% ›</Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    onPress={() => setActiveSettingsMenu('stats')}
                    style={styles.sheetRow}
                  >
                    <View style={styles.sheetLeft}>
                      <Ionicons name="stats-chart-outline" size={18} color="#d4d4d8" />
                      <Text style={styles.sheetLabel}>Stats for Nerds</Text>
                    </View>
                    <Text style={styles.sheetVal}>›</Text>
                  </TouchableOpacity>
                </View>
              )}

              {activeSettingsMenu === 'speed' && (
                <View style={{ gap: 4, paddingBottom: 14 }}>
                  {SPEED_OPTIONS.map((spd) => (
                    <TouchableOpacity
                      key={spd}
                      onPress={() => {
                        setPlaybackSpeed(spd);
                        applyPlaybackRate(spd);
                        setActiveSettingsMenu('main');
                      }}
                      style={styles.sheetRow}
                    >
                      <Text style={styles.sheetLabel}>{spd === 1 ? 'Normal (1x)' : `${spd}x`}</Text>
                      {playbackSpeed === spd && (
                        <Ionicons name="checkmark" size={18} color={effectiveAccent} />
                      )}
                    </TouchableOpacity>
                  ))}
                </View>
              )}

              {activeSettingsMenu === 'quality' && (
                <View style={{ gap: 4, paddingBottom: 14 }}>
                  {qualityLevels.map((lvl) => (
                    <TouchableOpacity
                      key={`${lvl.index}-${lvl.height}`}
                      onPress={() => {
                        setCurrentQuality(lvl.index);
                        if (lvl.fileUrl) postToWebView({ type: 'setSrc', value: lvl.fileUrl });
                        else postToWebView({ type: 'setQuality', value: lvl.index });
                        setActiveSettingsMenu('main');
                      }}
                      style={styles.sheetRow}
                    >
                      <Text style={styles.sheetLabel}>
                        {lvl.height === 'Auto' ? 'Auto' : `${lvl.height}p`}
                      </Text>
                      {currentQuality === lvl.index && (
                        <Ionicons name="checkmark" size={18} color={effectiveAccent} />
                      )}
                    </TouchableOpacity>
                  ))}
                </View>
              )}

              {activeSettingsMenu === 'subtitles' && (
                <View style={{ gap: 4, paddingBottom: 14 }}>
                  <TouchableOpacity
                    onPress={() => {
                      setSubtitlesEnabled(false);
                      subtitlesEnabledRef.current = false;
                      postToWebView({ type: 'setSubtitle', value: false, label: selectedSubtitleLabel });
                      setActiveSettingsMenu('main');
                    }}
                    style={styles.sheetRow}
                  >
                    <Text style={styles.sheetLabel}>Off</Text>
                    {!subtitlesEnabled && <Ionicons name="checkmark" size={18} color={effectiveAccent} />}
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
                        style={styles.sheetRow}
                      >
                        <Text style={styles.sheetLabel}>{label}</Text>
                        {subtitlesEnabled && selectedSubtitleLabel === label && (
                          <Ionicons name="checkmark" size={18} color={effectiveAccent} />
                        )}
                      </TouchableOpacity>
                    );
                  })}

                  <TouchableOpacity
                    onPress={() => setActiveSettingsMenu('substyle')}
                    style={[styles.sheetRow, { marginTop: 6, backgroundColor: '#242424' }]}
                  >
                    <Text style={styles.sheetLabel}>Subtitle Appearance</Text>
                    <Ionicons name="chevron-forward" size={17} color="#9ca3af" />
                  </TouchableOpacity>
                </View>
              )}

              {activeSettingsMenu === 'substyle' && (
                <View style={{ paddingTop: 10, paddingBottom: 14 }}>
                  <PlayerSlider
                    label="Font Size"
                    value={subStyle.fontSize}
                    min={2.5}
                    max={8}
                    step={0.5}
                    accentColor={effectiveAccent}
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
                    accentColor={effectiveAccent}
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
                    accentColor={effectiveAccent}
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
                <View style={{ gap: 4, paddingBottom: 14 }}>
                  {serversList.map((srv) => (
                    <TouchableOpacity
                      key={srv}
                      onPress={() => {
                        void handleServerSwitch(srv);
                        setPlayerSettingsOpen(false);
                      }}
                      style={styles.sheetRow}
                    >
                      <Text style={styles.sheetLabel}>{srv}</Text>
                      {srv.toLowerCase() === currentServer.toLowerCase() && (
                        <Ionicons name="checkmark" size={18} color={effectiveAccent} />
                      )}
                    </TouchableOpacity>
                  ))}
                </View>
              )}

              {activeSettingsMenu === 'more' && (
                <View style={{ paddingTop: 10, paddingBottom: 14 }}>
                  <PlayerSlider
                    label="Audio Boost"
                    value={audioBoost}
                    min={0}
                    max={250}
                    step={10}
                    accentColor={effectiveAccent}
                    formatValue={(v) => `${v}%`}
                    onChange={(v) => {
                      setAudioBoost(v);
                      updateNativeSettings({ audioBoost: v });
                      postToWebView({ type: 'setAudioBoost', value: v });
                    }}
                  />

                  <View style={styles.sheetRow}>
                    <Text style={styles.sheetLabel}>Autoplay Next Episode</Text>
                    <Switch
                      value={settings.autoplayNext}
                      onValueChange={(v) => updateNativeSettings({ autoplayNext: v })}
                    />
                  </View>

                  <View style={styles.sheetRow}>
                    <Text style={styles.sheetLabel}>Auto Skip Intro/Outro</Text>
                    <Switch
                      value={settings.autoSkipIntroOutro}
                      onValueChange={(v) => updateNativeSettings({ autoSkipIntroOutro: v })}
                    />
                  </View>

                  <View style={styles.sheetRow}>
                    <Text style={styles.sheetLabel}>Ambient Mode Glow</Text>
                    <Switch
                      value={Boolean(settings.ambientMode)}
                      onValueChange={(v) => updateNativeSettings({ ambientMode: v })}
                    />
                  </View>
                </View>
              )}

              {activeSettingsMenu === 'stats' && (
                <View style={{ gap: 10, paddingVertical: 10 }}>
                  <Text style={styles.statText}>Format: {mediaStats?.format || 'HLS'}</Text>
                  <Text style={styles.statText}>
                    Resolution: {mediaStats?.height ? `${mediaStats.height}p` : 'Unknown'}
                  </Text>
                  <Text style={styles.statText}>
                    Bitrate:{' '}
                    {mediaStats?.bitrate
                      ? `${Math.round(mediaStats.bitrate / 1000)} kbps`
                      : 'Adaptive'}
                  </Text>
                  <Text style={styles.statText}>
                    Duration: {formatClock(mediaStats?.duration || duration)}
                  </Text>
                  <Text style={styles.statText}>
                    Server: {currentServer || 'Auto'} ({audio.toUpperCase()})
                  </Text>
                </View>
              )}
            </ScrollView>
          </View>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  playerContainer: {
    position: 'absolute',
    backgroundColor: '#000',
    overflow: 'hidden',
    zIndex: 180,
  },
  nativeHeaderPill: {
    width: 44,
    height: 44,
    borderRadius: 22,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.18)',
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  centerBox: {
    ...StyleSheet.absoluteFillObject,
    alignItems: 'center',
    justifyContent: 'center',
  },
  seekRippleArc: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    width: '44%',
    backgroundColor: 'rgba(255,255,255,0.16)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  speedPill: {
    position: 'absolute',
    top: 12,
    alignSelf: 'center',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.16)',
    overflow: 'hidden',
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: 999,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  skipPill: {
    position: 'absolute',
    right: 12,
    backgroundColor: '#ffffff',
    paddingHorizontal: 13,
    paddingVertical: 7,
    borderRadius: 999,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    elevation: 8,
  },
  unlockBtn: {
    position: 'absolute',
    top: 12,
    right: 12,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.16)',
    overflow: 'hidden',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 6,
    paddingTop: 4,
  },
  topIconBtn: {
    padding: 7,
  },
  centerRow: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 30,
  },
  skipCircle: {
    width: 42,
    height: 42,
    borderRadius: 21,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.16)',
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  playCircle: {
    width: 56,
    height: 56,
    borderRadius: 28,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.18)',
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  bottomBar: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 10,
    paddingBottom: 4,
  },
  clockLabel: {
    color: '#fff',
    fontSize: 11,
    fontWeight: '700',
  },
  sheetBackdrop: {
    flex: 1,
    justifyContent: 'flex-end',
    alignItems: 'center',
    backgroundColor: 'rgba(0,0,0,0.6)',
  },
  sheetCard: {
    borderRadius: kaizoku_RADII.panel,
    borderWidth: 1,
    overflow: 'hidden',
  },
  sheetHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 13,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(255,255,255,0.08)',
  },
  sheetRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 8,
    paddingVertical: 12,
    borderRadius: 10,
  },
  sheetLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  sheetLabel: {
    color: '#f4f4f5',
    fontSize: 13.5,
    fontWeight: '600',
  },
  sheetVal: {
    color: '#a1a1aa',
    fontSize: 13,
    fontWeight: '600',
  },
  statText: {
    color: '#d4d4d8',
    fontSize: 13,
  },
});
