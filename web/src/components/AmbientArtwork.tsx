import React, { useEffect, useRef, useState } from 'react';
import { useApp, type AmbientSelection } from '../context/AppContext';

interface ArtworkLayer extends AmbientSelection {
  id: number;
}

/**
 * Exact React port of kaizoku.cx's `.ambient-artwork` (0.BvLtIE7g.js + .svelte-1gxvqcm):
 * - Crossfades blurred artwork + `--ambient-artwork-color` 30% oklab mix over 420ms
 * - Updates background hue dynamically whenever featured slide or viewed anime changes
 * - Avoids `crossOrigin="anonymous"` so AniList CDN images never fail CORS
 */
export function AmbientArtwork() {
  const { ambientArtwork, settings } = useApp();
  const [layers, setLayers] = useState<ArtworkLayer[]>([]);
  const [activeId, setActiveId] = useState<number | null>(null);
  const counterRef = useRef(0);

  useEffect(() => {
    if (!settings.artworkBackdrop || !ambientArtwork?.src) {
      setActiveId(null);
      const t = window.setTimeout(() => setLayers([]), 460);
      return () => window.clearTimeout(t);
    }

    const nextId = ++counterRef.current;
    setLayers((prev) => {
      const latest = prev[prev.length - 1];
      if (
        latest &&
        latest.src === ambientArtwork.src &&
        latest.color === ambientArtwork.color
      ) {
        return prev;
      }
      return [...prev.slice(-1), { ...ambientArtwork, id: nextId }];
    });

    const timer = window.setTimeout(() => {
      setLayers((prev) => (prev.length > 1 ? prev.slice(-1) : prev));
    }, 520);

    return () => window.clearTimeout(timer);
  }, [ambientArtwork, settings.artworkBackdrop]);

  if (!settings.artworkBackdrop && layers.length === 0) {
    return null;
  }

  return (
    <div
      className="ambient-artwork"
      aria-hidden="true"
      data-darkening={settings.backdropDarkening}
    >
      {layers.map((layer, index) => {
        const isLatest = index === layers.length - 1;
        const isVisible = layer.id === activeId || (layers.length === 1 && isLatest);
        return (
          <AmbientLayer
            key={layer.id}
            layer={layer}
            visible={isVisible}
            onReady={() => setActiveId(layer.id)}
          />
        );
      })}
    </div>
  );
}

function AmbientLayer({
  layer,
  visible,
  onReady,
}: {
  layer: ArtworkLayer;
  visible: boolean;
  onReady: () => void;
}) {
  const [decoded, setDecoded] = useState(false);

  const handleLoad = async (e: React.SyntheticEvent<HTMLImageElement>) => {
    const img = e.currentTarget;
    try {
      await img.decode();
    } catch {
      // Ignore decode interruption
    }
    setDecoded(true);
    onReady();
  };

  return (
    <div
      className={`artwork-layer ${layer.home ? 'home' : ''} ${visible && decoded ? 'visible' : ''
        }`}
      data-artwork-visible={visible && decoded ? '' : undefined}
      style={
        layer.color
          ? ({ '--ambient-artwork-color': layer.color } as React.CSSProperties)
          : undefined
      }
    >
      <img
        src={layer.src}
        alt=""
        draggable={false}
        decoding="async"
        onLoad={handleLoad}
        onError={() => {
          setDecoded(true);
          onReady();
        }}
      />
    </div>
  );
}
