"""Build every APSRTC route from the reclaim.city GTFS feed into the bus-times app.

    unzip data/apsrtc-gtfs.zip -d gtfs
    python3 build_all.py

Writes:
  data/index.json            every route, for the search box
  data/manifest.json         counts and feed version, for the build check
  data/p/<xxxx>.json          1,024 bundles of routes, fetched when a route is opened

The route file keeps the shape the page already reads: route, feedVersion, dirs.
"""
import csv, json, os, sys, collections, math, heapq

SRC = 'gtfs'
OUT = 'data'
MAX_DIRS = 6            # direction variants kept per route (by trips)
MAX_POINTS = 600        # polyline points per direction
PACKS = 1024            # route bundles under data/p/
SIMPLIFY_M = 18.0       # Douglas-Peucker tolerance, metres



def hav_m(a, b):
    dy = (a[0] - b[0]) * 111320.0
    dx = (a[1] - b[1]) * 111320.0 * math.cos(math.radians((a[0] + b[0]) / 2))
    return math.hypot(dx, dy)


def simplify(pts, tol_m):
    """Douglas-Peucker on [lat, lon] points, iterative."""
    n = len(pts)
    if n < 3:
        return pts
    keep = [False] * n
    keep[0] = keep[-1] = True
    stack = [(0, n - 1)]
    while stack:
        i, j = stack.pop()
        if j <= i + 1:
            continue
        a, b = pts[i], pts[j]
        best, bestk = -1.0, -1
        for k in range(i + 1, j):
            p = pts[k]
            # distance from p to segment a-b, in metres, on a local flat projection
            dy = (b[0] - a[0]) * 111320.0
            dx = (b[1] - a[1]) * 111320.0 * math.cos(math.radians(a[0]))
            L = dx * dx + dy * dy
            py = (p[0] - a[0]) * 111320.0
            px = (p[1] - a[1]) * 111320.0 * math.cos(math.radians(a[0]))
            if L == 0:
                d = math.hypot(px, py)
            else:
                t = max(0.0, min(1.0, (px * dx + py * dy) / L))
                d = math.hypot(px - t * dx, py - t * dy)
            if d > best:
                best, bestk = d, k
        if best > tol_m:
            keep[bestk] = True
            stack.append((i, bestk))
            stack.append((bestk, j))
    return [pts[k] for k in range(n) if keep[k]]


def thin(pts, maxn):
    if len(pts) <= maxn:
        return pts
    step = (len(pts) - 1) / float(maxn - 1)
    out = [pts[int(round(i * step))] for i in range(maxn)]
    out[-1] = pts[-1]
    return out


def trip_times(s):
    """Minutes past midnight for each stop of a trip.

    A stop with no time is a non-timepoint: GTFS leaves it blank and expects it to
    be interpolated. Dropping those trips instead lost 287 of the feed's 54,812
    trips and 34 whole routes.
    """
    t = [mins(x[3]) if mins(x[3]) is not None else mins(x[2]) for x in s]
    known = [i for i, v in enumerate(t) if v is not None]
    if len(known) < 2:
        return None
    for i in range(known[0]):
        t[i] = t[known[0]]
    for i in range(known[-1] + 1, len(t)):
        t[i] = t[known[-1]]
    for a, b in zip(known, known[1:]):
        if b - a > 1:
            step = (t[b] - t[a]) / float(b - a)
            for k in range(a + 1, b):
                t[k] = t[a] + step * (k - a)
    t = [int(round(v)) for v in t]
    # a few services write the stop after midnight as 00:10 instead of 24:10;
    # unwrap so a trip's times only ever move forward
    for k in range(1, len(t)):
        while t[k] < t[k - 1]:
            t[k] += 1440
    return t


def pack_of(route_id):
    """Deterministic bundle for a route, so a deep link needs no lookup.

    Vercel's free plan refuses a deployment of more than 5,000 files and this
    feed has 5,091 routes, so routes travel in bundles of about five. The page
    computes the same number from the route id."""
    return '%04x' % (sum(ord(c) for c in route_id) % PACKS)


def mins(t):
    try:
        h, m = t.split(':')[:2]
        return int(h) * 60 + int(m)
    except Exception:
        return None


