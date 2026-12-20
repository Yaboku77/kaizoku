import fs from 'node:fs';
import path from 'node:path';
import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  nativeImage,
  nativeTheme,
  session,
  shell,
} from 'electron';
import AsyncStorage, { flushStorage, setStorageFilePath } from '../shims/async-storage';
import { startLocalServer, type LocalServerHandle } from './localServer';

const WINDOW_STATE_KEY = '@kaizoku_desktop_window_state_v1';
const DEFAULT_BOUNDS = { width: 1360, height: 840, maximized: false };

const isSmokeTest = process.argv.includes('--smoke-test');
const isVerifyUi = process.argv.includes('--verify-ui');

// Ensure userData directory & single-instance lock work consistently across Windows & Linux
app.setName('Kaizoku');
if (process.platform === 'win32') {
  app.setAppUserModelId('com.kaizoku.desktop');
}

if (isSmokeTest) {
  app.setPath('userData', path.join(app.getPath('temp'), `kaizoku-smoke-userdata-${process.pid}`));
}

const gotSingleInstanceLock = isSmokeTest ? true : app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
}

// Configure disk storage inside Electron's userData folder BEFORE importing Firebase/TAC modules
if (!process.env.KAIZOKU_STORAGE_FILE) {
  setStorageFilePath(
    path.join(
      isSmokeTest ? app.getPath('temp') : app.getPath('userData'),
      isSmokeTest ? `kaizoku-smoke-${process.pid}.json` : 'kaizoku-storage.json'
    )
  );
}

let mainWindow: BrowserWindow | null = null;
let localServer: LocalServerHandle | null = null;

function resolveDesktopAsset(rel: string): string {
  return path.join(__dirname, rel);
}

function loadAppIcon(): Electron.NativeImage | undefined {
  const candidates =
    process.platform === 'win32'
      ? [resolveDesktopAsset('assets/icon.ico'), resolveDesktopAsset('assets/icon.png')]
      : [resolveDesktopAsset('assets/icon.png')];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      const img = nativeImage.createFromPath(candidate);
      if (!img.isEmpty()) return img;
    }
  }
  return undefined;
}

async function readWindowState(): Promise<{
  x?: number;
  y?: number;
  width: number;
  height: number;
  maximized: boolean;
}> {
  try {
    const raw = await AsyncStorage.getItem(WINDOW_STATE_KEY);
    if (!raw) return { ...DEFAULT_BOUNDS };
    const parsed = JSON.parse(raw);
    const width = Number(parsed?.width);
    const height = Number(parsed?.height);
    return {
      ...(typeof parsed?.x === 'number' ? { x: parsed.x } : {}),
      ...(typeof parsed?.y === 'number' ? { y: parsed.y } : {}),
      width: Number.isFinite(width) && width >= 420 ? width : DEFAULT_BOUNDS.width,
      height: Number.isFinite(height) && height >= 540 ? height : DEFAULT_BOUNDS.height,
      maximized: Boolean(parsed?.maximized),
    };
  } catch {
    return { ...DEFAULT_BOUNDS };
  }
}

function isAllowedExternalUrl(rawUrl: string): boolean {
  try {
    const u = new URL(rawUrl);
    return u.protocol === 'https:' || u.protocol === 'http:';
  } catch {
    return false;
  }
}

