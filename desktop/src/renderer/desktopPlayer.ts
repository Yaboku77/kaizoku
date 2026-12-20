import Hls from 'hls.js';
import { strmcxSkipMarker } from '../../../src/components/strmcxPlayer';
import {
  collectAvailableServers,
  formatClock,
  isEditableElement,
  isProgressCompleted,
  normalizeServerAlias,
  pickSourceFromWatchData,
  type DesktopVideoSource,
  type DesktopWatchData,
} from './playerUtils';

interface DesktopApi {
  platform: string;
  resolveStream: (opts: any) => Promise<DesktopWatchData>;
  resolveStrmcx: (source: DesktopVideoSource) => Promise<DesktopVideoSource | null>;
  prefetchEpisode: (opts: any) => void;
  fetchSkipTimings: (malId?: number | null, ep?: number) => Promise<{ intro: any; outro: any }>;
  savePlaybackProgress: (opts: any) => Promise<void>;
  updateSettings: (patch: Record<string, any>) => Promise<any>;
  setFullscreen: (flag: boolean) => Promise<boolean>;
  isFullscreen: () => Promise<boolean>;
}

const PREFETCH_LEAD_SECONDS = 7 * 60;
const SPEED_OPTIONS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];

const SVG = {
  play: '<svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><polygon points="6 4 20 12 6 20 6 4"/></svg>',
  playLg: '<svg width="24" height="24" viewBox="0 0 24 24" fill="currentColor"><polygon points="6 4 20 12 6 20 6 4"/></svg>',
  pause: '<svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="4" width="4" height="16"/><rect x="14" y="4" width="4" height="16"/></svg>',
  prev: '<svg width="17" height="17" viewBox="0 0 24 24" fill="currentColor"><polygon points="19 20 9 12 19 4 19 20"/><rect x="5" y="4" width="2" height="16"/></svg>',
  next: '<svg width="17" height="17" viewBox="0 0 24 24" fill="currentColor"><polygon points="5 4 15 12 5 20 5 4"/><rect x="17" y="4" width="2" height="16"/></svg>',
  volHigh: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg>',
  volMute: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><line x1="23" y1="9" x2="17" y2="15"/><line x1="17" y1="9" x2="23" y2="15"/></svg>',
  cc: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="4" width="20" height="16" rx="2"/><path d="M10 10a2 2 0 1 0 0 4"/><path d="M16 10a2 2 0 1 0 0 4"/></svg>',
  theater: '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="6" width="20" height="12" rx="2"/></svg>',
  settings: '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>',
  full: '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 3 21 3 21 9"/><polyline points="9 21 3 21 3 15"/><line x1="21" y1="3" x2="14" y2="10"/><line x1="3" y1="21" x2="10" y2="14"/></svg>',
  exitFull: '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="4 14 10 14 10 20"/><polyline points="20 10 14 10 14 4"/><line x1="14" y1="10" x2="21" y2="3"/><line x1="3" y1="21" x2="10" y2="14"/></svg>',
};

function slugify(input: string): string {
  return (
    String(input || 'anime')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/(^-|-$)/g, '') || 'anime'
  );
}

