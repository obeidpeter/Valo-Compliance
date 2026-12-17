import { randomUUID, createHash } from "node:crypto";
import { readFile, lstat } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { setting } from "../../platform/settings";
import {
  fetchOfficialSource,
  fetchRegisteredSource,
  referenceFor,
  sourceBodyLimit,
  SourceFailure,
  type SourceTransport,
} from "./source-fetch";
import { sourceReference } from "./source-reference";
import { extractSource, EXTRACTION_VERSION } from "./source-extract";
import { storeSourceSnapshot } from "./source-storage";
import { instrumentIdentity } from "./source-identity";
import { assertCapability } from "../../platform/profile-capabilities";
import { manualLabourRetrievalUrl } from "../../platform/manual-labour-source";

/** Why a retained file or its receipt could not be read: missing when it is not there, otherwise unreadable. */
function retainedReadFailure(error: unknown) {
  return new SourceFailure(
    (error as NodeJS.ErrnoException)?.code === "ENOENT"
      ? "SOURCE_RETAINED_MISSING"
      : "SOURCE_RETAINED_UNREADABLE",
  );
}

/** A trusted operator may retain the two NDPC instruments from their official addresses.
 * The receipt records the original retrieval date. The amendment record supplies the independent,
 * pinned digest. Changed bytes, stale observations and a new edition cannot use the retained file.
 */
async function retainedPdfBytes(leadId: string, dir: string, pinnedSha256: string, now: Date) {
  assertCapability("content-tools");
  if (!["S04", "S05"].includes(leadId) || !isAbsolute(dir) || !/^[a-f0-9]{64}$/.test(pinnedSha256))
    throw new SourceFailure("SOURCE_RETAINED_UNSUPPORTED");
  const file = join(dir, leadId + ".pdf"),
    note = join(dir, leadId + ".json");
  let pdf, receipt;
  try {
    [pdf, receipt] = await Promise.all([lstat(file), lstat(note)]);
  } catch (error) {
    throw retainedReadFailure(error);
  }
  if (!pdf.isFile() || pdf.size > sourceBodyLimit(leadId) || !receipt.isFile() || receipt.size > 4096)
    throw new SourceFailure("SOURCE_RETAINED_LIMIT");
  let bytes: Buffer, raw: string;
  try {
    [bytes, raw] = await Promise.all([readFile(file), readFile(note, "utf8")]);
  } catch (error) {
    throw retainedReadFailure(error);
  }
  let doc: Record<string, unknown>;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
      throw new SourceFailure("SOURCE_RETAINED_METADATA_INVALID");
    doc = parsed as Record<string, unknown>;
  } catch (error) {
    if (error instanceof SourceFailure) throw error;
    throw new SourceFailure("SOURCE_RETAINED_METADATA_INVALID");
  }
  const url = referenceFor(leadId).url,
    checked = typeof doc.retrievedAt === "string" ? Date.parse(doc.retrievedAt) : Number.NaN;
  const rawChecksum = createHash("sha256").update(bytes).digest("hex");
  if (
    doc.leadId !== leadId ||
    doc.url !== url ||
    (doc.finalUrl !== undefined && doc.finalUrl !== url) ||
    doc.httpStatus !== 200 ||
    doc.rawSha256 !== rawChecksum ||
    rawChecksum !== pinnedSha256 ||
    bytes.subarray(0, 5).toString() !== "%PDF-" ||
    !Number.isFinite(checked) ||
    checked > +now ||
    +now - checked >= 86_400_000
  )
    throw new SourceFailure("SOURCE_RETAINED_BINDING_INVALID");
  return { bytes, rawChecksum, url, checked };
}

export async function readRetainedOfficialPdf(leadId: string, dir: string, pinnedSha256: string, now: Date) {
  const { bytes, rawChecksum, url, checked } = await retainedPdfBytes(leadId, dir, pinnedSha256, now);
  const { text } = await extractSource(bytes, "application/pdf", sourceBodyLimit(leadId));
  return {
    leadId,
    url,
    checkedAt: new Date(checked).toISOString(),
    rawChecksum,
    text,
    mime: "application/pdf",
    retrieval: "retained_official_pdf" as const,
  };
}

