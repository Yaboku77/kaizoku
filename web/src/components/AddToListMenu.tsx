import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Check,
  CheckCircle2,
  Clock,
  Eye,
  Pause,
  Plus,
  RotateCcw,
  SlidersHorizontal,
  Trash2,
  XCircle,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import type { AniListAnime, WatchlistStatus } from '../types/anime';

const STATUS_OPTIONS: Array<{
  value: WatchlistStatus;
  label: string;
  dotColor: string;
  Icon: React.ComponentType<{ className?: string }>;
}> = [
  { value: 'WATCHING', label: 'Watching', dotColor: '#4ade80', Icon: Eye },
  { value: 'PLANNING', label: 'Planning', dotColor: '#7dd3fc', Icon: Clock },
  { value: 'COMPLETED', label: 'Completed', dotColor: '#60a5fa', Icon: CheckCircle2 },
  { value: 'REWATCHING', label: 'Rewatching', dotColor: '#86efac', Icon: RotateCcw },
  { value: 'PAUSED', label: 'Paused', dotColor: '#fb923c', Icon: Pause },
  { value: 'DROPPED', label: 'Dropped', dotColor: '#f87171', Icon: XCircle },
];

export function AddToListButton({
  anime,
  variant = 'icon',
  className = '',
}: {
  anime: AniListAnime;
  variant?: 'icon' | 'pill';
  className?: string;
}) {
  const { watchlist, setWatchlistStatus, removeWatchlistEntry, openListEditor } =
    useApp();
  const entry = watchlist[anime.id];
  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState<{ top: number; left: number }>({
    top: 0,
    left: 0,
  });
  const btnRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const updatePosition = () => {
      const btn = btnRef.current;
      if (!btn) return;
      const rect = btn.getBoundingClientRect();
      const menuW = 196;
      const menuH = entry ? 320 : 280;
      const left = Math.max(
        12,
        Math.min(window.innerWidth - menuW - 12, rect.right - menuW)
      );
      const spaceBelow = window.innerHeight - rect.bottom;
      const top =
        spaceBelow < menuH + 16 && rect.top > menuH + 16
          ? rect.top - menuH - 8
          : rect.bottom + 8;
      setCoords({ top, left });
    };
    updatePosition();

    const onDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        !menuRef.current?.contains(target) &&
        !btnRef.current?.contains(target)
      ) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    window.addEventListener('resize', updatePosition);
    window.addEventListener('scroll', updatePosition, true);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', updatePosition);
      window.removeEventListener('scroll', updatePosition, true);
    };
  }, [open, entry]);

  const activeMeta = entry
    ? STATUS_OPTIONS.find((s) => s.value === entry.status)
    : null;

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        data-list-action={variant}
        aria-label={entry ? `In list: ${activeMeta?.label}` : 'Add to list'}
        aria-haspopup="menu"
        aria-expanded={open}
        data-state={open ? 'open' : 'closed'}
        title={`Add to list · ${anime.title.english || anime.title.romaji || ''}`}
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setOpen((v) => !v);
        }}
        className={
          variant === 'icon'
            ? `inline-flex shrink-0 items-center justify-center rounded-full size-9 tv-glass tv-compact-glass tv-control cursor-pointer ${className}`
            : `inline-flex shrink-0 items-center justify-center gap-2 rounded-full h-11 px-5 text-sm font-semibold tv-glass tv-compact-glass tv-control cursor-pointer ${className}`
        }
      >
        {entry ? (
          <Check
            className="size-4 state-icon"
            style={{ color: activeMeta?.dotColor || 'currentColor' }}
          />
        ) : (
          <Plus className="size-4" />
        )}
        {variant === 'pill' && (
          <span>{entry ? activeMeta?.label || 'In list' : 'Add to list'}</span>
        )}
      </button>

      {open &&
        createPortal(
          <div
            ref={menuRef}
            role="menu"
            data-state="open"
            className="tv-menu tv-frosted-menu fixed z-[120] w-[204px] rounded-[var(--tv-radius-panel)] p-2 text-sm"
            style={{ top: `${coords.top}px`, left: `${coords.left}px` }}
            onClick={(e) => e.stopPropagation()}
          >
            {STATUS_OPTIONS.map(({ value, label, dotColor, Icon }) => {
              const selected = entry?.status === value;
              return (
                <button
                  key={value}
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setWatchlistStatus(anime, value);
                    setOpen(false);
                  }}
                  className={`flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-left text-[0.8125rem] font-semibold transition-colors cursor-pointer ${
                    selected
                      ? 'bg-foreground/15 text-foreground font-bold'
                      : 'text-foreground/90 hover:bg-foreground/10 hover:text-foreground'
                  }`}
                >
                  <span className="flex items-center gap-2">
                    <span
                      className="size-2 rounded-full shrink-0"
                      style={{ backgroundColor: dotColor }}
                    />
                    <Icon className="size-3.5 shrink-0 opacity-90" />
                    <span>{label}</span>
                  </span>
                  {selected && <Check className="size-3.5 shrink-0" />}
                </button>
              );
            })}

            <div className="my-1.5 h-px bg-foreground/15" />

            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setOpen(false);
                openListEditor(anime);
              }}
              className="flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-left text-[0.8125rem] font-semibold text-foreground hover:bg-foreground/10 transition-colors cursor-pointer"
            >
              <SlidersHorizontal className="size-3.5 shrink-0" />
              <span>Open list editor</span>
            </button>

            {entry && (
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  removeWatchlistEntry(anime.id);
                  setOpen(false);
                }}
                className="flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-left text-[0.8125rem] font-medium text-destructive hover:bg-destructive/10 transition-colors cursor-pointer"
              >
                <Trash2 className="size-3.5 shrink-0" />
                <span>Remove from list</span>
              </button>
            )}
          </div>,
          document.body
        )}
    </>
  );
}
