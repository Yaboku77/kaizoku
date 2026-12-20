import dns from 'node:dns';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import path from 'node:path';

const DEFAULT_REFERER = 'https://megaplay.buzz/';
const DEFAULT_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const MAX_M3U8_BYTES = 4 * 1024 * 1024;
const MAX_REDIRECTS = 5;

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.vtt': 'text/vtt; charset=utf-8',
};

export type DnsLookupFn = (
  hostname: string
) => Promise<Array<{ address: string; family: number }>>;

const defaultDnsLookup: DnsLookupFn = (hostname) =>
  new Promise((resolve, reject) => {
    dns.lookup(hostname, { all: true, verbatim: true }, (err, addresses) => {
      if (err) reject(err);
      else resolve(addresses);
    });
  });

function ipv4ToInt(ip: string): number | null {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  let val = 0;
  for (const part of parts) {
    if (!/^\d+$/.test(part)) return null;
    const n = Number(part);
    if (n < 0 || n > 255) return null;
    val = (val << 8) | n;
  }
  return val >>> 0;
}

export function isPrivateOrDisallowedIp(rawIp: string): boolean {
  const ip = String(rawIp || '')
    .trim()
    .replace(/^\[|\]$/g, '')
    .split('%')[0]
    .toLowerCase();
  const kind = net.isIP(ip);
  if (!kind) return true;

  if (kind === 4) {
    const num = ipv4ToInt(ip);
    if (num === null) return true;
    const a = (num >>> 24) & 0xff;
    const b = (num >>> 16) & 0xff;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT 100.64.0.0/10
    if (a === 169 && b === 254) return true; // Link-local
    if (a === 172 && b >= 16 && b <= 31) return true; // RFC1918
    if (a === 192 && b === 168) return true; // RFC1918
    if (a >= 224) return true; // Multicast & reserved
    return false;
  }

  // IPv6 checks
  if (ip === '::' || ip === '::1') return true;
  if (ip.startsWith('::ffff:')) {
    const mapped = ip.slice('::ffff:'.length);
    if (net.isIP(mapped) === 4) return isPrivateOrDisallowedIp(mapped);
    const hexMatch = mapped.match(/^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i);
    if (hexMatch) {
      const hi = parseInt(hexMatch[1], 16);
      const lo = parseInt(hexMatch[2], 16);
      const dotted = `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
      return isPrivateOrDisallowedIp(dotted);
    }
  }
  const firstWord = parseInt(ip.split(':')[0] || '0', 16);
  if ((firstWord & 0xfe00) === 0xfc00) return true; // fc00::/7 ULA
  if ((firstWord & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
  if ((firstWord & 0xff00) === 0xff00) return true; // ff00::/8 multicast
  return false;
}

export function isAllowedProxyUrl(rawUrl: string): boolean {
  if (!rawUrl || typeof rawUrl !== 'string') return false;
  try {
    const u = new URL(rawUrl);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
    if (u.username || u.password) return false;
    const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, '');
    if (!host || host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) {
      return false;
    }
    if (net.isIP(host)) {
      return !isPrivateOrDisallowedIp(host);
    }
    return true;
  } catch {
    return false;
  }
}

export async function assertSafeProxyTarget(
  rawUrl: string,
  lookupFn: DnsLookupFn = defaultDnsLookup,
  ipBlockedFn: (ip: string) => boolean = isPrivateOrDisallowedIp
): Promise<{ url: URL; address?: string; family?: number }> {
  if (!isAllowedProxyUrl(rawUrl)) {
    throw new Error('Invalid or disallowed proxy target URL');
  }
  const parsed = new URL(rawUrl);
  const host = parsed.hostname.replace(/^\[|\]$/g, '');
  if (net.isIP(host)) {
    if (ipBlockedFn(host)) {
      throw new Error('Disallowed private/loopback upstream address');
    }
    return { url: parsed };
  }
  const resolved = await lookupFn(host);
  if (!resolved.length) {
    throw new Error('DNS lookup returned no addresses');
  }
  for (const entry of resolved) {
    if (ipBlockedFn(entry.address)) {
      throw new Error('Disallowed private/loopback upstream address');
    }
  }
  return { url: parsed, address: resolved[0].address, family: resolved[0].family };
}

export function buildProxyUrl(
  proxyOrigin: string,
  targetUrl: string,
  referer = DEFAULT_REFERER
): string {
  if (!targetUrl || !proxyOrigin) return targetUrl;
  const base = proxyOrigin.replace(/\/$/, '');
  const refParam = referer ? `&referer=${encodeURIComponent(referer)}` : '';
  return `${base}/proxy?url=${encodeURIComponent(targetUrl)}${refParam}`;
}

export function isM3u8Response(url: string, contentType = ''): boolean {
  const ct = contentType.toLowerCase();
  if (ct.includes('mpegurl') || ct.includes('x-mpegurl')) return true;
  try {
    return new URL(url).pathname.toLowerCase().endsWith('.m3u8');
  } catch {
    return url.toLowerCase().includes('.m3u8');
  }
}

export function isVttResponse(url: string, contentType = ''): boolean {
  const ct = contentType.toLowerCase();
  if (ct.includes('text/vtt')) return true;
  try {
    return new URL(url).pathname.toLowerCase().endsWith('.vtt');
  } catch {
    return url.toLowerCase().includes('.vtt');
  }
}

export function rewriteM3u8(
  content: string,
  baseUrl: string,
  referer: string,
  proxyOrigin: string
): string {
  const wrap = (rawUri: string) => {
    try {
      const abs = new URL(rawUri, baseUrl).toString();
      if (!/^https?:\/\//i.test(abs)) return rawUri;
      return buildProxyUrl(proxyOrigin, abs, referer);
    } catch {
      return rawUri;
    }
  };

  return content
    .split(/\r?\n/)
    .map((line) => {
      const trimmed = line.trim();
      if (!trimmed) return line;
      if (trimmed.startsWith('#')) {
        if (!trimmed.includes('URI="')) return line;
        return line.replace(/URI="([^"]+)"/g, (_m, uri: string) => `URI="${wrap(uri)}"`);
      }
      return wrap(trimmed);
    })
    .join('\n');
}

function setCorsHeaders(res: http.ServerResponse): void {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', '*');
  res.setHeader(
    'Access-Control-Expose-Headers',
    'Content-Length, Content-Range, Content-Type, Accept-Ranges'
  );
}

function sendJsonError(res: http.ServerResponse, status: number, message: string): void {
  if (res.headersSent) return;
  setCorsHeaders(res);
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify({ ok: false, message }));
}

function requestUpstreamOnce(
  target: { url: URL; address?: string; family?: number },
  method: string,
  referer: string,
  rangeHeader?: string
): Promise<http.IncomingMessage> {
  return new Promise((resolve, reject) => {
    let refOrigin = 'https://megaplay.buzz';
    try {
      const u = new URL(referer);
      refOrigin = `${u.protocol}//${u.host}`;
    } catch {
      // Keep default origin
    }

    const headers: Record<string, string> = {
      'User-Agent': DEFAULT_USER_AGENT,
      Accept: '*/*',
      'Accept-Encoding': 'identity',
      Referer: referer,
      Origin: refOrigin,
    };
    if (rangeHeader) headers.Range = rangeHeader;

    const isHttps = target.url.protocol === 'https:';
    const transport = isHttps ? https : http;
    const reqOpts: https.RequestOptions = {
      protocol: target.url.protocol,
      hostname: target.url.hostname.replace(/^\[|\]$/g, ''),
      port: target.url.port || (isHttps ? 443 : 80),
      path: `${target.url.pathname}${target.url.search}`,
      method,
      headers,
      timeout: 15000,
    };

    if (target.address) {
      reqOpts.lookup = (_hostname, opts, cb) => {
        if (opts && typeof opts === 'object' && 'all' in opts && opts.all) {
          (cb as unknown as (err: null, addrs: Array<{ address: string; family: number }>) => void)(
            null,
            [{ address: target.address!, family: target.family || 4 }]
          );
        } else {
          cb(null, target.address!, target.family || 4);
        }
      };
    }

    const req = transport.request(reqOpts, (upstreamRes) => {
      resolve(upstreamRes);
    });
    req.on('timeout', () => {
      req.destroy(new Error('Upstream timeout'));
    });
    req.on('error', reject);
    req.end();
  });
}

