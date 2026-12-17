import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import {
  Animated,
  Dimensions,
  Image,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { BlurView } from 'expo-blur';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import {
  formatMediaFormat,
  getDisplayTitle,
  quickSearchAnime,
} from '../api/anilist';
import { useApp } from '../context/AppContext';
import { useAuth } from '../context/AuthContext';
import { navigationRef } from '../navigation/RootNavigation';
import { getStatusDotHex, kaizoku_RADII } from '../theme/kaizokuTheme';
import type { AniListAnime, ThemeMode, TitleLanguage } from '../types/anime';
import { KaizokuBrandLogo } from './kaizokuGlass';
import { SkeletonBox } from './SectionSkeleton';

const { width: SCREEN_W } = Dimensions.get('window');

interface ChromeContextValue {
  currentRoute: string;
  setCurrentRoute: (name: string) => void;
  mobileCompactBar: boolean;
  onScrollY: (y: number) => void;
  expandMobileBar: () => void;
}

const ChromeContext = createContext<ChromeContextValue>({
  currentRoute: 'Home',
  setCurrentRoute: () => { },
  mobileCompactBar: false,
  onScrollY: () => { },
  expandMobileBar: () => { },
});

export function ChromeProvider({ children }: { children: React.ReactNode }) {
  const [currentRoute, setCurrentRoute] = useState('Home');
  const [mobileCompactBar, setMobileCompactBar] = useState(false);
  const lastYRef = useRef(0);

  const onScrollY = useCallback((y: number) => {
    const prev = lastYRef.current;
    if (y > 90 && y > prev + 10) {
      setMobileCompactBar(true);
    } else if (y < prev - 10 || y < 48) {
      setMobileCompactBar(false);
    }
    lastYRef.current = y;
  }, []);

  const expandMobileBar = useCallback(() => setMobileCompactBar(false), []);

  return (
    <ChromeContext.Provider
      value={{
        currentRoute,
        setCurrentRoute,
        mobileCompactBar,
        onScrollY,
        expandMobileBar,
      }}
    >
      {children}
    </ChromeContext.Provider>
  );
}

export function useChrome() {
  return useContext(ChromeContext);
}

export function navigateToScreen(name: string, params?: any) {
  if (navigationRef.isReady()) {
    (navigationRef as any).navigate(name, params);
  }
}

export function SiteHeader({
  showBack = false,
  onBack,
}: {
  showBack?: boolean;
  onBack?: () => void;
}) {
  const insets = useSafeAreaInsets();
  const {
    settings,
    palette,
    updateSettings,
    anilistUser,
    openSettings,
    openAuth,
    setMobileSearchOpen,
  } = useApp();
  const { user, signOut } = useAuth() as {
    user: { uid?: string; displayName?: string; email?: string; photoURL?: string } | null;
    signOut: () => Promise<void>;
  };

  const [accountOpen, setAccountOpen] = useState(false);
  const [accountView, setAccountView] = useState<'menu' | 'settings' | 'detail'>('menu');
  const [detailSection, setDetailSection] = useState<'appearance' | 'browsing' | 'watching'>('appearance');

  const displayName = user?.displayName || anilistUser?.name || user?.email?.split('@')[0] || null;
  const avatarUri = user?.photoURL || anilistUser?.avatar?.medium || null;

  const closePopover = () => {
    setAccountOpen(false);
    setAccountView('menu');
  };

  return (
    <>
      <View
        pointerEvents="box-none"
        style={[
          styles.headerWrap,
          { paddingTop: Math.max(insets.top, 10) + 2 },
        ]}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          {showBack && (
            <TouchableOpacity
              activeOpacity={0.8}
              onPress={onBack || (() => navigationRef.canGoBack() && navigationRef.goBack())}
              style={[
                styles.circleBtn,
                {
                  borderColor: palette.glassStroke,
                  backgroundColor: palette.glassFill,
                },
              ]}
            >
              <BlurView tint={palette.blurTint} intensity={36} experimentalBlurMethod="dimezisBlurView" style={StyleSheet.absoluteFillObject} />
              <Ionicons name="arrow-back" size={18} color={palette.foreground} />
            </TouchableOpacity>
          )}
          <TouchableOpacity
            activeOpacity={0.85}
            onPress={() => navigateToScreen('Home')}
            style={{ paddingVertical: 4, paddingHorizontal: 4 }}
          >
            <KaizokuBrandLogo />
          </TouchableOpacity>
        </View>

        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <TouchableOpacity
            activeOpacity={0.8}
            onPress={() => setMobileSearchOpen(true)}
            style={[
              styles.circleBtn,
              {
                borderColor: palette.glassStroke,
                backgroundColor: palette.glassFill,
              },
            ]}
          >
            <BlurView tint={palette.blurTint} intensity={36} experimentalBlurMethod="dimezisBlurView" style={StyleSheet.absoluteFillObject} />
            <Ionicons name="search" size={18} color={palette.foreground} />
          </TouchableOpacity>

          <TouchableOpacity
            activeOpacity={0.8}
            onPress={() => {
              setAccountView('menu');
              setAccountOpen(true);
            }}
            style={[
              styles.circleBtn,
              {
                borderColor: palette.glassStroke,
                backgroundColor: palette.glassFill,
              },
            ]}
          >
            <BlurView tint={palette.blurTint} intensity={36} experimentalBlurMethod="dimezisBlurView" style={StyleSheet.absoluteFillObject} />
            {avatarUri ? (
              <Image source={{ uri: avatarUri }} style={{ width: 26, height: 26, borderRadius: 13 }} />
            ) : displayName ? (
              <View style={[styles.avatarInitial, { backgroundColor: palette.primary }]}>
                <Text style={{ color: palette.primaryForeground, fontSize: 12, fontWeight: '800' }}>
                  {displayName[0]?.toUpperCase()}
                </Text>
              </View>
            ) : (
              <Image
                source={require('../../kaizoku.png')}
                style={{ width: 24, height: 24, borderRadius: 12 }}
              />
            )}
          </TouchableOpacity>
        </View>
      </View>

      {/* Morphing Account -> Settings -> Detail Popover */}
      <Modal
        visible={accountOpen}
        transparent
        animationType="fade"
        statusBarTranslucent
        onRequestClose={closePopover}
      >
        <View style={{ flex: 1 }}>
          <Pressable
            style={[StyleSheet.absoluteFillObject, { backgroundColor: 'rgba(0,0,0,0.42)' }]}
            onPress={closePopover}
          />
          <View
            style={[
              styles.flyoutCard,
              {
                top: Math.max(insets.top, 10) + 48,
                right: 16,
                width: accountView === 'menu' ? 232 : Math.min(SCREEN_W - 28, 356),
                backgroundColor: palette.popover,
                borderColor: palette.glassStroke,
              },
            ]}
          >
            <BlurView tint={palette.blurTint} intensity={46} experimentalBlurMethod="dimezisBlurView" style={StyleSheet.absoluteFillObject} />
            {accountView === 'menu' && (
              <View style={{ padding: 8, gap: 3 }}>
                <TouchableOpacity
                  activeOpacity={0.75}
                  style={styles.flyoutRow}
                  onPress={() => {
                    closePopover();
                    navigateToScreen('Profile');
                  }}
                >
                  <Ionicons name="person-outline" size={18} color={palette.foreground} />
                  <Text style={[styles.flyoutLabel, { color: palette.foreground }]}>Profile</Text>
                </TouchableOpacity>

                <TouchableOpacity
                  activeOpacity={0.75}
                  style={styles.flyoutRow}
                  onPress={() => {
                    closePopover();
                    navigateToScreen('History');
                  }}
                >
                  <Ionicons name="time-outline" size={18} color={palette.foreground} />
                  <Text style={[styles.flyoutLabel, { color: palette.foreground }]}>History</Text>
                </TouchableOpacity>

                <TouchableOpacity
                  activeOpacity={0.75}
                  style={[styles.flyoutRow, { justifyContent: 'space-between' }]}
                  onPress={() => setAccountView('settings')}
                >
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                    <Ionicons name="settings-outline" size={18} color={palette.foreground} />
                    <Text style={[styles.flyoutLabel, { color: palette.foreground }]}>Settings</Text>
                  </View>
                  <Ionicons name="chevron-forward" size={16} color={palette.mutedForeground} />
                </TouchableOpacity>

                <View style={{ height: 1, backgroundColor: palette.border, marginVertical: 4 }} />

                {user ? (
                  <TouchableOpacity
                    activeOpacity={0.75}
                    style={styles.flyoutRow}
                    onPress={() => {
                      signOut().catch(() => { });
                      closePopover();
                    }}
                  >
                    <Ionicons name="log-out-outline" size={18} color={palette.destructive} />
                    <Text
                      numberOfLines={1}
                      style={[styles.flyoutLabel, { color: palette.destructive, flex: 1 }]}
                    >
                      Sign out ({displayName})
                    </Text>
                  </TouchableOpacity>
                ) : (
                  <TouchableOpacity
                    activeOpacity={0.75}
                    style={styles.flyoutRow}
                    onPress={() => {
                      closePopover();
                      openAuth('signin');
                    }}
                  >
                    <Ionicons name="log-in-outline" size={18} color={palette.foreground} />
                    <Text style={[styles.flyoutLabel, { color: palette.foreground }]}>Sign in</Text>
                  </TouchableOpacity>
                )}
              </View>
            )}

            {accountView === 'settings' && (
              <View style={{ padding: 12, gap: 6 }}>
                <View style={[styles.flyoutHeader, { borderBottomColor: palette.border }]}>
                  <TouchableOpacity
                    onPress={() => setAccountView('menu')}
                    style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}
                  >
                    <Ionicons name="arrow-back" size={16} color={palette.mutedForeground} />
                    <Text style={{ color: palette.mutedForeground, fontSize: 12.5, fontWeight: '600' }}>
                      Back
                    </Text>
                  </TouchableOpacity>
                  <Text style={{ color: palette.mutedForeground, fontSize: 11, fontWeight: '600' }}>
                    v1.5.1
                  </Text>
                </View>

                {(
                  [
                    ['appearance', 'Appearance & Glass'],
                    ['browsing', 'Browsing & Spoilers'],
                    ['watching', 'Playback & Audio'],
                  ] as const
                ).map(([sec, label]) => (
                  <TouchableOpacity
                    key={sec}
                    activeOpacity={0.75}
                    style={[styles.flyoutRow, { justifyContent: 'space-between' }]}
                    onPress={() => {
                      setDetailSection(sec);
                      setAccountView('detail');
                    }}
                  >
                    <Text style={[styles.flyoutLabel, { color: palette.foreground }]}>{label}</Text>
                    <Ionicons name="chevron-forward" size={16} color={palette.mutedForeground} />
                  </TouchableOpacity>
                ))}

                <TouchableOpacity
                  activeOpacity={0.8}
                  onPress={() => {
                    closePopover();
                    openSettings('appearance');
                  }}
                  style={[styles.fullSettingsBtn, { backgroundColor: palette.accent }]}
                >
                  <Text style={{ color: palette.foreground, fontSize: 12.5, fontWeight: '700' }}>
                    Open full settings modal
                  </Text>
                </TouchableOpacity>
              </View>
            )}

            {accountView === 'detail' && (
              <View style={{ padding: 14, gap: 12 }}>
                <View style={[styles.flyoutHeader, { borderBottomColor: palette.border }]}>
                  <TouchableOpacity
                    onPress={() => setAccountView('settings')}
                    style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}
                  >
                    <Ionicons name="arrow-back" size={16} color={palette.mutedForeground} />
                    <Text style={{ color: palette.mutedForeground, fontSize: 12.5, fontWeight: '600' }}>
                      Settings
                    </Text>
                  </TouchableOpacity>
                  <Text
                    style={{
                      color: palette.foreground,
                      fontSize: 12.5,
                      fontWeight: '700',
                      textTransform: 'capitalize',
                    }}
                  >
                    {detailSection}
                  </Text>
                </View>

                {detailSection === 'appearance' && (
                  <View style={{ gap: 12 }}>
                    <View>
                      <Text style={{ color: palette.mutedForeground, fontSize: 11.5, fontWeight: '600', marginBottom: 6 }}>
                        Mode
                      </Text>
                      <View style={{ flexDirection: 'row', gap: 6 }}>
                        {(['black', 'dark', 'light', 'system'] as ThemeMode[]).map((m) => {
                          const active = settings.theme === m;
                          return (
                            <TouchableOpacity
                              key={m}
                              onPress={() => updateSettings({ theme: m })}
                              style={[
                                styles.quickChip,
                                {
                                  backgroundColor: active ? palette.primary : palette.secondary,
                                },
                              ]}
                            >
                              <Text
                                style={{
                                  color: active ? palette.primaryForeground : palette.mutedForeground,
                                  fontSize: 11.5,
                                  fontWeight: '700',
                                  textTransform: 'capitalize',
                                }}
                              >
                                {m}
                              </Text>
                            </TouchableOpacity>
                          );
                        })}
                      </View>
                    </View>

                    <View style={styles.switchRow}>
                      <Text style={{ color: palette.foreground, fontSize: 13, fontWeight: '600' }}>
                        Full Glass
                      </Text>
                      <Switch
                        value={settings.fullGlass}
                        onValueChange={(v) => updateSettings({ fullGlass: v })}
                        trackColor={{ false: palette.secondary, true: palette.primary }}
                        thumbColor={settings.fullGlass ? palette.primaryForeground : palette.mutedForeground}
                      />
                    </View>

                    <View style={styles.switchRow}>
                      <Text style={{ color: palette.foreground, fontSize: 13, fontWeight: '600' }}>
                        Artwork backdrop
                      </Text>
                      <Switch
                        value={settings.artworkBackdrop}
                        onValueChange={(v) => updateSettings({ artworkBackdrop: v })}
                        trackColor={{ false: palette.secondary, true: palette.primary }}
                        thumbColor={settings.artworkBackdrop ? palette.primaryForeground : palette.mutedForeground}
                      />
                    </View>
                  </View>
                )}

                {detailSection === 'browsing' && (
                  <View style={{ gap: 12 }}>
                    <View>
                      <Text style={{ color: palette.mutedForeground, fontSize: 11.5, fontWeight: '600', marginBottom: 6 }}>
                        Title language
                      </Text>
                      <View style={{ flexDirection: 'row', gap: 6 }}>
                        {(['english', 'romaji', 'native'] as TitleLanguage[]).map((lang) => {
                          const active = settings.titleLanguage === lang;
                          return (
                            <TouchableOpacity
                              key={lang}
                              onPress={() => updateSettings({ titleLanguage: lang })}
                              style={[
                                styles.quickChip,
                                {
                                  backgroundColor: active ? palette.primary : palette.secondary,
                                },
                              ]}
                            >
                              <Text
                                style={{
                                  color: active ? palette.primaryForeground : palette.mutedForeground,
                                  fontSize: 11.5,
                                  fontWeight: '700',
                                  textTransform: 'capitalize',
                                }}
                              >
                                {lang}
                              </Text>
                            </TouchableOpacity>
                          );
                        })}
                      </View>
                    </View>

                    <View style={styles.switchRow}>
                      <Text style={{ color: palette.foreground, fontSize: 13, fontWeight: '600' }}>
                        Spoiler protection
                      </Text>
                      <Switch
                        value={settings.spoilerProtection}
                        onValueChange={(v) => updateSettings({ spoilerProtection: v })}
                        trackColor={{ false: palette.secondary, true: palette.primary }}
                        thumbColor={settings.spoilerProtection ? palette.primaryForeground : palette.mutedForeground}
                      />
                    </View>
                  </View>
                )}

                {detailSection === 'watching' && (
                  <View style={{ gap: 10 }}>
                    <View style={styles.switchRow}>
                      <Text style={{ color: palette.foreground, fontSize: 13, fontWeight: '600' }}>
                        Pin player on mobile
                      </Text>
                      <Switch
                        value={settings.pinPlayerOnMobile}
                        onValueChange={(v) => updateSettings({ pinPlayerOnMobile: v })}
                        trackColor={{ false: palette.secondary, true: palette.primary }}
                        thumbColor={settings.pinPlayerOnMobile ? palette.primaryForeground : palette.mutedForeground}
                      />
                    </View>
                    <View style={styles.switchRow}>
                      <Text style={{ color: palette.foreground, fontSize: 13, fontWeight: '600' }}>
                        Auto-skip intro / outro
                      </Text>
                      <Switch
                        value={settings.autoSkipIntroOutro}
                        onValueChange={(v) => updateSettings({ autoSkipIntroOutro: v })}
                        trackColor={{ false: palette.secondary, true: palette.primary }}
                        thumbColor={settings.autoSkipIntroOutro ? palette.primaryForeground : palette.mutedForeground}
                      />
                    </View>
                  </View>
                )}
              </View>
            )}
          </View>
        </View>
      </Modal>
    </>
  );
}

