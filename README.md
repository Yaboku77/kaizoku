<h1 align="center"><b>Kaizoku App</b></h1>

<p align="center">
  <img src="./kaizoku.png" width="200" alt="Kaizoku Logo" />
</p>

<p align="center">
  <a href="https://github.com/Yaboku77/kaizoku/releases/latest">
    <img src="https://img.shields.io/github/downloads/Yaboku77/kaizoku/total?style=for-the-badge&color=22c55e&logo=github&label=Downloads" alt="Downloads" />
  </a>
</p>

Kaizoku (`v1.5.1`) is a cross-platform anime streaming application for **Android**, **Windows (64-bit `x64` & 32-bit `x86`)**, **Linux (`x64`)**, and **Web**. It combines AniList & TMDB metadata, adaptive multi-server HLS streaming, synced watchlists & watch history, and live AniList community discussions inside a Liquid Glass UI.

---

## Supported Devices & Platforms

| Platform | Architecture | Packages / Formats | Notes |
| --- | --- | --- | --- |
| **Android** | Universal / ARM | `.apk` / `.aab` | React Native + Expo app with PiP, gestures & native player |
| **Windows (64-bit)** | `win32-x64` | `Kaizoku-Setup-1.5.1.exe`, `.zip`, portable folder | Electron 45 runtime + native GUI Setup/Uninstall EXE |
| **Windows (32-bit)** | `win32-ia32` (`x86`) | `Kaizoku-Setup-1.5.1-x86.exe`, `.zip`, portable folder | Electron 43 (`win32-ia32`) runtime + 32-bit Setup/Uninstall EXE |
| **Linux** | `linux-x64` (`amd64`) | `kaizoku_1.5.1_amd64.deb`, `Kaizoku-1.5.1-linux-x64.run`, `.tar.gz` | Debian/Ubuntu `.deb`, universal distro `.run`, or portable archive |
| **Web** | Browser | Static bundle (`web/dist/`) | React + Vite web interface with AniList sync |

---

## Core Functionality

- **Home, Trending, Discover & Schedules**: Featured carousels, spotlight hero cards with embedded trailers (and automatic fallback posters when restricted), advanced catalog filters, and weekly airing schedules.
- **Desktop Native HLS Video Player** (`desktop/`):
  - Embedded `hls.js` playback over a hardened loopback HTTP proxy (`127.0.0.1`) with SSRF protection, Range streaming, and manifest URL rewriting.
  - Multi-server switching (`Kaizoku 1`, `Kaizoku 2`, `Kaizoku 3`, `Hard Sub`), `Sub`/`Dub` audio switching, quality selection, playback speeds (`0.25x`–`2x`), audio boost, interactive scrubber tooltip, and scroll-wheel volume control.
  - Subtitle track selection with live font size, opacity, and blur styling, plus automatic/manual Skip Intro & Outro markers.
  - Theater mode (`T`), fullscreen (`F` / `F11` / double-click), and keyboard shortcuts (`Space`/`K`, `J`/`L`/Arrows, `M`, `C`, `Shift+N`/`P`).
- **Live Community Discussions (`/community`)**:
  - Real-time anime discussions powered by the **AniList Forum GraphQL API** (`Latest`, `Hot`, `Top`, live category filtering, and search).
  - Read threads and nested replies, upvote posts & comments, publish new discussions, and post/delete replies with a connected AniList account.
- **Cloud & Account Sync**:
  - Bidirectional **AniList** OAuth/token sync (Watchlist statuses, episode progress, scores, favorites).
  - **Firebase** authentication & Firestore history/watchlist/settings sync, plus **The Anime Community** comments integration on watch pages.
- **Appearance & Ergonomics**:
  - Switchable **Black (AMOLED)**, **Dark**, **Light**, **System**, and **Full Glass** themes, **Top Bar / Side Rail** navigation (`Shift+M`), and desktop-tailored layout (no mobile tab bar or mobile-only toggles on desktop).

