import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import archiver from 'archiver';

const AR_MAGIC = Buffer.from('!<arch>\n', 'ascii');

/**
 * Formats a standard 60-byte UNIX `ar` header used by Debian `.deb` packages.
 */
export function formatArHeader(name, sizeBytes, mtimeSec = Math.floor(Date.now() / 1000)) {
  const cleanName = String(name).slice(0, 16);
  const fields = [
    cleanName.padEnd(16, ' '),
    String(Math.floor(mtimeSec)).slice(0, 12).padEnd(12, ' '),
    '0'.padEnd(6, ' '),
    '0'.padEnd(6, ' '),
    '100644'.padEnd(8, ' '),
    String(sizeBytes).slice(0, 10).padEnd(10, ' '),
    '`\n',
  ];
  const header = Buffer.from(fields.join(''), 'ascii');
  if (header.length !== 60) {
    throw new Error(`Invalid ar header length (${header.length}) for "${name}"`);
  }
  return header;
}

/**
 * Builds a deterministic `.deb` / BSD-compatible `ar` archive buffer from `{ name, data }[]`.
 */
export function buildArArchive(members, mtimeSec = Math.floor(Date.now() / 1000)) {
  const chunks = [AR_MAGIC];
  for (const m of members) {
    const data = Buffer.isBuffer(m.data) ? m.data : Buffer.from(m.data);
    chunks.push(formatArHeader(m.name, data.length, mtimeSec));
    chunks.push(data);
    if (data.length % 2 === 1) {
      chunks.push(Buffer.from('\n', 'ascii'));
    }
  }
  return Buffer.concat(chunks);
}

/**
 * Parses an `ar` archive buffer into its member `{ name, size, data }[]` list (for validation/testing).
 */
export function parseArArchive(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < AR_MAGIC.length) {
    throw new Error('Buffer too small to be an ar archive');
  }
  if (!buffer.subarray(0, 8).equals(AR_MAGIC)) {
    throw new Error('Invalid ar magic header');
  }
  const out = [];
  let offset = 8;
  while (offset + 60 <= buffer.length) {
    const header = buffer.subarray(offset, offset + 60).toString('ascii');
    if (header.slice(58, 60) !== '`\n') {
      throw new Error(`Corrupt ar entry header at offset ${offset}`);
    }
    const name = header.slice(0, 16).replace(/\/+$/, '').trim();
    const size = Number.parseInt(header.slice(48, 58).trim(), 10);
    if (!Number.isFinite(size) || size < 0) {
      throw new Error(`Invalid ar member size for ${name}`);
    }
    const dataStart = offset + 60;
    const dataEnd = dataStart + size;
    if (dataEnd > buffer.length) {
      throw new Error(`Truncated ar member ${name}`);
    }
    out.push({
      name,
      size,
      data: buffer.subarray(dataStart, dataEnd),
    });
    offset = dataEnd + (size % 2 === 1 ? 1 : 0);
  }
  return out;
}

export function isLinuxBinaryExecutable(relPath, rootDir) {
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
      const bytesRead = fs.readSync(fd, header, 0, 4, 0);
      fs.closeSync(fd);
      if (bytesRead === 4 && header[0] === 0x7f && header[1] === 0x45 && header[2] === 0x4c && header[3] === 0x46) {
        return true;
      }
    } catch {
      // Ignore read errors
    }
  }
  return false;
}

function collectBufferFromArchiver(buildFn) {
  return new Promise((resolve, reject) => {
    const archive = archiver('tar', { gzip: true, gzipOptions: { level: 9 } });
    const chunks = [];
    archive.on('data', (d) => chunks.push(d));
    archive.on('end', () => resolve(Buffer.concat(chunks)));
    archive.on('error', reject);
    buildFn(archive);
    void archive.finalize();
  });
}

function walkFiles(dir, baseDir = dir, acc = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    const rel = path.relative(baseDir, full).replace(/\\/g, '/');
    if (entry.isDirectory()) {
      acc.push({ type: 'dir', full, rel });
      walkFiles(full, baseDir, acc);
    } else if (entry.isSymbolicLink()) {
      acc.push({ type: 'symlink', full, rel, target: fs.readlinkSync(full) });
    } else if (entry.isFile()) {
      const stat = fs.statSync(full);
      acc.push({ type: 'file', full, rel, size: stat.size });
    }
  }
  return acc;
}