export function MobileSearchOverlay() {
  const insets = useSafeAreaInsets();
  const {
    mobileSearchOpen,
    setMobileSearchOpen,
    settings,
    palette,
  } = useApp();

  const [query, setQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [results, setResults] = useState<AniListAnime[]>([]);
  const inputRef = useRef<TextInput>(null);

  useEffect(() => {
    if (mobileSearchOpen) {
      setTimeout(() => inputRef.current?.focus(), 100);
    }
  }, [mobileSearchOpen]);

  useEffect(() => {
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      setResults([]);
      setSearching(false);
      return;
    }
    let cancelled = false;
    setSearching(true);
    const timer = setTimeout(async () => {
      try {
        const items = await quickSearchAnime(trimmed, settings.adultContent);
        if (!cancelled) setResults(items);
      } catch {
        if (!cancelled) setResults([]);
      } finally {
        if (!cancelled) setSearching(false);
      }
    }, 260);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query, settings.adultContent]);

  const goSearchPage = () => {
    const q = query.trim();
    setMobileSearchOpen(false);
    navigateToScreen('Search', { query: q });
  };

  return (
    <Modal
      visible={mobileSearchOpen}
      transparent
      animationType="fade"
      statusBarTranslucent
      onRequestClose={() => setMobileSearchOpen(false)}
    >
      <View
        style={[
          styles.searchOverlay,
          {
            paddingTop: Math.max(insets.top, 12) + 4,
            backgroundColor: palette.isDark
              ? 'rgba(8,8,8,0.92)'
              : 'rgba(245,245,245,0.92)',
          },
        ]}
      >
        <BlurView tint={palette.blurTint} intensity={50} experimentalBlurMethod="dimezisBlurView" style={StyleSheet.absoluteFillObject} />

        <View style={styles.searchBarRow}>
          <View
            style={[
              styles.searchInputPill,
              {
                borderColor: palette.glassStroke,
                backgroundColor: palette.glassFill,
              },
            ]}
          >
            <Ionicons name="search" size={17} color={palette.mutedForeground} />
            <TextInput
              ref={inputRef}
              value={query}
              onChangeText={setQuery}
              onSubmitEditing={goSearchPage}
              placeholder="Search anime..."
              placeholderTextColor={palette.mutedForeground}
              returnKeyType="search"
              style={[styles.searchInput, { color: palette.foreground }]}
            />
            {query.length > 0 && (
              <TouchableOpacity
                onPress={() => {
                  setQuery('');
                  setResults([]);
                }}
              >
                <Ionicons name="close-circle" size={18} color={palette.mutedForeground} />
              </TouchableOpacity>
            )}
          </View>

          <TouchableOpacity
            onPress={() => setMobileSearchOpen(false)}
            style={[
              styles.searchCloseBtn,
              {
                borderColor: palette.glassStroke,
                backgroundColor: palette.glassFill,
              },
            ]}
          >
            <Ionicons name="close" size={20} color={palette.foreground} />
          </TouchableOpacity>
        </View>

        <ScrollView
          style={{ flex: 1, marginTop: 14 }}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
          contentContainerStyle={{ paddingBottom: 40, gap: 10 }}
        >
          {query.trim().length < 2 ? (
            <View style={{ alignItems: 'center', paddingVertical: 48, gap: 14 }}>
              <Text style={{ color: palette.mutedForeground, fontSize: 13.5 }}>
                Type at least 2 characters to search AniList
              </Text>
              <TouchableOpacity
                onPress={goSearchPage}
                style={[styles.filterCta, { backgroundColor: palette.secondary }]}
              >
                <Text style={{ color: palette.foreground, fontSize: 12.5, fontWeight: '700' }}>
                  Open advanced catalog filters
                </Text>
                <Ionicons name="chevron-forward" size={14} color={palette.foreground} />
              </TouchableOpacity>
            </View>
          ) : searching ? (
            <View style={{ gap: 10 }}>
              {[0, 1, 2, 3].map((i) => (
                <SkeletonBox key={i} style={{ height: 74, width: '100%', borderRadius: 16 }} />
              ))}
            </View>
          ) : results.length === 0 ? (
            <Text style={{ color: palette.mutedForeground, textAlign: 'center', paddingVertical: 32, fontSize: 13.5 }}>
              No matching anime found for "{query.trim()}"
            </Text>
          ) : (
            <>
              {results.map((item) => {
                const title = getDisplayTitle(item, settings.titleLanguage);
                const img = item.coverImage?.medium || item.coverImage?.large || '';
                const dotHex = getStatusDotHex(item.status, palette);
                return (
                  <TouchableOpacity
                    key={item.id}
                    activeOpacity={0.8}
                    onPress={() => {
                      setMobileSearchOpen(false);
                      navigateToScreen('Info', { animeId: item.id, previewAnime: item });
                    }}
                    style={[
                      styles.searchResultCard,
                      {
                        backgroundColor: palette.panelFill,
                        borderColor: palette.border,
                      },
                    ]}
                  >
                    <Image source={{ uri: img }} style={styles.searchThumb} resizeMode="cover" />
                    <View style={{ flex: 1, gap: 4 }}>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                        <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: dotHex }} />
                        <Text
                          numberOfLines={1}
                          style={{ color: palette.foreground, fontSize: 14, fontWeight: '700', flex: 1 }}
                        >
                          {title}
                        </Text>
                      </View>
                      <Text style={{ color: palette.mutedForeground, fontSize: 12 }}>
                        {formatMediaFormat(item.format)} · {item.seasonYear || 'TBA'}
                        {item.subCount ? ` · SUB ${item.subCount}` : ''}
                        {item.dubCount ? ` · DUB ${item.dubCount}` : ''}
                      </Text>
                    </View>
                    <Ionicons name="chevron-forward" size={16} color={palette.mutedForeground} />
                  </TouchableOpacity>
                );
              })}

              <TouchableOpacity
                activeOpacity={0.85}
                onPress={goSearchPage}
                style={[styles.seeAllBtn, { backgroundColor: palette.primary }]}
              >
                <Text style={{ color: palette.primaryForeground, fontSize: 13.5, fontWeight: '700' }}>
                  See all results for "{query.trim()}"
                </Text>
              </TouchableOpacity>
            </>
          )}
        </ScrollView>
      </View>
    </Modal>
  );
}

