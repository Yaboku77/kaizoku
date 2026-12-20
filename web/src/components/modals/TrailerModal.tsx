import { createPortal } from 'react-dom';
import { ExternalLink, X } from 'lucide-react';
import { getDisplayTitle } from '../../api/anilist';
import { useApp } from '../../context/AppContext';
import { YouTubeEmbed } from '../YouTubeEmbed';

export function TrailerModal() {
  const { trailerAnime, setTrailerAnime, settings } = useApp();
  if (!trailerAnime) return null;

  const title = getDisplayTitle(trailerAnime, settings.titleLanguage);
  const trailer = trailerAnime.trailer;
  const isYouTube = trailer?.site?.toLowerCase() === 'youtube' && trailer.id;

  return createPortal(
    <div
      role="presentation"
      onClick={() => setTrailerAnime(null)}
      className="fixed inset-0 z-[110] flex items-center justify-center bg-black/75 backdrop-blur-md p-4"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`${title} Trailer`}
        data-placement="center"
        data-state="open"
        onClick={(e) => e.stopPropagation()}
        className="tv-dialog-glass tv-modal w-[min(960px,100%)] overflow-hidden rounded-[var(--tv-radius-dialog)]"
      >
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-border">
          <p className="font-semibold text-sm truncate pr-4">{title} — Official Trailer</p>
          <div className="flex items-center gap-2">
            {isYouTube && (
              <a
                href={`https://www.youtube.com/watch?v=${trailer.id}`}
                target="_blank"
                rel="noreferrer"
                className="tv-control inline-flex items-center gap-1 rounded-full bg-secondary px-3 py-1 text-xs font-semibold hover:bg-accent"
              >
                <span>YouTube</span>
                <ExternalLink className="size-3" />
              </a>
            )}
            <button
              type="button"
              onClick={() => setTrailerAnime(null)}
              aria-label="Close trailer"
              className="tv-control grid size-8 place-items-center rounded-full bg-secondary hover:bg-accent cursor-pointer"
            >
              <X className="size-4" />
            </button>
          </div>
        </div>

        <div className="aspect-video w-full bg-black">
          {isYouTube ? (
            <YouTubeEmbed
              videoId={trailer.id!}
              title={`${title} trailer`}
              autoplay
              fallbackMode="card"
              fallbackPosterUrl={
                trailerAnime.bannerImage ||
                trailerAnime.coverImage.extraLarge ||
                trailerAnime.coverImage.large
              }
            />
          ) : (
            <div className="grid h-full w-full place-items-center text-sm text-muted-foreground p-6 text-center">
              No YouTube trailer metadata provided by AniList for this title.
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
}
