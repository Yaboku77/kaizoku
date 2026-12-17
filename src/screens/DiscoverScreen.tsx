import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Dimensions,
  Image,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { WebView } from 'react-native-webview';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  fetchDiscoverFeed,
  formatMediaFormat,
  formatMediaStatus,
  getDisplayTitle,
  stripHtml,
} from '../api/anilist';
import { fetchTmdbLogo } from '../api/tmdb';
import { AddToListButton } from '../components/AddToListMenu';
import { KaizokuPanel } from '../components/kaizokuGlass';
import { SkeletonBox } from '../components/SectionSkeleton';
import { SiteFooter, useChrome } from '../components/SiteChrome';
import { useApp } from '../context/AppContext';
import { usePlayer } from '../context/PlayerContext';
import { kaizoku_RADII } from '../theme/kaizokuTheme';
import type { AniListAnime } from '../types/anime';

const { width: SCREEN_W } = Dimensions.get('window');

export function DiscoverScreen() {
  const navigation = useNavigation<any>();
  const insets = useSafeAreaInsets();
  const { settings, palette, setAmbientArtwork } = useApp();
  const { openWatch } = usePlayer();
  const { onScrollY } = useChrome();

  const [items, setItems] = useState<AniListAnime[]>([]);
  const [activeIdx, setActiveIdx] = useState(0);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [mutedPreview, setMutedPreview] = useState(true);
  const [logos, setLogos] = useState<Record<number, string | null>>({});
  const stripRef = useRef<ScrollView>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    fetchDiscoverFeed(page, settings.adultContent)
      .then((res) => {
        if (!cancelled) {
          setItems(res);
          setActiveIdx(0);
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [page, settings.adultContent]);

  const active = items[activeIdx];

  useFocusEffect(
    useCallback(() => {
      if (!active) return;
      const art =
        active.bannerImage ||
        active.coverImage?.extraLarge ||
        active.coverImage?.large ||
        null;
      setAmbientArtwork(
        art ? { src: art, color: active.coverImage?.color, home: false } : null
      );
      if (logos[active.id] === undefined) {
        void fetchTmdbLogo(active).then((logo) => {
          setLogos((prev) => ({ ...prev, [active.id]: logo }));
        });
      }
      return () => setAmbientArtwork(null);
    }, [active, logos, setAmbientArtwork])
  );

  const surpriseMe = () => {
    if (items.length > 1) {
      const next = Math.floor(Math.random() * items.length);
      if (next !== activeIdx) {
        setActiveIdx(next);
        return;
      }
    }
    setPage((p) => (p % 8) + 1);
  };

  const activeWidth = Math.min(SCREEN_W * 0.84, 340);

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: 'transparent' }}
      showsVerticalScrollIndicator={false}
      onScroll={(e) => onScrollY(e.nativeEvent.contentOffset.y)}
      scrollEventThrottle={16}
    >
      <View
        style={{
          paddingTop: Math.max(insets.top, 12) + 56,
          gap: 18,
        }}
      >
        <View style={{ paddingHorizontal: 14, gap: 12 }}>
          <View>
            <Text style={[styles.pageTitle, { color: palette.foreground }]}>Discover</Text>
            <Text style={{ color: palette.mutedForeground, fontSize: 13, marginTop: 4 }}>
              Interactive spotlight strip with live AniList trailers &amp; artwork
            </Text>
          </View>

          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <View
              style={[
                styles.forYouPill,
                { backgroundColor: palette.glassFill, borderColor: palette.glassStroke },
              ]}
            >
              <Ionicons name="sparkles" size={14} color={palette.foreground} />
              <Text style={{ color: palette.foreground, fontSize: 12, fontWeight: '700' }}>
                For You
              </Text>
            </View>

            <TouchableOpacity
              activeOpacity={0.85}
              onPress={surpriseMe}
              style={[styles.surpriseBtn, { backgroundColor: palette.primary }]}
            >
              <Ionicons name="shuffle" size={15} color={palette.primaryForeground} />
              <Text style={{ color: palette.primaryForeground, fontSize: 12.5, fontWeight: '700' }}>
                Surprise me
              </Text>
            </TouchableOpacity>
          </View>
        </View>

        {loading ? (
          <View style={{ paddingHorizontal: 14, gap: 14 }}>
            <SkeletonBox style={{ width: '100%', height: 220, borderRadius: kaizoku_RADII.panel }} />
            <SkeletonBox style={{ width: '100%', height: 180, borderRadius: kaizoku_RADII.panel }} />
          </View>
        ) : (
          <>
            {/* Interactive Horizontal Media Strip */}
            <ScrollView
              ref={stripRef}
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={{ paddingHorizontal: 14, gap: 12, alignItems: 'center' }}
            >
              {items.map((item, idx) => {
                const isActive = idx === activeIdx;
                const title = getDisplayTitle(item, settings.titleLanguage);
                const ytId =
                  item.trailer?.site?.toLowerCase() === 'youtube' ? item.trailer.id : null;
                const bg =
                  item.bannerImage ||
                  item.coverImage?.extraLarge ||
                  item.coverImage?.large ||
                  '';

                return (
                  <TouchableOpacity
                    key={item.id}
                    activeOpacity={0.9}
                    onPress={() => setActiveIdx(idx)}
                    style={[
                      styles.stripCard,
                      isActive
                        ? {
                          width: activeWidth,
                          aspectRatio: 16 / 9,
                          borderColor: palette.foreground,
                        }
                        : {
                          width: 118,
                          aspectRatio: 2 / 3,
                          borderColor: palette.border,
                          opacity: 0.72,
                        },
                    ]}
                  >
                    {isActive && ytId ? (
                      <View style={StyleSheet.absoluteFillObject}>
                        <WebView
                          key={`yt-${ytId}-${mutedPreview ? 'm' : 'u'}`}
                          source={{
                            uri: `https://www.youtube.com/embed/${ytId}?autoplay=1&mute=${mutedPreview ? 1 : 0
                              }&controls=0&loop=1&playlist=${ytId}&modestbranding=1`,
                          }}
                          style={{ flex: 1, backgroundColor: '#000' }}
                          allowsInlineMediaPlayback
                          mediaPlaybackRequiresUserAction={false}
                          javaScriptEnabled
                          pointerEvents="none"
                        />
                        <TouchableOpacity
                          onPress={() => setMutedPreview((m) => !m)}
                          style={styles.muteBtn}
                        >
                          <Ionicons
                            name={mutedPreview ? 'volume-mute' : 'volume-high'}
                            size={16}
                            color="#fff"
                          />
                        </TouchableOpacity>
                      </View>
                    ) : (
                      <Image
                        source={{ uri: isActive ? bg : item.coverImage?.large || bg }}
                        style={StyleSheet.absoluteFillObject}
                        resizeMode="cover"
                      />
                    )}

                    <LinearGradient
                      colors={['transparent', 'rgba(0,0,0,0.82)']}
                      style={styles.stripScrim}
                      pointerEvents="none"
                    >
                      <Text numberOfLines={1} style={styles.stripTitle}>
                        {title}
                      </Text>
                    </LinearGradient>
                  </TouchableOpacity>
                );
              })}
            </ScrollView>

            {items.length > 1 && (
              <View style={{ flexDirection: 'row', justifyContent: 'flex-end', gap: 8, paddingHorizontal: 14 }}>
                <TouchableOpacity
                  onPress={() => setActiveIdx((i) => (i - 1 + items.length) % items.length)}
                  style={[
                    styles.arrowBtn,
                    { backgroundColor: palette.glassFill, borderColor: palette.glassStroke },
                  ]}
                >
                  <Ionicons name="chevron-back" size={18} color={palette.foreground} />
                </TouchableOpacity>
                <TouchableOpacity
                  onPress={() => setActiveIdx((i) => (i + 1) % items.length)}
                  style={[
                    styles.arrowBtn,
                    { backgroundColor: palette.glassFill, borderColor: palette.glassStroke },
                  ]}
                >
                  <Ionicons name="chevron-forward" size={18} color={palette.foreground} />
                </TouchableOpacity>
              </View>
            )}

            {/* Active Spotlight Details */}
            {active ? (
              <KaizokuPanel style={{ marginHorizontal: 14, padding: 18, gap: 12 }}>
                {logos[active.id] ? (
                  <Image
                    source={{ uri: logos[active.id]! }}
                    style={{ width: 220, height: 64 }}
                    resizeMode="contain"
                  />
                ) : (
                  <Text style={{ color: palette.foreground, fontSize: 20, fontWeight: '800' }}>
                    {getDisplayTitle(active, settings.titleLanguage)}
                  </Text>
                )}

                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                  {[
                    active.seasonYear ? String(active.seasonYear) : null,
                    active.format ? formatMediaFormat(active.format) : null,
                    active.episodes ? `${active.episodes} episodes` : null,
                    active.status ? formatMediaStatus(active.status) : null,
                    active.averageScore ? `★ ${(active.averageScore / 10).toFixed(1)}` : null,
                  ]
                    .filter(Boolean)
                    .map((label, i) => (
                      <Text
                        key={`${label}-${i}`}
                        style={{ color: palette.mutedForeground, fontSize: 12.5, fontWeight: '600' }}
                      >
                        {i > 0 ? `|  ${label}` : label}
                      </Text>
                    ))}
                </View>

                {active.genres && active.genres.length > 0 ? (
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                    {active.genres.slice(0, 5).map((g) => (
                      <View
                        key={g}
                        style={[
                          styles.genreChip,
                          { backgroundColor: palette.secondary, borderColor: palette.border },
                        ]}
                      >
                        <Text style={{ color: palette.foreground, fontSize: 11, fontWeight: '700' }}>
                          {g}
                        </Text>
                      </View>
                    ))}
                  </View>
                ) : null}

                <Text
                  numberOfLines={4}
                  style={{ color: palette.mutedForeground, fontSize: 12.5, lineHeight: 18.5 }}
                >
                  {stripHtml(active.description)}
                </Text>

                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingTop: 4 }}>
                  <TouchableOpacity
                    activeOpacity={0.85}
                    onPress={() => openWatch(active, 1, settings.defaultAudio)}
                    style={[styles.playBtn, { backgroundColor: palette.primary }]}
                  >
                    <Ionicons name="play" size={16} color={palette.primaryForeground} />
                    <Text style={{ color: palette.primaryForeground, fontSize: 13, fontWeight: '700' }}>
                      Play
                    </Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    activeOpacity={0.85}
                    onPress={() =>
                      navigation.navigate('Info', { animeId: active.id, previewAnime: active })
                    }
                    style={[
                      styles.detailsBtn,
                      { backgroundColor: palette.glassFill, borderColor: palette.glassStroke },
                    ]}
                  >
                    <Ionicons name="information-circle-outline" size={16} color={palette.foreground} />
                    <Text style={{ color: palette.foreground, fontSize: 13, fontWeight: '700' }}>
                      Details
                    </Text>
                  </TouchableOpacity>

                  <AddToListButton anime={active} variant="pill" />
                </View>
              </KaizokuPanel>
            ) : null}
          </>
        )}
      </View>

      <SiteFooter />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  pageTitle: {
    fontSize: 30,
    fontWeight: '800',
    letterSpacing: -1,
  },
  forYouPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 999,
    borderWidth: 1,
  },
  surpriseBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 16,
    paddingVertical: 9,
    borderRadius: 999,
  },
  stripCard: {
    borderRadius: kaizoku_RADII.panel,
    borderWidth: 1,
    overflow: 'hidden',
    backgroundColor: '#111',
  },
  muteBtn: {
    position: 'absolute',
    bottom: 10,
    right: 10,
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: 'rgba(0,0,0,0.65)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  stripScrim: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    padding: 10,
    paddingTop: 22,
  },
  stripTitle: {
    color: '#fff',
    fontSize: 12.5,
    fontWeight: '700',
  },
  arrowBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  genreChip: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
    borderWidth: 1,
  },
  playBtn: {
    height: 44,
    paddingHorizontal: 22,
    borderRadius: 999,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  detailsBtn: {
    height: 44,
    paddingHorizontal: 18,
    borderRadius: 999,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
});
