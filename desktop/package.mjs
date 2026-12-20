import crypto from 'node:crypto';
import dns from 'node:dns';
import fs from 'node:fs';
import https from 'node:https';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { packager } from '@electron/packager';
import archiver from 'archiver';
import { generateInstallers } from './installer.mjs';

dns.setDefaultResultOrder('ipv4first');

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const BUILD_DIR = path.join(__dirname, 'build');
const RELEASE_DIR = path.join(__dirname, 'release');
const ELECTRON_CACHE_DIR = path.join(__dirname, '.electron-cache');

const SUPPORTED_PLATFORMS = new Set(['win32', 'linux']);
const SUPPORTED_ARCHS = new Set(['x64', 'ia32', 'arm64']);
const LEGACY_WIN32_IA32_ELECTRON_VERSION = '43.0.0';

export function normalizeArchAlias(raw) {
  const clean = String(raw || '').trim().toLowerCase();
  if (clean === 'x86' || clean === '32' || clean === '32bit' || clean === 'ia32') {
    return 'ia32';
  }
  return clean;
}

function sha256File(filePath) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(filePath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolve(hash.digest('hex')));
    stream.on('error', reject);
  });
}

const httpsAgent = new https.Agent({
  keepAlive: true,
  maxSockets: 6,
  family: 4,
});

function httpsRequest(rawUrl, options = {}) {
  return new Promise((resolve, reject) => {
    const u = new URL(rawUrl);
    const req = https.request(
      {
        protocol: u.protocol,
        hostname: u.hostname,
        port: u.port || 443,
        path: `${u.pathname}${u.search}`,
        method: options.method || 'GET',
        agent: httpsAgent,
        family: 4,
        headers: {
          'User-Agent': 'kaizoku-desktop-packager/1.0',
          ...(options.headers || {}),
        },
        timeout: 30000,
      },
      resolve
    );
    req.on('timeout', () => req.destroy(new Error('Request timeout')));
    req.on('error', reject);
    req.end();
  });
}

async function resolveFinalAssetUrl(startUrl) {
  let current = startUrl;
  for (let hop = 0; hop < 6; hop += 1) {
    const res = await httpsRequest(current, { method: 'HEAD' });
    const status = res.statusCode || 0;
    res.resume();
    if ([301, 302, 303, 307, 308].includes(status) && res.headers.location) {
      current = new URL(res.headers.location, current).toString();
      continue;
    }
    if (status >= 200 && status < 300) {
      return {
        url: current,
        totalBytes: Number(res.headers['content-length'] || 0),
        acceptRanges: String(res.headers['accept-ranges'] || '').toLowerCase() === 'bytes',
      };
    }
    throw new Error(`HEAD ${current} failed with HTTP ${status}`);
  }
  throw new Error('Too many redirects resolving Electron download URL');
}

async function downloadRangeChunk(assetUrl, start, end, handle) {
  const res = await httpsRequest(assetUrl, {
    method: 'GET',
    headers: { Range: `bytes=${start}-${end}` },
  });
  const status = res.statusCode || 0;
  if (status !== 206 && status !== 200) {
    res.resume();
    throw new Error(`Chunk HTTP ${status} for bytes ${start}-${end}`);
  }

  let offset = start;
  let stallTimer = null;
  const armStall = () => {
    if (stallTimer) clearTimeout(stallTimer);
    stallTimer = setTimeout(() => res.destroy(new Error('Chunk stall timeout')), 25000);
  };

  try {
    armStall();
    for await (const chunk of res) {
      armStall();
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      let written = 0;
      while (written < buf.length) {
        const { bytesWritten } = await handle.write(buf, written, buf.length - written, offset);
        written += bytesWritten;
        offset += bytesWritten;
      }
    }
    if (offset - 1 < end && status === 206) {
      throw new Error(`Truncated chunk ${start}-${end} (got to ${offset - 1})`);
    }
  } finally {
    if (stallTimer) clearTimeout(stallTimer);
  }
}

