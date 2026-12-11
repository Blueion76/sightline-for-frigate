import assert from 'node:assert/strict';
import { liveWebRtcMethods } from '../src/card/live/webrtc.js';

// Regression: switching camera with the camera tab while two-way audio routes
// live video through go2rtc. _switchCamera() mounts the new camera; before
// negotiation finishes `_engine` is still null, so _showLive() starts a second
// _mountEngine(), which puts the loading placeholder into #engine and waits for
// the in-flight go2rtc mount. The waiting mount used to return the finished
// session's (now detached) <video>, leaving the placeholder on screen forever.

function harness({ liveSrc, activeSrc }) {
  const placeholder = { tagName: 'DIV', parentNode: null };
  const video = { tagName: 'VIDEO', parentNode: null, played: 0, play() { this.played++; return Promise.resolve(); } };
  const slot = {
    children: [placeholder],
    querySelector(sel) { return sel === 'video' ? (this.children.find(n => n.tagName === 'VIDEO') || null) : null; },
    replaceChildren(...nodes) {
      for (const n of this.children) n.parentNode = null;
      this.children = nodes;
      for (const n of nodes) n.parentNode = this;
    },
  };
  placeholder.parentNode = slot;
  let proceeded = false;
  const ctx = Object.assign(Object.create(liveWebRtcMethods), {
    shadowRoot: { querySelector: (sel) => (sel === '#engine' ? slot : null) },
    _go2rtcMountPromise: Promise.resolve(video),
    _go2rtcLive: { video, pc: {}, ws: {}, src: liveSrc },
    _talkStreamName: () => activeSrc,
    _engine: null,
    _renderStreamCtrl() {},
    // Anything past the reuse check means a fresh mount was started.
    _destroyGo2RTCLive() { proceeded = true; throw new Error('fresh mount'); },
  });
  return { ctx, slot, video, placeholder, proceeded: () => proceeded };
}

// Same camera: reuse the session and put its video back in place of the placeholder.
{
  const h = harness({ liveSrc: 'backyard', activeSrc: 'backyard' });
  const result = await h.ctx._mountGo2RTCVideo(null);
  assert.equal(result, h.video, 'waiting mount must return the live video');
  assert.deepEqual(h.slot.children, [h.video], 'live video must replace the loading placeholder');
  assert.equal(h.ctx._engine, h.video, 'engine must point at the live video');
  assert.equal(h.video.played, 1, 'reattached video must resume playback');
  assert.equal(h.proceeded(), false, 'same-camera session must not be torn down');
}

// Video already attached (no competing placeholder): leave the DOM untouched.
{
  const h = harness({ liveSrc: 'backyard', activeSrc: 'backyard' });
  h.slot.replaceChildren(h.video);
  await h.ctx._mountGo2RTCVideo(null);
  assert.deepEqual(h.slot.children, [h.video]);
  assert.equal(h.video.played, 0, 'an attached video must not be restarted');
}

// Different camera: the finished session is stale and must be replaced.
{
  const h = harness({ liveSrc: 'front_door', activeSrc: 'backyard' });
  await assert.rejects(() => h.ctx._mountGo2RTCVideo(null), /fresh mount/);
  assert.equal(h.proceeded(), true, 'a session for another camera must not be reused');
}

console.log('go2rtc remount race regression tests passed.');
