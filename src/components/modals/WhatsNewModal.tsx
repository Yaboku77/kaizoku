import React from 'react';
import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { BlurView } from 'expo-blur';
import { useApp } from '../../context/AppContext';
import { kaizoku_RADII } from '../../theme/kaizokuTheme';
import { KaizokuPanel } from '../kaizokuGlass';

export function WhatsNewModal() {
  const { whatsNewOpen, setWhatsNewOpen, palette } = useApp();
  if (!whatsNewOpen) return null;

  const items = [
    {
      title: '1. kaizoku Design System & Themes',
      body: 'Full Black (AMOLED #080808), Dark (#1e1e1e), Light (#f5f5f5), and System themes with Full Glass translucency and dynamic Ambient Artwork blur.',
    },
    {
      title: '2. Kaizoku Multi-Server HLS Streaming',
      body: 'Built-in Anikoto, MegaPlay, Megacloud, Vidstream, and Kiwi Mapper extraction with 7-minute ahead next-episode prefetching, subtitles customization, and Audio Boost.',
    },
    {
      title: '3. Native Android Picture-in-Picture & MiniPlayer',
      body: 'Seamless PiP playback on home/app-switch, swipe gestures for landscape fullscreen & miniplayer, plus hardware-accelerated controls.',
    },
    {
      title: '4. Live AniList + ani.zip + TMDB Enrichment',
      body: 'Hero spotlight logos, multi-season episode mapping, episode stills, cast & staff, artwork gallery, weekly airing schedule, and Firestore + AniList sync.',
    },
  ];

  return (
    <Modal
      visible={whatsNewOpen}
      transparent
      animationType="fade"
      statusBarTranslucent
      onRequestClose={() => setWhatsNewOpen(false)}
    >
      <View style={styles.backdrop}>
        <Pressable style={StyleSheet.absoluteFill} onPress={() => setWhatsNewOpen(false)} />
        <View
          style={[
            styles.dialog,
            { backgroundColor: palette.popover, borderColor: palette.glassStroke },
          ]}
        >
          <BlurView tint={palette.blurTint} intensity={44} style={StyleSheet.absoluteFillObject} />
          <View style={[styles.header, { borderBottomColor: palette.border }]}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
              <View style={[styles.badge, { backgroundColor: palette.primary }]}>
                <Ionicons name="sparkles" size={16} color={palette.primaryForeground} />
              </View>
              <View>
                <Text style={{ color: palette.foreground, fontSize: 16, fontWeight: '800' }}>
                  What's new in Kaizoku
                </Text>
                <Text style={{ color: palette.mutedForeground, fontSize: 11.5 }}>
                  kaizoku UI + Kaizoku Stream Engine
                </Text>
              </View>
            </View>
            <TouchableOpacity
              onPress={() => setWhatsNewOpen(false)}
              style={[styles.closeBtn, { backgroundColor: palette.secondary }]}
            >
              <Ionicons name="close" size={18} color={palette.foreground} />
            </TouchableOpacity>
          </View>

          <ScrollView contentContainerStyle={{ padding: 16, gap: 12 }} showsVerticalScrollIndicator={false}>
            {items.map((item) => (
              <KaizokuPanel key={item.title} style={{ padding: 14, gap: 6 }}>
                <Text style={{ color: palette.foreground, fontSize: 13.5, fontWeight: '800' }}>
                  {item.title}
                </Text>
                <Text style={{ color: palette.mutedForeground, fontSize: 12, lineHeight: 18 }}>
                  {item.body}
                </Text>
              </KaizokuPanel>
            ))}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.62)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 18,
  },
  dialog: {
    width: '100%',
    maxWidth: 500,
    maxHeight: '80%',
    borderRadius: kaizoku_RADII.dialog,
    borderWidth: 1,
    overflow: 'hidden',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 18,
    paddingVertical: 14,
    borderBottomWidth: 1,
  },
  badge: {
    width: 34,
    height: 34,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
  },
  closeBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
