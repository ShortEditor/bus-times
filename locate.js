/* locate.js - one place where a bus's position comes from, in a fixed order.
 *
 * Three things can say where a bus is. They are not equal, and the order never
 * changes:
 *
 *   1. live       APSRTC's own vehicle feed, when it is actually reporting that
 *                 bus. A fix up to half an hour old still counts as the feed
 *                 reporting it; it carries its age so nobody reads it as fresh.
 *   2. rider      a passenger on the bus sharing their phone's position.
 *   3. timetable  nothing is reporting the bus, so it is placed along its route
 *                 by interpolating between the printed stop times for now.
 *
 * A lower tier never masks a higher one: if the feed is reporting the bus, the
 * rider layer is ignored for it; if a rider is reporting it, the timetable is
 * only the base. When the timetable is all there is, the position is an
 * estimate and says so.
 *
 * The estimate also has to degrade honestly. Outside the trip's scheduled
 * window there is no bus to draw: before the first departure and after the
 * last arrival the resolver returns running:false with the time it next
 * departs (or when it last arrived), never a bus parked at a terminus.
 *
 * merge.js still decides live-vs-rider freshness and agreement. This module
 * adds the third tier and returns one answer the page can render without
 * knowing which of the three produced it.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./merge.js'));
  else root.BusLocate = factory(root.BusMerge);
}(typeof self !== 'undefined' ? self : this, function (M) {
  'use strict';

  var TIER = {live: 0, rider: 1, timetable: 2};
  var LIVE_HINT_MS = (M && M.RULES && M.RULES.LIVE_HINT_MS) || 30 * 60 * 1000;

  function km(a, b) {
    var la = (a[0] + b[0]) / 2;
    return Math.sqrt(Math.pow((a[0] - b[0]) * 111.32, 2) +
      Math.pow((a[1] - b[1]) * 111.32 * Math.cos(la * Math.PI / 180), 2));
  }

  /* Distance from the start of a line to every point on it, in km. */
  function cumLine(line) {
    var cum = [0], run = 0;
    for (var i = 1; i < line.length; i++) { run += km(line[i - 1], line[i]); cum.push(run); }
    return cum;
  }

  /* The point `along` km down a line. */
  function pointAt(line, cum, along) {
    if (!line || !line.length) return null;
    if (line.length === 1) return [line[0][0], line[0][1]];
    if (!(along > 0)) return [line[0][0], line[0][1]];
    var last = cum[cum.length - 1];
    if (along >= last) return [line[line.length - 1][0], line[line.length - 1][1]];
    var lo = 0, hi = cum.length - 1;
    while (lo + 1 < hi) {
      var mid = (lo + hi) >> 1;
      if (cum[mid] <= along) lo = mid; else hi = mid;
    }
    var seg = cum[hi] - cum[lo];
    var t = seg > 0 ? (along - cum[lo]) / seg : 0;
    return [line[lo][0] + t * (line[hi][0] - line[lo][0]),
            line[lo][1] + t * (line[hi][1] - line[lo][1])];
  }

  function stopAlong(dir, stopId) {
    var s = dir && dir.stops;
    if (!s) return null;
    for (var i = 0; i < s.length; i++) {
      if (s[i].id === stopId) return typeof s[i].along === 'number' ? s[i].along : null;
    }
    return null;
  }

  /* The trip's scheduled minutes at stop k, and the km mark of that stop. */
  function legOf(trip, dir, k) {
    return {
      at: trip.times[k] * 60000,
      along: stopAlong(dir, trip.stops[k])
    };
  }

  /* Where the timetable alone would put this bus, at this moment.
   *
   * Returns one of three phases:
   *   before  the trip has not left yet - no bus is drawn
   *   running between two stops - a position interpolated by scheduled time
   *   after   the trip has finished - no bus is drawn
   */
  function simulate(now, trip, dir, anchor) {
    var times = trip.times, n = times ? times.length : 0;
    var out = {
      phase: 'before', running: false, position: null,
      frac: null, leg: null, nextAt: null, endedAt: null, kph: null
    };
    if (!n || !dir) return out;

    var nowMin = (now - anchor) / 60000;
    if (nowMin < times[0]) {
      out.nextAt = anchor + times[0] * 60000;
      return out;
    }
    if (nowMin > times[n - 1]) {
      out.endedAt = anchor + times[n - 1] * 60000;
      out.phase = 'after';
      return out;
    }

    var k = 0;
    while (k < n - 2 && times[k + 1] <= nowMin) k++;
    var t0 = times[k], t1 = times[k + 1];
    var frac = t1 > t0 ? Math.max(0, Math.min(1, (nowMin - t0) / (t1 - t0))) : 0;

    var a0 = legOf(trip, dir, k).along;
    var a1 = legOf(trip, dir, k + 1).along;
    // A route from the community GTFS can arrive with no shape and every stop
    // at km 0. Then there is no distance to interpolate: the leg and the
    // fraction still say where the bus is in the list, but not on a map.
    var along = null;
    if (typeof a0 === 'number' && typeof a1 === 'number') {
      // Two stops can sit at the same km mark (a terminus pair); then the bus
      // is at that mark for the whole leg.
      along = a1 > a0 ? a0 + frac * (a1 - a0) : a0;
    }

    var cum = dir.__cum || (dir.__cum = cumLine(dir.polyline || []));
    var p = (along !== null && dir.polyline && dir.polyline.length > 1)
      ? pointAt(dir.polyline, cum, along) : null;

    out.phase = 'running';
    out.running = true;
    out.frac = frac;
    out.leg = {from: k, to: k + 1};
    out.position = { along: along, lat: p ? p[0] : null, lon: p ? p[1] : null };
    var mins = t1 - t0;
    out.kph = (mins > 0 && typeof a1 === 'number' && typeof a0 === 'number')
      ? Math.max(0, (a1 - a0) / (mins / 60)) : null;
    return out;
  }

  /* The one answer. `dec` is merge.js's decision for this trip; `sim` is only
   * consulted when that decision has no position of its own. */
  function resolve(now, trip, dir, anchor, dec, sim) {
    var d = dec || (M ? M.decide(now, {scheduled: true}) : null);
    var out = {
      tier: 'none', label: 'Not running', short: 'OFF', detail: '',
      running: false, position: null, eta: null, decision: d, simulated: false
    };

    if (d && d.position && d.setsEta) {
      var live = d.source === 'live';
      out.tier = live ? 'live' : 'rider';
      out.running = true;
      out.position = d.position;
      out.detail = d.why;
      out.ageMs = d.ageMs;
      if (live) {
        out.label = d.estimate ? 'Live ' + (M ? M.shortAgo(d.ageMs) : '') : 'Live';
        out.short = d.estimate ? 'LIVE ' + (M ? M.shortAgo(d.ageMs) : '') : 'LIVE';
      } else {
        out.label = d.riders > 1 ? d.riders + ' riders' : 'Rider';
        out.short = d.riders > 1 ? d.riders + ' RIDERS' : 'RIDER';
      }
      return out;
    }

    var s = sim || simulate(now, trip, dir, anchor);
    if (s.running) {
      out.tier = 'timetable';
      out.running = true;
      out.simulated = true;
      out.label = 'Timetable estimate';
      out.short = 'ESTIMATE';
      out.position = s.position;
      out.phase = s.phase;
      out.leg = s.leg;
      out.frac = s.frac;
      out.kph = s.kph;
      out.detail = 'Nothing is reporting this bus, so it is placed between its printed times for stops ' +
        (s.leg.from + 1) + ' and ' + (s.leg.to + 1) + '. This is an estimate from the timetable, not a live position.';
      if (d && d.why) out.decision = d;
      return out;
    }

    out.phase = s.phase;
    out.nextAt = s.nextAt;
    out.endedAt = s.endedAt;
    out.label = s.phase === 'after' ? 'Finished' : 'Not started';
    out.short = s.phase === 'after' ? 'DONE' : 'LATER';
    out.detail = s.phase === 'after'
      ? 'This service has finished for the day; its last stop was due at the printed time.'
      : 'This service has not left yet; it is due out at its printed departure time.';
    return out;
  }

  return {
    TIER: TIER,
    resolve: resolve,
    simulate: simulate,
    pointAt: pointAt,
    cumLine: cumLine,
    stopAlong: stopAlong,
    LIVE_HINT_MS: LIVE_HINT_MS
  };
}));
