import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ChevronLeft,
  ChevronRight,
  Info,
  Play,
  Shuffle,
  Sparkles,
  Volume2,
  VolumeX,
} from 'lucide-react';
import {
  fetchDiscoverFeed,
  formatMediaFormat,
  formatMediaStatus,
  getDisplayTitle,
  slugifyTitle,
  stripHtml,
} from '../api/anilist';
import { fetchTmdbLogo } from '../api/tmdb';
import { AddToListButton } from '../components/AddToListMenu';
import { YouTubeEmbed } from '../components/YouTubeEmbed';
import { useApp } from '../context/AppContext';
import type { AniListAnime } from '../types/anime';

export function DiscoverPage() {
  const { settings, setAmbientArtwork } = useApp();
  const [items, setItems] = useState<AniListAnime[]>([]);
  const [activeIdx, setActiveIdx] = useState(0);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [mutedPreview, setMutedPreview] = useState(true);
  const [logos, setLogos] = useState<Record<number, string | null>>({});
  const stripRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    fetchDiscoverFeed(page, settings.adultContent)
      .then((res) => {
        if (!cancelled) {
          setItems(res);
          setActiveIdx(0);
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [page, settings.adultContent]);

  const active = items[activeIdx];

  useEffect(() => {
    if (!active) return;
    const art =
      active.bannerImage || active.coverImage.extraLarge || active.coverImage.large || null;
    setAmbientArtwork(
      art ? { src: art, color: active.coverImage.color, home: false } : null
    );
    if (logos[active.id] === undefined) {
      void fetchTmdbLogo(active).then((logo) => {
        setLogos((prev) => ({ ...prev, [active.id]: logo }));
      });
    }
    return () => setAmbientArtwork(null);
  }, [active, logos, setAmbientArtwork]);

  useEffect(() => {
    const strip = stripRef.current;
    const child = strip?.children[activeIdx] as HTMLElement | undefined;
    if (!strip || !child) return;
    const targetLeft =
      child.offsetLeft - strip.clientWidth / 2 + child.clientWidth / 2;
    strip.scrollTo({ left: Math.max(0, targetLeft), behavior: 'smooth' });
  }, [activeIdx]);

  const surpriseMe = () => {
    if (items.length > 1) {
      const next = Math.floor(Math.random() * items.length);
      if (next !== activeIdx) {
        setActiveIdx(next);
        return;
      }
    }
    setPage((p) => (p % 8) + 1);
  };

  return (
    <div
      className="pt-[calc(58px+var(--tv-safe-top,0px)+var(--banner-height)+1.25rem)] min-[900px]:pt-[calc(var(--tv-nav-top)+var(--tv-nav-height)+var(--banner-height)+1.5rem)] pb-10 space-y-7"
      style={{
        paddingInline: 'var(--tv-gutter)',
        marginLeft: 'var(--rail-width)',
      }}
    >
      <div className="flex flex-wrap items-center justify-between gap-3 hz-rise">
        <div>
          <h1 className="tv-page-title">Discover</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Interactive spotlight strip with live AniList trailers &amp; artwork
          </p>
        </div>

        <div className="flex items-center gap-2">
          <span className="tv-glass tv-compact-glass inline-flex items-center gap-1.5 rounded-full px-3.5 py-2 text-xs font-semibold">
            <Sparkles className="size-3.5" />
            <span>For You</span>
          </span>
          <button
            type="button"
            onClick={surpriseMe}
            className="tv-control inline-flex items-center gap-2 rounded-full bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground cursor-pointer"
          >
            <Shuffle className="size-3.5" />
            <span>Surprise me</span>
          </button>
        </div>
      </div>

      {loading ? (
        <div className="space-y-5">
          <div className="skeleton h-[320px] w-full rounded-[var(--tv-radius-panel)]" />
          <div className="skeleton h-32 w-full max-w-2xl rounded-[var(--tv-radius-panel)]" />
        </div>
      ) : (
        <>
          {/* Interactive Horizontal Media Strip (16:9 Active + 2:3 Adjacent) */}
          <div className="relative">
            <div
              ref={stripRef}
              className="flex items-center gap-3 sm:gap-4 overflow-x-auto scrollbar-none py-2"
            >
              {items.map((item, idx) => {
                const isActive = idx === activeIdx;
                const title = getDisplayTitle(item, settings.titleLanguage);
                const ytId =
                  item.trailer?.site?.toLowerCase() === 'youtube' ? item.trailer.id : null;
                const bg =
                  item.bannerImage ||
                  item.coverImage.extraLarge ||
                  item.coverImage.large ||
                  '';

                return (
                  <div
                    key={item.id}
                    role="button"
                    tabIndex={0}
                    onClick={() => setActiveIdx(idx)}
                    onKeyDown={(e) => e.key === 'Enter' && setActiveIdx(idx)}
                    className={`relative shrink-0 overflow-hidden rounded-[var(--tv-radius-panel)] border transition-all duration-300 cursor-pointer ${
                      isActive
                        ? 'w-[min(86vw,540px)] aspect-video border-foreground/30 shadow-2xl ring-1 ring-foreground/20'
                        : 'w-[128px] sm:w-[152px] aspect-[2/3] border-border opacity-70 hover:opacity-100'
                    }`}
                  >
                    {isActive && ytId ? (
                      <>
                        <YouTubeEmbed
                          videoId={ytId}
                          title={title}
                          autoplay
                          mute={mutedPreview}
                          controls={false}
                          loop
                          modestBranding
                          fallbackMode="poster"
                          fallbackPosterUrl={bg}
                          className="h-full w-full border-0 pointer-events-none scale-[1.08]"
                        />
                        <button
                          type="button"
                          aria-label={mutedPreview ? 'Unmute preview' : 'Mute preview'}
                          onClick={(e) => {
                            e.stopPropagation();
                            setMutedPreview((m) => !m);
                          }}
                          className="tv-control tv-glass tv-compact-glass absolute bottom-3 right-3 z-10 grid size-9 place-items-center rounded-full cursor-pointer"
                        >
                          {mutedPreview ? (
                            <VolumeX className="size-4" />
                          ) : (
                            <Volume2 className="size-4" />
                          )}
                        </button>
                      </>
                    ) : (
                      <img
                        src={isActive ? bg : item.coverImage.large || bg}
                        alt={title}
                        className="h-full w-full object-cover"
                        draggable={false}
                      />
                    )}
                    <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/80 via-black/25 to-transparent p-3">
                      <p className="line-clamp-1 text-xs sm:text-sm font-bold text-white">
                        {title}
                      </p>
                    </div>
                  </div>
                );
              })}
            </div>

            {items.length > 1 && (
              <div className="mt-2 flex items-center justify-end gap-2">
                <button
                  type="button"
                  aria-label="Previous spotlight"
                  onClick={() =>
                    setActiveIdx((i) => (i - 1 + items.length) % items.length)
                  }
                  className="tv-control tv-glass tv-compact-glass grid size-9 place-items-center rounded-full cursor-pointer"
                >
                  <ChevronLeft className="size-4" />
                </button>
                <button
                  type="button"
                  aria-label="Next spotlight"
                  onClick={() => setActiveIdx((i) => (i + 1) % items.length)}
                  className="tv-control tv-glass tv-compact-glass grid size-9 place-items-center rounded-full cursor-pointer"
                >
                  <ChevronRight className="size-4" />
                </button>
              </div>
            )}
          </div>

          {/* Active Spotlight Details */}
          {active && (
            <div key={active.id} className="tv-panel p-5 sm:p-6 max-w-3xl hz-rise space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  {logos[active.id] ? (
                    <img
                      src={logos[active.id]!}
                      alt={getDisplayTitle(active, settings.titleLanguage)}
                      className="mb-2 max-h-20 max-w-[18rem] w-auto object-contain drop-shadow-[0_3px_14px_rgba(0,0,0,0.45)]"
                    />
                  ) : (
                    <h2 className="text-xl sm:text-2xl font-bold tracking-tight">
                      {getDisplayTitle(active, settings.titleLanguage)}
                    </h2>
                  )}
                  <ul className="anime-hero-metadata mt-1">
                    {active.seasonYear && <li>{active.seasonYear}</li>}
                    {active.format && <li>{formatMediaFormat(active.format)}</li>}
                    {active.episodes && <li>{active.episodes} episodes</li>}
                    {active.status && <li>{formatMediaStatus(active.status)}</li>}
                    {active.averageScore && <li>★ {(active.averageScore / 10).toFixed(1)}</li>}
                  </ul>
                </div>
              </div>

              <p className="text-sm leading-relaxed text-muted-foreground line-clamp-4">
                {stripHtml(active.description)}
              </p>

              <div className="flex flex-wrap items-center gap-2.5 pt-1">
                {(() => {
                  const title = getDisplayTitle(active, settings.titleLanguage);
                  const slug = slugifyTitle(active.title.romaji || title);
                  return (
                    <>
                      <Link
                        to={`/watch/${active.id}/${slug}?ep=1&audio=${settings.defaultAudio}`}
                        className="tv-control inline-flex h-11 items-center gap-2 rounded-full bg-primary px-6 text-sm font-semibold text-primary-foreground"
                      >
                        <Play className="size-4 fill-current" />
                        <span>Play</span>
                      </Link>
                      <Link
                        to={`/info/${active.id}/${slug}`}
                        className="tv-control tv-glass tv-compact-glass inline-flex h-11 items-center gap-2 rounded-full px-5 text-sm font-semibold"
                      >
                        <Info className="size-4" />
                        <span>Details</span>
                      </Link>
                      <AddToListButton anime={active} variant="pill" />
                    </>
                  );
                })()}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
