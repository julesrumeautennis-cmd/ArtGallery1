#!/bin/zsh
set -eu
cd -- "${0:a:h}"

if [[ ! -f dist/index.html ]]; then
  npm run build
fi

exec /usr/bin/python3 - "$@" <<'PY'
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import subprocess
import sys
from urllib.request import urlopen

host = '127.0.0.1'
preferred = 4176
show_browser = '--serve' not in sys.argv[1:]
address = f'http://{host}:{preferred}/'
try:
    with urlopen(address, timeout=0.8) as response:
        gallery = b'name="application-name" content="Andrew Rafacz"' in response.read(12000)
except OSError:
    gallery = False
if gallery and show_browser:
    subprocess.run(['/usr/bin/open', address], check=True)
elif not gallery:
    class GalleryServer(ThreadingHTTPServer):
        request_queue_size = 128

    class GalleryFiles(SimpleHTTPRequestHandler):
        protocol_version = 'HTTP/1.1'

        def log_request(self, code='-', size='-'):
            if isinstance(code, int) and code >= 400:
                super().log_request(code, size)

    handler = partial(GalleryFiles, directory=str(Path('dist').resolve()))
    try:
        server = GalleryServer((host, preferred), handler)
    except OSError:
        server = GalleryServer((host, 0), handler)
    address = f'http://{host}:{server.server_port}/'
    print(f'Andrew Rafacz — {address}', flush=True)
    print('Keep this window open during your visit.', flush=True)
    if show_browser:
        subprocess.run(['/usr/bin/open', address], check=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
PY
