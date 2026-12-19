import csv, json, collections, math, os

ROUTE = '9083-tirupathi-vijayawada'
stops = {r['stop_id']: {'id': r['stop_id'], 'name': r['stop_name'].strip(),
                        'lat': float(r['stop_lat']), 'lon': float(r['stop_lon'])}
         for r in csv.DictReader(open('gtfs/stops.txt'))}
trips = {t['trip_id']: t for t in csv.DictReader(open('gtfs/trips.txt')) if t['route_id'] == ROUTE}
print('trips', len(trips))
seq = collections.defaultdict(list)
for r in csv.DictReader(open('gtfs/stop_times.txt')):
    if r['trip_id'] in trips:
        seq[r['trip_id']].append((int(r['stop_sequence']), r['stop_id'], r['arrival_time'], r['departure_time']))


def mins(t):
    try:
        p = t.split(':')
        return int(p[0]) * 60 + int(p[1])
    except Exception:
        return None


def hav(a, b):
    return math.hypot((a[0] - b[0]) * 111.32, (a[1] - b[1]) * 111.32 * math.cos(math.radians(a[0])))


def project(p, poly, cum):
    best = (1e9, 0.0)
    for i in range(len(poly) - 1):
        a, b = poly[i], poly[i + 1]
        dx, dy = b[0] - a[0], b[1] - a[1]
        L = dx * dx + dy * dy
        t = 0 if L == 0 else max(0, min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L))
        q = (a[0] + t * dx, a[1] + t * dy)
        d = hav(p, q)
        seg = hav(a, b)
        if d < best[0]:
            best = (d, cum[i] + t * seg)
    return best


print('headsigs', collections.Counter(t['trip_headsign'] for t in trips.values()))
print('stopcounts', collections.Counter(len(v) for v in seq.values()).most_common(8))
dirs = {}
for tid, s in seq.items():
    s = sorted(s)
    dirs[tid] = 'toVijayawada' if s[0][1] == '14911' else 'toTirupati'
print(collections.Counter(dirs.values()))
shape_of = {}
for d in ('toVijayawada', 'toTirupati'):
    tids = [t for t in seq if dirs[t] == d]
    shape_of[d] = collections.Counter(trips[t]['shape_id'] for t in tids).most_common(1)[0][0]
    print(d, 'shape', shape_of[d], 'trips', len(tids))
need = set(shape_of.values())
pts = collections.defaultdict(list)
for r in csv.DictReader(open('gtfs/shapes.txt')):
    if r['shape_id'] in need:
        pts[r['shape_id']].append((int(r['shape_pt_sequence']), float(r['shape_pt_lat']), float(r['shape_pt_lon'])))

out = {'route': {'short': '9083', 'long': 'Tirupati – Vijayawada',
                 'agency': 'Andhra Pradesh State Road Transport Corporation', 'routeId': ROUTE},
       'feedVersion': '202611111411', 'dirs': {}}
for d in ('toVijayawada', 'toTirupati'):
    poly = [(round(a, 5), round(b, 5)) for _, a, b in sorted(pts[shape_of[d]])]
    cum = [0.0]
    for i in range(1, len(poly)):
        cum.append(cum[-1] + hav(poly[i - 1], poly[i]))
    tids = [t for t in seq if dirs[t] == d]
    used = set()
    for t in tids:
        for x in sorted(seq[t]):
            used.add(x[1])
    proj = []
    for sid in used:
        s = stops[sid]
        off, along = project((s['lat'], s['lon']), poly, cum)
        proj.append((along, off, sid))
    proj.sort()
    order = [{'id': sid, 'name': stops[sid]['name'], 'lat': stops[sid]['lat'], 'lon': stops[sid]['lon'],
              'along': round(a, 1), 'offKm': round(o, 1)} for a, o, sid in proj if o <= 3.0]
    tl = []
    for t in tids:
        s = sorted(seq[t])
        times = [mins(x[3]) if mins(x[3]) is not None else mins(x[2]) for x in s]
        if any(x is None for x in times):
            continue
        tl.append({'id': t, 'seq': [x[0] for x in s], 'stops': [x[1] for x in s], 'times': times,
                   'to': trips[t]['trip_headsign'].strip()})
    tl.sort(key=lambda x: (x['times'][0], x['id']))
    p = poly
    if len(p) > 400:
        step = len(p) / 400.0
        p = [poly[int(i * step)] for i in range(400)] + [poly[-1]]
    out['dirs'][d] = {'headsign': ('Vijayawada' if d == 'toVijayawada' else 'Tirupati'), 'stops': order, 'polyline': p,
                      'lengthKm': round(cum[-1], 1), 'trips': tl}
    print(d, 'stops', len(order), 'trips', len(tl), 'len km', round(cum[-1], 1), 'poly', len(poly), '->', len(p))
    print('   first/last', tl[0]['times'][0], tl[-1]['times'][0])
    print('   first stops:', [(s['name'], s['along'], s['offKm']) for s in order[:8]])
json.dump(out, open('route9083.json', 'w'), separators=(',', ':'))
print('bytes', os.path.getsize('route9083.json'))