/** Only the development owner's explicit S04 check can supply a pin. The live response is
 * authoritative even if changed. An operator's dated receipt is used only on a direct 403. */
export async function retainedOwnerSource(
  id: string,
  live: Awaited<ReturnType<typeof fetchOfficialSource>>,
  pin: string | undefined,
  dir: string | undefined,
  now: Date,
) {
  if (!pin || !dir || id !== "S04" || live.status !== 403 || live.finalUrl !== referenceFor(id).url) return;
  try {
    const { bytes, url, checked } = await retainedPdfBytes(id, dir, pin, now);
    return { status: 200, bytes, mime: "application/pdf", finalUrl: url, fetchedAt: new Date(checked) };
  } catch (error) {
    // No retained copy on disk: fall back cleanly to recording the direct HTTP 403 response.
    if (error instanceof SourceFailure && error.code === "SOURCE_RETAINED_MISSING") return undefined;
    throw error;
  }
}

// NIPC's mobile host stopped presenting a trusted certificate. The original URL remains part
// of the signed evidence. Accept exactly its reviewed bytes on the Commission's main host and
// retain the actual retrieval address as well. Never follow a cross-host redirect or relax TLS.
export async function readManualLabourFile(pin: string | undefined, send?: SourceTransport) {
  assertCapability("content-tools");
  const exact = manualLabourRetrievalUrl(referenceFor("NIPC-LABOUR-ACT").url, pin);
  if (!exact) throw new SourceFailure("SOURCE_NIPC_EDITION_UNKNOWN");
  const result = await fetchRegisteredSource(exact, send);
  if (
    result.status !== 200 ||
    result.finalUrl !== exact ||
    result.mime !== "application/pdf" ||
    createHash("sha256").update(result.bytes).digest("hex") !== pin
  )
    throw new SourceFailure("SOURCE_NIPC_EDITION_CHANGED");
  return result;
}

/** A one-off read for a manual source check. It neither registers a watch nor starts a worker. */
export async function readManualOfficialSource(leadId: string, pinnedSha256?: string) {
  assertCapability("content-tools");
  const isLabour = leadId === "NIPC-LABOUR-ACT";
  const response = isLabour ? await readManualLabourFile(pinnedSha256) : await fetchOfficialSource(leadId);
  const dir = setting("VALO_MANUAL_OFFICIAL_CAPTURE_DIR");
  if (response.status === 403 && pinnedSha256 && dir && ["S04", "S05"].includes(leadId))
    return readRetainedOfficialPdf(leadId, dir, pinnedSha256, new Date());
  if (response.status !== 200) throw new SourceFailure(`SOURCE_HTTP_${response.status}`);
  const { text } = await extractSource(response.bytes, response.mime, sourceBodyLimit(leadId));
  return {
    leadId,
    url: referenceFor(leadId).url,
    ...(isLabour ? { retrievalUrl: response.finalUrl } : {}),
    checkedAt: response.fetchedAt.toISOString(),
    retrieval: "official_url" as const,
    rawChecksum: createHash("sha256").update(response.bytes).digest("hex"),
    text,
    // Whether it was a web page, which is compared by its words, or a file, compared by its bytes.
    mime: response.mime,
  };
}
/**
 * The daily check's capture of one watched source: a lead kept in the repository, or a source a Content
 * editor added to the register (docs/architecture/source-register.md, slice 2), fetched at its address on
 * a policy host. `send` is for tests of a registered source, so that nothing is sent.
 */
