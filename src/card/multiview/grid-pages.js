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
    const dots = Array.from({ length: info.pages }, (_, index) => {
      const active = index === info.page;
      const first = index * info.size + 1;
      const last = Math.min(total, (index + 1) * info.size);
      const range = `cameras ${first}–${last}`;
      return `<button class="grid-page-dot${active ? ' active' : ''}" type="button" data-grid-page="${index}" aria-label="Page ${index + 1} of ${info.pages}: ${range}"${active ? ' aria-current="page"' : ''} title="${first === last ? `Camera ${first}` : `Cameras ${first}–${last}`}"></button>`;
    }).join('');
    el.innerHTML = `
      <button class="grid-page-btn" type="button" data-grid-page="${info.page - 1}" ${prev ? '' : 'disabled'} aria-label="Previous camera page">‹</button>
      <span class="grid-page-dots" role="group" aria-label="Multiview pages">${dots}</span>
      <button class="grid-page-btn" type="button" data-grid-page="${info.page + 1}" ${next ? '' : 'disabled'} aria-label="Next camera page">›</button>`;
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
