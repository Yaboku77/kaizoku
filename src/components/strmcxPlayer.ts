import type { VideoSource, VideoTrack } from '../api/scrapers/watch.scraper';

type SkipWindow = { start: number; end: number } | null;

export function strmcxSkipMarker(time: number, duration: number, intro: SkipWindow, outro: SkipWindow) {
  for (const [range, text] of [[intro, 'Skip Intro'], [outro, 'Skip Outro']] as const) {
    if (!range || range.start < 0 || time < range.start) continue;
    const end = duration > 0 ? Math.min(duration, range.end) : range.end;
    if (time < end) return { text, time: end };
  }
  return null;
}

function interval(data: any): SkipWindow {
  const start = Number(data?.start ?? data?.startTime);
  const end = Number(data?.end ?? data?.endTime);
  return Number.isFinite(start) && start >= 0 && Number.isFinite(end) && end > start
    ? { start, end } : null;
}

// Only the media fields from the short-lived provider page cross into the player.
function mediaUrl(value: unknown) {
  if (typeof value !== 'string' || !/^https:\/\/[^/?#]+\//i.test(value) || /[<>"\s]/.test(value)) return '';
  try {
    const url = new URL(value);
    if (url.username || url.password || /^(localhost|127\.|0\.|10\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|\[)/i.test(url.hostname)) return '';
    return value;
  } catch { return ''; }
}

export function resolveStrmcxSource(
  source: VideoSource,
  data: any,
  proxy: (url: string, referer: string) => string
): VideoSource | null {
  const referer = source.url;
  const url = mediaUrl(data?.url);
  if (!url || !/^https:\/\/strm\.cx\/stream\/(anilist|mal)\/\d+\/\d+\/(ssub|hsub|sub|dub)$/.test(referer)) return null;
  const tracks: VideoTrack[] = [];
  const seen = new Set<string>();
  for (const entry of Array.isArray(data.tracks) ? data.tracks.slice(0, 64) : []) {
    const vtt = typeof entry?.vtt === 'string' && entry.vtt.length <= 256000 && /^WEBVTT(?:\s|$)/.test(entry.vtt)
      ? entry.vtt : '';
    const file = vtt ? 'data:text/vtt;charset=utf-8,' + encodeURIComponent(vtt) : mediaUrl(entry?.file);
    if (!file || seen.has(file) || (!vtt && /thumbnail|storyboard|\.jpe?g(?:$|[?#])/i.test(file))) continue;
    seen.add(file);
    tracks.push({
      file: vtt ? file : proxy(file, referer), kind: 'subtitles',
      label: String(entry.label || 'English').slice(0, 80),
      default: Boolean(entry.default),
    });
  }
  for (const fallback of source.tracks || []) {
    if (fallback.file && !tracks.some(t => t.label === fallback.label)) tracks.push(fallback);
  }
  const m3u8 = proxy(url, referer);
  return {
    ...source, url, referer, m3u8, proxyUrl: m3u8, tracks,
    intro: interval(data.intro) || source.intro,
    outro: interval(data.outro) || source.outro,
  };
}

// Loaded only for a selected STRM source. Android may inject after the first
// request, so also read resource timing entries and already rendered tracks.
export const strmcxDiscoveryScript = String.raw`
(function() {
  if (location.origin !== 'https://strm.cx' || window.__kaizokuDiscovering) return;
  window.__kaizokuDiscovering = true;
  var result = {url:'', tracks:[]}, firstSeen = 0;
  var blobReads = new Set(), needsRendered = false, rendered = false;
  var tracks = new Map();
  function absolute(value) {
    if (!value || typeof value !== 'string') return '';
    try {
      var url = new URL(value, document.baseURI);
      return url.protocol === 'https:' ? url.href : '';
    } catch (_) { return ''; }
  }
  function track(t) {
    if (!t || /thumbnail|chapter|metadata|storyboard/i.test(t.kind || '')) return;
    var raw = typeof t === 'string' ? t : t.file || t.src || t.url;
    // The provider publishes the selected caption as a WebVTT blob. Its
    // object URL belongs to this document and expires when the page closes.
    if (typeof raw === 'string' && raw.startsWith('blob:https://strm.cx/')) {
      needsRendered = true;
      if (blobReads.has(raw)) return;
      blobReads.add(raw);
      fetch(raw).then(function(r) { return r.text(); }).then(function(text) {
        var vtt = text.replace(/^\uFEFF/, '');
        if (vtt.length > 256000 || !/^WEBVTT(?:\s|$)/.test(vtt)) return;
        tracks.set(raw, {vtt:vtt, label:t.label || 'English', default:true});
        rendered = true;
      }).catch(function(){});
      return;
    }
    var file = absolute(raw);
    if (/\.jpe?g(?:$|[?#])/i.test(file)) { needsRendered = true; return; }
    if (!file || /thumbnail|storyboard|\.(ass|ssa|m3u8)(?:$|[?#])/i.test(file)) return;
    var label = t.label || t.name || t.language || t.lang || t.srclang;
    if (label || !tracks.has(file)) tracks.set(file, {file:file, label:label, default:!!t.default});
  }
  function resource(raw, mime) {
    var url = absolute(raw);
    if (!url) return;
    if (/\.vtt(?:$|[?#])/i.test(url)) return track(url);
    if (!/\.m3u8(?:$|[?#])/i.test(url) && !/mpegurl|^hls$/i.test(mime)) return;
    if (!result.url || /\/(master|index-master)\.m3u8/i.test(url)) result.url = url;
    if (!firstSeen) firstSeen = Date.now();
  }
  function metadata(data, depth) {
    if (!data || depth > 5) return;
    if (typeof data === 'string') return resource(data, '');
    if (Array.isArray(data)) return data.slice(0, 32).forEach(function(x){metadata(x,depth+1)});
    if (typeof data !== 'object') return;
    resource(data.url || data.src || data.file || data.hls || data.manifestUrl, data.src_type || data.type || data.mimeType);
    ['tracks','subtitles','captions','textTracks'].forEach(function(key) {
      if (Array.isArray(data[key])) data[key].slice(0,64).forEach(track);
    });
    result.intro = data.intro || data.opening || result.intro;
    result.outro = data.outro || data.ending || result.outro;
    if (Array.isArray(data.markers)) data.markers.forEach(function(m) {
      if (!m) return;
      if (/^(intro|opening|op)$/i.test(m.type || m.kind)) result.intro = m.interval || m;
      if (/^(outro|ending|ed)$/i.test(m.type || m.kind)) result.outro = m.interval || m;
    });
    ['session','source','sources','playback','data','skip','skipData','video','timeline'].forEach(function(k){
      if (data[k]) metadata(data[k],depth+1);
    });
  }
  function readJson(text) {
    if (typeof text !== 'string' || text.length > 524288) return;
    try { metadata(JSON.parse(text),0); } catch (_) {}
  }
  // The player removes #strmcx-stream as soon as it consumes its config.
  // Observe insertion and removal, including when both occur in one task.
  var observer;
  function readConfig(node) {
    if (node && node.id === 'strmcx-stream' && node.textContent) {
      readJson(node.textContent);
      if (observer) observer.disconnect();
    }
  }
  if (window.MutationObserver) {
    observer = new MutationObserver(function(changes) {
      changes.forEach(function(change) {
        readConfig(change.target);
        change.addedNodes.forEach(readConfig);
        change.removedNodes.forEach(readConfig);
      });
    });
    observer.observe(document, { childList:true, subtree:true });
    readConfig(document.getElementById('strmcx-stream'));
  }
  var timer = setInterval(function() {
    document.querySelectorAll('video').forEach(function(v) {
      v.muted = true;
      resource(v.currentSrc || v.src, '');
    });
    document.querySelectorAll('video source').forEach(function(s){resource(s.src,s.type)});
    document.querySelectorAll('track').forEach(track);
    document.querySelectorAll('script[type="application/json"]').forEach(function(s) {
      if (!s.__read && s.textContent) { s.__read = true; readJson(s.textContent); }
    });
    performance.getEntriesByType('resource').forEach(function(e){resource(e.name,e.contentType)});
    var grace = needsRendered && !rendered ? 3200 : tracks.size ? 200 : 800;
    if (!firstSeen || Date.now() - firstSeen < grace) return;
    if (observer) observer.disconnect();
    clearInterval(timer);
    result.tracks = Array.from(tracks.values()).slice(0,64);
    window.ReactNativeWebView.postMessage(JSON.stringify({type:'strmcx_source',payload:result}));
  }, 150);
})();
true;`;

