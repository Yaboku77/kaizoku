import React, { useEffect, useRef } from 'react';

interface SlidingPillProps extends React.HTMLAttributes<HTMLDivElement> {
  selector?: string;
  dragInScrollableList?: boolean;
  children: React.ReactNode;
}

const DEFAULT_SELECTOR = ':scope > :is(a[href], button, [role="tab"], [role="radio"])';
const ACTIVE_SELECTOR =
  '[aria-pressed="true"], [aria-selected="true"], [aria-current="page"], [aria-current="true"], [role="radio"][aria-checked="true"], [data-pill-selected="true"]';
const DRAG_THRESHOLD = 4;

interface RectBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface OptionEntry {
  option: HTMLElement;
  bounds: RectBox;
  style: string;
}

interface SpringScalar {
  value: number;
  velocity: number;
}

interface LensState {
  element: HTMLSpanElement;
  labels: HTMLSpanElement;
  base: RectBox;
  axis: 'x' | 'y';
  target: RectBox;
  strength: number;
  flex: number;
  time: number;
  pressedAt: number;
  start: SpringScalar;
  end: SpringScalar;
  pressure: SpringScalar;
  min: number;
  max: number;
  release?: {
    bubble: Animation;
    text: Animation;
    samples: Array<{
      start: SpringScalar;
      end: SpringScalar;
      pressure: SpringScalar;
    }>;
  };
}

function resolveButton(el: HTMLElement): HTMLElement {
  return el.matches('[data-pill-option]')
    ? (el.querySelector('button[aria-pressed]') as HTMLElement | null) ?? el
    : el;
}

function isEnabled(el: HTMLElement): boolean {
  return !resolveButton(el).matches(':disabled, [aria-disabled="true"]');
}

function computeStrength({ width, height }: RectBox): number {
  return Math.min(1, 80 / Math.max(1, width), 44 / Math.max(1, height));
}

function stepSpring(
  s: SpringScalar,
  target: number,
  dt: number,
  stiffness: number,
  damping: number
): boolean {
  const steps = Math.max(1, Math.ceil(dt / 0.02));
  const sub = dt / steps;
  for (let i = 0; i < steps; i++) {
    s.velocity += (stiffness * (target - s.value) - damping * s.velocity) * sub;
    s.value += s.velocity * sub;
  }
  if (Math.abs(s.value - target) < 0.05 && Math.abs(s.velocity) < 0.5) {
    s.value = target;
    s.velocity = 0;
    return false;
  }
  return true;
}

const CLONED_STYLE_PROPS = [
  'display',
  'align-items',
  'justify-items',
  'align-content',
  'justify-content',
  'flex-direction',
  'grid-template-columns',
  'grid-template-rows',
  'gap',
  'padding',
  'font-family',
  'font-size',
  'font-weight',
  'line-height',
  'letter-spacing',
  'text-align',
  'white-space',
  'text-transform',
];

function snapshotOption(el: HTMLElement, bounds: RectBox): OptionEntry {
  const cs = getComputedStyle(el);
  let style = '';
  for (const prop of CLONED_STYLE_PROPS) {
    style += `${prop}:${cs.getPropertyValue(prop)};`;
  }
  style += `left:${bounds.x}px;top:${bounds.y}px;width:${bounds.width}px;height:${bounds.height}px`;
  return { option: el, bounds, style };
}

function cloneOptionContent(entry: OptionEntry): HTMLSpanElement {
  const span = document.createElement('span');
  span.style.cssText = entry.style;
  for (const child of entry.option.childNodes) {
    span.append(child.cloneNode(true));
  }
  span.querySelectorAll('[id]').forEach((n) => n.removeAttribute('id'));
  return span;
}

/**
 * Exact React port of kaizoku.cx's `[data-sliding-pill]` + `.pill-lens` spring-physics
 * sliding pill & draggable liquid-glass magnifier lens (from DOm53BkP.js).
 */
