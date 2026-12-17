import React, { useEffect, useRef } from 'react';
import { Animated, Dimensions, Easing, StyleSheet, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { useApp } from '../context/AppContext';
import { kaizoku_RADII } from '../theme/kaizokuTheme';

const { width: SCREEN_W } = Dimensions.get('window');
const AnimatedGradient = Animated.createAnimatedComponent(LinearGradient);

export function SkeletonBox({ style }: { style?: any }) {
  const { palette } = useApp();
  const anim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    const loop = Animated.loop(
      Animated.timing(anim, {
        toValue: 1,
        duration: 1500,
        easing: Easing.inOut(Easing.ease),
        useNativeDriver: true,
      })
    );
    loop.start();
    return () => loop.stop();
  }, [anim]);

  const translateX = anim.interpolate({
    inputRange: [0, 1],
    outputRange: [-SCREEN_W, SCREEN_W],
  });

  const highlight = palette.isDark
    ? 'rgba(255,255,255,0.06)'
    : 'rgba(0,0,0,0.05)';

  return (
    <View
      style={[
        {
          backgroundColor: palette.muted,
          overflow: 'hidden',
        },
        style,
      ]}
    >
      <AnimatedGradient
        colors={['transparent', highlight, 'transparent']}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 0 }}
        style={[StyleSheet.absoluteFillObject, { transform: [{ translateX }] }]}
      />
    </View>
  );
}

export function SectionSkeleton({
  count = 6,
  mode = 'grid',
}: {
  count?: number;
  mode?: 'grid' | 'rail';
}) {
  if (mode === 'rail') {
    return (
      <View style={{ flexDirection: 'row', gap: 12, overflow: 'hidden' }}>
        {Array.from({ length: count }).map((_, idx) => (
          <View key={idx} style={{ width: 128, gap: 8 }}>
            <SkeletonBox
              style={{
                width: '100%',
                aspectRatio: 2 / 3,
                borderRadius: kaizoku_RADII.control,
              }}
            />
            <View style={{ flexDirection: 'row', gap: 6 }}>
              <SkeletonBox style={{ height: 16, width: 42, borderRadius: 999 }} />
              <SkeletonBox style={{ height: 16, width: 48, borderRadius: 999 }} />
            </View>
            <SkeletonBox style={{ height: 14, width: '82%', borderRadius: 6 }} />
          </View>
        ))}
      </View>
    );
  }

  return (
    <View style={styles.grid}>
      {Array.from({ length: count }).map((_, idx) => (
        <View key={idx} style={styles.gridItem}>
          <SkeletonBox
            style={{
              width: '100%',
              aspectRatio: 2 / 3,
              borderRadius: kaizoku_RADII.control,
            }}
          />
          <View style={{ flexDirection: 'row', gap: 5 }}>
            <SkeletonBox style={{ height: 15, width: 38, borderRadius: 999 }} />
            <SkeletonBox style={{ height: 15, width: 42, borderRadius: 999 }} />
          </View>
          <SkeletonBox style={{ height: 13, width: '85%', borderRadius: 6 }} />
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 12,
  },
  gridItem: {
    width: '31%',
    gap: 7,
  },
});
