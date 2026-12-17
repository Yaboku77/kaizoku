import { Link } from 'react-router-dom';
import { Play, X } from 'lucide-react';
import { getDisplayTitle, slugifyTitle } from '../api/anilist';
import { useApp } from '../context/AppContext';
import type { HistoryItem } from '../types/anime';

function formatCountdownShort(sec?: number): string {
  if (!sec || sec <= 0) return '';
  const days = Math.floor(sec / 86400);
  if (days >= 1) return `${days}d`;
  const hrs = Math.floor(sec / 3600);
  if (hrs >= 1) return `${hrs}h`;
  return `${Math.max(1, Math.floor(sec / 60))}m`;
}

export function HistoryCard({
  item,
  variant = 'rail',
}: {
  item: HistoryItem;
  variant?: 'rail' | 'grid';
}) {
  const { settings, removeHistoryItem } = useApp();
  const title = getDisplayTitle(item.anime, settings.titleLanguage);
  const slug = slugifyTitle(item.anime.title.romaji || title);
  const pct = Math.max(
    4,
    Math.min(100, Math.round((item.watchedSeconds / Math.max(1, item.durationSeconds)) * 100))
  );
  const art =
    item.anime.bannerImage ||
    item.anime.coverImage.extraLarge ||
    item.anime.coverImage.large ||
    '';

  const nextEp = item.anime.nextAiringEpisode;
  const countdown = formatCountdownShort(nextEp?.timeUntilAiring);
  const durationMins = Math.round(
    item.anime.duration || (item.durationSeconds > 60 ? item.durationSeconds / 60 : 0)
  );
  const isGrid = variant === 'grid';

  return (
    <div
      className={`group tv-card-feedback relative ${isGrid ? 'w-full' : 'w-[232px] sm:w-[18rem] shrink-0'
        }`}
    >
      <Link
        to={`/watch/${item.anime.id}/${slug}?ep=${item.episode}&audio=${item.audio}`}
        className="tv-card-link flex flex-col gap-2"
      >
        <div
          className={`card-artwork history-card-artwork relative ${isGrid ? 'aspect-[16/10] sm:aspect-[3/2]' : 'aspect-[3/2]'
            } overflow-hidden rounded-[var(--tv-radius-card)] bg-muted ring-1 ring-inset ring-white/12`}
        >
          {art && (
            <img
              src={art}
              alt={title}
              draggable={false}
              className="tv-card-image h-full w-full object-cover"
              loading="lazy"
            />
          )}

          {/* Top-Left Airing Episode Badge (Matches kaizoku.cx/history) */}
          {nextEp?.episode && countdown && (
            <span className="pointer-events-none absolute top-2 left-2 inline-flex items-center gap-1 rounded-full border border-white/10 bg-black/60 backdrop-blur-md px-2 py-0.5 text-[0.65rem] font-semibold text-white/95 tabular-nums">
              <span>Ep {nextEp.episode}</span>
              <span className="text-white/70">{countdown}</span>
            </span>
          )}

          {/* Bottom Gradient, Title, Meta & Progress Hairline */}
          <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/92 via-black/55 to-transparent p-2.5 pt-8 text-white">
            <p className="mb-1.5 text-[0.8125rem] sm:text-sm font-bold leading-snug tracking-tight text-white line-clamp-2">
              {title}
            </p>
            <div className="mb-1.5 flex items-center justify-between gap-1.5 text-[0.6875rem] font-semibold tracking-tight tabular-nums">
              <span className="inline-flex items-center gap-1 text-white/90">
                <Play className="size-2.5 fill-current" />
                <span>
                  EP {item.episode}/{item.totalEpisodes}
                </span>
              </span>
              {durationMins > 0 && (
                <span className="shrink-0 rounded-full border border-white/10 bg-black/55 px-2 py-0.5 text-[0.625rem] font-medium text-white/85">
                  {durationMins}m
                </span>
              )}
            </div>
            <div className="h-[3px] w-full overflow-hidden rounded-full bg-white/25">
              <div
                className="h-full rounded-full bg-white transition-[width] duration-300"
                style={{ width: `${pct}%` }}
              />
            </div>
          </div>

          {/* Hover Circular White Play Button */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 grid place-items-center bg-black/20 opacity-0 transition-opacity duration-200 group-hover:opacity-100"
          >
            <div className="grid size-10 place-items-center rounded-full bg-white text-black shadow-lg scale-90 transition-transform duration-200 group-hover:scale-100">
              <Play className="size-4 fill-current translate-x-[1px]" />
            </div>
          </div>
        </div>
      </Link>

      <button
        type="button"
        aria-label={`Remove ${title} from watch history`}
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          removeHistoryItem(item.anime.id);
        }}
        className={`card-list-action inline-flex size-7 items-center justify-center rounded-full tv-glass tv-compact-glass tv-control cursor-pointer ${isGrid ? 'opacity-0 group-hover:opacity-100 focus-visible:opacity-100 transition-opacity' : ''
          }`}
      >
        <X className="size-3.5" />
      </button>
    </div>
  );
}
