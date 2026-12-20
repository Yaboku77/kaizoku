import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';
import pngToIco from 'png-to-ico';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const WEB_DIR = path.join(ROOT_DIR, 'web');
const WEB_DIST_DIR = path.join(WEB_DIR, 'dist');
const BUILD_DIR = path.join(__dirname, 'build');
const BUILD_WEB_DIR = path.join(BUILD_DIR, 'web');
const BUILD_ASSETS_DIR = path.join(BUILD_DIR, 'assets');
const SHIMS_DIR = path.join(__dirname, 'src', 'shims');

function parseDotEnv(filePath) {
  const out = {};
  if (!fs.existsSync(filePath)) return out;
  const raw = fs.readFileSync(filePath, 'utf8');
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    let val = trimmed.slice(eq + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    if (key) out[key] = val;
  }
  return out;
}

function newestMtimeMs(targetPath) {
  if (!fs.existsSync(targetPath)) return 0;
  const stat = fs.statSync(targetPath);
  if (!stat.isDirectory()) return stat.mtimeMs;
  let max = stat.mtimeMs;
  for (const entry of fs.readdirSync(targetPath, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'dist') continue;
    const childMax = newestMtimeMs(path.join(targetPath, entry.name));
    if (childMax > max) max = childMax;
  }
  return max;
}

function ensureWebDistBuilt() {
  if (process.argv.includes('--skip-web')) return;
  const distIndex = path.join(WEB_DIST_DIR, 'index.html');
  const distTime = fs.existsSync(distIndex) ? fs.statSync(distIndex).mtimeMs : 0;
  const srcTime = Math.max(
    newestMtimeMs(path.join(WEB_DIR, 'src')),
    newestMtimeMs(path.join(WEB_DIR, 'index.html')),
    newestMtimeMs(path.join(WEB_DIR, '.env'))
  );

  if (distTime > 0 && srcTime <= distTime && !process.argv.includes('--rebuild-web')) {
    return;
  }

  const viteBin = path.join(WEB_DIR, 'node_modules', 'vite', 'bin', 'vite.js');
  if (!fs.existsSync(viteBin)) {
    if (fs.existsSync(distIndex)) {
      console.log('[desktop:build] Vite binary not found; reusing existing web/dist.');
      return;
    }
    throw new Error(`Missing web/dist and Vite binary (${viteBin})`);
  }

  console.log('[desktop:build] Building web frontend bundle...');
  execFileSync(process.execPath, [viteBin, 'build'], {
    cwd: WEB_DIR,
    stdio: 'inherit',
  });
}

function injectOverlayScriptIntoHtml(htmlPath) {
  let html = fs.readFileSync(htmlPath, 'utf8');
  if (html.includes('./desktop-overlay.js')) return;
  const tag = '<script defer src="./desktop-overlay.js"></script>';
  if (html.includes('<script defer src="./assets/app.js">')) {
    html = html.replace(
      '<script defer src="./assets/app.js">',
      `${tag}\n  <script defer src="./assets/app.js">`
    );
  } else if (html.includes('</head>')) {
    html = html.replace('</head>', `  ${tag}\n</head>`);
  } else {
    html += `\n${tag}\n`;
  }
  fs.writeFileSync(htmlPath, html, 'utf8');
}

function createShimAliasPlugin() {
  const rnShim = path.join(SHIMS_DIR, 'react-native.ts');
  const storageShim = path.join(SHIMS_DIR, 'async-storage.ts');
  const fbAuthShim = path.join(SHIMS_DIR, 'firebase-auth.ts');

  return {
    name: 'kaizoku-desktop-shims',
    setup(build) {
      build.onResolve({ filter: /^react-native$/ }, () => ({ path: rnShim }));
      build.onResolve({ filter: /^@react-native-async-storage\/async-storage$/ }, () => ({
        path: storageShim,
      }));
      build.onResolve({ filter: /^firebase\/auth$/ }, (args) => {
        if (path.resolve(args.importer || '').startsWith(SHIMS_DIR)) {
          return undefined;
        }
        return { path: fbAuthShim };
      });
    },
  };
}

