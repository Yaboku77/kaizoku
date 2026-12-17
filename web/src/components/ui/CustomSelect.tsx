import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown } from 'lucide-react';

export interface CustomSelectOption<T extends string | number = string> {
  value: T;
  label: string;
}

export function CustomSelect<T extends string | number = string>({
  value,
  options,
  onChange,
  ariaLabel,
  className = '',
  minMenuWidth = 148,
}: {
  value: T;
  options: ReadonlyArray<CustomSelectOption<T>>;
  onChange: (next: T) => void;
  ariaLabel?: string;
  className?: string;
  minMenuWidth?: number;
}) {
  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState<{ top: number; left: number; width: number }>({
    top: 0,
    left: 0,
    width: minMenuWidth,
  });

  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  const selectedOption =
    options.find((o) => String(o.value) === String(value)) ?? options[0];

  useEffect(() => {
    if (!open) return;

    const updatePos = () => {
      const btn = triggerRef.current;
      if (!btn) return;
      const rect = btn.getBoundingClientRect();
      const menuW = Math.max(minMenuWidth, Math.round(rect.width), 140);
      const estHeight = Math.min(260, options.length * 38 + 14);
      const left = Math.max(
        12,
        Math.min(window.innerWidth - menuW - 12, rect.left)
      );
      const spaceBelow = window.innerHeight - rect.bottom;
      const top =
        spaceBelow < estHeight + 16 && rect.top > estHeight + 16
          ? Math.max(12, rect.top - estHeight - 6)
          : Math.min(window.innerHeight - estHeight - 12, rect.bottom + 6);

      setCoords({ top, left, width: menuW });
    };

    updatePos();

    const onDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        !menuRef.current?.contains(target) &&
        !triggerRef.current?.contains(target)
      ) {
        setOpen(false);
      }
    };

    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };

    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    window.addEventListener('resize', updatePos);
    window.addEventListener('scroll', updatePos, true);

    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', updatePos);
      window.removeEventListener('scroll', updatePos, true);
    };
  }, [open, minMenuWidth, options.length]);

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        data-state={open ? 'open' : 'closed'}
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setOpen((v) => !v);
        }}
        className={`tv-control inline-flex items-center justify-between gap-2 whitespace-nowrap cursor-pointer ${className}`}
      >
        <span className="truncate">{selectedOption ? selectedOption.label : String(value)}</span>
        <ChevronDown
          className={`size-3.5 shrink-0 opacity-75 transition-transform duration-200 ${
            open ? 'rotate-180' : ''
          }`}
        />
      </button>

      {open &&
        createPortal(
          <div
            ref={menuRef}
            role="listbox"
            aria-label={ariaLabel}
            data-state="open"
            onClick={(e) => e.stopPropagation()}
            style={{
              top: `${coords.top}px`,
              left: `${coords.left}px`,
              width: `${coords.width}px`,
            }}
            className="tv-menu tv-frosted-menu fixed z-[140] max-h-64 overflow-y-auto rounded-[var(--tv-radius-panel)] p-1.5 text-sm space-y-0.5"
          >
            {options.map((opt) => {
              const isSelected = String(opt.value) === String(value);
              return (
                <button
                  key={String(opt.value)}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  onClick={() => {
                    onChange(opt.value);
                    setOpen(false);
                  }}
                  className={`flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2 text-left text-xs transition-colors cursor-pointer ${
                    isSelected
                      ? 'bg-foreground/15 text-foreground font-bold'
                      : 'text-foreground/90 font-semibold hover:bg-foreground/10 hover:text-foreground'
                  }`}
                >
                  <span className="truncate">{opt.label}</span>
                  {isSelected && <Check className="size-3.5 shrink-0" />}
                </button>
              );
            })}
          </div>,
          document.body
        )}
    </>
  );
}
