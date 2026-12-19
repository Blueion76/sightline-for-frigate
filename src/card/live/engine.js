/**
 * Live engine mounting and teardown for HA camera streams and go2rtc.
 *
 * Methods are composed onto SightlineCard.prototype; method names are kept
 * stable so existing card behavior and tests remain unchanged.
 */
import { openMseStream } from './mse.js';

export const liveEngineMethods = {
_unmountEngine() {
    ++this._liveGeneration;
    this._liveZoomDragCleanup?.();
    this._liveZoomGesture = null;
    this._pendingLiveMount = null;
    this._go2rtcMountPromise = null;
    if (this._talkMic || this._talkSpeaking || this._talkMicReadyPromise) this._stopTalk(false);
    else this._destroyGo2RTCLive();
    ++this._liveFsRecoverySeq;
    if (this._liveFsCleanup) {
      try { this._liveFsCleanup(); } catch (_) {}
      this._liveFsCleanup = null;
    }
    // Never leave the visual iOS fullscreen shell behind when the live engine
    // is intentionally unmounted (camera switch, playback, card teardown).
    const wrap=this.shadowRoot?.querySelector('#eng-wrap');
    if(wrap){
      wrap.classList.remove('live-pseudo-fullscreen');
      wrap.querySelector('.live-fs-exit')?.remove();
    }
    this._livePseudoFullscreen=false;
    this._removeLiveFsMirror();
    const engine = this.shadowRoot?.querySelector('#engine');
    this._closeMse(engine);
    if (engine) engine.replaceChildren();
    this._engine = null;
    this._applyLiveFit?.();
  },

_closeMse(slot) {
    if (!slot?._closeMse) return;
    slot._closeMse();
    delete slot._closeMse;
  },

_clearGrid() {
    const grid = this.shadowRoot?.querySelector('#cam-grid');
    if (!grid) return;
    for (const slot of grid.children) this._closeMse(slot);
    grid.replaceChildren();
  },

// A tile owns only its own socket. A failed stream can fall back independently,
// leaving the remaining tiles, labels and fullscreen controls in place.
_mountCameraPlayer(slot, camera, grid = false, useMse = false) {
    this._closeMse(slot);
    const player = document.createElement(useMse ? 'video' : 'ha-camera-stream');
    player.controls = !grid;
    player.muted = grid || !this._liveAudioEnabled;
    player.style.cssText = 'width:100%;height:100%;display:block;object-fit:contain' +
      (grid ? ';pointer-events:none' : '');
    if (useMse) {
      player.autoplay = true;
      player.playsInline = true;
    } else {
      const stateObj = this._streamStateObj(camera.entity);
      if (!stateObj) {
        if (!grid) {
          slot.textContent = 'Camera entity unavailable';
          this._engine = null;
          this._renderStreamCtrl();
        }
        return;
      }
      player.hass = this._hass;
      player.stateObj = stateObj;
    }
    if (grid) {
      slot.querySelector('video, ha-camera-stream')?.remove();
      slot.prepend(player);
    } else {
      slot.replaceChildren(player);
      this._engine = player;
      this._wireLiveFsNudge(player);
      this._renderStreamCtrl();
    }
    if (useMse) {
      const sign = () => this._signFrigateWsUrl(this._go2rtcEndpoint(camera), this._talkStreamName(camera));
      slot._closeMse = openMseStream(player, sign, () => {
        if (player.parentNode === slot) this._mountCameraPlayer(slot, camera, grid);
      });
    }
  },

_mountEngine() {
    const slot = this.shadowRoot.querySelector('#engine');
    const camera = this._activeCam;
    if (!slot || !camera?.entity || this._viewMode === 'grid' || this._playing) return;
    // Coalesce Live / camera-tab requests while the first is still signing.
    const pending = this._pendingLiveMount;
    if (pending?.camera === camera && pending.slot === slot) return pending.promise;
    const promise = this._startLiveEngine(slot, camera, this._liveGeneration).finally(() => {
      if (this._pendingLiveMount?.promise === promise) this._pendingLiveMount = null;
    });
    this._pendingLiveMount = { camera, slot, promise };
    return promise;
  },

async _startLiveEngine(slot, camera, generation) {
    const entity = camera.entity;
    // A different camera starts unzoomed; remounting the same camera (Talk,
    // returning from playback, iOS fullscreen recovery) keeps the framing.
    if (this._liveZoomEntity !== entity) { this._liveZoomEntity = entity; this._resetLiveZoom(); }
    this._closeMse(slot);
    slot.innerHTML = '<div class="ph skel-stream"></div>';
    this._engine = null;

    if (this._config.stream_type === 'mse' && !this._talkSpeaking) {
      this._mountCameraPlayer(slot, camera, false, true);
      return;
    }

    // When two-way audio is enabled and a go2rtc source is configured, use the
    // same Frigate-proxied go2rtc WebRTC session for video, camera audio and microphone send.
    // This mirrors Advanced Camera Card's VideoRTC architecture and avoids a
    // second talkback peer competing with the live player.
    if (this._config.two_way_audio && this._talkStreamName() && this._go2rtcEndpoint()) {
      try {
        // If Talk is being started or is already active, never create a
        // receive-only peer while the microphone acquisition is in flight.
        // On iOS this can race a render/remount and permanently leave the
        // successful peer with no sendonly audio transceiver.
        if (this._talkSpeaking && this._talkMicReadyPromise) {
          try { await this._talkMicReadyPromise; } catch (_) {}
        }
        if (generation !== this._liveGeneration) return;
        await this._mountGo2RTCVideo(this._talkSpeaking ? this._talkMic : null);
        return;
      } catch (e) {
        if (generation !== this._liveGeneration) return;
        console.warn('[Frigate] go2rtc live provider failed, falling back to HA camera stream', e);
        this._destroyGo2RTCLive();
      }
    }

    this._mountCameraPlayer(slot, camera);
  }
};
