/**
 * Multiview pagination. Only the cameras on the active page mount live
 * players, which keeps large camera lists bounded and lets dashboards opt into
 * larger pages when their hardware can handle them.
 */
import { multiviewPageInfo } from '../../helpers.js';

export const multiviewGridPageMethods = {
  _gridPageInfo() {
    return multiviewPageInfo(
      this._config?.cameras?.length || 0,
      this._config?.multiview,
      this._gridPage,
    );
  },

  _gridPageIndices() {
    return this._gridPageInfo().indices;
  },

  _renderGridPager() {
    const el = this.shadowRoot?.querySelector?.('#grid-pager');
    if (!el) return;
    const total = this._config?.cameras?.length || 0;
    const info = this._gridPageInfo();
    const paginated = this._config?.multiview?.pagination !== false;
    const show = this._viewMode === 'grid' && paginated && info.pages > 1;
    el.hidden = !show;
    if (!show) {
      el.innerHTML = '';
      return;
    }
    const prev = info.page > 0;
    const next = info.page < info.pages - 1;
    el.innerHTML = `
      <button class="grid-page-btn" type="button" data-grid-page="${info.page - 1}" ${prev ? '' : 'disabled'} aria-label="Previous camera page">‹ Prev</button>
      <span class="grid-page-label">Page ${info.page + 1} of ${info.pages} · Cameras ${info.start + 1}–${info.end} of ${total}</span>
      <button class="grid-page-btn" type="button" data-grid-page="${info.page + 1}" ${next ? '' : 'disabled'} aria-label="Next camera page">Next ›</button>`;
  },

  async _setGridPage(requested) {
    const info = this._gridPageInfo();
    const target = Math.min(Math.max(0, Math.floor(Number(requested) || 0)), info.pages - 1);
    if (target === info.page) {
      this._renderGridPager();
      return;
    }
    this._gridPage = target;
    if (this._viewMode !== 'grid') {
      this._renderGridPager();
      return;
    }
    if (this._multiPlaybackSession) {
      await this._remountMultiRecordingPage?.();
      this._renderGridPager();
      return;
    }
    await this._mountGrid();
  },
};
