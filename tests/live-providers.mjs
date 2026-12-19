import assert from 'node:assert/strict';
import { liveMethods } from '../src/card/live.js';
import { openMseStream } from '../src/card/live/mse.js';
import { talkMethods } from '../src/card/talk.js';

const tick = () => new Promise(resolve => setImmediate(resolve));
class FakeBuffer extends EventTarget {
  buffered = { length: 0 };
  actions = [];
  appendBuffer(bytes) {
    assert.ok(!this.updating);
    this.updating = true;
    this.actions.push(bytes.byteLength);
  }
  remove(start, end) {
    assert.ok(!this.updating);
    this.updating = true;
    this.actions.push([start, end]);
    this.buffered = { length: 0 };
  }
  finish() { this.updating = false; this.dispatchEvent(new Event('updateend')); }
}
class FakeSource extends Blob {
  static isTypeSupported(type) { return type.includes('avc1') || type.includes('mp4a'); }
  events = new EventTarget();
  addEventListener(...args) { this.events.addEventListener(...args); }
  open() { this.readyState = 'open'; this.events.dispatchEvent(new Event('sourceopen')); }
  addSourceBuffer(type) { this.mime = type; return this.buffer = new FakeBuffer(); }
  constructor() { super(); FakeSource.last = this; }
}
class FakeSocket extends EventTarget {
  static OPEN = 1;
  sent = [];
  constructor(url) { super(); this.url = url; FakeSocket.last = this; }
  send(data) { this.sent.push(JSON.parse(data)); }
  open() { this.readyState = 1; this.dispatchEvent(new Event('open')); }
  message(data) { this.dispatchEvent(new MessageEvent('message', {data})); }
  close() { this.closed = true; this.dispatchEvent(new Event('close')); }
}
class Video extends EventTarget {
  play() { this.paused = false; return Promise.resolve(); }
  pause() { this.paused = true; }
  removeAttribute(key) { delete this[key]; }
  load() {}
}
const saved = new Map(['WebSocket','MediaSource','ManagedMediaSource','location'].map(k => [k, globalThis[k]]));
try {
  globalThis.location = new URL('https://dashboard.example/lovelace/home');
  globalThis.MediaSource = FakeSource;
  globalThis.WebSocket = FakeSocket;
  const cam = { entity:'camera.front', frigate_client_id:'west wing', go2rtc_stream:'Porch & Gate' };
  const requests = [];
  const ctx = {
    ...liveMethods, ...talkMethods,
    _camCache:{}, _config:{}, _activeCam:cam,
    _hass:{ async callWS(req) { requests.push(req); return { path:req.path+'&authSig=synthetic' }; } },
  };
  const sign = () => ctx._signFrigateWsUrl(ctx._go2rtcEndpoint(cam), ctx._talkStreamName(cam));
  let failures = 0;
  const video = new Video();
  const close = openMseStream(video, sign, () => failures++);
  await tick();
  const source = FakeSource.last, ws = FakeSocket.last;
  assert.deepEqual(requests, [{type:'auth/sign_path', path:'/api/frigate/west%20wing/go2rtc/ws/api/ws?src=Porch%20%26%20Gate', expires:300}]);
  assert.equal(ws.url, 'wss://dashboard.example'+requests[0].path+'&authSig=synthetic');
  assert.equal(ws.binaryType, 'arraybuffer');
  ws.open();
  assert.equal(ws.sent.length, 0);
  source.open();
  assert.equal(ws.sent.length, 1);
  assert.equal(ws.sent[0].type, 'mse');
  assert.match(ws.sent[0].value, /avc1.*mp4a/);
  assert.doesNotMatch(ws.sent[0].value, /hvc1|opus/);
  const mime = 'video/mp4; codecs="avc1.640029,mp4a.40.2"';
  ws.message(JSON.stringify({type:'mse', value:mime}));
  assert.equal(source.mime, mime);
  ws.message(new ArrayBuffer(12));
  ws.message(new ArrayBuffer(18));
  assert.deepEqual(source.buffer.actions, [12]);
  source.buffer.finish();
  assert.deepEqual(source.buffer.actions, [12,18]);
  source.buffer.buffered = {length:1, start:()=>0, end:()=>40};
  video.currentTime = 1;
  source.buffer.finish();
  assert.equal(video.currentTime, 39.5);
  assert.deepEqual(source.buffer.actions, [12,18,[0,25]]);
  source.buffer.finish();
  ws.message(new ArrayBuffer(8*1024*1024+1));
  assert.equal(failures, 1);
  assert.ok(ws.closed && video.paused && !video.src);
  close();
  assert.equal(failures, 1, 'cleanup does not trigger a second fallback');

  // Safari-style managed source opens first. Explicit teardown must not fall back.
  globalThis.ManagedMediaSource = FakeSource;
  const managed = new Video();
  const stop = openMseStream(managed, sign, () => failures++);
  await tick();
  assert.ok(managed.disableRemotePlayback);
  assert.equal(managed.srcObject, FakeSource.last);
  FakeSource.last.open();
  FakeSocket.last.open();
  assert.equal(FakeSocket.last.sent.length, 1);
  stop();
  assert.equal(managed.srcObject, null);
  assert.equal(failures, 1);

  const last = FakeSocket.last;
  const cancel = openMseStream(new Video(), sign, () => failures++);
  cancel();
  await tick();
  assert.equal(FakeSocket.last, last, 'camera switch during auth cannot open a stale socket');
  delete globalThis.ManagedMediaSource;
  delete globalThis.MediaSource;
  openMseStream(new Video(), sign, () => failures++);
  await tick();
  assert.equal(failures, 2, 'unsupported browsers fall back without opening a socket');
  assert.equal(FakeSocket.last, last);
  await assert.rejects(ctx._signFrigateWsUrl('wss://elsewhere.example/api/frigate/ws', 'demo'));
} finally {
  for (const [key, value] of saved) {
    if (value === undefined) delete globalThis[key];
    else globalThis[key] = value;
  }
}