async function build() {
  ensureWebDistBuilt();

  await fs.promises.rm(BUILD_DIR, { recursive: true, force: true });
  await fs.promises.mkdir(BUILD_WEB_DIR, { recursive: true });
  await fs.promises.mkdir(BUILD_ASSETS_DIR, { recursive: true });

  await fs.promises.cp(WEB_DIST_DIR, BUILD_WEB_DIR, { recursive: true });

  const rootEnv = parseDotEnv(path.join(ROOT_DIR, '.env'));
  const webEnv = parseDotEnv(path.join(WEB_DIR, '.env'));
  const mergedEnv = { ...rootEnv, ...webEnv };

  const envDefine = {};
  for (const [key, val] of Object.entries(mergedEnv)) {
    if (key.startsWith('EXPO_PUBLIC_') && !process.env[key]) {
      envDefine[`process.env.${key}`] = JSON.stringify(val);
    }
  }
  for (const [key, val] of Object.entries(process.env)) {
    if (key.startsWith('EXPO_PUBLIC_') && val !== undefined) {
      envDefine[`process.env.${key}`] = JSON.stringify(val);
    }
  }

  const nodePaths = [
    path.join(__dirname, 'node_modules'),
    path.join(ROOT_DIR, 'node_modules'),
  ];

  console.log('[desktop:build] Bundling Electron main & preload scripts...');
  await Promise.all([
    esbuild.build({
      entryPoints: [path.join(__dirname, 'src', 'main', 'index.ts')],
      outfile: path.join(BUILD_DIR, 'main.cjs'),
      bundle: true,
      platform: 'node',
      format: 'cjs',
      target: 'node22',
      external: ['electron'],
      nodePaths,
      define: envDefine,
      plugins: [createShimAliasPlugin()],
      sourcemap: false,
      logLevel: 'warning',
    }),
    esbuild.build({
      entryPoints: [path.join(__dirname, 'src', 'preload', 'index.ts')],
      outfile: path.join(BUILD_DIR, 'preload.cjs'),
      bundle: true,
      platform: 'node',
      format: 'cjs',
      target: 'node22',
      external: ['electron'],
      nodePaths,
      sourcemap: false,
      logLevel: 'warning',
    }),
    esbuild.build({
      entryPoints: [path.join(__dirname, 'src', 'preload', 'strmcxPreload.ts')],
      outfile: path.join(BUILD_DIR, 'strmcxPreload.cjs'),
      bundle: true,
      platform: 'node',
      format: 'cjs',
      target: 'node22',
      external: ['electron'],
      nodePaths,
      sourcemap: false,
      logLevel: 'warning',
    }),
    esbuild.build({
      entryPoints: [path.join(__dirname, 'src', 'renderer', 'desktopOverlay.ts')],
      outfile: path.join(BUILD_WEB_DIR, 'desktop-overlay.js'),
      bundle: true,
      platform: 'browser',
      format: 'iife',
      target: 'chrome130',
      minify: true,
      nodePaths,
      sourcemap: false,
      logLevel: 'warning',
    }),
  ]);

  injectOverlayScriptIntoHtml(path.join(BUILD_WEB_DIR, 'index.html'));

  const pngSrc = path.join(ROOT_DIR, 'kaizoku.png');
  const pngOut = path.join(BUILD_ASSETS_DIR, 'icon.png');
  const icoOut = path.join(BUILD_ASSETS_DIR, 'icon.ico');
  if (fs.existsSync(pngSrc)) {
    await fs.promises.copyFile(pngSrc, pngOut);
    const icoBuf = await pngToIco(pngSrc);
    await fs.promises.writeFile(icoOut, icoBuf);
  }

  const desktopPkg = JSON.parse(
    fs.readFileSync(path.join(__dirname, 'package.json'), 'utf8')
  );
  const runtimePkg = {
    name: desktopPkg.name || 'kaizoku-desktop',
    productName: desktopPkg.productName || 'Kaizoku',
    version: desktopPkg.version || '1.5.1',
    description: 'Kaizoku Desktop Anime Streaming App',
    main: 'main.cjs',
    private: true,
  };
  await fs.promises.writeFile(
    path.join(BUILD_DIR, 'package.json'),
    JSON.stringify(runtimePkg, null, 2) + '\n',
    'utf8'
  );

  console.log('[desktop:build] Built desktop bundle at', BUILD_DIR);
}

build().catch((err) => {
  console.error('[desktop:build] Failed:', err);
  process.exit(1);
});
