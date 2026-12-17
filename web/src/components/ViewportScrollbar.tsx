import { useEffect, useRef, useState } from 'react';

/**
 * Custom floating overlay scrollbar matching kaizoku.cx's `.viewport-scrollbar`
 * (since native html scrollbar is hidden with `scrollbar-width: none`).
 */
export function ViewportScrollbar() {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const [visible, setVisible] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [thumb, setThumb] = useState({ top: 0, height: 48, show: false });
  const hideTimerRef = useRef<number | null>(null);

  useEffect(() => {
    const update = () => {
      const doc = document.documentElement;
      const scrollHeight = doc.scrollHeight;
      const clientHeight = window.innerHeight;
      const maxScroll = scrollHeight - clientHeight;
      if (maxScroll <= 16) {
        setThumb((prev) => (prev.show ? { ...prev, show: false } : prev));
        return;
      }
      const trackH = clientHeight - 16;
      const ratio = clientHeight / scrollHeight;
      const thumbH = Math.max(36, Math.round(trackH * ratio));
      const progress = window.scrollY / maxScroll;
      const thumbTop = Math.round(progress * (trackH - thumbH));
      setThumb({ top: thumbTop, height: thumbH, show: true });
    };

    const flashVisible = () => {
      update();
      setVisible(true);
      if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current);
      hideTimerRef.current = window.setTimeout(() => setVisible(false), 1100);
    };

    update();
    window.addEventListener('scroll', flashVisible, { passive: true });
    window.addEventListener('resize', update);
    const ro = new ResizeObserver(update);
    ro.observe(document.body);

    return () => {
      window.removeEventListener('scroll', flashVisible);
      window.removeEventListener('resize', update);
      ro.disconnect();
      if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current);
    };
  }, []);

  if (!thumb.show) return null;

  const onThumbPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    const startY = e.clientY;
    const startScroll = window.scrollY;
    const doc = document.documentElement;
    const maxScroll = doc.scrollHeight - window.innerHeight;
    const trackH = window.innerHeight - 16 - thumb.height;
    setDragging(true);

    const onMove = (ev: PointerEvent) => {
      const dy = ev.clientY - startY;
      const nextScroll = startScroll + (dy / Math.max(1, trackH)) * maxScroll;
      window.scrollTo({ top: nextScroll, behavior: 'instant' as ScrollBehavior });
    };
    const onUp = () => {
      setDragging(false);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  return (
    <div
      ref={trackRef}
      aria-hidden="true"
      className={`viewport-scrollbar hidden sm:block ${visible || dragging ? 'visible' : ''}`}
    >
      <div
        onPointerDown={onThumbPointerDown}
        className={`viewport-scrollbar-thumb ${dragging ? 'dragging' : ''}`}
        style={{
          top: `${thumb.top}px`,
          height: `${thumb.height}px`,
        }}
      />
    </div>
  );
}
