import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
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
import {
  createCommunityThread,
  fetchCommunityThreads,
  fetchThreadCommentsPage,
  saveThreadComment,
  toggleThreadLike,
} from '../api/anilistComments';
import { HistoryCard } from '../components/HistoryCard';
import { KaizokuPanel } from '../components/kaizokuGlass';
import { SiteFooter, useChrome } from '../components/SiteChrome';
import { SlidingPill } from '../components/ui/SlidingPill';
import { useApp } from '../context/AppContext';
import { useAuth } from '../context/AuthContext';
import { usePlayer } from '../context/PlayerContext';
import type { WatchlistStatus } from '../types/anime';

interface ForumCategory {
  id: number;
  name: string;
}

interface CommunityThreadItem {
  id: number;
  title: string;
  body: string;
  replyCount: number;
  viewCount: number;
  likeCount: number;
  isLiked: boolean;
  createdAt: number;
  repliedAt: number;
  user?: { id?: number; name?: string; avatar?: { medium?: string | null } };
  categories?: ForumCategory[];
  mediaCategories?: Array<{
    id: number;
    title?: { romaji?: string | null; english?: string | null; userPreferred?: string | null };
  }>;
}

const DEFAULT_CATEGORIES: ForumCategory[] = [
  { id: 1, name: 'Anime' },
  { id: 5, name: 'General' },
  { id: 7, name: 'Recommendations' },
  { id: 8, name: 'Release Discussion' },
  { id: 4, name: 'News' },
  { id: 9, name: 'Site Feedback' },
];

