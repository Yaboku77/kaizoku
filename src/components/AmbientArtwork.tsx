import React, { useEffect, useRef } from 'react';
import { Animated, Image, Platform, StyleSheet, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { useApp } from '../context/AppContext';

function hexWithAlpha(hex: string | null | undefined, alphaHex: string): string | null {
  if (!hex || !hex.startsWith('#')) return null;
  const clean = hex.slice(1);
  if (clean.length === 6) return `#${clean}${alphaHex}`;
  if (clean.length === 3) {
    const exp = clean
      .split('')
      .map((c) => c + c)
      .join('');
    return `#${exp}${alphaHex}`;
  }
  return null;
}

export function AmbientArtwork() {
  const { ambientArtwork, settings, palette } = useApp();
  const opacityAnim = useRef(new Animated.Value(0)).current;

  const isVisible = Boolean(settings.artworkBackdrop && ambientArtwork?.src);

  useEffect(() => {
    Animated.timing(opacityAnim, {
      toValue: isVisible ? 1 : 0,
      duration: 420,
      useNativeDriver: true,
    }).start();
  }, [isVisible, ambientArtwork?.src, opacityAnim]);

  if (!settings.artworkBackdrop || !ambientArtwork?.src) {
    return null;
  }

  let imgOpacity = palette.isDark ? 0.55 : 0.34;
  if (settings.backdropDarkening === 'medium') {
    imgOpacity = palette.isDark ? 0.36 : 0.22;
  } else if (settings.backdropDarkening === 'heavy') {
    imgOpacity = palette.isDark ? 0.2 : 0.12;
  }

  const colorTint =
    hexWithAlpha(ambientArtwork.color, palette.isDark ? '38' : '26') ||
    'transparent';

  return (
    <Animated.View
      pointerEvents="none"
      style={[
        StyleSheet.absoluteFillObject,
        { zIndex: 0, opacity: opacityAnim, overflow: 'hidden' },
      ]}
    >
      <Image
        source={{ uri: ambientArtwork.src }}
        blurRadius={Platform.OS === 'android' ? 42 : 70}
        resizeMode="cover"
        style={[
          StyleSheet.absoluteFillObject,
          {
            opacity: imgOpacity,
            transform: [{ scale: 1.2 }],
          },
        ]}
      />
      <LinearGradient
        colors={[colorTint, palette.background]}
        locations={[0.05, 0.85]}
        style={StyleSheet.absoluteFillObject}
      />
    </Animated.View>
  );
}
