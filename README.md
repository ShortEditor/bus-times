# Bus times · every APSRTC route, live

A bus tracker for Andhra Pradesh. Pick any APSRTC route — 5,091 of them — and
watch the buses that are actually running come down the list of stops towards yours.

- **Pick a route, then the page is about that route.** Search by number (`9083`) or
  by two places (`Tirupati Vijayawada`). A route's timetable is fetched when you open
  it, so the page never downloads the state.
- **The main view is the route itself.** Every stop the bus calls at is a row down
  the page, in order, with its time on the right. The bus is drawn as a marker
  sitting on the line between the two stops it is currently between, so you can see
  where it is and how many stops away yours is without reading a map.
- **Delays sit on the stops, not in a corner.** Each stop the bus has not reached
  yet carries its own expected time and, where it is running behind or ahead, a
  `+8 min` / `−5 min` against the printed time.
- **Timetable first.** The whole schedule for the chosen route arrives in one small
  fetch, so the page is useful with no signal and no crowd.
- **Live layer on top.** Bus positions come from a live vehicle feed, refreshed every
  20 seconds. A tracked bus shows a **LIVE** tag, its registration, the distance to
  the next stop and how old its last fix is; a bus with no live position shows a
  **SCHEDULED** tag and printed times only.
- **A rider can report a bus that does not report itself.** Buses with no live position
  carry an **I'm on this bus** button: tap it and your phone's position becomes that
  bus's position, labelled **RIDER-REPORTED**, until you tap off.
- **The map is still there**, on the second tab, with every tracked bus on the route.

## What it covers

| | In the GTFS feed | In this app |
|---|---|---|
| Routes | 5,095 | **5,091** |
| Trips a day | 54,812 | **54,812** |
| Stop-time rows | 615,001 | 613,338 |
| Stops | 11,156 | 11,108 |
| Directions | — | 8,749 |
| Routes with a drawn line | — | 4,628 |

The four routes the feed lists with no trips at all are the only ones missing. Every
trip in the feed is here. Routes are corridors as the feed defines them (every service
between the same two termini); `route_short_name` is the most common service number on
that corridor, which is why one number can appear on several routes with different ends.

## How the data is laid out

```
data/index.json                5,091 routes: number, name, id, trips a day, kind (96 KB gzipped)
data/manifest.json             the counts above, for the build check
data/p/<xxxx>.json             1,009 bundles of about five routes: stops, both directions,
                               timetables, drawn line (~50 KB, about 12 KB gzipped)
```

A bundle's number is a pure function of the route id, so a deep link needs no lookup:
the page computes the bundle, fetches it and picks the route out. One bundle is fetched
only when a route in it is opened, and `data/index.json` only when the search box is
opened. Opening the page costs about 12 KB plus the live feed.

Routes travel in bundles rather than one file each because Vercel's free plan refuses a
deployment of more than 5,000 files, and one file per route would be 5,091.

Each route file keeps the shape the page reads: `route`, `feedVersion`, `dirs`. A
direction carries its headsign, its ordered stops (with `along` = km from the start of
the line and `offKm` = how far the stop point sits off the line), the drawn line, and
every trip in that direction with its stop sequence and minutes-past-midnight times.

## How the live part works

- Every 20 seconds the page reads the vehicle-position feed and keeps only vehicles
  whose trip belongs to this route.
- Each vehicle carries its trip id and current stop sequence, so the page knows which
  trip it is running, which stop it is heading for, and — with the trip's shape and the
  bus's position — how far between two stops it is.
- **The marker** sits between the stop it has just left and the stop it is heading for,
  placed by projecting its position onto the route line.
- **The times.** The next stop's time comes from the distance left along the route
  divided by the speed the bus is actually reporting (a 38 km/h default when the feed
  reports a stopped or missing speed). Every stop after that is that stop's printed
  time shifted by how early or late the bus will be at the next one. A single speed
  extrapolated 200 km down the road drifts badly; the timetable's own intervals between
  stops do not. A bus standing at a stop is not predicted to leave before its printed
  departure.
- **Printed times are dated properly.** The feed reuses trip ids daily, and a trip's
  times can run past 24:00 (a 22:00 departure that arrives at 07:50 is written 31:50).
  The page anchors each trip to the day that puts it nearest the clock, so an overnight
  bus shows today's times, not yesterday's.
- Buses that have already passed your stop stay in the list above the marker, greyed
  out, so the journey reads top to bottom.
- If the feed is down, or nothing is tracked on this route, the page says so and shows
  the printed timetable with no marker.

## Rider-reported buses

Most APSRTC buses never appear in the vehicle feed. For those, a rider who is on the
bus can stand in for the tracker:

- Select the bus you are on (it is in the list at your stop before it leaves), tap
  **I'm on this bus**, and allow location. From then on your phone's position is that
  bus's position: people waiting at stops ahead see it on the same stop list, with its
  distance, its ETA and its times, tagged **RIDER-REPORTED**.
- Nothing is shared until you tap, only your position is sent, and only while sharing
  is on. It stops the moment you tap **Tap off**.
