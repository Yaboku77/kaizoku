import React, { useEffect, useState } from 'react';
import {
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  type LayoutChangeEvent,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withSpring,
} from 'react-native-reanimated';
import { BlurView } from 'expo-blur';
import { useApp } from '../../context/AppContext';

export interface SlidingPillOption<T extends string = string> {
  key: T;
  label: string;
  renderIcon?: (active: boolean, color: string) => React.ReactNode;
}

interface BoxRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

const SPRING_CONFIG = {
  damping: 20,
  stiffness: 260,
  mass: 0.72,
};

export function SlidingPill<T extends string = string>({
  options,
  value,
  onChange,
  scrollable = false,
  compact = false,
  fullWidth = false,
  pillFill,
  pillTextColor,
  style,
}: {
  options: Array<SlidingPillOption<T>>;
  value: T;
  onChange: (key: T) => void;
  scrollable?: boolean;
  compact?: boolean;
  fullWidth?: boolean;
  pillFill?: string;
  pillTextColor?: string;
  style?: StyleProp<ViewStyle>;
}) {
  const { palette } = useApp();
  const [layouts, setLayouts] = useState<Record<string, BoxRect>>({});

  const pillX = useSharedValue(0);
  const pillY = useSharedValue(0);
  const pillW = useSharedValue(0);
  const pillH = useSharedValue(0);
  const hasReady = useSharedValue(0);

  const activeFill = pillFill || palette.primary;
  const activeText = pillTextColor || palette.primaryForeground;

  const activeLayout = layouts[value];
  useEffect(() => {
    if (!activeLayout) return;
    if (hasReady.value === 0) {
      pillX.value = activeLayout.x;
      pillY.value = activeLayout.y;
      pillW.value = activeLayout.width;
      pillH.value = activeLayout.height;
      hasReady.value = 1;
    } else {
      pillX.value = withSpring(activeLayout.x, SPRING_CONFIG);
      pillY.value = withSpring(activeLayout.y, SPRING_CONFIG);
      pillW.value = withSpring(activeLayout.width, SPRING_CONFIG);
      pillH.value = withSpring(activeLayout.height, SPRING_CONFIG);
    }
  }, [activeLayout, hasReady, pillH, pillW, pillX, pillY]);

  const indicatorStyle = useAnimatedStyle(() => ({
    opacity: hasReady.value,
    transform: [{ translateX: pillX.value }, { translateY: pillY.value }] as any,
    width: pillW.value,
    height: pillH.value,
  }));

  const handleOptionLayout = (key: string) => (e: LayoutChangeEvent) => {
    const { x, y, width, height } = e.nativeEvent.layout;
    setLayouts((prev) => {
      const existing = prev[key];
      if (
        existing &&
        Math.abs(existing.x - x) < 0.5 &&
        Math.abs(existing.y - y) < 0.5 &&
        Math.abs(existing.width - width) < 0.5 &&
        Math.abs(existing.height - height) < 0.5
      ) {
        return prev;
      }
      return { ...prev, [key]: { x, y, width, height } };
    });
  };

  const inner = (
    <View
      style={[
        styles.track,
        fullWidth && { width: '100%' },
        {
          borderColor: palette.glassStroke,
          backgroundColor: palette.glassFill,
        },
        style,
      ]}
    >
      <BlurView
        tint={palette.blurTint}
        intensity={24}
        style={StyleSheet.absoluteFillObject}
        pointerEvents="none"
      />
      <Animated.View
        pointerEvents="none"
        style={[
          styles.pill,
          { backgroundColor: activeFill },
          indicatorStyle,
        ]}
      />
      {options.map((opt) => {
        const selected = opt.key === value;
        const textColor = selected ? activeText : palette.mutedForeground;
        return (
          <TouchableOpacity
            key={opt.key}
            activeOpacity={0.8}
            onLayout={handleOptionLayout(opt.key)}
            onPress={() => onChange(opt.key)}
            style={[
              styles.option,
              compact ? styles.optionCompact : styles.optionRegular,
              fullWidth && { flex: 1 },
            ]}
          >
            {opt.renderIcon ? opt.renderIcon(selected, textColor) : null}
            <Text
              numberOfLines={1}
              style={[
                styles.label,
                compact && styles.labelCompact,
                { color: textColor },
              ]}
            >
              {opt.label}
            </Text>
          </TouchableOpacity>
        );
      })}
    </View>
  );

  if (scrollable) {
    return (
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={{ paddingVertical: 2 }}
      >
        {inner}
      </ScrollView>
    );
  }

  return inner;
}

const styles = StyleSheet.create({
  track: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 999,
    borderWidth: 1,
    padding: 4,
    gap: 3,
    position: 'relative',
    overflow: 'hidden',
    alignSelf: 'flex-start',
  },
  pill: {
    position: 'absolute',
    left: 0,
    top: 0,
    borderRadius: 999,
  },
  option: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    borderRadius: 999,
    zIndex: 2,
  },
  optionRegular: {
    minHeight: 36,
    paddingHorizontal: 14,
  },
  optionCompact: {
    minHeight: 32,
    paddingHorizontal: 12,
  },
  label: {
    fontSize: 13,
    fontWeight: '600',
  },
  labelCompact: {
    fontSize: 12,
  },
});
