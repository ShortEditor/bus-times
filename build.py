"""The page is the template; the timetable lives in data/ and is fetched per route.

    python3 build_all.py    # gtfs/ -> data/
    python3 build.py        # src_template.html -> index.html
"""
import os

tpl = open('src_template.html').read()
if '__DATA__' in tpl:
    raise SystemExit('src_template.html still has a __DATA__ placeholder')
open('index.html', 'w').write(tpl)
print('wrote index.html', len(tpl), 'bytes')
