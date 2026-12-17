import React, { useEffect, useMemo, useState } from 'react';
import {
  Image,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  fetchWeeklySchedule,
  formatRelativeAired,
  getDisplayTitle,
} from '../api/anilist';
import { KaizokuPanel } from '../components/kaizokuGlass';
import { SkeletonBox } from '../components/SectionSkeleton';
import { SiteFooter, useChrome } from '../components/SiteChrome';
import { SlidingPill } from '../components/ui/SlidingPill';
import { useApp } from '../context/AppContext';
import { usePlayer } from '../context/PlayerContext';
import { kaizoku_RADII } from '../theme/kaizokuTheme';
import type { AiringScheduleItem } from '../types/anime';

const DAYS = [
  { short: 'Mon', dayIdx: 1 },
  { short: 'Tue', dayIdx: 2 },
  { short: 'Wed', dayIdx: 3 },
  { short: 'Thu', dayIdx: 4 },
  { short: 'Fri', dayIdx: 5 },
  { short: 'Sat', dayIdx: 6 },
  { short: 'Sun', dayIdx: 0 },
];

function getWeekBounds(weekOffset: number) {
  const now = new Date();
  const day = now.getDay();
  const diffToMonday = day === 0 ? -6 : 1 - day;
  const monday = new Date(now);
  monday.setHours(0, 0, 0, 0);
  monday.setDate(monday.getDate() + diffToMonday + weekOffset * 7);
  const sundayEnd = new Date(monday);
  sundayEnd.setDate(monday.getDate() + 7);
  return {
    startSec: Math.floor(monday.getTime() / 1000),
    endSec: Math.floor(sundayEnd.getTime() / 1000) - 1,
    monday,
    sunday: new Date(sundayEnd.getTime() - 1000),
  };
}

