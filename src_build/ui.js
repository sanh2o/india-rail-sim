/* IndiaRailCOO interface: canvas map, layers, panels, planner */
(function () {
'use strict';
const I = window.IRC, { D, S, N, E, X, Y, eu, ev, ekind, elen, etr, esg, evm, ncap, sim } = I;
const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const fmtT = m => { m = ((Math.floor(m) % 1440) + 1440) % 1440; return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0'); };
const fmtDur = m => (m >= 60 ? Math.floor(m / 60) + ' h ' + String(Math.round(m % 60)).padStart(2, '0') + ' min' : Math.round(m) + ' min');
const num = n => Math.round(n).toLocaleString('en-IN');
const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const ZC = ['#E6194B', '#2E9E3F', '#4363D8', '#F58231', '#911EB4', '#1AA7C7', '#D62FBF', '#9A6324', '#3D8F86', '#808000', '#C99700', '#1B9E77', '#D95F02', '#7570B3', '#A6761D', '#F0659A', '#2F7ED8'];
const ZNAME = { NR: 'Northern', NCR: 'North Central', NER: 'North Eastern', NWR: 'North Western', NFR: 'Northeast Frontier', ER: 'Eastern', ECR: 'East Central', ECoR: 'East Coast', SER: 'South Eastern', SECR: 'South East Central', CR: 'Central', WR: 'Western', WCR: 'West Central', SR: 'Southern', SCR: 'South Central', SWR: 'South Western', KR: 'Konkan', WDFC: 'Western DFC', EDFC: 'Eastern DFC' };
const CATS = [['prem', 'Rajdhani, Shatabdi, Duronto, Vande Bharat, Tejas'], ['exp', 'Mail, express, superfast'], ['pas', 'Passenger, MEMU, DEMU'], ['sub', 'Suburban'], ['frt', 'Freight'], ['spl', 'Your trains']];
const CATI = { prem: 0, exp: 1, pas: 2, sub: 3, frt: 4, spl: 5 };
const ui = { lineMode: 'tracks', trainMode: 'type', show: { pax: true, frt: true, stn: true, lab: true, dfc: true, state: true }, zoneFocus: -1, sel: null, follow: 0, followDef: null, tab: 'desk', running: true, rate: 5, plan: null, scope: 'block', scen: 'normal' };
const C = {};
function readTokens() { const cs = getComputedStyle(document.documentElement); for (const k of ['sea', 'land', 'coast', 'stateline', 'statelabel', 'rail', 'rail-dim', 'board', 'board-ink', 'accent', 'good', 'warn', 'bad', 'wdfc', 'edfc', 'ink', 'muted', 'line', 'panel', 't-prem', 't-exp', 't-pas', 't-sub', 't-frt', 't-spl', 'd0', 'd1', 'd2', 'd3', 'u0', 'u1', 'u2', 'u3', 'u4', 'v0', 'v1', 'v2', 'v3', 'v4', 'v5']) C[k] = cs.getPropertyValue('--' + k).trim(); }

// ------------------------------------------------------------------ map view
const wrap = $('mapwrap'), cB = $('cBase'), cL = $('cLive'), gB = cB.getContext('2d'), gL = cL.getContext('2d');
let W = 0, H = 0, dpr = 1, baseDirty = true, bucketsDirty = true, frameNo = 0;
const view = { x: 82.5, y: I.mercY(22.5), k: 20 }, kFit = { v: 20 };
const SX = new Float32Array(N), SY = new Float32Array(N);
const sx = wx => (wx - view.x) * view.k + W / 2, sy = wy => (wy - view.y) * view.k + H / 2;
function fit() { const y0 = I.mercY(37.3), y1 = I.mercY(6.4); view.k = Math.min(W / (97.6 - 67.9) / 1.03, H / (y1 - y0) / 1.03); view.x = (97.6 + 67.9) / 2; view.y = (y0 + y1) / 2; kFit.v = view.k; baseDirty = true; }
function resize() { const r = wrap.getBoundingClientRect(); if (r.width < 10 || r.height < 10) return; const first = !W; W = r.width; H = r.height; dpr = Math.min(2, window.devicePixelRatio || 1); for (const c of [cB, cL]) { c.width = Math.round(W * dpr); c.height = Math.round(H * dpr); } if (first) fit(); baseDirty = true; }
function zoomAt(px, py, f) { const wx = (px - W / 2) / view.k + view.x, wy = (py - H / 2) / view.k + view.y; view.k = Math.max(kFit.v * 0.6, Math.min(2600, view.k * f)); view.x = wx - (px - W / 2) / view.k; view.y = wy - (py - H / 2) / view.k; baseDirty = true; }
function flyTo(wx, wy, k) { view.x = wx; view.y = wy; if (k) view.k = Math.max(view.k, k); baseDirty = true; }
const geoRing = r => { const a = new Float32Array(r.length); for (let i = 0; i < r.length; i += 2) { a[i] = r[i] / 1000; a[i + 1] = I.mercY(r[i + 1] / 1000); } return a; };
const outline = D.geo.outline.map(geoRing), states = D.geo.states.map(s => ({ n: s.n, a: s.a, c: [s.c[0], I.mercY(s.c[1])], r: s.r.map(geoRing) }));
function ringPath(g, a) { g.moveTo(sx(a[0]), sy(a[1])); for (let i = 2; i < a.length; i += 2) g.lineTo(sx(a[i]), sy(a[i + 1])); g.closePath(); }

// edge styling ------------------------------------------------------
let styles = [], lists = [];
const utilOf = e => I.planned(e) / I.charted(e);
function buildBuckets() {
  const m = ui.lineMode, dim = { c: C['rail-dim'], w: 0.8, a: 0.45 }; let fn;
  if (m === 'tracks') {
    styles = [{ c: C['rail-dim'], w: 1 }, { c: C.rail, w: 1.9, inner: 1 }, { c: C.rail, w: 2.7, inner: 1 }, { c: C.rail, w: 3.5, inner: 2 }, { c: C.wdfc, w: 3 }, { c: C.edfc, w: 3 }, { c: C.muted, w: 1.2, dash: [3, 3] }];
    fn = e => (ekind[e] === 0 ? Math.min(3, etr[e] - 1) : ekind[e] === 1 ? 4 : ekind[e] === 2 ? 5 : 6);
  } else if (m === 'zone') {
    styles = []; for (let z = 0; z < I.NZ; z++) { const c = z === 17 ? C.wdfc : z === 18 ? C.edfc : ZC[z]; styles.push({ c, w: 1.2 }, { c, w: 2.3 }); }
    fn = e => I.zoneOf[eu[e]] * 2 + (etr[e] >= 2 ? 1 : 0);
  } else if (m === 'util') {
    styles = [{ c: C.u0, w: 1.1 }, { c: C.u1, w: 1.5 }, { c: C.u2, w: 2.1 }, { c: C.u3, w: 2.7 }, { c: C.u4, w: 3.3 }];
    fn = e => { const u = utilOf(e); return u < 0.5 ? 0 : u < 0.8 ? 1 : u < 1 ? 2 : u < 1.3 ? 3 : 4; };
  } else if (m === 'live') {
    styles = [{ c: C.u0, w: 1.1 }, { c: C.u1, w: 1.6 }, { c: C.u2, w: 2.3 }, { c: C.u3, w: 3 }, { c: C.u4, w: 3.6 }];
    fn = e => { const p = I.epress[e]; return p < 0.1 ? 0 : p < 0.3 ? 1 : p < 0.6 ? 2 : p < 1 ? 3 : 4; };
  } else if (m === 'speed') {
    styles = [{ c: C.v0, w: 1.1 }, { c: C.v1, w: 1.3 }, { c: C.v2, w: 1.6 }, { c: C.v3, w: 2 }, { c: C.v4, w: 2.5 }, { c: C.v5, w: 3 }];
    fn = e => { const v = evm[e]; return v <= 50 ? 0 : v <= 80 ? 1 : v <= 100 ? 2 : v <= 110 ? 3 : v <= 130 ? 4 : 5; };
  } else {
    styles = [{ c: C['rail-dim'], w: 1.2 }, { c: C.accent, w: 2.4 }]; fn = e => esg[e];
  }
  styles.push(dim); const dimI = styles.length - 1;
  lists = styles.map(() => []);
  for (let e = 0; e < E; e++) {
    if (!ui.show.dfc && ekind[e] !== 0) continue;
    let k = fn(e); if (ui.zoneFocus >= 0 && I.zoneOf[eu[e]] !== ui.zoneFocus && I.zoneOf[ev[e]] !== ui.zoneFocus) k = dimI;
    lists[k].push(e);
  }
  bucketsDirty = false;
}
const stnMinH = () => { const k = view.k; return I.HK * (k < 28 ? 150 : k < 45 ? 90 : k < 80 ? 40 : k < 140 ? 12 : k < 260 ? 2 : 0); };
const labMinH = () => { const k = view.k; return I.HK * (k < 28 ? 215 : k < 45 ? 150 : k < 80 ? 75 : k < 140 ? 30 : k < 260 ? 8 : 0); };
const stnVisible = n => (S.dfc[n] ? ui.show.dfc && (S.jn[n] ? view.k >= 24 : view.k >= 110) : S.h[n] >= stnMinH());
function drawBase() {
  if (bucketsDirty) buildBuckets();
  const g = gB, k = view.k; g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.fillStyle = C.sea; g.fillRect(0, 0, W, H);
  g.beginPath(); for (const r of outline) ringPath(g, r); g.fillStyle = C.land; g.fill('evenodd'); g.strokeStyle = C.coast; g.lineWidth = 1; g.lineJoin = 'round'; g.stroke();
  if (ui.show.state) { g.beginPath(); for (const s of states) for (const r of s.r) ringPath(g, r); g.strokeStyle = C.stateline; g.lineWidth = 0.8; g.stroke(); }
  for (let n = 0; n < N; n++) { SX[n] = sx(X[n]); SY[n] = sy(Y[n]); }
  const wm = Math.max(0.8, Math.min(3.2, 0.8 + Math.log2(k / kFit.v) * 0.33));
  g.lineCap = 'round';
  const pass = (list, c, w, dash, a) => {
    g.beginPath();
    for (let q = 0; q < list.length; q++) { const e = list[q], a_ = eu[e], b = ev[e], x1 = SX[a_], y1 = SY[a_], x2 = SX[b], y2 = SY[b]; if ((x1 < -20 && x2 < -20) || (x1 > W + 20 && x2 > W + 20) || (y1 < -20 && y2 < -20) || (y1 > H + 20 && y2 > H + 20)) continue; g.moveTo(x1, y1); g.lineTo(x2, y2); }
    g.strokeStyle = c; g.lineWidth = w; g.setLineDash(dash || []); g.globalAlpha = a || 1; g.stroke(); g.globalAlpha = 1;
  };
  const order = styles.map((_, i) => i); order.unshift(order.pop()); // dim first
  for (const si of order) {
    const st = styles[si], list = lists[si]; if (!list.length) continue;
    pass(list, st.c, st.w * wm, st.dash, st.a);
    if (st.inner && k >= 70) { pass(list, C.land, st.w * wm * (st.inner === 2 ? 0.62 : 0.36)); if (st.inner === 2) pass(list, st.c, st.w * wm * 0.2); }
  }
  g.setLineDash([]);
  // incidents
  for (const inc of sim.incidents.concat(sim.pending)) { const pend = sim.pending.includes(inc); pass(inc.edges, inc.type === 'block' ? C.bad : C.warn, Math.max(3, 3.4 * wm), [2, 7], pend ? 0.45 : 1); }
  g.setLineDash([]); g.globalAlpha = 1;
  // stations
  if (ui.show.stn) {
    const r0 = Math.max(1.4, Math.min(4.2, 1.2 + Math.log2(k / kFit.v) * 0.5));
    g.lineWidth = Math.max(1, r0 * 0.45);
    for (let n = 0; n < N; n++) {
      if (!stnVisible(n)) continue; const x = SX[n], y = SY[n]; if (x < -10 || x > W + 10 || y < -10 || y > H + 10) continue;
      const r = r0 * (S.h[n] >= 120 * I.HK || S.jn[n] ? 1.5 : S.h[n] >= 30 * I.HK ? 1.15 : 0.85);
      g.beginPath();
      if (S.dfc[n]) { g.rect(x - r, y - r, 2 * r, 2 * r); g.fillStyle = C.land; g.strokeStyle = S.dfc[n] === 1 ? C.wdfc : C.edfc; }
      else if (ui.lineMode === 'zone' && I.interchange[n] && k >= 40) { g.moveTo(x, y - r * 1.6); g.lineTo(x + r * 1.6, y); g.lineTo(x, y + r * 1.6); g.lineTo(x - r * 1.6, y); g.closePath(); g.fillStyle = C.board; g.strokeStyle = C['board-ink']; }
      else { g.arc(x, y, r, 0, 6.2832); g.fillStyle = C.land; g.strokeStyle = C.rail; }
      g.fill(); g.stroke();
    }
  }
  // labels
  if (ui.show.lab) {
    g.textBaseline = 'middle';
    if (ui.show.state && k < 75) { g.font = '600 ' + (k < 30 ? 10 : 12) + 'px "Barlow Condensed", "Arial Narrow", sans-serif'; g.fillStyle = C.statelabel; g.textAlign = 'center'; for (const s of states) { if (s.a < (k < 30 ? 6 : 1.2)) continue; const t = s.n.toUpperCase(); try { g.letterSpacing = '1.5px'; } catch (e) {} g.fillText(t, sx(s.c[0]), sy(s.c[1])); } try { g.letterSpacing = '0px'; } catch (e) {} }
    const lm = labMinH(), cand = [];
    for (let n = 0; n < N; n++) { const show = S.dfc[n] ? (ui.show.dfc && (S.jn[n] ? k >= 60 : k >= 300)) : S.h[n] >= lm; if (!show) continue; const x = SX[n], y = SY[n]; if (x < -40 || x > W + 40 || y < -10 || y > H + 10) continue; cand.push(n); }
    cand.sort((a, b) => (S.h[b] + S.jn[b] * 50) - (S.h[a] + S.jn[a] * 50));
    const placed = []; g.textAlign = 'left'; g.lineJoin = 'round';
    for (const n of cand) {
      const big = S.h[n] >= 150 * I.HK, fs = big ? 13 : 11.5; g.font = (big ? '700 ' : '600 ') + fs + 'px "Barlow Condensed", "Arial Narrow", sans-serif';
      const t = S.name[n], w = g.measureText(t).width, x = SX[n] + 6, y = SY[n] - 1, box = [x - 2, y - fs / 2 - 1, x + w + 2, y + fs / 2 + 1];
      let ok = true; for (const p of placed) if (box[0] < p[2] && box[2] > p[0] && box[1] < p[3] && box[3] > p[1]) { ok = false; break; }
      if (!ok) continue; placed.push(box); if (placed.length > 260) break;
      g.strokeStyle = C.land; g.lineWidth = 3; g.strokeText(t, x, y); g.fillStyle = S.dfc[n] ? (S.dfc[n] === 1 ? C.wdfc : C.edfc) : C.ink; g.fillText(t, x, y);
    }
  }
  baseDirty = false;
}
// trains ------------------------------------------------------------
const pos = [0, 0];
function trainPos(tr, t) {
  if (tr.state === 0) { pos[0] = X[tr.node]; pos[1] = Y[tr.node]; return; }
  const e = tr.ed >> 1, a = (tr.ed & 1) ? ev[e] : eu[e], b = (tr.ed & 1) ? eu[e] : ev[e];
  let f = tr.state === 2 ? 0.94 : (t - tr.t0) / Math.max(0.01, tr.t1 - tr.t0); f = f < 0 ? 0 : f > 0.94 ? 0.94 : f;
  pos[0] = X[a] + (X[b] - X[a]) * f; pos[1] = Y[a] + (Y[b] - Y[a]) * f;
}
const delayBin = d => (d <= 5 ? 0 : d <= 15 ? 1 : d <= 60 ? 2 : 3);
let tRender = sim.t;
function drawLive() {
  const g = gL, k = view.k, t = tRender; g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, H);
  // planned route
  if (ui.plan && ui.plan.ok && (ui.tab === 'planner')) { g.beginPath(); const p = ui.plan.nodes; g.moveTo(sx(X[p[0]]), sy(Y[p[0]])); for (let i = 1; i < p.length; i++) g.lineTo(sx(X[p[i]]), sy(Y[p[i]])); g.strokeStyle = C.board; g.lineWidth = 7; g.globalAlpha = 0.55; g.lineJoin = 'round'; g.stroke(); g.globalAlpha = 1; g.strokeStyle = C['t-spl']; g.lineWidth = 2; g.setLineDash([6, 5]); g.stroke(); g.setLineDash([]); }
  const sel = ui.sel;
  if (sel && sel.type === 'edge') { g.beginPath(); for (const e of sel.edges) { g.moveTo(sx(X[eu[e]]), sy(Y[eu[e]])); g.lineTo(sx(X[ev[e]]), sy(Y[ev[e]])); } g.strokeStyle = C.board; g.lineWidth = 9; g.globalAlpha = 0.6; g.lineCap = 'round'; g.stroke(); g.globalAlpha = 1; g.strokeStyle = C['board-ink']; g.lineWidth = 1.2; g.stroke(); }
  if (sel && sel.type === 'station') { const x = sx(X[sel.id]), y = sy(Y[sel.id]); g.beginPath(); g.arc(x, y, 11, 0, 6.2832); g.strokeStyle = C.board; g.lineWidth = 4; g.stroke(); g.strokeStyle = C['board-ink']; g.lineWidth = 1; g.stroke(); }
  let selTr = null; if (sel && sel.type === 'train') { selTr = I.findTrain(sel.id); if (selTr) { const d = selTr.def; g.beginPath(); trainPos(selTr, t); g.moveTo(sx(pos[0]), sy(pos[1])); for (let i = selTr.i + 1; i < d.stn.length; i++) g.lineTo(sx(X[d.stn[i]]), sy(Y[d.stn[i]])); g.strokeStyle = C.accent; g.lineWidth = 2.5; g.globalAlpha = 0.8; g.setLineDash([5, 4]); g.stroke(); g.setLineDash([]); g.globalAlpha = 1; } }
  const r = Math.max(1.9, Math.min(6.5, 1.9 + Math.log2(k / kFit.v) * 0.95)), byDelay = ui.trainMode === 'delay';
  const cols = byDelay ? [C.d0, C.d1, C.d2, C.d3] : CATS.map(c => C['t-' + c[0]]);
  const bx = cols.map(() => []), spl = [];
  for (const b of sim.B) for (let q = 0; q < b.length; q++) {
    const tr = b[q]; if (tr.dead) continue; const d = tr.def, frt = d.kind === 1;
    if (frt ? !ui.show.frt : (d.kind === 0 && !ui.show.pax)) continue;
    trainPos(tr, t); let x = sx(pos[0]), y = sy(pos[1]); if (x < -8 || x > W + 8 || y < -8 || y > H + 8) continue;
    if (tr.state === 0 && k > 150) { x += ((tr.id % 5) - 2) * r * 0.9; y += (((tr.id >> 3) % 3) - 1) * r * 0.9; }
    const ci = byDelay ? delayBin(tr.delay) : CATI[d.cat]; bx[ci].push(x, y, frt ? 1 : 0); if (d.kind === 2) spl.push(x, y);
  }
  g.lineWidth = 1;
  for (let ci = 0; ci < cols.length; ci++) {
    const a = bx[ci]; if (!a.length) continue; g.fillStyle = cols[ci]; g.beginPath();
    for (let q = 0; q < a.length; q += 3) { const x = a[q], y = a[q + 1]; if (a[q + 2] || r < 2.6) g.rect(x - r * 0.9, y - r * 0.9, r * 1.8, r * 1.8); else { g.moveTo(x + r, y); g.arc(x, y, r, 0, 6.2832); } }
    g.fill(); if (r >= 3) { g.strokeStyle = C.land; g.stroke(); }
  }
  for (let q = 0; q < spl.length; q += 2) { g.beginPath(); g.arc(spl[q], spl[q + 1], r + 5, 0, 6.2832); g.strokeStyle = C.board; g.lineWidth = 3; g.stroke(); g.strokeStyle = C['board-ink']; g.lineWidth = 1; g.stroke(); }
  if (selTr) { trainPos(selTr, t); const x = sx(pos[0]), y = sy(pos[1]); g.beginPath(); g.arc(x, y, r + 7, 0, 6.2832); g.strokeStyle = C.accent; g.lineWidth = 2.5; g.stroke(); }
}
// hit testing -------------------------------------------------------
function pick(px, py) {
  let best = null, bd = 12 * 12;
  for (const b of sim.B) for (const tr of b) { if (tr.dead) continue; const d = tr.def; if (d.kind === 1 ? !ui.show.frt : (d.kind === 0 && !ui.show.pax)) continue; trainPos(tr, tRender); const dx = sx(pos[0]) - px, dy = sy(pos[1]) - py, dd = dx * dx + dy * dy; if (dd < bd) { bd = dd; best = { type: 'train', id: tr.id }; } }
  if (best && bd < 64) return best;
  let bs = null, sd = 10 * 10;
  for (let n = 0; n < N; n++) { if (!(stnVisible(n) || view.k > 60)) continue; if (S.dfc[n] && !ui.show.dfc) continue; const dx = sx(X[n]) - px, dy = sy(Y[n]) - py, dd = dx * dx + dy * dy; if (dd < sd) { sd = dd; bs = { type: 'station', id: n }; } }
  if (bs && sd < 49) return bs; if (best) return best; if (bs) return bs;
  let be = -1, ed = 7 * 7;
  for (let e = 0; e < E; e++) { if (!ui.show.dfc && ekind[e] !== 0) continue; const x1 = sx(X[eu[e]]), y1 = sy(Y[eu[e]]), x2 = sx(X[ev[e]]), y2 = sy(Y[ev[e]]); if (Math.min(x1, x2) > px + 8 || Math.max(x1, x2) < px - 8 || Math.min(y1, y2) > py + 8 || Math.max(y1, y2) < py - 8) continue; const vx = x2 - x1, vy = y2 - y1, L2 = vx * vx + vy * vy || 1; let f = ((px - x1) * vx + (py - y1) * vy) / L2; f = f < 0 ? 0 : f > 1 ? 1 : f; const dx = x1 + vx * f - px, dy = y1 + vy * f - py, dd = dx * dx + dy * dy; if (dd < ed) { ed = dd; be = e; } }
  return be >= 0 ? { type: 'edge', id: be } : null;
}
function tipText(h) {
  if (h.type === 'train') { const tr = I.findTrain(h.id); if (!tr) return ''; return tr.def.no + ' ' + tr.def.name + (tr.delay > 5 ? ' · ' + Math.round(tr.delay) + ' min late' : ''); }
  if (h.type === 'station') return S.name[h.id] + ' (' + S.code[h.id] + ')';
  return I.sectionName(h.id) + ' · ' + trackWord(h.id);
}
const trackWord = e => (ekind[e] === 3 ? 'DFC link line' : (etr[e] <= 1 ? 'single' : etr[e] === 2 ? 'double' : etr[e] === 3 ? 'triple' : 'quadruple') + ' line');
// pointer interaction ----------------------------------------------
const ptrs = new Map(); let dragged = false, pinch = 0, lastTip = 0;
cL.addEventListener('pointerdown', e => { cL.setPointerCapture(e.pointerId); ptrs.set(e.pointerId, [e.offsetX, e.offsetY]); dragged = false; pinch = 0; cL.classList.add('drag'); });
cL.addEventListener('pointermove', e => {
  const p = ptrs.get(e.pointerId);
  if (!p) { const now = performance.now(); if (now - lastTip > 70 && e.pointerType === 'mouse') { lastTip = now; const h = pick(e.offsetX, e.offsetY), tip = $('tip'); if (h) { tip.textContent = tipText(h); tip.hidden = false; tip.style.left = Math.min(W - tip.offsetWidth - 6, e.offsetX + 14) + 'px'; tip.style.top = Math.max(4, e.offsetY - 30) + 'px'; cL.style.cursor = 'pointer'; } else { tip.hidden = true; cL.style.cursor = ''; } } return; }
  if (ptrs.size === 1) { const dx = e.offsetX - p[0], dy = e.offsetY - p[1]; if (dragged || Math.abs(dx) + Math.abs(dy) > 4) { dragged = true; view.x -= dx / view.k; view.y -= dy / view.k; p[0] = e.offsetX; p[1] = e.offsetY; baseDirty = true; ui.follow = 0; } }
  else if (ptrs.size === 2) { p[0] = e.offsetX; p[1] = e.offsetY; const [a, b] = [...ptrs.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]); if (pinch) zoomAt((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, d / pinch); pinch = d; dragged = true; }
});
const up = e => { if (!ptrs.has(e.pointerId)) return; ptrs.delete(e.pointerId); cL.classList.remove('drag'); pinch = 0; if (!dragged && e.type === 'pointerup') { const h = pick(e.offsetX, e.offsetY); if (h) select(h.type, h.id); else if (ui.sel) { ui.sel = null; ui.follow = 0; renderInspect(true); } } };
cL.addEventListener('pointerup', up); cL.addEventListener('pointercancel', up);
cL.addEventListener('pointerleave', () => { $('tip').hidden = true; });
cL.addEventListener('wheel', e => { e.preventDefault(); zoomAt(e.offsetX, e.offsetY, Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0016))); }, { passive: false });
cL.addEventListener('keydown', e => { const s = 60 / view.k; if (e.key === 'ArrowLeft') view.x -= s; else if (e.key === 'ArrowRight') view.x += s; else if (e.key === 'ArrowUp') view.y -= s; else if (e.key === 'ArrowDown') view.y += s; else if (e.key === '+' || e.key === '=') zoomAt(W / 2, H / 2, 1.4); else if (e.key === '-') zoomAt(W / 2, H / 2, 1 / 1.4); else return; e.preventDefault(); baseDirty = true; });
$('zIn').onclick = () => zoomAt(W / 2, H / 2, 1.6); $('zOut').onclick = () => zoomAt(W / 2, H / 2, 1 / 1.6); $('zFit').onclick = () => { ui.follow = 0; fit(); };

