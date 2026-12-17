import React, { useEffect, useMemo, useState } from 'react';
import {
  Image,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Ionicons } from '@expo/vector-icons';
import { useNavigation } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { getDisplayTitle } from '../api/anilist';
import { HistoryCard } from '../components/HistoryCard';
import { KaizokuPanel } from '../components/kaizokuGlass';
import { SiteFooter, useChrome } from '../components/SiteChrome';
import { SlidingPill } from '../components/ui/SlidingPill';
import { useApp } from '../context/AppContext';
import { useAuth } from '../context/AuthContext';
import { usePlayer } from '../context/PlayerContext';
import type { WatchlistStatus } from '../types/anime';

const FORUM_CATEGORIES = [
  'All',
  'General',
  'Recommendations',
  'Reviews',
  'Theories & Spoilers',
  'Content Requests',
  'Help & Support',
  'Kaizoku Feedback',
] as const;

interface ForumPost {
  id: string;
  category: (typeof FORUM_CATEGORIES)[number];
  title: string;
  body: string;
  author: string;
  votes: number;
  voted: boolean;
  replies: number;
  createdAt: number;
}

const COMMUNITY_STORAGE_KEY = '@kaizoku_community_posts_v1';

const INITIAL_POSTS: ForumPost[] = [
  {
    id: 'p1',
    category: 'Kaizoku Feedback',
    title: 'kaizoku UI + Kaizoku HLS Multi-Server Player',
    body: 'Switch seamlessly between Black (AMOLED), Dark, Light, and Full Glass themes in Settings, while streaming with multi-server extraction, PiP, and 7-minute ahead prefetching.',
    author: 'KaizokuTeam',
    votes: 64,
    voted: false,
    replies: 14,
    createdAt: Date.now() - 1000 * 60 * 90,
  },
  {
    id: 'p2',
    category: 'Recommendations',
    title: 'Best sakuga & atmospheric anime from recent AniList seasons?',
    body: 'Check out the Discover trailer strip and Trending filters — drop your favorite atmospheric fantasy and sci-fi series below!',
    author: 'SakugaArchive',
    votes: 42,
    voted: false,
    replies: 9,
    createdAt: Date.now() - 1000 * 60 * 240,
  },
  {
    id: 'p3',
    category: 'General',
    title: 'Pro Tip: Player Touch Gestures & Miniplayer',
    body: 'Double-tap left/right to seek 10s, hold anywhere for 2x speed, swipe up for landscape fullscreen, and swipe down in portrait to pop into a draggable miniplayer!',
    author: 'LayoutLab',
    votes: 29,
    voted: false,
    replies: 5,
    createdAt: Date.now() - 1000 * 60 * 400,
  },
];

/* ==========================================================================
   COMMUNITY SCREEN
   ========================================================================== */
