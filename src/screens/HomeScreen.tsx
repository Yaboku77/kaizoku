import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Dimensions,
  FlatList,
  Image,
  NativeScrollEvent,
  NativeSyntheticEvent,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  fetchHomeFeed,
  formatMediaFormat,
  formatMediaStatus,
  getDisplayTitle,
  stripHtml,
  type HomeFeedData,
} from '../api/anilist';
import {
  fetchTmdbHeroMedia,
  prefetchTmdbEnrichments,
  type TmdbHeroMedia,
} from '../api/tmdb';
import { AddToListButton } from '../components/AddToListMenu';
import { AnimeCard } from '../components/AnimeCard';
import { HistoryCard } from '../components/HistoryCard';
import { KaizokuPanel } from '../components/kaizokuGlass';
import { SectionSkeleton, SkeletonBox } from '../components/SectionSkeleton';
import { SiteFooter, useChrome } from '../components/SiteChrome';
import { SlidingPill } from '../components/ui/SlidingPill';
import { useApp } from '../context/AppContext';
import { usePlayer } from '../context/PlayerContext';
import type { AniListAnime } from '../types/anime';

const { width: SCREEN_W } = Dimensions.get('window');

export function HomeScreen() {
  const navigation = useNavigation<any>();
  const insets = useSafeAreaInsets();
  const { settings, palette, history, setAmbientArtwork } = useApp();
  const { openWatch } = usePlayer();
  const { onScrollY } = useChrome();

  const [data, setData] = useState<HomeFeedData | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [heroIndex, setHeroIndex] = useState(0);
  const [heroMedia, setHeroMedia] = useState<Record<number, TmdbHeroMedia>>({});
  const [failedLogos, setFailedLogos] = useState<Record<number, boolean>>({});
  const [episodeAudio, setEpisodeAudio] = useState<'all' | 'sub' | 'dub'>('all');

  const heroListRef = useRef<FlatList<AniListAnime>>(null);

  const loadData = useCallback(
    async (isRefresh = false) => {
      if (isRefresh) setRefreshing(true);
      else setLoading(true);
      setError(null);
      try {
        const feed = await fetchHomeFeed(settings.adultContent);
        setData(feed);
      } catch (err: any) {
        setError(err?.message || 'Failed to load AniList feed');
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [settings.adultContent]
  );

  useEffect(() => {
    void loadData(false);
  }, [loadData]);

  const heroSlides = data?.hero ?? [];
  const activeSlide = heroSlides[heroIndex % Math.max(1, heroSlides.length)];

  // Fetch TMDB 16:9 backdrops & transparent logos for hero slides (batch Turso lookup first)
  useEffect(() => {
    if (!heroSlides.length) return;
    let cancelled = false;
    const loadHeroMedia = async () => {
      const prefetched = await prefetchTmdbEnrichments(heroSlides);
      if (cancelled) return;

      if (Object.keys(prefetched).length > 0) {
        setHeroMedia((prev) => {
          const next = { ...prev };
          for (const slide of heroSlides) {
            const hit = prefetched[slide.id];
            if (hit && next[slide.id] === undefined) {
              next[slide.id] = {
                logoUrl: hit.logoUrl ?? null,
                backdropUrl: hit.backdropUrl ?? null,
                backdropSmallUrl: hit.backdropSmallUrl ?? null,
              };
            }
          }
          return next;
        });
      }

      const indices = [
        heroIndex,
        (heroIndex + 1) % heroSlides.length,
        ...heroSlides.map((_, idx) => idx),
      ];
      const missingSlides: AniListAnime[] = [];
      const seen = new Set<number>();
      for (const idx of indices) {
        const slide = heroSlides[idx];
        if (!slide || seen.has(slide.id)) continue;
        seen.add(slide.id);
        if (heroMedia[slide.id] === undefined && !prefetched[slide.id]) {
          missingSlides.push(slide);
        }
      }

      for (let i = 0; i < missingSlides.length; i += 3) {
        if (cancelled) return;
        const batch = missingSlides.slice(i, i + 3);
        const resolved = await Promise.all(
          batch.map(async (slide) => ({
            id: slide.id,
            media: await fetchTmdbHeroMedia(slide),
          }))
        );
        if (!cancelled) {
          setHeroMedia((prev) => {
            const next = { ...prev };
            for (const entry of resolved) {
              if (next[entry.id] === undefined) next[entry.id] = entry.media;
            }
            return next;
          });
        }
      }
    };
    void loadHeroMedia();
    return () => {
      cancelled = true;
    };
  }, [heroSlides, heroIndex]);

  // Sync active slide artwork to AmbientArtwork while HomeScreen is focused
  useFocusEffect(
    useCallback(() => {
      if (!activeSlide) return;
      const tmdb = heroMedia[activeSlide.id];
      const art =
        tmdb?.backdropUrl ||
        activeSlide.bannerImage ||
        activeSlide.coverImage?.extraLarge ||
        activeSlide.coverImage?.large ||
        null;
      if (art) {
        setAmbientArtwork({
          src: art,
          color: activeSlide.coverImage?.color,
          home: true,
        });
      }
      return () => setAmbientArtwork(null);
    }, [activeSlide, heroMedia, setAmbientArtwork])
  );

  // Auto-advance hero every 7.5s
  useEffect(() => {
    if (heroSlides.length <= 1) return;
    const timer = setInterval(() => {
      setHeroIndex((prev) => {
        const next = (prev + 1) % heroSlides.length;
        heroListRef.current?.scrollToIndex({ index: next, animated: true });
        return next;
      });
    }, 7500);
    return () => clearInterval(timer);
  }, [heroSlides.length]);

  const filteredLatest = useMemo(() => {
    const items = data?.latestEpisodes ?? [];
    if (episodeAudio === 'dub') {
      return items.filter((item) => (item.media.dubCount ?? 0) > 0);
    }
    if (episodeAudio === 'sub') {
      return items.filter((item) => (item.media.subCount ?? 0) > 0);
    }
    return items;
  }, [data?.latestEpisodes, episodeAudio]);

  const heroHeight = Math.round(Math.max(410, SCREEN_W * 1.05));
  const gridCardW = Math.floor((SCREEN_W - 28 - 22) / 3);

  const onHeroScrollEnd = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const idx = Math.round(e.nativeEvent.contentOffset.x / SCREEN_W);
    if (idx >= 0 && idx < heroSlides.length) {
      setHeroIndex(idx);
    }
  };

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: 'transparent' }}
      showsVerticalScrollIndicator={false}
      onScroll={(e) => onScrollY(e.nativeEvent.contentOffset.y)}
      scrollEventThrottle={16}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={() => loadData(true)}
          tintColor={palette.foreground}
        />
      }
    >
      {/* ============================================================
          HERO SPOTLIGHT CAROUSEL
         ============================================================ */}
      {loading && !data ? (
        <SkeletonBox style={{ width: SCREEN_W, height: heroHeight }} />
      ) : heroSlides.length > 0 ? (
        <View style={{ width: SCREEN_W, height: heroHeight, position: 'relative' }}>
          <FlatList
            ref={heroListRef}
            data={heroSlides}
            horizontal
            pagingEnabled
            showsHorizontalScrollIndicator={false}
            keyExtractor={(item) => String(item.id)}
            onMomentumScrollEnd={onHeroScrollEnd}
            getItemLayout={(_, index) => ({
              length: SCREEN_W,
              offset: SCREEN_W * index,
              index,
            })}
            renderItem={({ item: slide }) => {
              const tmdb = heroMedia[slide.id];
              const art =
                tmdb?.backdropUrl ||
                slide.bannerImage ||
                slide.coverImage?.extraLarge ||
                slide.coverImage?.large ||
                '';
              const displayTitle = getDisplayTitle(slide, settings.titleLanguage);
              const logoUrl = !failedLogos[slide.id] ? tmdb?.logoUrl : null;
              const ep = slide.subCount || 1;

              return (
                <View style={{ width: SCREEN_W, height: heroHeight, position: 'relative' }}>
                  {art ? (
                    <Image
                      source={{ uri: art }}
                      style={StyleSheet.absoluteFillObject}
                      resizeMode="cover"
                    />
                  ) : null}

                  {/* Top and Bottom Gradient Scrims matching kaizoku */}
                  <LinearGradient
                    colors={[
                      palette.isDark ? 'rgba(8,8,8,0.68)' : 'rgba(245,245,245,0.65)',
                      'transparent',
                    ]}
                    locations={[0, 0.36]}
                    style={StyleSheet.absoluteFillObject}
                  />
                  <LinearGradient
                    colors={[
                      'transparent',
                      palette.isDark ? 'rgba(8,8,8,0.52)' : 'rgba(245,245,245,0.6)',
                      palette.background,
                    ]}
                    locations={[0.3, 0.68, 0.98]}
                    style={StyleSheet.absoluteFillObject}
                  />

                  <View
                    style={[
                      styles.heroContent,
                      { paddingTop: Math.max(insets.top, 12) + 50 },
                    ]}
                  >
                    <TouchableOpacity
                      activeOpacity={0.88}
                      onPress={() =>
                        navigation.navigate('Info', { animeId: slide.id, previewAnime: slide })
                      }
                      style={{ alignItems: 'center' }}
                    >
                      {logoUrl ? (
                        <Image
                          source={{ uri: logoUrl }}
                          style={styles.heroLogo}
                          resizeMode="contain"
                          onError={() =>
                            setFailedLogos((prev) => ({ ...prev, [slide.id]: true }))
                          }
                        />
                      ) : (
                        <Text
                          numberOfLines={2}
                          style={[styles.heroTitle, { color: palette.foreground }]}
                        >
                          {displayTitle}
                        </Text>
                      )}
                    </TouchableOpacity>

                    {/* Metadata line */}
                    <View style={styles.heroMetaRow}>
                      {[
                        slide.seasonYear ? String(slide.seasonYear) : null,
                        slide.format ? formatMediaFormat(slide.format) : null,
                        slide.episodes
                          ? `${slide.episodes} episodes`
                          : `${slide.subCount || 12}+ episodes`,
                        slide.status ? formatMediaStatus(slide.status) : null,
                      ]
                        .filter(Boolean)
                        .map((part, idx) => (
                          <React.Fragment key={`${part}-${idx}`}>
                            {idx > 0 && (
                              <View
                                style={[
                                  styles.metaDivider,
                                  { backgroundColor: palette.mutedForeground },
                                ]}
                              />
                            )}
                            <Text style={[styles.heroMetaText, { color: palette.foreground }]}>
                              {part}
                            </Text>
                          </React.Fragment>
                        ))}
                    </View>

                    <Text
                      numberOfLines={2}
                      style={[styles.heroDesc, { color: palette.mutedForeground }]}
                    >
                      {stripHtml(slide.description)}
                    </Text>

                    <View style={styles.heroCtaRow}>
                      <TouchableOpacity
                        activeOpacity={0.86}
                        onPress={() => openWatch(slide, ep, settings.defaultAudio)}
                        style={[
                          styles.playCtaBtn,
                          {
                            backgroundColor: palette.isDark ? '#ffffff' : '#000000',
                          },
                        ]}
                      >
                        <Ionicons
                          name="play"
                          size={16}
                          color={palette.isDark ? '#000000' : '#ffffff'}
                        />
                        <Text
                          style={{
                            color: palette.isDark ? '#000000' : '#ffffff',
                            fontSize: 13.5,
                            fontWeight: '700',
                          }}
                        >
                          Play episode {ep}
                        </Text>
                      </TouchableOpacity>

                      <AddToListButton anime={slide} variant="icon" size={44} />
                    </View>
                  </View>
                </View>
              );
            }}
          />

          {/* Slide Dots */}
          <View style={styles.dotsRow}>
            {heroSlides.map((s, idx) => {
              const active = idx === heroIndex;
              return (
                <TouchableOpacity
                  key={s.id}
                  onPress={() => {
                    setHeroIndex(idx);
                    heroListRef.current?.scrollToIndex({ index: idx, animated: true });
                  }}
                  style={[
                    styles.dot,
                    {
                      width: active ? 20 : 7,
                      backgroundColor: active
                        ? palette.foreground
                        : palette.isDark
                          ? 'rgba(255,255,255,0.34)'
                          : 'rgba(0,0,0,0.28)',
                    },
                  ]}
                />
              );
            })}
          </View>
        </View>
      ) : null}

      {/* ============================================================
          MAIN CONTENT SHELVING
         ============================================================ */}
      <View style={styles.sectionsWrap}>
        {error ? (
          <KaizokuPanel style={styles.errorCard}>
            <View style={{ flex: 1 }}>
              <Text style={{ color: palette.foreground, fontSize: 13.5, fontWeight: '700' }}>
                Could not reach AniList GraphQL API
              </Text>
              <Text style={{ color: palette.mutedForeground, fontSize: 12, marginTop: 2 }}>
                {error}
              </Text>
            </View>
            <TouchableOpacity
              onPress={() => loadData(false)}
              style={[styles.retryBtn, { backgroundColor: palette.primary }]}
            >
              <Ionicons name="refresh" size={14} color={palette.primaryForeground} />
              <Text style={{ color: palette.primaryForeground, fontSize: 12, fontWeight: '700' }}>
                Retry
              </Text>
            </TouchableOpacity>
          </KaizokuPanel>
        ) : null}

        {/* Continue Watching */}
        {history.length > 0 && settings.showContinueWatching ? (
          <View style={styles.sectionBlock}>
            <TouchableOpacity
              activeOpacity={0.75}
              onPress={() => navigation.navigate('History')}
              style={styles.sectionHeader}
            >
              <Text style={[styles.sectionHeading, { color: palette.foreground }]}>
                Continue Watching
              </Text>
              <Ionicons name="chevron-forward" size={18} color={palette.foreground} />
            </TouchableOpacity>

            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={{ paddingHorizontal: 14, gap: 12 }}
            >
              {history.map((item) => (
                <HistoryCard
                  key={item.anime.id}
                  item={item}
                  onPress={() => openWatch(item.anime, item.episode, item.audio)}
                />
              ))}
            </ScrollView>
          </View>
        ) : null}

        {/* Latest Episodes (All | Sub | Dub SlidingPill + 3-col Grid) */}
        <View style={styles.sectionBlock}>
          <View style={[styles.sectionHeaderSpread, { paddingHorizontal: 14 }]}>
            <TouchableOpacity
              activeOpacity={0.75}
              onPress={() => navigation.navigate('Schedule')}
              style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}
            >
              <Text style={[styles.sectionHeading, { color: palette.foreground }]}>
                Latest Episodes
              </Text>
              <Ionicons name="chevron-forward" size={18} color={palette.foreground} />
            </TouchableOpacity>

            <SlidingPill
              compact
              value={episodeAudio}
              onChange={(v) => setEpisodeAudio(v as 'all' | 'sub' | 'dub')}
              options={[
                { key: 'all', label: 'All' },
                { key: 'sub', label: 'Sub' },
                { key: 'dub', label: 'Dub' },
              ]}
            />
          </View>

          <View style={{ paddingHorizontal: 14 }}>
            {loading && !data ? (
              <SectionSkeleton count={9} mode="grid" />
            ) : (
              <View style={styles.episodeGrid}>
                {filteredLatest.slice(0, 9).map((item) => {
                  const audio =
                    episodeAudio === 'dub'
                      ? 'dub'
                      : episodeAudio === 'sub'
                        ? 'sub'
                        : settings.defaultAudio;
                  return (
                    <AnimeCard
                      key={item.id}
                      anime={item.media}
                      episode={item.episode}
                      airingAt={item.airingAt}
                      audioFilter={episodeAudio}
                      linkToWatch
                      cardWidth={gridCardW}
                      onPress={() => openWatch(item.media, item.episode, audio)}
                    />
                  );
                })}
              </View>
            )}
          </View>
        </View>

        {/* Top Airing (Ranked 1–10 Shimmer Shelf) */}
        <View style={styles.sectionBlock}>
          <TouchableOpacity
            activeOpacity={0.75}
            onPress={() => navigation.navigate('Trending')}
            style={styles.sectionHeader}
          >
            <Text style={[styles.sectionHeading, { color: palette.foreground }]}>
              Top Airing
            </Text>
            <Ionicons name="chevron-forward" size={18} color={palette.foreground} />
          </TouchableOpacity>

          {loading && !data ? (
            <View style={{ paddingHorizontal: 14 }}>
              <SectionSkeleton count={6} mode="rail" />
            </View>
          ) : (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={{ paddingHorizontal: 14, gap: 12 }}
            >
              {data?.topAiring.map((anime, idx) => (
                <AnimeCard
                  key={anime.id}
                  anime={anime}
                  rank={idx + 1}
                  cardWidth={128}
                  onPress={() =>
                    navigation.navigate('Info', { animeId: anime.id, previewAnime: anime })
                  }
                />
              ))}
            </ScrollView>
          )}
        </View>

        {/* Upcoming Shelf */}
        <View style={styles.sectionBlock}>
          <TouchableOpacity
            activeOpacity={0.75}
            onPress={() =>
              navigation.navigate('Search', { status: 'NOT_YET_RELEASED' })
            }
            style={styles.sectionHeader}
          >
            <Text style={[styles.sectionHeading, { color: palette.foreground }]}>
              Upcoming
            </Text>
            <Ionicons name="chevron-forward" size={18} color={palette.foreground} />
          </TouchableOpacity>

          {loading && !data ? (
            <View style={{ paddingHorizontal: 14 }}>
              <SectionSkeleton count={6} mode="rail" />
            </View>
          ) : (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={{ paddingHorizontal: 14, gap: 12 }}
            >
              {data?.upcoming.map((anime) => (
                <AnimeCard
                  key={anime.id}
                  anime={anime}
                  cardWidth={128}
                  onPress={() =>
                    navigation.navigate('Info', { animeId: anime.id, previewAnime: anime })
                  }
                />
              ))}
            </ScrollView>
          )}
        </View>

        <SiteFooter />
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  heroContent: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    paddingHorizontal: 18,
    paddingBottom: 32,
    alignItems: 'center',
    gap: 9,
  },
  heroLogo: {
    width: Math.min(240, SCREEN_W * 0.72),
    height: 76,
  },
  heroTitle: {
    fontSize: 25,
    fontWeight: '800',
    letterSpacing: -0.7,
    textAlign: 'center',
    lineHeight: 29,
  },
  heroMetaRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  heroMetaText: {
    fontSize: 12.5,
    fontWeight: '600',
    opacity: 0.9,
  },
  metaDivider: {
    width: 1,
    height: 11,
    opacity: 0.4,
  },
  heroDesc: {
    fontSize: 12.5,
    lineHeight: 17.5,
    textAlign: 'center',
    maxWidth: 340,
  },
  heroCtaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    marginTop: 4,
  },
  playCtaBtn: {
    height: 44,
    paddingHorizontal: 22,
    borderRadius: 999,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  dotsRow: {
    position: 'absolute',
    bottom: 8,
    left: 0,
    right: 0,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
  },
  dot: {
    height: 4,
    borderRadius: 999,
  },
  sectionsWrap: {
    paddingTop: 12,
    gap: 28,
  },
  errorCard: {
    marginHorizontal: 14,
    padding: 14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  retryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 999,
  },
  sectionBlock: {
    gap: 12,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 14,
  },
  sectionHeaderSpread: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    flexWrap: 'wrap',
  },
  sectionHeading: {
    fontSize: 19,
    fontWeight: '800',
    letterSpacing: -0.4,
  },
  episodeGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 11,
  },
});
