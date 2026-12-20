import { Link } from 'react-router-dom';
import { Play } from 'lucide-react';
import {
  formatMediaFormat,
  formatMediaStatus,
  formatRelativeAired,
  getDisplayTitle,
  getStatusDotColor,
  slugifyTitle,
} from '../api/anilist';
import { useApp } from '../context/AppContext';
import type { AniListAnime } from '../types/anime';
import { AddToListButton } from './AddToListMenu';
import { DubIcon, SubIcon } from './kaizokuIcons';

interface AnimeCardProps {
  anime: AniListAnime;
  rank?: number;
  episode?: number;
  airingAt?: number;
  audioFilter?: 'all' | 'sub' | 'dub';
  linkToWatch?: boolean;
  railItem?: boolean;
  className?: string;
}

export function AnimeCard({
  anime,
  rank,
  episode,
  airingAt,
  audioFilter = 'all',
  linkToWatch = false,
  railItem = false,
  className = '',
}: AnimeCardProps) {
  const { settings } = useApp();
  const displayTitle = getDisplayTitle(anime, settings.titleLanguage);
  const slug = slugifyTitle(anime.title.romaji || displayTitle);
  const targetEp = episode ?? anime.subCount ?? 1;
  const preferredAudio =
    linkToWatch && !anime.subCount && anime.dubCount ? 'dub' :
    linkToWatch && !anime.dubCount && anime.subCount ? 'sub' :
    audioFilter === 'dub'
      ? 'dub'
      : audioFilter === 'sub'
        ? 'sub'
        : settings.defaultAudio;
  const href = linkToWatch
    ? `/watch/${anime.id}/${slug}?ep=${targetEp}&audio=${preferredAudio}`
    : `/info/${anime.id}/${slug}`;

  const coverSrc =
    anime.coverImage.large || anime.coverImage.extraLarge || anime.coverImage.medium || '';
  const subCount = anime.subCount === 0 ? 0 : episode ?? anime.subCount ?? 0;
  const dubCount = anime.dubCount ?? 0;
  const statusLabel = formatMediaStatus(anime.status);

  return (
    <div
      data-list-card=""
      data-rank-card={rank ? '' : undefined}
      className={`group tv-card-feedback relative min-w-0 ${railItem
          ? 'w-[min(34vw,9rem)] sm:w-44 lg:w-48 lg:max-w-48 shrink-0'
          : 'w-full'
        } ${className}`}
    >
      <Link to={href} className="tv-card-link flex flex-col gap-2">
        <div className="card-artwork relative aspect-[2/3] overflow-hidden rounded-[var(--tv-radius-control)] bg-muted ring-1 ring-inset ring-foreground/10">
          {coverSrc && (
            <img
              className="tv-card-image h-full w-full object-cover"
              draggable={false}
              src={coverSrc}
              alt={displayTitle}
              loading="lazy"
            />
          )}

          {/* Hover Play Overlay */}
          <div
            aria-hidden="true"
            data-card-play=""
            className="pointer-events-none absolute inset-0 grid place-items-center bg-black/30 opacity-0 transition-opacity duration-200 group-hover:opacity-100 group-focus-visible:opacity-100 motion-reduce:transition-none"
          >
            <Play className="size-8 scale-90 fill-white stroke-0 text-white transition-transform duration-200 group-hover:scale-100 motion-reduce:transform-none motion-reduce:transition-none" />
          </div>

          {/* Top Airing Shimmering Rank Overlay */}
          {typeof rank === 'number' && (
            <>
              <span className="sr-only">Rank {rank}</span>
              <span className="card-rank-shade" aria-hidden="true" />
              <span
                className="card-rank"
                aria-hidden="true"
                data-rank={rank}
              >
                <span>{rank}</span>
              </span>
            </>
          )}
        </div>

        <div className="flex min-w-0 flex-col gap-1.5">
          {/* Metadata Pills */}
          <div className="tv-card-metadata">
            {!linkToWatch && anime.format && (
              <span className="tv-metadata-pill tv-nav-glass uppercase">
                {anime.format === 'TV' ? 'TV' : formatMediaFormat(anime.format)}
              </span>
            )}
            {!linkToWatch && anime.seasonYear && (
              <span className="tv-metadata-pill tv-nav-glass">
                {anime.seasonYear}
              </span>
            )}

            {(subCount > 0 || dubCount > 0) && (
              <span className="tv-metadata-pill tv-nav-glass">
                <span className="inline-flex min-w-0 items-center gap-1 sm:gap-1.5">
                  {audioFilter !== 'dub' && subCount > 0 && (
                    <span
                      className="inline-flex shrink-0 items-center gap-0.5 tabular-nums"
                      title={
                        linkToWatch
                          ? `Episode ${subCount} · Sub`
                          : `${subCount} subbed episodes`
                      }
                    >
                      <SubIcon className="size-2.5 sm:size-3 shrink-0" />
                      <span>{subCount}</span>
                    </span>
                  )}
                  {audioFilter !== 'sub' && dubCount > 0 && (
                    <span
                      className="inline-flex shrink-0 items-center gap-0.5 tabular-nums"
                      title={
                        linkToWatch
                          ? `Episode ${episode ?? dubCount} · Dub`
                          : `${dubCount} dubbed episodes`
                      }
                    >
                      <DubIcon className="size-2.5 sm:size-3 shrink-0 scale-90" />
                      <span>{linkToWatch && episode ? episode : dubCount}</span>
                    </span>
                  )}
                </span>
              </span>
            )}

            {airingAt && (
              <time
                className="tv-metadata-pill tv-nav-glass"
                dateTime={new Date(airingAt * 1000).toISOString()}
              >
                {formatRelativeAired(airingAt)}
              </time>
            )}
          </div>

          {/* Status Dot + 2-Line Clamped Title */}
          <div className="flex min-w-0 items-start gap-1.5">
            <span
              role="img"
              className="mt-[0.35rem] block size-2 shrink-0 rounded-full"
              title={statusLabel}
              aria-label={statusLabel}
              style={{ backgroundColor: getStatusDotColor(anime.status) }}
            />
            <p className="line-clamp-2 min-w-0 text-sm font-semibold leading-snug transition-colors group-hover:text-[var(--card-accent)]">
              {displayTitle}
            </p>
          </div>
        </div>
      </Link>

      {/* Top-right Add-to-list floating glass button */}
      <AddToListButton anime={anime} variant="icon" className="card-list-action" />
    </div>
  );
}
