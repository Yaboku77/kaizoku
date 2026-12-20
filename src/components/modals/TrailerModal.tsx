import React from 'react';
import {
  Linking,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { BlurView } from 'expo-blur';
import { getDisplayTitle } from '../../api/anilist';
import { useApp } from '../../context/AppContext';
import { kaizoku_RADII } from '../../theme/kaizokuTheme';
import { YouTubeEmbedView } from '../YouTubeEmbedView';

export function TrailerModal() {
  const { trailerAnime, setTrailerAnime, settings, palette } = useApp();
  if (!trailerAnime) return null;

  const title = getDisplayTitle(trailerAnime, settings.titleLanguage);
  const trailer = trailerAnime.trailer;
  const isYouTube = trailer?.site?.toLowerCase() === 'youtube' && trailer.id;

  return (
    <Modal
      visible={Boolean(trailerAnime)}
      transparent
      animationType="fade"
      statusBarTranslucent
      onRequestClose={() => setTrailerAnime(null)}
    >
      <View style={styles.backdrop}>
        <Pressable style={StyleSheet.absoluteFill} onPress={() => setTrailerAnime(null)} />
        <View
          style={[
            styles.dialog,
            { backgroundColor: palette.popover, borderColor: palette.glassStroke },
          ]}
        >
          <BlurView tint={palette.blurTint} intensity={44} style={StyleSheet.absoluteFillObject} />

          <View style={[styles.header, { borderBottomColor: palette.border }]}>
            <Text
              numberOfLines={1}
              style={{ color: palette.foreground, fontSize: 14, fontWeight: '700', flex: 1, paddingRight: 8 }}
            >
              {title} — Official Trailer
            </Text>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              {isYouTube ? (
                <TouchableOpacity
                  onPress={() =>
                    Linking.openURL(`https://www.youtube.com/watch?v=${trailer.id}`).catch(() => { })
                  }
                  style={[styles.ytBtn, { backgroundColor: palette.secondary }]}
                >
                  <Text style={{ color: palette.foreground, fontSize: 12, fontWeight: '700' }}>
                    YouTube
                  </Text>
                  <Ionicons name="open-outline" size={13} color={palette.foreground} />
                </TouchableOpacity>
              ) : null}
              <TouchableOpacity
                onPress={() => setTrailerAnime(null)}
                style={[styles.closeBtn, { backgroundColor: palette.secondary }]}
              >
                <Ionicons name="close" size={18} color={palette.foreground} />
              </TouchableOpacity>
            </View>
          </View>

          <View style={styles.videoWrap}>
            {isYouTube ? (
              <YouTubeEmbedView
                videoId={trailer.id!}
                title={`${title} trailer`}
                autoplay
                fallbackMode="card"
                fallbackPosterUrl={
                  trailerAnime.bannerImage ||
                  trailerAnime.coverImage?.extraLarge ||
                  trailerAnime.coverImage?.large ||
                  null
                }
              />
            ) : (
              <View style={styles.empty}>
                <Text style={{ color: palette.mutedForeground, fontSize: 13.5, textAlign: 'center' }}>
                  No YouTube trailer metadata provided by AniList for this title.
                </Text>
              </View>
            )}
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.74)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 16,
  },
  dialog: {
    width: '100%',
    maxWidth: 640,
    borderRadius: kaizoku_RADII.dialog,
    borderWidth: 1,
    overflow: 'hidden',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: 1,
  },
  ytBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  closeBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  videoWrap: {
    width: '100%',
    aspectRatio: 16 / 9,
    backgroundColor: '#000',
  },
  empty: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
});
