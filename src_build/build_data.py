#!/usr/bin/env python3
"""Build the IndiaRailCOO data pack from a timetable folder + datameet maps (SoI boundary).
The timetable folder is either a datameet/railways clone (c.2016) or the output of prepare_current.py
(current NTES timetable; its trains.json carries a 'days' running-days mask, Monday = bit 0).
Usage: python3 -I build_data.py <railways_dir> <maps_dir> <out_js>
"""
import json, math, heapq, sys, base64, re, collections, os, datetime

RW, MP, OUT = sys.argv[1], sys.argv[2], sys.argv[3]

def hav(a, b):
    lo1, la1, lo2, la2 = map(math.radians, (a[0], a[1], b[0], b[1]))
    h = math.sin((la2-la1)/2)**2 + math.cos(la1)*math.cos(la2)*math.sin((lo2-lo1)/2)**2
    return 2*6371.0*math.asin(math.sqrt(h))

def tmin(s):
    if not s or s == 'None': return None
    h, m, _ = s.split(':'); return int(h)*60+int(m)

# ---------------------------------------------------------------- stations
raw_st = json.load(open(RW+'/stations.json'))['features']
ST = {}
for f in raw_st:
    p = f['properties']; g = f['geometry']
    if not g: continue
    lo, la = g['coordinates']
    if not (68 < lo < 97.6 and 6.5 < la < 37.2): continue
    z = p.get('zone')
    if z in (None, '?', ''): z = None
    ST[p['code']] = dict(code=p['code'], name=p['name'], lon=lo, lat=la, zone=z, state=p.get('state'))
print('stations with coords', len(ST))

# ---------------------------------------------------------------- schedules
sch = json.load(open(RW+'/schedules.json'))
by = collections.defaultdict(list)
for s in sch: by[s['train_number']].append(s)
trains_raw = {t['properties']['number']: t['properties'] for t in json.load(open(RW+'/trains.json'))['features']}

def build_stops(rows):
    """Times of day only; the dataset's day field is unreliable. Backward jumps of a few minutes are data glitches, not midnight."""
    rows = sorted(rows, key=lambda r: r['id'])
    out = []; last = None
    for r in rows:
        a, d = tmin(r['arrival']), tmin(r['departure'])
        if a is None: a = d
        if d is None: d = a
        if a is None: continue
        if last is None: A = d; dw = 0
        else:
            delta = (a - last) % 1440
            if delta > 1080: delta = 0
            A = last + delta
            dw = (d - a) % 1440
            if dw > 600: dw = 0
        D = A + dw
        out.append([r['station_code'], A, D, r.get('km')]); last = D
    return out

TR = {}
for no, rows in by.items():
    if no not in trains_raw: continue
    st = build_stops(rows)
    if len(st) >= 2: TR[no] = st
print('trains with schedules', len(TR))

# ---- detect badly geocoded stations via implied speeds (schedules list every passing station)
for it in range(40):
    sd = collections.Counter(); stt = collections.Counter()
    for no, st in TR.items():
        v = [s for s in st if s[0] in ST]
        for a, b in zip(v, v[1:]):
            dt = b[1]-a[2]
            if dt < 0: continue
            d = hav((ST[a[0]]['lon'], ST[a[0]]['lat']), (ST[b[0]]['lon'], ST[b[0]]['lat']))
            for c in (a[0], b[0]): sd[c] += d; stt[c] += dt + 0.5
    worst = sorted(((sd[c]/stt[c]*60, c) for c in sd if sd[c] > 30), reverse=True)[:6]
    worst = [(round(v), c) for v, c in worst if v > 150]
    if not worst: break
    # remove only the single worst each round, neighbours recover
    print('  bad geocode', worst[0], ST[worst[0][1]]['name'])
    ST.pop(worst[0][1], None)

# keep only stations that appear in some train
used = set()
for no, st in TR.items():
    TR[no] = [s for s in st if s[0] in ST]
TR = {no: st for no, st in TR.items() if len(st) >= 2}
for st in TR.values():
    for s in st: used.add(s[0])
codes = sorted(used)
IDX = {c: i for i, c in enumerate(codes)}
N0 = len(codes)
P = [(ST[c]['lon'], ST[c]['lat']) for c in codes]
print('stations used', N0, 'trains', len(TR))

# ---------------------------------------------------------------- network edges
cand = {}
RKM = {}  # shortest real rail km seen for a hop (current timetable only)
for no, st in TR.items():
    for a, b in zip(st, st[1:]):
        u, v = IDX[a[0]], IDX[b[0]]
        if u == v: continue
        k = (u, v) if u < v else (v, u)
        cand[k] = cand.get(k, 0) + 1
        if a[3] is not None and b[3] is not None and b[3] - a[3] > 0:
            RKM[k] = min(RKM.get(k, 1e9), b[3] - a[3])