- It also stops by itself: the page republishes every 12 seconds, and a report that has
  not been refreshed for 3 minutes disappears. If the tab is closed or crashes, the
  broker's own will message clears the retained report.
- There are no accounts. A report is a position and a trip id.

The three levels of truth are always distinguishable: **LIVE** (the bus's own tracker),
**RIDER-REPORTED** (a rider's phone), and **SCHEDULED** (the printed timetable). A bus
the feed does track always wins over a rider report for the same trip.

How it travels with no server: the page publishes to a public MQTT broker
(`broker.emqx.io`) over WebSocket, one retained message per ride, under a topic tree
per route. That means the position of a rider who is sharing is visible to anyone who
subscribes to the topic, and anyone can publish to it. That is acceptable for a
prototype and not for a commercial launch without a server of its own and an
authenticated publisher.

## Data and attribution

- **Timetable**: the APSRTC GTFS feed from `github.com/reclaimchennai/apsrtc`
  (`data/apsrtc-gtfs.zip`), feed version 202611111411, published under the
  **Open Database License (ODbL 1.0)**. Routes, trips, stops, stop times and shapes are
  used unmodified apart from the shaping described below. Attribution: *reclaim.city —
  github.com/reclaimchennai/apsrtc*. Any reuse of `data/` must keep that attribution
  and the ODbL share-alike terms.
- **Live positions**: `maps.reclaim.city/apsrtc/rt/vehicle_positions.json`, a volunteer
  republication of APSRTC's own vehicle tracking, decoded to GTFS-Realtime. The source
  states **no licence** for this data. This is a prototype, so it is used here as-is,
  but it is not a basis for a commercial launch without asking APSRTC.
- Map tiles: OpenStreetMap contributors.
- Vehicle registration numbers shown on the map and in the list are as published
  in the live feed.

## Building the timetable

```
curl -LO https://github.com/reclaimchennai/apsrtc/raw/main/data/apsrtc-gtfs.zip
unzip data/apsrtc-gtfs.zip -d gtfs     # gtfs/ is not in this repo
python3 build_all.py                   # gtfs/ -> data/
python3 build.py                       # src_template.html -> index.html
node test.cjs                          # checks every route file against the feed counts
```

`build_all.py` takes about a minute and caches the simplified route lines in
`/tmp/polys.cache.json`; delete that file to rebuild them from the feed.

Three shaping decisions worth knowing:

- **Stop order comes from the timetable, not the drawn line.** Every trip contributes
  "stop a comes before stop b" edges and a topological sort settles the order, breaking
  ties and cycles by how far along the drawn line each stop sits. Ordering stops by
  where they project onto the road put 6,109 trips out of order; normalising each stop's
  position by trip length scrambled express against stopping services. 156 trips
  (0.3%) still disagree, because the feed genuinely orders them differently.
- **A stop point more than 25 km off its own line is dropped from that direction.**
  That is a wrong coordinate, not a coarse road: route 9083 lists a second "Kavali"
  400 km away. It removes 998 of 116,074 stop rows (0.9%); 93% of stop points sit
  within 1 km of their line.
- **A stop with no time is interpolated**, not dropped: GTFS leaves non-timepoint stops
  blank. Dropping those trips lost 287 trips and 34 whole routes.
- **Times that cross midnight are unwrapped** where the feed writes `00:10` instead of
  `24:10`, so a trip's times only ever move forward.

## What this does not do

- **462 routes have no drawn line.** The community (Neo2308) part of the feed has no
  shapes, so those routes show their stops and times and their map tab is empty.
- **156 trips (0.3% of 54,812) list their stops in an order the drawn line does not
  follow**, because the feed itself orders them differently. They still show times in
  their own order; the marker on the map is the part that is approximate.
- **4,774 stop points (4% of 116,074) sit more than 5 km off their own route line**, for
  the same reason: village-level stop points on a road the line took differently. They
  are plotted where the feed puts them.
- **The live feed is 2.6 MB per poll** (398 KB gzipped) because it carries every bus in
  the state and the page has to filter it in the browser. That is the app's biggest
  data cost on mobile, and it is the next thing worth fixing.
- One calendar (`daily`): the feed does not separate services that skip days, so a
  Sunday timetable is not modelled.
- No accounts, no logins, no server of its own. It is a static page.
- No crowd or occupancy data.
- A stop only appears for trips whose timetable lists it. Express trips that the feed
  models with fewer stops will not show up at intermediate stops.
- The feed's own idea of a trip's progress is trusted over the drawn geometry: if a
  bus reports the next stop as Guntur while sitting at Chilakaluripet, the marker goes
  where the sequence says and the distance shown is the real one.
- A rider report is only as good as the phone sending it, and it is not authenticated.
- To report a bus you have to select it first, so the bus must still be ahead of the
  stop you have chosen.

## Running it

Serve the folder, because the page fetches its route files:

```
python3 -m http.server 8000
```

A deep link works: `?route=9083-tirupathi-vijayawada`.
