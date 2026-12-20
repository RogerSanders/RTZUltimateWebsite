#!/usr/bin/env python3
"""Build and serve the site on loopback, optionally with private local media."""
from __future__ import annotations

import argparse
import mimetypes
import os
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import unquote, urlsplit
import webbrowser

from build import build
from common import CATALOG, asset_path, object_key, read_json, validate_catalog


def server(port, local=True, open_browser=True, allowed_origins=(), asset_base=None, assets_only=False):
    site = None if assets_only else build(local=local, asset_base=asset_base)
    catalog = validate_catalog(read_json(CATALOG))
    assets = {'/assets/' + object_key(name, item): (asset_path(name, item), item)
              for name, entry in catalog['editions'].items() for item in entry['assets'].values()} if local or assets_only else {}

    class Handler(BaseHTTPRequestHandler):
        server_version = 'RTZPreview/1.0'

        def end_headers(self):
            self.send_header('Cross-Origin-Opener-Policy', 'same-origin')
            self.send_header('Cross-Origin-Embedder-Policy', 'require-corp')
            self.send_header('X-Content-Type-Options', 'nosniff')
            origin = self.headers.get('Origin')
            if origin in allowed_origins:
                self.send_header('Access-Control-Allow-Origin', origin)
                self.send_header('Access-Control-Expose-Headers', 'Content-Length, Content-Encoding, ETag')
                self.send_header('Vary', 'Origin')
            super().end_headers()

        def do_HEAD(self):
            self.respond(False)

        def do_GET(self):
            self.respond(True)

        def respond(self, body):
            path = unquote(urlsplit(self.path).path)
            if path == '/':
                path = '/index.html'
            private = path.startswith('/assets/')
            if private:
                match = assets.get(path)
                if match is None:
                    return self.send_error(404)
                target, record = match
                if not target.is_file() or target.stat().st_size != record['bytes']:
                    return self.send_error(409, 'Private media changed; register it and rebuild')
            else:
                if site is None:
                    return self.send_error(404)
                target = (site / path.lstrip('/')).resolve()
                if not target.is_relative_to(site.resolve()) or not target.is_file() or any(
                        part.startswith('.') for part in target.relative_to(site.resolve()).parts):
                    return self.send_error(404)
            try:
                with target.open('rb') as stream:
                    self.send_response(200)
                    self.send_header('Content-Type', 'application/wasm' if target.suffix == '.wasm' else
                                     mimetypes.guess_type(target.name)[0] or 'application/octet-stream')
                    self.send_header('Content-Length', str(os.fstat(stream.fileno()).st_size))
                    self.send_header('Cache-Control', 'public, max-age=31536000, immutable' if private else 'no-store')
                    if private:
                        self.send_header('ETag', '"' + record['sha256'] + '"')
                    self.end_headers()
                    if body:
                        while chunk := stream.read(1024 * 1024):
                            self.wfile.write(chunk)
            except (BrokenPipeError, ConnectionResetError):
                pass

    httpd = ThreadingHTTPServer(('127.0.0.1', port), Handler)
    print(f'Local preview: http://127.0.0.1:{port}/', flush=True)
    print('Press Ctrl+C to stop. Media is requested only after Play.', flush=True)
    if open_browser and not assets_only:
        webbrowser.open(f'http://127.0.0.1:{port}/')
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        httpd.server_close()


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--port', type=int, default=8768)
    parser.add_argument('--remote-assets', action='store_true', help='Use the configured R2 URL, not private-assets/')
    parser.add_argument('--no-browser', action='store_true')
    parser.add_argument('--allow-origin', action='append', default=[], help='Explicit additional local test origin allowed to fetch media')
    parser.add_argument('--asset-base-url', help='Explicit public R2 URL, or separate loopback asset-server URL in local mode')
    parser.add_argument('--assets-only', action='store_true', help='Serve only private media for a two-origin local preview')
    args = parser.parse_args()
    try:
        server(args.port, not args.remote_assets, not args.no_browser, args.allow_origin, args.asset_base_url, args.assets_only)
    except (OSError, ValueError, KeyError) as error:
        parser.exit(1, f'Preview failed: {error}\n')