adj = collections.defaultdict(dict)
for (u, v) in cand:
    d = max(0.05, hav(P[u], P[v])); adj[u][v] = d; adj[v][u] = d
def sp_len(u, v, cutoff):
    dist = {u: 0.0}; pq = [(0.0, u)]
    while pq:
        d, x = heapq.heappop(pq)
        if x == v: return d
        if d > dist.get(x, 1e18): continue
        for y, w in adj[x].items():
            nd = d + w
            if nd <= cutoff and nd < dist.get(y, 1e18):
                dist[y] = nd; heapq.heappush(pq, (nd, y))
    return None
removed = 0
for k in sorted(cand, key=lambda k: -adj[k[0]][k[1]]):
    u, v = k; d = adj[u][v]
    if d < 1.5: continue
    del adj[u][v]; del adj[v][u]
    lim = max(1.12*d, d+0.8) if cand[k] > 3 else max(1.3*d, d+1.5)
    # an express hop between halts: the timetable's rail km says how far the train really goes;
    # a path through other stations about that long is the real line, so the straight hop is a shortcut
    R = RKM.get(k)
    if R and R > 1.1*d: lim = max(lim, min(1.08*R, 2.0*d))
    if sp_len(u, v, lim) is None:
        adj[u][v] = d; adj[v][u] = d
    else: removed += 1
kept = [k for k in cand if k[1] in adj[k[0]]]
print('candidate hops', len(cand), 'kept', len(kept), 'removed shortcuts', removed)
longe = sorted(((adj[u][v], codes[u], codes[v], cand[(u, v)]) for u, v in kept), reverse=True)[:25]
print('longest edges', [(round(d), a, b, n) for d, a, b, n in longe])

# ---------------------------------------------------------------- route all trains, count loads
def path(u, v):
    """A* shortest path, returns node list"""
    if u == v: return [u]
    goal = P[v]
    dist = {u: 0.0}; prev = {}; pq = [(hav(P[u], goal), u)]
    while pq:
        f, x = heapq.heappop(pq)
        if x == v: break
        dx = dist[x]
        if f - hav(P[x], goal) > dx + 1e-9: continue
        for y, w in adj[x].items():
            nd = dx + w
            if nd < dist.get(y, 1e18):
                dist[y] = nd; prev[y] = x; heapq.heappush(pq, (nd + hav(P[y], goal), y))
    if v not in prev: return None
    out = [v]
    while out[-1] != u: out.append(prev[out[-1]])
    return out[::-1]
pcache = {}
def cpath(u, v):
    k = (u, v)
    if k not in pcache:
        r = pcache.get((v, u))
        pcache[k] = r[::-1] if r else path(u, v)
    return pcache[k]

def freq_of(name, typ, days=None):
    if days: return bin(days).count('1')
    n = name.lower()
    if 'tri-weekly' in n or 'tri weekly' in n: return 3
    if 'bi-weekly' in n or 'biweekly' in n or 'bi weekly' in n: return 2
    if 'weekly' in n: return 1
    if 'special' in n or 'spl' in n: return 2
    return 7

import numpy as np
KIDX = {k: i for i, k in enumerate(kept)}
OCC = np.zeros((len(kept), 2, 1440), dtype=np.uint8)
NOCC = np.zeros((N0, 1440), dtype=np.uint8)
def add_bins(arr, t0, t1):
    a = int(math.floor(t0)); b = int(math.ceil(t1))
    if b <= a or b - a >= 1440: return
    a %= 1440; b = a + (b - int(math.floor(t0)))
    if b <= 1440: arr[a:b] += 1
    else: arr[a:] += 1; arr[:b-1440] += 1
