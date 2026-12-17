import React from 'react';
import {
  Image,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import {
  formatMediaFormat,
  formatRelativeAired,
  getDisplayTitle,
} from '../api/anilist';
import { useApp } from '../context/AppContext';
import { getStatusDotHex, kaizoku_RADII } from '../theme/kaizokuTheme';
import type { AniListAnime } from '../types/anime';
import { AddToListButton } from './AddToListMenu';

export function AnimeCard({
  anime,
  rank,
  episode,
  airingAt,
  audioFilter = 'all',
  linkToWatch = false,
  onPress,
  cardWidth,
  style,
}: {
  anime: AniListAnime;
  rank?: number;
  episode?: number;
  airingAt?: number;
  audioFilter?: 'all' | 'sub' | 'dub';
  linkToWatch?: boolean;
  onPress: () => void;
  cardWidth?: number;
  style?: StyleProp<ViewStyle>;
}) {
  const { settings, palette } = useApp();
  const displayTitle = getDisplayTitle(anime, settings.titleLanguage);
  const coverSrc =
    anime.coverImage?.large || anime.coverImage?.extraLarge || anime.coverImage?.medium || '';
  const subCount = episode ?? anime.subCount ?? 0;
  const dubCount = anime.dubCount ?? 0;
  const dotHex = getStatusDotHex(anime.status, palette);

  return (
    <View style={[cardWidth ? { width: cardWidth } : { width: '100%' }, style]}>
      <TouchableOpacity activeOpacity={0.84} onPress={onPress} style={{ gap: 7 }}>
        <View
          style={[
            styles.artworkWrap,
            {
              backgroundColor: palette.muted,
              borderColor: palette.glassStroke,
            },
          ]}
        >
          {coverSrc ? (
            <Image source={{ uri: coverSrc }} style={StyleSheet.absoluteFillObject} resizeMode="cover" />
          ) : null}

          {typeof rank === 'number' && (
            <>
              <LinearGradient
                colors={['rgba(0,0,0,0.62)', 'rgba(0,0,0,0.22)', 'transparent']}
                start={{ x: 0, y: 0 }}
                end={{ x: 0.85, y: 0.65 }}
                style={StyleSheet.absoluteFillObject}
                pointerEvents="none"
              />
              <Text style={styles.rankText}>{rank}</Text>
            </>
          )}
        </View>

        <View style={{ gap: 5 }}>
          {/* Metadata pills row */}
          <View style={styles.metaRow}>
            {!linkToWatch && anime.format ? (
              <View
                style={[
                  styles.pill,
                  {
                    backgroundColor: palette.glassFill,
                    borderColor: palette.glassStroke,
                  },
                ]}
              >
                <Text style={[styles.pillText, { color: palette.foreground }]}>
                  {anime.format === 'TV' ? 'TV' : formatMediaFormat(anime.format).toUpperCase()}
                </Text>
              </View>
            ) : null}

            {!linkToWatch && anime.seasonYear ? (
              <View
                style={[
                  styles.pill,
                  {
                    backgroundColor: palette.glassFill,
                    borderColor: palette.glassStroke,
                  },
                ]}
              >
                <Text style={[styles.pillText, { color: palette.foreground }]}>
                  {anime.seasonYear}
                </Text>
              </View>
            ) : null}

            {(subCount > 0 || dubCount > 0) && (
              <View
                style={[
                  styles.pill,
                  {
                    backgroundColor: palette.glassFill,
                    borderColor: palette.glassStroke,
                    flexDirection: 'row',
                    gap: 5,
                  },
                ]}
              >
                {audioFilter !== 'dub' && subCount > 0 && (
                  <View style={styles.subDubItem}>
                    <MaterialCommunityIcons
                      name="closed-caption"
                      size={11}
                      color={palette.foreground}
                    />
                    <Text style={[styles.pillText, { color: palette.foreground }]}>
                      {subCount}
                    </Text>
                  </View>
                )}
                {audioFilter !== 'sub' && dubCount > 0 && (
                  <View style={styles.subDubItem}>
                    <Ionicons name="mic" size={10} color={palette.foreground} />
                    <Text style={[styles.pillText, { color: palette.foreground }]}>
                      {linkToWatch && episode ? episode : dubCount}
                    </Text>
                  </View>
                )}
              </View>
            )}

            {airingAt ? (
              <View
                style={[
                  styles.pill,
                  {
                    backgroundColor: palette.glassFill,
                    borderColor: palette.glassStroke,
                  },
                ]}
              >
                <Text style={[styles.pillText, { color: palette.foreground }]}>
                  {formatRelativeAired(airingAt)}
                </Text>
              </View>
            ) : null}
          </View>

          {/* Status dot + 2-line title */}
          <View style={styles.titleRow}>
            <View style={[styles.statusDot, { backgroundColor: dotHex }]} />
            <Text
              numberOfLines={2}
              style={[styles.title, { color: palette.foreground }]}
            >
              {displayTitle}
            </Text>
          </View>
        </View>
      </TouchableOpacity>

      <View style={styles.listBtnWrap}>
        <AddToListButton anime={anime} variant="icon" size={28} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  artworkWrap: {
    width: '100%',
    aspectRatio: 2 / 3,
    borderRadius: kaizoku_RADII.control,
    overflow: 'hidden',
    borderWidth: 1,
    position: 'relative',
  },
  rankText: {
    position: 'absolute',
    top: 4,
    left: 8,
    fontSize: 38,
    fontWeight: '800',
    color: '#ffffff',
    lineHeight: 42,
    textShadowColor: 'rgba(8,12,23,0.7)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 4,
  },
  metaRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 4,
  },
  pill: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 999,
    borderWidth: 1,
  },
  pillText: {
    fontSize: 10,
    fontWeight: '700',
  },
  subDubItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 6,
  },
  statusDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
    marginTop: 5,
    flexShrink: 0,
  },
  title: {
    flex: 1,
    fontSize: 12.5,
    fontWeight: '600',
    lineHeight: 16.5,
  },
  listBtnWrap: {
    position: 'absolute',
    top: 6,
    right: 6,
    zIndex: 4,
  },
});