// ------------------------------------------------------------------ helpers
let toastT = 0; function toast(msg) { const t = $('toast'); t.textContent = msg; t.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => { t.hidden = true; }, 4200); }
function setTab(name) { ui.tab = name; for (const b of $('tabs').children) b.setAttribute('aria-selected', b.dataset.tab === name); for (const t of ['desk', 'inspect', 'levers', 'planner', 'guide']) $('tab-' + t).hidden = t !== name; if (name === 'desk') renderDesk(); if (name === 'inspect') renderInspect(true); if (name === 'levers') renderLevers(); }
$('tabs').addEventListener('click', e => { const b = e.target.closest('button'); if (b) setTab(b.dataset.tab); });
function select(type, id, opt) {
  opt = opt || {};
  if (type === 'edge') ui.sel = { type, id, edges: ui.scope === 'section' ? I.chain(id) : [id] }; else ui.sel = { type, id };
  if (type !== 'train') ui.follow = 0;
  if (opt.zoom) { if (type === 'station') flyTo(X[id], Y[id], opt.k || 170); else if (type === 'edge') flyTo((X[eu[id]] + X[ev[id]]) / 2, (Y[eu[id]] + Y[ev[id]]) / 2, opt.k || 150); else { const tr = I.findTrain(id); if (tr) { trainPos(tr, sim.t); flyTo(pos[0], pos[1], opt.k || 90); } } }
  setTab('inspect');
}
const pill = (txt, cls) => '<span class="pill ' + (cls || 'n') + '">' + esc(txt) + '</span>';
const otpCls = v => (v >= 0.9 ? 'good' : v >= 0.75 ? 'warn' : 'bad');
function trainStatus(tr) {
  const d = tr.def;
  if (tr.done) return 'Arrived at ' + S.name[tr.node];
  if (tr.state === 1) { const e = tr.ed >> 1; return 'Running ' + S.name[d.stn[tr.i]] + ' → ' + S.name[d.stn[tr.i + 1]]; }
  if (tr.state === 2) return 'Held at signal outside ' + S.name[d.stn[tr.i + 1]];
  if (tr.yieldEd >= 0 && tr.yieldT && sim.t >= tr.ready) return 'Looped at ' + S.name[tr.node] + ' for a faster train';
  if (tr.wait && sim.t - tr.wait > 1) return 'At ' + S.name[tr.node] + ', waiting for the section ahead';
  return 'At ' + S.name[tr.node] + (tr.ready > sim.t ? ', departs ' + fmtT(tr.ready) : '');
}