async function handleProxyRequest(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  reqUrl: URL,
  proxyOrigin: string,
  lookupFn: DnsLookupFn,
  ipBlockedFn: (ip: string) => boolean
): Promise<void> {
  const method = (req.method || 'GET').toUpperCase();
  if (method === 'OPTIONS') {
    setCorsHeaders(res);
    res.statusCode = 204;
    res.end();
    return;
  }
  if (method !== 'GET' && method !== 'HEAD') {
    sendJsonError(res, 405, 'Method not allowed');
    return;
  }

  const targetUrl = reqUrl.searchParams.get('url') || '';
  const referer = reqUrl.searchParams.get('referer')?.trim() || DEFAULT_REFERER;
  const rangeHeader =
    typeof req.headers.range === 'string' ? req.headers.range : undefined;

  let currentUrl = targetUrl;
  let upstreamRes: http.IncomingMessage | null = null;

  try {
    for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
      const safeTarget = await assertSafeProxyTarget(currentUrl, lookupFn, ipBlockedFn);
      const candidate = await requestUpstreamOnce(safeTarget, method, referer, rangeHeader);
      const status = candidate.statusCode || 502;
      if ([301, 302, 303, 307, 308].includes(status)) {
        const loc = candidate.headers.location;
        candidate.resume();
        if (!loc || hop === MAX_REDIRECTS) {
          sendJsonError(res, 502, 'Too many redirects');
          return;
        }
        currentUrl = new URL(loc, currentUrl).toString();
        continue;
      }
      upstreamRes = candidate;
      break;
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Upstream connection failed';
    const status = /disallowed|invalid or disallowed proxy target/i.test(message) ? 400 : 502;
    sendJsonError(res, status, message);
    return;
  }

  if (!upstreamRes) {
    sendJsonError(res, 502, 'Upstream connection failed');
    return;
  }

  const status = upstreamRes.statusCode || 502;
  const rawCt = String(upstreamRes.headers['content-type'] || '');

  if (method === 'HEAD') {
    setCorsHeaders(res);
    res.statusCode = status;
    if (rawCt) res.setHeader('Content-Type', rawCt);
    for (const h of ['content-length', 'accept-ranges']) {
      const v = upstreamRes.headers[h];
      if (v) res.setHeader(h, v);
    }
    upstreamRes.resume();
    res.end();
    return;
  }

  if (status >= 200 && status < 300 && isM3u8Response(currentUrl, rawCt)) {
    const chunks: Buffer[] = [];
    let total = 0;
    try {
      for await (const chunk of upstreamRes) {
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        total += buf.length;
        if (total > MAX_M3U8_BYTES) {
          upstreamRes.destroy();
          sendJsonError(res, 502, 'Playlist exceeds size limit');
          return;
        }
        chunks.push(buf);
      }
      const rawText = Buffer.concat(chunks).toString('utf8');
      const rewritten = rawText.trimStart().startsWith('#EXTM3U')
        ? rewriteM3u8(rawText, currentUrl, referer, proxyOrigin)
        : rawText;
      const body = Buffer.from(rewritten, 'utf8');
      setCorsHeaders(res);
      res.statusCode = 200;
      res.setHeader('Content-Type', 'application/vnd.apple.mpegurl; charset=utf-8');
      res.setHeader('Cache-Control', 'public, max-age=30');
      res.setHeader('Content-Length', String(body.length));
      res.end(body);
    } catch (err) {
      sendJsonError(res, 502, err instanceof Error ? err.message : 'Playlist read failed');
    }
    return;
  }

  setCorsHeaders(res);
  res.statusCode = status;
  if (isVttResponse(currentUrl, rawCt)) {
    res.setHeader('Content-Type', 'text/vtt; charset=utf-8');
  } else if (rawCt) {
    res.setHeader('Content-Type', rawCt);
  } else {
    res.setHeader('Content-Type', 'application/octet-stream');
  }

  for (const h of ['content-length', 'content-range', 'accept-ranges', 'cache-control']) {
    const v = upstreamRes.headers[h];
    if (v) res.setHeader(h, v);
  }

  const abortUpstream = () => {
    upstreamRes?.destroy();
  };
  res.on('close', abortUpstream);
  upstreamRes.on('error', () => {
    if (!res.writableEnded) res.destroy();
  });
  upstreamRes.pipe(res);
}

