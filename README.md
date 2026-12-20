# Bus times · one APSRTC route, live

A prototype bus tracker for Andhra Pradesh. One route, one page: pick a stop on
**route 9083, Tirupati – Vijayawada**, and watch the buses that are actually running
come down the list of stops towards it.

- **The main view is the route itself.** Every stop the bus calls at is a row down
  the page, in order, with its time on the right. The bus is drawn as a marker
  sitting on the line between the two stops it is currently between, so you can see
  where it is and how many stops away yours is without reading a map.
- **Delays sit on the stops, not in a corner.** Each stop the bus has not reached
  yet carries its own expected time and, where it is running behind or ahead, a
  `+8 min` / `−5 min` against the printed time.
- **Timetable first.** The whole schedule for the route is baked into `index.html`,
  so the page is useful with no signal and no crowd.
- **Live layer on top.** Bus positions come from a live vehicle feed, refreshed every
  20 seconds. A tracked bus shows a **LIVE** tag, its registration, the distance to
  the next stop and how old its last fix is; a bus with no live position shows a
  **SCHEDULED** tag and printed times only.
- **A rider can report a bus that does not report itself.** Buses with no live position
  carry an **I'm on this bus** button: tap it and your phone's position becomes that
  bus's position, labelled **RIDER-REPORTED**, until you tap off.
- **The map is still there**, on the second tab, with every tracked bus on the route.

## Why this route

Route 9083 runs Tirupati – Vijayawada through Renigunta, Srikalahasti, Nellore, Ongole
and Guntur — about 420 km, 64 trips a day, and most trips list 10–21 intermediate
stops. It is the corridor out of Tirupati that actually has buses running at any hour
(long-distance services run overnight), and it is one of the busiest routes in the live
feed: 15–17 tracked buses are on it at most times of day.

Stops near Tirupati on this route: Tirupathi (the bus stand), Opp.Bliss Hotel,
Auto Nagar-Tpt, Krishna Teja Colleges, Renigunta-Khader Basha Circle,
Renigunta RTO Check Post.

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

Most APSRTC buses on this route never appear in the vehicle feed. For those, a rider
who is on the bus can stand in for the tracker:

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
(`broker.emqx.io`) over WebSocket, one retained message per ride. That means the
position of a rider who is sharing is visible to anyone who subscribes to the topic,
and anyone can publish to it. That is acceptable for a prototype and not for a
commercial launch without a server of its own and an authenticated publisher.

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
- Vehicle registration numbers shown on the map and in the list are as published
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
- The feed's own idea of a trip's progress is trusted over the drawn geometry: if a
  bus reports the next stop as Guntur while sitting at Chilakaluripet, the marker goes
  where the sequence says and the distance shown is the real one.
- If the live feed stops updating, the page keeps showing the printed timetable.
- A rider report is only as good as the phone sending it, and it is not authenticated.
- To report a bus you have to select it first, so the bus must still be ahead of the
  stop you have chosen. A rider who opens the page hours into the journey should pick a
  stop ahead of them to find their bus.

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