async function downloadParallel(startUrl, destPath, label) {
  let meta = await resolveFinalAssetUrl(startUrl);
  if (!meta.acceptRanges || !meta.totalBytes) {
    throw new Error('Upstream does not support byte ranges');
  }

  const chunkSize = 4 * 1024 * 1024;
  const ranges = [];
  for (let start = 0; start < meta.totalBytes; start += chunkSize) {
    ranges.push([start, Math.min(meta.totalBytes - 1, start + chunkSize - 1)]);
  }

  const metaPath = `${destPath}.meta.json`;
  let completed = new Set();
  const canResume =
    fs.existsSync(destPath) &&
    fs.existsSync(metaPath) &&
    fs.statSync(destPath).size === meta.totalBytes;

  if (canResume) {
    try {
      const saved = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
      if (saved?.totalBytes === meta.totalBytes && Array.isArray(saved.completed)) {
        completed = new Set(saved.completed);
      }
    } catch {
      completed = new Set();
    }
  }

  const handle = await fs.promises.open(destPath, completed.size > 0 ? 'r+' : 'w+');
  if (completed.size === 0) {
    await handle.truncate(meta.totalBytes);
  }

  const pendingIndices = ranges.map((_r, i) => i).filter((i) => !completed.has(i));
  let doneBytes = Array.from(completed).reduce((sum, idx) => {
    const r = ranges[idx];
    return r ? sum + (r[1] - r[0] + 1) : sum;
  }, 0);
  if (doneBytes > 0) {
    console.log(`[desktop:package] ${label}: resuming at ${Math.round(doneBytes / 1048576)}/${Math.round(meta.totalBytes / 1048576)} MB`);
  }

  let nextCursor = 0;
  let lastPct = Math.floor((doneBytes / meta.totalBytes) * 100) - 10;
  const concurrency = Math.min(6, Math.max(1, pendingIndices.length));

  const saveProgressMeta = () => {
    try {
      fs.writeFileSync(
        metaPath,
        JSON.stringify({ totalBytes: meta.totalBytes, completed: Array.from(completed) }),
        'utf8'
      );
    } catch {
      // Best-effort checkpoint
    }
  };

  const worker = async () => {
    while (nextCursor < pendingIndices.length) {
      const idx = pendingIndices[nextCursor++];
      const [start, end] = ranges[idx];
      let lastErr = null;
      for (let attempt = 1; attempt <= 6; attempt += 1) {
        try {
          if (attempt >= 3) {
            meta = await resolveFinalAssetUrl(startUrl);
          }
          await downloadRangeChunk(meta.url, start, end, handle);
          lastErr = null;
          break;
        } catch (err) {
          lastErr = err;
          await new Promise((r) => setTimeout(r, 1000 * attempt));
        }
      }
      if (lastErr) throw lastErr;
      completed.add(idx);
      saveProgressMeta();
      doneBytes += end - start + 1;
      const pct = Math.floor((doneBytes / meta.totalBytes) * 100);
      if (pct >= lastPct + 15 || pct === 100) {
        lastPct = pct;
        console.log(`[desktop:package] ${label}: ${pct}% (${Math.round(doneBytes / 1048576)}/${Math.round(meta.totalBytes / 1048576)} MB)`);
      }
    }
  };

  try {
    await Promise.all(Array.from({ length: concurrency }, worker));
    await fs.promises.rm(metaPath, { force: true });
  } finally {
    await handle.close();
  }
}

async function fetchTextFollowRedirects(startUrl) {
  let current = startUrl;
  for (let hop = 0; hop < 6; hop += 1) {
    const res = await httpsRequest(current, { method: 'GET' });
    const status = res.statusCode || 0;
    if ([301, 302, 303, 307, 308].includes(status) && res.headers.location) {
      res.resume();
      current = new URL(res.headers.location, current).toString();
      continue;
    }
    if (status >= 200 && status < 300) {
      const chunks = [];
      for await (const chunk of res) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      }
      return Buffer.concat(chunks).toString('utf8');
    }
    res.resume();
    throw new Error(`GET ${current} failed with HTTP ${status}`);
  }
  throw new Error(`Too many redirects fetching ${startUrl}`);
}

export function resolveElectronTargetVersion(baseVersion, checksums, platform, arch) {
  const primaryFile = `electron-v${baseVersion}-${platform}-${arch}.zip`;
  if (checksums[primaryFile]) {
    return { electronVersion: baseVersion, expectedSha: checksums[primaryFile] };
  }
  if (platform === 'win32' && arch === 'ia32') {
    if (fs.existsSync(ELECTRON_CACHE_DIR)) {
      const cachedMatch = fs
        .readdirSync(ELECTRON_CACHE_DIR)
        .filter((f) => /^electron-v\d+\.\d+\.\d+-win32-ia32\.zip$/i.test(f))
        .sort()
        .pop();
      if (cachedMatch) {
        const verMatch = cachedMatch.match(/^electron-v(\d+\.\d+\.\d+)-/i);
        if (verMatch) return { electronVersion: verMatch[1], expectedSha: null };
      }
    }
    return { electronVersion: LEGACY_WIN32_IA32_ELECTRON_VERSION, expectedSha: null };
  }
  throw new Error(
    `Electron v${baseVersion} does not provide prebuilt binaries for ${platform}-${arch}.`
  );
}