<h2 align="center">Mobile App Preview</h2>

<p align="center">
  <img src="./src/images/home-page.png" width="220" alt="Home Screen" />
  <img src="./src/images/details-page.png" width="220" alt="Details Screen" />
  <img src="./src/images/stream-page.png" width="220" alt="Watch Screen" />
</p>
<p align="center">
  <img src="./src/images/schedule-page.png" width="220" alt="Schedule Screen" />
</p>

---

## Project Structure

- `App.js` & `src/` — React Native / Expo mobile application (`src/screens`, `src/components`, `src/api`, `src/context`, `src/theme`)
- `web/` — React 19 + TypeScript + Tailwind CSS v4 + Vite UI shared by Web and Desktop (`web/src/pages`, `web/src/components`, `web/src/api`, `web/src/context`)
- `desktop/` — Electron desktop host, bridge RPC server, local proxy server, desktop player overlay, and Windows/Linux installer builders (`desktop/src`, `desktop/build.mjs`, `desktop/package.mjs`, `desktop/installer.mjs`, `desktop/tests`)
- `tests/` — Shared API and logic unit tests (`node --test`)
- `Build.md` — Detailed terminal build cheat sheet

---

## How to Build from Terminal

### 1. Install Dependencies

```powershell
# Root (Mobile & shared modules)
npm install

# Web frontend
npm --prefix web install

# Desktop host & packagers
npm --prefix desktop install
```

### 2. Web Frontend (`web/dist/`)

```powershell
npm --prefix web run dev     # local dev server
npm --prefix web run build   # production bundle -> web/dist/
```

### 3. Desktop App & Installers (`desktop/release/`)

First build the desktop bundle (auto-rebuilds `web/` if `--rebuild-web` is passed):

```powershell
node desktop/build.mjs --rebuild-web
node desktop/start.mjs       # launch desktop app locally
```

Then package bundles & native installers into `desktop/release/`:

```powershell
# Both Windows (x64) and Linux (x64):
node desktop/package.mjs

# Windows 64-bit (x64) only -> Kaizoku-Setup-1.5.1.exe + zip:
node desktop/package.mjs win32

# Windows 32-bit (x86 / ia32) only -> Kaizoku-Setup-1.5.1-x86.exe + zip:
node desktop/package.mjs win32 --arch=ia32

# Windows Both (x64 + 32-bit x86):
node desktop/package.mjs win32 --arch=x64,ia32

# Linux (x64) only -> .deb + .run + .tar.gz:
node desktop/package.mjs linux
```

> **Note:** Building `Kaizoku-Setup-*.exe` requires Windows `.NET Framework 4.x` (`csc.exe`, pre-installed on Windows). Creating `.deb` and `.run` Linux installers runs natively in Node.js on both Windows and Linux. See [Build.md](./Build.md) for all flags and standalone installer scripts.

### 4. Mobile App (Android / Expo)

```bash
npx expo start
# Local Android build:
npx expo run:android
# Cloud EAS APK/AAB build:
npm run build:android
```

---

## Verification & Tests

```powershell
node node_modules/typescript/bin/tsc -p tsconfig.json --noEmit
node web/node_modules/typescript/bin/tsc -p web/tsconfig.json --noEmit
node node_modules/typescript/bin/tsc -p desktop/tsconfig.json --noEmit
node --test tests/*.test.mjs
node --test desktop/tests/*.test.mjs
node desktop/start.mjs --smoke-test --verify-ui
```

---

## Notes

- Configure Firebase (`EXPO_PUBLIC_FIREBASE_*`), AniList/TMDB (`EXPO_PUBLIC_TMDB_API_KEY`, `VITE_TMDB_API_KEY`), and optional Turso (`EXPO_PUBLIC_TURSO_*`, `VITE_TURSO_*`) environment variables in `.env` and `web/.env`.
- Community write actions (publishing threads, replying, voting) use your connected AniList account; browsing live discussions works immediately without signing in.