/**
 * Packages an unpacked `Kaizoku-linux-x64` directory into a standard `.deb` package.
 */
export async function buildDebPackage({ appDir, outDebPath, version, arch = 'amd64' }) {
  const entries = walkFiles(appDir);
  let totalBytes = 0;
  const md5Lines = [];

  for (const item of entries) {
    if (item.type !== 'file') continue;
    totalBytes += item.size;
    const buf = await fs.promises.readFile(item.full);
    const md5 = crypto.createHash('md5').update(buf).digest('hex');
    md5Lines.push(`${md5}  opt/kaizoku/${item.rel}`);
  }

  const iconPng = path.join(appDir, 'kaizoku.png');
  const iconExists = fs.existsSync(iconPng);
  if (iconExists) {
    const iconBuf = await fs.promises.readFile(iconPng);
    totalBytes += iconBuf.length;
    md5Lines.push(`${crypto.createHash('md5').update(iconBuf).digest('hex')}  usr/share/icons/hicolor/512x512/apps/kaizoku.png`);
  }

  const desktopContent = Buffer.from(
    [
      '[Desktop Entry]',
      'Type=Application',
      `Version=${version}`,
      'Name=Kaizoku',
      'Comment=Stream Anime with Kaizoku Desktop',
      'Exec=/usr/bin/kaizoku %U',
      'Icon=kaizoku',
      'Terminal=false',
      'Categories=AudioVideo;Video;Player;',
      'StartupWMClass=Kaizoku',
      'StartupNotify=true',
      '',
    ].join('\n'),
    'utf8'
  );
  md5Lines.push(`${crypto.createHash('md5').update(desktopContent).digest('hex')}  usr/share/applications/kaizoku.desktop`);
  totalBytes += desktopContent.length;

  const installedSizeKb = Math.max(1, Math.ceil(totalBytes / 1024));

  const dataTarGz = await collectBufferFromArchiver((archive) => {
    const rootOpts = { uid: 0, gid: 0, uname: 'root', gname: 'root' };
    archive.append('', { name: './opt/', type: 'directory', mode: 0o755, ...rootOpts });
    archive.append('', { name: './opt/kaizoku/', type: 'directory', mode: 0o755, ...rootOpts });
    archive.append('', { name: './usr/', type: 'directory', mode: 0o755, ...rootOpts });
    archive.append('', { name: './usr/bin/', type: 'directory', mode: 0o755, ...rootOpts });
    archive.append('', { name: './usr/share/', type: 'directory', mode: 0o755, ...rootOpts });
    archive.append('', { name: './usr/share/applications/', type: 'directory', mode: 0o755, ...rootOpts });
    archive.append('', { name: './usr/share/icons/', type: 'directory', mode: 0o755, ...rootOpts });
    archive.append('', { name: './usr/share/icons/hicolor/', type: 'directory', mode: 0o755, ...rootOpts });
    archive.append('', { name: './usr/share/icons/hicolor/512x512/', type: 'directory', mode: 0o755, ...rootOpts });
    archive.append('', { name: './usr/share/icons/hicolor/512x512/apps/', type: 'directory', mode: 0o755, ...rootOpts });

    for (const item of entries) {
      const targetName = `./opt/kaizoku/${item.rel}`;
      if (item.type === 'dir') {
        archive.append('', { name: `${targetName}/`, type: 'directory', mode: 0o755, ...rootOpts });
      } else if (item.type === 'symlink') {
        archive.symlink(targetName, item.target);
      } else if (item.type === 'file') {
        const mode = isLinuxBinaryExecutable(item.rel, appDir) ? 0o755 : 0o644;
        archive.file(item.full, { name: targetName, mode, ...rootOpts });
      }
    }

    archive.symlink('./usr/bin/kaizoku', '/opt/kaizoku/kaizoku');
    archive.append(desktopContent, {
      name: './usr/share/applications/kaizoku.desktop',
      mode: 0o644,
      ...rootOpts,
    });
    if (iconExists) {
      archive.file(iconPng, {
        name: './usr/share/icons/hicolor/512x512/apps/kaizoku.png',
        mode: 0o644,
        ...rootOpts,
      });
    }
  });

  const controlFile = [
    'Package: kaizoku',
    `Version: ${version}`,
    'Section: video',
    'Priority: optional',
    `Architecture: ${arch}`,
    `Installed-Size: ${installedSizeKb}`,
    'Maintainer: Kaizoku <support@kaizoku.local>',
    'Depends: libgtk-3-0 | libgtk-3-0t64, libnss3, libasound2 | libasound2t64, libxss1, libgbm1, libxkbcommon0',
    'Description: Kaizoku Desktop Anime Streaming App',
    ' Fast desktop anime streaming client with AniList sync, adaptive HLS',
    ' playback, multi-server failover, subtitles, and Theater mode.',
    '',
  ].join('\n');

  const postinst = [
    '#!/bin/sh',
    'set -e',
    'if [ -e /opt/kaizoku/chrome-sandbox ]; then',
    '  chown root:root /opt/kaizoku/chrome-sandbox || true',
    '  chmod 4755 /opt/kaizoku/chrome-sandbox || true',
    'fi',
    'if command -v update-desktop-database >/dev/null 2>&1; then',
    '  update-desktop-database -q /usr/share/applications || true',
    'fi',
    'if command -v gtk-update-icon-cache >/dev/null 2>&1; then',
    '  gtk-update-icon-cache -q -t -f /usr/share/icons/hicolor || true',
    'fi',
    'exit 0',
    '',
  ].join('\n');

  const postrm = [
    '#!/bin/sh',
    'set -e',
    'if command -v update-desktop-database >/dev/null 2>&1; then',
    '  update-desktop-database -q /usr/share/applications || true',
    'fi',
    'if command -v gtk-update-icon-cache >/dev/null 2>&1; then',
    '  gtk-update-icon-cache -q -t -f /usr/share/icons/hicolor || true',
    'fi',
    'exit 0',
    '',
  ].join('\n');

  const controlTarGz = await collectBufferFromArchiver((archive) => {
    const rootOpts = { uid: 0, gid: 0, uname: 'root', gname: 'root' };
    archive.append(Buffer.from(controlFile, 'utf8'), { name: './control', mode: 0o644, ...rootOpts });
    archive.append(Buffer.from(postinst, 'utf8'), { name: './postinst', mode: 0o755, ...rootOpts });
    archive.append(Buffer.from(postrm, 'utf8'), { name: './postrm', mode: 0o755, ...rootOpts });
    archive.append(Buffer.from(md5Lines.join('\n') + '\n', 'utf8'), {
      name: './md5sums',
      mode: 0o644,
      ...rootOpts,
    });
  });

  const debBuf = buildArArchive([
    { name: 'debian-binary', data: Buffer.from('2.0\n', 'ascii') },
    { name: 'control.tar.gz', data: controlTarGz },
    { name: 'data.tar.gz', data: dataTarGz },
  ]);

  await fs.promises.writeFile(outDebPath, debBuf);
  return outDebPath;
}

