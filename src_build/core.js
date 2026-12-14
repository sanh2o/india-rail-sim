/* IndiaRailCOO core: data decode, routing, section-level traffic simulation, planner. DOM-free. */
(function (root) {
'use strict';
const D = root.IRC_DATA, S = D.st, ED = D.ed;
const N = S.code.length, E = ED.u.length, NZ = D.zones.length;
// Station-importance thresholds (halts per day) were tuned on the 2016 timetable, where the 34th-busiest station had 150 halts.
// HK rescales them to the data loaded: 1 for 2016, below 1 for timetables with real (fewer) days of running.
const HK = (() => { const hs = Array.from(S.h).sort((a, b) => b - a); return Math.max(0.3, Math.min(1, (hs[33] || 150) / 150)); })();
const lon = Float64Array.from(S.lon, v => v / 1e4), lat = Float64Array.from(S.lat, v => v / 1e4);
const mercY = la => -(180 / Math.PI) * Math.log(Math.tan(Math.PI / 4 + la * Math.PI / 360));
const X = lon, Y = Float64Array.from(lat, mercY);
const eu = Int32Array.from(ED.u), ev = Int32Array.from(ED.v), ekind = Uint8Array.from(ED.kind);
const elen = Float32Array.from(ED.len, v => Math.max(0.3, v / 10));
const baseTr = Uint8Array.from(ED.tr), baseSg = Uint8Array.from(ED.sg), baseVm = Uint8Array.from(ED.vm), baseCap = Uint8Array.from(S.P);
const etr = baseTr.slice(), esg = baseSg.slice(), evm = baseVm.slice(), ncap = baseCap.slice();
const epax = Float32Array.from(ED.pax), efrt = Float32Array.from(ED.frt), ecustom = new Float32Array(E);
const zoneOf = Uint8Array.from(S.z);
const R = Math.PI / 180;
function gc(a, b) {
  const dla = (lat[b] - lat[a]) * R, dlo = (lon[b] - lon[a]) * R;
  const h = Math.sin(dla / 2) ** 2 + Math.cos(lat[a] * R) * Math.cos(lat[b] * R) * Math.sin(dlo / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
}
// adjacency (CSR)
const deg = new Int32Array(N + 1);
for (let e = 0; e < E; e++) { deg[eu[e] + 1]++; deg[ev[e] + 1]++; }
for (let i = 0; i < N; i++) deg[i + 1] += deg[i];
const adjE = new Int32Array(2 * E), adjN = new Int32Array(2 * E), fill = deg.slice(0, N);
const emap = new Map();
for (let e = 0; e < E; e++) {
  adjE[fill[eu[e]]] = e; adjN[fill[eu[e]]++] = ev[e];
  adjE[fill[ev[e]]] = e; adjN[fill[ev[e]]++] = eu[e];
  emap.set(eu[e] * N + ev[e], e * 2); emap.set(ev[e] * N + eu[e], e * 2 + 1);
}
const degree = i => deg[i + 1] - deg[i];
const edgeDir = (u, v) => { const r = emap.get(u * N + v); return r === undefined ? -1 : r; };
// zone interchange nodes
const interchange = new Uint8Array(N);
for (let e = 0; e < E; e++) if (ekind[e] === 0 && zoneOf[eu[e]] !== zoneOf[ev[e]]) { interchange[eu[e]] = 1; interchange[ev[e]] = 1; }
// fog belt: Indo-Gangetic plain
const fogEdge = new Uint8Array(E);
for (let e = 0; e < E; e++) { const a = eu[e]; if (lat[a] > 24.6 && lat[a] < 32.5 && lon[a] > 73.5 && lon[a] < 88.5) fogEdge[e] = 1; }

// ------------------------------------------------------------------ routing (Dijkstra, binary heap)
const dist = new Float64Array(N), prevE = new Int32Array(N), stamp = new Int32Array(N); let stampNo = 0;
const heap = []; // [key,node] pairs flattened
function hpush(k, n) { let i = heap.length; heap.push(k, n); while (i > 0) { const p = ((i / 2 - 1) >> 1) * 2; if (heap[p] <= k) break; heap[i] = heap[p]; heap[i + 1] = heap[p + 1]; i = p; } heap[i] = k; heap[i + 1] = n; }
function hpop() {
  const k0 = heap[0], n0 = heap[1], k = heap[heap.length - 2], n = heap[heap.length - 1]; heap.length -= 2;
  const L = heap.length; if (L) { let i = 0; for (;;) { let c = i * 2 + 2; if (c >= L) break; if (c + 2 < L && heap[c + 2] < heap[c]) c += 2; if (heap[c] >= k) break; heap[i] = heap[c]; heap[i + 1] = heap[c + 1]; i = c; } heap[i] = k; heap[i + 1] = n; }
  hpopKey = k0; return n0;
}
let hpopKey = 0;
/** weight(e) -> cost or Infinity. Returns {nodes, eds (e*2+dir), cost} or null. If dst<0, fills dist for all (returns null). */
function route(src, dst, weight, maxCost) {
  stampNo++; heap.length = 0; dist[src] = 0; stamp[src] = stampNo; prevE[src] = -1; hpush(0, src);
  while (heap.length) {
    const x = hpop(), d = hpopKey;
    if (d > dist[x]) continue;
    if (x === dst) break;
    if (maxCost !== undefined && d > maxCost) break;
    for (let a = deg[x]; a < deg[x + 1]; a++) {
      const e = adjE[a], w = weight(e); if (!(w < Infinity)) continue;
      const y = adjN[a], nd = d + w;
      if (stamp[y] !== stampNo || nd < dist[y]) { dist[y] = nd; stamp[y] = stampNo; prevE[y] = e; hpush(nd, y); }
    }
  }
  if (dst < 0 || stamp[dst] !== stampNo) return null;
  const nodes = [dst], eds = []; let x = dst;
  while (x !== src) { const e = prevE[x], p = eu[e] === x ? ev[e] : eu[e]; eds.push(e * 2 + (eu[e] === p ? 0 : 1)); nodes.push(p); x = p; }
  nodes.reverse(); eds.reverse();
  return { nodes, eds, cost: dist[dst] };
}
const distTo = n => (stamp[n] === stampNo ? dist[n] : Infinity);
const wIR = e => (ekind[e] === 0 ? elen[e] : Infinity);
const wFrt = e => elen[e] * (ekind[e] === 1 || ekind[e] === 2 ? 0.55 : ekind[e] === 3 ? 1.5 : 1);

// ------------------------------------------------------------------ train definitions
const TINFO = {
  Raj: ['Rajdhani', 'prem', 130, 0, 20, 56, 0.95], Shtb: ['Shatabdi', 'prem', 130, 0, 16, 70, 0.9], Drnt: ['Duronto', 'prem', 130, 0, 18, 62, 0.95],
  JShtb: ['Jan Shatabdi', 'exp', 110, 1, 18, 90, 0.95], GR: ['Garib Rath', 'exp', 110, 1, 18, 78, 1.0], SF: ['Superfast', 'exp', 110, 1, 22, 68, 1.05],
  Mail: ['Mail', 'exp', 100, 2, 22, 70, 1.1], Exp: ['Express', 'exp', 100, 2, 20, 70, 1.05], SKr: ['Sampark Kranti', 'exp', 110, 1, 22, 68, 1.05],
  Pass: ['Passenger', 'pas', 90, 3, 12, 90, 1.0], MEMU: ['MEMU', 'pas', 100, 3, 12, 100, 1.1], DEMU: ['DEMU', 'pas', 90, 3, 8, 90, 1.0],
  Hyd: ['Suburban (Hyderabad MMTS)', 'sub', 80, 2, 9, 110, 1.15], Del: ['Suburban (Delhi)', 'sub', 80, 2, 12, 110, 1.15], Klkt: ['Suburban (Kolkata)', 'sub', 80, 2, 12, 110, 1.15],
  Toy: ['Narrow gauge / hill railway', 'pas', 30, 3, 5, 30, 0.9], '': ['Express', 'exp', 100, 2, 20, 70, 1.0],
  VB: ['Vande Bharat', 'prem', 130, 0, 16, 70, 1.0], Tej: ['Tejas', 'prem', 130, 0, 16, 70, 0.9], AB: ['Amrit Bharat', 'exp', 110, 1, 22, 80, 1.15],
  Hum: ['Humsafar', 'exp', 110, 1, 20, 72, 1.0], NaMo: ['Namo Bharat Rapid Rail', 'pas', 110, 2, 12, 100, 1.0], Spl: ['Special', 'exp', 110, 1, 20, 72, 1.1],
  Tour: ['Tourist train', 'exp', 100, 2, 16, 40, 0.8], Parcel: ['Parcel express (no passengers)', 'exp', 100, 2, 20, 0, 0],
  Mum: ['Suburban (Mumbai)', 'sub', 100, 2, 12, 110, 1.15], Chn: ['Suburban (Chennai)', 'sub', 90, 2, 12, 110, 1.15], Sub: ['Suburban', 'sub', 80, 2, 12, 110, 1.15]
};
function hashStr(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
const defs = [];
(function decode() {
  const bin = atob(D.tr.pack); let p = 0;
  const rv = () => { let n = 0, s = 0, b; do { b = bin.charCodeAt(p++); n |= (b & 127) << s; s += 7; } while (b & 128); return n; };
  for (let t = 0; t < D.tr.no.length; t++) {
    const n = rv(), stn = new Array(n), arr = new Array(n), dep = new Array(n); let last = 0;
    for (let j = 0; j < n; j++) { stn[j] = rv(); const a = last + rv(), d = a + rv(); arr[j] = a; dep[j] = d; last = d; }
    const key = D.types[D.tr.type[t]] || '', ti = TINFO[key] || TINFO[''];
    defs.push({ id: t, no: D.tr.no[t], name: D.tr.name[t], tlabel: ti[0], cat: ti[1], v: ti[2], prio: ti[3], coaches: ti[4], cap: ti[4] * ti[5], lf: ti[6], crush: ti[1] === 'prem' ? 1.0 : 2.3,
      freq: D.tr.freq[t], days: D.tr.days ? D.tr.days[t] : 0, zone: D.tr.zone[t], dist: D.tr.dist[t], kind: 0, lineW: 1, stn, arr, dep, ed: null, hash: hashStr(D.tr.no[t]), unit: 'people' });
  }
})();
/** Fill def.ed (edge*2+dir per leg), inserting intermediate nodes where two timing points are not adjacent. */
function expand(def) {
  if (def.ed) return true;
  const n = def.stn.length, st = def.stn; let direct = true; const ed = new Array(n - 1);
  for (let i = 0; i < n - 1; i++) { const r = edgeDir(st[i], st[i + 1]); if (r < 0) { direct = false; break; } ed[i] = r; }
  if (direct) { def.ed = ed; return true; }
  const S2 = [], A2 = [], D2 = [], E2 = [];
  for (let i = 0; i < n; i++) {
    S2.push(st[i]); A2.push(def.arr[i]); D2.push(def.dep[i]);
    if (i === n - 1) break;
    if (st[i] === st[i + 1]) { S2.pop(); A2.pop(); D2.pop(); def.arr[i + 1] = Math.min(def.arr[i], def.arr[i + 1]); continue; }
    const r = edgeDir(st[i], st[i + 1]);
    if (r >= 0) { E2.push(r); continue; }
    const p = route(st[i], st[i + 1], wIR); if (!p) return false;
    let L = 0; for (const x of p.eds) L += elen[x >> 1];
    const t0 = def.dep[i], T = def.arr[i + 1] - t0; let c = 0;
    for (let k = 0; k < p.eds.length; k++) {
      E2.push(p.eds[k]); c += elen[p.eds[k] >> 1];
      if (k < p.eds.length - 1) { const tt = t0 + T * c / L; S2.push(p.nodes[k + 1]); A2.push(tt); D2.push(tt); }
    }
  }
  if (S2.length < 2) return false;
  def.stn = S2; def.arr = A2; def.dep = D2; def.ed = E2; return true;
}
const liveDefs = defs.filter(expand);

// freight definitions from flow corridors (both directions)
const FK = { coal: ['Coal rake', 3800, 't coal'], container: ['Container train', 180, 'TEU'], ore: ['Iron-ore rake', 3900, 't ore'], steel: ['Steel & coal rake', 3400, 't'], grain: ['Foodgrain rake', 2600, 't grain'], mixed: ['Goods train', 3000, 't'] };
function makeDef(o) {
  // o: {nodes, eds, v, slack, halts:Map(nodeIndexInPath->min)}
  const n = o.nodes.length, arr = new Array(n), dep = new Array(n); let t = 0;
  for (let i = 0; i < n; i++) {
    arr[i] = t; const h = (o.halts && o.halts.get(i)) || 0; t += h; dep[i] = t;
    if (i < n - 1) { const e = o.eds[i] >> 1, onDfc = ekind[e] === 1 || ekind[e] === 2; const v = Math.min(onDfc ? (o.vDfc || o.v) : o.v, baseVm[e]); t += elen[e] / (v * (o.slack || 0.85)) * 60; }
  }
  return Object.assign({ stn: o.nodes, arr, dep, ed: o.eds, freq: 7, zone: 255, dist: 0, lineW: 1, hash: hashStr(o.no || 'x'), crush: 2.3, lf: 1 }, o.props);
}
const fdefs = [];
D.flows.forEach((f, fi) => {
  for (let dirn = 0; dirn < 2; dirn++) {
    const way = dirn ? f.way.slice().reverse() : f.way; let nodes = [way[0]], eds = [], ok = true;
    for (let i = 0; i < way.length - 1; i++) { const p = route(way[i], way[i + 1], wFrt); if (!p) { ok = false; break; } nodes = nodes.concat(p.nodes.slice(1)); eds = eds.concat(p.eds); }
    if (!ok) continue;
    const k = FK[f.kind] || FK.mixed; let dfcKm = 0, km = 0; for (const x of eds) { km += elen[x >> 1]; if (ekind[x >> 1] === 1 || ekind[x >> 1] === 2) dfcKm += elen[x >> 1]; }
    const loaded = dirn === 0;
    fdefs.push(makeDef({ nodes, eds, v: 70, vDfc: 95, slack: 0.8, no: 'F' + (fi + 1) + (dirn ? 'R' : ''), props: {
      id: 100000 + fdefs.length, no: 'F' + String(fi + 1).padStart(2, '0') + (dirn ? 'B' : 'A'), name: f.name + (loaded ? '' : ' (return/empties)'), tlabel: k[0], cat: 'frt', v: 75, prio: 4, kind: 1,
      coaches: 58, cap: loaded ? k[1] : Math.round(k[1] * 0.15), unit: k[2], flow: fi, perDay: f.n, km, dfcKm } }));
  }
});

// ------------------------------------------------------------------ simulation state
const HOLD_MAX = 20, TURN = 8, T0 = 6 * 60;
const eocc = new Int16Array(E * 2), elast = new Float64Array(E * 2), eeta = new Float64Array(E * 2), eq = new Array(E * 2);
const eblock = new Float64Array(E), etsrV = new Uint8Array(E), etsrUntil = new Float64Array(E), epress = new Float32Array(E), wcount = new Uint16Array(E);
const nocc = new Int16Array(N);
// precedence: a train blocked from entering a section registers its priority there, so a slower train ahead can be looped
const wantP = new Int8Array(E * 2), wantT = new Float64Array(E * 2).fill(-1e9);
function noteWant(ed, p, t) { if (t - wantT[ed] > 0.75) { wantT[ed] = t; wantP[ed] = p; } else if (p < wantP[ed]) wantP[ed] = p; }
function higherBehind(ed, p, t) { if (t - wantT[ed] <= 0.75 && wantP[ed] < p) return true; const q = eq[ed]; if (q) for (let k = 0; k < q.length; k++) if (q[k].def.prio < p) return true; return false; }
const RB = 18; // 10-minute buckets => 3 h rolling window
const sim = {
  t: T0, dt: 0.5, B: [[], [], [], [], []], events: [], day: 0, seq: 1,
  cfg: { demand: 1, freight: 1, clone: 0, disrupt: 1, fog: false },
  incidents: [], pending: [], log: [], custom: [],
  rb: { tot: new Float32Array(RB * (NZ + 1)), on: new Float32Array(RB * (NZ + 1)), del: new Float32Array(RB * (NZ + 1)), st: new Int32Array(RB).fill(-1) },
  cum: { arr: 0, on: 0, del: 0, overflow: 0, done: 0, spawned: 0, loops: 0 }, hist: [], nextSample: 0, nextHist: 0, rng: 12345
};
function rnd() { let t = (sim.rng += 0x6D2B79F5); t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }
const fogOn = t => { if (!sim.cfg.fog) return false; const m = ((t % 1440) + 1440) % 1440; return m >= 22 * 60 || m < 9 * 60; };
function vNow(e, t) { let v = evm[e]; if (etsrUntil[e] > t && etsrV[e] < v) v = etsrV[e]; if (fogEdge[e] && ekind[e] === 0 && v > 60 && fogOn(t)) v = 60; return v; }
const blocksOf = e => Math.max(1, Math.round(elen[e] / (esg[e] ? 2.5 : 8)));
const tpd = e => (etr[e] >= 4 ? 2 : etr[e] === 3 ? 1.5 : 1);
const dirCap = e => (etr[e] <= 1 ? blocksOf(e) : Math.max(1, Math.floor(blocksOf(e) * tpd(e))));
/** charted line capacity, trains per day both directions (rule-of-thumb figures) */
function charted(e) {
  const k = ekind[e]; if (k === 1 || k === 2) return etr[e] >= 2 ? 240 : 60; if (k === 3) return 80;
  if (etr[e] <= 1) return esg[e] ? 52 : 40;
  return (esg[e] ? 200 : 120) * (etr[e] >= 4 ? 2 : etr[e] === 3 ? 1.5 : 1);
}
const planned = e => epax[e] * (1 + sim.cfg.clone / 100) + efrt[e] * sim.cfg.freight + ecustom[e];
function canEnter(e, dir, t) {
  if (eblock[e] > t) return false;
  const a = e * 2 + dir;
  if (etr[e] <= 1) { if (eocc[a ^ 1] > 0) return false; if (eocc[a] >= blocksOf(e)) return false; }
  else if (eocc[a] >= Math.max(1, Math.floor(blocksOf(e) * tpd(e)))) return false;
  if (eocc[a] > 0 && t - elast[a] < (esg[e] ? 2.5 : 4.5) / tpd(e)) return false;
  return true;
}
function enterEdge(tr, ed, t) {
  const e = ed >> 1, def = tr.def, i = tr.i;
  eocc[ed]++; (eq[ed] || (eq[ed] = [])).push(tr); elast[ed] = t;
  tr.ed = ed; tr.state = 1; tr.t0 = t; tr.wait = 0; tr.yieldEd = -1; tr.yieldT = 0;
  // Timetables carry slack, most of it just before big stations. A train does not dawdle in a block to burn slack:
  // it runs at its normal pace, arrives early and waits at the platform. When late it uses the slack to recover.
  const s = def.arr[i + 1] - def.dep[i], vN = vNow(e, t), L = elen[e];
  const phys = L / Math.min(def.v, baseVm[e]) * 69, up = evm[e] > baseVm[e] ? Math.max(0.75, baseVm[e] / evm[e]) : 1;
  let lo = Math.max(0.2, Math.min(0.9 * s, phys) * up);
  if (vN < baseVm[e] - 0.5) lo = Math.max(lo, L / Math.min(def.v, vN) * 66);
  const hi = Math.max(2 * phys, phys + 3, lo), target = tr.day0 + def.arr[i + 1] - t;
  let t1 = t + (target < lo ? lo : target > hi ? hi : target);
  if (eocc[ed] > 1 && t1 < eeta[ed] + 0.4) t1 = eeta[ed] + 0.4;
  eeta[ed] = t1; tr.t1 = t1;
}
function leaveEdge(tr) { const q = eq[tr.ed]; eocc[tr.ed]--; if (q[0] === tr) q.shift(); else { const k = q.indexOf(tr); if (k >= 0) q.splice(k, 1); } }
function bucket(t) { const b = Math.floor(t / 10), k = ((b % RB) + RB) % RB, rb = sim.rb; if (rb.st[k] !== b) { rb.st[k] = b; for (let z = 0; z <= NZ; z++) { rb.tot[z * RB + k] = 0; rb.on[z * RB + k] = 0; rb.del[z * RB + k] = 0; } } return k; }
function record(tr, node, late) {
  if (tr.def.kind === 1) return;
  const k = bucket(sim.t), rb = sim.rb, z = zoneOf[node], on = late <= 15 ? 1 : 0;
  rb.tot[k]++; rb.on[k] += on; rb.del[k] += late; rb.tot[(z + 1) * RB + k]++; rb.on[(z + 1) * RB + k] += on; rb.del[(z + 1) * RB + k] += late;
  sim.cum.arr++; sim.cum.on += on; sim.cum.del += late;
}
function logEv(msg, kind, ref) { sim.log.unshift({ t: sim.t, msg, kind: kind || 'info', ref }); if (sim.log.length > 60) sim.log.length = 60; }
function admit(tr, j, t, forced) {
  const def = tr.def, m = def.stn[j], last = j === def.stn.length - 1;
  nocc[m] += def.lineW; tr.atLine = true; tr.node = m; tr.i = j; tr.state = 0; tr.held = 0;
  const late = Math.max(0, t - (tr.day0 + def.arr[j])); tr.delay = late;
  const sd = def.dep[j] - def.arr[j];
  if (last) { record(tr, m, late); tr.done = true; tr.ready = t + TURN; if (def.kind === 2) logEv(def.no + ' ' + def.name + ' reached ' + S.name[m] + (late > 1 ? ', ' + Math.round(late) + ' min late' : ', on time'), 'good', tr.id); return; }
  if (sd > 0) {
    record(tr, m, late);
    let minD = Math.max(Math.min(sd, 1), Math.min(sd, 2 + 0.3 * sd)) * (1 + 1.2 * Math.max(0, tr.lf - 1));
    const p = sim.cfg.disrupt === 0 ? 0 : sim.cfg.disrupt === 1 ? 0.03 : 0.09;
    if (p && def.kind !== 2 && rnd() < p) minD += 3 - 9 * Math.log(1 - rnd());
    tr.ready = Math.max(tr.day0 + def.dep[j], t + minD);
  } else { tr.ready = t; tr.wait = tr.wait || t; }
  if (forced) { sim.cum.overflow++; }
}
function tryArrive(tr, t) {
  const def = tr.def, q = eq[tr.ed];
  if (q[0] !== tr) { tr.state = 2; if (!tr.held) tr.held = t; return; }
  const j = tr.i + 1, m = def.stn[j], last = j === def.stn.length - 1;
  if (!last && def.dep[j] <= def.arr[j]) {
    const ne = def.ed[j];
    if (def.prio > 0 && nocc[m] + def.lineW <= ncap[m] && higherBehind(tr.ed, def.prio, t)) { const from = tr.ed; leaveEdge(tr); admit(tr, j, t, false); tr.wait = 0; tr.yieldEd = from; tr.yieldT = t; sim.cum.loops++; return; }
    if (canEnter(ne >> 1, ne & 1, t)) { leaveEdge(tr); tr.i = j; tr.held = 0; tr.delay = Math.max(0, t - (tr.day0 + def.arr[j])); tr.node = m; enterEdge(tr, ne, t); return; }
    // on double/multiple line a through train simply waits at the signal; only single line needs a loop to clear the block
    noteWant(ne, def.prio, t);
    if (etr[tr.ed >> 1] >= 2) { tr.state = 2; if (!tr.held) tr.held = t; return; }
  }
  const free = nocc[m] + def.lineW <= ncap[m];
  if (free || (tr.held && t - tr.held >= HOLD_MAX)) { const from = tr.ed; leaveEdge(tr); admit(tr, j, t, !free); tr.yieldEd = from; tr.yieldT = 0; }
  else { tr.state = 2; if (!tr.held) tr.held = t; }
}
function tryDepart(tr, t) {
  const def = tr.def;
  if (tr.done) { if (tr.atLine) nocc[tr.node] -= def.lineW; tr.dead = true; sim.cum.done++; return; }
  const ne = def.ed[tr.i];
  if (tr.yieldEd >= 0 && def.prio > 0) { if (!tr.yieldT) tr.yieldT = t; if (t - tr.yieldT < 25 && higherBehind(tr.yieldEd, def.prio, t)) return; tr.yieldEd = -1; }
  if (canEnter(ne >> 1, ne & 1, t)) { if (tr.atLine) { nocc[tr.node] -= def.lineW; tr.atLine = false; } enterEdge(tr, ne, t); }
  else { if (!tr.wait) tr.wait = t; noteWant(ne, def.prio, t); }
}
function runsOn(def, d) { const w = ((d % 7) + 7) % 7; if (def.days) return ((def.days >> w) & 1) === 1; if (def.freq >= 7) return true; return ((w * def.freq + def.hash) % 7) < def.freq; }
function loadOf(def) {
  if (def.kind === 1) return 1;
  const noise = 0.85 + ((def.hash >>> 8) % 100) / 100 * 0.3;
  return Math.min(def.crush, def.lf * noise * sim.cfg.demand);
}
function addInstance(def, day0, tag, futureOnly) {
  const n = def.stn.length;
  if (day0 + def.dep[0] >= sim.t) { sim.events.push({ t: day0 + def.dep[0], def, day0, j: 0, tag }); return; }
  if (futureOnly) return;
  if (day0 + def.arr[n - 1] <= sim.t) return;
  let j = 1; while (j < n && day0 + def.arr[j] <= sim.t) j++;
  if (j < n) sim.events.push({ t: day0 + def.arr[j], def, day0, j, tag });
}
function genDay(d, fo) {
  const base = d * 1440, c = sim.cfg;
  for (const def of liveDefs) {
    if (!runsOn(def, d)) continue;
    addInstance(def, base, undefined, fo);
    if (c.clone > 0 && def.hash % 100 < c.clone) addInstance(def, base + 25, 'x', fo);
  }
  for (const def of fdefs) {
    const want = def.perDay * c.freight; let n = Math.floor(want); if (((def.hash + d * 7919) % 1000) / 1000 < want - n) n++;
    for (let k = 0; k < n; k++) addInstance(def, base + ((k + ((def.hash >>> 4) % 100) / 100 + ((d * 37 + k * 11) % 10) / 40) / n) * 1440, undefined, fo);
  }
  for (const cu of sim.custom) {
    if (!cu.daily && d !== cu.day) continue;
    for (let k = 0; k < cu.count; k++) addInstance(cu.def, base + cu.dep + k * cu.headway, undefined, fo);
  }
  sim.events.sort((a, b) => b.t - a.t);
}
function spawn(ev) {
  const def = ev.def, lf = loadOf(def);
  const tr = { id: sim.seq++, def, day0: ev.day0, i: ev.j, node: def.stn[ev.j], state: 0, ed: -1, t0: 0, t1: 0, ready: ev.t, delay: 0, held: 0, wait: 0, yieldEd: -1, yieldT: 0, atLine: false, done: false, dead: false, lf, pax: Math.round(def.cap * lf), tag: ev.tag };
  sim.cum.spawned++;
  if (ev.j > 0 || def.dep[ev.j] > def.arr[ev.j]) {
    const j = ev.j, last = j === def.stn.length - 1;
    if (last || def.dep[j] > def.arr[j]) { nocc[tr.node] += def.lineW; tr.atLine = true; tr.ready = last ? ev.t + TURN : Math.max(ev.t, ev.day0 + def.dep[j]); tr.done = last; }
  }
  sim.B[def.prio].push(tr);
  if (def.kind === 2 && ev.j === 0) logEv(def.no + ' ' + def.name + ' ready to depart ' + S.name[tr.node], 'info', tr.id);
  return tr;
}
function applyIncident(inc) {
  for (const e of inc.edges) { if (inc.type === 'block') eblock[e] = Math.max(eblock[e], inc.until); else { etsrV[e] = inc.v; etsrUntil[e] = inc.until; } }
  sim.incidents.push(inc); logEv(inc.label, 'bad');
}
function addIncident(inc) { if (inc.start && inc.start > sim.t) { sim.pending.push(inc); sim.pending.sort((a, b) => a.start - b.start); } else applyIncident(inc); }
function clearIncident(inc) {
  for (const e of inc.edges) { if (inc.type === 'block') eblock[e] = 0; else etsrUntil[e] = 0; }
  sim.incidents = sim.incidents.filter(x => x !== inc);
  for (const o of sim.incidents) for (const e of o.edges) { if (o.type === 'block') eblock[e] = Math.max(eblock[e], o.until); else { etsrV[e] = o.v; etsrUntil[e] = o.until; } }
}
function sample() {
  wcount.fill(0);
  for (const b of sim.B) for (const tr of b) { if (tr.dead) continue; if (tr.state === 2) wcount[tr.ed >> 1]++; else if (tr.state === 0 && tr.wait && !tr.done && sim.t - tr.wait > 1) wcount[tr.def.ed[tr.i] >> 1]++; }
  for (let e = 0; e < E; e++) {
    const p = (etr[e] <= 1 ? (eocc[2 * e] + eocc[2 * e + 1]) / blocksOf(e) : Math.max(eocc[2 * e], eocc[2 * e + 1]) / dirCap(e)) * 0.8 + 0.5 * wcount[e];
    epress[e] += 0.25 * (p - epress[e]);
  }
}
function step() {
  const t = (sim.t += sim.dt);
  if (t >= (sim.day + 1) * 1440) { sim.day++; genDay(sim.day); }
  while (sim.pending.length && sim.pending[0].start <= t) applyIncident(sim.pending.shift());
  if (sim.incidents.length) { const exp = sim.incidents.filter(x => x.until <= t); if (exp.length) { sim.incidents = sim.incidents.filter(x => x.until > t); for (const x of exp) logEv('Cleared: ' + x.label, 'good'); } }
  const evs = sim.events; while (evs.length && evs[evs.length - 1].t <= t) spawn(evs.pop());
  let dead = 0;
  for (let p = 0; p < 5; p++) {
    const b = sim.B[p];
    for (let k = 0; k < b.length; k++) {
      const tr = b[k]; if (tr.dead) { dead++; continue; }
      if (tr.state === 1) { if (t >= tr.t1) tryArrive(tr, t); }
      else if (tr.state === 2) tryArrive(tr, t);
      else if (t >= tr.ready) tryDepart(tr, t);
      if (tr.dead) dead++;
    }
  }
  if (dead > 40) for (let p = 0; p < 5; p++) sim.B[p] = sim.B[p].filter(x => !x.dead);
  if (t >= sim.nextSample) { sim.nextSample = t + 5; sample(); }
  if (t >= sim.nextHist) { sim.nextHist = t + 10; const k = kpi(); sim.hist.push({ t, otp: k.otp, run: k.pax + k.frt, wait: k.waiting, delay: k.avgDelay }); if (sim.hist.length > 432) sim.hist.shift(); }
}
function rolling(z) {
  const rb = sim.rb, now = Math.floor(sim.t / 10); let tot = 0, on = 0, del = 0;
  for (let k = 0; k < RB; k++) { if (rb.st[k] < 0 || now - rb.st[k] >= RB) continue; tot += rb.tot[z * RB + k]; on += rb.on[z * RB + k]; del += rb.del[z * RB + k]; }
  return { tot, otp: tot ? on / tot : 1, delay: tot ? del / tot : 0 };
}
function kpi() {
  let pax = 0, frt = 0, waiting = 0, people = 0, late = 0, dsum = 0;
  for (const b of sim.B) for (const tr of b) {
    if (tr.dead) continue;
    if (tr.def.kind === 1) frt++; else { pax++; people += tr.pax; dsum += tr.delay; if (tr.delay > 15) late++; }
    if (tr.state === 2 || (tr.state === 0 && tr.wait && !tr.done && sim.t - tr.wait > 2)) waiting++;
  }
  const r = rolling(0);
  return { pax, frt, waiting, people, late, curDelay: pax ? dsum / pax : 0, otp: r.otp, avgDelay: r.delay, arrivals: r.tot, overflow: sim.cum.overflow };
}
function zoneStats() {
  const cnt = new Int32Array(NZ), dl = new Float32Array(NZ), wt = new Int32Array(NZ);
  for (const b of sim.B) for (const tr of b) { if (tr.dead) continue; const z = zoneOf[tr.node]; cnt[z]++; dl[z] += tr.delay; if (tr.state === 2 || (tr.state === 0 && tr.wait && !tr.done && sim.t - tr.wait > 2)) wt[z]++; }
  return D.zones.map((name, z) => { const r = rolling(z + 1); return { z, name, trains: cnt[z], waiting: wt[z], otp: r.otp, delay: r.delay, arrivals: r.tot, cur: cnt[z] ? dl[z] / cnt[z] : 0 }; });
}
function reset(opts) {
  opts = opts || {};
  eocc.fill(0); elast.fill(-1e9); eeta.fill(0); eq.fill(undefined); eblock.fill(0); etsrUntil.fill(0); epress.fill(0); nocc.fill(0);
  if (!opts.keepEdits) { etr.set(baseTr); esg.set(baseSg); evm.set(baseVm); ncap.set(baseCap); }
  if (!opts.keepCustom) { sim.custom = []; ecustom.fill(0); }
  sim.t = opts.t0 === undefined ? T0 : opts.t0; sim.day = Math.floor(sim.t / 1440); sim.B = [[], [], [], [], []]; sim.events = []; sim.seq = 1; sim.rng = 12345;
  sim.incidents = []; sim.pending = []; sim.log = []; sim.hist = []; sim.nextSample = 0; sim.nextHist = 0;
  sim.rb.st.fill(-1); sim.cum = { arr: 0, on: 0, del: 0, overflow: 0, done: 0, spawned: 0, loops: 0 }; wantT.fill(-1e9);
  for (let k = 4; k >= 1; k--) genDay(sim.day - k);
  genDay(sim.day);
}

// ------------------------------------------------------------------ editing helpers
/** edges of the run between junctions that contains e */
function chain(e) {
  const out = [e], k = ekind[e];
  for (const start of [eu[e], ev[e]]) {
    let node = start, prev = e, guard = 0;
    while (guard++ < 120) {
      if (degree(node) !== 2) break;
      let nx = -1; for (let a = deg[node]; a < deg[node + 1]; a++) if (adjE[a] !== prev) nx = adjE[a];
      if (nx < 0 || ekind[nx] !== k || out.includes(nx)) break;
      out.push(nx); prev = nx; node = eu[nx] === node ? ev[nx] : eu[nx];
    }
  }
  return out;
}
function chainEnds(list) { const c = new Map(); for (const e of list) for (const n of [eu[e], ev[e]]) c.set(n, (c.get(n) || 0) + 1); const ends = [...c].filter(x => x[1] === 1).map(x => x[0]); return ends.length === 2 ? ends : [eu[list[0]], ev[list[0]]]; }
function nodeEdges(n) { const o = []; for (let a = deg[n]; a < deg[n + 1]; a++) o.push(adjE[a]); return o; }
function sectionName(e) { return S.name[eu[e]] + ' – ' + S.name[ev[e]]; }

// ------------------------------------------------------------------ planner
const NOTES = {
  MMCT: 'WR terminal in the island city; every departure competes with the suburban fast lines to Borivali.', BDTS: 'WR long-distance terminal; clean run north to Vasai Road without touching Mumbai Central.',
  DDR: 'Through station, short platform occupation only.', BVI: 'Through platforms; good pick-up point but no stabling.', BSR: 'Junction of the WR main line and the Diva–Vasai link that reaches the DFC at Kharbao: the natural marshalling point.',
  LTT: 'CR terminal; reaches Kharbao via Diva without using WR.', CSMT: 'CR terminal, saturated; longest feeder.', DR: 'Through station on CR, short halt only.', TNA: 'CR through station.', KYN: 'CR junction; reverse-direction access to Diva–Vasai link.', PNVL: 'Closest big terminal to the JNPT/Kalamboli end of the DFC; spare capacity relative to the city terminals.', DIVA: 'Junction for the Vasai link; no terminal facilities.',
  NDLS: 'Saturated; platform slots are the scarcest resource in the NCR.', DLI: 'Old Delhi; saturated and awkward from the south.', NZM: 'Southern terminal on the Palwal line: shortest feeder from the DFC at Prithla.', ANVT: 'East-side satellite terminal built to relieve New Delhi; reached via Dadri/Ghaziabad or Tughlakabad.',
  DEE: 'West-side terminal; reached from Rewari via Gurgaon.', DEC: 'On the Rewari line; through platforms, good set-down point.', TKD: 'Freight yard and loco shed on the Palwal line; passenger halt only.', PWL: 'Outer NCR station two blocks from the Prithla junction of the DFC.',
  RE: 'Junction directly beside New Rewari; EMU/MEMU link into Delhi.', GGN: 'Gurugram; through station on the Rewari line.', GZB: 'Junction east of Delhi; busy but with through platforms.', FDB: 'Faridabad; through station on the Palwal line.', DER: 'Dadri: container depot, northern end of the WDFC.', SSB: 'Shakurbasti; coaching depot west of Delhi.'
};
function planRoute(o) {
  // o: {from,to,coaches,type:'spl'|'exp'|'frt',pref:'ir'|'wdfc'|'edfc'|'auto'}
  const frt = o.type === 'frt', vIR = frt ? 75 : (o.type === 'spl' ? 110 : 110), vD = frt ? 100 : 100;
  const allow = e => { const k = ekind[e]; if (k === 0) return true; if (o.pref === 'ir') return false; if (k === 3) { const c = S.dfc[eu[e]] || S.dfc[ev[e]]; return o.pref === 'auto' || (o.pref === 'wdfc' ? c === 1 : c === 2); } return o.pref === 'auto' || (o.pref === 'wdfc' ? k === 1 : k === 2); };
  const bias = o.pref === 'auto' ? (frt ? 0.6 : 0.8) : 0.4;
  const w = e => { if (!allow(e)) return Infinity; const k = ekind[e]; if (k === 0) return elen[e] / Math.min(vIR, baseVm[e]) * 60; if (k === 3) return elen[e] / 40 * 60 + 4; return elen[e] / Math.min(vD, baseVm[e]) * 60 * bias; };
  const p = route(o.from, o.to, w); if (!p) return { ok: false, msg: 'No route between these stations on the modelled network.' };
  const cls = e => (ekind[e] === 1 ? 'WDFC' : ekind[e] === 2 ? 'EDFC' : ekind[e] === 3 ? 'link' : 'IR');
  const segs = []; let km = 0;
  p.eds.forEach((x, i) => { const e = x >> 1, c = cls(e), L = elen[e]; km += L; let s = segs[segs.length - 1]; if (!s || s.cls !== c) { s = { cls: c, from: p.nodes[i], to: p.nodes[i + 1], km: 0, min: 0, i0: i, i1: i + 1, maxLoad: 0, single: 0 }; segs.push(s); } s.to = p.nodes[i + 1]; s.i1 = i + 1; s.km += L; s.min += L / (Math.min(c === 'IR' ? vIR : c === 'link' ? 40 : vD, baseVm[e]) * 0.88) * 60; s.maxLoad = Math.max(s.maxLoad, planned(e) / charted(e)); if (etr[e] <= 1) s.single += L; });
  const dfcSegs = segs.filter(s => s.cls === 'WDFC' || s.cls === 'EDFC'), dfcKm = dfcSegs.reduce((a, s) => a + s.km, 0);
  const halts = new Map(), haltNotes = [];
  if (dfcSegs.length) {
    for (const s of dfcSegs) {
      if (s.i0 > 0) { halts.set(s.i0, 20); haltNotes.push([s.i0, 'Enter ' + s.cls + ': couple portions, attach corridor loco, brake continuity test']); }
      if (s.i1 < p.nodes.length - 1) { halts.set(s.i1, 20); haltNotes.push([s.i1, 'Leave ' + s.cls + ': split portions, change to feeder locos']); }
      let since = 0;
      for (let i = s.i0; i < s.i1; i++) { since += elen[p.eds[i] >> 1]; const n = p.nodes[i + 1]; if (since > 330 && S.jn[n] && i + 1 < s.i1 - 2) { halts.set(i + 1, 10); haltNotes.push([i + 1, 'Crew change / rolling examination']); since = 0; } }
    }
  } else if (!frt) {
    let since = 0; for (let i = 0; i < p.eds.length - 1; i++) { since += elen[p.eds[i] >> 1]; const n = p.nodes[i + 1]; if (since > 220 && S.h[n] >= 120 * HK) { halts.set(i + 1, 5); haltNotes.push([i + 1, 'Commercial halt / crew change']); since = 0; } }
  }
  let min = segs.reduce((a, s) => a + s.min, 0); for (const h of halts.values()) min += h;
  const N_ = o.coaches | 0, unit = frt ? 11 : 23.54, locos = frt ? (N_ > 60 ? 2 : 1) : (N_ > 26 ? 2 : 1), lengthM = Math.round(N_ * unit + locos * 21);
  const checks = []; const add = (level, title, text) => checks.push({ level, title, text });
  const irKm = segs.filter(s => s.cls === 'IR').reduce((a, s) => a + s.km, 0), irSingle = segs.filter(s => s.cls === 'IR').reduce((a, s) => a + s.single, 0);
  if (!frt) {
    const parts = Math.ceil(N_ / 26);
    if (parts > 1) add('warn', 'Platform length', N_ + ' LHB coaches = ' + lengthM.toLocaleString() + ' m. A full-length platform takes 24–26 coaches (about 650 m), so load it as ' + parts + ' portions of ' + Math.ceil(N_ / parts) + ' on separate platforms or at separate satellite terminals, then couple them.');
    else add('ok', 'Platform length', N_ + ' coaches (' + lengthM + ' m) fits a full-length platform.');
    if (locos > 1) add('warn', 'Traction and hotel load', 'One WAP-7 feeds head-on-generation power to roughly 22–24 LHB coaches. Run it as two coupled ' + Math.ceil(N_ / 2) + '-coach rakes, each with its own loco (distributed power, as on long-haul freight), or add power cars.');
  }
  if (lengthM > 686 && irKm > 0) add(lengthM > 750 ? 'bad' : 'warn', 'Loop length on Indian Railways feeders', 'Standard loops are 686 m (750 m on upgraded routes). At ' + lengthM.toLocaleString() + ' m the coupled train cannot be sidelined anywhere on the ' + Math.round(irKm) + ' km of feeder, so either keep the portions separate until the DFC junction or give it an unbroken path.');
  if (irSingle > 1) add('warn', 'Single line on the feeder', Math.round(irSingle) + ' km of the feeder is single line. A train longer than the crossing loops blocks every opposing move.');
  for (const s of dfcSegs) {
    add(lengthM <= 1500 ? 'ok' : 'bad', s.cls + ' loops', 'DFC crossing and junction stations have 1,500 m loops; ' + lengthM.toLocaleString() + ' m ' + (lengthM <= 1500 ? 'fits, so it can be overtaken or held at any DFC station.' : 'does not fit.'));
    if (s.cls === 'WDFC') add('warn', 'Overhead line height', 'WDFC wire is strung high (about 7.5 m) for double-stack containers. The corridor loco needs a high-reach pantograph (WAG-12B or a modified WAG-9/WAP-7); ordinary coaching locos work only on the feeders.');
    if (!frt) add('warn', 'No passenger facilities', 'DFC stations have no platforms, water or coach-watering. Plan zero commercial halts on the ' + Math.round(s.km) + ' km corridor leg and carry pantry/water for ' + (s.min / 60).toFixed(1) + ' h. Passenger running on the DFC needs a special sanction; treat this as a what-if.');
    add(s.maxLoad < 0.8 ? 'ok' : 'warn', s.cls + ' path availability', 'Busiest corridor block is at ' + Math.round(s.maxLoad * 100) + '% of charted capacity with the current freight plan. At 100 km/h the special runs at freight speed, so it costs one freight path rather than several.');
  }
  for (const s of segs) if (s.cls === 'IR' && s.maxLoad > 1) add('warn', 'Congested feeder: ' + S.name[s.from] + ' – ' + S.name[s.to], 'Planned load peaks at ' + Math.round(s.maxLoad * 100) + '% of charted capacity. Time the run for the night trough or pick a terminal on a quieter approach.');
  if (!dfcSegs.length && o.pref !== 'ir') add('bad', 'Corridor not used', 'No useful DFC leg exists between these two stations with this preference; the route below stays on Indian Railways.');
  // satellite terminal suggestions
  const terminals = {};
  if (dfcSegs.length && !frt) {
    const first = dfcSegs[0], lastS = dfcSegs[dfcSegs.length - 1];
    const sugg = (end, anchorIdx) => {
      let a = anchorIdx; const step_ = end === 'origin' ? -1 : 1;
      while (a >= 0 && a < p.nodes.length && S.dfc[p.nodes[a]]) a += step_;
      if (a < 0 || a >= p.nodes.length) return [];
      const anchor = p.nodes[a], centre = end === 'origin' ? o.from : o.to;
      route(anchor, -1, wIR, 160);
      const out = [];
      for (let n = 0; n < D.meta.n_ir; n++) { const d = distTo(n); if (d > 150) continue; if (gc(n, centre) > 60) continue; if (!(S.h[n] >= 30 * HK || ncap[n] >= 6 || NOTES[S.code[n]])) continue; if (S.o[n] < 4 && !NOTES[S.code[n]]) continue; const load = S.h[n] / ncap[n]; out.push({ n, feeder: d, lines: ncap[n], halts: S.h[n], load, score: d + 1.4 * load + (S.o[n] < 10 ? 25 : 0) + (ncap[n] < 4 ? 30 : 0), note: NOTES[S.code[n]] || '', chosen: n === centre }); }
      out.sort((x, y) => x.score - y.score); return { anchor, list: out.slice(0, 6) };
    };
    terminals.origin = sugg('origin', first.i0); terminals.dest = sugg('dest', lastS.i1);
  }
  return { ok: true, o, nodes: p.nodes, eds: p.eds, segs, km, min, dfcKm, halts, haltNotes: haltNotes.sort((a, b) => a[0] - b[0]), lengthM, locos, checks, terminals };
}
/** turn a plan into a running train (returns the def) */
function addPlanned(plan, opt) {
  const o = plan.o, frt = o.type === 'frt', N_ = o.coaches | 0;
  const def = makeDef({ nodes: plan.nodes, eds: plan.eds, v: frt ? 75 : 110, vDfc: 100, slack: 0.88, halts: plan.halts, no: opt.no, props: {
    id: 200000 + sim.custom.length, no: opt.no, name: opt.name, tlabel: frt ? 'Custom freight' : (o.type === 'spl' ? 'Special passenger' : 'Custom express'), cat: 'spl', v: frt ? 75 : 110, prio: frt ? 4 : (opt.prio === undefined ? 1 : opt.prio), kind: 2,
    coaches: N_, cap: frt ? N_ * 65 : N_ * 72, unit: frt ? 't' : 'people', lf: 1, crush: 2.3, lineW: plan.lengthM > 750 ? 2 : 1, lengthM: plan.lengthM, plan } });
  const depMin = opt.dep, count = Math.max(1, opt.count | 0), headway = Math.max(5, opt.headway || 30);
  const day = Math.floor(sim.t / 1440) + ((depMin < (sim.t % 1440)) ? 1 : 0);
  const cu = { def, dep: depMin, count, headway, daily: !!opt.daily, day };
  sim.custom.push(cu);
  for (const x of plan.eds) ecustom[x >> 1] += count;
  if (day === sim.day) { for (let k = 0; k < count; k++) addInstance(def, day * 1440 + depMin + k * headway); sim.events.sort((a, b) => b.t - a.t); }
  logEv('Timetabled ' + def.no + ' ' + def.name + ' (' + count + '×)', 'info');
  return def;
}
function removeCustom(def) {
  const cu = sim.custom.find(c => c.def === def); if (!cu) return;
  sim.custom = sim.custom.filter(c => c !== cu); for (const x of def.ed) ecustom[x >> 1] = Math.max(0, ecustom[x >> 1] - cu.count);
  sim.events = sim.events.filter(ev => ev.def !== def);
  for (const b of sim.B) for (const tr of b) if (tr.def === def && !tr.dead) { if (tr.state !== 0) leaveEdge(tr); if (tr.atLine) nocc[tr.node] -= def.lineW; tr.dead = true; }
}
/** re-issue today's remaining departures after a lever changes */
function replan() { sim.events = sim.events.filter(ev => ev.j > 0); genDay(sim.day, true); }
function refreshLoads() { for (const b of sim.B) for (const tr of b) { tr.lf = loadOf(tr.def); tr.pax = Math.round(tr.def.cap * tr.lf); } }
function findTrain(id) { for (const b of sim.B) for (const tr of b) if (tr.id === id && !tr.dead) return tr; return null; }
function trainsAt(n) { const o = []; for (const b of sim.B) for (const tr of b) if (!tr.dead && tr.state === 0 && tr.node === n) o.push(tr); return o; }
function trainsOn(e) { const o = []; for (const d of [0, 1]) for (const tr of (eq[e * 2 + d] || [])) o.push(tr); return o; }

root.IRC = { D, S, N, E, NZ, HK, lon, lat, X, Y, mercY, eu, ev, ekind, elen, etr, esg, evm, ncap, baseTr, baseSg, baseVm, baseCap, epax, efrt, ecustom, zoneOf, interchange, fogEdge, deg, adjE, adjN, degree, edgeDir, gc,
  route, distTo, wIR, defs: liveDefs, fdefs, sim, eocc, eblock, etsrV, etsrUntil, epress, nocc, vNow, blocksOf, dirCap, charted, planned, canEnter, step, reset, kpi, zoneStats, rolling, addIncident, clearIncident, logEv,
  chain, chainEnds, nodeEdges, sectionName, planRoute, addPlanned, removeCustom, replan, refreshLoads, findTrain, trainsAt, trainsOn, fogOn, T0, NOTES };
})(typeof window !== 'undefined' ? window : globalThis);
