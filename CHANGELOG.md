# Changelog

## Unreleased

- Replaced the fixed four-camera cap with `max_cameras` (default 24, range 1–64). Added paginated Multiview: `multiview.page_size` (default 4) limits how many live players mount per page, and `multiview.pagination` adds Previous/Next controls and clickable page dots when more cameras are configured. Disable pagination to mount every configured camera in one grid. The visual editor exposes all three options, and the grid supports more than four cameras.
- Live now supports MSE through the Frigate integration, with individual Home Assistant fallback for each camera.
- Added a live speaker toggle for Home Assistant camera streams and fixed competing mounts during camera switches.
- Multiview stacks below 500 pixels by default. Use `stack_on_mobile` and `grid_columns` to change the layout.
- Added live pinch zoom, pan, double-tap and full-width sizing. The visual editor exposes the new options.
- Escaped Frigate and configuration values in rendered text and attributes.
- Kept timeline thumbnails aligned during slow scrolling and duration bars visible at the edges. Added accessible labels for favorites and review actions.

## 1.2.0

- `hidden_tabs` now accepts `live`, and the visual editor has a matching **Live** checkbox. With Live hidden, the card starts on `default_tab` (or the first visible tab), and "Back" buttons and reaching LIVE on the timeline return to the last visible media tab (for example **Back to Clips**) instead of a Live view with no navigation button. At least one tab always remains visible; hiding every tab keeps Live. With Live hidden, Reviews and Clips rest on their newest item instead of a live stream: on first load, page refresh, switching tabs and after **Back**, the newest review or retained clip is loaded paused in the player (without a Back button) and the timeline is centered on it. The timeline's **Jump to now** button becomes **Jump to latest** and returns to that newest item. Multiview keeps its live grid.

## 1.1.6

- Restored the dedicated fullscreen button on desktop single-camera Live. It fullscreens the existing `#eng-wrap` WebRTC wrapper without replacing the stream, remains available in Multiview, stays hidden for iOS live MediaStreams, and avoids duplicating the native fullscreen control on single-camera recorded playback.
- Added `default_view: multiview` as the public startup option for multi-camera cards and exposed it as **Multiview (all cameras)** in the visual editor. Existing `default_view: grid` configurations remain supported as a backward-compatible alias.
- Fixed Multiview-to-single-camera live handoff so clicking a camera tab no longer races an old-camera engine mount against the selected camera. The selected camera now becomes active first and receives one authoritative live-engine remount, preventing a connected-but-black single live player.

## 1.1.5

### Timeline and calendar reliability

- Reworked the timeline calendar control around a real `input[type="date"]` positioned directly over the visible calendar button. iOS/Safari/WKWebView keeps the direct native-input gesture path instead of forwarding a tap to an offscreen input.
- Added a desktop Chromium path that opens the native calendar with `showPicker()` from the trusted mouse click; Enter/Space keyboard activation is supported as well.
- Fixed cold-start calendar initialization so null/zero timeline placeholders are not interpreted as Unix epoch time. The picker now opens on Today instead of Dec 31, 1969 / Jan 1, 1970 before the timeline has finished starting.
- Refreshes the native date input from the current timeline focus before pointer, touch, focus, and delegated calendar activation so the picker always opens on the date currently under the playhead.
- Selecting a calendar date is now a complete navigation action: Sightline preserves the current timeline span/zoom, starts the selected day at local midnight, exits LIVE-follow mode, invalidates stale playback/data work, and immediately seeks/plays the continuous recording at the fixed playhead without requiring a second timeline click.
- Historical navigation displays the selected date beside the calendar icon and returns to the compact icon-only control on Today. The label follows scrubbing and recorded playback across day boundaries.
- Hardened desktop timeline panning so a drag can begin directly on a detection thumbnail/event marker after a 4px movement threshold while a stationary click still opens the event. The synthetic click after a real drag is suppressed.
- Preserved timeline legend filtering through the refactor so clicking a detection class filters the timeline and clicking the active class again returns to All.
- Replaced factor-based +/- timeline zoom with discrete scales: `1m`, `5m`, `10m`, `30m`, `45m`, `1h`, `3h`, `6h`, `12h`, and `24h`.
- Fixed recorded-playback synchronization on Windows/Chromium: the media decoder clock now translates the visible timeline window by the same fractional delta as playback, keeping the fixed playhead, `HH:MM:SS` pill, time scale, recording rail, detections, and thumbnails on the same wall-clock timestamp instead of allowing the label to advance independently.
- Fixed desktop Multiview timeline mouse dragging after opening a clip and returning to Live. Timeline pointer/mouse/touch/wheel listeners now share one abortable lifecycle, and returning from full-card playback explicitly refreshes that binding set so the track cannot be left with a `mousedown` handler but no active `mousemove`/`mouseup` transport.
- Fixed excess blank space when opening a clip from Multiview on wide/workstation dashboards. Full-card playback is now an explicit responsive visibility state: timeline/media/grid panes cannot be resurrected by a resize pass, the stale synchronized Multiview column height is removed while playback is active, and the compact one-pane layout is fully restored back to Multiview afterward.
- Unified Multiview clip playback so clips selected from the Clips browser, Reviews, or the timeline temporarily replace the entire player workspace instead of opening inside only the camera tile that produced the event. Back to Multiview restores the original grid.
- Fixed the wide-workstation Clips side-panel edge case where a visibly mounted Multiview grid could briefly disagree with `_viewMode`. Full-player playback now recognizes the rendered grid as a fallback, so side-panel clip selection still replaces the entire Multiview player and returns to the grid afterward.

