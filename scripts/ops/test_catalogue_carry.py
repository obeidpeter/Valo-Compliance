from datetime import datetime, timedelta, timezone
from pathlib import Path
import tempfile
import unittest

from catalogue_carry import check_evidence, held_regulatory, parse, read_package, Rejected, sha, source_check


class CarryValidation(unittest.TestCase):
    def test_altered_archive_rejected_before_reading_contents(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "package.zip"
            path.write_bytes(b"modified archive")
            with self.assertRaisesRegex(Rejected, "PACKAGE_DIGEST"):
                read_package(path)

    def test_digest_substitution_and_duplicate_json_keys(self):
        with self.assertRaisesRegex(Rejected, "SOURCE_EVIDENCE_DIGEST"):
            check_evidence({}, b"{}", sha(b"another proof"), datetime.now(timezone.utc))
        with self.assertRaisesRegex(Rejected, "DUPLICATE_JSON_KEY"):
            parse(b'{"holds":[],"holds":["withdrawn"]}')

    def test_current_source_must_match_the_owner_signed_words_and_edition(self):
        now = datetime.now(timezone.utc)
        article = {"title": "Example", "sourceId": "GUD-01", "bodySha256": "1" * 64}
        signed = {"candidate_id": "GUD-01", "title": "Example", "body_sha256": article["bodySha256"],
                  "evidence_sha256": "2" * 64, "words_sha256": "3" * 64, "holds": [],
                  "checked_at": (now - timedelta(hours=1)).isoformat(),
                  "sources": [{"validThrough": (now + timedelta(days=1)).isoformat()}]}
        row = {"signed_source_check": signed, "distinct_editor_and_publisher": True,
               "source_editor_sha256": "4" * 64, "source_publisher_sha256": "5" * 64,
               "current_regulatory_check": {**signed, "evidence_sha256": "6" * 64},
               "latest_regulatory_check": signed}
        source_check(row, article, now)
        for change in ({"words_sha256": "7" * 64}, {"holds": ["source unavailable"]},
                       {"body_sha256": "8" * 64}, {"sources": [{"validThrough": now.isoformat()}]}):
            invalid = {**row, "current_regulatory_check": {**row["current_regulatory_check"], **change}}
            with self.assertRaises(Rejected):
                source_check(invalid, article, now)
        changed = {**row, "current_regulatory_check": {**row["current_regulatory_check"], "words_sha256": "7" * 64}}
        source_check(changed, article, now, {"CURRENT_REGULATORY_EVIDENCE_HELD_OR_CHANGED"})
        with self.assertRaisesRegex(Rejected, "REGULATORY_HOLD_EVIDENCE_MISMATCH"):
            source_check(row, article, now, {"CURRENT_REGULATORY_EVIDENCE_HELD_OR_CHANGED"})

    def test_any_commercial_or_editorial_drift_aborts_even_if_reported_as_a_hold(self):
        code = "CURRENT_REGULATORY_EVIDENCE_HELD_OR_CHANGED"
        proof = {"promotionReady": False, "holds": [{"edition": "a", "code": code}]}
        self.assertEqual(held_regulatory(proof, {"a": {"id": "a", "kind": "regulatory_article"}}), {"a": {code}})
        with self.assertRaisesRegex(Rejected, "NON_PROMOTABLE_CORPUS_CONFLICT"):
            held_regulatory(proof, {"a": {"id": "a", "kind": "premium_template"}})
        bad = {"promotionReady": False, "holds": [{"edition": "a", "code": "MANUAL_EDITION_DRIFT"}]}
        with self.assertRaisesRegex(Rejected, "NON_PROMOTABLE_CORPUS_CONFLICT"):
            held_regulatory(bad, {"a": {"id": "a", "kind": "regulatory_article"}})


if __name__ == "__main__":
    unittest.main()
