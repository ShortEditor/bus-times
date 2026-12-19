import json, sys

data_file = sys.argv[1] if len(sys.argv) > 1 else 'route9083.json'
tpl = open('src_template.html').read()
data = open(data_file).read()
out = tpl.replace('__DATA__', data)
open('index.html', 'w').write(out)
print('built index.html', len(out), 'bytes from', data_file)
