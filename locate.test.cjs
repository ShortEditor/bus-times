/* locate.test.cjs - the three tiers, in order, and the honest edges. */
const assert = require('assert');
const L = require('./locate.js');
const M = require('./merge.js');

let checks = 0;
function ok(name, cond, extra) {
  checks++;
  if (!cond) { console.error('FAIL: ' + name, extra === undefined ? '' : extra); process.exitCode = 1; }
}

const anchor = Date.UTC(2026, 11, 23, 0, 0, 0) - 5.5 * 3600 * 1000; // IST midnight
const at = (mins) => anchor + mins * 60000;

const dir = {
  headsign: 'B',
  stops: [
    { id: 's1', name: 'A', lat: 0, lon: 0, along: 0 },
    { id: 's2', name: 'B', lat: 0, lon: 0.5, along: 50 },
    { id: 's3', name: 'C', lat: 0, lon: 1.0, along: 100 }
  ],
  polyline: [[0, 0], [0, 1]],
  trips: []
};
const trip = { id: 'T1', stops: ['s1', 's2', 's3'], times: [600, 660, 720] }; // 10:00, 11:00, 12:00

/* --- the timetable tier --- */
let sim = L.simulate(at(630), trip, dir, anchor);      // 10:30, halfway
ok('mid-leg is running', sim.running && sim.phase === 'running', sim);
ok('mid-leg is halfway', Math.abs(sim.position.along - 25) < 0.001, sim.position);
ok('mid-leg fraction', Math.abs(sim.frac - 0.5) < 0.001, sim.frac);
ok('mid-leg point is on the line between the stops', sim.position.lat !== null && sim.position.lon > 0.2 && sim.position.lon < 0.25, sim.position);

sim = L.simulate(at(540), trip, dir, anchor);          // 09:00
ok('before departure is not running', sim.running === false && sim.phase === 'before', sim);
ok('before departure names the next departure', sim.nextAt === at(600), sim.nextAt);

sim = L.simulate(at(760), trip, dir, anchor);          // 12:40
ok('after arrival is not running', sim.running === false && sim.phase === 'after', sim);
ok('after arrival names the end', sim.endedAt === at(720), sim.endedAt);

/* --- tier order --- */
const freshLive = { fixTs: at(629), along: 10, lat: 0, lon: 0.1, kph: 40 };
let dec = M.decide(at(630), { scheduled: true, live: freshLive, riders: [] });
let res = L.resolve(at(630), trip, dir, anchor, dec);
ok('fresh live wins', res.tier === 'live' && res.short === 'LIVE', res);
ok('fresh live keeps its own position', Math.abs(res.position.along - 10) < 0.001, res.position);

const recentLive = { fixTs: at(610), along: 10, lat: 0, lon: 0.1, kph: 40 }; // 20 min old
dec = M.decide(at(630), { scheduled: true, live: recentLive, riders: [] });
res = L.resolve(at(630), trip, dir, anchor, dec);
ok('a twenty-minute-old fix is still the feed reporting the bus', res.tier === 'live' && res.estimate !== false, res);
ok('and it carries its age', /LIVE 20m/.test(res.short), res.short);

const oldLive = { fixTs: at(585), along: 10, lat: 0, lon: 0.1, kph: 40 }; // 45 min old
dec = M.decide(at(630), { scheduled: true, live: oldLive, riders: [] });
res = L.resolve(at(630), trip, dir, anchor, dec);
ok('a fix older than half an hour falls through to the timetable', res.tier === 'timetable' && res.simulated, res);
ok('the timetable estimate still moves', res.running && Math.abs(res.position.along - 25) < 0.001, res.position);
ok('the estimate says it is an estimate', /estimate from the timetable/i.test(res.detail), res.detail);

const rider = { session: 'r1', ts: at(629), fixTs: at(629), along: 40, lat: 0, lon: 0.4, kph: 35 };
dec = M.decide(at(630), { scheduled: true, live: null, riders: [rider] });
res = L.resolve(at(630), trip, dir, anchor, dec);
ok('a rider beats the timetable', res.tier === 'rider' && res.short === 'RIDER', res);
ok('the rider position is used', Math.abs(res.position.along - 40) < 0.001, res.position);

dec = M.decide(at(630), { scheduled: true, live: null, riders: [] });
res = L.resolve(at(630), trip, dir, anchor, dec);
ok('nothing reporting, inside the window: timetable estimate', res.tier === 'timetable' && res.running, res);

dec = M.decide(at(540), { scheduled: true, live: null, riders: [] });
res = L.resolve(at(540), trip, dir, anchor, dec);
ok('nothing reporting, before the window: not running', res.tier === 'none' && !res.running && res.phase === 'before', res);

dec = M.decide(at(760), { scheduled: true, live: null, riders: [] });
res = L.resolve(at(760), trip, dir, anchor, dec);
ok('nothing reporting, after the window: not running', res.tier === 'none' && !res.running && res.phase === 'after', res);

/* a live bus is never replaced by the timetable even at the window edge */
dec = M.decide(at(721), { scheduled: true, live: { fixTs: at(720), along: 99, lat: 0, lon: 0.99, kph: 30 }, riders: [] });
res = L.resolve(at(721), trip, dir, anchor, dec);
ok('live at the window edge stays live', res.tier === 'live', res);

/* --- geometry helpers --- */
const cum = L.cumLine([[0, 0], [0, 1]]);
const mid = L.pointAt([[0, 0], [0, 1]], cum, cum[cum.length - 1] / 2);
ok('pointAt interpolates the line', Math.abs(mid[1] - 0.5) < 0.001, mid);

console.log((process.exitCode ? 'FAILED' : 'OK') + ' — ' + checks + ' checks');
