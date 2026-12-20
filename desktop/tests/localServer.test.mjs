import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  assertSafeProxyTarget,
  buildProxyUrl,
  isAllowedProxyUrl,
  isM3u8Response,
  isPrivateOrDisallowedIp,
  isVttResponse,
  rewriteM3u8,
  startLocalServer,
} from '../src/main/localServer.ts';

test('blocks private, loopback, link-local, CGNAT, and multicast IPs while allowing public IPs', () => {
  for (const blocked of [
    '127.0.0.1',
    '10.0.0.5',
    '172.16.0.1',
    '172.31.255.254',
    '192.168.1.10',
    '169.254.169.254',
    '100.64.0.1',
    '0.0.0.0',
    '224.0.0.1',
    '::1',
    '::',
    'fe80::1',
    'fc00::1',
    '::ffff:127.0.0.1',
    '::ffff:7f00:1',
  ]) {
    assert.equal(isPrivateOrDisallowedIp(blocked), true, `${blocked} must be blocked`);
  }

  for (const allowed of ['1.1.1.1', '8.8.8.8', '172.32.0.1', '2606:4700:4700::1111']) {
    assert.equal(isPrivateOrDisallowedIp(allowed), false, `${allowed} must be allowed`);
  }
});

test('validates proxy URLs and protects against DNS rebinding to private IPs', async () => {
  assert.equal(isAllowedProxyUrl('https://cdn.example/video/master.m3u8'), true);
  assert.equal(isAllowedProxyUrl('http://localhost:8080/a.m3u8'), false);
  assert.equal(isAllowedProxyUrl('https://printer.local/a.m3u8'), false);
  assert.equal(isAllowedProxyUrl('file:///etc/passwd'), false);
  assert.equal(isAllowedProxyUrl('https://user:pass@cdn.example/a.m3u8'), false);

  await assert.rejects(
    assertSafeProxyTarget('https://rebind.example/stream.m3u8', async () => [
      { address: '127.0.0.1', family: 4 },
    ]),
    /Disallowed/
  );

  const safe = await assertSafeProxyTarget('https://cdn.example/stream.m3u8', async () => [
    { address: '93.184.216.34', family: 4 },
  ]);
  assert.equal(safe.address, '93.184.216.34');
});

test('rewrites master playlists, variant URIs, encryption keys, and relative segments', () => {
  const proxyOrigin = 'http://127.0.0.1:43829';
  const baseUrl = 'https://cdn.example/anime/ep1/master.m3u8?token=abc';
  const referer = 'https://megaplay.buzz/stream/1';

  const input = [
    '#EXTM3U',
    '#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="subs",NAME="English",URI="../subs/en.vtt"',
    '#EXT-X-KEY:METHOD=AES-128,URI="https://keys.example/k.bin"',
    '#EXT-X-STREAM-INF:BANDWIDTH=2400000,RESOLUTION=1920x1080',
    '1080/index.m3u8',
    '',
  ].join('\n');

  const out = rewriteM3u8(input, baseUrl, referer, proxyOrigin);
  assert.ok(
    out.includes(
      `URI="${buildProxyUrl(proxyOrigin, 'https://cdn.example/anime/subs/en.vtt', referer)}"`
    )
  );
  assert.ok(
    out.includes(
      `URI="${buildProxyUrl(proxyOrigin, 'https://keys.example/k.bin', referer)}"`
    )
  );
  assert.ok(
    out.includes(
      buildProxyUrl(proxyOrigin, 'https://cdn.example/anime/ep1/1080/index.m3u8', referer)
    )
  );
  assert.equal(isM3u8Response('https://cdn.example/master.m3u8?x=1', ''), true);
  assert.equal(isVttResponse('https://cdn.example/en.vtt?x=1', ''), true);
});

test('localServer serves static files, blocks traversal, and handles proxy preflight/errors', async () => {
  const tmpWeb = fs.mkdtempSync(path.join(os.tmpdir(), 'kaizoku-web-'));
  fs.writeFileSync(path.join(tmpWeb, 'index.html'), '<h1>Kaizoku</h1>', 'utf8');
  fs.writeFileSync(path.join(tmpWeb, 'desktop-overlay.js'), 'console.log(1);', 'utf8');

  const srv = await startLocalServer({ webRoot: tmpWeb });
  try {
    const htmlRes = await fetch(`${srv.origin}/index.html`);
    assert.equal(htmlRes.status, 200);
    assert.equal(await htmlRes.text(), '<h1>Kaizoku</h1>');

    const requestStatus = (rawPath) =>
      new Promise((resolve, reject) => {
        const req = http.request(
          { host: '127.0.0.1', port: srv.port, path: rawPath, method: 'GET' },
          (res) => {
            res.resume();
            resolve(res.statusCode);
          }
        );
        req.on('error', reject);
        req.end();
      });

    assert.equal(await requestStatus('/%2e%2e/package.json'), 403);
    assert.equal(await requestStatus('/../package.json'), 403);

    const optRes = await fetch(`${srv.origin}/proxy`, { method: 'OPTIONS' });
    assert.equal(optRes.status, 204);
    assert.equal(optRes.headers.get('access-control-allow-origin'), '*');

    const badProxyRes = await fetch(
      `${srv.origin}/proxy?url=${encodeURIComponent('http://127.0.0.1:80/secret')}`
    );
    assert.equal(badProxyRes.status, 400);

    // Verify end-to-end m3u8 rewriting using an isolated local upstream test server
    const upstream = http.createServer((req, res) => {
      if (req.url === '/master.m3u8') {
        res.writeHead(200, { 'Content-Type': 'application/vnd.apple.mpegurl' });
        res.end('#EXTM3U\nseg1.ts\n');
      } else {
        res.writeHead(200, { 'Content-Type': 'video/mp2t' });
        res.end('TSDATA');
      }
    });
    await new Promise((resolve) => upstream.listen(0, '127.0.0.1', resolve));
    const upAddr = upstream.address();
    try {
      const proxiedSrv = await startLocalServer({
        lookupFn: async () => [{ address: '127.0.0.1', family: 4 }],
        ipBlockedFn: () => false,
      });
      try {
        const target = `http://cdn.upstream.example:${upAddr.port}/master.m3u8`;
        const m3u8Res = await fetch(
          `${proxiedSrv.origin}/proxy?url=${encodeURIComponent(target)}&referer=${encodeURIComponent('https://megaplay.buzz/')}`
        );
        assert.equal(m3u8Res.status, 200);
        const body = await m3u8Res.text();
        assert.ok(body.includes(`${proxiedSrv.origin}/proxy?url=`));
        assert.ok(body.includes(encodeURIComponent(`http://cdn.upstream.example:${upAddr.port}/seg1.ts`)));

        const segLine = body.split('\n').find((l) => l.includes('seg1.ts'));
        assert.ok(segLine);
        const segRes = await fetch(segLine);
        assert.equal(segRes.status, 200);
        assert.equal(await segRes.text(), 'TSDATA');
      } finally {
        await proxiedSrv.close();
      }
    } finally {
      upstream.closeAllConnections?.();
      await new Promise((resolve) => upstream.close(resolve));
    }
  } finally {
    await srv.close();
    fs.rmSync(tmpWeb, { recursive: true, force: true });
  }
});