// ------------------------------------------------------------------ KPI strip + clock
function renderKpis() {
  const k = I.kpi();
  const tile = (l, v, s, cls) => '<div class="kpi ' + (cls || '') + '"><div class="l">' + l + '</div><div class="v">' + v + '</div><div class="s">' + s + '</div></div>';
  $('kpis').innerHTML =
    tile('Trains running', num(k.pax + k.frt), num(k.pax) + ' passenger · ' + num(k.frt) + ' freight') +
    tile('On-time arrivals', k.arrivals ? (k.otp * 100).toFixed(1) + '%' : '–', 'within 15 min, last 3 h', k.arrivals ? otpCls(k.otp) : '') +
    tile('Average lateness', k.arrivals ? k.avgDelay.toFixed(1) + ' min' : '–', num(k.late) + ' trains over 15 min late', k.avgDelay > 15 ? 'bad' : k.avgDelay > 6 ? 'warn' : '') +
    tile('Waiting for a path', num(k.waiting), 'held at signals or stations', k.waiting > 400 ? 'bad' : k.waiting > 180 ? 'warn' : '') +
    tile('People on board', (k.people / 1e6).toFixed(2) + ' M', 'demand ' + Math.round(sim.cfg.demand * 100) + '% of normal') +
    tile('Emergency shunts', num(k.overflow), 'trains forced into full stations', k.overflow > 200 ? 'bad' : k.overflow > 50 ? 'warn' : '');
}
function renderClock() { const d = Math.floor(sim.t / 1440); $('clkDay').textContent = DAYS[((d % 7) + 7) % 7] + ' · Day ' + (d + 1); $('clkTime').textContent = fmtT(sim.t); }