export function CommunityScreen() {
  const insets = useSafeAreaInsets();
  const { palette, anilistUser } = useApp();
  const { user } = useAuth() as { user: { displayName?: string; email?: string } | null };
  const { onScrollY } = useChrome();

  const [category, setCategory] = useState<(typeof FORUM_CATEGORIES)[number]>('All');
  const [sort, setSort] = useState<'latest' | 'hot' | 'top'>('hot');
  const [posts, setPosts] = useState<ForumPost[]>(INITIAL_POSTS);
  const [composerOpen, setComposerOpen] = useState(false);
  const [draftTitle, setDraftTitle] = useState('');
  const [draftBody, setDraftBody] = useState('');
  const [draftCat, setDraftCat] = useState<(typeof FORUM_CATEGORIES)[number]>('General');

  useEffect(() => {
    AsyncStorage.getItem(COMMUNITY_STORAGE_KEY)
      .then((raw) => {
        if (raw) {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed) && parsed.length > 0) setPosts(parsed);
        }
      })
      .catch(() => { });
  }, []);

  const persistPosts = (next: ForumPost[]) => {
    setPosts(next);
    AsyncStorage.setItem(COMMUNITY_STORAGE_KEY, JSON.stringify(next)).catch(() => { });
  };

  const visiblePosts = useMemo(() => {
    const filtered = category === 'All' ? posts : posts.filter((p) => p.category === category);
    return [...filtered].sort((a, b) => {
      if (sort === 'top') return b.votes - a.votes;
      if (sort === 'latest') return b.createdAt - a.createdAt;
      return b.votes + b.replies * 2 - (a.votes + a.replies * 2);
    });
  }, [category, posts, sort]);

  const createPost = () => {
    if (!draftTitle.trim()) return;
    const author =
      user?.displayName || anilistUser?.name || user?.email?.split('@')[0] || 'GuestPirate';
    const next: ForumPost[] = [
      {
        id: String(Date.now()),
        category: draftCat,
        title: draftTitle.trim(),
        body: draftBody.trim() || 'Community discussion post.',
        author,
        votes: 1,
        voted: true,
        replies: 0,
        createdAt: Date.now(),
      },
      ...posts,
    ];
    persistPosts(next);
    setDraftTitle('');
    setDraftBody('');
    setComposerOpen(false);
  };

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
          <Text style={[styles.pageTitle, { color: palette.foreground }]}>Community</Text>
          <Text style={{ color: palette.mutedForeground, fontSize: 13, marginTop: 4 }}>
            Categorized discussion feed &amp; community notes
          </Text>
        </View>

        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
          <SlidingPill
            compact
            value={sort}
            onChange={(v) => setSort(v as 'latest' | 'hot' | 'top')}
            options={[
              { key: 'latest', label: 'Latest' },
              { key: 'hot', label: 'Hot' },
              { key: 'top', label: 'Top' },
            ]}
          />

          <TouchableOpacity
            onPress={() => setComposerOpen((v) => !v)}
            style={[styles.primaryPill, { backgroundColor: palette.primary }]}
          >
            <Ionicons name="add" size={16} color={palette.primaryForeground} />
            <Text style={{ color: palette.primaryForeground, fontSize: 12.5, fontWeight: '800' }}>
              New post
            </Text>
          </TouchableOpacity>
        </View>

        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
          {FORUM_CATEGORIES.map((cat) => {
            const active = category === cat;
            return (
              <TouchableOpacity
                key={cat}
                onPress={() => setCategory(cat)}
                style={[
                  styles.catChip,
                  {
                    backgroundColor: active ? palette.primary : palette.glassFill,
                    borderColor: active ? palette.primary : palette.glassStroke,
                  },
                ]}
              >
                <Text
                  style={{
                    color: active ? palette.primaryForeground : palette.mutedForeground,
                    fontSize: 12,
                    fontWeight: '700',
                  }}
                >
                  {cat}
                </Text>
              </TouchableOpacity>
            );
          })}
        </ScrollView>

        {composerOpen && (
          <KaizokuPanel style={{ padding: 14, gap: 10 }}>
            <TextInput
              value={draftTitle}
              onChangeText={setDraftTitle}
              placeholder="Post title..."
              placeholderTextColor={palette.mutedForeground}
              style={[
                styles.inputBox,
                { color: palette.foreground, backgroundColor: palette.secondary, borderColor: palette.border },
              ]}
            />
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
              {FORUM_CATEGORIES.filter((c) => c !== 'All').map((c) => {
                const active = draftCat === c;
                return (
                  <TouchableOpacity
                    key={c}
                    onPress={() => setDraftCat(c)}
                    style={[
                      styles.catChip,
                      {
                        backgroundColor: active ? palette.primary : palette.secondary,
                        borderColor: palette.border,
                      },
                    ]}
                  >
                    <Text
                      style={{
                        color: active ? palette.primaryForeground : palette.foreground,
                        fontSize: 11.5,
                        fontWeight: '700',
                      }}
                    >
                      {c}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </ScrollView>
            <TextInput
              value={draftBody}
              onChangeText={setDraftBody}
              placeholder="Share your thoughts..."
              placeholderTextColor={palette.mutedForeground}
              multiline
              style={[
                styles.inputBox,
                {
                  minHeight: 74,
                  textAlignVertical: 'top',
                  color: palette.foreground,
                  backgroundColor: palette.secondary,
                  borderColor: palette.border,
                },
              ]}
            />
            <View style={{ flexDirection: 'row', justifyContent: 'flex-end', gap: 8 }}>
              <TouchableOpacity
                onPress={() => setComposerOpen(false)}
                style={[styles.primaryPill, { backgroundColor: palette.secondary }]}
              >
                <Text style={{ color: palette.foreground, fontSize: 12, fontWeight: '700' }}>
                  Cancel
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={createPost}
                style={[styles.primaryPill, { backgroundColor: palette.primary }]}
              >
                <Text style={{ color: palette.primaryForeground, fontSize: 12, fontWeight: '800' }}>
                  Publish
                </Text>
              </TouchableOpacity>
            </View>
          </KaizokuPanel>
        )}

        <View style={{ gap: 12 }}>
          {visiblePosts.map((post) => (
            <KaizokuPanel key={post.id} style={styles.postCard}>
              <TouchableOpacity
                onPress={() =>
                  persistPosts(
                    posts.map((p) =>
                      p.id === post.id
                        ? { ...p, voted: !p.voted, votes: p.voted ? p.votes - 1 : p.votes + 1 }
                        : p
                    )
                  )
                }
                style={[
                  styles.voteBtn,
                  { backgroundColor: post.voted ? palette.primary : palette.secondary },
                ]}
              >
                <Ionicons
                  name="arrow-up"
                  size={16}
                  color={post.voted ? palette.primaryForeground : palette.mutedForeground}
                />
                <Text
                  style={{
                    color: post.voted ? palette.primaryForeground : palette.foreground,
                    fontSize: 12,
                    fontWeight: '800',
                  }}
                >
                  {post.votes}
                </Text>
              </TouchableOpacity>

              <View style={{ flex: 1, gap: 5 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <View style={[styles.tagPill, { backgroundColor: palette.secondary }]}>
                    <Text style={{ color: palette.foreground, fontSize: 11, fontWeight: '700' }}>
                      {post.category}
                    </Text>
                  </View>
                  <Text style={{ color: palette.mutedForeground, fontSize: 11.5 }}>
                    by {post.author}
                  </Text>
                </View>

                <Text style={{ color: palette.foreground, fontSize: 15, fontWeight: '800' }}>
                  {post.title}
                </Text>
                <Text style={{ color: palette.mutedForeground, fontSize: 12.5, lineHeight: 18 }}>
                  {post.body}
                </Text>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5, paddingTop: 2 }}>
                  <Ionicons name="chatbubble-outline" size={13} color={palette.mutedForeground} />
                  <Text style={{ color: palette.mutedForeground, fontSize: 11.5 }}>
                    {post.replies} replies
                  </Text>
                </View>
              </View>
            </KaizokuPanel>
          ))}
        </View>
      </View>

      <SiteFooter />
    </ScrollView>
  );
}

/* ==========================================================================
   HISTORY SCREEN
   ========================================================================== */
export function HistoryScreen() {
  const navigation = useNavigation<any>();
  const insets = useSafeAreaInsets();
  const { history, clearHistory, settings, updateSettings, palette } = useApp();
  const { openWatch } = usePlayer();
  const { onScrollY } = useChrome();

  const grouped = useMemo(() => {
    const todayStart = new Date();
    todayStart.setHours(0, 0, 0, 0);
    const yesterdayStart = todayStart.getTime() - 86400000;

    const groups: Array<{ label: string; items: typeof history }> = [
      { label: 'Today', items: [] },
      { label: 'Yesterday', items: [] },
      { label: 'Earlier', items: [] },
    ];

    for (const item of history) {
      if (item.watchedAt >= todayStart.getTime()) groups[0].items.push(item);
      else if (item.watchedAt >= yesterdayStart) groups[1].items.push(item);
      else groups[2].items.push(item);
    }
    return groups.filter((g) => g.items.length > 0);
  }, [history]);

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
          gap: 18,
        }}
      >
        <View>
          <Text style={[styles.pageTitle, { color: palette.foreground }]}>History</Text>
          <Text style={{ color: palette.mutedForeground, fontSize: 13, marginTop: 4 }}>
            Episodes watched across local &amp; cloud sessions
          </Text>
        </View>

        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          <TouchableOpacity
            onPress={() => updateSettings({ pauseHistory: !settings.pauseHistory })}
            style={[
              styles.primaryPill,
              {
                backgroundColor: settings.pauseHistory
                  ? 'rgba(245,158,11,0.2)'
                  : palette.glassFill,
                borderColor: settings.pauseHistory
                  ? 'rgba(245,158,11,0.45)'
                  : palette.glassStroke,
                borderWidth: 1,
              },
            ]}
          >
            <Ionicons
              name={settings.pauseHistory ? 'play' : 'pause'}
              size={14}
              color={settings.pauseHistory ? '#fbbf24' : palette.foreground}
            />
            <Text
              style={{
                color: settings.pauseHistory ? '#fbbf24' : palette.foreground,
                fontSize: 12.5,
                fontWeight: '700',
              }}
            >
              {settings.pauseHistory ? 'Resume history' : 'Pause history'}
            </Text>
          </TouchableOpacity>

          {history.length > 0 ? (
            <TouchableOpacity
              onPress={clearHistory}
              style={[styles.primaryPill, { backgroundColor: 'rgba(239,68,68,0.16)' }]}
            >
              <Ionicons name="trash-outline" size={14} color="#f87171" />
              <Text style={{ color: '#f87171', fontSize: 12.5, fontWeight: '700' }}>
                Clear all
              </Text>
            </TouchableOpacity>
          ) : null}
        </View>

        {grouped.length === 0 ? (
          <KaizokuPanel style={{ padding: 36, alignItems: 'center', gap: 10 }}>
            <Ionicons name="time-outline" size={32} color={palette.mutedForeground} />
            <Text style={{ color: palette.foreground, fontSize: 15, fontWeight: '800' }}>
              No watch history yet
            </Text>
            <Text style={{ color: palette.mutedForeground, fontSize: 12.5, textAlign: 'center' }}>
              Open any anime and tap Play to populate Continue Watching and History.
            </Text>
            <TouchableOpacity
              onPress={() => navigation.navigate('Trending')}
              style={[styles.primaryPill, { backgroundColor: palette.primary, marginTop: 4 }]}
            >
              <Text style={{ color: palette.primaryForeground, fontSize: 12.5, fontWeight: '800' }}>
                Browse Trending
              </Text>
            </TouchableOpacity>
          </KaizokuPanel>
        ) : (
          <View style={{ gap: 22 }}>
            {grouped.map((g) => (
              <View key={g.label} style={{ gap: 10 }}>
                <Text style={{ color: palette.foreground, fontSize: 17, fontWeight: '800' }}>
                  {g.label}
                </Text>
                <View style={{ gap: 12 }}>
                  {g.items.map((item) => (
                    <HistoryCard
                      key={item.anime.id}
                      item={item}
                      cardWidth={undefined}
                      style={{ width: '100%' }}
                      onPress={() => openWatch(item.anime, item.episode, item.audio)}
                    />
                  ))}
                </View>
              </View>
            ))}
          </View>
        )}
      </View>

      <SiteFooter />
    </ScrollView>
  );
}

