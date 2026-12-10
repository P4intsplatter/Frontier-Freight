import { ART, dur, ago, num, pretty } from './fmt.js';

const W = 2048, H = 1536, MAX_K = 2.5;
let api, S, N = 0, wrap, cv, ctx, sheet;
let cw = 0, ch = 0, dpr = 1, k = 1, vx = 0, vy = 0, minK = 0.2;
let sel = null, note = '', dirty = true, moved = 0, lastSheet = '', pts = [], byId = new Map();
const ptr = new Map(), imgs = {};

function img(src) {
  if (!imgs[src]) { const i = new Image(); i.onload = () => { i.ok = true; dirty = true; }; i.src = src; imgs[src] = i; }
  return imgs[src].ok ? imgs[src] : null;
}

function clamp() {
  k = Math.min(MAX_K, Math.max(minK, k));
  const mw = W * k, mh = H * k;
  vx = mw <= cw ? (cw - mw) / 2 : Math.min(0, Math.max(cw - mw, vx));
  vy = mh <= ch ? (ch - mh) / 2 : Math.min(0, Math.max(ch - mh, vy));
}

function resize() {
  const r = wrap.getBoundingClientRect();
  if (!r.width || !r.height) return;
  const first = !cw;
  cw = r.width; ch = r.height; dpr = window.devicePixelRatio || 1;
  cv.width = Math.round(cw * dpr); cv.height = Math.round(ch * dpr);
  minK = cw / W; // minimum zoom fits the map width (D6)
  if (first || k < minK) k = minK;
  clamp(); dirty = true;
}

export function mount(root, state, a) {
  api = a; S = state; wrap = root;
  root.innerHTML = '<canvas aria-label="Map of the frontier"></canvas><div class="sheet" hidden></div>';
  cv = root.querySelector('canvas'); sheet = root.querySelector('.sheet'); ctx = cv.getContext('2d');
  pts = api.data.towns.map(t => ({ t, ...api.toPixel(t.lat, t.lon) })).sort((x, y) => y.t.pop - x.t.pop);
  byId = new Map(pts.map(p => [p.t.id, p]));
  new ResizeObserver(resize).observe(root);

  cv.addEventListener('pointerdown', e => {
    cv.setPointerCapture(e.pointerId);
    ptr.set(e.pointerId, { x: e.offsetX, y: e.offsetY });
    if (ptr.size === 1) moved = 0;
  });
  cv.addEventListener('pointermove', e => {
    const p = ptr.get(e.pointerId); if (!p) return;
    const nx = e.offsetX, ny = e.offsetY;
    if (ptr.size === 1) {
      vx += nx - p.x; vy += ny - p.y; moved += Math.abs(nx - p.x) + Math.abs(ny - p.y);
    } else {
      const [a1, b1] = [...ptr.values()].map(q => ({ x: q.x, y: q.y }));
      p.x = nx; p.y = ny;
      const [a2, b2] = [...ptr.values()];
      const d0 = Math.hypot(a1.x - b1.x, a1.y - b1.y) || 1, d1 = Math.hypot(a2.x - b2.x, a2.y - b2.y) || 1;
      const m0 = { x: (a1.x + b1.x) / 2, y: (a1.y + b1.y) / 2 }, m1 = { x: (a2.x + b2.x) / 2, y: (a2.y + b2.y) / 2 };
      const wx = (m0.x - vx) / k, wy = (m0.y - vy) / k;
      k = Math.min(MAX_K, Math.max(minK, k * d1 / d0));
      vx = m1.x - wx * k; vy = m1.y - wy * k; moved += 99;
    }
    p.x = nx; p.y = ny; clamp(); dirty = true;
  });
  const end = e => {
    const p = ptr.get(e.pointerId); if (!p) return;
    const wasTap = ptr.size === 1 && moved < 8 && e.type === 'pointerup';
    ptr.delete(e.pointerId);
    if (wasTap) tap(p.x, p.y);
  };
  cv.addEventListener('pointerup', end); cv.addEventListener('pointercancel', end);
  cv.addEventListener('wheel', e => { // desktop testing
    e.preventDefault();
    const wx = (e.offsetX - vx) / k, wy = (e.offsetY - vy) / k;
    k *= e.deltaY < 0 ? 1.15 : 1 / 1.15; k = Math.min(MAX_K, Math.max(minK, k));
    vx = e.offsetX - wx * k; vy = e.offsetY - wy * k; clamp(); dirty = true;
  }, { passive: false });

  sheet.onclick = e => {
    if (e.target.closest('[data-close]')) { sel = null; note = ''; }
    else if (e.target.closest('[data-ledger]')) { api.openLedger(sel); return; }
    else if (e.target.closest('[data-open]')) { // another of your wagons is parked here: make it the active one and open its market
      api.setActiveWagon(e.target.closest('[data-open]').dataset.open);
      sel = null; note = ''; dirty = true; renderSheet(); api.showTab('market'); return;
    }
    else if (e.target.closest('[data-go]')) {
      const w = api.activeWagon(), r = api.startTrip(w.uid, sel, N);
      if (r.ok) { sel = null; note = ''; } else note = r.error || 'The trip could not start.';
    }
    dirty = true; renderSheet();
  };
}

