// Checks the merge rules in merge.js.  node merge.test.cjs
const M = require('./merge.js');
const R = M.RULES;
let fails = 0, checks = 0;
function ok(cond, msg) {
  checks++;
  if (!cond) { fails++; console.log('FAIL ' + msg); }
}
function eq(got, want, msg) { ok(got === want, msg + ' (got ' + JSON.stringify(got) + ', want ' + JSON.stringify(want) + ')'); }

const NOW = 1766300000000;              // an arbitrary fixed moment
const live = (ageMs, along) => ({fixTs: NOW - ageMs, along: along || 10, lat: 15.9, lon: 78.1, kph: 40});
const rider = (session, ageMs, along, lat, lon) => ({
  session: session, ts: NOW - ageMs, fixTs: NOW - ageMs,
  along: along === undefined ? 10 : along,
  lat: lat === undefined ? 15.9 : lat, lon: lon === undefined ? 78.1 : lon, kph: 38
});
const ev = (o) => Object.assign({scheduled: true, live: null, riders: []}, o);

// 1. the timetable is the base layer
let d = M.decide(NOW, ev({}));
eq(d.source, 'timetable', 'nothing known falls back to the timetable');
eq(d.setsEta, false, 'the timetable does not set an estimate');

// 2. no report may invent a trip the timetable does not list
d = M.decide(NOW, {scheduled: false, live: live(1000), riders: [rider('a', 1000)]});
eq(d.source, 'timetable', 'a report cannot invent an unscheduled trip');
eq(d.setsEta, false, 'an unscheduled trip gets no estimate');
ok(/no report can put a bus on it/.test(d.why), 'the reason says the timetable has no such trip');

// 3. a live fix inside the minute sets the times
d = M.decide(NOW, ev({live: live(R.LIVE_FRESH_MS - 1000)}));
eq(d.source, 'live', 'a live fix under a minute wins');
eq(d.setsEta, true, 'a live fix under a minute sets the times');
eq(d.confidence, 'authoritative', 'a live fix under a minute is authoritative');
ok(d.position && d.position.along === 10, 'the position comes through for the marker');

// exactly at the boundary still counts
eq(M.decide(NOW, ev({live: live(R.LIVE_FRESH_MS)})).setsEta, true, 'a fix exactly 60 s old still sets the times');

// 4. older than a minute it becomes an estimate carrying its own age
d = M.decide(NOW, ev({live: live(R.LIVE_FRESH_MS + 1000)}));
eq(d.source, 'live', 'a stale live fix is still the live source');
eq(d.setsEta, true, 'a stale live fix sets an estimate');
eq(d.estimate, true, 'a stale live fix is marked as an estimate');
eq(d.confidence, 'estimate', 'a stale live fix is an estimate, not authoritative');
ok(d.position && d.position.along === 10, 'a stale fix still places the marker');
ok(/printed time stands beside them/.test(d.why), 'the reason says the printed time stands beside it');
ok(/^Live \d/.test(M.label(d)), 'the tag carries the age of the fix');

// 5. past twelve minutes there is nothing left to show
d = M.decide(NOW, ev({live: live(R.LIVE_HINT_MS + 1000)}));
eq(d.source, 'timetable', 'a fix older than twelve minutes is dropped');
eq(d.position, null, 'a dropped fix places nothing');

// 6. freshness decides first: a fresh rider beats an eight-minute-old live fix
d = M.decide(NOW, ev({live: live(8 * 60000), riders: [rider('a', 20000)]}));
eq(d.source, 'rider', 'a fresh rider report beats a stale live fix');
eq(d.setsEta, true, 'the fresh rider report sets the times');
eq(d.also && d.also.source, 'live', 'the stale live fix is reported as background');

// 7. ...but a fresh live fix beats a fresh rider report
d = M.decide(NOW, ev({live: live(5000), riders: [rider('a', 5000)]}));
eq(d.source, 'live', 'a fresh live fix outranks a fresh rider report');
eq(d.riders, 1, 'the rider is still counted');
eq(d.also && d.also.source, 'rider', 'the rider is reported as background');