export function createDesktopPlayerController(
  desktop: DesktopApi,
  dispatchToWeb: (type: string, payload?: unknown) => void
) {
  let hostState = {
    settings: {
      titleLanguage: 'english',
      defaultAudio: 'sub',
      preferredProvider: 'Kaizoku 1',
      autoplay: true,
      autoplayNext: true,
      autoSkipIntroOutro: false,
      miniplayer: false,
      ambientMode: false,
      audioBoost: 100,
      defaultQuality: 'Auto',
      pauseHistory: false,
    } as Record<string, any>,
  };

  let session: {
    active: boolean;
    anime: any;
    episode: number;
    totalEpisodes: number;
    episodeNumbers?: number[];
    audio: 'sub' | 'dub';
    preferredServer: string;
    episodeTitle: string;
    episodeImage: string | null;
    animeLogoUrl: string | null;
  } = {
    active: false,
    anime: null,
    episode: 1,
    totalEpisodes: 12,
    audio: 'sub',
    preferredServer: 'Kaizoku 1',
    episodeTitle: 'Episode 1',
    episodeImage: null,
    animeLogoUrl: null,
  };

  let routeIsWatch = false;
  let lightsOff = false;
  let accentColor = '#ffffff';
  let fullscreen = false;
  let streamSeq = 0;

  let watchData: DesktopWatchData | null = null;
  let currentSource: DesktopVideoSource | null = null;
  let currentServer = '';
  let isLoading = false;
  let isBuffering = false;
  let streamError: string | null = null;
  let hls: Hls | null = null;
  let qualityLevels: Array<{ height: number | string; index: number; bitrate?: number; fileUrl?: string }> = [
    { height: 'Auto', index: -1 },
  ];
  let currentQuality = -1;
  let playbackSpeed = 1;
  let subtitlesEnabled = true;
  let availableSubtitles: Array<{ label: string; file?: string; index?: number; isManifest?: boolean }> = [];
  let selectedSubtitleLabel = 'English';
  let subStyle = { fontSize: 22, bgOpacity: 0.45, blur: 4 };
  let introData: { start: number; end: number } | null = null;
  let outroData: { start: number; end: number } | null = null;
  let lastSkippedTarget = 0;
  let hasEnded = false;
  let autoplayNextPending = false;
  let resumeTime = 0;
  let lastSavedProgressAt = 0;
  let prefetchedKey = '';
  const failedServers = new Set<string>();
  let volumeLevel = 1;
  let muted = false;
  let audioBoost = 100;
  let settingsOpen = false;
  let settingsSubmenu: 'main' | 'quality' | 'speed' | 'subtitles' | 'substyle' | 'server' | 'more' | 'stats' = 'main';
  let scrubbing = false;
  let scrubTime = 0;
  let controlsTimer: number | null = null;
  let seekToastTimer: number | null = null;
  let theaterMode = false;

  // Web Audio boost graph
  let audioCtx: AudioContext | null = null;
  let mediaSrcNode: MediaElementAudioSourceNode | null = null;
  let gainNode: GainNode | null = null;

  // DOM Nodes
  const ambientEl = document.createElement('div');
  ambientEl.className = 'kz-ambient-glow';
  const ambientImg = document.createElement('img');
  ambientEl.appendChild(ambientImg);

  const root = document.createElement('div');
  root.className = 'kz-player-root hidden';
  root.innerHTML = `
    <video class="kz-video" playsinline crossorigin="anonymous"></video>
    <div class="kz-loader" style="display:none">
      <img class="kz-loader-bg" alt="" />
      <div class="kz-loader-scrim"></div>
      <div class="kz-loader-logo-wrap">
        <img class="kz-loader-logo" alt="" style="display:none" />
        <div class="kz-loader-title"></div>
        <div class="kz-spinner"></div>
      </div>
    </div>
    <div class="kz-error" style="display:none">
      <div class="kz-error-msg"></div>
      <button type="button" class="kz-retry-btn">Retry</button>
    </div>
    <div class="kz-seek-toast"></div>
    <button type="button" class="kz-skip-pill" style="display:none"></button>
    <div class="kz-controls">
      <div class="kz-controls-top">
        <div class="kz-title-meta">
          <div class="kz-title-main"></div>
          <div class="kz-title-sub"></div>
        </div>
        <div class="kz-top-actions"></div>
      </div>
      <button type="button" class="kz-center-play" data-act="toggle-play" title="Play / Pause">${SVG.playLg}</button>
      <div class="kz-controls-bottom">
        <div class="kz-progress-wrap">
          <div class="kz-progress-track">
            <div class="kz-progress-buffered"></div>
            <div class="kz-progress-marker kz-marker-intro" style="display:none"></div>
            <div class="kz-progress-marker kz-marker-outro" style="display:none"></div>
            <div class="kz-progress-fill"></div>
            <div class="kz-progress-thumb"></div>
          </div>
          <div class="kz-progress-tooltip">0:00</div>
        </div>
        <div class="kz-bottom-row">
          <div class="kz-bottom-left">
            <button type="button" class="kz-icon-btn" data-act="toggle-play" title="Play / Pause (Space)">${SVG.play}</button>
            <button type="button" class="kz-icon-btn" data-act="prev-ep" title="Previous Episode (Shift+P)">${SVG.prev}</button>
            <button type="button" class="kz-icon-btn" data-act="next-ep" title="Next Episode (Shift+N)">${SVG.next}</button>
            <div class="kz-volume-group">
              <button type="button" class="kz-icon-btn" data-act="mute" title="Mute (M)">${SVG.volHigh}</button>
              <input class="kz-volume-slider" type="range" min="0" max="1" step="0.02" value="1" aria-label="Volume" />
            </div>
            <span class="kz-clock">0:00 / 0:00</span>
          </div>
          <div class="kz-bottom-right">
            <button type="button" class="kz-icon-btn" data-act="cc" title="Subtitles (C)">${SVG.cc}</button>
            <button type="button" class="kz-icon-btn" data-act="theater" title="Theater Mode (T)">${SVG.theater}</button>
            <button type="button" class="kz-icon-btn" data-act="settings" title="Player Settings">${SVG.settings}</button>
            <button type="button" class="kz-icon-btn" data-act="fullscreen" title="Fullscreen (F)">${SVG.full}</button>
          </div>
        </div>
      </div>
    </div>
    <div class="kz-settings-popover" style="display:none"></div>
  `;

  const cueStyleEl = document.createElement('style');
  cueStyleEl.id = 'kaizoku-desktop-cue-style';
  document.head.appendChild(cueStyleEl);

  const video = root.querySelector('.kz-video') as HTMLVideoElement;
  const loaderEl = root.querySelector('.kz-loader') as HTMLElement;
  const loaderBg = root.querySelector('.kz-loader-bg') as HTMLImageElement;
  const loaderLogo = root.querySelector('.kz-loader-logo') as HTMLImageElement;
  const loaderTitle = root.querySelector('.kz-loader-title') as HTMLElement;
  const errorEl = root.querySelector('.kz-error') as HTMLElement;
  const errorMsgEl = root.querySelector('.kz-error-msg') as HTMLElement;
  const retryBtn = root.querySelector('.kz-retry-btn') as HTMLButtonElement;
  const seekToastEl = root.querySelector('.kz-seek-toast') as HTMLElement;
  const skipPillEl = root.querySelector('.kz-skip-pill') as HTMLButtonElement;
  const titleMainEl = root.querySelector('.kz-title-main') as HTMLElement;
  const titleSubEl = root.querySelector('.kz-title-sub') as HTMLElement;
  const centerPlayBtn = root.querySelector('.kz-center-play') as HTMLButtonElement;
  const progressWrap = root.querySelector('.kz-progress-wrap') as HTMLElement;
  const bufferedEl = root.querySelector('.kz-progress-buffered') as HTMLElement;
  const introMarkerEl = root.querySelector('.kz-marker-intro') as HTMLElement;
  const outroMarkerEl = root.querySelector('.kz-marker-outro') as HTMLElement;
  const progressFillEl = root.querySelector('.kz-progress-fill') as HTMLElement;
  const progressThumbEl = root.querySelector('.kz-progress-thumb') as HTMLElement;
  const tooltipEl = root.querySelector('.kz-progress-tooltip') as HTMLElement;
  const clockEl = root.querySelector('.kz-clock') as HTMLElement;
  const volumeSlider = root.querySelector('.kz-volume-slider') as HTMLInputElement;
  const muteBtn = root.querySelector('[data-act="mute"]') as HTMLButtonElement;
  const ccBtn = root.querySelector('[data-act="cc"]') as HTMLButtonElement;
  const theaterBtn = root.querySelector('[data-act="theater"]') as HTMLButtonElement;
  const fullBtn = root.querySelector('[data-act="fullscreen"]') as HTMLButtonElement;
  const prevBtn = root.querySelector('[data-act="prev-ep"]') as HTMLButtonElement;
  const nextBtn = root.querySelector('[data-act="next-ep"]') as HTMLButtonElement;
  const settingsEl = root.querySelector('.kz-settings-popover') as HTMLElement;

  document.body.appendChild(ambientEl);
  document.body.appendChild(root);

  function getAnimeDisplayTitle(): string {
    const a = session.anime;
    if (!a?.title) return 'Episode';
    const lang = hostState.settings.titleLanguage;
    if (lang === 'romaji') return a.title.romaji || a.title.english || 'Anime';
    if (lang === 'native') return a.title.native || a.title.romaji || 'Anime';
    return a.title.english || a.title.romaji || 'Anime';
  }

  function applyCueStyle() {
    cueStyleEl.textContent = `
      .kz-video::cue {
        font-family: "Geist Variable", system-ui, -apple-system, sans-serif;
        font-weight: 700;
        font-size: ${subStyle.fontSize}px;
        color: #ffffff;
        background: rgba(0, 0, 0, ${subStyle.bgOpacity});
        backdrop-filter: blur(${subStyle.blur}px);
        text-shadow: 0 2px 8px rgba(0,0,0,0.95), 0 0 20px rgba(0,0,0,0.85);
        line-height: 1.45;
      }
    `;
  }
  applyCueStyle();

  function applyAudioBoost() {
    const boostPct = Math.max(0, Math.min(250, Number(audioBoost) || 100));
    video.muted = muted;
    video.volume = muted ? 0 : Math.max(0, Math.min(1, volumeLevel * Math.min(1, boostPct / 100)));
    if (boostPct > 100) {
      try {
        if (!audioCtx) {
          const AC = window.AudioContext || (window as any).webkitAudioContext;
          if (AC) {
            audioCtx = new AC();
            mediaSrcNode = audioCtx.createMediaElementSource(video);
            gainNode = audioCtx.createGain();
            mediaSrcNode.connect(gainNode);
            gainNode.connect(audioCtx.destination);
          }
        }
        if (audioCtx && audioCtx.state === 'suspended') {
          void audioCtx.resume().catch(() => {});
        }
        if (gainNode) gainNode.gain.value = boostPct / 100;
      } catch {
        // Ignore AudioContext restriction until user gesture
      }
    } else if (gainNode) {
      gainNode.gain.value = 1;
    }
    muteBtn.innerHTML = muted || volumeLevel === 0 ? SVG.volMute : SVG.volHigh;
  }

  function emitStreamState() {
    if (!session.active || !session.anime?.id) return;
    const lvl = hls ? (hls.currentLevel >= 0 ? hls.levels?.[hls.currentLevel] : hls.levels?.[hls.loadLevel]) : null;
    const height = lvl?.height || video.videoHeight || 0;
    dispatchToWeb('PLAYER_STREAM_STATE', {
      animeId: session.anime.id,
      episode: session.episode,
      audio: session.audio,
      servers: collectAvailableServers(watchData, session.audio),
      currentServer,
      isLoading: isLoading || (isBuffering && video.paused),
      isPlaying: !video.paused && !video.ended,
      isMinimized: false,
      qualityHeight: height,
      error: streamError,
    });
  }

  function emitProgress(completed = false) {
    if (!session.active || !session.anime?.id) return;
    const t = completed ? 0 : video.currentTime || 0;
    const d = video.duration || 0;
    dispatchToWeb('PLAYER_PROGRESS', {
      anime: session.anime,
      episode: session.episode,
      watchedSeconds: t,
      durationSeconds: d,
      audio: session.audio,
      completed,
    });
    if (!hostState.settings.pauseHistory && (t > 0 || completed)) {
      const cover = session.anime.coverImage?.extraLarge || session.anime.coverImage?.large || '';
      void desktop
        .savePlaybackProgress({
          animeId: session.anime.id,
          animeTitle: getAnimeDisplayTitle(),
          coverImage: cover,
          episodeIndex: session.episode - 1,
          episodeTitle: session.episodeTitle || `Episode ${session.episode}`,
          totalEpisodes: session.totalEpisodes,
          progress: t,
          duration: d,
          audio: session.audio,
          episodeImage: session.episodeImage || cover,
        })
        .catch(() => {});
    }
  }

  function showSeekToast(label: string, side: 'left' | 'right' | 'center' = 'center') {
    seekToastEl.textContent = label;
    seekToastEl.className = `kz-seek-toast ${side} visible`;
    if (seekToastTimer) window.clearTimeout(seekToastTimer);
    seekToastTimer = window.setTimeout(() => {
      seekToastEl.classList.remove('visible');
    }, 700);
  }

  const isHoveredOnControls = () =>
    Boolean(
      root.querySelector(
        '.kz-controls-top:hover, .kz-controls-bottom:hover, .kz-settings-popover:hover, .kz-skip-pill:hover'
      )
    );

  function showControls(temporary = true) {
    root.classList.remove('controls-hidden', 'idle-cursor');
    if (controlsTimer) {
      window.clearTimeout(controlsTimer);
      controlsTimer = null;
    }
    if (temporary && !video.paused && !settingsOpen && !scrubbing) {
      controlsTimer = window.setTimeout(() => {
        if (!video.paused && !settingsOpen && !scrubbing && !isHoveredOnControls()) {
          root.classList.add('controls-hidden');
          if (fullscreen) root.classList.add('idle-cursor');
        }
      }, 2800);
    }
  }

  function syncPlayButtons() {
    const paused = video.paused || video.ended;
    root.querySelectorAll('[data-act="toggle-play"]').forEach((btn) => {
      const isCenter = btn.classList.contains('kz-center-play');
      btn.innerHTML = paused ? (isCenter ? SVG.playLg : SVG.play) : SVG.pause;
    });
    centerPlayBtn.style.display = paused && !isLoading && !streamError ? 'grid' : 'none';
  }

  function syncEpisodeButtons() {
    const nums = session.episodeNumbers;
    const hasPrev = session.episode > 1 && (!nums || nums.includes(session.episode - 1));
    const hasNext =
      session.episode < session.totalEpisodes && (!nums || nums.includes(session.episode + 1));
    prevBtn.disabled = !hasPrev;
    nextBtn.disabled = !hasNext;
  }

  function syncUiMeta() {
    const title = getAnimeDisplayTitle();
    root.style.setProperty('--kz-accent', accentColor || '#ffffff');
    titleMainEl.textContent = fullscreen ? `EP ${session.episode} · ${title}` : title;
    titleSubEl.textContent = `EP ${session.episode}${currentServer ? ` · ${currentServer}` : ''} · ${session.audio.toUpperCase()}`;

    const cover =
      session.episodeImage ||
      session.anime?.bannerImage ||
      session.anime?.coverImage?.extraLarge ||
      session.anime?.coverImage?.large ||
      '';
    if (cover) {
      loaderBg.src = cover;
      loaderBg.style.display = '';
      ambientImg.src = session.anime?.bannerImage || cover;
    } else {
      loaderBg.style.display = 'none';
    }

    if (session.animeLogoUrl && !/\.svg(\?|$)/i.test(session.animeLogoUrl)) {
      loaderLogo.src = session.animeLogoUrl;
      loaderLogo.style.display = '';
      loaderTitle.style.display = 'none';
    } else {
      loaderLogo.style.display = 'none';
      loaderTitle.textContent = title;
      loaderTitle.style.display = '';
    }

    ccBtn.classList.toggle('active', subtitlesEnabled);
    theaterBtn.classList.toggle('active', theaterMode);
    fullBtn.innerHTML = fullscreen ? SVG.exitFull : SVG.full;
    syncEpisodeButtons();
    syncPlayButtons();
  }

  function syncMediaSession() {
    if (!('mediaSession' in navigator) || !session.anime) return;
    const art =
      session.anime.coverImage?.extraLarge ||
      session.anime.coverImage?.large ||
      session.episodeImage ||
      '';
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: session.episodeTitle || `Episode ${session.episode}`,
        artist: getAnimeDisplayTitle(),
        album: `Kaizoku · ${session.audio.toUpperCase()}`,
        artwork: art ? [{ src: art, sizes: '512x512', type: 'image/jpeg' }] : [],
      });
      navigator.mediaSession.setActionHandler('play', () => void video.play().catch(() => {}));
      navigator.mediaSession.setActionHandler('pause', () => video.pause());
      navigator.mediaSession.setActionHandler('seekto', (d) => {
        if (typeof d.seekTime === 'number') video.currentTime = d.seekTime;
      });
      navigator.mediaSession.setActionHandler('seekbackward', () => seekBy(-10));
      navigator.mediaSession.setActionHandler('seekforward', () => seekBy(10));
      navigator.mediaSession.setActionHandler('previoustrack', () => navigateEpisode(session.episode - 1));
      navigator.mediaSession.setActionHandler('nexttrack', () => navigateEpisode(session.episode + 1));
    } catch {
      // Ignore unsupported mediaSession actions
    }
  }

  function updateLayout() {
    const trailerIframe = document.querySelector('.player-wrap iframe');
    const isTrailerMode = Boolean(routeIsWatch && trailerIframe);
    if (isTrailerMode && !video.paused) {
      video.pause();
    }

    if (!session.active || !session.anime || isTrailerMode) {
      root.classList.add('hidden');
      ambientEl.classList.remove('visible');
      return;
    }

    if (fullscreen) {
      root.classList.remove('hidden');
      root.classList.add('fullscreen');
      ambientEl.classList.remove('visible');
      return;
    }

    root.classList.remove('fullscreen');

    if (!routeIsWatch) {
      closeSession();
      return;
    }

    const wrap = document.querySelector('.player-wrap') as HTMLElement | null;
    if (!wrap) {
      root.classList.add('hidden');
      ambientEl.classList.remove('visible');
      return;
    }

    const rect = wrap.getBoundingClientRect();
    if (rect.width < 40 || rect.height < 40) {
      root.classList.add('hidden');
      ambientEl.classList.remove('visible');
      return;
    }

    const radius = window.innerWidth >= 500 ? '18px' : '0px';
    root.classList.remove('hidden');
    root.classList.toggle('lights-off', lightsOff);
    root.style.top = `${Math.round(rect.top)}px`;
    root.style.left = `${Math.round(rect.left)}px`;
    root.style.width = `${Math.round(rect.width)}px`;
    root.style.height = `${Math.round(rect.height)}px`;
    root.style.borderRadius = radius;

    if (hostState.settings.ambientMode && rect.bottom > 0) {
      ambientEl.style.top = `${Math.round(rect.top - 18)}px`;
      ambientEl.style.left = `${Math.round(rect.left - 18)}px`;
      ambientEl.style.width = `${Math.round(rect.width + 36)}px`;
      ambientEl.style.height = `${Math.round(rect.height + 36)}px`;
      ambientEl.classList.add('visible');
    } else {
      ambientEl.classList.remove('visible');
    }
  }

  function destroyHls() {
    if (hls) {
      hls.destroy();
      hls = null;
    }
    video.querySelectorAll('track').forEach((t) => t.remove());
    video.removeAttribute('src');
    video.load();
  }

  function closeSession() {
    if (session.active) emitProgress(false);
    streamSeq += 1;
    destroyHls();
    session.active = false;
    session.anime = null;
    watchData = null;
    currentSource = null;
    settingsOpen = false;
    settingsEl.style.display = 'none';
    if (theaterMode) {
      theaterMode = false;
      document.documentElement.removeAttribute('data-theater');
    }
    if (fullscreen) {
      void desktop.setFullscreen(false);
      fullscreen = false;
    }
    updateLayout();
  }

  function applySubtitleSelection() {
    if (hls && availableSubtitles.some((s) => s.isManifest)) {
      const target = availableSubtitles.find((s) => s.label === selectedSubtitleLabel);
      hls.subtitleTrack = subtitlesEnabled && target?.index !== undefined ? target.index : -1;
      hls.subtitleDisplay = subtitlesEnabled;
      return;
    }
    for (let i = 0; i < video.textTracks.length; i += 1) {
      const track = video.textTracks[i];
      track.mode = subtitlesEnabled && track.label === selectedSubtitleLabel ? 'showing' : 'hidden';
    }
  }

  function loadPlayableSource(source: DesktopVideoSource, autoplay: boolean) {
    destroyHls();
    currentSource = source;
    currentServer = normalizeServerAlias(source.server) || source.server;
    streamError = null;
    errorEl.style.display = 'none';
    isLoading = true;
    loaderEl.style.display = 'flex';
    introData = source.intro || null;
    outroData = source.outro || null;
    lastSkippedTarget = 0;
    hasEnded = false;
    qualityLevels = [{ height: 'Auto', index: -1 }];
    currentQuality = -1;

    const subTracks = (source.tracks || []).filter(
      (t) => t.kind === 'captions' || t.kind === 'subtitles' || !t.kind
    );
    if (subTracks.length > 0) {
      if (!subTracks.some((s) => s.label === selectedSubtitleLabel)) {
        const eng = subTracks.find((s) => /eng/i.test(s.label || ''));
        selectedSubtitleLabel = eng?.label || subTracks[0].label || 'English';
      }
      availableSubtitles = subTracks.map((t) => ({
        label: t.label || 'Subtitles',
        file: t.file || t.url || '',
      }));
      subTracks.forEach((t) => {
        const tr = document.createElement('track');
        tr.kind = 'subtitles';
        tr.label = t.label || 'Subtitles';
        tr.srclang = 'en';
        tr.src = t.file || t.url || '';
        tr.default = Boolean(subtitlesEnabled && tr.label === selectedSubtitleLabel);
        video.appendChild(tr);
      });
    } else {
      availableSubtitles = [];
    }

    const playableUrl = source.m3u8 || source.proxyUrl || source.url;
    const isMp4 = playableUrl.includes('.mp4');

    const startPlayback = () => {
      video.playbackRate = playbackSpeed;
      if (resumeTime > 0 && (!video.duration || resumeTime < video.duration - 3)) {
        video.currentTime = resumeTime;
      }
      resumeTime = 0;
      applyAudioBoost();
      applySubtitleSelection();
      if (autoplay) {
        void video.play().catch(() => {});
      }
    };

    if (Hls.isSupported() && !isMp4) {
      let netErrCount = 0;
      hls = new Hls({
        enableWorker: true,
        maxBufferLength: 30,
        startLevel: -1,
      });
      hls.loadSource(playableUrl);
      hls.attachMedia(video);

      hls.on(Hls.Events.SUBTITLE_TRACKS_UPDATED, () => {
        if (video.querySelector('track')) return;
        const tracks = hls?.subtitleTracks || [];
        if (!tracks.length) return;
        availableSubtitles = tracks.map((t, i) => ({
          label: t.name || t.lang || `Subtitle ${i + 1}`,
          index: i,
          isManifest: true,
        }));
        if (!availableSubtitles.some((s) => s.label === selectedSubtitleLabel)) {
          const eng = availableSubtitles.find((s) => /^eng/i.test(s.label));
          selectedSubtitleLabel = eng?.label || availableSubtitles[0].label;
        }
        applySubtitleSelection();
      });

      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        netErrCount = 0;
        const levels = (hls?.levels || []).map((l, i) => ({
          height: l.height || (l.bitrate ? (l.bitrate >= 3500000 ? 1080 : l.bitrate >= 1800000 ? 720 : 480) : 720),
          index: i,
          bitrate: l.bitrate || 0,
        }));
        qualityLevels = [{ height: 'Auto', index: -1 }, ...levels];

        const prefQ = String(hostState.settings.defaultQuality || 'Auto');
        if (prefQ !== 'Auto') {
          const wantH = Number.parseInt(prefQ, 10);
          const match = levels.find((l) => Number(l.height) === wantH);
          if (match && hls) {
            hls.currentLevel = match.index;
            currentQuality = match.index;
          }
        }
        startPlayback();
      });

      hls.on(Hls.Events.ERROR, (_e, data) => {
        if (!data?.fatal || !hls) return;
        const code = data?.response?.code ? Number(data.response.code) : 0;
        if (code === 503 || code === 502 || code === 504 || code === 403 || code >= 500) {
          netErrCount += 1;
          if (netErrCount >= 2) {
            void failoverStream(`HTTP ${code}`);
            return;
          }
          hls.startLoad();
        } else if (data.type === Hls.ErrorTypes.NETWORK_ERROR) {
          netErrCount += 1;
          if (netErrCount >= 3) {
            void failoverStream('Network error');
            return;
          }
          hls.startLoad();
        } else if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
          hls.recoverMediaError();
        } else {
          void failoverStream('Stream playback error');
        }
      });
    } else {
      video.src = playableUrl;
      startPlayback();
    }

    // Fetch skip fallback for Kaizoku 2 / Hard Sub if missing
    if ((!introData || !outroData) && ['Kaizoku 2', 'Hard Sub'].includes(currentServer)) {
      const malId = watchData?.ids?.malId || session.anime?.idMal;
      if (malId) {
        void desktop
          .fetchSkipTimings(malId, session.episode)
          .then((skip) => {
            if (!introData && skip?.intro) introData = skip.intro;
            if (!outroData && skip?.outro) outroData = skip.outro;
          })
          .catch(() => {});
      }
    }

    syncUiMeta();
    syncMediaSession();
    emitStreamState();
  }

  async function activateChosenSource(
    data: DesktopWatchData,
    chosen: DesktopVideoSource,
    seq: number,
    autoplay: boolean
  ) {
    let resolved = chosen;
    if (!chosen.m3u8 && chosen.url && !chosen.url.includes('.m3u8') && !chosen.url.includes('.mp4')) {
      const discovered = await desktop.resolveStrmcx(chosen);
      if (seq !== streamSeq) return;
      if (!discovered) {
        await failoverStream('Stream discovery timed out');
        return;
      }
      resolved = discovered;
      watchData = {
        ...data,
        sources: (data.sources || []).map((s) => (s === chosen ? discovered : s)),
      };
    }
    loadPlayableSource(resolved, autoplay);
  }

  async function failoverStream(reason: string) {
    const curKey = normalizeServerAlias(currentServer).toLowerCase().trim();
    if (curKey) failedServers.add(curKey);
    if (watchData) {
      const next = pickSourceFromWatchData(watchData, {
        wantType: session.audio,
        failedServers,
      });
      if (next) {
        await activateChosenSource(watchData, next, streamSeq, true);
        return;
      }
    }
    destroyHls();
    isLoading = false;
    loaderEl.style.display = 'none';
    streamError = reason || 'Video failed to load — click Retry or switch server';
    errorMsgEl.textContent = streamError;
    errorEl.style.display = 'flex';
    emitStreamState();
  }

  async function resolveAndPlay(desiredServer?: string, bypassCache = false) {
    if (!session.active || !session.anime?.id) return;
    const seq = ++streamSeq;
    isLoading = true;
    streamError = null;
    errorEl.style.display = 'none';
    loaderEl.style.display = 'flex';
    destroyHls();
    syncUiMeta();
    emitStreamState();

    const shouldAutoplay = autoplayNextPending || Boolean(hostState.settings.autoplay);
    autoplayNextPending = false;

    try {
      const data = await desktop.resolveStream({
        anilistId: session.anime.id,
        malId: session.anime.idMal || undefined,
        ep: session.episode,
        type: session.audio,
        bypassCache,
        preferredProvider: desiredServer || session.preferredServer || hostState.settings.preferredProvider,
      });
      if (seq !== streamSeq) return;
      watchData = data;

      const chosen = pickSourceFromWatchData(data, {
        desiredServer: desiredServer || session.preferredServer || hostState.settings.preferredProvider,
        wantType: session.audio,
        failedServers,
      });
      if (!chosen) {
        isLoading = false;
        loaderEl.style.display = 'none';
        streamError = 'No playable stream found — click Retry or switch server';
        errorMsgEl.textContent = streamError;
        errorEl.style.display = 'flex';
        emitStreamState();
        return;
      }
      await activateChosenSource(data, chosen, seq, shouldAutoplay);
    } catch {
      if (seq !== streamSeq) return;
      isLoading = false;
      loaderEl.style.display = 'none';
      streamError = 'Stream resolution failed — click Retry';
      errorMsgEl.textContent = streamError;
      errorEl.style.display = 'flex';
      emitStreamState();
    }
  }

  async function switchServer(serverName: string) {
    const targetName = normalizeServerAlias(serverName) || serverName;
    failedServers.delete(targetName.toLowerCase().trim());
    session.preferredServer = targetName;
    resumeTime = isProgressCompleted(video.currentTime || 0, video.duration || 0)
      ? 0
      : video.currentTime || 0;
    void desktop.updateSettings({ preferredProvider: targetName }).catch(() => {});

    if (watchData) {
      const lower = targetName.toLowerCase().trim();
      const target =
        (watchData.sources || []).find(
          (s) =>
            normalizeServerAlias(s.server).toLowerCase().trim() === lower &&
            s.type === session.audio
        ) ||
        (lower !== 'hard sub'
          ? (watchData.sources || []).find(
              (s) => normalizeServerAlias(s.server).toLowerCase().trim() === lower
            )
          : undefined);
      if (target) {
        const seq = ++streamSeq;
        isLoading = true;
        loaderEl.style.display = 'flex';
        emitStreamState();
        await activateChosenSource(watchData, target, seq, true);
        return;
      }
    }
    await resolveAndPlay(targetName, true);
  }

  function seekBy(deltaSec: number) {
    if (!Number.isFinite(video.duration) && !video.currentTime) return;
    const dur = video.duration || 0;
    const next = Math.max(0, dur > 0 ? Math.min(dur, video.currentTime + deltaSec) : video.currentTime + deltaSec);
    video.currentTime = next;
    showSeekToast(deltaSec > 0 ? `+${deltaSec}s` : `${deltaSec}s`, deltaSec > 0 ? 'right' : 'left');
    showControls();
  }

  function navigateEpisode(nextEp: number, fromEnded = false) {
    if (!session.anime?.id) return;
    if (nextEp < 1 || nextEp > session.totalEpisodes) return;
    if (session.episodeNumbers && !session.episodeNumbers.includes(nextEp)) return;
    if (!fromEnded) emitProgress(false);
    autoplayNextPending = true;
    resumeTime = 0;
    dispatchToWeb('PLAYER_NAVIGATE_EPISODE', {
      animeId: session.anime.id,
      slug: slugify(session.anime.title?.romaji || getAnimeDisplayTitle()),
      episode: nextEp,
      audio: session.audio,
    });
  }

  async function toggleFullscreen() {
    const next = !fullscreen;
    fullscreen = await desktop.setFullscreen(next);
    updateLayout();
    syncUiMeta();
    showControls();
  }

  function toggleTheater() {
    if (!routeIsWatch) return;
    theaterMode = !theaterMode;
    if (theaterMode) document.documentElement.setAttribute('data-theater', 'true');
    else document.documentElement.removeAttribute('data-theater');
    syncUiMeta();
    requestAnimationFrame(() => updateLayout());
  }

  function renderSettingsMenu() {
    if (!settingsOpen) {
      settingsEl.style.display = 'none';
      return;
    }
    settingsEl.style.display = 'block';
    const header = (title: string, back = false) =>
      `<div class="kz-settings-head">
        ${back ? `<button type="button" class="kz-mini-btn" data-menu="main">‹</button>` : '<span></span>'}
        <span>${title}</span>
        <button type="button" class="kz-mini-btn" data-menu="close">×</button>
      </div>`;

    if (settingsSubmenu === 'main') {
      const qLabel =
        currentQuality === -1
          ? 'Auto'
          : `${qualityLevels.find((q) => q.index === currentQuality)?.height || 'Auto'}p`;
      settingsEl.innerHTML = `
        ${header('Player Settings')}
        <button type="button" class="kz-settings-row" data-menu="quality"><span>Quality</span><span class="kz-settings-val">${qLabel} ›</span></button>
        <button type="button" class="kz-settings-row" data-menu="speed"><span>Playback Speed</span><span class="kz-settings-val">${playbackSpeed}x ›</span></button>
        <button type="button" class="kz-settings-row" data-menu="subtitles"><span>Captions</span><span class="kz-settings-val">${subtitlesEnabled ? selectedSubtitleLabel : 'Off'} ›</span></button>
        <button type="button" class="kz-settings-row" data-menu="server"><span>Server</span><span class="kz-settings-val">${currentServer || 'Auto'} ›</span></button>
        <button type="button" class="kz-settings-row" data-menu="more"><span>Audio Boost &amp; Toggles</span><span class="kz-settings-val">${audioBoost}% ›</span></button>
        <button type="button" class="kz-settings-row" data-menu="stats"><span>Stats for Nerds</span><span class="kz-settings-val">›</span></button>
      `;
    } else if (settingsSubmenu === 'quality') {
      settingsEl.innerHTML =
        header('Quality', true) +
        qualityLevels
          .map(
            (lvl) =>
              `<button type="button" class="kz-settings-row" data-q="${lvl.index}"><span>${
                lvl.height === 'Auto' ? 'Auto' : `${lvl.height}p`
              }</span><span class="kz-settings-val">${currentQuality === lvl.index ? '✓' : ''}</span></button>`
          )
          .join('');
    } else if (settingsSubmenu === 'speed') {
      settingsEl.innerHTML =
        header('Playback Speed', true) +
        SPEED_OPTIONS.map(
          (spd) =>
            `<button type="button" class="kz-settings-row" data-spd="${spd}"><span>${
              spd === 1 ? 'Normal (1x)' : `${spd}x`
            }</span><span class="kz-settings-val">${playbackSpeed === spd ? '✓' : ''}</span></button>`
        ).join('');
    } else if (settingsSubmenu === 'subtitles') {
      settingsEl.innerHTML =
        header('Captions / Subtitles', true) +
        `<button type="button" class="kz-settings-row" data-sub="__off__"><span>Off</span><span class="kz-settings-val">${!subtitlesEnabled ? '✓' : ''}</span></button>` +
        availableSubtitles
          .map(
            (s) =>
              `<button type="button" class="kz-settings-row" data-sub="${s.label.replace(/"/g, '&quot;')}"><span>${
                s.label
              }</span><span class="kz-settings-val">${
                subtitlesEnabled && selectedSubtitleLabel === s.label ? '✓' : ''
              }</span></button>`
          )
          .join('') +
        `<button type="button" class="kz-settings-row" data-menu="substyle"><span>Subtitle Style</span><span class="kz-settings-val">›</span></button>`;
    } else if (settingsSubmenu === 'substyle') {
      settingsEl.innerHTML = `
        ${header('Subtitle Style', true)}
        <div class="kz-range-block">
          <div style="display:flex;justify-content:space-between"><span>Font Size</span><span>${subStyle.fontSize}px</span></div>
          <input type="range" min="14" max="36" step="1" value="${subStyle.fontSize}" data-substyle="fontSize" />
        </div>
        <div class="kz-range-block">
          <div style="display:flex;justify-content:space-between"><span>Background Opacity</span><span>${Math.round(subStyle.bgOpacity * 100)}%</span></div>
          <input type="range" min="0" max="1" step="0.05" value="${subStyle.bgOpacity}" data-substyle="bgOpacity" />
        </div>
        <div class="kz-range-block">
          <div style="display:flex;justify-content:space-between"><span>Background Blur</span><span>${subStyle.blur}px</span></div>
          <input type="range" min="0" max="12" step="1" value="${subStyle.blur}" data-substyle="blur" />
        </div>
      `;
    } else if (settingsSubmenu === 'server') {
      const srvs = collectAvailableServers(watchData, session.audio);
      settingsEl.innerHTML =
        header('Server', true) +
        srvs
          .map(
            (srv) =>
              `<button type="button" class="kz-settings-row" data-srv="${srv.replace(/"/g, '&quot;')}"><span>${srv}</span><span class="kz-settings-val">${
                currentServer.toLowerCase() === srv.toLowerCase() ? '✓' : ''
              }</span></button>`
          )
          .join('');
    } else if (settingsSubmenu === 'more') {
      settingsEl.innerHTML = `
        ${header('Playback & Audio', true)}
        <div class="kz-range-block">
          <div style="display:flex;justify-content:space-between"><span>Audio Boost</span><span>${audioBoost}%</span></div>
          <input type="range" min="50" max="250" step="10" value="${audioBoost}" data-boost="1" />
        </div>
        <button type="button" class="kz-settings-row" data-toggle="autoplayNext"><span>Autoplay Next</span><span class="kz-settings-val">${hostState.settings.autoplayNext ? 'ON' : 'OFF'}</span></button>
        <button type="button" class="kz-settings-row" data-toggle="autoSkipIntroOutro"><span>Auto Skip Intro/Outro</span><span class="kz-settings-val">${hostState.settings.autoSkipIntroOutro ? 'ON' : 'OFF'}</span></button>
        <button type="button" class="kz-settings-row" data-toggle="ambientMode"><span>Ambient Mode</span><span class="kz-settings-val">${hostState.settings.ambientMode ? 'ON' : 'OFF'}</span></button>
      `;
    } else if (settingsSubmenu === 'stats') {
      const lvl = hls ? (hls.currentLevel >= 0 ? hls.levels?.[hls.currentLevel] : hls.levels?.[hls.loadLevel]) : null;
      settingsEl.innerHTML = `
        ${header('Stats for Nerds', true)}
        <div style="padding:8px 10px;display:grid;gap:6px;font-size:12px;color:rgba(255,255,255,0.82)">
          <div>Server: ${currentServer || 'Auto'} (${session.audio.toUpperCase()})</div>
          <div>Resolution: ${lvl?.height || video.videoHeight || 'Unknown'}p</div>
          <div>Bitrate: ${lvl?.bitrate ? `${Math.round(lvl.bitrate / 1000)} kbps` : 'Adaptive'}</div>
          <div>Duration: ${formatClock(video.duration || 0)}</div>
        </div>
      `;
    }
  }

  // Video event listeners
  video.addEventListener('play', () => {
    isLoading = false;
    isBuffering = false;
    loaderEl.style.display = 'none';
    applyAudioBoost();
    syncPlayButtons();
    showControls();
    emitStreamState();
  });

  video.addEventListener('pause', () => {
    syncPlayButtons();
    showControls(false);
    emitProgress(false);
    emitStreamState();
  });

  video.addEventListener('waiting', () => {
    isBuffering = true;
    emitStreamState();
  });

  video.addEventListener('playing', () => {
    isLoading = false;
    isBuffering = false;
    loaderEl.style.display = 'none';
    syncPlayButtons();
    emitStreamState();
  });

  video.addEventListener('loadedmetadata', () => {
    isLoading = false;
    loaderEl.style.display = 'none';
    applySubtitleSelection();
    syncPlayButtons();
    emitStreamState();
  });

  video.addEventListener('ended', () => {
    if (hasEnded) return;
    hasEnded = true;
    emitProgress(true);
    syncPlayButtons();
    if (hostState.settings.autoplayNext && session.episode < session.totalEpisodes) {
      navigateEpisode(session.episode + 1, true);
    }
  });

  video.addEventListener('timeupdate', () => {
    const t = video.currentTime || 0;
    const d = video.duration || 0;
    if (t > 0 && isLoading) {
      isLoading = false;
      loaderEl.style.display = 'none';
    }

    const shown = scrubbing ? scrubTime : t;
    const pct = d > 0 ? Math.max(0, Math.min(100, (shown / d) * 100)) : 0;
    progressFillEl.style.width = `${pct}%`;
    progressThumbEl.style.left = `${pct}%`;
    clockEl.textContent = `${formatClock(shown)} / ${formatClock(d)}`;

    if (video.buffered.length > 0 && d > 0) {
      const bufEnd = video.buffered.end(video.buffered.length - 1);
      bufferedEl.style.width = `${Math.max(0, Math.min(100, (bufEnd / d) * 100))}%`;
    } else {
      bufferedEl.style.width = '0%';
    }

    if (introData && d > 0) {
      const left = Math.max(0, Math.min(100, (introData.start / d) * 100));
      const width = Math.max(0, Math.min(100 - left, ((introData.end - introData.start) / d) * 100));
      introMarkerEl.style.display = 'block';
      introMarkerEl.style.left = `${left}%`;
      introMarkerEl.style.width = `${width}%`;
    } else {
      introMarkerEl.style.display = 'none';
    }

    if (outroData && d > 0) {
      const left = Math.max(0, Math.min(100, (outroData.start / d) * 100));
      const width = Math.max(0, Math.min(100 - left, ((outroData.end - outroData.start) / d) * 100));
      outroMarkerEl.style.display = 'block';
      outroMarkerEl.style.left = `${left}%`;
      outroMarkerEl.style.width = `${width}%`;
    } else {
      outroMarkerEl.style.display = 'none';
    }

    const marker = strmcxSkipMarker(t, d, introData, outroData);
    if (marker) {
      skipPillEl.style.display = 'inline-flex';
      skipPillEl.textContent = `${marker.text} ›`;
      skipPillEl.dataset.target = String(marker.time);
      if (hostState.settings.autoSkipIntroOutro && lastSkippedTarget !== marker.time) {
        lastSkippedTarget = marker.time;
        video.currentTime = marker.time;
        skipPillEl.style.display = 'none';
      }
    } else {
      skipPillEl.style.display = 'none';
    }

    const now = Date.now();
    if (now - lastSavedProgressAt > 12000 && t > 0) {
      lastSavedProgressAt = now;
      emitProgress(false);
    }

    const nextEp = session.episode + 1;
    if (
      d > 0 &&
      t > 0 &&
      d - t <= PREFETCH_LEAD_SECONDS &&
      nextEp <= session.totalEpisodes &&
      (!session.episodeNumbers || session.episodeNumbers.includes(nextEp))
    ) {
      const key = `${session.anime?.id}:${nextEp}:${session.audio}`;
      if (prefetchedKey !== key && session.anime?.id) {
        prefetchedKey = key;
        desktop.prefetchEpisode({
          anilistId: session.anime.id,
          malId: session.anime.idMal || undefined,
          ep: nextEp,
          type: session.audio,
          preferredProvider: session.preferredServer,
        });
      }
    }
  });

  // Mouse & UI interaction
  root.addEventListener('mousemove', () => {
    showControls();
  });

  root.addEventListener('mouseleave', () => {
    if (!video.paused && !settingsOpen && !scrubbing) {
      root.classList.add('controls-hidden');
    }
  });

  document.addEventListener('mousedown', (e) => {
    if (!settingsOpen) return;
    const target = e.target as HTMLElement | null;
    if (target && (settingsEl.contains(target) || target.closest('[data-act="settings"]'))) {
      return;
    }
    settingsOpen = false;
    renderSettingsMenu();
    showControls();
  });

  root.addEventListener(
    'wheel',
    (e) => {
      if (!session.active) return;
      const target = e.target as HTMLElement | null;
      if (target && settingsEl.contains(target)) return;
      e.preventDefault();
      const delta = e.deltaY < 0 ? 0.05 : -0.05;
      volumeLevel = Math.max(0, Math.min(1, +(volumeLevel + delta).toFixed(2)));
      muted = volumeLevel === 0;
      volumeSlider.value = String(volumeLevel);
      applyAudioBoost();
      showControls();
      showSeekToast(muted ? 'Muted' : `Volume ${Math.round(volumeLevel * 100)}%`);
    },
    { passive: false }
  );

  let clickToggleTimer: number | null = null;
  video.addEventListener('click', () => {
    if (settingsOpen) {
      settingsOpen = false;
      renderSettingsMenu();
      showControls();
      return;
    }
    showControls();
    if (clickToggleTimer) window.clearTimeout(clickToggleTimer);
    clickToggleTimer = window.setTimeout(() => {
      clickToggleTimer = null;
      if (video.paused) void video.play().catch(() => {});
      else video.pause();
    }, 180);
  });

  video.addEventListener('dblclick', () => {
    if (clickToggleTimer) {
      window.clearTimeout(clickToggleTimer);
      clickToggleTimer = null;
    }
    void toggleFullscreen();
  });

  skipPillEl.addEventListener('click', () => {
    const target = Number(skipPillEl.dataset.target);
    if (Number.isFinite(target) && target > 0) {
      video.currentTime = target;
      skipPillEl.style.display = 'none';
    }
  });

  retryBtn.addEventListener('click', () => {
    failedServers.clear();
    void resolveAndPlay(session.preferredServer, true);
  });

  root.addEventListener('click', (e) => {
    const target = (e.target as HTMLElement)?.closest('[data-act]') as HTMLElement | null;
    if (!target) return;
    e.stopPropagation();
    const act = target.dataset.act;
    if (act === 'toggle-play') {
      if (video.paused) void video.play().catch(() => {});
      else video.pause();
      showControls();
    } else if (act === 'prev-ep') {
      navigateEpisode(session.episode - 1);
    } else if (act === 'next-ep') {
      navigateEpisode(session.episode + 1);
    } else if (act === 'mute') {
      muted = !muted;
      applyAudioBoost();
      showControls();
    } else if (act === 'cc') {
      subtitlesEnabled = !subtitlesEnabled;
      applySubtitleSelection();
      syncUiMeta();
      showControls();
    } else if (act === 'theater') {
      toggleTheater();
    } else if (act === 'fullscreen') {
      void toggleFullscreen();
    } else if (act === 'settings') {
      settingsOpen = !settingsOpen;
      settingsSubmenu = 'main';
      renderSettingsMenu();
      showControls(!settingsOpen);
    }
  });

  volumeSlider.addEventListener('input', () => {
    volumeLevel = Number(volumeSlider.value);
    muted = volumeLevel === 0;
    applyAudioBoost();
  });

  settingsEl.addEventListener('click', (e) => {
    e.stopPropagation();
    const el = (e.target as HTMLElement)?.closest('button') as HTMLElement | null;
    if (!el) return;
    if (el.dataset.menu) {
      if (el.dataset.menu === 'close') {
        settingsOpen = false;
      } else {
        settingsSubmenu = el.dataset.menu as any;
      }
      renderSettingsMenu();
      return;
    }
    if (el.dataset.q !== undefined && hls) {
      const idx = Number(el.dataset.q);
      currentQuality = idx;
      hls.currentLevel = idx;
      settingsSubmenu = 'main';
      renderSettingsMenu();
      return;
    }
    if (el.dataset.spd !== undefined) {
      playbackSpeed = Number(el.dataset.spd) || 1;
      video.playbackRate = playbackSpeed;
      settingsSubmenu = 'main';
      renderSettingsMenu();
      return;
    }
    if (el.dataset.sub !== undefined) {
      if (el.dataset.sub === '__off__') {
        subtitlesEnabled = false;
      } else {
        subtitlesEnabled = true;
        selectedSubtitleLabel = el.dataset.sub;
      }
      applySubtitleSelection();
      syncUiMeta();
      settingsSubmenu = 'main';
      renderSettingsMenu();
      return;
    }
    if (el.dataset.srv !== undefined) {
      settingsOpen = false;
      renderSettingsMenu();
      void switchServer(el.dataset.srv);
      return;
    }
    if (el.dataset.toggle) {
      const key = el.dataset.toggle;
      const next = !hostState.settings[key];
      hostState.settings[key] = next;
      void desktop.updateSettings({ [key]: next }).catch(() => {});
      updateLayout();
      renderSettingsMenu();
    }
  });

  settingsEl.addEventListener('input', (e) => {
    const input = e.target as HTMLInputElement;
    if (input.dataset.boost) {
      audioBoost = Number(input.value) || 100;
      applyAudioBoost();
      void desktop.updateSettings({ audioBoost }).catch(() => {});
      const label = input.previousElementSibling?.lastElementChild;
      if (label) label.textContent = `${audioBoost}%`;
    } else if (input.dataset.substyle) {
      const key = input.dataset.substyle as 'fontSize' | 'bgOpacity' | 'blur';
      subStyle[key] = Number(input.value);
      applyCueStyle();
      const label = input.previousElementSibling?.lastElementChild;
      if (label) {
        label.textContent =
          key === 'bgOpacity'
            ? `${Math.round(subStyle.bgOpacity * 100)}%`
            : `${subStyle[key]}px`;
      }
    }
  });

  // Progress bar scrubbing & hover tooltip
  const scrubToClientX = (clientX: number, commit: boolean) => {
    const rect = progressWrap.getBoundingClientRect();
    const d = video.duration || 0;
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
    const target = ratio * d;
    tooltipEl.style.left = `${ratio * 100}%`;
    tooltipEl.textContent = formatClock(target);
    if (scrubbing) {
      scrubTime = target;
      progressFillEl.style.width = `${ratio * 100}%`;
      progressThumbEl.style.left = `${ratio * 100}%`;
      clockEl.textContent = `${formatClock(target)} / ${formatClock(d)}`;
    }
    if (commit && d > 0) {
      video.currentTime = target;
    }
  };

  progressWrap.addEventListener('mousemove', (e) => {
    scrubToClientX(e.clientX, false);
  });
  progressWrap.addEventListener('mousedown', (e) => {
    e.stopPropagation();
    scrubbing = true;
    progressWrap.classList.add('scrubbing');
    scrubToClientX(e.clientX, false);
    const onMove = (mv: MouseEvent) => scrubToClientX(mv.clientX, false);
    const onUp = (up: MouseEvent) => {
      scrubbing = false;
      progressWrap.classList.remove('scrubbing');
      scrubToClientX(up.clientX, true);
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      showControls();
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  });

  // Keyboard shortcuts on Desktop (matches Settings > Shortcuts)
  window.addEventListener('keydown', (e) => {
    if (!session.active || (!routeIsWatch && !fullscreen)) return;
    if (isEditableElement(e.target)) return;
    if (document.querySelector('[role="dialog"]')) return;

    const k = e.key.toLowerCase();
    if (k === ' ' || k === 'k') {
      e.preventDefault();
      if (video.paused) void video.play().catch(() => {});
      else video.pause();
      showControls();
    } else if (k === 'j' || e.key === 'ArrowLeft') {
      e.preventDefault();
      seekBy(-10);
    } else if (k === 'l' || e.key === 'ArrowRight') {
      e.preventDefault();
      seekBy(10);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      volumeLevel = Math.min(1, +(volumeLevel + 0.05).toFixed(2));
      muted = false;
      volumeSlider.value = String(volumeLevel);
      applyAudioBoost();
      showSeekToast(`Volume ${Math.round(volumeLevel * 100)}%`);
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      volumeLevel = Math.max(0, +(volumeLevel - 0.05).toFixed(2));
      volumeSlider.value = String(volumeLevel);
      applyAudioBoost();
      showSeekToast(`Volume ${Math.round(volumeLevel * 100)}%`);
    } else if (k === 'm') {
      e.preventDefault();
      muted = !muted;
      applyAudioBoost();
      showSeekToast(muted ? 'Muted' : 'Unmuted');
    } else if (k === 'f') {
      e.preventDefault();
      void toggleFullscreen();
    } else if (k === 't' && routeIsWatch) {
      e.preventDefault();
      toggleTheater();
    } else if (k === 'c') {
      e.preventDefault();
      subtitlesEnabled = !subtitlesEnabled;
      applySubtitleSelection();
      syncUiMeta();
      showSeekToast(subtitlesEnabled ? 'Captions On' : 'Captions Off');
    } else if (e.shiftKey && k === 's') {
      const target = Number(skipPillEl.dataset.target);
      if (skipPillEl.style.display !== 'none' && Number.isFinite(target) && target > 0) {
        e.preventDefault();
        video.currentTime = target;
      }
    } else if (e.shiftKey && k === 'n') {
      e.preventDefault();
      navigateEpisode(session.episode + 1);
    } else if (e.shiftKey && k === 'p') {
      e.preventDefault();
      navigateEpisode(session.episode - 1);
    } else if (/^[0-9]$/.test(e.key) && video.duration > 0) {
      e.preventDefault();
      video.currentTime = (Number(e.key) / 10) * video.duration;
      showSeekToast(`${Number(e.key) * 10}%`);
    } else if (e.key === 'Escape' && fullscreen) {
      void toggleFullscreen();
    }
  });

  // Track .player-wrap smoothly on scroll & resize
  let layoutRaf = 0;
  const scheduleLayout = () => {
    if (layoutRaf) return;
    layoutRaf = requestAnimationFrame(() => {
      layoutRaf = 0;
      updateLayout();
    });
  };
  window.addEventListener('scroll', scheduleLayout, { passive: true });
  window.addEventListener('resize', scheduleLayout);

  const observer = new MutationObserver(scheduleLayout);
  observer.observe(document.body, { childList: true, subtree: true });

  return {
    onHostState(next: any) {
      if (next?.settings) {
        hostState.settings = { ...hostState.settings, ...next.settings };
        if (typeof next.settings.audioBoost === 'number') {
          audioBoost = next.settings.audioBoost;
          applyAudioBoost();
        }
        syncUiMeta();
        updateLayout();
      }
    },
    onDesktopEvent(msg: { type: string; payload?: any }) {
      const p = msg.payload || {};
      switch (msg.type) {
        case 'DESKTOP_ROUTE_SYNC': {
          routeIsWatch = Boolean(p.isWatch);
          if (!routeIsWatch && theaterMode) {
            theaterMode = false;
            document.documentElement.removeAttribute('data-theater');
          }
          if (!routeIsWatch && session.active && !fullscreen) {
            closeSession();
            return;
          }
          scheduleLayout();
          break;
        }
        case 'DESKTOP_PLAYER_OPEN': {
          if (!p?.anime) break;
          const sameStream =
            session.active &&
            session.anime?.id === p.anime.id &&
            session.episode === (p.episode || 1) &&
            session.audio === (p.audio || 'sub');

          const sameEpAudioSwitch =
            session.active &&
            session.anime?.id === p.anime.id &&
            session.episode === (p.episode || 1) &&
            session.audio !== (p.audio || 'sub');

          const preservedTime = sameEpAudioSwitch && !isProgressCompleted(video.currentTime || 0, video.duration || 0)
            ? video.currentTime || 0
            : 0;

          session = {
            active: true,
            anime: p.anime,
            episode: Math.max(1, p.episode || 1),
            totalEpisodes: Math.max(1, p.totalEpisodes || p.episode || 1),
            episodeNumbers: p.episodeNumbers,
            audio: p.audio || hostState.settings.defaultAudio || 'sub',
            preferredServer:
              p.preferredServer || hostState.settings.preferredProvider || 'Kaizoku 1',
            episodeTitle: p.episodeTitle || `Episode ${p.episode || 1}`,
            episodeImage: p.episodeImage || null,
            animeLogoUrl: p.animeLogoUrl ?? null,
          };
          routeIsWatch = true;
          updateLayout();
          if (!sameStream) {
            failedServers.clear();
            resumeTime = preservedTime;
            void resolveAndPlay(session.preferredServer);
          } else {
            syncUiMeta();
            emitStreamState();
          }
          break;
        }
        case 'DESKTOP_PLAYER_SESSION_META': {
          if (!session.active) break;
          if (p.episodeNumbers) session.episodeNumbers = p.episodeNumbers;
          if (p.episodeTitle !== undefined) session.episodeTitle = p.episodeTitle;
          if (p.episodeImage !== undefined) session.episodeImage = p.episodeImage;
          if (p.animeLogoUrl !== undefined) session.animeLogoUrl = p.animeLogoUrl;
          if (p.totalEpisodes) session.totalEpisodes = Math.max(1, p.totalEpisodes);
          syncUiMeta();
          syncMediaSession();
          break;
        }
        case 'DESKTOP_PLAYER_LAYOUT': {
          if (typeof p.lightsOff === 'boolean') lightsOff = p.lightsOff;
          if (p.accentColor) accentColor = p.accentColor;
          scheduleLayout();
          break;
        }
        case 'DESKTOP_PLAYER_SCROLL_TOP': {
          scheduleLayout();
          break;
        }
        case 'DESKTOP_PLAYER_SWITCH_SERVER': {
          if (p?.server) void switchServer(p.server);
          break;
        }
        case 'DESKTOP_PLAYER_SEEK': {
          const sec = Number(p?.seconds);
          if (Number.isFinite(sec) && sec >= 0) {
            video.currentTime = sec;
            showControls();
          }
          break;
        }
        case 'DESKTOP_FULLSCREEN_CHANGED': {
          fullscreen = Boolean(p.fullscreen);
          updateLayout();
          syncUiMeta();
          break;
        }
      }
    },
  };
}
