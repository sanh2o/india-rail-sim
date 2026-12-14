#!/usr/bin/env python3
"""Prepare the current Indian Railways timetable for build_data.py.

Sources (both from github.com/Neo2308/indianrailways-gtfs, built from NTES, the railway's own enquiry system):
  gtfs/        GTFS feed, refreshed quarterly: every train's halts, public times, days of running, validity dates.
  cache-data/  raw NTES train profiles (fetched Nov 2025): official type, owning zone, station zones and the
               working timetable (WTT), which lists every station a train passes, not only where it stops.

Rules
  - Trains: every regular train in the GTFS feed, plus specials (numbers starting 0) valid on the reference date.
  - Times: GTFS halts. Where a regular train's GTFS schedule had already expired by the reference date (mostly
    Konkan Railway monsoon timings, which end in October) and NTES holds a schedule valid then, the NTES halts are used.
  - Passing stations between two halts come from the WTT when the train has one and both halts appear in it in order;
    their times are spread by WTT time (or km) inside the current halt-to-halt time.
  - Station coordinates: GTFS stops, then NTES, then datameet (2016). Zone: NTES station zone, then datameet.
    State: point in the datameet/maps state polygons.

Writes datameet-shaped stations.json, trains.json, schedules.json (times may pass 24:00) and report.json into OUT.
Usage: python3 -I prepare_current.py <gtfs_dir> <cache_dir> <datameet_railways_dir> <maps_dir> <out_dir> [YYYY-MM-DD]
"""
import csv, json, os, sys, datetime, collections, re

GT, CA, DM, MP, OUT = sys.argv[1:6]
REF = datetime.date.fromisoformat(sys.argv[6]) if len(sys.argv) > 6 else datetime.date.today()
os.makedirs(OUT, exist_ok=True)
DAYN = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
rep = collections.Counter()

def ymd(s): return datetime.date(int(s[:4]), int(s[4:6]), int(s[6:8]))
def hms(s):
    if not s: return None
    h, m, *_ = s.split(':'); return int(h) * 60 + int(m)
def fnum(s):
    try: return float(s)
    except (TypeError, ValueError): return 0.0
def okc(lo, la): return 68 < lo < 97.6 and 6.5 < la < 37.2

# ------------------------------------------------------------------ GTFS
stops = {r['stop_id']: r for r in csv.DictReader(open(GT + '/stops.txt', encoding='utf-8'))}
rname = {r['route_id']: r['route_long_name'] for r in csv.DictReader(open(GT + '/routes.txt', encoding='utf-8'))}
trips = {r['trip_id']: r for r in csv.DictReader(open(GT + '/trips.txt', encoding='utf-8'))}
st_rows = collections.defaultdict(list)
for r in csv.DictReader(open(GT + '/stop_times.txt', encoding='utf-8')):
    st_rows[r['trip_id']].append((int(r['stop_sequence']), r['stop_id'], hms(r['arrival_time']), hms(r['departure_time']), fnum(r['shape_dist_traveled'])))
feed_version = next(csv.DictReader(open(GT + '/feed_info.txt', encoding='utf-8')))['feed_version']

def service(sid):
    """service_id is '<Day-Day-...>_<start>-<end>'; calendar.txt misses some, so read the id itself."""
    days, rng = sid.rsplit('_', 1); a, b = rng.split('-')
    mask = 0
    for d in days.split('-'): mask |= 1 << DAYN.index(d)
    return mask, ymd(a), ymd(b)

# ------------------------------------------------------------------ NTES cache
def cache(no):
    p = CA + '/' + no + '.json'
    if not os.path.exists(p): return None
    try: d = json.load(open(p, encoding='utf-8'))['pd']['trainServiceProfile']
    except Exception: return None
    return d if d and d.get('trainNo') else None
def ntes_date(s):
    try: return datetime.datetime.strptime(s, '%d-%b-%Y').date()
    except Exception: return None

