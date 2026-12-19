# Bus times · one APSRTC route, live

A prototype bus tracker for Andhra Pradesh. One route, one page: pick a stop on
**route 9083, Tirupati – Vijayawada**, see the next buses that are actually running
toward it, and watch them move on a map.

- **Timetable first.** The whole schedule for the route is baked into `index.html`,
  so the page is useful with no signal and no crowd.
- **Live layer on top.** Bus positions come from a live vehicle feed, refreshed every
  20 seconds. A tracked bus shows a live ETA at your stop; everything else shows the
  printed scheduled time.
- **Scheduled and live never look the same.** Live rows sit in their own green section
  with a **LIVE** tag, the bus's registration, how far away it is and how old its last
  fix is. Scheduled rows carry a **SCHEDULED** tag and the destination.

## Why this route

Route 9083 runs Tirupati – Vijayawada through Renigunta, Srikalahasti, Nellore, Ongole
and Guntur — about 420 km, 64 trips a day, and most trips list 10–21 intermediate
stops. It is the corridor out of Tirupati that actually has buses running at any hour
(long-distance services run overnight), and it is one of the busiest routes in the live
feed: 17 tracked buses were on it at 11 pm on the night this was built, two of them
within a few kilometres of Tirupati.

Stops near Tirupati on this route: Tirupathi (the bus stand), Opp.Bliss Hotel,
Auto Nagar-Tpt, Krishna Teja Colleges, Renigunta-Khader Basha Circle,
Renigunta RTO Check Post.

## How the live part works

- Every 20 seconds the page reads the vehicle-position feed and keeps only vehicles
  whose trip belongs to this route.
- Each vehicle carries its trip id and current stop sequence, so the page knows which
  trip it is running and how far along it is.
- **ETA** = distance left along the route to your stop, divided by the speed the bus is
  actually reporting (a 38 km/h default when the feed reports a stopped or missing
  speed). It is not the timetable plus a delay: on this route the feed's own delay
  values ran to 90–170 minutes late at night, which made schedule-based ETAs useless.
- A live row only appears when the bus's trip actually stops at the stop you picked and
  the bus has not passed it yet. Buses further than two hours out are not listed.
- If the feed is down, or nothing is tracked near your stop, the page says so and falls
  back to the printed timetable.

## Data and attribution

- **Timetable**: the APSRTC GTFS feed from `github.com/reclaimchennai/apsrtc`
  (`data/apsrtc-gtfs.zip`), feed version 202611111411, published under the
  **Open Database License (ODbL)**. Routes, trips, stops, stop times and shapes are
  used unmodified; `build_9083.py` extracts one route from it.
- **Live positions**: `maps.reclaim.city/apsrtc/rt/vehicle_positions.json`, a volunteer
  republication of APSRTC's own vehicle tracking, decoded to GTFS-Realtime. The source
  states **no licence** for this data. This is a prototype, so it is used here as-is,
  but it is not a basis for a commercial launch without asking APSRTC.
- Map tiles: OpenStreetMap contributors.
- Vehicle registration numbers shown on the map and in the live rows are as published
  in the live feed.

## What this does not do

- One route only. No other routes, no city-wide coverage.
- No accounts, no logins, no server of its own. It is a static page.
- No crowd or occupancy data. Nothing is reported by riders; the only live data is the
  operator's own vehicle feed.
- A stop only appears for trips whose timetable lists it. Express trips that the feed
  models with fewer stops will not show up at intermediate stops.
- A few stop coordinates sit up to ~3 km off the drawn route line, because the feed's
  stop points are village-level approximations. They are plotted where the data says.
- If the live feed stops updating, the page keeps showing the printed timetable.

## Running it

Open `index.html` in a browser, or serve the folder:

```
python3 -m http.server 8000
```

## Rebuilding the data

```
unzip data/apsrtc-gtfs.zip -d gtfs     # not included in the repo, download it from the source above
python3 build_9083.py                  # gtfs/ -> route9083.json
python3 build.py                       # route9083.json + src_template.html -> index.html
```

`src_template.html` is the readable source of the page; `index.html` is the built,
self-contained file (data inlined).
