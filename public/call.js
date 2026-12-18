/* Voice & video calls between shoppers and stores.
   Browser-to-browser (WebRTC). The server only passes the setup messages
   (ring, accept, offer/answer, network candidates, hang up). Needs common.js. */
(function () {
  const { I, esc, api } = HT;
  const css = `
#htcall{position:fixed;inset:0;z-index:1000;display:none;font-family:Manrope,system-ui,sans-serif}
#htcall.on{display:block}
#htcall .hc-bg{position:absolute;inset:0;background:radial-gradient(circle at 50% 30%,#5c0f27,#1d1418 70%)}
#htcall video.hc-rv{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;background:#000;display:none}
#htcall video.hc-lv{position:absolute;right:16px;bottom:120px;width:min(28vw,200px);aspect-ratio:3/4;object-fit:cover;border-radius:16px;border:2px solid #fff6;background:#000;display:none;transform:scaleX(-1);z-index:3}
#htcall .hc-who{position:absolute;left:0;right:0;top:12%;text-align:center;color:#fff;z-index:2;padding:0 20px}
#htcall .hc-av{width:112px;height:112px;border-radius:50%;margin:0 auto 16px;display:grid;place-items:center;background:#fff2;font:600 40px Fraunces,Georgia,serif;color:#fff;box-shadow:0 0 0 10px #ffffff10}
#htcall.ringing .hc-av{animation:htpulse 1.4s infinite}
@keyframes htpulse{50%{box-shadow:0 0 0 22px #ffffff08}}
#htcall .hc-nm{font:600 26px Fraunces,Georgia,serif}
#htcall .hc-stt{opacity:.85;margin-top:6px;font-size:15px}
#htcall .hc-note{max-width:420px;margin:14px auto 0;font-size:14px;background:#ffffff1a;border-radius:12px;padding:10px 14px}
#htcall.video-live .hc-who{top:auto;bottom:118px;text-align:left;left:20px;right:auto}
#htcall.video-live .hc-av{display:none}
#htcall.video-live .hc-nm{font-size:18px;text-shadow:0 1px 6px #000a}
#htcall .hc-bar{position:absolute;left:0;right:0;bottom:28px;display:flex;justify-content:center;gap:18px;z-index:4}
#htcall .hc-cb{width:62px;height:62px;border-radius:50%;display:grid;place-items:center;background:#ffffff26;color:#fff;border:0;cursor:pointer}
#htcall .hc-cb.off{background:#fff;color:#1d1418}
#htcall .hc-cb.end{background:#d92d20}
#htcall .hc-cb.ok{background:#12a150}
#htcall .hc-cb svg{width:26px;height:26px}
#htcall .hc-cb:focus-visible{outline:3px solid #fff;outline-offset:3px}
#htcall .hc-lbl{display:block;color:#fff;font-size:12px;margin-top:6px;text-align:center}
#htcall .hc-bar>div{display:flex;flex-direction:column;align-items:center}
#htmsg{position:fixed;left:50%;bottom:24px;transform:translate(-50%,160%);background:#1d1418;color:#fff;padding:12px 18px;border-radius:14px;font:14px Manrope,system-ui,sans-serif;z-index:1001;transition:transform .3s,visibility .3s;max-width:min(92vw,440px);box-shadow:0 10px 30px #0005;visibility:hidden}
#htmsg.on{transform:translate(-50%,0);visibility:visible}
@media(prefers-reduced-motion:reduce){#htcall .hc-av{animation:none!important}#htmsg{transition:none}}`;
  const st = document.createElement('style'); st.textContent = css; document.head.appendChild(st);
  const root = document.createElement('div'); root.id = 'htcall'; root.setAttribute('role', 'dialog'); root.setAttribute('aria-modal', 'true'); root.setAttribute('aria-label', 'Call');
  root.innerHTML = `<div class="hc-bg"></div><video class="hc-rv" autoplay playsinline></video><video class="hc-lv" autoplay playsinline muted></video>
    <div class="hc-who"><div class="hc-av"></div><div class="hc-nm"></div><div class="hc-stt" aria-live="polite"></div><div class="hc-note" hidden></div></div><div class="hc-bar"></div>`;
  document.body.appendChild(root);
  const msg = document.createElement('div'); msg.id = 'htmsg'; msg.setAttribute('role', 'status'); document.body.appendChild(msg);
  const $ = s => root.querySelector(s), rv = $('.hc-rv'), lv = $('.hc-lv');

  let cfg = null, cur = null, ringing = null, tick = null, mt = null, tone = null;
  const info = t => { msg.textContent = t; msg.classList.add('on'); clearTimeout(mt); mt = setTimeout(() => msg.classList.remove('on'), 4500); };
  const canCall = () => !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia && window.RTCPeerConnection);
  const whyNot = () => !window.isSecureContext
    ? 'Calls need a secure (https) link. On a phone, open the “secure” link from the QR panel, or use the online version.'
    : 'This browser can’t make calls. Try Chrome, Edge or Safari.';
  const getCfg = async () => cfg || (cfg = await api('GET', '/api/calls/config').catch(() => ({ iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] })));
  const media = kind => navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true }, video: kind === 'video' ? { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } } : false });
  const signal = (id, type, data) => api('POST', `/api/calls/${encodeURIComponent(id)}/signal`, { type, data }).catch(() => { });

  /* ring tone (two soft beeps, repeated) */
  function ring(on) {
    clearInterval(tone && tone.iv); if (tone && tone.ctx) tone.ctx.close().catch(() => { }); tone = null;
    if (!on || !window.AudioContext) return;
    const ctx = new AudioContext(); tone = { ctx };
    const beep = () => { ctx.resume().catch(() => { }); [0, 0.35].forEach(o => { const g = ctx.createGain(), osc = ctx.createOscillator(); osc.frequency.value = 760; g.gain.value = 0.0001; osc.connect(g); g.connect(ctx.destination); const t = ctx.currentTime + o; g.gain.exponentialRampToValueAtTime(0.12, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.28); osc.start(t); osc.stop(t + 0.3); }); };
    beep(); tone.iv = setInterval(beep, 2200);
  }

  const btn = (a, icon, label, cls = '') => `<div><button class="hc-cb ${cls}" data-call="${a}" aria-label="${label}">${I(icon)}</button><span class="hc-lbl">${label}</span></div>`;
  const fmt = ms => { const s = Math.floor(ms / 1000); return String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0'); };

  function paint() {
    const show = cur || ringing;
    root.classList.toggle('on', !!show);
    document.documentElement.style.overflow = show ? 'hidden' : '';
    if (!show) return;
    const c = cur || ringing, video = c.kind === 'video';
    root.classList.toggle('ringing', !!ringing && !cur || (cur && ['calling', 'ringing'].includes(cur.state)));
    const live = cur && cur.state === 'active' && video && cur.remote;
    root.classList.toggle('video-live', !!live);
    $('.hc-av').textContent = HT.initials(c.peer || '?') || '?';
    $('.hc-nm').textContent = c.peer || '';
    const s = !cur ? `Incoming ${video ? 'video' : 'voice'} call` :
      { calling: 'Calling…', ringing: 'Ringing…', offline: 'Store is offline', connecting: 'Connecting…', active: fmt(Date.now() - (cur.startedAt || Date.now())), ended: cur.endText || 'Call ended' }[cur.state];
    $('.hc-stt').textContent = s;
    const note = $('.hc-note'); note.hidden = !(cur && cur.note); note.textContent = cur && cur.note || '';
    rv.style.display = live ? 'block' : 'none';
    lv.style.display = cur && video && cur.local && cur.camOn !== false ? 'block' : 'none';
    if (cur && cur.remote && rv.srcObject !== cur.remote) rv.srcObject = cur.remote;
    if (cur && cur.local && lv.srcObject !== cur.local) lv.srcObject = cur.local;
    const bar = $('.hc-bar');
    const html = !cur
      ? btn('decline', 'phone-off', 'Decline', 'end') + (video ? btn('accept-audio', 'phone', 'Voice only', 'ok') : '') + btn('accept', video ? 'video' : 'phone', 'Accept', 'ok')
      : cur.state === 'ended' ? '' :
        btn('mute', cur.micOn === false ? 'mic-off' : 'mic', cur.micOn === false ? 'Unmute' : 'Mute', cur.micOn === false ? 'off' : '') +
        (video ? btn('cam', cur.camOn === false ? 'video-off' : 'video', cur.camOn === false ? 'Camera on' : 'Camera off', cur.camOn === false ? 'off' : '') : '') +
        btn('hangup', 'phone-off', 'End', 'end');
    if (bar.dataset.h !== html) { bar.innerHTML = html; bar.dataset.h = html; }
  }

  function cleanup(endText) {
    clearInterval(tick); tick = null; ring(false);
    if (cur) {
      try { cur.pc && cur.pc.close(); } catch (e) { }
      if (cur.local) cur.local.getTracks().forEach(t => t.stop());
      rv.srcObject = null; lv.srcObject = null;
      if (endText) { const done = cur; done.state = 'ended'; done.endText = endText; paint(); setTimeout(() => { if (cur === done) { cur = null; paint(); } }, 1800); return; }
    }
    cur = null; paint();
  }

  async function makePC() {
    const c = await getCfg(), call = cur;
    const pc = new RTCPeerConnection({ iceServers: c.iceServers });
    call.local.getTracks().forEach(t => pc.addTrack(t, call.local));
    pc.onicecandidate = e => { if (e.candidate) signal(call.id, 'ice', e.candidate.toJSON()); };
    pc.ontrack = e => { call.remote = e.streams[0] || new MediaStream([e.track]); if (call.kind !== 'video') { const a = new Audio(); a.srcObject = call.remote; a.play().catch(() => { }); call.audio = a; } paint(); };
    pc.onconnectionstatechange = () => {
      if (cur !== call) return;
      if (pc.connectionState === 'connected' && call.state !== 'active') { call.state = 'active'; call.startedAt = Date.now(); clearInterval(tick); tick = setInterval(paint, 1000); paint(); }
      if (pc.connectionState === 'failed') { signal(call.id, 'end'); cleanup('Connection lost'); }
    };
    call.pc = pc; call.iceQ = call.iceQ || [];
    return pc;
  }
  async function flushIce() { const c = cur; if (!c || !c.pc || !c.pc.remoteDescription) return; for (const x of c.iceQ.splice(0)) await c.pc.addIceCandidate(x).catch(() => { }); }

  const Call = HT.Call = {
    supported: canCall,
    busy: () => !!(cur || ringing),
    /* shopper calls a store */
    async start(storeId, kind, storeName) {
      if (cur || ringing) return info('You’re already on a call.');
      if (!canCall()) return info(whyNot());
      if (!HT.auth.s) return info('Sign in first to call a store.');
      cur = { role: 'caller', kind, peer: storeName, state: 'calling', micOn: true, camOn: true, iceQ: [] };
      paint();
      try { cur.local = await media(kind); paint(); }
      catch (e) { cur = null; paint(); return info(kind === 'video' ? 'Please allow camera and microphone to make a video call.' : 'Please allow the microphone to make a call.'); }
      try {
        const r = await api('POST', '/api/calls', { storeId, kind });
        if (!cur) { signal(r.id, 'end'); return; }
        cur.id = r.id;
        if (r.storeOnline) { cur.state = 'ringing'; ring(true); }
        else { cur.state = 'offline'; cur.note = 'The store isn’t online right now. Your call is saved as a missed call so they can get back to you.'; setTimeout(() => { if (cur && cur.id === r.id && cur.state === 'offline') { signal(r.id, 'end'); cleanup('Not answered'); } }, 6000); }
        paint();
      } catch (e) { cleanup(); info(e.message); }
    },
    /* events from the server's live stream */
    async handle(ev) {
      if (!ev || !ev.id) return;
      if (ev.type === 'ring') {
        if (cur || ringing) return;  // already busy: let it ring out
        ringing = { id: ev.id, kind: ev.kind, peer: ev.customer || 'Shopper' }; ring(true); paint(); return;
      }
      if (ringing && ringing.id === ev.id && ['taken', 'missed', 'end'].includes(ev.type)) { ringing = null; ring(false); paint(); if (ev.type !== 'taken') info('Missed call from a shopper'); return; }
      if (!cur || cur.id !== ev.id) return;
      const c = cur;
      try {
        if (ev.type === 'accept') { ring(false); c.state = 'connecting'; paint(); const pc = await makePC(); const o = await pc.createOffer(); await pc.setLocalDescription(o); signal(c.id, 'offer', { type: o.type, sdp: o.sdp }); }
        else if (ev.type === 'offer') { await c.pc.setRemoteDescription(ev.data); const a = await c.pc.createAnswer(); await c.pc.setLocalDescription(a); signal(c.id, 'answer', { type: a.type, sdp: a.sdp }); flushIce(); }
        else if (ev.type === 'answer') { await c.pc.setRemoteDescription(ev.data); flushIce(); }
        else if (ev.type === 'ice') { if (c.pc && c.pc.remoteDescription) await c.pc.addIceCandidate(ev.data).catch(() => { }); else c.iceQ.push(ev.data); }
        else if (ev.type === 'decline') cleanup('Store is busy — try chat');
        else if (ev.type === 'missed') cleanup('No answer');
        else if (ev.type === 'end') cleanup('Call ended');
      } catch (e) { signal(c.id, 'end'); cleanup('Call failed'); }
    }
  };

  async function accept(kindPick) {
    const r = ringing; if (!r) return;
    ringing = null; ring(false);
    if (!canCall()) { info(whyNot()); signal(r.id, 'decline'); paint(); return; }
    const kind = kindPick || r.kind;
    cur = { role: 'callee', id: r.id, kind, peer: r.peer, state: 'connecting', micOn: true, camOn: true, iceQ: [] };
    paint();
    try { cur.local = await media(kind); }
    catch (e) { try { cur.local = await media('audio'); cur.kind = 'audio'; } catch (e2) { signal(r.id, 'decline'); cleanup(); return info('Microphone is blocked, so the call was declined.'); } }
    await makePC();
    await signal(r.id, 'accept');
    paint();
  }

  root.addEventListener('click', e => {
    const b = e.target.closest('[data-call]'); if (!b) return;
    const a = b.dataset.call;
    if (a === 'accept') accept();
    if (a === 'accept-audio') accept('audio');
    if (a === 'decline' && ringing) { signal(ringing.id, 'decline'); ringing = null; ring(false); paint(); }
    if (a === 'hangup' && cur) { if (cur.id) signal(cur.id, 'end'); cleanup('Call ended'); }
    if (a === 'mute' && cur && cur.local) { cur.micOn = cur.micOn === false; cur.local.getAudioTracks().forEach(t => t.enabled = cur.micOn); paint(); }
    if (a === 'cam' && cur && cur.local) { cur.camOn = cur.camOn === false; cur.local.getVideoTracks().forEach(t => t.enabled = cur.camOn); paint(); }
  });
  // closing the tab mid-call hangs up for the other side too
  window.addEventListener('pagehide', () => {
    const id = (cur && cur.id) || (ringing && ringing.id); if (!id) return;
    const h = { 'Content-Type': 'application/json' };
    if (HT.auth.s) h.Authorization = 'Bearer ' + HT.auth.s;
    if (HT.auth.m) h['X-Merchant-Token'] = HT.auth.m;
    fetch(`/api/calls/${encodeURIComponent(id)}/signal`, { method: 'POST', headers: h, body: JSON.stringify({ type: cur ? 'end' : 'decline' }), keepalive: true }).catch(() => { });
  });
})();