// 8. one rider, still sending: sets the times, marked as a single report
d = M.decide(NOW, ev({riders: [rider('a', 20000, 12)]}));
eq(d.source, 'rider', 'a rider report sets the times with no live fix');
eq(d.setsEta, true, 'a single live rider sets the times');
eq(d.confidence, 'one-rider', 'a single rider is marked as one');
eq(d.riders, 1, 'one rider counted');
ok(/one rider/i.test(d.why), 'the reason names the single rider');

// 9. two independent riders confirm each other, and their positions are combined
d = M.decide(NOW, ev({riders: [rider('a', 20000, 12, 15.9, 78.1), rider('b', 40000, 14, 15.9, 78.1)]}));
eq(d.confidence, 'two-riders', 'two riders on one bus confirm each other');
eq(d.setsEta, true, 'two riders set the times');
eq(d.position.along, 13, 'the combined position is the middle of the two');
eq(M.label(d), '2 riders', 'the tag says two riders');

// 10. two riders far apart are not describing one bus: use the freshest
d = M.decide(NOW, ev({riders: [rider('a', 60000, 12, 15.9, 78.1), rider('b', 20000, 60, 16.4, 78.6)]}));
eq(d.confidence, 'riders-disagree', 'riders kilometres apart are not combined');
eq(d.position.along, 60, 'the freshest rider places the bus');
eq(M.label(d), '2 riders?', 'the tag shows the disagreement');

// 11. a rider who stopped sending stops contributing, but stays evidence for ten minutes
d = M.decide(NOW, ev({riders: [rider('a', R.RIDER_ALIVE_MS + 20000)]}));
eq(d.source, 'rider', 'a recent rider is still the rider source');
eq(d.setsEta, false, 'a rider who stopped sending no longer sets the times');
eq(d.hint, true, 'a rider who stopped sending is a hint');
eq(d.riders, 1, 'the recent report is still counted');

// three missed sends is the cutoff
eq(M.decide(NOW, ev({riders: [rider('a', R.RIDER_ALIVE_MS - 1000)]})).setsEta, true,
  'a rider inside three sends still sets the times');

// 12. ten minutes is the end of a rider report
d = M.decide(NOW, ev({riders: [rider('a', R.RIDER_RECENT_MS + 1000)]}));
eq(d.source, 'timetable', 'a rider report older than ten minutes is dropped');

// 13. two riders inside ten minutes outrank one, even when neither is still sending
d = M.decide(NOW, ev({riders: [rider('a', 6 * 60000), rider('b', 8 * 60000)]}));
eq(d.source, 'rider', 'two recent riders still count as rider evidence');
eq(d.setsEta, false, 'two recent riders do not set the times');
eq(d.confidence, 'two-riders', 'two recent riders are marked as two');

// 14. one recent rider inside ten minutes is weaker
d = M.decide(NOW, ev({riders: [rider('a', 6 * 60000)]}));
eq(d.confidence, 'one-rider', 'one recent rider is marked as one');

// 15. a stale live fix and a rider who has stopped sending: the estimate wins
d = M.decide(NOW, ev({live: live(2 * 60000), riders: [rider('a', 5 * 60000)]}));
eq(d.source, 'live', 'a two-minute live fix outranks a five-minute rider report');
eq(d.setsEta, true, 'the estimate sets the times here');
eq(d.estimate, true, 'and is marked as an estimate');

// 16. the summary helper counts independent sessions only
const s = M.riderSummary([rider('a', 10000), rider('a', 10000), rider('b', 9 * 60000)], NOW);
eq(s.alive.length, 2, 'two live sessions');
eq(s.count, 3, 'three reports in total');
eq(s.confidence, 'two-riders', 'two distinct live sessions confirm');

// 17. every decision carries a sentence for the reader
[NOW].forEach(() => {
  const cases = [ev({}), ev({live: live(1000)}), ev({live: live(600000)}), ev({riders: [rider('a', 1000)]})];
  cases.forEach((c, i) => {
    const dd = M.decide(NOW, c);
    ok(typeof dd.why === 'string' && dd.why.length > 20, 'case ' + i + ' has a plain-language reason');
  });
});

console.log((fails ? 'FAILED' : 'OK') + ' — ' + checks + ' checks, ' + fails + ' failures');
process.exit(fails ? 1 : 0);
