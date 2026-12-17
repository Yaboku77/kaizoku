import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  BackHandler,
  Platform,
  Pressable,
  StatusBar,
  StyleSheet,
  Switch,
  Text,
  useWindowDimensions,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import Animated, {
  Easing,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAuth } from '../context/AuthContext';
import { usekaizokuBridge } from '../context/kaizokuBridgeContext';
import type { ThemeMode, TitleLanguage } from '../types/anime';

type DetailSection = 'appearance' | 'browsing' | 'watching';

const STREAM_MENU_COLORS = {
  backdropBg: 'rgba(0, 0, 0, 0.36)',
  cardBg: 'rgba(12, 12, 16, 0.90)',
  cardBorder: 'rgba(255, 255, 255, 0.18)',
  text: '#f5f5f7',
  mutedText: 'rgba(255, 255, 255, 0.68)',
  divider: 'rgba(255, 255, 255, 0.12)',
  chipBg: 'rgba(255, 255, 255, 0.12)',
  chipActiveBg: '#f5f5f5',
  chipActiveText: '#080808',
  btnBg: 'rgba(255, 255, 255, 0.14)',
  dangerText: '#f87171',
  switchTrackOff: 'rgba(255, 255, 255, 0.22)',
  accent: '#4ade80',
} as const;

const MENU_SPRING = {
  damping: 12,
  stiffness: 320,
  mass: 0.72,
} as const;

const MORPH_SPRING = {
  damping: 13,
  stiffness: 300,
  mass: 0.74,
} as const;

function BouncyPressable({
  children,
  onPress,
  style,
}: {
  children: React.ReactNode;
  onPress: () => void;
  style?: StyleProp<ViewStyle>;
}) {
  const scale = useSharedValue(1);
  const animStyle = useAnimatedStyle(() => ({
    transform: [{ scale: scale.value }],
  }));

  return (
    <Pressable
      onPress={onPress}
      onPressIn={() => {
        scale.value = withSpring(0.94, { damping: 14, stiffness: 460, mass: 0.6 });
      }}
      onPressOut={() => {
        scale.value = withSpring(1, { damping: 9, stiffness: 360, mass: 0.6 });
      }}
    >
      <Animated.View style={[style, animStyle]}>{children}</Animated.View>
    </Pressable>
  );
}

function ToggleRow({
  label,
  value,
  onValueChange,
}: {
  label: string;
  value: boolean;
  onValueChange: (next: boolean) => void;
}) {
  return (
    <View style={styles.switchRow}>
      <Text style={styles.switchLabel}>{label}</Text>
      <Switch
        value={value}
        onValueChange={onValueChange}
        thumbColor="#ffffff"
        trackColor={{
          false: STREAM_MENU_COLORS.switchTrackOff,
          true: STREAM_MENU_COLORS.accent,
        }}
      />
    </View>
  );
}

function OptionChips<T extends string>({
  label,
  options,
  value,
  onSelect,
}: {
  label: string;
  options: readonly T[];
  value: T;
  onSelect: (next: T) => void;
}) {
  return (
    <View>
      <Text style={styles.subLabel}>{label}</Text>
      <View style={styles.chipRow}>
        {options.map((opt) => {
          const active = value === opt;
          return (
            <View key={opt} style={styles.chipSlot}>
              <BouncyPressable
                onPress={() => onSelect(opt)}
                style={[
                  styles.chip,
                  {
                    backgroundColor: active
                      ? STREAM_MENU_COLORS.chipActiveBg
                      : STREAM_MENU_COLORS.chipBg,
                  },
                ]}
              >
                <Text
                  style={[
                    styles.chipText,
                    {
                      color: active
                        ? STREAM_MENU_COLORS.chipActiveText
                        : STREAM_MENU_COLORS.mutedText,
                    },
                  ]}
                >
                  {opt}
                </Text>
              </BouncyPressable>
            </View>
          );
        })}
      </View>
    </View>
  );
}

/**
 * Single lightweight smoked-glass Profile Menu matching the Watch/Streaming overlay
 * across every screen with Reanimated spring physics and zero BlurView frame-drop lag.
 */
