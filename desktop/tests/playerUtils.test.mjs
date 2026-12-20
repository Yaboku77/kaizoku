import assert from 'node:assert/strict';
import test from 'node:test';
import {
  clampMiniPosition,
  collectAvailableServers,
  computeAccountPopoverPosition,
  formatClock,
  isEditableElement,
  isProgressCompleted,
  normalizeServerAlias,
  pickSourceFromWatchData,
} from '../src/renderer/playerUtils.ts';

test('normalizes legacy and provider server aliases uniformly', () => {
  assert.equal(normalizeServerAlias('MegaPlay'), 'Kaizoku 1');
  assert.equal(normalizeServerAlias('HD-2'), 'Kaizoku 1');
  assert.equal(normalizeServerAlias('strm.cx (embed)'), 'Kaizoku 2');
  assert.equal(normalizeServerAlias('netanime'), 'Kaizoku 3');
  assert.equal(normalizeServerAlias('hardsub'), 'Hard Sub');
});

test('selects preferred servers, respects audio track rules, and skips failed servers', () => {
  const data = {
    ok: true,
    episode: { hasSub: true, hasDub: true },
    servers: [
      { id: '1', name: 'Kaizoku 1', type: 'sub' },
      { id: '2', name: 'Kaizoku 2', type: 'sub' },
      { id: '3', name: 'Hard Sub', type: 'sub' },
      { id: '4', name: 'Kaizoku 1', type: 'dub' },
      { id: '5', name: 'Kaizoku 3', type: 'dub' },
    ],
    sources: [
      { server: 'Kaizoku 1', type: 'sub', url: 'https://a/1.m3u8', m3u8: 'http://proxy/1.m3u8' },
      { server: 'Kaizoku 2', type: 'sub', url: 'https://strm.cx/stream/anilist/1/1/ssub', m3u8: null },
      { server: 'Hard Sub', type: 'sub', url: 'https://strm.cx/stream/anilist/1/1/hsub', m3u8: null },
      { server: 'Kaizoku 1', type: 'dub', url: 'https://a/dub.m3u8', m3u8: 'http://proxy/dub.m3u8' },
      { server: 'Kaizoku 3', type: 'dub', url: 'https://na/dub.m3u8', m3u8: 'https://na/dub.m3u8' },
    ],
  };

  assert.deepEqual(collectAvailableServers(data, 'sub'), ['Kaizoku 1', 'Kaizoku 2', 'Hard Sub']);
  assert.deepEqual(collectAvailableServers(data, 'dub'), ['Kaizoku 1', 'Kaizoku 3']);

  const pickedDub = pickSourceFromWatchData(data, {
    desiredServer: 'Hard Sub',
    wantType: 'dub',
  });
  assert.equal(pickedDub?.server, 'Kaizoku 1');
  assert.equal(pickedDub?.type, 'dub');

  const failed = new Set(['kaizoku 1']);
  const failoverDub = pickSourceFromWatchData(data, {
    desiredServer: 'Kaizoku 1',
    wantType: 'dub',
    failedServers: failed,
  });
  assert.equal(failoverDub?.server, 'Kaizoku 3');
});

test('formats playback clocks, detects completed progress, and clamps miniplayer bounds', () => {
  assert.equal(formatClock(0), '0:00');
  assert.equal(formatClock(65), '1:05');
  assert.equal(formatClock(3661), '1:01:01');
  assert.equal(isProgressCompleted(1436, 1440), true);
  assert.equal(isProgressCompleted(600, 1440), false);

  assert.deepEqual(clampMiniPosition(-50, 9999, 1280, 720, 280, 158, 16), {
    x: 16,
    y: 546,
  });

  assert.equal(isEditableElement({ tagName: 'INPUT' }), true);
  assert.equal(isEditableElement({ tagName: 'DIV', isContentEditable: true }), true);
  assert.equal(isEditableElement({ tagName: 'BUTTON' }), false);
});

test('anchors account popover directly to the clicked profile icon and clamps inside viewport', () => {
  // Desktop top-bar profile icon sits near the end of the left-middle nav pill (e.g. x=560..596)
  const topAnchored = computeAccountPopoverPosition({
    anchorRect: { left: 560, top: 18, right: 596, bottom: 54, width: 36, height: 36 },
    popoverWidth: 264,
    popoverHeight: 220,
    winWidth: 1440,
    winHeight: 800,
    isSideNav: false,
  });
  // Right edge of popover (left + 264) aligns directly with profile button right edge (596)
  assert.equal(topAnchored.left, 596 - 264);
  assert.equal(topAnchored.top, 64);

  // Near left edge clamps safely inside left margin
  const clampedLeft = computeAccountPopoverPosition({
    anchorRect: { left: 40, top: 18, right: 76, bottom: 54, width: 36, height: 36 },
    popoverWidth: 264,
    popoverHeight: 220,
    winWidth: 1280,
    winHeight: 800,
    isSideNav: false,
  });
  assert.equal(clampedLeft.left, 12);

  // Side rail anchors cleanly to the right of the side-rail profile icon
  const sideAnchored = computeAccountPopoverPosition({
    anchorRect: { left: 16, top: 730, right: 56, bottom: 770, width: 40, height: 40 },
    popoverWidth: 264,
    popoverHeight: 220,
    winWidth: 1280,
    winHeight: 800,
    isSideNav: true,
  });
  assert.equal(sideAnchored.left, 66);
  assert.equal(sideAnchored.top, 770 - 220);
});
