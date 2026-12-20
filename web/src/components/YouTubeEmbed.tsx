import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { ExternalLink } from 'lucide-react';

const FALLBACK_EMBED_ORIGIN = 'https://kaizoku.stream';

export function resolveYouTubeEmbedOrigin(): string {
  if (typeof window !== 'undefined' && window.location?.protocol === 'https:') {
    return window.location.origin;
  }
  return FALLBACK_EMBED_ORIGIN;
}

export function buildYouTubeEmbedUrl(opts: {
  videoId: string;
  autoplay?: boolean;
  mute?: boolean;
  controls?: boolean;
  loop?: boolean;
  modestBranding?: boolean;
  rel?: boolean;
}): string {
  const id = encodeURIComponent(opts.videoId.trim());
  const origin = resolveYouTubeEmbedOrigin();
  const params = new URLSearchParams({
    autoplay: opts.autoplay ? '1' : '0',
    mute: opts.mute ? '1' : '0',
    rel: opts.rel ? '1' : '0',
    playsinline: '1',
    enablejsapi: '1',
    origin,
    widget_referrer: `${origin}/`,
  });
  if (opts.controls === false) params.set('controls', '0');
  if (opts.modestBranding) params.set('modestbranding', '1');
  if (opts.loop) {
    params.set('loop', '1');
    params.set('playlist', opts.videoId.trim());
  }
  return `https://www.youtube.com/embed/${id}?${params.toString()}`;
}

interface YouTubeEmbedProps {
  videoId: string;
  title: string;
  autoplay?: boolean;
  mute?: boolean;
  controls?: boolean;
  loop?: boolean;
  modestBranding?: boolean;
  rel?: boolean;
  className?: string;
  allowFullScreen?: boolean;
  fallbackMode?: 'poster' | 'card';
  fallbackPosterUrl?: string | null;
}

export function YouTubeEmbed({
  videoId,
  title,
  autoplay = true,
  mute = false,
  controls = true,
  loop = false,
  modestBranding = false,
  rel = false,
  className = 'h-full w-full border-0',
  allowFullScreen = true,
  fallbackMode = 'card',
  fallbackPosterUrl = null,
}: YouTubeEmbedProps) {
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const widgetId = useId();
  const [embedBlocked, setEmbedBlocked] = useState(false);

  const src = useMemo(
    () =>
      buildYouTubeEmbedUrl({
        videoId,
        autoplay,
        mute,
        controls,
        loop,
        modestBranding,
        rel,
      }),
    [videoId, autoplay, mute, controls, loop, modestBranding, rel]
  );

  useEffect(() => {
    setEmbedBlocked(false);
  }, [videoId]);

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (
        event.origin !== 'https://www.youtube.com' &&
        event.origin !== 'https://www.youtube-nocookie.com'
      ) {
        return;
      }
      if (iframeRef.current && event.source !== iframeRef.current.contentWindow) {
        return;
      }
      let data: any = event.data;
      if (typeof data === 'string') {
        try {
          data = JSON.parse(data);
        } catch {
          return;
        }
      }
      if (data?.event === 'onError') {
        const code = Number(data?.info);
        // 100: removed/private, 101/150/152/153: embedding restricted or blocked by owner/origin
        if ([100, 101, 150, 152, 153].includes(code)) {
          setEmbedBlocked(true);
        }
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, []);

  if (embedBlocked) {
    if (fallbackMode === 'poster' && fallbackPosterUrl) {
      return (
        <img
          src={fallbackPosterUrl}
          alt={title}
          className="h-full w-full object-cover"
          draggable={false}
        />
      );
    }
    return (
      <div className="relative flex h-full w-full items-center justify-center overflow-hidden bg-black text-white">
        {fallbackPosterUrl && (
          <img
            src={fallbackPosterUrl}
            alt=""
            className="absolute inset-0 h-full w-full object-cover opacity-30 blur-[2px]"
            draggable={false}
          />
        )}
        <div className="relative z-10 flex max-w-md flex-col items-center gap-3 px-6 text-center">
          <p className="text-sm font-bold">{title}</p>
          <p className="text-xs text-white/75">
            Embedded playback is restricted by the video owner on YouTube.
          </p>
          <a
            href={`https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}`}
            target="_blank"
            rel="noreferrer"
            className="tv-control inline-flex items-center gap-1.5 rounded-full bg-white px-4 py-2 text-xs font-bold text-black hover:bg-white/90"
          >
            <span>Watch on YouTube</span>
            <ExternalLink className="size-3.5" />
          </a>
        </div>
      </div>
    );
  }

  return (
    <iframe
      ref={iframeRef}
      id={`kaizoku-yt-${widgetId.replace(/[^a-zA-Z0-9_-]/g, '')}`}
      src={src}
      title={title}
      referrerPolicy="strict-origin-when-cross-origin"
      allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
      allowFullScreen={allowFullScreen}
      className={className}
      onLoad={() => {
        try {
          iframeRef.current?.contentWindow?.postMessage(
            JSON.stringify({ event: 'listening', id: widgetId, channel: 'widget' }),
            'https://www.youtube.com'
          );
        } catch {
          // Ignore cross-origin postMessage startup race
        }
      }}
    />
  );
}
