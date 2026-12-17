import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Dimensions,
  Image,
  Linking,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { useFocusEffect, useNavigation, useRoute } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  fetchAnimeDetail,
  formatMediaFormat,
  formatMediaStatus,
  getDisplayTitle,
  stripHtml,
} from '../api/anilist';
import { fetchTmdbEnrichment } from '../api/tmdb';
import { AddToListButton } from '../components/AddToListMenu';
import { AnimeCard } from '../components/AnimeCard';
import { KaizokuPanel } from '../components/kaizokuGlass';
import { SkeletonBox } from '../components/SectionSkeleton';
import { SiteFooter, useChrome } from '../components/SiteChrome';
import { SlidingPill } from '../components/ui/SlidingPill';
import { useApp } from '../context/AppContext';
import { usePlayer } from '../context/PlayerContext';
import { getStatusDotHex, kaizoku_RADII } from '../theme/kaizokuTheme';
import type { AniListAnime, TmdbAnimeEnrichment } from '../types/anime';

const { width: SCREEN_W } = Dimensions.get('window');

type InfoTab = 'overview' | 'episodes' | 'cast' | 'artwork' | 'recommended';

export function InfoScreen() {
  const navigation = useNavigation<any>();
  const route = useRoute<any>();
  const insets = useSafeAreaInsets();
  const animeId = Number(route.params?.animeId);
  const previewAnime: AniListAnime | undefined = route.params?.previewAnime;

  const {
    settings,
    palette,
    setAmbientArtwork,
    setTrailerAnime,
    openListEditor,
    history,
  } = useApp();
  const { openWatch } = usePlayer();
  const { onScrollY } = useChrome();

  const [anime, setAnime] = useState<AniListAnime | null>(previewAnime || null);
  const [tmdb, setTmdb] = useState<TmdbAnimeEnrichment | null>(null);
  const [loading, setLoading] = useState(!previewAnime);
  const [tab, setTab] = useState<InfoTab>('overview');
  const [expandedSynopsis, setExpandedSynopsis] = useState(false);

  const [epSort, setEpSort] = useState<'asc' | 'desc'>('asc');
  const [hideSpoilers, setHideSpoilers] = useState(settings.spoilerProtection);
  const [epRangeIdx, setEpRangeIdx] = useState(0);
  const [artworkFilter, setArtworkFilter] = useState<'all' | 'backdrops' | 'posters' | 'logos'>('all');
  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null);

  useEffect(() => {
    setTab('overview');
    setExpandedSynopsis(false);
    setEpRangeIdx(0);
    setHideSpoilers(settings.spoilerProtection);
  }, [animeId, settings.spoilerProtection]);

  useEffect(() => {
    if (!animeId) return;
    let cancelled = false;
    if (!previewAnime) setLoading(true);
    setTmdb(null);
    fetchAnimeDetail(animeId)
      .then((res) => {
        if (!cancelled) {
          setAnime(res);
          void fetchTmdbEnrichment(res, true).then((tmdbData) => {
            if (!cancelled) setTmdb(tmdbData);
          });
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [animeId]);

  useFocusEffect(
    useCallback(() => {
      if (!anime) return;
      const art =
        tmdb?.backdropUrl ||
        anime.bannerImage ||
        anime.coverImage?.extraLarge ||
        anime.coverImage?.large ||
        null;
      setAmbientArtwork(
        art ? { src: art, color: anime.coverImage?.color, home: false } : null
      );
      return () => setAmbientArtwork(null);
    }, [anime, tmdb?.backdropUrl, setAmbientArtwork])
  );

  const totalEpisodes = useMemo(() => {
    if (!anime) return 12;
    return tmdb?.episodeCount || anime.episodes || anime.subCount || 12;
  }, [anime, tmdb?.episodeCount]);

  const episodeRanges = useMemo(() => {
    const chunk = 24;
    const out: Array<{ label: string; start: number; end: number }> = [];
    for (let s = 1; s <= totalEpisodes; s += chunk) {
      const e = Math.min(totalEpisodes, s + chunk - 1);
      out.push({ label: `${s}–${e}`, start: s, end: e });
    }
    return out;
  }, [totalEpisodes]);

  const visibleEpisodes = useMemo(() => {
    const range = episodeRanges[epRangeIdx] || { start: 1, end: totalEpisodes };
    const list: number[] = [];
    for (let n = range.start; n <= range.end; n++) list.push(n);
    return epSort === 'desc' ? list.reverse() : list;
  }, [episodeRanges, epRangeIdx, epSort, totalEpisodes]);

  if (loading) {
    return (
      <View style={{ flex: 1, paddingTop: Math.max(insets.top, 12) + 56, paddingHorizontal: 14, gap: 16 }}>
        <SkeletonBox style={{ width: '100%', height: 240, borderRadius: kaizoku_RADII.panel }} />
        <SkeletonBox style={{ width: '100%', height: 150, borderRadius: kaizoku_RADII.panel }} />
      </View>
    );
  }

  if (!anime) {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 }}>
        <Text style={{ color: palette.mutedForeground, fontSize: 14 }}>
          Could not load anime details from AniList.
        </Text>
      </View>
    );
  }

  const title = getDisplayTitle(anime, settings.titleLanguage);
  const banner =
    tmdb?.backdropUrl ||
    anime.bannerImage ||
    anime.coverImage?.extraLarge ||
    anime.coverImage?.large ||
    '';
  const cover = anime.coverImage?.extraLarge || anime.coverImage?.large || '';
  const watchedUpTo = history.find((h) => h.anime.id === anime.id)?.episode ?? 0;
  const recommendations =
    anime.recommendations?.nodes
      .map((n) => n.mediaRecommendation)
      .filter((x): x is AniListAnime => Boolean(x)) ?? [];
  const gridCardW = Math.floor((SCREEN_W - 28 - 22) / 3);
  const dotHex = getStatusDotHex(anime.status, palette);

  return (
    <View style={{ flex: 1, backgroundColor: 'transparent' }}>
      <ScrollView
        style={{ flex: 1 }}
        showsVerticalScrollIndicator={false}
        onScroll={(e) => onScrollY(e.nativeEvent.contentOffset.y)}
        scrollEventThrottle={16}
      >
        {/* Top Banner */}
        <View style={{ width: SCREEN_W, height: 270, position: 'relative' }}>
          {banner ? (
            <Image
              source={{ uri: banner }}
              style={[StyleSheet.absoluteFillObject, { opacity: 0.62 }]}
              resizeMode="cover"
            />
          ) : null}
          <LinearGradient
            colors={[
              palette.isDark ? 'rgba(8,8,8,0.62)' : 'rgba(245,245,245,0.5)',
              'transparent',
              palette.background,
            ]}
            locations={[0, 0.4, 1]}
            style={StyleSheet.absoluteFillObject}
          />
        </View>

        {/* Hero Info (Centered mobile layout matching kaizoku) */}
        <View style={{ marginTop: -120, paddingHorizontal: 14, alignItems: 'center', gap: 14 }}>
          <View
            style={[
              styles.posterWrap,
              { backgroundColor: palette.muted, borderColor: palette.glassStroke },
            ]}
          >
            {cover ? (
              <Image source={{ uri: cover }} style={StyleSheet.absoluteFillObject} resizeMode="cover" />
            ) : null}
          </View>

          {tmdb?.logoUrl ? (
            <View style={{ alignItems: 'center', gap: 4 }}>
              <Image source={{ uri: tmdb.logoUrl }} style={styles.logoImg} resizeMode="contain" />
              <Text style={{ color: palette.mutedForeground, fontSize: 12.5, fontWeight: '600' }}>
                {title}
              </Text>
            </View>
          ) : (
            <Text style={[styles.heroTitle, { color: palette.foreground }]}>{title}</Text>
          )}

          {/* Metadata line */}
          <View style={styles.metaLine}>
            {anime.seasonYear ? (
              <Text style={[styles.metaItem, { color: palette.foreground }]}>{anime.seasonYear}</Text>
            ) : null}
            {anime.format ? (
              <Text style={[styles.metaItem, { color: palette.foreground }]}>
                |  {formatMediaFormat(anime.format)}
              </Text>
            ) : null}
            <Text style={[styles.metaItem, { color: palette.foreground }]}>
              |  {totalEpisodes} episodes
            </Text>
            {anime.status ? (
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
                <Text style={[styles.metaItem, { color: palette.foreground }]}>|</Text>
                <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: dotHex }} />
                <Text style={[styles.metaItem, { color: palette.foreground }]}>
                  {formatMediaStatus(anime.status)}
                </Text>
              </View>
            ) : null}
            {anime.averageScore ? (
              <Text style={[styles.metaItem, { color: palette.foreground }]}>
                |  ★ {(anime.averageScore / 10).toFixed(1)}
              </Text>
            ) : null}
          </View>

          {/* Sub / Dub / Genre pills */}
          <View style={styles.pillsWrap}>
            {anime.subCount ? (
              <View style={[styles.pillBadge, { backgroundColor: palette.glassFill, borderColor: palette.glassStroke }]}>
                <MaterialCommunityIcons name="closed-caption" size={12} color={palette.foreground} />
                <Text style={[styles.pillText, { color: palette.foreground }]}>
                  {anime.subCount} Sub
                </Text>
              </View>
            ) : null}
            {anime.dubCount ? (
              <View style={[styles.pillBadge, { backgroundColor: palette.glassFill, borderColor: palette.glassStroke }]}>
                <Ionicons name="mic" size={11} color={palette.foreground} />
                <Text style={[styles.pillText, { color: palette.foreground }]}>
                  {anime.dubCount} Dub
                </Text>
              </View>
            ) : null}
            {anime.genres?.slice(0, 4).map((g) => (
              <TouchableOpacity
                key={g}
                onPress={() => navigation.navigate('Search', { genre: g })}
                style={[styles.pillBadge, { backgroundColor: palette.glassFill, borderColor: palette.glassStroke }]}
              >
                <Text style={[styles.pillText, { color: palette.foreground }]}>{g}</Text>
              </TouchableOpacity>
            ))}
          </View>

          {/* Action Buttons */}
          <View style={styles.actionsRow}>
            <TouchableOpacity
              activeOpacity={0.86}
              onPress={() => openWatch(anime, watchedUpTo || 1, settings.defaultAudio)}
              style={[styles.playCta, { backgroundColor: '#ffffff' }]}
            >
              <Ionicons name="play" size={16} color="#080808" />
              <Text style={{ color: '#080808', fontSize: 13.5, fontWeight: '800' }}>
                {watchedUpTo ? `Resume EP ${watchedUpTo}` : 'Play EP 1'}
              </Text>
            </TouchableOpacity>

            <AddToListButton anime={anime} variant="pill" />

            <TouchableOpacity
              activeOpacity={0.8}
              onPress={() => openListEditor(anime)}
              style={[styles.glassCta, { backgroundColor: palette.glassFill, borderColor: palette.glassStroke }]}
            >
              <Ionicons name="star-outline" size={15} color={palette.foreground} />
              <Text style={{ color: palette.foreground, fontSize: 13, fontWeight: '700' }}>Rate</Text>
            </TouchableOpacity>

            {anime.trailer?.id ? (
              <TouchableOpacity
                activeOpacity={0.8}
                onPress={() => setTrailerAnime(anime)}
                style={[styles.glassCta, { backgroundColor: palette.glassFill, borderColor: palette.glassStroke }]}
              >
                <Ionicons name="film-outline" size={15} color={palette.foreground} />
                <Text style={{ color: palette.foreground, fontSize: 13, fontWeight: '700' }}>Trailer</Text>
              </TouchableOpacity>
            ) : null}
          </View>

          {/* Expandable Synopsis */}
          <View style={{ width: '100%', gap: 6 }}>
            <Text
              numberOfLines={expandedSynopsis ? undefined : 3}
              style={{ color: palette.mutedForeground, fontSize: 13, lineHeight: 19 }}
            >
              {stripHtml(anime.description)}
            </Text>
            <TouchableOpacity
              onPress={() => setExpandedSynopsis((v) => !v)}
              style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}
            >
              <Text style={{ color: palette.foreground, fontSize: 12.5, fontWeight: '700' }}>
                {expandedSynopsis ? 'Show less' : 'Read more'}
              </Text>
              <Ionicons
                name={expandedSynopsis ? 'chevron-up' : 'chevron-down'}
                size={14}
                color={palette.foreground}
              />
            </TouchableOpacity>
          </View>

          {/* 5-Tab SlidingPill Bar */}
          <View style={{ width: '100%' }}>
            <SlidingPill
              scrollable
              compact
              value={tab}
              onChange={(t) => setTab(t as InfoTab)}
              options={[
                { key: 'overview', label: 'Overview' },
                { key: 'episodes', label: `Episodes (${totalEpisodes})` },
                { key: 'cast', label: 'Cast' },
                { key: 'artwork', label: 'Artwork' },
                { key: 'recommended', label: 'Recommended' },
              ]}
            />
          </View>
        </View>

        {/* Tab Body */}
        <View style={{ paddingHorizontal: 14, paddingTop: 18, gap: 18 }}>
          {tab === 'overview' && (
            <View style={{ gap: 18 }}>
              <KaizokuPanel style={{ padding: 16, gap: 10 }}>
                <Text style={{ color: palette.foreground, fontSize: 15.5, fontWeight: '800' }}>
                  Details
                </Text>
                {[
                  ['Format', formatMediaFormat(anime.format)],
                  ['Status', formatMediaStatus(anime.status)],
                  ['Season', `${anime.season || '—'} ${anime.seasonYear || ''}`.trim()],
                  ['Duration', anime.duration ? `${anime.duration} min` : '24 min'],
                  ['Studios', anime.studios?.nodes.map((s) => s.name).join(', ') || '—'],
                  ['Popularity', anime.popularity?.toLocaleString() || '—'],
                  ['Source', anime.source?.toLowerCase().replace(/_/g, ' ') || '—'],
                ].map(([label, val]) => (
                  <View key={label} style={styles.detailRow}>
                    <Text style={{ color: palette.mutedForeground, fontSize: 12.5 }}>{label}</Text>
                    <Text
                      style={{ color: palette.foreground, fontSize: 12.5, fontWeight: '700', textAlign: 'right', flex: 1, paddingLeft: 12 }}
                    >
                      {val}
                    </Text>
                  </View>
                ))}

                {anime.tags && anime.tags.length > 0 ? (
                  <View style={{ paddingTop: 10, borderTopWidth: 1, borderTopColor: palette.border, gap: 8 }}>
                    <Text style={{ color: palette.mutedForeground, fontSize: 12, fontWeight: '700' }}>
                      Tags
                    </Text>
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                      {anime.tags
                        .filter((t) => !settings.spoilerProtection || !t.isMediaSpoiler)
                        .slice(0, 12)
                        .map((t) => (
                          <View
                            key={t.id}
                            style={[styles.tagChip, { backgroundColor: palette.secondary }]}
                          >
                            <Text style={{ color: palette.foreground, fontSize: 11, fontWeight: '600' }}>
                              {t.name} {t.rank ? `· ${t.rank}%` : ''}
                            </Text>
                          </View>
                        ))}
                    </View>
                  </View>
                ) : null}
              </KaizokuPanel>

              {(() => {
                const releasedEdges = (anime.relations?.edges || []).filter(
                  (edge) => edge.node?.status !== 'NOT_YET_RELEASED'
                );
                return releasedEdges.length > 0 ? (
                  <View style={{ gap: 10 }}>
                    <Text style={[styles.subHeading, { color: palette.foreground }]}>Relations</Text>
                    <View style={{ gap: 10 }}>
                      {releasedEdges.slice(0, 8).map((edge) => {
                        const relTitle = getDisplayTitle(edge.node, settings.titleLanguage);
                        return (
                          <KaizokuPanel key={`${edge.relationType}-${edge.node.id}`} style={{ padding: 10 }}>
                            <TouchableOpacity
                              activeOpacity={0.82}
                              onPress={() =>
                                navigation.push('Info', {
                                  animeId: edge.node.id,
                                  previewAnime: edge.node,
                                })
                              }
                              style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}
                            >
                              <Image
                                source={{
                                  uri:
                                    edge.node.coverImage?.medium ||
                                    edge.node.coverImage?.large ||
                                    '',
                                }}
                                style={[styles.relThumb, { backgroundColor: palette.muted }]}
                                resizeMode="cover"
                              />
                              <View style={{ flex: 1, gap: 3 }}>
                                <Text style={{ color: palette.mutedForeground, fontSize: 10.5, fontWeight: '700', textTransform: 'uppercase' }}>
                                  {edge.relationType.replace(/_/g, ' ')}
                                </Text>
                                <Text numberOfLines={2} style={{ color: palette.foreground, fontSize: 13.5, fontWeight: '700' }}>
                                  {relTitle}
                                </Text>
                                <Text style={{ color: palette.mutedForeground, fontSize: 11.5 }}>
                                  {formatMediaFormat(edge.node.format)}
                                </Text>
                              </View>
                            </TouchableOpacity>
                          </KaizokuPanel>
                        );
                      })}
                    </View>
                  </View>
                ) : null;
              })()}
            </View>
          )}

          {tab === 'episodes' && (
            <View style={{ gap: 14 }}>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
                  <TouchableOpacity
                    onPress={() => setEpSort((s) => (s === 'asc' ? 'desc' : 'asc'))}
                    style={[styles.epToolPill, { backgroundColor: palette.glassFill, borderColor: palette.glassStroke }]}
                  >
                    <Ionicons name="swap-vertical" size={14} color={palette.foreground} />
                    <Text style={{ color: palette.foreground, fontSize: 12, fontWeight: '700' }}>
                      {epSort === 'asc' ? 'Oldest first' : 'Newest first'}
                    </Text>
                  </TouchableOpacity>
                </View>

                <TouchableOpacity
                  onPress={() => setHideSpoilers((v) => !v)}
                  style={[
                    styles.epToolPill,
                    {
                      backgroundColor: hideSpoilers ? palette.primary : palette.glassFill,
                      borderColor: hideSpoilers ? palette.primary : palette.glassStroke,
                    },
                  ]}
                >
                  <Ionicons
                    name="eye-off-outline"
                    size={14}
                    color={hideSpoilers ? palette.primaryForeground : palette.foreground}
                  />
                  <Text
                    style={{
                      color: hideSpoilers ? palette.primaryForeground : palette.foreground,
                      fontSize: 12,
                      fontWeight: '700',
                    }}
                  >
                    Hide spoilers
                  </Text>
                </TouchableOpacity>
              </View>

              {episodeRanges.length > 1 && (
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
                  {episodeRanges.map((r, i) => {
                    const active = epRangeIdx === i;
                    return (
                      <TouchableOpacity
                        key={r.label}
                        onPress={() => setEpRangeIdx(i)}
                        style={[
                          styles.epToolPill,
                          {
                            backgroundColor: active ? palette.primary : palette.secondary,
                            borderColor: palette.border,
                          },
                        ]}
                      >
                        <Text
                          style={{
                            color: active ? palette.primaryForeground : palette.foreground,
                            fontSize: 12,
                            fontWeight: '700',
                          }}
                        >
                          Episodes {r.label}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </ScrollView>
              )}

              <View style={{ gap: 12 }}>
                {visibleEpisodes.map((epNum) => {
                  const tmdbEp = tmdb?.episodes[epNum];
                  const streamEp = anime.streamingEpisodes?.[epNum - 1];
                  const thumb =
                    tmdbEp?.stillUrl ||
                    streamEp?.thumbnail ||
                    anime.bannerImage ||
                    anime.coverImage?.extraLarge ||
                    '';
                  const watched = epNum <= watchedUpTo;
                  const epTitle = hideSpoilers
                    ? `Episode ${epNum}`
                    : tmdbEp?.name || streamEp?.title || `Episode ${epNum}`;
                  const epOverview = hideSpoilers ? '' : tmdbEp?.overview || '';
                  const epRuntime = tmdbEp?.runtime || anime.duration || 24;

                  return (
                    <KaizokuPanel key={epNum} style={{ overflow: 'hidden' }}>
                      <TouchableOpacity
                        activeOpacity={0.84}
                        onPress={() => openWatch(anime, epNum, settings.defaultAudio)}
                      >
                        <View style={styles.epThumbWrap}>
                          {thumb ? (
                            <Image
                              source={{ uri: thumb }}
                              blurRadius={hideSpoilers ? 16 : 0}
                              style={StyleSheet.absoluteFillObject}
                              resizeMode="cover"
                            />
                          ) : null}
                          <LinearGradient
                            colors={['transparent', 'rgba(0,0,0,0.75)']}
                            style={StyleSheet.absoluteFillObject}
                          />
                          <View style={styles.epNumBadge}>
                            <Text style={{ color: '#fff', fontSize: 11, fontWeight: '800' }}>
                              EP {epNum}
                            </Text>
                          </View>
                          {tmdbEp?.voteAverage ? (
                            <View style={styles.epRatingBadge}>
                              <Text style={{ color: '#fcd34d', fontSize: 11, fontWeight: '700' }}>
                                ★ {tmdbEp.voteAverage}
                              </Text>
                            </View>
                          ) : null}
                          {watched ? (
                            <View style={styles.watchedCheck}>
                              <Ionicons name="checkmark" size={14} color="#000" />
                            </View>
                          ) : null}
                        </View>

                        <View style={{ padding: 12, gap: 4 }}>
                          <Text numberOfLines={1} style={{ color: palette.foreground, fontSize: 14, fontWeight: '700' }}>
                            {epTitle}
                          </Text>
                          <Text style={{ color: palette.mutedForeground, fontSize: 11.5 }}>
                            {epRuntime} min{tmdbEp?.airDate ? ` · ${tmdbEp.airDate}` : ''} · Sub
                            {(anime.dubCount ?? 0) >= epNum ? ' & Dub' : ''}
                          </Text>
                          {epOverview ? (
                            <Text
                              numberOfLines={2}
                              style={{ color: palette.mutedForeground, fontSize: 12, lineHeight: 17 }}
                            >
                              {epOverview}
                            </Text>
                          ) : null}
                        </View>
                      </TouchableOpacity>
                    </KaizokuPanel>
                  );
                })}
              </View>
            </View>
          )}

          {tab === 'cast' && (
            <View style={{ gap: 18 }}>
              {anime.characters && anime.characters.edges.length > 0 ? (
                <View style={{ gap: 10 }}>
                  <Text style={[styles.subHeading, { color: palette.foreground }]}>
                    Characters &amp; Voice Actors
                  </Text>
                  <View style={{ gap: 8 }}>
                    {anime.characters.edges.map((edge) => {
                      const va = edge.voiceActors[0];
                      return (
                        <KaizokuPanel key={edge.node.id} style={styles.castCard}>
                          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, flex: 1 }}>
                            <Image
                              source={{ uri: edge.node.image?.medium || edge.node.image?.large || '' }}
                              style={[styles.castImg, { backgroundColor: palette.muted }]}
                            />
                            <View style={{ flex: 1 }}>
                              <Text numberOfLines={1} style={{ color: palette.foreground, fontSize: 13, fontWeight: '700' }}>
                                {settings.characterLanguage === 'native' && edge.node.name.native
                                  ? edge.node.name.native
                                  : edge.node.name.full}
                              </Text>
                              <Text style={{ color: palette.mutedForeground, fontSize: 11, textTransform: 'capitalize' }}>
                                {edge.role.toLowerCase()}
                              </Text>
                            </View>
                          </View>

                          {va ? (
                            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, flex: 1, justifyContent: 'flex-end' }}>
                              <View style={{ flex: 1, alignItems: 'flex-end' }}>
                                <Text numberOfLines={1} style={{ color: palette.foreground, fontSize: 12, fontWeight: '700' }}>
                                  {settings.characterLanguage === 'native' && va.name.native
                                    ? va.name.native
                                    : va.name.full}
                                </Text>
                                <Text style={{ color: palette.mutedForeground, fontSize: 10.5 }}>
                                  Japanese
                                </Text>
                              </View>
                              <Image
                                source={{ uri: va.image?.medium || va.image?.large || '' }}
                                style={[styles.castImg, { backgroundColor: palette.muted }]}
                              />
                            </View>
                          ) : null}
                        </KaizokuPanel>
                      );
                    })}
                  </View>
                </View>
              ) : null}

              {anime.staff && anime.staff.edges.length > 0 ? (
                <View style={{ gap: 10 }}>
                  <Text style={[styles.subHeading, { color: palette.foreground }]}>Staff</Text>
                  <View style={{ gap: 8 }}>
                    {anime.staff.edges.map((st, idx) => (
                      <KaizokuPanel key={`${st.node.id}-${idx}`} style={styles.castCard}>
                        <Image
                          source={{ uri: st.node.image?.medium || st.node.image?.large || '' }}
                          style={[styles.castImg, { backgroundColor: palette.muted }]}
                        />
                        <View style={{ flex: 1 }}>
                          <Text numberOfLines={1} style={{ color: palette.foreground, fontSize: 13, fontWeight: '700' }}>
                            {st.node.name.full}
                          </Text>
                          <Text numberOfLines={1} style={{ color: palette.mutedForeground, fontSize: 11.5 }}>
                            {st.role}
                          </Text>
                        </View>
                      </KaizokuPanel>
                    ))}
                  </View>
                </View>
              ) : null}
            </View>
          )}

          {tab === 'artwork' && (
            <View style={{ gap: 16 }}>
              <SlidingPill
                scrollable
                compact
                value={artworkFilter}
                onChange={(v) => setArtworkFilter(v as any)}
                options={[
                  { key: 'all', label: 'All' },
                  { key: 'backdrops', label: 'Backdrops' },
                  { key: 'posters', label: 'Posters' },
                  { key: 'logos', label: 'Logos' },
                ]}
              />

              {(artworkFilter === 'all' || artworkFilter === 'backdrops') && (
                <View style={{ gap: 10 }}>
                  <Text style={[styles.subHeading, { color: palette.foreground }]}>Backdrops</Text>
                  <View style={{ gap: 10 }}>
                    {anime.bannerImage ? (
                      <KaizokuPanel style={{ padding: 6 }}>
                        <TouchableOpacity onPress={() => setLightboxUrl(anime.bannerImage!)}>
                          <Image
                            source={{ uri: anime.bannerImage }}
                            style={{ width: '100%', aspectRatio: 16 / 9, borderRadius: 12 }}
                            resizeMode="cover"
                          />
                        </TouchableOpacity>
                      </KaizokuPanel>
                    ) : null}
                    {(tmdb?.artwork?.backdrops || []).map((item) => (
                      <KaizokuPanel key={item.url} style={{ padding: 6 }}>
                        <TouchableOpacity onPress={() => setLightboxUrl(item.url)}>
                          <Image
                            source={{ uri: item.url }}
                            style={{ width: '100%', aspectRatio: 16 / 9, borderRadius: 12 }}
                            resizeMode="cover"
                          />
                        </TouchableOpacity>
                      </KaizokuPanel>
                    ))}
                  </View>
                </View>
              )}

              {(artworkFilter === 'all' || artworkFilter === 'posters') && (
                <View style={{ gap: 10 }}>
                  <Text style={[styles.subHeading, { color: palette.foreground }]}>Posters</Text>
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
                    {anime.coverImage?.extraLarge ? (
                      <TouchableOpacity
                        onPress={() => setLightboxUrl(anime.coverImage.extraLarge!)}
                        style={{ width: gridCardW }}
                      >
                        <Image
                          source={{ uri: anime.coverImage.extraLarge }}
                          style={{ width: '100%', aspectRatio: 2 / 3, borderRadius: 12 }}
                          resizeMode="cover"
                        />
                      </TouchableOpacity>
                    ) : null}
                    {(tmdb?.artwork?.posters || []).map((item) => (
                      <TouchableOpacity
                        key={item.url}
                        onPress={() => setLightboxUrl(item.url)}
                        style={{ width: gridCardW }}
                      >
                        <Image
                          source={{ uri: item.url }}
                          style={{ width: '100%', aspectRatio: 2 / 3, borderRadius: 12 }}
                          resizeMode="cover"
                        />
                      </TouchableOpacity>
                    ))}
                  </View>
                </View>
              )}

              {(artworkFilter === 'all' || artworkFilter === 'logos') &&
                (tmdb?.artwork?.logos?.length ?? 0) > 0 ? (
                <View style={{ gap: 10 }}>
                  <Text style={[styles.subHeading, { color: palette.foreground }]}>Logos</Text>
                  <View style={{ gap: 10 }}>
                    {tmdb!.artwork.logos.map((item) => (
                      <KaizokuPanel
                        key={item.url}
                        style={{ padding: 20, alignItems: 'center', justifyContent: 'center', height: 130, backgroundColor: 'rgba(0,0,0,0.45)' }}
                      >
                        <TouchableOpacity
                          onPress={() => setLightboxUrl(item.url)}
                          style={{ width: '100%', height: '100%', alignItems: 'center', justifyContent: 'center' }}
                        >
                          <Image
                            source={{ uri: item.url }}
                            style={{ width: '85%', height: '85%' }}
                            resizeMode="contain"
                          />
                        </TouchableOpacity>
                      </KaizokuPanel>
                    ))}
                  </View>
                </View>
              ) : null}
            </View>
          )}

          {tab === 'recommended' && (
            <View>
              {recommendations.length === 0 ? (
                <KaizokuPanel style={{ padding: 28, alignItems: 'center' }}>
                  <Text style={{ color: palette.mutedForeground, fontSize: 13.5 }}>
                    No recommendations available on AniList for this title yet.
                  </Text>
                </KaizokuPanel>
              ) : (
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 11 }}>
                  {recommendations.map((rec) => (
                    <AnimeCard
                      key={rec.id}
                      anime={rec}
                      cardWidth={gridCardW}
                      onPress={() =>
                        navigation.push('Info', { animeId: rec.id, previewAnime: rec })
                      }
                    />
                  ))}
                </View>
              )}
            </View>
          )}
        </View>

        <SiteFooter />
      </ScrollView>

      {/* Lightbox Modal */}
      <Modal
        visible={Boolean(lightboxUrl)}
        transparent
        animationType="fade"
        statusBarTranslucent
        onRequestClose={() => setLightboxUrl(null)}
      >
        <View style={styles.lightboxBackdrop}>
          <Pressable style={StyleSheet.absoluteFill} onPress={() => setLightboxUrl(null)} />
          <View style={styles.lightboxTop}>
            {lightboxUrl ? (
              <TouchableOpacity
                onPress={() => Linking.openURL(lightboxUrl).catch(() => { })}
                style={styles.lightboxBtn}
              >
                <Text style={{ color: '#fff', fontSize: 12, fontWeight: '700' }}>Open original</Text>
                <Ionicons name="open-outline" size={14} color="#fff" />
              </TouchableOpacity>
            ) : null}
            <TouchableOpacity onPress={() => setLightboxUrl(null)} style={styles.lightboxBtn}>
              <Ionicons name="close" size={18} color="#fff" />
            </TouchableOpacity>
          </View>
          {lightboxUrl ? (
            <Image
              source={{ uri: lightboxUrl }}
              style={{ width: SCREEN_W - 24, height: '72%' }}
              resizeMode="contain"
            />
          ) : null}
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  posterWrap: {
    width: 170,
    aspectRatio: 2 / 3,
    borderRadius: kaizoku_RADII.card,
    borderWidth: 1,
    overflow: 'hidden',
    elevation: 16,
  },
  logoImg: {
    width: Math.min(240, SCREEN_W * 0.72),
    height: 70,
  },
  heroTitle: {
    fontSize: 24,
    fontWeight: '800',
    letterSpacing: -0.6,
    textAlign: 'center',
  },
  metaLine: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    alignItems: 'center',
    gap: 8,
  },
  metaItem: {
    fontSize: 12.5,
    fontWeight: '600',
  },
  pillsWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: 6,
  },
  pillBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  pillText: {
    fontSize: 11,
    fontWeight: '700',
  },
  actionsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    alignItems: 'center',
    gap: 8,
  },
  playCta: {
    height: 44,
    paddingHorizontal: 22,
    borderRadius: 999,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  glassCta: {
    height: 44,
    paddingHorizontal: 16,
    borderRadius: 999,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  detailRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 10,
  },
  tagChip: {
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  subHeading: {
    fontSize: 17,
    fontWeight: '800',
    letterSpacing: -0.3,
  },
  relThumb: {
    width: 54,
    height: 78,
    borderRadius: 10,
  },
  epToolPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 13,
    paddingVertical: 8,
  },
  epThumbWrap: {
    width: '100%',
    aspectRatio: 16 / 9,
    backgroundColor: '#161616',
    position: 'relative',
  },
  epNumBadge: {
    position: 'absolute',
    bottom: 8,
    left: 10,
    backgroundColor: 'rgba(0,0,0,0.72)',
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 3,
  },
  epRatingBadge: {
    position: 'absolute',
    bottom: 8,
    right: 10,
    backgroundColor: 'rgba(0,0,0,0.72)',
    borderRadius: 999,
    paddingHorizontal: 9,
    paddingVertical: 3,
  },
  watchedCheck: {
    position: 'absolute',
    top: 8,
    right: 8,
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: '#10b981',
    alignItems: 'center',
    justifyContent: 'center',
  },
  castCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 9,
  },
  castImg: {
    width: 46,
    height: 62,
    borderRadius: 10,
  },
  lightboxBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.88)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 12,
  },
  lightboxTop: {
    position: 'absolute',
    top: 48,
    right: 16,
    flexDirection: 'row',
    gap: 8,
    zIndex: 10,
  },
  lightboxBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: 'rgba(255,255,255,0.16)',
    borderRadius: 999,
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
});
