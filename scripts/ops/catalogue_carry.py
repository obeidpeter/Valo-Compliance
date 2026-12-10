"""Check and carry the exact owner-selected editorial package through the protected SQL publisher."""

import argparse
import base64
import binascii
from collections import Counter
from datetime import datetime, timedelta, timezone
import hashlib
import json
from pathlib import Path, PurePosixPath
import re
import subprocess
import sys
from zipfile import BadZipFile, ZipFile


PACKAGE_SHA256 = "fd612c8f809156be2b0981c370cc400df2097efa0468b27cf8951694a7fbd789"
INVENTORY_SHA256 = "51415dafbce2e7117b32c8a1589ae61332c9d31d3140e1e77329b5919f07cbe5"
SOURCE_PROJECT = "dc200a8b-0d2e-4382-a3ce-ce39eb9eb54e"
LICENCE_FILE = "commercial/licence-v1.txt"
MAX_PAYLOAD = 32 * 1024 * 1024
MAX_ASSET = 2 * 1024 * 1024
HEX = re.compile(r"[a-f0-9]{64}\Z")


class Rejected(ValueError):
    """A safe operator-facing reason containing neither private content nor credentials."""


def require(condition, reason):
    if not condition:
        raise Rejected(reason)


def sha(data):
    return hashlib.sha256(data).hexdigest()


def unique_keys(pairs):
    result = {}
    for key, value in pairs:
        require(key not in result, "DUPLICATE_JSON_KEY")
        result[key] = value
    return result


def parse(data):
    return json.loads(data, object_pairs_hook=unique_keys)


def date(value):
    parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    require(parsed.tzinfo is not None, "EVIDENCE_DATE_WITHOUT_TIMEZONE")
    return parsed


def indexed(rows, name):
    result = {r[name]: r for r in rows}
    require(len(result) == len(rows), "DUPLICATE_RELEASE_BINDING")
    return result


def read_package(path):
    require(path.is_file() and path.stat().st_size <= MAX_PAYLOAD, "PACKAGE_SIZE")
    with path.open("rb") as source:
        require(hashlib.file_digest(source, "sha256").hexdigest() == PACKAGE_SHA256, "PACKAGE_DIGEST")
        source.seek(0)
        with ZipFile(source) as archive:
            members = archive.infolist()
            names = {m.filename for m in members}
            require(len(members) == len(names) == 125, "PACKAGE_MEMBERS")
            require(sum(m.file_size for m in members) <= MAX_PAYLOAD, "PACKAGE_EXPANDED_SIZE")
            for member in members:
                name = member.filename
                require(not member.is_dir() and member.file_size <= MAX_ASSET and
                        "\\" not in name and not PurePosixPath(name).is_absolute() and
                        ".." not in PurePosixPath(name).parts, "PACKAGE_MEMBER_NAME_OR_SIZE")
            hashes = parse(archive.read("sha256.json"))
            require(set(hashes) == names - {"sha256.json"}, "PACKAGE_MANIFEST")
            files = {name: archive.read(name) for name in hashes}
    require(all(sha(data) == hashes[name] for name, data in files.items()), "MEMBER_DIGEST")
    inventory_bytes = files.pop("inventory.json")
    require(sha(inventory_bytes) == INVENTORY_SHA256, "INVENTORY_DIGEST")
    inventory = parse(inventory_bytes)
    require(inventory["sourceRuntimeProject"] == SOURCE_PROJECT and inventory["packageVersion"] == 1,
            "SOURCE_PROJECT_OR_VERSION")
    articles, templates = inventory["articles"], inventory["templates"]
    require(Counter(r["kind"] for r in articles) == {
        "industry_guide": 20, "industry_introduction": 20, "practical_guide": 12, "regulatory_guidance": 30
    } and Counter(r["access"] for r in templates) == {"free": 12, "premium": 28}, "INVENTORY_COUNTS")
    indexed(articles + templates, "slug")
    require(len({(r["kind"], r["sourceId"]) for r in articles}) == len(articles), "DUPLICATE_ARTICLE_KEY")
    indexed(templates, "sourceId")
    indexed(templates, "sourceEditionId")
    require(set(files) == {LICENCE_FILE} | {r["textFile"] for r in articles} |
            {r["file"] for r in templates}, "UNREFERENCED_PAYLOAD")
    require(all(sha(files[r["textFile"]]) == r["bodySha256"] for r in articles), "ARTICLE_BODY")
    licence = sha(files[LICENCE_FILE])
    commercial = inventory["commercial"]
    require(licence == commercial["licenceSha256"] and commercial["currency"] == "NGN", "LICENCE")
    premium = []
    for row in templates:
        data = files[row["file"]]
        require(row["format"] == "docx" and row["bytes"] == len(data) and row["sha256"] == sha(data),
                "TEMPLATE_FILE")
        if row["access"] == "premium":
            require(row["currency"] == "NGN" and type(row["amountKobo"]) is int and row["amountKobo"] > 0
                    and row["licenceVersion"] == commercial["licenceVersion"]
                    and row["licenceSha256"] == licence and row["sourceApprovalReference"], "PREMIUM_TERMS")
            premium.append(row)
        else:
            require(all(k not in row for k in ("sourcePriceId", "amountKobo", "sourceApprovalReference",
                                                "licenceVersion", "licenceSha256")), "FREE_EDITION_HAS_TERMS")
    indexed(premium, "sourcePriceId")
    return inventory, inventory_bytes, files


