### How to Build Everything from Terminal

Run from the project root (`c:\anime\kaizoku stream\app`):

#### 1. Rebuild the Web Frontend (`web/dist/`)
```powershell
npm.cmd --prefix web run build
```
*(Or call Vite directly via Node if PowerShell blocks `.ps1` shims: `node web/node_modules/vite/bin/vite.js build` inside `web/`.)*

#### 2. Build Desktop Runtime Bundle (`desktop/build/`)
```powershell
node desktop/build.mjs --rebuild-web
```
- Note: `--rebuild-web` forces a fresh rebuild of `web/` before bundling Electron (`main.cjs`, `preload.cjs`, `strmcxPreload.cjs`, `desktop-overlay.js`, and icons).
- Run locally for testing without packaging:
```powershell
node desktop/start.mjs
```

#### 3. Package Desktop Portable Archives + Installers (`desktop/release/`)
Package **both Windows and Linux** (portable `.zip`/`.tar.gz` + `Kaizoku-Setup-1.5.1.exe`, `kaizoku_1.5.1_amd64.deb`, `Kaizoku-1.5.1-linux-x64.run`):
```powershell
node desktop/package.mjs
```
Or build specific platform targets only:
- **Windows (64-bit x64)**:
  ```powershell
  node desktop/build.mjs --rebuild-web; node desktop/package.mjs win32
  ```
- **Windows (32-bit x86)**:
  ```powershell
  node desktop/build.mjs --rebuild-web; node desktop/package.mjs win32 --arch=ia32
  ```
  *(Outputs `desktop/release/Kaizoku-Setup-1.5.1-x86.exe` + `Kaizoku-win32-ia32-v1.5.1.zip` using Electron `v43.0.0` `win32-ia32` + a native 32-bit `/platform:x86` setup executable.)*
- **Windows (Both 64-bit x64 + 32-bit x86)**:
  ```powershell
  node desktop/build.mjs --rebuild-web; node desktop/package.mjs win32 --arch=x64,ia32
  ```
- **Linux (x64 `.deb` + `.run` + `.tar.gz`)**:
  ```powershell
  node desktop/build.mjs --rebuild-web; node desktop/package.mjs linux
  ```
- **Regenerate installers only** from existing packaged folders in `desktop/release/`:
  ```powershell
  node desktop/installer.mjs              # all detected Win (x64/x86) + Linux installers
  node desktop/installer.mjs win32        # Windows x64/x86 installers detected in release/
  node desktop/installer.mjs win32 --arch=ia32   # Windows 32-bit (x86) .exe installer only
  node desktop/installer.mjs linux        # Linux .deb + .run installers only
  ```
- **Run tests & UI smoke verification after building**:
  ```powershell
  node --test desktop/tests/*.test.mjs
  node --test tests/*.test.mjs
  node desktop/start.mjs --smoke-test --verify-ui
  ```

#### 4. Mobile App (Expo / Android)
If you want an updated Android native build containing the WebView YouTube + live Community changes (remember `kaizokuWebHost.tsx` embeds or loads the web bundle if bundled into assets — rebuild `web/` first if embedded, then run from repo root):
```powershell
npm.cmd run android
# or EAS cloud APK/AAB build:
npm.cmd run build:android
```

Just let me know when you're ready for me to run the builds!