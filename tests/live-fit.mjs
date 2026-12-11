import assert from 'node:assert/strict';
import fs from 'node:fs';
import { liveFitMinHeight, liveFitMethods } from '../src/card/live/fit.js';
import { liveMethods } from '../src/card/live.js';

// The picture's height at full width; rounded up so no side bars remain.
assert.equal(liveFitMinHeight(1000, 1920, 1080), 563);
assert.equal(liveFitMinHeight(1600, 1280, 960), 1200, '4:3 camera gets a 4:3 box');
assert.equal(liveFitMinHeight(390, 1080, 1920), 694, 'portrait camera grows the card');
assert.equal(liveFitMinHeight(1000, 0, 0), 0, 'unknown resolution leaves the box alone');
assert.equal(liveFitMinHeight(0, 1920, 1080), 0, 'hidden box leaves the box alone');

function harness(config, box, media, { cardClasses = [] } = {}) {
  const video = { videoWidth: media[0], videoHeight: media[1], style: { objectFit: 'cover' }, listeners: [],
    addEventListener(name) { this.listeners.push(name); } };
  const props = {};
  const wrap = { clientWidth: box[0], clientHeight: box[1], classList: { contains: () => false },
    style: { setProperty(name, value, prio) { props[name] = [value, prio]; } } };
  const card = { classList: { contains: (c) => cardClasses.includes(c) } };
  const ctx = Object.assign(Object.create(liveFitMethods), {
    _config: config,
    _liveFitMinPx: 0,
    shadowRoot: { querySelector: (sel) => (sel === '#eng-wrap' ? wrap : sel === '.card' ? card : null) },
    _go2rtcLive: { video },
  });
  return { ctx, video, wrap, props };
}

{
  // Fixed-height box (e.g. stream_height: 30vh) shorter than the 16:9 picture.
  const h = harness({}, [1000, 300], [1920, 1080]);
  h.ctx._applyLiveFit();
  assert.deepEqual(h.props['min-height'], ['563px', 'important'], 'card grows to the picture height');
  assert.equal(h.video.style.objectFit, 'contain', 'the picture is never cropped');
  assert.equal(h.ctx._liveFitMinHeightCss(), '563px', '_applyCardStyle keeps the same minimum');
  assert.deepEqual(h.video.listeners.sort(), ['loadeddata', 'loadedmetadata', 'resize']);
  // Width change → minimum follows; same width → no rewrite.
  h.wrap.clientWidth = 800; h.ctx._applyLiveFit();
  assert.deepEqual(h.props['min-height'], ['450px', 'important']);
  delete h.props['min-height']; h.ctx._applyLiveFit();
  assert.equal(h.props['min-height'], undefined, 'unchanged minimum is not rewritten');
  assert.equal(h.video.listeners.length, 3, 'listeners are bound once per video');
}
{
  const h = harness({ live_fill_width: false }, [1000, 300], [1920, 1080]);
  h.ctx._liveFitMinPx = 563;
  h.ctx._applyLiveFit();
  assert.deepEqual(h.props['min-height'], ['0', 'important'], 'disabling removes the minimum');
}
{
  const h = harness({}, [1000, 300], [1920, 1080], { cardClasses: ['editor-preview'] });
  h.ctx._applyLiveFit();
  assert.equal(h.props['min-height'], undefined, 'the capped editor preview never grows');
}

// The card's geometry pass must reuse the fill minimum instead of resetting it.
assert.match(fs.readFileSync(new URL('../src/card/layout.js', import.meta.url), 'utf8'),
  /setProperty\('min-height', this\._liveFitMinHeightCss\?\.\(\) \|\| '0', 'important'\)/);

for (const name of ['_setupLiveFit', '_applyLiveFit', '_liveFitMinHeightCss']) {
  assert.equal(typeof liveMethods[name], 'function', `liveMethods must include ${name}`);
}

console.log('Live fill-width tests passed.');