# ------------------------------------------------------------------ type inference
SUBT = {'HMSF': 'Hum', 'TEJ': 'Tej'}
TT = {'RAJ': 'Raj', 'SHT': 'Shtb', 'DRNT': 'Drnt', 'JSH': 'JShtb', 'GBR': 'GR', 'SUF': 'SF', 'MEX': 'Exp', 'PAS': 'Pass', 'MEMU': 'MEMU',
      'DMU': 'DEMU', 'VNDB': 'VB', 'AMTB': 'AB', 'TEJ': 'Tej', 'VNDM': 'NaMo', 'TOD': 'Spl', 'KUMB': 'Spl', 'TRST': 'Tour', 'PEXP': 'Parcel'}
def suburban(no, lat):
    if no[:2] == '47': return 'Hyd'
    if no[0] == '3': return 'Klkt'
    if no[0] == '4': return 'Chn'
    if no[:2] == '64': return 'Del'
    if no[0] == '9': return 'Mum' if lat > 18.75 else 'Sub'
    return 'Sub'
def type_of(no, name, c, lat):
    if c and (c.get('gauge') == 'NG' or (c.get('gauge') == 'MG' and 'UAM' in (c.get('source'), c.get('destination')))): return 'Toy'
    if 'JOYRIDE' in name.upper().replace(' ', ''): return 'Toy'
    if c:
        t, s = c.get('trainType', ''), c.get('trainSubType', '')
        if t in ('SUB', 'EMU'): return suburban(no, lat)
        if s == 'MXMU': return 'MEMU'
        if s == 'MXDU': return 'DEMU'
        if s in SUBT: return SUBT[s]
        if t in TT: return TT[t]
    n = ' ' + re.sub(r'[^A-Z ]', ' ', name.upper()) + ' '
    if 'VANDE' in n or 'VANDEBHARAT' in n: return 'VB'
    if 'AMRIT' in n: return 'AB'
    if 'NAMO BHARAT' in n: return 'NaMo'
    if 'TEJAS' in n and 'RAJ' not in n: return 'Tej'
    if re.search(r' RAJ(DHANI|DANI)? ', n): return 'Raj'
    if 'JAN SHATABDI' in n or 'JANSHATABDI' in n or 'JANSHTBDI' in n: return 'JShtb'
    if 'SHATABDI' in n: return 'Shtb'
    if 'DURONTO' in n: return 'Drnt'
    if 'GARIB' in n or 'G RATH' in n or 'GARIBRATH' in n: return 'GR'
    if 'HUMSAFAR' in n or 'HAMSAFAR' in n: return 'Hum'
    if no[0] == '0': return 'Spl'
    if ' MEMU ' in n or no[0] == '6': return 'MEMU'
    if ' DEMU ' in n or ' DMU ' in n or no[0] == '7': return 'DEMU'
    if ' EMU ' in n or ' LOCAL ' in n or no[0] in '349': return suburban(no, lat)
    if ' PASS' in n or no[0] == '5': return 'Pass'
    if ' SF ' in n or no[:2] in ('12', '20', '22'): return 'SF'
    return 'Exp'

# ------------------------------------------------------------------ choose trains, build halts
ZFIX = {'ECOR': 'ECoR'}
coord = {}; sname = {}; szone = {}
def note_station(code, lat, lon, name=None, zone=None):
    lo, la = fnum(lon), fnum(lat)
    if code not in coord and okc(lo, la): coord[code] = (lo, la)
    if name and code not in sname: sname[code] = name.strip()
    if zone and code not in szone: szone[code] = ZFIX.get(zone, zone)

def halts_gtfs(tid):
    rows = sorted(st_rows[tid]); out = []
    for _, code, a, d, km in rows:
        if a is None: a = d
        if d is None: d = a
        if a is None: continue
        out.append([code, a, d, km])
    if out: out[0][1] = out[0][2]
    return out