// ------------------------------------------------------------------ Desk
function renderDesk() {
  if (ui.tab !== 'desk') return;
  const el = $('tab-desk');
  if (!el.dataset.built) {
    el.innerHTML = '<div><h3>On-time arrivals and trains waiting, last 24 h</h3><canvas class="spark" id="spark"></canvas></div><div><h3>Zones</h3><div style="overflow-x:auto"><table class="t" id="zoneT"></table></div><p class="muted" style="font-size:12px;margin-top:4px">Click a zone to isolate it on the map.</p></div><div><h3>Most congested sections now</h3><div class="list" id="hot"></div></div><div><h3>Control log</h3><div class="list log" id="log"></div></div>';
    el.dataset.built = 1;
  }
  // sparkline
  const c = $('spark'), w = c.clientWidth, h = c.clientHeight; if (w > 10) {
    if (c.width !== Math.round(w * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); }
    const g = c.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, w, h);
    const hs = sim.hist.slice(-144), L = 34, Rm = 30, T = 6, B = 16, pw = w - L - Rm, ph = h - T - B;
    g.font = '11px "IBM Plex Mono", monospace'; g.textBaseline = 'middle';
    g.strokeStyle = C.line; g.lineWidth = 1; g.fillStyle = C.muted; g.textAlign = 'right';
    for (const v of [50, 75, 100]) { const y = T + ph * (1 - (v - 40) / 60); g.beginPath(); g.moveTo(L, y); g.lineTo(L + pw, y); g.stroke(); g.fillText(v + '%', L - 4, y); }
    if (hs.length > 1) {
      const mw = Math.max(50, ...hs.map(x => x.wait)), xs = i => L + pw * i / 143, off = 144 - hs.length;
      g.textAlign = 'left'; g.fillStyle = C.warn; g.fillText(String(Math.round(mw)), L + pw + 4, T + 2);
      g.beginPath(); hs.forEach((p, i) => { const x = xs(i + off), y = T + ph * (1 - p.wait / mw); i ? g.lineTo(x, y) : g.moveTo(x, y); }); g.strokeStyle = C.warn; g.lineWidth = 1.3; g.setLineDash([3, 3]); g.stroke(); g.setLineDash([]);
      g.beginPath(); hs.forEach((p, i) => { const x = xs(i + off), y = T + ph * (1 - (Math.max(40, p.otp * 100) - 40) / 60); i ? g.lineTo(x, y) : g.moveTo(x, y); }); g.strokeStyle = C.good; g.lineWidth = 2; g.stroke();
      const lp = hs[hs.length - 1], ly = T + ph * (1 - (Math.max(40, lp.otp * 100) - 40) / 60); g.beginPath(); g.arc(xs(143), ly, 3, 0, 6.2832); g.fillStyle = C.good; g.fill();
      g.fillStyle = C.muted; g.textAlign = 'left'; g.fillText(fmtT(hs[0].t), L, h - 6); g.textAlign = 'right'; g.fillText('now', L + pw, h - 6);
      g.textAlign = 'center'; g.fillStyle = C.good; g.fillText('— on time', L + pw * 0.38, h - 6); g.fillStyle = C.warn; g.fillText('- - waiting', L + pw * 0.66, h - 6);
    }
  }
  const zs = I.zoneStats();
  $('zoneT').innerHTML = '<thead><tr><th>Zone</th><th>Trains</th><th>Waiting</th><th>On time</th><th>Late by</th></tr></thead><tbody>' + zs.map(z => '<tr class="clk' + (ui.zoneFocus === z.z ? ' on' : '') + '" data-act="zone" data-z="' + z.z + '"><td><span class="zdot" style="background:' + (z.z === 17 ? C.wdfc : z.z === 18 ? C.edfc : ZC[z.z]) + '"></span>' + esc(ZNAME[z.name] || z.name) + '</td><td>' + z.trains + '</td><td>' + z.waiting + '</td><td>' + (z.arrivals ? pill(Math.round(z.otp * 100) + '%', otpCls(z.otp)) : '–') + '</td><td>' + (z.arrivals ? z.delay.toFixed(1) : (z.cur ? z.cur.toFixed(1) : '–')) + '</td></tr>').join('') + '</tbody>';
  const idx = []; for (let e = 0; e < E; e++) if (I.epress[e] > 0.45) idx.push(e); idx.sort((a, b) => I.epress[b] - I.epress[a]);
  const seen = new Set(), rows = []; for (const e of idx) { const key = Math.min(eu[e], ev[e]); if (seen.has(eu[e]) || seen.has(ev[e])) continue; seen.add(eu[e]); seen.add(ev[e]); rows.push(e); if (rows.length >= 6) break; }
  $('hot').innerHTML = rows.length ? rows.map(e => '<div class="li clk" data-act="sel-edge" data-e="' + e + '"><span class="g">' + esc(I.sectionName(e)) + '</span><span class="r">' + trackWord(e).replace(' line', '') + '</span>' + pill(I.epress[e] >= 1 ? 'queueing' : 'heavy', I.epress[e] >= 1 ? 'bad' : 'warn') + '</div>').join('') : '<p class="muted">No section is saturated right now.</p>';
  $('log').innerHTML = sim.log.length ? sim.log.slice(0, 10).map(l => '<div class="li"><span class="r">' + fmtT(l.t) + '</span><span class="g ' + (l.kind === 'bad' ? 'bad' : l.kind === 'good' ? 'good' : '') + '">' + esc(l.msg) + '</span></div>').join('') : '<p class="muted">Nothing to report yet. Incidents, clearances and your own trains are logged here.</p>';
}

// ------------------------------------------------------------------ Inspect
function incOn(edges) { return sim.incidents.concat(sim.pending).filter(i => i.edges.some(e => edges.includes(e))); }
function renderInspect(full) {
  if (ui.tab !== 'inspect') return;
  const el = $('tab-inspect'), sel = ui.sel;
  if (!sel) { el.innerHTML = '<div><h3>Nothing selected</h3><p>Click a train, a station or a line on the map, or use the search box in Map layers.</p></div><div><h3>Busy places to start</h3><div class="chips">' + ['NDLS', 'HWH', 'ET', 'CNB', 'BZA', 'DDU', 'BRC', 'NGP'].map(c => { const n = S.code.indexOf(c); return n < 0 ? '' : '<button class="chip" data-act="sel-station" data-n="' + n + '" data-zoom="1">' + esc(S.name[n]) + '</button>'; }).join('') + '</div></div>'; return; }
  if (sel.type === 'train') {
    const tr = I.findTrain(sel.id);
    if (!tr) { el.innerHTML = '<div><h3>Train finished</h3><p>This train has completed its run and left the network.</p></div>'; ui.follow = 0; return; }
    const d = tr.def, n = d.stn.length, frt = d.kind === 1 || d.unit !== 'people';
    let halts = ''; let cnt = 0;
    for (let j = tr.i + (tr.state === 0 && !tr.done ? 0 : 1); j < n && cnt < 7; j++) { if (!(j === n - 1 || d.dep[j] > d.arr[j])) continue; if (j === tr.i && tr.state !== 0) continue; cnt++; const sch = tr.day0 + (j === tr.i ? d.dep[j] : d.arr[j]); halts += '<tr class="clk" data-act="sel-station" data-n="' + d.stn[j] + '"><td>' + esc(S.name[d.stn[j]]) + '</td><td>' + fmtT(sch) + '</td><td>' + (j === tr.i ? 'here' : fmtT(sch + tr.delay * 0.85)) + '</td></tr>'; }
    const vlim = tr.state === 1 ? Math.min(d.v, I.vNow(tr.ed >> 1, sim.t)) : 0;
    el.innerHTML = '<div class="head"><div class="n"><span class="mono">' + esc(d.no) + '</span> ' + esc(d.name) + '</div><div class="c">' + esc(d.tlabel) + ' · ' + esc(S.name[d.stn[0]]) + ' → ' + esc(S.name[d.stn[n - 1]]) + (tr.tag === 'x' ? ' · duplicate path' : '') + '</div></div>' +
      '<div><div class="progress"><i style="width:' + Math.round(100 * tr.i / (n - 1)) + '%"></i></div><p style="margin-top:6px">' + esc(trainStatus(tr)) + ' ' + pill(tr.delay <= 5 ? 'on time' : Math.round(tr.delay) + ' min late', tr.delay <= 5 ? 'good' : tr.delay <= 15 ? 'warn' : 'bad') + '</p></div>' +
      '<dl class="kv"><dt>' + (frt ? 'Payload' : 'People on board') + '</dt><dd>' + num(tr.pax) + (frt ? ' ' + esc(d.unit) : ' of ' + num(d.cap) + ' seats') + '</dd>' + (frt ? '' : '<dt>Load</dt><dd>' + pill(Math.round(tr.lf * 100) + '%', tr.lf > 1.4 ? 'bad' : tr.lf > 1 ? 'warn' : 'good') + '</dd>') +
      '<dt>' + (frt ? 'Wagons' : 'Coaches') + '</dt><dd>' + d.coaches + (d.lengthM ? ' · ' + num(d.lengthM) + ' m' : '') + '</dd><dt>Maximum speed</dt><dd>' + d.v + ' km/h</dd>' + (vlim ? '<dt>Limit on this section</dt><dd>' + vlim + ' km/h</dd>' : '') + '<dt>Priority</dt><dd>' + ['highest', 'high', 'normal', 'low', 'lowest (freight)'][d.prio] + '</dd></dl>' +
      '<div class="acts"><button class="btn sm accent" data-act="follow">' + (ui.follow === tr.id ? 'Stop following' : 'Follow on map') + '</button>' + (d.kind === 2 ? '<button class="btn sm danger" data-act="remove-train">Withdraw this service</button>' : '') + '</div>' +
      (halts ? '<div><h3>Next halts</h3><table class="t"><thead><tr><th>Station</th><th>Booked</th><th>Expected</th></tr></thead><tbody>' + halts + '</tbody></table></div>' : '');
    return;
  }
  if (sel.type === 'station') {
    const n = sel.id, here = I.trainsAt(n), es = I.nodeEdges(n), inc = incOn(es), dfc = S.dfc[n];
    el.innerHTML = '<div class="sboard"><div class="n">' + esc(S.name[n]) + '</div><div class="c">' + esc(S.code[n]) + (dfc ? '' : ' · ' + esc(ZNAME[D.zones[S.z[n]]] || '') + ' Railway') + '</div></div>' +
      '<dl class="kv">' + (dfc ? '<dt>Role</dt><dd>' + (S.jn[n] ? 'DFC junction station, linked to Indian Railways' : 'DFC crossing station') + '</dd><dt>Loop length</dt><dd>1,500 m</dd>' : (D.states[S.s[n]] ? '<dt>State</dt><dd>' + esc(D.states[S.s[n]]) + '</dd>' : '') + '<dt>Booked halts per day' + (D.meta.feed && D.meta.feed !== '2016' ? ' (not counting suburban)' : '') + '</dt><dd>' + S.h[n] + '</dd><dt>Trains starting or ending here</dt><dd>' + S.o[n] + '</dd>') +
      '<dt>Lines converging</dt><dd>' + es.length + (I.interchange[n] ? ' · zone interchange' : '') + '</dd>' +
      '<dt>Platform and loop lines</dt><dd><span class="stepper"><button data-act="lines" data-d="-1" aria-label="Remove a line">−</button><b>' + ncap[n] + '</b><button data-act="lines" data-d="1" aria-label="Add a line">+</button></span></dd>' +
      '<dt>Occupied now</dt><dd>' + pill(I.nocc[n] + ' of ' + ncap[n], I.nocc[n] > ncap[n] ? 'bad' : I.nocc[n] >= ncap[n] ? 'warn' : 'good') + '</dd></dl>' +
      '<div class="acts"><span class="lab">Close the station (blocks every line into it) for</span><button class="btn sm" data-act="close" data-m="60">1 h</button><button class="btn sm" data-act="close" data-m="240">4 h</button><button class="btn sm" data-act="close" data-m="720">12 h</button>' + inc.map(i => '<button class="btn sm danger" data-act="clear-inc" data-i="' + sim.incidents.concat(sim.pending).indexOf(i) + '">Reopen now</button>').join('') + '</div>' +
      (dfc ? '' : '<div class="acts"><button class="btn sm" data-act="plan-from">Plan a train from here</button><button class="btn sm" data-act="plan-to">Plan a train to here</button></div>') +
      '<div><h3>Trains here now</h3><div class="list">' + (here.length ? here.slice(0, 14).map(tr => '<div class="li clk" data-act="sel-train" data-id="' + tr.id + '"><span class="r">' + esc(tr.def.no) + '</span><span class="g">' + esc(tr.def.name) + '</span><span class="r">' + (tr.done ? 'ended' : tr.ready > sim.t ? 'dep ' + fmtT(tr.ready) : 'waiting') + '</span></div>').join('') : '<p class="muted">No train standing here at the moment.</p>') + '</div></div>';
    return;
  }
  // edge
  const e = sel.id, list = sel.edges, km = list.reduce((a, x) => a + elen[x], 0), ends = I.chainEnds(list), ch = I.chain(e), inc = incOn(list), on = I.trainsOn(e);
  const u = utilOf(e), k = ekind[e], cls = u >= 1 ? 'bad' : u >= 0.8 ? 'warn' : 'good';
  const chKm = ch.reduce((a, x) => a + elen[x], 0), chEnds = I.chainEnds(ch);
  el.innerHTML = '<div class="head"><div class="n">' + esc(I.sectionName(e)) + '</div><div class="c">' + (k === 1 ? 'Western Dedicated Freight Corridor' : k === 2 ? 'Eastern Dedicated Freight Corridor' : k === 3 ? 'Link between Indian Railways and the DFC' : esc(ZNAME[D.zones[I.zoneOf[eu[e]]]]) + ' Railway' + (I.zoneOf[eu[e]] !== I.zoneOf[ev[e]] ? ' / ' + esc(ZNAME[D.zones[I.zoneOf[ev[e]]]]) + ' (zone boundary)' : '')) + ' · ' + elen[e].toFixed(1) + ' km block</div></div>' +
    '<div class="acts"><span class="lab">Changes below apply to</span><div class="seg"><button data-act="scope" data-s="block" aria-pressed="' + (ui.scope === 'block') + '">This block</button><button data-act="scope" data-s="section" aria-pressed="' + (ui.scope === 'section') + '">Whole section · ' + ch.length + ' blocks, ' + Math.round(chKm) + ' km</button></div>' + (ui.scope === 'section' ? '<span class="lab">' + esc(S.name[chEnds[0]]) + ' to ' + esc(S.name[chEnds[1]]) + '</span>' : '') + '</div>' +
    '<dl class="kv"><dt>Running lines</dt><dd><span class="stepper"><button data-act="trk" data-d="-1" aria-label="Remove a track">−</button><b>' + etr[e] + '</b><button data-act="trk" data-d="1" aria-label="Add a track">+</button></span></dd>' +
    '<dt>Signalling</dt><dd><div class="seg"><button data-act="sig" data-v="0" aria-pressed="' + (esg[e] === 0) + '">Absolute block</button><button data-act="sig" data-v="1" aria-pressed="' + (esg[e] === 1) + '">Automatic</button></div></dd>' +
    '<dt>Speed limit</dt><dd><select data-chg="speed" id="selSpeed">' + [30, 50, 80, 100, 110, 130, 160].map(v => '<option' + (v === evm[e] ? ' selected' : '') + '>' + v + '</option>').join('') + (([30, 50, 80, 100, 110, 130, 160].includes(evm[e])) ? '' : '<option selected>' + evm[e] + '</option>') + '</select> km/h' + (I.vNow(e, sim.t) < evm[e] ? ' ' + pill('now ' + I.vNow(e, sim.t), 'warn') : '') + '</dd>' +
    '<dt>Traction</dt><dd>' + (k === 1 ? '25 kV AC, high-rise wire' : '25 kV AC (assumed)') + '</dd>' +
    '<dt>Booked trains per day</dt><dd>' + Math.round(I.epax[e] * (1 + sim.cfg.clone / 100)) + ' passenger · ' + Math.round(I.efrt[e] * sim.cfg.freight) + ' freight' + (I.ecustom[e] ? ' · ' + I.ecustom[e] + ' yours' : '') + '</dd>' +
    '<dt>Charted capacity</dt><dd>' + I.charted(e) + ' per day</dd><dt>Planned load</dt><dd>' + pill(Math.round(u * 100) + '%', cls) + '</dd>' +
    '<dt>In the block now</dt><dd>' + on.length + ' of ' + (etr[e] <= 1 ? I.blocksOf(e) : I.dirCap(e) * 2) + ' slots</dd></dl>' +
    '<div class="acts"><span class="lab">Block the line (accident, flood, maintenance) for</span><button class="btn sm" data-act="block" data-m="30">30 min</button><button class="btn sm" data-act="block" data-m="120">2 h</button><button class="btn sm" data-act="block" data-m="360">6 h</button><span class="lab">Impose a 30 km/h caution for</span><button class="btn sm" data-act="tsr" data-m="180">3 h</button><button class="btn sm" data-act="tsr" data-m="720">12 h</button>' + inc.map(i => '<button class="btn sm danger" data-act="clear-inc" data-i="' + sim.incidents.concat(sim.pending).indexOf(i) + '">Lift: ' + esc(i.short || i.type) + '</button>').join('') + '</div>' +
    (on.length ? '<div><h3>Trains in this block</h3><div class="list">' + on.map(tr => '<div class="li clk" data-act="sel-train" data-id="' + tr.id + '"><span class="r">' + esc(tr.def.no) + '</span><span class="g">' + esc(tr.def.name) + '</span><span class="r">' + (tr.state === 2 ? 'held' : '→ ' + esc(S.code[tr.def.stn[tr.i + 1]])) + '</span></div>').join('') + '</div></div>' : '');
}

