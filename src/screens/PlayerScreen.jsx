import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  View, Text, StyleSheet, TouchableOpacity, ScrollView, Image,
  Dimensions, ActivityIndicator, StatusBar, Alert, Modal, BackHandler, TouchableWithoutFeedback,
  LayoutAnimation, UIManager, Platform, Switch, Animated, AppState, PanResponder, useWindowDimensions, NativeModules, DeviceEventEmitter
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import * as ScreenOrientation from 'expo-screen-orientation';
import * as NavigationBar from 'expo-navigation-bar';

if (Platform.OS === 'android' && UIManager.setLayoutAnimationEnabledExperimental) {
  UIManager.setLayoutAnimationEnabledExperimental(true);
}
import { WebView } from 'react-native-webview';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { navigate } from '../navigation/RootNavigation';
import { AnimatedShimmer } from '../components/SharedComponents';
import { TMDB_API_KEY, tmdbFetch, saveToHistory, updateProgress, getPlayerPrefs, savePlayerPrefs, getList, saveToList, removeFromList } from '../data/constants';
import { usePlayer } from '../context/PlayerContext';
import { useAuth } from '../context/AuthContext';
import { saveHistoryToCloud, updateProgressInCloud, saveListToCloud, removeFromListCloud, getReactionState, toggleReaction } from '../api/firestore';
import { fetchAniListCommentsPreview } from '../api/anilist';
import { scrapeSearch } from '../api/scrapers/search.scraper';
import { scrapeWatch } from '../api/scrapers/watch.scraper';
import { extractStreamUrl, extractVidstream } from '../api/extractors';
import CommentsSheet from './CommentsSheet';

// Safe PiP helpers — expo-pip requires a native build; guard so Expo Go never crashes
let enterNativePip = null;
let useIsInPip = () => ({ isInPipMode: false });
let setPipParams = null;
try {
  const ExpoPip = require('expo-pip');
  if (ExpoPip && ExpoPip.enterPipMode) enterNativePip = ExpoPip.enterPipMode;
  if (ExpoPip && ExpoPip.useIsInPip) useIsInPip = ExpoPip.useIsInPip;
  if (ExpoPip && ExpoPip.setPictureInPictureParams) setPipParams = ExpoPip.setPictureInPictureParams;
} catch (_) { /* native module not available in this build */ }

const safePip = (opts) => { try { enterNativePip && enterNativePip(opts); } catch (_) { } };
const safeSetPipParams = (opts) => { try { setPipParams && setPipParams(opts); } catch (_) { } };

const { width } = Dimensions.get('window');
const { PipActions } = NativeModules;
const TMDB_KEY = TMDB_API_KEY;

// Scraping runs locally on-device — no hosted proxy server needed
const EPISODES_PER_PAGE = 25;
// Preferred server order (from API: VidPlay-1, HD-1, Vidstream-2, VidCloud-1)
// Server preference order — names must match what anikoto returns in the AJAX server list
const PREFERRED_SERVERS = ['HD-2', 'MegaPlay', 'Vidstream', 'VidPlay', 'HD-1', 'VidCloud', 'Kiwi Stream'];
// Also check these substrings to match partial server names (case-insensitive)
const PREFERRED_SERVER_PATTERNS = ['hd-2', 'megaplay', 'vidstream', 'vidplay', 'hd-1', 'vidcloud', 'kiwi'];

// Check if saved progress represents a completed episode so going back starts from the beginning
const isProgressCompleted = (progress, duration) => {
  if (!progress || progress <= 0) return false;
  if (!duration || duration <= 0) return false;
  return (duration - progress <= 5) || (progress / duration >= 0.99);
};

// Prefetch next episode stream link 7 minutes before the current episode ends
const PREFETCH_LEAD_SECONDS = 7 * 60;
const PREFETCH_TTL_MS = 15 * 60 * 1000;

// ─── Episode Card (matches web EpisodeCard) ──────────────────────────────────
function EpisodeCard({ ep, isActive, coverImage, onPress }) {
  const epNum = ep.absolute_episode_number || ep.episode_number;
  return (
    <TouchableOpacity
      onPress={onPress}
      activeOpacity={0.8}
      style={[S.epCard, isActive && S.epCardActive]}
    >
      {/* Thumbnail */}
      <View style={S.epThumb}>
        <Image
          source={{ uri: ep._tvdbImage || (ep.still_path ? `https://tmdb-proxy.bgtoons.workers.dev/t/p/w300${ep.still_path}` : coverImage) }}
          style={StyleSheet.absoluteFill}
          resizeMode="cover"
          onError={() => { }}
        />
        <View style={[S.epNumBadge, isActive && S.epNumBadgeActive]}>
          <Text style={[S.epNumText, isActive && S.epNumTextActive]}>E{epNum}</Text>
        </View>
        <View style={S.epDuration}>
          <Text style={S.epDurationText}>{ep.runtime ? `${ep.runtime}m` : '24m'}</Text>
        </View>
        {isActive && (
          <View style={S.playingOverlay}>
            <View style={{ flexDirection: 'row', gap: 3, alignItems: 'flex-end', height: 14 }}>
              {[0, 150, 300].map(delay => (
                <View key={delay} style={S.playBar} />
              ))}
            </View>
          </View>
        )}
      </View>
      {/* Info */}
      <View style={S.epInfo}>
        <Text style={[S.epTitle, isActive && S.epTitleActive]} numberOfLines={1}>
          {ep.name || `Episode ${epNum}`}
        </Text>
        <Text style={S.epOverview} numberOfLines={3}>
          {ep.overview || 'No synopsis available for this episode.'}
        </Text>
      </View>
    </TouchableOpacity>
  );
}

const getTimeAgo = (dateString) => {
  if (!dateString) return '3 days ago';
  const diffTime = Math.abs(new Date() - new Date(dateString));
  const diffDays = Math.floor(diffTime / (1000 * 60 * 60 * 24));

  if (diffDays < 30) {
    return diffDays === 0 ? 'Today' : `${diffDays} day${diffDays !== 1 ? 's' : ''} ago`;
  }
  const diffMonths = Math.floor(diffDays / 30);
  if (diffMonths < 12) {
    return `${diffMonths} month${diffMonths !== 1 ? 's' : ''} ago`;
  }
  const diffYears = Math.floor(diffDays / 365);
  return `${diffYears} year${diffYears !== 1 ? 's' : ''} ago`;
};

function VideoReleaseCard({ anime, onPress }) {
  return (
    <View style={S.releaseCard}>
      <TouchableOpacity onPress={onPress} style={S.releaseThumbnail} activeOpacity={0.85}>
        <Image source={{ uri: anime.image }} style={StyleSheet.absoluteFill} resizeMode="cover" />
        <LinearGradient
          colors={['rgba(0,0,0,0.2)', 'transparent', 'rgba(0,0,0,0.3)']}
          style={StyleSheet.absoluteFill}
        />
        <View style={S.releasePlayCircle}>
          <Ionicons name="play" size={13} color="#fff" />
        </View>
        {anime.ep && (
          <View style={S.releaseEpBadge}>
            <Text style={S.releaseEpBadgeText}>{anime.ep.replace('Episode ', 'Ep ')}</Text>
          </View>
        )}
      </TouchableOpacity>
      <TouchableOpacity onPress={onPress} style={S.releaseInfoRow} activeOpacity={0.8}>
        <Image source={{ uri: anime.avatar || anime.image }} style={S.releaseAvatar} />
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={S.releaseEpLabel}>{anime.ep}</Text>
          <Text style={S.releaseTitle} numberOfLines={1}>{anime.title}</Text>
          <Text style={S.releaseTime}>{anime.time || 'Recently'}</Text>
        </View>
      </TouchableOpacity>
    </View>
  );
}

function SettingsSlider({ label, value, min, max, step, onChange, formatValue }) {
  const [width, setWidth] = useState(1);
  const startValRef = useRef(value);

  const panResponder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderGrant: (evt) => {
        const { locationX } = evt.nativeEvent;
        const initialVal = calcValue(locationX);
        startValRef.current = initialVal;
        onChange(initialVal);
      },
      onPanResponderMove: (evt, gestureState) => {
        const deltaPercentage = gestureState.dx / width;
        const deltaVal = deltaPercentage * (max - min);
        let newVal = startValRef.current + deltaVal;
        newVal = Math.max(min, Math.min(max, newVal));
        if (step) {
          newVal = parseFloat((Math.round(newVal / step) * step).toFixed(3));
        }
        onChange(newVal);
      },
      onPanResponderRelease: () => { }
    })
  ).current;

  const calcValue = (x) => {
    const clampedX = Math.max(0, Math.min(width, x));
    const p = clampedX / width;
    let newVal = min + p * (max - min);
    if (step) {
      newVal = parseFloat((Math.round(newVal / step) * step).toFixed(3));
    }
    return newVal;
  };

  const percentage = (value - min) / (max - min);

  return (
    <View style={{ marginBottom: 24 }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginBottom: 12 }}>
        <Text style={{ color: '#fff', fontSize: 13, fontWeight: '500' }}>{label}</Text>
        <Text style={{ color: '#d1d5db', fontSize: 13 }}>{formatValue ? formatValue(value) : value}</Text>
      </View>
      <View
        style={{ width: '100%', height: 24, justifyContent: 'center' }}
        onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
        {...panResponder.panHandlers}
      >
        <View style={{ width: '100%', height: 4, backgroundColor: '#333', borderRadius: 2 }} pointerEvents="none">
          <View style={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: `${percentage * 100}%`, backgroundColor: '#fff', borderRadius: 2 }} />
          <View style={{ position: 'absolute', left: `${percentage * 100}%`, width: 16, height: 16, borderRadius: 8, backgroundColor: '#fff', top: -6, marginLeft: -8, elevation: 3 }} />
        </View>
      </View>
    </View>
  );
}