function installAppMenu(): void {
  const template: Electron.MenuItemConstructorOptions[] = [
    {
      label: 'Kaizoku',
      submenu: [
        {
          label: 'Reload',
          accelerator: 'CmdOrCtrl+R',
          click: () => mainWindow?.webContents.reload(),
        },
        {
          label: 'Toggle Fullscreen',
          accelerator: 'F11',
          click: () => {
            if (!mainWindow || mainWindow.isDestroyed()) return;
            mainWindow.setFullScreen(!mainWindow.isFullScreen());
          },
        },
        { type: 'separator' },
        { role: 'quit' },
      ],
    },
    {
      label: 'Edit',
      submenu: [
        { role: 'undo' },
        { role: 'redo' },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        { role: 'selectAll' },
      ],
    },
    {
      label: 'View',
      submenu: [
        {
          label: 'Back',
          accelerator: 'Alt+Left',
          click: () => {
            if (mainWindow?.webContents.canGoBack()) {
              mainWindow.webContents.goBack();
            }
          },
        },
        {
          label: 'Forward',
          accelerator: 'Alt+Right',
          click: () => {
            if (mainWindow?.webContents.canGoForward()) {
              mainWindow.webContents.goForward();
            }
          },
        },
        { type: 'separator' },
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { type: 'separator' },
        {
          label: 'Toggle Developer Tools',
          accelerator: 'CmdOrCtrl+Shift+I',
          click: () => mainWindow?.webContents.toggleDevTools(),
        },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function getHeaderValueCaseInsensitive(
  headers: Record<string, string | string[]>,
  key: string
): string | undefined {
  const lower = key.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === lower) {
      return Array.isArray(v) ? v[0] : v;
    }
  }
  return undefined;
}

function deleteHeaderCaseInsensitive(
  headers: Record<string, string | string[]>,
  key: string
): void {
  const lower = key.toLowerCase();
  for (const k of Object.keys(headers)) {
    if (k.toLowerCase() === lower) {
      delete headers[k];
    }
  }
}

function configureSessionHeaders(localOrigin: string): void {
  const ytEmbedOrigin = 'https://kaizoku.stream';
  const ytEmbedReferer = `${ytEmbedOrigin}/`;
  const isLocalOriginVal = (val?: string) =>
    !val ||
    val === 'null' ||
    val.startsWith(localOrigin) ||
    val.startsWith('http://127.0.0.1') ||
    val.startsWith('http://localhost') ||
    val.startsWith('file://');

  // Ensure YouTube trailers embedded inside localhost/Electron include valid external embedder headers
  session.defaultSession.webRequest.onBeforeSendHeaders(
    {
      urls: [
        'https://*.youtube.com/*',
        'https://youtube.com/*',
        'https://*.youtube-nocookie.com/*',
        'https://*.googlevideo.com/*',
        'https://youtubei.googleapis.com/*',
        'https://*.ytimg.com/*',
        'https://*.doubleclick.net/*',
      ],
    },
    (details, callback) => {
      const headers: Record<string, string | string[]> = { ...details.requestHeaders };
      const currentUa = getHeaderValueCaseInsensitive(headers, 'User-Agent');
      if (currentUa && /Electron\//i.test(currentUa)) {
        deleteHeaderCaseInsensitive(headers, 'User-Agent');
        headers['User-Agent'] = currentUa.replace(/\s*Electron\/[^\s]+/gi, '');
      }

      const ref = getHeaderValueCaseInsensitive(headers, 'Referer');
      if (isLocalOriginVal(ref) || /^https?:\/\/(www\.)?youtube(-nocookie)?\.com\//i.test(ref || '')) {
        deleteHeaderCaseInsensitive(headers, 'Referer');
        headers.Referer = ytEmbedReferer;
      }

      const origin = getHeaderValueCaseInsensitive(headers, 'Origin');
      if (origin !== undefined && isLocalOriginVal(origin)) {
        deleteHeaderCaseInsensitive(headers, 'Origin');
        headers.Origin = ytEmbedOrigin;
      }

      callback({ requestHeaders: headers });
    }
  );
}

async function bootstrap(): Promise<void> {
  nativeTheme.themeSource = 'dark';
  installAppMenu();

  const webRoot = resolveDesktopAsset('web');
  localServer = await startLocalServer({
    webRoot,
    preferredPort: 43829,
  });

  configureSessionHeaders(localServer.origin);

  const { createDesktopBridgeHost } = await import('./bridgeHost');
  const pkgPath = resolveDesktopAsset('package.json');
  let appVersion = app.getVersion() || '1.5.1';
  try {
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
    if (pkg?.version) appVersion = String(pkg.version);
  } catch {
    // Fallback to Electron app version
  }

  const host = createDesktopBridgeHost({
    getMainWindow: () => mainWindow,
    getLocalOrigin: () => localServer?.origin || '',
    getStrmcxPreloadPath: () => resolveDesktopAsset('strmcxPreload.cjs'),
    appVersion,
  });

  ipcMain.on('kaizoku:web-message', (_event, raw: string) => {
    void host.handleWebMessage(raw);
  });

  ipcMain.handle('kaizoku:resolve-stream', (_event, opts) =>
    host.resolveStream(opts || {})
  );
  ipcMain.handle('kaizoku:resolve-strmcx', (_event, source) =>
    host.resolveStrmcx(source)
  );
  ipcMain.on('kaizoku:prefetch-episode', (_event, opts) => {
    if (opts) host.prefetchEpisode(opts);
  });
  ipcMain.handle('kaizoku:fetch-skip', (_event, opts) =>
    host.getSkipTimings(opts?.malId, opts?.ep)
  );
  ipcMain.handle('kaizoku:save-progress', (_event, opts) =>
    host.savePlaybackProgress(opts)
  );
  ipcMain.handle('kaizoku:update-settings', (_event, patch) =>
    host.updateSettingsFromHost(patch || {})
  );
  ipcMain.handle('kaizoku:update-profile', (_event, opts) =>
    host.updateUserProfile(opts || {})
  );
  ipcMain.handle('kaizoku:pick-avatar-file', async () => {
    if (!mainWindow || mainWindow.isDestroyed()) return null;
    const res = await dialog.showOpenDialog(mainWindow, {
      title: 'Select Profile Photo',
      properties: ['openFile'],
      filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp'] }],
    });
    if (res.canceled || !res.filePaths[0]) return null;
    return host.pickAvatarFile(res.filePaths[0]);
  });
  ipcMain.handle('kaizoku:sign-out-all', () => host.signOutAll());
  ipcMain.handle('kaizoku:dismiss-notice', (_event, opts) =>
    host.dismissNotice(opts?.kind, opts?.idOrTag)
  );
  ipcMain.handle('kaizoku:open-external', async (_event, url: string) => {
    if (isAllowedExternalUrl(url)) {
      await shell.openExternal(url);
      return true;
    }
    return false;
  });
  ipcMain.handle('kaizoku:set-fullscreen', (_event, flag: boolean) => {
    if (!mainWindow || mainWindow.isDestroyed()) return false;
    mainWindow.setFullScreen(Boolean(flag));
    return mainWindow.isFullScreen();
  });
  ipcMain.handle('kaizoku:is-fullscreen', () => {
    return Boolean(mainWindow && !mainWindow.isDestroyed() && mainWindow.isFullScreen());
  });

  const savedBounds = await readWindowState();
  const win = new BrowserWindow({
    width: savedBounds.width,
    height: savedBounds.height,
    ...(typeof savedBounds.x === 'number' && typeof savedBounds.y === 'number'
      ? { x: savedBounds.x, y: savedBounds.y }
      : {}),
    minWidth: 640,
    minHeight: 480,
    show: false,
    backgroundColor: '#080808',
    autoHideMenuBar: true,
    icon: loadAppIcon(),
    title: 'Kaizoku',
    webPreferences: {
      preload: resolveDesktopAsset('preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      webSecurity: true,
    },
  });
  mainWindow = win;

  let persistTimer: NodeJS.Timeout | null = null;
  const scheduleBoundsSave = () => {
    if (persistTimer) clearTimeout(persistTimer);
    persistTimer = setTimeout(() => {
      if (win.isDestroyed()) return;
      const maximized = win.isMaximized();
      const bounds = maximized ? win.getNormalBounds() : win.getBounds();
      void AsyncStorage.setItem(
        WINDOW_STATE_KEY,
        JSON.stringify({
          x: bounds.x,
          y: bounds.y,
          width: bounds.width,
          height: bounds.height,
          maximized,
        })
      );
    }, 350);
  };

  win.on('resize', scheduleBoundsSave);
  win.on('move', scheduleBoundsSave);
  win.on('maximize', scheduleBoundsSave);
  win.on('unmaximize', scheduleBoundsSave);

  win.on('enter-full-screen', () => {
    host.emitToWeb('DESKTOP_FULLSCREEN_CHANGED', { fullscreen: true });
  });
  win.on('leave-full-screen', () => {
    host.emitToWeb('DESKTOP_FULLSCREEN_CHANGED', { fullscreen: false });
  });

  win.webContents.on('before-input-event', (event, input) => {
    if (input.type === 'keyDown' && input.key === 'F11') {
      event.preventDefault();
      win.setFullScreen(!win.isFullScreen());
    }
  });

  win.once('ready-to-show', () => {
    if (isSmokeTest) return;
    if (savedBounds.maximized) win.maximize();
    win.show();
  });

  if (isSmokeTest) {
    const smokeTimer = setTimeout(() => {
      console.error('[Kaizoku Desktop] Smoke test timed out');
      app.exit(1);
    }, isVerifyUi ? 25000 : 15000);
    win.webContents.once('did-finish-load', async () => {
      try {
        await new Promise((r) => setTimeout(r, 700));
        const probe = await win.webContents.executeJavaScript(`({
          desktopAttr: document.documentElement.getAttribute('data-desktop-app'),
          hasRnBridge: typeof window.ReactNativeWebView?.postMessage === 'function',
          hasDesktopApi: typeof window.__kaizokuDesktop?.resolveStream === 'function',
          hasPlayerRoot: Boolean(document.querySelector('.kz-player-root')),
          hasMiniBar: Boolean(document.querySelector('.kz-mini-bar')),
          hasMinimizeBtn: Boolean(document.querySelector('[data-act="minimize"]')),
          rootChildren: document.querySelector('#root')?.children.length || 0,
        })`);

        let uiVerify: Record<string, unknown> | null = null;
        if (isVerifyUi) {
          const btnRect = await win.webContents.executeJavaScript(`(() => {
            const btns = Array.from(document.querySelectorAll('button[aria-label="Login"], button[aria-label="Account profile"]'));
            const el = btns.find((b) => {
              const r = b.getBoundingClientRect();
              return r.width > 0 && r.height > 0;
            });
            if (!el) return null;
            const r = el.getBoundingClientRect();
            return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2), right: r.right, bottom: r.bottom };
          })()`);

          if (btnRect) {
            win.webContents.sendInputEvent({ type: 'mouseMove', x: btnRect.x, y: btnRect.y });
            win.webContents.sendInputEvent({ type: 'mouseDown', x: btnRect.x, y: btnRect.y, button: 'left', clickCount: 1 });
            win.webContents.sendInputEvent({ type: 'mouseUp', x: btnRect.x, y: btnRect.y, button: 'left', clickCount: 1 });
            await new Promise((r) => setTimeout(r, 250));
          }

          const popoverCheck = await win.webContents.executeJavaScript(`(() => {
            const pop = document.querySelector('.kz-account-popover');
            if (!pop) return { opened: false };
            const r = pop.getBoundingClientRect();
            return {
              opened: getComputedStyle(pop).display !== 'none' && r.width > 0,
              left: Math.round(r.left),
              right: Math.round(r.right),
              top: Math.round(r.top),
            };
          })()`);

          await win.webContents.executeJavaScript(`(() => {
            const bd = document.querySelector('.kz-account-backdrop');
            if (bd) bd.click();
            if (typeof window.__kaizokuReceiveNative === 'function') {
              window.__kaizokuReceiveNative({ type: 'HEADER_OPEN_SETTINGS', payload: 'watching' });
            }
          })()`);
          await new Promise((r) => setTimeout(r, 250));

          const settingsCheck = await win.webContents.executeJavaScript(`(() => {
            const txt = document.body.innerText || '';
            const closeBtn = document.querySelector('[aria-label="Close settings"], [role="dialog"] button');
            if (closeBtn) closeBtn.click();
            return {
              hasPinMobileToggle: txt.includes('Pin player on mobile'),
              hasDockedMiniToggle: txt.includes('Docked Miniplayer'),
            };
          })()`);
          await new Promise((r) => setTimeout(r, 150));
          win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' });
          win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' });
          await new Promise((r) => setTimeout(r, 150));

          await win.webContents.executeJavaScript(`(() => {
            window.location.hash = '#/watch/21/one-piece?ep=1';
            if (!document.querySelector('.player-wrap')) {
              const w = document.createElement('div');
              w.className = 'player-wrap kz-smoke-wrap';
              w.style.cssText = 'position:fixed;left:40px;top:80px;width:720px;height:405px;z-index:1;';
              document.body.appendChild(w);
            }
          })()`);
          await new Promise((r) => setTimeout(r, 350));

          host.emitToWeb('DESKTOP_ROUTE_SYNC', { isWatch: true });
          host.emitToWeb('DESKTOP_PLAYER_OPEN', {
            anime: { id: 21, idMal: 21, title: { english: 'One Piece', romaji: 'ONE PIECE' } },
            episode: 1,
            totalEpisodes: 12,
            audio: 'sub',
          });
          await new Promise((r) => setTimeout(r, 300));

          const playerGeom = await win.webContents.executeJavaScript(`(() => {
            const root = document.querySelector('.kz-player-root');
            const gear = document.querySelector('[data-act="settings"]');
            if (!root) return { visible: false };
            root.classList.remove('controls-hidden');
            const r = root.getBoundingClientRect();
            const gr = gear ? gear.getBoundingClientRect() : null;
            const centerHit = document.elementFromPoint(Math.round(r.left + r.width / 2), Math.round(r.top + r.height / 2));
            const gearHit = gr && gr.width > 0 ? document.elementFromPoint(Math.round(gr.left + gr.width / 2), Math.round(gr.top + gr.height / 2)) : null;
            return {
              visible: !root.classList.contains('hidden') && r.width > 100,
              centerHitTag: centerHit ? centerHit.tagName : '',
              centerHitClass: centerHit ? centerHit.className : '',
              gearHitAct: gearHit?.closest('[data-act]')?.getAttribute('data-act') || '',
              gearPoint: gr && gr.width > 0 ? { x: Math.round(gr.left + gr.width / 2), y: Math.round(gr.top + gr.height / 2) } : null,
            };
          })()`);

          let gearClickedOpened = false;
          if (playerGeom?.gearPoint) {
            win.webContents.sendInputEvent({ type: 'mouseMove', x: playerGeom.gearPoint.x, y: playerGeom.gearPoint.y });
            win.webContents.sendInputEvent({ type: 'mouseDown', x: playerGeom.gearPoint.x, y: playerGeom.gearPoint.y, button: 'left', clickCount: 1 });
            win.webContents.sendInputEvent({ type: 'mouseUp', x: playerGeom.gearPoint.x, y: playerGeom.gearPoint.y, button: 'left', clickCount: 1 });
            await new Promise((r) => setTimeout(r, 150));
            gearClickedOpened = await win.webContents.executeJavaScript(`(() => {
              const pop = document.querySelector('.kz-settings-popover');
              return Boolean(pop && getComputedStyle(pop).display !== 'none');
            })()`);
          }

          uiVerify = {
            btnRight: btnRect ? Math.round(btnRect.right) : null,
            popoverCheck,
            settingsCheck,
            playerGeom,
            gearClickedOpened,
          };
        }

        clearTimeout(smokeTimer);
        console.log('SMOKE_OK', JSON.stringify({ probe, uiVerify }));
        const baseValid =
          probe.desktopAttr === 'true' &&
          probe.hasRnBridge &&
          probe.hasDesktopApi &&
          probe.hasPlayerRoot &&
          !probe.hasMiniBar &&
          !probe.hasMinimizeBtn &&
          probe.rootChildren > 0;
        const uiValid = !isVerifyUi || Boolean(
          uiVerify &&
          (uiVerify.popoverCheck as any)?.opened &&
          Math.abs(((uiVerify.popoverCheck as any)?.right ?? 0) - ((uiVerify.btnRight as number) ?? -9999)) <= 6 &&
          !(uiVerify.settingsCheck as any)?.hasPinMobileToggle &&
          !(uiVerify.settingsCheck as any)?.hasDockedMiniToggle &&
          (uiVerify.playerGeom as any)?.gearHitAct === 'settings' &&
          (uiVerify.gearClickedOpened as boolean)
        );
        await localServer?.close();
        app.exit(baseValid && uiValid ? 0 : 1);
      } catch (err) {
        clearTimeout(smokeTimer);
        console.error('[Kaizoku Desktop] Smoke check error:', err);
        app.exit(1);
      }
    });
  }

  win.webContents.setWindowOpenHandler(({ url }) => {
    if (isAllowedExternalUrl(url)) {
      void shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  win.webContents.on('will-navigate', (details) => {
    if (!details.isMainFrame) return;
    if (localServer && details.url.startsWith(localServer.origin)) return;
    details.preventDefault();
    if (isAllowedExternalUrl(details.url)) {
      void shell.openExternal(details.url);
    }
  });

  win.on('closed', () => {
    if (persistTimer) clearTimeout(persistTimer);
    mainWindow = null;
  });

  await win.loadURL(`${localServer.origin}/index.html`);
}

if (gotSingleInstanceLock) {
  app.on('second-instance', () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  });

  app.whenReady().then(() => {
    void bootstrap().catch((err) => {
      console.error('[Kaizoku Desktop] Startup failed:', err);
      app.quit();
    });
  });

  app.on('window-all-closed', () => {
    app.quit();
  });

  app.on('before-quit', () => {
    void flushStorage();
    void localServer?.close();
  });
}