export function SlidingPill({
  selector = DEFAULT_SELECTOR,
  dragInScrollableList = false,
  className = '',
  children,
  ...rest
}: SlidingPillProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    let options: OptionEntry[] = [];
    let observed: HTMLElement[] = [];
    let extraLabels: OptionEntry[] = [];
    let draggable = false;
    let axis: 'x' | 'y' = 'x';
    let activeOpt: HTMLElement | undefined;
    let dragState:
      | {
        id: number;
        axis: 'x' | 'y';
        startX: number;
        startY: number;
        origin: number;
        min: number;
        max: number;
        offset: number;
        targets: Array<OptionEntry & { offset: number }>;
        listeners: AbortController;
        pressed: OptionEntry & { offset: number };
        dragging: boolean;
      }
      | undefined;
    let rafId = 0;
    let lens: LensState | undefined;
    let suppressClick = false;
    let initialized = false;

    const getBounds = (el: HTMLElement): RectBox => {
      const { offsetWidth: width, offsetHeight: height } = el;
      if (el.offsetParent === container) {
        return { x: el.offsetLeft, y: el.offsetTop, width, height };
      }
      const r = el.getBoundingClientRect();
      const cr = container.getBoundingClientRect();
      return {
        x: r.left - cr.left - container.clientLeft + container.scrollLeft + (r.width - width) / 2,
        y: r.top - cr.top - container.clientTop + container.scrollTop + (r.height - height) / 2,
        width,
        height,
      };
    };

    const isScrollable = () => {
      if (dragInScrollableList) return false;
      const horiz = axis === 'x';
      if ((horiz ? container.scrollWidth - container.clientWidth : container.scrollHeight - container.clientHeight) <= 1) {
        return false;
      }
      const ov = horiz ? getComputedStyle(container).overflowX : getComputedStyle(container).overflowY;
      return ov === 'auto' || ov === 'scroll';
    };

    const motionAllowed = () =>
      !window.matchMedia('(prefers-reduced-motion: reduce), (forced-colors: active)').matches;

    const updateTarget = (l: LensState, target: RectBox) => {
      l.strength = computeStrength(target);
      if (target[l.axis] !== l.target[l.axis]) {
        const dist = Math.abs(target[l.axis] - l.start.value);
        l.flex = l.strength * Math.min(1, 144 / Math.max(dist, 1));
      }
      l.target = target;
    };

    const cancelRelease = (l: LensState) => {
      if (!l.release) return;
      const frameMs = 1000 / 60;
      const idx = Math.min(
        l.release.samples.length - 1,
        Math.round(Number(l.release.bubble.currentTime || 0) / frameMs)
      );
      Object.assign(l, l.release.samples[idx]);
      l.release.bubble.cancel();
      l.release.text.cancel();
      l.release = undefined;
    };

    const destroyLens = () => {
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
      lens?.release?.bubble.cancel();
      lens?.release?.text.cancel();
      lens?.element.remove();
      container.removeAttribute('data-pill-animating');
      lens = undefined;
    };

    const computeFrame = (
      l: LensState,
      now: number,
      drag?: typeof dragState
    ) => {
      const { base, target, strength, flex, start, end, pressure, min, max } = l;
      const pressing = !drag && l.time - l.pressedAt < 50;
      const dt = Math.min(pressing ? 0.05 : 0.25, Math.max(0, now - l.time) / 1000);
      l.time = now;

      const horiz = l.axis === 'x';
      const dim = horiz ? 'width' : 'height';
      const targetPos = target[l.axis];
      let moving = false;

      if (drag?.dragging) {
        start.value = drag.offset;
        end.value = drag.offset + target[dim];
        start.velocity = end.velocity = 0;
      } else {
        const forward = targetPos > start.value;
        const fast = 260 + 130 * flex;
        const damp = 19 + 10 * (1 - flex);
        const s1 = stepSpring(start, targetPos, dt, forward ? 260 : fast, damp);
        const s2 = stepSpring(end, targetPos + target[dim], dt, forward ? fast : 260, damp);
        moving = s1 || s2;
      }

      const pActive = stepSpring(pressure, drag || pressing ? 1 : 0, dt, 290, 15 + 5 * (1 - strength));
      const pVal = strength * Math.min(1, Math.max(-0.2, pressure.value));
      const minW = Math.min(max - min, target[dim] * 0.6);
      const clampedStart = Math.max(min, Math.min(max - minW, start.value));
      const span = Math.max(minW, Math.min(end.value, max) - clampedStart);
      const avail = max - min - span;
      const bias = avail > 0 ? (clampedStart - min) / avail : 0.5;

      const x = horiz ? clampedStart : target.x;
      const w = horiz ? span : target.width;
      const y = horiz ? target.y : clampedStart;
      const h = horiz ? target.height : span;

      const shiftX = w * (horiz ? bias : 0.5) * pVal * 0.06;
      const shiftY = h * (horiz ? 0.5 : bias) * pVal * 0.11;
      const scaleX = w / base.width;
      const scaleY = h / base.height;

      return {
        bubble: `translate(${x + shiftX}px, ${y + shiftY}px) scale(${scaleX * (1 - pVal * 0.06)}, ${scaleY * (1 - pVal * 0.11)})`,
        text: `scale(${1 / scaleX}, ${1 / scaleY}) translate(${-x}px, ${-y}px)`,
        active: moving || pActive || pressing,
      };
    };

    const tick = (now: number) => {
      rafId = 0;
      const d = dragState;
      if (!d) return;
      if (!lens) {
        if (d.dragging) {
          container.style.setProperty(`--pill-drag-${d.axis}`, `${d.offset}px`);
        }
        return;
      }
      const { bubble, text, active } = computeFrame(lens, now, d);
      lens.element.style.transform = bubble;
      lens.labels.style.transform = text;
      if (active) rafId = requestAnimationFrame(tick);
    };

    const playRelease = (l: LensState, target: RectBox) => {
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
      updateTarget(l, target);
      const frameMs = 1000 / 60;
      const bubbleFrames: string[] = [];
      const textFrames: string[] = [];
      const samples: Array<{
        start: SpringScalar;
        end: SpringScalar;
        pressure: SpringScalar;
      }> = [];

      for (let i = 0; i <= 42; i++) {
        const res = computeFrame(l, l.time + (i ? frameMs : 0));
        bubbleFrames.push(res.bubble);
        textFrames.push(res.text);
        samples.push({
          start: { ...l.start },
          end: { ...l.end },
          pressure: { ...l.pressure },
        });
        if (!res.active && i) break;
      }

      const timing: KeyframeAnimationOptions = {
        duration: Math.max(frameMs, (samples.length - 1) * frameMs),
        fill: 'both',
      };
      const bubbleAnim = l.element.animate({ transform: bubbleFrames }, timing);
      const textAnim = l.labels.animate({ transform: textFrames }, timing);
      l.release = { bubble: bubbleAnim, text: textAnim, samples };
      bubbleAnim.onfinish = () => {
        if (l.release?.bubble === bubbleAnim) destroyLens();
      };
    };

    const createLens = (entries: OptionEntry[], base: RectBox, now: number): LensState => {
      const el = document.createElement('span');
      el.className = 'pill-lens';
      el.inert = true;
      el.setAttribute('aria-hidden', 'true');
      const labels = document.createElement('span');
      for (const item of entries) labels.append(cloneOptionContent(item));
      for (const lbl of extraLabels) labels.append(cloneOptionContent(lbl));
      const dim = axis === 'x' ? 'width' : 'height';
      const str = computeStrength(base);
      el.append(labels);
      el.style.width = `${base.width}px`;
      el.style.height = `${base.height}px`;
      el.style.transform = `translate(${base.x}px, ${base.y}px) scale(1, 1)`;
      labels.style.transform = `scale(1, 1) translate(${-base.x}px, ${-base.y}px)`;
      container.setAttribute('data-pill-animating', '');
      container.append(el);
      return {
        element: el,
        labels,
        base,
        axis,
        target: base,
        strength: str,
        flex: str,
        time: now,
        pressedAt: now,
        start: { value: base[axis], velocity: 0 },
        end: { value: base[axis] + base[dim], velocity: 0 },
        pressure: { value: 0, velocity: 0 },
        min: Math.min(base[axis], ...entries.map((e) => e.bounds[axis])),
        max: Math.max(base[axis] + base[dim], ...entries.map((e) => e.bounds[axis] + e.bounds[dim])),
      };
    };

    const endDrag = (snapBounds?: RectBox) => {
      const d = dragState;
      if (!d) return;
      dragState = undefined;
      suppressClick = d.dragging;
      d.listeners.abort();
      try {
        if (container.hasPointerCapture(d.id)) container.releasePointerCapture(d.id);
      } catch {
        // Ignore
      }
      container.removeAttribute('data-pill-dragging');
      container.style.removeProperty(`--pill-drag-${d.axis}`);
      if (lens && snapBounds) {
        playRelease(lens, snapBounds);
      } else {
        destroyLens();
      }
    };

    const syncActive = () => {
      const selected = options.find((o) => o.option.matches(ACTIVE_SELECTOR));
      const pending = options.find((o) => o.option.hasAttribute('data-pill-pending')) ?? selected;
      const opt = pending?.option;
      const changed = opt !== activeOpt;
      const canDrag = Boolean(
        draggable && opt && isEnabled(opt) && options.some((o) => o.option !== opt && isEnabled(o.option))
      );

      if (dragState && (changed || !canDrag)) endDrag();
      if (!dragState?.dragging) {
        if (changed) {
          activeOpt?.removeAttribute('data-pill-axis');
          activeOpt = opt;
        }
        if (lens && (axis !== lens.axis || !canDrag)) destroyLens();
        container.toggleAttribute('data-sliding-pill', Boolean(opt));
        if (!opt || !pending) return;

        const { bounds } = pending;
        container.style.setProperty('--pill-x', `${bounds.x}px`);
        container.style.setProperty('--pill-y', `${bounds.y}px`);
        container.style.setProperty('--pill-width', `${bounds.width}px`);
        container.style.setProperty('--pill-height', `${bounds.height}px`);
        if (canDrag) {
          opt.dataset.pillAxis = axis;
        } else {
          opt.removeAttribute('data-pill-axis');
        }

        if (!initialized) {
          initialized = true;
          requestAnimationFrame(() => container.setAttribute('data-pill-ready', 'true'));
        }

        if (
          !dragState &&
          lens &&
          changed &&
          (lens.target.x !== bounds.x ||
            lens.target.y !== bounds.y ||
            lens.target.width !== bounds.width ||
            lens.target.height !== bounds.height)
        ) {
          cancelRelease(lens);
          playRelease(lens, bounds);
        }
      }
    };

    const ro = new ResizeObserver(() => measureAll());

    const measureAll = () => {
      const found = Array.from(container.querySelectorAll<HTMLElement>(selector));
      for (const prev of observed) {
        if (!found.includes(prev)) ro.unobserve(prev);
      }
      for (const next of found) {
        if (!observed.includes(next)) ro.observe(next);
      }
      observed = found;
      options = found
        .filter((el) => el.offsetWidth && el.offsetHeight)
        .map((el) => snapshotOption(el, getBounds(el)));
      extraLabels = Array.from(
        container.querySelectorAll<HTMLElement>('[data-pill-label]'),
        (el) => snapshotOption(el, getBounds(el))
      );

      let isWrapped = false;
      if (options.length > 1) {
        const first = options[0].bounds;
        const last = options[options.length - 1].bounds;
        const hasDiffY = options.some((o) => Math.abs(o.bounds.y - first.y) > 4);
        const hasDiffX = options.some((o) => Math.abs(o.bounds.x - first.x) > 4);
        isWrapped = hasDiffX && hasDiffY;
        axis = Math.abs(last.x - first.x) >= Math.abs(last.y - first.y) ? 'x' : 'y';
      }
      draggable = options.length > 1 && !isScrollable() && !isWrapped;
      syncActive();
    };

    const onPointerDown = (e: PointerEvent) => {
      if (
        dragState ||
        !e.isPrimary ||
        e.button !== 0 ||
        e.altKey ||
        e.ctrlKey ||
        e.metaKey ||
        e.shiftKey
      ) {
        return;
      }
      suppressClick = false;
      const node = e.target;
      if (!(node instanceof Node) || !draggable) return;
      if (activeOpt && (!activeOpt.hasAttribute('data-pill-axis') || !isEnabled(activeOpt))) return;

      const activeBounds = options.find((o) => o.option === activeOpt)?.bounds;
      if (!activeBounds) return;

      const dim = axis === 'x' ? 'width' : 'height';
      const targets = options
        .filter((o) => isEnabled(o.option))
        .map((o) => ({
          ...o,
          offset: o.bounds[axis] + (o.bounds[dim] - activeBounds[dim]) / 2,
        }));
      const pressed = targets.find((t) => resolveButton(t.option).contains(node));
      if (!pressed || targets.length < 2) return;

      const canAnimate = motionAllowed();
      if (pressed.option !== activeOpt && !canAnimate) return;

      const origin = activeBounds[axis];
      const offsets = targets.map((t) => t.offset);
      const ac = new AbortController();

      dragState = {
        id: e.pointerId,
        axis,
        startX: e.clientX,
        startY: e.clientY,
        origin,
        min: Math.min(...offsets),
        max: Math.max(...offsets),
        offset: origin,
        targets,
        listeners: ac,
        pressed,
        dragging: false,
      };

      if (canAnimate) {
        const now = performance.now();
        if (lens) {
          cancelRelease(lens);
        } else {
          lens = createLens(targets, activeBounds, now);
        }
        updateTarget(lens, e.pointerType === 'mouse' ? pressed.bounds : activeBounds);
        lens.pressedAt = lens.time = now;
        if (!rafId) rafId = requestAnimationFrame(tick);
      }

      const onPointerMove = (ev: PointerEvent) => {
        const d = dragState;
        if (!d || d.pressed.option !== activeOpt || d.id !== ev.pointerId) return;
        const dx = ev.clientX - d.startX;
        const dy = ev.clientY - d.startY;
        const along = d.axis === 'x' ? dx : dy;
        const cross = d.axis === 'x' ? dy : dx;

        if (!d.dragging) {
          if (Math.abs(cross) >= DRAG_THRESHOLD && Math.abs(cross) > Math.abs(along)) {
            endDrag();
            return;
          }
          if (Math.abs(along) < DRAG_THRESHOLD) return;
          if (ev.pointerType === 'mouse') {
            try {
              container.setPointerCapture(ev.pointerId);
            } catch {
              // Ignore
            }
          }
          d.dragging = true;
          container.setAttribute('data-pill-dragging', '');
        }
        d.offset = Math.max(d.min, Math.min(d.max, d.origin + along));
        if (!rafId) rafId = requestAnimationFrame(tick);
      };

      const onPointerUp = (ev: PointerEvent) => {
        const d = dragState;
        if (d?.id !== ev.pointerId) return;
        if (!d.dragging) {
          const fallback = d.targets.find((t) => t.option === activeOpt)?.bounds;
          const snapTo =
            ev.target instanceof Node && d.pressed.option.contains(ev.target)
              ? d.pressed.bounds
              : fallback;
          endDrag(snapTo);
          return;
        }

        const clamped = Math.max(
          d.min,
          Math.min(
            d.max,
            d.origin + (d.axis === 'x' ? ev.clientX - d.startX : ev.clientY - d.startY)
          )
        );
        let chosen = d.pressed;
        let bestDist = Math.abs(clamped - d.origin);
        for (const t of d.targets) {
          const dist = Math.abs(clamped - t.offset);
          if (dist < bestDist && container.contains(t.option) && isEnabled(t.option)) {
            chosen = t;
            bestDist = dist;
          }
        }
        endDrag(chosen.bounds);
        if (chosen === d.pressed) return;
        const btn = resolveButton(chosen.option);
        if (ev.pointerType === 'touch') {
          requestAnimationFrame(() => {
            if (btn.isConnected) btn.click();
          });
        } else if (btn.isConnected) {
          btn.click();
        }
      };

      const onCancel = (ev: PointerEvent) => {
        if (dragState?.id === ev.pointerId) endDrag();
      };

      const opts = { signal: ac.signal, passive: true, capture: true };
      window.addEventListener('pointermove', onPointerMove, opts);
      window.addEventListener('pointerup', onPointerUp, opts);
      window.addEventListener('pointercancel', onCancel, opts);
      window.addEventListener('blur', () => endDrag(), { signal: ac.signal });
    };

    const onClickCapture = (e: MouseEvent) => {
      if (suppressClick && e.isTrusted && e.detail !== 0) {
        suppressClick = false;
        e.preventDefault();
        e.stopImmediatePropagation();
      }
    };

    const onDragStart = (e: DragEvent) => {
      if (dragState && e.target instanceof Node && activeOpt?.contains(e.target)) {
        e.preventDefault();
      }
    };

    const mo = new MutationObserver((records) => {
      const structureChanged = records.some(
        (r) =>
          r.type === 'childList' &&
          (r.target !== container ||
            [...r.addedNodes, ...r.removedNodes].some(
              (n) => !(n instanceof Element && n.classList.contains('pill-lens'))
            ))
      );
      if (structureChanged) {
        measureAll();
      } else if (records.some((r) => r.type === 'attributes')) {
        syncActive();
      }
    });

    mo.observe(container, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: [
        'aria-pressed',
        'aria-selected',
        'aria-current',
        'aria-checked',
        'data-pill-selected',
        'data-pill-pending',
        'disabled',
        'aria-disabled',
      ],
    });
    ro.observe(container);
    container.addEventListener('pointerdown', onPointerDown);
    container.addEventListener('click', onClickCapture, true);
    container.addEventListener('dragstart', onDragStart);
    measureAll();

    return () => {
      endDrag();
      destroyLens();
      ro.disconnect();
      mo.disconnect();
      activeOpt?.removeAttribute('data-pill-axis');
      container.removeAttribute('data-sliding-pill');
      container.removeAttribute('data-pill-ready');
      for (const prop of ['x', 'y', 'width', 'height']) {
        container.style.removeProperty(`--pill-${prop}`);
      }
      container.removeEventListener('pointerdown', onPointerDown);
      container.removeEventListener('click', onClickCapture, true);
      container.removeEventListener('dragstart', onDragStart);
    };
  }, [dragInScrollableList, selector]);

  return (
    <div ref={containerRef} className={className} {...rest}>
      {children}
    </div>
  );
}
