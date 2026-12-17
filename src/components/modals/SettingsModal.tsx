import React, { useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Image,
  Linking,
  Modal,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { BlurView } from 'expo-blur';
import { useApp, type SettingsTab } from '../../context/AppContext';
import { useAuth } from '../../context/AuthContext';
import { kaizoku_RADII } from '../../theme/kaizokuTheme';
import type {
  BackdropDarkening,
  EpisodeListLayout,
  PlayerColorMode,
  ThemeMode,
  TitleLanguage,
} from '../../types/anime';
import { KaizokuPanel } from '../kaizokuGlass';
import { SlidingPill } from '../ui/SlidingPill';
import EditProfileModal from '../../screens/EditProfileModal';

const TABS: Array<{
  id: SettingsTab;
  label: string;
  keywords: string;
  icon: keyof typeof Ionicons.glyphMap;
}> = [
    { id: 'appearance', label: 'Appearance', keywords: 'theme black dark light full glass backdrop blur player color', icon: 'color-palette-outline' },
    { id: 'watching', label: 'Watching', keywords: 'provider server autoplay skip intro outro episode layout comments pin quality audio boost miniplayer', icon: 'film-outline' },
    { id: 'browsing', label: 'Browsing', keywords: 'scoring spoiler adult content', icon: 'eye-outline' },
    { id: 'language', label: 'Language', keywords: 'english romaji native audio sub dub character', icon: 'language-outline' },
    { id: 'history', label: 'History', keywords: 'pause history continue watching sync threshold', icon: 'time-outline' },
    { id: 'profile', label: 'Profile', keywords: 'account user edit sign out', icon: 'person-outline' },
    { id: 'accounts', label: 'Accounts', keywords: 'anilist mal oauth sync', icon: 'link-outline' },
    { id: 'data', label: 'Data', keywords: 'clear history reset defaults backup export', icon: 'server-outline' },
    { id: 'shortcuts', label: 'Gestures', keywords: 'gestures controls help player', icon: 'hand-left-outline' },
  ];

const ACCENT_SWATCHES = ['#ffffff', '#a78bfa', '#38bdf8', '#4ade80', '#fbbf24', '#fb7185', '#d4c356'];
const SERVER_CHOICES = ['Kaizoku 1', 'Kaizoku 2', 'Kaizoku 3', 'Hard Sub'];
const QUALITY_CHOICES = ['Auto', '1080', '720', '480', '360'];

function SwitchRow({
  label,
  description,
  checked,
  onChange,
}: {
  label: string;
  description?: string;
  checked: boolean;
  onChange: (v: boolean) => void;
}) {
  const { palette } = useApp();
  return (
    <View style={[styles.switchRow, { borderBottomColor: palette.border }]}>
      <View style={{ flex: 1, paddingRight: 12 }}>
        <Text style={{ color: palette.foreground, fontSize: 13.5, fontWeight: '600' }}>
          {label}
        </Text>
        {description ? (
          <Text style={{ color: palette.mutedForeground, fontSize: 11.5, marginTop: 2, lineHeight: 16 }}>
            {description}
          </Text>
        ) : null}
      </View>
      <Switch
        value={checked}
        onValueChange={onChange}
        trackColor={{ false: palette.secondary, true: palette.primary }}
        thumbColor={checked ? palette.primaryForeground : palette.mutedForeground}
      />
    </View>
  );
}

export function SettingsModal() {
  const insets = useSafeAreaInsets();
  const {
    settings,
    palette,
    updateSettings,
    resetSettings,
    clearHistory,
    settingsOpen,
    settingsTab,
    openSettings,
    closeSettings,
    openAuth,
    watchlist,
    anilistUser,
    connectAniListToken,
    disconnectAniList,
    showToast,
  } = useApp();
  const { user, signOut } = useAuth() as {
    user: { uid?: string; displayName?: string; email?: string; photoURL?: string } | null;
    signOut: () => Promise<void>;
  };

  const [filterText, setFilterText] = useState('');
  const [editProfileOpen, setEditProfileOpen] = useState(false);
  const [anilistConnectOpen, setAnilistConnectOpen] = useState(false);
  const [manualToken, setManualToken] = useState('');
  const [clientId, setClientId] = useState('20970');
  const [connectingAl, setConnectingAl] = useState(false);

  const visibleTabs = useMemo(() => {
    const q = filterText.trim().toLowerCase();
    if (!q) return TABS;
    return TABS.filter(
      (t) => t.label.toLowerCase().includes(q) || t.keywords.toLowerCase().includes(q)
    );
  }, [filterText]);

  const handleConnectAniList = async () => {
    if (!manualToken.trim()) return;
    setConnectingAl(true);
    try {
      await connectAniListToken(manualToken);
      setManualToken('');
      setAnilistConnectOpen(false);
    } catch (e: any) {
      Alert.alert('Connection Failed', e?.message || 'Invalid AniList token.');
    } finally {
      setConnectingAl(false);
    }
  };

  const handleExportBackup = async () => {
    try {
      const payload = JSON.stringify({ settings, watchlist }, null, 2);
      await Share.share({
        title: 'Kaizoku kaizoku Backup',
        message: payload,
      });
    } catch {
      showToast('Could not open share sheet', 'error');
    }
  };

  return (
    <Modal
      visible={settingsOpen}
      transparent
      animationType="slide"
      statusBarTranslucent
      onRequestClose={closeSettings}
    >
      <View style={styles.backdrop}>
        <Pressable style={StyleSheet.absoluteFill} onPress={closeSettings} />
        <View
          style={[
            styles.dialog,
            {
              marginTop: Math.max(insets.top, 16) + 12,
              marginBottom: Math.max(insets.bottom, 12),
              backgroundColor: palette.popover,
              borderColor: palette.glassStroke,
            },
          ]}
        >
          <BlurView tint={palette.blurTint} intensity={45} style={StyleSheet.absoluteFillObject} />

          {/* Header */}
          <View style={[styles.header, { borderBottomColor: palette.border }]}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
              <Text style={{ color: palette.foreground, fontSize: 18, fontWeight: '800' }}>
                Settings
              </Text>
              <View style={[styles.versionPill, { backgroundColor: palette.secondary }]}>
                <Text style={{ color: palette.mutedForeground, fontSize: 11, fontWeight: '700' }}>
                  v1.5.1
                </Text>
              </View>
            </View>
            <TouchableOpacity
              onPress={closeSettings}
              style={[styles.closeBtn, { backgroundColor: palette.secondary }]}
            >
              <Ionicons name="close" size={18} color={palette.foreground} />
            </TouchableOpacity>
          </View>

          {/* Search input + Horizontal tab pills */}
          <View style={{ paddingHorizontal: 14, paddingTop: 10, gap: 10 }}>
            <View
              style={[
                styles.searchWrap,
                { backgroundColor: palette.secondary, borderColor: palette.border },
              ]}
            >
              <Ionicons name="search" size={15} color={palette.mutedForeground} />
              <TextInput
                value={filterText}
                onChangeText={setFilterText}
                placeholder="Search settings..."
                placeholderTextColor={palette.mutedForeground}
                style={{ flex: 1, color: palette.foreground, fontSize: 13, height: 36 }}
              />
            </View>

            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={{ gap: 6, paddingBottom: 8 }}
            >
              {visibleTabs.map((t) => {
                const active = settingsTab === t.id;
                return (
                  <TouchableOpacity
                    key={t.id}
                    activeOpacity={0.8}
                    onPress={() => openSettings(t.id)}
                    style={[
                      styles.tabPill,
                      {
                        backgroundColor: active ? palette.primary : palette.secondary,
                      },
                    ]}
                  >
                    <Ionicons
                      name={t.icon}
                      size={14}
                      color={active ? palette.primaryForeground : palette.mutedForeground}
                    />
                    <Text
                      style={{
                        color: active ? palette.primaryForeground : palette.mutedForeground,
                        fontSize: 12,
                        fontWeight: '700',
                      }}
                    >
                      {t.label}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </ScrollView>
          </View>

          {/* Content */}
          <ScrollView
            style={{ flex: 1 }}
            contentContainerStyle={{ padding: 16, gap: 14, paddingBottom: 32 }}
            showsVerticalScrollIndicator={false}
          >
            {settingsTab === 'appearance' && (
              <>
                <Text style={[styles.sectionTitle, { color: palette.foreground }]}>Appearance</Text>
                <KaizokuPanel style={{ padding: 14, gap: 16 }}>
                  <View style={{ gap: 8 }}>
                    <Text style={[styles.fieldLabel, { color: palette.foreground }]}>Theme Mode</Text>
                    <SlidingPill
                      scrollable
                      compact
                      value={settings.theme}
                      onChange={(m) => updateSettings({ theme: m as ThemeMode })}
                      options={[
                        { key: 'black', label: 'Black' },
                        { key: 'dark', label: 'Dark' },
                        { key: 'light', label: 'Light' },
                        { key: 'system', label: 'System' },
                      ]}
                    />
                  </View>

                  <SwitchRow
                    label="Full Glass"
                    description="Applies translucent backdrop-blurred glass surfaces across cards and panels."
                    checked={settings.fullGlass}
                    onChange={(v) => updateSettings({ fullGlass: v })}
                  />

                  <SwitchRow
                    label="Artwork backdrop"
                    description="Draws blurred artwork of active hero and anime behind pages."
                    checked={settings.artworkBackdrop}
                    onChange={(v) => updateSettings({ artworkBackdrop: v })}
                  />

                  <View style={{ gap: 8 }}>
                    <Text style={[styles.fieldLabel, { color: palette.foreground }]}>
                      Backdrop Darkening
                    </Text>
                    <SlidingPill
                      compact
                      value={settings.backdropDarkening}
                      onChange={(v) => updateSettings({ backdropDarkening: v as BackdropDarkening })}
                      options={[
                        { key: 'light', label: 'Light' },
                        { key: 'medium', label: 'Medium' },
                        { key: 'heavy', label: 'Heavy' },
                      ]}
                    />
                  </View>

                  <View style={{ gap: 8 }}>
                    <Text style={[styles.fieldLabel, { color: palette.foreground }]}>
                      Player Accent Color
                    </Text>
                    <SlidingPill
                      compact
                      value={settings.playerColorMode}
                      onChange={(v) => updateSettings({ playerColorMode: v as PlayerColorMode })}
                      options={[
                        { key: 'default', label: 'Default' },
                        { key: 'anime', label: 'Anime accent' },
                        { key: 'custom', label: 'Custom' },
                      ]}
                    />
                    {settings.playerColorMode === 'custom' && (
                      <View style={{ flexDirection: 'row', gap: 8, marginTop: 6, flexWrap: 'wrap' }}>
                        {ACCENT_SWATCHES.map((hex) => {
                          const selected = settings.customPlayerColor.toLowerCase() === hex;
                          return (
                            <TouchableOpacity
                              key={hex}
                              onPress={() => updateSettings({ customPlayerColor: hex })}
                              style={{
                                width: 28,
                                height: 28,
                                borderRadius: 14,
                                backgroundColor: hex,
                                borderWidth: selected ? 3 : 1,
                                borderColor: selected ? palette.foreground : palette.border,
                              }}
                            />
                          );
                        })}
                      </View>
                    )}
                  </View>
                </KaizokuPanel>
              </>
            )}

            {settingsTab === 'watching' && (
              <>
                <Text style={[styles.sectionTitle, { color: palette.foreground }]}>
                  Watching &amp; Player
                </Text>
                <KaizokuPanel style={{ padding: 14, gap: 14 }}>
                  <View style={{ gap: 8 }}>
                    <Text style={[styles.fieldLabel, { color: palette.foreground }]}>
                      Preferred Server
                    </Text>
                    <SlidingPill
                      scrollable
                      compact
                      value={
                        SERVER_CHOICES.includes(settings.preferredProvider)
                          ? settings.preferredProvider
                          : 'Kaizoku 1'
                      }
                      onChange={(s) => updateSettings({ preferredProvider: s })}
                      options={SERVER_CHOICES.map((s) => ({ key: s, label: s }))}
                    />
                  </View>

                  <View style={{ gap: 8 }}>
                    <Text style={[styles.fieldLabel, { color: palette.foreground }]}>
                      Episode List Layout
                    </Text>
                    <SlidingPill
                      scrollable
                      compact
                      value={settings.episodeListLayout}
                      onChange={(l) => updateSettings({ episodeListLayout: l as EpisodeListLayout })}
                      options={[
                        { key: 'grid', label: 'Number Grid' },
                        { key: 'compact', label: 'Compact List' },
                        { key: 'image', label: 'Image List' },
                      ]}
                    />
                  </View>

                  <View style={{ gap: 8 }}>
                    <Text style={[styles.fieldLabel, { color: palette.foreground }]}>
                      Default Quality
                    </Text>
                    <SlidingPill
                      scrollable
                      compact
                      value={settings.defaultQuality || 'Auto'}
                      onChange={(q) => updateSettings({ defaultQuality: q })}
                      options={QUALITY_CHOICES.map((q) => ({
                        key: q,
                        label: q === 'Auto' ? 'Auto' : `${q}p`,
                      }))}
                    />
                  </View>

                  <View style={{ gap: 8 }}>
                    <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                      <Text style={[styles.fieldLabel, { color: palette.foreground }]}>Audio Boost</Text>
                      <Text style={{ color: palette.mutedForeground, fontSize: 12.5, fontWeight: '700' }}>
                        {settings.audioBoost}%
                      </Text>
                    </View>
                    <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap' }}>
                      {[50, 100, 125, 150, 200].map((v) => {
                        const active = settings.audioBoost === v;
                        return (
                          <TouchableOpacity
                            key={v}
                            onPress={() => updateSettings({ audioBoost: v })}
                            style={[
                              styles.chipBtn,
                              { backgroundColor: active ? palette.primary : palette.secondary },
                            ]}
                          >
                            <Text
                              style={{
                                color: active ? palette.primaryForeground : palette.foreground,
                                fontSize: 12,
                                fontWeight: '700',
                              }}
                            >
                              {v}%
                            </Text>
                          </TouchableOpacity>
                        );
                      })}
                    </View>
                  </View>

                  <SwitchRow
                    label="Pin player on mobile"
                    description="Keep the 16:9 player sticky at the top while scrolling episodes."
                    checked={settings.pinPlayerOnMobile}
                    onChange={(v) => updateSettings({ pinPlayerOnMobile: v })}
                  />
                  <SwitchRow
                    label="Autoplay"
                    checked={settings.autoplay}
                    onChange={(v) => updateSettings({ autoplay: v })}
                  />
                  <SwitchRow
                    label="Autoplay next episode"
                    checked={settings.autoplayNext}
                    onChange={(v) => updateSettings({ autoplayNext: v })}
                  />
                  <SwitchRow
                    label="Auto-skip intro / outro"
                    checked={settings.autoSkipIntroOutro}
                    onChange={(v) => updateSettings({ autoSkipIntroOutro: v })}
                  />
                  <SwitchRow
                    label="Miniplayer on minimize"
                    checked={settings.miniplayer}
                    onChange={(v) => updateSettings({ miniplayer: v })}
                  />
                  <SwitchRow
                    label="Ambient glow around player"
                    checked={settings.ambientMode}
                    onChange={(v) => updateSettings({ ambientMode: v })}
                  />
                  <SwitchRow
                    label="Show comments section"
                    checked={settings.showComments}
                    onChange={(v) => updateSettings({ showComments: v })}
                  />
                </KaizokuPanel>
              </>
            )}

            {settingsTab === 'browsing' && (
              <>
                <Text style={[styles.sectionTitle, { color: palette.foreground }]}>Browsing</Text>
                <KaizokuPanel style={{ padding: 14, gap: 14 }}>
                  <View style={{ gap: 8 }}>
                    <Text style={[styles.fieldLabel, { color: palette.foreground }]}>
                      Scoring System
                    </Text>
                    <SlidingPill
                      compact
                      value={settings.scoringSystem}
                      onChange={(s) => updateSettings({ scoringSystem: s as '100' | '10' | '5' })}
                      options={[
                        { key: '100', label: '100 Point' },
                        { key: '10', label: '10 Point' },
                        { key: '5', label: '5 Point' },
                      ]}
                    />
                  </View>
                  <SwitchRow
                    label="Spoiler protection"
                    description="Blur episode stills and hide media-spoiler tags and titles."
                    checked={settings.spoilerProtection}
                    onChange={(v) => updateSettings({ spoilerProtection: v })}
                  />
                  <SwitchRow
                    label="Show 18+ AniList entries"
                    description="Include adult-flagged titles in AniList GraphQL queries."
                    checked={settings.adultContent}
                    onChange={(v) => updateSettings({ adultContent: v })}
                  />
                </KaizokuPanel>
              </>
            )}

            {settingsTab === 'language' && (
              <>
                <Text style={[styles.sectionTitle, { color: palette.foreground }]}>Language</Text>
                <KaizokuPanel style={{ padding: 14, gap: 16 }}>
                  <View style={{ gap: 8 }}>
                    <Text style={[styles.fieldLabel, { color: palette.foreground }]}>Title Language</Text>
                    <SlidingPill
                      compact
                      value={settings.titleLanguage}
                      onChange={(l) => updateSettings({ titleLanguage: l as TitleLanguage })}
                      options={[
                        { key: 'english', label: 'English' },
                        { key: 'romaji', label: 'Romaji' },
                        { key: 'native', label: 'Native' },
                      ]}
                    />
                  </View>
                  <View style={{ gap: 8 }}>
                    <Text style={[styles.fieldLabel, { color: palette.foreground }]}>
                      Character Name Language
                    </Text>
                    <SlidingPill
                      compact
                      value={settings.characterLanguage}
                      onChange={(l) => updateSettings({ characterLanguage: l as 'romaji' | 'native' })}
                      options={[
                        { key: 'romaji', label: 'Romaji' },
                        { key: 'native', label: 'Native' },
                      ]}
                    />
                  </View>
                  <View style={{ gap: 8 }}>
                    <Text style={[styles.fieldLabel, { color: palette.foreground }]}>Default Audio</Text>
                    <SlidingPill
                      compact
                      value={settings.defaultAudio}
                      onChange={(a) => updateSettings({ defaultAudio: a as 'sub' | 'dub' })}
                      options={[
                        { key: 'sub', label: 'Sub' },
                        { key: 'dub', label: 'Dub' },
                      ]}
                    />
                  </View>
                </KaizokuPanel>
              </>
            )}

            {settingsTab === 'history' && (
              <>
                <Text style={[styles.sectionTitle, { color: palette.foreground }]}>
                  History &amp; Progress
                </Text>
                <KaizokuPanel style={{ padding: 14, gap: 12 }}>
                  <SwitchRow
                    label="Pause watch history"
                    description="Stop recording new episodes into Continue Watching and History."
                    checked={settings.pauseHistory}
                    onChange={(v) => updateSettings({ pauseHistory: v })}
                  />
                  <SwitchRow
                    label="Show Continue Watching on Home"
                    checked={settings.showContinueWatching}
                    onChange={(v) => updateSettings({ showContinueWatching: v })}
                  />
                  <SwitchRow
                    label="Auto sync progress"
                    checked={settings.autoSync}
                    onChange={(v) => updateSettings({ autoSync: v })}
                  />
                  <View style={{ gap: 8, paddingTop: 4 }}>
                    <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                      <Text style={[styles.fieldLabel, { color: palette.foreground }]}>
                        Sync threshold
                      </Text>
                      <Text style={{ color: palette.mutedForeground, fontSize: 12.5, fontWeight: '700' }}>
                        {settings.syncThreshold}%
                      </Text>
                    </View>
                    <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap' }}>
                      {[60, 70, 80, 85, 90, 95].map((pct) => {
                        const active = settings.syncThreshold === pct;
                        return (
                          <TouchableOpacity
                            key={pct}
                            onPress={() => updateSettings({ syncThreshold: pct })}
                            style={[
                              styles.chipBtn,
                              { backgroundColor: active ? palette.primary : palette.secondary },
                            ]}
                          >
                            <Text
                              style={{
                                color: active ? palette.primaryForeground : palette.foreground,
                                fontSize: 12,
                                fontWeight: '700',
                              }}
                            >
                              {pct}%
                            </Text>
                          </TouchableOpacity>
                        );
                      })}
                    </View>
                  </View>
                </KaizokuPanel>
              </>
            )}

            {settingsTab === 'profile' && (
              <>
                <Text style={[styles.sectionTitle, { color: palette.foreground }]}>Profile</Text>
                <KaizokuPanel style={{ padding: 16, gap: 14 }}>
                  {user ? (
                    <>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                        {user.photoURL ? (
                          <Image source={{ uri: user.photoURL }} style={{ width: 48, height: 48, borderRadius: 24 }} />
                        ) : (
                          <View style={[styles.avatarCircle, { backgroundColor: palette.primary }]}>
                            <Text style={{ color: palette.primaryForeground, fontSize: 18, fontWeight: '800' }}>
                              {(user.displayName || user.email || 'K')[0]?.toUpperCase()}
                            </Text>
                          </View>
                        )}
                        <View style={{ flex: 1 }}>
                          <Text style={{ color: palette.foreground, fontSize: 15, fontWeight: '700' }}>
                            {user.displayName || 'Kaizoku User'}
                          </Text>
                          <Text style={{ color: palette.mutedForeground, fontSize: 12 }}>
                            {user.email}
                          </Text>
                        </View>
                      </View>
                      <View style={{ flexDirection: 'row', gap: 10 }}>
                        <TouchableOpacity
                          onPress={() => setEditProfileOpen(true)}
                          style={[styles.actionPill, { backgroundColor: palette.secondary, flex: 1 }]}
                        >
                          <Text style={{ color: palette.foreground, fontSize: 12.5, fontWeight: '700' }}>
                            Edit Profile
                          </Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          onPress={() => signOut().catch(() => { })}
                          style={[styles.actionPill, { backgroundColor: 'rgba(239,68,68,0.16)', flex: 1 }]}
                        >
                          <Text style={{ color: '#f87171', fontSize: 12.5, fontWeight: '700' }}>
                            Sign out
                          </Text>
                        </TouchableOpacity>
                      </View>
                    </>
                  ) : (
                    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                      <View style={{ flex: 1 }}>
                        <Text style={{ color: palette.foreground, fontSize: 15, fontWeight: '700' }}>
                          Guest session
                        </Text>
                        <Text style={{ color: palette.mutedForeground, fontSize: 12, marginTop: 2 }}>
                          {Object.keys(watchlist).length} saved anime · Sign in to sync cloud history &amp; lists
                        </Text>
                      </View>
                      <TouchableOpacity
                        onPress={() => {
                          closeSettings();
                          openAuth('signin');
                        }}
                        style={[styles.actionPill, { backgroundColor: palette.primary }]}
                      >
                        <Text style={{ color: palette.primaryForeground, fontSize: 12.5, fontWeight: '700' }}>
                          Sign in
                        </Text>
                      </TouchableOpacity>
                    </View>
                  )}
                </KaizokuPanel>
              </>
            )}

            {settingsTab === 'accounts' && (
              <>
                <Text style={[styles.sectionTitle, { color: palette.foreground }]}>
                  Connected Accounts
                </Text>
                <KaizokuPanel style={{ padding: 14, gap: 12 }}>
                  <View style={[styles.accountRow, { backgroundColor: palette.secondary }]}>
                    <View style={[styles.accountBadge, { backgroundColor: '#02a9ff' }]}>
                      <Text style={{ color: '#fff', fontSize: 12, fontWeight: '900' }}>AL</Text>
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={{ color: palette.foreground, fontSize: 14, fontWeight: '700' }}>
                        {anilistUser ? anilistUser.name : 'AniList'}
                      </Text>
                      <Text style={{ color: palette.mutedForeground, fontSize: 11.5 }}>
                        {anilistUser ? 'Connected · Comments & activity enabled' : 'Connect for AniList comment replies'}
                      </Text>
                    </View>
                    {anilistUser ? (
                      <TouchableOpacity
                        onPress={() => disconnectAniList()}
                        style={[styles.actionPill, { backgroundColor: 'rgba(239,68,68,0.16)' }]}
                      >
                        <Text style={{ color: '#f87171', fontSize: 12, fontWeight: '700' }}>Disconnect</Text>
                      </TouchableOpacity>
                    ) : (
                      <TouchableOpacity
                        onPress={() => setAnilistConnectOpen((v) => !v)}
                        style={[styles.actionPill, { backgroundColor: palette.primary }]}
                      >
                        <Text style={{ color: palette.primaryForeground, fontSize: 12, fontWeight: '700' }}>
                          Connect
                        </Text>
                      </TouchableOpacity>
                    )}
                  </View>

                  {anilistConnectOpen && !anilistUser && (
                    <View style={{ gap: 10, paddingTop: 4 }}>
                      <Text style={{ color: palette.mutedForeground, fontSize: 12, lineHeight: 17 }}>
                        1. Tap "Authorize in Browser" to sign in on AniList.{'\n'}
                        2. Copy the access token from the redirect URL and paste it below.
                      </Text>
                      <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
                        <TextInput
                          value={clientId}
                          onChangeText={setClientId}
                          placeholder="Client ID"
                          placeholderTextColor={palette.mutedForeground}
                          style={[styles.inputBox, { width: 92, color: palette.foreground, backgroundColor: palette.secondary, borderColor: palette.border }]}
                        />
                        <TouchableOpacity
                          onPress={() =>
                            Linking.openURL(
                              `https://anilist.co/api/v2/oauth/authorize?client_id=${clientId}&response_type=token`
                            ).catch(() => { })
                          }
                          style={[styles.actionPill, { backgroundColor: '#02a9ff', flex: 1 }]}
                        >
                          <Text style={{ color: '#fff', fontSize: 12.5, fontWeight: '700' }}>
                            Authorize in Browser
                          </Text>
                        </TouchableOpacity>
                      </View>
                      <TextInput
                        value={manualToken}
                        onChangeText={setManualToken}
                        placeholder="Paste AniList token here..."
                        placeholderTextColor={palette.mutedForeground}
                        multiline
                        style={[styles.inputBox, { minHeight: 64, color: palette.foreground, backgroundColor: palette.secondary, borderColor: palette.border }]}
                      />
                      <TouchableOpacity
                        onPress={handleConnectAniList}
                        disabled={connectingAl || !manualToken.trim()}
                        style={[styles.actionPill, { backgroundColor: palette.primary }]}
                      >
                        {connectingAl ? (
                          <ActivityIndicator size="small" color={palette.primaryForeground} />
                        ) : (
                          <Text style={{ color: palette.primaryForeground, fontSize: 13, fontWeight: '700' }}>
                            Verify &amp; Save Token
                          </Text>
                        )}
                      </TouchableOpacity>
                    </View>
                  )}

                  <View style={[styles.accountRow, { backgroundColor: palette.secondary }]}>
                    <View style={[styles.accountBadge, { backgroundColor: '#6088d8' }]}>
                      <Text style={{ color: '#fff', fontSize: 11, fontWeight: '900' }}>MAL</Text>
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={{ color: palette.foreground, fontSize: 14, fontWeight: '700' }}>
                        MyAnimeList
                      </Text>
                      <Text style={{ color: palette.mutedForeground, fontSize: 11.5 }}>
                        MAL ID auto-linked via AniList &amp; Kiwi stream mapper
                      </Text>
                    </View>
                  </View>
                </KaizokuPanel>
              </>
            )}

            {settingsTab === 'data' && (
              <>
                <Text style={[styles.sectionTitle, { color: palette.foreground }]}>
                  Data Management
                </Text>
                <KaizokuPanel style={{ padding: 14, gap: 10 }}>
                  <TouchableOpacity
                    onPress={clearHistory}
                    style={[styles.actionPill, { backgroundColor: palette.secondary }]}
                  >
                    <Text style={{ color: palette.foreground, fontSize: 13, fontWeight: '700' }}>
                      Clear watch history
                    </Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    onPress={resetSettings}
                    style={[styles.actionPill, { backgroundColor: palette.secondary }]}
                  >
                    <Text style={{ color: palette.foreground, fontSize: 13, fontWeight: '700' }}>
                      Restore default settings
                    </Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    onPress={handleExportBackup}
                    style={[styles.actionPill, { backgroundColor: palette.primary }]}
                  >
                    <Text style={{ color: palette.primaryForeground, fontSize: 13, fontWeight: '700' }}>
                      Share / Export backup JSON
                    </Text>
                  </TouchableOpacity>
                </KaizokuPanel>
              </>
            )}

            {settingsTab === 'shortcuts' && (
              <>
                <Text style={[styles.sectionTitle, { color: palette.foreground }]}>
                  Player Touch Gestures
                </Text>
                <KaizokuPanel style={{ padding: 14, gap: 8 }}>
                  {[
                    ['Single Tap', 'Show / hide player controls'],
                    ['Double Tap Left / Right', 'Seek -10s / +10s (progressive)'],
                    ['Long Press Video', 'Hold for 2.0x playback speed'],
                    ['Swipe Up (Portrait)', 'Enter landscape fullscreen'],
                    ['Swipe Down (Fullscreen)', 'Exit fullscreen back to Watch'],
                    ['Swipe Down (Portrait)', 'Minimize to floating MiniPlayer'],
                    ['Home / App Switch', 'Auto-enter Android Picture-in-Picture'],
                  ].map(([gesture, desc]) => (
                    <View key={gesture} style={[styles.gestureRow, { borderBottomColor: palette.border }]}>
                      <Text style={{ color: palette.foreground, fontSize: 12.5, fontWeight: '700' }}>
                        {gesture}
                      </Text>
                      <Text style={{ color: palette.mutedForeground, fontSize: 12 }}>{desc}</Text>
                    </View>
                  ))}
                </KaizokuPanel>
              </>
            )}
          </ScrollView>
        </View>
      </View>

      <EditProfileModal visible={editProfileOpen} onClose={() => setEditProfileOpen(false)} />
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.62)',
    paddingHorizontal: 12,
  },
  dialog: {
    flex: 1,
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
  versionPill: {
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: 999,
  },
  closeBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
  },
  searchWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 12,
  },
  tabPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderRadius: 999,
    paddingHorizontal: 13,
    paddingVertical: 8,
  },
  sectionTitle: {
    fontSize: 17,
    fontWeight: '800',
    letterSpacing: -0.3,
  },
  fieldLabel: {
    fontSize: 13.5,
    fontWeight: '700',
  },
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  chipBtn: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 999,
  },
  avatarCircle: {
    width: 48,
    height: 48,
    borderRadius: 24,
    alignItems: 'center',
    justifyContent: 'center',
  },
  actionPill: {
    borderRadius: 999,
    paddingHorizontal: 16,
    paddingVertical: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  accountRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 12,
    borderRadius: 16,
  },
  accountBadge: {
    width: 38,
    height: 38,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  inputBox: {
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 9,
    fontSize: 13,
  },
  gestureRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
    gap: 12,
  },
});
