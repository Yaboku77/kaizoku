import path from 'node:path';
import { BrowserWindow, ipcMain } from 'electron';
import { resolveStrmcxSource, strmcxDiscoveryScript } from '../../../src/components/strmcxPlayer';
import type { VideoSource } from '../../../src/api/scrapers/watch.scraper';
import { buildProxyUrl } from './localServer';

const STRMCX_TIMEOUT_MS = 10000;

export function resolveStrmcxEmbed(
  source: VideoSource,
  proxyOrigin: string,
  preloadPath: string
): Promise<VideoSource | null> {
  const targetUrl = String(source?.url || '');
  if (!/^https:\/\/strm\.cx\/stream\/(anilist|mal)\/\d+\/\d+\/(ssub|hsub|sub|dub)$/.test(targetUrl)) {
    return Promise.resolve(null);
  }

  return new Promise((resolve) => {
    let settled = false;
    let timer: NodeJS.Timeout | null = null;
    let win: BrowserWindow | null = null;

    const finish = (result: VideoSource | null) => {
      if (settled) return;
      settled = true;
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      ipcMain.removeListener('kaizoku:strmcx-msg', onMessage);
      try {
        if (win && !win.isDestroyed()) {
          win.destroy();
        }
      } catch {
        // Ignore teardown errors
      }
      win = null;
      resolve(result);
    };

    const onMessage = (event: Electron.IpcMainEvent, raw: string) => {
      if (!win || win.isDestroyed() || event.sender.id !== win.webContents.id) return;
      const pageUrl = event.sender.getURL();
      if (!pageUrl.startsWith('https://strm.cx/stream/')) return;
      try {
        const msg = JSON.parse(raw);
        if (msg?.type !== 'strmcx_source') return;
        const resolved = resolveStrmcxSource(source, msg.payload, (u, ref) =>
          buildProxyUrl(proxyOrigin, u, ref)
        );
        finish(resolved);
      } catch {
        // Ignore malformed discovery messages
      }
    };

    ipcMain.on('kaizoku:strmcx-msg', onMessage);

    try {
      win = new BrowserWindow({
        show: false,
        width: 1280,
        height: 720,
        webPreferences: {
          preload: path.resolve(preloadPath),
          contextIsolation: true,
          nodeIntegration: false,
          sandbox: false,
          partition: 'strmcx-discovery',
          backgroundThrottling: false,
        },
      });

      win.webContents.setAudioMuted(true);
      win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
      win.webContents.on('will-navigate', (details) => {
        if (!details.url.startsWith('https://strm.cx/')) {
          details.preventDefault();
        }
      });

      const injectDiscovery = () => {
        if (!win || win.isDestroyed()) return;
        void win.webContents.executeJavaScript(strmcxDiscoveryScript).catch(() => {});
      };

      win.webContents.on('dom-ready', injectDiscovery);
      win.webContents.on('did-finish-load', injectDiscovery);
      win.webContents.on('did-fail-load', (_ev, errorCode) => {
        if (errorCode !== -3) finish(null);
      });
      win.on('closed', () => finish(null));

      timer = setTimeout(() => finish(null), STRMCX_TIMEOUT_MS);

      void win
        .loadURL(targetUrl, {
          httpReferrer: 'https://strm.cx/',
          userAgent:
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        })
        .catch(() => finish(null));
    } catch {
      finish(null);
    }
  });
}
