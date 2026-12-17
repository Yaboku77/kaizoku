import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * Exact React port of kaizoku.cx's `.inertia-rail` (DvBUH_e1.js):
 * - Coalesced pointer drag with 7px threshold & pointer capture
 * - Rubber-band edge overscroll (±64px clamp, 0.24 resistance, spring snap-back)
 * - Exponential momentum coasting (0.94**(dt/16.67))
 * - Edge `.fade-start` / `.fade-end` mask state
 * - IntersectionObserver toggling `[data-rank-clipped]` on Top Airing rank numbers
 */
export function useInertiaRail(options?: { edgeToEdge?: boolean; ranked?: boolean }) {
  const edgeToEdge = options?.edgeToEdge ?? true;
  const ranked = options?.ranked ?? false;

  const railRef = useRef<HTMLDivElement | null>(null);
  const trackRef = useRef<HTMLDivElement | null>(null);
  const [fadeStart, setFadeStart] = useState(false);
  const [fadeEnd, setFadeEnd] = useState(true);
  const [isDragging, setIsDragging] = useState(false);
  const didDragRef = useRef(false);

  const updateEdgeFades = useCallback(() => {
    const el = railRef.current;
    if (!el) return;
    const { scrollLeft, scrollWidth, clientWidth } = el;
    setFadeStart(scrollLeft > 2);
    setFadeEnd(scrollLeft < scrollWidth - clientWidth - 2);
  }, []);

  useEffect(() => {
    const el = railRef.current;
    const track = trackRef.current;
    if (!el) return;
    updateEdgeFades();

    const ro = new ResizeObserver(updateEdgeFades);
    ro.observe(el);
    if (track) ro.observe(track);
    el.addEventListener('scroll', updateEdgeFades, { passive: true });

    let rankObserver: IntersectionObserver | null = null;
    if (ranked && typeof IntersectionObserver !== 'undefined') {
      rankObserver = new IntersectionObserver(
        (entries) => {
          for (const { target, intersectionRatio } of entries) {
            target.toggleAttribute('data-rank-clipped', intersectionRatio < 0.999);
          }
        },
        {
          root: el,
          rootMargin: edgeToEdge ? '0px -12px' : '0px',
          threshold: 1,
        }
      );
      el.querySelectorAll('[data-rank]').forEach((node) => rankObserver?.observe(node));
    }

    return () => {
      el.removeEventListener('scroll', updateEdgeFades);
      ro.disconnect();
      rankObserver?.disconnect();
    };
  }, [edgeToEdge, ranked, updateEdgeFades]);

  useEffect(() => {
    const el = railRef.current;
    const track = trackRef.current;
    if (!el) return;

    let pointerId = -1;
    let startX = 0;
    let startY = 0;
    let startScroll = 0;
    let maxScroll = 0;
    let lastX = 0;
    let lastTime = 0;
    let curX = 0;
    let curTime = 0;
    let velocity = 0;
    let overscroll = 0;
    let coastRaf = 0;
    let dragRaf = 0;
    let draggingLocal = false;

    const setTrackShift = (px: number) => {
      overscroll = px;
      if (track) {
        track.style.transform = px ? `translate3d(${px}px, 0, 0)` : 'none';
      }
    };

    const stopAnims = () => {
      if (coastRaf) cancelAnimationFrame(coastRaf);
      if (dragRaf) cancelAnimationFrame(dragRaf);
      coastRaf = 0;
      dragRaf = 0;
    };

    const springBack = (initialVel = 0) => {
      stopAnims();
      let vel = initialVel;
      let prev = performance.now();
      const step = (now: number) => {
        const dt = Math.min(32, now - prev) / 1000;
        prev = now;
        vel += (-overscroll * 180 - vel * 22) * dt;
        setTrackShift(overscroll + vel * dt);
        if (Math.abs(overscroll) < 0.15 && Math.abs(vel) < 2) {
          setTrackShift(0);
          coastRaf = 0;
        } else {
          coastRaf = requestAnimationFrame(step);
        }
      };
      coastRaf = requestAnimationFrame(step);
    };

    const runCoast = (initialVel: number) => {
      if (Math.abs(initialVel) < 0.08) {
        if (overscroll) springBack();
        return;
      }
      stopAnims();
      let vel = initialVel;
      let prev = performance.now();
      const step = (now: number) => {
        const dt = Math.min(32, now - prev);
        prev = now;
        const limit = Math.max(0, el.scrollWidth - el.clientWidth);
        const next = el.scrollLeft + vel * dt;
        if (next < 0 || next > limit) {
          el.scrollLeft = Math.max(0, Math.min(limit, next));
          setTrackShift(Math.max(-52, Math.min(52, -vel * 30)));
          springBack(-vel * 90);
          return;
        }
        el.scrollLeft = next;
        vel *= 0.94 ** (dt / 16.67);
        if (Math.abs(vel) >= 0.02) {
          coastRaf = requestAnimationFrame(step);
        } else {
          coastRaf = 0;
        }
      };
      coastRaf = requestAnimationFrame(step);
    };

    const applyDragFrame = () => {
      dragRaf = 0;
      if (pointerId === -1) return;
      const dx = curX - startX;
      const dt = Math.max(1, curTime - lastTime);
      const instVel = -(curX - lastX) / dt;
      velocity = velocity * 0.65 + instVel * 0.35;
      lastX = curX;
      lastTime = curTime;

      const nextScroll = startScroll - dx;
      if (nextScroll < 0) {
        el.scrollLeft = 0;
        setTrackShift(Math.min(64, -nextScroll * 0.24));
      } else if (nextScroll > maxScroll) {
        el.scrollLeft = maxScroll;
        setTrackShift(Math.max(-64, -(nextScroll - maxScroll) * 0.24));
      } else {
        el.scrollLeft = nextScroll;
        if (overscroll !== 0) setTrackShift(0);
      }
    };

    const onPointerDown = (e: PointerEvent) => {
      if (
        e.pointerType !== 'mouse' ||
        e.button !== 0 ||
        !window.matchMedia('(hover: hover) and (pointer: fine)').matches
      ) {
        return;
      }
      if ((e.target as HTMLElement)?.closest('button, input, select')) return;
      stopAnims();
      setTrackShift(0);
      pointerId = e.pointerId;
      startX = e.clientX;
      startY = e.clientY;
      startScroll = el.scrollLeft;
      maxScroll = Math.max(0, el.scrollWidth - el.clientWidth);
      lastX = e.clientX;
      lastTime = performance.now();
      curX = e.clientX;
      curTime = lastTime;
      velocity = 0;
      draggingLocal = false;
      setIsDragging(false);
    };

    const onPointerMove = (e: PointerEvent) => {
      if (e.pointerId !== pointerId) return;
      const dx = e.clientX - startX;
      const dy = e.clientY - startY;
      if (!draggingLocal) {
        if (Math.abs(dx) < 7 && Math.abs(dy) < 7) return;
        if (Math.abs(dy) >= Math.abs(dx)) {
          pointerId = -1;
          return;
        }
        draggingLocal = true;
        didDragRef.current = true;
        setIsDragging(true);
        try {
          el.setPointerCapture(e.pointerId);
        } catch {
          // Ignore
        }
      }
      const coalesced = e.getCoalescedEvents?.() ?? [e];
      curX = (coalesced[coalesced.length - 1] ?? e).clientX;
      curTime = performance.now();
      if (!dragRaf) dragRaf = requestAnimationFrame(applyDragFrame);
      e.preventDefault();
    };

    const finishDrag = (e: PointerEvent, cancelled = false) => {
      if (e.pointerId !== pointerId) return;
      if (dragRaf) {
        cancelAnimationFrame(dragRaf);
        dragRaf = 0;
        if (!cancelled) {
          curX = e.clientX;
          curTime = performance.now();
          applyDragFrame();
        }
      }
      if (draggingLocal) {
        setTimeout(() => {
          didDragRef.current = false;
        }, 0);
      }
      try {
        if (el.hasPointerCapture(e.pointerId)) {
          el.releasePointerCapture(e.pointerId);
        }
      } catch {
        // Ignore
      }
      pointerId = -1;
      draggingLocal = false;
      setIsDragging(false);
      if (overscroll) {
        springBack(cancelled ? 0 : velocity * -55);
      } else if (!cancelled) {
        runCoast(velocity);
      }
    };

    const onPointerUp = (e: PointerEvent) => finishDrag(e, false);
    const onPointerCancel = (e: PointerEvent) => finishDrag(e, true);
    const onClickCapture = (e: MouseEvent) => {
      if (didDragRef.current) {
        e.preventDefault();
        e.stopPropagation();
      }
    };

    el.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerCancel);
    el.addEventListener('click', onClickCapture, true);

    return () => {
      stopAnims();
      el.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerCancel);
      el.removeEventListener('click', onClickCapture, true);
    };
  }, []);

  const scrollPage = useCallback((direction: -1 | 1) => {
    const el = railRef.current;
    const track = trackRef.current;
    if (!el || !track) return;
    const firstCard = track.firstElementChild as HTMLElement | null;
    if (!firstCard) return;
    const gap = parseFloat(getComputedStyle(track).columnGap) || 16;
    const stepW = firstCard.getBoundingClientRect().width + gap;
    if (!stepW) return;
    const visibleCount = Math.max(1, Math.floor(el.clientWidth / stepW));
    el.scrollBy({
      left: direction * visibleCount * stepW,
      behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches
        ? 'instant'
        : 'smooth',
    });
  }, []);

  return {
    railRef,
    trackRef,
    fadeStart,
    fadeEnd,
    isDragging,
    scrollPage,
  };
}