function stripCommentHtml(raw: string): string {
  return String(raw || '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function formatAgoSec(sec: number): string {
  if (!sec) return '';
  const diff = Math.max(0, Math.floor(Date.now() / 1000) - sec);
  if (diff < 60) return 'just now';
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
  return `${Math.floor(diff / 86400)}d ago`;
}

/* ==========================================================================
   COMMUNITY SCREEN (Live AniList Discussions — Zero Dummy Data)
   ========================================================================== */
export function CommunityScreen() {
  const navigation = useNavigation<any>();
  const insets = useSafeAreaInsets();
  const { palette, anilistUser, settings, openAuth } = useApp();
  const { onScrollY } = useChrome();

  const [selectedCatId, setSelectedCatId] = useState<number>(0);
  const [sort, setSort] = useState<'latest' | 'hot' | 'top'>('hot');
  const [searchText, setSearchText] = useState('');
  const [threads, setThreads] = useState<CommunityThreadItem[]>([]);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [composerOpen, setComposerOpen] = useState(false);
  const [draftTitle, setDraftTitle] = useState('');
  const [draftBody, setDraftBody] = useState('');
  const [draftCatId, setDraftCatId] = useState<number>(1);
  const [posting, setPosting] = useState(false);

  const [expandedId, setExpandedId] = useState<number | null>(null);
  const [repliesByThread, setRepliesByThread] = useState<Record<number, any[]>>({});
  const [loadingRepliesId, setLoadingRepliesId] = useState<number | null>(null);
  const [replyDrafts, setReplyDrafts] = useState<Record<number, string>>({});

  const loadThreads = useCallback(
    async (targetPage: number, append: boolean) => {
      if (!append) setLoading(true);
      setErrorMsg(null);
      try {
        const token = await AsyncStorage.getItem('@anilist_token');
        const res = await fetchCommunityThreads({
          page: targetPage,
          perPage: 25,
          sort,
          categoryId: selectedCatId > 0 ? selectedCatId : null,
          token,
        });
        const list = Array.isArray(res?.threads) ? res.threads : [];
        setThreads((prev) => {
          if (!append) return list;
          const seen = new Set(prev.map((t) => t.id));
          return [...prev, ...list.filter((t: CommunityThreadItem) => !seen.has(t.id))];
        });
        setPage(targetPage);
        setHasMore(Boolean(res?.hasMore));
      } catch (e: any) {
        setErrorMsg(e?.message || 'Unable to fetch community discussions.');
      } finally {
        setLoading(false);
      }
    },
    [sort, selectedCatId]
  );

  useEffect(() => {
    void loadThreads(1, false);
  }, [loadThreads]);

  const categories = useMemo(() => {
    const map = new Map<number, string>();
    for (const c of DEFAULT_CATEGORIES) map.set(c.id, c.name);
    for (const t of threads) {
      for (const c of t.categories || []) {
        if (c?.id && c?.name && !map.has(c.id)) map.set(c.id, c.name);
      }
    }
    return Array.from(map.entries()).map(([id, name]) => ({ id, name }));
  }, [threads]);

  const visibleThreads = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    if (!q) return threads;
    return threads.filter(
      (t) =>
        t.title.toLowerCase().includes(q) ||
        t.body.toLowerCase().includes(q) ||
        (t.user?.name || '').toLowerCase().includes(q)
    );
  }, [threads, searchText]);

  const requireAnilistToken = async (): Promise<string | null> => {
    const token = await AsyncStorage.getItem('@anilist_token');
    if (!token || !anilistUser) {
      Alert.alert(
        'AniList Required',
        'Connect your AniList account to post discussions, reply, or vote.',
        [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Connect AniList', onPress: () => openAuth('signin') },
        ]
      );
      return null;
    }
    return token;
  };

  const handleVote = async (thread: CommunityThreadItem) => {
    const token = await requireAnilistToken();
    if (!token) return;
    try {
      const updated = await toggleThreadLike(token, thread.id);
      setThreads((prev) =>
        prev.map((t) =>
          t.id === thread.id
            ? {
              ...t,
              likeCount: updated?.likeCount ?? t.likeCount,
              isLiked: updated?.isLiked ?? !t.isLiked,
            }
            : t
        )
      );
    } catch (e: any) {
      Alert.alert('Vote Failed', e?.message || 'Unable to toggle vote.');
    }
  };

  const createPost = async () => {
    if (!draftTitle.trim() || !draftBody.trim()) {
      Alert.alert('Missing Details', 'Enter both a title and post content.');
      return;
    }
    const token = await requireAnilistToken();
    if (!token) return;
    setPosting(true);
    try {
      const created = await createCommunityThread(token, {
        title: draftTitle.trim(),
        body: draftBody.trim(),
        categoryIds: [draftCatId],
      });
      if (created) setThreads((prev) => [created, ...prev]);
      setDraftTitle('');
      setDraftBody('');
      setComposerOpen(false);
    } catch (e: any) {
      Alert.alert('Post Failed', e?.message || 'Could not publish discussion.');
    } finally {
      setPosting(false);
    }
  };

  const toggleExpandThread = async (threadId: number) => {
    if (expandedId === threadId) {
      setExpandedId(null);
      return;
    }
    setExpandedId(threadId);
    if (!repliesByThread[threadId]) {
      setLoadingRepliesId(threadId);
      try {
        const token = await AsyncStorage.getItem('@anilist_token');
        const res = await fetchThreadCommentsPage(threadId, 1, token);
        setRepliesByThread((prev) => ({ ...prev, [threadId]: res.comments || [] }));
      } catch {
        // Ignore load errors
      } finally {
        setLoadingRepliesId(null);
      }
    }
  };

  const sendReply = async (threadId: number) => {
    const text = (replyDrafts[threadId] || '').trim();
    if (!text) return;
    const token = await requireAnilistToken();
    if (!token) return;
    try {
      await saveThreadComment(token, threadId, text, null);
      setReplyDrafts((prev) => ({ ...prev, [threadId]: '' }));
      const res = await fetchThreadCommentsPage(threadId, 1, token);
      setRepliesByThread((prev) => ({ ...prev, [threadId]: res.comments || [] }));
      setThreads((prev) =>
        prev.map((t) => (t.id === threadId ? { ...t, replyCount: t.replyCount + 1 } : t))
      );
    } catch (e: any) {
      Alert.alert('Reply Failed', e?.message || 'Could not post reply.');
    }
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
          gap: 14,
        }}
      >
        <View>
          <Text style={[styles.pageTitle, { color: palette.foreground }]}>Community</Text>
          <Text style={{ color: palette.mutedForeground, fontSize: 13, marginTop: 4 }}>
            Live anime discussions powered by AniList
          </Text>
        </View>

        <TextInput
          value={searchText}
          onChangeText={setSearchText}
          placeholder="Filter discussions..."
          placeholderTextColor={palette.mutedForeground}
          style={[
            styles.inputBox,
            { color: palette.foreground, backgroundColor: palette.secondary, borderColor: palette.border },
          ]}
        />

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
          <TouchableOpacity
            onPress={() => setSelectedCatId(0)}
            style={[
              styles.catChip,
              {
                backgroundColor: selectedCatId === 0 ? palette.primary : palette.glassFill,
                borderColor: selectedCatId === 0 ? palette.primary : palette.glassStroke,
              },
            ]}
          >
            <Text
              style={{
                color: selectedCatId === 0 ? palette.primaryForeground : palette.mutedForeground,
                fontSize: 12,
                fontWeight: '700',
              }}
            >
              All
            </Text>
          </TouchableOpacity>
          {categories.map((cat) => {
            const active = selectedCatId === cat.id;
            return (
              <TouchableOpacity
                key={cat.id}
                onPress={() => setSelectedCatId(cat.id)}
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
                  {cat.name}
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
              {categories.map((c) => {
                const active = draftCatId === c.id;
                return (
                  <TouchableOpacity
                    key={c.id}
                    onPress={() => setDraftCatId(c.id)}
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
                      {c.name}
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
                disabled={posting}
                onPress={() => void createPost()}
                style={[styles.primaryPill, { backgroundColor: palette.primary, opacity: posting ? 0.6 : 1 }]}
              >
                <Text style={{ color: palette.primaryForeground, fontSize: 12, fontWeight: '800' }}>
                  {posting ? 'Publishing...' : 'Publish'}
                </Text>
              </TouchableOpacity>
            </View>
          </KaizokuPanel>
        )}

        {errorMsg ? (
          <KaizokuPanel style={{ padding: 16, gap: 10 }}>
            <Text style={{ color: '#f87171', fontSize: 13 }}>{errorMsg}</Text>
            <TouchableOpacity
              onPress={() => void loadThreads(1, false)}
              style={[styles.primaryPill, { backgroundColor: palette.secondary, alignSelf: 'flex-start' }]}
            >
              <Text style={{ color: palette.foreground, fontSize: 12, fontWeight: '700' }}>Retry</Text>
            </TouchableOpacity>
          </KaizokuPanel>
        ) : null}

        {loading ? (
          <View style={{ paddingVertical: 40, alignItems: 'center' }}>
            <ActivityIndicator size="small" color={palette.primary} />
          </View>
        ) : (
          <View style={{ gap: 12 }}>
            {visibleThreads.map((post) => {
              const expanded = expandedId === post.id;
              const replies = repliesByThread[post.id] || [];
              return (
                <KaizokuPanel key={post.id} style={{ padding: 14, gap: 10 }}>
                  <View style={{ flexDirection: 'row', gap: 12, alignItems: 'flex-start' }}>
                    <TouchableOpacity
                      onPress={() => void handleVote(post)}
                      style={[
                        styles.voteBtn,
                        { backgroundColor: post.isLiked ? palette.primary : palette.secondary },
                      ]}
                    >
                      <Ionicons
                        name="arrow-up"
                        size={16}
                        color={post.isLiked ? palette.primaryForeground : palette.mutedForeground}
                      />
                      <Text
                        style={{
                          color: post.isLiked ? palette.primaryForeground : palette.foreground,
                          fontSize: 12,
                          fontWeight: '800',
                        }}
                      >
                        {post.likeCount}
                      </Text>
                    </TouchableOpacity>

                    <View style={{ flex: 1, gap: 5 }}>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                        {(post.categories || []).slice(0, 2).map((c) => (
                          <View key={c.id} style={[styles.tagPill, { backgroundColor: palette.secondary }]}>
                            <Text style={{ color: palette.foreground, fontSize: 11, fontWeight: '700' }}>
                              {c.name}
                            </Text>
                          </View>
                        ))}
                        {(post.mediaCategories || []).slice(0, 1).map((m) => (
                          <TouchableOpacity
                            key={m.id}
                            onPress={() => navigation.navigate('Info', { id: m.id })}
                            style={[styles.tagPill, { backgroundColor: palette.primary }]}
                          >
                            <Text style={{ color: palette.primaryForeground, fontSize: 11, fontWeight: '700' }}>
                              {getDisplayTitle(m as any, settings.titleLanguage)}
                            </Text>
                          </TouchableOpacity>
                        ))}
                        <Text style={{ color: palette.mutedForeground, fontSize: 11.5 }}>
                          by {post.user?.name || 'User'} · {formatAgoSec(post.repliedAt || post.createdAt)}
                        </Text>
                      </View>

                      <TouchableOpacity onPress={() => void toggleExpandThread(post.id)}>
                        <Text style={{ color: palette.foreground, fontSize: 15, fontWeight: '800' }}>
                          {post.title}
                        </Text>
                        {post.body ? (
                          <Text
                            numberOfLines={expanded ? undefined : 3}
                            style={{ color: palette.mutedForeground, fontSize: 12.5, lineHeight: 18, marginTop: 4 }}
                          >
                            {post.body}
                          </Text>
                        ) : null}
                      </TouchableOpacity>

                      <TouchableOpacity
                        onPress={() => void toggleExpandThread(post.id)}
                        style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingTop: 4 }}
                      >
                        <Ionicons name="chatbubble-outline" size={13} color={palette.mutedForeground} />
                        <Text style={{ color: palette.mutedForeground, fontSize: 11.5, fontWeight: '700' }}>
                          {post.replyCount} replies · {post.viewCount} views
                        </Text>
                      </TouchableOpacity>
                    </View>
                  </View>

                  {expanded && (
                    <View style={{ borderTopWidth: 1, borderTopColor: palette.border, paddingTop: 10, gap: 8 }}>
                      <View style={{ flexDirection: 'row', gap: 8 }}>
                        <TextInput
                          value={replyDrafts[post.id] || ''}
                          onChangeText={(txt) => setReplyDrafts((prev) => ({ ...prev, [post.id]: txt }))}
                          placeholder="Write a reply..."
                          placeholderTextColor={palette.mutedForeground}
                          style={[
                            styles.inputBox,
                            { flex: 1, color: palette.foreground, backgroundColor: palette.secondary, borderColor: palette.border },
                          ]}
                        />
                        <TouchableOpacity
                          onPress={() => void sendReply(post.id)}
                          style={[styles.primaryPill, { backgroundColor: palette.primary }]}
                        >
                          <Text style={{ color: palette.primaryForeground, fontSize: 12, fontWeight: '800' }}>
                            Reply
                          </Text>
                        </TouchableOpacity>
                      </View>

                      {loadingRepliesId === post.id ? (
                        <ActivityIndicator size="small" color={palette.primary} />
                      ) : replies.length === 0 ? (
                        <Text style={{ color: palette.mutedForeground, fontSize: 12 }}>
                          No replies yet.
                        </Text>
                      ) : (
                        replies.map((r) => (
                          <View
                            key={String(r.id)}
                            style={{ backgroundColor: palette.secondary, borderRadius: 12, padding: 10, gap: 4 }}
                          >
                            <Text style={{ color: palette.foreground, fontSize: 12, fontWeight: '700' }}>
                              {r.user?.name || 'User'} · {formatAgoSec(r.createdAt || 0)}
                            </Text>
                            <Text style={{ color: palette.mutedForeground, fontSize: 12, lineHeight: 17 }}>
                              {stripCommentHtml(r.comment || '')}
                            </Text>
                          </View>
                        ))
                      )}
                    </View>
                  )}
                </KaizokuPanel>
              );
            })}

            {hasMore && (
              <TouchableOpacity
                onPress={() => void loadThreads(page + 1, true)}
                style={[styles.primaryPill, { backgroundColor: palette.secondary, alignSelf: 'center' }]}
              >
                <Text style={{ color: palette.foreground, fontSize: 12, fontWeight: '700' }}>
                  Load more discussions
                </Text>
              </TouchableOpacity>
            )}
          </View>
        )}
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
