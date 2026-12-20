import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDebPackage, buildLinuxRunInstaller } from './src/installer/debBuilder.mjs';
import { buildSetupCsSource, buildUninstallerCsSource } from './src/installer/winInstallerTemplate.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const RELEASE_DIR = path.join(__dirname, 'release');
const BUILD_DIR = path.join(__dirname, 'build');

export function normalizeWinArch(raw) {
  const a = String(raw || '').toLowerCase().trim();
  if (a === 'ia32' || a === 'x86' || a === '32' || a === '32bit' || a === 'win32-ia32') {
    return 'ia32';
  }
  if (a === 'arm64') return 'arm64';
  return 'x64';
}

export function getWinInstallerMeta(arch) {
  const norm = normalizeWinArch(arch);
  if (norm === 'ia32') {
    return {
      arch: 'ia32',
      cscPlatform: 'x86',
      targetArchLabel: 'Windows 32-bit (x86)',
      appRootName: 'Kaizoku-win32-ia32',
      exeSuffix: '-x86',
    };
  }
  if (norm === 'arm64') {
    return {
      arch: 'arm64',
      cscPlatform: 'arm64',
      targetArchLabel: 'Windows ARM64',
      appRootName: 'Kaizoku-win32-arm64',
      exeSuffix: '-arm64',
    };
  }
  return {
    arch: 'x64',
    cscPlatform: 'x64',
    targetArchLabel: 'Windows 64-bit (x64)',
    appRootName: 'Kaizoku-win32-x64',
    exeSuffix: '',
  };
}

