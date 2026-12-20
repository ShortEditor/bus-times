// Checks the built timetable data.  node test.cjs
const fs = require('fs'), path = require('path');
let fails = 0, checks = 0;
function ok(cond, msg){ checks++; if (!cond){ fails++; if (fails <= 25) console.log('FAIL ' + msg); } }

function shard(id){ let s = 0; for (let i = 0; i < id.length; i++) s += id.charCodeAt(i);
  const h = (s % 64).toString(16); return h.length < 2 ? '0' + h : h; }

const manifest = JSON.parse(fs.readFileSync('data/manifest.json', 'utf8'));
const index = JSON.parse(fs.readFileSync('data/index.json', 'utf8'));

ok(index.count === manifest.routes, 'index count vs manifest');
ok(index.routes.length === index.count, 'index rows vs count');
ok(index.feedVersion === manifest.feedVersion, 'feed version agrees');
ok(index.license === 'ODbL 1.0', 'licence recorded');

// every index row resolves to a file, and the file agrees with the row
let files = 0, trips = 0, stopRows = 0, dirs = 0;
const seen = new Set();
for (const r of index.routes){
  const [short, long, id, perDay, kind] = r;
  ok(typeof short === 'string' && short.length, 'short name present: ' + id);
  ok(typeof long === 'string' && long.length, 'long name present: ' + id);
  ok(!seen.has(id), 'duplicate route id ' + id);
  seen.add(id);
  const p = path.join('data/r', shard(id), id + '.json');
  ok(fs.existsSync(p), 'missing file ' + p);
  if (!fs.existsSync(p)) continue;
  files++;
  const d = JSON.parse(fs.readFileSync(p, 'utf8'));
  ok(d.route.routeId === id, 'routeId matches file ' + id);
  ok(d.route.short === short, 'short matches index ' + id);
  ok(d.feedVersion === manifest.feedVersion, 'feed version in ' + id);
  const keys = Object.keys(d.dirs);
  ok(keys.length >= 1, 'no dirs ' + id);
  let per = 0;
  for (const k of keys){
    dirs++;
    const dir = d.dirs[k];
    ok(dir.stops.length >= 2, id + ' ' + k + ' stops ' + dir.stops.length);
    ok(dir.trips.length >= 1, id + ' ' + k + ' no trips');
    ok(dir.headsign && dir.headsign.length, id + ' ' + k + ' no headsign');
    const ids = new Set(dir.stops.map(s => s.id));
    for (let i = 1; i < dir.stops.length; i++){
      if (dir.stops[i].along < dir.stops[i-1].along){
        ok(false, id + ' ' + k + ' along goes backwards at ' + i); break;
      }
    }
    if (dir.polyline.length){ ok(dir.polyline.length >= 2, id + ' ' + k + ' short polyline');
      ok(dir.lengthKm > 0, id + ' ' + k + ' lengthKm ' + dir.lengthKm); }
    for (const t of dir.trips){
      per++; trips++; stopRows += t.stops.length;
      ok(t.stops.length === t.times.length, id + ' ' + k + ' ' + t.id + ' times/stops length');
      ok(t.seq.length === t.stops.length, id + ' ' + k + ' ' + t.id + ' seq length');
      for (let i = 0; i < t.stops.length; i++){
        if (!ids.has(t.stops[i])){ ok(false, id + ' ' + k + ' ' + t.id + ' stop not in dir: ' + t.stops[i]); break; }
        if (i && t.times[i] < t.times[i-1]){ ok(false, id + ' ' + k + ' ' + t.id + ' times go backwards'); break; }
        if (i && t.seq[i] <= t.seq[i-1]){ ok(false, id + ' ' + k + ' ' + t.id + ' seq not increasing'); break; }
      }
    }
  }
  ok(per === perDay, id + ' trips/day ' + per + ' vs index ' + perDay);
}
ok(files === manifest.routes, 'files ' + files + ' vs manifest ' + manifest.routes);
ok(trips === manifest.trips, 'trips ' + trips + ' vs manifest ' + manifest.trips);
ok(stopRows === manifest.stopRows, 'stop rows ' + stopRows + ' vs manifest ' + manifest.stopRows);
ok(dirs === manifest.dirs, 'dirs ' + dirs + ' vs manifest ' + manifest.dirs);

// the route the app used to carry by hand must still be intact
const known = JSON.parse(fs.readFileSync(path.join('data/r', shard('9083-tirupathi-vijayawada'), '9083-tirupathi-vijayawada.json'), 'utf8'));
ok(known.route.short === '9083', '9083 short');
ok(Object.keys(known.dirs).length === 2, '9083 has two directions');
let kstops = 0, ktrips = 0;
for (const k of Object.keys(known.dirs)){
  kstops = Math.max(kstops, known.dirs[k].stops.length);
  ktrips += known.dirs[k].trips.length;
}
ok(kstops >= 25, '9083 stops ' + kstops);
ok(ktrips === 64, '9083 trips ' + ktrips);
console.log('9083: ' + kstops + ' stops in its longer direction, ' + ktrips + ' trips, ' +
  known.dirs[Object.keys(known.dirs)[0]].lengthKm + ' km');

console.log((fails ? 'FAILED' : 'OK') + ' — ' + checks + ' checks, ' + fails + ' failures; ' +
  files + ' route files, ' + dirs + ' directions, ' + trips + ' trips');
process.exit(fails ? 1 : 0);
