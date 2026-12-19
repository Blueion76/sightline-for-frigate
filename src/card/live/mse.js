/**
 * One go2rtc fragmented-MP4 stream per live tile. The server replies with the
 * actual MP4 MIME type, then sends the init segment and media as binary frames.
 * Authentication is supplied by the card's existing signed Frigate proxy.
 */
const MSE_CODECS = [
  'avc1.640029', 'avc1.64002A', 'avc1.640033', 'hvc1.1.6.L153.B0',
  'mp4a.40.2', 'mp4a.40.5', 'flac', 'opus',
];

export function openMseStream(video, signUrl, onFailure) {
  const Managed = globalThis.ManagedMediaSource;
  const Source = Managed || globalThis.MediaSource;
  const listeners = new AbortController();
  const options = { signal: listeners.signal };
  const queue = [];
  let queuedBytes = 0;
  let source, socket, buffer, objectUrl, watchdog;
  let stopped = false;
  let requested = false;

  function close() {
    if (stopped) return;
    stopped = true;
    clearTimeout(watchdog);
    listeners.abort();
    queue.length = 0;
    socket?.close();
    video.pause();
    video.srcObject = null;
    video.removeAttribute('src');
    video.load();
    if (objectUrl) URL.revokeObjectURL(objectUrl);
  }

  function fail() {
    if (stopped) return;
    close();
    onFailure();
  }

  // Serialize appends and eviction. SourceBuffer rejects both while updating.
  function drain() {
    if (stopped || !buffer || buffer.updating) return;
    try {
      const ranges = buffer.buffered;
      if (ranges.length) {
        const end = ranges.end(ranges.length - 1);
        if (!video.paused && end - video.currentTime > 4) video.currentTime = Math.max(0, end - 0.5);
        if (end - ranges.start(0) > 30) {
          buffer.remove(0, end - 15);
          return;
        }
      }
      if (queue.length) {
        const next = queue.shift();
        queuedBytes -= next.byteLength;
        buffer.appendBuffer(next);
      }
    } catch { fail(); }
  }

  async function start() {
    const codecs = MSE_CODECS.filter(codec => Source?.isTypeSupported?.(`video/mp4; codecs="${codec}"`));
    if (!codecs.some(codec => /^(avc1|hvc1)\./.test(codec))) throw new Error('MSE video unavailable');
    const { url } = await signUrl();
    if (stopped) return;
    source = new Source();
    socket = new WebSocket(url);
    socket.binaryType = 'arraybuffer';
    const request = () => {
      if (stopped || requested || source.readyState !== 'open' || socket.readyState !== WebSocket.OPEN) return;
      requested = true;
      try { socket.send(JSON.stringify({ type: 'mse', value: codecs.join(',') })); }
      catch { fail(); }
    };
    source.addEventListener('sourceopen', request, options);
    source.addEventListener('sourceclose', fail, options);
    socket.addEventListener('open', request, options);
    socket.addEventListener('close', fail, options);
    socket.addEventListener('error', fail, options);
    video.addEventListener('error', fail, options);
    video.addEventListener('loadeddata', () => clearTimeout(watchdog), options);
    socket.addEventListener('message', ({ data }) => {
      try {
        if (typeof data === 'string') {
          const msg = JSON.parse(data);
          if (msg.type === 'error') return fail();
          if (msg.type !== 'mse') return;
          if (buffer || !/^video\/mp4\b/i.test(msg.value) || !Source.isTypeSupported(msg.value)) return fail();
          buffer = source.addSourceBuffer(msg.value);
          buffer.addEventListener('error', fail, options);
          buffer.addEventListener('updateend', drain, options);
          return;
        }
        // A slow decoder must not accumulate unbounded video in the dashboard.
        if (!buffer || !(data instanceof ArrayBuffer) || queue.length >= 512 ||
            queuedBytes + data.byteLength > 8 * 1024 * 1024) return fail();
        queue.push(data);
        queuedBytes += data.byteLength;
        drain();
      } catch { fail(); }
    }, options);
    if (Managed) {
      video.disableRemotePlayback = true;
      video.srcObject = source;
    } else {
      objectUrl = URL.createObjectURL(source);
      video.src = objectUrl;
    }
    video.play().catch(() => {
      if (!stopped && !video.muted) {
        video.muted = true;
        video.play().catch(() => {});
      }
    });
  }

  watchdog = setTimeout(fail, 12000);
  start().catch(fail);
  return close;
}