REGULATORY_HOLDS = {
    "LATEST_REGULATORY_DATABASE_EVIDENCE_HELD_OR_CHANGED",
    "CURRENT_REGULATORY_EVIDENCE_HELD_OR_CHANGED",
    "REGULATORY_CHECK_OVER_24H_OR_INVALID",
    "REGULATORY_REFERENCE_EXPIRED",
}


def held_regulatory(proof, rows):
    require(type(proof["promotionReady"]) is bool and proof["promotionReady"] == (proof["holds"] == []),
            "SOURCE_HOLD_SUMMARY")
    reasons = {}
    for hold in proof["holds"]:
        row = rows.get(hold["edition"])
        require(row is not None and row["kind"] == "regulatory_article" and hold["code"] in REGULATORY_HOLDS,
                "NON_PROMOTABLE_CORPUS_CONFLICT")
        entry = reasons.setdefault(row["id"], set())
        require(hold["code"] not in entry, "DUPLICATE_EDITION_HOLD")
        entry.add(hold["code"])
    return reasons


def source_check(row, article, now, permitted_holds=frozenset(), observed=None):
    signed = row["signed_source_check"]
    require(row["distinct_editor_and_publisher"] is True and
            row["source_editor_sha256"] != row["source_publisher_sha256"] and signed["holds"] == [] and
            signed["body_sha256"] == article["bodySha256"] and signed["title"] == article["title"] and
            signed["sources"] and signed["candidate_id"] == article["sourceId"], "SIGNED_REGULATORY_EVIDENCE")
    latest = row["latest_regulatory_check"]
    current = row["current_regulatory_check"]
    observed = now if observed is None else observed
    problems = set()
    for point, code in ((latest, "LATEST_REGULATORY_DATABASE_EVIDENCE_HELD_OR_CHANGED"),
                        (current, "CURRENT_REGULATORY_EVIDENCE_HELD_OR_CHANGED")):
        # A current check of a different edition is corruption, even if the input calls it a source hold.
        require(point and point["candidate_id"] == signed["candidate_id"] and point["title"] == signed["title"]
                and point["body_sha256"] == signed["body_sha256"], "REGULATORY_CHECK_EDITION_CONFLICT")
        same_words = bool(HEX.fullmatch(signed.get("words_sha256") or "")) and (
            point.get("words_sha256") == signed["words_sha256"])
        if point["holds"] or not point["sources"] or not (
                point["evidence_sha256"] == signed["evidence_sha256"] or same_words):
            problems.add(code)
    try:
        current_checked = date(current["checked_at"])
    except (ValueError, TypeError, AttributeError):
        current_checked = None
    if current_checked is None or not observed - timedelta(days=1) <= current_checked <= observed:
        problems.add("REGULATORY_CHECK_OVER_24H_OR_INVALID")
    if any(date(s["validThrough"]) <= observed for s in current["sources"]):
        problems.add("REGULATORY_REFERENCE_EXPIRED")
    require(problems == set(permitted_holds), "REGULATORY_HOLD_EVIDENCE_MISMATCH")
    if not problems:
        require(now - timedelta(days=1) <= current_checked and all(date(s["validThrough"]) > now for s in current["sources"]),
                "REFRESH_REGULATORY_EVIDENCE")


