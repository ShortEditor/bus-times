/* merge.js - how a bus's times are decided when the sources disagree.
 *
 * Three sources describe a bus, and they are not equally good:
 *
 *   live       the bus's own GPS, through the vehicle feed
 *   rider      a passenger's phone, sharing the ride
 *   timetable  the printed APSRTC timetable
 *
 * The rules, in the order the code applies them:
 *
 *  1. The timetable is the base layer. It says which trips exist. Nothing else
 *     can put a bus on the road: a rider report is only ever attached to a trip
 *     the timetable already lists, so no report can invent one.
 *  2. A live position under 60 seconds old sets the times on its own. Older than
 *     that it cannot stand alone: it becomes an estimate that carries its own
 *     age, it loses to any fresher source, and the printed time stays beside it.
 *     (APSRTC's feed refreshes a bus every ten minutes or so, so on this data
 *     nearly every live position is an estimate. A minute-old fix is the
 *     exception, not the rule; refusing every fix older than a minute would
 *     leave the whole state with no live times at all. Past half an hour a fix
 *     is dropped and the bus falls to the rider layer, then the timetable.)
 *  3. A rider report beats the timetable for late or gone. A rider's phone sends
 *     every 30 seconds, so 90 seconds of silence means they have stopped
 *     contributing; inside ten minutes their report is still evidence that the
 *     bus was there, but it no longer sets the times.
 *  4. When sources disagree, freshness decides first, then rank: a fresh live
 *     position beats a rider report, and a rider report beats the timetable.
 *  5. Two independent riders inside ten minutes outrank one. Two riders on the
 *     same bus confirm each other; two riders in different places are not
 *     describing one bus, and the freshest one is used.
 *
 * `decide()` returns which source won, whether it sets the times, and the
 * position to draw the bus from. Everything in the UI takes its wording from
 * `label()` and `explain()` here, so the page and the About page cannot drift
 * from the code that actually decides.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.BusMerge = factory();
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var RULES = {
    LIVE_FRESH_MS: 60 * 1000,        // under a minute: sets the times on its own
    LIVE_HINT_MS: 30 * 60 * 1000,    // up to half an hour: an estimate carrying its age
    RIDER_ALIVE_MS: 90 * 1000,       // three missed sends at 30 s
    RIDER_RECENT_MS: 10 * 60 * 1000, // still evidence, but no longer a position
    RIDER_DISAGREE_KM: 3
  };

  var TIER = {live: 0, rider: 1, estimate: 2, hintRider: 3, timetable: 4};

  function km(a, b) {
    var la = (a[0] + b[0]) / 2;
    return Math.sqrt(Math.pow((a[0] - b[0]) * 111.32, 2) +
      Math.pow((a[1] - b[1]) * 111.32 * Math.cos(la * Math.PI / 180), 2));
  }

  function ageOf(now, ts) {
    return typeof ts === 'number' && isFinite(ts) ? Math.max(0, now - ts) : null;
  }

  function median(values) {
    var v = values.filter(function (x) { return typeof x === 'number' && isFinite(x); }).sort(function (a, b) { return a - b; });
    if (!v.length) return null;
    var mid = Math.floor(v.length / 2);
    return v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2;
  }

  function ago(ms) {
    if (ms === null || ms === undefined) return 'a while ago';
    var s = Math.round(ms / 1000);
    if (s < 10) return 'just now';
    if (s < 100) return s + ' seconds ago';
    return Math.round(s / 60) + ' min ago';
  }

  function duration(ms) {
    if (ms === null || ms === undefined) return 'a while';
    var s = Math.round(ms / 1000);
    if (s < 100) return s + ' seconds';
    return Math.round(s / 60) + ' min';
  }

  function shortAgo(ms) {
    if (ms === null || ms === undefined) return '';
    var s = Math.round(ms / 1000);
    if (s < 45) return 'now';
    if (s < 100) return s + 's';
    return Math.round(s / 60) + 'm';
  }

  /* Which rider reports still count, and where they put the bus. */
  function riderSummary(riders, now) {
    var alive = [], recent = [];
    (riders || []).forEach(function (r) {
      if (!r || typeof r.ts !== 'number') return;
      var age = now - r.ts;
      if (age > RULES.RIDER_RECENT_MS) return;          // too old to mean anything
      if (age <= RULES.RIDER_ALIVE_MS) alive.push(r);
      else recent.push(r);
    });

    var out = {alive: alive, recent: recent, count: alive.length + recent.length,
               position: null, confidence: 'none', spreadKm: 0, newest: null};

    var pool = alive.length ? alive : recent;
    if (!pool.length) return out;

    pool.sort(function (a, b) { return a.ts - b.ts; });
    out.newest = pool[pool.length - 1];

    var spread = 0;
    for (var i = 0; i < alive.length; i++) {
      for (var j = i + 1; j < alive.length; j++) {
        spread = Math.max(spread, km([alive[i].lat, alive[i].lon], [alive[j].lat, alive[j].lon]));
      }
    }
    out.spreadKm = spread;

    var use = alive.length ? alive : [out.newest];
    var agree = alive.length > 1 && spread <= RULES.RIDER_DISAGREE_KM;
    if (alive.length > 1 && !agree) use = [out.newest];   // they are not on one bus

    var alongs = use.map(function (r) { return r.along; });
    var kphs = use.map(function (r) { return r.kph; });
    var lat, lon;
    if (agree) {
      lat = use.reduce(function (s, r) { return s + r.lat; }, 0) / use.length;
      lon = use.reduce(function (s, r) { return s + r.lon; }, 0) / use.length;
    } else {
      lat = use[use.length - 1].lat;
      lon = use[use.length - 1].lon;
    }

    out.position = {
      along: median(alongs), lat: lat, lon: lon, kph: median(kphs) || 0,
      fixTs: Math.min.apply(null, use.map(function (r) { return r.fixTs || r.ts; })),
      riders: use.length
    };

    if (alive.length > 1 && !agree) out.confidence = 'riders-disagree';
    else if (out.count > 1) out.confidence = 'two-riders';
    else out.confidence = 'one-rider';
    return out;
  }

  /* The decision for one trip, at one moment.
   *
   * evidence = {
   *   scheduled: true,                       // the timetable lists this trip
   *   live: {fixTs, along, lat, lon, kph}|null,
   *   riders: [{session, ts, fixTs, along, lat, lon, kph}]
   * }
   */
  function decide(now, evidence) {
    var ev = evidence || {};
    var out = {
      source: 'timetable', setsEta: false, estimate: false, hint: false,
      confidence: 'printed', position: null, ageMs: null, riders: 0, why: '', also: null
    };

    if (ev.scheduled !== true) {
      out.why = 'the timetable does not list this trip, so no report can put a bus on it';
      return out;
    }

    var live = ev.live && typeof ev.live.fixTs === 'number' ? ev.live : null;
    var liveAge = live ? ageOf(now, live.fixTs) : null;
    var riders = riderSummary(ev.riders, now);

    var liveTier = liveAge === null ? null
      : (liveAge <= RULES.LIVE_FRESH_MS ? TIER.live
        : (liveAge <= RULES.LIVE_HINT_MS ? TIER.estimate : null));
    var riderTier = riders.alive.length ? TIER.rider
      : (riders.recent.length ? TIER.hintRider : null);

    if (liveTier === TIER.live) {
      out.source = 'live'; out.setsEta = true; out.confidence = 'authoritative';
      out.position = live; out.ageMs = liveAge; out.riders = riders.count;
      out.why = 'the bus reported its own position ' + ago(liveAge) +
        ', inside the minute that lets it set the times on its own';
      if (riderTier !== null) out.also = {source: 'rider', ageMs: now - riders.newest.ts};
      return out;
    }
    if (riderTier === TIER.rider) {
      out.source = 'rider'; out.setsEta = true; out.riders = riders.alive.length;
      out.confidence = riders.confidence;
      out.position = riders.position;
      out.ageMs = now - riders.newest.ts;
      out.why = out.confidence === 'riders-disagree'
        ? 'two riders are ' + riders.spreadKm.toFixed(1) + ' km apart, so the freshest one is used, and a rider report outranks the timetable'
        : (riders.alive.length > 1
          ? 'two riders on this bus agree, and a rider report outranks the timetable'
          : 'one rider is sharing this bus, and a rider report outranks the timetable');
      if (liveTier === TIER.estimate) out.also = {source: 'live', ageMs: liveAge};
      return out;
    }
    if (liveTier === TIER.estimate) {
      out.source = 'live'; out.setsEta = true; out.estimate = true;
      out.confidence = 'estimate';
      out.position = live; out.ageMs = liveAge;
      out.why = 'the last live position is ' + duration(liveAge) + ' old, so these times are an estimate from it, ' +
        'and the printed time stands beside them';
      if (riderTier !== null) out.also = {source: 'rider', ageMs: now - riders.newest.ts};
      return out;
    }
    if (riderTier === TIER.hintRider) {
      out.source = 'rider'; out.hint = true; out.riders = riders.count;
      out.confidence = riders.confidence;
      out.ageMs = now - riders.newest.ts;
      out.why = 'the last rider report is ' + duration(out.ageMs) +
        ' old, so it says the bus was there but no longer sets the times';
      return out;
    }
    out.why = 'no live position and no rider report for this trip, so the printed timetable stands';
    return out;
  }

  /* The short tag the page puts next to a bus. */
  function label(decision) {
    if (!decision) return 'Scheduled';
    if (decision.source === 'live') {
      if (decision.confidence === 'authoritative') return 'Live';
      if (decision.estimate) return 'Live ' + shortAgo(decision.ageMs);
      return 'No update';
    }
    if (decision.source === 'rider') {
      if (decision.confidence === 'riders-disagree') return '2 riders?';
      if (decision.riders > 1) return decision.setsEta ? '2 riders' : decision.riders + ' riders';
      return '1 rider';
    }
    return 'Scheduled';
  }

  /* One plain sentence, for the card and for the About page. */
  function explain(decision) {
    if (!decision) return 'Times come from the printed timetable.';
    return decision.why;
  }

  return {RULES: RULES, decide: decide, label: label, explain: explain,
          riderSummary: riderSummary, ageOf: ageOf, median: median, shortAgo: shortAgo, duration: duration};
}));
