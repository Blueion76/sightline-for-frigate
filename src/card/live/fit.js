/**
 * Fill-width sizing for the single-camera live video.
 *
 * The live box is always the full card/column width; its height comes from the
 * aspect ratio or an explicit stream_height / drag height. When that height is
 * shorter than the picture at full width (fixed stream_height, drag-resize, an
 * aspect_ratio that does not match the camera), `object-fit: contain` shrinks
 * the picture and leaves black bars on the sides. With `live_fill_width`
 * (default on) the box instead gets a minimum height equal to the picture's
 * height at full width, so the card grows taller and the whole picture spans
 * the width. The video is never cropped. A box that is already taller (an
 * explicit larger stream_height) is left alone.
 *
 * Fullscreen and the dashboard editor preview have a fixed box that cannot
 * grow, so they keep the plain contain fit.
 *
 * Methods are composed onto SightlineCard.prototype.
 */

/**
 * Minimum box height (px) for the picture to span the full width, or 0 when
 * the size is unknown. Rounded up so rounding never reintroduces side bars.
 */
export function liveFitMinHeight(boxW, videoW, videoH) {
  if (!(boxW > 0 && videoW > 0 && videoH > 0)) return 0;
  return Math.ceil(boxW * videoH / videoW);
}

export const liveFitMethods = {
_liveFillWidthEnabled() {
    return this._config?.live_fill_width !== false;
  },

_liveFitVideo() {
    return this._go2rtcLive?.video || this._findVideo?.(this._engine) || null;
  },

/** The box cannot grow in fullscreen or in the editor's capped preview. */
_liveFitBoxFixed(wrap) {
    const root = this.shadowRoot;
    if (root?.fullscreenElement === wrap) return true;
    if (typeof document !== 'undefined' && document.fullscreenElement === wrap) return true;
    if (wrap.classList?.contains('live-pseudo-fullscreen')) return true;
    const card = root?.querySelector('.card');
    return !!(card?.classList?.contains('editor-preview') || this._isEditorPreview?.());
  },

/**
 * The min-height the live box should currently have ('0' when none). Also used
 * by _applyCardStyle so its geometry pass does not undo the fill.
 */
_liveFitMinHeightCss() {
    return this._liveFitMinPx > 0 ? `${this._liveFitMinPx}px` : '0';
  },

/** Recompute the fill for the current live video and box width. */
_applyLiveFit() {
    const wrap = this.shadowRoot?.querySelector('#eng-wrap');
    if (!wrap) return;
    const video = this._liveFitVideo();
    if (video) {
      this._bindLiveFit(video);
      // Never crop: undo any older cover fit and keep the whole picture visible.
      if (video.style.objectFit !== 'contain') video.style.objectFit = 'contain';
    }
    const minPx = (video && this._liveFillWidthEnabled() && !this._liveFitBoxFixed(wrap))
      ? liveFitMinHeight(wrap.clientWidth, Number(video.videoWidth), Number(video.videoHeight))
      : 0;
    if (minPx === this._liveFitMinPx) return;
    this._liveFitMinPx = minPx;
    wrap.style.setProperty('min-height', this._liveFitMinHeightCss(), 'important');
  },

/** Re-fit whenever the stream's own resolution becomes known or changes. */
_bindLiveFit(video) {
    if (!video || video._sightlineLiveFitBound) return;
    video._sightlineLiveFitBound = true;
    const update = () => { if (this._liveFitVideo() === video) this._applyLiveFit(); };
    for (const ev of ['loadedmetadata', 'loadeddata', 'resize']) {
      try { video.addEventListener(ev, update, { passive: true }); } catch (_) {}
    }
  },

/**
 * Re-fit when the live box changes size (card width, drag-resize, entering or
 * leaving fullscreen). The min-height depends only on the width, which does
 * not depend on the height, so this cannot feed back into itself.
 */
_setupLiveFit() {
    const wrap = this.shadowRoot?.querySelector('#eng-wrap');
    if (!wrap || wrap._liveFitWired) return;
    wrap._liveFitWired = true;
    this._liveFitMinPx = -1; // force the first pass to write the new element
    if (typeof ResizeObserver === 'function') {
      const ro = new ResizeObserver(() => this._applyLiveFit());
      ro.observe(wrap);
      wrap._liveFitObserver = ro;
    }
    if (!this._liveFitFsBound) {
      this._liveFitFsBound = true;
      if (typeof document !== 'undefined') document.addEventListener('fullscreenchange', () => this._applyLiveFit());
    }
    this._applyLiveFit();
  },
};
