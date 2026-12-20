import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BUILD_DIR = path.resolve(__dirname, '..', 'build');

test('desktop build output contains all required runtime, web, and icon artifacts', () => {
  const requiredFiles = [
    'package.json',
    'main.cjs',
    'preload.cjs',
    'strmcxPreload.cjs',
    'assets/icon.png',
    'assets/icon.ico',
    'web/index.html',
    'web/desktop-overlay.js',
    'web/assets/app.js',
  ];

  for (const rel of requiredFiles) {
    const full = path.join(BUILD_DIR, rel);
    assert.equal(fs.existsSync(full), true, `Missing build artifact: ${rel}`);
    assert.ok(fs.statSync(full).size > 0, `Empty build artifact: ${rel}`);
  }

  const pkg = JSON.parse(fs.readFileSync(path.join(BUILD_DIR, 'package.json'), 'utf8'));
  assert.equal(pkg.main, 'main.cjs');

  const html = fs.readFileSync(path.join(BUILD_DIR, 'web', 'index.html'), 'utf8');
  assert.ok(html.includes('./desktop-overlay.js'), 'desktop-overlay.js must be injected');

  const ico = fs.readFileSync(path.join(BUILD_DIR, 'assets', 'icon.ico'));
  assert.equal(ico.readUInt16LE(0), 0);
  assert.equal(ico.readUInt16LE(2), 1); // ICO type = 1
});

test('desktop release outputs include Windows and Linux packaged bundles when generated', () => {
  const releaseDir = path.resolve(__dirname, '..', 'release');
  if (!fs.existsSync(releaseDir)) return;

  const winExe = path.join(releaseDir, 'Kaizoku-win32-x64', 'Kaizoku.exe');
  const winAsar = path.join(releaseDir, 'Kaizoku-win32-x64', 'resources', 'app.asar');
  const linuxBin = path.join(releaseDir, 'Kaizoku-linux-x64', 'kaizoku');
  const linuxAsar = path.join(releaseDir, 'Kaizoku-linux-x64', 'resources', 'app.asar');
  const linuxDesktop = path.join(releaseDir, 'Kaizoku-linux-x64', 'kaizoku.desktop');

  if (fs.existsSync(winExe)) {
    assert.equal(fs.existsSync(winAsar), true);
  }
  if (fs.existsSync(linuxBin)) {
    assert.equal(fs.existsSync(linuxAsar), true);
    assert.equal(fs.existsSync(linuxDesktop), true);
  }

  const pkg = JSON.parse(fs.readFileSync(path.resolve(__dirname, '..', 'package.json'), 'utf8'));
  const ver = pkg.version || '1.5.1';
  const winSetup = path.join(releaseDir, `Kaizoku-Setup-${ver}.exe`);
  const linuxDeb = path.join(releaseDir, `kaizoku_${ver}_amd64.deb`);
  const linuxRun = path.join(releaseDir, `Kaizoku-${ver}-linux-x64.run`);

  if (fs.existsSync(winSetup)) {
    assert.ok(fs.statSync(winSetup).size > 1_000_000);
  }
  if (fs.existsSync(linuxDeb)) {
    const hdr = fs.readFileSync(linuxDeb).subarray(0, 8).toString('ascii');
    assert.equal(hdr, '!<arch>\n');
  }
  if (fs.existsSync(linuxRun)) {
    const head = fs.readFileSync(linuxRun, 'utf8').slice(0, 64);
    assert.ok(head.startsWith('#!/usr/bin/env sh\n'));
  }
});
