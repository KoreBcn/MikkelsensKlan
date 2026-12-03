"""Serve docs/ locally for testing (static files only; data lives in Supabase).

    python server.py            # http://localhost:5000
    python server.py --lan      # also reachable from a phone on the same Wi-Fi
    python server.py --port 8000
"""
import argparse
import functools
import http.server
import os
import socket

WEBAPP_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'docs')


class NoCacheHandler(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header('Cache-Control', 'no-store')
        super().end_headers()


def lan_address():
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as probe:
            probe.connect(('10.255.255.255', 1))
            return probe.getsockname()[0]
    except OSError:
        return None


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--port', type=int, default=5000)
    parser.add_argument('--lan', action='store_true', help='listen on all interfaces so a phone can connect')
    args = parser.parse_args()

    handler = functools.partial(NoCacheHandler, directory=WEBAPP_DIR)
    host = '0.0.0.0' if args.lan else '127.0.0.1'
    with http.server.ThreadingHTTPServer((host, args.port), handler) as server:
        print(f'Serving {WEBAPP_DIR}\n  http://localhost:{args.port}')
        if args.lan and lan_address():
            print(f'  http://{lan_address()}:{args.port}  (phone on the same network)')
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            print('\nStopped.')


if __name__ == '__main__':
    main()
