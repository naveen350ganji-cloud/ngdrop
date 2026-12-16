/* NGdrop visual effects: neon grid background + live "link" stage where data packets
 * fly between the two devices. Pure canvas, no libraries. Exposes window.FX for app.js. */
(() => {
  'use strict';
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const DPR = Math.min(2, window.devicePixelRatio || 1);
  const COL = { cyan: '#22d3ee', mag: '#e879f9', lime: '#4ade80', red: '#f43f5e', amber: '#fbbf24', violet: '#a78bfa', mute: '#8aa0c0' };
  const MONO = "ui-monospace, 'SF Mono', 'Cascadia Code', 'Roboto Mono', Menlo, Consolas, monospace";
  const rand = (a, b) => a + Math.random() * (b - a);
  const hex = () => Math.floor(Math.random() * 256).toString(16).toUpperCase().padStart(2, '0');

  /* ================= background: drifting node network + synthwave grid ================= */
  const bg = document.getElementById('bgfx');
  const bx = bg.getContext('2d');
  let BW = 0, BH = 0, nodes = [];
  function sizeBg() {
    BW = innerWidth; BH = innerHeight;
    bg.width = BW * DPR; bg.height = BH * DPR;
    bx.setTransform(DPR, 0, 0, DPR, 0, 0);
    const n = Math.round(Math.max(24, Math.min(80, (BW * BH) / 16000)));
    nodes = Array.from({ length: n }, () => ({
      x: rand(0, BW), y: rand(0, BH * 0.8), vx: rand(-0.25, 0.25), vy: rand(-0.2, 0.2), r: rand(0.5, 1.8), h: Math.random() < 0.5,
    }));
  }
  function drawBg(t) {
    bx.clearRect(0, 0, BW, BH);
    const hy = BH * 0.74;
    // horizon glow
    const g = bx.createLinearGradient(0, hy - 140, 0, BH);
    g.addColorStop(0, 'rgba(232,121,249,0)');
    g.addColorStop(0.3, 'rgba(232,121,249,.12)');
    g.addColorStop(1, 'rgba(34,211,238,.07)');
    bx.fillStyle = g; bx.fillRect(0, hy - 140, BW, BH - hy + 140);
    // perspective grid
    bx.lineWidth = 1;
    const vx = BW / 2;
    bx.strokeStyle = 'rgba(34,211,238,.16)';
    bx.beginPath();
    for (let i = -24; i <= 24; i++) { bx.moveTo(vx + i * 6, hy); bx.lineTo(vx + i * (BW / 7), BH); }
    bx.stroke();
    const sp = reduce ? 0 : (t / 4000) % 1;
    for (let k = 0; k < 16; k++) {
      const p = ((k + sp) / 16);
      const y = hy + (BH - hy) * p * p;
      bx.strokeStyle = `rgba(232,121,249,${0.05 + p * 0.25})`;
      bx.beginPath(); bx.moveTo(0, y); bx.lineTo(BW, y); bx.stroke();
    }
    // nodes + links
    for (const n of nodes) {
      if (!reduce) { n.x += n.vx; n.y += n.vy; }
      if (n.x < -10) n.x = BW + 10; if (n.x > BW + 10) n.x = -10;
      if (n.y < -10) n.y = BH * 0.8; if (n.y > BH * 0.8) n.y = -10;
    }
    for (let i = 0; i < nodes.length; i++) {
      const a = nodes[i];
      for (let j = i + 1; j < nodes.length; j++) {
        const b = nodes[j], dx = a.x - b.x, dy = a.y - b.y, d2 = dx * dx + dy * dy;
        if (d2 < 120 * 120) {
          bx.strokeStyle = `rgba(120,200,255,${0.14 * (1 - Math.sqrt(d2) / 120)})`;
          bx.beginPath(); bx.moveTo(a.x, a.y); bx.lineTo(b.x, b.y); bx.stroke();
        }
      }
    }
    for (const n of nodes) {
      bx.fillStyle = n.h ? 'rgba(34,211,238,.8)' : 'rgba(232,121,249,.7)';
      bx.beginPath(); bx.arc(n.x, n.y, n.r, 0, 6.283); bx.fill();
    }
  }

  /* ================= stage: the two devices and the link between them ================= */
  const st = document.getElementById('stage');
  const sx = st.getContext('2d');
  let SW = 0, SH = 0;
  const S = {
    mode: 'idle',          // idle | pairing | connected
    net: null,             // null = checking, true = internet on, false = offline
    link: 0,               // 0..1 animated beam strength
    flows: { out: { until: 0, rate: 0, frac: 0 }, in: { until: 0, rate: 0, frac: 0 } },
    packets: [], sparks: [], rings: [], alarmUntil: 0,
  };
  function sizeStage() {
    SW = st.clientWidth; SH = st.clientHeight;
    st.width = SW * DPR; st.height = SH * DPR;
    sx.setTransform(DPR, 0, 0, DPR, 0, 0);
  }
  const A = () => ({ x: SW * 0.17, y: SH * 0.56 });
  const B = () => ({ x: SW * 0.83, y: SH * 0.56 });
  function bez(t) {   // quadratic arc from A (t=0) to B (t=1)
    const a = A(), b = B(), c = { x: SW / 2, y: SH * 0.1 };
    const u = 1 - t;
    return { x: u * u * a.x + 2 * u * t * c.x + t * t * b.x, y: u * u * a.y + 2 * u * t * c.y + t * t * b.y };
  }

  function glow(color, blur) { sx.shadowColor = color; sx.shadowBlur = blur; }
  function noGlow() { sx.shadowBlur = 0; }

  function drawDevice(p, color, label, state, t) {
    const w = 40, h = 70, x = p.x - w / 2, y = p.y - h / 2;
    // floor glow
    const fg = sx.createRadialGradient(p.x, p.y + h / 2 + 8, 2, p.x, p.y + h / 2 + 8, 46);
    fg.addColorStop(0, state === 'ghost' ? 'rgba(138,160,192,.15)' : color + '66'); fg.addColorStop(1, 'transparent');
    sx.fillStyle = fg; sx.fillRect(p.x - 50, p.y + h / 2 - 10, 100, 40);
    sx.save();
    if (state === 'ghost') { sx.setLineDash([4, 5]); sx.lineDashOffset = -t / 60; sx.globalAlpha = 0.45 + 0.2 * Math.sin(t / 400); }
    else if (state === 'flicker') sx.globalAlpha = 0.55 + 0.45 * Math.abs(Math.sin(t / 90 + Math.sin(t / 37)));
    const stroke = state === 'ghost' ? COL.mute : color;
    glow(stroke, state === 'ghost' ? 0 : 16);
    sx.strokeStyle = stroke; sx.lineWidth = 2;
    sx.beginPath(); sx.roundRect(x, y, w, h, 8); sx.stroke();
    noGlow();
    // screen
    if (state !== 'ghost') {
      const sg = sx.createLinearGradient(x, y, x + w, y + h);
      sg.addColorStop(0, color + '55'); sg.addColorStop(1, color + '10');
      sx.fillStyle = sg; sx.beginPath(); sx.roundRect(x + 4, y + 8, w - 8, h - 16, 4); sx.fill();
      // scrolling code lines on the screen
      sx.fillStyle = color + 'cc';
      for (let i = 0; i < 6; i++) {
        const ly = y + 12 + ((i * 9 + t / 40) % (h - 22));
        sx.fillRect(x + 8, ly, (w - 16) * (0.35 + 0.6 * Math.abs(Math.sin(i * 7.3 + Math.floor(t / 700)))), 2);
      }
    } else {
      sx.fillStyle = COL.mute; sx.font = `700 22px ${MONO}`; sx.textAlign = 'center'; sx.textBaseline = 'middle';
      sx.fillText('?', p.x, p.y);
    }
    sx.restore();
    sx.fillStyle = state === 'ghost' ? COL.mute : color;
    sx.font = `700 10px ${MONO}`; sx.textAlign = 'center'; sx.textBaseline = 'top';
    sx.fillText(label, p.x, p.y + h / 2 + 14);
  }

  function drawRadar(p, t, color, count) {
    for (let i = 0; i < count; i++) {
      const k = ((t / 1800) + i / count) % 1;
      sx.strokeStyle = color; sx.globalAlpha = (1 - k) * 0.5; sx.lineWidth = 1.5;
      sx.beginPath(); sx.arc(p.x, p.y, 20 + k * SW * 0.3, -Math.PI * 0.95, -Math.PI * 0.05); sx.stroke();
    }
    sx.globalAlpha = 1;
  }

  function drawBeam(t) {
    const steps = 48;
    const path = () => { sx.beginPath(); for (let i = 0; i <= steps; i++) { const q = bez(i / steps); i ? sx.lineTo(q.x, q.y) : sx.moveTo(q.x, q.y); } };
    if (S.mode === 'pairing') {
      sx.save(); sx.setLineDash([3, 9]); sx.lineDashOffset = -t / 25; sx.strokeStyle = 'rgba(232,121,249,.55)'; sx.lineWidth = 2; path(); sx.stroke(); sx.restore();
      // handshake token bouncing across
      const k = (Math.sin(t / 500) + 1) / 2; const q = bez(k);
      glow(COL.mag, 20); sx.fillStyle = '#fff'; sx.beginPath(); sx.arc(q.x, q.y, 4, 0, 6.283); sx.fill(); noGlow();
      return;
    }
    if (S.link <= 0.01) return;
    sx.save();
    sx.globalAlpha = S.link;
    const g = sx.createLinearGradient(A().x, 0, B().x, 0);
    g.addColorStop(0, COL.cyan); g.addColorStop(0.5, COL.violet); g.addColorStop(1, COL.mag);
    glow(COL.cyan, 22); sx.strokeStyle = g; sx.lineWidth = 3; path(); sx.stroke();
    noGlow(); sx.lineWidth = 1; sx.strokeStyle = 'rgba(255,255,255,.7)'; path(); sx.stroke();
    sx.setLineDash([2, 14]); sx.lineDashOffset = -t / 15; sx.lineWidth = 3; sx.strokeStyle = 'rgba(255,255,255,.55)'; path(); sx.stroke();
    sx.restore();
  }

  function spawnPackets(now) {
    for (const dir of ['out', 'in']) {
      const f = S.flows[dir];
      if (now > f.until) continue;
      const mb = f.rate / 1e6;
      const chance = Math.min(0.95, 0.3 + mb * 0.06);
      const n = Math.random() < chance ? (mb > 8 ? 2 : 1) : 0;
      for (let i = 0; i < n; i++) {
        S.packets.push({
          t: 0, v: rand(0.007, 0.012) + Math.min(mb, 40) * 0.00035, dir,
          label: Math.random() < 0.3 ? hex() + hex() : '', color: dir === 'out' ? COL.cyan : COL.mag, ph: rand(0, 6.28), size: rand(4, 7), trail: [],
        });
      }
    }
  }

  function burst(p, color, count, power) {
    for (let i = 0; i < count; i++) {
      const a = rand(0, 6.283), s = rand(0.5, power);
      S.sparks.push({ x: p.x, y: p.y, vx: Math.cos(a) * s, vy: Math.sin(a) * s - 0.6, life: 1, color: Math.random() < 0.5 ? color : '#fff', r: rand(1, 2.6) });
    }
  }

  function drawPackets() {
    for (let i = S.packets.length - 1; i >= 0; i--) {
      const k = S.packets[i];
      k.t += k.v;
      const tt = k.dir === 'out' ? k.t : 1 - k.t;
      const base = bez(Math.min(1, Math.max(0, tt)));
      const wob = Math.sin(k.t * Math.PI) * Math.sin(k.ph + k.t * 12) * 9;
      const p = { x: base.x, y: base.y + wob };
      k.trail.push(p); if (k.trail.length > 10) k.trail.shift();
      // trail
      sx.strokeStyle = k.color; sx.lineWidth = k.size * 0.5;
      for (let j = 1; j < k.trail.length; j++) {
        sx.globalAlpha = (j / k.trail.length) * 0.5;
        sx.beginPath(); sx.moveTo(k.trail[j - 1].x, k.trail[j - 1].y); sx.lineTo(k.trail[j].x, k.trail[j].y); sx.stroke();
      }
      sx.globalAlpha = 1;
      // packet body
      sx.save(); sx.translate(p.x, p.y); sx.rotate(k.t * 8 + k.ph);
      glow(k.color, 14); sx.fillStyle = k.color; sx.fillRect(-k.size / 2, -k.size / 2, k.size, k.size);
      sx.fillStyle = '#fff'; sx.fillRect(-k.size / 5, -k.size / 5, k.size / 2.5, k.size / 2.5);
      sx.restore(); noGlow();
      if (k.label) {
        sx.fillStyle = k.color; sx.globalAlpha = 0.75 * Math.sin(k.t * Math.PI);
        sx.font = `9px ${MONO}`; sx.textAlign = 'center'; sx.fillText(k.label, p.x, p.y - 10);
      }
      sx.globalAlpha = 1;
      if (k.t >= 1) { burst(k.dir === 'out' ? B() : A(), k.color, 3, 1.6); S.packets.splice(i, 1); }
    }
  }

  function drawSparks() {
    for (let i = S.sparks.length - 1; i >= 0; i--) {
      const s = S.sparks[i];
      s.x += s.vx; s.y += s.vy; s.vy += 0.04; s.vx *= 0.98; s.life -= 0.022;
      if (s.life <= 0) { S.sparks.splice(i, 1); continue; }
      sx.globalAlpha = s.life; sx.fillStyle = s.color;
      sx.beginPath(); sx.arc(s.x, s.y, s.r, 0, 6.283); sx.fill();
    }
    sx.globalAlpha = 1;
  }

  function drawRings(now) {
    for (let i = S.rings.length - 1; i >= 0; i--) {
      const r = S.rings[i]; const k = (now - r.t0) / r.dur;
      if (k >= 1) { S.rings.splice(i, 1); continue; }
      sx.globalAlpha = 1 - k; glow(r.color, 20); sx.strokeStyle = r.color; sx.lineWidth = 3 * (1 - k) + 1;
      sx.beginPath(); sx.arc(r.p.x, r.p.y, 20 + k * r.size, 0, 6.283); sx.stroke(); noGlow();
      if (r.text) {
        sx.fillStyle = r.color; sx.font = `800 13px ${MONO}`; sx.textAlign = 'center'; sx.textBaseline = 'bottom';
        sx.fillText(r.text, r.p.x, r.p.y - 52 - k * 14);
      }
    }
    sx.globalAlpha = 1;
  }

  function drawProgress(now) {
    for (const dir of ['out', 'in']) {
      const f = S.flows[dir];
      if (now > f.until + 400 || f.frac <= 0 || f.frac >= 1) continue;
      const p = dir === 'out' ? B() : A(); const color = dir === 'out' ? COL.cyan : COL.mag;
      sx.strokeStyle = 'rgba(138,160,192,.2)'; sx.lineWidth = 4;
      sx.beginPath(); sx.arc(p.x, p.y, 50, 0, 6.283); sx.stroke();
      glow(color, 14); sx.strokeStyle = color;
      sx.beginPath(); sx.arc(p.x, p.y, 50, -Math.PI / 2, -Math.PI / 2 + f.frac * 6.283); sx.stroke(); noGlow();
      sx.fillStyle = '#fff'; sx.font = `800 12px ${MONO}`; sx.textAlign = 'center'; sx.textBaseline = 'bottom';
      sx.fillText(Math.floor(f.frac * 100) + '%', p.x, p.y - 56);
    }
  }

  function fmtRate(b) { return b >= 1e6 ? (b / 1e6).toFixed(1) + ' MB/s' : (b / 1e3).toFixed(0) + ' KB/s'; }

  function drawHud(now, t) {
    sx.font = `700 10px ${MONO}`; sx.textBaseline = 'top';
    // link state (top-left)
    const label = { idle: 'STANDBY', pairing: 'HANDSHAKE…', connected: 'LINK ESTABLISHED' }[S.mode];
    const lc = { idle: COL.mute, pairing: COL.mag, connected: COL.lime }[S.mode];
    sx.textAlign = 'left'; sx.fillStyle = COL.mute; sx.fillText('LINK', 14, 12);
    sx.fillStyle = lc; if (S.mode === 'pairing') sx.globalAlpha = 0.5 + 0.5 * Math.abs(Math.sin(t / 200));
    sx.fillText(label, 48, 12); sx.globalAlpha = 1;
    // network shield (top-right)
    sx.textAlign = 'right';
    let nl = 'SCANNING NETWORK…', nc = COL.mute;
    if (S.net === false) { nl = '◆ AIR-GAPPED · NO INTERNET'; nc = COL.lime; }
    if (S.net === true) { nl = '▲ INTERNET ON THIS LINK'; nc = COL.red; }
    sx.fillStyle = nc;
    if (S.net === true || now < S.alarmUntil) sx.globalAlpha = 0.45 + 0.55 * Math.abs(Math.sin(t / 160));
    sx.fillText(nl, SW - 14, 12); sx.globalAlpha = 1;
    // bottom readout
    sx.textAlign = 'center'; sx.textBaseline = 'bottom'; sx.fillStyle = COL.mute;
    const parts = [];
    if (now < S.flows.out.until) parts.push('▲ ' + fmtRate(S.flows.out.rate));
    if (now < S.flows.in.until) parts.push('▼ ' + fmtRate(S.flows.in.rate));
    const txt = parts.length ? parts.join('   ') : (S.mode === 'connected' ? 'P2P · ENCRYPTED · LOCAL WI-FI ONLY' : 'NO SERVER · NO CLOUD');
    sx.fillStyle = parts.length ? '#fff' : COL.mute; sx.fillText(txt, SW / 2, SH - 10);
  }

  function drawShield(t) {
    if (S.net === null) return;
    const color = S.net ? COL.red : COL.lime;
    const cx = SW / 2, cy = SH * 0.56, rx = SW * 0.46, ry = SH * 0.42;
    sx.save(); sx.globalAlpha = S.net ? 0.28 + 0.18 * Math.abs(Math.sin(t / 260)) : 0.18;
    sx.setLineDash([2, 6]); sx.lineDashOffset = t / 80; sx.strokeStyle = color; sx.lineWidth = 1.5;
    sx.beginPath(); sx.ellipse(cx, cy, rx, ry, 0, 0, 6.283); sx.stroke(); sx.restore();
  }

  /* ================= main loop ================= */
  let last = 0;
  function frame(t) {
    requestAnimationFrame(frame);
    if (document.hidden) return;
    if (reduce && t - last < 250) return;   // calm mode: few frames, no motion-heavy effects
    last = t;
    const now = performance.now();
    drawBg(t);
    if (!SW) return;
    S.link += ((S.mode === 'connected' ? 1 : 0) - S.link) * 0.06;
    sx.clearRect(0, 0, SW, SH);
    drawShield(t);
    if (S.mode !== 'connected') drawRadar(A(), t, 'rgba(34,211,238,.9)', 3);
    drawBeam(t);
    if (!reduce) spawnPackets(now);
    drawPackets();
    drawDevice(A(), COL.cyan, 'THIS DEVICE', 'on', t);
    drawDevice(B(), COL.mag, S.mode === 'idle' ? 'NO PEER' : 'PEER', S.mode === 'connected' ? 'on' : S.mode === 'pairing' ? 'flicker' : 'ghost', t);
    drawProgress(now);
    drawRings(now);
    drawSparks();
    drawHud(now, t);
  }

  function onResize() { sizeBg(); sizeStage(); }
  addEventListener('resize', onResize);
  if ('ResizeObserver' in window) new ResizeObserver(sizeStage).observe(st);
  onResize();
  requestAnimationFrame(frame);

  function flash(red) {
    const f = document.getElementById('flash');
    f.classList.toggle('red', !!red); f.classList.remove('on'); void f.offsetWidth; f.classList.add('on');
  }

  /* ================= QR "materialize" effect ================= */
  function materialize(canvas, qr, cell, done) {
    const n = qr.getModuleCount(); const ctx = canvas.getContext('2d');
    const holo = canvas.parentElement;
    const full = () => {
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height); ctx.fillStyle = '#000';
      for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) ctx.fillRect(c * cell, r * cell, cell, cell);
      holo && holo.classList.remove('sweeping');
      done && done();
    };
    if (reduce) return full();
    const mods = [];
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) mods.push([r, c]);
    for (let i = mods.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [mods[i], mods[j]] = [mods[j], mods[i]]; }
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
    holo && holo.classList.add('sweeping');
    const t0 = performance.now(), dur = 900; let drawn = 0;
    (function step() {
      const k = Math.min(1, (performance.now() - t0) / dur);
      const target = Math.floor(mods.length * k * k);
      for (; drawn < target; drawn++) {
        const [r, c] = mods[drawn];
        ctx.fillStyle = Math.random() < 0.3 ? COL.mag : Math.random() < 0.5 ? COL.cyan : '#000';
        ctx.fillRect(c * cell, r * cell, cell, cell);
      }
      if (k < 1) requestAnimationFrame(step); else full();
    })();
  }

  window.FX = {
    setState(mode) {
      const prev = S.mode; S.mode = mode;
      if (mode === 'connected' && prev !== 'connected') {
        flash(false);
        burst(B(), COL.mag, 40, 3.5); burst(A(), COL.cyan, 40, 3.5);
        S.rings.push({ p: { x: SW / 2, y: SH * 0.3 }, t0: performance.now(), dur: 1400, size: SW * 0.4, color: COL.lime, text: '' });
      }
      if (mode === 'idle') { S.packets = []; S.flows.out.until = S.flows.in.until = 0; }
    },
    setNet(online) { S.net = online; },
    flow(dir, frac, rate) { const f = S.flows[dir]; f.frac = frac; f.rate = rate; f.until = performance.now() + 700; },
    done(dir) {
      const p = dir === 'out' ? B() : A(); const color = dir === 'out' ? COL.cyan : COL.mag;
      S.flows[dir].frac = 1;
      burst(p, color, 70, 4.5); burst(p, COL.lime, 30, 3);
      S.rings.push({ p, t0: performance.now(), dur: 1600, size: 90, color: COL.lime, text: dir === 'out' ? 'DELIVERED ✓' : 'VERIFIED ✓' });
      if (dir === 'in') flash(false);
    },
    alarm() {
      S.alarmUntil = performance.now() + 2500;
      S.rings.push({ p: A(), t0: performance.now(), dur: 1200, size: 110, color: COL.red, text: 'BLOCKED' });
      flash(true);
      const c = document.getElementById('stageCard'); c.classList.remove('shake'); void c.offsetWidth; c.classList.add('shake');
    },
    materialize,
  };
})();
