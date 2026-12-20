import { createDesktopModalsController } from './desktopModals';
import { createDesktopPlayerController } from './desktopPlayer';
import { DESKTOP_OVERLAY_CSS } from './desktopStyles';

declare global {
  interface Window {
    __kaizokuDesktop?: any;
    __kaizokuReceiveNative?: (raw: unknown) => void;
  }
}

(function initDesktopOverlay() {
  if (typeof document === 'undefined' || typeof window === 'undefined') return;
  const desktop = window.__kaizokuDesktop;
  if (!desktop) return;

  document.documentElement.setAttribute('data-desktop-app', 'true');
  document.documentElement.setAttribute('data-desktop-platform', String(desktop.platform || 'desktop'));

  const styleEl = document.createElement('style');
  styleEl.id = 'kaizoku-desktop-overlay-css';
  styleEl.textContent = DESKTOP_OVERLAY_CSS;
  document.head.appendChild(styleEl);

  const pendingWebQueue: Array<unknown> = [];
  let flushScheduled = false;

  const forwardRawToWeb = (payload: unknown) => {
    const fn = window.__kaizokuReceiveNative;
    if (typeof fn === 'function') {
      fn(payload);
      return;
    }
    pendingWebQueue.push(payload);
    if (!flushScheduled) {
      flushScheduled = true;
      const tryFlush = () => {
        const readyFn = window.__kaizokuReceiveNative;
        if (typeof readyFn === 'function') {
          flushScheduled = false;
          while (pendingWebQueue.length > 0) {
            readyFn(pendingWebQueue.shift()!);
          }
        } else {
          setTimeout(tryFlush, 16);
        }
      };
      setTimeout(tryFlush, 16);
    }
  };

  const dispatchToWeb = (type: string, payload?: unknown) => {
    forwardRawToWeb({ type, payload });
  };

  const player = createDesktopPlayerController(desktop, dispatchToWeb);
  const modals = createDesktopModalsController(desktop, dispatchToWeb);

  desktop.onHostState((state: any) => {
    player.onHostState(state);
    modals.onHostState(state);
  });

  desktop.onEvent((msg: any) => {
    if (!msg?.type) return;
    if (msg.type.startsWith('DESKTOP_')) {
      player.onDesktopEvent(msg);
      modals.onDesktopEvent(msg);
      return;
    }
    forwardRawToWeb(msg);
  });
})();
