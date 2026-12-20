import { contextBridge, ipcRenderer } from 'electron';

type Unsubscribe = () => void;

function subscribe(channel: string, handler: (payload: any) => void): Unsubscribe {
  const listener = (_event: Electron.IpcRendererEvent, payload: any) => {
    try {
      handler(payload);
    } catch {
      // Keep IPC channel healthy across listener faults
    }
  };
  ipcRenderer.on(channel, listener);
  return () => {
    ipcRenderer.removeListener(channel, listener);
  };
}

contextBridge.exposeInMainWorld('ReactNativeWebView', {
  postMessage(raw: string) {
    ipcRenderer.send('kaizoku:web-message', String(raw || ''));
  },
});

contextBridge.exposeInMainWorld('__kaizokuDesktop', {
  platform: process.platform,
  arch: process.arch,
  onEvent(handler: (msg: { type: string; reqId?: string; ok?: boolean; data?: any; error?: string; payload?: any }) => void) {
    return subscribe('kaizoku:native-event', handler);
  },
  onHostState(handler: (state: any) => void) {
    return subscribe('kaizoku:host-state', handler);
  },
  resolveStream(opts: {
    anilistId?: number | null;
    malId?: number | null;
    ep?: number;
    type?: 'sub' | 'dub';
    bypassCache?: boolean;
    preferredProvider?: string;
  }) {
    return ipcRenderer.invoke('kaizoku:resolve-stream', opts);
  },
  resolveStrmcx(source: any) {
    return ipcRenderer.invoke('kaizoku:resolve-strmcx', source);
  },
  prefetchEpisode(opts: {
    anilistId?: number | null;
    malId?: number | null;
    ep: number;
    type?: 'sub' | 'dub';
    preferredProvider?: string;
  }) {
    ipcRenderer.send('kaizoku:prefetch-episode', opts);
  },
  fetchSkipTimings(malId?: number | null, ep = 1) {
    return ipcRenderer.invoke('kaizoku:fetch-skip', { malId, ep });
  },
  savePlaybackProgress(opts: any) {
    return ipcRenderer.invoke('kaizoku:save-progress', opts);
  },
  updateSettings(patch: Record<string, any>) {
    return ipcRenderer.invoke('kaizoku:update-settings', patch);
  },
  updateProfile(opts: {
    displayName?: string;
    photoBase64?: string | null;
    removePhoto?: boolean;
  }) {
    return ipcRenderer.invoke('kaizoku:update-profile', opts);
  },
  pickAvatarFile() {
    return ipcRenderer.invoke('kaizoku:pick-avatar-file');
  },
  signOutAll() {
    return ipcRenderer.invoke('kaizoku:sign-out-all');
  },
  dismissNotice(kind: 'notification' | 'update', idOrTag: string) {
    return ipcRenderer.invoke('kaizoku:dismiss-notice', { kind, idOrTag });
  },
  openExternal(url: string) {
    return ipcRenderer.invoke('kaizoku:open-external', url);
  },
  setFullscreen(flag: boolean) {
    return ipcRenderer.invoke('kaizoku:set-fullscreen', Boolean(flag));
  },
  isFullscreen() {
    return ipcRenderer.invoke('kaizoku:is-fullscreen');
  },
});