export function UnifiedProfileMenu() {
  const insets = useSafeAreaInsets();
  const { width: winWidth } = useWindowDimensions();
  const { user, loading: authLoading } = useAuth() as {
    user: {
      uid?: string;
      email?: string | null;
      displayName?: string | null;
      photoURL?: string | null;
    } | null;
    loading: boolean;
  };
  const {
    accountMenuOpen,
    accountMenuView,
    setAccountMenuView,
    closeAccountMenu,
    settings,
    updateNativeSettings,
    anilistUser,
    emitToWeb,
    signOutAll,
  } = usekaizokuBridge();

  const [detailSection, setDetailSection] = useState<DetailSection>('appearance');
  const [rendered, setRendered] = useState(accountMenuOpen);
  const closeSeqRef = useRef(0);

  const backdropAlpha = useSharedValue(0);
  const cardAlpha = useSharedValue(0);
  const cardScale = useSharedValue(0.72);
  const cardTranslateX = useSharedValue(14);
  const cardTranslateY = useSharedValue(-14);
  const cardWidth = useSharedValue(228);
  const contentBounce = useSharedValue(1);
  const contentOffsetY = useSharedValue(0);

  const expandedWidth = Math.min(winWidth - 28, 344);
  const targetWidth = accountMenuView === 'menu' ? 228 : expandedWidth;

  const handleCloseDone = useCallback((seq: number) => {
    if (seq === closeSeqRef.current) {
      setRendered(false);
    }
  }, []);

  useEffect(() => {
    if (accountMenuOpen) {
      closeSeqRef.current += 1;
      setRendered(true);
      cardWidth.value = targetWidth;
      backdropAlpha.value = withTiming(1, { duration: 160, easing: Easing.out(Easing.quad) });
      cardAlpha.value = withTiming(1, { duration: 130, easing: Easing.out(Easing.quad) });
      cardScale.value = 0.72;
      cardTranslateX.value = 14;
      cardTranslateY.value = -14;
      cardScale.value = withSpring(1, MENU_SPRING);
      cardTranslateX.value = withSpring(0, MENU_SPRING);
      cardTranslateY.value = withSpring(0, MENU_SPRING);
      return;
    }

    if (!rendered) return;
    const seq = ++closeSeqRef.current;
    backdropAlpha.value = withTiming(0, { duration: 120 });
    cardScale.value = withTiming(0.86, { duration: 120, easing: Easing.in(Easing.quad) });
    cardTranslateY.value = withTiming(-8, { duration: 120 });
    cardAlpha.value = withTiming(
      0,
      { duration: 120, easing: Easing.in(Easing.quad) },
      (finished) => {
        if (finished) {
          runOnJS(handleCloseDone)(seq);
        }
      }
    );
  }, [accountMenuOpen, rendered, handleCloseDone]);

  useEffect(() => {
    if (!rendered) return;
    cardWidth.value = withSpring(targetWidth, MORPH_SPRING);
    contentBounce.value = 0.94;
    contentOffsetY.value = 6;
    contentBounce.value = withSpring(1, { damping: 11, stiffness: 360, mass: 0.65 });
    contentOffsetY.value = withSpring(0, { damping: 12, stiffness: 340, mass: 0.65 });
  }, [accountMenuView, targetWidth, rendered]);

  useEffect(() => {
    if (!accountMenuOpen) {
      setDetailSection('appearance');
      return;
    }
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (accountMenuView === 'detail') {
        setAccountMenuView('settings');
        return true;
      }
      if (accountMenuView === 'settings') {
        setAccountMenuView('menu');
        return true;
      }
      closeAccountMenu();
      return true;
    });
    return () => sub.remove();
  }, [accountMenuOpen, accountMenuView, setAccountMenuView, closeAccountMenu]);

  const backdropAnimStyle = useAnimatedStyle(() => ({
    opacity: backdropAlpha.value,
  }));

  const cardAnimStyle = useAnimatedStyle(() => ({
    opacity: cardAlpha.value,
    width: cardWidth.value,
    transform: [
      { translateX: cardTranslateX.value },
      { translateY: cardTranslateY.value },
      { scale: cardScale.value },
    ] as ViewStyle['transform'],
  }));

  const contentAnimStyle = useAnimatedStyle(() => ({
    transform: [
      { translateY: contentOffsetY.value },
      { scale: contentBounce.value },
    ] as ViewStyle['transform'],
  }));

  if (!rendered) return null;

  const safeTop = Math.max(
    insets.top || 0,
    Platform.OS === 'android' ? StatusBar.currentHeight || 0 : 0
  );
  const rightGutter = Math.max(12, Math.min(64, Math.round(winWidth * 0.035)));

  const isSignedIn = Boolean(user || anilistUser);
  const accountLabel =
    user?.displayName || anilistUser?.name || user?.email?.split('@')[0] || 'Kaizoku';

  return (
    <View style={[StyleSheet.absoluteFillObject, { zIndex: 500 }]} pointerEvents="box-none">
      <Pressable
        style={StyleSheet.absoluteFillObject}
        onPress={closeAccountMenu}
        disabled={!accountMenuOpen}
      >
        <Animated.View
          style={[
            StyleSheet.absoluteFillObject,
            { backgroundColor: STREAM_MENU_COLORS.backdropBg },
            backdropAnimStyle,
          ]}
        />
      </Pressable>

      <Animated.View
        pointerEvents={accountMenuOpen ? 'auto' : 'none'}
        style={[
          styles.card,
          {
            top: Math.round(safeTop + 58),
            right: rightGutter,
            backgroundColor: STREAM_MENU_COLORS.cardBg,
            borderColor: STREAM_MENU_COLORS.cardBorder,
          },
          cardAnimStyle,
        ]}
      >
        <Animated.View style={contentAnimStyle}>
          {accountMenuView === 'menu' && (
            <View style={styles.menuBody}>
              <BouncyPressable
                style={styles.row}
                onPress={() => {
                  closeAccountMenu();
                  emitToWeb('HEADER_OPEN_ROUTE', '/profile');
                }}
              >
                <Ionicons name="person-outline" size={17} color={STREAM_MENU_COLORS.text} />
                <Text style={styles.rowText}>Profile</Text>
              </BouncyPressable>

              <BouncyPressable
                style={styles.row}
                onPress={() => {
                  closeAccountMenu();
                  emitToWeb('HEADER_OPEN_ROUTE', '/history');
                }}
              >
                <Ionicons name="time-outline" size={17} color={STREAM_MENU_COLORS.text} />
                <Text style={styles.rowText}>History</Text>
              </BouncyPressable>

              <BouncyPressable
                style={[styles.row, styles.rowBetween]}
                onPress={() => setAccountMenuView('settings')}
              >
                <View style={styles.rowLeft}>
                  <Ionicons name="settings-outline" size={17} color={STREAM_MENU_COLORS.text} />
                  <Text style={styles.rowText}>Settings</Text>
                </View>
                <Ionicons name="chevron-forward" size={15} color={STREAM_MENU_COLORS.mutedText} />
              </BouncyPressable>

              <View style={styles.divider} />

              {isSignedIn ? (
                <BouncyPressable
                  style={styles.row}
                  onPress={() => {
                    closeAccountMenu();
                    void signOutAll();
                  }}
                >
                  <Ionicons name="log-out-outline" size={17} color={STREAM_MENU_COLORS.dangerText} />
                  <Text
                    numberOfLines={1}
                    style={[styles.rowText, { color: STREAM_MENU_COLORS.dangerText, flex: 1 }]}
                  >
                    Sign out ({accountLabel})
                  </Text>
                </BouncyPressable>
              ) : authLoading ? (
                <View style={styles.row}>
                  <Ionicons name="person-outline" size={17} color={STREAM_MENU_COLORS.mutedText} />
                  <Text style={[styles.rowText, { color: STREAM_MENU_COLORS.mutedText }]}>
                    Checking account…
                  </Text>
                </View>
              ) : (
                <BouncyPressable
                  style={styles.row}
                  onPress={() => {
                    closeAccountMenu();
                    emitToWeb('HEADER_OPEN_AUTH', 'signin');
                  }}
                >
                  <Ionicons name="log-in-outline" size={17} color={STREAM_MENU_COLORS.text} />
                  <Text style={styles.rowText}>Sign in</Text>
                </BouncyPressable>
              )}
            </View>
          )}

          {accountMenuView === 'settings' && (
            <View style={styles.settingsBody}>
              <View style={styles.headerRow}>
                <BouncyPressable
                  onPress={() => setAccountMenuView('menu')}
                  style={styles.backBtn}
                >
                  <Ionicons name="arrow-back" size={15} color={STREAM_MENU_COLORS.mutedText} />
                  <Text style={styles.backText}>Back</Text>
                </BouncyPressable>
                <Text style={styles.versionText}>v1.5.1</Text>
              </View>

              {(
                [
                  ['appearance', 'Appearance & Glass'],
                  ['browsing', 'Browsing & Spoilers'],
                  ['watching', 'Playback & Audio'],
                ] as const
              ).map(([id, label]) => (
                <BouncyPressable
                  key={id}
                  style={[styles.row, styles.rowBetween]}
                  onPress={() => {
                    setDetailSection(id);
                    setAccountMenuView('detail');
                  }}
                >
                  <Text style={styles.rowText}>{label}</Text>
                  <Ionicons name="chevron-forward" size={15} color={STREAM_MENU_COLORS.mutedText} />
                </BouncyPressable>
              ))}

              <BouncyPressable
                onPress={() => {
                  closeAccountMenu();
                  emitToWeb('HEADER_OPEN_SETTINGS', 'appearance');
                }}
                style={styles.fullSettingsBtn}
              >
                <Text style={styles.fullSettingsText}>Open full settings modal</Text>
              </BouncyPressable>
            </View>
          )}

          {accountMenuView === 'detail' && (
            <View style={styles.detailBody}>
              <View style={styles.headerRow}>
                <BouncyPressable
                  onPress={() => setAccountMenuView('settings')}
                  style={styles.backBtn}
                >
                  <Ionicons name="arrow-back" size={15} color={STREAM_MENU_COLORS.mutedText} />
                  <Text style={styles.backText}>Settings</Text>
                </BouncyPressable>
                <Text style={styles.detailTitle}>{detailSection}</Text>
              </View>

              {detailSection === 'appearance' && (
                <View style={styles.sectionStack}>
                  <OptionChips<ThemeMode>
                    label="Mode"
                    options={['black', 'dark', 'light', 'system']}
                    value={settings.theme}
                    onSelect={(m) => updateNativeSettings({ theme: m })}
                  />
                  <ToggleRow
                    label="Full Glass"
                    value={settings.fullGlass}
                    onValueChange={(v) => updateNativeSettings({ fullGlass: v })}
                  />
                  <ToggleRow
                    label="Artwork backdrop"
                    value={settings.artworkBackdrop}
                    onValueChange={(v) => updateNativeSettings({ artworkBackdrop: v })}
                  />
                </View>
              )}

              {detailSection === 'browsing' && (
                <View style={styles.sectionStack}>
                  <OptionChips<TitleLanguage>
                    label="Title language"
                    options={['english', 'romaji', 'native']}
                    value={settings.titleLanguage}
                    onSelect={(lang) => updateNativeSettings({ titleLanguage: lang })}
                  />
                  <ToggleRow
                    label="Spoiler protection"
                    value={settings.spoilerProtection}
                    onValueChange={(v) => updateNativeSettings({ spoilerProtection: v })}
                  />
                </View>
              )}

              {detailSection === 'watching' && (
                <View style={styles.sectionStackCompact}>
                  <ToggleRow
                    label="Pin player on mobile"
                    value={settings.pinPlayerOnMobile}
                    onValueChange={(v) => updateNativeSettings({ pinPlayerOnMobile: v })}
                  />
                  <ToggleRow
                    label="Auto-skip intro / outro"
                    value={settings.autoSkipIntroOutro}
                    onValueChange={(v) => updateNativeSettings({ autoSkipIntroOutro: v })}
                  />
                </View>
              )}
            </View>
          )}
        </Animated.View>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    position: 'absolute',
    borderRadius: 20,
    overflow: 'hidden',
    borderWidth: 1,
    elevation: 16,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.45,
    shadowRadius: 20,
  },
  menuBody: {
    padding: 8,
    gap: 2,
  },
  settingsBody: {
    padding: 12,
    gap: 6,
  },
  detailBody: {
    padding: 13,
    gap: 10,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  rowBetween: {
    justifyContent: 'space-between',
  },
  rowLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  rowText: {
    color: STREAM_MENU_COLORS.text,
    fontSize: 13.5,
    fontWeight: '600',
  },
  divider: {
    height: 1,
    backgroundColor: STREAM_MENU_COLORS.divider,
    marginVertical: 4,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingBottom: 6,
    borderBottomWidth: 1,
    borderBottomColor: STREAM_MENU_COLORS.divider,
  },
  backBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingVertical: 2,
    paddingRight: 6,
  },
  backText: {
    color: STREAM_MENU_COLORS.mutedText,
    fontSize: 12,
    fontWeight: '600',
  },
  versionText: {
    color: STREAM_MENU_COLORS.mutedText,
    fontSize: 11,
    fontWeight: '600',
  },
  detailTitle: {
    color: '#ffffff',
    fontSize: 12,
    fontWeight: '700',
    textTransform: 'capitalize',
  },
  fullSettingsBtn: {
    marginTop: 4,
    borderRadius: 12,
    paddingVertical: 9,
    backgroundColor: STREAM_MENU_COLORS.btnBg,
    alignItems: 'center',
  },
  fullSettingsText: {
    color: '#ffffff',
    fontSize: 12,
    fontWeight: '700',
  },
  sectionStack: {
    gap: 10,
  },
  sectionStackCompact: {
    gap: 8,
  },
  subLabel: {
    color: STREAM_MENU_COLORS.mutedText,
    fontSize: 11.5,
    fontWeight: '600',
    marginBottom: 6,
  },
  chipRow: {
    flexDirection: 'row',
    gap: 5,
  },
  chipSlot: {
    flex: 1,
  },
  chip: {
    paddingVertical: 6,
    borderRadius: 8,
    alignItems: 'center',
  },
  chipText: {
    fontSize: 11.5,
    fontWeight: '700',
    textTransform: 'capitalize',
  },
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  switchLabel: {
    color: STREAM_MENU_COLORS.text,
    fontSize: 12,
    fontWeight: '600',
  },
});