async function resolveExpectedShaForRelease(electronVersion, fileName, knownSha) {
  if (knownSha) return knownSha;
  try {
    const sumsUrl = `https://github.com/electron/electron/releases/download/v${electronVersion}/SHASUMS256.txt`;
    const text = await fetchTextFollowRedirects(sumsUrl);
    for (const line of text.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      const match = trimmed.match(/^([a-f0-9]{64})\s+\*?(.+)$/i);
      if (match && path.basename(match[2].trim()) === fileName) {
        return match[1].toLowerCase();
      }
    }
  } catch {
    // Fall back to existing verification if SHASUMS256 is unreachable
  }
  return null;
}

async function ensureElectronZip(electronVersion, platform, arch, precomputedSha = null) {
  const fileName = `electron-v${electronVersion}-${platform}-${arch}.zip`;
  const zipPath = path.join(ELECTRON_CACHE_DIR, fileName);
  const checksumsPath = path.join(__dirname, 'node_modules', 'electron', 'checksums.json');
  const checksums = fs.existsSync(checksumsPath) ? readJson(checksumsPath) : {};
  const expectedSha = await resolveExpectedShaForRelease(
    electronVersion,
    fileName,
    precomputedSha || checksums[fileName]
  );

  if (fs.existsSync(zipPath)) {
    if (!expectedSha || (await sha256File(zipPath)) === expectedSha) {
      return zipPath;
    }
    await fs.promises.rm(zipPath, { force: true });
  }

  for (const stale of fs.readdirSync(ELECTRON_CACHE_DIR)) {
    if (stale.startsWith(`${fileName}.`) && stale.endsWith('.part')) {
      await fs.promises.rm(path.join(ELECTRON_CACHE_DIR, stale), { force: true });
    }
  }

  const url = `https://github.com/electron/electron/releases/download/v${electronVersion}/${fileName}`;
  const tmpPath = `${zipPath}.part`;
  console.log(`[desktop:package] Downloading ${fileName}...`);
  await downloadParallel(url, tmpPath, fileName);

  if (expectedSha) {
    const actualSha = await sha256File(tmpPath);
    if (actualSha !== expectedSha) {
      await fs.promises.rm(tmpPath, { force: true });
      await fs.promises.rm(`${tmpPath}.meta.json`, { force: true });
      throw new Error(`Checksum mismatch for ${fileName}: expected ${expectedSha}, got ${actualSha}`);
    }
  }

  await fs.promises.rename(tmpPath, zipPath);
  return zipPath;
}

export function parseCliTargets(argv) {
  const platforms = [];
  let archs = [];
  let skipArchive = false;
  let skipInstallers = false;

  for (const arg of argv) {
    if (arg === '--no-archive') {
      skipArchive = true;
    } else if (arg === '--no-installers') {
      skipInstallers = true;
    } else if (arg.startsWith('--arch=')) {
      archs.push(
        ...arg
          .slice('--arch='.length)
          .split(',')
          .map(normalizeArchAlias)
          .filter((a) => SUPPORTED_ARCHS.has(a))
      );
    } else if (arg === 'win32-ia32' || arg === 'win32:32' || arg === 'win32:x86' || arg === 'x86' || arg === '32') {
      platforms.push('win32');
      archs.push('ia32');
    } else if (arg === 'win-all') {
      platforms.push('win32');
      archs.push('x64', 'ia32');
    } else if (arg === 'all') {
      platforms.push('win32', 'linux');
    } else if (SUPPORTED_PLATFORMS.has(arg)) {
      platforms.push(arg);
    }
  }

  const dedupedArchs = Array.from(new Set(archs));
  return {
    platforms: platforms.length ? Array.from(new Set(platforms)) : ['win32', 'linux'],
    archs: dedupedArchs.length ? dedupedArchs : ['x64'],
    skipArchive,
    skipInstallers,
  };
}

function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, 'utf8'));
}

