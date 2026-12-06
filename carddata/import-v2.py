#!/usr/bin/env python3
"""Import the cached official catalog without legacy identity matching."""
import argparse
import importlib.util
import json
from pathlib import Path
import subprocess

ROOT = Path(__file__).resolve().parent
REGIONAL_EDITIONS = {
    'en': ('en_US', '2', 'https://app-admin-us.ultraman-cardgame.com'),
    'ko': ('ko_KR', '7', 'https://app-admin.ultraman-cardgame.com'),
}
spec = importlib.util.spec_from_file_location('catalog', ROOT / 'gen-sql.py')
catalog = importlib.util.module_from_spec(spec)
spec.loader.exec_module(catalog)


mapping_spec = importlib.util.spec_from_file_location('conversion_mappings', ROOT / 'conversion-mappings.py')
conversion_mappings = importlib.util.module_from_spec(mapping_spec)
mapping_spec.loader.exec_module(conversion_mappings)


def detail_corrections(edition):
    entries = json.loads((ROOT / 'detail-corrections.json').read_text(encoding='utf-8'))
    return {entry['id']: entry for entry in entries if entry['edition'] == edition}


def corrected_detail(detail, corrections):
    correction = corrections.get(detail['id'])
    if not correction:
        return detail
    if detail['code'] != correction['code']:
        raise ValueError(f"Detail correction code mismatch for artwork {detail['id']}")
    return {**detail, **correction['fields']}


def cached_catalog(edition, cache):
    if edition != 'ja':
        locale, _, _ = REGIONAL_EDITIONS[edition]
        cache = cache / 'editions' / locale
    client = catalog.Client(cache, offline=True)
    try:
        cards = client.listing()['cards']
        details = [client.detail(card) for card in cards]
    except (ValueError, OSError) as error:
        raise SystemExit(f'Incomplete {edition} cache. Run import-v2.py --edition {edition}: {error}') from error
    corrections = detail_corrections(edition)
    return [{**corrected_detail(detail, corrections), 'managementNumber': card['managementNumber']}
            for card, detail in zip(cards, details)]


def output_sql(output, sql, apply):
    output.write_text(sql, encoding='utf-8')
    if apply:
        subprocess.run(['bash', '-c', '''set -euo pipefail
set -a
source .env.local
set +a
export MYSQL_PWD="$TIDB_PASSWORD"
exec mysql --host "$TIDB_HOST" --port "$TIDB_PORT" --user "$TIDB_USER" --ssl-ca "${TIDB_SSL_CA:-/etc/ssl/certs/ca-certificates.crt}" --ssl-mode VERIFY_IDENTITY --default-character-set=utf8mb4 "$TIDB_DATABASE"
'''], cwd=ROOT.parent, input=output.read_bytes(), check=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--edition', choices=['ja', *REGIONAL_EDITIONS])
    parser.add_argument('--build-artwork-mappings', action='store_true', help='Build artwork mappings with reviewed selections')
    parser.add_argument('--offline', action='store_true')
    parser.add_argument('--apply', action='store_true')
    parser.add_argument('--refresh-list', action='store_true')
    parser.add_argument('--code-prefix', help='Import only card numbers beginning with this prefix')
    args = parser.parse_args()
    if args.offline and args.refresh_list:
        parser.error('--offline cannot be combined with --refresh-list')
    cache = ROOT / '.cache'
    if args.build_artwork_mappings:
        if args.edition or args.code_prefix or args.refresh_list:
            parser.error('Mapping generation uses all complete cached editions')
        snapshots = {edition: cached_catalog(edition, cache) for edition in ('ja', *REGIONAL_EDITIONS)}
        sql, counts = conversion_mappings.artwork_mapping_sql(ROOT, snapshots, catalog.sql)
        output_sql(cache / 'artwork-conversion-mappings.sql', sql, args.apply)
        print(f'Prepared conversion mappings: {dict(counts)}', flush=True)
        return

    args.edition = args.edition or 'ja'
    if args.edition == 'ja':
        client = catalog.Client(cache, offline=args.offline)
    else:
        locale, tenant, base_url = REGIONAL_EDITIONS[args.edition]
        client = catalog.Client(cache / 'editions' / locale, offline=args.offline, locale=locale, tenant=tenant, base_url=base_url)
        if not args.offline:
            client.key = catalog.Client(cache).signing_key()
    cards = client.listing(refresh=args.refresh_list)['cards']
    if args.code_prefix:
        cards = [card for card in cards if card['code'].startswith(args.code_prefix)]
        if not cards:
            parser.error(f'No card numbers begin with {args.code_prefix!r}')
    rows = []
    corrections = detail_corrections(args.edition)
    for index, card in enumerate(cards, 1):
        detail = corrected_detail(client.detail(card), corrections)
        rows.append((card, detail))
        if index % 50 == 0:
            print(f'Validated {index}/{len(cards)}', flush=True)
    if args.edition == 'ja':
        table = 'cards_v2'
        schema = '002-cards-v2.sql'
        edition_column = ''
        output = cache / 'cards-v2.sql'
    else:
        table = 'cards_v2_regional'
        schema = '004-regional-cards.sql'
        edition_column = 'edition,'
        output = cache / f'cards-v2-{args.edition}.sql'

    sql = [(ROOT / 'migrations' / schema).read_text(encoding='utf-8'), 'START TRANSACTION;']
    for card, detail in rows:
        values = [card['id'], card['managementNumber'], card['code'], detail['name'], json.dumps(card, ensure_ascii=False), json.dumps(detail, ensure_ascii=False)]
        if edition_column:
            values.insert(0, args.edition)
        sql.append(f'INSERT INTO {table} ({edition_column}id,management_number,code,name,listing,detail) VALUES (' + ','.join(catalog.sql(v) for v in values) + ') ON DUPLICATE KEY UPDATE management_number=VALUES(management_number),code=VALUES(code),name=VALUES(name),listing=VALUES(listing),detail=VALUES(detail);')
    sql.append('COMMIT;')
    where = f' WHERE edition={catalog.sql(args.edition)}' if edition_column else ''
    sql.append(f'SELECT COUNT(*) AS cards_v2_count FROM {table}{where};')
    output_sql(output, '\n'.join(sql), args.apply)
    print(f'Prepared {len(rows)} artworks; API calls: {client.calls}', flush=True)


if __name__ == '__main__':
    main()
