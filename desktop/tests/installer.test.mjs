import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import zlib from 'node:zlib';
import archiver from 'archiver';
import {
  buildArArchive,
  buildDebPackage,
  buildLinuxRunHeader,
  buildLinuxRunInstaller,
  parseArArchive,
} from '../src/installer/debBuilder.mjs';
import { buildSetupCsSource, buildUninstallerCsSource } from '../src/installer/winInstallerTemplate.mjs';
import {
  buildWindowsInstaller,
  findCscCompiler,
  getWinInstallerMeta,
  normalizeWinArch,
} from '../installer.mjs';
import { normalizeArchAlias, parseCliTargets, resolveElectronTargetVersion } from '../package.mjs';

test('builds and roundtrips valid Debian ar archives including odd-length padding', () => {
  const oddBuf = Buffer.from('abc', 'ascii');
  const evenBuf = Buffer.from('2.0\n', 'ascii');
  const ar = buildArArchive(
    [
      { name: 'debian-binary', data: evenBuf },
      { name: 'odd.bin', data: oddBuf },
      { name: 'tail.bin', data: Buffer.from('hello world', 'ascii') },
    ],
    1700000000
  );

  assert.equal(ar.subarray(0, 8).toString('ascii'), '!<arch>\n');
  const parsed = parseArArchive(ar);
  assert.equal(parsed.length, 3);
  assert.equal(parsed[0].name, 'debian-binary');
  assert.equal(parsed[0].data.toString('ascii'), '2.0\n');
  assert.equal(parsed[1].name, 'odd.bin');
  assert.equal(parsed[1].data.toString('ascii'), 'abc');
  assert.equal(parsed[2].name, 'tail.bin');
  assert.equal(parsed[2].data.toString('ascii'), 'hello world');
});

