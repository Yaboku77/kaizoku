import { createPortal } from 'react-dom';
import { Sparkles, X } from 'lucide-react';
import { useApp } from '../../context/AppContext';

export function WhatsNewModal() {
  const { whatsNewOpen, setWhatsNewOpen } = useApp();
  if (!whatsNewOpen) return null;

  return createPortal(
    <div
      role="presentation"
      onClick={() => setWhatsNewOpen(false)}
      className="fixed inset-0 z-[105] flex items-center justify-center bg-black/55 backdrop-blur-sm p-4"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="What's new"
        data-placement="center"
        data-state="open"
        onClick={(e) => e.stopPropagation()}
        className="tv-dialog-glass tv-modal w-[min(640px,100%)] max-h-[85dvh] overflow-y-auto rounded-[var(--tv-radius-dialog)] p-6"
      >
        <div className="flex items-center justify-between gap-3 pb-4 border-b border-border">
          <div className="flex items-center gap-2.5">
            <span className="grid size-9 place-items-center rounded-xl bg-primary text-primary-foreground">
              <Sparkles className="size-4" />
            </span>
            <div>
              <h2 className="text-lg font-bold tracking-tight">What’s new in v1.5.1</h2>
              <p className="text-xs text-muted-foreground">
                Educational React + AniList API Architecture Study
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setWhatsNewOpen(false)}
            aria-label="Close changelog"
            className="tv-control grid size-8 place-items-center rounded-full bg-secondary hover:bg-accent cursor-pointer"
          >
            <X className="size-4" />
          </button>
        </div>

        <div className="mt-5 space-y-4 text-sm">
          <div className="tv-panel p-4 space-y-2">
            <h3 className="font-bold">1. Spring-Physics Sliding Pill Lens</h3>
            <p className="text-xs text-muted-foreground leading-relaxed">
              Every segmented control and nav bar implements the asymmetric leading/trailing spring equation with an inverse-scaled cloned label lens (`scale(1/N, 1/P)`) so dragged labels stay distortion-free while squishing under pointer pressure.
            </p>
          </div>
          <div className="tv-panel p-4 space-y-2">
            <h3 className="font-bold">2. Inertia Rail + Rubber-Band Overscroll</h3>
            <p className="text-xs text-muted-foreground leading-relaxed">
              Horizontal rails track coalesced pointer velocity, decay with exponential coasting (`0.94^(dt/16.67)`), clamp rubber-band overscroll (`±64px` at `0.24` resistance), and clip rank shimmers near edges via `IntersectionObserver`.
            </p>
          </div>
          <div className="tv-panel p-4 space-y-2">
            <h3 className="font-bold">3. Responsive Mobile Morphing</h3>
            <p className="text-xs text-muted-foreground leading-relaxed">
              Below `900px`, navigation swaps to a bottom floating tab bar that collapses on scroll via `clip-path` + `translate` into a `58×58px` circular button, alongside an in-place morphing Account → Settings popover and bottom-sheet episode drawer.
            </p>
          </div>
          <div className="tv-panel p-4 space-y-2">
            <h3 className="font-bold">4. Live AniList GraphQL Integration</h3>
            <p className="text-xs text-muted-foreground leading-relaxed">
              All spotlights, airing episodes, top airing rankings, seasonal trending, weekly schedules, advanced filters, characters, staff, and official trailers load live from `https://graphql.anilist.co`.
            </p>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
}
