/* NGdrop — offline hotspot file transfer.
 * Two devices on the same Wi-Fi/hotspot connect with WebRTC. Instead of a signaling
 * server, the WebRTC offer/answer travel as QR codes (or copy-paste text).
 * No STUN/TURN servers are configured, so traffic never leaves the local network.
 */
'use strict';

const $ = (id) => document.getElementById(id);
const PREFIX = 'NGD1';                 // code format version
const HASH_LIMIT = 512 * 1024 * 1024;  // SHA-256 check for files up to 512 MB
const READ_BLOCK = 4 * 1024 * 1024;
const CHECK_URLS = [
  'https://www.gstatic.com/generate_204',
  'https://connectivitycheck.gstatic.com/generate_204',
  'https://cp.cloudflare.com/generate_204',
];

let pc = null, dc = null, role = null;
let camStream = null, scanning = false, detector = null;
let netSelf = null;
const outItems = new Map();
const inItems = new Map();
let sendQueue = [], sendBusy = false, prepChain = Promise.resolve();
let currentIn = null;

/* ---------------- helpers ---------------- */
const fx = window.FX || { setState() {}, setNet() {}, flow() {}, done() {}, alarm() {}, materialize: null };
const status = (html) => {
  const s = $('status'); s.innerHTML = html;
  s.classList.remove('flicker'); void s.offsetWidth; s.classList.add('flicker');
};
function setSendEnabled(on) {
  $('fileInput').disabled = !on; $('btnAskOffline').disabled = !on;
  $('dropZone').classList.toggle('disabled', !on);
}
const show = (id, on = true) => $(id).classList.toggle('hidden', !on);
const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
function fmtBytes(n) {
  if (n < 1024) return n + ' B';
  const u = ['KB', 'MB', 'GB', 'TB']; let i = -1;
  do { n /= 1024; i++; } while (n >= 1024 && i < u.length - 1);
  return n.toFixed(n < 10 ? 1 : 0) + ' ' + u[i];
}
function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;   // never innerHTML for peer-supplied text
  return e;
}
async function sha256(buf) {
  if (!crypto.subtle) return null;
  const h = await crypto.subtle.digest('SHA-256', buf);
  return [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
function send(obj) {
  if (dc && dc.readyState === 'open') dc.send(JSON.stringify(obj));
}

/* ---------------- internet check ---------------- */
async function probe(url, ms) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), ms);
  try {
    await fetch(url + '?nocache=' + Date.now(), {
      mode: 'no-cors', cache: 'no-store', credentials: 'omit',
      referrerPolicy: 'no-referrer', signal: ctl.signal,
    });
    return true;
  } catch { return false; } finally { clearTimeout(t); }
}
function setPill(id, online) {
  const p = $(id);
  p.className = 'pill ' + (online === null ? '' : online ? 'bad' : 'ok');
  p.textContent = online === null ? 'checking…' : online ? 'INTERNET ON' : 'no internet ✓';
}
async function checkInternet() {
  setPill('netSelf', null);
  fx.setNet(null);
  $('btnCheck').disabled = true;
  let online = false;
  if (navigator.onLine !== false) {
    const results = await Promise.all(CHECK_URLS.map((u) => probe(u, 4000)));
    online = results.some(Boolean);
  }
  netSelf = online;
  setPill('netSelf', online);
  fx.setNet(online);
  $('btnCheck').disabled = false;
  $('netHint').textContent = online
    ? 'This device can reach the internet. If your mobile data is OFF, that internet is coming through the hotspot — ask the owner to turn their mobile data off.'
    : 'No internet reachable — the link is local only. Safe to receive.';
  send({ t: 'net', online });
  return online;
}

