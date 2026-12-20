import React, { useEffect, useMemo, useState } from 'react';
import {
  Image,
  Linking,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { WebView } from 'react-native-webview';

const EMBED_ORIGIN = 'https://kaizoku.stream';

interface YouTubeEmbedViewProps {
  videoId: string;
  title?: string;
  autoplay?: boolean;
  muted?: boolean;
  controls?: boolean;
  loop?: boolean;
  modestBranding?: boolean;
  fallbackMode?: 'poster' | 'card';
  fallbackPosterUrl?: string | null;
  pointerEvents?: 'auto' | 'none';
}

export function YouTubeEmbedView({
  videoId,
  title = 'Trailer',
  autoplay = true,
  muted = false,
  controls = true,
  loop = false,
  modestBranding = false,
  fallbackMode = 'card',
  fallbackPosterUrl = null,
  pointerEvents = 'auto',
}: YouTubeEmbedViewProps) {
  const [embedBlocked, setEmbedBlocked] = useState(false);

  useEffect(() => {
    setEmbedBlocked(false);
  }, [videoId]);

  const html = useMemo(() => {
    const cleanId = encodeURIComponent(videoId.trim());
    const params = new URLSearchParams({
      autoplay: autoplay ? '1' : '0',
      mute: muted ? '1' : '0',
      rel: '0',
      playsinline: '1',
      enablejsapi: '1',
      origin: EMBED_ORIGIN,
      widget_referrer: `${EMBED_ORIGIN}/`,
    });
    if (!controls) params.set('controls', '0');
    if (modestBranding) params.set('modestbranding', '1');
    if (loop) {
      params.set('loop', '1');
      params.set('playlist', videoId.trim());
    }
    const embedSrc = `https://www.youtube.com/embed/${cleanId}?${params.toString()}`;
    return `<!doctype html>
<html>
  <head>
    <meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no" />
    <meta name="referrer" content="strict-origin-when-cross-origin" />
    <style>
      html, body, iframe {
        margin: 0; padding: 0; width: 100%; height: 100%;
        background: #000; border: 0; overflow: hidden;
      }
    </style>
  </head>
  <body>
    <iframe
      id="yt"
      src="${embedSrc}"
      referrerpolicy="strict-origin-when-cross-origin"
      allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; fullscreen; web-share"
      allowfullscreen
    ></iframe>
    <script>
      (function () {
        var f = document.getElementById('yt');
        f.addEventListener('load', function () {
          try {
            f.contentWindow.postMessage(JSON.stringify({ event: 'listening', id: 'kaizoku', channel: 'widget' }), 'https://www.youtube.com');
          } catch (e) {}
        });
        window.addEventListener('message', function (ev) {
          if (ev.origin !== 'https://www.youtube.com' && ev.origin !== 'https://www.youtube-nocookie.com') return;
          var data = ev.data;
          if (typeof data === 'string') {
            try { data = JSON.parse(data); } catch (e) { return; }
          }
          if (data && data.event === 'onError' && window.ReactNativeWebView) {
            window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'yt_error', code: Number(data.info) }));
          }
        });
      })();
    </script>
  </body>
</html>`;
  }, [videoId, autoplay, muted, controls, loop, modestBranding]);

  if (embedBlocked) {
    if (fallbackMode === 'poster' && fallbackPosterUrl) {
      return (
        <Image
          source={{ uri: fallbackPosterUrl }}
          style={StyleSheet.absoluteFillObject}
          resizeMode="cover"
        />
      );
    }
    return (
      <View style={styles.fallbackCard}>
        {fallbackPosterUrl ? (
          <Image
            source={{ uri: fallbackPosterUrl }}
            style={[StyleSheet.absoluteFillObject, { opacity: 0.28 }]}
            resizeMode="cover"
          />
        ) : null}
        <Text numberOfLines={2} style={styles.fallbackTitle}>
          {title}
        </Text>
        <Text style={styles.fallbackMsg}>
          Embedded playback is restricted by the video owner on YouTube.
        </Text>
        <TouchableOpacity
          onPress={() =>
            void Linking.openURL(`https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}`).catch(() => {})
          }
          style={styles.watchBtn}
        >
          <Ionicons name="logo-youtube" size={14} color="#111" />
          <Text style={styles.watchBtnText}>Watch on YouTube</Text>
        </TouchableOpacity>
      </View>
    );
  }

  return (
    <WebView
      key={`${videoId}-${muted ? 'm' : 'u'}`}
      source={{ html, baseUrl: EMBED_ORIGIN }}
      originWhitelist={['*']}
      style={{ flex: 1, backgroundColor: '#000' }}
      allowsFullscreenVideo
      allowsInlineMediaPlayback
      mediaPlaybackRequiresUserAction={false}
      javaScriptEnabled
      domStorageEnabled
      thirdPartyCookiesEnabled
      mixedContentMode="compatibility"
      pointerEvents={pointerEvents}
      onMessage={(event) => {
        try {
          const msg = JSON.parse(event.nativeEvent.data);
          if (msg?.type === 'yt_error' && [100, 101, 150, 152, 153].includes(Number(msg.code))) {
            setEmbedBlocked(true);
          }
        } catch {
          // Ignore non-JSON messages
        }
      }}
    />
  );
}

const styles = StyleSheet.create({
  fallbackCard: {
    flex: 1,
    backgroundColor: '#09090c',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 20,
    gap: 10,
  },
  fallbackTitle: {
    color: '#ffffff',
    fontSize: 14,
    fontWeight: '800',
    textAlign: 'center',
  },
  fallbackMsg: {
    color: 'rgba(255,255,255,0.72)',
    fontSize: 12,
    textAlign: 'center',
  },
  watchBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#ffffff',
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 999,
    marginTop: 4,
  },
  watchBtnText: {
    color: '#111111',
    fontSize: 12,
    fontWeight: '800',
  },
});
