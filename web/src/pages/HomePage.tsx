import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ChevronLeft, ChevronRight, Play, RefreshCw } from 'lucide-react';
import {
  fetchHomeFeed,
  formatMediaFormat,
  formatMediaStatus,
  getDisplayTitle,
  slugifyTitle,
  stripHtml,
  type HomeFeedData,
} from '../api/anilist';
import {
  fetchTmdbHeroMedia,
  prefetchTmdbEnrichments,
  type TmdbHeroMedia,
} from '../api/tmdb';
import { AddToListButton } from '../components/AddToListMenu';
import { AnimeCard } from '../components/AnimeCard';
import { HistoryCard } from '../components/HistoryCard';
import { SectionSkeleton } from '../components/SectionSkeleton';
import { SlidingPill } from '../components/ui/SlidingPill';
import { useApp } from '../context/AppContext';
import { useReleaseTracks } from '../hooks/useReleaseTracks';
import { useInertiaRail } from '../hooks/useInertiaRail';

function RailHeaderControls({
  onPrev,
  onNext,
}: {
  onPrev: () => void;
  onNext: () => void;
}) {
  return (
    <div className="hidden sm:flex items-center gap-1.5">
      <button
        type="button"
        onClick={onPrev}
        aria-label="Scroll previous"
        className="tv-control tv-glass tv-compact-glass grid size-8 place-items-center rounded-full hover:bg-accent cursor-pointer"
      >
        <ChevronLeft className="size-4" />
      </button>
      <button
        type="button"
        onClick={onNext}
        aria-label="Scroll next"
        className="tv-control tv-glass tv-compact-glass grid size-8 place-items-center rounded-full hover:bg-accent cursor-pointer"
      >
        <ChevronRight className="size-4" />
      </button>
    </div>
  );
}