export function ScheduleScreen() {
  const insets = useSafeAreaInsets();
  const { settings, palette } = useApp();
  const { openWatch } = usePlayer();
  const { onScrollY } = useChrome();

  const [weekOffset, setWeekOffset] = useState(0);
  const [selectedDay, setSelectedDay] = useState<number>(() => new Date().getDay());
  const [audio, setAudio] = useState<'all' | 'sub' | 'dub'>('all');
  const [schedules, setSchedules] = useState<AiringScheduleItem[]>([]);
  const [loading, setLoading] = useState(true);

  const bounds = useMemo(() => getWeekBounds(weekOffset), [weekOffset]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    fetchWeeklySchedule(bounds.startSec, bounds.endSec, settings.adultContent)
      .then((res) => {
        if (!cancelled) setSchedules(res);
      })
      .catch(() => {
        if (!cancelled) setSchedules([]);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [bounds.startSec, bounds.endSec, settings.adultContent]);

  const dayItems = useMemo(() => {
    return schedules.filter((item) => {
      const d = new Date(item.airingAt * 1000).getDay();
      if (d !== selectedDay) return false;
      if (audio === 'dub') return (item.media.dubCount ?? 0) > 0;
      if (audio === 'sub') return (item.media.subCount ?? 0) > 0;
      return true;
    });
  }, [schedules, selectedDay, audio]);

  const rangeLabel = `${bounds.monday.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
  })} – ${bounds.sunday.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
  })}`;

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
          <Text style={[styles.pageTitle, { color: palette.foreground }]}>Schedule</Text>
          <Text style={{ color: palette.mutedForeground, fontSize: 13, marginTop: 4 }}>
            Weekly airing timetable fetched live from AniList
          </Text>
        </View>

        <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
          <View
            style={[
              styles.weekNav,
              { backgroundColor: palette.glassFill, borderColor: palette.glassStroke },
            ]}
          >
            <TouchableOpacity
              onPress={() => setWeekOffset((w) => w - 1)}
              style={styles.weekArrowBtn}
            >
              <Ionicons name="chevron-back" size={16} color={palette.foreground} />
            </TouchableOpacity>
            <Text style={{ color: palette.foreground, fontSize: 12, fontWeight: '700', paddingHorizontal: 8 }}>
              {rangeLabel}
            </Text>
            <TouchableOpacity
              onPress={() => setWeekOffset((w) => w + 1)}
              style={styles.weekArrowBtn}
            >
              <Ionicons name="chevron-forward" size={16} color={palette.foreground} />
            </TouchableOpacity>
          </View>

          <SlidingPill
            compact
            value={audio}
            onChange={(v) => setAudio(v as 'all' | 'sub' | 'dub')}
            options={[
              { key: 'all', label: 'All' },
              { key: 'sub', label: 'Sub' },
              { key: 'dub', label: 'Dub' },
            ]}
          />
        </View>

        {/* 7-Column Day Strip */}
        <SlidingPill
          fullWidth
          compact
          value={String(selectedDay)}
          onChange={(d) => setSelectedDay(Number(d))}
          options={DAYS.map((d) => ({ key: String(d.dayIdx), label: d.short }))}
          style={{ padding: 4 }}
        />

        {loading ? (
          <View style={{ gap: 12 }}>
            {Array.from({ length: 6 }).map((_, i) => (
              <SkeletonBox
                key={i}
                style={{ width: '100%', height: 104, borderRadius: kaizoku_RADII.panel }}
              />
            ))}
          </View>
        ) : dayItems.length === 0 ? (
          <KaizokuPanel style={{ padding: 36, alignItems: 'center' }}>
            <Text style={{ color: palette.mutedForeground, fontSize: 13.5, textAlign: 'center' }}>
              No scheduled episodes matched this day &amp; filter.
            </Text>
          </KaizokuPanel>
        ) : (
          <View style={{ gap: 10 }}>
            {dayItems.map((item) => {
              const title = getDisplayTitle(item.media, settings.titleLanguage);
              const timeStr = new Date(item.airingAt * 1000).toLocaleTimeString([], {
                hour: '2-digit',
                minute: '2-digit',
              });
              const isPast = item.airingAt * 1000 < Date.now();
              const rel = formatRelativeAired(item.airingAt);
              const cover =
                item.media.coverImage?.medium || item.media.coverImage?.large || '';

              return (
                <KaizokuPanel key={item.id} style={styles.schedCard}>
                  <TouchableOpacity
                    activeOpacity={0.84}
                    onPress={() =>
                      openWatch(
                        item.media,
                        item.episode,
                        audio === 'dub' ? 'dub' : settings.defaultAudio
                      )
                    }
                    style={styles.schedInner}
                  >
                    <Image
                      source={{ uri: cover }}
                      style={[styles.poster, { backgroundColor: palette.muted }]}
                      resizeMode="cover"
                    />
                    <View style={{ flex: 1, gap: 6 }}>
                      <View style={styles.schedTop}>
                        <Text style={{ color: palette.mutedForeground, fontSize: 12, fontWeight: '700' }}>
                          {timeStr}
                        </Text>
                        <View
                          style={[
                            styles.timeBadge,
                            {
                              backgroundColor: isPast
                                ? 'rgba(16,185,129,0.16)'
                                : 'rgba(245,158,11,0.16)',
                            },
                          ]}
                        >
                          <Text
                            style={{
                              color: isPast ? '#34d399' : '#fbbf24',
                              fontSize: 11,
                              fontWeight: '700',
                            }}
                          >
                            {isPast ? `Aired · ${rel}` : rel}
                          </Text>
                        </View>
                      </View>

                      <Text
                        numberOfLines={1}
                        style={{ color: palette.foreground, fontSize: 14, fontWeight: '800' }}
                      >
                        {title}
                      </Text>

                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                        <Text style={{ color: palette.foreground, fontSize: 12, fontWeight: '700' }}>
                          Episode {item.episode}
                        </Text>
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 3 }}>
                          <MaterialCommunityIcons
                            name="closed-caption"
                            size={13}
                            color={palette.mutedForeground}
                          />
                          <Text style={{ color: palette.mutedForeground, fontSize: 11.5 }}>Sub</Text>
                        </View>
                        {(item.media.dubCount ?? 0) > 0 && (
                          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 3 }}>
                            <Ionicons name="mic" size={12} color={palette.mutedForeground} />
                            <Text style={{ color: palette.mutedForeground, fontSize: 11.5 }}>Dub</Text>
                          </View>
                        )}
                      </View>
                    </View>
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
  weekNav: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 999,
    borderWidth: 1,
    padding: 4,
  },
  weekArrowBtn: {
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center',
  },
  schedCard: {
    padding: 10,
  },
  schedInner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  poster: {
    width: 62,
    height: 90,
    borderRadius: 12,
  },
  schedTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  timeBadge: {
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: 999,
  },
});