### Live audio and two-way audio

- Fixed microphone discovery for privacy-restricted browsers that return an empty `enumerateDevices()` list before permission is granted. Talk remains eligible when `getUserMedia()` is supported, and the real permission request remains authoritative.
- Added an explicit live-audio speaker control for go2rtc WebRTC streams so inbound camera audio can be unmuted from a direct user gesture instead of depending on browser-native video controls.
- Preserved Sightline's existing Home Assistant Frigate integration same-origin go2rtc WebSocket proxy, two-way-audio session lifecycle, disconnect timeout, and camera-bound talk behavior.

### Source architecture and maintainability

- Refactored the card into focused domain modules while preserving the existing Lovelace configuration, Frigate API behavior, Home Assistant authentication/proxy behavior, DOM hooks, playback routes, and user-facing feature set.
- Split the previous catch-all implementations into dedicated `data/`, `live/`, `media/`, `playback/`, `talk/`, and `timeline/` modules with small composition entry points.
- Renamed the internal `multi-recording-*` implementation to the clearer `multiview/` domain and separated Multiview core state, controller logic, player synchronization, media-browser behavior, and timeline UI.
- Replaced constructor-wide inline state assignments with a documented `initializeCardState()` module so mutable lifecycle state is defined in one place.
- Moved playback workspace/grid presentation policy into `ui/playback-layout.js` instead of patching `_enter()`, `_showLive()`, and `_renderTimeline()` after class composition.
- Removed the side-effect `multi-recording-init.js` / version-specific patch-layer architecture and now compose method groups declaratively in `SightlineCard.js`, eliminating override chains that previously allowed one click handler to bypass another.
- Split the visual editor into dedicated configuration serialization, entity/registry discovery, and rendering modules instead of a single large methods file with post-class prototype patches.
- Extracted the large shell stylesheet from the DOM renderer into `styles/shell.js`, keeping rendering code focused on structure while preserving CSS cascade order and visual behavior.
- Added an explicit build manifest shared by the HACS build and architecture validation. Every runtime `src/**/*.js` module must be present in the manifest and duplicate entries are rejected.
- Added architecture regression checks that prohibit post-composition prototype patching, verify intentional method ownership/order, and ensure source modules cannot accidentally work in ESM tests while being omitted from the generated HACS bundle.

### Validation

- Expanded regression coverage for cold-start date initialization, direct-hit iOS date selection, trusted-click desktop picker activation, one-step calendar playback, selected-date labeling, timeline span preservation, Chromium media-clock synchronization, legend filtering, microphone pre-permission discovery, live-audio unmute, desktop event-card dragging/click suppression, Multiview behavior, responsive layouts, media browsing, discrete timeline scales, and source/build architecture.
- `npm run verify` remains the release gate: it rebuilds `dist/sightline-for-frigate.js`, validates the source/HACS bundle, and runs the complete regression suite.

## 1.1.4

- Replaced the timeline's custom calendar popover with the browser's native system date picker behavior.
- Made Clips, Recordings, and Reviews lists responsive scroll containers on phone, tablet, and workstation layouts instead of forcing a fixed four-row height.
- Fixed Clips/Recordings/Reviews as the configured default tab on wide dashboards so the Live pane is measured and kept mounted from the first paint.
- Made workstation and medium-width layouts derive their grid columns from the panes that are actually enabled.
- Disabling the timeline now removes the timeline column completely and lets Live and the media browser expand into the freed space instead of leaving a blank gap.
- Added regression coverage for native timeline date selection, responsive media scrolling, Clips-first startup, and timeline-disabled layouts.

## 1.1.3

- Fixed repeated timeline calendar navigation after scrubbing or recorded playback.
- Date selection now cancels stale wheel-settle/data timers and invalidates in-flight timeline loads before applying the new date.
- Active single-camera and synchronized Multiview recording clocks are stopped before a calendar jump so they cannot move the timeline back to the previous scrub position.
- Added regression coverage for selecting multiple dates after scrubbing while preserving the current zoom level.

## 1.1.2

- Fixed timeline calendar date selection so it preserves the current timeline zoom/span instead of expanding the viewport to the full selected day.
- Timeline date navigation now leaves LIVE-follow mode and begins the selected date at local midnight when no explicit time range is involved.
- Added regression coverage for media From/To time filtering, including selected-date ranges, date-only midnight bounds, and overnight time ranges.

## 1.1.1

- Fixed Multiview Clips so every configured camera is queried over the same Clips browser time range instead of only the active camera receiving the full range.
- Stabilized the Multiview camera filter so all configured cameras remain available even before each camera has returned a clip.
- Fixed desktop clip playback opened from Multiview so workstation layout rules cannot squeeze the player beside the timeline or media browser.
- Reduced the size of the Back to Live / Back to Multiview playback control.

## 1.1.0

- Added configurable startup tab (`live`, `clips`, `recordings`, or `reviews`).
- Added per-camera filtering for Clips, Recordings, and Reviews when using Multiview.
- Added a responsive desktop/workstation layout with persistent Live, Timeline, and Media panes.
- Added Multiview synchronized continuous-recording playback and timeline seeking.
- Added a configurable timeline thumbnail size and improved event thumbnail rendering.
- Added an explicit Back to Live / Back to Multiview control while recorded media is playing.

## 1.0.0

- Initial Sightline for Frigate release.