EK = {}
SUBURBAN = ('Hyd', 'Del', 'Klkt', 'Mum', 'Chn', 'Sub')
pax = collections.Counter(); vmx = collections.defaultdict(float); prem = set()
halts = collections.Counter(); ot = collections.Counter(); hall = collections.Counter(); oall = collections.Counter()
ratios = []
unroutable = 0
for no, st in TR.items():
    pr = trains_raw[no]; fq = freq_of(pr['name'], pr['type'], pr.get('days'))/7.0
    sub = pr['type'] in SUBURBAN  # suburban trains fill platforms and tracks but do not make a station 'important'
    ids = [IDX[s[0]] for s in st]
    tot = 0.0
    for i, (a, b) in enumerate(zip(st, st[1:])):
        pth = cpath(ids[i], ids[i+1])
        if pth is None: unroutable += 1; continue
        L = sum(adj[x][y] for x, y in zip(pth, pth[1:])); tot += L
        dt = b[1]-a[2]
        v = L/dt*60 if dt > 0 else 0
        c = 0.0
        for x, y in zip(pth, pth[1:]):
            k = (x, y) if x < y else (y, x)
            pax[k] += fq
            if v > vmx[k] and v < 170: vmx[k] = v
            if pr['type'] in ('Raj', 'Shtb', 'Drnt', 'VB', 'Tej'): prem.add(k)
            w = adj[x][y]
            if L > 0 and dt > 0: add_bins(OCC[KIDX[k], 0 if x < y else 1], a[2] + dt*c/L, a[2] + dt*(c+w)/L)
            c += w
    for j, i in enumerate(ids):
        lastj = j == len(ids)-1
        if j == 0 or lastj or st[j][2] > st[j][1]:
            hall[i] += fq
            if not sub: halts[i] += fq
        if lastj: add_bins(NOCC[i], st[j][1], st[j][1] + 8)
        elif j > 0 and st[j][2] > st[j][1]: add_bins(NOCC[i], st[j][1], st[j][2])
    oall[ids[0]] += fq; oall[ids[-1]] += fq
    if not sub: ot[ids[0]] += fq; ot[ids[-1]] += fq
    if pr.get('distance') and tot > 50: ratios.append(pr['distance']/tot)
