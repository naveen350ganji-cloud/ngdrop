/* NGdrop — ShareIt-style file sharing in the browser.
 *
 * Discovery: devices on the same network share the same public IP address. Each device hashes
 * that IP into a private room name and joins it through Trystero (public Nostr relays used only
 * to exchange WebRTC connection details, encrypted with the room key). Optionally a manual
 * room code is used instead.
 * Transfer: files go over a direct WebRTC data channel between the two devices, so on a
 * hotspot they travel over the local Wi-Fi only.
 */
'use strict';

const $ = (id) => document.getElementById(id);
const APP_ID = 'ngdrop.naveen350ganji-cloud.github.io';
const CH_ID = 777;                       // our own negotiated data channel for file data
const HASH_LIMIT = 512 * 1024 * 1024;    // SHA-256 check for files up to 512 MB
const READ_BLOCK = 4 * 1024 * 1024;
const isLocal = ['localhost', '127.0.0.1'].includes(location.hostname);
const TEST_RELAY = isLocal ? new URLSearchParams(location.search).get('relay') : null;   // automated tests only
const fx = window.FX || { flow() {}, stop() {}, done() {}, alarm() {} };

/* ======================= small helpers ======================= */
const store = {
  get(k, d) { try { const v = localStorage.getItem('ngdrop.' + k); return v === null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem('ngdrop.' + k, JSON.stringify(v)); } catch { /* private mode */ } },
};
const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
function fmtBytes(n) {
  if (!n) return '0 B';
  if (n < 1024) return n + ' B';
  const u = ['KB', 'MB', 'GB', 'TB']; let i = -1;
  do { n /= 1024; i++; } while (n >= 1024 && i < u.length - 1);
  return n.toFixed(n < 10 ? 1 : 0) + ' ' + u[i];
}
function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;     // peer-supplied text is only ever set as text
  return e;
}
const hashStr = (s) => { let h = 2166136261; for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return h >>> 0; };
const COLORS = ['#0ea5e9', '#06b6d4', '#6366f1', '#ec4899', '#f59e0b', '#10b981', '#8b5cf6', '#f43f5e', '#14b8a6', '#3b82f6'];
const colorFor = (name) => COLORS[hashStr(name || '?') % COLORS.length];
async function sha256hex(buf) {
  if (!crypto.subtle) return null;
  const h = await crypto.subtle.digest('SHA-256', buf);
  return [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
let toastT = 0;
function toast(msg, ms = 3200) {
  const t = $('toast'); t.textContent = msg; t.classList.remove('hidden');
  clearTimeout(toastT); toastT = setTimeout(() => t.classList.add('hidden'), ms);
}

/* ======================= device identity ======================= */
const ICONS = {
  phone: '<rect x="7" y="2.5" width="10" height="19" rx="2.2"/><path d="M11 18.5h2"/>',
  tablet: '<rect x="4.5" y="3" width="15" height="18" rx="2.2"/><path d="M11 18h2"/>',
  laptop: '<rect x="4" y="5" width="16" height="10.5" rx="1.6"/><path d="M2 19h20"/>',
};
const DEV_ICON = { android: 'phone', iphone: 'phone', tablet: 'tablet', windows: 'laptop', mac: 'laptop', linux: 'laptop' };
const DEV_LABEL = { android: 'Android', iphone: 'iPhone', tablet: 'Tablet', windows: 'Windows PC', mac: 'Mac', linux: 'Computer' };
function devType() {
  const u = navigator.userAgent;
  if (/iPhone|iPod/i.test(u)) return 'iphone';
  if (/iPad/i.test(u) || (/Macintosh/.test(u) && navigator.maxTouchPoints > 1)) return 'tablet';
  if (/Android/i.test(u)) return /Mobile/i.test(u) ? 'android' : 'tablet';
  if (/Windows/i.test(u)) return 'windows';
  if (/Mac/i.test(u)) return 'mac';
  return 'linux';
}
function setAvatar(node, name, dev) {
  node.style.setProperty('--c', colorFor(name));
  node.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[DEV_ICON[dev] || 'phone']}</svg>`;   // fixed markup only
}
const ADJ = ['Sky', 'Ocean', 'Sunny', 'Cloud', 'Breezy', 'Misty', 'Azure', 'Coral', 'Minty', 'Lucky', 'Swift', 'Happy', 'Cosmic', 'Pixel', 'Silver', 'Golden'];
const ANIMAL = ['Falcon', 'Dolphin', 'Panda', 'Otter', 'Koala', 'Fox', 'Owl', 'Tiger', 'Penguin', 'Turtle', 'Parrot', 'Rabbit', 'Whale', 'Eagle', 'Lynx', 'Seal'];
const randomName = () => ADJ[(Math.random() * ADJ.length) | 0] + ' ' + ANIMAL[(Math.random() * ANIMAL.length) | 0];
const me = { name: store.get('name', null) || randomName(), dev: devType() };
store.set('name', me.name);
const profile = () => ({ v: 2, name: me.name, dev: me.dev });

function renderMe() {
  setAvatar($('meAva'), me.name, me.dev);
  $('meName').textContent = me.name;
  $('recvName').textContent = me.name;
}

/* ======================= navigation ======================= */
const PANELS = ['pHome', 'pPick', 'pDevices', 'pSending', 'pReceive'];
let current = 'pHome';
function go(id) {
  current = id;
  for (const p of PANELS) $(p).classList.toggle('hidden', p !== id);
  $('radar').classList.toggle('selecting', id === 'pDevices');
  if (id !== 'pDevices') for (const P of peers.values()) P.sel = false;
  renderPeers();
  if (id === 'pPick') renderPicked();
}
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-go]');
  if (b) go(b.dataset.go);
});

/* ======================= network + discovery ======================= */
let room = null, hello = null, roomKey = null, online = null;
const peers = new Map();   // peerId -> peer state

async function fetchT(url, ms) {
  const c = new AbortController(); const t = setTimeout(() => c.abort(), ms);
  try { return await fetch(url, { cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer', signal: c.signal }); }
  finally { clearTimeout(t); }
}
const IP_SOURCES = [
  ['https://api.ipify.org?format=json', (t) => JSON.parse(t).ip],
  ['https://www.cloudflare.com/cdn-cgi/trace', (t) => (t.match(/^ip=(.+)$/m) || [])[1]],
  ['https://api64.ipify.org?format=json', (t) => JSON.parse(t).ip],
];
async function publicIp() {
  if (navigator.onLine === false) return null;
  for (const [url, parse] of IP_SOURCES) {
    try { const r = await fetchT(url, 5000); if (r.ok) { const ip = parse(await r.text()); if (ip) return String(ip).trim(); } } catch { /* try next */ }
  }
  return null;
}
function setNet(state) {
  const c = $('netChip'); c.className = 'chip ' + state;
  $('netText').textContent = { checking: 'Checking…', online: 'Internet on', offline: 'No internet' }[state];
}
const busy = () => [...peers.values()].some((P) => P.inc || P.sending);
async function refreshNet() {
  if (!room) setNet('checking');
  const ip = TEST_RELAY ? '127.0.0.1' : await publicIp();
  online = !!ip;
  setNet(online ? 'online' : 'offline');
  const code = (store.get('room', '') || '').trim().toLowerCase();
  const key = code ? 'code:' + code : ip ? 'ip:' + ip : null;
  if (key && key !== roomKey && !busy()) await joinNet(key);
  updateNote();
  return online;
}

async function joinNet(key) {
  if (room) { const old = room; room = null; try { await old.leave(); } catch { /* ignore */ } }
  for (const P of [...peers.values()]) dropPeer(P.id);
  roomKey = key;
  const roomId = (await sha256hex(new TextEncoder().encode(APP_ID + '|' + key))).slice(0, 32);
  const cfg = { appId: APP_ID, password: roomId, identity: 'none' };
  if (TEST_RELAY) cfg.relayConfig = { urls: [TEST_RELAY] };
  try {
    room = Trystero.joinRoom(cfg, roomId);
  } catch (e) {
    console.error(e); toast('Could not start discovery: ' + e.message); return;
  }
  hello = room.makeAction('hello');
  hello.onMessage((p, { peerId }) => onHello(peerId, p));
  room.onPeerJoin(({ peerId }) => onPeerJoin(peerId));
  room.onPeerLeave(({ peerId }) => dropPeer(peerId));
}

function getPeer(id) {
  let P = peers.get(id);
  if (!P) {
    P = { id, name: '', dev: 'phone', ready: false, gotHello: false, ch: null, sel: false, chain: Promise.resolve(),
      answers: new Map(), inc: null, sending: false, bubble: null, row: null };
    peers.set(id, P);
  }
  return P;
}
function onPeerJoin(id) {
  const P = getPeer(id);
  attachChannel(P, 0);
}
// Open our own negotiated data channel on the WebRTC connection Trystero made, then say hello.
function attachChannel(P, tries) {
  if (!room || !peers.has(P.id)) return;
  if (!P.ch) {
    const info = room.getPeers()[P.id];
    const pc = info && info.connection;
    if (!pc) { if (tries < 30) setTimeout(() => attachChannel(P, tries + 1), 300); return; }
    try { setupChannel(P, pc.createDataChannel('ngdrop-files', { negotiated: true, id: CH_ID, ordered: true })); }
    catch (e) { console.warn('channel', e); return; }
  }
  hello.send(profile(), { target: P.id }).catch(() => {});
}
function onHello(id, p) {
  if (!p || typeof p !== 'object') return;
  const P = getPeer(id);
  P.name = String(p.name || 'Device').replace(/[‪-‮⁦-⁩]/g, '').slice(0, 32) || 'Device';
  P.dev = DEV_LABEL[p.dev] ? p.dev : 'android';
  const first = !P.gotHello;
  P.gotHello = true;
  if (!P.ch) attachChannel(P, 0);
  updateReady(P);
  if (first) toast(`${P.name} is nearby`);
}
function updateReady(P) { P.ready = P.gotHello && P.ch && P.ch.readyState === 'open'; renderPeers(); }
function dropPeer(id) {
  const P = peers.get(id);
  if (!P) return;
  peers.delete(id);
  for (const res of P.answers.values()) res('disconnected');
  P.answers.clear();
  if (P.inc) failIncoming(P, 'Connection lost');
  if (P.bubble) { const b = P.bubble; b.style.opacity = '0'; b.style.transform = 'translate(-50%,-50%) scale(.3)'; setTimeout(() => b.remove(), 300); }
  offerQueue.splice(0, offerQueue.length, ...offerQueue.filter((o) => o.P !== P));
  if (shownOffer && shownOffer.P === P) closeOffer();
  renderPeers();
}

/* ======================= radar + device list ======================= */
function updateNote() {
  const n = [...peers.values()].filter((P) => P.gotHello).length;
  let txt;
  if (n) txt = n === 1 ? '1 device nearby' : `${n} devices nearby`;
  else if (online === false && !room) txt = 'No internet — turn on data for a few seconds so devices can find each other';
  else txt = 'Looking for nearby devices… open this page on the other device';
  $('radarNote').textContent = txt;
}
function renderPeers() {
  const list = [...peers.values()].filter((P) => P.gotHello);
  const layer = $('peerLayer');
  const n = list.length;
  list.forEach((P, i) => {
    if (!P.bubble) {
      const b = el('button', 'peer');
      b.type = 'button';
      const ava = el('span', 'ava'); const nm = el('span', 'pname'); const ck = el('span', 'check', '✓');
      b.append(ava, nm, ck);
      b.style.setProperty('--d', (Math.random() * -3).toFixed(2) + 's');
      b.addEventListener('click', () => onPeerTap(P));
      layer.appendChild(b);
      P.bubble = b;
    }
    // place around me on an ellipse, starting at the top
    const ang = -Math.PI / 2 + (n === 1 ? 0 : (i / n) * Math.PI * 2) + (n === 2 ? Math.PI / 2 : 0);
    P.bubble.style.left = (50 + Math.cos(ang) * 36) + '%';
    P.bubble.style.top = (51 + Math.sin(ang) * 33) + '%';
    setAvatar(P.bubble.querySelector('.ava'), P.name, P.dev);
    P.bubble.querySelector('.pname').textContent = P.name;
    P.bubble.classList.toggle('sel', P.sel);
    P.bubble.classList.toggle('pending', !P.ready);
    P.bubble.title = `${P.name} · ${DEV_LABEL[P.dev]}${P.ready ? '' : ' · connecting…'}`;
  });
  // device list on the "choose devices" step
  const dl = $('devList');
  dl.replaceChildren();
  for (const P of list) {
    const li = el('li'); if (P.sel) li.classList.add('sel');
    const ava = el('span', 'ava'); setAvatar(ava, P.name, P.dev);
    const g = el('div', 'grow'); g.append(el('div', 'fname', P.name), el('div', 'fmeta', DEV_LABEL[P.dev] + (P.ready ? '' : ' · connecting…')));
    li.append(ava, g, el('span', 'tick', '✓'));
    li.addEventListener('click', () => onPeerTap(P));
    dl.appendChild(li);
  }
  $('noDevHelp').classList.toggle('hidden', n > 0);
  const nsel = list.filter((P) => P.sel).length;
  $('btnDoSend').disabled = nsel === 0;
  $('btnDoSend').textContent = nsel > 1 ? `Send to ${nsel} devices` : 'Send';
  $('btnSelAll').textContent = n && nsel === n ? 'Clear' : 'Select all';
  updateNote();
}
function onPeerTap(P) {
  if (current === 'pDevices') {
    if (!P.ready) { toast(`${P.name} is still connecting…`); return; }
    P.sel = !P.sel; renderPeers();
  } else if (current === 'pHome' || current === 'pReceive') {
    preselect = P.id; go('pPick');
  }
}
let preselect = null;

/* ======================= picking files / folders ======================= */
let picked = [];   // [{file, path}]
function addPicked(files) {
  const seen = new Set(picked.map((p) => p.path + '|' + p.file.size));
  let added = 0;
  for (const it of files) {
    const k = it.path + '|' + it.file.size;
    if (!seen.has(k)) { seen.add(k); picked.push(it); added++; }
  }
  renderPicked();
  return added;
}
const fromInput = (list) => [...list].map((f) => ({ file: f, path: f.webkitRelativePath || f.name }));
function iconFor(name, type) {
  const ext = (name.split('.').pop() || '').toLowerCase();
  if (/^image\//.test(type) || /^(jpe?g|png|gif|webp|heic|bmp|svg)$/.test(ext)) return '🖼️';
  if (/^video\//.test(type) || /^(mp4|mov|mkv|avi|webm)$/.test(ext)) return '🎬';
  if (/^audio\//.test(type) || /^(mp3|wav|m4a|aac|flac|ogg)$/.test(ext)) return '🎵';
  if (/^(zip|rar|7z|tar|gz)$/.test(ext)) return '🗜️';
  if (/^(apk|exe|msi|bat|cmd|sh|jar)$/.test(ext)) return '⚙️';
  if (/^(pdf)$/.test(ext)) return '📕';
  if (/^(docx?|xlsx?|pptx?|txt|csv|odt)$/.test(ext)) return '📄';
  return '📎';
}
function renderPicked() {
  const ul = $('pickList'); ul.replaceChildren();
  const groups = new Map();
  for (const it of picked) {
    const slash = it.path.indexOf('/');
    const key = slash > 0 ? 'dir:' + it.path.slice(0, slash) : 'file:' + it.path + '|' + it.file.size;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(it);
  }
  for (const [key, items] of groups) {
    const isDir = key.startsWith('dir:');
    const size = items.reduce((s, i) => s + i.file.size, 0);
    const li = el('li');
    const name = isDir ? key.slice(4) : items[0].file.name;
    li.append(el('span', 'ficon', isDir ? '📁' : iconFor(name, items[0].file.type)));
    const g = el('div', 'grow');
    g.append(el('div', 'fname', name), el('div', 'fmeta', isDir ? `${items.length} files · ${fmtBytes(size)}` : fmtBytes(size)));
    const x = el('button', 'x', '×'); x.type = 'button'; x.setAttribute('aria-label', 'Remove');
    x.onclick = () => { picked = picked.filter((p) => !items.includes(p)); renderPicked(); };
    li.append(g, x);
    ul.appendChild(li);
  }
  const total = picked.reduce((s, i) => s + i.file.size, 0);
  $('pickSummary').textContent = picked.length ? `${picked.length} file${picked.length > 1 ? 's' : ''} · ${fmtBytes(total)}` : 'Nothing selected';
  $('btnNext').disabled = !picked.length;
}
// drag & drop, including whole folders (Chrome/Edge/Firefox on Windows/Mac)
async function readEntry(entry, prefix) {
  if (entry.isFile) {
    const file = await new Promise((res, rej) => entry.file(res, rej));
    return [{ file, path: prefix + file.name }];
  }
  if (entry.isDirectory) {
    const reader = entry.createReader(); const out = [];
    for (;;) {
      const batch = await new Promise((res, rej) => reader.readEntries(res, rej));
      if (!batch.length) break;
      for (const e of batch) out.push(...await readEntry(e, prefix + entry.name + '/'));
    }
    return out;
  }
  return [];
}

/* ======================= sending ======================= */
function ctl(P, obj) { if (P.ch && P.ch.readyState === 'open') P.ch.send(JSON.stringify(obj)); }
function waitLow(ch) {
  return new Promise((res) => {
    const done = () => { clearInterval(t); ch.removeEventListener('bufferedamountlow', done); res(); };
    const t = setInterval(() => { if (ch.readyState !== 'open' || ch.bufferedAmount <= ch.bufferedAmountLowThreshold) done(); }, 100);
    ch.addEventListener('bufferedamountlow', done);
  });
}
function makeRow(P, list) {
  const li = el('li');
  const ava = el('span', 'ava'); setAvatar(ava, P.name, P.dev);
  const g = el('div', 'grow');
  const st = el('div', 'state', 'Waiting…');
  g.append(el('div', 'fname', P.name), st);
  const bar = el('div', 'bar2'); const fill = el('i'); bar.appendChild(fill);
  li.append(ava, g, bar);
  list.appendChild(li);
  return {
    set(t) { st.textContent = t; },
    prog(f) { fill.style.width = Math.round(f * 100) + '%'; },
    done(t) { li.classList.add('done'); fill.style.width = '100%'; st.textContent = t; },
    fail(t) { li.classList.add('failed'); st.textContent = t; },
  };
}
let sendJobs = 0;
function startSend(targets) {
  const items = picked.slice();
  const total = items.reduce((s, i) => s + i.file.size, 0);
  $('sendRows').replaceChildren();
  $('sendTitle').textContent = `Sending ${items.length} file${items.length > 1 ? 's' : ''} · ${fmtBytes(total)}`;
  go('pSending');
  for (const P of targets) {
    const row = makeRow(P, $('sendRows'));
    sendJobs++;
    P.chain = P.chain.then(() => sendBatch(P, items, total, row)).catch((e) => row.fail('Failed: ' + e.message))
      .finally(() => { sendJobs--; if (!sendJobs) $('sendTitle').textContent = 'All done'; });
  }
}
async function sendBatch(P, items, total, row) {
  if (!peers.has(P.id) || !P.ready) { row.fail('Device not connected'); return; }
  const bid = uid();
  row.set(`Waiting for ${P.name} to accept…`);
  const answer = new Promise((res) => P.answers.set(bid, res));
  ctl(P, {
    t: 'offer', bid, total,
    files: items.map((it, i) => ({ i, name: it.file.name.slice(0, 255), path: it.path.slice(0, 500), size: it.file.size, type: (it.file.type || '').slice(0, 100) })),
  });
  const ok = await answer;
  if (ok !== true) { row.fail(ok === false ? 'Declined' : 'Disconnected'); return; }
  P.sending = true;
  try {
    const ch = P.ch;
    const pc = room && room.getPeers()[P.id] && room.getPeers()[P.id].connection;
    const mms = (pc && pc.sctp && pc.sctp.maxMessageSize) || 16384;
    const chunk = Math.max(16384, Math.min(65536, mms));
    const t0 = performance.now();
    let sent = 0, lastUi = 0;
    const update = () => {
      const now = performance.now();
      const rate = sent / Math.max(0.001, (now - t0) / 1000);
      row.prog(total ? sent / total : 1);
      row.set(`${fmtBytes(sent)} of ${fmtBytes(total)} · ${fmtBytes(rate)}/s`);
      if (P.bubble) { P.bubble.classList.add('xfer'); P.bubble.style.setProperty('--p', total ? sent / total : 1); }
      fx.flow('out:' + P.id, $('meBubble'), P.bubble, rate);
    };
    for (const [i, it] of items.entries()) {
      const f = it.file;
      let sha = null;
      if (f.size <= HASH_LIMIT) { try { sha = await sha256hex(await f.arrayBuffer()); } catch { sha = null; } }
      ctl(P, { t: 'fs', bid, i });
      let off = 0;
      while (off < f.size) {
        if (ch.readyState !== 'open') throw new Error('connection lost');
        const buf = await f.slice(off, off + READ_BLOCK).arrayBuffer();
        for (let p = 0; p < buf.byteLength; p += chunk) {
          if (ch.bufferedAmount > 8 * 1024 * 1024) await waitLow(ch);
          if (ch.readyState !== 'open') throw new Error('connection lost');
          ch.send(buf.slice(p, p + chunk));
        }
        off += buf.byteLength; sent += buf.byteLength;
        if (performance.now() - lastUi > 150) { lastUi = performance.now(); update(); }
      }
      ctl(P, { t: 'fe', bid, i, sha });
    }
    ctl(P, { t: 'bd', bid });
    update();
    row.done(`Sent ✓  ${items.length} file${items.length > 1 ? 's' : ''}`);
    fx.stop('out:' + P.id);
    fx.done(P.bubble);
  } finally {
    P.sending = false;
    if (P.bubble) P.bubble.classList.remove('xfer');
  }
}

/* ======================= receiving ======================= */
const RISKY = new Set(('apk apks xapk aab exe msi msix bat cmd com scr pif vbs vbe js jse mjs wsf wsh ps1 psm1 jar hta cpl msc lnk ' +
  'reg dll sys sh bash command app dmg pkg deb rpm appimage ipa iso img vhd vhdx html htm xhtml svg mht mhtml url chm docm xlsm pptm dotm xlam').split(' '));
const DOCLIKE = new Set('pdf jpg jpeg png gif webp heic mp4 mov mp3 wav doc docx xls xlsx ppt pptx txt csv'.split(' '));
const BIDI = /[‪-‮⁦-⁩‎‏]/;
function risksOf(name) {
  const out = [];
  if (BIDI.test(name)) out.push('Hidden characters in the name — may be disguising the real file type.');
  const parts = name.toLowerCase().split('.');
  const ext = parts.length > 1 ? parts.pop() : '';
  if (RISKY.has(ext)) out.push(`“.${ext}” can install apps or run code. Only open if you trust the sender.`);
  if (RISKY.has(ext) && parts.length > 1 && DOCLIKE.has(parts[parts.length - 1])) out.push('Double extension — looks like a photo/document but is really a program.');
  return out;
}
function safeSeg(s) { return String(s).replace(BIDI, '').replace(/[\\:*?"<>|\x00-\x1f]/g, '_').trim().slice(0, 120); }
function safePath(p) {
  const segs = String(p).split('/').map(safeSeg).filter((s) => s && s !== '.' && s !== '..');
  return segs.join('/') || 'file';
}

const offerQueue = [];
let shownOffer = null;
function onControl(P, raw) {
  let m; try { m = JSON.parse(raw); } catch { return; }
  if (!m || typeof m.bid !== 'string') return;
  switch (m.t) {
    case 'offer': {
      if (!Array.isArray(m.files) || !m.files.length || m.files.length > 100000) return;
      const files = m.files.map((f, i) => ({
        i, name: String(f.name || 'file').slice(0, 255), path: safePath(f.path || f.name || 'file'),
        size: Number.isFinite(f.size) && f.size >= 0 ? f.size : 0, type: String(f.type || '').slice(0, 100),
      }));
      offerQueue.push({ P, bid: m.bid, files, total: files.reduce((s, f) => s + f.size, 0) });
      showNextOffer();
      break;
    }
    case 'accept': case 'reject': {
      const res = P.answers.get(m.bid);
      if (res) { P.answers.delete(m.bid); res(m.t === 'accept'); }
      break;
    }
    case 'fs': {
      const inc = P.inc;
      if (inc && inc.bid === m.bid && inc.files[m.i]) inc.cur = { i: m.i, chunks: [], got: 0, crc: 0xFFFFFFFF };
      break;
    }
    case 'fe': {
      const inc = P.inc;
      if (inc && inc.bid === m.bid && inc.cur && inc.cur.i === m.i) {
        const cur = inc.cur; inc.cur = null;
        inc.pending.push(finishFile(P, inc, cur, typeof m.sha === 'string' ? m.sha : null));
      }
      break;
    }
    case 'bd': {
      const inc = P.inc;
      if (inc && inc.bid === m.bid) finishBatch(P, inc);
      break;
    }
  }
}
function onData(P, buf) {
  const inc = P.inc, cur = inc && inc.cur;
  if (!cur) return;                      // data nobody asked for is dropped
  cur.chunks.push(buf);
  cur.got += buf.byteLength; inc.got += buf.byteLength;
  cur.crc = crcUpdate(cur.crc, new Uint8Array(buf));
  if (cur.got > inc.files[cur.i].size) { failIncoming(P, 'Sender sent more data than announced — stopped.'); return; }
  const now = performance.now();
  if (now - inc.lastUi > 150) {
    inc.lastUi = now;
    const rate = inc.got / Math.max(0.001, (now - inc.t0) / 1000);
    inc.ui.prog(inc.total ? inc.got / inc.total : 1);
    inc.ui.set(`Receiving… ${fmtBytes(inc.got)} of ${fmtBytes(inc.total)} · ${fmtBytes(rate)}/s`);
    if (P.bubble) { P.bubble.classList.add('xfer'); P.bubble.style.setProperty('--p', inc.total ? inc.got / inc.total : 1); }
    fx.flow('in:' + P.id, P.bubble, $('meBubble'), rate);
  }
}
async function finishFile(P, inc, cur, sha) {
  const f = inc.files[cur.i];
  if (cur.got !== f.size) { f.ok = false; f.note = 'Incomplete — discarded'; inc.ui.file(f); return; }
  const blob = new Blob(cur.chunks, { type: 'application/octet-stream' });   // download only, never rendered
  cur.chunks = [];
  f.crc = (cur.crc ^ 0xFFFFFFFF) >>> 0;
  if (sha && f.size <= HASH_LIMIT) {
    const mine = await sha256hex(await blob.arrayBuffer());
    if (mine && mine !== sha) { f.ok = false; f.note = 'Checksum mismatch — discarded'; inc.ui.file(f); return; }
    f.note = mine ? 'Verified ✓' : 'Received';
  } else f.note = 'Received';
  f.blob = blob; f.ok = true;
  inc.ui.file(f);
}
async function finishBatch(P, inc) {
  await Promise.all(inc.pending);
  P.inc = null;
  if (P.bubble) P.bubble.classList.remove('xfer');
  fx.stop('in:' + P.id);
  const good = inc.files.filter((f) => f.ok).length;
  inc.ui.done(`${good} of ${inc.files.length} file${inc.files.length > 1 ? 's' : ''} received`);
  fx.done($('meBubble'));
  toast(`Received ${good} file${good !== 1 ? 's' : ''} from ${P.name}`);
}
function failIncoming(P, why) {
  const inc = P.inc; if (!inc) return;
  P.inc = null;
  fx.stop('in:' + P.id);
  if (P.bubble) P.bubble.classList.remove('xfer');
  inc.ui.fail(why);
}

/* ----- the "X wants to send you files" sheet ----- */
function showNextOffer() {
  if (shownOffer) return;
  const o = offerQueue.shift();
  if (!o) return;
  if (!peers.has(o.P.id)) { showNextOffer(); return; }
  shownOffer = o;
  setAvatar($('offerAva'), o.P.name, o.P.dev);
  $('offerTitle').textContent = `${o.P.name} wants to send you`;
  $('offerSub').textContent = `${o.files.length} file${o.files.length > 1 ? 's' : ''} · ${fmtBytes(o.total)}`;
  const ul = $('offerFiles'); ul.replaceChildren();
  let risky = 0;
  o.files.forEach((f, i) => {
    const r = risksOf(f.name);
    if (r.length) risky++;
    if (i >= 6 && !r.length) return;
    const li = el('li');
    li.append(el('span', 'ficon', iconFor(f.name, f.type)));
    const g = el('div', 'grow'); g.append(el('div', 'fname', f.path), el('div', 'fmeta', fmtBytes(f.size)));
    li.appendChild(g);
    for (const w of r) li.appendChild(el('div', 'warn', '⚠ ' + w));
    ul.appendChild(li);
  });
  const hiddenCount = o.files.length - ul.children.length;
  if (hiddenCount > 0) ul.appendChild(el('li', 'muted', `+ ${hiddenCount} more`));
  $('offerAlert').classList.add('hidden');
  $('btnAccept').disabled = false;
  $('offerModal').classList.remove('hidden');
  if (navigator.vibrate && navigator.userActivation && navigator.userActivation.hasBeenActive) try { navigator.vibrate(120); } catch { /* ignore */ }
}
function closeOffer() { shownOffer = null; $('offerModal').classList.add('hidden'); setTimeout(showNextOffer, 250); }
$('btnDecline').onclick = () => {
  const o = shownOffer; if (!o) return;
  ctl(o.P, { t: 'reject', bid: o.bid });
  closeOffer();
};
$('btnAccept').onclick = async () => {
  const o = shownOffer; if (!o) return;
  if (store.get('gate', false)) {
    $('btnAccept').disabled = true;
    const on = !!(await publicIp());
    $('btnAccept').disabled = false;
    setNet(on ? 'online' : 'offline');
    if (on) {
      const a = $('offerAlert');
      a.textContent = 'Blocked by your setting: this network has internet. Ask the hotspot owner to turn off mobile data, then tap Accept again.';
      a.classList.remove('hidden');
      fx.alarm($('meBubble'));
      return;
    }
  }
  if (!peers.has(o.P.id) || !o.P.ch || o.P.ch.readyState !== 'open') { toast('That device disconnected'); closeOffer(); return; }
  o.P.inc = { bid: o.bid, files: o.files, total: o.total, got: 0, t0: performance.now(), lastUi: 0, cur: null, pending: [], ui: makeInboxCard(o.P, o.files, o.total) };
  ctl(o.P, { t: 'accept', bid: o.bid });
  closeOffer();
  if (current !== 'pSending') go('pReceive');
};

/* ----- received files ----- */
function downloadBlob(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}
function makeInboxCard(P, files, total) {
  $('inboxWrap').classList.remove('hidden');
  const li = el('li');
  const head = el('div', 'ibhead');
  const ava = el('span', 'ava'); setAvatar(ava, P.name, P.dev);
  const g = el('div', 'grow');
  const st = el('div', 'state', 'Waiting for data…');
  g.append(el('div', 'fname', `From ${P.name}`), el('div', 'fmeta', `${files.length} file${files.length > 1 ? 's' : ''} · ${fmtBytes(total)}`), st);
  head.append(ava, g);
  const bar = el('div', 'bar2'); const fill = el('i'); bar.appendChild(fill);
  const ul = el('ul', 'ibfiles');
  const rows = files.map((f) => {
    const r = el('li');
    r.append(el('span', 'ficon', iconFor(f.name, f.type)));
    const gg = el('div', 'grow'); const meta = el('div', 'fmeta', fmtBytes(f.size) + ' · waiting');
    gg.append(el('div', 'fname', f.path), meta);
    r.append(gg);
    for (const w of risksOf(f.name)) r.appendChild(el('div', 'warn', '⚠ ' + w));
    ul.appendChild(r);
    return { r, meta };
  });
  const actions = el('div', 'ibactions');
  li.append(head, bar, ul, actions);
  $('inbox').prepend(li);
  return {
    set(t) { st.textContent = t; },
    prog(f) { fill.style.width = Math.round(f * 100) + '%'; },
    file(f) {
      const { r, meta } = rows[f.i];
      meta.textContent = `${fmtBytes(f.size)} · ${f.note}`;
      meta.className = 'fmeta ' + (f.ok ? 'ok' : 'bad');
      if (f.ok) {
        const b = el('button', 'small soft', 'Save'); b.type = 'button';
        b.onclick = () => downloadBlob(f.blob, safeSeg(f.path.split('/').pop()) || 'file');
        r.appendChild(b);
      }
    },
    done(t) {
      li.classList.add('done'); fill.style.width = '100%'; st.textContent = t; st.className = 'state ok';
      const good = files.filter((f) => f.ok);
      if (good.length > 1) {
        const z = el('button', 'small', 'Save all (.zip)'); z.type = 'button';
        z.onclick = () => {
          try { downloadBlob(buildZip(good), `NGdrop-${safeSeg(P.name).replace(/\s+/g, '_')}-${new Date().toISOString().slice(0, 10)}.zip`); }
          catch (e) { toast('Could not make ZIP: ' + e.message); }
        };
        actions.appendChild(z);
      }
    },
    fail(t) { li.classList.add('failed'); st.textContent = t; st.className = 'state bad'; },
  };
}

/* ----- CRC32 + ZIP (store, no compression) so folders keep their structure ----- */
const CRC_T = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crcUpdate(c, u8) { for (let i = 0; i < u8.length; i++) c = CRC_T[(c ^ u8[i]) & 255] ^ (c >>> 8); return c >>> 0; }
function buildZip(files) {
  const enc = new TextEncoder(); const parts = []; const central = []; let offset = 0;
  const d = new Date();
  const time = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
  const date = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
  const used = new Set();
  for (const f of files) {
    if (f.size >= 0xFFFFFFFF) throw new Error('file over 4 GB');
    let p = f.path, n = 1;
    while (used.has(p)) p = f.path.replace(/(\.[^./]*)?$/, ` (${n++})$1`);
    used.add(p);
    const name = enc.encode(p);
    const lh = new DataView(new ArrayBuffer(30));
    lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(6, 0x0800, true); lh.setUint16(8, 0, true);
    lh.setUint16(10, time, true); lh.setUint16(12, date, true); lh.setUint32(14, f.crc, true);
    lh.setUint32(18, f.size, true); lh.setUint32(22, f.size, true); lh.setUint16(26, name.length, true); lh.setUint16(28, 0, true);
    parts.push(lh, name, f.blob);
    const ch = new DataView(new ArrayBuffer(46));
    ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true); ch.setUint16(6, 20, true); ch.setUint16(8, 0x0800, true); ch.setUint16(10, 0, true);
    ch.setUint16(12, time, true); ch.setUint16(14, date, true); ch.setUint32(16, f.crc, true);
    ch.setUint32(20, f.size, true); ch.setUint32(24, f.size, true); ch.setUint16(28, name.length, true);
    ch.setUint32(42, offset, true);
    central.push(ch, name);
    offset += 30 + name.length + f.size;
    if (offset >= 0xFFFFFFFF) throw new Error('total over 4 GB');
  }
  const cdSize = central.reduce((s, x) => s + x.byteLength, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true);
  end.setUint32(12, cdSize, true); end.setUint32(16, offset, true);
  return new Blob([...parts, ...central, end], { type: 'application/zip' });
}

/* ======================= data channel ======================= */
function setupChannel(P, ch) {
  P.ch = ch;
  ch.binaryType = 'arraybuffer';
  ch.bufferedAmountLowThreshold = 1 << 20;
  ch.onopen = () => updateReady(P);
  ch.onclose = () => { if (P.ch === ch) { P.ch = null; P.ready = false; if (P.inc) failIncoming(P, 'Connection lost'); renderPeers(); } };
  ch.onmessage = (e) => (typeof e.data === 'string' ? onControl(P, e.data) : onData(P, e.data));
  if (ch.readyState === 'open') queueMicrotask(() => updateReady(P));
}

/* ======================= wiring ======================= */
$('btnSend').onclick = () => { preselect = null; go('pPick'); };
$('btnReceive').onclick = () => go('pReceive');
$('btnNext').onclick = () => {
  go('pDevices');
  if (preselect && peers.get(preselect) && peers.get(preselect).ready) { peers.get(preselect).sel = true; renderPeers(); }
};
$('btnSelAll').onclick = () => {
  const list = [...peers.values()].filter((P) => P.ready);
  const all = list.length && list.every((P) => P.sel);
  list.forEach((P) => { P.sel = !all; });
  renderPeers();
};
$('btnDoSend').onclick = () => {
  const targets = [...peers.values()].filter((P) => P.sel && P.ready);
  if (targets.length) startSend(targets);
};
$('btnSendMore').onclick = () => { picked = []; go('pPick'); };
$('inFiles').onchange = (e) => { addPicked(fromInput(e.target.files)); e.target.value = ''; };
$('inFolder').onchange = (e) => { const n = addPicked(fromInput(e.target.files)); e.target.value = ''; if (!n) toast('No files found in that folder'); };
if (!('webkitdirectory' in document.createElement('input'))) $('inFolder').parentElement.classList.add('hidden');
const dz = $('dropZone');
dz.addEventListener('click', () => $('inFiles').click());
['dragenter', 'dragover'].forEach((ev) => dz.addEventListener(ev, (e) => { e.preventDefault(); dz.classList.add('over'); }));
['dragleave', 'drop'].forEach((ev) => dz.addEventListener(ev, (e) => { e.preventDefault(); dz.classList.remove('over'); }));
dz.addEventListener('drop', async (e) => {
  const items = [...(e.dataTransfer.items || [])];
  const entries = items.map((i) => i.webkitGetAsEntry && i.webkitGetAsEntry()).filter(Boolean);
  if (entries.length) {
    const out = [];
    for (const en of entries) { try { out.push(...await readEntry(en, '')); } catch { /* skip unreadable */ } }
    addPicked(out);
  } else addPicked(fromInput(e.dataTransfer.files));
});

// page link (to open on the other device)
const pageUrl = location.origin + location.pathname;
$('pageLink').textContent = pageUrl.replace(/^https?:\/\//, '');
$('btnShareLink').onclick = async () => {
  try {
    if (navigator.share) await navigator.share({ title: 'NGdrop', text: 'Open this to receive files from me', url: pageUrl });
    else { await navigator.clipboard.writeText(pageUrl); toast('Link copied'); }
  } catch { /* cancelled */ }
};

// settings
$('btnSettings').onclick = () => {
  $('setName').value = me.name; $('setRoom').value = store.get('room', ''); $('setGate').checked = !!store.get('gate', false);
  $('settingsModal').classList.remove('hidden');
};
$('netChip').onclick = () => { refreshNet().then((on) => toast(on ? 'Internet is reachable from this device' : 'No internet on this network')); };
$('btnSetCancel').onclick = () => $('settingsModal').classList.add('hidden');
$('btnSetSave').onclick = async () => {
  const nm = $('setName').value.trim().slice(0, 32);
  if (nm && nm !== me.name) {
    me.name = nm; store.set('name', nm); renderMe();
    for (const P of peers.values()) if (P.ch) hello.send(profile(), { target: P.id }).catch(() => {});
  }
  store.set('room', $('setRoom').value.trim().slice(0, 24));
  store.set('gate', $('setGate').checked);
  $('settingsModal').classList.add('hidden');
  await refreshNet();
};
for (const m of ['offerModal', 'settingsModal']) $(m).addEventListener('click', (e) => { if (e.target.id === 'settingsModal') $('settingsModal').classList.add('hidden'); });

// offline support (service worker) + install
if ('serviceWorker' in navigator && (location.protocol === 'https:' || isLocal)) {
  navigator.serviceWorker.register('sw.js').then(() => navigator.serviceWorker.ready)
    .then(() => { $('offlineReady').textContent = '✓ Works offline once opened'; }).catch(() => {});
}
let installEvt = null;
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installEvt = e; $('btnInstall').classList.remove('hidden'); });
$('btnInstall').onclick = () => { if (installEvt) { installEvt.prompt(); installEvt = null; $('btnInstall').classList.add('hidden'); } };

renderMe();
renderPicked();
go('pHome');
refreshNet();
setInterval(() => { if (!room || !busy()) refreshNet(); }, 20000);
addEventListener('online', refreshNet);
addEventListener('beforeunload', () => { try { room && room.leave(); } catch { /* ignore */ } });

// test hook (automated tests only)
window.__ngdrop = { peers, addPicked, get picked() { return picked; }, buildZip };