/* ---------------- signal (offer/answer) encoding ---------------- */
function slimSdp(sdp) {
  // Drop TCP candidates (never needed on a LAN) to keep the QR code small.
  return sdp.split(/\r?\n/)
    .filter((l) => l && !(l.startsWith('a=candidate') && / tcp /i.test(l)))
    .join('\r\n') + '\r\n';
}
const b64u = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
function unb64u(s) {
  s = s.replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(s + '==='.slice((s.length + 3) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}
async function pipe(bytes, stream) {
  return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer());
}
async function encodeSignal(desc) {
  const text = (desc.type === 'offer' ? 'O' : 'A') + slimSdp(desc.sdp);
  const raw = new TextEncoder().encode(text);
  if ('CompressionStream' in window) {
    try { return PREFIX + 'z' + b64u(await pipe(raw, new CompressionStream('deflate-raw'))); } catch { /* fall through */ }
  }
  return PREFIX + 'p' + b64u(raw);
}
async function decodeSignal(input) {
  const s = String(input).replace(/\s+/g, '');
  const i = s.indexOf(PREFIX);
  if (i < 0) throw new Error('Not an NGdrop code');
  const code = s.slice(i);
  const bytes = unb64u(code.slice(PREFIX.length + 1));
  const flag = code[PREFIX.length];
  const raw = flag === 'z' ? await pipe(bytes, new DecompressionStream('deflate-raw')) : bytes;
  const text = new TextDecoder().decode(raw);
  return { type: text[0] === 'O' ? 'offer' : 'answer', sdp: text.slice(1) };
}

/* ---------------- QR display ---------------- */
function drawQR(text) {
  const qr = qrcode(0, 'L');
  qr.addData(text, 'Byte');
  qr.make();
  const n = qr.getModuleCount();
  const box = Math.min(window.innerWidth - 60, 420);
  const cell = Math.max(2, Math.floor(box / n));
  const c = $('qr');
  c.width = c.height = n * cell;
  if (fx.materialize) return fx.materialize(c, qr, cell);   // animated build-up, ends as a clean QR
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
  ctx.fillStyle = '#000';
  for (let r = 0; r < n; r++) for (let k = 0; k < n; k++) if (qr.isDark(r, k)) ctx.fillRect(k * cell, r * cell, cell, cell);
}
function showCode(qrText, code, hint) {
  drawQR(qrText);
  $('qrHint').innerHTML = hint;
  $('myCode').value = code;
  show('qrBox'); show('textFallback');
}

/* ---------------- camera + scanning ---------------- */
async function ensureCamera() {
  if (camStream && camStream.getVideoTracks().some((t) => t.readyState === 'live')) return true;
  try {
    camStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
    return true;
  } catch {
    camStream = null;
    show('textFallback'); $('textFallback').open = true;
    return false;
  }
}
function stopCamera() {
  stopScan();
  if (camStream) camStream.getTracks().forEach((t) => t.stop());
  camStream = null;
}
async function startScan() {
  if (!(await ensureCamera())) {
    status('Camera not available. Use the <b>text code</b> option below.');
    return;
  }
  const v = $('video');
  v.srcObject = camStream;
  show('scanBox');
  try { await v.play(); } catch { /* autoplay quirks */ }
  detector = null;
  if ('BarcodeDetector' in window) {
    try {
      const fmts = await BarcodeDetector.getSupportedFormats();
      if (fmts.includes('qr_code')) detector = new BarcodeDetector({ formats: ['qr_code'] });
    } catch { detector = null; }
  }
  scanning = true;
  scanLoop();
}
function stopScan() {
  scanning = false;
  show('scanBox', false);
  $('video').srcObject = null;
}
async function scanLoop() {
  if (!scanning) return;
  const v = $('video');
  let text = null;
  try {
    if (v.readyState >= 2 && v.videoWidth) {
      if (detector) {
        const r = await detector.detect(v);
        if (r.length) text = r[0].rawValue;
      } else {
        const c = $('scanCanvas');
        const scale = Math.min(1, 720 / v.videoWidth);
        c.width = Math.round(v.videoWidth * scale); c.height = Math.round(v.videoHeight * scale);
        const ctx = c.getContext('2d', { willReadFrequently: true });
        ctx.drawImage(v, 0, 0, c.width, c.height);
        const img = ctx.getImageData(0, 0, c.width, c.height);
        const r = jsQR(img.data, c.width, c.height, { inversionAttempts: 'attemptBoth' });
        if (r) text = r.data;
      }
    }
  } catch { detector = null; }
  if (text && text.includes(PREFIX)) {
    stopScan();
    handleCode(text);
    return;
  }
  setTimeout(scanLoop, 150);
}

/* ---------------- WebRTC ---------------- */
function resetPeer() {
  if (dc) { dc.onclose = dc.onopen = dc.onmessage = null; try { dc.close(); } catch {} }
  if (pc) { pc.oniceconnectionstatechange = pc.ondatachannel = null; try { pc.close(); } catch {} }
  pc = dc = null;
}
function newPeer() {
  resetPeer();
  pc = new RTCPeerConnection({ iceServers: [] });   // LAN only: no STUN, no TURN
  pc.ondatachannel = (e) => setupChannel(e.channel);
  pc.oniceconnectionstatechange = () => {
    const s = pc && pc.iceConnectionState;
    if (s === 'failed') status('❌ Could not connect. Make sure both devices are on the <b>same Wi-Fi/hotspot</b>, then try again.');
    if (s === 'closed') onDisconnected();
  };
  return pc;
}
function waitIce(p, ms = 3000) {
  return new Promise((res) => {
    if (p.iceGatheringState === 'complete') return res();
    const t = setTimeout(res, ms);
    p.addEventListener('icegatheringstatechange', () => {
      if (p.iceGatheringState === 'complete') { clearTimeout(t); res(); }
    });
  });
}
const baseUrl = () => location.href.split('#')[0];

async function startAsHost() {
  role = 'host';
  fx.setState('pairing');
  show('scanNext', false); show('qrBox', false);
  status('Allow the camera — it is used to scan the other device\'s reply code.');
  await ensureCamera();   // also lets the browser share real local IPs instead of hidden mDNS names
  newPeer();
  setupChannel(pc.createDataChannel('ngdrop', { ordered: true }));
  await pc.setLocalDescription(await pc.createOffer());
  await waitIce(pc);
  const code = await encodeSignal(pc.localDescription);
  showCode(baseUrl() + '#' + code, code,
    '<b>Step 1:</b> on the other device, scan this with its <b>camera app</b> (opens NGdrop) — or open NGdrop there and tap <b>Join</b>.');
  show('scanNext');
  status('Waiting for the other device… then tap <b>Scan their reply code</b>.');
}

async function joinWithOffer(sdp) {
  role = 'guest';
  fx.setState('pairing');
  show('scanNext', false);
  newPeer();
  await pc.setRemoteDescription({ type: 'offer', sdp });
  await pc.setLocalDescription(await pc.createAnswer());
  await waitIce(pc);
  const code = await encodeSignal(pc.localDescription);
  showCode(code, code,
    '<b>Step 2:</b> on the first device tap <b>Scan their reply code</b> and scan this.');
  status('Waiting for the first device to scan this reply code…');
  stopCamera();
}

async function acceptAnswer(sdp) {
  if (!pc || role !== 'host' || pc.signalingState !== 'have-local-offer') {
    status('That is a reply code. Tap <b>Start</b> first, then scan the reply.');
    return;
  }
  await pc.setRemoteDescription({ type: 'answer', sdp });
  if (!(dc && dc.readyState === 'open')) status('Connecting…');
  setTimeout(() => {
    if (pc && !(dc && dc.readyState === 'open')) status('Still not connected. Check that both devices are on the <b>same Wi-Fi</b> and tap Start again.');
  }, 20000);
}

async function handleCode(text) {
  try {
    const sig = await decodeSignal(text);
    if (sig.type === 'offer') {
      if (role === 'host' && pc && pc.signalingState === 'have-local-offer') {
        status('That is a <b>Start</b> code from another device. You tapped Start too — scan its <b>reply</b> code instead.');
        return;
      }
      await joinWithOffer(sig.sdp);
    } else {
      await acceptAnswer(sig.sdp);
    }
  } catch (e) {
    status('That code could not be read (' + (e.message || e) + '). Try again.');
  }
}

/* ---------------- data channel ---------------- */
function setupChannel(ch) {
  dc = ch;
  dc.binaryType = 'arraybuffer';
  dc.bufferedAmountLowThreshold = 1 << 20;
  dc.onopen = onConnected;
  dc.onclose = () => { if (dc === ch) onDisconnected(); };
  if (ch.readyState === 'open') queueMicrotask(onConnected);
  dc.onmessage = (e) => (typeof e.data === 'string' ? onControl(e.data) : onChunk(e.data));
}
let connectedFor = null;
function onConnected() {
  if (!dc || connectedFor === dc) return;
  connectedFor = dc;
  stopCamera();
  show('qrBox', false); show('scanNext', false); show('textFallback', false);
  show('transfer'); show('peerRequest', false);
  setSendEnabled(true);
  document.body.classList.add('linked');
  fx.setState('connected');
  status('✅ <b>Connected</b> directly to the other device over local Wi-Fi.');
  send({ t: 'net', online: netSelf });
  checkInternet();
  for (const it of outItems.values()) if (it.state === 'queued') prepare(it);
}
function onDisconnected() {
  if (!pc && !dc) return;
  resetPeer();
  role = null;
  sendQueue = []; sendBusy = false;
  if (currentIn) { markIn(currentIn, 'bad', 'Connection lost before the file finished.'); currentIn = null; }
  setSendEnabled(false);
  document.body.classList.remove('linked');
  fx.setState('idle');
  show('peerNetRow', false);
  status('Disconnected. Received files below can still be saved. Tap Start/Join to connect again.');
}

function onControl(raw) {
  let m; try { m = JSON.parse(raw); } catch { return; }
  switch (m.t) {
    case 'net':
      if (typeof m.online === 'boolean') { show('peerNetRow'); setPill('netPeer', m.online); }
      break;
    case 'ask-offline': showOfflineRequest(); break;
    case 'offer-file': onFileOffered(m); break;
    case 'accept': { const it = outItems.get(m.id); if (it && it.state === 'offered') { setOut(it, 'Accepted — waiting to send…'); it.state = 'accepted'; sendQueue.push(it); pumpSend(); } break; }
    case 'reject': { const it = outItems.get(m.id); if (it) { it.state = 'rejected'; setOut(it, 'Declined by receiver' + (m.reason ? ': ' + String(m.reason).slice(0, 120) : '.'), 'bad'); } break; }
    case 'start': { const it = inItems.get(m.id); if (it && it.state === 'accepted') { it.state = 'receiving'; it.t0 = performance.now(); currentIn = it; fx.flow('in', 0, 0); } break; }
    case 'end': { if (currentIn && currentIn.id === m.id) finishIn(currentIn); break; }
  }
}

function showOfflineRequest() {
  const b = $('peerRequest');
  b.replaceChildren(
    el('div', null, '⚠ The other person asks you to turn OFF mobile data / internet (keep the hotspot or Wi-Fi on).'),
  );
  const btn = el('button', 'small', 'I turned it off — check again');
  btn.onclick = async () => { const on = await checkInternet(); if (!on) show('peerRequest', false); };
  b.appendChild(btn);
  show('peerRequest');
}

/* ---------------- sending ---------------- */
function addOutgoing(file) {
  const id = uid();
  const li = el('li');
  li.append(el('div', 'name', file.name), el('div', 'meta', fmtBytes(file.size)));
  const st = el('div', 'meta', 'Queued'); const prog = el('progress'); prog.max = 1; prog.value = 0;
  li.append(st, prog);
  const list = $('outList'); list.querySelector('.empty')?.remove(); list.appendChild(li);
  const it = { id, file, li, st, prog, state: 'queued' };
  outItems.set(id, it);
  if (dc && dc.readyState === 'open') prepare(it);
}
function setOut(it, text, cls = 'meta') { it.st.className = cls; it.st.textContent = text; }
function prepare(it) {
  it.state = 'preparing';
  prepChain = prepChain.then(async () => {
    setOut(it, 'Computing checksum…');
    let sha = null;
    try { if (it.file.size <= HASH_LIMIT) sha = await sha256(await it.file.arrayBuffer()); } catch { sha = null; }
    it.sha = sha;
    send({ t: 'offer-file', id: it.id, name: it.file.name, size: it.file.size, type: it.file.type || '', sha });
    it.state = 'offered';
    setOut(it, 'Waiting for the receiver to accept…');
  });
}
function waitLow() {
  return new Promise((res) => {
    const done = () => { clearInterval(t); dc && dc.removeEventListener('bufferedamountlow', done); res(); };
    const t = setInterval(() => { if (!dc || dc.readyState !== 'open' || dc.bufferedAmount <= dc.bufferedAmountLowThreshold) done(); }, 100);
    dc.addEventListener('bufferedamountlow', done);
  });
}
async function pumpSend() {
  if (sendBusy) return;
  const it = sendQueue.shift();
  if (!it) return;
  sendBusy = true;
  try {
    const mms = (pc && pc.sctp && pc.sctp.maxMessageSize) || 16384;
    const chunk = Math.max(16384, Math.min(65536, mms));
    send({ t: 'start', id: it.id });
    it.state = 'sending';
    const t0 = performance.now();
    let off = 0, lastUi = 0;
    fx.flow('out', 0, 0);
    while (off < it.file.size) {
      if (!dc || dc.readyState !== 'open') throw new Error('connection closed');
      const buf = await it.file.slice(off, off + READ_BLOCK).arrayBuffer();
      for (let p = 0; p < buf.byteLength; p += chunk) {
        if (dc.bufferedAmount > 8 * 1024 * 1024) await waitLow();
        if (!dc || dc.readyState !== 'open') throw new Error('connection closed');
        dc.send(buf.slice(p, p + chunk));
      }
      off += buf.byteLength;
      const now = performance.now();
      if (now - lastUi > 200) {
        lastUi = now;
        it.prog.value = off / it.file.size;
        fx.flow('out', off / it.file.size, off / Math.max(0.001, (now - t0) / 1000));
        setOut(it, `Sending… ${fmtBytes(off)} / ${fmtBytes(it.file.size)} · ${fmtBytes(off / ((now - t0) / 1000))}/s`);
      }
    }
    send({ t: 'end', id: it.id });
    it.prog.value = 1; it.state = 'sent';
    setOut(it, 'Sent ✓', 'good');
    it.li.classList.add('done');
    fx.done('out');
  } catch (e) {
    it.state = 'failed';
    setOut(it, 'Failed: ' + e.message, 'bad');
  }
  sendBusy = false;
  pumpSend();
}

/* ---------------- receiving ---------------- */
const RISKY = new Set(('apk apks xapk aab exe msi msix bat cmd com scr pif vbs vbe js jse mjs wsf wsh ps1 psm1 jar hta cpl msc lnk ' +
  'reg dll sys sh bash command app dmg pkg deb rpm appimage ipa iso img vhd vhdx html htm xhtml svg mht mhtml url chm ' +
  'docm xlsm pptm dotm xlam').split(' '));
const ARCHIVE = new Set('zip rar 7z tar gz tgz bz2 xz cab'.split(' '));
const DOCLIKE = new Set('pdf jpg jpeg png gif webp heic mp4 mov mp3 wav doc docx xls xlsx ppt pptx txt csv'.split(' '));
const BIDI = /[‪-‮⁦-⁩‎‏]/;

function risksOf(name) {
  const out = [];
  if (BIDI.test(name)) out.push(['bad', 'The name contains hidden direction characters — a common trick to disguise the real file type.']);
  const parts = name.toLowerCase().split('.');
  const ext = parts.length > 1 ? parts.pop() : '';
  if (RISKY.has(ext)) out.push(['bad', `“.${ext}” files can run code or install apps. Only open if you fully trust the sender, after a virus scan.`]);
  if (RISKY.has(ext) && parts.length > 1 && DOCLIKE.has(parts[parts.length - 1])) out.push(['bad', 'Double extension — this looks like a document/photo but is really a program.']);
  if (ARCHIVE.has(ext)) out.push(['warn', 'Archive — scan the files inside after extracting.']);
  if (!ext) out.push(['warn', 'No file extension — type unknown.']);
  return out;
}
function safeName(n) {
  return String(n).replace(BIDI, '').replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').slice(0, 180) || 'file';
}
function markIn(it, cls, text) { it.st.className = cls; it.st.textContent = text; }

function onFileOffered(m) {
  if (typeof m.id !== 'string' || typeof m.name !== 'string' || !Number.isFinite(m.size) || m.size < 0) return;
  const name = m.name.slice(0, 300);
  const li = el('li');
  li.append(el('div', 'name', name),
    el('div', 'meta', `${fmtBytes(m.size)}${m.type ? ' · ' + String(m.type).slice(0, 80) : ''}`));
  for (const [lvl, msg] of risksOf(name)) li.append(el('div', lvl, '⚠ ' + msg));
  const st = el('div', 'meta', 'Wants to send you this file.');
  const prog = el('progress'); prog.max = 1; prog.value = 0; prog.classList.add('hidden');
  const actions = el('div', 'actions');
  const ok = el('button', 'small', 'Accept'); const no = el('button', 'small ghost', 'Decline');
  actions.append(ok, no);
  li.append(st, prog, actions);
  const list = $('inList'); list.querySelector('.empty')?.remove(); list.prepend(li);
  const it = { id: m.id, name, size: m.size, sha: typeof m.sha === 'string' ? m.sha : null, li, st, prog, actions, chunks: [], got: 0, state: 'offered', lastUi: 0 };
  inItems.set(m.id, it);

  ok.onclick = async () => {
    if ($('gate').checked) {
      markIn(it, 'meta', 'Checking the connection has no internet…');
      ok.disabled = true;
      const online = await checkInternet();
      ok.disabled = false;
      if (online) {
        fx.alarm();
        markIn(it, 'bad', 'Blocked: this connection has internet. Turn off mobile data on both devices (see Network safety), then tap Accept again.');
        return;
      }
    }
    if (!dc || dc.readyState !== 'open') { markIn(it, 'bad', 'Not connected.'); return; }
    it.state = 'accepted';
    actions.replaceChildren();
    prog.classList.remove('hidden');
    markIn(it, 'meta', 'Accepted — waiting for data…');
    send({ t: 'accept', id: it.id });
  };
  no.onclick = () => {
    it.state = 'rejected';
    actions.replaceChildren();
    markIn(it, 'meta', 'Declined.');
    send({ t: 'reject', id: it.id, reason: 'declined' });
  };
}
function onChunk(buf) {
  const it = currentIn;
  if (!it) return;                       // unsolicited data is ignored
  it.chunks.push(buf); it.got += buf.byteLength;
  if (it.got > it.size) {                // more data than announced: drop it
    it.chunks = []; it.state = 'failed'; currentIn = null;
    markIn(it, 'bad', 'Rejected: sender sent more data than announced.');
    return;
  }
  const now = performance.now();
  if (now - it.lastUi > 200) {
    it.lastUi = now; it.prog.value = it.size ? it.got / it.size : 1;
    fx.flow('in', it.prog.value, it.got / Math.max(0.001, (now - it.t0) / 1000));
    markIn(it, 'meta', `Receiving… ${fmtBytes(it.got)} / ${fmtBytes(it.size)}`);
  }
}
async function finishIn(it) {
  currentIn = null;
  if (it.got !== it.size) { it.state = 'failed'; it.chunks = []; markIn(it, 'bad', 'Incomplete file — discarded.'); return; }
  // application/octet-stream: the browser downloads it instead of opening/rendering it.
  const blob = new Blob(it.chunks, { type: 'application/octet-stream' });
  it.chunks = [];
  it.prog.value = 1;
  markIn(it, 'meta', 'Verifying checksum…');
  let verdict = ['warn', 'Received. Checksum not verified (file too large or not supported).'];
  if (it.sha && it.size <= HASH_LIMIT) {
    const mine = await sha256(await blob.arrayBuffer());
    if (mine === null) verdict = ['warn', 'Received. This browser cannot verify the checksum (needs https).'];
    else if (mine === it.sha) verdict = ['good', 'Received ✓ SHA-256 matches what the sender sent (not corrupted or altered in transit).'];
    else { it.state = 'failed'; fx.alarm(); markIn(it, 'bad', 'Checksum MISMATCH — file corrupted or altered. Discarded.'); return; }
    it.li.append(el('code', null, 'SHA-256 ' + it.sha));
  }
  it.state = 'done';
  it.li.classList.add('done');
  fx.done('in');
  markIn(it, verdict[0], verdict[1]);
  const save = el('button', 'small', 'Save file');
  save.onclick = () => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = safeName(it.name);
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  };
  it.actions.replaceChildren(save);
}

