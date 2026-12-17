import React, { useState } from 'react';
import {
  Modal,
  Pressable,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { BlurView } from 'expo-blur';
import { getDisplayTitle } from '../api/anilist';
import { useApp } from '../context/AppContext';
import { kaizoku_RADII } from '../theme/kaizokuTheme';
import type { AniListAnime, WatchlistStatus } from '../types/anime';

export const WATCHLIST_STATUS_OPTIONS: Array<{
  value: WatchlistStatus;
  label: string;
  dotColor: string;
  iconName: keyof typeof Ionicons.glyphMap;
}> = [
    { value: 'WATCHING', label: 'Watching', dotColor: '#4ade80', iconName: 'eye-outline' },
    { value: 'PLANNING', label: 'Planning', dotColor: '#7dd3fc', iconName: 'time-outline' },
    { value: 'COMPLETED', label: 'Completed', dotColor: '#60a5fa', iconName: 'checkmark-circle-outline' },
    { value: 'REWATCHING', label: 'Rewatching', dotColor: '#86efac', iconName: 'refresh-outline' },
    { value: 'PAUSED', label: 'Paused', dotColor: '#fb923c', iconName: 'pause-outline' },
    { value: 'DROPPED', label: 'Dropped', dotColor: '#f87171', iconName: 'close-circle-outline' },
  ];

export function AddToListButton({
  anime,
  variant = 'icon',
  size = 34,
  style,
}: {
  anime: AniListAnime;
  variant?: 'icon' | 'pill';
  size?: number;
  style?: StyleProp<ViewStyle>;
}) {
  const {
    watchlist,
    setWatchlistStatus,
    removeWatchlistEntry,
    openListEditor,
    palette,
    settings,
  } = useApp();
  const [open, setOpen] = useState(false);

  const entry = watchlist[anime.id];
  const activeMeta = entry
    ? WATCHLIST_STATUS_OPTIONS.find((s) => s.value === entry.status)
    : null;

  return (
    <>
      <TouchableOpacity
        activeOpacity={0.8}
        onPress={() => setOpen(true)}
        style={[
          variant === 'icon'
            ? {
              width: size,
              height: size,
              borderRadius: 999,
              alignItems: 'center',
              justifyContent: 'center',
              borderWidth: 1,
              borderColor: palette.glassStroke,
              backgroundColor: palette.glassFill,
              overflow: 'hidden',
            }
            : {
              height: 44,
              paddingHorizontal: 18,
              borderRadius: 999,
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 8,
              borderWidth: 1,
              borderColor: palette.glassStroke,
              backgroundColor: palette.glassFill,
              overflow: 'hidden',
            },
          style,
        ]}
      >
        <BlurView
          tint={palette.blurTint}
          intensity={30}
          experimentalBlurMethod="dimezisBlurView"
          style={StyleSheet.absoluteFillObject}
          pointerEvents="none"
        />
        <Ionicons
          name={entry ? 'checkmark' : 'add'}
          size={17}
          color={entry ? activeMeta?.dotColor || palette.foreground : palette.foreground}
        />
        {variant === 'pill' && (
          <Text style={{ color: palette.foreground, fontSize: 13.5, fontWeight: '600' }}>
            {entry ? activeMeta?.label || 'In list' : 'Add to list'}
          </Text>
        )}
      </TouchableOpacity>

      <Modal
        visible={open}
        transparent
        animationType="fade"
        statusBarTranslucent
        onRequestClose={() => setOpen(false)}
      >
        <View style={styles.backdrop}>
          <Pressable style={StyleSheet.absoluteFill} onPress={() => setOpen(false)} />
          <View
            style={[
              styles.menuCard,
              {
                borderColor: palette.glassStroke,
                backgroundColor: palette.popover,
              },
            ]}
          >
            <View style={{ paddingHorizontal: 12, paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: palette.border }}>
              <Text
                numberOfLines={1}
                style={{ color: palette.foreground, fontSize: 13, fontWeight: '700' }}
              >
                {getDisplayTitle(anime, settings.titleLanguage)}
              </Text>
            </View>

            <View style={{ padding: 6, gap: 2 }}>
              {WATCHLIST_STATUS_OPTIONS.map((opt) => {
                const selected = entry?.status === opt.value;
                return (
                  <TouchableOpacity
                    key={opt.value}
                    activeOpacity={0.75}
                    onPress={() => {
                      setWatchlistStatus(anime, opt.value);
                      setOpen(false);
                    }}
                    style={[
                      styles.menuRow,
                      selected && { backgroundColor: palette.accent },
                    ]}
                  >
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                      <View
                        style={{
                          width: 8,
                          height: 8,
                          borderRadius: 4,
                          backgroundColor: opt.dotColor,
                        }}
                      />
                      <Ionicons
                        name={opt.iconName}
                        size={16}
                        color={selected ? palette.foreground : palette.mutedForeground}
                      />
                      <Text
                        style={{
                          color: selected ? palette.foreground : palette.mutedForeground,
                          fontSize: 13.5,
                          fontWeight: selected ? '700' : '500',
                        }}
                      >
                        {opt.label}
                      </Text>
                    </View>
                    {selected && (
                      <Ionicons name="checkmark" size={16} color={palette.foreground} />
                    )}
                  </TouchableOpacity>
                );
              })}

              <View style={{ height: 1, backgroundColor: palette.border, marginVertical: 4 }} />

              <TouchableOpacity
                activeOpacity={0.75}
                onPress={() => {
                  setOpen(false);
                  openListEditor(anime);
                }}
                style={styles.menuRow}
              >
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                  <Ionicons name="options-outline" size={16} color={palette.foreground} />
                  <Text style={{ color: palette.foreground, fontSize: 13.5, fontWeight: '600' }}>
                    Open list editor
                  </Text>
                </View>
              </TouchableOpacity>

              {entry && (
                <TouchableOpacity
                  activeOpacity={0.75}
                  onPress={() => {
                    removeWatchlistEntry(anime.id);
                    setOpen(false);
                  }}
                  style={styles.menuRow}
                >
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                    <Ionicons name="trash-outline" size={16} color={palette.destructive} />
                    <Text style={{ color: palette.destructive, fontSize: 13.5, fontWeight: '600' }}>
                      Remove from list
                    </Text>
                  </View>
                </TouchableOpacity>
              )}
            </View>
          </View>
        </View>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.56)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
  },
  menuCard: {
    width: '100%',
    maxWidth: 280,
    borderRadius: kaizoku_RADII.panel,
    borderWidth: 1,
    overflow: 'hidden',
    elevation: 16,
  },
  menuRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 12,
  },
});
