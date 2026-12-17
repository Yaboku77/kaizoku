import React, { useEffect, useMemo, useState } from 'react';
import {
  Dimensions,
  Image,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useNavigation, useRoute } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  ANILIST_GENRES,
  ANILIST_TAGS,
  searchAnimeCatalog,
  searchCharacters,
  searchStaff,
} from '../api/anilist';
import { AnimeCard } from '../components/AnimeCard';
import { KaizokuPanel } from '../components/kaizokuGlass';
import { SectionSkeleton } from '../components/SectionSkeleton';
import { SiteFooter, useChrome } from '../components/SiteChrome';
import { SlidingPill } from '../components/ui/SlidingPill';
import { useApp } from '../context/AppContext';
import { kaizoku_RADII } from '../theme/kaizokuTheme';
import type {
  AniListAnime,
  CharacterSearchItem,
  MediaFormat,
  MediaSeason,
  MediaStatus,
  StaffSearchItem,
} from '../types/anime';

const { width: SCREEN_W } = Dimensions.get('window');

const FORMAT_OPTIONS: Array<{ value: MediaFormat; label: string }> = [
  { value: 'TV', label: 'TV Series' },
  { value: 'MOVIE', label: 'Movie' },
  { value: 'OVA', label: 'OVA' },
  { value: 'ONA', label: 'ONA' },
  { value: 'SPECIAL', label: 'Special' },
  { value: 'TV_SHORT', label: 'TV Short' },
  { value: 'MUSIC', label: 'Music' },
];

const STATUS_OPTIONS: Array<{ value: MediaStatus; label: string }> = [
  { value: 'RELEASING', label: 'Airing' },
  { value: 'FINISHED', label: 'Finished' },
  { value: 'NOT_YET_RELEASED', label: 'Upcoming' },
  { value: 'CANCELLED', label: 'Cancelled' },
  { value: 'HIATUS', label: 'Hiatus' },
];

const SORT_OPTIONS = [
  { value: 'TRENDING_DESC', label: 'Trending' },
  { value: 'POPULARITY_DESC', label: 'Most Popular' },
  { value: 'SCORE_DESC', label: 'Highest Score' },
  { value: 'FAVOURITES_DESC', label: 'Most Favorited' },
  { value: 'START_DATE_DESC', label: 'Newest First' },
  { value: 'START_DATE', label: 'Oldest First' },
  { value: 'TITLE_ROMAJI', label: 'Title (A–Z)' },
];

type PickerModalType = 'format' | 'status' | 'year' | 'sort' | 'season' | 'country' | 'score' | null;

