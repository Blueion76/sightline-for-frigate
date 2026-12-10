import assert from 'node:assert/strict';
import { liveZoomClamp, liveZoomAround, liveZoomMethods, LIVE_ZOOM_MAX } from '../src/card/live/zoom.js';
import { liveMethods } from '../src/card/live.js';

const close=(a,b,msg)=>assert.ok(Math.abs(a-b)<1e-9,`${msg}: ${a} !== ${b}`);

// Clamp: 1x is always the identity framing; zoomed content must keep covering
// the player (translation within [1-s, 0]); scale is bounded.
assert.deepEqual(liveZoomClamp({scale:1,tx:-.3,ty:.2}),{scale:1,tx:0,ty:0});
assert.deepEqual(liveZoomClamp({scale:.5,tx:0,ty:0}),{scale:1,tx:0,ty:0});
assert.deepEqual(liveZoomClamp({scale:2,tx:.4,ty:-3}),{scale:2,tx:0,ty:-1});
assert.equal(liveZoomClamp({scale:50,tx:0,ty:0}).scale,LIVE_ZOOM_MAX);
assert.deepEqual(liveZoomClamp({scale:NaN}),{scale:1,tx:0,ty:0});

// Zooming about a point keeps that content point fixed under the fingers.
{
  const anchor={x:.25,y:.75};
  const v=liveZoomAround({scale:1,tx:0,ty:0},2,anchor);
  close(v.scale,2,'scale');
  close(anchor.x,v.tx+.25*v.scale,'x stays under anchor');
  close(anchor.y,v.ty+.75*v.scale,'y stays under anchor');
}
// Zooming about the centre is symmetric.
{
  const v=liveZoomAround({scale:1,tx:0,ty:0},4,{x:.5,y:.5});
  close(v.tx,-1.5,'centre tx'); close(v.ty,-1.5,'centre ty');
}
// A pinch whose midpoint moves also pans; the result stays clamped.
{
  const v=liveZoomAround({scale:2,tx:-.5,ty:-.5},2,{x:.5,y:.5},{x:.9,y:.5});
  close(v.tx,-.1,'midpoint drag pans'); close(v.ty,-.5,'vertical unchanged');
  const edge=liveZoomAround({scale:2,tx:-.5,ty:-.5},2,{x:.5,y:.5},{x:5,y:.5});
  close(edge.tx,0,'pan clamps at the left edge');
}

// Applying a zoom styles the live engine (and iOS fullscreen mirror) and
// shows the reset pill; resetting restores the untouched player.
{
  const mkEl=()=>({style:{},classList:{set:new Set(),toggle(c,on){on?this.set.add(c):this.set.delete(c);}}});
  const engine=mkEl(), wrap=mkEl(), mirror=mkEl();
  const label={textContent:''};
  const pill={hidden:true,querySelector:()=>label};
  const ctx=Object.assign(Object.create(liveZoomMethods),{
    shadowRoot:{querySelector:sel=>({'#engine':engine,'#eng-wrap':wrap,'#live-zoom-reset':pill})[sel]||null},
    _liveFsMirror:mirror,
  });
  ctx._applyLiveZoom({scale:2,tx:-.5,ty:-.25});
  assert.match(engine.style.transform,/^translate\(-50\.0000%, -25\.0000%\) scale\(2\.0000\)$/);
  assert.equal(engine.style.transformOrigin,'0 0');
  assert.equal(mirror.style.transform,engine.style.transform,'fullscreen mirror follows the zoom');
  assert.ok(wrap.classList.set.has('live-zoomed'));
  assert.equal(pill.hidden,false);
  assert.equal(label.textContent,'2.0×');
  ctx._resetLiveZoom();
  assert.equal(engine.style.transform,'');
  assert.equal(pill.hidden,true);
  assert.ok(!wrap.classList.set.has('live-zoomed'));
  assert.deepEqual(ctx._liveZoom,{scale:1,tx:0,ty:0});
}

// Enabled unless explicitly disabled; composed into the live method group.
{
  const enabled=cfg=>liveZoomMethods._liveZoomEnabled.call({_config:cfg});
  assert.equal(enabled({}),true);
  assert.equal(enabled({live_zoom:true}),true);
  assert.equal(enabled({live_zoom:false}),false);
  for(const name of ['_setupLiveZoom','_applyLiveZoom','_resetLiveZoom']) {
    assert.equal(typeof liveMethods[name],'function',`liveMethods must include ${name}`);
  }
}

console.log('Live view pinch zoom tests passed.');