def verify_artifacts(evidence, now):
    assets = indexed(evidence["artifacts"], "id")
    require(0 < len(assets) <= 64, "ARTIFACT_COUNT")
    json_assets = {}
    for key, asset in assets.items():
        binary = base64.b64decode(asset["bytesBase64"], validate=True)
        require(0 < len(binary) <= MAX_ASSET and sha(binary) == asset["hash"], "ARTIFACT_DIGEST")
        if asset["extension"] == "json":
            json_assets[key] = parse(binary)
    for row in evidence["reviewed"]:
        a = row["attestations"]
        refs = [a["provenance"], a["rights"], a["exportReport"], *a["reviews"], *a["exports"].values()]
        rights = json_assets[a["rights"]["id"]]
        require(date(rights["validUntil"]) > now, "AUTHORING_RIGHTS_EXPIRED")
        refs.append(rights["snapshot"])
        if a.get("claimScope"):
            refs.append(a["claimScope"])
        for ref in refs:
            asset = assets[ref["id"]]
            require((asset["hash"], asset["extension"]) == (ref["hash"], ref["extension"]), "ARTIFACT_REF")
        reviews = [json_assets[r["id"]] for r in a["reviews"]]
        require(len(reviews) == 2 and {r["role"] for r in reviews} == {"factual", "challenge"} and
                len({r["providerResponseId"] for r in reviews}) == 2 and all(
                    r["candidateHash"] == row["candidate_hash"] and r["output"]["verdict"] == "pass" and
                    not r["output"]["findings"] and not r["output"]["missingEvidence"] for r in reviews),
                "REVIEWED_VERDICTS")
    return len(assets)


