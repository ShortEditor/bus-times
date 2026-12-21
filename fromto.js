/* fromto.js - from one place to another, over the whole state's timetable.
 *
 * The index (data/ft.json) carries, for every direction of every route, the
 * ordered names of the stops it calls at. That is enough to answer, without
 * fetching any timetable:
 *
 *   direct      a direction that calls at A and later at B
 *   one change  a direction to a place both routes call at, then another on to B
 *
 * Which trips actually run, and at what time, needs the route's timetable; the
 * page fetches those for the few routes that survive this filter. Nothing here
 * invents a connection: a leg exists only if the timetable lists a trip that
 * calls at both stops in that order.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.BusFromTo = factory();
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  function normalise(text) {
    return (text || '').toLowerCase()
      .replace(/[\u2013\u2014]/g, ' ')
      .replace(/[^a-z0-9 ]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  /* Turn the shipped index into something to query against. */
  function build(ft) {
    if (!ft || !ft.names || !ft.dirs) throw new Error('not a from-to index');
    var names = ft.names;
    var norm = names.map(normalise);
    var byName = new Array(names.length);
    var dirStops = new Array(ft.dirs.length);
    var dirMeta = new Array(ft.dirs.length);
    for (var d = 0; d < ft.dirs.length; d++) {
      var row = ft.dirs[d];
      dirMeta[d] = {routeIdx: row[0], dirKey: row[1]};
      dirStops[d] = row[2];
      for (var p = 0; p < row[2].length; p++) {
        var nid = row[2][p];
        if (!byName[nid]) byName[nid] = [];
        byName[nid].push([d, p]);
      }
    }
    return {names: names, norm: norm, byName: byName, dirStops: dirStops, dirMeta: dirMeta,
            version: ft.v, feedVersion: ft.feedVersion, _dirMap: new Array(ft.dirs.length)};
  }

  /* Names to offer for what the rider typed. Prefix first, then a loose match
   * on the first six letters so "Tirupati" still finds the feed's "Tirupathi",
   * then anything containing it. */
  function suggest(index, query, limit) {
    var q = normalise(query);
    limit = limit || 8;
    if (q.length < 2) return [];
    var rows = [];
    var q6 = q.length >= 6 ? q.slice(0, 6) : null;
    for (var i = 0; i < index.norm.length; i++) {
      var n = index.norm[i];
      var tier = 0;
      if (n === q) tier = 5;
      else if (n.indexOf(q) === 0) tier = 4;
      else if (wordStart(n, q)) tier = 3;
      else if (q6 && n.indexOf(q6) === 0) tier = 2;
      else if (n.indexOf(q) > 0) tier = 1;
      if (tier) rows.push([tier, (index.byName[i] || []).length, index.names[i].length, index.names[i], i]);
    }
    rows.sort(function (a, b) {
      if (b[0] !== a[0]) return b[0] - a[0];
      if (b[1] !== a[1]) return b[1] - a[1];      // busier places first
      if (a[2] !== b[2]) return a[2] - b[2];
      return a[3] < b[3] ? -1 : a[3] > b[3] ? 1 : 0;
    });
    return rows.slice(0, limit).map(function (r) { return {id: r[4], label: r[3], dirs: r[1]}; });
  }

  function wordStart(name, q) {
    var at = name.indexOf(' ' + q);
    return at >= 0;
  }

  /* Directions that call at A and later at B. */
  function direct(index, aId, bId, opts) {
    opts = opts || {};
    var limit = opts.limit || 400;
    var out = [];
    var a = index.byName[aId] || [];
    var b = index.byName[bId] || [];
    var bByDir = {};
    for (var i = 0; i < b.length; i++) {
      var d = b[i][0];
      if (!bByDir[d]) bByDir[d] = [];
      bByDir[d].push(b[i][1]);
    }
    var seen = {};
    for (var j = 0; j < a.length; j++) {
      var dir = a[j][0], posA = a[j][1];
      var after = bByDir[dir];
      if (!after) continue;
      for (var k = 0; k < after.length; k++) {
        if (after[k] <= posA) continue;
        var key = dir + ':' + posA + ':' + after[k];
        if (seen[key]) continue;
        seen[key] = 1;
        out.push({dirIdx: dir, posA: posA, posB: after[k]});
        if (out.length >= limit) return out;
      }
    }
    return out;
  }

  /* A direction to a shared stop, then another on to B. Bounded: the busiest
   * places in the state are called at by hundreds of directions, so this looks
   * at the first `maxDirs` of each side and says so rather than pretending it
   * searched everything. */
  function oneChange(index, aId, bId, opts) {
    opts = opts || {};
    var maxDirs = opts.maxDirs || 60;
    var limit = opts.limit || 40;
    var a = dirsOf(index, aId, maxDirs);
    var b = dirsOf(index, bId, maxDirs);
    var out = [];
    for (var i = 0; i < a.length; i++) {
      var aDir = a[i][0], aPos = a[i][1];
      var aStops = index.dirStops[aDir];
      for (var j = 0; j < b.length; j++) {
        var bDir = b[j][0], bPos = b[j][1];
        if (bDir === aDir) continue;
        var map = dirNameMap(index, bDir);
        var best = null;
        for (var p = aPos + 1; p < aStops.length; p++) {
          var at = map[aStops[p]];
          if (at === undefined || at >= bPos) continue;
          // go as far along the first bus as possible, then board as early as possible
          if (!best || p > best.viaPosA || (p === best.viaPosA && at < best.viaPosB)) {
            best = {viaId: aStops[p], viaPosA: p, viaPosB: at};
          }
        }
        if (!best) continue;
        out.push({aDir: aDir, aPos: aPos, bDir: bDir, bPos: bPos,
                  viaId: best.viaId, viaPosA: best.viaPosA, viaPosB: best.viaPosB});
      }
    }
    // fewest stops in total first: the shortest way round
    out.sort(function (x, y) {
      var sx = (x.viaPosA - x.aPos) + (x.bPos - x.viaPosB);
      var sy = (y.viaPosA - y.aPos) + (y.bPos - y.viaPosB);
      if (sx !== sy) return sx - sy;
      return (x.viaPosA - x.aPos) - (y.viaPosA - y.aPos);
    });
    return out.slice(0, limit);
  }

  function dirsOf(index, nameId, maxDirs) {
    var rows = index.byName[nameId] || [];
    var seen = {};
    var out = [];
    for (var i = 0; i < rows.length && out.length < maxDirs; i++) {
      if (seen[rows[i][0]]) continue;
      seen[rows[i][0]] = 1;
      out.push(rows[i]);
    }
    return out;
  }

  function dirNameMap(index, dirIdx) {
    if (index._dirMap[dirIdx]) return index._dirMap[dirIdx];
    var map = {};
    var stops = index.dirStops[dirIdx];
    for (var i = 0; i < stops.length; i++) {
      if (map[stops[i]] === undefined) map[stops[i]] = i;
    }
    index._dirMap[dirIdx] = map;
    return map;
  }

  /* The trips in one direction that call at stop A and later at stop B, with
   * minutes past midnight for each. Pure: no clock, no timezone. */
  function tripsBetween(dirData, stopIdA, stopIdB) {
    var out = [];
    (dirData.trips || []).forEach(function (trip) {
      var ia = trip.stops.indexOf(stopIdA);
      if (ia < 0) return;
      var ib = trip.stops.indexOf(stopIdB);
      if (ib < 0 || ib <= ia) return;
      out.push({tripId: trip.id, idxA: ia, idxB: ib,
                departMin: trip.times[ia], arriveMin: trip.times[ib],
                rideMin: trip.times[ib] - trip.times[ia],
                stops: ib - ia});
    });
    out.sort(function (x, y) { return x.departMin - y.departMin; });
    return out;
  }

  return {build: build, normalise: normalise, suggest: suggest, direct: direct,
          oneChange: oneChange, tripsBetween: tripsBetween, dirsOf: dirsOf};
}));
