"""Builds data/ft.json, the index the from-and-to search reads.

    python3 build_ft.py      # data/index.json + data/p/*.json -> data/ft.json

The search has to answer "which routes call at this place before that place"
without the page downloading 51 MB of timetables. So this file carries, for
every direction of every route, the ordered names of the stops it calls at,
with the names interned into one table:

    {"v": 1,
     "feedVersion": "...",
     "names": ["Tirupathi", "Vijayawada", ...],
     "dirs":  [[routeIndex, "d0", [nameId, nameId, ...]], ...]}

routeIndex indexes the routes array in data/index.json, which the page already
loads for the route search. The page fetches this once, the first time the
from-and-to search is opened; the route view never needs it.

786 KB raw, about 230 KB gzipped. It is the one heavy file in the app, and the
only one: everything else a visit fetches is a route's own timetable.
"""
import glob
import json
import os

HERE = os.path.dirname(os.path.abspath(__file__))
DATA = os.path.join(HERE, 'data')


def main():
    index = json.load(open(os.path.join(DATA, 'index.json')))
    bundles = {}
    name_id = {}
    names = []
    dirs = []
    missing = 0

    for route_idx, row in enumerate(index['routes']):
        route_id = row[2]
        pid = pack_of(route_id)
        if pid not in bundles:
            path = os.path.join(DATA, 'p', pid + '.json')
            bundles[pid] = json.load(open(path))['routes'] if os.path.exists(path) else {}
        route = bundles[pid].get(route_id)
        if not route:
            missing += 1
            continue
        for dir_key in sorted(route['dirs']):
            ids = []
            for stop in route['dirs'][dir_key]['stops']:
                label = stop['name'].strip()
                key = label.lower()
                nid = name_id.get(key)
                if nid is None:
                    nid = len(names)
                    name_id[key] = nid
                    names.append(label)
                ids.append(nid)
            dirs.append([route_idx, dir_key, ids])

    out = {'v': 1, 'feedVersion': index['feedVersion'], 'names': names, 'dirs': dirs}
    path = os.path.join(DATA, 'ft.json')
    with open(path, 'w') as fh:
        json.dump(out, fh, separators=(',', ':'), ensure_ascii=False)

    rows = sum(len(d[2]) for d in dirs)
    print('wrote %s: %d bytes, %d names, %d directions, %d stop rows, %d routes with no bundle'
          % (path, os.path.getsize(path), len(names), len(dirs), rows, missing))


def pack_of(route_id):
    total = sum(ord(c) for c in route_id)
    return format(total % 1024, '04x')


if __name__ == '__main__':
    main()
