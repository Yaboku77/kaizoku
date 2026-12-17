import React from 'react';
import {
  Image,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { BlurView } from 'expo-blur';
import { useApp } from '../context/AppContext';
import { kaizoku_RADII } from '../theme/kaizokuTheme';

export function KaizokuPanel({
  children,
  style,
  glass = false,
  intensity = 34,
  radius = kaizoku_RADII.panel,
}: {
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  glass?: boolean;
  intensity?: number;
  radius?: number;
}) {
  const { palette, settings } = useApp();
  const useGlass = glass || settings.fullGlass;

  return (
    <View
      style={[
        {
          borderRadius: radius,
          borderWidth: 1,
          borderColor: useGlass ? palette.glassStroke : palette.border,
          backgroundColor: useGlass
            ? settings.fullGlass
              ? palette.panelFullGlassFill
              : palette.glassFill
            : palette.panelFill,
          overflow: 'hidden',
        },
        style,
      ]}
    >
      {useGlass && (
        <BlurView
          tint={palette.blurTint}
          intensity={intensity}
          experimentalBlurMethod="dimezisBlurView"
          style={StyleSheet.absoluteFillObject}
          pointerEvents="none"
        />
      )}
      {children}
    </View>
  );
}

export function KaizokuGlassSurface({
  children,
  style,
  intensity = 42,
  radius = kaizoku_RADII.pill,
  fillOverride,
}: {
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  intensity?: number;
  radius?: number;
  fillOverride?: string;
}) {
  const { palette } = useApp();
  return (
    <View
      style={[
        {
          borderRadius: radius,
          borderWidth: 1,
          borderColor: palette.glassStroke,
          backgroundColor: fillOverride || palette.glassFill,
          overflow: 'hidden',
        },
        style,
      ]}
    >
      <BlurView
        tint={palette.blurTint}
        intensity={intensity}
        experimentalBlurMethod="dimezisBlurView"
        style={StyleSheet.absoluteFillObject}
        pointerEvents="none"
      />
      {children}
    </View>
  );
}

export function KaizokuBrandLogo({ compact = false }: { compact?: boolean }) {
  const { palette } = useApp();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
      <Image
        source={require('../../kaizoku.png')}
        style={{
          width: compact ? 22 : 26,
          height: compact ? 22 : 26,
          borderRadius: 7,
        }}
        resizeMode="cover"
      />
      <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 3 }}>
        <Text
          style={{
            color: palette.foreground,
            fontSize: compact ? 16 : 18,
            fontWeight: '900',
            letterSpacing: -0.9,
          }}
        >
          KAIZOKU
        </Text>
        <Text
          style={{
            color: palette.mutedForeground,
            fontSize: 9,
            fontWeight: '800',
            letterSpacing: 0.6,
          }}
        >
          TV
        </Text>
      </View>
    </View>
  );
}

export const kaizokuPanel = KaizokuPanel;
export const kaizokuGlassSurface = KaizokuGlassSurface;