/**
 * Generates the POSIX `/bin/sh` header for the universal self-extracting `.run` Linux installer.
 */
export function buildLinuxRunHeader(version, rootFolderName) {
  const placeholder = '__PAYLOAD_LINE__';
  const lines = [
    '#!/usr/bin/env sh',
    'set -eu',
    '',
    `APP_VERSION="${version}"`,
    `PAYLOAD_FOLDER="${rootFolderName}"`,
    `PAYLOAD_LINE=${placeholder}`,
    '',
    'MODE="auto"',
    'PREFIX=""',
    'ACTION="install"',
    '',
    'for arg in "$@"; do',
    '  case "$arg" in',
    '    --system) MODE="system" ;;',
    '    --user) MODE="user" ;;',
    '    --prefix=*) PREFIX="${arg#--prefix=}" ;;',
    '    --uninstall) ACTION="uninstall" ;;',
    '    --help|-h)',
    '      echo "Kaizoku Desktop v$APP_VERSION Linux Installer"',
    '      echo "Usage: $0 [--user | --system | --prefix=DIR] [--uninstall]"',
    '      exit 0',
    '      ;;',
    '    *)',
    '      echo "Unknown option: $arg" >&2',
    '      exit 1',
    '      ;;',
    '  esac',
    'done',
    '',
    'if [ "$MODE" = "auto" ]; then',
    '  if [ "$(id -u)" -eq 0 ]; then MODE="system"; else MODE="user"; fi',
    'fi',
    '',
    'if [ -n "$PREFIX" ]; then',
    '  INSTALL_DIR="$PREFIX"',
    '  BIN_LINK="$HOME/.local/bin/kaizoku"',
    '  DESKTOP_DIR="$HOME/.local/share/applications"',
    '  ICON_DIR="$HOME/.local/share/icons/hicolor/512x512/apps"',
    'elif [ "$MODE" = "system" ]; then',
    '  INSTALL_DIR="/opt/kaizoku"',
    '  BIN_LINK="/usr/local/bin/kaizoku"',
    '  DESKTOP_DIR="/usr/share/applications"',
    '  ICON_DIR="/usr/share/icons/hicolor/512x512/apps"',
    'else',
    '  INSTALL_DIR="$HOME/.local/opt/kaizoku"',
    '  BIN_LINK="$HOME/.local/bin/kaizoku"',
    '  DESKTOP_DIR="$HOME/.local/share/applications"',
    '  ICON_DIR="$HOME/.local/share/icons/hicolor/512x512/apps"',
    'fi',
    '',
    'if [ "$ACTION" = "uninstall" ]; then',
    '  rm -rf "$INSTALL_DIR"',
    '  rm -f "$BIN_LINK" "$DESKTOP_DIR/kaizoku.desktop" "$ICON_DIR/kaizoku.png"',
    '  echo "Uninstalled Kaizoku from $INSTALL_DIR"',
    '  exit 0',
    'fi',
    '',
    'echo "Installing Kaizoku v$APP_VERSION to $INSTALL_DIR..."',
    'TMP_EXTRACT="$(mktemp -d)"',
    'cleanup() { rm -rf "$TMP_EXTRACT"; }',
    'trap cleanup EXIT',
    '',
    'tail -n +"$PAYLOAD_LINE" "$0" | tar -xzf - -C "$TMP_EXTRACT"',
    'rm -rf "$INSTALL_DIR"',
    'mkdir -p "$(dirname "$INSTALL_DIR")" "$(dirname "$BIN_LINK")" "$DESKTOP_DIR" "$ICON_DIR"',
    'mv "$TMP_EXTRACT/$PAYLOAD_FOLDER" "$INSTALL_DIR"',
    'chmod +x "$INSTALL_DIR/kaizoku"',
    'if [ "$(id -u)" -eq 0 ] && [ -e "$INSTALL_DIR/chrome-sandbox" ]; then',
    '  chown root:root "$INSTALL_DIR/chrome-sandbox" || true',
    '  chmod 4755 "$INSTALL_DIR/chrome-sandbox" || true',
    'fi',
    'ln -sf "$INSTALL_DIR/kaizoku" "$BIN_LINK"',
    'if [ -f "$INSTALL_DIR/kaizoku.png" ]; then',
    '  cp "$INSTALL_DIR/kaizoku.png" "$ICON_DIR/kaizoku.png"',
    'fi',
    'cat > "$DESKTOP_DIR/kaizoku.desktop" <<EOF',
    '[Desktop Entry]',
    'Type=Application',
    'Version=$APP_VERSION',
    'Name=Kaizoku',
    'Comment=Stream Anime with Kaizoku Desktop',
    'Exec="$INSTALL_DIR/kaizoku" %U',
    'Icon=$ICON_DIR/kaizoku.png',
    'Terminal=false',
    'Categories=AudioVideo;Video;Player;',
    'StartupWMClass=Kaizoku',
    'StartupNotify=true',
    'EOF',
    'echo "Kaizoku installed! Launch with: $BIN_LINK"',
    'exit 0',
    '__ARCHIVE_BELOW__',
    '',
  ];
  const archiveLine = lines.length;
  return lines.join('\n').replace(placeholder, String(archiveLine));
}

export async function buildLinuxRunInstaller({ tarGzPath, outRunPath, version, rootFolderName }) {
  const header = Buffer.from(buildLinuxRunHeader(version, rootFolderName), 'utf8');
  const payload = await fs.promises.readFile(tarGzPath);
  await fs.promises.writeFile(outRunPath, Buffer.concat([header, payload]), { mode: 0o755 });
  return outRunPath;
}
