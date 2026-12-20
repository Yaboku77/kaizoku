import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import { resolveStrmcxSource, strmcxDiscoveryScript, strmcxSkipMarker } from '../src/components/strmcxPlayer.ts';

const source = { server: 'Kaizoku 2', type: 'sub', url: 'https://strm.cx/stream/anilist/21/1/ssub' };

function discovery({ json, resources = [], tags = [] }) {
  let tick, now = 550, count = 0;
  const messages = [];
  const script = { textContent: JSON.stringify(json) };
  const context = {
    location: new URL(source.url),
    URL, Date: { now: () => now },
    document: {
      baseURI: source.url,
      querySelectorAll(selector) {
        if (selector === 'track') return tags;
        if (selector.startsWith('script')) return [script];
        return [];
      },
    },
    performance: { getEntriesByType: () => resources.map(name => ({ name })) },
    window: { ReactNativeWebView: { postMessage: message => messages.push(JSON.parse(message)) } },
    setInterval(callback) { tick = callback; count++; },
    clearInterval() { tick = null; },
  };
  vm.runInNewContext(strmcxDiscoveryScript, context);
  vm.runInNewContext(strmcxDiscoveryScript, context);
  assert.equal(count, 1);
  for (let i = 0; tick && i < 10; i++) { now += 150; tick(); }
  assert.ok(messages.length <= 1);
  return messages[0];
}

test('discovers session HLS, captions and markers and sends them to the shared player', () => {
  const msg = discovery({ json: { session: {
    source: { url: 'https://media.example/master.m3u8?x=1', subtitles: [
      { url: '/en.vtt', label: 'English' }, { file: '/es.vtt', label: 'Spanish' },
      { file: '/tiles.vtt', kind: 'thumbnails' },
    ] },
    markers: [{ type: 'op', start: 0, end: 85 }, { kind: 'outro', startTime: 1310, endTime: 1400 }],
  } }, resources: ['https://media.example/720p.m3u8', 'https://strm.cx/en.vtt'] });
  assert.equal(msg.type, 'strmcx_source');
  const direct = resolveStrmcxSource(source, msg.payload, (url, ref) => {
    assert.equal(ref, source.url);
    return 'proxy:' + url;
  });
  assert.equal(direct.m3u8, 'proxy:https://media.example/master.m3u8?x=1');
  assert.equal(direct.tracks.length, 2);
  assert.equal(direct.tracks[0].file, 'proxy:https://strm.cx/en.vtt');
  assert.equal(direct.tracks[1].label, 'Spanish');
  assert.deepEqual(direct.intro, { start: 0, end: 85 });
  assert.deepEqual(direct.outro, { start: 1310, end: 1400 });
});

test('resource timing and track tags work even when the browser loaded media before injection', () => {
  const msg = discovery({
    resources: ['https://media.example/master.m3u8', 'https://media.example/low.m3u8'],
    tags: [{ src: '/en.vtt', label: 'English' }],
  });
  assert.equal(msg.payload.url, 'https://media.example/master.m3u8');
  assert.equal(msg.payload.tracks[0].label, 'English');
  assert.equal(discovery({ resources: ['https://media.example/poster.jpg'] }), undefined);
});

test('preserves the browser-rendered WebVTT when the provider page is released', async () => {
  const vtt = 'WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nA & B\n';
  const config = {
    id: 'strmcx-stream',
    textContent: JSON.stringify({
      src: 'https://cdn.example/master.m3u8',
      src_type: 'application/vnd.apple.mpegurl',
      tracks: [{ file: 'https://cdn.example/asset.jpeg', label: 'English' }],
    }),
  };
  let tick, message, now = 1000, reads = 0;
  const blob = { src: 'blob:https://strm.cx/temporary', kind: 'subtitles', label: 'English' };
  vm.runInNewContext(strmcxDiscoveryScript, {
    window: { ReactNativeWebView: { postMessage: raw => { message = JSON.parse(raw); } } },
    location: new URL(source.url), URL, Date: { now: () => now },
    document: {
      baseURI: source.url,
      querySelectorAll: selector => selector === 'track' ? [blob] : selector.startsWith('script') ? [config] : [],
    },
    fetch: async () => { reads++; return { text: async () => vtt }; },
    performance: { getEntriesByType: () => [] },
    setInterval(callback) { tick = callback; }, clearInterval() {},
  });
  tick();
  assert.equal(message, undefined);
  await new Promise(resolve => setImmediate(resolve));
  now += 450;
  tick();
  const direct = resolveStrmcxSource(source, message.payload, url => 'proxy:' + url);
  assert.equal(reads, 1);
  assert.equal(direct.tracks.length, 1);
  assert.equal(direct.tracks[0].file, 'data:text/vtt;charset=utf-8,' + encodeURIComponent(vtt));
});

test('ignores invalid URLs, broken intervals and unexpected player pages', () => {
  const proxy = url => url;
  assert.equal(resolveStrmcxSource(source, { url: 'https://127.0.0.1/file.m3u8' }, proxy), null);
  assert.equal(resolveStrmcxSource({ ...source, url: 'https://other.example/' }, { url: 'https://cdn.example/file.m3u8' }, proxy), null);
  const intro = { start: 0, end: 55 };
  const direct = resolveStrmcxSource({ ...source, intro }, {
    url: 'https://cdn.example/file.m3u8', intro: { start: 100, end: 50 }, tracks: [{ file: 'javascript:foo' }],
  }, proxy);
  assert.deepEqual(direct.intro, intro);
  assert.deepEqual(direct.tracks, []);
});

test('offers a skip only inside a known interval and clamps the ending to this stream duration', () => {
  const intro = { start: 28.783, end: 118.783 };
  const outro = { start: 1387.996, end: 1500 };
  assert.equal(strmcxSkipMarker(10, 1478, intro, outro), null);
  assert.deepEqual(strmcxSkipMarker(30, 1478, intro, outro), { text: 'Skip Intro', time: 118.783 });
  assert.equal(strmcxSkipMarker(118.783, 1478, intro, outro), null);
  assert.deepEqual(strmcxSkipMarker(1430, 1478, intro, outro), { text: 'Skip Outro', time: 1478 });
  assert.equal(strmcxSkipMarker(1478, 1478, intro, outro), null);
  assert.equal(strmcxSkipMarker(50, 1478, null, null), null);
});