def main():
    routes = {r['route_id']: r for r in csv.DictReader(open(os.path.join(SRC, 'routes.txt')))}
    stops = {}
    for r in csv.DictReader(open(os.path.join(SRC, 'stops.txt'))):
        stops[r['stop_id']] = {'id': r['stop_id'], 'name': r['stop_name'].strip(),
                               'lat': round(float(r['stop_lat']), 5),
                               'lon': round(float(r['stop_lon']), 5)}
    trips = list(csv.DictReader(open(os.path.join(SRC, 'trips.txt'))))
    print('routes', len(routes), 'stops', len(stops), 'trips', len(trips))

    # stop_times -> per trip ordered stop list
    seqs = collections.defaultdict(list)
    for r in csv.DictReader(open(os.path.join(SRC, 'stop_times.txt'))):
        seqs[r['trip_id']].append((int(r['stop_sequence']), r['stop_id'], r['arrival_time'], r['departure_time']))

    # which shapes does each route need: the most common shape per direction
    by_route = collections.defaultdict(list)
    for t in trips:
        by_route[t['route_id']].append(t)

    feed_version = None
    for r in csv.DictReader(open(os.path.join(SRC, 'feed_info.txt'))):
        feed_version = r['feed_version']

    # pass 1: group trips into directions, choose each direction's shape
    route_dirs = {}
    need_shape = set()
    dropped_trips = 0
    for rid, ts in by_route.items():
        groups = collections.defaultdict(list)
        for t in ts:
            s = sorted(seqs.get(t['trip_id'], []))
            if len(s) < 2:
                dropped_trips += 1
                continue
            groups[(s[0][1], s[-1][1])].append(t)
        if not groups:
            continue
        ordered = sorted(groups.items(), key=lambda kv: -len(kv[1]))
        keep = ordered[:MAX_DIRS]
        spill = ordered[MAX_DIRS:]
        # fold overflow trips into a kept direction that starts (or ends) at the same stop
        for (first, last), ts2 in spill:
            for (kf, kl), kts in keep:
                if kf == first or kl == last:
                    kts.extend(ts2)
                    dropped_trips += 0
                    break
            else:
                dropped_trips += len(ts2)
        dirs = []
        for (first, last), ts2 in keep:
            shape = collections.Counter(t['shape_id'] for t in ts2).most_common(1)[0][0]
            need_shape.add(shape)
            dirs.append({'first': first, 'last': last, 'shape': shape, 'trips': ts2})
        route_dirs[rid] = dirs

    print('routes with trips', len(route_dirs), 'shapes needed', len(need_shape), 'trips dropped', dropped_trips)

    # pass 2: read shapes once, keep and simplify the ones we need.
    # Simplifying 2.4M points takes a couple of minutes, so the result is cached
    # between runs and only rebuilt when the feed changes.
    cache = os.environ.get('POLYS_CACHE', '/tmp/polys.cache.json')
    polys = None
    if os.path.exists(cache):
        try:
            c = json.load(open(cache))
            if c.get('feedVersion') == feed_version and set(c.get('shapes', {})) >= need_shape:
                polys = c['shapes']
                print('shapes from cache', len(polys))
        except Exception:
            polys = None
    if polys is None:
        polys = {}
        cur, buf = None, []
        last = None
        for r in csv.DictReader(open(os.path.join(SRC, 'shapes.txt'))):
            sid = r['shape_id']
            if sid != cur:
                if cur in need_shape and len(buf) > 1:
                    polys[cur] = thin(simplify(buf, SIMPLIFY_M), MAX_POINTS)
                cur, buf, last = sid, [], None
            if sid in need_shape:
                p = [round(float(r['shape_pt_lat']), 5), round(float(r['shape_pt_lon']), 5)]
                # drop points a few metres apart before Douglas-Peucker; it changes
                # the result by well under a metre and roughly halves the work
                if last is None or hav_m(last, p) > 6.0:
                    buf.append(p)
                    last = p
                else:
                    buf[-1] = p
        if cur in need_shape and len(buf) > 1:
            polys[cur] = thin(simplify(buf, SIMPLIFY_M), MAX_POINTS)
        json.dump({'feedVersion': feed_version, 'shapes': polys}, open(cache, 'w'))
    print('shapes kept', len(polys), 'points', sum(len(v) for v in polys.values()))

    def project(p, poly, cum):
        best = (1e9, 0.0)
        for i in range(len(poly) - 1):
            a, b = poly[i], poly[i + 1]
            dx = (b[1] - a[1]) * math.cos(math.radians(a[0]))
            dy = b[0] - a[0]
            L = dx * dx + dy * dy
            t = 0.0 if L == 0 else max(0.0, min(1.0, ((p[1] - a[1]) * math.cos(math.radians(a[0])) * dx + (p[0] - a[0]) * dy) / L))
            q = [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])]
            d = hav_m(p, q)
            if d < best[0]:
                best = (d, cum[i] + t * (cum[i + 1] - cum[i]))
        return best

    os.makedirs(OUT, exist_ok=True)

    index = []
    sizes = []
    packs = collections.defaultdict(dict)
    written_dirs = written_trips = written_stop_rows = 0
    dropped_far = 0
    no_poly = []
    n = 0
    bad_order = 0
    off_far = 0
    total_stop_rows = 0
    total_trip_rows = 0
    for rid in sorted(route_dirs):
        rd = routes[rid]
        long_name = rd['route_long_name'].strip()
        if not long_name:
            # the community feed has no names for its routes; use the two ends
            d0 = route_dirs[rid][0]
            a = stops.get(d0['first'], {}).get('name', '')
            b = stops.get(d0['last'], {}).get('name', '')
            long_name = (a + ' – ' + b) if a and b and a != b else (a or b or rd['route_short_name'].strip())
        out = {'route': {'short': rd['route_short_name'].strip(),
                         'long': long_name,
                         'agency': 'Andhra Pradesh State Road Transport Corporation',
                         'routeId': rid,
                         'kind': rd['route_desc'].split(' · ')[0].strip()},
               'feedVersion': feed_version, 'dirs': {}}
        for di, d in enumerate(route_dirs[rid]):
            poly = polys.get(d['shape'])
            if not poly or len(poly) < 2:
                # no usable geometry: still show the timetable, no map line
                poly = []
            cum = [0.0]
            for i in range(1, len(poly)):
                cum.append(cum[-1] + hav_m(poly[i - 1], poly[i]))
            # Stop order: a merge of every trip's own stop sequence, not a position
            # normalised per trip. Normalising scrambles an express trip's stops
            # against a stopping service's (Yerpedu landed before Auto Nagar on
            # route 9083), and ordering by where stops project onto the road put
            # 6,109 of 54,812 trips out of order. So: each trip contributes "a
            # before b" edges, and a topological sort settles the order, breaking
            # ties and cycles by how far along the drawn line each stop sits.
            nodes = set()
            edges = collections.defaultdict(set)
            for t in d['trips']:
                s = [x[1] for x in sorted(seqs[t['trip_id']]) if x[1] in stops]
                if len(s) < 2:
                    continue
                nodes.update(s)
                for a, b in zip(s, s[1:]):
                    if a != b and b not in edges[a]:
                        edges[a].add(b)
            indeg = dict((n, 0) for n in nodes)
            for a in edges:
                for b in edges[a]:
                    indeg[b] += 1
            projof = {}
            if poly:
                for sid in nodes:
                    s = stops[sid]
                    off, along = project([s['lat'], s['lon']], poly, cum)
                    projof[sid] = (along, off)
                    if off > 5000:
                        off_far += 1
            prio = dict((n, projof.get(n, (0.0, 0.0))[0]) for n in nodes)
            heap = [(prio[n], n) for n in nodes if indeg[n] == 0]
            heapq.heapify(heap)
            left = set(nodes)
            order = []
            prev_along = 0.0
            while left:
                if not heap:
                    # a genuine cycle in the feed: release the stop nearest the start
                    pick = min(left, key=lambda x: (prio[x], x))
                    heapq.heappush(heap, (prio[pick], pick))
                _, sid = heapq.heappop(heap)
                if sid not in left:
                    continue
                left.discard(sid)
                along, off = projof.get(sid, (0.0, 0.0))
                # along must never run backwards down the list, or the page's
                # distance-to-next-stop goes negative
                along = max(along, prev_along)
                prev_along = along
                s = stops[sid]
                order.append({'id': sid, 'name': s['name'], 'lat': s['lat'], 'lon': s['lon'],
                              'along': round(along / 1000.0, 1), 'offKm': round(off / 1000.0, 1)})
                for b in edges.get(sid, ()):
                    indeg[b] -= 1
                    if indeg[b] == 0 and b in left:
                        heapq.heappush(heap, (prio[b], b))
            if not poly:
                cum = [0.0]
            else:
                # A stop point more than 25 km off the line is not a coarse road
                # approximation, it is a wrong coordinate (route 9083 lists a second
                # "Kavali" 400 km away). 93% of stop points sit within 1 km, so
                # dropping only these keeps every real stop.
                kept = [x for x in order if x['offKm'] <= 25.0]
                if len(kept) >= 2 and len(kept) < len(order):
                    dropped_far += len(order) - len(kept)
                    order = kept

            pos = {s['id']: i for i, s in enumerate(order)}
            tl = []
            for t in d['trips']:
                s = sorted(seqs[t['trip_id']])
                s = [x for x in s if x[1] in pos]
                times = trip_times(s)
                if len(s) < 2 or times is None:
                    continue
                idxs = [pos[x[1]] for x in s]
                if any(idxs[k] > idxs[k + 1] for k in range(len(idxs) - 1)):
                    bad_order += 1
                tl.append({'id': t['trip_id'], 'seq': [x[0] for x in s],
                           'stops': [x[1] for x in s], 'times': times,
                           'to': t['trip_headsign'].strip()})
            if not tl:
                continue
            tl.sort(key=lambda x: (x['times'][0], x['id']))
            key = 'd%d' % di
            length_km = round(cum[-1] / 1000.0, 1) if cum else 0.0
            line = [[round(a, 4), round(b, 4)] for a, b in poly] if length_km > 0 else []
            out['dirs'][key] = {
                'headsign': stops[d['last']]['name'] if d['last'] in stops else '',
                'stops': order,
                'polyline': line,
                'lengthKm': length_km if line else 0.0,
                'trips': tl,
            }
            total_stop_rows += len(order)
        if not out['dirs']:
            continue
        n += 1
        packs[pack_of(rid)][rid] = out
        written_dirs += len(out['dirs'])
        written_trips += sum(len(v['trips']) for v in out['dirs'].values())
        written_stop_rows += sum(sum(len(t['stops']) for t in v['trips']) for v in out['dirs'].values())
        if not any(v['polyline'] for v in out['dirs'].values()):
            no_poly.append(rid)
        trips_per_day = sum(len(v['trips']) for v in out['dirs'].values())
        index.append([out['route']['short'], out['route']['long'], rid, trips_per_day,
                      out['route']['kind']])

    os.makedirs(os.path.join(OUT, 'p'), exist_ok=True)
    for pid, rs in packs.items():
        blob = json.dumps({'routes': rs}, separators=(',', ':'))
        with open(os.path.join(OUT, 'p', pid + '.json'), 'w') as f:
            f.write(blob)
        sizes.append(len(blob))

    index.sort(key=lambda r: (r[0].lower(), r[1].lower()))
    with open(os.path.join(OUT, 'index.json'), 'w') as f:
        json.dump({'feedVersion': feed_version, 'feed': 'reclaimchennai/apsrtc',
                   'license': 'ODbL 1.0', 'count': len(index), 'routes': index}, f,
                  separators=(',', ':'))
    manifest = {'feedVersion': feed_version, 'routes': len(index),
                'dirs': written_dirs, 'trips': written_trips,
                'stopRows': written_stop_rows, 'stopListRows': total_stop_rows,
                'shapes': len(polys), 'maxDirs': MAX_DIRS, 'packs': len(packs),
                'tripsDropped': dropped_trips,
                'badStopOrder': bad_order, 'stopsOver5kmOffLine': off_far,
                'stopsDroppedOffLine': dropped_far,
                'indexBytes': os.path.getsize(os.path.join(OUT, 'index.json')),
                'routeBytesMax': max(sizes), 'routeBytesMean': int(sum(sizes) / len(sizes)),
                'routeBytesTotal': sum(sizes), 'routesWithoutLine': len(no_poly)}
    with open(os.path.join(OUT, 'manifest.json'), 'w') as f:
        json.dump(manifest, f, indent=1)
    print(json.dumps(manifest, indent=1))


if __name__ == '__main__':
    main()
