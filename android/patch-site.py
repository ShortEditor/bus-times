"""Make the staged copy of the page self-contained for the APK.

The web page loads Leaflet and the MQTT rider client from a CDN and lets a
rider broadcast their position to a public broker. Inside the app:

  * Leaflet is vendored, so the map UI works with no network at all;
  * the MQTT client is left out entirely, which switches the rider layer off
    (the page already guards every rider path on `typeof mqtt`), so the app
    asks for no location and never talks to the public broker;
  * map tiles that cannot arrive say so instead of leaving a blank grid.
"""
import sys

p = sys.argv[1]
s = open(p).read()
before = len(s)

css_old = '<link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css" />'
css_new = '<link rel="stylesheet" href="vendor/leaflet.css" />'
assert css_old in s, 'leaflet css tag missing'
s = s.replace(css_old, css_new, 1)

js_old = '<script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>'
js_new = '<script src="vendor/leaflet.js"></script>'
assert js_old in s, 'leaflet js tag missing'
s = s.replace(js_old, js_new, 1)

mqtt_old = '<script src="https://unpkg.com/mqtt@5.10.1/dist/mqtt.min.js"></script>\n'
assert mqtt_old in s, 'mqtt tag missing'
s = s.replace(mqtt_old, '', 1)

tiles_old = """    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 18, attribution: '&copy; OpenStreetMap'
    }).addTo(map);"""
tiles_new = """    var tiles = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 18, attribution: '&copy; OpenStreetMap'
    }).addTo(map);
    // With no signal the tiles cannot arrive, but the route line, the stops and
    // the bus are drawn from the timetable that ships inside the app. Say that
    // instead of leaving an empty grey grid.
    tiles.on('tileerror', function(){
      var sub = document.getElementById('mapSub');
      if (sub) sub.textContent = 'No map tiles without a signal. The route line and stops are drawn from the timetable inside the app.';
    });"""
assert tiles_old in s, 'tile layer block missing'
s = s.replace(tiles_old, tiles_new, 1)

hide = '<style>#riderBar,#riderBanner{display:none !important}</style>\n</head>'
assert '</head>' in s
s = s.replace('</head>', hide, 1)

open(p, 'w').write(s)
print('patched %s: %d -> %d bytes' % (p, before, len(s)))
