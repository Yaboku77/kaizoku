import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Heart, Minus, Plus, Trash2, X } from 'lucide-react';
import { toast } from 'sonner';
import { getDisplayTitle } from '../../api/anilist';
import { useApp } from '../../context/AppContext';
import { CustomSelect } from '../ui/CustomSelect';
import type { WatchlistStatus } from '../../types/anime';

const STATUSES: Array<{ value: WatchlistStatus; label: string }> = [
  { value: 'WATCHING', label: 'Watching' },
  { value: 'PLANNING', label: 'Planning' },
  { value: 'COMPLETED', label: 'Completed' },
  { value: 'REWATCHING', label: 'Rewatching' },
  { value: 'PAUSED', label: 'Paused' },
  { value: 'DROPPED', label: 'Dropped' },
];

export function ListEditorModal() {
  const {
    listEditorAnime,
    closeListEditor,
    watchlist,
    updateWatchlistEntry,
    removeWatchlistEntry,
    settings,
  } = useApp();

  const existing = listEditorAnime ? watchlist[listEditorAnime.id] : undefined;
  const [status, setStatus] = useState<WatchlistStatus>('WATCHING');
  const [progress, setProgress] = useState(0);
  const [score, setScore] = useState(0);
  const [favorite, setFavorite] = useState(false);
  const [notes, setNotes] = useState('');

  useEffect(() => {
    if (!listEditorAnime) return;
    setStatus(existing?.status ?? 'WATCHING');
    setProgress(existing?.progress ?? 0);
    setScore(existing?.score ?? 0);
    setFavorite(existing?.favorite ?? false);
    setNotes(existing?.notes ?? '');
  }, [listEditorAnime, existing]);

  if (!listEditorAnime) return null;

  const title = getDisplayTitle(listEditorAnime, settings.titleLanguage);
  const maxEp = listEditorAnime.episodes || listEditorAnime.subCount || 24;

  const save = () => {
    updateWatchlistEntry(listEditorAnime, {
      status,
      progress,
      score,
      favorite,
      notes,
    });
    toast.success(`Saved list entry for ${title}`);
    closeListEditor();
  };

  return createPortal(
    <div
      role="presentation"
      onClick={closeListEditor}
      className="fixed inset-0 z-[105] flex items-end sm:items-center justify-center bg-black/55 backdrop-blur-sm sm:p-4"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`Edit list entry for ${title}`}
        data-placement="center"
        data-state="open"
        onClick={(e) => e.stopPropagation()}
        className="list-editor-dialog tv-dialog-glass tv-modal w-full sm:max-w-[44rem] rounded-t-[var(--tv-radius-dialog)] sm:rounded-[var(--tv-radius-dialog)] overflow-hidden max-sm:sheet-enter"
      >
        {/* Mobile bottom-sheet drag handle */}
        <div className="sm:hidden flex justify-center pt-2.5 pb-1">
          <span className="h-1 w-10 rounded-full bg-foreground/25" />
        </div>

        {/* Banner header */}
        <div className="relative h-28 sm:h-32 overflow-hidden bg-muted">
          {(listEditorAnime.bannerImage || listEditorAnime.coverImage.extraLarge) && (
            <img
              src={listEditorAnime.bannerImage || listEditorAnime.coverImage.extraLarge || ''}
              alt=""
              className="h-full w-full object-cover opacity-55"
            />
          )}
          <div className="absolute inset-0 bg-gradient-to-t from-popover via-popover/50 to-transparent" />
          <div className="absolute inset-x-5 bottom-3 flex items-end justify-between gap-3">
            <h3 className="line-clamp-1 text-base sm:text-lg font-bold tracking-tight">
              {title}
            </h3>
            <button
              type="button"
              onClick={closeListEditor}
              aria-label="Close list editor"
              className="tv-control grid size-8 shrink-0 place-items-center rounded-full tv-glass tv-compact-glass cursor-pointer"
            >
              <X className="size-4" />
            </button>
          </div>
        </div>

        <div className="p-5 sm:p-6 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="mb-1.5 block text-xs font-semibold text-muted-foreground">
                Status
              </label>
              <CustomSelect
                ariaLabel="List status"
                value={status}
                onChange={(v) => setStatus(v as WatchlistStatus)}
                options={STATUSES}
                className="h-10 w-full rounded-xl border border-border bg-secondary px-3 text-sm font-semibold"
              />
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-semibold text-muted-foreground">
                Progress (/{maxEp})
              </label>
              <div className="flex h-10 items-center rounded-xl border border-border bg-secondary px-1.5">
                <button
                  type="button"
                  onClick={() => setProgress((p) => Math.max(0, p - 1))}
                  className="grid size-7 place-items-center rounded-lg hover:bg-accent cursor-pointer"
                >
                  <Minus className="size-3.5" />
                </button>
                <input
                  type="number"
                  min={0}
                  max={maxEp}
                  value={progress}
                  onChange={(e) =>
                    setProgress(Math.max(0, Math.min(maxEp, Number(e.target.value) || 0)))
                  }
                  className="w-full bg-transparent text-center font-mono text-sm outline-none"
                />
                <button
                  type="button"
                  onClick={() => setProgress((p) => Math.min(maxEp, p + 1))}
                  className="grid size-7 place-items-center rounded-lg hover:bg-accent cursor-pointer"
                >
                  <Plus className="size-3.5" />
                </button>
              </div>
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-semibold text-muted-foreground">
                Score ({score}/10)
              </label>
              <div className="flex h-10 items-center gap-2 rounded-xl border border-border bg-secondary px-3">
                <input
                  type="range"
                  min={0}
                  max={10}
                  step={0.5}
                  value={score}
                  onChange={(e) => setScore(Number(e.target.value))}
                  className="w-full accent-primary cursor-pointer"
                />
                <span className="font-mono text-xs font-semibold w-7 text-right">
                  {score}
                </span>
              </div>
            </div>
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-semibold text-muted-foreground">
              Personal Notes
            </label>
            <textarea
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Write educational study notes or episode thoughts..."
              className="w-full rounded-xl border border-border bg-secondary/70 p-3 text-sm outline-none focus:border-ring resize-none"
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setFavorite((f) => !f)}
                className={`tv-control inline-flex items-center gap-1.5 rounded-full px-3.5 py-2 text-xs font-semibold cursor-pointer ${
                  favorite
                    ? 'bg-pink-500/20 text-pink-400 border border-pink-500/40'
                    : 'bg-secondary text-muted-foreground hover:text-foreground'
                }`}
              >
                <Heart className={`size-3.5 ${favorite ? 'fill-current' : ''}`} />
                <span>{favorite ? 'Favorited' : 'Favorite'}</span>
              </button>

              {existing && (
                <button
                  type="button"
                  onClick={() => {
                    removeWatchlistEntry(listEditorAnime.id);
                    closeListEditor();
                  }}
                  className="tv-control inline-flex items-center gap-1.5 rounded-full bg-destructive/15 px-3.5 py-2 text-xs font-semibold text-destructive cursor-pointer"
                >
                  <Trash2 className="size-3.5" />
                  <span>Delete</span>
                </button>
              )}
            </div>

            <div className="flex items-center gap-2 ml-auto">
              <button
                type="button"
                onClick={closeListEditor}
                className="tv-control rounded-full bg-secondary px-4 py-2 text-xs font-semibold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={save}
                className="tv-control rounded-full bg-primary px-5 py-2 text-xs font-semibold text-primary-foreground cursor-pointer"
              >
                Save entry
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
}