const PlayerScreenInner = () => {
  const insets = useSafeAreaInsets();
  const insetsRef = useRef(insets);
  useEffect(() => { insetsRef.current = insets; }, [insets]);
  const { playerState, close, play, prefs, updatePrefs, minimize, maximize } = usePlayer();
  const { isActive, data, isMinimized } = playerState;
  const { user } = useAuth();

  // True while the OS has shrunk us into the native PiP bubble (false in Expo Go)
  const { isInPipMode: isInPip } = useIsInPip();

  const {
    animeId,
    animeTitle,
    coverImage,
    bannerImage,
    nativeTitle,
    synonyms = [],
    description,
    genres = [],
    idMal,
    episodes: passedEpisodes = [],
    episodeIndex = 0,
    relations = [],
    recommendations = [],
  } = data;

  // ── ALL STATE & REFS — declared before any useEffect that references them ──────────────────

  const [currentEpIdx, setCurrentEpIdx] = useState(episodeIndex);
  const [episodes, setEpisodes] = useState(passedEpisodes || []);

  const fallbackAttemptedRef = useRef(null);
  const prevAnimeKeyRef = useRef(`${data.animeId || ''}:${data.episodeIndex || 0}`);

  useEffect(() => {
    setEpisodes(data.episodes || []);
  }, [data.episodes]);

  useEffect(() => {
    if (animeId && fallbackAttemptedRef.current !== animeId && (!episodes || episodes.length === 0)) {
      fallbackAttemptedRef.current = animeId;
      const fetchFallbackData = async () => {
        try {
          // ── Step 1: Query ani.zip (authoritative mapping & episode list) ──
          let aniZipData = null;
          let aniZipTmdbId = null;
          let aniZipEpisodes = [];

          try {
            const aniZipRes = await fetch(`https://api.ani.zip/mappings?anilist_id=${animeId}`);
            if (aniZipRes.ok) {
              aniZipData = await aniZipRes.json();
              const rawId = aniZipData?.mappings?.themoviedb_id;
              aniZipTmdbId = rawId ? parseInt(rawId, 10) : null;

              const rawEps = Object.values(aniZipData?.episodes || {})
                .filter(ep => ep && ep.episode && !isNaN(parseInt(ep.episode, 10)) && parseInt(ep.episode, 10) > 0)
                .sort((a, b) => parseInt(a.episode, 10) - parseInt(b.episode, 10));

              if (rawEps.length > 0) {
                aniZipEpisodes = rawEps.map(ep => ({
                  id: ep.tvdbId || ep.anidbEid || `ep-${ep.episode}`,
                  name: ep.title?.en || ep.title?.['x-jat'] || ep.title?.ja || `Episode ${ep.episode}`,
                  episode_number: parseInt(ep.episode, 10),
                  absolute_episode_number: ep.absoluteEpisodeNumber || parseInt(ep.episode, 10),
                  season_number: ep.seasonNumber != null ? parseInt(ep.seasonNumber, 10) : null,
                  air_date: ep.airDate || ep.airdate || '',
                  still_path: null,
                  _tvdbImage: ep.image || null,
                  overview: ep.overview || ep.summary || '',
                  runtime: ep.runtime || ep.length || null,
                }));
              }
            }
          } catch (aniZipErr) {
            console.log('[PlayerFallback] ani.zip lookup failed:', aniZipErr?.message);
          }

          // ── Step 2: Fetch AniList media details if needed ──
          let episodeCount = null;
          let nextAiringEpisode = null;
          let aniYear = null;
          let possibleTitles = [animeTitle].filter(Boolean).map(t => t.toLowerCase().trim());

          try {
            const DETAILS_QUERY = `
              query ($id: Int) {
                Media (id: $id, type: ANIME) {
                  id title { romaji english native } synonyms startDate { year month day }
                  episodes nextAiringEpisode { episode }
                }
              }
            `;
            const res = await fetch('https://graphql.anilist.co', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
              body: JSON.stringify({ query: DETAILS_QUERY, variables: { id: parseInt(animeId, 10) } }),
            });
            const json = await res.json();
            if (json.data?.Media) {
              const m = json.data.Media;
              const fetchedTitle = m.title?.english || m.title?.romaji;
              if (fetchedTitle) possibleTitles.push(fetchedTitle.toLowerCase().trim());
              if (m.title?.native) possibleTitles.push(m.title.native.toLowerCase().trim());
              if (m.synonyms) m.synonyms.forEach(s => possibleTitles.push(s.toLowerCase().trim()));
              episodeCount = m.episodes;
              nextAiringEpisode = m.nextAiringEpisode?.episode;
              aniYear = m.startDate?.year;
            }
          } catch (alErr) {
            console.log('[PlayerFallback] AniList query failed:', alErr?.message);
          }

          // ── Step 3: Resolve TMDB show details ──
          let tmdbId = aniZipTmdbId;
          let tvData = null;

          try {
            if (tmdbId) {
              const tvRes = await tmdbFetch(`https://api.themoviedb.org/3/tv/${tmdbId}?api_key=${TMDB_KEY}`);
              tvData = await tvRes.json();
            } else if (animeTitle) {
              const searchRes = await tmdbFetch(`https://api.themoviedb.org/3/search/tv?api_key=${TMDB_KEY}&query=${encodeURIComponent(animeTitle)}`);
              const searchData = await searchRes.json();
              if (searchData.results?.length > 0) {
                let bestShow = searchData.results[0];
                let bestScore = -1;
                searchData.results.forEach(r => {
                  const rName = (r.name || r.original_name || '').toLowerCase().trim();
                  let score = 0;
                  if (possibleTitles.includes(rName)) score += 10;
                  else if (possibleTitles.some(t => t.includes(rName) || rName.includes(t))) score += 5;
                  if (r.origin_country?.includes('JP')) score += 5;
                  if (aniYear && r.first_air_date?.startsWith(String(aniYear))) score += 5;
                  if (score > bestScore) { bestScore = score; bestShow = r; }
                });
                tmdbId = bestShow.id;
                const tvRes = await tmdbFetch(`https://api.themoviedb.org/3/tv/${tmdbId}?api_key=${TMDB_KEY}`);
                tvData = await tvRes.json();
              }
            }
          } catch (tmdbErr) {
            console.log('[PlayerFallback] TMDB show lookup failed:', tmdbErr?.message);
          }

          // ── Step 4: Fetch TMDB episodes ──
          const seasons = tvData?.seasons?.filter(s => s.season_number > 0) || [];
          let tmdbEps = [];

          if (tmdbId && seasons.length > 0) {
            try {
              const firstAniEp = aniZipEpisodes[0];
              const aniSeasonNumber = firstAniEp?.season_number;
              const firstAbsoluteNumber = firstAniEp?.absolute_episode_number;
              const hasExactSeason = aniSeasonNumber != null && seasons.some(s => s.season_number === aniSeasonNumber);

              if (hasExactSeason) {
                const targetSeason = aniSeasonNumber;
                const startIndex = seasons.findIndex(s => s.season_number === targetSeason);
                const seasonsToFetch = [];
                let accumulated = 0;
                const expectedEps = episodeCount || aniZipEpisodes.length;
                if (startIndex !== -1) {
                  for (let i = startIndex; i < seasons.length; i++) {
                    seasonsToFetch.push(seasons[i].season_number);
                    accumulated += seasons[i].episode_count;
                    if (expectedEps && accumulated >= expectedEps - 2) break;
                  }
                } else {
                  seasonsToFetch.push(targetSeason);
                }

                const seasonResults = await Promise.all(
                  seasonsToFetch.map(sn => tmdbFetch(`https://api.themoviedb.org/3/tv/${tmdbId}/season/${sn}?api_key=${TMDB_KEY}`).then(r => r.json()))
                );
                seasonResults.forEach(sd => { if (sd.episodes) tmdbEps = tmdbEps.concat(sd.episodes); });

              } else if (firstAbsoluteNumber && firstAbsoluteNumber > 1 && seasons.length === 1) {
                const s1Res = await tmdbFetch(`https://api.themoviedb.org/3/tv/${tmdbId}/season/${seasons[0].season_number}?api_key=${TMDB_KEY}`);
                const s1Data = await s1Res.json();
                const s1Eps = s1Data.episodes || [];
                const expectedCount = episodeCount || aniZipEpisodes.length || 24;
                const startIdx = s1Eps.findIndex(ep => ep.episode_number === firstAbsoluteNumber);
                if (startIdx !== -1) {
                  tmdbEps = s1Eps.slice(startIdx, startIdx + expectedCount);
                }
              }
            } catch (tmdbEpErr) {
              console.log('[PlayerFallback] TMDB episodes fetch error:', tmdbEpErr?.message);
            }
          }

          // ── Step 5: Merge ani.zip and TMDB episodes ──
          let finalEpisodes = [];
          if (aniZipEpisodes.length > 0) {
            finalEpisodes = aniZipEpisodes.map((aEp, idx) => {
              const tmdbMatch = tmdbEps[idx] || tmdbEps.find(t => t.episode_number === aEp.episode_number || t.episode_number === aEp.absolute_episode_number);
              return {
                id: tmdbMatch?.id || aEp.id || `ep-${idx + 1}`,
                name: aEp.name || tmdbMatch?.name || `Episode ${idx + 1}`,
                episode_number: idx + 1,
                absolute_episode_number: idx + 1,
                air_date: aEp.air_date || tmdbMatch?.air_date || '',
                still_path: tmdbMatch?.still_path || null,
                _tvdbImage: aEp._tvdbImage || null,
                overview: aEp.overview || tmdbMatch?.overview || '',
                runtime: aEp.runtime || tmdbMatch?.runtime || null,
              };
            });
          } else if (tmdbEps.length > 0) {
            finalEpisodes = tmdbEps.map((ep, idx) => ({
              ...ep,
              id: ep.id || `ep-${idx + 1}`,
              episode_number: idx + 1,
              absolute_episode_number: idx + 1,
            }));
          }

          if (finalEpisodes.length === 0) {
            const fallbackCount = nextAiringEpisode ? nextAiringEpisode - 1 : (episodeCount || 0);
            if (fallbackCount > 0) {
              finalEpisodes = Array.from({ length: fallbackCount }).map((_, i) => ({
                id: `dummy-${i + 1}`,
                name: `Episode ${i + 1}`,
                episode_number: i + 1,
                absolute_episode_number: i + 1,
              }));
            }
          }

          if (finalEpisodes.length > 0) {
            setEpisodes(finalEpisodes);
          }
        } catch (err) {
          console.log('[PlayerFallback] error:', err);
        }
      };
      fetchFallbackData();
    }
  }, [animeId, episodes]);
  const [activeTab, setActiveTab] = useState('Episodes');
  const [streamUrl, setStreamUrl] = useState(null);
  const [isStreamLoading, setIsStreamLoading] = useState(true);
  const [isVideoLoading, setIsVideoLoading] = useState(true);
  const [mediaStats, setMediaStats] = useState(null);

  // Native JSX Player states
  const [isPlaying, setIsPlaying] = useState(false);

  useEffect(() => {
    if (Platform.OS === 'android' && PipActions) {
      PipActions.updatePipActions(isPlaying);
    }
  }, [isPlaying]);

  useEffect(() => {
    if (Platform.OS !== 'android' || !PipActions) return;
    const subscription = DeviceEventEmitter.addListener('onPipAction', (action) => {
      if (!webviewRef.current) return;
      if (action === 'play') {
        webviewRef.current.postMessage(JSON.stringify({ type: 'play' }));
      } else if (action === 'pause') {
        webviewRef.current.postMessage(JSON.stringify({ type: 'pause' }));
      } else if (action === 'prev') {
        webviewRef.current.postMessage(JSON.stringify({ type: 'seekBy', value: -10 }));
      } else if (action === 'next') {
        webviewRef.current.postMessage(JSON.stringify({ type: 'seekBy', value: 10 }));
      }
    });
    return () => subscription.remove();
  }, []);

  const [isBuffering, setIsBuffering] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [bufferedTime, setBufferedTime] = useState(0);
  const [showSkip, setShowSkip] = useState(false);
  const [skipTarget, setSkipTarget] = useState(0);
  const [skipText, setSkipText] = useState("");
  const [isControlsVisible, setIsControlsVisible] = useState(true);
  const controlsOpacity = useRef(new Animated.Value(1)).current;

  const [isLocked, setIsLocked] = useState(false);
  const isLockedRef = useRef(false);

  // Stream animation translation for smooth swipe up/down transitions
  const streamTranslateY = useRef(new Animated.Value(0)).current;
  const streamScale = useRef(new Animated.Value(1)).current;

  const [availableSubtitles, setAvailableSubtitles] = useState([]);
  const [selectedSubtitleLabel, setSelectedSubtitleLabel] = useState('English');
  const selectedSubtitleRef = useRef('English');

  const [introData, setIntroData] = useState(null);
  const [outroData, setOutroData] = useState(null);

  useEffect(() => {
    Animated.timing(controlsOpacity, {
      toValue: isControlsVisible ? 1 : 0,
      duration: 250,
      useNativeDriver: true,
    }).start();
  }, [isControlsVisible]);

  const [isScrubbing, setIsScrubbing] = useState(false);
  const [scrubTime, setScrubTime] = useState(0);
  const isScrubbingRef = useRef(false);
  const durationRef = useRef(0);
  const lastSkippedTargetRef = useRef(0);

  // Mutable refs for PiP / AppState / async closures — always read current values without stale closure
  const isPlayingRef = useRef(false);
  const isBufferingRef = useRef(false);
  const streamUrlRef = useRef(null);
  const isStreamLoadingRef = useRef(true);
  const chosenAllSourcesRef = useRef([]);
  const chosenRefererRef = useRef('');
  const chosenTracksRef = useRef([]);
  const refererBaseRef = useRef('https://anikoto.net/');
  const animeIdRef = useRef(animeId);
  animeIdRef.current = animeId;
  const currentEpIdxRef = useRef(currentEpIdx);
  currentEpIdxRef.current = currentEpIdx;
  const episodesRef = useRef(episodes);
  episodesRef.current = episodes;
  const synonymsRef = useRef(synonyms);
  synonymsRef.current = synonyms;
  const userUidRef = useRef(user?.uid || null);
  userUidRef.current = user?.uid || null;
  const currentServerRef = useRef('');
  const preferredServerRef = useRef(prefs?.preferredServer || null);
  const playbackSpeedRef = useRef(1);
  const subStyleRef = useRef({ fontSize: 4.5, bgOpacity: 0, blur: 0 });
  const prefsAutoPlayRef = useRef(false);
  prefsAutoPlayRef.current = !!prefs.autoPlay;
  const autoPlayNextEpisodeRef = useRef(false);
  const streamRequestIdRef = useRef(0);
  const changeEpSeqRef = useRef(0);
  const hasEndedCurrentEpRef = useRef(false);
  const isControlsVisibleRef = useRef(true);
  const lastTapRef = useRef(0);
  const singleTapTimerRef = useRef(null);
  const resolvedSlugRef = useRef(null);
  const prefetchedEpisodeRef = useRef(null);
  const prefetchInFlightRef = useRef(null);
  const prefetchSeqRef = useRef(0);
  const prefetchAttemptedKeyRef = useRef(null);
  const usedPrefetchRef = useRef(false);
  const prefetchFallbackRetriedRef = useRef(false);
  const buildPlayerHTMLRef = useRef(null);

  // Progress bar animated scale for scrub dot
  const scrubDotScale = useRef(new Animated.Value(1)).current;

  // Progressive skip states
  const [skipAccumulator, setSkipAccumulator] = useState(0);
  const skipTimeoutRef = useRef(null);
  let controlsHideTimeout = useRef(null);

  const dubFailCountRef = useRef(0);

  // Hold-to-2x speed
  const [isHoldingSpeed, setIsHoldingSpeed] = useState(false);
  const isHoldingSpeedRef = useRef(false);
  const longPressTimerRef = useRef(null);

  // Save current playback progress helper (local + cloud)
  const saveCurrentProgress = useCallback(async (explicitTime = null, explicitDuration = null) => {
    if (explicitTime === null && hasEndedCurrentEpRef.current) return;
    const aid = animeIdRef.current;
    const epIdx = currentEpIdxRef.current;
    const uid = userUidRef.current;
    const t = explicitTime !== null ? explicitTime : (progressRef.current?.time ?? 0);
    const d = explicitDuration !== null ? explicitDuration : (progressRef.current?.duration ?? 0);
    if (t > 1 && aid) {
      if (d > 0 && isProgressCompleted(t, d)) return;
      await updateProgress({ animeId: aid, episodeIndex: epIdx, progress: t, duration: d });
      if (uid) {
        updateProgressInCloud(uid, aid, epIdx, t, d).catch(() => { });
      }
    }
  }, []);

  const stopAndClearStream = useCallback(() => {
    streamRequestIdRef.current += 1;
    if (webviewRef.current) {
      try {
        webviewRef.current.injectJavaScript(`
          try {
            var v = document.getElementById('vid') || document.querySelector('video');
            if (v) {
              v.pause();
              v.muted = true;
              v.removeAttribute('src');
              v.load();
            }
          } catch(e) {}
          true;
        `);
        webviewRef.current.postMessage(JSON.stringify({ type: 'pause' }));
      } catch (_) { }
    }
    setStreamUrl(null);
    streamUrlRef.current = null;
    setStreamData(null);
    setIsStreamLoading(true);
    isStreamLoadingRef.current = true;
    setIsVideoLoading(true);
    setIsPlaying(false);
    isPlayingRef.current = false;
    setIsBuffering(false);
    isBufferingRef.current = false;
    setIntroData(null);
    setOutroData(null);
    setShowSkip(false);
    setBufferedTime(0);
    setDuration(0);
    setCurrentTime(0);
    setScrubTime(0);
    durationRef.current = 0;
    progressRef.current = { time: 0, duration: 0 };
    lastSkippedTargetRef.current = 0;
    hasEndedCurrentEpRef.current = false;
    chosenAllSourcesRef.current = [];
    chosenTracksRef.current = [];
    usedPrefetchRef.current = false;
    prefetchFallbackRetriedRef.current = false;
    setAvailableSubtitles([]);
    setMediaStats(null);
    setQualityLevels([{ height: 'Auto', index: -1 }]);
    setCurrentQuality(-1);
  }, []);

  const invalidatePrefetch = useCallback(() => {
    prefetchSeqRef.current += 1;
    prefetchedEpisodeRef.current = null;
    prefetchInFlightRef.current = null;
    prefetchAttemptedKeyRef.current = null;
  }, []);

  // Reset player state when play() is invoked for a different anime or episode index
  useEffect(() => {
    const nextKey = `${data.animeId || ''}:${data.episodeIndex || 0}`;
    if (prevAnimeKeyRef.current !== nextKey) {
      saveCurrentProgress();
      stopAndClearStream();
      invalidatePrefetch();
      if (prevAnimeKeyRef.current.split(':')[0] !== String(data.animeId || '')) {
        fallbackAttemptedRef.current = null;
        resolvedSlugRef.current = null;
      }
      prevAnimeKeyRef.current = nextKey;
      setCurrentEpIdx(data.episodeIndex || 0);
    }
  }, [data.animeId, data.episodeIndex, saveCurrentProgress, stopAndClearStream, invalidatePrefetch]);

  // Load saved watch position from history on mount / episode change
  useEffect(() => {
    let isMounted = true;
    const loadSavedProgress = async () => {
      progressRef.current = { time: 0, duration: 0 };
      try {
        const { getHistory } = require('../data/constants');
        const h = await getHistory();
        const epIdx = data.episodeIndex !== undefined ? data.episodeIndex : currentEpIdxRef.current;
        const existing = h.find(x => String(x.animeId) === String(data.animeId) && String(x.episodeIndex) === String(epIdx));
        if (existing && existing.progress > 0 && !isProgressCompleted(existing.progress, existing.duration) && isMounted) {
          progressRef.current = { time: existing.progress, duration: existing.duration || 0 };
          setCurrentTime(existing.progress);
          if (existing.duration) {
            setDuration(existing.duration);
            durationRef.current = existing.duration;
          }
        }
      } catch (e) { }
    };
    if (data?.animeId) {
      loadSavedProgress();
    }
    return () => { isMounted = false; };
  }, [data?.animeId, data?.episodeIndex]);

  const applyPlaybackRate = (rate) => {
    if (webviewRef.current) {
      webviewRef.current.postMessage(JSON.stringify({ type: 'setSpeed', value: rate }));
    }
  };

  const showControls = () => {
    setIsControlsVisible(true);
    isControlsVisibleRef.current = true;
    if (controlsHideTimeout.current) clearTimeout(controlsHideTimeout.current);
    if (isPlayingRef.current) {
      controlsHideTimeout.current = setTimeout(() => {
        setIsControlsVisible(false);
        isControlsVisibleRef.current = false;
      }, 2500);
    }
  };

  const hideControls = () => {
    if (controlsHideTimeout.current) clearTimeout(controlsHideTimeout.current);
    setIsControlsVisible(false);
    isControlsVisibleRef.current = false;
  };

  const togglePlayPause = (forceState) => {
    if (webviewRef.current) {
      if (forceState === true) {
        webviewRef.current.postMessage(JSON.stringify({ type: 'play' }));
        setIsPlaying(true);
        isPlayingRef.current = true;
      } else if (forceState === false) {
        webviewRef.current.postMessage(JSON.stringify({ type: 'pause' }));
        setIsPlaying(false);
        isPlayingRef.current = false;
        saveCurrentProgress();
      } else {
        if (isPlayingRef.current) {
          webviewRef.current.postMessage(JSON.stringify({ type: 'pause' }));
          setIsPlaying(false);
          isPlayingRef.current = false;
          saveCurrentProgress();
        } else {
          webviewRef.current.postMessage(JSON.stringify({ type: 'play' }));
          setIsPlaying(true);
          isPlayingRef.current = true;
        }
      }
    }
    showControls();
  };

  const skipBy = (seconds) => {
    const dur = durationRef.current || duration || 0;
    const baseTime = progressRef.current?.time || currentTime;
    const newTime = Math.max(0, Math.min(dur, baseTime + seconds));
    lastSeekTimeRef.current = Date.now();
    setCurrentTime(newTime);
    setScrubTime(newTime);
    if (webviewRef.current) {
      webviewRef.current.injectJavaScript(`
        try {
          var v = document.getElementById('vid') || document.querySelector('video');
          if (v) {
            v.currentTime = ${newTime};
          }
        } catch(e) {}
        true;
      `);
      webviewRef.current.postMessage(JSON.stringify({ type: 'seekBy', value: seconds }));
    }
    showControls();
  };

  const formatTime = (s) => {
    if (!s || isNaN(s) || s < 0) return '0:00';
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const x = Math.floor(s % 60);
    const secStr = x < 10 ? `0${x}` : `${x}`;
    if (h > 0) {
      const minStr = m < 10 ? `0${m}` : `${m}`;
      return `${h}:${minStr}:${secStr}`;
    }
    return `${m}:${secStr}`;
  };

  const handleProgressiveSkip = (seconds) => {
    setSkipAccumulator(prev => {
      const next = prev + seconds;
      if (skipTimeoutRef.current) clearTimeout(skipTimeoutRef.current);
      skipTimeoutRef.current = setTimeout(() => {
        skipBy(next);
        setSkipAccumulator(0);
      }, 500);
      return next;
    });
  };

  const panResponder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: (_, g) => {
        if (isLockedRef.current) return false;
        return Math.abs(g.dx) > 8 || Math.abs(g.dy) > 8;
      },
      onPanResponderGrant: () => {
        if (isLockedRef.current) return;
        longPressTimerRef.current = setTimeout(() => {
          isHoldingSpeedRef.current = true;
          setIsHoldingSpeed(true);
          applyPlaybackRate(2);
        }, 400);
      },
      onPanResponderMove: (_, gestureState) => {
        if (isLockedRef.current) return;
        const { dy, dx } = gestureState;
        if (Math.abs(dy) > 12 || Math.abs(dx) > 12) {
          if (longPressTimerRef.current) {
            clearTimeout(longPressTimerRef.current);
            longPressTimerRef.current = null;
          }
          if (isHoldingSpeedRef.current) {
            isHoldingSpeedRef.current = false;
            setIsHoldingSpeed(false);
            applyPlaybackRate(1);
          }
        }
        // Smooth and pronounced real-time stream movement during swipe gesture
        if (Math.abs(dy) > Math.abs(dx)) {
          if (!isFullscreenRef.current && dy < 0) {
            // Swiping UP in portrait — lift stream up
            const clamped = Math.max(-45, dy * 0.45);
            streamTranslateY.setValue(clamped);
          } else if (isFullscreenRef.current && dy > 0 && gestureState.y0 >= 40) {
            // Swiping DOWN in landscape — settle stream down
            const clamped = Math.min(45, dy * 0.45);
            streamTranslateY.setValue(clamped);
          }
        }
      },
      onPanResponderRelease: (evt, gestureState) => {
        if (longPressTimerRef.current) {
          clearTimeout(longPressTimerRef.current);
          longPressTimerRef.current = null;
        }
        if (isHoldingSpeedRef.current) {
          isHoldingSpeedRef.current = false;
          setIsHoldingSpeed(false);
          applyPlaybackRate(1);
          return;
        }

        const { dx, dy } = gestureState;
        const now = Date.now();
        const DOUBLE_PRESS_DELAY = 300;

        if (!isLockedRef.current && (Math.abs(dx) > 22 || Math.abs(dy) > 22)) {
          if (Math.abs(dy) > Math.abs(dx) && dy > 25) {
            // Swipe Down
            if (!isFullscreenRef.current) {
              Animated.spring(streamTranslateY, { toValue: 0, friction: 7, tension: 50, useNativeDriver: true }).start();
              if (prefs.miniplayer) {
                LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
                minimize();
              } else {
                close();
              }
            } else {
              if (gestureState.y0 < 40) {
                Animated.spring(streamTranslateY, { toValue: 0, friction: 7, tension: 50, useNativeDriver: true }).start();
                return;
              }
              // Animate down smoothly and exit fullscreen
              Animated.timing(streamTranslateY, { toValue: 36, duration: 120, useNativeDriver: true }).start(() => {
                streamTranslateY.setValue(0);
              });
              toggleFullscreenState(false, false);
            }
          } else if (Math.abs(dy) > Math.abs(dx) && dy < -25) {
            // Swipe Up
            if (!isFullscreenRef.current) {
              // Animate up smoothly and enter fullscreen
              Animated.timing(streamTranslateY, { toValue: -36, duration: 120, useNativeDriver: true }).start(() => {
                streamTranslateY.setValue(0);
              });
              toggleFullscreenState(true, false);
            } else {
              Animated.parallel([
                Animated.spring(streamTranslateY, { toValue: 0, friction: 7, tension: 50, useNativeDriver: true }),
                Animated.spring(streamScale, { toValue: 1, friction: 7, tension: 50, useNativeDriver: true })
              ]).start();
            }
          } else {
            Animated.parallel([
              Animated.spring(streamTranslateY, { toValue: 0, friction: 7, tension: 50, useNativeDriver: true }),
              Animated.spring(streamScale, { toValue: 1, friction: 7, tension: 50, useNativeDriver: true })
            ]).start();
          }
        } else {
          if (!isLockedRef.current) {
            Animated.parallel([
              Animated.spring(streamTranslateY, { toValue: 0, friction: 7, tension: 50, useNativeDriver: true }),
              Animated.spring(streamScale, { toValue: 1, friction: 7, tension: 50, useNativeDriver: true })
            ]).start();
          }
          // Tap / Double Tap
          if (!isLockedRef.current && now - lastTapRef.current < DOUBLE_PRESS_DELAY) {
            if (singleTapTimerRef.current) {
              clearTimeout(singleTapTimerRef.current);
              singleTapTimerRef.current = null;
            }
            const { locationX } = evt.nativeEvent;
            const { width } = Dimensions.get('window');
            if (locationX > width / 2) handleProgressiveSkip(10);
            else handleProgressiveSkip(-10);
            lastTapRef.current = now;
          } else {
            lastTapRef.current = now;
            if (singleTapTimerRef.current) clearTimeout(singleTapTimerRef.current);
            singleTapTimerRef.current = setTimeout(() => {
              if (isControlsVisibleRef.current) {
                hideControls();
              } else {
                showControls();
              }
            }, DOUBLE_PRESS_DELAY);
          }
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
          applyPlaybackRate(1);
        }
        Animated.spring(streamTranslateY, { toValue: 0, friction: 7, tension: 50, useNativeDriver: true }).start();
      }
    })
  ).current;

  const { width: screenWidth, height: screenHeightFull } = Dimensions.get('window');
  const miniWidth = 220;
  const miniHeight = 220 * 9 / 16;
  const defaultMiniX = screenWidth - miniWidth - 16;
  const defaultMiniY = screenHeightFull - miniHeight - 80;

  const miniPan = useRef(new Animated.ValueXY({ x: defaultMiniX, y: defaultMiniY })).current;

  const miniPlayerPanResponder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => false,
      onMoveShouldSetPanResponder: (e, gestureState) => {
        return Math.abs(gestureState.dx) > 5 || Math.abs(gestureState.dy) > 5;
      },
      onPanResponderGrant: () => {
        miniPan.setOffset({
          x: miniPan.x._value,
          y: miniPan.y._value
        });
        miniPan.setValue({ x: 0, y: 0 });
      },
      onPanResponderMove: Animated.event(
        [null, { dx: miniPan.x, dy: miniPan.y }],
        { useNativeDriver: false }
      ),
      onPanResponderRelease: (e, gestureState) => {
        miniPan.flattenOffset();

        const currentX = miniPan.x._value;
        const currentY = miniPan.y._value;

        const minX = 16;
        const maxX = screenWidth - miniWidth - 16;
        const minY = insets.top + 16;
        const maxY = screenHeightFull - miniHeight - 16;

        let targetX = currentX;
        let targetY = currentY;

        if (currentX < minX) targetX = minX;
        if (currentX > maxX) targetX = maxX;
        if (currentY < minY) targetY = minY;
        if (currentY > maxY) targetY = maxY;

        if (targetX !== currentX || targetY !== currentY) {
          Animated.spring(miniPan, {
            toValue: { x: targetX, y: targetY },
            useNativeDriver: false,
            friction: 5
          }).start();
        }
      }
    })
  ).current;

  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const progressBarRef = useRef(null);
  const progressBarLayout = useRef({ x: 0, width: 0 });
  const [trackWidth, setTrackWidth] = useState(0);
  const lastSeekTimeRef = useRef(0);

  const updateScrubPosition = (pageX) => {
    const safeLeft = isFullscreenRef.current ? Math.max(insetsRef.current?.left || 0, 16) : 0;
    const safeRight = isFullscreenRef.current ? Math.max(insetsRef.current?.right || 0, 16) : 0;
    const fallbackWidth = Math.max(1, windowWidth - safeLeft - safeRight);

    const totalWidth = progressBarLayout.current.width > 0 ? progressBarLayout.current.width : (trackWidth > 0 ? trackWidth : fallbackWidth);
    const startX = progressBarLayout.current.x > 0 ? progressBarLayout.current.x : safeLeft;

    const relativeX = (pageX || 0) - startX;
    const percentage = Math.max(0, Math.min(1, relativeX / totalWidth));
    const totalDuration = durationRef.current || duration || 0;
    const newTime = percentage * totalDuration;
    setScrubTime(newTime);
    return { percentage, newTime };
  };

  const scrubPanResponder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onStartShouldSetPanResponderCapture: () => true,
      onMoveShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponderCapture: () => true,
      onPanResponderGrant: (e) => {
        setIsScrubbing(true);
        isScrubbingRef.current = true;
        Animated.spring(scrubDotScale, { toValue: 1.6, friction: 5, useNativeDriver: true }).start();
        if (controlsHideTimeout.current) clearTimeout(controlsHideTimeout.current);
        const x = e.nativeEvent.pageX;
        updateScrubPosition(x);
      },
      onPanResponderMove: (e, gestureState) => {
        const x = gestureState.moveX || e.nativeEvent.pageX;
        updateScrubPosition(x);
      },
      onPanResponderRelease: (e, gestureState) => {
        Animated.spring(scrubDotScale, { toValue: 1, friction: 5, useNativeDriver: true }).start();
        const x = gestureState.moveX || e.nativeEvent.pageX;
        const res = updateScrubPosition(x);

        setIsScrubbing(false);
        isScrubbingRef.current = false;

        const dur = durationRef.current || duration || 0;
        if (res && dur > 0) {
          lastSeekTimeRef.current = Date.now();
          setCurrentTime(res.newTime);
          setScrubTime(res.newTime);
          saveCurrentProgress(res.newTime, dur);

          if (webviewRef.current) {
            webviewRef.current.injectJavaScript(`
              try {
                var v = document.getElementById('vid') || document.querySelector('video');
                if (v) {
                  v.currentTime = ${res.newTime};
                }
              } catch(e) {}
              true;
            `);
            webviewRef.current.postMessage(JSON.stringify({ type: 'seek', value: res.newTime }));
          }
        }
        showControls();
      },
      onPanResponderTerminationRequest: () => false,
      onPanResponderTerminate: () => {
        Animated.spring(scrubDotScale, { toValue: 1, friction: 5, useNativeDriver: true }).start();
        setIsScrubbing(false);
        isScrubbingRef.current = false;
        showControls();
      }
    })
  ).current;

  // Track prefs in a ref so fetchStream (useCallback) always sees current values
  const prefsRef = useRef({ defaultType: 'sub', speed: 1 });
  const [showServerWarning, setShowServerWarning] = useState(true);
  const [activeType, setActiveType] = useState('sub');
  const [episodePage, setEpisodePage] = useState(Math.floor(currentEpIdx / EPISODES_PER_PAGE));
  const [sortOrder, setSortOrder] = useState('asc');
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [activeMenu, setActiveMenu] = useState('main');
  const [subFontSize, setSubFontSize] = useState(4.5);
  const [subBgOpacity, setSubBgOpacity] = useState(0);
  const [subBlur, setSubBlur] = useState(0);

  useEffect(() => {
    if (webviewRef.current) {
      webviewRef.current.postMessage(JSON.stringify({
        type: 'setSubtitleStyle',
        value: { fontSize: subFontSize, bgOpacity: subBgOpacity, blur: subBlur }
      }));
    }
  }, [subFontSize, subBgOpacity, subBlur]);

  const [subtitlesEnabled, setSubtitlesEnabled] = useState(true);
  const subtitlesEnabledRef = useRef(true);
  const [isDescOpen, setIsDescOpen] = useState(false);
  const [internalDescOpen, setInternalDescOpen] = useState(false);
  const [internalSettingsOpen, setInternalSettingsOpen] = useState(false);
  const [reactionCounts, setReactionCounts] = useState({ likes: 0, dislikes: 0 });
  const [userReaction, setUserReaction] = useState(null);
  const [prefsLoaded, setPrefsLoaded] = useState(false);

  const descSlideY = useRef(new Animated.Value(windowHeight)).current;
  const settingsSlideY = useRef(new Animated.Value(windowHeight)).current;
  const settingsFadeAnim = useRef(new Animated.Value(0)).current;
  const settingsScaleAnim = useRef(new Animated.Value(0.95)).current;

  // Refs so the AppState closure always reads the latest values (avoids stale closure)

  // Enter native PiP automatically when the user backgrounds the app while playing.
  // Also save progress immediately on background or inactive.
  useEffect(() => {
    const subscription = AppState.addEventListener('change', nextAppState => {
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
    return () => subscription.remove();
  }, [isActive, saveCurrentProgress]);

  useEffect(() => {
    if (isDescOpen) {
      setInternalDescOpen(true);
      Animated.spring(descSlideY, { toValue: 0, useNativeDriver: true, bounciness: 0 }).start();
    } else {
      Animated.timing(descSlideY, { toValue: windowHeight, duration: 250, useNativeDriver: true }).start(() => {
        setInternalDescOpen(false);
      });
    }
  }, [isDescOpen, windowHeight]);

  const closeDescription = () => {
    setIsDescOpen(false);
  };

  const descScrollY = useRef(0);
  const descPanResponder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => false,
      onMoveShouldSetPanResponderCapture: (_, g) => g.dy > 5 && descScrollY.current <= 0,
      onPanResponderMove: (_, g) => {
        if (g.dy > 0) {
          descSlideY.setValue(g.dy);
        }
      },
      onPanResponderRelease: (_, g) => {
        if (g.dy > 100 || g.vy > 1) {
          closeDescription();
        } else {
          Animated.spring(descSlideY, { toValue: 0, useNativeDriver: true, bounciness: 0 }).start();
        }
      }
    })
  ).current;

  useEffect(() => {
    if (isSettingsOpen) {
      setInternalSettingsOpen(true);
      if (isFullscreenRef.current) {
        Animated.parallel([
          Animated.timing(settingsFadeAnim, { toValue: 1, duration: 200, useNativeDriver: true }),
          Animated.spring(settingsScaleAnim, { toValue: 1, friction: 6, useNativeDriver: true })
        ]).start();
      } else {
        Animated.spring(settingsSlideY, { toValue: 0, useNativeDriver: true, bounciness: 0 }).start();
      }
    } else {
      if (isFullscreenRef.current) {
        Animated.parallel([
          Animated.timing(settingsFadeAnim, { toValue: 0, duration: 150, useNativeDriver: true }),
          Animated.timing(settingsScaleAnim, { toValue: 0.95, duration: 150, useNativeDriver: true })
        ]).start(() => {
          setInternalSettingsOpen(false);
          setActiveMenu('main');
        });
      } else {
        Animated.timing(settingsSlideY, { toValue: windowHeight, duration: 250, useNativeDriver: true }).start(() => {
          setInternalSettingsOpen(false);
          setActiveMenu('main');
        });
      }
    }
  }, [isSettingsOpen, windowHeight]);

  const closeSettings = () => {
    setIsSettingsOpen(false);
  };

  const settingsScrollY = useRef(0);
  const settingsPanResponder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: (_, g) => g.dy > 5 && Math.abs(g.dx) < 20,
      onPanResponderMove: (_, g) => {
        if (g.dy > 0) {
          settingsSlideY.setValue(g.dy);
        }
      },
      onPanResponderRelease: (_, g) => {
        if (g.dy > 80 || g.vy > 0.8) {
          closeSettings();
        } else {
          Animated.spring(settingsSlideY, { toValue: 0, useNativeDriver: true, bounciness: 0 }).start();
        }
      }
    })
  ).current;

  const [commentCount, setCommentCount] = useState(0);
  const [topComment, setTopComment] = useState(null);
  const [isCommentsOpen, setIsCommentsOpen] = useState(false);
  const activeTypeRef = useRef('sub');

  useEffect(() => {
    if (data?.openComments) {
      setTimeout(() => setIsCommentsOpen(true), 500);
    }
  }, [data?.openComments]);

  const [savedStatus, setSavedStatus] = useState(null);
  const [isSaveMenuOpen, setIsSaveMenuOpen] = useState(false);
  const [recentReleases, setRecentReleases] = useState([]);
  const [isRecentLoading, setIsRecentLoading] = useState(false);

  useEffect(() => {
    const fetchRecent = async () => {
      setIsRecentLoading(true);
      try {
        const RECENT_QUERY = `
        query {
          recent: Page(page: 1, perPage: 15) {
            media(sort: UPDATED_AT_DESC, type: ANIME, status: RELEASING, isAdult: false) {
              id title { romaji english } coverImage { extraLarge medium } nextAiringEpisode { episode } updatedAt
            }
          }
        }
        `;
        const res = await fetch('https://graphql.anilist.co', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ query: RECENT_QUERY }),
        });
        const json = await res.json();

        const formatTimeAgo = (timestamp) => {
          if (!timestamp) return 'Recently';
          const seconds = Math.floor((new Date() - timestamp * 1000) / 1000);
          const interval = seconds / 86400;
          if (interval > 1) return `${Math.floor(interval)} days ago`;
          const hrs = seconds / 3600;
          if (hrs > 1) return `${Math.floor(hrs)} hours ago`;
          const mins = seconds / 60;
          if (mins > 1) return `${Math.floor(mins)} minutes ago`;
          return 'Just now';
        };

        if (json.data?.recent?.media) {
          const releases = json.data.recent.media.map(m => {
            const epNum = m.nextAiringEpisode ? Math.max(1, m.nextAiringEpisode.episode - 1) : 'Latest';
            return {
              id: m.id,
              title: m.title.english || m.title.romaji,
              image: m.coverImage.extraLarge,
              avatar: m.coverImage.medium,
              ep: `Episode ${epNum}`,
              epIndex: typeof epNum === 'number' ? Math.max(0, epNum - 1) : 0,
              time: formatTimeAgo(m.updatedAt),
            };
          });
          setRecentReleases(releases);
        }
      } catch (e) {
        console.log('Recent fetch error:', e);
      } finally {
        setIsRecentLoading(false);
      }
    };
    fetchRecent();
  }, []);

  useEffect(() => {
    if (animeId) {
      getList().then(list => {
        const saved = list.find(x => String(x.animeId) === String(animeId));
        setSavedStatus(saved ? saved.status : null);
      });

      const currentEp = data?.episodes?.[currentEpIdx];
      const epNum = currentEp?.number || (currentEpIdx + 1);

      fetchAniListCommentsPreview(animeId, epNum).then(({ totalComments, topComment }) => {
        setCommentCount(totalComments);
        setTopComment(topComment);
      });

      getReactionState(animeId, user?.uid || null).then(state => {
        setUserReaction(state.userReaction);
        setReactionCounts({ likes: state.likes, dislikes: state.dislikes });
      }).catch(console.log);
    }
  }, [animeId, currentEpIdx, data?.episodes, user?.uid]);

  const handleSaveStatus = async (status) => {
    if (!data) return;
    if (status === 'Remove') {
      await removeFromList(animeId);
      if (user?.uid) removeFromListCloud(user.uid, animeId).catch(() => { });
      setSavedStatus(null);
    } else {
      const listEntry = {
        animeId: data.animeId,
        animeTitle: data.animeTitle,
        coverImage: data.coverImage,
        status,
        format: data.format,
        year: data.startDate?.year,
        score: data.averageScore,
      };
      await saveToList(listEntry);
      if (user?.uid) saveListToCloud(user.uid, listEntry).catch(() => { });
      setSavedStatus(status);
    }
    setIsSaveMenuOpen(false);
  };

  const toggleFullscreenState = async (forceState, animated = true) => {
    // If an event object is accidentally passed (from onPress), ignore it
    const isEvent = forceState && typeof forceState === 'object' && forceState.nativeEvent;
    const nextState = (forceState !== undefined && !isEvent) ? forceState : !isFullscreenRef.current;
    if (isFullscreenRef.current === nextState) return;

    isFullscreenRef.current = nextState;
    setIsFullscreen(nextState);

    if (animated) {
      Animated.sequence([
        Animated.timing(streamTranslateY, {
          toValue: nextState ? -36 : 36,
          duration: 130,
          useNativeDriver: true,
        }),
        Animated.spring(streamTranslateY, {
          toValue: 0,
          friction: 7,
          tension: 45,
          useNativeDriver: true,
        }),
      ]).start();
    } else {
      streamTranslateY.setValue(0);
    }

    webviewRef.current?.injectJavaScript(`
      try {
        var el1 = document.getElementById('fsexp');
        var el2 = document.getElementById('fscol');
        if (el1 && el2) {
          el1.style.display = '${nextState ? 'none' : 'block'}';
          el2.style.display = '${nextState ? 'block' : 'none'}';
        }
      } catch(e) {}
      true;
    `);

    if (Platform.OS !== 'web') {
      try {
        if (nextState) {
          if (Platform.OS === 'android' && NativeModules.PipActions) {
            try {
              NativeModules.PipActions.setImmersiveMode(true);
            } catch (e) { }
          }
          if (Platform.OS === 'android') {
            try {
              NavigationBar.setVisibilityAsync("hidden");
              NavigationBar.setBehaviorAsync("overlay-swipe");
              NavigationBar.setPositionAsync("absolute");
            } catch (e) { }
          }
          await ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.LANDSCAPE);
        } else {
          if (Platform.OS === 'android' && NativeModules.PipActions) {
            try {
              NativeModules.PipActions.setImmersiveMode(false);
            } catch (e) { }
          }
          if (Platform.OS === 'android') {
            try {
              NavigationBar.setVisibilityAsync("visible");
              NavigationBar.setPositionAsync("relative");
            } catch (e) { }
          }
          await ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.PORTRAIT_UP);
        }
      } catch (e) {
        console.warn('ScreenOrientation not available');
      }
    }
  };

  // Settings state — mirrors React app CustomVideoPlayer
  const [streamData, setStreamData] = useState(null);
  const [currentServer, setCurrentServer] = useState('');
  currentServerRef.current = currentServer;
  const [playbackSpeed, setPlaybackSpeed] = useState(1);
  playbackSpeedRef.current = playbackSpeed;
  subStyleRef.current = { fontSize: subFontSize, bgOpacity: subBgOpacity, blur: subBlur };
  const [qualityLevels, setQualityLevels] = useState([{ height: 'Auto', index: -1 }]);
  const [currentQuality, setCurrentQuality] = useState(-1);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const isFullscreenRef = useRef(false);

  const webviewRef = useRef(null);
  const progressRef = useRef({ time: 0, duration: 0 }); // track without re-render

  useEffect(() => {
    if (webviewRef.current) {
      webviewRef.current.injectJavaScript(`
        if (${isInPip}) {
          document.body.classList.add('in-pip');
        } else {
          document.body.classList.remove('in-pip');
        }
        true;
      `);
    }
  }, [isInPip]);

  useEffect(() => {
    // Keep refs in sync so the AppState closure never reads stale values
    isPlayingRef.current = isPlaying;
    isBufferingRef.current = isBuffering;
    streamUrlRef.current = streamUrl;
    isStreamLoadingRef.current = isStreamLoading;
    // Tell Android to auto-enter PiP when user presses Home/Overview (Android 12+)
    if (Platform.OS === 'android') {
      if (streamUrl && !isStreamLoading && isPlaying && !isBuffering) {
        safeSetPipParams({ autoEnterEnabled: true, width: 16, height: 9 });
      } else {
        safeSetPipParams({ autoEnterEnabled: false });
      }
    }
  }, [streamUrl, isStreamLoading, isPlaying, isBuffering]);

  // Clean up PiP state on unmount so the app doesn't accidentally enter PiP when the player is closed
  useEffect(() => {
    return () => {
      if (Platform.OS === 'android') {
        safeSetPipParams({ autoEnterEnabled: false });
      }
    };
  }, []);

  const currentEp = episodes[currentEpIdx];

  const sortedEpisodes = [...episodes].sort((a, b) => {
    const aNum = a.absolute_episode_number || a.episode_number || 0;
    const bNum = b.absolute_episode_number || b.episode_number || 0;
    return sortOrder === 'asc' ? aNum - bNum : bNum - aNum;
  });

  const totalEpPages = Math.max(1, Math.ceil(sortedEpisodes.length / EPISODES_PER_PAGE));
  const pagedEps = sortedEpisodes.slice(episodePage * EPISODES_PER_PAGE, (episodePage + 1) * EPISODES_PER_PAGE);
  const playingTitle = currentEp?.name || (currentEp ? `Episode ${currentEp.absolute_episode_number || currentEp.episode_number}` : 'Episode 1');

  // Load player prefs once on mount
  useEffect(() => {
    getPlayerPrefs().then(p => {
      if (p.speed && p.speed !== 1) setPlaybackSpeed(p.speed);
      if (p.defaultType) {
        setActiveType(p.defaultType);
        activeTypeRef.current = p.defaultType;
        prefsRef.current = { defaultType: p.defaultType, speed: p.speed || 1 };
      }
      if (p.preferredServer) {
        preferredServerRef.current = p.preferredServer;
      }
      setPrefsLoaded(true);
    });
  }, []);

  // Sync preferredServer when cloud prefs load after sign-in
  useEffect(() => {
    if (prefs?.preferredServer && !preferredServerRef.current) {
      preferredServerRef.current = prefs.preferredServer;
    }
  }, [prefs?.preferredServer]);

  // Save history entry when animeId or episode changes
  useEffect(() => {
    if (!animeId) return;
    const ep = episodesRef.current?.[currentEpIdx];
    const historyEntry = {
      animeId, animeTitle, coverImage, bannerImage,
      episodeIndex: currentEpIdx,
      episodeTitle: ep?.name || `Episode ${currentEpIdx + 1}`,
      totalEpisodes: episodesRef.current?.length || 0,
      episodeImage: ep?._tvdbImage || (ep?.still_path ? `https://tmdb-proxy.bgtoons.workers.dev/t/p/original${ep.still_path}` : null),
    };
    saveToHistory(historyEntry);
    if (user?.uid) {
      saveHistoryToCloud(user.uid, historyEntry).catch(() => { });
    }
  }, [animeId, currentEpIdx, user?.uid]);

  // Save final progress and clear timers only on unmount
  useEffect(() => {
    return () => {
      if (controlsHideTimeout.current) clearTimeout(controlsHideTimeout.current);
      if (singleTapTimerRef.current) clearTimeout(singleTapTimerRef.current);
      if (skipTimeoutRef.current) clearTimeout(skipTimeoutRef.current);
      if (longPressTimerRef.current) clearTimeout(longPressTimerRef.current);
      invalidatePrefetch();
      saveCurrentProgress();
    };
  }, [saveCurrentProgress, invalidatePrefetch]);

  // Hardware back button
  const handleBackPress = () => {
    if (isSettingsOpen) { setIsSettingsOpen(false); return true; }
    if (isFullscreenRef.current) {
      toggleFullscreenState(false);
      return true;
    }

    if (isMinimized) {
      return false; // let the underlying screen handle the back button when in miniplayer
    }

    // If the video is currently playing, enter in-app miniplayer instead of closing
    if (isPlayingRef.current && !isInPip && prefs.miniplayer) {
      LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
      minimize();
      return true;
    }

    close();
    return true;
  };

  useEffect(() => {
    const backHandler = BackHandler.addEventListener('hardwareBackPress', handleBackPress);
    return () => backHandler.remove();
  }, [isActive, isSettingsOpen, isMinimized, prefs.miniplayer, isInPip]);

  // ── Shared stream resolution & 7-minute next-episode prefetcher ─────────────
  const resolveAnimeSlug = useCallback(async (isCancelled) => {
    const aid = animeIdRef.current;
    if (
      resolvedSlugRef.current &&
      String(resolvedSlugRef.current.animeId) === String(aid) &&
      resolvedSlugRef.current.animeTitle === animeTitle &&
      resolvedSlugRef.current.slug
    ) {
      return resolvedSlugRef.current.slug;
    }

    console.log(`[DEBUG] Searching for animeTitle: ${animeTitle}`);
    let searchData = await scrapeSearch(animeTitle);
    if (isCancelled?.()) return null;

    if (!searchData?.results?.length && animeTitle?.includes(':')) {
      const shortTitle = animeTitle.split(':')[0].trim();
      console.log(`[DEBUG] Fallback searching shortTitle: ${shortTitle}`);
      searchData = await scrapeSearch(shortTitle);
      if (isCancelled?.()) return null;
    }

    if (!searchData?.results?.length && animeTitle?.match(/Season \d+/i)) {
      const noSeason = animeTitle.replace(/Season \d+/i, '').replace(':', '').trim();
      console.log(`[DEBUG] Fallback searching without season: ${noSeason}`);
      searchData = await scrapeSearch(noSeason);
      if (isCancelled?.()) return null;
    }

    if (!searchData?.results?.length && nativeTitle) {
      console.log(`[DEBUG] Fallback searching nativeTitle: ${nativeTitle}`);
      searchData = await scrapeSearch(nativeTitle);
      if (isCancelled?.()) return null;
    }

    if (!searchData?.results?.length && synonymsRef.current?.length > 0) {
      console.log(`[DEBUG] Fallback searching synonym: ${synonymsRef.current[0]}`);
      searchData = await scrapeSearch(synonymsRef.current[0]);
      if (isCancelled?.()) return null;
    }

    if (!searchData?.results?.length) {
      console.log('[DEBUG] No search results from scrapeSearch for:', animeTitle);
      return null;
    }

    const results = searchData.results;
    console.log(`[DEBUG] Found ${results.length} search results. First match:`, results[0].slug);

    const possibleTitles = [animeTitle, nativeTitle, ...(synonymsRef.current || [])].filter(Boolean).map(t => t.toLowerCase().trim());

    let bestMatch = results[0];
    let exactMatch = results.find(r => {
      const rName = (r.title || r.name || '').toLowerCase().trim();
      const rJname = (r.titleJp || '').toLowerCase().trim();
      return possibleTitles.includes(rName) || possibleTitles.includes(rJname);
    });

    if (!exactMatch) {
      exactMatch = results.find(r => {
        const cleanName = (r.title || r.name || '').toLowerCase().replace(/\s*\([^)]*\)/g, '').trim();
        const cleanJname = (r.titleJp || '').toLowerCase().replace(/\s*\([^)]*\)/g, '').trim();
        return possibleTitles.includes(cleanName) || possibleTitles.includes(cleanJname);
      });
    }

    if (!exactMatch) {
      let highestScore = -1;
      for (const r of results) {
        const rName = (r.title || r.name || '').toLowerCase().trim();
        const rJname = (r.titleJp || '').toLowerCase().trim();

        for (const t of possibleTitles) {
          if (rName.includes(t) || t.includes(rName) || rJname.includes(t) || t.includes(rJname)) {
            let score = 1000 - Math.min(Math.abs(rName.length - t.length), Math.abs(rJname.length - t.length));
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

    if (exactMatch) bestMatch = exactMatch;
    const slug = bestMatch.slug || bestMatch.id || null;
    if (slug) {
      resolvedSlugRef.current = { animeId: aid, animeTitle, slug };
    }
    return slug;
  }, [animeTitle, nativeTitle]);

  const pickSourceFromWatchData = (watchData, { isFinal, desiredServer, wantType: userPrefType }) => {
    const validSources = watchData.sources.filter(s => s.m3u8 || s.url);
    const sources = validSources.length > 0 ? validSources : watchData.sources;

    const actuallyHasDub = watchData.episode?.hasDub || sources.some(s => s.type === 'dub');
    let wantType = userPrefType;

    if (wantType === 'dub' && !actuallyHasDub) {
      if (!isFinal) return { wait: true };
      wantType = 'sub';
    }

    const isValid = (s) => {
      if (s.failed) return false;
      if (!s.m3u8 && !s.url) return false;
      if (wantType === 'dub' && s.type === 'dub') {
        const subVer = sources.find(x => x.server === s.server && x.type === 'sub' && (x.m3u8 || x.url));
        if (subVer && s.m3u8 && subVer.m3u8 && s.m3u8 === subVer.m3u8) return false;
      }
      return true;
    };

    let chosen = null;
    if (desiredServer) {
      const desiredLower = desiredServer.toLowerCase().trim();
      chosen = sources.find(s => (s.server || '').toLowerCase().trim() === desiredLower && s.type === wantType && isValid(s) && s.m3u8)
        || sources.find(s => (s.server || '').toLowerCase().trim() === desiredLower && s.type === wantType && isValid(s));

      if (!chosen && !isFinal) {
        const serverListLoaded = Array.isArray(watchData.servers) && watchData.servers.length > 0;
        const serverExistsInList = serverListLoaded && watchData.servers.some(
          srv => (srv.name || '').toLowerCase().trim() === desiredLower && (wantType !== 'dub' || srv.type === 'dub')
        );
        if (!serverListLoaded || serverExistsInList || desiredLower === 'kiwi stream') {
          return { wait: true };
        }
      }
    }

    if (!chosen) {
      for (const pat of PREFERRED_SERVER_PATTERNS) {
        chosen = sources.find(s => s.server?.toLowerCase().includes(pat) && s.type === wantType && isValid(s) && s.m3u8);
        if (chosen) break;
      }
      if (!chosen) {
        for (const pat of PREFERRED_SERVER_PATTERNS) {
          chosen = sources.find(s => s.server?.toLowerCase().includes(pat) && s.type === wantType && isValid(s));
          if (chosen) break;
        }
      }
    }

    if (!chosen) {
      chosen = sources.find(s => s.type === wantType && isValid(s) && s.m3u8) || sources.find(s => s.type === wantType && isValid(s));
    }

    if (!chosen) {
      if (!isFinal) return { wait: true };
      if (desiredServer) {
        const desiredLower = desiredServer.toLowerCase().trim();
        chosen = sources.find(s => (s.server || '').toLowerCase().trim() === desiredLower && isValid(s) && s.m3u8)
          || sources.find(s => (s.server || '').toLowerCase().trim() === desiredLower && isValid(s));
      }
      if (!chosen) {
        chosen = sources.find(s => isValid(s) && s.m3u8) || sources.find(s => isValid(s)) || null;
      }
    }

    return { wait: false, chosen };
  };

  const extractSourceStream = async (chosen) => {
    let streamSrc = chosen.m3u8;
    if (!streamSrc && chosen.url && !chosen.url.includes('.m3u8')) {
      const serverNameLower = (chosen.server || '').toLowerCase();
      const isVidstreamLike = serverNameLower.includes('vidstream') || serverNameLower.includes('vidplay') || serverNameLower.includes('vid-');
      let extracted = isVidstreamLike ? await extractVidstream(chosen.url, chosen.referer).catch(() => null) : null;
      if (!extracted) {
        extracted = await extractStreamUrl(chosen.url).catch(e => {
          console.log('Local extractStreamUrl failed:', e);
          return null;
        });
      }
      if (extracted) {
        streamSrc = extracted.m3u8;
        chosen.m3u8 = extracted.m3u8;
        if (extracted.referer) chosen.referer = extracted.referer;
        if (extracted.tracks) chosen.tracks = extracted.tracks;
        if (extracted.intro) chosen.intro = extracted.intro;
        if (extracted.outro) chosen.outro = extracted.outro;
        if (extracted.allSources) chosen.allSources = extracted.allSources;
      } else {
        const serverLower = (chosen.server || '').toLowerCase();
        if (serverLower.includes('tryembed') || serverLower.includes('cinexstream') || serverLower.includes('nontongo')) {
          streamSrc = chosen.url;
        }
      }
    } else if (!streamSrc && chosen.url) {
      const serverLower = (chosen.server || '').toLowerCase();
      if (serverLower.includes('tryembed') || serverLower.includes('cinexstream') || serverLower.includes('nontongo')) {
        streamSrc = chosen.url;
      }
    }

    if (!streamSrc && chosen.m3u8) {
      streamSrc = chosen.m3u8;
    }

    const isEmbed = Boolean(streamSrc && !streamSrc.includes('.m3u8') && !streamSrc.includes('.mp4'));
    return { streamSrc: streamSrc || null, isEmbed };
  };

  const buildResolvedPayload = (watchData, chosen, streamSrc, isEmbed, userPrefType) => {
    const tracks = chosen.tracks || [];
    const intro = chosen.intro || null;
    const outro = chosen.outro || null;
    const allSources = chosen.allSources || [];
    const referer = chosen.referer || '';
    let refererBase = 'https://anikoto.net/';
    try { if (referer) refererBase = new URL(referer).origin + '/'; } catch (e) { }

    return {
      watchData: { ...watchData, sources: [...watchData.sources] },
      chosen,
      server: chosen.server || '',
      resolvedType: chosen.type === 'dub' ? 'dub' : 'sub',
      userPrefType,
      streamSrc,
      isEmbed,
      tracks,
      intro,
      outro,
      allSources,
      referer,
      refererBase,
    };
  };

  const runWatchPipeline = useCallback(async ({ slug, epNum, desiredServer, wantType, isCancelled, onWatchData, onResolved }) => {
    let hasResolved = false;
    let isExtracting = false;
    let latestData = null;
    let latestIsFinal = false;

    const processData = async (watchData, isFinal = false) => {
      if (isCancelled?.()) return;
      if (!watchData) return;
      latestData = watchData;
      if (isFinal) latestIsFinal = true;

      if (!watchData.sources?.length) return;

      watchData.sources.sort((a, b) => {
        const aIsAuto = a.quality === 'auto' || a.quality === 'default';
        const bIsAuto = b.quality === 'auto' || b.quality === 'default';
        if (aIsAuto && !bIsAuto) return -1;
        if (!aIsAuto && bIsAuto) return 1;
        return 0;
      });

      onWatchData?.({ ...watchData, sources: [...watchData.sources] });

      if (hasResolved || isExtracting) return;

      const { wait, chosen } = pickSourceFromWatchData(watchData, {
        isFinal,
        desiredServer,
        wantType,
      });
      if (wait || !chosen) return;

      let streamSrc = null;
      let isEmbed = false;
      isExtracting = true;
      try {
        const extracted = await extractSourceStream(chosen);
        streamSrc = extracted.streamSrc;
        isEmbed = extracted.isEmbed;
      } catch (e) {
        console.log('Extraction error in processData:', e);
      } finally {
        isExtracting = false;
      }

      if (isCancelled?.()) return;
      if (!streamSrc && chosen.m3u8) {
        streamSrc = chosen.m3u8;
        isEmbed = Boolean(streamSrc && !streamSrc.includes('.m3u8') && !streamSrc.includes('.mp4'));
      }

      if (!streamSrc) {
        if (!latestIsFinal) return;
        console.log(`[DEBUG] Extraction failed for ${chosen.server}, trying fallback...`);
        chosen.failed = true;
        return processData(latestData || watchData, true);
      }

      hasResolved = true;
      const payload = buildResolvedPayload(latestData || watchData, chosen, streamSrc, isEmbed, wantType);
      onResolved(payload);
    };

    const finalData = await scrapeWatch(slug, String(epNum), processData, idMal);
    if (isCancelled?.()) return false;
    await processData(finalData, true);
    return hasResolved;
  }, [idMal]);

  const applyResolvedStream = useCallback((resolved, { usedPrefetch = false } = {}) => {
    const {
      watchData,
      server,
      resolvedType,
      userPrefType,
      streamSrc,
      isEmbed,
      tracks,
      intro,
      outro,
      allSources,
      referer,
      refererBase,
    } = resolved;

    if (watchData) {
      setStreamData(watchData);
    }

    // KEEP user's selected preference in UI
    setActiveType(userPrefType);
    activeTypeRef.current = userPrefType;

    if (userPrefType === 'dub' && resolvedType === 'sub') {
      dubFailCountRef.current += 1;
      if (dubFailCountRef.current >= 3) {
        Alert.alert('Dub Not Available', 'Dub has not been available for the last few tries. We kept your preference on Dub, but are playing Sub instead.');
        dubFailCountRef.current = 0;
      }
    } else if (resolvedType === 'dub') {
      dubFailCountRef.current = 0;
    }

    currentServerRef.current = server;
    setCurrentServer(server);

    const rawInitialTime = progressRef.current?.time || 0;
    const initialTime = isProgressCompleted(rawInitialTime, progressRef.current?.duration) ? 0 : rawInitialTime;
    const shouldAutoPlay = autoPlayNextEpisodeRef.current || isPlayingRef.current || prefsAutoPlayRef.current;
    autoPlayNextEpisodeRef.current = false;

    chosenAllSourcesRef.current = allSources || [];
    chosenRefererRef.current = referer || '';
    chosenTracksRef.current = tracks || [];
    refererBaseRef.current = refererBase || 'https://anikoto.net/';

    setIntroData(intro || null);
    setOutroData(outro || null);

    console.log(`[DEBUG] Playing${usedPrefetch ? ' (prefetched)' : ''}: server=${server} type=${resolvedType} src=${streamSrc} referer=${referer} baseUrl=${refererBase} isEmbed=${isEmbed}`);
    const nextStreamUrl = isEmbed
      ? { uri: streamSrc }
      : {
          html: buildPlayerHTMLRef.current(
            streamSrc,
            referer || '',
            tracks || [],
            playbackSpeedRef.current,
            initialTime,
            subtitlesEnabledRef.current,
            intro || null,
            outro || null,
            shouldAutoPlay,
            subStyleRef.current
          ),
          baseUrl: refererBase,
        };
    usedPrefetchRef.current = usedPrefetch;
    streamUrlRef.current = nextStreamUrl;
    setStreamUrl(nextStreamUrl);
    isStreamLoadingRef.current = false;
    setIsStreamLoading(false);
  }, []);

  const isPrefetchEntryValid = (entry, { aid, epIdx, wantType, desiredServer }) => {
    if (!entry) return false;
    if (String(entry.animeId) !== String(aid)) return false;
    if (entry.episodeIndex !== epIdx) return false;
    if (entry.wantType !== wantType) return false;
    if (Date.now() - entry.preparedAt > PREFETCH_TTL_MS) return false;
    const prevDesired = (entry.desiredServer || '').toLowerCase().trim();
    const nextDesired = (desiredServer || '').toLowerCase().trim();
    return prevDesired === nextDesired;
  };

  const maybePrefetchNextEpisode = useCallback((targetEpIdx) => {
    const aid = animeIdRef.current;
    if (!aid) return;
    const totalEps = episodesRef.current?.length || 0;
    if (targetEpIdx < 0 || targetEpIdx >= totalEps) return;

    const wantType = prefsRef.current.defaultType || activeTypeRef.current || 'sub';
    const desiredServer = preferredServerRef.current || currentServerRef.current || '';
    const prefetchKey = `${aid}:${targetEpIdx}:${wantType}:${desiredServer.toLowerCase().trim()}`;

    if (isPrefetchEntryValid(prefetchedEpisodeRef.current, { aid, epIdx: targetEpIdx, wantType, desiredServer })) {
      return;
    }
    if (prefetchInFlightRef.current && prefetchInFlightRef.current.key === prefetchKey) {
      return;
    }
    if (prefetchAttemptedKeyRef.current === prefetchKey) {
      return;
    }

    prefetchAttemptedKeyRef.current = prefetchKey;
    const seq = ++prefetchSeqRef.current;
    const isCancelled = () => seq !== prefetchSeqRef.current || String(animeIdRef.current) !== String(aid);

    console.log(`[PREFETCH] Preloading Episode ${targetEpIdx + 1} (server=${desiredServer || 'auto'}, type=${wantType})`);

    const promise = (async () => {
      try {
        const slug = await resolveAnimeSlug(isCancelled);
        if (!slug || isCancelled()) return null;

        let resolvedPayload = null;
        await runWatchPipeline({
          slug,
          epNum: targetEpIdx + 1,
          desiredServer,
          wantType,
          isCancelled,
          onWatchData: null,
          onResolved: (payload) => {
            resolvedPayload = payload;
          },
        });

        if (isCancelled() || !resolvedPayload) return null;

        const entry = {
          ...resolvedPayload,
          animeId: aid,
          episodeIndex: targetEpIdx,
          wantType,
          desiredServer,
          preparedAt: Date.now(),
        };
        prefetchedEpisodeRef.current = entry;
        console.log(`[PREFETCH] Ready Episode ${targetEpIdx + 1} (server=${entry.server}, isEmbed=${entry.isEmbed})`);
        return entry;
      } catch (err) {
        console.log('[PREFETCH] Error preloading next episode:', err?.message || err);
        return null;
      } finally {
        if (prefetchInFlightRef.current?.seq === seq) {
          prefetchInFlightRef.current = null;
        }
      }
    })();

    prefetchInFlightRef.current = {
      seq,
      key: prefetchKey,
      animeId: aid,
      episodeIndex: targetEpIdx,
      wantType,
      desiredServer,
      promise,
    };
  }, [resolveAnimeSlug, runWatchPipeline]);

  // ── Fetch stream by scraping anikoto.net directly (no external API needed) ──
  // Flow: resolveAnimeSlug → scrapeWatch → extractStreamUrl → m3u8 URL + referer
  //       Reuses next-episode link prepared in background when available
  const fetchStream = useCallback(async (forceType = null, options = {}) => {
    const validForceType = typeof forceType === 'string' ? forceType : null;
    const reqId = ++streamRequestIdRef.current;
    const isCancelled = () => reqId !== streamRequestIdRef.current;

    setIsStreamLoading(true);
    isStreamLoadingRef.current = true;
    setStreamUrl(null);
    streamUrlRef.current = null;
    setIsVideoLoading(true);
    setQualityLevels([{ height: 'Auto', index: -1 }]);
    setCurrentQuality(-1);

    const aid = animeIdRef.current;
    const wantType = validForceType || prefsRef.current.defaultType || 'sub';
    const desiredServer = preferredServerRef.current || currentServerRef.current || '';

    try {
      if (options?.bypassPrefetch) {
        invalidatePrefetch();
      } else {
        // Use prepared next-episode link immediately if it matches current episode & preferences
        if (isPrefetchEntryValid(prefetchedEpisodeRef.current, { aid, epIdx: currentEpIdx, wantType, desiredServer })) {
          const prepared = prefetchedEpisodeRef.current;
          prefetchedEpisodeRef.current = null;
          prefetchAttemptedKeyRef.current = null;
          applyResolvedStream(prepared, { usedPrefetch: true });
          return;
        }

        // If background preload for this episode is still in-flight, await it rather than restarting
        const inFlight = prefetchInFlightRef.current;
        if (
          inFlight &&
          String(inFlight.animeId) === String(aid) &&
          inFlight.episodeIndex === currentEpIdx &&
          inFlight.wantType === wantType &&
          (inFlight.desiredServer || '').toLowerCase().trim() === desiredServer.toLowerCase().trim()
        ) {
          const prepared = await inFlight.promise;
          if (isCancelled()) return;
          if (isPrefetchEntryValid(prepared, { aid, epIdx: currentEpIdx, wantType, desiredServer })) {
            prefetchedEpisodeRef.current = null;
            prefetchAttemptedKeyRef.current = null;
            applyResolvedStream(prepared, { usedPrefetch: true });
            return;
          }
        } else if (inFlight) {
          invalidatePrefetch();
        }
      }

      const slug = await resolveAnimeSlug(isCancelled);
      if (isCancelled()) return;
      if (!slug) {
        setIsStreamLoading(false);
        isStreamLoadingRef.current = false;
        setIsVideoLoading(false);
        return;
      }

      const epNum = currentEpIdx + 1;
      console.log(`[DEBUG] Calling scrapeWatch for slug: ${slug}, epNum: ${epNum}`);

      const hasStartedPlaying = await runWatchPipeline({
        slug,
        epNum,
        desiredServer,
        wantType,
        isCancelled,
        onWatchData: (dataSnapshot) => setStreamData(dataSnapshot),
        onResolved: (payload) => applyResolvedStream(payload, { usedPrefetch: false }),
      });

      if (isCancelled()) return;

      if (!hasStartedPlaying) {
        console.log('[DEBUG] No playable source found. All extraction failed.');
        setTimeout(() => {
          if (isCancelled()) return;
          isStreamLoadingRef.current = false;
          setIsStreamLoading(false);
          setIsVideoLoading(false);
        }, 4000);
      }
    } catch (e) {
      if (isCancelled()) return;
      console.log('Stream fetch error:', e);
      setTimeout(() => {
        if (isCancelled()) return;
        isStreamLoadingRef.current = false;
        setIsStreamLoading(false);
        setIsVideoLoading(false);
      }, 4000);
    }
  }, [animeId, animeTitle, currentEpIdx, nativeTitle, idMal, invalidatePrefetch, resolveAnimeSlug, runWatchPipeline, applyResolvedStream]);

  useEffect(() => {
    if (prefsLoaded) {
      fetchStream();
    }
  }, [fetchStream, prefsLoaded]);

  useEffect(() => {
    setEpisodePage(Math.floor(currentEpIdx / EPISODES_PER_PAGE));
  }, [currentEpIdx]);

  // Build the player HTML with a HLS.js custom loader that adds Referer/Origin headers.
  // This eliminates the need for any external proxy — all HLS requests are made via
  // fetch() with the correct headers injected directly in the WebView.
  const buildPlayerHTML = (src, referer = '', tracks = [], initialSpeed = 1, initialTime = 0, initialSubtitles = true, intro = null, outro = null, initialAutoPlay = false, subStyle = { fontSize: 4.5, bgOpacity: 0, blur: 0 }) => {
    const subtitleTracks = (tracks || []).filter(t => t.kind === 'captions' || t.kind === 'subtitles');

    let activeSub = selectedSubtitleRef.current;
    if (subtitleTracks.length > 0 && !subtitleTracks.find(s => s.label === activeSub)) {
      const engSub = subtitleTracks.find(s => s.label?.toLowerCase().includes('english') || s.label?.toLowerCase().includes('eng'));
      activeSub = engSub ? engSub.label : subtitleTracks[0].label;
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
        if (!subtitleTracks.some(x => x.label === activeSub) && i === 0) isDefault = true;
        return `<track kind="subtitles" src="${trackSrc}" label="${t.label || 'Sub'}" srclang="en" ${(isDefault && initialSubtitles) ? 'default' : ''}>`;
      })
      .join('');

    const safeReferer = referer || '';
    const safeOrigin = (() => { try { return safeReferer ? new URL(safeReferer).origin : ''; } catch (_) { return ''; } })();

    return `<!DOCTYPE html><html><head>
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no">
<style id="subStyle">
*{margin:0;padding:0;box-sizing:border-box;-webkit-tap-highlight-color:transparent;}
html,body{width:100%;height:100%;background:#000;overflow:hidden;}
#vid{position:absolute;inset:0;width:100%;height:100%;object-fit:contain;background:#000;}
::cue{font-family:sans-serif;font-weight:800;color:#ffffff;background:rgba(0,0,0,${subStyle.bgOpacity});backdrop-filter:blur(${subStyle.blur}px);text-shadow:0 2px 8px rgba(0,0,0,0.95),0 0 24px rgba(0,0,0,0.8),-1px -1px 0 rgba(0,0,0,0.6),1px -1px 0 rgba(0,0,0,0.6),-1px 1px 0 rgba(0,0,0,0.6),1px 1px 0 rgba(0,0,0,0.6);letter-spacing:0.02em;line-height:1.5;}
@media (orientation: landscape) { ::cue { font-size: calc(${subStyle.fontSize}vw * 0.55) !important; } }
@media (orientation: portrait) { ::cue { font-size: ${subStyle.fontSize}vw !important; } }
</style>
<script src="https://cdn.jsdelivr.net/npm/hls.js@1.5.13/dist/hls.min.js"></script>
</head><body>
<video id="vid" playsinline webkit-playsinline crossorigin="anonymous">${trackTags}</video>
<script>
(function(){
var vid=document.getElementById('vid');
var hls=null,src=${JSON.stringify(src)},spd=${initialSpeed || 1},startTime=${initialTime || 0};
var REFERER=${JSON.stringify(safeReferer)},ORIGIN=${JSON.stringify(safeOrigin)};
var introData=${JSON.stringify(intro)}, outroData=${JSON.stringify(outro)}, autoPlay=${initialAutoPlay};

var _rnt={};
function rn(t,p){
  if(t==='timeUpdate'){var n=Date.now();if(_rnt[t]&&n-_rnt[t]<1000)return;_rnt[t]=n;}
  try{window.ReactNativeWebView.postMessage(JSON.stringify({type:t,payload:p}));}catch(e){}
}

function emitTimeUpdate(){
  var d=vid.duration||0,t=vid.currentTime||0;
  var b=0; if(vid.buffered.length>0) b=vid.buffered.end(vid.buffered.length-1);
  var showSkip=false; var skipTarget=0; var skipText="";
  if(introData && t>=introData.start && t<=introData.end){ skipText="Skip Intro"; skipTarget=introData.end; showSkip=true; }
  else if(outroData && t>=outroData.start && t<=outroData.end){ skipText="Skip Outro"; skipTarget=outroData.end; showSkip=true; }
  rn('timeUpdate', {time:t, duration:d, buffered:b, showSkip:showSkip, skipTarget:skipTarget, skipText:skipText});
}

vid.addEventListener('play',function(){ rn('playbackState', {playing:true}); if('mediaSession' in navigator) navigator.mediaSession.playbackState='playing'; });
vid.addEventListener('pause',function(){ rn('playbackState', {playing:false}); if('mediaSession' in navigator) navigator.mediaSession.playbackState='paused'; });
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
    
    var level = null;
    if (lvl >= 0 && hls.levels && hls.levels.length > lvl) {
      level = hls.levels[lvl];
    } else if (vid.videoHeight && hls.levels) {
      for (var i = 0; i < hls.levels.length; i++) {
        if (hls.levels[i].height === vid.videoHeight || hls.levels[i].width === vid.videoWidth) {
          level = hls.levels[i];
          break;
        }
      }
    }
    
    var b = level ? (level.bitrate || 0) : 0;
    var h = level ? (level.height || vid.videoHeight || 0) : (vid.videoHeight || 0);
    
    rn('mediaStats', {
      bitrate: b,
      height: h,
      format: 'HLS',
      duration: vid.duration || 0
    });
  } else if (vid && vid.src) {
    rn('mediaStats', {
      format: vid.src.includes('.m3u8') ? 'HLS (Native)' : 'MP4',
      height: vid.videoHeight || 0,
      duration: vid.duration || 0,
      bitrate: 0
    });
  }
}, 2000);

if ('mediaSession' in navigator) {
  try {
    navigator.mediaSession.metadata = new MediaMetadata({
      title: ${JSON.stringify(playingTitle || animeTitle || 'Episode')},
      artist: ${JSON.stringify(animeTitle || 'Kaizoku')},
      artwork: [
        { src: ${JSON.stringify(coverImage || '')}, sizes: '512x512', type: 'image/jpeg' }
      ]
    });
    navigator.mediaSession.setActionHandler('play', function() { vid.play().catch(function(){}); rn('playbackState', {playing:true}); });
    navigator.mediaSession.setActionHandler('pause', function() { vid.pause(); rn('playbackState', {playing:false}); });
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
  if(window.Hls && Hls.isSupported()){
    function getLevels(){
      return hls.levels.map(function(l,i){
        var h=l.height||0;
        var w=l.width||0;
        if(h===0&&w>0) h=Math.round(w*9/16);
        if(h===0&&l.attrs){
          if(l.attrs.NAME){
            var nMatch=(''+l.attrs.NAME).match(/(\d{3,4})/);
            if(nMatch) h=parseInt(nMatch[1],10);
          }
          if(h===0&&l.attrs.RESOLUTION){
            var rMatch=(''+l.attrs.RESOLUTION).match(/x(\d{3,4})/i);
            if(rMatch) h=parseInt(rMatch[1],10);
          }
        }
        if(h===0&&l.bitrate){
          var kbps=Math.round(l.bitrate/1000);
          if(kbps>=3500) h=1080;
          else if(kbps>=1800) h=720;
          else if(kbps>=800) h=480;
          else if(kbps>=400) h=360;
          else h=240;
        }
        if(h===0){
          var stds=[1080,720,480,360,240];
          h=stds[i]||Math.max(240,1080-i*240);
        }
        return {height:h,index:i,bitrate:l.bitrate||0};
      });
    }
    var hlsConfig = {enableWorker:false,maxBufferLength:30,startLevel:-1};
    hls=new Hls(hlsConfig);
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
    // Re-send all levels once HLS has loaded level metadata (more complete info)
    hls.on(Hls.Events.LEVEL_LOADED,function(){
      var levels=getLevels();
      if(levels.length>0) rn('qualities',{levels:levels,count:levels.length});
    });
    hls.on(Hls.Events.LEVEL_SWITCHING,function(){
      var levels=getLevels();
      if(levels.length>0) rn('qualities',{levels:levels,count:levels.length});
    });
    hls.on(Hls.Events.ERROR,function(e,d){
      if(d.fatal){
        if (d.type === Hls.ErrorTypes.NETWORK_ERROR) {
          hls.startLoad();
        } else if (d.type === Hls.ErrorTypes.MEDIA_ERROR) {
          hls.recoverMediaError();
        } else {
          hls.destroy();
          rn('error', {});
        }
      }
    });
  } else if(vid.canPlayType('application/vnd.apple.mpegurl')){
    vid.src=url;
    if(autoPlay) vid.play().catch(function(){});
  } else {
    rn('error', {});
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
    if(m.type==='setAudioBoost'){vid.volume=m.value/100;}
    if(m.type==='setSubtitleStyle'){var el=document.getElementById('subStyle');if(el)el.innerHTML='*{margin:0;padding:0;box-sizing:border-box;-webkit-tap-highlight-color:transparent;}html,body{width:100%;height:100%;background:#000;overflow:hidden;}#vid{position:absolute;inset:0;width:100%;height:100%;object-fit:contain;background:#000;}::cue{font-family:sans-serif;font-weight:800;color:#ffffff;background:rgba(0,0,0,'+m.value.bgOpacity+');backdrop-filter:blur('+m.value.blur+'px);text-shadow:0 2px 8px rgba(0,0,0,0.95),0 0 24px rgba(0,0,0,0.8),-1px -1px 0 rgba(0,0,0,0.6),1px -1px 0 rgba(0,0,0,0.6),-1px 1px 0 rgba(0,0,0,0.6),1px 1px 0 rgba(0,0,0,0.6);letter-spacing:0.02em;line-height:1.5;} @media (orientation: landscape) { ::cue { font-size: calc('+m.value.fontSize+'vw * 0.55) !important; } } @media (orientation: portrait) { ::cue { font-size: '+m.value.fontSize+'vw !important; } }';}
    if(m.type==='setSubtitle'){for(var i=0;i<vid.textTracks.length;i++){vid.textTracks[i].mode=(!m.value)?'hidden':(vid.textTracks[i].label===m.label?'showing':'hidden');}}
  }catch(_){}
}
window.addEventListener('message',onMsg);document.addEventListener('message',onMsg);
loadSrc(src);
})();
</script>
</body>
</html>`;
  };
  buildPlayerHTMLRef.current = buildPlayerHTML;

  const toggleSubtitles = (enabled, label = selectedSubtitleRef.current) => {
    setSubtitlesEnabled(enabled);
    subtitlesEnabledRef.current = enabled;
    setSelectedSubtitleLabel(label);
    selectedSubtitleRef.current = label;
    if (webviewRef.current) {
      webviewRef.current.postMessage(JSON.stringify({ type: 'setSubtitle', value: enabled, label: label }));
    }
    setActiveMenu('main');
  };

  const toggleDub = async () => {
    if (!streamData) return;
    const sources = streamData.sources || [];
    const actuallyHasDub = streamData?.episode?.hasDub || sources.some(s => s.type === 'dub');

    const newType = activeType === 'sub' ? 'dub' : 'sub';
    setActiveType(newType);
    activeTypeRef.current = newType;
    updatePrefs({ defaultType: newType });
    invalidatePrefetch();

    if (newType === 'dub' && !actuallyHasDub) {
      Alert.alert('Preference Saved', 'Dub is not available for this episode, but we will try to play dub for future episodes. Playing sub for now.');
      return;
    }

    const desiredServer = preferredServerRef.current || currentServerRef.current;
    let chosen = null;
    if (desiredServer) {
      const desiredLower = desiredServer.toLowerCase().trim();
      chosen = sources.find(s => (s.server || '').toLowerCase().trim() === desiredLower && s.type === newType);
    }
    if (!chosen) {
      for (const pref of PREFERRED_SERVERS) {
        chosen = sources.find(s => s.server === pref && s.type === newType);
        if (chosen) break;
      }
      if (!chosen) {
        chosen = sources.find(s => s.type === newType);
      }
    }

    if (chosen) {
      currentServerRef.current = chosen.server || '';
      setCurrentServer(chosen.server || '');
      setIsVideoLoading(true);

      let streamSrc = chosen.m3u8;
      try {
        if (!streamSrc && chosen.url && !chosen.url.includes('.m3u8')) {
          const serverNameLower = (chosen.server || '').toLowerCase();
          const isVidstreamLike = serverNameLower.includes('vidstream') || serverNameLower.includes('vidplay') || serverNameLower.includes('vid-');
          let extracted = isVidstreamLike ? await extractVidstream(chosen.url, chosen.referer).catch(() => null) : null;
          if (!extracted) {
            extracted = await extractStreamUrl(chosen.url).catch(e => {
              console.log('Local extractStreamUrl failed:', e);
              return null;
            });
          }
          if (extracted) {
            streamSrc = extracted.m3u8;
            chosen.m3u8 = extracted.m3u8;
            if (extracted.referer) chosen.referer = extracted.referer;
            if (extracted.tracks) chosen.tracks = extracted.tracks;
            if (extracted.intro) chosen.intro = extracted.intro;
            if (extracted.outro) chosen.outro = extracted.outro;
            if (extracted.allSources) chosen.allSources = extracted.allSources;
          }
        } else if (!streamSrc && chosen.url) {
          streamSrc = chosen.url;
        }
      } catch (e) {
        console.log('Extraction error in toggleDub:', e);
      }

      if (!streamSrc || (!streamSrc.includes('.m3u8') && !streamSrc.includes('.mp4'))) {
        setIsVideoLoading(false);
        Alert.alert('Playback Error', 'Failed to extract stream for this server.');
        return;
      }

      const tracks = chosen.tracks || [];
      const intro = chosen.intro || null;
      const outro = chosen.outro || null;
      const rawInitialTime = progressRef.current?.time || 0;
      const initialTime = isProgressCompleted(rawInitialTime, progressRef.current?.duration) ? 0 : rawInitialTime;
      let refererBase = 'https://anikoto.net/';
      try { if (chosen.referer) refererBase = new URL(chosen.referer).origin + '/'; } catch (e) { }

      chosenAllSourcesRef.current = chosen.allSources || [];
      chosenRefererRef.current = chosen.referer || '';
      chosenTracksRef.current = tracks;
      refererBaseRef.current = refererBase;

      setIntroData(intro);
      setOutroData(outro);

      const nextStream = { html: buildPlayerHTML(streamSrc, chosen.referer || '', tracks, playbackSpeedRef.current, initialTime, subtitlesEnabledRef.current, intro, outro, isPlayingRef.current || prefs.autoPlay, subStyleRef.current), baseUrl: refererBase };
      streamUrlRef.current = nextStream;
      setStreamUrl(nextStream);
    }
  };

  const handleServerChange = async (serverName, serverType = null) => {
    if (!streamData?.sources) return;
    const wantType = serverType || activeTypeRef.current;
    const chosen = streamData.sources.find(s => s.server === serverName && s.type === wantType && !s.failed)
      || streamData.sources.find(s => s.server === serverName && s.type === wantType)
      || streamData.sources.find(s => s.server === serverName)
      || null;
    if (!chosen) return;

    // Update activeType if it changed
    const resolvedType = chosen.type === 'dub' ? 'dub' : 'sub';
    if (resolvedType !== activeType) {
      setActiveType(resolvedType);
      activeTypeRef.current = resolvedType;
    }

    currentServerRef.current = serverName;
    preferredServerRef.current = serverName;
    setCurrentServer(serverName);
    updatePrefs({ preferredServer: serverName });
    invalidatePrefetch();
    setActiveMenu('main');
    setIsVideoLoading(true);

    let streamSrc = chosen.m3u8;
    try {
      if (!streamSrc && chosen.url && !chosen.url.includes('.m3u8')) {
        const serverNameLower = (chosen.server || '').toLowerCase();
        const isVidstreamLike = serverNameLower.includes('vidstream') || serverNameLower.includes('vidplay') || serverNameLower.includes('vid-');
        let extracted = isVidstreamLike ? await extractVidstream(chosen.url, chosen.referer).catch(() => null) : null;
        if (!extracted) {
          extracted = await extractStreamUrl(chosen.url).catch(e => {
            console.log('Local extractStreamUrl failed:', e);
            return null;
          });
        }
        if (extracted) {
          streamSrc = extracted.m3u8;
          chosen.m3u8 = extracted.m3u8;
          if (extracted.referer) chosen.referer = extracted.referer;
          if (extracted.tracks) chosen.tracks = extracted.tracks;
          if (extracted.intro) chosen.intro = extracted.intro;
          if (extracted.outro) chosen.outro = extracted.outro;
          if (extracted.allSources) chosen.allSources = extracted.allSources;
        }
      } else if (!streamSrc && chosen.url) {
        streamSrc = chosen.url;
      }
    } catch (e) {
      console.log('Extraction error in handleServerChange:', e);
    }

    if (!streamSrc || (!streamSrc.includes('.m3u8') && !streamSrc.includes('.mp4'))) {
      setIsVideoLoading(false);
      setIsBuffering(false);
      isBufferingRef.current = false;
      Alert.alert('Playback Error', 'Failed to extract stream for this server.');
      return;
    }

    const tracks = chosen.tracks || [];
    const intro = chosen.intro || null;
    const outro = chosen.outro || null;
    const rawInitialTime = progressRef.current?.time || 0;
    const initialTime = isProgressCompleted(rawInitialTime, progressRef.current?.duration) ? 0 : rawInitialTime;
    let refererBase = 'https://anikoto.net/';
    try { if (chosen.referer) refererBase = new URL(chosen.referer).origin + '/'; } catch (e) { }

    chosenAllSourcesRef.current = chosen.allSources || [];
    chosenRefererRef.current = chosen.referer || '';
    chosenTracksRef.current = tracks;
    refererBaseRef.current = refererBase;

    setIntroData(intro);
    setOutroData(outro);

    const playerHTML = buildPlayerHTML(streamSrc, chosen.referer || '', tracks, playbackSpeedRef.current, initialTime, subtitlesEnabledRef.current, intro, outro, isPlayingRef.current || prefs.autoPlay, subStyleRef.current);
    const nextStream = { html: playerHTML, baseUrl: refererBase };
    streamUrlRef.current = nextStream;
    setStreamUrl(nextStream);
  };

  // Change playback speed via postMessage into WebView
  const handleSpeedChange = (speed) => {
    setPlaybackSpeed(speed);
    setActiveMenu('main');
    savePlayerPrefs({ speed }); // persist
    if (webviewRef.current) {
      webviewRef.current.postMessage(JSON.stringify({ type: 'setSpeed', value: speed }));
    }
  };

  // Change stream quality via postMessage into WebView or stream reload
  const handleQualityChange = (q) => {
    const idx = typeof q === 'object' ? q.index : q;
    const fileUrl = typeof q === 'object' ? q.fileUrl : null;
    setCurrentQuality(idx);
    setActiveMenu('main');
    if (fileUrl && webviewRef.current) {
      setIsVideoLoading(true);
      // Seamlessly switch source inside the existing player to preserve proxy headers
      webviewRef.current.postMessage(JSON.stringify({ type: 'setSrc', value: fileUrl }));
    } else if (webviewRef.current) {
      webviewRef.current.postMessage(JSON.stringify({ type: 'setQuality', value: idx }));
    }
  };

  useEffect(() => {
    if (webviewRef.current && prefs.audioBoost !== undefined) {
      webviewRef.current.postMessage(JSON.stringify({ type: 'setAudioBoost', value: prefs.audioBoost }));
    }
  }, [prefs.audioBoost]);

  const changeEpisode = async (idx, server = null, type = null, options = {}) => {
    const changeSeq = ++changeEpSeqRef.current;
    const shouldAutoPlay = Boolean(options?.fromEnded || isPlayingRef.current || prefs.autoPlay);
    const prevEpIdx = currentEpIdxRef.current;
    const prevAid = animeIdRef.current;
    const prevProgress = { ...progressRef.current };
    const prevWasEnded = hasEndedCurrentEpRef.current;

    // Immediately stop old video and clear stream so previous episode never keeps playing while loading
    stopAndClearStream();
    autoPlayNextEpisodeRef.current = shouldAutoPlay;

    if (server) {
      currentServerRef.current = server;
      preferredServerRef.current = server;
      setCurrentServer(server);
      updatePrefs({ preferredServer: server });
      invalidatePrefetch();
    }
    if (type) {
      setActiveType(type);
      activeTypeRef.current = type;
      updatePrefs({ defaultType: type });
      invalidatePrefetch();
    }

    showControls();

    try {
      if (options?.fromEnded && prevAid) {
        await updateProgress({
          animeId: prevAid,
          episodeIndex: options.completedEpIdx ?? prevEpIdx,
          progress: 0,
          duration: options.completedDur || prevProgress.duration || 0,
        });
      } else if (!options?.skipSaveProgress && !prevWasEnded && prevAid && prevProgress.time > 1 && !isProgressCompleted(prevProgress.time, prevProgress.duration)) {
        await updateProgress({
          animeId: prevAid,
          episodeIndex: prevEpIdx,
          progress: prevProgress.time,
          duration: prevProgress.duration || 0,
        });
        if (userUidRef.current) {
          updateProgressInCloud(userUidRef.current, prevAid, prevEpIdx, prevProgress.time, prevProgress.duration || 0).catch(() => { });
        }
      }

      const { getHistory } = require('../data/constants');
      const h = await getHistory();
      if (changeSeq !== changeEpSeqRef.current) return;

      const existing = h.find(x => String(x.animeId) === String(prevAid) && String(x.episodeIndex) === String(idx));
      if (existing && existing.progress > 0 && !isProgressCompleted(existing.progress, existing.duration)) {
        progressRef.current = { time: existing.progress, duration: existing.duration || 0 };
        setCurrentTime(existing.progress);
        if (existing.duration) {
          setDuration(existing.duration);
          durationRef.current = existing.duration;
        }
      } else {
        progressRef.current = { time: 0, duration: 0 };
        setCurrentTime(0);
        setDuration(0);
        durationRef.current = 0;
      }
    } catch (e) {
      if (changeSeq !== changeEpSeqRef.current) return;
      progressRef.current = { time: 0, duration: 0 };
    }

    if (changeSeq !== changeEpSeqRef.current) return;
    lastSkippedTargetRef.current = 0;
    setCurrentEpIdx(idx);
  };

  const handleReaction = async (reactionType) => {
    if (!user) {
      Alert.alert('Sign In Required', 'Please sign in to like or dislike.');
      return;
    }

    // Optimistic UI Update
    const prevReaction = userReaction;
    const prevCounts = { ...reactionCounts };

    let nextReaction = prevReaction === reactionType ? null : reactionType;
    let nextCounts = { ...prevCounts };

    if (prevReaction === reactionType) {
      nextCounts[reactionType === 'like' ? 'likes' : 'dislikes'] = Math.max(0, nextCounts[reactionType === 'like' ? 'likes' : 'dislikes'] - 1);
    } else {
      if (prevReaction) {
        nextCounts[prevReaction === 'like' ? 'likes' : 'dislikes'] = Math.max(0, nextCounts[prevReaction === 'like' ? 'likes' : 'dislikes'] - 1);
      }
      nextCounts[reactionType === 'like' ? 'likes' : 'dislikes']++;
    }

    setUserReaction(nextReaction);
    setReactionCounts(nextCounts);

    try {
      const res = await toggleReaction(animeId, user.uid, user.displayName, animeTitle, reactionType);
      // Ensure sync
      setUserReaction(res.userReaction);
      setReactionCounts({ likes: res.likes, dislikes: res.dislikes });
    } catch (e) {
      console.log('Reaction Error', e);
      // Revert on error
      setUserReaction(prevReaction);
      setReactionCounts(prevCounts);
    }
  };

  const renderSettingsContent = () => (
    <>
      {/* ── MAIN MENU ── */}
      {activeMenu === 'main' && (
        <View style={{ marginTop: 4, gap: 2 }}>
          {/* Dub toggle */}
          <TouchableOpacity style={S.settingsRow} onPress={toggleDub} activeOpacity={0.7}>
            <Ionicons name="mic-outline" size={20} color="#9ca3af" />
            <Text style={S.settingsRowText}>Dub</Text>
            <View style={{ flex: 1 }} />
            <View style={[S.toggleTrack, activeType === 'dub' && S.toggleTrackOn]}>
              <View style={[S.toggleThumb, activeType === 'dub' && S.toggleThumbOn]} />
            </View>
          </TouchableOpacity>
          {/* Audio */}
          <View style={S.settingsRow}>
            <Ionicons name="musical-notes-outline" size={20} color="#9ca3af" />
            <Text style={S.settingsRowText}>Audio</Text>
            <View style={{ flex: 1 }} />
            <Text style={S.settingsRowValue}>Original</Text>
          </View>
          {/* Speed */}
          <TouchableOpacity style={S.settingsRow} onPress={() => setActiveMenu('speed')} activeOpacity={0.7}>
            <Ionicons name="speedometer-outline" size={20} color="#9ca3af" />
            <Text style={S.settingsRowText}>Playback speed</Text>
            <View style={{ flex: 1 }} />
            <Text style={S.settingsRowValue}>{playbackSpeed === 1 ? 'Normal' : `${playbackSpeed}x`}</Text>
            <Ionicons name="chevron-forward" size={16} color="#6b7280" style={{ marginLeft: 4 }} />
          </TouchableOpacity>
          {/* Subtitles */}
          <TouchableOpacity style={S.settingsRow} onPress={() => setActiveMenu('subtitles')} activeOpacity={0.7}>
            <Ionicons name="chatbox-ellipses-outline" size={20} color="#9ca3af" />
            <Text style={S.settingsRowText}>Subtitles/CC</Text>
            <View style={{ flex: 1 }} />
            <Text style={S.settingsRowValue}>{subtitlesEnabled ? selectedSubtitleLabel : 'Off'}</Text>
            <Ionicons name="chevron-forward" size={16} color="#6b7280" style={{ marginLeft: 4 }} />
          </TouchableOpacity>
          {/* Quality */}
          <TouchableOpacity style={S.settingsRow} onPress={() => setActiveMenu('quality')} activeOpacity={0.7}>
            <Ionicons name="videocam-outline" size={20} color="#9ca3af" />
            <Text style={S.settingsRowText}>Quality</Text>
            <View style={{ flex: 1 }} />
            <Text style={S.settingsRowValue}>
              {(() => {
                const sq = qualityLevels.find(q => q.index === currentQuality);
                return sq ? (sq.height === 'Auto' ? 'Auto' : `${sq.height}p`) : 'Auto';
              })()}
            </Text>
            <Ionicons name="chevron-forward" size={16} color="#6b7280" style={{ marginLeft: 4 }} />
          </TouchableOpacity>
          {/* Server */}
          <TouchableOpacity style={S.settingsRow} onPress={() => setActiveMenu('server')} activeOpacity={0.7}>
            <Ionicons name="desktop-outline" size={20} color="#9ca3af" />
            <Text style={S.settingsRowText}>Server</Text>
            <View style={{ flex: 1 }} />
            <Text style={S.settingsRowValue}>{currentServer || 'Default'}</Text>
            <Ionicons name="chevron-forward" size={16} color="#6b7280" style={{ marginLeft: 4 }} />
          </TouchableOpacity>
          {/* More */}
          <TouchableOpacity style={S.settingsRow} onPress={() => setActiveMenu('more')} activeOpacity={0.7}>
            <Ionicons name="options-outline" size={20} color="#9ca3af" />
            <Text style={S.settingsRowText}>More</Text>
            <View style={{ flex: 1 }} />
            <Ionicons name="chevron-forward" size={16} color="#6b7280" style={{ marginLeft: 4 }} />
          </TouchableOpacity>
        </View>
      )}

      {/* ── SPEED SUBMENU ── */}
      {activeMenu === 'speed' && (
        <View style={{ paddingVertical: 24, paddingHorizontal: 16, alignItems: 'center' }}>
          <Text style={{ color: '#fff', fontSize: 15, fontWeight: '600', marginBottom: 24 }}>
            {playbackSpeed.toFixed(2)}x
          </Text>

          {/* Slider (Visual) */}
          <View style={{ width: '80%', paddingVertical: 12, marginBottom: 32 }}>
            <View style={{ width: '100%', height: 4, backgroundColor: '#333', borderRadius: 2 }}>
              <View style={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: `${Math.max(0, Math.min(100, ((playbackSpeed - 0.25) / 1.75) * 100))}%`, backgroundColor: '#fff', borderRadius: 2 }} />
              <View style={{ position: 'absolute', left: `${Math.max(0, Math.min(100, ((playbackSpeed - 0.25) / 1.75) * 100))}%`, width: 16, height: 16, borderRadius: 8, backgroundColor: '#fff', top: -6, marginLeft: -8, elevation: 3 }} />
            </View>
          </View>

          {/* Preset Pills */}
          <View style={{ flexDirection: 'row', gap: 10, justifyContent: 'center', flexWrap: 'wrap' }}>
            {[0.25, 1, 1.25, 1.5, 2].map(s => {
              const isActive = playbackSpeed === s;
              return (
                <TouchableOpacity
                  key={s}
                  onPress={() => handleSpeedChange(s)}
                  style={{
                    backgroundColor: isActive ? '#fff' : '#2a2a2a',
                    paddingVertical: 8,
                    paddingHorizontal: 16,
                    borderRadius: 999,
                  }}
                  activeOpacity={0.7}
                >
                  <Text style={{
                    color: isActive ? '#000' : '#fff',
                    fontSize: 14,
                    fontWeight: '700'
                  }}>
                    {s}
                  </Text>
                </TouchableOpacity>
              )
            })}
          </View>
        </View>
      )}

      {/* ── QUALITY SUBMENU ── */}
      {activeMenu === 'quality' && (
        <View style={{ paddingTop: 4 }}>
          {qualityLevels.map(q => {
            const isSelected = currentQuality === q.index;
            const isDefault = prefs.defaultQuality && String(q.height) === String(prefs.defaultQuality);
            return (
              <TouchableOpacity key={q.index} style={S.settingsRow} onPress={() => handleQualityChange(q)} activeOpacity={0.7}>
                <View style={{ width: 28 }} />
                <Text style={S.settingsRowText}>
                  {q.height === 'Auto' ? 'Auto' : `${q.height}p`}
                  {isDefault && <Text style={{ color: '#6b7280', fontSize: 12 }}> (Default)</Text>}
                </Text>
                <View style={{ flex: 1 }} />
                {isSelected && <Ionicons name="checkmark" size={20} color="#fff" />}
              </TouchableOpacity>
            );
          })}
          {qualityLevels.length <= 1 && (
            <View style={{ paddingHorizontal: 16, paddingBottom: 12, alignItems: 'center' }}>
              <Text style={{ color: '#6b7280', fontSize: 12 }}>Additional quality levels load once the stream starts.</Text>
            </View>
          )}
        </View>
      )}

      {/* ── SUBTITLES SUBMENU ── */}
      {activeMenu === 'subtitles' && (
        <View style={{ paddingTop: 4 }}>
          <TouchableOpacity style={S.settingsRow} onPress={() => toggleSubtitles(false)}>
            <View style={{ width: 28 }} />
            <Text style={S.settingsRowText}>Off</Text>
            <View style={{ flex: 1 }} />
            {!subtitlesEnabled && <Ionicons name="checkmark" size={20} color="#fff" />}
          </TouchableOpacity>
          {availableSubtitles.map((sub, idx) => {
            const isSelected = subtitlesEnabled && selectedSubtitleLabel === sub.label;
            return (
              <TouchableOpacity key={`${sub.label}-${idx}`} style={S.settingsRow} onPress={() => toggleSubtitles(true, sub.label)}>
                <View style={{ width: 28 }} />
                <Text style={S.settingsRowText}>{sub.label}</Text>
                <View style={{ flex: 1 }} />
                {isSelected && <Ionicons name="checkmark" size={20} color="#fff" />}
              </TouchableOpacity>
            );
          })}
        </View>
      )}

      {/* ── SUBTITLES CUSTOMIZE SUBMENU ── */}
      {activeMenu === 'subtitles_customize' && (
        <View style={{ paddingTop: 16 }}>
          <SettingsSlider
            label="Font Size"
            value={subFontSize}
            min={1} max={10} step={0.5}
            onChange={(v) => setSubFontSize(v)}
          />
          <SettingsSlider
            label="Background Opacity"
            value={subBgOpacity}
            min={0} max={1} step={0.1}
            onChange={(v) => setSubBgOpacity(v)}
          />
          <SettingsSlider
            label="Backdrop Blur"
            value={subBlur}
            min={0} max={20} step={1}
            onChange={(v) => setSubBlur(v)}
          />
          <TouchableOpacity
            onPress={() => {
              setSubFontSize(4.5);
              setSubBgOpacity(0);
              setSubBlur(0);
            }}
            style={{ alignSelf: 'center', marginTop: 24, paddingVertical: 12, paddingHorizontal: 24 }}
          >
            <Text style={{ color: '#fff', fontSize: 16, fontWeight: '600' }}>Reset</Text>
          </TouchableOpacity>
        </View>
      )}

      {/* ── SERVER SUBMENU ── */}
      {activeMenu === 'server' && (
        <View style={{ paddingTop: 4 }}>
          {streamData?.sources
            ?.filter((s, i, arr) => arr.findIndex(x => x.server === s.server) === i)
            ?.map(server => {
              const isSelected = currentServer === server.server;
              return (
                <TouchableOpacity key={`${server.server}`} style={S.settingsRow} onPress={() => handleServerChange(server.server)} activeOpacity={0.7}>
                  <View style={{ width: 28 }} />
                  <Text style={S.settingsRowText}>
                    {server.server}
                  </Text>
                  <View style={{ flex: 1 }} />
                  {isSelected && <Ionicons name="checkmark" size={20} color="#fff" />}
                </TouchableOpacity>
              );
            }) || (
              <View style={{ padding: 20, alignItems: 'center' }}>
                <Text style={{ color: '#6b7280', fontSize: 13 }}>No servers available</Text>
              </View>
            )
          }
        </View>
      )}

      {/* ── MORE SUBMENU ── */}
      {activeMenu === 'more' && (
        <View style={{ paddingTop: 4 }}>
          {[
            { key: 'autoPlay', label: 'Auto Play', icon: 'play-circle-outline' },
            { key: 'autoNext', label: 'Auto Next', icon: 'play-forward-outline' },
            { key: 'autoSkip', label: 'Auto Skip', icon: 'play-skip-forward-outline' },
            { key: 'ambientMode', label: 'Ambient mode', icon: 'color-palette-outline' },
            { key: 'miniplayer', label: 'Miniplayer', icon: 'albums-outline' },
          ].map(opt => (
            <TouchableOpacity key={opt.key} style={S.settingsRow} onPress={() => updatePrefs({ [opt.key]: !prefs[opt.key] })} activeOpacity={0.7}>
              <Ionicons name={opt.icon} size={20} color="#9ca3af" />
              <Text style={[S.settingsRowText, { color: '#e5e7eb', fontSize: 15, fontWeight: '500', marginLeft: 12 }]}>{opt.label}</Text>
              <View style={{ flex: 1 }} />
              <Switch
                value={prefs[opt.key]}
                onValueChange={() => updatePrefs({ [opt.key]: !prefs[opt.key] })}
                trackColor={{ false: '#333', true: '#22c55e' }}
                thumbColor={prefs[opt.key] ? '#fff' : '#999'}
              />
            </TouchableOpacity>
          ))}
          <TouchableOpacity style={S.settingsRow} onPress={() => setActiveMenu('media_stats')} activeOpacity={0.7}>
            <Ionicons name="stats-chart-outline" size={20} color="#9ca3af" />
            <Text style={[S.settingsRowText, { color: '#e5e7eb', fontSize: 15, fontWeight: '500', marginLeft: 12 }]}>Media Stats</Text>
            <View style={{ flex: 1 }} />
            <Ionicons name="chevron-forward" size={16} color="#6b7280" style={{ marginLeft: 4 }} />
          </TouchableOpacity>
          {/* Audio Boost slider */}
          <View style={{ paddingHorizontal: 12, paddingVertical: 12 }}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginBottom: 12 }}>
              <Text style={{ color: '#e5e7eb', fontSize: 15, fontWeight: '500' }}>Audio Boost</Text>
              <Text style={{ color: '#e5e7eb', fontSize: 15 }}>{prefs.audioBoost}%</Text>
            </View>
            <View
              style={{ height: 32, justifyContent: 'center' }}
              onStartShouldSetResponder={() => true}
              onResponderMove={(e) => {
                const w = (isFullscreen ? 380 : windowWidth) - 40;
                let pct = e.nativeEvent.locationX / w;
                pct = Math.max(0, Math.min(1, pct));
                updatePrefs({ audioBoost: Math.round(pct * 200) });
              }}
              onResponderRelease={(e) => {
                const w = (isFullscreen ? 380 : windowWidth) - 40;
                let pct = e.nativeEvent.locationX / w;
                pct = Math.max(0, Math.min(1, pct));
                updatePrefs({ audioBoost: Math.round(pct * 200) });
              }}
            >
              <View style={{ height: 4, backgroundColor: '#333', borderRadius: 2, pointerEvents: 'none' }}>
                <View style={{ height: 4, width: `${Math.min(100, Math.max(0, (prefs.audioBoost || 100) / 2))}%`, backgroundColor: '#fff', borderRadius: 2 }} />
                <View style={{ position: 'absolute', width: 16, height: 16, borderRadius: 8, backgroundColor: '#fff', left: `${Math.min(100, Math.max(0, (prefs.audioBoost || 100) / 2))}%`, marginLeft: -8, marginTop: -6 }} />
              </View>
            </View>
          </View>
        </View>
      )}

      {/* ── MEDIA STATS SUBMENU ── */}
      {activeMenu === 'media_stats' && (
        <View style={{ padding: 16 }}>
          {mediaStats ? (
            <View style={{ gap: 16 }}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', borderBottomWidth: 1, borderBottomColor: '#1a1a1a', paddingBottom: 12 }}>
                <Text style={{ color: '#9ca3af', fontSize: 15 }}>Format</Text>
                <Text style={{ color: '#fff', fontSize: 15, fontWeight: '500' }}>{mediaStats.format || 'Unknown'}</Text>
              </View>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', borderBottomWidth: 1, borderBottomColor: '#1a1a1a', paddingBottom: 12 }}>
                <Text style={{ color: '#9ca3af', fontSize: 15 }}>Quality</Text>
                <Text style={{ color: '#fff', fontSize: 15, fontWeight: '500' }}>{mediaStats.height ? `${mediaStats.height}p` : 'Unknown'}</Text>
              </View>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', borderBottomWidth: 1, borderBottomColor: '#1a1a1a', paddingBottom: 12 }}>
                <Text style={{ color: '#9ca3af', fontSize: 15 }}>Bitrate</Text>
                <Text style={{ color: '#fff', fontSize: 15, fontWeight: '500' }}>{mediaStats.bitrate ? `${(mediaStats.bitrate / 1000000).toFixed(2)} Mbps` : 'Unknown'}</Text>
              </View>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', paddingBottom: 8 }}>
                <Text style={{ color: '#9ca3af', fontSize: 15 }}>Stream Size (Est.)</Text>
                <Text style={{ color: '#fff', fontSize: 15, fontWeight: '500' }}>{mediaStats.bitrate && mediaStats.duration ? `${((mediaStats.bitrate * mediaStats.duration) / 8000000).toFixed(2)} MB` : 'Unknown'}</Text>
              </View>
            </View>
          ) : (
            <Text style={{ color: '#9ca3af', fontSize: 14, textAlign: 'center', marginVertical: 20 }}>Stats not available yet.</Text>
          )}
        </View>
      )}
    </>
  );

  return (
    <Animated.View
      style={[
        { position: 'absolute', zIndex: 1000 },
        (isMinimized && !isInPip)
          ? { left: miniPan.x, top: miniPan.y, width: 220, height: 220 * 9 / 16, borderRadius: 12, overflow: 'hidden', backgroundColor: '#000', elevation: 10, shadowColor: '#000', shadowOffset: { width: 0, height: 4 }, shadowOpacity: 0.3, shadowRadius: 8 }
          : { top: 0, left: 0, right: 0, bottom: 0, backgroundColor: '#050505', paddingTop: (isFullscreen || isInPip) ? 0 : Math.max(insets.top, 24), elevation: 1000 }
      ]}
      {...((isMinimized && !isInPip) ? miniPlayerPanResponder.panHandlers : {})}
    >
      {/* Hide status bar only in fullscreen mode */}
      <StatusBar hidden={isFullscreen} translucent={true} backgroundColor="#050505" barStyle="light-content" />
      {/* ── VIDEO PLAYER ─────────────────────────────────────────────────────────── */}
      <View style={[
        S.videoOuter,
        !isFullscreen && { aspectRatio: 16 / 9 },
        isFullscreen && { width: '100%', height: '100%', position: 'absolute', top: 0, left: 0, bottom: 0, right: 0, zIndex: 1000 },
        prefs.ambientMode && !isInPip && { shadowColor: '#fff', shadowOpacity: 0.15, shadowRadius: 30, elevation: 15 },
        // When in native PiP, expand the video to fill the entire window (OS clips it)
        isInPip && { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, width: '100%', height: '100%', zIndex: 9999 },
      ]}>
        {/* Animated Inner Video Layer — ONLY the video translates up & down */}
        <Animated.View style={[StyleSheet.absoluteFill, { overflow: 'hidden', backgroundColor: '#000', transform: [{ translateY: streamTranslateY }, { scale: streamScale }] }]}>
          {streamUrl ? (
            <View style={{ flex: 1, backgroundColor: '#000' }}>
              <WebView
                key={`wv-${animeId}-${currentEpIdx}`}
                ref={webviewRef}
                source={streamUrl}
                style={{ flex: 1, backgroundColor: '#000' }}
                allowsFullscreenVideo
                allowsInlineMediaPlayback
                mediaPlaybackRequiresUserAction={false}
                onLoadEnd={() => setIsVideoLoading(false)}
                injectedJavaScriptForMainFrameOnly={false}
                injectedJavaScript={`
                  (function() {
                    // Remove website padding so the player centers perfectly in the notch-included screen
                    var style = document.createElement('style');
                    style.innerHTML = 'body, html { margin: 0 !important; padding: 0 !important; overflow: hidden !important; background-color: #000 !important; }';
                    document.head.appendChild(style);

                    // Intercept fetch to capture m3u8 requests
                    var originalFetch = window.fetch;
                    window.fetch = function() {
                      var url = arguments[0];
                      if (typeof url === 'string' && url.indexOf('.m3u8') !== -1) {
                        if (!window.__m3u8Sent) {
                          window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'm3u8_found', url: url }));
                          window.__m3u8Sent = true;
                        }
                      }
                      return originalFetch.apply(this, arguments);
                    };

                    // Intercept XMLHttpRequest to capture m3u8 requests
                    var originalOpen = XMLHttpRequest.prototype.open;
                    XMLHttpRequest.prototype.open = function(method, url) {
                      if (typeof url === 'string' && url.indexOf('.m3u8') !== -1) {
                        if (!window.__m3u8Sent) {
                          window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'm3u8_found', url: url }));
                          window.__m3u8Sent = true;
                        }
                      }
                      return originalOpen.apply(this, arguments);
                    };

                    // Also periodically check video tag src just in case
                    setInterval(function() {
                      var v = document.querySelector('video');
                      if (v && v.src && v.src.indexOf('.m3u8') !== -1) {
                        if (!window.__m3u8Sent) {
                          window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'm3u8_found', url: v.src }));
                          window.__m3u8Sent = true;
                        }
                      }
                    }, 1000);

                    // Handle messages from React Native -> WebView
                    var _rnwListener = function(event) {
                      try {
                        var msg = typeof event.data === 'string' ? JSON.parse(event.data) : event.data;
                        if (!msg) return;
                        var video = document.getElementById('vid') || document.querySelector('video');
                        if (!video) return;
                        if (msg.type === 'setSpeed') {
                          video.playbackRate = msg.value;
                        } else if (msg.type === 'seek') {
                          video.currentTime = msg.value;
                        } else if (msg.type === 'play') {
                          video.play().catch(function(){});
                        } else if (msg.type === 'pause') {
                          video.pause();
                        }
                      } catch(e) {}
                    };
                    window.addEventListener('message', _rnwListener);
                    document.addEventListener('message', _rnwListener);

                    if ('mediaSession' in navigator) {
                      try {
                        navigator.mediaSession.metadata = new MediaMetadata({
                          title: 'Kaizoku Stream',
                          artist: 'Kaizoku'
                        });
                        navigator.mediaSession.setActionHandler('play', function() {
                          window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'mediaSessionPlay' }));
                        });
                        navigator.mediaSession.setActionHandler('pause', function() {
                          window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'mediaSessionPause' }));
                        });
                      } catch(e) {}
                    }
                  })();
                  true;
                `}
                javaScriptEnabled
                originWhitelist={['*']}
                mixedContentMode="always"
                onMessage={(e) => {
                  try {
                    const msg = JSON.parse(e.nativeEvent.data);
                    if (msg.type === 'm3u8_found' && streamUrl && streamUrl.uri) {
                      console.log('[DEBUG] Extracted m3u8 dynamically from iframe:', msg.url);
                      // Apply proxy if configured
                      let finalM3u8 = msg.url;
                      const rawBaseUrl = process.env.EXPO_PUBLIC_CF_WORKER_URL || 'https://aonime-proxy.bgtoons.workers.dev/';
                      if (rawBaseUrl) {
                        let proxyBase = rawBaseUrl.trim();
                        if (!proxyBase.startsWith('http') && !proxyBase.startsWith('/')) {
                          proxyBase = `https://${proxyBase}`;
                        }
                        const proxySep = proxyBase.includes('?') ? '&' : '?';
                        const refererParam = streamUrl.uri ? `&referer=${encodeURIComponent(streamUrl.uri)}` : '';
                        finalM3u8 = `${proxyBase}${proxySep}url=${encodeURIComponent(msg.url)}${refererParam}`;
                      }

                      // Switch from iframe embed to native HLS player using the extracted url
                      const rawTime = progressRef.current?.time || 0;
                      const resumeTime = isProgressCompleted(rawTime, progressRef.current?.duration) ? 0 : rawTime;
                      const newHtml = buildPlayerHTML(finalM3u8, streamUrl.uri, chosenTracksRef.current, playbackSpeedRef.current, resumeTime, subtitlesEnabledRef.current, introData, outroData, isPlayingRef.current || prefs.autoPlay, subStyleRef.current);
                      const nextStream = { html: newHtml, baseUrl: streamUrl.uri };
                      streamUrlRef.current = nextStream;
                      setStreamUrl(nextStream);
                    } else if (msg.type === 'openSettings') {
                      setActiveMenu('main');
                      setIsSettingsOpen(true);
                    } else if (msg.type === 'goBack') {
                      if (isFullscreenRef.current) {
                        toggleFullscreenState(false);
                      } else {
                        close();
                      }
                    } else if (msg.type === 'toggleFullscreen') {
                      toggleFullscreenState();
                    } else if (msg.type === 'ended') {
                      if (hasEndedCurrentEpRef.current) return;
                      hasEndedCurrentEpRef.current = true;
                      const completedEpIdx = currentEpIdxRef.current;
                      const completedDur = msg.payload?.duration || durationRef.current || progressRef.current?.duration || 0;
                      const epCount = episodesRef.current?.length || 0;
                      progressRef.current = { time: 0, duration: 0 };
                      setCurrentTime(0);
                      setScrubTime(0);

                      if (prefs.autoNext && completedEpIdx + 1 < epCount) {
                        changeEpisode(completedEpIdx + 1, null, null, {
                          fromEnded: true,
                          completedEpIdx,
                          completedDur,
                        });
                      } else if (animeIdRef.current) {
                        updateProgress({
                          animeId: animeIdRef.current,
                          episodeIndex: completedEpIdx,
                          progress: 0,
                          duration: completedDur,
                        });
                        if (userUidRef.current) {
                          updateProgressInCloud(userUidRef.current, animeIdRef.current, completedEpIdx, 0, completedDur).catch(() => { });
                        }
                      }
                      // Keep orientation unchanged when episode ends
                    } else if (msg.type === 'nextEpisode') {
                      const epIdx = currentEpIdxRef.current;
                      if (epIdx + 1 < (episodesRef.current?.length || 0)) {
                        changeEpisode(epIdx + 1);
                      }
                    } else if (msg.type === 'prevEpisode') {
                      const epIdx = currentEpIdxRef.current;
                      if (epIdx > 0) {
                        changeEpisode(epIdx - 1);
                      }
                    } else if (msg.type === 'playbackState') {
                      setIsPlaying(msg.payload.playing);
                      isPlayingRef.current = msg.payload.playing;
                      if (!msg.payload.playing) {
                        saveCurrentProgress();
                      } else if (isControlsVisibleRef.current) {
                        showControls();
                      }
                    } else if (msg.type === 'buffering') {
                      setIsBuffering(msg.payload);
                      isBufferingRef.current = !!msg.payload;
                    } else if (msg.type === 'loaded') {
                      setDuration(msg.payload.duration);
                      durationRef.current = msg.payload.duration;
                      setIsVideoLoading(false);
                      showControls();
                    } else if (msg.type === 'timeUpdate' && msg.payload) {
                      if (!isScrubbingRef.current && (Date.now() - lastSeekTimeRef.current >= 800)) {
                        setCurrentTime(msg.payload.time);
                      }
                      if (msg.payload.duration) {
                        setDuration(msg.payload.duration);
                        durationRef.current = msg.payload.duration;
                      }
                      if (msg.payload.buffered !== undefined) setBufferedTime(msg.payload.buffered);
                      setShowSkip(msg.payload.showSkip);
                      setSkipTarget(msg.payload.skipTarget);
                      setSkipText(msg.payload.skipText);

                      if (prefs.autoSkip && msg.payload.showSkip && msg.payload.skipTarget > 0 && lastSkippedTargetRef.current !== msg.payload.skipTarget) {
                        lastSkippedTargetRef.current = msg.payload.skipTarget;
                        webviewRef.current.postMessage(JSON.stringify({ type: 'seek', value: msg.payload.skipTarget }));
                        setShowSkip(false);
                      }

                      progressRef.current = { time: msg.payload.time, duration: msg.payload.duration };
                      const now = Date.now();
                      if (!progressRef.current._lastSave || now - progressRef.current._lastSave > 15000) {
                        progressRef.current._lastSave = now;
                        saveCurrentProgress(msg.payload.time, msg.payload.duration);
                      }

                      // Start loading next episode link 7 minutes before end so episode change avoids waiting
                      const epTime = msg.payload.time || 0;
                      const epDur = msg.payload.duration || durationRef.current || 0;
                      const nextEpIdx = currentEpIdxRef.current + 1;
                      const totalEps = episodesRef.current?.length || 0;
                      if (
                        epDur > 0 &&
                        epTime > 0 &&
                        (epDur - epTime) <= PREFETCH_LEAD_SECONDS &&
                        nextEpIdx < totalEps &&
                        !isStreamLoadingRef.current &&
                        streamUrlRef.current
                      ) {
                        maybePrefetchNextEpisode(nextEpIdx);
                      }
                    } else if (msg.type === 'error') {
                      if (usedPrefetchRef.current && !prefetchFallbackRetriedRef.current) {
                        prefetchFallbackRetriedRef.current = true;
                        usedPrefetchRef.current = false;
                        setIsBuffering(false);
                        isBufferingRef.current = false;
                        fetchStream(null, { bypassPrefetch: true });
                        return;
                      }
                      setIsVideoLoading(false);
                      setIsStreamLoading(false);
                      isStreamLoadingRef.current = false;
                      setIsBuffering(false);
                      isBufferingRef.current = false;
                      setStreamUrl(null); // Force error state
                    } else if (msg.type === 'controlsVisibility') {
                      setIsControlsVisible(msg.payload);
                      isControlsVisibleRef.current = !!msg.payload;
                    } else if (msg.type === 'mediaSessionPlay') {
                      togglePlayPause(true);
                    } else if (msg.type === 'mediaSessionPause') {
                      togglePlayPause(false);
                    } else if (msg.type === 'mediaStats') {
                      setMediaStats(msg.payload);
                    } else if (msg.type === 'qualities') {
                      const rawLevels = Array.isArray(msg.payload) ? msg.payload : (msg.payload?.levels || []);
                      const seen = new Set();
                      const filtered = [];

                      rawLevels.forEach((l, idx) => {
                        let h = l.height || 0;
                        // Fallback if HLS assigns same height to multiple levels due to fake bitrates
                        if (seen.has(h)) {
                          const stds = [1080, 720, 480, 360, 240];
                          h = stds[idx] || (h - 1);
                          while (seen.has(h)) h -= 1;
                        }
                        seen.add(h);
                        filtered.push({ ...l, height: h });
                      });

                      // If HLS provided only 1 level, but server provided multiple quality URLs in allSources
                      if (filtered.length <= 1 && chosenAllSourcesRef.current?.length > 1) {
                        chosenAllSourcesRef.current.forEach((s, i) => {
                          const match = (s.label || '').match(/(\d{3,4})/);
                          const h = match ? parseInt(match[1], 10) : (1080 - i * 240);
                          if (!seen.has(h)) {
                            seen.add(h);
                            filtered.push({ height: h, index: i, fileUrl: s.file });
                          }
                        });
                      }

                      filtered.sort((a, b) => (b.height || 0) - (a.height || 0));
                      const levels = [{ height: 'Auto', index: -1 }, ...filtered];

                      // Only update qualityLevels if new list has MORE or EQUAL levels
                      // (prevents HLS level-locking from wiping out the parsed list)
                      setQualityLevels(prev => (levels.length >= prev.length ? levels : prev));

                      if (prefs.defaultQuality) {
                        const target = levels.find(l => String(l.height) === String(prefs.defaultQuality));
                        if (target) {
                          setCurrentQuality(target.index);
                          // Do not postMessage setQuality here as it triggers HLS.js level-locking
                        }
                      }
                    }
                  } catch (_) { }
                }}
              />
            </View>
          ) : null}

          {!isStreamLoading && !streamUrl && !isVideoLoading && (
            <View style={S.videoInner}>
              <Ionicons name="videocam-off-outline" size={32} color="#4b5563" style={{ marginBottom: 12 }} />
              <Text style={{ color: '#6b7280', fontSize: 14 }}>Stream not available for {playingTitle}</Text>
            </View>
          )}
        </Animated.View>

        {/* Miniplayer Controls (Stationary) */}
        {isMinimized && (
          <View style={[StyleSheet.absoluteFill, { backgroundColor: 'transparent', zIndex: 20, elevation: 20 }]}>
            <TouchableOpacity style={StyleSheet.absoluteFill} activeOpacity={1} onPress={() => {
              LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
              maximize();
            }} />
            <TouchableOpacity style={{ position: 'absolute', top: 6, right: 6, padding: 6, backgroundColor: 'rgba(0,0,0,0.7)', borderRadius: 12 }} onPress={close}>
              <Ionicons name="close" size={16} color="#fff" />
            </TouchableOpacity>
            <TouchableOpacity style={{ position: 'absolute', bottom: 6, right: 6, padding: 6, backgroundColor: 'rgba(0,0,0,0.7)', borderRadius: 12 }} onPress={togglePlayPause}>
              <Ionicons name={isPlaying ? "pause" : "play"} size={16} color="#fff" style={{ marginLeft: isPlaying ? 0 : 2 }} />
            </TouchableOpacity>
          </View>
        )}

        {/* Unified Gesture & UI Layer */}
        {!isInPip && !isMinimized && (
          <View style={[StyleSheet.absoluteFill, { zIndex: 10 }]} {...panResponder.panHandlers}>
            {/* Independent Loading / Buffering Spinner — stays visible even when controls auto-hide */}
            {(isStreamLoading || isVideoLoading || isBuffering) && (
              <View style={[StyleSheet.absoluteFill, { alignItems: 'center', justifyContent: 'center', zIndex: 15 }]} pointerEvents="none">
                <ActivityIndicator size={60} color="#FF0000" />
              </View>
            )}

            <Animated.View
              pointerEvents={isControlsVisible ? 'box-none' : 'none'}
              style={[StyleSheet.absoluteFill, { backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'space-between', opacity: controlsOpacity }]}
            >
              {/* Modern Top Bar */}
              {!isLocked && (
                <LinearGradient colors={['rgba(0,0,0,0.7)', 'transparent']} style={[S.nativeTopBar, { paddingTop: isFullscreen ? Math.max(insets.top, 16) : 10, paddingLeft: Math.max(insets.left, 8), paddingRight: Math.max(insets.right, 8) }]} pointerEvents="box-none">
                  <TouchableOpacity onPress={handleBackPress} style={S.blurBtn}>
                    <Ionicons name="chevron-down" size={28} color="#fff" />
                  </TouchableOpacity>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                    <TouchableOpacity style={S.blurBtn} onPress={() => toggleSubtitles(!subtitlesEnabled)}>
                      {subtitlesEnabled ? (
                        <View style={{ backgroundColor: '#fff', borderRadius: 3, paddingHorizontal: 4, paddingVertical: 1.5, justifyContent: 'center', alignItems: 'center' }}>
                          <Text style={{ color: '#000', fontSize: 10, fontWeight: '900', letterSpacing: 0.5 }}>CC</Text>
                        </View>
                      ) : (
                        <View style={{ borderWidth: 1.5, borderColor: '#fff', borderRadius: 3, paddingHorizontal: 4, paddingVertical: 1.5, justifyContent: 'center', alignItems: 'center', opacity: 0.6 }}>
                          <Text style={{ color: '#fff', fontSize: 10, fontWeight: '900', letterSpacing: 0.5 }}>CC</Text>
                        </View>
                      )}
                    </TouchableOpacity>
                    <TouchableOpacity onPress={() => { setActiveMenu('main'); setIsSettingsOpen(true); }} style={S.blurBtn}>
                      <Ionicons name="settings-outline" size={24} color="#fff" />
                    </TouchableOpacity>
                  </View>
                </LinearGradient>
              )}

              {/* Massive Center Controls */}
              {!(isStreamLoading || isVideoLoading || isBuffering) && !isLocked && (
                <View style={[StyleSheet.absoluteFill, { alignItems: 'center', justifyContent: 'center' }]} pointerEvents="box-none">
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: isFullscreen ? 60 : 36 }}>
                    <TouchableOpacity onPress={() => currentEpIdx > 0 && changeEpisode(currentEpIdx - 1)} style={{ padding: 10 }} disabled={currentEpIdx === 0}>
                      <Ionicons name="play-skip-back" size={isFullscreen ? 36 : 26} color="#fff" style={{ opacity: currentEpIdx > 0 ? 1 : 0.4 }} />
                    </TouchableOpacity>

                    <TouchableOpacity onPress={togglePlayPause} activeOpacity={0.7} style={{ padding: 10 }}>
                      <Ionicons name={isPlaying ? "pause" : "play"} size={isFullscreen ? 60 : 44} color="#fff" style={{ marginLeft: isPlaying ? 0 : (isFullscreen ? 4 : 3) }} />
                    </TouchableOpacity>

                    <TouchableOpacity onPress={() => currentEpIdx + 1 < (episodes?.length || 0) && changeEpisode(currentEpIdx + 1)} style={{ padding: 10 }} disabled={currentEpIdx + 1 >= (episodes?.length || 0)}>
                      <Ionicons name="play-skip-forward" size={isFullscreen ? 36 : 26} color="#fff" style={{ opacity: currentEpIdx + 1 < (episodes?.length || 0) ? 1 : 0.4 }} />
                    </TouchableOpacity>
                  </View>
                </View>
              )}

              {/* Full-width Bottom Controls with Seek Bar touching bottom of player */}
              <View style={{ position: 'absolute', bottom: isFullscreen ? Math.max(insets.bottom, 16) : 0, left: 0, right: 0, zIndex: 100 }} pointerEvents="box-none">
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: Math.max(insets.left, 16), paddingRight: Math.max(insets.right, 16), paddingBottom: 4, zIndex: 10 }}>
                  {/* YouTube Style Time Pill */}
                  <View style={[S.timePillContainer, isLocked && { opacity: 0 }]}>
                    <Text style={S.timePillCurrent}>
                      {formatTime(isScrubbing ? scrubTime : currentTime)}
                    </Text>
                    <Text style={S.timePillSep}> / </Text>
                    <Text style={S.timePillDuration}>
                      {formatTime(duration)}
                    </Text>
                  </View>

                  <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                    {isFullscreen && (
                      <TouchableOpacity
                        onPress={() => {
                          const newLock = !isLocked;
                          setIsLocked(newLock);
                          isLockedRef.current = newLock;
                        }}
                        style={{ padding: 6, marginRight: 8 }}
                      >
                        <Ionicons name={isLocked ? "lock-closed" : "lock-open"} size={20} color={isLocked ? "#FF3B30" : "#fff"} />
                      </TouchableOpacity>
                    )}
                    {!isLocked && (
                      <TouchableOpacity onPress={() => toggleFullscreenState()} style={{ padding: 6 }}>
                        <Ionicons name={isFullscreen ? "contract" : "expand"} size={20} color="#fff" />
                      </TouchableOpacity>
                    )}
                  </View>
                </View>

                {/* Dedicated high-hit-area Seek Bar */}
                {!isLocked && (
                  <View
                    ref={progressBarRef}
                    style={[
                      S.nativeProgressBarContainer,
                      {
                        paddingLeft: isFullscreen ? Math.max(insets.left, 16) : 0,
                        paddingRight: isFullscreen ? Math.max(insets.right, 16) : 0,
                      }
                    ]}
                    onLayout={(e) => {
                      const { width } = e.nativeEvent.layout;
                      const safeLeft = isFullscreenRef.current ? Math.max(insetsRef.current?.left || 0, 16) : 0;
                      const safeRight = isFullscreenRef.current ? Math.max(insetsRef.current?.right || 0, 16) : 0;
                      const usableW = width - safeLeft - safeRight;
                      if (usableW > 0) {
                        setTrackWidth(usableW);
                        progressBarLayout.current.width = usableW;
                        progressBarLayout.current.x = safeLeft;
                      }
                      progressBarRef.current?.measure((x, y, w, h, pageX, pageY) => {
                        if (w > 0) {
                          progressBarLayout.current = {
                            x: pageX + safeLeft,
                            width: w - safeLeft - safeRight,
                          };
                        }
                      });
                    }}
                    {...scrubPanResponder.panHandlers}
                  >
                    <View style={S.progressTrackWrapper} pointerEvents="none">
                      {/* Background track */}
                      <View style={S.nativeProgressTrack} />
                      {/* Buffered fill */}
                      <View style={[S.nativeProgressBuffered, { width: `${duration > 0 ? Math.min(100, (bufferedTime / duration) * 100) : 0}%` }]} />

                      {/* Intro & Outro marks */}
                      {introData && duration > 0 && (
                        <View style={{ position: 'absolute', bottom: 0, height: isScrubbing ? 4 : 2.5, backgroundColor: 'rgba(252, 165, 109, 0.75)', left: `${(introData.start / duration) * 100}%`, width: `${((introData.end - introData.start) / duration) * 100}%`, borderRadius: 1.5 }} />
                      )}
                      {outroData && duration > 0 && (
                        <View style={{ position: 'absolute', bottom: 0, height: isScrubbing ? 4 : 2.5, backgroundColor: 'rgba(252, 165, 109, 0.75)', left: `${(outroData.start / duration) * 100}%`, width: `${((outroData.end - outroData.start) / duration) * 100}%`, borderRadius: 1.5 }} />
                      )}

                      {/* Played fill */}
                      <View style={[S.nativeProgressFill, { height: isScrubbing ? 4 : 2.5, width: `${duration > 0 ? Math.min(100, ((isScrubbing ? scrubTime : currentTime) / duration) * 100) : 0}%` }]} />
                      {/* Red Dot with Animated Scale — 1 layer above everything */}
                      <Animated.View
                        style={[
                          S.nativeProgressDot,
                          {
                            left: `${duration > 0 ? Math.min(100, ((isScrubbing ? scrubTime : currentTime) / duration) * 100) : 0}%`,
                            marginLeft: -7,
                            transform: [{ scale: scrubDotScale }],
                          }
                        ]}
                      />
                    </View>
                  </View>
                )}
              </View>
            </Animated.View>
          </View>
        )}

        {/* Skip Accumulator Overlay (Stationary) */}
        {skipAccumulator !== 0 && (
          <View style={[StyleSheet.absoluteFill, { zIndex: 20, pointerEvents: 'none', justifyContent: 'center', alignItems: skipAccumulator > 0 ? 'flex-end' : 'flex-start', paddingLeft: Math.max(insets.left, 60), paddingRight: Math.max(insets.right, 60) }]}>
            <View style={{ backgroundColor: 'rgba(0,0,0,0.6)', borderRadius: 40, padding: 20, alignItems: 'center' }}>
              <Ionicons name={skipAccumulator > 0 ? 'play-forward' : 'play-back'} size={32} color="#fff" />
              <Text style={{ color: '#fff', fontSize: 16, fontWeight: '700', marginTop: 8 }}>
                {skipAccumulator > 0 ? `+${skipAccumulator}s` : `${skipAccumulator}s`}
              </Text>
            </View>
          </View>
        )}

        {/* Hold-to-2x Speed Overlay (Stationary) */}
        {!isInPip && !isMinimized && isHoldingSpeed && (
          <View style={[StyleSheet.absoluteFill, { zIndex: 25, pointerEvents: 'none', justifyContent: 'flex-start', alignItems: 'center', paddingTop: 16 }]}>
            <View style={{ backgroundColor: 'rgba(0,0,0,0.75)', borderRadius: 20, paddingHorizontal: 10, paddingVertical: 4, flexDirection: 'row', alignItems: 'center', gap: 4 }}>
              <Ionicons name="flash" size={12} color="#fbbf24" />
              <Text style={{ color: '#fff', fontSize: 12, fontWeight: '700' }}>2×</Text>
            </View>
          </View>
        )}

        {/* Skip Intro Button (Stationary) */}
        {!isInPip && !isMinimized && showSkip && (
          <TouchableOpacity style={[S.nativeSkipBtn, { bottom: Math.max(insets.bottom, isFullscreen ? 60 : 50), right: Math.max(insets.right, 20) }]} onPress={() => {
            if (webviewRef.current) webviewRef.current.postMessage(JSON.stringify({ type: 'seek', value: skipTarget }));
            setShowSkip(false);
          }}>
            <Text style={S.nativeSkipText}>{skipText}</Text>
          </TouchableOpacity>
        )}
      </View>

      {/* ── SCROLLABLE CONTENT — hidden while in native PiP bubble or in-app miniplayer ────────────── */}
      {
        !isFullscreen && !isInPip && !isMinimized && (
          <View style={{ flex: 1 }}>
            <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingBottom: 40 }} stickyHeaderIndices={[1]}>
              <View style={{ paddingHorizontal: 16, paddingTop: 16 }}>

                {/* Episode title (Clickable for Description) */}
                <TouchableOpacity activeOpacity={0.7} onPress={() => { LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut); setIsDescOpen(true); }} style={{ marginBottom: 16 }}>
                  <Text style={S.epMainTitle}>{playingTitle}</Text>
                  <Text style={S.epMeta}>
                    8.6K views • {currentEp?.air_date ? getTimeAgo(currentEp.air_date) : '3 days ago'} • #59 trending  <Text style={{ color: '#fff', fontWeight: 'bold' }}>...more</Text>
                  </Text>
                </TouchableOpacity>

                {/* Show info row */}
                <View style={S.showRow}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, flex: 1 }}>
                    <Image source={{ uri: coverImage }} style={S.showAvatar} />
                    <View style={{ flex: 1 }}>
                      <Text style={S.showTitle} numberOfLines={1}>{animeTitle}</Text>
                      <Text style={S.showSubs}>5.1K users</Text>
                    </View>
                  </View>
                  <TouchableOpacity style={[S.addListBtn, savedStatus && { backgroundColor: '#1a1a1a', borderWidth: 1, borderColor: '#333' }]} onPress={() => setIsSaveMenuOpen(true)}>
                    <Text style={[S.addListText, savedStatus && { color: '#fff' }]}>{savedStatus || 'Add to List'}</Text>
                  </TouchableOpacity>
                </View>

                {/* Action buttons */}
                <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: 20 }}>
                  <View style={{ flexDirection: 'row', gap: 12 }}>
                    {/* Like/Dislike */}
                    <View style={S.likeGroup}>
                      <TouchableOpacity style={S.likeBtn} onPress={() => handleReaction('like')} activeOpacity={0.7}>
                        <Ionicons name={userReaction === 'like' ? "thumbs-up" : "thumbs-up-outline"} size={18} color="#fff" />
                        <Text style={{ color: '#fff', fontSize: 13, marginLeft: 6, fontWeight: '600' }}>{reactionCounts.likes > 0 ? reactionCounts.likes : 'Like'}</Text>
                      </TouchableOpacity>
                      <View style={{ width: 1, backgroundColor: '#333' }} />
                      <TouchableOpacity style={S.likeBtn} onPress={() => handleReaction('dislike')} activeOpacity={0.7}>
                        <Ionicons name={userReaction === 'dislike' ? "thumbs-down" : "thumbs-down-outline"} size={18} color="#fff" />
                        {reactionCounts.dislikes > 0 && <Text style={{ color: '#fff', fontSize: 13, marginLeft: 6, fontWeight: '600' }}>{reactionCounts.dislikes}</Text>}
                      </TouchableOpacity>
                    </View>
                    {/* Dub */}
                    <TouchableOpacity
                      style={[S.actionChip, activeType === 'dub' && S.actionChipActive]}
                      onPress={toggleDub}
                    >
                      <Ionicons name="mic-outline" size={18} color={activeType === 'dub' ? '#000' : '#fff'} />
                      <Text style={[S.actionChipText, activeType === 'dub' && { color: '#000' }]}>Dub</Text>
                    </TouchableOpacity>
                    {/* Server */}
                    <TouchableOpacity
                      style={S.actionChip}
                      onPress={() => { setActiveMenu('server'); setIsSettingsOpen(true); }}
                    >
                      <Ionicons name="desktop-outline" size={18} color="#fff" />
                      <Text style={S.actionChipText}>Server</Text>
                    </TouchableOpacity>
                    {/* Share */}
                    <TouchableOpacity style={S.actionChip}>
                      <Ionicons name="share-social-outline" size={18} color="#fff" />
                      <Text style={S.actionChipText}>Share</Text>
                    </TouchableOpacity>
                  </View>
                </ScrollView>

                {/* Warning banner */}
                {showServerWarning && (
                  <View style={S.warningBanner}>
                    <Ionicons name="alert-circle-outline" size={18} color="#fca56d" style={{ marginTop: 2, flexShrink: 0 }} />
                    <Text style={S.warningText}>
                      If the current server doesn't work, feel free to try the other available servers.
                    </Text>
                    <TouchableOpacity onPress={() => setShowServerWarning(false)}>
                      <Ionicons name="close" size={16} color="#fca56d" />
                    </TouchableOpacity>
                  </View>
                )}

                {/* ── COMMENTS PREVIEW ── */}
                <TouchableOpacity
                  style={{ backgroundColor: '#1c1d22', borderRadius: 14, padding: 16, marginBottom: 20, marginHorizontal: 0 }}
                  onPress={() => setIsCommentsOpen(true)}
                  activeOpacity={0.8}
                >
                  <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: topComment ? 12 : 0 }}>
                    <Text style={{ color: '#fff', fontSize: 16, fontWeight: '700' }}>Comments</Text>
                    <Text style={{ color: '#9ca3af', fontSize: 13, fontWeight: '500', marginLeft: 6 }}>{commentCount}</Text>
                  </View>

                  {topComment ? (
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                      {topComment.photoURL ? (
                        <Image source={{ uri: topComment.photoURL }} style={{ width: 28, height: 28, borderRadius: 14, backgroundColor: '#2a2a2a' }} />
                      ) : (
                        <View style={{ width: 28, height: 28, borderRadius: 14, backgroundColor: '#4f46e5', alignItems: 'center', justifyContent: 'center' }}>
                          <Text style={{ color: '#fff', fontSize: 14, fontWeight: '700' }}>{(topComment.displayName || '?').charAt(0).toUpperCase()}</Text>
                        </View>
                      )}
                      <Text style={{ color: '#d1d5db', fontSize: 13, flex: 1 }} numberOfLines={1}>
                        {topComment.spoiler ? 'Spoiler comment' : topComment.text}
                      </Text>
                    </View>
                  ) : (
                    <Text style={{ color: '#6b7280', fontSize: 13, marginTop: 4 }}>No comments yet</Text>
                  )}
                </TouchableOpacity>
              </View>

              {/* Tabs (Sticky) */}
              <View style={{ backgroundColor: '#050505', zIndex: 10, paddingHorizontal: 16, paddingTop: 12 }}>
                <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: 20 }}>
                  <View style={{ flexDirection: 'row', gap: 8, paddingBottom: 16, borderBottomWidth: 1, borderBottomColor: '#1a1a1a' }}>
                    {['Episodes', 'Related', 'More like this', 'Recently Up'].map(tab => (
                      <TouchableOpacity
                        key={tab}
                        onPress={() => setActiveTab(tab)}
                        style={[S.tabChip, activeTab === tab && S.tabChipActive]}
                      >
                        <Text style={[S.tabChipText, activeTab === tab && S.tabChipTextActive]}>{tab}</Text>
                      </TouchableOpacity>
                    ))}
                  </View>
                </ScrollView>
              </View>

              {/* Tabs Content */}
              <View style={{ paddingHorizontal: 16 }}>

                {/* ── EPISODES TAB ─────────────────────────────────────────────────── */}
                {activeTab === 'Episodes' && (
                  <View>
                    {/* Header */}
                    <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
                      <View style={S.epCountBadge}>
                        <Text style={S.epCountText}>{episodes.length || 2} Episodes</Text>
                      </View>
                      <View style={{ flexDirection: 'row', gap: 8 }}>
                        <TouchableOpacity style={S.epActionBtn} onPress={() => fetchStream(null, { bypassPrefetch: true })}>
                          <Ionicons name="refresh-outline" size={16} color="#9ca3af" />
                        </TouchableOpacity>
                        <TouchableOpacity style={S.epActionBtn} onPress={() => { setSortOrder(p => p === 'asc' ? 'desc' : 'asc'); setEpisodePage(0); }}>
                          <Ionicons name="swap-vertical-outline" size={16} color={sortOrder === 'desc' ? '#fff' : '#9ca3af'} />
                        </TouchableOpacity>
                      </View>
                    </View>

                    {episodes.length === 0 ? (
                      <View style={S.emptyState}>
                        <Text style={S.emptyTitle}>Episodes loading...</Text>
                        <Text style={S.emptySub}>Go back to Details to load episodes first.</Text>
                      </View>
                    ) : (
                      pagedEps.map((ep, idx) => {
                        const originalIndex = episodes.findIndex(e => e === ep);
                        return (
                          <EpisodeCard
                            key={ep.id || idx}
                            ep={ep}
                            isActive={originalIndex === currentEpIdx}
                            coverImage={coverImage}
                            onPress={() => changeEpisode(originalIndex)}
                          />
                        );
                      })
                    )}

                    {/* Pagination */}
                    {totalEpPages > 1 && (
                      <View style={S.pagination}>
                        <TouchableOpacity style={S.pageBtn} onPress={() => setEpisodePage(0)} disabled={episodePage === 0}>
                          <Text style={S.pageBtnText}>{'<<'}</Text>
                        </TouchableOpacity>
                        <TouchableOpacity style={S.pageBtn} onPress={() => setEpisodePage(p => Math.max(0, p - 1))} disabled={episodePage === 0}>
                          <Text style={S.pageBtnText}>{'<'}</Text>
                        </TouchableOpacity>
                        <View style={S.pageNum}>
                          <Text style={S.pageNumText}>{episodePage + 1} / {totalEpPages}</Text>
                        </View>
                        <TouchableOpacity style={S.pageBtn} onPress={() => setEpisodePage(p => Math.min(totalEpPages - 1, p + 1))} disabled={episodePage === totalEpPages - 1}>
                          <Text style={S.pageBtnText}>{'>'}</Text>
                        </TouchableOpacity>
                        <TouchableOpacity style={S.pageBtn} onPress={() => setEpisodePage(totalEpPages - 1)} disabled={episodePage === totalEpPages - 1}>
                          <Text style={S.pageBtnText}>{'>>'}</Text>
                        </TouchableOpacity>
                      </View>
                    )}
                  </View>
                )}

                {/* ── RELATED TAB ──────────────────────────────────────────────────── */}
                {activeTab === 'Related' && (
                  <View>
                    {relations.length > 0 ? relations.map(rel => (
                      <TouchableOpacity
                        key={`rel-${rel.id}`}
                        style={S.relCard}
                        onPress={() => {
                          minimize();
                          navigate('Details', { animeId: rel.id });
                        }}
                        activeOpacity={0.85}
                      >
                        <Image source={{ uri: rel.coverImage }} style={S.relImg} resizeMode="cover" />
                        <View style={{ flex: 1, justifyContent: 'center' }}>
                          <Text style={S.relType}>{rel.relationType}</Text>
                          <Text style={S.relTitle} numberOfLines={1}>{rel.title}</Text>
                          <Text style={S.relMeta}>{rel.format}  {rel.year}</Text>
                        </View>
                      </TouchableOpacity>
                    )) : (
                      <View style={S.emptyState}>
                        <Text style={S.emptyTitle}>No related media found.</Text>
                      </View>
                    )}
                  </View>
                )}

                {/* ── MORE LIKE THIS TAB ────────────────────────────────────────────── */}
                {activeTab === 'More like this' && (
                  <View>
                    {recommendations.length > 0 ? recommendations.map(rec => (
                      <TouchableOpacity
                        key={`rec-${rec.id}`}
                        style={S.relCard}
                        onPress={() => {
                          minimize();
                          navigate('Details', { animeId: rec.id });
                        }}
                        activeOpacity={0.85}
                      >
                        <Image source={{ uri: rec.coverImage }} style={[S.relImg, { width: 72, height: 100 }]} resizeMode="cover" />
                        <View style={{ flex: 1, justifyContent: 'center' }}>
                          <Text style={S.relTitle} numberOfLines={2}>{rec.title}</Text>
                          <Text style={S.relMeta}>{[rec.format, rec.season, rec.year].filter(Boolean).join('  ')}</Text>
                        </View>
                      </TouchableOpacity>
                    )) : (
                      <View style={S.emptyState}>
                        <Text style={S.emptyTitle}>No recommendations found.</Text>
                      </View>
                    )}
                  </View>
                )}

                {/* ── RECENTLY UP TAB ─────────────────────────────────────────────── */}
                {activeTab === 'Recently Up' && (
                  <View style={{ paddingTop: 8 }}>
                    {isRecentLoading ? (
                      <View style={{ paddingVertical: 20 }}>
                        <ActivityIndicator size="small" color="#fca56d" />
                      </View>
                    ) : recentReleases.length > 0 ? (
                      recentReleases.map((item, idx) => (
                        <VideoReleaseCard
                          key={`${item.id}_${idx}`}
                          anime={item}
                          onPress={() => play({
                            animeId: item.id,
                            animeTitle: item.title,
                            coverImage: item.image,
                            episodeIndex: item.epIndex
                          })}
                        />
                      ))
                    ) : (
                      <View style={S.emptyState}>
                        <Text style={S.emptyTitle}>No recent episodes found.</Text>
                      </View>
                    )}
                  </View>
                )}
              </View>
            </ScrollView>

            {/* ── DESCRIPTION SHEET (Not a Modal) ── */}
            {internalDescOpen && (
              <Animated.View {...descPanResponder.panHandlers} style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: '#0f0f0f', borderTopLeftRadius: 16, borderTopRightRadius: 16, elevation: 10, shadowColor: '#000', shadowOffset: { width: 0, height: -2 }, shadowOpacity: 0.5, shadowRadius: 10, transform: [{ translateY: descSlideY }] }}>
                {/* Drag Handle and Header Wrapper */}
                <View style={{ backgroundColor: 'transparent' }}>
                  {/* Drag Handle */}
                  <View style={{ alignItems: 'center', paddingTop: 10, paddingBottom: 4 }}>
                    <View style={{ width: 40, height: 4, backgroundColor: '#374151', borderRadius: 2 }} />
                  </View>

                  {/* Header */}
                  <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: '#1f2937' }}>
                    <Text style={{ color: '#fff', fontSize: 18, fontWeight: '700' }}>Description</Text>
                    <TouchableOpacity onPress={() => closeDescription()}>
                      <Ionicons name="close" size={24} color="#fff" />
                    </TouchableOpacity>
                  </View>
                </View>
                <ScrollView
                  showsVerticalScrollIndicator={false}
                  contentContainerStyle={{ padding: 16 }}
                  onScroll={(e) => { descScrollY.current = e.nativeEvent.contentOffset.y; }}
                  scrollEventThrottle={16}
                >
                  {/* Stats Row */}
                  <View style={{ flexDirection: 'row', gap: 12, marginBottom: 20 }}>
                    <View style={S.descStatBox}>
                      <Text style={S.descStatVal}>{reactionCounts.likes}</Text>
                      <Text style={S.descStatLabel}>Likes</Text>
                    </View>
                    <View style={S.descStatBox}>
                      <Text style={S.descStatVal}>{reactionCounts.dislikes}</Text>
                      <Text style={S.descStatLabel}>Dislikes</Text>
                    </View>
                    <View style={S.descStatBox}>
                      <Text style={S.descStatVal}>{currentEp?.air_date ? new Date(currentEp.air_date).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : 'Apr 3'}</Text>
                      <Text style={S.descStatLabel}>{currentEp?.air_date ? new Date(currentEp.air_date).getFullYear() : '2026'}</Text>
                    </View>
                  </View>

                  {/* Episode Description */}
                  <Text style={{ color: '#d1d5db', fontSize: 14, lineHeight: 22, marginBottom: 24 }}>
                    {currentEp?.overview || 'No description available for this episode.'}
                  </Text>

                  {/* Anime Info */}
                  <View style={{ flexDirection: 'row', gap: 16, marginBottom: 16 }}>
                    <Image source={{ uri: coverImage }} style={{ width: 80, height: 120, borderRadius: 8 }} resizeMode="cover" />
                    <View style={{ flex: 1, justifyContent: 'center' }}>
                      <Text style={{ color: '#fff', fontSize: 18, fontWeight: '700', marginBottom: 4 }}>{animeTitle}</Text>
                      <Text style={{ color: '#9ca3af', fontSize: 13, fontStyle: 'italic', marginBottom: 8 }}>
                        {nativeTitle || animeTitle}
                      </Text>
                    </View>
                  </View>

                  <Text style={{ color: '#d1d5db', fontSize: 14, lineHeight: 22, marginBottom: 24 }}>
                    {description ? description.replace(/<[^>]+>/g, '') : 'No series description available.'}
                  </Text>

                  {/* Genres */}
                  {genres && genres.length > 0 && (
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 40 }}>
                      {genres.map(g => (
                        <View key={g} style={S.descGenreChip}>
                          <Text style={S.descGenreText}>{g}</Text>
                        </View>
                      ))}
                    </View>
                  )}
                </ScrollView>
              </Animated.View>
            )}

            {/* ── COMMENTS SHEET (Inline) ── */}
            <CommentsSheet
              visible={isCommentsOpen}
              onClose={() => setIsCommentsOpen(false)}
              animeId={animeId}
              animeTitle={animeTitle}
              epNum={episodes[currentEpIdx]?.number || (currentEpIdx + 1)}
              asModal={false}
            />
          </View>
        )}

      {/* ── SETTINGS MODAL ─────────────────────────────────────────────────── */}
      <Modal
        visible={isSettingsOpen && !isInPip}
        transparent
        animationType={isFullscreen ? "fade" : "slide"}
        onRequestClose={closeSettings}
        statusBarTranslucent={true}
      >
        {isFullscreen ? (
          /* Landscape / Horizontal Mode: Floating Center Modal Card */
          <View style={[StyleSheet.absoluteFill, { backgroundColor: 'rgba(0,0,0,0.75)', justifyContent: 'center', alignItems: 'center' }]}>
            <TouchableWithoutFeedback onPress={closeSettings}>
              <View style={StyleSheet.absoluteFill} />
            </TouchableWithoutFeedback>
            <View
              style={[
                S.settingsLandscapeCard,
                {
                  width: Math.min(480, Math.max(340, (windowWidth > windowHeight ? windowWidth : windowHeight) - 64)),
                  height: Math.min(300, Math.max(240, (windowWidth > windowHeight ? windowHeight : windowWidth) - 24)),
                }
              ]}
            >
              {/* Header */}
              <View style={S.settingsLandscapeHeader}>
                {activeMenu !== 'main' ? (
                  <TouchableOpacity onPress={() => setActiveMenu(activeMenu === 'subtitles_customize' ? 'subtitles' : 'main')} style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingVertical: 4 }}>
                    <Ionicons name="arrow-back" size={20} color="#fff" />
                    <Text style={{ color: '#fff', fontSize: 16, fontWeight: '700' }}>
                      {activeMenu === 'speed' ? 'Playback speed' : activeMenu === 'quality' ? 'Quality' : activeMenu === 'subtitles' ? 'Subtitles/CC' : activeMenu === 'subtitles_customize' ? 'Subtitles/CC' : activeMenu === 'server' ? 'Server' : 'More'}
                    </Text>
                  </TouchableOpacity>
                ) : (
                  <Text style={{ color: '#fff', fontSize: 17, fontWeight: '700' }}>Settings</Text>
                )}
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 16 }}>
                  {activeMenu === 'subtitles' && (
                    <TouchableOpacity onPress={() => setActiveMenu('subtitles_customize')} activeOpacity={0.7}>
                      <Text style={{ color: '#d4c356', fontSize: 15, fontWeight: '600' }}>Customize</Text>
                    </TouchableOpacity>
                  )}
                  <TouchableOpacity onPress={closeSettings} style={{ padding: 6, borderRadius: 16, backgroundColor: 'rgba(255,255,255,0.1)' }}>
                    <Ionicons name="close" size={18} color="#fff" />
                  </TouchableOpacity>
                </View>
              </View>

              {/* Body with smooth scrolling */}
              <ScrollView
                style={{ flex: 1, width: '100%' }}
                contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 24 }}
                showsVerticalScrollIndicator={true}
                indicatorStyle="white"
                bounces={true}
                nestedScrollEnabled={true}
                keyboardShouldPersistTaps="handled"
              >
                {renderSettingsContent()}
              </ScrollView>
            </View>
          </View>
        ) : (
          /* Portrait / Vertical Mode: Sleek Slide-up Bottom Sheet */
          <View style={[StyleSheet.absoluteFill, { backgroundColor: 'rgba(0,0,0,0.65)', justifyContent: 'flex-end' }]}>
            <TouchableWithoutFeedback onPress={closeSettings}>
              <View style={StyleSheet.absoluteFill} />
            </TouchableWithoutFeedback>
            <View style={[S.settingsSheet, { maxHeight: Math.min(520, windowHeight * 0.75) }]}>
              {/* Drag handle */}
              <View style={S.settingsHandleWrap}>
                <View style={S.settingsHandle} />
              </View>

              {/* Portrait Header */}
              <View style={[S.settingsLandscapeHeader, { borderBottomColor: 'rgba(255,255,255,0.1)', paddingVertical: 10 }]}>
                {activeMenu !== 'main' ? (
                  <TouchableOpacity onPress={() => setActiveMenu(activeMenu === 'subtitles_customize' ? 'subtitles' : 'main')} style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingVertical: 4 }}>
                    <Ionicons name="arrow-back" size={20} color="#fff" />
                    <Text style={{ color: '#fff', fontSize: 16, fontWeight: '700' }}>
                      {activeMenu === 'speed' ? 'Playback speed' : activeMenu === 'quality' ? 'Quality' : activeMenu === 'subtitles' ? 'Subtitles/CC' : activeMenu === 'subtitles_customize' ? 'Subtitles/CC' : activeMenu === 'server' ? 'Server' : 'More'}
                    </Text>
                  </TouchableOpacity>
                ) : (
                  <Text style={{ color: '#fff', fontSize: 17, fontWeight: '700' }}>Settings</Text>
                )}
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 16 }}>
                  {activeMenu === 'subtitles' && (
                    <TouchableOpacity onPress={() => setActiveMenu('subtitles_customize')} activeOpacity={0.7}>
                      <Text style={{ color: '#d4c356', fontSize: 15, fontWeight: '600' }}>Customize</Text>
                    </TouchableOpacity>
                  )}
                  <TouchableOpacity onPress={closeSettings} style={{ padding: 6, borderRadius: 16, backgroundColor: 'rgba(255,255,255,0.1)' }}>
                    <Ionicons name="close" size={18} color="#fff" />
                  </TouchableOpacity>
                </View>
              </View>

              <ScrollView
                style={{ width: '100%' }}
                contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 36 }}
                showsVerticalScrollIndicator={true}
                indicatorStyle="white"
                bounces={true}
                nestedScrollEnabled={true}
                keyboardShouldPersistTaps="handled"
              >
                {renderSettingsContent()}
              </ScrollView>
            </View>
          </View>
        )}
      </Modal>

      {/* ── SAVE MENU MODAL ── */}
      <Modal visible={isSaveMenuOpen} transparent animationType="fade" onRequestClose={() => setIsSaveMenuOpen(false)}>
        <View style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.6)', justifyContent: 'center', alignItems: 'center' }}>
          <TouchableWithoutFeedback onPress={() => setIsSaveMenuOpen(false)}>
            <View style={StyleSheet.absoluteFill} />
          </TouchableWithoutFeedback>
          <View style={S.saveMenu}>
            <Text style={S.saveMenuTitle}>Add to List</Text>
            {['Planning', 'Watching', 'On hold', 'Dropped', 'Finished', 'Rewatching'].map(status => (
              <TouchableOpacity key={status} style={S.saveMenuBtn} onPress={() => handleSaveStatus(status)}>
                <View style={S.saveMenuRadio}>
                  {savedStatus === status && <View style={S.saveMenuRadioInner} />}
                </View>
                <Text style={S.saveMenuBtnText}>{status}</Text>
              </TouchableOpacity>
            ))}
            {savedStatus && (
              <TouchableOpacity style={[S.saveMenuBtn, { marginTop: 8, borderTopWidth: 1, borderTopColor: '#222', paddingTop: 16 }]} onPress={() => handleSaveStatus('Remove')}>
                <Ionicons name="trash-outline" size={18} color="#ef4444" style={{ marginRight: 12 }} />
                <Text style={[S.saveMenuBtnText, { color: '#ef4444' }]}>Remove from List</Text>
              </TouchableOpacity>
            )}
          </View>
        </View>
      </Modal>

    </Animated.View>
  );
}

