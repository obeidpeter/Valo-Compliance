from datetime import datetime, timedelta, timezone
import json
from pathlib import Path
import tempfile
import unittest

from catalogue_carry import (
    check_evidence,
    held_regulatory,
    parse,
    read_package,
    Rejected,
    sha,
    source_check,
    SOURCE_PROJECT,
    verify_governance_bundle,
)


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

    def test_governance_bundle_validates_owner_signed_rules_and_active_sale_policies(self):
        now = datetime.now(timezone.utc)
        words = "Approved production refund policy wording for commercial sales."
        bundle = {
            "format": "valo-governance-carry-v1",
            "sourceProject": SOURCE_PROJECT,
            "observedAt": (now - timedelta(minutes=5)).isoformat(),
            "ruleReleases": [
                {
                    "id": "00000000-0000-4000-8000-000000000010",
                    "ruleId": "RULE-01",
                    "version": 1,
                    "status": "published",
                    "manifestHash": "a" * 64,
                    "publishedAt": (now - timedelta(hours=2)).isoformat(),
                    "rule": {"id": "RULE-01", "version": "1", "manifestHash": "a" * 64, "provenance": "owner_signoff"},
                    "publicationBundle": {"kind": "owner_signoff", "candidate": {"risk": "general"}},
                    "signoff": {
                        "id": "00000000-0000-4000-8000-000000000011",
                        "ownerIdentitySha256": "b" * 64,
                        "sourceCheckedAt": (now - timedelta(hours=1)).isoformat(),
                        "confirmedChecks": [],
                    },
                }
            ],
            "salePolicies": [
                {
                    "policy": "refunds",
                    "version": "2026.12",
                    "words": words,
                    "wordsSha256": sha(words.encode()),
                    "approvalReference": "OWNER-REF-001",
                    "effectiveFrom": (now - timedelta(hours=1)).isoformat(),
                    "effectiveTo": None,
                }
            ],
        }
        raw = json.dumps(bundle).encode()
        summary = verify_governance_bundle(raw, sha(raw), now)
        self.assertEqual(summary, {"bundleSha256": sha(raw), "ruleReleases": 1, "salePolicies": 1})
        # Test-prefixed refund policy version is rejected.
        bad_policy = {**bundle, "salePolicies": [{**bundle["salePolicies"][0], "version": "test-refund-1"}]}
        bad_raw = json.dumps(bad_policy).encode()
        with self.assertRaisesRegex(Rejected, "GOVERNANCE_POLICY_VERSION"):
            verify_governance_bundle(bad_raw, sha(bad_raw), now)
        # Non-general risk rule without EDP-005 enhanced checks is rejected.
        high_risk = {
            **bundle,
            "ruleReleases": [
                {
                    **bundle["ruleReleases"][0],
                    "publicationBundle": {"kind": "owner_signoff", "candidate": {"risk": "statutory"}},
                }
            ],
        }
        high_raw = json.dumps(high_risk).encode()
        with self.assertRaisesRegex(Rejected, "GOVERNANCE_RULE_CHECKS_REQUIRED"):
            verify_governance_bundle(high_raw, sha(high_raw), now)


if __name__ == "__main__":
    unittest.main()
