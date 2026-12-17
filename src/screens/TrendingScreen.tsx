import React, { useEffect, useState } from 'react';
import {
  Image,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import { useNavigation } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  fetchSeasonalTrending,
  formatMediaFormat,
  getDisplayTitle,
  stripHtml,
} from '../api/anilist';
import { AddToListButton } from '../components/AddToListMenu';
import { KaizokuPanel } from '../components/kaizokuGlass';
import { SkeletonBox } from '../components/SectionSkeleton';
import { SiteFooter, useChrome } from '../components/SiteChrome';
import { SlidingPill } from '../components/ui/SlidingPill';
import { useApp } from '../context/AppContext';
import { getStatusDotHex, kaizoku_RADII } from '../theme/kaizokuTheme';
import type { AniListAnime, MediaSeason } from '../types/anime';

const SEASONS: Array<{ key: MediaSeason; label: string }> = [
  { key: 'WINTER', label: 'Winter' },
  { key: 'SPRING', label: 'Spring' },
  { key: 'SUMMER', label: 'Summer' },
  { key: 'FALL', label: 'Fall' },
];

const YEARS = [2027, 2026, 2025, 2024, 2023, 2022, 2021, 2020];

function getDefaultSeason(): MediaSeason {
  const m = new Date().getMonth();
  if (m < 3) return 'WINTER';
  if (m < 6) return 'SPRING';
  if (m < 9) return 'SUMMER';
  return 'FALL';
}