export function HomePage() {
  const { settings, history, setAmbientArtwork } = useApp();
  const [data, setData] = useState<HomeFeedData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [heroIndex, setHeroIndex] = useState(0);
  const [heroPaused, setHeroPaused] = useState(false);
  const [heroDragging, setHeroDragging] = useState(false);
  const heroDragStartX = useRef<number | null>(null);
  const [heroMedia, setHeroMedia] = useState<Record<number, TmdbHeroMedia>>({});
  const [failedLogos, setFailedLogos] = useState<Record<number, boolean>>({});

  const [episodeAudio, setEpisodeAudio] = useState<'all' | 'sub' | 'dub'>('all');

  const continueRail = useInertiaRail({ edgeToEdge: true });
  const topAiringRail = useInertiaRail({ edgeToEdge: true, ranked: true });
  const upcomingRail = useInertiaRail({ edgeToEdge: true });

  const loadData = async () => {
    setLoading(true);
    setError(null);
    try {
      const feed = await fetchHomeFeed(settings.adultContent);
      setData(feed);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load AniList feed');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settings.adultContent]);

  const heroSlides = data?.hero ?? [];
  const activeSlide = heroSlides[heroIndex % Math.max(1, heroSlides.length)];

  // Fetch TMDB 16:9 backdrops & transparent logos for hero slides (batch Turso lookup first)
  useEffect(() => {
    if (!heroSlides.length) return;
    let cancelled = false;

    const loadHeroMedia = async () => {
      const prefetched = await prefetchTmdbEnrichments(heroSlides);
      if (cancelled) return;

      if (Object.keys(prefetched).length > 0) {
        setHeroMedia((prev) => {
          const next = { ...prev };
          for (const slide of heroSlides) {
            const hit = prefetched[slide.id];
            if (hit && next[slide.id] === undefined) {
              next[slide.id] = {
                logoUrl: hit.logoUrl ?? null,
                backdropUrl: hit.backdropUrl ?? null,
                backdropSmallUrl: hit.backdropSmallUrl ?? null,
                backdropSrcSet: hit.backdropSrcSet ?? null,
              };
            }
          }
          return next;
        });
      }

      const indices = [
        heroIndex,
        (heroIndex + 1) % heroSlides.length,
        ...heroSlides.map((_, idx) => idx),
      ];
      const missingSlides: typeof heroSlides = [];
      const seen = new Set<number>();
      for (const idx of indices) {
        const slide = heroSlides[idx];
        if (!slide || seen.has(slide.id)) continue;
        seen.add(slide.id);
        if (heroMedia[slide.id] === undefined && !prefetched[slide.id]) {
          missingSlides.push(slide);
        }
      }

      for (let i = 0; i < missingSlides.length; i += 3) {
        if (cancelled) return;
        const batch = missingSlides.slice(i, i + 3);
        const resolved = await Promise.all(
          batch.map(async (slide) => ({
            id: slide.id,
            media: await fetchTmdbHeroMedia(slide),
          }))
        );
        if (!cancelled) {
          setHeroMedia((prev) => {
            const next = { ...prev };
            for (const entry of resolved) {
              if (next[entry.id] === undefined) next[entry.id] = entry.media;
            }
            return next;
          });
        }
      }
    };

    void loadHeroMedia();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [heroSlides, heroIndex]);

  // Sync active TMDB/AniList backdrop + AniList cover color to global <AmbientArtwork />
  useEffect(() => {
    if (!activeSlide) return;
    const tmdb = heroMedia[activeSlide.id];
    const art =
      tmdb?.backdropUrl ||
      activeSlide.bannerImage ||
      activeSlide.coverImage.extraLarge ||
      activeSlide.coverImage.large ||
      null;
    if (!art) return;
    setAmbientArtwork({
      src: art,
      color: activeSlide.coverImage.color,
      home: true,
    });
    return () => setAmbientArtwork(null);
  }, [activeSlide, heroMedia, setAmbientArtwork]);

  // Scroll-linked --ambient-mix (0 -> 1) fading hero into ambient background
  const bannerBgRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const onScroll = () => {
      if (!bannerBgRef.current) return;
      const mix = Math.max(0, Math.min(1, window.scrollY / 360));
      bannerBgRef.current.style.setProperty('--ambient-mix', mix.toFixed(3));
    };
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, [activeSlide?.id]);

  // Auto-advance hero every 7.5s when not hovered/dragged
  useEffect(() => {
    if (heroSlides.length <= 1 || heroPaused || heroDragging) return;
    const timer = window.setInterval(() => {
      setHeroIndex((i) => (i + 1) % heroSlides.length);
    }, 7500);
    return () => window.clearInterval(timer);
  }, [heroSlides.length, heroPaused, heroDragging]);

  const { results, checking } = useReleaseTracks(data?.latestEpisodes);
  const filteredLatest = useMemo(() => {
    return (data?.latestEpisodes || []).flatMap(item => {
      const track = results[item.id];
      if (!track || (episodeAudio !== 'all' && !track[episodeAudio])) return [];
      return [{
        ...item, media: {
          ...item.media, subCount: track.sub ? item.episode : 0, dubCount: track.dub ? item.episode : 0,
        },
      }];
    });
  }, [data?.latestEpisodes, episodeAudio, results]);

  const onHeroPointerDown = (e: React.PointerEvent<HTMLElement>) => {
    if ((e.target as HTMLElement).closest('a, button')) return;
    heroDragStartX.current = e.clientX;
    setHeroDragging(true);
  };

  const onHeroPointerUp = (e: React.PointerEvent<HTMLElement>) => {
    if (heroDragStartX.current === null || !heroSlides.length) {
      setHeroDragging(false);
      return;
    }
    const dx = e.clientX - heroDragStartX.current;
    if (Math.abs(dx) > 48) {
      setHeroIndex((i) =>
        dx < 0 ? (i + 1) % heroSlides.length : (i - 1 + heroSlides.length) % heroSlides.length
      );
    }
    heroDragStartX.current = null;
    setHeroDragging(false);
  };

  return (
    <div className="pb-6">
      {/* ============================================================
          HERO SPOTLIGHT CAROUSEL (12 slides, 0.9s crossfade, drag/swipe)
         ============================================================ */}
      {loading && !data ? (
        <div className="hero relative w-full overflow-hidden">
          <div className="skeleton h-full w-full" />
        </div>
      ) : activeSlide ? (
        <section
          aria-label="Featured anime"
          onMouseEnter={() => setHeroPaused(true)}
          onMouseLeave={() => setHeroPaused(false)}
          onPointerDown={onHeroPointerDown}
          onPointerUp={onHeroPointerUp}
          onPointerCancel={() => {
            heroDragStartX.current = null;
            setHeroDragging(false);
          }}
          className={`hero w-full ${heroDragging ? 'dragging' : ''}`}
          style={{ marginLeft: 'var(--rail-width)', width: 'calc(100% - var(--rail-width))' }}
        >
          <div
            ref={bannerBgRef}
            className="banner-bg tv-hero-backdrop ambient"
            aria-hidden="true"
          >
            {heroSlides.map((slide, idx) => {
              const tmdb = heroMedia[slide.id];
              const fallbackArt =
                slide.bannerImage ||
                slide.coverImage.extraLarge ||
                slide.coverImage.large ||
                '';
              const art = tmdb?.backdropUrl || fallbackArt;
              return (
                <div
                  key={slide.id}
                  className={`backdrop ${idx === heroIndex ? 'active' : ''}`}
                >
                  {art && (
                    <img
                      src={art}
                      alt=""
                      className="hero-image"
                      draggable={false}
                      decoding="async"
                    />
                  )}
                </div>
              );
            })}
            <div className="scrim" />
          </div>

          <div className="content">
            <div key={activeSlide.id} className="inner hz-rise">
              {(() => {
                const displayTitle = getDisplayTitle(activeSlide, settings.titleLanguage);
                const slug = slugifyTitle(activeSlide.title.romaji || displayTitle);
                const logoUrl =
                  !failedLogos[activeSlide.id]
                    ? heroMedia[activeSlide.id]?.logoUrl
                    : null;
                return logoUrl ? (
                  <h1 className="title has-logo">
                    <Link
                      to={`/info/${activeSlide.id}/${slug}`}
                      className="pointer-events-auto block"
                    >
                      <img
                        src={logoUrl}
                        alt={displayTitle}
                        draggable={false}
                        onError={() =>
                          setFailedLogos((prev) => ({ ...prev, [activeSlide.id]: true }))
                        }
                        className="title-logo"
                      />
                    </Link>
                  </h1>
                ) : (
                  <h1 className="title">
                    <Link
                      to={`/info/${activeSlide.id}/${slug}`}
                      className="pointer-events-auto hover:opacity-90 transition-opacity"
                    >
                      {displayTitle}
                    </Link>
                  </h1>
                );
              })()}

              <ul
                role="list"
                aria-label="Anime metadata"
                className="anime-hero-metadata hero-metadata"
              >
                {activeSlide.seasonYear && <li>{activeSlide.seasonYear}</li>}
                {activeSlide.format && <li>{formatMediaFormat(activeSlide.format)}</li>}
                {activeSlide.episodes ? <li>{activeSlide.episodes} episodes</li> : null}
                {activeSlide.status && <li>{formatMediaStatus(activeSlide.status)}</li>}
              </ul>

              <p className="desc">{stripHtml(activeSlide.description)}</p>

              <div className="cta tv-pill-actions flex flex-wrap items-center">
                {(() => {
                  const title = getDisplayTitle(activeSlide, settings.titleLanguage);
                  const slug = slugifyTitle(activeSlide.title.romaji || title);
                  const release = data?.latestEpisodes.find(item => item.media.id === activeSlide.id);
                  const track = release && results[release.id];
                  const ep = track?.number || activeSlide.subCount || 1;
                  const audio = track && !track[settings.defaultAudio] ? (track.sub ? 'sub' : 'dub') : settings.defaultAudio;
                  return (
                    <>
                      <Link
                        to={`/watch/${activeSlide.id}/${slug}?ep=${ep}&audio=${audio}`}
                        className="tv-control inline-flex h-11 min-w-28 items-center justify-center gap-2 rounded-full bg-black px-6 text-sm font-semibold text-white shadow-xs hover:bg-black/90 dark:bg-white dark:text-black dark:hover:bg-white/90"
                      >
                        <Play className="size-4 fill-current" />
                        <span>{track ? `Play episode ${ep}` : 'Watch now'}</span>
                      </Link>
                      <AddToListButton
                        anime={activeSlide}
                        variant="icon"
                        className="size-11"
                      />
                    </>
                  );
                })()}
              </div>
            </div>
          </div>

          <div className="indicators" aria-label="Featured anime slides">
            <div className="dots">
              {heroSlides.map((slide, idx) => (
                <button
                  key={slide.id}
                  type="button"
                  aria-label={`Go to spotlight ${idx + 1}`}
                  aria-pressed={idx === heroIndex}
                  onClick={() => setHeroIndex(idx)}
                  className={`dot ${idx === heroIndex ? 'active' : ''}`}
                />
              ))}
            </div>
          </div>
        </section>
      ) : null}

      {/* Main Content Shelving */}
      <div
        className="space-y-10 sm:space-y-12 pt-4"
        style={{
          paddingInline: 'var(--tv-gutter)',
          marginLeft: 'var(--rail-width)',
        }}
      >
        {error && (
          <div className="tv-panel p-5 flex flex-wrap items-center justify-between gap-4">
            <div>
              <p className="font-semibold text-sm">Could not reach AniList GraphQL API</p>
              <p className="text-xs text-muted-foreground mt-0.5">{error}</p>
            </div>
            <button
              type="button"
              onClick={loadData}
              className="tv-control inline-flex items-center gap-2 rounded-full bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground cursor-pointer"
            >
              <RefreshCw className="size-3.5" />
              <span>Retry</span>
            </button>
          </div>
        )}

        {/* Continue Watching (Conditional on watch history) */}
        {history.length > 0 && settings.showContinueWatching && (
          <section className="hz-rise">
            <header className="mb-3 flex items-center justify-between gap-2">
              <Link
                to="/history"
                className="inline-flex items-center gap-1.5 text-xl font-bold tracking-tight hover:opacity-80 transition-opacity"
              >
                <h2>Continue Watching</h2>
                <ChevronRight className="size-4" />
              </Link>
              <RailHeaderControls
                onPrev={() => continueRail.scrollPage(-1)}
                onNext={() => continueRail.scrollPage(1)}
              />
            </header>

            <div
              ref={continueRail.railRef}
              className={`inertia-rail edge-to-edge ${
                continueRail.fadeStart ? 'fade-start' : ''
              } ${continueRail.fadeEnd ? 'fade-end' : ''} ${
                continueRail.isDragging ? 'dragging' : ''
              }`}
            >
              <div ref={continueRail.trackRef} className="inertia-track flex w-max gap-3.5 pb-2">
                {history.map((item) => (
                  <HistoryCard key={item.anime.id} item={item} />
                ))}
              </div>
            </div>
          </section>
        )}

        {/* Latest Episodes (All | Sub | Dub SlidingPill + 5-col / 3-col Grid) */}
        <section className="hz-rise">
          <header className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <Link
              to="/schedule"
              className="inline-flex items-center gap-1.5 text-xl font-bold tracking-tight hover:opacity-80 transition-opacity"
            >
              <h2>Latest Episodes</h2>
              <ChevronRight className="size-4" />
            </Link>

            <SlidingPill className="tv-segmented tv-compact-glass">
              {(['all', 'sub', 'dub'] as const).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  aria-pressed={episodeAudio === mode}
                  onClick={() => setEpisodeAudio(mode)}
                  className="capitalize !min-h-8 !px-3.5 !text-xs"
                >
                  {mode}
                </button>
              ))}
            </SlidingPill>
          </header>

          {(loading && !data) || (checking && !filteredLatest.length) ? (
            <SectionSkeleton count={10} mode="grid" />
          ) : !filteredLatest.length ? (
            <p className="text-sm text-muted-foreground">No matching streams available yet.
              <button className="ml-2 underline" type="button" onClick={() => void loadData()}>Check again</button>
            </p>
          ) : (
            <div className="home-episode-grid">
              {filteredLatest.slice(0, 10).map((item) => (
                <AnimeCard
                  key={item.id}
                  anime={item.media}
                  episode={item.episode}
                  airingAt={item.airingAt}
                  audioFilter={episodeAudio}
                  linkToWatch
                />
              ))}
            </div>
          )}
        </section>

        {/* Top Airing (Ranked 1–10 Shimmer Shelf) */}
        <section className="tv-catalog-shelf hz-rise">
          <header className="mb-3 flex items-center justify-between gap-2">
            <Link
              to="/trending"
              className="inline-flex items-center gap-1.5 text-xl font-bold tracking-tight hover:opacity-80 transition-opacity"
            >
              <h2>Top Airing</h2>
              <ChevronRight className="size-4" />
            </Link>
            <RailHeaderControls
              onPrev={() => topAiringRail.scrollPage(-1)}
              onNext={() => topAiringRail.scrollPage(1)}
            />
          </header>

          {loading && !data ? (
            <SectionSkeleton count={8} mode="rail" />
          ) : (
            <div
              ref={topAiringRail.railRef}
              className={`inertia-rail edge-to-edge ${
                topAiringRail.fadeStart ? 'fade-start' : ''
              } ${topAiringRail.fadeEnd ? 'fade-end' : ''} ${
                topAiringRail.isDragging ? 'dragging' : ''
              }`}
            >
              <div ref={topAiringRail.trackRef} className="inertia-track flex w-max gap-3.5 sm:gap-4 pb-2">
                {data?.topAiring.map((anime, index) => (
                  <AnimeCard
                    key={anime.id}
                    anime={anime}
                    rank={index + 1}
                    railItem
                  />
                ))}
              </div>
            </div>
          )}
        </section>

        {/* Upcoming Shelf */}
        <section className="tv-catalog-shelf hz-rise">
          <header className="mb-3 flex items-center justify-between gap-2">
            <Link
              to="/search?status=NOT_YET_RELEASED"
              className="inline-flex items-center gap-1.5 text-xl font-bold tracking-tight hover:opacity-80 transition-opacity"
            >
              <h2>Upcoming</h2>
              <ChevronRight className="size-4" />
            </Link>
            <RailHeaderControls
              onPrev={() => upcomingRail.scrollPage(-1)}
              onNext={() => upcomingRail.scrollPage(1)}
            />
          </header>

          {loading && !data ? (
            <SectionSkeleton count={8} mode="rail" />
          ) : (
            <div
              ref={upcomingRail.railRef}
              className={`inertia-rail edge-to-edge ${
                upcomingRail.fadeStart ? 'fade-start' : ''
              } ${upcomingRail.fadeEnd ? 'fade-end' : ''} ${
                upcomingRail.isDragging ? 'dragging' : ''
              }`}
            >
              <div ref={upcomingRail.trackRef} className="inertia-track flex w-max gap-3.5 sm:gap-4 pb-2">
                {data?.upcoming.map((anime) => (
                  <AnimeCard key={anime.id} anime={anime} railItem />
                ))}
              </div>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
