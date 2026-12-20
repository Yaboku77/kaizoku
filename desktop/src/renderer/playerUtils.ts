export interface DesktopVideoSource {
  server: string;
  type: 'sub' | 'dub' | string;
  url: string;
  m3u8?: string | null;
  referer?: string;
  proxyUrl?: string | null;
  tracks?: Array<{ file?: string; url?: string; label?: string; kind?: string; default?: boolean }>;
  intro?: { start: number; end: number };
  outro?: { start: number; end: number };
  allSources?: Array<{ file: string; label?: string }>;
  failed?: boolean;
}

export interface DesktopWatchData {
  ok: boolean;
  cached?: boolean;
  episode?: { hasSub?: boolean; hasDub?: boolean };
  servers?: Array<{ id: string; name: string; type: string }>;
  sources?: DesktopVideoSource[];
  ids?: { anilistId?: number | null; malId?: number | null; ep?: number };
}

const PREFERRED_SERVER_PATTERNS = [
  'kaizoku 1',
  'kaizoku 2',
  'kaizoku 3',
  'megaplay',
  'strm.cx',
];

export function normalizeServerAlias(name?: string | null): string {
  const lower = String(name || '').toLowerCase().trim();
  if (!lower) return '';
  if (lower === 'megaplay' || lower === 'hd-2' || lower === 'vidstream' || lower === 'kiwi stream') {
    return 'Kaizoku 1';
  }
  if (lower === 'strm.cx (embed)' || lower === 'strm.cx') return 'Kaizoku 2';
  if (lower === 'kaizoku 3' || lower === 'kaizoku3' || lower === 'netanime') return 'Kaizoku 3';
  if (lower === 'hard sub' || lower === 'hardsub' || lower === 'hsub') return 'Hard Sub';
  return String(name || '').trim();
}

export function collectAvailableServers(
  watchData: DesktopWatchData | null,
  audio: 'sub' | 'dub'
): string[] {
  if (!watchData) return [];
  const map = new Map<string, string>();
  const srvs = watchData.servers || [];
  for (const s of srvs) {
    if (s.type === audio || srvs.every((x) => x.type !== audio)) {
      const name = normalizeServerAlias(s.name) || s.name;
      const key = name.toLowerCase();
      if (key && (audio === 'sub' || key !== 'hard sub') && !map.has(key)) {
        map.set(key, name);
      }
    }
  }
  const srcs = watchData.sources || [];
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
}

export function pickSourceFromWatchData(
  watchData: DesktopWatchData,
  opts: {
    desiredServer?: string;
    wantType: 'sub' | 'dub';
    failedServers?: Set<string>;
  }
): DesktopVideoSource | null {
  const validSources = (watchData.sources || []).filter((s) => s.m3u8 || s.url);
  const sources = validSources.length > 0 ? validSources : watchData.sources || [];
  const actuallyHasDub =
    Boolean(watchData.episode?.hasDub) || sources.some((s) => s.type === 'dub');
  const wantType: 'sub' | 'dub' =
    opts.wantType === 'dub' && !actuallyHasDub ? 'sub' : opts.wantType;

  const isValid = (s: DesktopVideoSource) => {
    if (s.failed) return false;
    if (!s.m3u8 && !s.url) return false;
    const srvKey = normalizeServerAlias(s.server).toLowerCase().trim();
    if (srvKey && opts.failedServers?.has(srvKey)) return false;
    return true;
  };

  const allowedForAudio = (s: DesktopVideoSource) =>
    !(wantType === 'dub' && normalizeServerAlias(s.server).toLowerCase().trim() === 'hard sub');

  let chosen: DesktopVideoSource | null = null;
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

  return chosen;
}

export function formatClock(sec: number): string {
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

export function isProgressCompleted(progress: number, dur: number): boolean {
  if (!progress || progress <= 0 || !dur || dur <= 0) return false;
  return dur - progress <= 5 || progress / dur >= 0.99;
}

export function clampMiniPosition(
  x: number,
  y: number,
  winWidth: number,
  winHeight: number,
  miniWidth: number,
  miniHeight: number,
  margin = 16
): { x: number; y: number } {
  const maxX = Math.max(margin, winWidth - miniWidth - margin);
  const maxY = Math.max(margin, winHeight - miniHeight - margin);
  return {
    x: Math.round(Math.max(margin, Math.min(maxX, x))),
    y: Math.round(Math.max(margin, Math.min(maxY, y))),
  };
}

export function isEditableElement(target: EventTarget | null): boolean {
  const el = target as { tagName?: string; isContentEditable?: boolean } | null;
  if (!el || typeof el.tagName !== 'string') return false;
  const tag = el.tagName.toUpperCase();
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || Boolean(el.isContentEditable);
}

export interface AnchorRectLike {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
}

/**
 * Anchors the desktop account quick-menu popover directly to the clicked profile button,
 * clamped within the current viewport bounds.
 */
export function computeAccountPopoverPosition(opts: {
  anchorRect: AnchorRectLike | null;
  popoverWidth: number;
  popoverHeight: number;
  winWidth: number;
  winHeight: number;
  isSideNav: boolean;
  margin?: number;
  gap?: number;
}): { left: number; top: number } {
  const margin = opts.margin ?? 12;
  const gap = opts.gap ?? 10;
  const width = Math.max(160, opts.popoverWidth || 264);
  const height = Math.max(80, opts.popoverHeight || 220);
  const maxLeft = Math.max(margin, opts.winWidth - width - margin);
  const maxTop = Math.max(margin, opts.winHeight - height - margin);
  const clamp = (val: number, min: number, max: number) =>
    Math.round(Math.max(min, Math.min(max, val)));

  const rect = opts.anchorRect;
  if (!rect || (rect.width <= 0 && rect.height <= 0)) {
    if (opts.isSideNav) {
      return {
        left: clamp(76, margin, maxLeft),
        top: maxTop,
      };
    }
    return {
      left: maxLeft,
      top: clamp(72, margin, maxTop),
    };
  }

  if (opts.isSideNav) {
    return {
      left: clamp(rect.right + gap, margin, maxLeft),
      top: clamp(rect.bottom - height, margin, maxTop),
    };
  }

  const fitsBelow = rect.bottom + gap + height <= opts.winHeight - margin;
  const rawTop = fitsBelow ? rect.bottom + gap : rect.top - height - gap;
  const rawLeft = rect.right - width;
  return {
    left: clamp(rawLeft, margin, maxLeft),
    top: clamp(rawTop, margin, maxTop),
  };
}
