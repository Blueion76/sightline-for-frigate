import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { escapeHtml } from '../src/helpers.js';
import { listMethods } from '../src/card/lists.js';
import { timelineFilterMethods } from '../src/card/timeline/filters.js';

// Frigate data (sub_labels, face names, zones, GenAI review titles, ids) is not
// trusted by Home Assistant's frontend. Anyone who can write a sub_label through
// the Frigate API, name a face, or influence a GenAI review title must not be able
// to run script in the Home Assistant origin through this card.

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const read=relative=>fs.readFileSync(path.join(root,relative),'utf8');

const TEXT_PAYLOAD='<img src=x onerror=alert(1)>';
const ATTR_PAYLOAD='x" onmouseover="alert(1)';

function assertInert(html, where) {
  assert.ok(!html.includes('<img src=x'), `${where}: raw <img> payload must not reach innerHTML`);
  assert.ok(!html.includes('" onmouseover="'), `${where}: attribute payload must not break out of its quotes`);
}

// Helper contract.
assert.equal(escapeHtml(`<a href="x">'&'</a>`), '&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;');
assert.equal(escapeHtml(null), '');
assert.equal(escapeHtml(undefined), '');
assert.equal(escapeHtml(42), '42');

// Event cards (clips list, kept list, Latest event row, gallery).
{
  const ctx=Object.assign(Object.create(listMethods),{
    _eventsMode:'all',
    _config:{cameras:[{entity:'camera.a'},{entity:'camera.b'}]},
    _eventZoneList:()=>[TEXT_PAYLOAD],
    _mediaForEvent:()=>'/api/frigate/frigate/notifications/id/thumbnail.jpg',
    _timelineLabelInfo:()=>({key:'person'}),
    _dur:()=>5,
    _time:()=>'12:00',
  });
  const ev={
    id:ATTR_PAYLOAD, camera:TEXT_PAYLOAD, label:TEXT_PAYLOAD, sub_label:TEXT_PAYLOAD,
    data:{description:TEXT_PAYLOAD}, has_clip:true, has_snapshot:true, top_score:.9, start_time:0,
  };
  for (const expanded of [false,true]) {
    const html=ctx._eventCardHTML(ev,expanded);
    assertInert(html,`event card (expanded=${expanded})`);
    assert.ok(html.includes('&lt;img src=x onerror=alert(1)&gt;'),'sub_label must still be shown, as text');
  }
}

// Reviews list (GenAI titles and detection ids).
{
  const list={innerHTML:''};
  const ctx=Object.assign(Object.create(listMethods),{
    _reviews:[{id:ATTR_PAYLOAD,camera:'cam',severity:'alert',start_time:0,has_been_reviewed:false,
      data:{metadata:{title:TEXT_PAYLOAD},detections:[ATTR_PAYLOAD]}}],
    _showReviewed:false,
    _reviewLabelList:()=>[],
    _filterDisplayName:(_,v)=>v,
    _mediaForEvent:()=>'/api/frigate/frigate/notifications/id/thumbnail.jpg',
    _time:()=>'12:00',
  });
  ctx._renderReviews(list);
  assertInert(list.innerHTML,'reviews list');
}

// Live timeline filter chips (labels, faces, zones).
{
  const panel={innerHTML:'',querySelector:()=>null,querySelectorAll:()=>[]};
  const ctx=Object.assign(Object.create(timelineFilterMethods),{
    shadowRoot:{querySelector:sel=>sel==='#filter-panel'?panel:null},
    _normalizeLiveFilterState(){},
    _labels:()=>[ATTR_PAYLOAD],
    _faces:()=>[TEXT_PAYLOAD],
    _zones:()=>[TEXT_PAYLOAD],
    _filterLabel:'all', _filterFace:'all', _filterZone:'all', _favOnly:false,
    _filterDisplayName:(_,v)=>v,
    _faceDisplayName:v=>v,
  });
  ctx._renderFilter();
  assertInert(panel.innerHTML,'timeline filter panel');
}

// Sinks that need a full DOM to exercise are pinned at source level.
const timelineRender=read('src/card/timeline/render.js');
assert.match(timelineRender,/<span class="t-sub">\$\{escapeHtml\(info\.sub\)\}<\/span>/,'timeline preview sub_label must be escaped');
assert.match(timelineRender,/label=escapeHtml\(info\.display\)/,'timeline preview label must be escaped');
assert.match(timelineRender,/data-tick="\$\{escapeHtml\(ev\.id\)\}"/,'timeline tick ids must be escaped');
const gallery=read('src/card/media/gallery.js');
assert.match(gallery,/const title=escapeHtml\(/,'gallery review titles must be escaped');
const mediaFilters=read('src/card/media/filters.js');
assert.match(mediaFilters,/data-mv="\$\{escapeHtml\(val\)\}">\$\{escapeHtml\(label\)\}/,'media filter chips must be escaped');
const multiviewLegend=read('src/card/multiview/timeline-ui.js');
assert.match(multiviewLegend,/\$\{escapeHtml\(display\)\}<\/button>/,'multiview legend labels must be escaped');

console.log('HTML escaping regression tests passed.');
