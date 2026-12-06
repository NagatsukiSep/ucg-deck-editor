#!/usr/bin/env python3
"""Generate a private artwork review page or merge its exported decisions."""
import argparse
from collections import defaultdict
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import importlib.util
import json
from pathlib import Path
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parent
CACHE = ROOT / '.cache'
OUTPUT = CACHE / 'artwork-review'
OVERRIDES = ROOT / 'artwork-overrides.json'
DIRECTIONS = (('ja', 'en'), ('ja', 'ko'), ('en', 'ja'), ('ko', 'ja'))

spec = importlib.util.spec_from_file_location('import_v2', ROOT / 'import-v2.py')
importer = importlib.util.module_from_spec(spec)
spec.loader.exec_module(importer)
mappings = importer.conversion_mappings


def read_json(path):
    return json.loads(path.read_text(encoding='utf-8'))


def decision_key(row):
    return row['source_edition'], row['source_artwork_id'], row['target_edition']


def merge_decisions(snapshots, previous, incoming):
    if not isinstance(incoming, list):
        raise ValueError('The review export must contain a JSON array.')
    changes = {decision_key(row): row for row in incoming}
    if len(changes) != len(incoming):
        raise ValueError('The review export repeats the same source artwork and target edition.')
    combined = {decision_key(row): row for row in previous}
    updated = sum(combined.get(key) != row for key, row in changes.items())
    combined.update(changes)
    result = list(combined.values())
    list(mappings.artwork_mappings(snapshots, result))
    return result, updated


def card_display(card):
    return {
        'id': card['id'], 'code': card['code'], 'name': card.get('name') or card['code'],
        'management': card['managementNumber'], 'artist': card.get('illustratorName'),
        'rarity': card.get('rarityText'), 'subtitle': card.get('subtitle'), 'effect': card.get('effect'),
        'image': card.get('cdnImageUrl') or card.get('imageUrl'),
        'bp': [card.get(field) for field in ('singleVal', 'doubleVal', 'tripleVal', 'quattroVal', 'extraVal')],
    }


def review_entries(snapshots, decisions, prefix, include_resolved):
    statuses = {(source, id, target): (target_id, status)
                for source, id, target, target_id, status, _ in mappings.artwork_mappings(snapshots, decisions)}
    by_number = defaultdict(list)
    for edition, cards in snapshots.items():
        for card in cards:
            by_number[edition, mappings.number(card['code'])].append(card)

    for source, target in DIRECTIONS:
        for card in sorted(snapshots[source], key=lambda row: (mappings.number(row['code']), row['id'])):
            code = mappings.number(card['code'])
            target_id, status = statuses.get((source, card['id'], target), (None, 'pending'))
            if not code.startswith(prefix) or (not include_resolved and status not in ('pending', 'review')):
                continue
            candidates = []
            for candidate in by_number[target, code]:
                conflict = mappings.conflicts([card, candidate])
                artist = mappings.number(card.get('illustratorName') or '')
                same_artist = bool(artist) and artist == mappings.number(candidate.get('illustratorName') or '')
                same_number = mappings.number(card['managementNumber']) == mappings.number(candidate['managementNumber'])
                order = (conflict is not None, not same_artist, not same_number, candidate['id'])
                candidates.append((order, {**card_display(candidate), 'conflict': conflict,
                                          'sameArtist': same_artist, 'sameManagement': same_number}))
            yield {
                'source': source, 'target': target, 'card': card_display(card),
                'current': target_id, 'status': status,
                'candidates': [candidate for _, candidate in sorted(candidates)],
            }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--code-prefix', default='', help='Show only card numbers with this prefix')
    parser.add_argument('--include-resolved', action='store_true', help='Show existing mappings for re-review')
    parser.add_argument('--app-url', default='http://127.0.0.1:3000', help='Loopback editor URL for image thumbnails')
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument('--serve', action='store_true', help='Serve the report on 127.0.0.1')
    mode.add_argument('--merge', type=Path, help='Validate and merge a downloaded decisions JSON into the repository')
    parser.add_argument('--port', type=int, default=8765)
    args = parser.parse_args()
    editions = {edition: importer.cached_catalog(edition, CACHE) for edition in ('ja', 'en', 'ko')}
    decisions = read_json(OVERRIDES)
    if args.merge:
        entries, count = merge_decisions(editions, decisions, read_json(args.merge))
        if count:
            OVERRIDES.write_text(json.dumps(entries, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
        print(f'Merged {count} decisions into {OVERRIDES}.')
        return

    origin = urlsplit(args.app_url)
    if (origin.scheme != 'http' or origin.hostname not in ('localhost', '127.0.0.1')
            or origin.username or origin.password or origin.path not in ('', '/')
            or origin.query or origin.fragment):
        parser.error('--app-url must be a local HTTP origin')
    entries = list(review_entries(editions, decisions, mappings.number(args.code_prefix), args.include_resolved))
    payload = json.dumps({'app': args.app_url.rstrip('/'), 'rows': entries}, ensure_ascii=False).replace('<', '\\u003c')
    template = (ROOT / 'artwork-review.html').read_text(encoding='utf-8')
    OUTPUT.mkdir(parents=True, exist_ok=True)
    (OUTPUT / 'index.html').write_text(template.replace('%%REVIEW_DATA%%', payload), encoding='utf-8')
    print(f'{len(entries)} review entries · {OUTPUT / "index.html"}', flush=True)
    if args.serve:
        handler = partial(SimpleHTTPRequestHandler, directory=str(OUTPUT))
        with ThreadingHTTPServer(('127.0.0.1', args.port), handler) as server:
            print(f'http://127.0.0.1:{server.server_port}/', flush=True)
            server.serve_forever()


if __name__ == '__main__':
    main()