/* ==========================================================================
   PROFILE SCREEN
   ========================================================================== */
export function ProfileScreen() {
  const navigation = useNavigation<any>();
  const insets = useSafeAreaInsets();
  const { openAuth, openSettings, watchlist, openListEditor, settings, palette, anilistUser } =
    useApp();
  const { user } = useAuth() as {
    user: { displayName?: string; email?: string; photoURL?: string } | null;
  };
  const { onScrollY } = useChrome();

  const [filter, setFilter] = useState<'ALL' | 'FAVORITES' | WatchlistStatus>('ALL');

  const entries = useMemo(() => Object.values(watchlist), [watchlist]);
  const filtered = useMemo(() => {
    if (filter === 'ALL') return entries;
    if (filter === 'FAVORITES') return entries.filter((e) => e.favorite);
    return entries.filter((e) => e.status === filter);
  }, [entries, filter]);

  const displayName =
    user?.displayName || anilistUser?.name || user?.email?.split('@')[0] || 'Guest Profile';
  const avatarUri = user?.photoURL || anilistUser?.avatar?.medium || null;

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
        <KaizokuPanel style={{ padding: 18, gap: 14 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
            {avatarUri ? (
              <Image source={{ uri: avatarUri }} style={{ width: 60, height: 60, borderRadius: 30 }} />
            ) : (
              <View style={[styles.profileAvatar, { backgroundColor: palette.primary }]}>
                <Text style={{ color: palette.primaryForeground, fontSize: 22, fontWeight: '800' }}>
                  {displayName[0]?.toUpperCase() || 'K'}
                </Text>
              </View>
            )}
            <View style={{ flex: 1 }}>
              <Text style={{ color: palette.foreground, fontSize: 20, fontWeight: '800' }}>
                {displayName}
              </Text>
              <Text style={{ color: palette.mutedForeground, fontSize: 12, marginTop: 2 }}>
                {entries.length} titles in watchlist · {entries.filter((e) => e.favorite).length}{' '}
                favorites
              </Text>
            </View>
          </View>

          <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
            {!user && (
              <TouchableOpacity
                onPress={() => openAuth('signin')}
                style={[styles.primaryPill, { backgroundColor: palette.primary }]}
              >
                <Text style={{ color: palette.primaryForeground, fontSize: 12.5, fontWeight: '800' }}>
                  Sign in / Cloud Sync
                </Text>
              </TouchableOpacity>
            )}
            {!anilistUser && (
              <TouchableOpacity
                onPress={() => openSettings('accounts')}
                style={[styles.primaryPill, { backgroundColor: '#02a9ff' }]}
              >
                <Text style={{ color: '#fff', fontSize: 12.5, fontWeight: '800' }}>
                  Connect AniList
                </Text>
              </TouchableOpacity>
            )}
          </View>
        </KaizokuPanel>

        <SlidingPill
          scrollable
          compact
          value={filter}
          onChange={(v) => setFilter(v as any)}
          options={[
            { key: 'ALL', label: 'All' },
            { key: 'WATCHING', label: 'Watching' },
            { key: 'PLANNING', label: 'Planning' },
            { key: 'COMPLETED', label: 'Completed' },
            { key: 'REWATCHING', label: 'Rewatching' },
            { key: 'PAUSED', label: 'Paused' },
            { key: 'DROPPED', label: 'Dropped' },
            { key: 'FAVORITES', label: 'Favorites' },
          ]}
        />

        {filtered.length === 0 ? (
          <KaizokuPanel style={{ padding: 36, alignItems: 'center' }}>
            <Text style={{ color: palette.mutedForeground, fontSize: 13, textAlign: 'center' }}>
              No entries in this list filter yet. Tap the + icon on any anime card to add it!
            </Text>
          </KaizokuPanel>
        ) : (
          <View style={{ gap: 10 }}>
            {filtered.map((entry) => {
              const title = getDisplayTitle(entry.anime, settings.titleLanguage);
              const cover =
                entry.anime.coverImage?.medium || entry.anime.coverImage?.large || '';
              return (
                <KaizokuPanel key={entry.anime.id} style={styles.watchEntryCard}>
                  <TouchableOpacity
                    activeOpacity={0.84}
                    onPress={() =>
                      navigation.navigate('Info', {
                        animeId: entry.anime.id,
                        previewAnime: entry.anime,
                      })
                    }
                    style={{ flexDirection: 'row', alignItems: 'center', gap: 12, flex: 1 }}
                  >
                    <Image
                      source={{ uri: cover }}
                      style={[styles.entryPoster, { backgroundColor: palette.muted }]}
                    />
                    <View style={{ flex: 1, gap: 5 }}>
                      <Text
                        numberOfLines={1}
                        style={{ color: palette.foreground, fontSize: 14, fontWeight: '800' }}
                      >
                        {title}
                      </Text>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                        <View style={[styles.tagPill, { backgroundColor: palette.secondary, flexDirection: 'row', alignItems: 'center', gap: 4 }]}>
                          <Ionicons name="checkmark" size={12} color={palette.foreground} />
                          <Text style={{ color: palette.foreground, fontSize: 11, fontWeight: '700', textTransform: 'capitalize' }}>
                            {entry.status.toLowerCase()}
                          </Text>
                        </View>
                        <Text style={{ color: palette.mutedForeground, fontSize: 11.5, fontWeight: '700' }}>
                          EP {entry.progress}
                        </Text>
                        {entry.score > 0 ? (
                          <Text style={{ color: palette.mutedForeground, fontSize: 11.5, fontWeight: '700' }}>
                            ★ {entry.score}
                          </Text>
                        ) : null}
                        {entry.favorite ? (
                          <Ionicons name="heart" size={13} color="#f472b6" />
                        ) : null}
                      </View>
                    </View>
                  </TouchableOpacity>

                  <TouchableOpacity
                    onPress={() => openListEditor(entry.anime)}
                    style={[styles.editBtn, { backgroundColor: palette.secondary }]}
                  >
                    <Ionicons name="options-outline" size={16} color={palette.foreground} />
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
  primaryPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderRadius: 999,
    paddingHorizontal: 15,
    paddingVertical: 9,
  },
  catChip: {
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 13,
    paddingVertical: 7,
  },
  inputBox: {
    borderRadius: 14,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 13.5,
  },
  postCard: {
    padding: 14,
    flexDirection: 'row',
    gap: 12,
    alignItems: 'flex-start',
  },
  voteBtn: {
    width: 44,
    height: 54,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
  },
  tagPill: {
    borderRadius: 999,
    paddingHorizontal: 9,
    paddingVertical: 3,
  },
  profileAvatar: {
    width: 60,
    height: 60,
    borderRadius: 30,
    alignItems: 'center',
    justifyContent: 'center',
  },
  watchEntryCard: {
    padding: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  entryPoster: {
    width: 52,
    height: 76,
    borderRadius: 12,
  },
  editBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
