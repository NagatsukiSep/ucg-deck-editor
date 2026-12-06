"""Build directional conversion mappings from complete official catalog snapshots."""
from collections import Counter, defaultdict
import json
import unicodedata

FIELDS = ('feature', 'type', 'level', 'singleVal', 'doubleVal', 'tripleVal',
          'quattroVal', 'extraVal')

def number(value):
    return unicodedata.normalize('NFKC', value).strip().upper()


def conflicts(cards):
    for field in FIELDS:
        values = {str(card[field]).strip() for card in cards
                  if card.get(field) is not None and str(card[field]).strip()}
        if len(values) > 1:
            return field
    return None


def artwork_group(card):
    return ('scene', card['name']) if str(card.get('feature')) == '3' else ('code', card['code'])


def artwork_mappings(catalogs, selections):
    by_id = {edition: {card['id']: card for card in cards}
             for edition, cards in catalogs.items()}
    groups = {}
    counts = {}
    for edition, cards in catalogs.items():
        groups[edition] = defaultdict(list)
        for card in cards:
            groups[edition][number(card['code']), number(card['managementNumber'])].append(card)
        counts[edition] = Counter(map(artwork_group, cards))
    manual = {}
    manual_reverse = {}
    reverse = defaultdict(list)
    confirmed_targets = set()
    for selection in selections:
        origin = selection['source_edition']
        destination = selection['target_edition']
        source_id = selection['source_artwork_id']
        target_id = selection['target_artwork_id']
        status = selection['status']
        outbound = origin == 'ja' and destination in ('en', 'ko')
        inbound = origin in ('en', 'ko') and destination == 'ja'
        key = (destination if outbound else origin, source_id)
        choices = manual_reverse if outbound else manual
        source = by_id.get(origin, {}).get(source_id)
        label = f'{origin}/{source_id} → {destination}/{target_id}'
        if (not (outbound or inbound) or key in choices or not source
                or number(source['code']) != number(selection['source_card_code'])):
            raise ValueError(f'Invalid reviewed artwork pair: {label}')
        if status == 'unavailable' and target_id is None:
            choices[key] = None, status
            continue
        target = by_id.get(destination, {}).get(target_id)
        if (status not in ('exact', 'alias') or not target
                or number(source['code']) != number(target['code'])):
            raise ValueError(f'Invalid reviewed artwork pair: {label}')
        conflict = conflicts([source, target])
        if status == 'alias' and conflict:
            raise ValueError(f'Artwork alias has a gameplay metadata conflict: {label}')
        choices[key] = target, 'review' if conflict else status
        if inbound and status == 'exact':
            confirmed_targets.add((origin, target_id))
            if not conflict:
                reverse[origin, target_id].append(source)

    for regional in ('en', 'ko'):
        for origin, destination in ((regional, 'ja'), ('ja', regional)):
            for source in catalogs[origin]:
                if origin == 'ja':
                    key = (destination, source['id'])
                    selection = manual_reverse.get(key)
                    if not selection:
                        candidates = reverse.get(key, [])
                        if key in confirmed_targets and len(candidates) != 1:
                            continue
                        selection = (candidates[0], 'exact') if candidates else None
                else:
                    selection = manual.get((origin, source['id']))

                if selection:
                    target, status = selection
                else:
                    key = (number(source['code']), number(source['managementNumber']))
                    targets = groups[destination].get(key, [])
                    if not key[1] or len(groups[origin][key]) != 1 or len(targets) != 1:
                        continue
                    target = targets[0]
                    reserved = ((destination, target['id']) in manual if origin == 'ja'
                                else (origin, target['id']) in confirmed_targets)
                    artists = {number(c['illustratorName']) for c in (source, target)
                               if c.get('illustratorName') and c['illustratorName'].strip()}
                    rarities = {c['rarityText'] for c in (source, target) if c.get('rarityText')}
                    if reserved or len(artists) > 1 or len(rarities) > 1 or conflicts([source, target]):
                        continue
                    status = 'metadata'
                yield (origin, source['id'], destination, target['id'] if target else None,
                       status, counts[destination][artwork_group(target)] if target else 0)


def artwork_mapping_sql(root, snapshots, sql):
    selections = json.loads((root / 'artwork-overrides.json').read_text(encoding='utf-8'))
    rows = list(artwork_mappings(snapshots, selections))
    schema = (root / 'migrations' / '006-artwork-conversion-mappings.sql').read_text(encoding='utf-8')
    statements = [schema, 'START TRANSACTION;', 'DELETE FROM artwork_conversion_mappings;']
    insert = ('INSERT INTO artwork_conversion_mappings '
              '(source_edition,source_artwork_id,target_edition,target_artwork_id,status,target_artwork_count) VALUES ')
    for start in range(0, len(rows), 250):
        values = ['(' + ','.join(map(sql, row)) + ')' for row in rows[start:start + 250]]
        statements.append(insert + ',\n'.join(values) + ';')
    statements.append(
        "DELETE m FROM artwork_conversion_mappings m "
        "LEFT JOIN cards_v2_regional sr ON sr.edition=m.source_edition AND sr.id=m.source_artwork_id "
        "LEFT JOIN cards_v2 sj ON m.source_edition='ja' AND sj.id=m.source_artwork_id "
        "LEFT JOIN cards_v2_regional tr ON tr.edition=m.target_edition AND tr.id=m.target_artwork_id "
        "LEFT JOIN cards_v2 tj ON m.target_edition='ja' AND tj.id=m.target_artwork_id "
        "WHERE COALESCE(sr.id,sj.id) IS NULL OR "
        "(m.status <> 'unavailable' AND COALESCE(tr.id,tj.id) IS NULL);"
    )
    statements.append('COMMIT;')
    return '\n'.join(statements), Counter(row[4] for row in rows)
