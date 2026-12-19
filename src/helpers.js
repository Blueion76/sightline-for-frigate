/** Shared stateless helpers used by card, timeline and camera modules. */
import { LABEL_COLORS, PALETTE, TIMELINE_GLYPHS } from './constants.js';

// Shared stateless helpers used across card modules.

// Escape a value for interpolation into HTML text or a double-quoted attribute.
// Every value that originates from Frigate (labels, sub_labels, face names,
// zones, review titles, event/camera ids) or from card config must pass through
// this before it is placed into an innerHTML template string.
const HTML_ESCAPES = { '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' };
export function escapeHtml(value) { return String(value ?? '').replace(/[&<>"']/g, ch => HTML_ESCAPES[ch]); }

export function cap(s) { return s ? s.charAt(0).toUpperCase() + s.slice(1) : s; }

export function parseWs(r) { if (typeof r === 'string') { try { return JSON.parse(r); } catch(_) { return []; } } return r; }

export function labelColor(l) { if (!l) return '#ff9f0a'; if (LABEL_COLORS[l]) return LABEL_COLORS[l]; let h=0; for (const c of l) h=(h*31+c.charCodeAt(0))>>>0; return PALETTE[h%PALETTE.length]; }

export function timelineGlyph(label) {
  const key=String(label||'motion').toLowerCase();
  const icon=TIMELINE_GLYPHS[key] || TIMELINE_GLYPHS.motion;
  return `<ha-icon icon="${icon}" aria-hidden="true"></ha-icon>`;
}

export function mkCamState() { return { clientId:'frigate', cam:'', events:[], recordings:[], recordingsLoaded:false, recordingsRangeStart:null, recordingsRangeEnd:null, recordingsLoadedAt:0, reviews:[], kept:[], filterLabels:[], filterFaces:[], filterZones:[], filterLabelNames:{}, filterZoneNames:{}, filterMetaLoaded:false, filterMetaLoading:false, filterMetaLoadedAt:0, discovered:false }; }

export const MEDIA_TABS = ['live','clips','recordings','reviews'];
export const MEDIA_TAB_LABELS = { live:'Live', clips:'Clips', recordings:'Recordings', reviews:'Reviews' };

/**
 * Normalize `hidden_tabs` and `default_tab` together. Any tab, including Live,
 * may be hidden, but at least one tab always stays visible: if every tab is
 * hidden, Live is restored. The startup tab is the requested tab when it is
 * visible, otherwise the first visible tab in navigation order.
 */
export function normalizeMediaTabs(hiddenIn, defaultIn) {
  let hidden = Array.isArray(hiddenIn) ? [...new Set(hiddenIn.map(String).filter(t => MEDIA_TABS.includes(t)))] : [];
  if (hidden.length >= MEDIA_TABS.length) hidden = hidden.filter(t => t !== 'live');
  const visible = MEDIA_TABS.filter(t => !hidden.includes(t));
  const requested = String(defaultIn || '');
  const defaultTab = visible.includes(requested) ? requested : visible[0];
  return { hidden_tabs: hidden, default_tab: defaultTab };
}

export function camDisplayName(c) { return c.name || (c.entity||'').replace(/^camera\./,'').replace(/_/g,' '); }

export const DEFAULT_MAX_CAMERAS = 24;
export const HARD_MAX_CAMERAS = 64;
export const DEFAULT_MULTIVIEW_PAGE_SIZE = 4;
export const MAX_MULTIVIEW_PAGE_SIZE = 24;

/** Normalize the configurable camera limit. Out-of-range values are clamped. */
export function normalizeMaxCameras(value) {
  if (value === '' || value == null) return DEFAULT_MAX_CAMERAS;
  const n = Math.round(Number(value));
  if (!Number.isFinite(n)) return DEFAULT_MAX_CAMERAS;
  return Math.max(1, Math.min(HARD_MAX_CAMERAS, n));
}

/** Normalize the paginated Multiview settings while preserving the defaults. */
export function normalizeMultiviewSettings(value) {
  const source = (value && typeof value === 'object') ? value : {};
  const rawPageSize = source.page_size;
  const pageSize = (rawPageSize === '' || rawPageSize == null) ? NaN : Math.round(Number(rawPageSize));
  return {
    page_size: Number.isFinite(pageSize)
      ? Math.max(1, Math.min(MAX_MULTIVIEW_PAGE_SIZE, pageSize))
      : DEFAULT_MULTIVIEW_PAGE_SIZE,
    pagination: source.pagination !== false,
  };
}

/**
 * Resolve the current Multiview page. With pagination disabled the entire
 * camera list is returned as a single page so every configured camera mounts.
 */
export function multiviewPageInfo(totalIn, settingsIn, pageIn) {
  const total = Math.max(0, Math.floor(Number(totalIn) || 0));
  const settings = normalizeMultiviewSettings(settingsIn);
  if (!settings.pagination) {
    return {
      page: 0,
      pages: 1,
      size: Math.max(1, total),
      start: 0,
      end: total,
      indices: Array.from({ length: total }, (_, i) => i),
    };
  }
  const size = settings.page_size;
  const pages = Math.max(1, Math.ceil(total / size));
  const page = Math.min(Math.max(0, Math.floor(Number(pageIn) || 0)), pages - 1);
  const start = page * size;
  const end = Math.min(total, start + size);
  return {
    page,
    pages,
    size,
    start,
    end,
    indices: Array.from({ length: Math.max(0, end - start) }, (_, i) => start + i),
  };
}