function isLinuxExecutable(relPath, rootDir) {
  const clean = relPath.replace(/\\/g, '/');
  if (
    clean === 'kaizoku' ||
    clean === 'chrome_crashpad_handler' ||
    clean === 'chrome-sandbox' ||
    clean === 'install-desktop.sh' ||
    clean.endsWith('.sh') ||
    clean.endsWith('.so') ||
    /\.so\.\d+/.test(clean)
  ) {
    return true;
  }
  if (!clean.includes('/')) {
    const full = path.join(rootDir, relPath);
    try {
      const fd = fs.openSync(full, 'r');
      const header = Buffer.alloc(4);
      const read = fs.readSync(fd, header, 0, 4, 0);
      fs.closeSync(fd);
      if (read === 4 && header[0] === 0x7f && header[1] === 0x45 && header[2] === 0x4c && header[3] === 0x46) {
        return true;
      }
    } catch {
      // Ignore read errors
    }
  }
  return false;
}

async function addLinuxExtras(appDir, version) {
  const iconSrc = path.join(BUILD_DIR, 'assets', 'icon.png');
  if (fs.existsSync(iconSrc)) {
    await fs.promises.copyFile(iconSrc, path.join(appDir, 'kaizoku.png'));
  }

  const desktopEntry = `[Desktop Entry]
Type=Application
Version=${version}
Name=Kaizoku
Comment=Stream Anime with Kaizoku Desktop
Exec=kaizoku %U
Icon=kaizoku
Terminal=false
Categories=AudioVideo;Video;Player;
StartupWMClass=Kaizoku
`;
  await fs.promises.writeFile(path.join(appDir, 'kaizoku.desktop'), desktopEntry, 'utf8');

  const installerSh = `#!/usr/bin/env sh
set -eu
APP_DIR="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)"
chmod +x "$APP_DIR/kaizoku" || true
mkdir -p "$HOME/.local/share/applications" "$HOME/.local/share/icons/hicolor/512x512/apps"
cp "$APP_DIR/kaizoku.png" "$HOME/.local/share/icons/hicolor/512x512/apps/kaizoku.png"
sed "s|^Exec=.*|Exec=\\"$APP_DIR/kaizoku\\" %U|; s|^Icon=.*|Icon=$HOME/.local/share/icons/hicolor/512x512/apps/kaizoku.png|" "$APP_DIR/kaizoku.desktop" > "$HOME/.local/share/applications/kaizoku.desktop"
echo "Installed Kaizoku desktop launcher to $HOME/.local/share/applications/kaizoku.desktop"
`;
  await fs.promises.writeFile(path.join(appDir, 'install-desktop.sh'), installerSh, 'utf8');
}

function createZipArchive(sourceDir, outFile) {
  return new Promise((resolve, reject) => {
    const output = fs.createWriteStream(outFile);
    const archive = archiver('zip', { zlib: { level: 9 } });
    output.on('close', () => resolve(outFile));
    archive.on('error', reject);
    archive.pipe(output);
    archive.directory(sourceDir, path.basename(sourceDir));
    void archive.finalize();
  });
}

function createLinuxTarGz(sourceDir, outFile) {
  return new Promise((resolve, reject) => {
    const output = fs.createWriteStream(outFile);
    const archive = archiver('tar', { gzip: true, gzipOptions: { level: 9 } });
    output.on('close', () => resolve(outFile));
    archive.on('error', reject);
    archive.pipe(output);

    const rootName = path.basename(sourceDir);
    const walk = (dir) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        const rel = path.relative(sourceDir, full);
        const archivePath = `${rootName}/${rel.replace(/\\/g, '/')}`;
        if (entry.isSymbolicLink()) {
          const target = fs.readlinkSync(full);
          archive.symlink(archivePath, target);
        } else if (entry.isDirectory()) {
          walk(full);
        } else if (entry.isFile()) {
          const mode = isLinuxExecutable(rel, sourceDir) ? 0o755 : 0o644;
          archive.file(full, { name: archivePath, mode });
        }
      }
    };
    walk(sourceDir);
    void archive.finalize();
  });
}