async function handleStaticRequest(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  reqUrl: URL,
  webRoot: string
): Promise<void> {
  const method = (req.method || 'GET').toUpperCase();
  if (method !== 'GET' && method !== 'HEAD') {
    res.statusCode = 405;
    res.end('Method not allowed');
    return;
  }

  const rootResolved = path.resolve(webRoot);
  let relPath: string;
  try {
    relPath = decodeURIComponent(reqUrl.pathname || '/');
  } catch {
    res.statusCode = 400;
    res.end('Bad Request');
    return;
  }
  if (relPath === '/' || relPath === '') relPath = '/index.html';

  const safeTarget = path.resolve(rootResolved, `.${relPath}`);
  if (safeTarget !== rootResolved && !safeTarget.startsWith(rootResolved + path.sep)) {
    res.statusCode = 403;
    res.end('Forbidden');
    return;
  }

  let filePath = safeTarget;
  try {
    const stat = await fs.promises.stat(filePath);
    if (stat.isDirectory()) {
      filePath = path.join(filePath, 'index.html');
    }
  } catch {
    filePath = path.join(rootResolved, 'index.html');
  }

  try {
    const stat = await fs.promises.stat(filePath);
    const ext = path.extname(filePath).toLowerCase();
    res.statusCode = 200;
    res.setHeader('Content-Type', MIME_TYPES[ext] || 'application/octet-stream');
    res.setHeader('Content-Length', String(stat.size));
    res.setHeader('Cache-Control', 'no-store');
    if (method === 'HEAD') {
      res.end();
      return;
    }
    fs.createReadStream(filePath).pipe(res);
  } catch {
    res.statusCode = 404;
    res.end('Not found');
  }
}