export function findCscCompiler() {
  const winDir = process.env.SystemRoot || 'C:\\Windows';
  const candidates = [
    path.join(winDir, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'),
    path.join(winDir, 'Microsoft.NET', 'Framework', 'v4.0.30319', 'csc.exe'),
  ];
  return candidates.find((p) => fs.existsSync(p)) || null;
}

export function buildWindowsInstaller({
  version,
  winZipPath,
  arch = 'x64',
  winAppRootName,
  outSetupExe,
  iconIcoPath,
}) {
  const csc = findCscCompiler();
  if (!csc) {
    throw new Error('Windows .NET csc.exe compiler not found; cannot build Windows .exe installer.');
  }
  if (!fs.existsSync(winZipPath)) {
    throw new Error(`Missing Windows payload zip (${winZipPath}). Run desktop packaging first.`);
  }

  const meta = getWinInstallerMeta(arch);
  const resolvedRootName = winAppRootName || meta.appRootName;
  const resolvedIcon = iconIcoPath ?? path.join(BUILD_DIR, 'assets', 'icon.ico');
  const hasIcon = Boolean(resolvedIcon && fs.existsSync(resolvedIcon));

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kaizoku-win-setup-'));
  try {
    const uninstallCs = path.join(tmpDir, 'Uninstall.cs');
    const uninstallExe = path.join(tmpDir, 'Uninstall Kaizoku.exe');
    fs.writeFileSync(uninstallCs, buildUninstallerCsSource(), 'utf8');

    execFileSync(
      csc,
      [
        '/nologo',
        '/optimize+',
        '/target:winexe',
        `/platform:${meta.cscPlatform}`,
        ...(hasIcon ? [`/win32icon:${resolvedIcon}`] : []),
        '/reference:System.Windows.Forms.dll',
        '/reference:System.Drawing.dll',
        `/out:${uninstallExe}`,
        uninstallCs,
      ],
      { stdio: 'inherit' }
    );

    const setupCs = path.join(tmpDir, 'Setup.cs');
    fs.writeFileSync(
      setupCs,
      buildSetupCsSource({
        appVersion: version,
        archiveRootFolder: resolvedRootName,
        targetArchLabel: meta.targetArchLabel,
      }),
      'utf8'
    );

    execFileSync(
      csc,
      [
        '/nologo',
        '/optimize+',
        '/target:winexe',
        `/platform:${meta.cscPlatform}`,
        ...(hasIcon ? [`/win32icon:${resolvedIcon}`] : []),
        '/reference:System.Windows.Forms.dll',
        '/reference:System.Drawing.dll',
        '/reference:System.IO.Compression.dll',
        '/reference:System.IO.Compression.FileSystem.dll',
        `/resource:${winZipPath},Kaizoku.Payload.zip`,
        `/resource:${uninstallExe},Kaizoku.Uninstall.exe`,
        `/out:${outSetupExe}`,
        setupCs,
      ],
      { stdio: 'inherit' }
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
  return outSetupExe;
}

function parseInstallerArgs(argv) {
  const targets = [];
  let archs = [];
  for (const arg of argv) {
    if (arg.startsWith('--arch=')) {
      archs.push(
        ...arg
          .slice('--arch='.length)
          .split(',')
          .map(normalizeWinArch)
      );
    } else if (arg === 'ia32' || arg === 'x86' || arg === '32') {
      archs.push('ia32');
      targets.push('win32');
    } else if (arg === 'x64' || arg === 'arm64') {
      archs.push(arg);
      targets.push('win32');
    } else {
      targets.push(arg);
    }
  }
  return { targets, archs: Array.from(new Set(archs)) };
}

export async function generateInstallers(opts = {}) {
  const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, 'package.json'), 'utf8'));
  const version = pkg.version || '1.5.1';
  const parsedCli = opts.targets ? { targets: opts.targets, archs: opts.archs || [] } : parseInstallerArgs(process.argv.slice(2));
  const targets = parsedCli.targets;
  const wantAll = !targets.length || targets.includes('all');
  const wantWin = wantAll || targets.includes('win32') || targets.includes('win');
  const wantLinux = wantAll || targets.includes('linux');

  const created = [];

  if (wantWin) {
    let winArchs = parsedCli.archs.length ? parsedCli.archs : [];
    if (!winArchs.length) {
      for (const candidateArch of ['x64', 'ia32', 'arm64']) {
        const meta = getWinInstallerMeta(candidateArch);
        if (fs.existsSync(path.join(RELEASE_DIR, `${meta.appRootName}-v${version}.zip`))) {
          winArchs.push(candidateArch);
        }
      }
      if (!winArchs.length) winArchs = ['x64'];
    }

    for (const arch of winArchs) {
      const meta = getWinInstallerMeta(arch);
      const winZipPath =
        (winArchs.length === 1 && opts.winZipPath) ||
        path.join(RELEASE_DIR, `${meta.appRootName}-v${version}.zip`);
      const outSetupExe = path.join(RELEASE_DIR, `Kaizoku-Setup-${version}${meta.exeSuffix}.exe`);
      console.log(
        `[desktop:installer] Building ${meta.targetArchLabel} Setup EXE (${outSetupExe})...`
      );
      buildWindowsInstaller({
        version,
        winZipPath,
        arch: meta.arch,
        winAppRootName: meta.appRootName,
        outSetupExe,
      });
      created.push(outSetupExe);
    }
  }

  if (wantLinux) {
    const linuxAppDir = opts.linuxAppDir || path.join(RELEASE_DIR, 'Kaizoku-linux-x64');
    const linuxTgzPath = opts.linuxTgzPath || path.join(RELEASE_DIR, `Kaizoku-linux-x64-v${version}.tar.gz`);
    const outDeb = path.join(RELEASE_DIR, `kaizoku_${version}_amd64.deb`);
    const outRun = path.join(RELEASE_DIR, `Kaizoku-${version}-linux-x64.run`);

    if (!fs.existsSync(linuxAppDir) || !fs.existsSync(linuxTgzPath)) {
      throw new Error(`Missing Linux build outputs in ${RELEASE_DIR}. Run desktop packaging first.`);
    }

    console.log(`[desktop:installer] Building Debian/Ubuntu .deb (${outDeb})...`);
    await buildDebPackage({
      appDir: linuxAppDir,
      outDebPath: outDeb,
      version,
      arch: 'amd64',
    });
    created.push(outDeb);

    console.log(`[desktop:installer] Building Linux self-extracting .run (${outRun})...`);
    await buildLinuxRunInstaller({
      tarGzPath: linuxTgzPath,
      outRunPath: outRun,
      version,
      rootFolderName: path.basename(linuxAppDir),
    });
    created.push(outRun);
  }

  return created;
}

if (path.resolve(process.argv[1] || '') === __filename) {
  generateInstallers()
    .then((files) => {
      console.log('[desktop:installer] Generated installers:');
      for (const f of files) console.log(' -', f);
    })
    .catch((err) => {
      console.error('[desktop:installer] Failed:', err);
      process.exit(1);
    });
}
