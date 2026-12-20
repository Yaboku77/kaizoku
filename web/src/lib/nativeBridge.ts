type NativeListener = (data: any) => void;

const pendingRequests = new Map<
  string,
  {
    resolve: (value: any) => void;
    reject: (reason?: any) => void;
    timer: number;
  }
>();

const listeners = new Map<string, Set<NativeListener>>();
let reqSeq = 0;

export function isDesktopApp(): boolean {
  return (
    typeof window !== 'undefined' &&
    (Boolean((window as unknown as { __kaizokuDesktop?: unknown }).__kaizokuDesktop) ||
      (typeof document !== 'undefined' &&
        document.documentElement.hasAttribute('data-desktop-app')))
  );
}

export function isNativeWebView(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof (window as unknown as { ReactNativeWebView?: { postMessage: (s: string) => void } })
      .ReactNativeWebView?.postMessage === 'function'
  );
}

export function postNative(type: string, payload?: unknown): void {
  if (!isNativeWebView()) return;
  try {
    (
      window as unknown as {
        ReactNativeWebView: { postMessage: (s: string) => void };
      }
    ).ReactNativeWebView.postMessage(JSON.stringify({ type, payload }));
  } catch {
    // Ignore bridge serialization errors
  }
}

export function bridgeCall<T = any>(
  type: string,
  payload?: unknown,
  timeoutMs = 20000
): Promise<T> {
  if (!isNativeWebView()) {
    return Promise.reject(new Error(`Native bridge unavailable for ${type}`));
  }

  const reqId = `req_${++reqSeq}_${Date.now()}`;
  return new Promise<T>((resolve, reject) => {
    const timer = window.setTimeout(() => {
      pendingRequests.delete(reqId);
      reject(new Error(`Bridge timeout for ${type}`));
    }, timeoutMs);

    pendingRequests.set(reqId, { resolve, reject, timer });
    try {
      (
        window as unknown as {
          ReactNativeWebView: { postMessage: (s: string) => void };
        }
      ).ReactNativeWebView.postMessage(JSON.stringify({ type, reqId, payload }));
    } catch (err) {
      window.clearTimeout(timer);
      pendingRequests.delete(reqId);
      reject(err);
    }
  });
}

export function onNativeEvent<T = any>(
  eventName: string,
  handler: (data: T) => void
): () => void {
  let set = listeners.get(eventName);
  if (!set) {
    set = new Set();
    listeners.set(eventName, set);
  }
  set.add(handler);
  return () => {
    set?.delete(handler);
  };
}

export function applyNativeChromeVars(vars: {
  safeTop?: number;
  safeBottom?: number;
  miniplayerInset?: number;
}) {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  if (typeof vars.safeTop === 'number' && vars.safeTop > 0) {
    root.style.setProperty('--tv-safe-top', `${vars.safeTop}px`);
  }
  if (typeof vars.safeBottom === 'number') {
    root.style.setProperty('--tv-safe-bottom', `${Math.max(0, vars.safeBottom)}px`);
  }
  if (typeof vars.miniplayerInset === 'number') {
    root.style.setProperty('--tv-miniplayer-inset', `${Math.max(0, vars.miniplayerInset)}px`);
  }
}

// Install global handler invoked by React Native WebView.injectJavaScript
if (typeof window !== 'undefined') {
  if (isNativeWebView() && !isDesktopApp() && typeof document !== 'undefined') {
    document.documentElement.setAttribute('data-native-webview', 'true');
    const isEditableTarget = (target: EventTarget | null) => {
      const el = target as HTMLElement | null;
      if (!el || typeof el.tagName !== 'string') return false;
      const tag = el.tagName;
      return tag === 'INPUT' || tag === 'TEXTAREA' || el.isContentEditable;
    };
    const blockNativeMenu = (e: Event) => {
      if (!isEditableTarget(e.target)) {
        e.preventDefault();
      }
    };
    window.addEventListener('contextmenu', blockNativeMenu, { capture: true });
    window.addEventListener('dragstart', blockNativeMenu, { capture: true });
    window.addEventListener('selectstart', blockNativeMenu, { capture: true });
  }

  (window as any).__kaizokuReceiveNative = (rawMsg: string | Record<string, any>) => {
    try {
      const msg = typeof rawMsg === 'string' ? JSON.parse(rawMsg) : rawMsg;
      if (!msg || !msg.type) return;

      if (msg.type === 'RPC_RESULT' && msg.reqId) {
        const pending = pendingRequests.get(msg.reqId);
        if (pending) {
          window.clearTimeout(pending.timer);
          pendingRequests.delete(msg.reqId);
          if (msg.ok) pending.resolve(msg.data);
          else pending.reject(new Error(msg.error || 'Native bridge error'));
        }
        return;
      }

      if (msg.type === 'SAFE_AREA' && msg.payload) {
        applyNativeChromeVars(msg.payload);
      }

      const subs = listeners.get(msg.type);
      if (subs) {
        subs.forEach((fn) => {
          try {
            fn(msg.payload);
          } catch {
            // Keep delivering to remaining listeners
          }
        });
      }
    } catch {
      // Ignore malformed native payload
    }
  };
}