export function MobileBottomTabBar() {
  const insets = useSafeAreaInsets();
  const { palette, mobileSearchOpen, setMobileSearchOpen } = useApp();
  const { currentRoute, mobileCompactBar, expandMobileBar } = useChrome();
  const [browseOpen, setBrowseOpen] = useState(false);

  const isBrowseRoute =
    currentRoute === 'Trending' ||
    currentRoute === 'Discover' ||
    currentRoute === 'Schedule';

  const compactAnim = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    Animated.spring(compactAnim, {
      toValue: mobileCompactBar ? 1 : 0,
      damping: 20,
      stiffness: 220,
      useNativeDriver: false,
    }).start();
    if (mobileCompactBar) setBrowseOpen(false);
  }, [mobileCompactBar, compactAnim]);

  if (
    mobileSearchOpen ||
    currentRoute === 'Info' ||
    currentRoute === 'Search'
  ) {
    return null;
  }

  const expandedW = Math.min(352, SCREEN_W - 24);
  const pillW = compactAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [expandedW, 56],
  });
  const linksOpacity = compactAnim.interpolate({
    inputRange: [0, 0.55],
    outputRange: [1, 0],
    extrapolate: 'clamp',
  });
  const moreOpacity = compactAnim.interpolate({
    inputRange: [0.45, 1],
    outputRange: [0, 1],
    extrapolate: 'clamp',
  });

  const tabs: Array<{
    key: string;
    label: string;
    icon: keyof typeof Ionicons.glyphMap;
    active: boolean;
    onPress: () => void;
  }> = [
      {
        key: 'Home',
        label: 'Home',
        icon: currentRoute === 'Home' ? 'home' : 'home-outline',
        active: currentRoute === 'Home',
        onPress: () => {
          setBrowseOpen(false);
          navigateToScreen('Home');
        },
      },
      {
        key: 'Browse',
        label: 'Browse',
        icon: isBrowseRoute ? 'compass' : 'compass-outline',
        active: isBrowseRoute || browseOpen,
        onPress: () => setBrowseOpen((v) => !v),
      },
      {
        key: 'Community',
        label: 'Community',
        icon: currentRoute === 'Community' ? 'chatbubbles' : 'chatbubbles-outline',
        active: currentRoute === 'Community',
        onPress: () => {
          setBrowseOpen(false);
          navigateToScreen('Community');
        },
      },
      {
        key: 'History',
        label: 'History',
        icon: currentRoute === 'History' ? 'time' : 'time-outline',
        active: currentRoute === 'History',
        onPress: () => {
          setBrowseOpen(false);
          navigateToScreen('History');
        },
      },
      {
        key: 'Search',
        label: 'Search',
        icon: 'search',
        active: false,
        onPress: () => {
          setBrowseOpen(false);
          setMobileSearchOpen(true);
        },
      },
    ];

  const bottomOffset = Math.max(insets.bottom, 10);

  return (
    <>
      {browseOpen && !mobileCompactBar && (
        <View style={[StyleSheet.absoluteFillObject, { zIndex: 45 }]} pointerEvents="box-none">
          <Pressable style={StyleSheet.absoluteFill} onPress={() => setBrowseOpen(false)} />
          <View
            style={[
              styles.browsePopover,
              {
                bottom: bottomOffset + 66,
                backgroundColor: palette.popover,
                borderColor: palette.glassStroke,
              },
            ]}
          >
            <BlurView tint={palette.blurTint} intensity={44} experimentalBlurMethod="dimezisBlurView" style={StyleSheet.absoluteFillObject} />
            {(
              [
                { route: 'Trending', label: 'Trending', icon: 'flame-outline' },
                { route: 'Discover', label: 'Discover', icon: 'compass-outline' },
                { route: 'Schedule', label: 'Schedule', icon: 'calendar-outline' },
              ] as const
            ).map((item) => {
              const active = currentRoute === item.route;
              return (
                <TouchableOpacity
                  key={item.route}
                  activeOpacity={0.8}
                  onPress={() => {
                    setBrowseOpen(false);
                    navigateToScreen(item.route);
                  }}
                  style={[
                    styles.browseRow,
                    active && { backgroundColor: palette.primary },
                  ]}
                >
                  <Ionicons
                    name={item.icon}
                    size={17}
                    color={active ? palette.primaryForeground : palette.mutedForeground}
                  />
                  <Text
                    style={{
                      color: active ? palette.primaryForeground : palette.foreground,
                      fontSize: 13.5,
                      fontWeight: '700',
                    }}
                  >
                    {item.label}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>
        </View>
      )}

      <View
        pointerEvents="box-none"
        style={[
          styles.tabBarOuter,
          {
            bottom: bottomOffset,
            justifyContent: mobileCompactBar ? 'flex-end' : 'center',
            paddingHorizontal: 12,
          },
        ]}
      >
        <Animated.View
          style={[
            styles.tabBarPill,
            {
              width: pillW,
              backgroundColor: palette.glassFill,
              borderColor: palette.glassStroke,
            },
          ]}
        >
          <BlurView tint={palette.blurTint} intensity={42} experimentalBlurMethod="dimezisBlurView" style={StyleSheet.absoluteFillObject} />

          <Animated.View
            pointerEvents={mobileCompactBar ? 'none' : 'auto'}
            style={[styles.tabLinksRow, { opacity: linksOpacity }]}
          >
            {tabs.map((tab) => (
              <TouchableOpacity
                key={tab.key}
                activeOpacity={0.8}
                onPress={tab.onPress}
                style={[
                  styles.tabBtn,
                  tab.active && { backgroundColor: palette.navSelected },
                ]}
              >
                <Ionicons
                  name={tab.icon}
                  size={21}
                  color={tab.active ? palette.navSelectedText : palette.mutedForeground}
                />
              </TouchableOpacity>
            ))}
          </Animated.View>

          <Animated.View
            pointerEvents={mobileCompactBar ? 'auto' : 'none'}
            style={[styles.moreOverlay, { opacity: moreOpacity }]}
          >
            <TouchableOpacity
              activeOpacity={0.8}
              onPress={expandMobileBar}
              style={styles.moreBtn}
            >
              <Ionicons name="ellipsis-horizontal" size={22} color={palette.foreground} />
            </TouchableOpacity>
          </Animated.View>
        </Animated.View>
      </View>
    </>
  );
}

export function SiteFooter() {
  const { palette, openSettings } = useApp();
  return (
    <View style={[styles.footer, { borderTopColor: palette.border }]}>
      <View style={styles.footerBrandRow}>
        <Image
          source={require('../../kaizoku.png')}
          style={{ width: 32, height: 32, borderRadius: 9 }}
        />
        <View style={{ flex: 1 }}>
          <Text style={{ color: palette.foreground, fontSize: 13, fontWeight: '700' }}>
            Kaizoku · kaizoku Design
          </Text>
          <Text style={{ color: palette.mutedForeground, fontSize: 11.5 }}>
            Anime Streaming Platform Powered By Love And Passion
          </Text>
        </View>
      </View>

      <View style={styles.footerLinks}>
        <TouchableOpacity onPress={() => openSettings('appearance')} style={styles.footerLinkBtn}>
          <Ionicons name="settings-outline" size={14} color={palette.mutedForeground} />
          <Text style={[styles.footerLinkText, { color: palette.mutedForeground }]}>Settings</Text>
        </TouchableOpacity>
        <TouchableOpacity onPress={() => navigateToScreen('Trending')} style={styles.footerLinkBtn}>
          <Text style={[styles.footerLinkText, { color: palette.mutedForeground }]}>Trending</Text>
        </TouchableOpacity>
        <TouchableOpacity onPress={() => navigateToScreen('Discover')} style={styles.footerLinkBtn}>
          <Text style={[styles.footerLinkText, { color: palette.mutedForeground }]}>Discover</Text>
        </TouchableOpacity>
        <TouchableOpacity onPress={() => navigateToScreen('Schedule')} style={styles.footerLinkBtn}>
          <Text style={[styles.footerLinkText, { color: palette.mutedForeground }]}>Schedule</Text>
        </TouchableOpacity>
      </View>
    </View>
  );
}

export function ToastOverlay() {
  const insets = useSafeAreaInsets();
  const { toastNotice, palette } = useApp();
  if (!toastNotice) return null;

  return (
    <View
      pointerEvents="none"
      style={[styles.toastWrap, { bottom: Math.max(insets.bottom, 16) + 68 }]}
    >
      <View
        style={[
          styles.toastCard,
          {
            backgroundColor: palette.popover,
            borderColor: palette.glassStroke,
          },
        ]}
      >
        <BlurView tint={palette.blurTint} intensity={40} experimentalBlurMethod="dimezisBlurView" style={StyleSheet.absoluteFillObject} />
        <Ionicons
          name={
            toastNotice.tone === 'success'
              ? 'checkmark-circle'
              : toastNotice.tone === 'error'
                ? 'alert-circle'
                : 'sparkles'
          }
          size={16}
          color={
            toastNotice.tone === 'success'
              ? '#4ade80'
              : toastNotice.tone === 'error'
                ? palette.destructive
                : palette.foreground
          }
        />
        <Text style={{ color: palette.foreground, fontSize: 12.5, fontWeight: '600' }}>
          {toastNotice.message}
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  headerWrap: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    zIndex: 40,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingBottom: 6,
  },
  circleBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  avatarInitial: {
    width: 26,
    height: 26,
    borderRadius: 13,
    alignItems: 'center',
    justifyContent: 'center',
  },
  flyoutCard: {
    position: 'absolute',
    borderRadius: kaizoku_RADII.dialog,
    borderWidth: 1,
    overflow: 'hidden',
    elevation: 20,
  },
  flyoutHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingBottom: 8,
    borderBottomWidth: 1,
    marginBottom: 4,
  },
  flyoutRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 12,
  },
  flyoutLabel: {
    fontSize: 13.5,
    fontWeight: '600',
  },
  fullSettingsBtn: {
    marginTop: 4,
    borderRadius: 12,
    paddingVertical: 10,
    alignItems: 'center',
  },
  quickChip: {
    flex: 1,
    paddingVertical: 7,
    borderRadius: 10,
    alignItems: 'center',
  },
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 2,
  },
  searchOverlay: {
    flex: 1,
    paddingHorizontal: 16,
  },
  searchBarRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  searchInputPill: {
    flex: 1,
    height: 48,
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    overflow: 'hidden',
  },
  searchInput: {
    flex: 1,
    height: '100%',
    fontSize: 14,
  },
  searchCloseBtn: {
    width: 48,
    height: 48,
    borderRadius: 24,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  filterCta: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderRadius: 999,
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  searchResultCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 10,
    borderRadius: 16,
    borderWidth: 1,
  },
  searchThumb: {
    width: 46,
    height: 66,
    borderRadius: 10,
    backgroundColor: '#1a1a1a',
  },
  seeAllBtn: {
    borderRadius: 16,
    paddingVertical: 13,
    alignItems: 'center',
    marginTop: 4,
  },
  tabBarOuter: {
    position: 'absolute',
    left: 0,
    right: 0,
    zIndex: 42,
    flexDirection: 'row',
    alignItems: 'center',
  },
  tabBarPill: {
    height: 56,
    borderRadius: 999,
    borderWidth: 1,
    padding: 4,
    overflow: 'hidden',
    elevation: 14,
  },
  tabLinksRow: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  tabBtn: {
    flex: 1,
    height: '100%',
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
  },
  moreOverlay: {
    ...StyleSheet.absoluteFillObject,
    alignItems: 'center',
    justifyContent: 'center',
  },
  moreBtn: {
    width: '100%',
    height: '100%',
    alignItems: 'center',
    justifyContent: 'center',
  },
  browsePopover: {
    position: 'absolute',
    alignSelf: 'center',
    width: 210,
    borderRadius: kaizoku_RADII.panel,
    borderWidth: 1,
    padding: 8,
    gap: 4,
    overflow: 'hidden',
    elevation: 20,
  },
  browseRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 999,
  },
  footer: {
    marginTop: 32,
    paddingTop: 22,
    paddingBottom: 96,
    paddingHorizontal: 16,
    borderTopWidth: 1,
    gap: 14,
  },
  footerBrandRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  footerLinks: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 16,
  },
  footerLinkBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  footerLinkText: {
    fontSize: 12.5,
    fontWeight: '600',
  },
  toastWrap: {
    position: 'absolute',
    left: 16,
    right: 16,
    zIndex: 999,
    alignItems: 'center',
  },
  toastCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderRadius: kaizoku_RADII.card,
    borderWidth: 1,
    paddingHorizontal: 16,
    paddingVertical: 10,
    overflow: 'hidden',
    elevation: 18,
  },
});
