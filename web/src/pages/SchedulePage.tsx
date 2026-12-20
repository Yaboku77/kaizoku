import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import {
  fetchWeeklySchedule,
  formatRelativeAired,
  getDisplayTitle,
  slugifyTitle,
} from '../api/anilist';
import { DubIcon, SubIcon } from '../components/kaizokuIcons';
import { SlidingPill } from '../components/ui/SlidingPill';
import { useReleaseTracks } from '../hooks/useReleaseTracks';
import { useApp } from '../context/AppContext';
import type { AiringScheduleItem } from '../types/anime';

const DAYS = [
  { short: 'Mon', full: 'Monday', dayIdx: 1 },
  { short: 'Tue', full: 'Tuesday', dayIdx: 2 },
  { short: 'Wed', full: 'Wednesday', dayIdx: 3 },
  { short: 'Thu', full: 'Thursday', dayIdx: 4 },
  { short: 'Fri', full: 'Friday', dayIdx: 5 },
  { short: 'Sat', full: 'Saturday', dayIdx: 6 },
  { short: 'Sun', full: 'Sunday', dayIdx: 0 },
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

export function SchedulePage() {
  const { settings } = useApp();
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

  const selected = useMemo(
    () => schedules.filter(item => new Date(item.airingAt * 1000).getDay() === selectedDay),
    [schedules, selectedDay]
  );
  const { results, checking } = useReleaseTracks(selected);
  const dayItems = selected.filter(item => audio === 'all' || results[item.id]?.[audio]);

  const rangeLabel = `${bounds.monday.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
  })} – ${bounds.sunday.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
  })}`;

  return (
    <div
      className="pt-[calc(58px+var(--tv-safe-top,0px)+var(--banner-height)+1.25rem)] min-[900px]:pt-[calc(var(--tv-nav-top)+var(--tv-nav-height)+var(--banner-height)+1.5rem)] pb-10"
      style={{
        paddingInline: 'var(--tv-gutter)',
        marginLeft: 'var(--rail-width)',
      }}
    >
      <div className="mb-6 flex flex-wrap items-center justify-between gap-4 hz-rise">
        <div>
          <h1 className="tv-page-title">Schedule</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Weekly airing timetable fetched live from AniList
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="tv-glass tv-compact-glass inline-flex items-center gap-1 rounded-full p-1">
            <button
              type="button"
              onClick={() => setWeekOffset((w) => w - 1)}
              aria-label="Previous week"
              className="tv-control grid size-8 place-items-center rounded-full hover:bg-accent cursor-pointer"
            >
              <ChevronLeft className="size-4" />
            </button>
            <span className="px-2.5 text-xs font-semibold tabular-nums">{rangeLabel}</span>
            <button
              type="button"
              onClick={() => setWeekOffset((w) => w + 1)}
              aria-label="Next week"
              className="tv-control grid size-8 place-items-center rounded-full hover:bg-accent cursor-pointer"
            >
              <ChevronRight className="size-4" />
            </button>
          </div>

          <SlidingPill className="tv-segmented tv-compact-glass">
            {(['all', 'sub', 'dub'] as const).map((m) => (
              <button
                key={m}
                type="button"
                aria-pressed={audio === m}
                onClick={() => setAudio(m)}
                className="capitalize !min-h-8 !px-3.5 !text-xs"
              >
                {m}
              </button>
            ))}
          </SlidingPill>
        </div>
      </div>

      {/* Desktop 2-Column Sticky Day Sidebar + Mobile 7-Column Strip */}
      <div className="grid grid-cols-1 min-[900px]:grid-cols-[220px_minmax(0,1fr)] gap-6 items-start">
        <aside className="min-[900px]:sticky min-[900px]:top-[calc(var(--tv-nav-top)+var(--tv-nav-height)+1rem)]">
          {/* Desktop Vertical SlidingPill */}
          <SlidingPill className="hidden min-[900px]:flex tv-panel p-2 flex-col gap-1">
            {DAYS.map((d) => {
              const active = selectedDay === d.dayIdx;
              return (
                <button
                  key={d.dayIdx}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setSelectedDay(d.dayIdx)}
                  className={`relative z-1 flex w-full items-center justify-between rounded-full px-4 py-2.5 text-sm font-semibold transition-colors cursor-pointer ${active ? 'text-primary-foreground' : 'text-muted-foreground hover:text-foreground'
                    }`}
                >
                  <span>{d.full}</span>
                </button>
              );
            })}
          </SlidingPill>

          {/* Mobile 7-Column Day Strip */}
          <SlidingPill className="grid min-[900px]:hidden grid-cols-7 gap-1 tv-panel p-1.5">
            {DAYS.map((d) => {
              const active = selectedDay === d.dayIdx;
              return (
                <button
                  key={d.dayIdx}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setSelectedDay(d.dayIdx)}
                  className={`relative z-1 rounded-full py-2 text-center text-xs font-semibold transition-colors cursor-pointer ${active ? 'text-primary-foreground' : 'text-muted-foreground'
                    }`}
                >
                  {d.short}
                </button>
              );
            })}
          </SlidingPill>
        </aside>

        <section>
          {loading || (checking && !dayItems.length) ? (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
              {Array.from({ length: 8 }).map((_, i) => (
                <div key={i} className="skeleton h-28 rounded-[var(--tv-radius-panel)]" />
              ))}
            </div>
          ) : dayItems.length === 0 ? (
            <div className="tv-panel p-10 text-center text-sm text-muted-foreground">
              No scheduled episodes matched this day &amp; filter.
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
              {dayItems.map((item) => {
                const title = getDisplayTitle(item.media, settings.titleLanguage);
                const slug = slugifyTitle(item.media.title.romaji || title);
                const timeStr = new Date(item.airingAt * 1000).toLocaleTimeString([], {
                  hour: '2-digit',
                  minute: '2-digit',
                });
                const isPast = item.airingAt * 1000 < Date.now();
                const rel = formatRelativeAired(item.airingAt);

                return (
                  <Link
                    key={item.id}
                    to={results[item.id]
                      ? `/watch/${item.media.id}/${slug}?ep=${item.episode}&audio=${audio === 'all' ? settings.defaultAudio : audio}`
                      : `/info/${item.media.id}/${slug}`}
                    className="group tv-panel tv-card-feedback flex items-center gap-3.5 p-3"
                  >
                    <div className="card-artwork h-24 w-16 shrink-0 overflow-hidden rounded-xl bg-muted">
                      <img
                        src={
                          item.media.coverImage.medium ||
                          item.media.coverImage.large ||
                          ''
                        }
                        alt={title}
                        className="tv-card-image h-full w-full object-cover"
                        loading="lazy"
                      />
                    </div>
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="font-mono font-semibold text-muted-foreground">
                          {timeStr}
                        </span>
                        <span
                          className={`rounded-full px-2.5 py-0.5 text-[0.6875rem] font-semibold ${isPast
                              ? 'bg-emerald-500/15 text-emerald-400'
                              : 'bg-amber-500/15 text-amber-400'
                            }`}
                        >
                          {isPast ? `Aired · ${rel}` : rel}
                        </span>
                      </div>
                      <h3 className="line-clamp-1 text-sm font-bold group-hover:text-primary">
                        {title}
                      </h3>
                      <div className="flex items-center gap-2 text-xs text-muted-foreground">
                        <span className="font-semibold text-foreground">
                          Episode {item.episode}
                        </span>
                        {results[item.id]?.sub && (
                          <span className="inline-flex items-center gap-1">
                            <SubIcon className="size-3" /> Sub
                          </span>
                        )}
                        {results[item.id]?.dub && (
                          <span className="inline-flex items-center gap-1">
                            <DubIcon className="size-3" /> Dub
                          </span>
                        )}
                      </div>
                    </div>
                  </Link>
                );
              })}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