/* ---------------- wiring ---------------- */
$('btnCheck').onclick = checkInternet;
$('btnStart').onclick = () => startAsHost().catch((e) => status('Error: ' + e.message));
$('btnJoin').onclick = () => {
  role = 'guest'; fx.setState('pairing'); show('qrBox', false); show('scanNext', false); show('textFallback');
  status('Scan the QR code shown on the first device.');
  startScan();
};
$('btnScanReply').onclick = () => { status('Scan the reply code on the other device.'); startScan(); };
$('btnStopScan').onclick = stopScan;
$('btnCopy').onclick = async () => {
  try { await navigator.clipboard.writeText($('myCode').value); $('btnCopy').textContent = 'Copied ✓'; }
  catch { $('myCode').select(); }
};
$('btnUseCode').onclick = () => handleCode($('theirCode').value);
$('fileInput').onchange = (e) => { for (const f of e.target.files) addOutgoing(f); e.target.value = ''; };
$('btnAskOffline').onclick = () => { send({ t: 'ask-offline' }); $('btnAskOffline').textContent = 'Request sent ✓'; };
$('btnDisconnect').onclick = () => { onDisconnected(); stopCamera(); };

// Offline support: cache the whole app so a bookmark / home-screen icon works with no internet.
if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
  navigator.serviceWorker.register('sw.js')
    .then(() => navigator.serviceWorker.ready)
    .then(() => { $('offlineReady').textContent = '✓ Saved for offline use — bookmark this page or install it.'; })
    .catch(() => { $('offlineReady').textContent = 'Offline saving failed — keep this tab open.'; });
} else {
  $('offlineReady').textContent = 'Offline saving needs the https link.';
}
let installEvt = null;
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installEvt = e; show('btnInstall'); });
$('btnInstall').onclick = async () => { if (installEvt) { installEvt.prompt(); installEvt = null; show('btnInstall', false); } };

// drag & drop onto the drop zone
const dz = $('dropZone');
['dragenter', 'dragover'].forEach((ev) => dz.addEventListener(ev, (e) => { e.preventDefault(); dz.classList.add('over'); }));
['dragleave', 'drop'].forEach((ev) => dz.addEventListener(ev, (e) => { e.preventDefault(); dz.classList.remove('over'); }));
dz.addEventListener('drop', (e) => { if (dc && dc.readyState === 'open') for (const f of e.dataTransfer.files) addOutgoing(f); });

setSendEnabled(false);
checkInternet();
// Opened by scanning the Start QR with the phone's camera app: the offer is in the #hash.
function codeFromHash() {
  if (!location.hash.includes(PREFIX)) return;
  const h = location.hash.slice(1);
  history.replaceState(null, '', location.pathname + location.search);
  status('Code received from the other device — preparing reply…');
  handleCode(h);
}
codeFromHash();
window.addEventListener('hashchange', codeFromHash);   // page was already open in this tab

// test hook (used by automated tests only)
window.__ngdrop = { encodeSignal, decodeSignal, handleCode, get dc() { return dc; }, get pc() { return pc; }, addOutgoing };
