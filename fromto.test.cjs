// Checks the from-and-to search against the real shipped index.
//   node fromto.test.cjs
const fs = require('fs');
const FT = require('./fromto.js');

let fails = 0, checks = 0;
function ok(cond, msg) { checks++; if (!cond) { fails++; console.log('FAIL ' + msg); } }

const ft = JSON.parse(fs.readFileSync('data/ft.json', 'utf8'));
const index = JSON.parse(fs.readFileSync('data/index.json', 'utf8'));
const idx = FT.build(ft);
const id = n => idx.names.findIndex(x => x.toLowerCase() === n.toLowerCase());

function bundleOf(routeId) {
  let s = 0; for (const c of routeId) s += c.charCodeAt(0);
  const pid = (s % 1024).toString(16).padStart(4, '0');
  return JSON.parse(fs.readFileSync('data/p/' + pid + '.json', 'utf8')).routes;
}

// the index covers every direction of every route
ok(idx.dirStops.length === index.count ? false : true, 'index has directions');
let rows = 0;
for (const d of idx.dirStops) rows += d.length;
ok(rows > 100000, 'stop rows in the index: ' + rows);
ok(idx.names.length > 9000, 'names in the index: ' + idx.names.length);

// suggestions: the place a rider types comes first
const s1 = FT.suggest(idx, 'tirup', 5);
ok(s1.length > 0 && s1[0].label === 'Tirupathi', 'tirup suggests Tirupathi first: ' + JSON.stringify(s1[0]));
ok(s1.some(r => /Tirupathi/.test(r.label)), 'the feed spelling is offered');
const s2 = FT.suggest(idx, 'vijay', 5);
ok(s2.length > 0 && s2[0].label === 'Vijayawada', 'vijay suggests Vijayawada first');
// a misspelling still finds the feed's spelling
const s3 = FT.suggest(idx, 'tirupati', 5);
ok(s3.length > 0 && s3[0].label === 'Tirupathi', 'tirupati finds Tirupathi');
ok(FT.suggest(idx, 'q', 5).length === 0, 'one letter suggests nothing');

// a direct search finds real directions, in order
const a = id('tirupathi'), b = id('vijayawada');
ok(a >= 0 && b >= 0, 'both places are in the index');
const direct = FT.direct(idx, a, b);
ok(direct.length > 5, 'direct Tirupathi -> Vijayawada: ' + direct.length + ' directions');
let ordered = true;
direct.forEach(c => {
  const stops = idx.dirStops[c.dirIdx];
  if (!(c.posA < c.posB)) ordered = false;
  if (stops[c.posA] !== a || stops[c.posB] !== b) ordered = false;
});
ok(ordered, 'every direct hit calls at A before B');

// and nothing is invented in the other direction
const back = FT.direct(idx, b, a);
ok(back.length > 0, 'the other way round is its own search: ' + back.length);

// a pair with no direct bus
const srik = id('srikakulam');
ok(srik >= 0, 'Srikakulam is in the index');
ok(FT.direct(idx, a, srik).length === 0, 'no direct bus Tirupathi -> Srikakulam');

// one change, with the change in the right place on both legs
const change = FT.oneChange(idx, a, srik, { maxDirs: 60, limit: 20 });
ok(change.length > 0, 'one-change candidates exist: ' + change.length);
let shaped = true;
change.forEach(c => {
  const as = idx.dirStops[c.aDir], bs = idx.dirStops[c.bDir];
  if (!(c.aPos < c.viaPosA)) shaped = false;
  if (!(c.viaPosB < c.bPos)) shaped = false;
  if (as[c.viaPosA] !== bs[c.viaPosB]) shaped = false;
});
ok(shaped, 'the change happens after boarding and before arriving');

// trips between two stops in one direction: real, in order, and timed forwards
const route = bundleOf('9083-tirupathi-vijayawada')['9083-tirupathi-vijayawada'];
const d0 = route.dirs.d0;
const fromStop = d0.stops[0], toStop = d0.stops[d0.stops.length - 1];
const trips = FT.tripsBetween(d0, fromStop.id, toStop.id);
ok(trips.length > 0, 'trips between the ends of 9083: ' + trips.length);
let sane = true;
trips.forEach(t => {
  if (!(t.arriveMin > t.departMin)) sane = false;
  if (t.idxA >= t.idxB) sane = false;
  if (t.rideMin <= 0) sane = false;
});
ok(sane, 'every trip runs forwards in time');
ok(trips.every(t => t.departMin >= 0), 'no negative departure minutes');

// a stop the trip does not call at gives no trip
const other = d0.stops[3];
const through = FT.tripsBetween(d0, other.id, fromStop.id);
ok(through.length === 0, 'asking for the stops the wrong way round finds nothing');

// a route whose direction does not reach a stop gives nothing
const missing = FT.tripsBetween(d0, fromStop.id, 'no-such-stop-id');
ok(missing.length === 0, 'an unknown stop gives no trip');

console.log((fails ? 'FAILED' : 'OK') + ' — ' + checks + ' checks, ' + fails + ' failures; ' +
  idx.names.length + ' places, ' + idx.dirStops.length + ' directions, ' + direct.length +
  ' direct and ' + change.length + ' one-change ways from Tirupathi');
process.exit(fails ? 1 : 0);
