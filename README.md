# Bus times · every APSRTC route, live

A bus tracker for Andhra Pradesh. Say where you are and where you are going, and
see the buses that actually connect the two, out of 5,091 routes and 54,812 trips a
day. Then open the one you are on and watch it come down the list of stops towards you.

- **From and to first.** Type two places (`Tirupathi`, `Vijayawada`) and pick them from
  the list. The app answers with the routes that call at the first and then the second,
  nearest departure first: the route number, the next departure, the arrival, how long
  the ride takes, and whether that bus is tracked, reported by a rider, or only printed.
  No direct bus means it says so; one change is offered with both legs named.
- **The route view is the second way in**, for people who know their route. Search by
  number (`9083`) or by two places, and the page becomes that route.
- **The main view is the route itself.** Every stop the bus calls at is a row down
  the page, in order, with its time on the right. The bus is drawn as a marker
  sitting on the line between the two stops it is currently between, so you can see
  where it is and how many stops away yours is without reading a map.
- **Every bus says where its position came from.** `LIVE` (the bus's own tracker),
  `LIVE 11m` (its last fix, with its age), `1 RIDER` / `2 RIDERS` (a phone on the bus),
  or `ESTIMATE` (placed by the timetable, drawn with a dashed marker). See
  [Where a bus's position comes from](#where-a-buss-position-comes-from).
- **A rider can stand in for a dead tracker.** Any route, any bus: tap **I'm on this
  bus** and your phone's position becomes that bus's position for everyone looking at
  the route, until you tap off. Several riders on one bus are combined.
- **Timetable first.** The whole schedule for a route arrives in one small fetch, so
  the page is useful with no signal and no crowd.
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
data/ft.json                   the from-and-to index: every direction's ordered stop names,
                               interned into one table (786 KB, about 230 KB gzipped)
```

A bundle's number is a pure function of the route id, so a deep link needs no lookup:
the page computes the bundle, fetches it and picks the route out. One bundle is fetched
only when a route in it is opened, and `data/index.json` only when the search box is
opened. Opening the page costs about 12 KB plus the live feed.

Routes travel in bundles rather than one file each because Vercel's free plan refuses a
deployment of more than 5,000 files, and one file per route would be 5,091.

`data/ft.json` is what makes the from-and-to search possible without downloading the
state: 116,074 stop rows as name ids, grouped by direction, so "which routes call at A
and then at B" is a set intersection in the browser. It is fetched the first time the
search is opened and never for the route view, which is why the route view still costs
about 12 KB.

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

## Where a bus's position comes from

One resolver, `locate.js`, answers that for every bus the page draws, and every answer
carries its tier. The order is fixed:

1. **`live` - APSRTC's own vehicle feed**, when it is reporting that bus.
2. **`rider` - a passenger on the bus**, when the feed has nothing for it.
3. **`timetable` - the printed timetable**, when neither exists: the bus is placed
   between the two stops it should be between, in proportion to the printed times.

A lower tier never masks a higher one. `merge.js` decides freshness and agreement
between live and rider (`merge.test.cjs`); `locate.js` adds the third tier and the
honest edges (`locate.test.cjs`); `about.html` says the same thing to a reader.

### The rules

1. **The timetable is the base layer.** It decides which trips exist. A rider report is
   only ever attached to a trip the timetable lists, so no report can invent a trip.
2. **A live position under 60 seconds old sets the times on its own.**
3. **A live position up to half an hour old still counts as the feed reporting the bus**,
   but it cannot stand alone: it becomes an estimate carrying its age (`LIVE 11m`), it
   loses to anything fresher, and the printed time stays beside it. Past half an hour
   the fix is dropped and the bus falls to the next tier.
4. **A rider report beats the timetable** for late or gone.
5. **A rider stops contributing when they stop sending.** The phone sends every 30 s, so
   90 s of silence means they are out; inside ten minutes the report is still evidence
   that the bus was there, but it no longer sets the times.
6. **Freshness decides first, then rank**: fresh live > live rider > estimate from an
   older live fix > recent-but-silent rider > timetable.
7. **Two independent riders inside ten minutes outrank one.** Their positions are
   combined (median along the route). Two riders more than 3 km apart are not describing
   one bus, so the freshest one is used and the card says so.
8. **With neither live nor rider, the timetable estimate moves the bus.** It sits between
   the stop it should have left and the next one, by the fraction of the printed time
   between them, and it moves as the clock moves. It is drawn with a dashed marker and
   labelled `ESTIMATE`, never `LIVE`.
9. **The estimate degrades honestly.** Before the first departure and after the last
   arrival no bus is drawn: the page says the service has not started, or has finished
   for the day, with the time it next leaves or last arrived.

### Why the estimate tier exists

The rule says a live position under a minute old sets the times. APSRTC's feed does not
work at that speed: across the 3,164 vehicles in one snapshot tonight, the median fix was
**11 minutes** old and **none** was under a minute. Applied literally, rule 2 would leave
every bus in the state with printed times and no live layer at all. So a fix up to half an
hour old is shown as an estimate that carries its age, loses to any fresher source, and
keeps the printed time beside it. If the operator's feed gets faster, the green `LIVE` tag
comes back on its own.

## Rider-reported buses

Most APSRTC buses never appear in the vehicle feed. For those, riders who are on the
bus stand in for the tracker:

- Select the bus you are on (it is in the list at your stop before it leaves), tap
  **I'm on this bus**, and allow location. From then on your phone's position is that
  bus's position for anyone looking at that route, on any of the 5,091 routes.
- It works for several riders at once. Each phone publishes under its own session on a
  topic tree per route, and the page combines the positions of every rider still sending
  on that trip. Two riders agreeing is marked `2 RIDERS`; one is `1 RIDER`.
- Nothing is shared until you tap, only a position and a trip id are sent, and it stops
  the moment you tap **Tap off**. The phone re-sends every 30 seconds, and a rider who
  has not sent for 90 seconds stops contributing. If the tab is closed or crashes, the
  broker's own will message clears the retained report.
- The page asks for a screen wake lock while sharing, so the phone keeps sending for the
  length of the ride. Keep the page open.
- There are no accounts. A report is a position and a trip id.

How it travels with no server: the page publishes to a public MQTT broker
(`broker.emqx.io`) over WebSocket, one retained message per ride, under a topic tree per
route. That means the position of a rider who is sharing is visible to anyone who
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
python3 build_ft.py                    # data/ -> data/ft.json (the from-and-to index)
python3 build.py                       # src_template.html -> index.html
node test.cjs                          # checks every route file against the feed counts
node fromto.test.cjs                   # checks the from-and-to search against that index
node merge.test.cjs                    # checks the merge rules
```

`build_all.py` takes about a minute and caches the simplified route lines in
`/tmp/polys.cache.json`; delete that file to rebuild them from the feed. `build_ft.py`
takes two seconds and reads the route bundles, not the feed, so it works on a checkout
with no `gtfs/`.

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
  Two tabs on one phone count as two riders.
- **The live feed is about six minutes old at the source** (median 5 min 44 s), so most
  live positions are estimates rather than authoritative, and the estimate is derived
  from where the bus was, not where it is: it reads a little late.
- **A stop is only served by the trips whose timetable lists it.** Express trips list
  fewer stops, so a village stop may be served by two of a route's thirty-six trips.
- **Some community-feed trips time a long run faster than a bus can go.** A one-change
  leg the timetable times above 80 km/h is refused rather than shown.
- The one-change search looks at the first 60 directions from each end, not all 8,749,
  and it does not consider two changes.
- To report a bus you have to select it first, so the bus must still be ahead of the
  stop you have chosen.

## Running it

Serve the folder, because the page fetches its route files:

```
python3 -m http.server 8000
```

A deep link works: `?route=9083-tirupathi-vijayawada`.