export default function PlayerScreen() {
  const { playerState } = usePlayer();
  if (!playerState?.isActive || !playerState?.data) return null;
  return <PlayerScreenInner />;
}

const S = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#050505' },
  videoOuter: {
    width: '100%', backgroundColor: '#000',
    shadowColor: '#000', shadowOffset: { width: 0, height: 10 }, shadowOpacity: 0.8, shadowRadius: 30,
    zIndex: 50, elevation: 15,
  },
  videoInner: { flex: 1, backgroundColor: '#000', alignItems: 'center', justifyContent: 'center' },
  playerHeaderOverlay: {
    position: 'absolute', top: 0, left: 0, right: 0,
    flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center',
    paddingHorizontal: 12, paddingTop: 10, paddingBottom: 10,
    backgroundColor: 'rgba(0,0,0,0)',
  },
  playerHeaderBtn: { padding: 8 },
  epMainTitle: { color: '#f3f4f6', fontSize: 19, fontWeight: '700', lineHeight: 26, marginBottom: 4, letterSpacing: 0.3 },
  epMeta: { color: '#9ca3af', fontSize: 12, fontWeight: '500' },
  showRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 20 },
  showAvatar: { width: 40, height: 40, borderRadius: 20, backgroundColor: '#222' },
  showTitle: { color: '#e5e7eb', fontSize: 13, fontWeight: '700' },
  showSubs: { color: '#6b7280', fontSize: 11, marginTop: 2 },
  addListBtn: { backgroundColor: '#fff', paddingHorizontal: 16, paddingVertical: 6, borderRadius: 999 },
  addListText: { color: '#000', fontSize: 13, fontWeight: '700' },
  descStatBox: { flex: 1, backgroundColor: '#111827', paddingVertical: 12, borderRadius: 8, alignItems: 'center' },
  descStatVal: { color: '#fff', fontSize: 16, fontWeight: '700', marginBottom: 4 },
  descStatLabel: { color: '#9ca3af', fontSize: 12, fontWeight: '500' },
  descGenreChip: { backgroundColor: '#06b6d4', paddingHorizontal: 14, paddingVertical: 6, borderRadius: 999 },
  descGenreText: { color: '#083344', fontSize: 12, fontWeight: '600' },
  likeGroup: {
    flexDirection: 'row', backgroundColor: '#1a1a1a', borderRadius: 999,
    borderWidth: 1, borderColor: '#2a2a2a', overflow: 'hidden',
  },
  likeBtn: { paddingHorizontal: 16, paddingVertical: 10, flexDirection: 'row', alignItems: 'center' },
  actionChip: {
    flexDirection: 'row', alignItems: 'center', gap: 8,
    paddingHorizontal: 16, paddingVertical: 10, borderRadius: 999,
    backgroundColor: '#1a1a1a', borderWidth: 1, borderColor: '#2a2a2a',
  },
  actionChipActive: { backgroundColor: '#fff', borderColor: '#fff' },
  actionChipText: { color: '#fff', fontSize: 13, fontWeight: '600' },
  warningBanner: {
    flexDirection: 'row', alignItems: 'flex-start', gap: 12,
    backgroundColor: '#3b1d10', borderWidth: 1, borderColor: 'rgba(252,165,109,0.3)',
    borderRadius: 12, padding: 12, marginBottom: 20,
  },
  warningText: { color: '#fca56d', fontSize: 13, fontWeight: '500', lineHeight: 18, flex: 1 },
  tabChip: {
    paddingHorizontal: 16, paddingVertical: 6, borderRadius: 999,
    backgroundColor: '#1a1a1a', borderWidth: 1, borderColor: '#2a2a2a',
  },
  tabChipActive: { backgroundColor: '#fff', borderColor: '#fff' },
  tabChipText: { color: '#d1d5db', fontSize: 13, fontWeight: '600' },
  tabChipTextActive: { color: '#000' },
  // Episode card
  epCard: {
    flexDirection: 'row', gap: 12, padding: 10,
    backgroundColor: '#0a0a0a', borderRadius: 16, marginBottom: 12,
    borderWidth: 1, borderColor: '#1a1a1a',
  },
  epCardActive: { backgroundColor: '#1a100d', borderColor: '#4a2416' },
  epThumb: { width: 140, aspectRatio: 16 / 9, borderRadius: 12, overflow: 'hidden', backgroundColor: '#111', borderWidth: 1, borderColor: '#222' },
  epNumBadge: {
    position: 'absolute', top: 6, left: 6,
    paddingHorizontal: 6, paddingVertical: 2, borderRadius: 6,
    backgroundColor: 'rgba(0,0,0,0.8)',
  },
  epNumBadgeActive: { backgroundColor: '#fca56d' },
  epNumText: { color: '#fff', fontSize: 10, fontWeight: '900', letterSpacing: 0.5 },
  epNumTextActive: { color: '#000' },
  epDuration: {
    position: 'absolute', bottom: 6, right: 6,
    backgroundColor: 'rgba(0,0,0,0.8)', paddingHorizontal: 6, paddingVertical: 2, borderRadius: 6,
  },
  epDurationText: { color: '#d1d5db', fontSize: 10, fontWeight: '700' },
  playingOverlay: {
    position: 'absolute', inset: 0, backgroundColor: 'rgba(0,0,0,0.4)',
    alignItems: 'center', justifyContent: 'center',
  },
  playBar: { width: 3, height: 14, backgroundColor: '#fca56d', borderRadius: 2 },
  epInfo: { flex: 1, justifyContent: 'center', paddingRight: 8, paddingVertical: 2 },
  epTitle: { color: '#f3f4f6', fontSize: 14, fontWeight: '700', marginBottom: 6, lineHeight: 18 },
  epTitleActive: { color: '#fca56d' },
  epOverview: { color: '#6b7280', fontSize: 11.5, lineHeight: 16 },
  epCountBadge: { backgroundColor: '#1a1a1a', borderWidth: 1, borderColor: '#2a2a2a', paddingHorizontal: 12, paddingVertical: 6, borderRadius: 10 },
  epCountText: { color: '#e5e7eb', fontSize: 12, fontWeight: '700' },
  epActionBtn: { padding: 6, backgroundColor: '#1a1a1a', borderWidth: 1, borderColor: '#2a2a2a', borderRadius: 999 },
  emptyState: {
    alignItems: 'center', paddingVertical: 40,
    backgroundColor: '#111', borderRadius: 16, borderWidth: 1, borderColor: '#1a1a1a',
  },
  emptyTitle: { color: '#6b7280', fontSize: 14, fontWeight: '500' },
  emptySub: { color: '#4b5563', fontSize: 12, marginTop: 4 },
  pagination: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, marginBottom: 24, marginTop: 8 },
  pageBtn: { padding: 10, backgroundColor: '#1a1a1a', borderWidth: 1, borderColor: '#2a2a2a', borderRadius: 10 },
  pageBtnText: { color: '#9ca3af', fontSize: 13 },
  pageNum: { paddingHorizontal: 20, paddingVertical: 10, backgroundColor: '#1a1a1a', borderRadius: 10, borderWidth: 1, borderColor: '#2a2a2a' },
  pageNumText: { color: '#e5e7eb', fontSize: 13, fontWeight: '700' },
  relCard: {
    flexDirection: 'row', gap: 16, padding: 8,
    backgroundColor: '#151515', borderRadius: 16, marginBottom: 12,
    borderWidth: 1, borderColor: '#1a1a1a',
  },
  relImg: { width: 80, height: 80, borderRadius: 12, backgroundColor: '#222' },
  relType: { color: '#6b7280', fontSize: 10, fontWeight: '700', letterSpacing: 0.8, textTransform: 'uppercase', marginBottom: 4 },
  relTitle: { color: '#e5e7eb', fontSize: 15, fontWeight: '600', marginBottom: 4 },
  relMeta: { color: '#6b7280', fontSize: 11, fontWeight: '500', textTransform: 'uppercase', letterSpacing: 0.5 },
  // Release Card
  releaseCard: { width: '100%', marginBottom: 16 },
  releaseThumbnail: {
    width: '100%', aspectRatio: 16 / 9,
    backgroundColor: '#111', borderRadius: 16,
    overflow: 'hidden', borderWidth: 1, borderColor: '#1a1a1a',
    marginBottom: 12,
  },
  releasePlayCircle: {
    width: 28, height: 28, borderRadius: 14,
    backgroundColor: 'rgba(0,0,0,0.4)',
    margin: 12,
    alignItems: 'center', justifyContent: 'center',
  },
  releaseEpBadge: {
    position: 'absolute', bottom: 8, right: 8,
    backgroundColor: 'rgba(0,0,0,0.7)',
    paddingHorizontal: 8, paddingVertical: 3, borderRadius: 6,
  },
  releaseEpBadgeText: { color: '#fff', fontSize: 11, fontWeight: '700', letterSpacing: 0.3 },
  releaseInfoRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 4 },
  releaseAvatar: { width: 40, height: 40, borderRadius: 20, backgroundColor: '#222', borderWidth: 1, borderColor: '#222', flexShrink: 0 },
  releaseEpLabel: { color: '#e5e7eb', fontSize: 12, fontWeight: '700' },
  releaseTitle: { color: '#9ca3af', fontSize: 11, marginTop: 1 },
  releaseTime: { color: '#6b7280', fontSize: 10, marginTop: 2 },
  // Settings Modal — matches React app CustomVideoPlayer style
  settingsSheet: {
    backgroundColor: '#18181b',
    borderTopLeftRadius: 24, borderTopRightRadius: 24,
    paddingHorizontal: 16, paddingTop: 6,
    maxHeight: '82%',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.08)',
    shadowColor: '#000', shadowOffset: { width: 0, height: -10 }, shadowOpacity: 0.5, shadowRadius: 20,
    elevation: 25,
  },
  settingsLandscapeCard: {
    backgroundColor: 'rgba(24,24,27,0.98)',
    borderRadius: 20,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.12)',
    overflow: 'hidden',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.7,
    shadowRadius: 24,
    elevation: 25,
  },
  settingsLandscapeHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 18,
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(255,255,255,0.08)',
  },
  settingsHandleWrap: { alignItems: 'center', paddingVertical: 10, paddingHorizontal: 30 },
  settingsHandle: { width: 44, height: 4.5, borderRadius: 2.5, backgroundColor: '#52525b' },
  settingsRow: {
    flexDirection: 'row', alignItems: 'center', gap: 14,
    paddingVertical: 13, paddingHorizontal: 8, borderRadius: 12,
  },
  settingsRowText: { color: '#fff', fontSize: 15, fontWeight: '500' },
  settingsRowValue: { color: '#9ca3af', fontSize: 14 },
  settingsSubHeader: {
    flexDirection: 'row', alignItems: 'center',
    paddingVertical: 14, paddingHorizontal: 4,
    borderBottomWidth: 1, borderBottomColor: 'rgba(255,255,255,0.1)',
    marginBottom: 4,
  },
  settingsSubHeaderText: { color: '#fff', fontSize: 17, fontWeight: '600' },
  // Dub toggle
  toggleTrack: { width: 42, height: 24, borderRadius: 12, backgroundColor: '#3f3f46', justifyContent: 'center', paddingHorizontal: 2 },
  toggleTrackOn: { backgroundColor: '#ffffff' },
  toggleThumb: { width: 20, height: 20, borderRadius: 10, backgroundColor: '#a1a1aa' },
  toggleThumbOn: { backgroundColor: '#18181b', transform: [{ translateX: 18 }] },
  // Save Menu
  saveMenu: { width: 280, backgroundColor: '#111', borderRadius: 16, padding: 20, borderWidth: 1, borderColor: '#222' },
  saveMenuTitle: { color: '#fff', fontSize: 18, fontWeight: '700', marginBottom: 16 },
  saveMenuBtn: { flexDirection: 'row', alignItems: 'center', paddingVertical: 10 },
  saveMenuRadio: { width: 20, height: 20, borderRadius: 10, borderWidth: 2, borderColor: '#444', alignItems: 'center', justifyContent: 'center', marginRight: 12 },
  saveMenuRadioInner: { width: 10, height: 10, borderRadius: 5, backgroundColor: '#d4c356' },
  saveMenuBtnText: { color: '#d1d5db', fontSize: 15, fontWeight: '500' },
  // Native Player Styles
  nativeTopBar: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: 16, paddingTop: 16, paddingBottom: 30 },
  blurBtn: { padding: 8 },
  giantPlayBtn: { width: 80, height: 80, borderRadius: 40, backgroundColor: 'rgba(255,255,255,0.15)', alignItems: 'center', justifyContent: 'center' },
  floatingPill: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 12 },
  nativeProgressBarContainer: {
    width: '100%',
    height: 36,
    justifyContent: 'flex-end',
    paddingBottom: 0,
    zIndex: 100,
    elevation: 30,
  },
  progressTrackWrapper: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    height: 16,
    justifyContent: 'flex-end',
  },
  nativeProgressTrack: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    height: 2.5,
    backgroundColor: 'rgba(255,255,255,0.3)',
  },
  nativeProgressBuffered: {
    position: 'absolute',
    left: 0,
    bottom: 0,
    height: 2.5,
    backgroundColor: 'rgba(255,255,255,0.6)',
  },
  nativeProgressFill: {
    position: 'absolute',
    left: 0,
    bottom: 0,
    height: 2.5,
    backgroundColor: '#FF0000',
  },
  nativeProgressDot: {
    position: 'absolute',
    width: 14,
    height: 14,
    borderRadius: 7,
    backgroundColor: '#FF0000',
    borderWidth: 2,
    borderColor: '#ffffff',
    bottom: -5.75,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.9,
    shadowRadius: 4,
    elevation: 50,
    zIndex: 9999,
  },
  nativeSkipBtn: { position: 'absolute', zIndex: 15, backgroundColor: 'rgba(20,20,20,0.85)', borderColor: 'rgba(255,255,255,0.1)', borderWidth: 1, paddingHorizontal: 14, paddingVertical: 8, borderRadius: 16 },
  nativeSkipText: { color: '#fff', fontSize: 13, fontWeight: '700' },
  centerPlayBtn: {
    width: 60, height: 60, borderRadius: 30,
    backgroundColor: 'rgba(0,0,0,0.45)',
    alignItems: 'center', justifyContent: 'center',
    borderWidth: 1, borderColor: 'rgba(255,255,255,0.2)',
  },
  timePillContainer: {
    flexDirection: 'row', alignItems: 'center',
    backgroundColor: 'rgba(0,0,0,0.55)',
    paddingHorizontal: 8, paddingVertical: 2,
    borderRadius: 12, borderWidth: 0.5, borderColor: 'rgba(255,255,255,0.12)',
  },
  timePillCurrent: { color: '#ffffff', fontSize: 11, fontWeight: '700' },
  timePillSep: { color: 'rgba(255,255,255,0.5)', fontSize: 11, fontWeight: '500' },
  timePillDuration: { color: 'rgba(255,255,255,0.7)', fontSize: 11, fontWeight: '500' },
});
