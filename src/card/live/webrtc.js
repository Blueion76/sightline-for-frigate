/**
 * Frigate-proxied go2rtc WebRTC negotiation, diagnostics, and cleanup.
 *
 * Methods are composed onto SightlineCard.prototype; method names are kept
 * stable so existing card behavior and tests remain unchanged.
 */
export const liveWebRtcMethods = {
_rtcDbg(_label, _data = null) {},

_rtcSafe(v) {
    if (v == null) return v;
    if (typeof v === 'string') return v.length > 1200 ? v.slice(0,1200) + '…' : v;
    if (v instanceof Error) return { name:v.name, message:v.message, stack:v.stack };
    try { return JSON.parse(JSON.stringify(v)); } catch (_) { return String(v); }
  },

_rtcRedactUrl(value) {
    try {
      const u = new URL(String(value), location.origin);
      if (u.searchParams.has('authSig')) u.searchParams.set('authSig', '[redacted]');
      return u.toString();
    } catch (_) { return String(value ?? ''); }
  },

_rtcAudioDiagnostics(pc, microphoneStream) {
    try {
      const tx = pc?.getTransceivers?.() || [];
      const audioTx = tx.filter(t => t.sender?.track?.kind === 'audio' || t.receiver?.track?.kind === 'audio');
      return {
        microphoneTracks: microphoneStream?.getAudioTracks?.().map(t => ({ id:t.id, readyState:t.readyState, enabled:t.enabled, muted:t.muted, label:t.label })) || [],
        audioTransceivers: audioTx.map((t,i) => ({
          i, mid:t.mid, direction:t.direction, currentDirection:t.currentDirection,
          senderTrack:t.sender?.track ? {id:t.sender.track.id,readyState:t.sender.track.readyState,enabled:t.sender.track.enabled,muted:t.sender.track.muted} : null,
          senderKind:t.sender?.track?.kind || null, receiverKind:t.receiver?.track?.kind || null
        }))
      };
    } catch (e) { return {error:this._rtcSafe(e)}; }
  },

async _rtcAudioStats(pc) {
    try {
      const stats = await pc?.getStats?.();
      const out = [];
      stats?.forEach(r => {
        if (r.type === 'outbound-rtp' && r.kind === 'audio') out.push({
          id:r.id, kind:r.kind, packetsSent:r.packetsSent, bytesSent:r.bytesSent,
          packetsLost:r.packetsLost, targetBitrate:r.targetBitrate, codecId:r.codecId,
          remoteId:r.remoteId
        });
      });
      return out;
    } catch (e) { return [{error:this._rtcSafe(e)}]; }
  },

async _signFrigateWsUrl(endpoint, src) {
    const raw = String(endpoint || '');
    if (!raw) throw new Error('Missing go2rtc WebSocket endpoint');
    let u;
    try { u = new URL(raw); } catch (_) { throw new Error('Invalid go2rtc WebSocket endpoint'); }
    const pageWsOrigin = location.origin.replace(/^http/i, 'ws');
    const sameOrigin = u.origin === pageWsOrigin;
    if (!sameOrigin || !u.pathname.startsWith('/api/frigate/')) {
      throw new Error('Refusing non-Home-Assistant Frigate WebSocket endpoint');
    }
    const path = `${u.pathname}${u.search}${u.search ? '&' : '?'}src=${encodeURIComponent(src)}`;
    if (!this._hass?.callWS) throw new Error('Home Assistant connection is unavailable for WebSocket authentication');
    const signed = await this._hass.callWS({ type:'auth/sign_path', path, expires:300 });
    if (!signed?.path) throw new Error('Home Assistant did not return a signed WebSocket path');
    const signedUrl = new URL(signed.path, location.origin);
    signedUrl.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
    return { url:signedUrl.toString(), authMode:'ha_signed_path', signedPath:signed.path };
  },

_rtcSdpSummary(sdp) {
    if (!sdp) return null;
    const lines=sdp.split(/\r?\n/);
    const media=lines.filter(x=>/^m=|^a=mid:|^a=sendrecv|^a=sendonly|^a=recvonly|^a=inactive|^a=rtpmap:|^a=fmtp:|^a=ice-ufrag:|^a=ice-pwd:|^a=fingerprint:|^a=setup:|^a=candidate:/.test(x));
    return media.join('\n');
  },

_go2rtcEndpoint(camera = this._activeCam) {
    // Browser-side live WebRTC is always routed through the Frigate Home
    // Assistant integration. Never honor a direct go2rtc/Frigate host URL:
    // doing so breaks remote access, SSL/auth setups, HA Companion networking,
    // and multi-instance routing.
    const discovered = this._camCache[camera?.entity]?.clientId;
    const clientId = camera?.frigate_client_id || discovered || this._config.frigate_client_id || 'frigate';
    return `${location.origin.replace(/^http/i,'ws')}/api/frigate/${encodeURIComponent(String(clientId))}/go2rtc/ws/api/ws`;
  },

async _mountGo2RTCVideo(microphoneStream=null) {
    const generation=this._liveGeneration;
    const current=()=>generation===this._liveGeneration;
    // A lifecycle/render-triggered remount must inherit the active Talk
    // microphone. Otherwise it can replace a working sendonly peer with a
    // receive-only peer, which is exactly what the iOS diagnostic exposed.
    if (!microphoneStream && this._talkSpeaking && this._talkMic) microphoneStream=this._talkMic;
    if (this._go2rtcMountPromise) {
      try { await this._go2rtcMountPromise; } catch (_) {}
      if (!current()) return;
      // Reuse the session we just waited for only when it serves the camera
      // that is active now. A second _mountEngine() (e.g. _showLive() while
      // `_engine` is still null during negotiation) has already replaced its
      // <video> with the loading placeholder, so put the live video back;
      // returning the detached element left the card on the placeholder forever.
      const live=this._go2rtcLive;
      if (live?.pc && live.src===this._talkStreamName() && (!live.endpoint || live.endpoint===this._go2rtcEndpoint()) &&
          (!microphoneStream || this._microphoneTransceiver)) {
        const slot=this.shadowRoot?.querySelector('#engine');
        if (slot && live.video && live.video.parentNode!==slot) {
          slot.replaceChildren(live.video);
          try { const p=live.video.play(); if(p?.catch)p.catch(()=>{}); } catch (_) {}
        }
        this._engine=live.video;
        this._renderStreamCtrl?.();
        return live.video;
      }
    }
    const runMount = async () => {
    const slot=this.shadowRoot.querySelector('#engine');
    if(!slot) throw new Error('Live engine not available');

    // Preserve the existing live <video> element when Talk starts.  Replacing
    // it after getUserMedia() resolves loses the original user-activation
    // context on Safari/iOS (and can also interrupt desktop autoplay).  The
    // same media element can safely receive the new WebRTC MediaStream after
    // the microphone-enabled peer is negotiated.
    this._closeMse?.(slot);
    const existingVideo = slot.querySelector('video');
    this._destroyGo2RTCLive(!!existingVideo);
    const video=existingVideo || document.createElement('video');
    video.autoplay=true; video.playsInline=true; video.controls=true; video.preload='auto';
    if (!existingVideo) video.muted=!this._liveAudioEnabled;
    video.volume=1;
    video.style.cssText='width:100%;height:100%;display:block';

    if (!existingVideo) { slot.innerHTML=''; slot.appendChild(video); }
    this._watchAutoAspectMedia(video);

    // Port the proven Advanced Camera Card/go2rtc Safari flow: ordinary live
    // playback has only recvonly video/audio. The microphone is added only
    // when Talk is actually active, matching ACC's documented call lifecycle.
    const pc=new RTCPeerConnection({bundlePolicy:'max-bundle',iceServers:[{urls:['stun:stun.cloudflare.com:3478','stun:stun.l.google.com:19302']}],sdpSemantics:'unified-plan'});
    pc.addEventListener('connectionstatechange',()=>this._rtcDbg('connectionstatechange',{state:pc.connectionState,ice:pc.iceConnectionState}));
    let micTx=null;
    if(microphoneStream?.getAudioTracks()?.length) micTx=pc.addTransceiver(microphoneStream.getAudioTracks()[0],{direction:'sendonly'});
    pc.addTransceiver('video',{direction:'recvonly'});
    pc.addTransceiver('audio',{direction:'recvonly'});
    this._liveAudioAvailable=false; this._microphoneTransceiver=micTx;

    const endpoint=this._go2rtcEndpoint(); const src=this._talkStreamName();
    if(!endpoint || !src) throw new Error('Missing go2rtc endpoint or stream');
    let ws;
    try {
      const signedWs=await this._signFrigateWsUrl(endpoint,src);
      if (!current()) { pc.close(); return; }
      ws=new WebSocket(signedWs.url);
    } catch (e) {
      pc.close();
      throw e;
    }
    ws.binaryType='arraybuffer';
    this._go2rtcLive={video,pc,ws,src,endpoint,stream:null,microphoneStream}; this._engine=video; this._talkPC=pc; this._talkWS=ws; this._talkUsingLivePC=true;
    video.setAttribute('playsinline','');
    video.setAttribute('webkit-playsinline','');
    // Native AVPlayer fullscreen is unreliable for a video.srcObject WebRTC
    // feed on iOS. Keep this exact element/peer alive and convert native
    // fullscreen attempts into our visual fullscreen shell instead.
    this._wireLiveFsNudge(video);

    pc.addEventListener('icecandidate',ev=>{
      if(ev.candidate && ws.readyState===WebSocket.OPEN) { const c=ev.candidate.toJSON(); this._rtcDebug.candidates.push({direction:'out',candidate:c}); this._rtcDbg('send ICE candidate',c); ws.send(JSON.stringify({type:'webrtc/candidate',value:c.candidate})); }
      if(!ev.candidate && ws.readyState===WebSocket.OPEN) ws.send(JSON.stringify({type:'webrtc/candidate',value:''}));
    });

    // A signaling answer alone does not establish a working video path. A
    // remote dashboard can reach the proxy while the media connection fails.
    const live = this._go2rtcLive;
    const fallback = () => {
      if (!current() || this._go2rtcLive !== live) return;
      this._unmountEngine();
      this._mountCameraPlayer(slot, this._activeCam);
    };
    const receivedFrame = () => {
      if (video.videoWidth && video.readyState >= 2) clearTimeout(live.frameTimer);
    };
    live.frameTimer = setTimeout(fallback, 15000);
    live.cleanup = () => {
      clearTimeout(live.frameTimer);
      clearTimeout(live.disconnectTimer);
      video.removeEventListener('loadeddata', receivedFrame);
      video.removeEventListener('playing', receivedFrame);
    };
    video.addEventListener('loadeddata', receivedFrame);
    video.addEventListener('playing', receivedFrame);
    pc.addEventListener('connectionstatechange', () => {
      if (this._go2rtcLive !== live) return;
      clearTimeout(live.disconnectTimer);
      if (pc.connectionState === 'failed') return fallback();
      if (pc.connectionState === 'disconnected') {
        live.disconnectTimer = setTimeout(fallback, 5000);
        return;
      }
      if (pc.connectionState !== 'connected' || live.stream) return;
      const tracks = pc.getTransceivers()
        .filter(tr => ['recvonly', 'sendrecv'].includes(tr.currentDirection))
        .map(tr => tr.receiver.track).filter(Boolean);
      if (!tracks.some(t => t.kind === 'video')) return fallback();
      // Attach directly to the visible element. Some browsers never dispatch
      // loadeddata on the detached staging video used by earlier versions.
      live.stream = new MediaStream(tracks);
      this._liveAudioAvailable = live.stream.getAudioTracks().length > 0;
      video.srcObject = live.stream;
      video.muted = !this._liveAudioEnabled;
      video.play().catch(() => {
        if (this._go2rtcLive !== live || video.muted) return;
        video.muted = true;
        video.play().catch(() => {});
      });
      this._renderStreamCtrl();
    });

    let remoteDescriptionSet=false; const pendingCandidates=[];
    let answerResolve,answerReject; const answerPromise=new Promise((resolve,reject)=>{answerResolve=resolve;answerReject=reject;});
    live.cancel = () => answerReject(new Error('Live session replaced'));
    ws.addEventListener('message',async ev=>{
      if(this._go2rtcLive!==live || typeof ev.data!=='string') return;
      try { const msg=JSON.parse(ev.data);
        if(msg.type==='webrtc/candidate') { if(!msg.value) {this._rtcDbg('remote ICE end'); return;} const candidate={candidate:msg.value,sdpMid:'0'}; this._rtcDebug.candidates.push({direction:'in',candidate}); if(remoteDescriptionSet){try{await pc.addIceCandidate(candidate);this._rtcDbg('remote ICE added');}catch(e){this._rtcDbg('remote ICE add FAILED',e);}} else pendingCandidates.push(candidate); }
        else if(msg.type==='webrtc/answer') { this._rtcDebug.answer=this._rtcSdpSummary(msg.value); try{await pc.setRemoteDescription({type:'answer',sdp:msg.value}); this._rtcDbg('remote description set',{type:pc.remoteDescription?.type,transceivers:pc.getTransceivers().map((t,i)=>({i,mid:t.mid,direction:t.direction,currentDirection:t.currentDirection,kind:t.receiver.track?.kind,track:t.receiver.track?.id,senderKind:t.sender.track?.kind})),audio:this._rtcAudioDiagnostics(pc,microphoneStream)}); remoteDescriptionSet=true; while(pendingCandidates.length){const c=pendingCandidates.shift(); try{await pc.addIceCandidate(c);this._rtcDbg('queued ICE added');}catch(e){this._rtcDbg('queued ICE FAILED',e);}} answerResolve();}catch(e){this._rtcDebug.errors.push(this._rtcSafe(e));this._rtcDbg('setRemoteDescription FAILED',e);answerReject(e);} }
        else if(msg.type==='error') {this._rtcDebug.errors.push({go2rtc:msg.value}); this._rtcDbg('GO2RTC ERROR',msg.value); answerReject(new Error(msg.value||'go2rtc signaling error'));}
      } catch(e){ console.warn('[Frigate] go2rtc signaling message',e); }
    });
    ws.addEventListener('open', async () => {
      if (this._go2rtcLive !== live) return;
      try {
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        if (ws.readyState !== WebSocket.OPEN) throw new Error('go2rtc WebSocket closed before offer');
        ws.send(JSON.stringify({type:'webrtc/offer', value:offer.sdp}));
      } catch (e) { answerReject(e); }
    }, {once:true});
    ws.addEventListener('error', () => answerReject(new Error('Unable to connect to go2rtc')), {once:true});
    ws.addEventListener('close', () => answerReject(new Error('go2rtc WebSocket closed during negotiation')), {once:true});
    const timeout = setTimeout(() => answerReject(new Error('Timed out waiting for go2rtc WebRTC answer')), 10000);
    try { await answerPromise; }
    finally { clearTimeout(timeout); }
    if (this._go2rtcLive !== live) return;
    this._wireLiveFsNudge(video);
    this._renderStreamCtrl(); return video;
    };
    const mountPromise = runMount();
    this._go2rtcMountPromise = mountPromise;
    try { return await mountPromise; } finally { if (this._go2rtcMountPromise === mountPromise) this._go2rtcMountPromise = null; }
  },

_destroyGo2RTCLive(preserveVideo=false) {
    const live=this._go2rtcLive;
    this._go2rtcLive=null;
    live?.cleanup?.();
    live?.cancel?.();
    this._microphoneTransceiver = null;
    this._liveAudioAvailable=false;
    if(live?.ws){try{live.ws.close();}catch(_){}}
    if(live?.pc){try{live.pc.close();}catch(_){}}
    // When replacing a receive-only peer with the microphone-enabled Talk
    // peer, keep the same DOM media element.  Reusing it preserves the user's
    // prior audio-unlock gesture instead of creating a fresh audible media
    // element after getUserMedia() has yielded.
    if(live?.video && !preserveVideo){try{live.video.pause();live.video.srcObject=null;}catch(_){}}
    if(this._talkUsingLivePC){ this._talkPC=null; this._talkWS=null; this._talkUsingLivePC=false; }
  }
};
