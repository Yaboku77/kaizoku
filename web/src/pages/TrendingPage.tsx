import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Star, Users } from 'lucide-react';
import {
  fetchSeasonalTrending,
  formatMediaFormat,
  getDisplayTitle,
  getStatusDotColor,
  slugifyTitle,
  stripHtml,
} from '../api/anilist';
import { AddToListButton } from '../components/AddToListMenu';
import { DubIcon, SubIcon } from '../components/kaizokuIcons';
import { CustomSelect } from '../components/ui/CustomSelect';
import { SlidingPill } from '../components/ui/SlidingPill';
import { useApp } from '../context/AppContext';
import type { AniListAnime, MediaSeason } from '../types/anime';

const SEASONS: Array<{ value: MediaSeason; label: string }> = [
  { value: 'WINTER', label: 'Winter' },
  { value: 'SPRING', label: 'Spring' },
  { value: 'SUMMER', label: 'Summer' },
  { value: 'FALL', label: 'Fall' },
];

function getDefaultSeason(): MediaSeason {
  const m = new Date().getMonth();
  if (m < 3) return 'WINTER';
  if (m < 6) return 'SPRING';
  if (m < 9) return 'SUMMER';
  return 'FALL';
}

export function TrendingPage() {
  const { settings } = useApp();
  const [season, setSeason] = useState<MediaSeason>(getDefaultSeason);
  const [year, setYear] = useState<number>(2026);
  const [items, setItems] = useState<AniListAnime[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    fetchSeasonalTrending(season, year, settings.adultContent)
      .then((res) => {
        if (!cancelled) setItems(res);
      })
      .catch(() => {
        if (!cancelled) setItems([]);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [season, year, settings.adultContent]);

  return (
    <div
      className="pt-[calc(58px+var(--tv-safe-top,0px)+var(--banner-height)+1.25rem)] min-[900px]:pt-[calc(var(--tv-nav-top)+var(--tv-nav-height)+var(--banner-height)+1.5rem)] pb-8"
      style={{
        paddingInline: 'var(--tv-gutter)',
        marginLeft: 'var(--rail-width)',
      }}
    >
      <div className="mb-6 flex flex-wrap items-center justify-between gap-4 hz-rise">
        <div>
          <h1 className="tv-page-title">Trending</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Top seasonal anime ranked by AniList popularity
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <SlidingPill className="tv-segmented tv-compact-glass">
            {SEASONS.map((s) => (
              <button
                key={s.value}
                type="button"
                aria-pressed={season === s.value}
                onClick={() => setSeason(s.value)}
                className="!min-h-9 !px-3.5 !text-xs sm:!text-sm"
              >
                {s.label}
              </button>
            ))}
          </SlidingPill>

          <CustomSelect
            ariaLabel="Season year"
            value={year}
            minMenuWidth={112}
            onChange={(v) => setYear(Number(v))}
            options={[2027, 2026, 2025, 2024, 2023, 2022, 2021, 2020].map((y) => ({
              value: y,
              label: String(y),
            }))}
            className="tv-select tv-compact-glass h-10 rounded-full px-4 text-sm font-semibold"
          />
        </div>
      </div>

      {loading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {Array.from({ length: 9 }).map((_, idx) => (
            <div key={idx} className="skeleton h-[248px] rounded-[var(--tv-radius-panel)]" />
          ))}
        </div>
      ) : items.length === 0 ? (
        <div className="tv-panel p-12 text-center text-sm text-muted-foreground">
          No entries returned by AniList for {season} {year}. Try another season.
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {items.map((anime) => {
            const title = getDisplayTitle(anime, settings.titleLanguage);
            const slug = slugifyTitle(anime.title.romaji || title);
            return (
              <div
                key={anime.id}
                className="group tv-panel tv-card-feedback relative flex gap-4 p-3.5 min-h-[248px] overflow-hidden"
              >
                <Link
                  to={`/info/${anime.id}/${slug}`}
                  className="card-artwork relative w-[142px] sm:w-[152px] shrink-0 aspect-[2/3] overflow-hidden rounded-[var(--tv-radius-control)] bg-muted"
                >
                  <img
                    src={anime.coverImage.large || anime.coverImage.medium || ''}
                    alt={title}
                    className="tv-card-image h-full w-full object-cover"
                    loading="lazy"
                  />
                </Link>

                <div className="min-w-0 flex-1 flex flex-col justify-between py-0.5">
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <Link
                        to={`/info/${anime.id}/${slug}`}
                        className="flex items-start gap-1.5 min-w-0"
                      >
                        <span
                          className="mt-1.5 size-2 shrink-0 rounded-full"
                          style={{ backgroundColor: getStatusDotColor(anime.status) }}
                        />
                        <h2 className="line-clamp-2 text-base font-bold leading-snug tracking-tight group-hover:text-primary">
                          {title}
                        </h2>
                      </Link>
                      <AddToListButton anime={anime} variant="icon" className="size-8 shrink-0" />
                    </div>

                    <div className="mt-2 flex flex-wrap items-center gap-1.5">
                      {anime.format && (
                        <span className="tv-metadata-pill tv-nav-glass uppercase">
                          {formatMediaFormat(anime.format)}
                        </span>
                      )}
                      {anime.seasonYear && (
                        <span className="tv-metadata-pill tv-nav-glass">
                          {anime.seasonYear}
                        </span>
                      )}
                      {anime.subCount ? (
                        <span className="tv-metadata-pill tv-nav-glass">
                          <SubIcon className="size-3" /> {anime.subCount}
                        </span>
                      ) : null}
                      {anime.dubCount ? (
                        <span className="tv-metadata-pill tv-nav-glass">
                          <DubIcon className="size-3" /> {anime.dubCount}
                        </span>
                      ) : null}
                    </div>

                    <p className="mt-2.5 line-clamp-5 text-xs leading-relaxed text-muted-foreground">
                      {stripHtml(anime.description)}
                    </p>
                  </div>

                  <div className="mt-3 flex items-center gap-3 text-xs font-semibold text-muted-foreground tabular-nums">
                    {anime.averageScore && (
                      <span className="inline-flex items-center gap-1 text-foreground">
                        <Star className="size-3.5 fill-amber-400 text-amber-400" />
                        {(anime.averageScore / 10).toFixed(1)}
                      </span>
                    )}
                    {anime.popularity && (
                      <span className="inline-flex items-center gap-1">
                        <Users className="size-3.5" />
                        {anime.popularity.toLocaleString()}
                      </span>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
