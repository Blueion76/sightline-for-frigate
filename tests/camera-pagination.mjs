import assert from 'node:assert/strict';
import { normalizeMaxCameras, normalizeMultiviewSettings, multiviewPageInfo } from '../src/helpers.js';
import { multiviewGridPageMethods } from '../src/card/multiview/grid-pages.js';
import { liveViewMethods } from '../src/card/live/view.js';

// The camera limit is configurable and clamped to a safe public range.
assert.equal(normalizeMaxCameras(undefined), 24);
assert.equal(normalizeMaxCameras(''), 24);
assert.equal(normalizeMaxCameras('bogus'), 24);
assert.equal(normalizeMaxCameras(1), 1);
assert.equal(normalizeMaxCameras(12), 12);
assert.equal(normalizeMaxCameras(24), 24);
assert.equal(normalizeMaxCameras(100), 64);
assert.equal(normalizeMaxCameras(0), 1);

// Multiview pagination defaults preserve the previous four-tile behavior.
assert.deepEqual(normalizeMultiviewSettings(undefined), { page_size: 4, pagination: true });
assert.deepEqual(normalizeMultiviewSettings({ page_size: 2, pagination: false }), { page_size: 2, pagination: false });
assert.deepEqual(normalizeMultiviewSettings({ page_size: '' }), { page_size: 4, pagination: true });
assert.equal(normalizeMultiviewSettings({ page_size: 99 }).page_size, 24);
assert.equal(normalizeMultiviewSettings({ page_size: 0 }).page_size, 1);

// Page math: 10 cameras, pages of 4 => 3 pages, and the last page is clamped.
const settings = { page_size: 4, pagination: true };
assert.deepEqual(multiviewPageInfo(10, settings, 0).indices, [0, 1, 2, 3]);
assert.deepEqual(multiviewPageInfo(10, settings, 1).indices, [4, 5, 6, 7]);
assert.deepEqual(multiviewPageInfo(10, settings, 2).indices, [8, 9]);
assert.equal(multiviewPageInfo(10, settings, 99).page, 2);
assert.equal(multiviewPageInfo(10, settings, 99).pages, 3);
assert.equal(multiviewPageInfo(3, settings, 0).pages, 1, 'three cameras must not show a pager');
assert.deepEqual(multiviewPageInfo(10, { page_size: 4, pagination: false }, 1).indices,
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9], 'disabled pagination mounts every camera in one page');

// _setGridPage mounts only when the target page changes and clamps out-of-range input.
{
  let mounts = 0;
  const ctx = {
    _config: { cameras: Array.from({ length: 10 }, () => ({ entity: 'camera.test' })), multiview: settings },
    _viewMode: 'grid',
    _gridPage: 0,
    _gridPageInfo: multiviewGridPageMethods._gridPageInfo,
    _renderGridPager() {},
    async _mountGrid() { mounts++; },
  };
  await multiviewGridPageMethods._setGridPage.call(ctx, 2);
  assert.equal(ctx._gridPage, 2);
  assert.equal(mounts, 1);
  await multiviewGridPageMethods._setGridPage.call(ctx, 99);
  assert.equal(ctx._gridPage, 2, 'out-of-range pages clamp to the last page');
  assert.equal(mounts, 1, 'the same clamped page must not remount players');
  await multiviewGridPageMethods._setGridPage.call(ctx, 1);
  assert.equal(ctx._gridPage, 1);
  assert.equal(mounts, 2);
}

// Active recording playback rebuilds its entries for the new page instead of mounting live streams.
{
  let remounts = 0;
  const ctx = {
    _config: { cameras: Array.from({ length: 10 }, () => ({ entity: 'camera.test' })), multiview: settings },
    _viewMode: 'grid',
    _gridPage: 0,
    _multiPlaybackSession: { entries: [] },
    _gridPageInfo: multiviewGridPageMethods._gridPageInfo,
    _renderGridPager() {},
    async _remountMultiRecordingPage() { remounts++; },
    async _mountGrid() { throw new Error('live grid must not mount during recording playback'); },
  };
  await multiviewGridPageMethods._setGridPage.call(ctx, 1);
  assert.equal(remounts, 1);
  assert.equal(ctx._gridPage, 1);
}

// _mountGrid mounts only the page's camera indices and keeps their global index for clicks.
{
  const oldDocument = globalThis.document;
  const makeEl = (tag) => ({
    tagName: String(tag).toUpperCase(),
    className: '',
    children: [],
    dataset: {},
    style: {},
    innerHTML: '',
    setAttribute(name, value) { this[name] = value; },
    appendChild(child) { this.children.push(child); return child; },
    addEventListener() {},
    querySelector() { return null; },
  });
  const grid = makeEl('div');
  const mounted = [];
  const ctx = {
    _config: {
      cameras: Array.from({ length: 10 }, (_, i) => ({ entity: `camera.cam_${i}`, name: `Cam ${i}` })),
      multiview: settings,
      stream_type: 'webrtc',
    },
    _gridPage: 1,
    shadowRoot: { querySelector: (selector) => selector === '#cam-grid' ? grid : null },
    _clearGrid() { grid.children = []; },
    _mountCameraPlayer(slot, camera) { mounted.push(camera.entity); },
    _isIOSRecordingPlatform() { return false; },
    _gridPageInfo: multiviewGridPageMethods._gridPageInfo,
    _gridPageIndices: multiviewGridPageMethods._gridPageIndices,
    _renderGridPager() {},
    _switchCamera() {},
    _renderCamSwitcher() {},
    _fullscreen() {},
  };
  try {
    globalThis.document = { createElement: makeEl };
    await liveViewMethods._mountGrid.call(ctx);
    assert.deepEqual(mounted, ['camera.cam_4', 'camera.cam_5', 'camera.cam_6', 'camera.cam_7']);
    assert.equal(grid.className, 'cam-grid cams-4');
    assert.deepEqual(grid.children.map(slot => slot.dataset.camIndex), ['4', '5', '6', '7']);

    ctx._gridPage = 2;
    mounted.length = 0;
    await liveViewMethods._mountGrid.call(ctx);
    assert.deepEqual(mounted, ['camera.cam_8', 'camera.cam_9']);
    assert.equal(grid.className, 'cam-grid cams-2');

    // Disabling pagination mounts every configured camera.
    ctx._config.multiview = { page_size: 4, pagination: false };
    ctx._gridPage = 0;
    mounted.length = 0;
    await liveViewMethods._mountGrid.call(ctx);
    assert.equal(mounted.length, 10);
    assert.equal(grid.className, 'cam-grid cams-10');
  } finally {
    if (oldDocument === undefined) delete globalThis.document;
    else globalThis.document = oldDocument;
  }
}

console.log('Camera limit and Multiview pagination test passed.');
