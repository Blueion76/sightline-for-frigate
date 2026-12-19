/**
 * Pinch-to-zoom and pan for the single-camera live view.
 *
 * The transform is applied to `#engine`, which hosts whichever live player is
 * active (go2rtc <video> or <ha-camera-stream>), so the zoom survives player
 * remounts such as starting Talk. Positions are stored as fractions of the
 * player size and applied with percentage translations, so resizing the card or
 * entering fullscreen keeps the same framing without recomputation.
 *
 * Gestures:
 * - touch: two-finger pinch zooms around the fingers; one finger pans while
 *   zoomed (at 1x it scrolls the page as before); double-tap toggles zoom.
 * - desktop: trackpad pinch / Ctrl+wheel zooms around the cursor (Safari via
 *   gesture events); mouse drag pans while zoomed.
 * - the "N× ✕" pill resets to 1x. Switching cameras resets the zoom.
 *
 * Methods are composed onto SightlineCard.prototype.
 */

export const LIVE_ZOOM_MIN = 1;
export const LIVE_ZOOM_MAX = 6;
const LIVE_ZOOM_DOUBLE_TAP = 2.5;
const LIVE_ZOOM_TAP_MS = 300;
const LIVE_ZOOM_TAP_SLOP = 0.03; // fraction of the player size
const LIVE_ZOOM_CLICK_GUARD_MS = 400;
const LIVE_ZOOM_IGNORE = '#viewer, .stream-resize-grip, .live-fs-exit, .status-overlay, .live-zoom-reset, button';

/**
 * Keep the zoomed content covering the whole player: with transform-origin at
 * the top-left, translation (as a fraction of the player) must lie in [1-s, 0].
 */
export function liveZoomClamp(view) {
  const scale = Math.max(LIVE_ZOOM_MIN, Math.min(LIVE_ZOOM_MAX, Number(view?.scale) || 1));
  if (scale <= 1.01) return { scale: 1, tx: 0, ty: 0 };
  const lo = 1 - scale;
  const clamp = (v) => Math.max(lo, Math.min(0, Number.isFinite(v) ? v : 0));
  return { scale, tx: clamp(view.tx), ty: clamp(view.ty) };
}

/**
 * Zoom `view` to `nextScale`, keeping the content point that was under
 * `anchor` (player fractions, before the change) under `target` afterwards.
 * With target === anchor this is a plain zoom-about-a-point.
 */
export function liveZoomAround(view, nextScale, anchor, target = anchor) {
  const s0 = view.scale || 1;
  const px = (anchor.x - view.tx) / s0;
  const py = (anchor.y - view.ty) / s0;
  const scale = Math.max(LIVE_ZOOM_MIN, Math.min(LIVE_ZOOM_MAX, nextScale));
  return liveZoomClamp({ scale, tx: target.x - px * scale, ty: target.y - py * scale });
}

