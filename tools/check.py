#!/usr/bin/env python3
"""Small current-build check: runtime integrity, static links and hosting limits."""
from html.parser import HTMLParser
from urllib.parse import unquote, urlsplit

from common import ROOT, CATALOG, read_json, runtime_files, validate_catalog


class Links(HTMLParser):
    def __init__(self):
        super().__init__()
        self.links = []

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if tag in ('script', 'link', 'iframe'):
            link = attrs.get('src', attrs.get('href', ''))
            if link:
                self.links.append(link)


def check():
    lock = runtime_files()
    catalog = validate_catalog(read_json(CATALOG))
    site = ROOT / 'dist'
    if not (site / '.rtz-generated-output').is_file():
        raise ValueError('Run tools/build.py first')
    for page in site.glob('*.html'):
        parser = Links()
        parser.feed(page.read_text(encoding='utf-8'))
        for link in parser.links:
            url = urlsplit(link)
            if url.scheme or url.netloc or not url.path:
                continue
            target = site / unquote(url.path).lstrip('/')
            if not target.is_file() or not target.resolve().is_relative_to(site.resolve()):
                raise ValueError(f'Broken public runtime link: {page.name}: {link}')
    files = [p for p in site.rglob('*') if p.is_file()]
    if len(files) > 20000 or any(p.stat().st_size > 25 * 1024**2 for p in files):
        raise ValueError('Cloudflare Pages size/count limit exceeded')
    for path in files:
        if path.suffix.lower() in {'.iso', '.bin', '.rom', '.chd', '.cue', '.zip', '.sav'}:
            raise ValueError('Private input in generated site: ' + str(path))
    manifest = read_json(site / 'game-assets.json')
    if set(manifest['editions']) != set(catalog['editions']):
        raise ValueError('Built media manifest is incomplete')
    for name, entry in manifest['editions'].items():
        for role, item in entry['assets'].items():
            original = catalog['editions'][name]['assets'][role]
            if item['sha256'] != original['sha256'] or item['bytes'] != original['bytes']:
                raise ValueError('Built media metadata differs from catalog')
            if original['sha256'] not in urlsplit(item['url']).path or item['source'] == item['url']:
                raise ValueError('Expected immutable object URL and stable logical source')
    for name, info in lock['files'].items():
        from common import digest
        if digest(site / name) != info['sha256']:
            raise ValueError('Build altered bundled emulator: ' + name)
    headers = (site / '_headers').read_text()
    if 'Cross-Origin-Opener-Policy: same-origin' not in headers or 'Cross-Origin-Embedder-Policy: require-corp' not in headers:
        raise ValueError('Missing console isolation headers')
    print(f'PASS: {len(catalog["editions"])} editions, {len(lock["files"])} pinned runtime files, '
          f'{len(files)} public files; links/metadata/Pages limits/private-media exclusion checked.')


if __name__ == '__main__':
    try:
        check()
    except (OSError, ValueError, KeyError) as error:
        raise SystemExit('Check failed: ' + str(error))