function tap(x, y) {
  let best = null, bd = 24; // 24 px radius = 48 px tap target
  for (const p of pts) { const d = Math.hypot(p.x * k + vx - x, p.y * k + vy - y); if (d < bd) { bd = d; best = p; } }
  sel = best ? best.t.id : null; note = ''; dirty = true;
  // tapping the town your active wagon is parked in goes straight to its market
  const w = api.activeWagon();
  if (sel && w && !w.trip && w.location === sel) { sel = null; renderSheet(); api.showTab('market'); return; }
  renderSheet();
}

function renderSheet() {
  if (!sel) { if (!sheet.hidden) { sheet.hidden = true; lastSheet = ''; } return; }
  const t = api.town(sel), w = api.activeWagon();
  let info, can = false;
  if (!w) info = 'Buy a wagon to travel.';
  else if (w.trip) info = 'The active wagon is already on the trail.';
  else if (w.location === sel) info = 'The active wagon is here.';
  else { const q = api.quoteTrip(w.uid, sel, N); info = `${num(q.distanceMiles)} miles, about ${dur(q.etaMs - N)} to arrive.`; can = true; }
  const e = api.seenAt(sel), seenLine = !e ? 'No prices known yet.' : (N - e.at_ms < 2500 ? 'Prices are live here.' : `Prices last seen ${ago(N - e.at_ms)}.`);
  const here = S.wagons.filter(x => x !== w && !x.trip && x.location === sel);
  const open = here.map(x => `<button class="btn alt" data-open="${x.uid}">Open ${api.wagonName(x)}</button>`).join('');
  const html = `<button class="x" data-close aria-label="Close">×</button><h3>${t.name}</h3>
    <p class="sub">${pretty(t.region)}, ${pretty(t.terrain)} terrain, population ${num(t.pop)}</p>
    <p>${api.blurb(sel)}</p><p><b>${info}</b></p><p class="sub">${seenLine}</p>
    <div class="row-btns">${open}<button class="btn alt" data-ledger>Open ledger</button>
    <button class="btn" data-go ${can ? '' : 'disabled'}>Send ${w ? api.wagonName(w) : 'wagon'} here</button></div>
    <p class="note neg" role="status">${note}</p>`;
  if (html !== lastSheet) { sheet.innerHTML = html; lastSheet = html; sheet.hidden = false; }
}

const pt = id => byId.get(id);