def check_evidence(inventory, raw, expected, now):
    require(HEX.fullmatch(expected) and len(raw) <= MAX_PAYLOAD and sha(raw) == expected,
            "SOURCE_EVIDENCE_DIGEST")
    proof = parse(raw)
    require(proof["format"] == "valo-production-source-evidence-v1" and proof["sourceProject"] == SOURCE_PROJECT
            and proof["projectionSha256"] == inventory["sourceProjectionSnapshotSha256"]
            and proof["priorProvenanceSha256"] == inventory["developmentSourceProvenance"]["recordSha256"],
            "SOURCE_EVIDENCE_ORIGIN")
    checked = date(proof["readAt"])
    require(now - timedelta(days=1) <= checked <= now, "REFRESH_DEVELOPMENT_READBACK")
    all_rows = proof["manual"] + proof["reviewed"]
    indexed(all_rows, "id")
    by_slug = indexed(all_rows, "slug")
    require(len(proof["manual"]) == 120 and len(proof["reviewed"]) == 2 and set(by_slug) ==
            {r["slug"] for r in inventory["articles"] + inventory["templates"]}, "SOURCE_CORPUS")
    holds = held_regulatory(proof, indexed(proof["manual"], "id"))
    held = []
    for row in proof["manual"]:
        require(row["state"] == "published" and not row["closed_at"] and row["active_holds"] == 0 and
                row["version"] == row["latest_release_version"] and row["attribution_recorded"] is True
                and HEX.fullmatch(row["source_editor_sha256"]) and HEX.fullmatch(row["source_publisher_sha256"]),
                "MANUAL_PUBLICATION_OR_HOLD")
        lineage = row["source_release_lineage"]
        require(lineage and row["slug"] == "manual-" + row["item_id"] and
                (lineage[-1]["id"], lineage[-1]["version"], lineage[-1]["digest"], lineage[-1]["state"]) ==
                (row["id"], row["version"], row["digest"], "published"), "MANUAL_RELEASE_LINEAGE")
        if row["kind"] != "regulatory_article":
            last = max(date(row["published_at"]), date(row["latest_editor_review"] or row["published_at"]))
            require(now - timedelta(days=90) < last <= now and date(row["source_review_due"]) > now,
                    "MANUAL_REVIEW_EXPIRED")
    for article in inventory["articles"]:
        row = by_slug[article["slug"]]
        # Thirty legacy article records do not repeat the edition number in the ZIP.
        # Their exact edition and version are pinned by the original source provenance and its checked release lineage.
        require(type(row["version"]) is int and row["version"] > 0 and
                ("version" not in article or row["version"] == article["version"]), "ARTICLE_VERSION")
        if article["publicationMethod"] == "reviewed":
            require(row["status"] == "published" and row["latest_release_version"] == row["version"] and
                    row["id"] == article["sourceVersionId"] and row["template_id"] == article["sourceId"]
                    and row["projected_body_sha256"] == article["bodySha256"] and row["projected_title"] == article["title"]
                    and date(row["review_by"]) > now and row["source_rights_applicability"]["verified"] is True,
                    "REVIEWED_ARTICLE")
        else:
            native_kind = {"industry_guide": "practical_guide", "regulatory_guidance": "regulatory_article"}.get(
                article["kind"], article["kind"])
            require(row["kind"] == native_kind and row["title"] == article["title"]
                    and ("industry" not in article or article["industry"] == row["industry"])
                    and row["body_sha256"] == article["bodySha256"] and
                    HEX.fullmatch(row["digest"]) and
                    ("sourceEditionDigest" not in article or row["digest"] == article["sourceEditionDigest"]),
                    "MANUAL_ARTICLE")
            if row["kind"] == "regulatory_article":
                flags = holds.get(row["id"], set())
                source_check(row, article, now, flags, checked)
                if flags:
                    held.append({"sourceId": article["sourceId"], "edition": row["id"], "codes": sorted(flags)})
    require(len(held) == len(holds), "UNMATCHED_REGULATORY_HOLD")
    carry = proof["commercialSettings"]
    raw_carry = carry["source_setting_value"]
    require((raw_carry is None or type(raw_carry) is bool) and type(carry["purchase_carries_to_later_editions"]) is bool
            and carry["purchase_carries_to_later_editions"] is (True if raw_carry is None else raw_carry),
            "INCONSISTENT_GLOBAL_EDITION_CARRY")
    offers = indexed(proof["offers"], "edition")
    require(len(offers) == len(inventory["templates"]), "SOURCE_OFFER_COUNT")
    for edition in inventory["templates"]:
        row = by_slug[edition["slug"]]
        require(row["id"] == edition["sourceEditionId"] and row["version"] == edition["version"]
                and row["title"] == edition["title"] and row["file_format"] == edition["format"]
                and row["file_sha256"] == edition["sha256"]
                and row["kind"] == ("premium_template" if edition["access"] == "premium" else "template"),
                "TEMPLATE_EDITION_BINDING")
        require(sha(row["template_body"].encode()) == row["body_sha256"], "TEMPLATE_BODY_HASH")
        offer = offers[row["id"]]
        require(offer["slug"] == edition["slug"] and offer["access"] == edition["access"]
                and offer["title"] == edition["title"] and offer["version"] == edition["version"]
                and offer["sha256"] == edition["sha256"] and offer["bytes"] == edition["bytes"]
                and offer["format"] == "docx", "CURRENT_OFFER_EDITION")
        if edition["access"] == "free":
            require(all(offer[k] is None for k in ("price", "amount", "currency", "licence", "tax",
                                                  "approval", "current_count")),
                    "FREE_EDITION_ACTIVE_PRICE")
        else:
            require(offer["price"] == edition["sourcePriceId"] and offer["amount"] == edition["amountKobo"]
                    and offer["currency"] == edition["currency"] and offer["approval"] == edition["sourceApprovalReference"]
                    and offer["licence"] == edition["licenceVersion"] and offer["licencehash"] == edition["licenceSha256"]
                    and sha(offer["licence_text"].encode()) == edition["licenceSha256"]
                    and offer["tax"] == inventory["commercial"]["taxTreatment"]
                    and offer["current_count"] == 1 and offer["vat_basis_points"] == 0
                    and offer["carries_to_later_editions"] is False and offer["carried_from"] is None
                    and date(offer["effective_from"]) <= now
                    and (offer["effective_to"] is None or date(offer["effective_to"]) > now), "CURRENT_PREMIUM_TERMS")
    verify_artifacts(proof, now)
    return sorted(held, key=lambda x: x["sourceId"])


ENHANCED_RULE_CHECKS = frozenset({
    "controlling_text",
    "amendments",
    "effective_dates",
    "exceptions",
    "jurisdiction",
})
SALE_POLICY_VERSION = re.compile(r"[a-z0-9][a-z0-9.-]{1,62}\Z")