test('generates valid .deb and universal .run Linux installers from an app directory', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kaizoku-deb-test-'));
  try {
    const appDir = path.join(tmpDir, 'Kaizoku-linux-x64');
    fs.mkdirSync(appDir, { recursive: true });
    fs.writeFileSync(path.join(appDir, 'kaizoku'), Buffer.from([0x7f, 0x45, 0x4c, 0x46, 1, 2]));
    fs.writeFileSync(path.join(appDir, 'kaizoku.png'), Buffer.from('PNG'));
    fs.writeFileSync(path.join(appDir, 'README.txt'), 'kaizoku desktop');

    const debPath = path.join(tmpDir, 'kaizoku_1.5.1_amd64.deb');
    await buildDebPackage({
      appDir,
      outDebPath: debPath,
      version: '1.5.1',
      arch: 'amd64',
    });

    const members = parseArArchive(fs.readFileSync(debPath));
    assert.deepEqual(
      members.map((m) => m.name),
      ['debian-binary', 'control.tar.gz', 'data.tar.gz']
    );
    assert.equal(members[0].data.toString('ascii'), '2.0\n');

    const controlTar = zlib.gunzipSync(members[1].data).toString('utf8');
    assert.ok(controlTar.includes('Package: kaizoku\n'));
    assert.ok(controlTar.includes('Architecture: amd64\n'));
    assert.ok(controlTar.includes('Depends: libgtk-3-0'));

    const dataTar = zlib.gunzipSync(members[2].data).toString('utf8');
    assert.ok(dataTar.includes('./opt/kaizoku/kaizoku'));
    assert.ok(dataTar.includes('./usr/bin/kaizoku'));
    assert.ok(dataTar.includes('./usr/share/applications/kaizoku.desktop'));

    const header = buildLinuxRunHeader('1.5.1', 'Kaizoku-linux-x64');
    assert.equal(header.includes('\r'), false, 'Linux .run script must use LF line endings');
    const lines = header.split('\n');
    const markerIdx = lines.indexOf('__ARCHIVE_BELOW__');
    assert.ok(markerIdx > 10);
    assert.ok(header.includes(`PAYLOAD_LINE=${markerIdx + 2}`), 'PAYLOAD_LINE must point to line after __ARCHIVE_BELOW__');

    const tgzPath = path.join(tmpDir, 'dummy.tar.gz');
    fs.writeFileSync(tgzPath, zlib.gzipSync(Buffer.from('payload')));
    const runPath = path.join(tmpDir, 'Kaizoku.run');
    await buildLinuxRunInstaller({
      tarGzPath: tgzPath,
      outRunPath: runPath,
      version: '1.5.1',
      rootFolderName: 'Kaizoku-linux-x64',
    });
    assert.ok(fs.readFileSync(runPath).length > header.length);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('generates well-formed C# sources for Windows setup and uninstaller without broken escapes', () => {
  const uninst = buildUninstallerCsSource();
  assert.ok(uninst.includes('@"Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\Kaizoku"'));
  const setup = buildSetupCsSource({
    appVersion: '1.5.1',
    archiveRootFolder: 'Kaizoku-win32-x64',
    targetArchLabel: 'Windows 64-bit (x64)',
  });
  assert.ok(setup.includes('const string AppVersion = "1.5.1";'));
  assert.ok(setup.includes('const string ArchiveRootPrefix = "Kaizoku-win32-x64/";'));
  assert.ok(setup.includes('Windows 64-bit (x64)'));
  assert.ok(setup.includes("entry.FullName.Replace('\\\\', '/')"));
  assert.equal(setup.includes('__APP_VERSION__'), false);
  assert.equal(setup.includes('__ARCH_LABEL__'), false);

  const setup32 = buildSetupCsSource({
    appVersion: '1.5.1',
    archiveRootFolder: 'Kaizoku-win32-ia32',
    targetArchLabel: 'Windows 32-bit (x86)',
  });
  assert.ok(setup32.includes('const string ArchiveRootPrefix = "Kaizoku-win32-ia32/";'));
  assert.ok(setup32.includes('Windows 32-bit (x86)'));
});

test('resolves x86 / 32-bit / ia32 Windows targets and Electron 43 runtime fallback', () => {
  assert.equal(normalizeWinArch('x86'), 'ia32');
  assert.equal(normalizeWinArch('32'), 'ia32');
  assert.equal(normalizeArchAlias('x86'), 'ia32');
  assert.equal(normalizeArchAlias('32bit'), 'ia32');

  const meta32 = getWinInstallerMeta('x86');
  assert.equal(meta32.arch, 'ia32');
  assert.equal(meta32.cscPlatform, 'x86');
  assert.equal(meta32.appRootName, 'Kaizoku-win32-ia32');
  assert.equal(meta32.exeSuffix, '-x86');

  const parsed = parseCliTargets(['win32', '--arch=x64,x86']);
  assert.deepEqual(parsed.platforms, ['win32']);
  assert.deepEqual(parsed.archs, ['x64', 'ia32']);

  const parsedShort = parseCliTargets(['32']);
  assert.deepEqual(parsedShort.platforms, ['win32']);
  assert.deepEqual(parsedShort.archs, ['ia32']);

  const resolved32 = resolveElectronTargetVersion('45.8.2', {}, 'win32', 'ia32');
  assert.match(resolved32.electronVersion, /^43\./);
});

test('compiles a genuine 32-bit x86 Windows PE setup executable that extracts payload cleanly', async () => {
  if (process.platform !== 'win32' || !findCscCompiler()) return;
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kaizoku-x86-test-'));
  try {
    const zipPath = path.join(tmpDir, 'Kaizoku-win32-ia32-v1.5.1.zip');
    await new Promise((resolve, reject) => {
      const output = fs.createWriteStream(zipPath);
      const archive = archiver('zip');
      output.on('close', resolve);
      archive.on('error', reject);
      archive.pipe(output);
      archive.append(Buffer.from('dummy32'), { name: 'Kaizoku-win32-ia32/Kaizoku.exe' });
      void archive.finalize();
    });

    const outExe = path.join(tmpDir, 'Kaizoku-Setup-1.5.1-x86.exe');
    buildWindowsInstaller({
      version: '1.5.1',
      winZipPath: zipPath,
      arch: 'ia32',
      outSetupExe: outExe,
      iconIcoPath: '',
    });

    const pe = fs.readFileSync(outExe);
    const peOffset = pe.readUInt32LE(0x3c);
    assert.equal(pe.subarray(peOffset, peOffset + 4).toString('ascii'), 'PE\0\0');
    const machine = pe.readUInt16LE(peOffset + 4);
    assert.equal(machine, 0x014c, 'Expected IMAGE_FILE_MACHINE_I386 (0x014c) for 32-bit x86 PE');

    const installTarget = path.join(tmpDir, 'installed-x86');
    execFileSync(
      outExe,
      ['--silent', `--dir=${installTarget}`, '--no-shortcuts', '--no-register', '--no-launch'],
      { stdio: 'pipe' }
    );
    assert.equal(fs.readFileSync(path.join(installTarget, 'Kaizoku.exe'), 'utf8'), 'dummy32');
    assert.equal(fs.existsSync(path.join(installTarget, 'Uninstall Kaizoku.exe')), true);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