// ------------------------------------------------------------------ Levers
function renderLevers() {
  const el = $('tab-levers'), c = sim.cfg;
  if (!el.dataset.built) {
    el.innerHTML = '<div><h3>Load the network</h3><div style="display:grid;gap:12px">' +
      '<div class="slider"><div class="top"><label for="slDemand">Passenger demand</label><b class="mono" id="vDemand"></b></div><input type="range" id="slDemand" min="50" max="250" step="10"><small>Above 100% trains are crowded and every halt takes longer.</small></div>' +
      '<div class="slider"><div class="top"><label for="slClone">Extra passenger trains</label><b class="mono" id="vClone"></b></div><input type="range" id="slClone" min="0" max="100" step="5"><small>Runs a duplicate of that share of the timetable 25 minutes behind the original.</small></div>' +
      '<div class="slider"><div class="top"><label for="slFreight">Freight volume</label><b class="mono" id="vFreight"></b></div><input type="range" id="slFreight" min="0" max="500" step="25"><small>Scales the 25 modelled goods flows. Freight has the lowest priority and is looped for everything else.</small></div>' +
      '<label class="fld"><span>Day-to-day disruptions</span><select id="selDisrupt"><option value="0">None (perfect day)</option><option value="1">Typical</option><option value="2">Bad day</option></select></label>' +
      '<label class="chk"><input type="checkbox" id="chkFog"> Dense fog on the northern plains, 22:00 to 09:00 (60 km/h)</label></div></div>' +
      '<div><h3>Active incidents</h3><div class="list" id="incList"></div></div>' +
      '<div><h3>Your changes to the network</h3><p id="editSum" class="muted"></p><div class="acts" style="margin-top:6px"><button class="btn sm" data-act="undo-edits">Restore the original network</button></div></div>' +
      '<div><h3>Your trains</h3><div class="list" id="custList"></div></div>';
    el.dataset.built = 1;
    $('slDemand').oninput = e => { c.demand = e.target.value / 100; I.refreshLoads(); renderLevers(); };
    $('slClone').oninput = e => { c.clone = +e.target.value; renderLevers(); }; $('slClone').onchange = () => { I.replan(); bucketsDirty = baseDirty = true; };
    $('slFreight').oninput = e => { c.freight = e.target.value / 100; renderLevers(); }; $('slFreight').onchange = () => { I.replan(); bucketsDirty = baseDirty = true; };
    $('selDisrupt').onchange = e => { c.disrupt = +e.target.value; };
    $('chkFog').onchange = e => { c.fog = e.target.checked; I.logEv(c.fog ? 'Fog working imposed on the northern plains at night' : 'Fog working withdrawn', c.fog ? 'bad' : 'good'); };
  }
  $('slDemand').value = c.demand * 100; $('vDemand').textContent = Math.round(c.demand * 100) + '%';
  $('slClone').value = c.clone; $('vClone').textContent = '+' + c.clone + '%';
  $('slFreight').value = c.freight * 100; $('vFreight').textContent = Math.round(c.freight * 100) + '%';
  $('selDisrupt').value = c.disrupt; $('chkFog').checked = c.fog;
  const all = sim.incidents.concat(sim.pending);
  $('incList').innerHTML = all.length ? all.map((i, q) => '<div class="li"><span class="g">' + esc(i.label) + '</span><span class="r">' + (i.start && i.start > sim.t ? 'from ' + fmtT(i.start) : 'until ' + fmtT(i.until)) + '</span><button class="btn sm" data-act="clear-inc" data-i="' + q + '">Lift</button></div>').join('') : '<p class="muted">None. Select a line or station on the map to block it or impose a speed caution.</p>';
  let de = 0, ds = 0, dv = 0, dn = 0; for (let e = 0; e < E; e++) { if (etr[e] !== I.baseTr[e]) de++; if (esg[e] !== I.baseSg[e]) ds++; if (evm[e] !== I.baseVm[e]) dv++; } for (let n = 0; n < N; n++) if (ncap[n] !== I.baseCap[n]) dn++;
  $('editSum').textContent = de + ds + dv + dn ? [de && de + ' blocks with changed track count', ds && ds + ' with changed signalling', dv && dv + ' with changed speed', dn && dn + ' stations with changed lines'].filter(Boolean).join(', ') + '.' : 'None yet. Select a line or station on the map to add tracks, change signalling or speed, or add platform lines.';
  $('custList').innerHTML = sim.custom.length ? sim.custom.map((cu, q) => '<div class="li"><span class="r">' + esc(cu.def.no) + '</span><span class="g">' + esc(cu.def.name) + '</span><span class="r">' + cu.count + '× ' + fmtT(cu.dep) + '</span><button class="btn sm danger" data-act="remove-custom" data-i="' + q + '">Withdraw</button></div>').join('') : '<p class="muted">None. Build one in the Planner tab.</p>';
}

