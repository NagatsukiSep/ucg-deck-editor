import importlib.util
from pathlib import Path
import unittest

spec = importlib.util.spec_from_file_location(
    'conversion_mappings', Path(__file__).with_name('conversion-mappings.py')
)
mappings = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mappings)


def card(id, code='BP01-007', rarity='RR', **fields):
    return {
        'id': id, 'code': code, 'name': code, 'feature': '1', 'type': 1,
        'level': '3', 'singleVal': 7000, 'rarityText': rarity, **fields,
    }


class ArtworkMappingTest(unittest.TestCase):
    def test_reviewed_artwork_takes_priority_over_management_number(self):
        source = [
            card(307, managementNumber='Bp2019', illustratorName='David López'),
            card(892, managementNumber='25020501', illustratorName='JUN YAMAGUCHI'),
            card(900, managementNumber='alt', illustratorName='Other'),
        ]
        target = [
            card(1648, managementNumber='Bp2019', illustratorName='JUN YAMAGUCHI'),
            card(3823, managementNumber='25012101', illustratorName='David López'),
        ]
        catalogs = {'en': source, 'ko': [], 'ja': target}
        self.assertEqual(list(mappings.artwork_mappings(catalogs, [])), [])
        selections = [
            dict(source_edition='en', source_artwork_id=id, source_card_code='BP01-007',
                 target_edition='ja', target_artwork_id=target_id, status=status)
            for id, target_id, status in [(307, 3823, 'exact'), (892, 1648, 'exact'),
                                           (900, 1648, 'alias')]
        ]
        self.assertEqual(list(mappings.artwork_mappings(catalogs, selections)), [
            ('en', 307, 'ja', 3823, 'exact', 2),
            ('en', 892, 'ja', 1648, 'exact', 2),
            ('en', 900, 'ja', 1648, 'alias', 2),
            ('ja', 1648, 'en', 892, 'exact', 3),
            ('ja', 3823, 'en', 307, 'exact', 3),
        ])

    def test_reviewed_same_artwork_does_not_bypass_gameplay_conflict(self):
        source = card(15141, managementNumber='BP08-SEC', singleVal=7000)
        target = card(15131, managementNumber='BP08-SEC', singleVal=9000)
        selection = dict(source_edition='ko', source_artwork_id=15141,
                         source_card_code='BP01-007', target_edition='ja',
                         target_artwork_id=15131, status='exact')
        self.assertEqual(list(mappings.artwork_mappings(
            {'en': [], 'ko': [source], 'ja': [target]}, [selection]
        )), [('ko', 15141, 'ja', 15131, 'review', 1)])

    def test_reverse_mapping_requires_a_unique_confirmed_artwork(self):
        source = card(110, managementNumber='A')
        other_print = card(111, managementNumber='B')
        target = card(10, managementNumber='A')
        catalogs = {'en': [source, other_print], 'ko': [], 'ja': [target]}
        self.assertIn(('ja', 10, 'en', 110, 'metadata', 2),
                      list(mappings.artwork_mappings(catalogs, [])))
        confirmed = [dict(source_edition='en', source_artwork_id=id, source_card_code='BP01-007',
                          target_edition='ja', target_artwork_id=10, status='exact') for id in (110, 111)]
        self.assertFalse(any(r[0] == 'ja' for r in mappings.artwork_mappings(catalogs, confirmed)))
        confirmed[1]['status'] = 'alias'
        self.assertIn(('ja', 10, 'en', 110, 'exact', 2),
                      list(mappings.artwork_mappings(catalogs, confirmed)))
        confirmed[0]['status'] = 'alias'
        self.assertFalse(any(r[0] == 'ja' for r in mappings.artwork_mappings(catalogs, confirmed)))

    def test_explicit_japanese_selection_overrides_only_its_target_edition(self):
        japanese = card(10, managementNumber='A')
        english = [card(20, managementNumber='A'), card(21, managementNumber='B')]
        korean = [card(30, managementNumber='A')]
        selection = dict(source_edition='ja', source_artwork_id=10,
                         source_card_code='BP01-007', target_edition='en',
                         target_artwork_id=21, status='alias')
        result = list(mappings.artwork_mappings(
            {'ja': [japanese], 'en': english, 'ko': korean}, [selection]
        ))
        self.assertIn(('ja', 10, 'en', 21, 'alias', 2), result)
        self.assertIn(('ja', 10, 'ko', 30, 'metadata', 1), result)
        self.assertIn(('en', 20, 'ja', 10, 'metadata', 1), result)
        self.assertNotIn(('en', 21, 'ja', 10, 'alias', 1), result)

    def test_confirmed_unavailable_suppresses_future_automatic_matches(self):
        japanese = card(10, managementNumber='A')
        english = card(20, managementNumber='A')
        selection = dict(source_edition='ja', source_artwork_id=10,
                         source_card_code='BP01-007', target_edition='en',
                         target_artwork_id=None, status='unavailable')
        result = list(mappings.artwork_mappings(
            {'ja': [japanese], 'en': [english], 'ko': []}, [selection]
        ))
        self.assertIn(('ja', 10, 'en', None, 'unavailable', 0), result)
        self.assertNotIn(('ja', 10, 'en', 20, 'metadata', 1), result)
        self.assertIn(('en', 20, 'ja', 10, 'metadata', 1), result)


review_spec = importlib.util.spec_from_file_location(
    'artwork_review', Path(__file__).with_name('artwork-review.py')
)
review = importlib.util.module_from_spec(review_spec)
review_spec.loader.exec_module(review)


class ArtworkReviewTest(unittest.TestCase):
    def test_export_merge_keeps_choices_in_other_directions(self):
        catalogs = {
            'ja': [card(10, managementNumber='A')],
            'en': [card(20, managementNumber='B')],
            'ko': [card(30, managementNumber='C')],
        }
        existing = {'source_edition': 'ja', 'source_artwork_id': 10,
                    'source_card_code': 'BP01-007', 'target_edition': 'en',
                    'target_artwork_id': 20, 'status': 'alias'}
        added = {**existing, 'target_edition': 'ko', 'target_artwork_id': 30}
        choices, updated = review.merge_decisions(catalogs, [existing], [added])
        self.assertEqual(choices, [existing, added])
        self.assertEqual(updated, 1)
        with self.assertRaises(ValueError):
            review.merge_decisions(catalogs, [existing], [added, added])
        with self.assertRaises(ValueError):
            review.merge_decisions(catalogs, [existing], [{**added, 'target_artwork_id': 99}])

    def test_review_only_lists_unresolved_directions_by_default(self):
        catalogs = {
            'ja': [card(10, managementNumber='A')],
            'en': [card(20, managementNumber='B')],
            'ko': [card(30, managementNumber='A')],
        }
        entries = list(review.review_entries(catalogs, [], 'BP01-', False))
        self.assertEqual([(r['source'], r['target']) for r in entries], [('ja', 'en'), ('en', 'ja')])
        self.assertEqual([r['candidates'][0]['id'] for r in entries], [20, 10])