def halts_ntes(c):
    out = []
    for p in c.get('vTrainServiceSchedulePTT') or []:
        a = p.get('pttArrivalTimeInSecond') or 0; d = p.get('pttDepartureTimeInSecond') or 0
        if not a: a = d
        if not d: d = a
        if not a: continue
        out.append([p['station'], a // 60, d // 60, p.get('distanceFromSource') or 0])
    if out: out[0][1] = out[0][2]
    return out

def fill_wtt(halts, c):
    """Insert passing stations from the NTES working timetable between consecutive halts."""
    w = (c or {}).get('vTrainServiceScheduleWTT') or []
    if len(w) < 2: return [h[:4] for h in halts], 0
    seq = []; last = None
    for e in w:
        t = hms(e.get('WTT_STA') or e.get('WTT_STD') or '')
        if t is not None:
            t = t if last is None else last + ((t - last) % 1440)
            last = t
        seq.append((e['station'], t, e.get('kms') or 0))
        note_station(e['station'], e.get('lattitude'), e.get('longitude'))
    pos = collections.defaultdict(list)
    for i, s in enumerate(seq): pos[s[0]].append(i)
    out = [halts[0][:4]]; added = 0
    def find(code, after):
        for i in pos.get(code, ()):
            if i > after: return i
        return None
    ia = find(halts[0][0], -1)
    for h0, h1 in zip(halts, halts[1:]):
        ib = find(h1[0], ia) if ia is not None else None
        if ia is not None and ib is not None and ib - ia > 1:
            ta, tb = seq[ia][1], seq[ib][1]; ka, kb = seq[ia][2], seq[ib][2]
            mids = seq[ia + 1:ib]
            use_t = ta is not None and tb is not None and tb > ta and all(m[1] is not None and ta <= m[1] <= tb for m in mids)
            T0, T1 = h0[2], h1[1]
            for j, m in enumerate(mids):
                if use_t: f = (m[1] - ta) / (tb - ta)
                elif kb > ka: f = min(1.0, max(0.0, (m[2] - ka) / (kb - ka)))
                else: f = (j + 1) / (len(mids) + 1)
                t = round(T0 + (T1 - T0) * f)
                km = h0[3] + (m[2] - ka) if kb > ka and h1[3] - h0[3] > 0 else None
                out.append([m[0], t, t, km]); added += 1
        out.append(h1[:4])
        ia = ib if ib is not None else find(h1[0], -1)
    return out, added

TR = {}; META = {}
for tid, t in sorted(trips.items()):
    mask, s, e = service(t['service_id'])
    special = tid[0] == '0'
    if s > REF: rep['skip: starts after reference date'] += 1; continue
    if special and e < REF: rep['skip: special already ended'] += 1; continue
    c = cache(tid)
    halts = halts_gtfs(tid); src = 'gtfs'
    if e < REF:
        vt = ntes_date((c or {}).get('validTo', ''))
        h2 = halts_ntes(c) if c and vt and vt >= REF else []
        if len(h2) >= 2:
            halts = h2; src = 'ntes'
            dn = c.get('daysOfRunFromSourceNumeric') or ''
            if len(dn) == 7 and '1' in dn: mask = sum(1 << i for i, ch in enumerate(dn) if ch == '1')
        else: src = 'gtfs-expired'
    if len(halts) < 2: rep['skip: fewer than 2 halts'] += 1; continue
    rep['times from ' + src] += 1
    if c:
        for p in c.get('vTrainServiceSchedulePTT') or []: note_station(p['station'], p.get('lattitude'), p.get('longitude'), p.get('stationName'), p.get('zone'))
    stops_full, added = fill_wtt(halts, c)
    rep['passing stations added'] += added
    if added: rep['trains with passing stations'] += 1
    TR[tid] = stops_full
    name = (rname.get(t['route_id']) or (c or {}).get('trainName') or tid)
    o = stops.get(halts[0][0]); lat0 = fnum(o['stop_lat']) if o else 0
    typ = type_of(tid, name, c, lat0)
    rep['type ' + typ] += 1
    dist = (c or {}).get('totalDistance') if src == 'ntes' else halts[-1][3]
    META[tid] = dict(number=tid, name=re.sub(r'\s+', ' ', name).strip(), type=typ, zone=ZFIX.get((c or {}).get('owningRly'), (c or {}).get('owningRly')),
                     distance=int(dist or 0), days=mask, src=src)

# ------------------------------------------------------------------ stations
dm = {}
for f in json.load(open(DM + '/stations.json', encoding='utf-8'))['features']:
    p = f['properties']; g = f['geometry']
    dm[p['code']] = dict(name=p.get('name'), zone=p.get('zone'), state=p.get('state'), xy=tuple(g['coordinates']) if g else None)
used = sorted({s[0] for st in TR.values() for s in st})
import shapefile
from shapely.geometry import shape, Point
from shapely.strtree import STRtree
r = shapefile.Reader(MP + '/States/Admin2')
SP = []; SN = []
for sr in r.shapeRecords():
    SP.append(shape(sr.shape.__geo_interface__).buffer(0)); SN.append(sr.record[0])
tree = STRtree(SP)
def state_of(lo, la):
    pt = Point(lo, la)
    for i in tree.query(pt):
        if SP[i].contains(pt): return SN[i]
    i = tree.nearest(pt)
    return SN[i] if SP[i].distance(pt) < 0.25 else None

feats = []; srcc = collections.Counter()
for code in used:
    g = stops.get(code); xy = None
    if g and okc(fnum(g['stop_lon']), fnum(g['stop_lat'])): xy = (fnum(g['stop_lon']), fnum(g['stop_lat'])); srcc['coords gtfs'] += 1
    elif code in coord: xy = coord[code]; srcc['coords ntes'] += 1
    elif code in dm and dm[code]['xy'] and okc(*dm[code]['xy']): xy = dm[code]['xy']; srcc['coords datameet'] += 1
    else: srcc['coords none (dropped)'] += 1; continue
    name = (g and g['stop_name']) or sname.get(code) or (dm.get(code) or {}).get('name') or code
    zone = szone.get(code) or (dm.get(code) or {}).get('zone')
    if zone in ('', '?'): zone = None
    feats.append(dict(type='Feature', geometry=dict(type='Point', coordinates=[xy[0], xy[1]]),
                      properties=dict(code=code, name=name.strip(), zone=zone, state=state_of(*xy) or (dm.get(code) or {}).get('state'))))
rep.update(srcc)

# trains with no owning zone: zone of their first station
zc = {f['properties']['code']: f['properties']['zone'] for f in feats}
for no, m in META.items():
    if not m['zone']: m['zone'] = zc.get(TR[no][0][0]) or 'NR'; rep['train zone from origin station'] += 1

def hhmm(m): return '%02d:%02d:00' % (m // 60, m % 60)
sched = []; k = 0
for no, st in TR.items():
    for code, a, d, km in st:
        k += 1; sched.append(dict(id=k, train_number=no, station_code=code, arrival=hhmm(a), departure=hhmm(d), km=km))
json.dump(dict(type='FeatureCollection', features=feats), open(OUT + '/stations.json', 'w'), separators=(',', ':'))
json.dump(dict(type='FeatureCollection', features=[dict(type='Feature', geometry=None, properties=m) for m in META.values()]),
          open(OUT + '/trains.json', 'w'), separators=(',', ':'))
json.dump(sched, open(OUT + '/schedules.json', 'w'), separators=(',', ':'))
report = dict(reference_date=REF.isoformat(), gtfs_feed_version=feed_version, trains=len(TR), stations=len(feats), schedule_rows=len(sched),
              counts=dict(sorted(rep.items())))
json.dump(report, open(OUT + '/report.json', 'w'), indent=1)
print(json.dumps(report, indent=1))