async function run() {
  if (!fs.existsSync(path.join(BUILD_DIR, 'main.cjs'))) {
    throw new Error('desktop/build/main.cjs missing. Run "npm run build" first.');
  }

  const desktopPkg = readJson(path.join(__dirname, 'package.json'));
  const electronPkg = readJson(path.join(__dirname, 'node_modules', 'electron', 'package.json'));
  const checksumsPath = path.join(__dirname, 'node_modules', 'electron', 'checksums.json');
  const checksums = fs.existsSync(checksumsPath) ? readJson(checksumsPath) : {};
  const baseElectronVersion = electronPkg.version;
  const appVersion = desktopPkg.version || '1.5.1';
  const { platforms, archs, skipArchive, skipInstallers } = parseCliTargets(process.argv.slice(2));

  await fs.promises.mkdir(RELEASE_DIR, { recursive: true });
  await fs.promises.mkdir(ELECTRON_CACHE_DIR, { recursive: true });

  const stageDir = path.join(RELEASE_DIR, '.staging');
  await fs.promises.rm(stageDir, { recursive: true, force: true });
  await fs.promises.mkdir(stageDir, { recursive: true });

  const outputs = [];
  const stagedLinuxDirs = {};
  const builtWinArchs = [];
  try {
    for (const platform of platforms) {
      const isWin = platform === 'win32';
      const iconPath = path.join(BUILD_DIR, 'assets', isWin ? 'icon.ico' : 'icon.png');
      const platformArchs = archs.filter((arch) => {
        if (platform === 'linux' && arch === 'ia32') {
          console.log('[desktop:package] Skipping linux-ia32 (Electron provides x64/arm64 for Linux).');
          return false;
        }
        return true;
      });

      for (const arch of platformArchs) {
        const resolved = resolveElectronTargetVersion(baseElectronVersion, checksums, platform, arch);
        await ensureElectronZip(resolved.electronVersion, platform, arch, resolved.expectedSha);
        console.log(
          `[desktop:package] Packaging Kaizoku ${appVersion} for ${platform} (${arch}, Electron v${resolved.electronVersion})...`
        );

        const appPaths = await packager({
          dir: BUILD_DIR,
          out: stageDir,
          name: 'Kaizoku',
          executableName: isWin ? 'Kaizoku' : 'kaizoku',
          appVersion,
          electronVersion: resolved.electronVersion,
          platform,
          arch,
          asar: true,
          overwrite: true,
          icon: fs.existsSync(iconPath) ? iconPath : undefined,
          electronZipDir: ELECTRON_CACHE_DIR,
          ...(isWin
            ? {
                win32metadata: {
                  ProductName: 'Kaizoku',
                  FileDescription: 'Kaizoku Desktop',
                  CompanyName: 'Kaizoku',
                  InternalName: 'Kaizoku',
                  OriginalFilename: 'Kaizoku.exe',
                },
              }
            : {}),
        });

        for (const stagedAppDir of appPaths) {
          if (platform === 'linux') {
            await addLinuxExtras(stagedAppDir, appVersion);
            stagedLinuxDirs[path.basename(stagedAppDir)] = stagedAppDir;
          } else {
            builtWinArchs.push(arch);
          }

          const folderName = path.basename(stagedAppDir);
          const finalAppDir = path.join(RELEASE_DIR, folderName);

          if (!skipArchive) {
            if (platform === 'win32') {
              const zipOut = path.join(RELEASE_DIR, `${folderName}-v${appVersion}.zip`);
              await createZipArchive(stagedAppDir, zipOut);
              outputs.push(zipOut);
            } else if (platform === 'linux') {
              const tgzOut = path.join(RELEASE_DIR, `${folderName}-v${appVersion}.tar.gz`);
              await createLinuxTarGz(stagedAppDir, tgzOut);
              outputs.push(tgzOut);
            }
          }

          try {
            await fs.promises.rm(finalAppDir, { recursive: true, force: true });
            await fs.promises.rename(stagedAppDir, finalAppDir);
            if (platform === 'linux') {
              stagedLinuxDirs[folderName] = finalAppDir;
            }
            outputs.push(finalAppDir);
          } catch (err) {
            if (err && (err.code === 'EBUSY' || err.code === 'EPERM')) {
              console.warn(
                `[desktop:package] Note: ${finalAppDir} is currently locked by a running Kaizoku instance; portable archive and installer were updated using fresh staging build.`
              );
            } else {
              throw err;
            }
          }
        }
      }
    }

    if (!skipArchive && !skipInstallers) {
      const installerFiles = await generateInstallers({
        targets: platforms,
        archs: Array.from(new Set(builtWinArchs)),
        linuxAppDir: stagedLinuxDirs['Kaizoku-linux-x64'],
      });
      outputs.push(...installerFiles);
    }
  } finally {
    await fs.promises.rm(stageDir, { recursive: true, force: true });
  }

  console.log('[desktop:package] Created artifacts:');
  for (const out of outputs) {
    console.log(' -', out);
  }
  httpsAgent.destroy();
}

if (path.resolve(process.argv[1] || '') === __filename) {
  run().catch((err) => {
    console.error('[desktop:package] Failed:', err);
    process.exit(1);
  });
}