function draw() {
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = '#1C3550'; ctx.fillRect(0, 0, cw, ch);
  ctx.save(); ctx.translate(vx, vy); ctx.scale(k, k);
  const bg = img(ART.map);
  if (bg) ctx.drawImage(bg, 0, 0, W, H);
  else { // placeholder until map.jpg exists: plains with a one-degree grid
    ctx.fillStyle = '#8A8A3E'; ctx.fillRect(0, 0, W, H);
    ctx.strokeStyle = 'rgba(224,196,142,.35)'; ctx.lineWidth = 1 / k; ctx.beginPath();
    for (let x = 0; x <= W; x += 64) { ctx.moveTo(x, 0); ctx.lineTo(x, H); }
    for (let y = 0; y <= H; y += 64) { ctx.moveTo(0, y); ctx.lineTo(W, y); }
    ctx.stroke();
  }
  const aw = api.activeWagon();
  if (sel && aw && !aw.trip && pt(aw.location) && pt(sel)) { // route preview
    const a = pt(aw.location), b = pt(sel);
    ctx.strokeStyle = '#B5532A'; ctx.lineWidth = 3 / k; ctx.setLineDash([8 / k, 6 / k]);
    ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke(); ctx.setLineDash([]);
  }
  ctx.restore();

  const minPop = k < 0.6 ? 5000 : k < 1 ? 1500 : 0, taken = [];
  ctx.font = '700 13px "Alegreya Sans", sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.lineJoin = 'round';
  for (const p of pts) {
    const sx = p.x * k + vx, sy = p.y * k + vy;
    if (sx < -40 || sy < -40 || sx > cw + 40 || sy > ch + 40) continue;
    const st = api.townStatus(p.t.id), m = img(ART.town[st]);
    if (m) ctx.drawImage(m, sx - 16, sy - 16, 32, 32);
    else {
      ctx.beginPath(); ctx.arc(sx, sy, 7, 0, 6.2832);
      ctx.fillStyle = st === 'boom' ? '#E8B04A' : st === 'bust' ? '#6F7580' : '#E9D8B0'; ctx.fill();
      ctx.lineWidth = 2; ctx.strokeStyle = '#2A1C12'; ctx.stroke();
    }
    if (p.t.id === sel) { ctx.beginPath(); ctx.arc(sx, sy, 14, 0, 6.2832); ctx.lineWidth = 3; ctx.strokeStyle = '#B5532A'; ctx.stroke(); }
    if (p.t.pop < minPop && p.t.id !== sel) continue;
    const w = ctx.measureText(p.t.name).width + 6, r = { x: sx - w / 2, y: sy - 32, w, h: 16 };
    if (p.t.id !== sel && taken.some(o => r.x < o.x + o.w && o.x < r.x + r.w && r.y < o.y + o.h && o.y < r.y + r.h)) continue;
    taken.push(r);
    ctx.lineWidth = 3; ctx.strokeStyle = '#E9D8B0'; ctx.strokeText(p.t.name, sx, sy - 24);
    ctx.fillStyle = '#2A1C12'; ctx.fillText(p.t.name, sx, sy - 24);
  }

  for (const wg of S.wagons) {
    let x, y, ang = 0;
    if (wg.trip) {
      const pr = api.progress(wg.uid, N), a = pt(wg.trip.from), b = pt(wg.trip.to);
      x = pr.x * k + vx; y = pr.y * k + vy; ang = Math.atan2(b.y - a.y, b.x - a.x); // the wagon art faces right (+x), so this points the oxen at the destination
    } else { const p = pt(wg.location); x = p.x * k + vx + 12; y = p.y * k + vy + 12; }
    ctx.save(); ctx.translate(x, y);
    if (aw && wg.uid === aw.uid) { ctx.beginPath(); ctx.arc(0, 0, 16, 0, 6.2832); ctx.lineWidth = 3; ctx.strokeStyle = '#E8B04A'; ctx.stroke(); }
    ctx.rotate(ang);
    const m = img(ART.wagon);
    if (m) ctx.drawImage(m, -16, -16, 32, 32);
    else {
      ctx.rotate(Math.PI / 2); // the fallback arrow is drawn pointing up, so turn it to face right like the art
      ctx.beginPath(); ctx.moveTo(0, -11); ctx.lineTo(8, 9); ctx.lineTo(0, 5); ctx.lineTo(-8, 9); ctx.closePath();
      ctx.fillStyle = '#B5532A'; ctx.fill(); ctx.lineWidth = 2; ctx.strokeStyle = '#E9D8B0'; ctx.stroke();
    }
    ctx.restore();
  }
}

// Redraws only when something changed or a wagon is moving (D11).
export function update(state, now) {
  S = state; N = now;
  if (!wrap || !wrap.offsetWidth || !cw) return;
  if (dirty || S.wagons.some(w => w.trip)) { draw(); dirty = false; }
  renderSheet();
}
