import { test, expect } from '@playwright/test';

const card = page => page.locator('sightline-card');
const engine = page => card(page).locator('#engine');
test.beforeEach(async ({ page }) => {
  page.previewErrors = [];
  page.on('pageerror', e => page.previewErrors.push(e.message));
  await page.routeWebSocket(/\/go2rtc\/ws\/api\/ws/, socket => page.liveSocket(socket));
  await page.goto('/?cameras=3');
  await expect(card(page).locator('#cam-grid ha-camera-stream')).toHaveCount(3);
  await expect(card(page).locator('.media-gallery-head .section-label')).toHaveText('Clips');
});
test.afterEach(async ({page}) => expect(page.previewErrors).toEqual([]));

test('narrow Multiview stacks the same players and keeps one shared timeline', async ({ page }) => {
  const host = card(page);
  const tiles = host.locator('.grid-slot:not(.placeholder)');
  const columns = () => host.locator('#cam-grid').evaluate(el => getComputedStyle(el).gridTemplateColumns.split(' ').length);
  await host.locator('[data-gallery-tab="live"]').click();
  await expect.poll(columns).toBe(2);
  await host.evaluate(c => {
    window.originalPlayer = c.shadowRoot.querySelector('.grid-slot ha-camera-stream');
    c.style.cssText = 'display:block;width:390px';
  });
  await expect.poll(columns).toBe(1);
  await expect(tiles).toHaveCount(3);
  await expect(host.locator('[data-grid-filler]')).toBeHidden();
  await expect(host.locator('#tl-track')).toHaveCount(1);
  await expect(host.locator('#tl-track')).toBeVisible();
  const boxes = await tiles.evaluateAll(all => all.map(tile => tile.getBoundingClientRect().toJSON()));
  expect(boxes[0].width).toBeGreaterThan(300);
  expect(boxes[1].top).toBeGreaterThanOrEqual(boxes[0].bottom - 1);
  expect(boxes[2].top).toBeGreaterThanOrEqual(boxes[1].bottom - 1);
  await host.evaluate(c => c.style.removeProperty('width'));
  await expect.poll(columns).toBe(2);
  expect(await host.evaluate(c => window.originalPlayer === c.shadowRoot.querySelector('.grid-slot ha-camera-stream'))).toBe(true);
  await host.evaluate(c => c.setConfig({
    cameras:c._config.cameras, default_view:'multiview', grid_columns:1, stream_height:25,
  }));
  await expect.poll(columns).toBe(1);
  await expect.poll(() => host.locator('#cam-grid').evaluate(el => el.scrollHeight > el.clientHeight)).toBe(true);
});

test('camera tabs mount one visible stream, toggle HA audio, and reset zoom on switch', async ({ page }) => {
  const host = card(page);
  await host.locator('[data-camidx="1"]').click();
  const video = engine(page).locator('ha-camera-stream video');
  await expect.poll(() => video.evaluate(v => v.currentTime)).toBeGreaterThan(0);
  await expect(host.locator('ha-camera-stream')).toHaveCount(1);
  await expect(video).toHaveAttribute('src', /driveway\.mp4/);
  const speaker = host.locator('#sc-audio');
  await expect(speaker).toHaveAccessibleName('Unmute live audio');
  await speaker.click();
  await expect(speaker).toHaveAttribute('aria-pressed','true');
  expect(await video.evaluate(v => v.muted)).toBe(false);
  await speaker.click();
  expect(await video.evaluate(v => v.muted)).toBe(true);

  // Simulate older HA versions where a muted WebRTC player was video-only.
  await video.evaluate(v => { window.oldVideo = v; v.srcObject = new MediaStream(); });
  await speaker.click();
  await expect.poll(() => video.evaluate(v => v !== window.oldVideo && !v.muted)).toBe(true);
  await expect.poll(() => video.evaluate(v => v.currentTime)).toBeGreaterThan(0);

  await engine(page).dispatchEvent('wheel',{ctrlKey:true,deltaY:-80,clientX:150,clientY:150});
  await expect(host.locator('#live-zoom-reset')).toBeVisible();
  await host.locator('[data-camidx="2"]').click();
  await expect(video).toHaveAttribute('src', /garden\.mp4/);
  await expect(host.locator('#live-zoom-reset')).toBeHidden();
  await expect.poll(() => video.evaluate(v => v.videoWidth)).toBeGreaterThan(0);
  await host.locator('[data-viewmode="grid"]').click();
  await expect(host.locator('#cam-grid ha-camera-stream')).toHaveCount(3);
  await expect(engine(page).locator('video')).toHaveCount(0);
  await expect(speaker).toHaveCount(0);
});