export const liveZoomMethods = {
_liveZoomEnabled() {
    return this._config?.live_zoom !== false;
  },

_liveZoomState() {
    if (!this._liveZoom) this._liveZoom = { scale: 1, tx: 0, ty: 0 };
    return this._liveZoom;
  },

_applyLiveZoom(view) {
    const next = liveZoomClamp(view);
    this._liveZoom = next;
    const root = this.shadowRoot;
    const engine = root?.querySelector('#engine');
    const zoomed = next.scale > 1;
    const transform = zoomed
      ? `translate(${(next.tx * 100).toFixed(4)}%, ${(next.ty * 100).toFixed(4)}%) scale(${next.scale.toFixed(4)})`
      : '';
    for (const el of [engine, this._liveFsMirror]) {
      if (!el) continue;
      el.style.transformOrigin = zoomed ? '0 0' : '';
      el.style.transform = transform;
    }
    const wrap = root?.querySelector('#eng-wrap');
    if (wrap) wrap.classList.toggle('live-zoomed', zoomed);
    const pill = root?.querySelector('#live-zoom-reset');
    if (pill) {
      pill.hidden = !zoomed;
      const label = pill.querySelector('span');
      if (label) label.textContent = `${next.scale.toFixed(1)}×`;
    }
  },

_resetLiveZoom() {
    this._liveZoomGesture = null;
    this._applyLiveZoom({ scale: 1, tx: 0, ty: 0 });
  },

/** Client coordinates → fractions of the player box. */
_liveZoomPoint(wrap, clientX, clientY) {
    const r = wrap.getBoundingClientRect();
    return {
      x: r.width ? (clientX - r.left) / r.width : 0,
      y: r.height ? (clientY - r.top) / r.height : 0,
    };
  },

_liveZoomTargetOk(wrap, target) {
    if (!this._liveZoomEnabled() || !wrap) return false;
    if (target?.closest?.(LIVE_ZOOM_IGNORE)) return false;
    const engine = wrap.querySelector('#engine');
    return !!engine && engine.style.display !== 'none';
  },

_setupLiveZoom() {
    const wrap = this.shadowRoot?.querySelector('#eng-wrap');
    if (!wrap || wrap._liveZoomWired) return;
    if (!this._liveZoomEnabled()) { this._resetLiveZoom(); return; }
    wrap.classList.add('live-zoom-enabled');
    wrap._liveZoomWired = true;

    if (!wrap.querySelector('#live-zoom-reset')) {
      const pill = document.createElement('button');
      pill.type = 'button';
      pill.id = 'live-zoom-reset';
      pill.className = 'live-zoom-reset';
      pill.hidden = true;
      pill.title = 'Reset zoom';
      pill.setAttribute('aria-label', 'Reset zoom');
      pill.innerHTML = '<span>1.0×</span><b aria-hidden="true">✕</b>';
      pill.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); this._resetLiveZoom(); });
      wrap.appendChild(pill);
    }

    // A pan/pinch must not also count as a click on the video (which can
    // pause a live stream in some browsers) or on card controls.
    // The window is short so a gesture that produced no click cannot swallow a
    // later, deliberate tap (for example on the reset pill).
    wrap.addEventListener('click', (e) => {
      const until = this._liveZoomSuppressClick;
      this._liveZoomSuppressClick = false;
      if (!until || Date.now() > until || e.target?.closest?.('.live-zoom-reset')) return;
      e.preventDefault(); e.stopPropagation();
    }, true);
    const suppressClick = () => { this._liveZoomSuppressClick = Date.now() + LIVE_ZOOM_CLICK_GUARD_MS; };

    const pt = (t) => this._liveZoomPoint(wrap, t.clientX, t.clientY);
    const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
    const dist = (a, b) => {
      const r = wrap.getBoundingClientRect();
      return Math.hypot((a.x - b.x) * r.width, (a.y - b.y) * r.height);
    };

    // ── touch ──────────────────────────────────────────────────────────────
    let lastTap = null;
    const beginTouch = (e) => {
      const touches = [...e.touches];
      const view = { ...this._liveZoomState() };
      if (touches.length >= 2) {
        const a = pt(touches[0]), b = pt(touches[1]);
        this._liveZoomGesture = { kind: 'pinch', view, d0: dist(a, b) || 1, m0: mid(a, b), moved: true };
        suppressClick();
      } else if (touches.length === 1) {
        const p = pt(touches[0]);
        this._liveZoomGesture = { kind: 'pan', view, p0: p, moved: false, t0: Date.now() };
      }
    };

    wrap.addEventListener('touchstart', (e) => {
      if (!this._liveZoomTargetOk(wrap, e.target)) { this._liveZoomGesture = null; return; }
      beginTouch(e);
      if (e.touches.length >= 2) e.preventDefault();
    }, { passive: false });

    wrap.addEventListener('touchmove', (e) => {
      const g = this._liveZoomGesture;
      if (!g) return;
      const touches = [...e.touches];
      if (g.kind === 'pinch' && touches.length >= 2) {
        e.preventDefault();
        const a = pt(touches[0]), b = pt(touches[1]);
        const scale = g.view.scale * (dist(a, b) / g.d0);
        this._applyLiveZoom(liveZoomAround(g.view, scale, g.m0, mid(a, b)));
      } else if (g.kind === 'pan' && touches.length === 1) {
        const p = pt(touches[0]);
        const dx = p.x - g.p0.x, dy = p.y - g.p0.y;
        if (Math.hypot(dx, dy) > LIVE_ZOOM_TAP_SLOP) g.moved = true;
        // At 1x a one-finger drag keeps scrolling the dashboard.
        if (g.view.scale <= 1) return;
        e.preventDefault();
        if (g.moved) suppressClick();
        this._applyLiveZoom({ scale: g.view.scale, tx: g.view.tx + dx, ty: g.view.ty + dy });
      }
    }, { passive: false });

    const endTouch = (e) => {
      const g = this._liveZoomGesture;
      if (!g) return;
      if (g.kind === 'pinch' || (g.moved && g.view.scale > 1)) {
        suppressClick();
        lastTap = null;
      }
      if (e.touches.length > 0 && e.type !== 'touchcancel') {
        beginTouch(e);
        this._liveZoomGesture.moved = true;
        return;
      }
      this._liveZoomGesture = null;
      if (e.type !== 'touchend' || g.kind !== 'pan' || g.moved || Date.now() - g.t0 > LIVE_ZOOM_TAP_MS) {
        lastTap = null;
        return;
      }
      const now = Date.now();
      if (lastTap && now - lastTap.at < LIVE_ZOOM_TAP_MS
          && Math.hypot(g.p0.x - lastTap.p.x, g.p0.y - lastTap.p.y) < LIVE_ZOOM_TAP_SLOP * 3) {
        lastTap = null;
        e.preventDefault();
        suppressClick();
        const view = this._liveZoomState();
        this._applyLiveZoom(view.scale > 1
          ? { scale: 1, tx: 0, ty: 0 }
          : liveZoomAround(view, LIVE_ZOOM_DOUBLE_TAP, g.p0));
      } else {
        lastTap = { at: now, p: g.p0 };
      }
    };
    wrap.addEventListener('touchend', endTouch, { passive: false });
    wrap.addEventListener('touchcancel', endTouch, { passive: false });

    // ── desktop: trackpad pinch / Ctrl+wheel ───────────────────────────────
    wrap.addEventListener('wheel', (e) => {
      if (!e.ctrlKey || !this._liveZoomTargetOk(wrap, e.target)) return;
      e.preventDefault();
      const view = this._liveZoomState();
      const unit = e.deltaMode === 1 ? 16 : (e.deltaMode === 2 ? 400 : 1);
      const factor = Math.exp(-e.deltaY * unit * 0.01);
      const p = this._liveZoomPoint(wrap, e.clientX, e.clientY);
      this._applyLiveZoom(liveZoomAround(view, view.scale * factor, p));
    }, { passive: false });

    // Safari (macOS) reports trackpad pinches as non-standard gesture events.
    // iOS also fires them alongside touches; the touch path owns those.
    let gestureView = null, gestureAnchor = null;
    wrap.addEventListener('gesturestart', (e) => {
      if (this._liveZoomGesture || !this._liveZoomTargetOk(wrap, e.target)) { gestureView = null; return; }
      e.preventDefault();
      gestureView = { ...this._liveZoomState() };
      gestureAnchor = this._liveZoomPoint(wrap, e.clientX, e.clientY);
    });
    wrap.addEventListener('gesturechange', (e) => {
      if (!gestureView || this._liveZoomGesture) return;
      e.preventDefault();
      this._applyLiveZoom(liveZoomAround(gestureView, gestureView.scale * (Number(e.scale) || 1), gestureAnchor));
    });
    wrap.addEventListener('gestureend', () => { gestureView = null; });

    // ── desktop: drag to pan while zoomed ──────────────────────────────────
    wrap.addEventListener('mousedown', (e) => {
      if (e.button !== 0 || this._liveZoomState().scale <= 1 || !this._liveZoomTargetOk(wrap, e.target)) return;
      e.preventDefault();
      const view = { ...this._liveZoomState() };
      const p0 = this._liveZoomPoint(wrap, e.clientX, e.clientY);
      let moved = false;
      wrap.classList.add('live-zoom-dragging');
      const move = (ev) => {
        const p = this._liveZoomPoint(wrap, ev.clientX, ev.clientY);
        const dx = p.x - p0.x, dy = p.y - p0.y;
        if (!moved && Math.hypot(dx, dy) > 0.005) moved = true;
        if (moved) this._applyLiveZoom({ scale: view.scale, tx: view.tx + dx, ty: view.ty + dy });
      };
      const up = () => {
        window.removeEventListener('mousemove', move);
        window.removeEventListener('mouseup', up);
        window.removeEventListener('blur', up);
        this._liveZoomDragCleanup = null;
        wrap.classList.remove('live-zoom-dragging');
        if (moved) suppressClick();
      };
      this._liveZoomDragCleanup = up;
      window.addEventListener('blur', up);
      window.addEventListener('mousemove', move);
      window.addEventListener('mouseup', up);
    });

    // Re-apply the current zoom to the freshly rendered shell.
    this._applyLiveZoom(this._liveZoomState());
  },
};