ratios.sort()
CIRC = ratios[len(ratios)//2]
print('unroutable legs', unroutable, 'circuity median', round(CIRC, 3), 'p10/p90', round(ratios[len(ratios)//10], 3), round(ratios[len(ratios)*9//10], 3))
CIRC = max(1.05, min(1.3, CIRC))

# ---------------------------------------------------------------- zones propagate
zone_of = [ST[c]['zone'] for c in codes]
pq = [(0.0, i, zone_of[i]) for i in range(N0) if zone_of[i]]
heapq.heapify(pq); best = {i: 0.0 for _, i, _ in pq}
while pq:
    d, x, z = heapq.heappop(pq)
    if d > best.get(x, 1e18): continue
    if zone_of[x] is None: zone_of[x] = z
    elif zone_of[x] != z and d > 0: continue
    for y, w in adj[x].items():
        if ST[codes[y]]['zone']: continue
        nd = d + w
        if nd < best.get(y, 1e18): best[y] = nd; heapq.heappush(pq, (nd, y, z))
zone_of = [z or 'NR' for z in zone_of]
print('zones', collections.Counter(zone_of).most_common())

# ---------------------------------------------------------------- DFC
NODES = [dict(code=c, name=ST[c]['name'], lon=P[i][0], lat=P[i][1], zone=zone_of[i], state=ST[c]['state'] or '') for i, c in enumerate(codes)]
def anchor(code, off):
    i = IDX[code]; return (P[i][0]+off[0], P[i][1]+off[1])
# (name, anchor IR code or (lon,lat), offset, IR link code or None)
W = (-0.035, 0.0)
WDFC = [
 ('New Dadri', 'DER', (0.03, -0.02), 'DER'),
 ('New Prithla', (77.285, 28.215), None, 'AST'),
 ('New Tauru', (76.95, 28.20), None, None),
 ('New Dharuhera', (76.79, 28.20), None, None),
 ('New Rewari', 'RE', (0.0, -0.035), 'RE'),
 ('New Ateli', 'AEL', (0.0, -0.03), 'AEL'),
 ('New Dabla', 'DBLA', (0.0, -0.03), None),
 ('New Shrimadhopur', 'SMPR', (0.03, 0.0), 'SMPR'),
 ('New Phulera', 'FL', (0.03, -0.01), 'FL'),
 ('New Kishangarh', 'KSG', (0.0, -0.035), 'KSG'),
 ('New Saradhna', (74.53, 26.34), None, None),
 ('New Bangurgram', (74.33, 26.11), None, None),
 ('New Haripur', 'HP', (-0.02, -0.03), None),
 ('New Marwar', 'MJ', (-0.03, -0.01), 'MJ'),
 ('New Keshavganj', 'KVJ', W, 'KVJ'),
 ('New Swarupganj', 'SRPJ', W, None),
 ('New Palanpur', 'PNU', W, 'PNU'),
 ('New Mahesana', 'MSH', W, 'MSH'),
 ('New Sanand', 'SAU', (0.02, -0.03), 'SAU'),
 ('New Makarpura', 'MPR', (-0.03, -0.02), 'MPR'),
 ('New Bharuch', 'BH', (0.035, 0.0), 'BH'),
 ('New Gothangam', 'GTX', (0.035, 0.0), 'GTX'),
 ('New Udhna', 'UDN', (0.04, -0.01), 'UDN'),
 ('New Sanjan', 'SJN', (0.035, 0.0), 'SJN'),
 ('New Gholvad', 'GVD', (0.035, 0.0), None),
 ('New Palghar', 'PLG', (0.035, 0.0), None),
 ('New Saphale', 'SAH', (0.035, 0.0), None),
 ('New Kharbao', 'KHBV', (0.0, 0.03), 'KHBV'),
 ('New Kalamboli', 'KLMG', (-0.03, 0.01), 'KLMG'),
 ('JNPT (Nhava Sheva)', (72.95, 18.95), None, None),
]
EDFC = [
 ('Sahnewal DFC', 'SNL', (0.02, -0.03), 'SNL'),
 ('New Sirhind', 'SIR', (0.0, -0.035), None),
 ('New Shambhu', 'RPJ', (0.0, -0.035), 'RPJ'),
 ('New Ambala', 'UMB', (0.0, -0.035), None),
 ('New Kalanaur', 'YJUD', (0.0, -0.035), 'YJUD'),
 ('New Pilkhani', 'PKY', (0.0, -0.035), 'PKY'),
 ('New Deoband', 'DBD', (0.035, 0.0), None),
 ('New Meerut', 'MTC', (0.04, 0.0), 'MTC'),
 ('New Hapur', 'HPU', (0.035, 0.0), None),
 ('New Bulandshahr', 'BSC', (0.035, 0.0), None),
 ('New Khurja', 'KRJ', (0.035, -0.01), 'KRJ'),
 ('New Daudkhan', (78.17, 27.80), None, None),
 ('New Hathras', 'HRS', (0.035, 0.0), None),
 ('New Tundla', 'TDL', (0.035, 0.0), 'TDL'),
 ('New Ekdil', 'ETW', (0.03, -0.03), None),
 ('New Achalda', 'PHD', (0.0, -0.035), None),
 ('New Bhaupur', 'BPU', (0.0, -0.035), 'BPU'),
 ('New Kanpur', (80.34, 26.405), None, 'CNB'),
 ('New Bhimsen', 'BZM', (0.01, -0.035), 'BZM'),
 ('New Malwan', 'FTP', (0.0, -0.035), None),
 ('New Karchana', 'KCN', (0.0, -0.035), 'KCN'),
 ('New Mirzapur', 'MZP', (0.0, -0.035), None),
 ('New Ahraura Road', 'NPBR', (0.0, -0.035), 'NPBR'),
 ('New DDU (Ganjkhwaja)', 'DDU', (0.04, -0.04), 'DDU'),
 ('New Sasaram', 'SSM', (0.0, -0.035), None),
 ('New Sonnagar', 'SEB', (0.0, -0.035), 'SEB'),
]
edges = []  # [u,v,tracks,sig,vmax,lenkm,kind,pax,frt]
dfc_idx = {}
def add_dfc(lst, zone, kind, single_until=None):
    prev = None; ids = []
    for name, anc, off, link in lst:
        if isinstance(anc, str):
            if anc not in IDX: print('!! missing anchor', anc, name); continue
            lo, la = anchor(anc, off)
        else: lo, la = anc
        i = len(NODES)
        NODES.append(dict(code=('W' if kind == 1 else 'E')+str(len(ids)+1).zfill(2), name=name, lon=lo, lat=la, zone=zone, state='', dfc=kind, jn=1 if link else 0))
        dfc_idx[name] = i; ids.append(i)
        if prev is not None:
            pl, pa = NODES[prev]['lon'], NODES[prev]['lat']
            d = hav((pl, pa), (lo, la))*1.06
            tr = 2
            if single_until and len(ids)-1 <= single_until: tr = 1
            nseg = max(1, math.ceil(d / (18 if tr == 1 else 38)))
            a = prev
            for q in range(1, nseg):
                f = q / nseg; ci = len(NODES)
                NODES.append(dict(code=('W' if kind == 1 else 'E')+'X'+str(ci), name=zone+' crossing station ('+NODES[prev]['name'].replace('New ', '')+' – '+name.replace('New ', '')+' '+str(q)+')', lon=pl+(lo-pl)*f, lat=pa+(la-pa)*f, zone=zone, state='', dfc=kind, jn=0, xing=1))
                edges.append([a, ci, tr, 1, 100, d/nseg, kind, 0, 0]); a = ci
            edges.append([a, i, tr, 1, 100, d/nseg, kind, 0, 0])
        if link and link in IDX:
            j = IDX[link]
            d = max(2.0, hav(P[j], (lo, la))*1.3)
            edges.append([j, i, 1, 0, 50, d, 3, 0, 0])
        prev = i
    return ids
w_ids = add_dfc(WDFC, 'WDFC', 1)
e_ids = add_dfc(EDFC, 'EDFC', 2, single_until=10)  # Sahnewal-Khurja single line
# Khurja - Dadri branch (EDFC), JNPT - Panvel IR link
a, b = dfc_idx['New Khurja'], dfc_idx['New Dadri']
edges.append([a, b, 2, 1, 100, hav((NODES[a]['lon'], NODES[a]['lat']), (NODES[b]['lon'], NODES[b]['lat']))*1.08, 2, 0, 0])
print('DFC nodes', len(w_ids), len(e_ids), 'WDFC km', round(sum(e[5] for e in edges if e[6] == 1)), 'EDFC km', round(sum(e[5] for e in edges if e[6] == 2)))

# ---------------------------------------------------------------- IR edges with inference
ir_edges = []
for (u, v) in kept:
    k = (u, v)
    d = adj[u][v]*CIRC
    ir_edges.append([u, v, 1, 0, 100, max(0.3, d), 0, pax[k], 0])
N = len(NODES)
ALL = ir_edges + edges
# full adjacency incl. DFC for freight routing
fadj = collections.defaultdict(list)
for ei, e in enumerate(ALL):
    fadj[e[0]].append((e[1], ei)); fadj[e[1]].append((e[0], ei))
def fpath(u, v, mode):
    """mode: 'frt' prefers DFC. returns edge idx list"""
    dist = {u: 0.0}; prev = {}; pq = [(0.0, u)]
    while pq:
        d, x = heapq.heappop(pq)
        if x == v: break
        if d > dist.get(x, 1e18): continue
        for y, ei in fadj[x]:
            e = ALL[ei]
            w = e[5] * (0.55 if e[6] in (1, 2) else 1.0)
            nd = d + w
            if nd < dist.get(y, 1e18): dist[y] = nd; prev[y] = (x, ei); heapq.heappush(pq, (nd, y))
    if v not in prev: return None
    out = []; x = v
    while x != u:
        x, ei = prev[x]; out.append(ei)
    return out[::-1]
def nid(c):
    if c in IDX: return IDX[c]
    if c in dfc_idx: return dfc_idx[c]
    raise KeyError(c)
FLOWS = [
 ('Containers JNPT - Dadri ICD (double-stack)', 'container', 26, ['JNPT (Nhava Sheva)', 'New Dadri']),
 ('Containers Mundra/Kandla - NCR', 'container', 18, ['GIMB', 'PNU', 'New Palanpur', 'New Rewari', 'New Dadri']),
 ('Pipavav/Saurashtra - NCR', 'container', 8, ['VG', 'MSH', 'New Mahesana', 'New Rewari']),
 ('Coal: Jharia/ECL fields - north India power', 'coal', 30, ['DHN', 'GAYA', 'SEB', 'New Sonnagar', 'New Khurja', 'New Dadri']),
 ('Coal & grain: Sonnagar - Punjab', 'coal', 12, ['SEB', 'New Sonnagar', 'New Khurja', 'Sahnewal DFC', 'LDH']),
 ('Coal: Talcher - east coast south', 'coal', 14, ['TLHR', 'KUR', 'VSKP', 'BZA']),
 ('Coal: Talcher - Paradip port', 'coal', 10, ['TLHR', 'PRDP']),
 ('Coal: Korba - western India', 'coal', 18, ['KRBA', 'BSP', 'NGP', 'BSL']),
 ('Coal: Korba/Bilaspur - Katni - Kota', 'coal', 14, ['BSP', 'KTE', 'BINA', 'KOTA']),
 ('Iron ore: Bailadila - Visakhapatnam', 'ore', 10, ['KRDL', 'VSKP']),
 ('Steel belt: Dhanbad - Tatanagar - Rourkela - Bilaspur', 'steel', 16, ['ASN', 'TATA', 'ROU', 'BSP']),
 ('Ore & steel: Tatanagar - Haldia', 'ore', 8, ['TATA', 'KGP', 'HLZ']),
 ('East coast: Howrah - Visakhapatnam - Chennai', 'mixed', 12, ['KGP', 'BBS', 'VSKP', 'BZA', 'MAS']),
 ('Foodgrain: Punjab - south India', 'grain', 8, ['UMB', 'NZM', 'VGLJ', 'BPL', 'NGP', 'BZA']),
 ('Foodgrain: north - Bihar - Northeast', 'grain', 8, ['DDU', 'PNBE', 'NJP', 'GHY']),
 ('Cement & coal: Ramagundam - Vijayawada - Chennai', 'mixed', 12, ['RDM', 'KZJ', 'BZA', 'MAS']),
 ('Mumbai - Pune - Guntakal - Chennai', 'mixed', 8, ['KYN', 'PUNE', 'SUR', 'WADI', 'GTL', 'MAS']),
 ('Iron ore: Hospet - Vasco', 'ore', 6, ['HPT', 'UBL', 'VSG']),
 ('Bellary - Guntakal - Chennai', 'ore', 6, ['BAY', 'GTL', 'MAS']),
 ('Delhi - Kota - Vadodara (legacy main line)', 'mixed', 6, ['TKD', 'MTJ', 'KOTA', 'RTM', 'BRC']),
 ('Jabalpur - Itarsi - Bhusaval - Mumbai', 'mixed', 10, ['KTE', 'JBP', 'ET', 'BSL', 'KYN']),
 ('Nagpur - Itarsi - Bhopal - Jhansi - Agra', 'mixed', 10, ['NGP', 'ET', 'BPL', 'VGLJ', 'AGC']),
 ('Kerala - Erode - Chennai', 'mixed', 6, ['SRR', 'ED', 'JTJ', 'MAS']),
 ('Chennai - Bengaluru', 'container', 6, ['MAS', 'JTJ', 'SBC']),
 ('Kanpur - Lucknow - Gorakhpur', 'mixed', 6, ['CNB', 'LKO', 'GKP']),
]
flows_out = []
for name, kind, n, way in FLOWS:
    try: ids = [nid(c) for c in way]
    except KeyError as ex: print('!! flow missing', name, ex); continue
    ok = True; total = 0
    for a, b in zip(ids, ids[1:]):
        p = fpath(a, b, 'frt')
        if p is None: ok = False; print('!! flow unroutable', name, way); break
        for ei in p: ALL[ei][8] += 2*n; total += ALL[ei][5]
    if ok: flows_out.append(dict(name=name, kind=kind, n=n, way=ids, km=round(total)))
print('flows', len(flows_out), [(f['name'][:22], f['km']) for f in flows_out])

irs = [e for e in ALL if e[6] == 0]
totkm = sum(e[5] for e in irs)
def thr(share, key):
    acc = 0.0
    for e in sorted(irs, key=key, reverse=True):
        acc += e[5]
        if acc >= share*totkm: return key(e)
CONF = {}; FOLLOW = {}
for k, i in KIDX.items():
    CONF[k] = int(np.count_nonzero((OCC[i, 0] > 0) & (OCC[i, 1] > 0)))
    nb = max(1, round(adj[k[0]][k[1]]*CIRC/8))
    FOLLOW[k] = int(np.count_nonzero(np.maximum(OCC[i, 0], OCC[i, 1]) > nb))
for th in (2, 4, 8, 15, 30):
    print('  conflict-min >=', th, 'km share', round(sum(e[5] for e in irs if CONF[(e[0], e[1])] >= th)/totkm, 3), '| follow share', round(sum(e[5] for e in irs if FOLLOW[(e[0], e[1])] >= th)/totkm, 3))
NMAX = NOCC.max(axis=1)
T2 = thr(0.42, lambda e: e[7]+e[8]); T3 = thr(0.035, lambda e: e[7]+e[8]); T4 = thr(0.012, lambda e: e[7]); TA = thr(0.07, lambda e: e[7]+e[8])
print('thresholds trains/day: double', T2, 'triple', T3, 'quad(pax)', T4, 'auto', TA)
for ei, e in enumerate(irs):
    k = (e[0], e[1]) if e[0] < e[1] else (e[1], e[0])
    tot = e[7] + e[8]
    tr = 1
    if CONF[(e[0], e[1])] >= 12 or tot >= 40: tr = 2
    if tot >= T3: tr = 3
    if e[7] >= T4: tr = 4
    e[2] = tr
    e[3] = 1 if (tr >= 2 and (tot >= TA or FOLLOW[(e[0], e[1])] >= 25)) else 0
    v = 100
    if k in prem: v = 130
    elif e[7] >= 40: v = 110
    elif tot < 8: v = 80
    e[4] = v
# toy / hill lines
for no, st in TR.items():
    if trains_raw[no]['type'] == 'Toy':
        ids = [IDX[s[0]] for s in st]
        for a, b in zip(ids, ids[1:]):
            p = cpath(a, b)
            if not p: continue
            for x, y in zip(p, p[1:]):
                for e in ALL:
                    if e[6] == 0 and ((e[0] == x and e[1] == y) or (e[0] == y and e[1] == x)) and e[7] < 12: e[4] = min(e[4], 40)
for trk in (1, 2, 3, 4): print('  IR km tracks', trk, round(sum(e[5] for e in irs if e[2] == trk)))
print('  IR km auto', round(sum(e[5] for e in irs if e[3])))
print('tracks', collections.Counter(e[2] for e in ALL), 'sig', collections.Counter(e[3] for e in ALL), 'vmax', sorted(collections.Counter(e[4] for e in ALL).items()))
print('network km', round(sum(e[5] for e in ALL if e[6] == 0)), 'edges', len(ALL))

# station lines
deg = collections.Counter(); maxtr = collections.Counter()
for e in ALL:
    for x in (e[0], e[1]):
        deg[x] += 1; maxtr[x] = max(maxtr[x], e[2])
lines = []
for i in range(N):
    nd = NODES[i]
    if nd.get('dfc'):
        lines.append(8 if nd.get('jn') else (3 if nd.get('xing') else 4)); continue
    w = 1/3  # suburban trains turn round fast: a third of a long-distance train each (Howrah 24, Sealdah 21 lines, as built)
    h = halts[i] + w*(hall[i]-halts[i]); o = ot[i] + w*(oall[i]-ot[i])
    p = round(2 + max(0.0, h-o)/40.0 + o/14.0)
    p = max(p, 2 if maxtr[i] <= 1 else 3)
    if deg[i] >= 3: p = max(p, 4)
    p = max(p, int(NMAX[i]) + 1)
    lines.append(min(p, 28))
print('lines dist', sorted(collections.Counter(lines).items()))
top = sorted(range(N0), key=lambda i: -halts[i])[:15]
print('busiest', [(codes[i], round(halts[i]), lines[i]) for i in top])

# ---------------------------------------------------------------- pack trains
TYPES = ['Raj', 'Shtb', 'Drnt', 'JShtb', 'GR', 'SF', 'Mail', 'Exp', 'SKr', 'Pass', 'MEMU', 'DEMU', 'Hyd', 'Del', 'Klkt', 'Toy', '',
         'VB', 'AB', 'Hum', 'Tej', 'NaMo', 'Spl', 'Tour', 'Parcel', 'Mum', 'Chn', 'Sub']
ZONES = ['NR', 'NCR', 'NER', 'NWR', 'NFR', 'ER', 'ECR', 'ECoR', 'SER', 'SECR', 'CR', 'WR', 'WCR', 'SR', 'SCR', 'SWR', 'KR', 'WDFC', 'EDFC']
def varint(out, n):
    n = int(n)
    while True:
        b = n & 0x7f; n >>= 7
        if n: out.append(b | 0x80)
        else: out.append(b); break
buf = bytearray(); tno = []; tname = []; ttype = []; tzone = []; tfreq = []; tdist = []; tdays = []
def nice(s):
    s = re.sub(r'\s+', ' ', s).strip()
    return s
for no in sorted(TR):
    st = TR[no]; pr = trains_raw[no]
    tno.append(no); tname.append(nice(pr['name'])); ttype.append(TYPES.index(pr['type']) if pr['type'] in TYPES else TYPES.index(''))
    tzone.append(ZONES.index(pr['zone']) if pr['zone'] in ZONES else 255); tfreq.append(freq_of(pr['name'], pr['type'], pr.get('days'))); tdist.append(pr.get('distance') or 0); tdays.append(pr.get('days') or 0)
    varint(buf, len(st)); last = 0
    for i, (c, A, D, *_) in enumerate(st):
        varint(buf, IDX[c]); varint(buf, max(0, A-last)); varint(buf, max(0, D-A)); last = D
print('packed trains', len(tno), 'bytes', len(buf))

# ---------------------------------------------------------------- boundaries
import shapefile
from shapely.geometry import shape
from shapely.ops import unary_union
r = shapefile.Reader(MP+'/States/Admin2')
geo_states = []; polys = []
def rings_of(g, tol, minarea):
    out = []
    gs = [g] if g.geom_type == 'Polygon' else list(g.geoms)
    for p in gs:
        if p.area < minarea: continue
        s = p.simplify(tol, preserve_topology=True)
        if s.is_empty: continue
        c = list(s.exterior.coords)
        flat = []
        for x, y in c: flat += [round(x*1000), round(y*1000)]
        out.append(flat)
    return out
for sr in r.shapeRecords():
    g = shape(sr.shape.__geo_interface__).buffer(0)
    polys.append(g)
    name = sr.record[0]
    rr = rings_of(g, 0.012, 0.004)
    c = g.representative_point()
    big = max(([g] if g.geom_type == 'Polygon' else list(g.geoms)), key=lambda p: p.area)
    cc = big.centroid if big.contains(big.centroid) else big.representative_point()
    geo_states.append(dict(n=name, r=rr, c=[round(cc.x, 2), round(cc.y, 2)], a=round(g.area, 1)))
uni = unary_union([p.buffer(0.004) for p in polys]).buffer(-0.004)
outline = rings_of(uni, 0.008, 0.0015)
print('state pts', sum(len(x)//2 for s in geo_states for x in s['r']), 'outline pts', sum(len(x)//2 for x in outline), 'rings', len(outline))

# ---------------------------------------------------------------- write
ALIAS = {'DDU': 'Pt. DD Upadhyaya Jn (Mughal Sarai)', 'PRYJ': 'Prayagraj Jn (Allahabad)', 'CSMT': 'Mumbai CSMT', 'VGLJ': 'Virangana Lakshmibai Jhansi Jn', 'RKMP': 'Rani Kamlapati (Bhopal)', 'SBC': 'KSR Bengaluru City', 'UBL': 'Hubballi Jn (Hubli)',
         'DLI': 'Delhi Jn (Old Delhi)', 'MMCT': 'Mumbai Central', 'MAS': 'Chennai Central', 'VSKP': 'Visakhapatnam', 'NZM': 'H. Nizamuddin (Delhi)', 'LTT': 'Lokmanya Tilak Terminus',
         'BDTS': 'Bandra Terminus', 'ANVT': 'Anand Vihar Terminal', 'DEE': 'Delhi Sarai Rohilla', 'TKD': 'Tughlakabad', 'DR': 'Dadar', 'HWH': 'Howrah Jn'}
def tc(s):
    s = s.title().replace(' Jn', ' Jn').replace('Cantt', 'Cantt')
    return re.sub(r'\s+', ' ', s).strip()
states = sorted(set(n['state'] for n in NODES if n['state']))
CUR = os.path.exists(RW + '/report.json')
if CUR:
    R = json.load(open(RW + '/report.json'))
    ASOF = R['reference_date']; FEED = R['gtfs_feed_version'][:10]
    SRC = ('Indian Railways NTES timetable for ' + ASOF + ' via github.com/Neo2308/indianrailways-gtfs (GTFS ' + R['gtfs_feed_version'][:10]
           + ', passing stations from NTES working timetables of Nov 2025); datameet/maps Survey-of-India state boundaries')
else:
    ASOF = '2016'; FEED = '2016'; SRC = 'datameet/railways (CC0, c.2016 timetable); datameet/maps Survey-of-India state boundaries'
data = dict(
    meta=dict(circ=round(CIRC, 3), n_ir=N0, built=datetime.date.today().isoformat(), src=SRC, asof=ASOF, feed=FEED),
    zones=ZONES, states=states, types=TYPES,
    st=dict(code=[n['code'] for n in NODES], name=[ALIAS.get(n['code'], tc(n['name'])) for n in NODES],
            lon=[round(n['lon']*1e4) for n in NODES], lat=[round(n['lat']*1e4) for n in NODES],
            z=[ZONES.index(n['zone']) for n in NODES], s=[states.index(n['state']) if n['state'] else -1 for n in NODES],
            P=lines, h=[round(halts[i]) for i in range(N)], o=[round(ot[i]) for i in range(N)],
            dfc=[n.get('dfc', 0) for n in NODES], jn=[n.get('jn', 0) for n in NODES]),
    ed=dict(u=[e[0] for e in ALL], v=[e[1] for e in ALL], tr=[e[2] for e in ALL], sg=[e[3] for e in ALL], vm=[e[4] for e in ALL],
            len=[round(e[5]*10) for e in ALL], kind=[e[6] for e in ALL], pax=[round(e[7]) for e in ALL], frt=[round(e[8]) for e in ALL]),
    tr=dict(no=tno, name=tname, type=ttype, zone=tzone, freq=tfreq, dist=tdist, **({'days': tdays} if any(tdays) else {}), pack=base64.b64encode(bytes(buf)).decode()),
    flows=flows_out,
    geo=dict(outline=outline, states=geo_states),
)
js = 'window.IRC_DATA=' + json.dumps(data, separators=(',', ':')) + ';'
open(OUT, 'w').write(js)
print('wrote', OUT, round(len(js)/1e6, 2), 'MB')