test('MSE decodes fragmented MP4 through the signed go2rtc socket and falls back on close', async ({ page }) => {
  // Transmux the preview's local MPEG-TS fixture once with the existing dev
  // dependency. Send the resulting init and media segments over a mock socket.
  const fragments = await page.evaluate(async () => {
    const {default:Hls} = await import('/node_modules/hls.js/dist/hls.mjs');
    const hls = new Hls({enableWorker:false});
    const parts = [];
    const video = document.createElement('video');
    video.muted = true;
    try {
      return await new Promise((resolve, reject) => {
        hls.on(Hls.Events.BUFFER_APPENDING, (_, data) => parts.push(Array.from(data.data)));
        hls.on(Hls.Events.FRAG_BUFFERED, () => resolve(parts));
        hls.on(Hls.Events.ERROR, (_, error) => { if (error.fatal) reject(new Error(error.details)); });
        hls.attachMedia(video);
        hls.loadSource('/api/frigate/demo/vod/front_door/start/10/end/14/index.m3u8');
      });
    } finally { hls.destroy(); }
  });
  expect(fragments.length).toBeGreaterThan(1);
  let socket;
  const offers = [];
  page.liveSocket = ws => {
    socket = ws;
    ws.onMessage(msg => {
      offers.push(JSON.parse(msg));
      ws.send(JSON.stringify({type:'mse', value:'video/mp4; codecs="avc1.42c01e"'}));
      for (const fragment of fragments) ws.send(Buffer.from(fragment));
    });
  };
  await card(page).evaluate(c => c.setConfig({camera_entity:'camera.front_door', stream_type:'mse', go2rtc_stream:'Porch & Gate'}));
  const video = engine(page).locator(':scope > video');
  await expect.poll(() => page.evaluate(() => window.preview.mock.requests
    .some(req => req.type === 'auth/sign_path' && req.path.includes('/go2rtc/ws/api/ws?src=Porch%20%26%20Gate')))).toBe(true);
  await expect.poll(() => offers.length).toBe(1);
  expect(offers[0].type).toBe('mse');
  expect(offers[0].value).toContain('avc1');
  expect(new URL(socket.url()).searchParams.get('src')).toBe('Porch & Gate');
  await expect.poll(() => video.evaluate(v => v.currentTime)).toBeGreaterThan(0);
  await expect(card(page).locator('#sc-audio')).toBeVisible();
  await socket.close();
  await expect(engine(page).locator('ha-camera-stream video')).toBeVisible();
  await expect(video).toHaveCount(0);
});

test('failed MSE tile falls back independently and the editor preserves live settings', async ({page}) => {
  const requests = [];
  page.liveSocket = ws => {
    ws.onMessage(() => {
      const name = new URL(ws.url()).searchParams.get('src');
      requests.push(name);
      if (name === 'garden') ws.send(JSON.stringify({type:'error',value:'offline'}));
    });
  };
  await card(page).evaluate(c => c.setConfig({cameras:c._config.cameras, default_view:'multiview', stream_type:'mse'}));
  await expect.poll(() => requests.slice().sort()).toEqual(['driveway','front_door','garden']);
  await expect(card(page).locator('#cam-grid ha-camera-stream')).toHaveCount(1);
  await expect(card(page).locator('#cam-grid .grid-slot > video')).toHaveCount(2);
  const settings = await page.evaluate(() => {
    const editor = document.createElement('sightline-card-editor');
    editor.setConfig({camera_entity:'camera.front_door', stream_type:'mse', grid_columns:1, stack_on_mobile:false});
    editor._u();
    return editor._config;
  });
  expect(settings).toMatchObject({stream_type:'mse',grid_columns:1,stack_on_mobile:false});
});