export function TrendingScreen() {
  const navigation = useNavigation<any>();
  const insets = useSafeAreaInsets();
  const { settings, palette } = useApp();
  const { onScrollY } = useChrome();

  const [season, setSeason] = useState<MediaSeason>(getDefaultSeason);
  const [year, setYear] = useState<number>(2026);
  const [items, setItems] = useState<AniListAnime[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    fetchSeasonalTrending(season, year, settings.adultContent)
      .then((res) => {
        if (!cancelled) setItems(res);
      })
      .catch(() => {
        if (!cancelled) setItems([]);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [season, year, settings.adultContent]);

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
          paddingHorizontal: 14,
          gap: 16,
        }}
      >
        <View>
          <Text style={[styles.pageTitle, { color: palette.foreground }]}>Trending</Text>
          <Text style={{ color: palette.mutedForeground, fontSize: 13, marginTop: 4 }}>
            Top seasonal anime ranked by AniList popularity
          </Text>
        </View>

        <View style={{ gap: 10 }}>
          <SlidingPill
            scrollable
            compact
            value={season}
            onChange={(s) => setSeason(s as MediaSeason)}
            options={SEASONS}
          />

          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={{ gap: 6 }}
          >
            {YEARS.map((y) => {
              const active = year === y;
              return (
                <TouchableOpacity
                  key={y}
                  activeOpacity={0.8}
                  onPress={() => setYear(y)}
                  style={[
                    styles.yearChip,
                    {
                      backgroundColor: active ? palette.primary : palette.glassFill,
                      borderColor: active ? palette.primary : palette.glassStroke,
                    },
                  ]}
                >
                  <Text
                    style={{
                      color: active ? palette.primaryForeground : palette.foreground,
                      fontSize: 12.5,
                      fontWeight: '700',
                    }}
                  >
                    {y}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </ScrollView>
        </View>

        {loading ? (
          <View style={{ gap: 12 }}>
            {Array.from({ length: 6 }).map((_, idx) => (
              <SkeletonBox
                key={idx}
                style={{ width: '100%', height: 194, borderRadius: kaizoku_RADII.panel }}
              />
            ))}
          </View>
        ) : items.length === 0 ? (
          <KaizokuPanel style={{ padding: 36, alignItems: 'center' }}>
            <Text style={{ color: palette.mutedForeground, fontSize: 13.5, textAlign: 'center' }}>
              No entries returned by AniList for {season} {year}. Try another season.
            </Text>
          </KaizokuPanel>
        ) : (
          <View style={{ gap: 12 }}>
            {items.map((anime) => {
              const title = getDisplayTitle(anime, settings.titleLanguage);
              const cover = anime.coverImage?.large || anime.coverImage?.medium || '';
              const dotHex = getStatusDotHex(anime.status, palette);

              return (
                <KaizokuPanel key={anime.id} style={styles.card}>
                  <TouchableOpacity
                    activeOpacity={0.84}
                    onPress={() =>
                      navigation.navigate('Info', { animeId: anime.id, previewAnime: anime })
                    }
                    style={styles.cardInner}
                  >
                    <Image
                      source={{ uri: cover }}
                      style={[styles.poster, { backgroundColor: palette.muted }]}
                      resizeMode="cover"
                    />

                    <View style={styles.cardBody}>
                      <View style={{ gap: 6 }}>
                        <View style={styles.cardHeader}>
                          <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 6, flex: 1 }}>
                            <View style={[styles.dot, { backgroundColor: dotHex }]} />
                            <Text
                              numberOfLines={2}
                              style={{
                                color: palette.foreground,
                                fontSize: 14.5,
                                fontWeight: '800',
                                lineHeight: 19,
                                flex: 1,
                              }}
                            >
                              {title}
                            </Text>
                          </View>
                          <AddToListButton anime={anime} variant="icon" size={30} />
                        </View>

                        <View style={styles.pillsRow}>
                          {anime.format ? (
                            <View style={[styles.metaPill, { backgroundColor: palette.secondary }]}>
                              <Text style={[styles.metaPillText, { color: palette.foreground }]}>
                                {formatMediaFormat(anime.format)}
                              </Text>
                            </View>
                          ) : null}
                          {anime.seasonYear ? (
                            <View style={[styles.metaPill, { backgroundColor: palette.secondary }]}>
                              <Text style={[styles.metaPillText, { color: palette.foreground }]}>
                                {anime.seasonYear}
                              </Text>
                            </View>
                          ) : null}
                          {anime.subCount ? (
                            <View style={[styles.metaPill, { backgroundColor: palette.secondary, flexDirection: 'row', gap: 3 }]}>
                              <MaterialCommunityIcons name="closed-caption" size={11} color={palette.foreground} />
                              <Text style={[styles.metaPillText, { color: palette.foreground }]}>
                                {anime.subCount}
                              </Text>
                            </View>
                          ) : null}
                          {anime.dubCount ? (
                            <View style={[styles.metaPill, { backgroundColor: palette.secondary, flexDirection: 'row', gap: 3 }]}>
                              <Ionicons name="mic" size={10} color={palette.foreground} />
                              <Text style={[styles.metaPillText, { color: palette.foreground }]}>
                                {anime.dubCount}
                              </Text>
                            </View>
                          ) : null}
                        </View>

                        <Text
                          numberOfLines={4}
                          style={{ color: palette.mutedForeground, fontSize: 11.5, lineHeight: 16 }}
                        >
                          {stripHtml(anime.description)}
                        </Text>
                      </View>

                      <View style={styles.cardFooter}>
                        {anime.averageScore ? (
                          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                            <Ionicons name="star" size={13} color="#fbbf24" />
                            <Text style={{ color: palette.foreground, fontSize: 12, fontWeight: '700' }}>
                              {(anime.averageScore / 10).toFixed(1)}
                            </Text>
                          </View>
                        ) : null}
                        {anime.popularity ? (
                          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                            <Ionicons name="people-outline" size={13} color={palette.mutedForeground} />
                            <Text style={{ color: palette.mutedForeground, fontSize: 12, fontWeight: '600' }}>
                              {anime.popularity.toLocaleString()}
                            </Text>
                          </View>
                        ) : null}
                      </View>
                    </View>
                  </TouchableOpacity>
                </KaizokuPanel>
              );
            })}
          </View>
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
  yearChip: {
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 999,
    borderWidth: 1,
  },
  card: {
    padding: 12,
  },
  cardInner: {
    flexDirection: 'row',
    gap: 12,
    minHeight: 176,
  },
  poster: {
    width: 118,
    aspectRatio: 2 / 3,
    borderRadius: kaizoku_RADII.control,
  },
  cardBody: {
    flex: 1,
    justifyContent: 'space-between',
    gap: 8,
  },
  cardHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 6,
  },
  dot: {
    width: 7,
    height: 7,
    borderRadius: 4,
    marginTop: 6,
  },
  pillsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 5,
  },
  metaPill: {
    paddingHorizontal: 8,
    paddingVertical: 2.5,
    borderRadius: 999,
    alignItems: 'center',
  },
  metaPillText: {
    fontSize: 10.5,
    fontWeight: '700',
  },
  cardFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
});
