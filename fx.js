/* NGdrop visual effects (sky theme): little file cards fly in arcs between device bubbles
 * while data moves, with sparkle trails, plus confetti when a transfer completes. */
(() => {
  'use strict';
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const DPR = Math.min(2, window.devicePixelRatio || 1);
  const cv = document.getElementById('fxCanvas');
  const ctx = cv.getContext('2d');
  const BAND = ['#0ea5e9', '#38bdf8', '#6366f1', '#f472b6', '#f59e0b', '#10b981'];
  const CONF = ['#38bdf8', '#0ea5e9', '#fb7185', '#fbbf24', '#34d399', '#a78bfa', '#ffffff'];
  const rnd = (a, b) => a + Math.random() * (b - a);
  let W = 0, H = 0, running = false;
  const cards = [], sparks = [], confetti = [], rings = [];
  const flows = new Map();   // key -> {from, to, until, rate}

  function size() {
    const r = cv.getBoundingClientRect();
    W = r.width; H = r.height;
    cv.width = Math.round(W * DPR); cv.height = Math.round(H * DPR);
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
  }
  addEventListener('resize', size);
  if ('ResizeObserver' in window) new ResizeObserver(size).observe(cv);
  size();

  // centre of an element's avatar, in canvas coordinates
  function centerOf(el) {
    if (!el || !el.isConnected) return null;
    const a = el.querySelector('.ava') || el;
    const r = a.getBoundingClientRect(), c = cv.getBoundingClientRect();
    if (!r.width) return null;
    return { x: r.left - c.left + r.width / 2, y: r.top - c.top + r.height / 2 };
  }

  function spawnCard(from, to) {
    const a = centerOf(from), b = centerOf(to);
    if (!a || !b) return;
    const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
    const dx = b.x - a.x, dy = b.y - a.y, len = Math.hypot(dx, dy) || 1;
    const bend = rnd(0.25, 0.55) * len * (Math.random() < 0.5 ? 1 : -1);
    cards.push({
      a, b, c: { x: mx - (dy / len) * bend, y: my + (dx / len) * bend - 30 },
      t: 0, v: rnd(0.012, 0.02), rot: rnd(-0.5, 0.5), spin: rnd(-0.05, 0.05),
      band: BAND[(Math.random() * BAND.length) | 0], s: rnd(0.85, 1.15), toEl: to,
    });
    kick();
  }

  function burst(p, n = 60) {
    for (let i = 0; i < n; i++) {
      const ang = rnd(0, Math.PI * 2), sp = rnd(2, 6.5);
      confetti.push({ x: p.x, y: p.y, vx: Math.cos(ang) * sp, vy: Math.sin(ang) * sp - 2.5, w: rnd(4, 8), h: rnd(6, 11),
        r: rnd(0, 6), vr: rnd(-0.3, 0.3), color: CONF[(Math.random() * CONF.length) | 0], life: 1 });
    }
    rings.push({ p, t0: performance.now(), color: '#10b981' });
    kick();
  }

  function drawCard(k) {
    const u = 1 - k.t;
    const x = u * u * k.a.x + 2 * u * k.t * k.c.x + k.t * k.t * k.b.x;
    const y = u * u * k.a.y + 2 * u * k.t * k.c.y + k.t * k.t * k.b.y;
    // grow in, shrink as it lands
    const sc = k.s * Math.min(1, k.t * 5) * (k.t > 0.85 ? 1 - (k.t - 0.85) / 0.15 * 0.6 : 1);
    if (Math.random() < 0.6) sparks.push({ x, y, life: 1, r: rnd(1, 2.6) });
    ctx.save();
    ctx.translate(x, y); ctx.rotate(k.rot); ctx.scale(sc, sc);
    ctx.shadowColor = 'rgba(2,132,199,.35)'; ctx.shadowBlur = 8; ctx.shadowOffsetY = 3;
    ctx.fillStyle = '#fff';
    ctx.beginPath(); ctx.moveTo(-8, -10); ctx.lineTo(4, -10); ctx.lineTo(8, -6); ctx.lineTo(8, 10); ctx.lineTo(-8, 10); ctx.closePath(); ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.fillStyle = k.band; ctx.fillRect(-8, -10, 12, 4);
    ctx.fillStyle = '#cfe8f7'; ctx.beginPath(); ctx.moveTo(4, -10); ctx.lineTo(8, -6); ctx.lineTo(4, -6); ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#bae6fd'; ctx.fillRect(-5, -2, 10, 1.6); ctx.fillRect(-5, 2, 8, 1.6); ctx.fillRect(-5, 6, 9, 1.6);
    ctx.restore();
  }

  function frame() {
    const now = performance.now();
    ctx.clearRect(0, 0, W, H);
    // keep spawning for active flows
    for (const [key, f] of flows) {
      if (now > f.until) { flows.delete(key); continue; }
      const mb = f.rate / 1e6;
      const chance = reduce ? 0.03 : Math.min(0.5, 0.12 + mb * 0.03);
      if (Math.random() < chance) spawnCard(f.from, f.to);
    }
    for (let i = sparks.length - 1; i >= 0; i--) {
      const s = sparks[i]; s.life -= 0.04; s.y += 0.15;
      if (s.life <= 0) { sparks.splice(i, 1); continue; }
      ctx.globalAlpha = s.life * 0.8; ctx.fillStyle = s.life > 0.6 ? '#ffffff' : '#7dd3fc';
      ctx.beginPath(); ctx.arc(s.x, s.y, s.r * s.life, 0, 6.283); ctx.fill();
    }
    ctx.globalAlpha = 1;
    for (let i = cards.length - 1; i >= 0; i--) {
      const k = cards[i]; k.t += k.v; k.rot += k.spin;
      if (k.t >= 1) {
        cards.splice(i, 1);
        const el = k.toEl && k.toEl.querySelector && k.toEl.querySelector('.ava');
        if (el && el.animate && !reduce) el.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.1)' }, { transform: 'scale(1)' }], { duration: 220 });
        continue;
      }
      drawCard(k);
    }
    for (let i = rings.length - 1; i >= 0; i--) {
      const r = rings[i], k = (now - r.t0) / 900;
      if (k >= 1) { rings.splice(i, 1); continue; }
      ctx.globalAlpha = 1 - k; ctx.strokeStyle = r.color; ctx.lineWidth = 4 * (1 - k) + 1;
      ctx.beginPath(); ctx.arc(r.p.x, r.p.y, 36 + k * 60, 0, 6.283); ctx.stroke();
    }
    ctx.globalAlpha = 1;
    for (let i = confetti.length - 1; i >= 0; i--) {
      const c = confetti[i]; c.x += c.vx; c.y += c.vy; c.vy += 0.18; c.vx *= 0.985; c.r += c.vr; c.life -= 0.012;
      if (c.life <= 0 || c.y > H + 20) { confetti.splice(i, 1); continue; }
      ctx.save(); ctx.globalAlpha = Math.min(1, c.life * 1.5); ctx.translate(c.x, c.y); ctx.rotate(c.r);
      ctx.fillStyle = c.color; ctx.fillRect(-c.w / 2, -c.h / 2, c.w, c.h * Math.abs(Math.cos(c.r * 2)) + 1); ctx.restore();
    }
    if (cards.length || sparks.length || confetti.length || rings.length || flows.size) requestAnimationFrame(frame);
    else { running = false; ctx.clearRect(0, 0, W, H); }
  }
  function kick() { if (!running) { running = true; requestAnimationFrame(frame); } }

  window.FX = {
    /** keep files flying from `from` to `to` while a transfer reports progress */
    flow(key, from, to, rate) { flows.set(key, { from, to, rate, until: performance.now() + 600 }); if (!cards.length) spawnCard(from, to); kick(); },
    stop(key) { flows.delete(key); },
    done(el) { const p = centerOf(el); if (p) burst(p, reduce ? 0 : 70); if (el) { el.classList.remove('happy'); void el.offsetWidth; el.classList.add('happy'); } },
    alarm(el) { const p = centerOf(el); if (p) { rings.push({ p, t0: performance.now(), color: '#e11d48' }); kick(); } },
  };
})();
