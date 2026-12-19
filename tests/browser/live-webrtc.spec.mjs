import { test, expect } from '@playwright/test';

test('a local WebRTC peer delivers real video after a camera switch and stops on teardown', async ({page}) => {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));

  // Use an in-browser camera and a second real peer. Keep all ICE on the
  // test machine. The server below only replaces go2rtc signaling.
  await page.addInitScript(() => {
    const Peer = window.RTCPeerConnection;
    window.RTCPeerConnection = class extends Peer {
      constructor(config) { super({...config, iceServers:[]}); }
    };
  });
  const streams = [];
  await page.routeWebSocket(/\/go2rtc\/ws\/api\/ws/, ws => {
    const name = new URL(ws.url()).searchParams.get('src');
    streams.push(name);
    // Hold the first offer open until a camera switch cancels it.
    if (name === 'front_door') return;
    ws.onMessage(async data => {
      const offer = JSON.parse(data);
      if (offer.type !== 'webrtc/offer') return;
      const answer = await page.evaluate(async sdp => {
        const camera = document.createElement('canvas');
        camera.width = 320;
        camera.height = 180;
        const ctx = camera.getContext('2d');
        const draw = setInterval(() => {
          ctx.fillStyle = 'green';
          ctx.fillRect(0,0,320,180);
          ctx.fillStyle = 'white';
          ctx.fillText(String(performance.now()),5,20);
        }, 50);
        const peer = new RTCPeerConnection();
        const stream = camera.captureStream(15);
        peer.addTrack(stream.getVideoTracks()[0], stream);
        window.stopCamera = () => {
          clearInterval(draw);
          stream.getTracks().forEach(track => track.stop());
          peer.close();
        };
        await peer.setRemoteDescription({type:'offer', sdp});
        await peer.setLocalDescription(await peer.createAnswer());
        // Return a non-trickle answer with the peer's host candidates.
        if (peer.iceGatheringState !== 'complete') await new Promise(resolve => {
          peer.onicegatheringstatechange = () => { if (peer.iceGatheringState === 'complete') resolve(); };
        });
        return peer.localDescription.sdp;
      }, offer.value);
      ws.send(JSON.stringify({type:'webrtc/answer', value:answer}));
    });
  });
  await page.goto('/');
  await page.waitForFunction(() => window.preview?.card?._engine);
  const card = page.locator('sightline-card');
  await card.evaluate(c => c.setConfig({cameras:['camera.front_door','camera.driveway'],two_way_audio:true}));
  await expect.poll(() => streams).toEqual(['front_door']);
  await card.locator('[data-camidx="1"]').click();
  const video = card.locator('#engine > video');
  await expect(video).toBeVisible();
  await expect.poll(() => video.evaluate(v => v.videoWidth), {timeout:10000}).toBe(320);
  await expect.poll(() => video.evaluate(v => v.currentTime)).toBeGreaterThan(0);
  expect(streams).toEqual(['front_door','driveway']);
  expect(await card.evaluate(c => {
    const peer = c._go2rtcLive.pc;
    c.remove();
    window.stopCamera();
    return peer.connectionState;
  })).toBe('closed');
  expect(errors).toEqual([]);
});