export interface LocalServerHandle {
  origin: string;
  port: number;
  close: () => Promise<void>;
}

export async function startLocalServer(options: {
  webRoot?: string;
  preferredPort?: number;
  lookupFn?: DnsLookupFn;
  ipBlockedFn?: (ip: string) => boolean;
} = {}): Promise<LocalServerHandle> {
  const lookupFn = options.lookupFn || defaultDnsLookup;
  const ipBlockedFn = options.ipBlockedFn || isPrivateOrDisallowedIp;
  const webRoot = options.webRoot ? path.resolve(options.webRoot) : '';
  let origin = '';

  const server = http.createServer((req, res) => {
    const rawTarget = req.url || '/';
    const rawPathOnly = rawTarget.split('?')[0] || '/';
    let decodedRawPath: string;
    try {
      decodedRawPath = decodeURIComponent(rawPathOnly);
    } catch {
      sendJsonError(res, 400, 'Malformed URL');
      return;
    }
    if (decodedRawPath.split(/[\\/]/).includes('..')) {
      res.statusCode = 403;
      res.end('Forbidden');
      return;
    }

    let reqUrl: URL;
    try {
      reqUrl = new URL(rawTarget, origin || 'http://127.0.0.1');
    } catch {
      sendJsonError(res, 400, 'Malformed URL');
      return;
    }

    if (reqUrl.pathname === '/proxy') {
      void handleProxyRequest(req, res, reqUrl, origin, lookupFn, ipBlockedFn);
      return;
    }

    if (webRoot) {
      void handleStaticRequest(req, res, reqUrl, webRoot);
      return;
    }

    sendJsonError(res, 404, 'Not found');
  });

  const listenOnPort = (port: number) =>
    new Promise<number>((resolve, reject) => {
      const onError = (err: Error) => {
        server.off('error', onError);
        reject(err);
      };
      server.once('error', onError);
      server.listen(port, '127.0.0.1', () => {
        server.off('error', onError);
        const addr = server.address();
        resolve(typeof addr === 'object' && addr ? addr.port : port);
      });
    });

  let boundPort: number;
  try {
    boundPort = await listenOnPort(options.preferredPort ?? 0);
  } catch {
    boundPort = await listenOnPort(0);
  }

  origin = `http://127.0.0.1:${boundPort}`;
  return {
    origin,
    port: boundPort,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections?.();
        server.close(() => resolve());
      }),
  };
}
