import React, { useEffect, useState } from 'react';
import {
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
import { LinearGradient } from 'expo-linear-gradient';
import { BlurView } from 'expo-blur';
import { getDisplayTitle } from '../../api/anilist';
import { useApp } from '../../context/AppContext';
import { kaizoku_RADII } from '../../theme/kaizokuTheme';
import type { WatchlistStatus } from '../../types/anime';
import { WATCHLIST_STATUS_OPTIONS } from '../AddToListMenu';

export function ListEditorModal() {
  const {
    listEditorAnime,
    closeListEditor,
    watchlist,
    updateWatchlistEntry,
    removeWatchlistEntry,
    settings,
    palette,
    showToast,
  } = useApp();

  const existing = listEditorAnime ? watchlist[listEditorAnime.id] : undefined;
  const [status, setStatus] = useState<WatchlistStatus>('WATCHING');
  const [progress, setProgress] = useState(0);
  const [score, setScore] = useState(0);
  const [favorite, setFavorite] = useState(false);
  const [notes, setNotes] = useState('');

  useEffect(() => {
    if (!listEditorAnime) return;
    setStatus(existing?.status ?? 'WATCHING');
    setProgress(existing?.progress ?? 0);
    setScore(existing?.score ?? 0);
    setFavorite(existing?.favorite ?? false);
    setNotes(existing?.notes ?? '');
  }, [listEditorAnime, existing]);

  if (!listEditorAnime) return null;

  const title = getDisplayTitle(listEditorAnime, settings.titleLanguage);
  const maxEp = listEditorAnime.episodes || listEditorAnime.subCount || 24;
  const banner =
    listEditorAnime.bannerImage ||
    listEditorAnime.coverImage?.extraLarge ||
    listEditorAnime.coverImage?.large ||
    '';

  const save = () => {
    updateWatchlistEntry(listEditorAnime, {
      status,
      progress,
      score,
      favorite,
      notes,
    });
    showToast(`Saved list entry for ${title}`, 'success');
    closeListEditor();
  };

  return (
    <Modal
      visible={Boolean(listEditorAnime)}
      transparent
      animationType="slide"
      statusBarTranslucent
      onRequestClose={closeListEditor}
    >
      <View style={styles.backdrop}>
        <Pressable style={StyleSheet.absoluteFill} onPress={closeListEditor} />
        <View
          style={[
            styles.sheet,
            { backgroundColor: palette.popover, borderColor: palette.glassStroke },
          ]}
        >
          <BlurView tint={palette.blurTint} intensity={46} style={StyleSheet.absoluteFillObject} />

          {/* Banner Header */}
          <View style={styles.bannerWrap}>
            {banner ? (
              <Image
                source={{ uri: banner }}
                style={[StyleSheet.absoluteFillObject, { opacity: 0.6 }]}
                resizeMode="cover"
              />
            ) : null}
            <LinearGradient
              colors={['transparent', palette.popover]}
              style={StyleSheet.absoluteFillObject}
            />
            <View style={styles.bannerBottom}>
              <Text
                numberOfLines={1}
                style={{ color: palette.foreground, fontSize: 17, fontWeight: '800', flex: 1 }}
              >
                {title}
              </Text>
              <TouchableOpacity
                onPress={closeListEditor}
                style={[styles.closeBtn, { backgroundColor: palette.glassFill, borderColor: palette.glassStroke }]}
              >
                <Ionicons name="close" size={18} color={palette.foreground} />
              </TouchableOpacity>
            </View>
          </View>

          <ScrollView
            contentContainerStyle={{ padding: 18, gap: 16, paddingBottom: 32 }}
            showsVerticalScrollIndicator={false}
          >
            {/* Status Chips */}
            <View style={{ gap: 8 }}>
              <Text style={{ color: palette.mutedForeground, fontSize: 12, fontWeight: '700' }}>
                Status
              </Text>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                {WATCHLIST_STATUS_OPTIONS.map((opt) => {
                  const active = status === opt.value;
                  return (
                    <TouchableOpacity
                      key={opt.value}
                      onPress={() => setStatus(opt.value)}
                      style={[
                        styles.statusChip,
                        {
                          backgroundColor: active ? palette.primary : palette.secondary,
                          borderColor: active ? palette.primary : palette.border,
                        },
                      ]}
                    >
                      <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: opt.dotColor }} />
                      <Text
                        style={{
                          color: active ? palette.primaryForeground : palette.foreground,
                          fontSize: 12.5,
                          fontWeight: '700',
                        }}
                      >
                        {opt.label}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            </View>

            {/* Progress + Score steppers */}
            <View style={{ flexDirection: 'row', gap: 12 }}>
              <View style={{ flex: 1, gap: 6 }}>
                <Text style={{ color: palette.mutedForeground, fontSize: 12, fontWeight: '700' }}>
                  Progress (/{maxEp})
                </Text>
                <View style={[styles.stepper, { backgroundColor: palette.secondary, borderColor: palette.border }]}>
                  <TouchableOpacity
                    onPress={() => setProgress((p) => Math.max(0, p - 1))}
                    style={styles.stepBtn}
                  >
                    <Ionicons name="remove" size={16} color={palette.foreground} />
                  </TouchableOpacity>
                  <Text style={{ color: palette.foreground, fontSize: 14, fontWeight: '800' }}>
                    {progress}
                  </Text>
                  <TouchableOpacity
                    onPress={() => setProgress((p) => Math.min(maxEp, p + 1))}
                    style={styles.stepBtn}
                  >
                    <Ionicons name="add" size={16} color={palette.foreground} />
                  </TouchableOpacity>
                </View>
              </View>

              <View style={{ flex: 1, gap: 6 }}>
                <Text style={{ color: palette.mutedForeground, fontSize: 12, fontWeight: '700' }}>
                  Score ({score}/10)
                </Text>
                <View style={[styles.stepper, { backgroundColor: palette.secondary, borderColor: palette.border }]}>
                  <TouchableOpacity
                    onPress={() => setScore((s) => Math.max(0, Number((s - 0.5).toFixed(1))))}
                    style={styles.stepBtn}
                  >
                    <Ionicons name="remove" size={16} color={palette.foreground} />
                  </TouchableOpacity>
                  <Text style={{ color: palette.foreground, fontSize: 14, fontWeight: '800' }}>
                    {score}
                  </Text>
                  <TouchableOpacity
                    onPress={() => setScore((s) => Math.min(10, Number((s + 0.5).toFixed(1))))}
                    style={styles.stepBtn}
                  >
                    <Ionicons name="add" size={16} color={palette.foreground} />
                  </TouchableOpacity>
                </View>
              </View>
            </View>

            {/* Notes */}
            <View style={{ gap: 6 }}>
              <Text style={{ color: palette.mutedForeground, fontSize: 12, fontWeight: '700' }}>
                Personal Notes
              </Text>
              <TextInput
                value={notes}
                onChangeText={setNotes}
                multiline
                placeholder="Write episode thoughts or notes..."
                placeholderTextColor={palette.mutedForeground}
                style={[
                  styles.notesInput,
                  {
                    color: palette.foreground,
                    backgroundColor: palette.secondary,
                    borderColor: palette.border,
                  },
                ]}
              />
            </View>

            {/* Footer actions */}
            <View style={styles.footerRow}>
              <View style={{ flexDirection: 'row', gap: 8 }}>
                <TouchableOpacity
                  onPress={() => setFavorite((f) => !f)}
                  style={[
                    styles.pillBtn,
                    {
                      backgroundColor: favorite ? 'rgba(236,72,153,0.18)' : palette.secondary,
                      borderColor: favorite ? 'rgba(236,72,153,0.45)' : palette.border,
                      borderWidth: 1,
                    },
                  ]}
                >
                  <Ionicons
                    name={favorite ? 'heart' : 'heart-outline'}
                    size={15}
                    color={favorite ? '#f472b6' : palette.mutedForeground}
                  />
                  <Text style={{ color: favorite ? '#f472b6' : palette.foreground, fontSize: 12.5, fontWeight: '700' }}>
                    {favorite ? 'Favorited' : 'Favorite'}
                  </Text>
                </TouchableOpacity>

                {existing && (
                  <TouchableOpacity
                    onPress={() => {
                      removeWatchlistEntry(listEditorAnime.id);
                      closeListEditor();
                    }}
                    style={[styles.pillBtn, { backgroundColor: 'rgba(239,68,68,0.16)' }]}
                  >
                    <Ionicons name="trash-outline" size={15} color="#f87171" />
                  </TouchableOpacity>
                )}
              </View>

              <TouchableOpacity
                onPress={save}
                style={[styles.pillBtn, { backgroundColor: palette.primary, paddingHorizontal: 20 }]}
              >
                <Text style={{ color: palette.primaryForeground, fontSize: 13, fontWeight: '800' }}>
                  Save entry
                </Text>
              </TouchableOpacity>
            </View>
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    justifyContent: 'flex-end',
    backgroundColor: 'rgba(0,0,0,0.62)',
  },
  sheet: {
    maxHeight: '84%',
    borderTopLeftRadius: kaizoku_RADII.dialog,
    borderTopRightRadius: kaizoku_RADII.dialog,
    borderWidth: 1,
    overflow: 'hidden',
  },
  bannerWrap: {
    height: 112,
    justifyContent: 'flex-end',
  },
  bannerBottom: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 18,
    paddingBottom: 10,
  },
  closeBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  statusChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 999,
    borderWidth: 1,
  },
  stepper: {
    height: 42,
    borderRadius: 12,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 6,
  },
  stepBtn: {
    width: 32,
    height: 32,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  notesInput: {
    minHeight: 72,
    borderRadius: 14,
    borderWidth: 1,
    padding: 12,
    fontSize: 13.5,
    textAlignVertical: 'top',
  },
  footerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: 4,
  },
  pillBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderRadius: 999,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
});