export function SearchScreen() {
  const navigation = useNavigation<any>();
  const route = useRoute<any>();
  const insets = useSafeAreaInsets();
  const { settings, palette } = useApp();
  const { onScrollY } = useChrome();

  const [entity, setEntity] = useState<'anime' | 'staff' | 'characters'>('anime');
  const [searchText, setSearchText] = useState<string>(route.params?.query || '');
  const [genres, setGenres] = useState<string[]>(
    route.params?.genre ? [route.params.genre] : []
  );
  const [tags, setTags] = useState<string[]>([]);
  const [formats, setFormats] = useState<MediaFormat[]>([]);
  const [statuses, setStatuses] = useState<MediaStatus[]>(
    route.params?.status ? [route.params.status] : []
  );
  const [year, setYear] = useState<number | null>(null);
  const [season, setSeason] = useState<MediaSeason | null>(null);
  const [country, setCountry] = useState<string | null>(null);
  const [minScore, setMinScore] = useState<number | null>(null);
  const [sort, setSort] = useState<string>('TRENDING_DESC');

  const [openFilter, setOpenFilter] = useState<'genres' | 'tags' | null>(null);
  const [showMoreFilters, setShowMoreFilters] = useState(false);
  const [pickerModal, setPickerModal] = useState<PickerModalType>(null);

  const [animeResults, setAnimeResults] = useState<AniListAnime[]>([]);
  const [charResults, setCharResults] = useState<CharacterSearchItem[]>([]);
  const [staffResults, setStaffResults] = useState<StaffSearchItem[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (route.params?.query !== undefined) setSearchText(route.params.query);
    if (route.params?.genre) setGenres([route.params.genre]);
    if (route.params?.status) setStatuses([route.params.status]);
  }, [route.params?.query, route.params?.genre, route.params?.status]);

  const yearsList = useMemo(() => {
    const list: number[] = [];
    for (let y = 2027; y >= 1970; y--) list.push(y);
    return list;
  }, []);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    const timer = setTimeout(async () => {
      try {
        if (entity === 'anime') {
          const res = await searchAnimeCatalog({
            search: searchText,
            genres,
            tags,
            formats,
            statuses,
            seasonYear: year,
            season,
            countryOfOrigin: country,
            minScore,
            sort: searchText.trim() && sort === 'TRENDING_DESC' ? 'SEARCH_MATCH' : sort,
            isAdult: settings.adultContent,
          });
          if (!cancelled) setAnimeResults(res.items);
        } else if (entity === 'characters') {
          const res = await searchCharacters(searchText);
          if (!cancelled) setCharResults(res);
        } else {
          const res = await searchStaff(searchText);
          if (!cancelled) setStaffResults(res);
        }
      } catch {
        if (!cancelled) {
          setAnimeResults([]);
          setCharResults([]);
          setStaffResults([]);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }, 280);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [
    entity,
    searchText,
    genres,
    tags,
    formats,
    statuses,
    year,
    season,
    country,
    minScore,
    sort,
    settings.adultContent,
  ]);

  const toggleItem = <T extends string>(list: T[], setter: (next: T[]) => void, val: T) => {
    setter(list.includes(val) ? list.filter((x) => x !== val) : [...list, val]);
  };

  const resetAll = () => {
    setSearchText('');
    setGenres([]);
    setTags([]);
    setFormats([]);
    setStatuses([]);
    setYear(null);
    setSeason(null);
    setCountry(null);
    setMinScore(null);
    setSort('TRENDING_DESC');
    setOpenFilter(null);
  };

  const hasFilters =
    Boolean(searchText.trim()) ||
    genres.length > 0 ||
    tags.length > 0 ||
    formats.length > 0 ||
    statuses.length > 0 ||
    year !== null ||
    season !== null ||
    country !== null ||
    minScore !== null;

  const gridCardW = Math.floor((SCREEN_W - 28 - 22) / 3);

  const pickerOptions: Array<{ label: string; value: string | number | null; active: boolean; onSelect: () => void }> = useMemo(() => {
    if (pickerModal === 'format') {
      return [
        { label: 'All Formats', value: null, active: formats.length === 0, onSelect: () => setFormats([]) },
        ...FORMAT_OPTIONS.map((f) => ({
          label: f.label,
          value: f.value,
          active: formats[0] === f.value,
          onSelect: () => setFormats([f.value]),
        })),
      ];
    }
    if (pickerModal === 'status') {
      return [
        { label: 'Any Status', value: null, active: statuses.length === 0, onSelect: () => setStatuses([]) },
        ...STATUS_OPTIONS.map((s) => ({
          label: s.label,
          value: s.value,
          active: statuses[0] === s.value,
          onSelect: () => setStatuses([s.value]),
        })),
      ];
    }
    if (pickerModal === 'year') {
      return [
        { label: 'Any Year', value: null, active: year === null, onSelect: () => setYear(null) },
        ...yearsList.map((y) => ({
          label: String(y),
          value: y,
          active: year === y,
          onSelect: () => setYear(y),
        })),
      ];
    }
    if (pickerModal === 'sort') {
      return SORT_OPTIONS.map((s) => ({
        label: s.label,
        value: s.value,
        active: sort === s.value,
        onSelect: () => setSort(s.value),
      }));
    }
    if (pickerModal === 'season') {
      return [
        { label: 'Any Season', value: null, active: season === null, onSelect: () => setSeason(null) },
        ...(
          [
            ['WINTER', 'Winter'],
            ['SPRING', 'Spring'],
            ['SUMMER', 'Summer'],
            ['FALL', 'Fall'],
          ] as Array<[MediaSeason, string]>
        ).map(([val, lbl]) => ({
          label: lbl,
          value: val,
          active: season === val,
          onSelect: () => setSeason(val),
        })),
      ];
    }
    if (pickerModal === 'country') {
      return [
        { label: 'Any Country', value: null, active: country === null, onSelect: () => setCountry(null) },
        { label: 'Japan (JP)', value: 'JP', active: country === 'JP', onSelect: () => setCountry('JP') },
        { label: 'South Korea (KR)', value: 'KR', active: country === 'KR', onSelect: () => setCountry('KR') },
        { label: 'China (CN)', value: 'CN', active: country === 'CN', onSelect: () => setCountry('CN') },
      ];
    }
    if (pickerModal === 'score') {
      return [
        { label: 'Any Score', value: null, active: minScore === null, onSelect: () => setMinScore(null) },
        { label: '85%+ Masterpiece', value: 85, active: minScore === 85, onSelect: () => setMinScore(85) },
        { label: '75%+ Great', value: 75, active: minScore === 75, onSelect: () => setMinScore(75) },
        { label: '65%+ Good', value: 65, active: minScore === 65, onSelect: () => setMinScore(65) },
      ];
    }
    return [];
  }, [pickerModal, formats, statuses, year, yearsList, sort, season, country, minScore]);

  return (
    <View style={{ flex: 1, backgroundColor: 'transparent' }}>
      <ScrollView
        style={{ flex: 1 }}
        showsVerticalScrollIndicator={false}
        onScroll={(e) => onScrollY(e.nativeEvent.contentOffset.y)}
        scrollEventThrottle={16}
        keyboardShouldPersistTaps="handled"
      >
        <View
          style={{
            paddingTop: Math.max(insets.top, 12) + 56,
            paddingHorizontal: 14,
            gap: 14,
          }}
        >
          <View>
            <Text style={[styles.pageTitle, { color: palette.foreground }]}>Explore</Text>
            <Text style={{ color: palette.mutedForeground, fontSize: 13, marginTop: 4 }}>
              Filter AniList catalog across Anime, Staff, and Characters
            </Text>
          </View>

          <SlidingPill
            compact
            value={entity}
            onChange={(v) => setEntity(v as 'anime' | 'staff' | 'characters')}
            options={[
              { key: 'anime', label: 'Anime' },
              { key: 'staff', label: 'Staff' },
              { key: 'characters', label: 'Characters' },
            ]}
          />

          {/* Filter Panel */}
          <KaizokuPanel style={{ padding: 12, gap: 10 }}>
            <View
              style={[
                styles.searchWrap,
                { backgroundColor: palette.secondary, borderColor: palette.border },
              ]}
            >
              <Ionicons name="search" size={16} color={palette.mutedForeground} />
              <TextInput
                value={searchText}
                onChangeText={setSearchText}
                placeholder={`Search ${entity}...`}
                placeholderTextColor={palette.mutedForeground}
                style={{ flex: 1, color: palette.foreground, fontSize: 13.5, height: 40 }}
              />
              {searchText ? (
                <TouchableOpacity onPress={() => setSearchText('')}>
                  <Ionicons name="close-circle" size={17} color={palette.mutedForeground} />
                </TouchableOpacity>
              ) : null}
            </View>

            {entity === 'anime' && (
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={{ gap: 6, alignItems: 'center' }}
              >
                <TouchableOpacity
                  onPress={() => setOpenFilter(openFilter === 'genres' ? null : 'genres')}
                  style={[
                    styles.filterPill,
                    {
                      backgroundColor:
                        genres.length || openFilter === 'genres'
                          ? palette.primary
                          : palette.secondary,
                    },
                  ]}
                >
                  <Text
                    style={{
                      color:
                        genres.length || openFilter === 'genres'
                          ? palette.primaryForeground
                          : palette.foreground,
                      fontSize: 12,
                      fontWeight: '700',
                    }}
                  >
                    Genres{genres.length ? ` (${genres.length})` : ''}
                  </Text>
                  <Ionicons
                    name={openFilter === 'genres' ? 'chevron-up' : 'chevron-down'}
                    size={13}
                    color={
                      genres.length || openFilter === 'genres'
                        ? palette.primaryForeground
                        : palette.foreground
                    }
                  />
                </TouchableOpacity>

                <TouchableOpacity
                  onPress={() => setOpenFilter(openFilter === 'tags' ? null : 'tags')}
                  style={[
                    styles.filterPill,
                    {
                      backgroundColor:
                        tags.length || openFilter === 'tags' ? palette.primary : palette.secondary,
                    },
                  ]}
                >
                  <Text
                    style={{
                      color:
                        tags.length || openFilter === 'tags'
                          ? palette.primaryForeground
                          : palette.foreground,
                      fontSize: 12,
                      fontWeight: '700',
                    }}
                  >
                    Tags{tags.length ? ` (${tags.length})` : ''}
                  </Text>
                  <Ionicons
                    name={openFilter === 'tags' ? 'chevron-up' : 'chevron-down'}
                    size={13}
                    color={
                      tags.length || openFilter === 'tags'
                        ? palette.primaryForeground
                        : palette.foreground
                    }
                  />
                </TouchableOpacity>

                <TouchableOpacity
                  onPress={() => setPickerModal('format')}
                  style={[styles.filterPill, { backgroundColor: formats[0] ? palette.primary : palette.secondary }]}
                >
                  <Text style={{ color: formats[0] ? palette.primaryForeground : palette.foreground, fontSize: 12, fontWeight: '700' }}>
                    {formats[0] ? FORMAT_OPTIONS.find((f) => f.value === formats[0])?.label : 'Format'}
                  </Text>
                  <Ionicons name="chevron-down" size={13} color={formats[0] ? palette.primaryForeground : palette.foreground} />
                </TouchableOpacity>

                <TouchableOpacity
                  onPress={() => setPickerModal('status')}
                  style={[styles.filterPill, { backgroundColor: statuses[0] ? palette.primary : palette.secondary }]}
                >
                  <Text style={{ color: statuses[0] ? palette.primaryForeground : palette.foreground, fontSize: 12, fontWeight: '700' }}>
                    {statuses[0] ? STATUS_OPTIONS.find((s) => s.value === statuses[0])?.label : 'Status'}
                  </Text>
                  <Ionicons name="chevron-down" size={13} color={statuses[0] ? palette.primaryForeground : palette.foreground} />
                </TouchableOpacity>

                <TouchableOpacity
                  onPress={() => setPickerModal('year')}
                  style={[styles.filterPill, { backgroundColor: year ? palette.primary : palette.secondary }]}
                >
                  <Text style={{ color: year ? palette.primaryForeground : palette.foreground, fontSize: 12, fontWeight: '700' }}>
                    {year ? String(year) : 'Year'}
                  </Text>
                  <Ionicons name="chevron-down" size={13} color={year ? palette.primaryForeground : palette.foreground} />
                </TouchableOpacity>

                <TouchableOpacity
                  onPress={() => setPickerModal('sort')}
                  style={[styles.filterPill, { backgroundColor: palette.secondary }]}
                >
                  <Text style={{ color: palette.foreground, fontSize: 12, fontWeight: '700' }}>
                    {SORT_OPTIONS.find((s) => s.value === sort)?.label || 'Sort'}
                  </Text>
                  <Ionicons name="chevron-down" size={13} color={palette.foreground} />
                </TouchableOpacity>

                <TouchableOpacity
                  onPress={() => setShowMoreFilters((v) => !v)}
                  style={[styles.filterPill, { backgroundColor: showMoreFilters ? palette.primary : palette.secondary }]}
                >
                  <Ionicons name="options-outline" size={13} color={showMoreFilters ? palette.primaryForeground : palette.foreground} />
                  <Text style={{ color: showMoreFilters ? palette.primaryForeground : palette.foreground, fontSize: 12, fontWeight: '700' }}>
                    More
                  </Text>
                </TouchableOpacity>

                {hasFilters && (
                  <TouchableOpacity
                    onPress={resetAll}
                    style={[styles.filterPill, { backgroundColor: 'rgba(239,68,68,0.16)' }]}
                  >
                    <Ionicons name="refresh" size={13} color="#f87171" />
                    <Text style={{ color: '#f87171', fontSize: 12, fontWeight: '700' }}>Reset</Text>
                  </TouchableOpacity>
                )}
              </ScrollView>
            )}

            {entity === 'anime' && openFilter === 'genres' && (
              <View style={[styles.chipDrawer, { borderTopColor: palette.border }]}>
                {ANILIST_GENRES.map((g) => {
                  const active = genres.includes(g);
                  return (
                    <TouchableOpacity
                      key={g}
                      onPress={() => toggleItem(genres, setGenres, g)}
                      style={[
                        styles.drawerChip,
                        { backgroundColor: active ? palette.primary : palette.secondary },
                      ]}
                    >
                      <Text
                        style={{
                          color: active ? palette.primaryForeground : palette.mutedForeground,
                          fontSize: 11.5,
                          fontWeight: '700',
                        }}
                      >
                        {g}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            )}

            {entity === 'anime' && openFilter === 'tags' && (
              <View style={[styles.chipDrawer, { borderTopColor: palette.border }]}>
                {ANILIST_TAGS.map((t) => {
                  const active = tags.includes(t);
                  return (
                    <TouchableOpacity
                      key={t}
                      onPress={() => toggleItem(tags, setTags, t)}
                      style={[
                        styles.drawerChip,
                        { backgroundColor: active ? palette.primary : palette.secondary },
                      ]}
                    >
                      <Text
                        style={{
                          color: active ? palette.primaryForeground : palette.mutedForeground,
                          fontSize: 11.5,
                          fontWeight: '700',
                        }}
                      >
                        {t}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            )}

            {entity === 'anime' && showMoreFilters && (
              <View style={[styles.chipDrawer, { borderTopColor: palette.border }]}>
                <TouchableOpacity
                  onPress={() => setPickerModal('season')}
                  style={[styles.filterPill, { backgroundColor: season ? palette.primary : palette.secondary }]}
                >
                  <Text style={{ color: season ? palette.primaryForeground : palette.foreground, fontSize: 12, fontWeight: '700' }}>
                    {season || 'Any Season'}
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  onPress={() => setPickerModal('country')}
                  style={[styles.filterPill, { backgroundColor: country ? palette.primary : palette.secondary }]}
                >
                  <Text style={{ color: country ? palette.primaryForeground : palette.foreground, fontSize: 12, fontWeight: '700' }}>
                    {country || 'Any Country'}
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  onPress={() => setPickerModal('score')}
                  style={[styles.filterPill, { backgroundColor: minScore ? palette.primary : palette.secondary }]}
                >
                  <Text style={{ color: minScore ? palette.primaryForeground : palette.foreground, fontSize: 12, fontWeight: '700' }}>
                    {minScore ? `${minScore}%+` : 'Any Score'}
                  </Text>
                </TouchableOpacity>
              </View>
            )}
          </KaizokuPanel>

          {/* Results Grid */}
          {loading ? (
            <SectionSkeleton count={9} mode="grid" />
          ) : entity === 'anime' ? (
            animeResults.length === 0 ? (
              <KaizokuPanel style={{ padding: 36, alignItems: 'center' }}>
                <Text style={{ color: palette.mutedForeground, fontSize: 13.5 }}>
                  No anime matched your filter criteria.
                </Text>
              </KaizokuPanel>
            ) : (
              <View style={styles.grid}>
                {animeResults.map((anime) => (
                  <AnimeCard
                    key={anime.id}
                    anime={anime}
                    cardWidth={gridCardW}
                    onPress={() =>
                      navigation.navigate('Info', { animeId: anime.id, previewAnime: anime })
                    }
                  />
                ))}
              </View>
            )
          ) : entity === 'characters' ? (
            <View style={styles.grid}>
              {charResults.map((ch) => {
                const firstMedia = ch.media?.nodes?.[0];
                return (
                  <TouchableOpacity
                    key={ch.id}
                    activeOpacity={0.84}
                    onPress={() =>
                      firstMedia && navigation.navigate('Info', { animeId: firstMedia.id })
                    }
                    style={{ width: gridCardW, gap: 6 }}
                  >
                    <Image
                      source={{ uri: ch.image?.large || ch.image?.medium || '' }}
                      style={[styles.personPoster, { backgroundColor: palette.muted }]}
                      resizeMode="cover"
                    />
                    <Text numberOfLines={1} style={{ color: palette.foreground, fontSize: 12.5, fontWeight: '700' }}>
                      {settings.characterLanguage === 'native' && ch.name.native
                        ? ch.name.native
                        : ch.name.full}
                    </Text>
                    {firstMedia ? (
                      <Text numberOfLines={1} style={{ color: palette.mutedForeground, fontSize: 11 }}>
                        {firstMedia.title.english || firstMedia.title.romaji}
                      </Text>
                    ) : null}
                  </TouchableOpacity>
                );
              })}
            </View>
          ) : (
            <View style={styles.grid}>
              {staffResults.map((st) => (
                <KaizokuPanel key={st.id} style={{ width: gridCardW, padding: 8, gap: 6 }}>
                  <Image
                    source={{ uri: st.image?.large || st.image?.medium || '' }}
                    style={[styles.personPoster, { backgroundColor: palette.muted, borderRadius: 10 }]}
                    resizeMode="cover"
                  />
                  <Text numberOfLines={1} style={{ color: palette.foreground, fontSize: 12.5, fontWeight: '700' }}>
                    {st.name.full}
                  </Text>
                  {st.primaryOccupations?.[0] ? (
                    <Text numberOfLines={1} style={{ color: palette.mutedForeground, fontSize: 11 }}>
                      {st.primaryOccupations.slice(0, 2).join(', ')}
                    </Text>
                  ) : null}
                </KaizokuPanel>
              ))}
            </View>
          )}
        </View>

        <SiteFooter />
      </ScrollView>

      {/* Filter option picker modal */}
      <Modal
        visible={Boolean(pickerModal)}
        transparent
        animationType="fade"
        statusBarTranslucent
        onRequestClose={() => setPickerModal(null)}
      >
        <View style={styles.modalBackdrop}>
          <Pressable style={StyleSheet.absoluteFill} onPress={() => setPickerModal(null)} />
          <View
            style={[
              styles.pickerCard,
              { backgroundColor: palette.popover, borderColor: palette.glassStroke },
            ]}
          >
            <ScrollView style={{ maxHeight: 360 }} showsVerticalScrollIndicator={false}>
              {pickerOptions.map((opt) => (
                <TouchableOpacity
                  key={opt.label}
                  onPress={() => {
                    opt.onSelect();
                    setPickerModal(null);
                  }}
                  style={[
                    styles.pickerRow,
                    opt.active && { backgroundColor: palette.accent },
                  ]}
                >
                  <Text
                    style={{
                      color: palette.foreground,
                      fontSize: 14,
                      fontWeight: opt.active ? '800' : '500',
                    }}
                  >
                    {opt.label}
                  </Text>
                  {opt.active ? <Ionicons name="checkmark" size={17} color={palette.foreground} /> : null}
                </TouchableOpacity>
              ))}
            </ScrollView>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  pageTitle: {
    fontSize: 30,
    fontWeight: '800',
    letterSpacing: -1,
  },
  searchWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 14,
  },
  filterPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    borderRadius: 999,
    paddingHorizontal: 13,
    paddingVertical: 8,
  },
  chipDrawer: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    paddingTop: 10,
    borderTopWidth: 1,
  },
  drawerChip: {
    borderRadius: 999,
    paddingHorizontal: 11,
    paddingVertical: 6,
  },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 11,
  },
  personPoster: {
    width: '100%',
    aspectRatio: 2 / 3,
    borderRadius: kaizoku_RADII.control,
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.58)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
  },
  pickerCard: {
    width: '100%',
    maxWidth: 300,
    borderRadius: kaizoku_RADII.panel,
    borderWidth: 1,
    padding: 8,
    overflow: 'hidden',
  },
  pickerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderRadius: 12,
  },
});