// ------------------------------------------------------------------ autocomplete
const stnIdx = []; for (let n = 0; n < N; n++) if (!S.dfc[n] || S.jn[n]) stnIdx.push({ n, c: S.code[n].toUpperCase(), l: S.name[n].toLowerCase(), h: S.h[n] + (S.jn[n] ? 40 : 0) });
function searchStations(q, lim) { q = q.trim(); if (!q) return []; const U = q.toUpperCase(), l = q.toLowerCase(), out = []; for (const s of stnIdx) { let r = s.c === U ? 0 : s.l.startsWith(l) ? 1 : s.c.startsWith(U) ? 2 : s.l.includes(l) ? 3 : -1; if (r < 0) continue; out.push([r, -s.h, s.n]); } out.sort((a, b) => a[0] - b[0] || a[1] - b[1]); return out.slice(0, lim || 7).map(x => x[2]); }
function attachSearch(input, onPick, withTrains) {
  const box = document.createElement('div'); box.className = 'ac'; box.hidden = true; input.parentElement.appendChild(box); let items = [];
  const close = () => { box.hidden = true; };
  input.addEventListener('input', () => {
    const q = input.value; items = searchStations(q, 7).map(n => ({ n, label: S.name[n], sub: S.code[n] }));
    if (withTrains && q.trim().length >= 3) { const l = q.trim().toLowerCase(); let c = 0; for (const d of I.defs) { if (d.no.startsWith(l) || d.name.toLowerCase().includes(l)) { items.push({ def: d, label: d.no + ' ' + d.name, sub: 'train' }); if (++c >= 5) break; } } }
    box.innerHTML = items.map((it, i) => '<div data-i="' + i + '"><span>' + esc(it.label) + '</span><small>' + esc(it.sub) + '</small></div>').join(''); box.hidden = !items.length;
  });
  box.addEventListener('pointerdown', e => { const d = e.target.closest('[data-i]'); if (!d) return; e.preventDefault(); const it = items[+d.dataset.i]; close(); onPick(it, input); });
  input.addEventListener('keydown', e => { if (e.key === 'Enter' && items.length) { e.preventDefault(); close(); onPick(items[0], input); } else if (e.key === 'Escape') close(); });
  input.addEventListener('blur', () => setTimeout(close, 150));
}
attachSearch($('mapSearch'), (it, input) => {
  input.value = '';
  if (it.def) { let tr = null; for (const b of sim.B) for (const x of b) if (x.def === it.def && !x.dead) tr = tr || x; if (tr) { select('train', tr.id, { zoom: true }); ui.follow = tr.id; } else toast(it.def.no + ' is not on the network right now. It leaves ' + S.name[it.def.stn[0]] + ' at ' + fmtT(it.def.dep[0]) + '.'); }
  else select('station', it.n, { zoom: true });
}, true);

// ------------------------------------------------------------------ Planner
const pl = { from: -1, to: -1 };
const PRESETS = [
  { label: '50-coach special, Mumbai → Delhi via the Western DFC', from: 'BDTS', to: 'NZM', type: 'spl', coaches: 50, pref: 'wdfc' },
  { label: 'Same train on the ordinary main line', from: 'BDTS', to: 'NZM', type: 'spl', coaches: 50, pref: 'ir' },
  { label: 'Coal relief, Dhanbad → Ludhiana via the Eastern DFC', from: 'DHN', to: 'LDH', type: 'frt', coaches: 116, pref: 'edfc' },
  { label: 'Ten extra expresses, Howrah → New Delhi', from: 'HWH', to: 'NDLS', type: 'exp', coaches: 22, pref: 'ir', count: 10, headway: 20 }
];
function renderPlanner() {
  const el = $('tab-planner');
  el.innerHTML = '<div><h3>Plan a train of your own</h3><div class="form">' +
    '<label class="w2"><span>From</span><input type="text" id="plFrom" autocomplete="off" placeholder="Station name or code"></label>' +
    '<label class="w2"><span>To</span><input type="text" id="plTo" autocomplete="off" placeholder="Station name or code"></label>' +
    '<label><span>Service</span><select id="plType"><option value="spl">Special passenger</option><option value="exp">Express</option><option value="frt">Freight</option></select></label>' +
    '<label><span id="plCoLab">Coaches</span><input type="number" id="plCoaches" min="4" max="130" value="22"></label>' +
    '<label class="w2"><span>Route</span><select id="plPref"><option value="ir">Indian Railways main lines only</option><option value="wdfc">Use the Western DFC wherever possible</option><option value="edfc">Use the Eastern DFC wherever possible</option><option value="auto">Whatever is quickest</option></select></label>' +
    '<label><span>Departs at</span><input type="time" id="plDep"></label><label><span>Runs daily</span><select id="plDaily"><option value="0">One day only</option><option value="1">Every day</option></select></label>' +
    '<label><span>How many trains</span><input type="number" id="plCount" min="1" max="60" value="1"></label><label><span>Minutes apart</span><input type="number" id="plHead" min="5" max="240" value="30"></label>' +
    '</div><div class="acts" style="margin-top:10px"><button class="btn accent" data-act="plan">Plan route</button><button class="btn" data-act="plan-add" id="plAdd" disabled>Add to timetable</button></div></div>' +
    '<div><h3>Worked examples</h3><div class="chips">' + PRESETS.map((p, i) => '<button class="chip" data-act="preset" data-i="' + i + '">' + esc(p.label) + '</button>').join('') + '</div></div><div id="plOut" style="display:grid;gap:14px"></div>';
  attachSearch($('plFrom'), (it, inp) => { pl.from = it.n; inp.value = S.name[it.n] + ' (' + S.code[it.n] + ')'; });
  attachSearch($('plTo'), (it, inp) => { pl.to = it.n; inp.value = S.name[it.n] + ' (' + S.code[it.n] + ')'; });
  $('plType').onchange = e => { $('plCoLab').textContent = e.target.value === 'frt' ? 'Wagons' : 'Coaches'; };
  $('plDep').value = fmtT(Math.ceil((sim.t + 20) / 5) * 5);
}
function setPlanEnd(which, n) { pl[which] = n; $(which === 'from' ? 'plFrom' : 'plTo').value = S.name[n] + ' (' + S.code[n] + ')'; }
function doPlan() {
  const out = $('plOut');
  if (pl.from < 0 || pl.to < 0 || pl.from === pl.to) { out.innerHTML = '<p class="note">Choose two different stations from the suggestions first.</p>'; ui.plan = null; $('plAdd').disabled = true; return; }
  const o = { from: pl.from, to: pl.to, type: $('plType').value, coaches: Math.max(4, Math.min(130, +$('plCoaches').value || 22)), pref: $('plPref').value };
  const p = I.planRoute(o); ui.plan = p; $('plAdd').disabled = !p.ok;
  if (!p.ok) { out.innerHTML = '<p class="note">' + esc(p.msg) + '</p>'; return; }
  const segC = c => (c === 'WDFC' ? C.wdfc : c === 'EDFC' ? C.edfc : c === 'link' ? C.muted : C.rail), frt = o.type === 'frt';
  const seg = p.segs.filter(s => s.cls !== 'link');
  let h = '<div><h3>Route</h3><div class="head"><div class="n">' + num(p.km) + ' km · about ' + fmtDur(p.min) + '</div><div class="c">' + num(p.lengthM) + ' m train, ' + p.locos + ' locomotive' + (p.locos > 1 ? 's' : '') + (p.dfcKm ? ' · ' + Math.round(100 * p.dfcKm / p.km) + '% on the freight corridor' : '') + '</div></div>' +
    '<div class="strip" style="margin:8px 0" role="img" aria-label="Share of the route on each kind of line">' + p.segs.map(s => '<i style="flex:' + Math.max(0.5, s.km) + ';background:' + segC(s.cls) + '" title="' + esc(s.cls) + '"></i>').join('') + '</div>' +
    '<table class="t"><thead><tr><th>Leg</th><th>km</th><th>Time</th><th>Peak load</th></tr></thead><tbody>' + seg.map(s => '<tr><td><span class="zdot" style="background:' + segC(s.cls) + '"></span>' + (s.cls === 'IR' ? '' : '<b>' + s.cls + '</b> ') + esc(S.name[s.from]) + ' → ' + esc(S.name[s.to]) + '</td><td>' + Math.round(s.km) + '</td><td>' + fmtDur(s.min) + '</td><td>' + pill(Math.round(s.maxLoad * 100) + '%', s.maxLoad >= 1 ? 'bad' : s.maxLoad >= 0.8 ? 'warn' : 'good') + '</td></tr>').join('') + '</tbody></table></div>';
  if (p.haltNotes.length) h += '<div><h3>Operating halts</h3><div class="list">' + p.haltNotes.map(x => '<div class="li"><span class="g" style="white-space:normal"><b>' + esc(S.name[p.nodes[x[0]]]) + '</b> · ' + esc(x[1]) + '</span><span class="r">' + p.halts.get(x[0]) + ' min</span></div>').join('') + '</div></div>';
  h += '<div><h3>Feasibility</h3><div class="chk-l">' + p.checks.map(c => '<div class="ck ' + c.level + '"><span class="ic">' + (c.level === 'ok' ? '✓' : c.level === 'warn' ? '!' : '×') + '</span><span><b>' + esc(c.title) + '</b>' + esc(c.text) + '</span></div>').join('') + '</div></div>';
  for (const [key, title] of [['origin', 'Where to load it'], ['dest', 'Where to unload it']]) {
    const t = p.terminals[key]; if (!t || !t.list || !t.list.length) continue;
    h += '<div><h3>' + title + ': terminals near ' + esc(S.name[key === 'origin' ? o.from : o.to]) + '</h3><p class="muted" style="font-size:12.5px;margin-bottom:6px">Ranked by rail distance to the corridor junction at ' + esc(S.name[t.anchor]) + ' and by how hard each platform line already works.</p><table class="t"><thead><tr><th>Terminal</th><th>Feeder km</th><th>Lines</th><th>Halts per line</th></tr></thead><tbody>' +
      t.list.map((x, i) => '<tr class="clk" data-act="pl-use" data-w="' + (key === 'origin' ? 'from' : 'to') + '" data-n="' + x.n + '"><td>' + (i < 2 ? '<b>' : '') + esc(S.name[x.n]) + (i < 2 ? '</b>' : '') + (x.chosen ? ' ' + pill('chosen', 'n') : '') + (x.note ? '<div class="muted" style="font-size:12px;white-space:normal">' + esc(x.note) + '</div>' : '') + '</td><td>' + Math.round(x.feeder) + '</td><td>' + x.lines + '</td><td>' + x.load.toFixed(0) + '</td></tr>').join('') + '</tbody></table></div>';
  }
  if (p.terminals.origin && p.terminals.origin.list && p.terminals.origin.list.length > 1 && !frt && o.coaches > 26) { const a = p.terminals.origin.list, b = p.terminals.dest && p.terminals.dest.list || []; h += '<p class="note">Suggested working: load one portion at ' + esc(S.name[a[0].n]) + ' and one at ' + esc(S.name[a[1].n]) + ', couple them in the 1,500 m loop at the corridor junction, and split again at the far end' + (b.length > 1 ? ' for ' + esc(S.name[b[0].n]) + ' and ' + esc(S.name[b[1].n]) : '') + '. Click a terminal to re-plan from or to it. Mumbai suburban trains are not in the source timetable, so Mumbai platform pressure is understated.</p>'; }
  out.innerHTML = h;
  const xs = p.nodes.map(n => X[n]), ys = p.nodes.map(n => Y[n]), x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  view.x = (x0 + x1) / 2; view.y = (y0 + y1) / 2; view.k = Math.max(kFit.v * 0.8, Math.min(W / Math.max(0.5, x1 - x0), H / Math.max(0.5, y1 - y0)) * 0.8); ui.follow = 0; baseDirty = true;
}
let custNo = 1;
function addPlan() {
  const p = ui.plan; if (!p || !p.ok) return; const o = p.o, tm = ($('plDep').value || '00:00').split(':'), dep = (+tm[0]) * 60 + (+tm[1]);
  const count = Math.max(1, Math.min(60, +$('plCount').value || 1)), no = '0' + String(9000 + custNo++);
  const def = I.addPlanned(p, { no, name: S.name[o.from] + ' – ' + S.name[o.to] + (o.type === 'frt' ? ' goods' : o.type === 'spl' ? ' Special' : ' Express'), dep, count, headway: +$('plHead').value || 30, daily: $('plDaily').value === '1' });
  ui.followDef = def; bucketsDirty = baseDirty = true; toast(no + ' is in the timetable for ' + fmtT(dep) + '. The map will follow it when it starts.'); $('plAdd').disabled = true;
}
function applyPreset(p) {
  setPlanEnd('from', S.code.indexOf(p.from)); setPlanEnd('to', S.code.indexOf(p.to)); $('plType').value = p.type; $('plCoLab').textContent = p.type === 'frt' ? 'Wagons' : 'Coaches'; $('plCoaches').value = p.coaches; $('plPref').value = p.pref; $('plCount').value = p.count || 1; $('plHead').value = p.headway || 30; $('plDep').value = fmtT(Math.ceil((sim.t + 20) / 5) * 5); doPlan();
}

