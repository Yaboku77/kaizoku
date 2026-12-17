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
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { getDisplayTitle } from '../api/anilist';
import { useApp } from '../context/AppContext';
import { kaizoku_RADII } from '../theme/kaizokuTheme';
import type { HistoryItem } from '../types/anime';

export function HistoryCard({
  item,
  onPress,
  cardWidth = 232,
  style,
}: {
  item: HistoryItem;
  onPress: () => void;
  cardWidth?: number;
  style?: StyleProp<ViewStyle>;
}) {
  const { settings, removeHistoryItem, palette } = useApp();
  const title = getDisplayTitle(item.anime, settings.titleLanguage);
  const pct = Math.max(
    4,
    Math.min(
      100,
      Math.round((item.watchedSeconds / Math.max(1, item.durationSeconds)) * 100)
    )
  );
  const art =
    item.episodeImage ||
    item.anime.bannerImage ||
    item.anime.coverImage?.extraLarge ||
    item.anime.coverImage?.large ||
    '';

  return (
    <View style={[{ width: cardWidth }, style]}>
      <TouchableOpacity activeOpacity={0.85} onPress={onPress}>
        <View
          style={[
            styles.artwork,
            { backgroundColor: palette.muted, borderColor: palette.glassStroke },
          ]}
        >
          {art ? (
            <Image
              source={{ uri: art }}
              style={StyleSheet.absoluteFillObject}
              resizeMode="cover"
            />
          ) : null}

          {/* Subtle play circle */}
          <View style={styles.playOverlay} pointerEvents="none">
            <View style={styles.playCircle}>
              <Ionicons name="play" size={16} color="#000" style={{ marginLeft: 2 }} />
            </View>
          </View>

          <LinearGradient
            colors={['transparent', 'rgba(0,0,0,0.48)', 'rgba(0,0,0,0.88)']}
            locations={[0.3, 0.65, 1]}
            style={styles.bottomScrim}
          >
            <View style={styles.metaRow}>
              <Text numberOfLines={1} style={styles.title}>
                {title}
              </Text>
              <Text style={styles.epBadge}>
                EP {item.episode}/{item.totalEpisodes}
              </Text>
            </View>
            <View style={styles.progressTrack}>
              <View style={[styles.progressFill, { width: `${pct}%` }]} />
            </View>
          </LinearGradient>
        </View>
      </TouchableOpacity>

      <TouchableOpacity
        activeOpacity={0.8}
        onPress={() => removeHistoryItem(item.anime.id)}
        style={[
          styles.removeBtn,
          {
            backgroundColor: 'rgba(15,15,15,0.78)',
            borderColor: 'rgba(255,255,255,0.2)',
          },
        ]}
      >
        <Ionicons name="close" size={14} color="#fff" />
      </TouchableOpacity>
    </View>
  );
}

const styles = StyleSheet.create({
  artwork: {
    width: '100%',
    aspectRatio: 3 / 2,
    borderRadius: kaizoku_RADII.card,
    overflow: 'hidden',
    borderWidth: 1,
    position: 'relative',
  },
  playOverlay: {
    ...StyleSheet.absoluteFillObject,
    alignItems: 'center',
    justifyContent: 'center',
    paddingBottom: 14,
  },
  playCircle: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: 'rgba(255,255,255,0.88)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  bottomScrim: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    paddingHorizontal: 12,
    paddingBottom: 10,
    paddingTop: 26,
    gap: 6,
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  title: {
    flex: 1,
    color: '#ffffff',
    fontSize: 12.5,
    fontWeight: '700',
  },
  epBadge: {
    color: 'rgba(255,255,255,0.88)',
    fontSize: 11,
    fontWeight: '700',
  },
  progressTrack: {
    width: '100%',
    height: 3.5,
    borderRadius: 999,
    backgroundColor: 'rgba(255,255,255,0.26)',
    overflow: 'hidden',
  },
  progressFill: {
    height: '100%',
    borderRadius: 999,
    backgroundColor: '#ffffff',
  },
  removeBtn: {
    position: 'absolute',
    top: 8,
    right: 8,
    width: 26,
    height: 26,
    borderRadius: 13,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