// Older HA WebRTC versions discard muted audio tracks, newer ones retain them.
for (const hasAudio of [false, true]) {
  const video = new Video();
  video.srcObject = { getAudioTracks: () => hasAudio ? [{}] : [] };
  const player = { localName: 'ha-camera-stream', muted:true };
  let remounts = 0;
  const card = { _engine:player, _liveAudioEnabled:false, _findVideo:()=>video,
    shadowRoot:{querySelector:()=>({})}, _renderStreamCtrl(){},
    _mountCameraPlayer() { remounts++; },
  };
  liveMethods._toggleLiveAudio.call(card);
  assert.equal(player.muted, false);
  assert.equal(remounts, hasAudio ? 0 : 1);
  liveMethods._toggleLiveAudio.call(card);
  assert.equal(player.muted, true);
  assert.equal(remounts, hasAudio ? 0 : 1);
}

// Only the current camera can fall back after an in-flight negotiation fails.
{
  let rejectMount, mounts = 0, fallbacks = 0;
  const slot = {};
  const card = { ...liveMethods, _config:{two_way_audio:true}, _activeCam:{entity:'camera.porch'},
    _liveGeneration:1, _viewMode:'single', shadowRoot:{querySelector:()=>slot},
    _resetLiveZoom(){}, _go2rtcEndpoint:()=>true, _talkStreamName:()=>'porch',
    _mountCameraPlayer(){ fallbacks++; },
    _mountGo2RTCVideo(){ mounts++; return new Promise((_,reject)=>{rejectMount=reject;}); },
  };
  const first = card._mountEngine();
  assert.equal(card._mountEngine(), first);
  assert.equal(mounts, 1);
  ++card._liveGeneration;
  rejectMount(new Error('previous camera'));
  await first;
  assert.equal(fallbacks, 0);
}
console.log('Live provider, audio, queue and cancellation tests passed.');