// ------------------------------------------------------------------ actions
function applyEdit(fn, what) { const sel = ui.sel; if (!sel || sel.type !== 'edge') return; for (const e of sel.edges) fn(e); bucketsDirty = baseDirty = true; I.logEv(what + ': ' + I.sectionName(sel.id) + (sel.edges.length > 1 ? ' and ' + (sel.edges.length - 1) + ' more blocks' : ''), 'info'); renderInspect(true); }
const ACT = {
  'sel-train': d => select('train', +d.id), 'sel-station': d => select('station', +d.n, { zoom: !!d.zoom }), 'sel-edge': d => select('edge', +d.e, { zoom: true }),
  zone: d => { const z = +d.z; ui.zoneFocus = ui.zoneFocus === z ? -1 : z; if (ui.zoneFocus >= 0 && ui.lineMode !== 'zone') { ui.lineMode = 'zone'; $('lineMode').value = 'zone'; renderLegend(); } bucketsDirty = baseDirty = true; renderDesk(); },
  scope: d => { ui.scope = d.s; if (ui.sel && ui.sel.type === 'edge') ui.sel.edges = ui.scope === 'section' ? I.chain(ui.sel.id) : [ui.sel.id]; renderInspect(true); },
  trk: d => applyEdit(e => { etr[e] = Math.max(1, Math.min(4, etr[e] + (+d.d))); }, +d.d > 0 ? 'Track added' : 'Track removed'),
  sig: d => applyEdit(e => { esg[e] = +d.v; }, +d.v ? 'Automatic signalling commissioned' : 'Reverted to absolute block'),
  lines: d => { const n = ui.sel.id; ncap[n] = Math.max(1, Math.min(40, ncap[n] + (+d.d))); renderInspect(true); },
  block: d => { const s = ui.sel, m = +d.m; I.addIncident({ type: 'block', edges: s.edges.slice(), until: sim.t + m, label: 'Line blocked: ' + I.sectionName(s.id) + ' (' + fmtDur(m) + ')', short: 'block' }); baseDirty = true; renderInspect(true); },
  tsr: d => { const s = ui.sel, m = +d.m; I.addIncident({ type: 'tsr', v: 30, edges: s.edges.slice(), until: sim.t + m, label: '30 km/h caution: ' + I.sectionName(s.id) + ' (' + fmtDur(m) + ')', short: 'caution' }); baseDirty = true; renderInspect(true); },
  close: d => { const n = ui.sel.id, m = +d.m; I.addIncident({ type: 'block', edges: I.nodeEdges(n), until: sim.t + m, label: S.name[n] + ' closed (' + fmtDur(m) + ')', short: 'closure' }); baseDirty = true; renderInspect(true); },
  'clear-inc': d => { const all = sim.incidents.concat(sim.pending), inc = all[+d.i]; if (!inc) return; if (sim.pending.includes(inc)) sim.pending = sim.pending.filter(x => x !== inc); else { I.clearIncident(inc); I.logEv('Lifted early: ' + inc.label, 'good'); } baseDirty = true; renderInspect(true); renderLevers(); },
  follow: () => { const s = ui.sel; ui.follow = ui.follow === s.id ? 0 : s.id; if (ui.follow) view.k = Math.max(view.k, 70); renderInspect(true); },
  'remove-train': () => { const tr = I.findTrain(ui.sel.id); if (tr) { I.removeCustom(tr.def); ui.sel = null; bucketsDirty = baseDirty = true; renderInspect(true); } },
  'remove-custom': d => { const cu = sim.custom[+d.i]; if (cu) { I.removeCustom(cu.def); bucketsDirty = baseDirty = true; renderLevers(); } },
  'undo-edits': () => { etr.set(I.baseTr); esg.set(I.baseSg); evm.set(I.baseVm); ncap.set(I.baseCap); bucketsDirty = baseDirty = true; I.logEv('Network restored to its original layout', 'info'); renderLevers(); },
  'plan-from': () => { const n = ui.sel.id; setTab('planner'); setPlanEnd('from', n); }, 'plan-to': () => { const n = ui.sel.id; setTab('planner'); setPlanEnd('to', n); },
  'hide-banner': () => { $('banner').hidden = true; },
  plan: doPlan, 'plan-add': addPlan, preset: d => applyPreset(PRESETS[+d.i]), 'pl-use': d => { setPlanEnd(d.w, +d.n); doPlan(); }
};
document.addEventListener('click', e => { const el = e.target.closest('[data-act]'); if (!el) return; const f = ACT[el.dataset.act]; if (f) f(el.dataset, el); });
document.addEventListener('change', e => { if (e.target.dataset && e.target.dataset.chg === 'speed') { const v = +e.target.value; applyEdit(x => { evm[x] = v; }, 'Speed limit set to ' + v + ' km/h'); } });

// ------------------------------------------------------------------ legend + layer controls
function renderLegend() {
  const m = ui.lineMode, sw = (c, w, dash) => '<span class="sw" style="border-top:' + w + 'px ' + (dash ? 'dashed' : 'solid') + ' ' + c + '"></span>'; let h = '';
  if (m === 'tracks') h = '<h4>Lines</h4>' + [[C['rail-dim'], 1.5, 'Single line'], [C.rail, 3, 'Double line'], [C.rail, 5, 'Triple or quadruple']].map(x => '<div class="it">' + sw(x[0], x[1]) + x[2] + '</div>').join('') + '<div class="it">' + sw(C.wdfc, 4) + 'Western DFC</div><div class="it">' + sw(C.edfc, 4) + 'Eastern DFC</div>';
  else if (m === 'zone') h = '<h4>Railway zones</h4><div class="cols">' + D.zones.map((z, i) => '<div class="it clk' + (ui.zoneFocus >= 0 && ui.zoneFocus !== i ? ' off' : '') + '" data-act="zone" data-z="' + i + '">' + sw(i === 17 ? C.wdfc : i === 18 ? C.edfc : ZC[i], 4) + esc(z) + '</div>').join('') + '</div><div class="it"><span class="sw dia" style="background:' + C.board + ';outline:1px solid ' + C['board-ink'] + '"></span>Zone interchange point</div>';
  else if (m === 'util') h = '<h4>Booked trains ÷ charted capacity</h4>' + [['u0', 'under 50%'], ['u1', '50–80%'], ['u2', '80–100%'], ['u3', '100–130%'], ['u4', 'over 130%']].map((x, i) => '<div class="it">' + sw(C[x[0]], 2 + i) + x[1] + '</div>').join('');
  else if (m === 'live') h = '<h4>Congestion right now</h4>' + [['u0', 'clear'], ['u1', 'light'], ['u2', 'busy'], ['u3', 'heavy'], ['u4', 'trains queueing']].map((x, i) => '<div class="it">' + sw(C[x[0]], 2 + i) + x[1] + '</div>').join('');
  else if (m === 'speed') h = '<h4>Speed limit, km/h</h4><div class="cols">' + [['v0', '50 or less'], ['v1', '80'], ['v2', '100'], ['v3', '110'], ['v4', '130'], ['v5', '160']].map((x, i) => '<div class="it">' + sw(C[x[0]], 2 + i * 0.6) + x[1] + '</div>').join('') + '</div>';
  else h = '<h4>Signalling</h4><div class="it">' + sw(C['rail-dim'], 2) + 'Absolute block: one train per block</div><div class="it">' + sw(C.accent, 4) + 'Automatic: trains follow closely</div>';
  h += '<div class="it">' + sw(C.bad, 4, 1) + 'Blocked</div><div class="it">' + sw(C.warn, 4, 1) + 'Speed caution</div><hr><h4>Trains</h4>';
  if (ui.trainMode === 'type') h += CATS.map(c => '<div class="it"><span class="sw ' + (c[0] === 'frt' ? 'sq' : 'dot') + '" style="background:' + C['t-' + c[0]] + (c[0] === 'spl' ? ';outline:2px solid ' + C.board + ';outline-offset:1px' : '') + '"></span>' + c[1] + '</div>').join('');
  else h += [['d0', 'On time (5 min or less)'], ['d1', '5–15 min late'], ['d2', '15–60 min late'], ['d3', 'Over an hour late']].map(x => '<div class="it"><span class="sw dot" style="background:' + C[x[0]] + '"></span>' + x[1] + '</div>').join('') + '<div class="it muted">Squares are freight</div>';
  const lg = $('legend'), wasOpen = lg.firstElementChild ? lg.firstElementChild.open : !window.matchMedia('(max-width: 860px)').matches;
  lg.innerHTML = '<details' + (wasOpen ? ' open' : '') + '><summary>Legend</summary><div class="lgin">' + h + '</div></details>';
}
$('lineMode').onchange = e => { ui.lineMode = e.target.value; if (ui.lineMode !== 'zone') ui.zoneFocus = -1; bucketsDirty = baseDirty = true; renderLegend(); };
$('trainMode').onchange = e => { ui.trainMode = e.target.value; renderLegend(); };
for (const [id, k] of [['lyPax', 'pax'], ['lyFrt', 'frt'], ['lyStn', 'stn'], ['lyLab', 'lab'], ['lyDfc', 'dfc'], ['lyState', 'state']]) $(id).onchange = e => { ui.show[k] = e.target.checked; bucketsDirty = baseDirty = true; };