def verify_governance_bundle(raw, expected_sha256, now):
    require(HEX.fullmatch(expected_sha256 or "") and len(raw) <= MAX_PAYLOAD and sha(raw) == expected_sha256,
            "GOVERNANCE_BUNDLE_DIGEST")
    bundle = parse(raw)
    require(isinstance(bundle, dict) and bundle.get("format") == "valo-governance-carry-v1"
            and bundle.get("sourceProject") == SOURCE_PROJECT, "GOVERNANCE_BUNDLE_ORIGIN")
    observed = date(bundle["observedAt"])
    require(now - timedelta(days=1) <= observed <= now, "REFRESH_GOVERNANCE_READBACK")
    rules = bundle.get("ruleReleases", [])
    policies = bundle.get("salePolicies", [])
    require(isinstance(rules, list) and isinstance(policies, list) and (len(rules) + len(policies)) > 0,
            "GOVERNANCE_BUNDLE_EMPTY")
    seen_rules = set()
    for row in rules:
        require(isinstance(row, dict) and row.get("status") == "published"
                and type(row.get("version")) is int and row["version"] > 0
                and isinstance(row.get("ruleId"), str) and bool(row["ruleId"])
                and HEX.fullmatch(row.get("manifestHash") or ""), "GOVERNANCE_RULE_INVALID")
        key = (row["ruleId"], row["version"])
        require(key not in seen_rules, "DUPLICATE_GOVERNANCE_RULE")
        seen_rules.add(key)
        rule_obj = row.get("rule")
        pub_obj = row.get("publicationBundle")
        require(isinstance(rule_obj, dict) and isinstance(pub_obj, dict), "GOVERNANCE_RULE_INVALID")
        if rule_obj.get("provenance") == "owner_signoff" or pub_obj.get("kind") == "owner_signoff":
            require(rule_obj.get("provenance") == "owner_signoff" and pub_obj.get("kind") == "owner_signoff"
                    and rule_obj.get("id") == row["ruleId"]
                    and str(rule_obj.get("version")) == str(row["version"])
                    and rule_obj.get("manifestHash") == row["manifestHash"], "GOVERNANCE_RULE_BINDING")
            signoff = row.get("signoff")
            require(isinstance(signoff, dict) and HEX.fullmatch(signoff.get("ownerIdentitySha256") or ""),
                    "GOVERNANCE_RULE_SIGNOFF_REQUIRED")
            checked = date(signoff["sourceCheckedAt"])
            require(now - timedelta(days=1) < checked <= now, "GOVERNANCE_RULE_SOURCE_STALE")
            risk = (pub_obj.get("candidate") or {}).get("risk")
            confirmed = set(signoff.get("confirmedChecks") or [])
            require(risk == "general" or ENHANCED_RULE_CHECKS <= confirmed, "GOVERNANCE_RULE_CHECKS_REQUIRED")
    seen_policies = set()
    for policy in policies:
        require(isinstance(policy, dict) and policy.get("policy") == "refunds", "GOVERNANCE_POLICY_INVALID")
        version = policy.get("version")
        require(isinstance(version, str) and SALE_POLICY_VERSION.fullmatch(version)
                and not version.startswith("test-") and version != "legacy-unconfirmed",
                "GOVERNANCE_POLICY_VERSION")
        key = (policy["policy"], version)
        require(key not in seen_policies, "DUPLICATE_GOVERNANCE_POLICY")
        seen_policies.add(key)
        words = policy.get("words")
        require(isinstance(words, str) and 20 <= len(words) <= 20000
                and sha(words.encode()) == policy.get("wordsSha256"), "GOVERNANCE_POLICY_WORDS")
        require(isinstance(policy.get("approvalReference"), str) and bool(policy["approvalReference"]),
                "GOVERNANCE_POLICY_APPROVAL")
        require(date(policy["effectiveFrom"]) <= now
                and (policy.get("effectiveTo") is None or date(policy["effectiveTo"]) > now),
                "GOVERNANCE_POLICY_DATES")
    return {"bundleSha256": sha(raw), "ruleReleases": len(rules), "salePolicies": len(policies)}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=("inspect-package", "verify-source", "target-preflight",
                                          "stage-reviewed", "rehearse-reviewed", "dry-run", "import", "import-window",
                                          "verify-governance", "dry-run-governance", "import-governance"))
    source = parser.add_mutually_exclusive_group(required=True)
    source.add_argument("--package", type=Path)
    source.add_argument("--inventory", type=Path, help="Exact inventory.json from the pinned ZIP. For verify-source only.")
    source.add_argument("--governance", type=Path, help="Owner-approved rule releases and active sale policies JSON bundle.")
    parser.add_argument("--evidence", type=Path)
    parser.add_argument("--evidence-sha256")
    parser.add_argument("--governance-sha256")
    parser.add_argument("--expected-instance-id")
    parser.add_argument("--expected-storage-sha256")
    args = parser.parse_args()
    if args.action in ("verify-governance", "dry-run-governance", "import-governance"):
        require(args.governance is not None and args.governance.is_file()
                and args.governance.stat().st_size <= MAX_PAYLOAD and bool(args.governance_sha256),
                "PINNED_GOVERNANCE_BUNDLE_REQUIRED")
        raw = args.governance.read_bytes()
        summary = verify_governance_bundle(raw, args.governance_sha256, datetime.now(timezone.utc))
        if args.action == "verify-governance":
            print(json.dumps({**summary, "stage": "governance"}))
            return
        require(args.expected_instance_id and args.expected_storage_sha256, "PINNED_PRODUCTION_TARGET_REQUIRED")
        payload = {"schemaVersion": 1, "bundleSha256": summary["bundleSha256"],
                   "ruleCount": summary["ruleReleases"], "salePolicyCount": summary["salePolicies"],
                   "bundleText": raw.decode()}
        script = Path(__file__).with_name("catalogue_carry_target.mjs")
        result = subprocess.run(["node", str(script), args.action, args.expected_instance_id, args.expected_storage_sha256],
                                input=json.dumps(payload).encode(), check=False)
        raise SystemExit(result.returncode)
    require(args.governance is None, "COMPLETE_PACKAGE_REQUIRED")
    if args.inventory:
        require(args.action == "verify-source" and args.inventory.is_file() and args.inventory.stat().st_size <= MAX_ASSET,
                "COMPLETE_PACKAGE_REQUIRED")
        inventory_bytes = args.inventory.read_bytes()
        require(sha(inventory_bytes) == INVENTORY_SHA256, "INVENTORY_DIGEST")
        inventory = parse(inventory_bytes)
        files = {}
    else:
        inventory, inventory_bytes, files = read_package(args.package)
    report = {"packageSha256": PACKAGE_SHA256, "inventorySha256": sha(inventory_bytes),
              "articles": len(inventory["articles"]), "templates": len(inventory["templates"]),
              "free": 12, "premium": 28}
    if args.action == "inspect-package":
        print(json.dumps({**report, "stage": "package"}))
        return
    require(args.evidence and args.evidence_sha256 and args.evidence.is_file() and
            args.evidence.stat().st_size <= MAX_PAYLOAD, "PINNED_SOURCE_EVIDENCE_REQUIRED")
    raw = args.evidence.read_bytes()
    held = check_evidence(inventory, raw, args.evidence_sha256, datetime.now(timezone.utc))
    report.update(eligibleArticles=len(inventory["articles"])-len(held), eligibleTemplates=len(inventory["templates"]),
                  privateRegulatoryDrafts=len(held), heldRegulatory=held)
    if args.action == "verify-source":
        print(json.dumps({**report, "stage": "source", "checkedPackageFilesHere": args.package is not None,
                          "sourceEvidenceSha256": sha(raw)}))
        return
    require(args.expected_instance_id and args.expected_storage_sha256, "PINNED_PRODUCTION_TARGET_REQUIRED")
    # Pass private inputs on stdin. Arguments and stdout only carry digests, counts and status.
    payload = {"schemaVersion": 1, "packageSha256": PACKAGE_SHA256, "inventorySha256": sha(inventory_bytes),
               "sourceEvidenceSha256": sha(raw), "inventoryText": inventory_bytes.decode(),
               "sourceEvidenceText": raw.decode(), "heldRegulatory": held,
               "files": {k: base64.b64encode(v).decode() for k,v in files.items()}}
    script = Path(__file__).with_name("catalogue_carry_window.mjs" if args.action == "import-window"
                                      else "catalogue_carry_target.mjs")
    result = subprocess.run(["node", str(script), args.action, args.expected_instance_id, args.expected_storage_sha256],
                            input=json.dumps(payload).encode(), check=False)
    raise SystemExit(result.returncode)


if __name__ == "__main__":
    try:
        main()
    except Rejected as error:
        print(str(error), file=sys.stderr)
        sys.exit(1)
    except (OSError, BadZipFile, ValueError, TypeError, KeyError, AttributeError, binascii.Error):
        print("INVALID_OR_UNREADABLE_CATALOGUE_INPUT", file=sys.stderr)
        sys.exit(1)