export async function captureReference(id: string, send?: SourceTransport, ownerPin?: string) {
  const { db, valoSourceSnapshots } = await import("@workspace/db");
  assertCapability("content-tools");
  const lead = await sourceReference(db, id);
  let identity: ReturnType<typeof instrumentIdentity> = null;
  const row: typeof valoSourceSnapshots.$inferInsert = {
    id: randomUUID(),
    sourceId: lead.id,
    url: lead.url,
    attemptedAt: new Date(),
    status: "held_transport",
    extractionVersion: EXTRACTION_VERSION,
    metadata: {
      declaredTitle: lead.title,
      rights: "unassessed",
      issuingBody: null,
      jurisdiction: null,
      effectiveFrom: null,
      effectiveTo: null,
      sourceCheckedAt: null,
      aiReviewedAt: null,
      publishedAt: null,
      publication: "held",
      untrustedInput: true,
    },
  };
  try {
    const live =
      lead.origin === "repository"
        ? await fetchOfficialSource(id)
        : await fetchRegisteredSource(lead.url, send);
    const retained =
      ownerPin && lead.origin === "repository"
        ? await retainedOwnerSource(
            id,
            live,
            ownerPin,
            setting("VALO_MANUAL_OFFICIAL_CAPTURE_DIR"),
            new Date(),
          )
        : undefined;
    if (retained) {
      row.metadata = {
        ...row.metadata,
        retrieval: "retained_official_pdf",
        retrievedAt: retained.fetchedAt.toISOString(),
        directStatus: live.status,
        directAttemptAt: live.fetchedAt.toISOString(),
        directResponseHash: createHash("sha256").update(live.bytes).digest("hex"),
      };
    }
    const response = retained ?? live;
    Object.assign(row, {
      finalUrl: response.finalUrl,
      fetchedAt: response.fetchedAt,
      httpStatus: response.status,
      mime: response.mime,
      bytes: response.bytes.length,
      rawChecksum: createHash("sha256").update(response.bytes).digest("hex"),
    });
    row.status = "held_storage";
    const raw = await storeSourceSnapshot(row.id, "raw", response.bytes, sourceBodyLimit(id));
    row.rawObjectKey = raw.key;
    if (response.status < 200 || response.status >= 300) {
      row.status = "held_http";
      row.failureCode = `SOURCE_HTTP_${response.status}`;
    } else {
      row.status = "held_extraction";
      const extracted = await extractSource(response.bytes, response.mime, sourceBodyLimit(id));
      identity = instrumentIdentity(id, extracted.text, extracted.title);
      row.status = "held_storage";
      const text = await storeSourceSnapshot(row.id, "text", Buffer.from(extracted.text));
      row.textChecksum = text.checksum;
      row.textObjectKey = text.key;
      row.status = identity?.status === "held_title_unconfirmed" ? "held_identity" : "retrieved_unreviewed";
      if (row.status === "held_identity") row.failureCode = "SOURCE_CONTENT_TITLE_NOT_CONFIRMED";
      row.metadata = {
        ...row.metadata,
        retrievedTitle: extracted.title,
        locators: extracted.locators,
        textCharacters: extracted.text.length,
        identity,
      };
    }
  } catch (error) {
    const networkCode =
      error &&
      typeof error === "object" &&
      "code" in error &&
      typeof error.code === "string" &&
      /^[A-Z_0-9]{1,50}$/.test(error.code)
        ? error.code
        : "FAILED";
    row.failureCode =
      error instanceof SourceFailure
        ? error.code
        : row.status === "held_storage"
          ? "SOURCE_STORAGE_FAILED"
          : row.status === "held_extraction"
            ? "SOURCE_EXTRACTION_FAILED"
            : `SOURCE_TRANSPORT_${networkCode}`;
  }
  await db.insert(valoSourceSnapshots).values(row);
  return {
    id: row.id,
    sourceId: row.sourceId,
    status: row.status,
    failureCode: row.failureCode ?? null,
    httpStatus: row.httpStatus ?? null,
    fetchedAt: row.fetchedAt?.toISOString() ?? null,
    rawChecksum: row.rawChecksum ?? null,
    textChecksum: row.textChecksum ?? null,
    rawStored: Boolean(row.rawObjectKey),
    textStored: Boolean(row.textObjectKey),
    bytes: row.bytes ?? null,
    identity,
    publication: "held" as const,
  };
}