// ------------------------------------------------------------------ scenarios
const SCEN = [
  { id: 'normal', name: 'Typical day', desc: '' },
  { id: 'fog', name: 'Winter fog, northern plains', desc: 'Fog working from 22:00 to 09:00: 60 km/h across the Indo-Gangetic plain. Watch lateness build overnight and how long the morning takes to recover.', cfg: { fog: true }, t0: 20 * 60 },
  { id: 'itarsi', name: 'Itarsi junction shut for 6 hours', desc: 'At 08:00 the junction where the north–south and east–west trunks cross is closed, as in the 2015 signal-cabin fire. Reopen it early from the Levers tab if you can.', t0: 6 * 60 },
  { id: 'festival', name: 'Festival rush', desc: '35% more passenger trains and 180% passenger demand, as before Diwali and Chhath. Crowding stretches every halt.', cfg: { clone: 35, demand: 1.8 } },
  { id: 'freight', name: 'Freight surge', desc: 'Goods traffic at three times normal. Compare corridors that have a DFC beside them with those that do not.', cfg: { freight: 3 } },
  { id: 'meltdown', name: 'Everything at once', desc: 'Double the passenger timetable, 200% demand, triple freight, bad-day disruptions. See what gives first, then try to fix it.', cfg: { clone: 100, demand: 2, freight: 3, disrupt: 2 } },
  { id: 'wdfc50', name: '50-coach special via the Western DFC', desc: 'A 1.2 km passenger special from Mumbai to Delhi on the freight corridor. The Planner tab shows the route, the constraints and the satellite terminals.', t0: 6 * 60 }
];
$('scenario').innerHTML = SCEN.map(s => '<option value="' + s.id + '">' + esc(s.name) + '</option>').join('');
function applyScenario(id) {
  const sc = SCEN.find(s => s.id === id) || SCEN[0]; ui.scen = sc.id; $('scenario').value = sc.id;
  Object.assign(sim.cfg, { demand: 1, freight: 1, clone: 0, disrupt: 1, fog: false }, sc.cfg || {});
  I.reset({ t0: sc.t0 }); ui.sel = null; ui.follow = 0; ui.followDef = null; ui.plan = null; ui.zoneFocus = -1; tRender = sim.t; acc = 0;
  const b = $('banner'); b.hidden = !sc.desc; b.innerHTML = sc.desc ? '<b>' + esc(sc.name) + '</b> · ' + esc(sc.desc) + ' <button class="btn sm" data-act="hide-banner" style="margin-left:6px">Hide</button>' : '';
  renderPlanner();
  if (sc.id === 'itarsi') { const n = S.code.indexOf('ET'); I.addIncident({ type: 'block', edges: I.nodeEdges(n), start: 8 * 60, until: 14 * 60, label: 'Itarsi Jn closed: signal cabin fire (6 h)', short: 'closure' }); fit(); flyTo(X[n], Y[n], kFit.v * 3.2); }
  else if (sc.id === 'fog') { fit(); flyTo(80.5, I.mercY(27), kFit.v * 2.2); ui.trainMode = 'delay'; $('trainMode').value = 'delay'; }
  else if (sc.id === 'wdfc50') { setTab('planner'); applyPreset(PRESETS[0]); addPlan(); }
  else fit();
  bucketsDirty = baseDirty = true; renderLegend(); renderKpis(); renderClock(); if (sc.id !== 'wdfc50') setTab(ui.tab === 'guide' ? 'guide' : ui.tab); renderLevers();
}
$('scenario').onchange = e => applyScenario(e.target.value);
$('btnReset').onclick = () => applyScenario(ui.scen);
$('btnPlay').onclick = () => { ui.running = !ui.running; $('btnPlay').textContent = ui.running ? 'Pause' : 'Run'; };
$('speedSeg').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; ui.rate = +b.dataset.r; for (const x of $('speedSeg').children) x.setAttribute('aria-pressed', x === b); });

// ------------------------------------------------------------------ master index
const ASOF = D.meta.asof === '2016' ? 'c. 2016' : 'NTES, ' + D.meta.feed;
const IDX = [
  ['India outline and states', 'Survey of India depiction, from datameet/maps', 'Real'], ['Stations (' + num(D.meta.n_ir) + ')', 'NTES station coordinates as published in the community GTFS feed; a few from datameet (2016)', 'Real, ' + ASOF],
  ['Track alignment', 'Straight links between consecutive timing points of real trains', 'Derived'], ['Timetable (' + num(I.defs.length) + ' trains)', 'Trains running on ' + D.meta.asof + ' in the NTES snapshot of ' + D.meta.feed + ' (community GTFS feed; specials only if still running). Passing stations from NTES working timetables of Nov 2025', 'Real, ' + ASOF],
  ['Days of running', 'NTES days of running from the origin station', 'Real'], ['Single, double, multiple line', 'Opposing trains timetabled in one block means double line; the busiest runs get 3 or 4', 'Inferred'],
  ['Signalling', 'Trains timetabled closer than one block apart means automatic or intermediate block', 'Inferred'], ['Speed limits', 'By route class: Rajdhani routes 130, trunk 110, others 100 or 80', 'Inferred'],
  ['Station lines', 'Peak number of trains timetabled to stand there together, plus a margin', 'Inferred'], ['Zones', 'Station records, spread along the line where blank', 'Real, gaps filled'],
  ['Western and Eastern DFC', 'Schematic alignment beside the parallel main line; junctions from DFCCIL material', 'Schematic'], ['Freight trains', '25 illustrative commodity flows; no public freight timetable exists', 'Modelled'],
  ['People on board', 'Coaches × seats × load factor by train type', 'Modelled'], ['Electrification', 'Not mapped per section; the broad-gauge network is about 99% on 25 kV AC', 'Assumed'],
  ['Suburban trains', 'Kolkata, Chennai, Hyderabad and Delhi locals as listed in NTES; NTES lists only about 440 Mumbai locals, a fraction of the real service', 'Real, Mumbai partial']
];
$('idxTable').querySelector('tbody').innerHTML = IDX.map(r => '<tr><td>' + esc(r[0]) + '</td><td style="text-align:left;font-family:var(--f-ui);white-space:normal">' + esc(r[1]) + '</td><td>' + esc(r[2]) + '</td></tr>').join('');
$('idxNote').textContent = 'Summary: ' + num(D.meta.n_ir) + ' stations, ' + num(E) + ' block sections, about ' + num(Array.from(elen).reduce((a, b, i) => a + (ekind[i] === 0 ? b : 0), 0)) + ' route-km of Indian Railways plus both freight corridors, ' + num(I.defs.length) + ' timetabled trains and ' + I.fdefs.length + ' freight paths. OpenStreetMap does hold individual tracks, turnouts and electrification for much of India; this build could not download it, so track-level detail is inferred from the timetable instead.';

// ------------------------------------------------------------------ main loop
let acc = 0, lastTs = 0, lastUi = 0, lastSlow = 0;
function frame(ts) {
  requestAnimationFrame(frame); frameNo++;
  if (!W) { resize(); if (!W) return; }
  const dtReal = Math.min(0.1, (ts - lastTs) / 1000 || 0); lastTs = ts;
  if (ui.running) { acc += dtReal * ui.rate; let n = 0; while (acc >= sim.dt && n < 400) { I.step(); acc -= sim.dt; n++; } if (n >= 400) acc = 0; }
  tRender = sim.t + (ui.running ? acc : 0);
  if (ui.followDef) { for (const b of sim.B) for (const tr of b) if (tr.def === ui.followDef && !tr.dead) { ui.sel = { type: 'train', id: tr.id }; ui.follow = tr.id; ui.followDef = null; view.k = Math.max(view.k, kFit.v * 4); if (ui.tab === 'inspect') renderInspect(true); break; } }
  if (ui.follow) { const tr = I.findTrain(ui.follow); if (tr) { trainPos(tr, tRender); const dx = pos[0] - view.x, dy = pos[1] - view.y; if (Math.abs(dx) + Math.abs(dy) > 0.5 / view.k) { view.x += dx * 0.2; view.y += dy * 0.2; baseDirty = true; } } else ui.follow = 0; }
  if (ui.lineMode === 'live' && frameNo % 45 === 0) bucketsDirty = baseDirty = true;
  if (baseDirty) drawBase();
  drawLive();
  if (ts - lastUi > 400) { lastUi = ts; renderClock(); renderKpis(); if (ui.tab === 'inspect' && ui.sel && !document.activeElement.matches('#tab-inspect select')) renderInspect(false); }
  if (ts - lastSlow > 1500) { lastSlow = ts; if (ui.tab === 'desk') renderDesk(); if (ui.tab === 'levers') renderLevers(); if (sim.incidents.length || sim.pending.length || ui.lineMode === 'util') baseDirty = true; }
}
function start() {
  readTokens(); resize(); renderPlanner(); renderLegend();
  applyScenario('normal'); setTab('desk'); $('loading').hidden = true;
  new ResizeObserver(() => resize()).observe(wrap);
  const retheme = () => { readTokens(); bucketsDirty = baseDirty = true; renderLegend(); renderDesk(); };
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', retheme);
  new MutationObserver(retheme).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => { baseDirty = true; });
  if (window.matchMedia('(max-width: 860px)').matches) $('layersBox').open = false;
  requestAnimationFrame(frame);
}
window.IRCUI = { ui, view, select, applyScenario, setTab, fit };
start();
})();
