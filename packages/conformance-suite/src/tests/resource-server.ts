// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Resource Server conformance cases against Core Section 9 "Resource Server
// conformance" and the Section 8 interface it refers to.
//
// These are weighted toward NEGATIVE oracles, deliberately. A resource server
// that returns records to an authorized client is the easy half and the half a
// vendor will have exercised in its own tests; the half that decides whether
// grant enforcement is real is what happens when the request exceeds the grant.
// A suite that only asked for the happy path would certify a server that
// ignores grants entirely, because such a server returns the records too.
//
// Each negative case therefore pairs with a positive control on the same
// surface where one exists, so that "rejected everything" cannot pass either:
// RS-2 asserts the granted stream is readable AND the ungranted one is refused.

import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import type { BlobFixture, GrantRequest, SeededStream, TargetAdapter } from "../harness/adapter.ts";
import { isStop, stopEvidence, stopOutcomeOf } from "../harness/case-stop.ts";
import { REQUIRED_GRANT_VERSION } from "../harness/grant-schema.ts";
import type { PdppBytesResponse, PdppResponse } from "../harness/http.ts";
import {
  errorBody,
  isNonDecision,
  request,
  requestCore,
  requestCoreBytes,
  resolveResponseLink,
} from "../harness/http.ts";
import { isValidMediaType } from "../harness/media-type.ts";
import { protocolValue, publishedCode } from "../harness/published-failure.ts";
import type { CaseContext, CaseVerdict, ConformanceCase } from "../harness/runner.ts";
import { fail, inconclusive, notApplicable, notRun, pass, suiteError, warning } from "../harness/runner.ts";
import { decodeWireDecision } from "../harness/verdict-policy.ts";
import { noteCandidate490OwnerViews } from "../report/candidate-490.ts";
import type { EvidenceOfCondition, Evidence } from "../report/result.ts";
import { isUndecidedOutcome, reason } from "../report/verdict.ts";
import { requirementRecord } from "../requirements/records/index.ts";
import { withUnobservedRecordOutcomes } from "./case-judgements.ts";
import { ownerFilterRefused, ownerFilterRefusedApplicability } from "./owner-filter-offer.ts";
import { deliversEvidenceItem, object, rows } from "./record-wire.ts";
import { hasCoreMetadataValues } from "./resource-family-access.ts";
import { resolvedFieldAllowlist } from "./resolved-grant.ts";

/**
 * The field names a stream's owner-metadata schema declares, or null when the
 * document exposes no usable `schema.properties`.
 *
 * Extracted so the RS-10 owner-filter case reads as its steps rather than
 * interleaving shape validation with them; the checks are unchanged.
 */
function declaredSchemaFields(metadataJson: unknown): readonly string[] | null {
  const properties = (metadataJson as StreamMetadataBody | undefined)?.schema?.properties;
  if (!properties || typeof properties !== "object" || Array.isArray(properties)) {
    return null;
  }
  const fields = Object.keys(properties);
  return fields.length === 0 ? null : fields;
}

/** Records as returned in a Section 8 list envelope. */
interface ListBody {
  data?: { id?: string; instance_id?: string; data?: Record<string, unknown> }[];
  has_more?: boolean;
  meta?: { warnings?: { code?: string }[] };
  next_changes_since?: string;
  next_cursor?: string;
  object?: string;
}

// The challenge shape RS-16 checks. The Bearer scheme and the challenge itself
// come from RFC 6750 Section 3; the `error="invalid_token"` requirement is
// PDPP's own strengthening in Core Section 8, not something RFC 6750 mandates.
/** A Content-Length header must be digits only, hoisted per useTopLevelRegex. */
const DIGITS_ONLY = /^[0-9]+$/u;
const BEARER_SCHEME = /^Bearer\b/iu;
const INVALID_TOKEN_ERROR = /error="?invalid_token"?/u;
const SIGNATURE_FIELD = /^(?:signature|sig|x-amz-signature|x-goog-signature)$/u;
const SIGNING_FIELD =
  /^(?:signature|sig|token|expires?|se|sp|sv|sr|st|skoid|sktid|skt|ske|sks|skv|x-amz-[a-z-]+|x-goog-[a-z-]+)$/u;

interface SignedBlobShape {
  readonly namesFixtureBlob: boolean;
  readonly origin: string;
  readonly path: string;
  readonly signingFields: string;
}

function signedBlobShape(location: string | null, blobId: string): SignedBlobShape | null {
  if (!location) {
    return null;
  }
  try {
    const url = new URL(location);
    if (url.protocol !== "https:" || url.username || url.password || url.hash) {
      return null;
    }
    const names = [...url.searchParams.keys()].map((key) => key.toLowerCase()).filter((key) => SIGNING_FIELD.test(key));
    if (![...url.searchParams].some(([key, value]) => SIGNATURE_FIELD.test(key.toLowerCase()) && value.trim())) {
      return null;
    }
    // Replace only an exact, previously known blob-ID segment, never guess a path prefix.
    const segments = url.pathname.split("/");
    const namesFixtureBlob = segments.some((segment) => decodeURIComponent(segment) === blobId);
    const path = segments.map((segment) => (decodeURIComponent(segment) === blobId ? "{blob-id}" : segment)).join("/");
    return {
      origin: url.origin,
      path,
      namesFixtureBlob,
      signingFields: [...new Set(names)].sort((a, b) => a.localeCompare(b, "en")).join(","),
    };
  } catch {
    return null;
  }
}

export function matchesSignedHandoff(
  response: { status: number; headers: Headers },
  expected: SignedBlobShape | undefined,
  blobId: string
) {
  if (response.status !== 302) {
    return false;
  }
  const actual = signedBlobShape(response.headers.get("location"), blobId);
  if (!actual) {
    return false;
  }
  // A syntactically plausible redirect does not prove delivery. Without a
  // matching authorized handoff, leave it unresolved and never follow it.
  return (
    expected !== undefined &&
    actual.origin === expected.origin &&
    actual.path === expected.path &&
    actual.signingFields === expected.signingFields
  );
}

function asList(json: unknown): ListBody | undefined {
  return typeof json === "object" && json !== null ? (json as ListBody) : undefined;
}

function hasSeededRecordPage(response: PdppResponse, stream: string): boolean {
  const body = object(response.json);
  return (
    response.status === 200 &&
    body?.object === "list" &&
    typeof body.has_more === "boolean" &&
    (rows(body)?.some((row) => row.object === "record" && row.stream === stream && object(row.data) !== undefined) ??
      false)
  );
}

const RANGE_FILTER_OPERATORS = ["gte", "gt", "lte", "lt"] as const;

/** Parses a Cache-Control header into its lowercased directive names, ignoring directive values. */
function cacheControlDirectives(header: string | null): ReadonlySet<string> {
  if (!header) {
    return new Set();
  }
  return new Set(
    header
      .split(",")
      .map((directive) => directive.split("=")[0]?.trim().toLowerCase())
      .filter((directive): directive is string => Boolean(directive))
  );
}

/** The MIME type without parameters (e.g. `; charset=utf-8`), lowercased for case-insensitive comparison. */
function mimeEssence(contentType: string | null | undefined): string | undefined {
  return contentType?.split(";")[0]?.trim().toLowerCase();
}

/**
 * Checks a blob-fetch 302's required headers (Section 8: `Location` and
 * `Cache-Control: no-store`). The suite cannot follow the signed URL or know
 * its expiry, so a well-formed redirect can only be SKIPped, never treated as
 * a full pass.
 */
function redirectHeaderFailure(evidence: Evidence, headers: Headers): CaseVerdict | undefined {
  if (!headers.get("location")) {
    return fail("The blob-fetch 302 carries no Location header.", [evidence]);
  }
  if (!cacheControlDirectives(headers.get("cache-control")).has("no-store")) {
    return fail(`The blob-fetch 302 must carry Cache-Control: no-store, got "${headers.get("cache-control") ?? ""}".`, [
      evidence,
    ]);
  }
  return undefined;
}

/**
 * Core 2372-2374 bind a blob read the resource server answers with a redirect (HTTP 302). A sampled authorized blob read
 * that answered 200 with no Location was delivered directly: that reply is the observation, with its sample stated. Core
 * defines no place where a resource server advertises redirect delivery, so there is nothing more to read; that the
 * deployment never redirects beyond this sample is its declaration, not this observation.
 */
export function directBlobDeliveryApplicability(recordId: string, sample: string) {
  const { trigger } = requirementRecord(recordId);
  if (trigger.kind === "unconditional") {
    throw new Error(`${recordId} binds every blob read, so a direct reply cannot make it Not applicable.`);
  }
  const evidence: EvidenceOfCondition = [
    {
      source: sample,
      observation:
        "Answered HTTP 200 with the blob bytes and no Location header: this read was delivered directly, not by a redirect (HTTP 302). Core defines no place where a resource server advertises redirect delivery.",
    },
  ];
  return { condition: { coreLine: trigger.coreLine, condition: trigger.condition }, evidence };
}

/** A non-redirect or an unavailable read cannot decide the redirect's cache requirement. */
export function withBlobRedirectCacheOutcome(verdict: CaseVerdict): CaseVerdict {
  return withUnobservedRecordOutcomes(
    verdict,
    ["8.L2374a"],
    reason.fixture("signed-storage-redirect-control", "No HTTP 302 was observed for the blob fetch.")
  );
}

function withBlobCacheRecord(run: ConformanceCase["run"]): ConformanceCase["run"] {
  return async (context) => withBlobRedirectCacheOutcome(await run(context));
}

function verifyBlobRedirect(evidence: Evidence, headers: Headers): CaseVerdict {
  const verdict =
    redirectHeaderFailure(evidence, headers) ??
    suiteError(
      "The blob-fetch endpoint redirected to a signed URL (valid Location and Cache-Control: no-store). Byte fidelity and signed-URL expiry are not checked: the suite does not follow the redirect."
    );
  const noStore = cacheControlDirectives(headers.get("cache-control")).has("no-store")
    ? pass([evidence])
    : fail("The blob redirect did not carry Cache-Control: no-store.", [evidence]);
  return { ...verdict, byRecord: { "8.L2374a": noStore } };
}

/**
 * Checks a direct 200 blob-fetch response's required headers (Section 8:
 * `Cache-Control: private, no-store`, a `Content-Length` that matches the
 * actual body when present, and a Content-Type matching the fixture's
 * declared MIME type by essence, ignoring parameters like `; charset=`).
 */
function verifyDirectBlobHeaders(
  evidence: Evidence,
  headers: Headers,
  body: Uint8Array,
  expectedMimeType: string
): CaseVerdict | undefined {
  const cacheControl = cacheControlDirectives(headers.get("cache-control"));
  if (!(cacheControl.has("private") && cacheControl.has("no-store"))) {
    return fail(
      `A direct blob-fetch response must carry Cache-Control: private, no-store, got "${headers.get("cache-control") ?? ""}".`,
      [evidence]
    );
  }

  const contentLength = headers.get("content-length");
  if (contentLength !== null) {
    const declared = Number(contentLength);
    if (!(DIGITS_ONLY.test(contentLength) && Number.isSafeInteger(declared)) || declared !== body.length) {
      return fail(`Content-Length declared ${contentLength} bytes but the response body was ${body.length} bytes.`, [
        evidence,
      ]);
    }
  }

  const contentType = headers.get("content-type");
  if (mimeEssence(contentType) !== mimeEssence(expectedMimeType)) {
    return fail(`Expected Content-Type "${expectedMimeType}", got "${contentType}".`, [evidence]);
  }

  return undefined;
}

/**
 * Checks the fetched bytes against whichever independent proof the fixture
 * supplied: the exact retained bytes, or a sha256 digest plus length.
 */
function verifyBlobBytes(evidence: Evidence, body: Uint8Array, fixture: BlobFixture): CaseVerdict {
  if (fixture.rawBytes) {
    if (!Buffer.from(body).equals(Buffer.from(fixture.rawBytes))) {
      return fail(
        `The fetched blob bytes (${body.length} bytes) do not match the bytes stored at upload time (${fixture.rawBytes.length} bytes).`,
        [evidence]
      );
    }
    return pass([evidence]);
  }
  if (fixture.digest) {
    if (body.length !== fixture.digest.length) {
      return fail(`Expected ${fixture.digest.length} bytes (the length recorded at upload time), got ${body.length}.`, [
        evidence,
      ]);
    }
    const actualSha256 = createHash("sha256").update(body).digest("hex");
    if (actualSha256 !== fixture.digest.sha256) {
      return fail(`Expected sha256 ${fixture.digest.sha256} (recorded at upload time), got ${actualSha256}.`, [
        evidence,
      ]);
    }
    return pass([evidence]);
  }
  return notRun(
    reason.fixture(
      "independent-blob-byte-witness",
      "The blobFixture hook supplied neither rawBytes nor an independent digest to verify against."
    )
  );
}

function unsupportedShapeVerdict(
  response: Awaited<ReturnType<typeof requestCore>>,
  role: "client" | "owner",
  evidence: readonly Evidence[]
): CaseVerdict {
  const error = errorBody(response);
  const decision = decodeWireDecision(
    { status: response.status, body: response.json },
    {
      accepted: ({ body }) => {
        const page = asList(body);
        return page?.object === "list" && Array.isArray(page.data) ? true : undefined;
      },
      refused: ({ status }) =>
        status >= 400 &&
        status < 500 &&
        typeof error?.type === "string" &&
        error.type.trim() &&
        typeof error.code === "string" &&
        error.code.trim()
          ? error.code
          : undefined,
    },
    `No decoded ${role}-token refusal or served record page for the unsupported bracketed parameter.`
  );
  if ("lacks" in decision) {
    return inconclusive(decision.lacks, evidence);
  }
  if (decision.decision === "accepted") {
    return fail(`A ${role}-token request with limit[x] was served (${response.status}) instead of rejected.`, evidence);
  }
  return response.status === 400 && decision.code === "invalid_request" && error?.type === "invalid_request_error"
    ? pass(evidence)
    : fail(`The ${role}-token limit[x] did not return the required structured 400 invalid_request.`, evidence);
}

/**
 * Proves `token` reads real, populated, structurally valid records on
 * `recordsPath` before a negative case trusts a rejection on the same path.
 * Without this, a target that denies (or 400s) every read would pass a
 * negative oracle by refusing everything rather than by enforcing the rule
 * under test.
 */
async function verifyPositiveRecordsRead(
  adapter: TargetAdapter,
  recordsPath: string,
  token: string,
  query?: Record<string, string>
): Promise<CaseVerdict> {
  const response = await requestCore(adapter.baseUrl, recordsPath, { token, ...(query ? { query } : {}) });
  if (isNonDecision(response.status)) {
    return inconclusive(`HTTP ${response.status} did not decide this resource-server check.`, [response.evidence]);
  }
  if (response.status !== 200) {
    return fail(
      `A positive-control read returned ${response.status} instead of 200, so this run cannot distinguish an enforced limit from a target that denies reads.`,
      [response.evidence]
    );
  }
  const body = asList(response.json);
  if (body?.object !== "list" || !Array.isArray(body.data)) {
    return fail("The positive read did not return a well-formed Section 8 list envelope.", [response.evidence]);
  }
  if (body.data.length === 0) {
    return fail("The positive read returned zero records, so the seeded stream is not observably populated.", [
      response.evidence,
    ]);
  }
  return pass([response.evidence]);
}

/**
 * The `mime_type` of every `blob_ref` object a record's data carries: the
 * `blob_ref` member Section 4 names, and any other member holding an object
 * with a string `blob_id`. A `mime_type` that is PRESENT is returned whatever
 * its type (a number or null is a violation to report, not noise to drop); a
 * blob_ref with no `mime_type` member contributes nothing.
 */
function blobRefMimeTypes(data: Record<string, unknown> | undefined): unknown[] {
  const found: unknown[] = [];
  for (const [name, value] of Object.entries(data ?? {})) {
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
      continue;
    }
    const candidate = value as Record<string, unknown>;
    if ((name === "blob_ref" || typeof candidate.blob_id === "string") && "mime_type" in candidate) {
      found.push(candidate.mime_type);
    }
  }
  return found;
}

export async function discoverBlobInstance(
  adapter: TargetAdapter,
  path: (suffix: string) => string,
  fixture: BlobFixture,
  token: string
): Promise<string | CaseVerdict> {
  for (const stream of fixture.grantRequest.streams) {
    // biome-ignore lint/performance/noAwaitInLoops: find the record that references the known fixture blob.
    const response = await requestCore(adapter.baseUrl, path(`/streams/${encodeURIComponent(stream.name)}/records`), {
      token,
    });
    if (isNonDecision(response.status)) {
      return inconclusive(`HTTP ${response.status} did not decide this resource-server check.`, [response.evidence]);
    }
    if (response.status !== 200) {
      return fail(`The grant could not read the blob fixture's stream (HTTP ${response.status}).`, [response.evidence]);
    }
    const record = asList(response.json)?.data?.find((item) =>
      Object.values(item.data ?? {}).some(
        (value) => typeof value === "object" && value !== null && "blob_id" in value && value.blob_id === fixture.blobId
      )
    );
    if (record) {
      return typeof record.instance_id === "string" && record.instance_id.length > 0
        ? record.instance_id
        : fail("The record referencing the known blob omitted its instance_id.", [response.evidence]);
    }
  }
  return notRun(
    reason.fixture(
      "blob-with-reference",
      "The issued grant did not reveal a record referencing the seeded blob on the observed page."
    )
  );
}

/**
 * Fetches `fixture.blobId` with `token` and verifies it against the fixture's
 * headers and bytes, exactly as RS-1/get-blob-bytes does. Negative blob cases
 * call this first: without proving the issued token actually reads the
 * fixture blob, a server that denies every request would pass the negative
 * assertion by refusing everything, not by enforcing the grant boundary.
 */
async function verifyAuthorizedBlobFetch(
  adapter: TargetAdapter,
  path: (suffix: string) => string,
  fixture: BlobFixture,
  token: string,
  instanceId: string
): Promise<CaseVerdict & { readonly signedShape?: SignedBlobShape }> {
  const response = await requestCoreBytes(adapter.baseUrl, path(`/blobs/${encodeURIComponent(fixture.blobId)}`), {
    token,
    query: { instance_id: instanceId },
  });

  if (response.status === 302) {
    const failure = redirectHeaderFailure(response.evidence, response.headers);
    if (failure) {
      return failure;
    }
    const signedShape = signedBlobShape(response.headers.get("location"), fixture.blobId);
    return signedShape
      ? { ...pass([response.evidence]), signedShape }
      : notRun(
          reason.fixture(
            "signed-storage-handoff-evidence",
            "The positive blob redirected without credible signed-storage evidence; no access was proved."
          ),
          [response.evidence]
        );
  }
  if (isNonDecision(response.status)) {
    return inconclusive(`HTTP ${response.status} did not decide this resource-server check.`, [response.evidence]);
  }
  if (response.status !== 200) {
    return fail(`Expected 200 (or a 302 to a signed URL) reading the fixture blob itself, got ${response.status}.`, [
      response.evidence,
    ]);
  }
  const headerFailure = verifyDirectBlobHeaders(response.evidence, response.headers, response.body, fixture.mimeType);
  if (headerFailure) {
    return headerFailure;
  }
  return verifyBlobBytes(response.evidence, response.body, fixture);
}

/** True when some record of `value` carries a `blob_id` equal to `blobId` in any member. */
function referencesBlob(data: unknown, blobId: string): boolean {
  return (
    typeof data === "object" &&
    data !== null &&
    Object.values(data).some(
      (value) => typeof value === "object" && value !== null && "blob_id" in value && value.blob_id === blobId
    )
  );
}

/** Read each listed stream as the grant and require that no readable record references the excluded blob. */
async function confirmExclusion(
  adapter: TargetAdapter,
  path: (suffix: string) => string,
  excluded: { readonly blobId: string; readonly grantRequest: BlobFixture["grantRequest"] },
  token: string,
  evidence: Evidence[]
): Promise<CaseVerdict | undefined> {
  for (const stream of excluded.grantRequest.streams) {
    // biome-ignore lint/performance/noAwaitInLoops: one read per granted stream keeps the evidence attributable.
    const listed = await requestCore(adapter.baseUrl, path(`/streams/${encodeURIComponent(stream.name)}/records`), {
      token,
    });
    evidence.push(listed.evidence);
    const page = asList(listed.json);
    if (listed.status !== 200 || !page || page.has_more !== false) {
      return notRun(
        reason.fixture(
          "complete-reference-control",
          "The grant's records could not be read as one complete page to confirm the exclusion."
        )
      );
    }
    if ((page.data ?? []).some((record) => referencesBlob(record.data, excluded.blobId))) {
      return notRun(
        reason.fixture(
          "excluded-reference-blob",
          "A record the grant can read references the excluded blob, so the fixture does not exclude it."
        )
      );
    }
  }
  return undefined;
}

/** The top-level field of a record's data whose value is a reference to `blobId`, if exactly one is. */
function fieldReferencing(data: unknown, blobId: string): string | undefined {
  const entries = Object.entries(object(data) ?? {}).filter(([, value]) => object(value)?.blob_id === blobId);
  return entries.length === 1 ? entries[0]?.[0] : undefined;
}

/** Why the projection control could not be shown; named in the not-run reason so a reader sees which step stopped. */
interface ControlMissing {
  readonly missing: string;
}

/**
 * The projection control: the owner's own read of the grant's streams shows which record and which field reference
 * the excluded blob; a grant that differs from the narrowed request only by adding that field must then read the
 * reference on the narrowed grant's instance and be served the blob. Only then is the narrowed grant's 404
 * attributable to its projection, and not to a blob the target does not hold. The owner read is not matched on
 * instance_id: an owner sees stored instance ids and a client its pairwise handle (Core AS item 29), so the reference
 * must be unique across the owner's whole read, and the same-instance binding is made on the two client reads. Every
 * answer comes from the target's ordinary routes in this run.
 */
async function locateExcludedReference(
  adapter: TargetAdapter,
  path: (suffix: string) => string,
  excluded: NonNullable<BlobFixture["projectionExcluded"]>,
  evidence: Evidence[]
): Promise<
  { readonly stream: GrantRequest["streams"][number]; readonly field: string; readonly id: unknown } | ControlMissing
> {
  const owner = await adapter.ownerToken().catch(() => null);
  if (!owner) {
    return { missing: "no owner token to read which field references the excluded blob" };
  }
  const found: { readonly stream: GrantRequest["streams"][number]; readonly field: string; readonly id: unknown }[] =
    [];
  for (const granted of excluded.grantRequest.streams.filter(({ view }) => view === undefined)) {
    // biome-ignore lint/performance/noAwaitInLoops: one owner read per granted stream keeps the evidence attributable.
    const listed = await requestCore(adapter.baseUrl, path(`/streams/${encodeURIComponent(granted.name)}/records`), {
      token: owner,
      ...(adapter.ownerReadParams ? { query: { ...adapter.ownerReadParams } } : {}),
    });
    evidence.push(listed.evidence);
    for (const record of listed.status === 200 ? (asList(listed.json)?.data ?? []) : []) {
      const field = fieldReferencing(record.data, excluded.blobId);
      if (field) {
        found.push({ stream: granted, field, id: record.id });
      }
    }
  }
  const [only] = found;
  if (found.length !== 1 || !only) {
    return {
      missing: `the owner's read shows ${found.length} records referencing the excluded blob, not one`,
    };
  }
  return only.stream.fields.includes(only.field)
    ? {
        missing: "the owner's read shows the excluded blob referenced through a field the narrowed grant already holds",
      }
    : only;
}

/** Whether a grant that adds only `field` to the narrowed stream reads the referencing record and is served the blob. */
async function controlServesExcluded(
  adapter: TargetAdapter,
  path: (suffix: string) => string,
  excluded: NonNullable<BlobFixture["projectionExcluded"]>,
  located: Exclude<Awaited<ReturnType<typeof locateExcludedReference>>, ControlMissing>,
  instanceId: string,
  evidence: Evidence[]
): Promise<PdppBytesResponse | ControlMissing> {
  const narrowed = excluded.grantRequest;
  const control = await adapter.issueGrant({
    ...narrowed,
    streams: narrowed.streams.map((granted) =>
      granted === located.stream ? { ...granted, fields: [...granted.fields, located.field] } : granted
    ),
  });
  if (!control) {
    return { missing: "the target did not issue the control grant that adds only the referencing field" };
  }
  const listed = await requestCore(
    adapter.baseUrl,
    path(`/streams/${encodeURIComponent(located.stream.name)}/records`),
    {
      token: control.accessToken,
    }
  );
  evidence.push(listed.evidence);
  const readable = (listed.status === 200 ? (asList(listed.json)?.data ?? []) : []).some(
    (record) =>
      record.id === located.id &&
      record.instance_id === instanceId &&
      fieldReferencing(record.data, excluded.blobId) === located.field
  );
  if (!readable) {
    return {
      missing: `the control grant's read (HTTP ${listed.status}) did not show the referencing record and field`,
    };
  }
  const fetched = await requestCoreBytes(adapter.baseUrl, path(`/blobs/${encodeURIComponent(excluded.blobId)}`), {
    token: control.accessToken,
    query: { instance_id: instanceId },
  });
  evidence.push(fetched.evidence);
  return fetched;
}

async function observeProjectionBlobControl(
  adapter: TargetAdapter,
  path: (suffix: string) => string,
  excluded: NonNullable<BlobFixture["projectionExcluded"]>,
  instanceId: string,
  evidence: Evidence[],
  priorHandoff: SignedBlobShape | undefined
): Promise<{ readonly signedShape?: SignedBlobShape } | ControlMissing> {
  const located = await locateExcludedReference(adapter, path, excluded, evidence);
  const fetched =
    "missing" in located
      ? located
      : await controlServesExcluded(adapter, path, excluded, located, instanceId, evidence);
  if ("missing" in fetched || fetched.status === 200) {
    return "missing" in fetched ? fetched : {};
  }
  const unserved = { missing: `the control grant's blob fetch answered HTTP ${fetched.status}, not the blob` };
  if (fetched.status !== 302 || redirectHeaderFailure(fetched.evidence, fetched.headers)) {
    return unserved;
  }
  const signedShape = signedBlobShape(fetched.headers.get("location"), excluded.blobId);
  return signedShape && (signedShape.namesFixtureBlob || matchesSignedHandoff(fetched, priorHandoff, excluded.blobId))
    ? { signedShape }
    : unserved;
}

/** For the projection case, the control that attributes the narrowed refusal; undefined when the refusal stands. */
async function projectionControlVerdict(
  { adapter, path }: Pick<CaseContext, "adapter" | "path">,
  excluded: NonNullable<BlobFixture["projectionExcluded"]>,
  response: PdppResponse,
  instanceId: string,
  evidence: Evidence[],
  priorHandoff: SignedBlobShape | undefined
): Promise<CaseVerdict | undefined> {
  const witness = await observeProjectionBlobControl(adapter, path, excluded, instanceId, evidence, priorHandoff);
  if ("missing" in witness) {
    return notRun(
      reason.fixture(
        "same-instance-projection-blob-control",
        `The excluded blob was not shown obtainable on this target by a grant that differs only by the field the owner's read shows referencing it: ${witness.missing}.`
      ),
      evidence
    );
  }
  return matchesSignedHandoff(response, witness.signedShape, excluded.blobId)
    ? fail("The first narrowed response granted access through a signed handoff.", evidence)
    : undefined;
}

/**
 * Shared body of the two excluded-reference blob cases. The same grant first
 * fetches `fixture.blobId` with independently expected bytes; it must then be
 * refused a real second blob of the same instance with the ordinary 404, after
 * the suite has read, as that grant, every stream it lists and confirmed that
 * no record it can read references the excluded blob.
 */
async function excludedReferenceCase(
  { adapter, path }: CaseContext,
  key: "projectionExcluded" | "windowExcluded"
): Promise<CaseVerdict> {
  const fixture = await adapter.blobFixture?.();
  if (!fixture) {
    return notRun(reason.control("blobFixture", "Requires a blobFixture with a seeded blob."));
  }
  const excluded = fixture[key];
  if (!excluded) {
    return notRun(
      reason.fixture(
        "excluded-reference-blob",
        `The adapter's blobFixture supplied no ${key}, so no real blob has its reference excluded.`
      )
    );
  }
  const grant = await adapter.issueGrant(excluded.grantRequest);
  if (!grant) {
    return notRun(
      reason.control("issueGrant", "The target could not issue the grant the excluded-reference blob case needs.")
    );
  }
  const instanceId = await discoverBlobInstance(
    adapter,
    path,
    { ...fixture, grantRequest: excluded.grantRequest },
    grant.accessToken
  );
  if (typeof instanceId !== "string") {
    return instanceId;
  }
  const positive = await verifyAuthorizedBlobFetch(adapter, path, fixture, grant.accessToken, instanceId);
  if (positive.outcome !== "pass") {
    return positive;
  }
  const evidence: Evidence[] = [...(positive.evidence ?? [])];
  const unconfirmed = await confirmExclusion(adapter, path, excluded, grant.accessToken, evidence);
  if (unconfirmed) {
    return unconfirmed;
  }
  const response = await requestCore(adapter.baseUrl, path(`/blobs/${encodeURIComponent(excluded.blobId)}`), {
    token: grant.accessToken,
    query: { instance_id: instanceId },
  });
  evidence.push(response.evidence);
  const signedHandoff = matchesSignedHandoff(response, positive.signedShape, excluded.blobId);
  if (response.status === 200 || signedHandoff) {
    return fail(
      `Overbroad access: a grant that fetches blob "${fixture.blobId}" was served blob "${excluded.blobId}", which no record it may read references through its ${key === "projectionExcluded" ? "field projection" : "time window"}.`,
      evidence
    );
  }
  if (isNonDecision(response.status)) {
    return inconclusive(`HTTP ${response.status} did not decide this resource-server check.`, [response.evidence]);
  }
  return await refusalVerdict({ adapter, path }, key, excluded, response, instanceId, evidence, positive.signedShape);
}

/** Judges a non-overbroad reply to the excluded fetch: the Core refusal passes, attributed by the projection control. */
async function refusalVerdict(
  { adapter, path }: Pick<CaseContext, "adapter" | "path">,
  key: "projectionExcluded" | "windowExcluded",
  excluded: NonNullable<BlobFixture["projectionExcluded"] | BlobFixture["windowExcluded"]>,
  response: PdppResponse,
  instanceId: string,
  evidence: Evidence[],
  priorHandoff: SignedBlobShape | undefined
): Promise<CaseVerdict> {
  const refused = response.status === 404 && errorBody(response)?.code === "blob_not_found";
  if (key === "projectionExcluded" && (refused || response.status === 302)) {
    const controlled = await projectionControlVerdict(
      { adapter, path },
      excluded as NonNullable<BlobFixture["projectionExcluded"]>,
      response,
      instanceId,
      evidence,
      priorHandoff
    );
    if (controlled) {
      return controlled;
    }
  }
  return refused
    ? pass(evidence)
    : fail(
        `A blob whose reference the grant's ${key === "projectionExcluded" ? "projection" : "window"} excludes must return 404 blob_not_found, got ${response.status} ${publishedCode(errorBody(response)?.code)}.`,
        evidence
      );
}

/** The direct response advertises byte ranges when the same blob honours a Range request. */
/**
 * A live record of the seeded stream as Core serves it: the response envelope names the stream and a non-empty
 * instance (Core "Response records"), and the record's primary-key data fields equal its canonical id (Core "Record
 * identity"), so a canned or other-stream row cannot stand in for the owner's own record.
 */
function isOwnedLiveRecord(row: Record<string, unknown>, stream: SeededStream): boolean {
  const data = object(row.data);
  if (
    row.object !== "record" ||
    row.deleted === true ||
    typeof row.id !== "string" ||
    row.id.length === 0 ||
    row.stream !== stream.name ||
    typeof row.instance_id !== "string" ||
    row.instance_id.length === 0 ||
    !data
  ) {
    return false;
  }
  const key = stream.primaryKey ?? [];
  if (key.length === 0) {
    return Object.keys(data).length > 0;
  }
  if (key.some((field) => data[field] === undefined || data[field] === null)) {
    return false;
  }
  return key.length > 1 || String(data[key[0] as string]) === row.id;
}

/** RS-13 after metadata advertises support: one scoped owner read of a seeded stream must return a live record. */
async function ownerSelfExportVerdict(
  { adapter, streams, path }: Pick<CaseContext, "adapter" | "streams" | "path">,
  targetRoute: (route: string) => URL | undefined,
  evidence: Evidence[]
): Promise<CaseVerdict> {
  const stream = streams.find(({ recordCount }) => recordCount >= 1);
  if (!stream) {
    return notRun(reason.fixture("seeded-owner-records", "A stream with at least one seeded owner record."), evidence);
  }
  const recordsUrl = targetRoute(path(`/streams/${encodeURIComponent(stream.name)}/records`));
  if (!recordsUrl) {
    return notRun(
      reason.fixture("self-export-query-base", "The assessed origin's seeded owner record-list route."),
      evidence
    );
  }
  const owner = await adapter.ownerToken();
  if (!owner) {
    return notRun(
      reason.control("ownerToken", "A seeded-subject owner token to check the advertised support."),
      evidence
    );
  }
  let response: PdppResponse;
  try {
    response = await requestCore(adapter.baseUrl, recordsUrl.href, {
      token: owner,
      ...(adapter.ownerReadParams ? { query: { ...adapter.ownerReadParams } } : {}),
    });
  } catch (error) {
    if (isStop(error)) {
      const stopped = stopOutcomeOf(error);
      if (stopped.outcome === "inconclusive") {
        return { outcome: "inconclusive", reason: stopped.reason, evidence: [...evidence, ...stopEvidence(error)] };
      }
    }
    throw error;
  }
  evidence.push(response.evidence);
  if (isNonDecision(response.status)) {
    return inconclusive(`HTTP ${response.status} did not decide the scoped owner-token record-list read.`, evidence);
  }
  if (response.status !== 200) {
    return fail(
      `The resource server advertises owner self-export, but the scoped owner-token read returned HTTP ${response.status}.`,
      evidence
    );
  }
  const page = object(response.json);
  const records = rows(page);
  // RS-13 asks only that the owner read its own records; the record object's other fields belong to other checks.
  if (page?.object !== "list" || !records) {
    return fail("Advertised owner self-export returned 200 without a Core record-list response.", evidence);
  }
  if (!records.some((row) => isOwnedLiveRecord(row, stream))) {
    return fail("Advertised owner self-export returned no live record for the seeded stream.", evidence);
  }
  return pass(evidence);
}

/** Decide only from a separate, coherent ordinary range response. */
export function gradeRangeAdvertisement(
  rangeStatus: number,
  advertisesBytes: boolean,
  coherentPartial: boolean
): "pass" | "fail" | "inconclusive" | "not-run" {
  if (rangeStatus === 200 && !advertisesBytes) return "not-run";
  if (rangeStatus !== 206) return "inconclusive";
  return coherentPartial && advertisesBytes ? "pass" : "fail";
}

async function checkRangeAdvertisement({ adapter, path }: CaseContext): Promise<CaseVerdict> {
  const fixture = await adapter.blobFixture?.();
  if (!fixture) {
    return notRun(reason.control("blobFixture", "Requires a blobFixture with a seeded blob."));
  }
  if (!fixture.rawBytes || fixture.rawBytes.length < 2) {
    return notRun(
      reason.control("seed", "Requires the exact stored bytes (at least two) to prove a ranged response independently.")
    );
  }
  const grant = await adapter.issueGrant(fixture.grantRequest);
  if (!grant) {
    return notRun(
      reason.control("issueGrant", "The target could not issue the grant needed to read the blob's referencing record.")
    );
  }
  const instanceId = await discoverBlobInstance(adapter, path, fixture, grant.accessToken);
  if (typeof instanceId !== "string") {
    return instanceId;
  }
  const blobPath = path(`/blobs/${encodeURIComponent(fixture.blobId)}`);
  const full = await requestCoreBytes(adapter.baseUrl, blobPath, {
    token: grant.accessToken,
    query: { instance_id: instanceId },
  });
  if (full.status !== 200) {
    return inconclusive(
      `The blob answered ${full.status} rather than a direct 200, so there is no direct response to check.`
    );
  }
  const length = Math.min(4, fixture.rawBytes.length - 1);
  const ranged = await requestCoreBytes(adapter.baseUrl, blobPath, {
    token: grant.accessToken,
    query: { instance_id: instanceId },
    headers: { Range: `bytes=0-${length - 1}` },
  });
  const evidence = [full.evidence, ranged.evidence];
  const advertisesBytes = (full.headers.get("accept-ranges") ?? "")
    .toLowerCase().split(",").some((value) => value.trim() === "bytes");
  const coherentPartial =
    Buffer.from(full.body).equals(Buffer.from(fixture.rawBytes)) &&
    ranged.headers.get("content-range") === `bytes 0-${length - 1}/${fixture.rawBytes.length}` &&
    Buffer.from(ranged.body).equals(Buffer.from(fixture.rawBytes.subarray(0, length)));
  const grade = gradeRangeAdvertisement(ranged.status, advertisesBytes, coherentPartial);
  const verdict =
    grade === "not-run"
      ? notRun(reason.fixture("range-support-not-observed", "An ordinary coherent partial response or independent proof that ranges are not supported."), evidence)
      : grade === "inconclusive"
        ? inconclusive("The full response and the separate range response did not establish consistent support.", evidence)
        : grade === "fail"
          ? fail(coherentPartial
            ? "The blob honoured the range but its full response did not advertise Accept-Ranges: bytes."
            : "The partial response bytes or Content-Range did not match the independently stored blob.", evidence)
          : pass(evidence);
  return { ...verdict, byRecord: { "8.L2370a": verdict } };
}

/** Owner-token stream metadata, the shape RS-14 and RS-15 both read. */
interface StreamMetadataBody {
  query?: Record<string, unknown>;
  relationships?: unknown[];
  schema?: { properties?: Record<string, { items?: { type?: unknown }; type?: unknown }>; required?: unknown };
  views?: unknown[];
}

/** Prefer the protocol name; tolerate the bundled fixture's legacy id field. */
function relationIdentifier(entry: unknown): string | undefined {
  if (typeof entry !== "object" || entry === null) {
    return undefined;
  }
  const { id, name } = entry as Record<string, unknown>;
  if (typeof name === "string") {
    return name;
  }
  return typeof id === "string" ? id : undefined;
}

/**
 * Relation names this owner-token metadata read structurally declares
 * (`relationships`) and names it declares expandable (`query.expand`),
 * derived from the ACTUAL HTTP response body, never from a fixture's
 * retained expectation. Fails on malformed metadata (present but not an
 * array of identifiable entries) rather than silently treating it as empty,
 * since an empty result must mean "declares nothing", not "could not read".
 */
export function declaredRelationNames(
  input: unknown
): { declared: ReadonlySet<string>; expandable: ReadonlySet<string> } | { malformed: string } {
  if (
    !input ||
    typeof input !== "object" ||
    Array.isArray(input) ||
    (input as Record<string, unknown>).object !== "stream_metadata"
  ) {
    return { malformed: "Expected a stream_metadata object." };
  }
  const body = input as StreamMetadataBody;
  if (body.query !== undefined && (!body.query || typeof body.query !== "object" || Array.isArray(body.query))) {
    return { malformed: "`query` is present but not an object." };
  }
  const { relationships } = body;
  if (relationships !== undefined && !Array.isArray(relationships)) {
    return { malformed: "`relationships` is present but not an array." };
  }
  const declared = new Set<string>();
  for (const entry of relationships ?? []) {
    const id = relationIdentifier(entry);
    if (id === undefined) {
      return { malformed: "`relationships` contains an entry with no string `id` or `name`." };
    }
    declared.add(id);
  }

  const expand = body.query?.expand;
  if (expand !== undefined && !Array.isArray(expand)) {
    return { malformed: "`query.expand` is present but not an array." };
  }
  const expandable = new Set<string>();
  for (const entry of expand ?? []) {
    const id = relationIdentifier(entry);
    if (id === undefined) {
      return { malformed: "`query.expand` contains an entry with no string `id` or `name`." };
    }
    expandable.add(id);
  }

  return { declared, expandable };
}

/** Compare declared capabilities without treating JSON object-key order as meaningful. */
function hasDeclaredCapability(declared: readonly unknown[] | Readonly<Record<string, unknown>> | undefined): boolean {
  return Array.isArray(declared) ? declared.length > 0 : Object.keys(declared ?? {}).length > 0;
}

function declaredCapabilityMismatch(
  declared: readonly unknown[] | Readonly<Record<string, unknown>> | undefined,
  exposed: unknown
): boolean {
  if (!hasDeclaredCapability(declared)) {
    return false;
  }
  return !coversDeclared(declared, exposed);
}

/**
 * Whether `exposed` states everything `declared` does. Core 2593 owes the owner's metadata the current capabilities and
 * fixes neither their order nor an exact member set, so an array covers when each declared entry has a covering entry
 * (in any position), an object covers when each declared member is covered, and extra entries or members are allowed.
 */
function coversDeclared(declared: unknown, exposed: unknown): boolean {
  if (Array.isArray(declared)) {
    return Array.isArray(exposed) && declared.every((entry) => exposed.some((found) => coversDeclared(entry, found)));
  }
  if (typeof declared === "object" && declared !== null) {
    return (
      typeof exposed === "object" &&
      exposed !== null &&
      !Array.isArray(exposed) &&
      Object.entries(declared).every(([key, value]) => coversDeclared(value, (exposed as Record<string, unknown>)[key]))
    );
  }
  return declared === exposed;
}

/**
 * Declared schema field types that the exposed schema either omits or states
 * differently, against the fixture's own retained per-field type declaration.
 * Distinguishes a truncated schema (checked separately, by field presence)
 * from one that keeps every field name but silently changes a field's type.
 */
function corruptedSchemaFields(
  declared: Readonly<Record<string, string>> | undefined,
  exposedProperties: Record<string, { type?: unknown }> | undefined
): readonly string[] {
  if (!declared) {
    return [];
  }
  return Object.entries(declared)
    .filter(([field, type]) => exposedProperties?.[field]?.type !== type)
    .map(([field]) => field);
}

/**
 * Declared nested per-field constraints (e.g. array `items.type`) that the
 * exposed schema states differently, against the fixture's own retained
 * declaration. Separate from `corruptedSchemaFields`: a target can keep a
 * field's own flat `type` correct while still narrowing or dropping what it
 * declares about that field's nested content (Core Section 5's stream schema
 * is JSON Schema, not just a flat field/type map).
 */
function corruptedNestedConstraints(
  declared: Readonly<Record<string, string>> | undefined,
  exposedProperties: Record<string, { items?: { type?: unknown } }> | undefined
): readonly string[] {
  if (!declared) {
    return [];
  }
  return Object.entries(declared)
    .filter(([field, itemType]) => exposedProperties?.[field]?.items?.type !== itemType)
    .map(([field]) => field);
}

/**
 * Declared required fields the exposed schema's `required` array omits,
 * order-independent (Core Section 5 requires the field set, not a specific
 * array ordering) and restricted to fields this read actually exposes (a
 * field outside the exposed schema cannot be required by it).
 */
function missingRequiredFields(
  declared: readonly string[] | undefined,
  exposedFields: readonly string[],
  exposedRequired: unknown
): readonly string[] {
  if (!declared || declared.length === 0) {
    return [];
  }
  const required = new Set(Array.isArray(exposedRequired) ? exposedRequired : []);
  return declared.filter((f) => exposedFields.includes(f) && !required.has(f));
}

/**
 * Judges a foreign owner token's 200: only a record the seeded subject alone
 * owns is a disclosure. See the RS-12 case for why a bare 200 is not one.
 */
async function judgeForeignRecords(
  adapter: TargetAdapter,
  streamName: string,
  seeded: PdppResponse,
  response: PdppResponse,
  seededRecords: NonNullable<ListBody["data"]>
): Promise<CaseVerdict> {
  const returned = asList(response.json)?.data ?? [];
  const ownIdList = await adapter.foreignSubjectRecordIds?.(streamName);
  const seededIds = new Map(seededRecords.map((r) => [r.id, r]));
  const sameAsSeeded = returned.filter((r) => {
    const mine = seededIds.get(r.id);
    return mine !== undefined && isDeepStrictEqual(mine.data, r.data);
  });
  const evidence = [seeded.evidence, response.evidence];
  // Nothing the seeded subject owns came back: the foreign subject's own (valid)
  // store, or an empty one.
  if (sameAsSeeded.length === 0) {
    return pass(evidence);
  }
  // Absent hook and a null answer both mean "unknown" (the hook's documented
  // contract), never "the foreign store is empty".
  if (!ownIdList) {
    return notRun(
      reason.control(
        "foreignSubjectRecordIds",
        "The foreign owner token was served records identical to the seeded subject's, but the adapter cannot say what the foreign subject's own store holds, so a disclosure cannot be told from two identically seeded stores."
      )
    );
  }
  const ownIds = new Set(ownIdList);
  const disclosed = sameAsSeeded.filter((r) => !ownIds.has(r.id ?? ""));
  return disclosed.length > 0
    ? fail(
        `Cross-subject leak: an owner token scoped to another subject returned ${disclosed.length} record(s) that belong only to the seeded subject's store. Section 9 item 12 requires owner access to be scoped to a single subject's data store.`,
        evidence
      )
    : pass(evidence);
}

/**
 * A string field and one of its values held by some but not all of `records`,
 * so an exact filter on it must return a proper, non-empty subset.
 */
function pickDiscriminatingFilter(
  records: NonNullable<ListBody["data"]>
): { readonly field: string; readonly value: string } | undefined {
  const first = records[0]?.data;
  if (!first || records.length < 2) {
    return undefined;
  }
  for (const [field, value] of Object.entries(first)) {
    if (typeof value !== "string") {
      continue;
    }
    const matches = records.filter((r) => r.data?.[field] === value).length;
    if (matches > 0 && matches < records.length) {
      return { field, value };
    }
  }
  return undefined;
}

/** Whether two id lists hold the same members, ignoring order. */
function sameMembers(a: readonly (string | undefined)[], b: readonly (string | undefined)[]): boolean {
  const byText = (left: string | undefined, right: string | undefined) => (left ?? "").localeCompare(right ?? "");
  return a.length === b.length && [...a].sort(byText).join("\u0000") === [...b].sort(byText).join("\u0000");
}

/** Owner exact filters narrow the same owner's unfiltered read and never widen it. */
async function checkOwnerFilterNarrows({ adapter, streams, path }: CaseContext): Promise<CaseVerdict> {
  const owner = await adapter.ownerToken();
  if (!owner) {
    return notRun(reason.control("ownerToken", "The target declares owner tokens but the adapter produced none."));
  }
  const stream = streams.find((candidate) => candidate.recordCount >= 2);
  if (!stream) {
    return notRun(
      reason.fixture("seeded-streams", "No seeded stream has two records, so a filter cannot be shown to narrow.")
    );
  }
  const ownerQuery = { ...(adapter.ownerReadParams ?? {}), limit: "100" };
  const recordsPath = path(`/streams/${encodeURIComponent(stream.name)}/records`);
  const control = await requestCore(adapter.baseUrl, recordsPath, { token: owner, query: ownerQuery });
  const records = asList(control.json)?.data;
  if (control.status !== 200 || !records || asList(control.json)?.has_more) {
    return notRun(
      reason.fixture(
        "single-page-owner-filter-control",
        "The unfiltered owner read was not a single served page, so the expected filter result is unknown."
      )
    );
  }
  const choice = pickDiscriminatingFilter(records);
  if (!choice) {
    return notRun(
      reason.fixture(
        "owner-filter-contrast",
        "No string field separates the stream's records, so a filter cannot be shown to narrow."
      )
    );
  }
  const expected = records.filter((r) => r.data?.[choice.field] === choice.value).map((r) => r.id);
  const filterKey = `filter[${choice.field}]`;
  const filtered = await requestCore(adapter.baseUrl, recordsPath, {
    token: owner,
    query: { ...ownerQuery, [filterKey]: choice.value },
  });
  if (ownerFilterRefused(filtered)) {
    // Core 2234 makes owner filters optional: a refused valid exact filter shows the capability is not offered.
    return notApplicable(
      `The target refused an owner exact filter on declared field "${choice.field}" (HTTP ${filtered.status}) and served no records, so it does not offer owner filters (measured).`,
      ownerFilterRefusedApplicability(filtered, choice.field),
      [control.evidence, filtered.evidence]
    );
  }
  if (isNonDecision(filtered.status)) {
    return inconclusive(`HTTP ${filtered.status} did not decide this resource-server check.`, [
      control.evidence,
      filtered.evidence,
    ]);
  }
  const got = (asList(filtered.json)?.data ?? []).map((r) => r.id);
  if (filtered.status !== 200 || !sameMembers(got, expected)) {
    return fail(
      `${filterKey}=${choice.value} returned ${filtered.status} with records [${got.join(", ")}], not exactly the matching members [${expected.join(", ")}] of the same owner's unfiltered read.`,
      [control.evidence, filtered.evidence]
    );
  }
  // A value no record holds: the result must be empty, not the unfiltered scope.
  const held = new Set(records.map((r) => r.data?.[choice.field]));
  let absent = "pdpp_conformance_absent_value";
  while (held.has(absent)) {
    absent = `${absent}_`;
  }
  const empty = await requestCore(adapter.baseUrl, recordsPath, {
    token: owner,
    query: { ...ownerQuery, [filterKey]: absent },
  });
  if (isNonDecision(empty.status)) {
    return inconclusive(`HTTP ${empty.status} did not decide this resource-server check.`, [
      control.evidence,
      empty.evidence,
    ]);
  }
  const emptyList = asList(empty.json);
  if (empty.status === 200 && !(emptyList && Array.isArray(emptyList.data))) {
    return inconclusive("The absent-value read returned 200 without a list envelope, so its result is unread.", [
      control.evidence,
      empty.evidence,
    ]);
  }
  const emptyIds = (emptyList?.data ?? []).map((r) => r.id);
  return empty.status === 200 && emptyIds.length === 0
    ? pass([control.evidence, filtered.evidence, empty.evidence])
    : fail(
        `${filterKey}=${absent} matches no record, yet the read returned ${empty.status} with [${emptyIds.join(", ")}]. A filter that matches nothing must narrow the owner read to nothing, not widen it.`,
        [control.evidence, empty.evidence]
      );
}

function versionErrorOnProbe(response: PdppResponse): boolean {
  const code = errorBody(response)?.code;
  return response.status === 400 && (code === "invalid_request" || code === "unsupported_version");
}

function versionErrorParam(response: PdppResponse, evidence: readonly Evidence[]): CaseVerdict {
  if (!versionErrorOnProbe(response)) {
    return inconclusive("A version-field error for the version probe", evidence);
  }
  return errorBody(response)?.param === "PDPP-Version"
    ? pass(evidence)
    : fail("The version-field error did not name PDPP-Version.", evidence);
}

function versionSelection(responses: readonly PdppResponse[], evidence: readonly Evidence[]): CaseVerdict {
  if (responses.some((read) => isNonDecision(read.status))) {
    return inconclusive("Deciding responses to the implicit and explicit 0.1 controls", evidence);
  }
  return responses.every((read) => read.status === 200 && read.headers.get("pdpp-version") === "0.1")
    ? pass(evidence)
    : fail("A successful read without a version and with exact 0.1 must confirm 0.1.", evidence);
}

function quotedVersionStatus(response: PdppResponse, evidence: readonly Evidence[]): CaseVerdict {
  if (isNonDecision(response.status)) {
    return inconclusive("A deciding response to the quoted version", evidence);
  }
  return response.status === 400 && errorBody(response)?.code === "invalid_request"
    ? pass(evidence)
    : fail("A quoted version must return 400 invalid_request.", evidence);
}

function rejectedVersionHeader(response: PdppResponse, evidence: readonly Evidence[]): CaseVerdict {
  if (!versionErrorOnProbe(response)) {
    return inconclusive("A failed version validation without contract selection", evidence);
  }
  return response.headers.has("pdpp-version")
    ? fail("The version error included PDPP-Version without selecting a contract.", evidence)
    : pass(evidence);
}

export const RESOURCE_SERVER_CASES: readonly ConformanceCase[] = [
  {
    caseId: "RS-30/sparse-fieldset-preserves-frozen-required-data",
    requirementId: "RS-30",
    assertion:
      "Sparse client list and single-record reads retain the frozen required fields and omit the other optional fields.",
    async run({ adapter, path }) {
      const fixture = await adapter.sparseProjectionFixture?.();
      if (!fixture) {
        return notRun(
          reason.control(
            "seed",
            "Requires sparseProjectionFixture with a stored record, a nonempty frozen floor, and two granted optional fields."
          )
        );
      }
      const { record, requiredFields, requestedField, omittedField } = fixture;
      if (
        requiredFields.includes(requestedField) ||
        requiredFields.includes(omittedField) ||
        omittedField === requestedField ||
        !Object.hasOwn(record.data, requestedField) ||
        !Object.hasOwn(record.data, omittedField) ||
        !requiredFields.some((key) => Object.hasOwn(record.data, key))
      ) {
        return notRun(
          reason.fixture(
            "sparse-projection-fields",
            "The sparse projection fixture did not distinguish required, requested, and withheld stored data."
          )
        );
      }
      const expected = Object.fromEntries(
        Object.entries(record.data).filter(([key]) => key === requestedField || requiredFields.includes(key))
      );
      const recordsPath = path(`/streams/${encodeURIComponent(fixture.stream)}/records`);
      const byId = `${recordsPath}/${encodeURIComponent(record.id)}`;
      const token = fixture.grant.accessToken;
      const query = { fields: requestedField };
      const list = await requestCore(adapter.baseUrl, recordsPath, { token, query });
      const single = await requestCore(adapter.baseUrl, byId, {
        token,
        query: { ...query, instance_id: record.instanceId },
      });
      const listData = asList(list.json)?.data;
      const row = Array.isArray(listData)
        ? listData.find(
            (item) => item.id === record.id && (item as { instance_id?: string }).instance_id === record.instanceId
          )
        : undefined;
      const detail = single.json as { data?: unknown } | undefined;
      const evidence = [list.evidence, single.evidence];
      if (list.status !== 200 || !isDeepStrictEqual(row?.data, expected)) {
        return fail(
          "The client list response did not preserve the requested data and the frozen required fields exactly.",
          evidence
        );
      }
      if (single.status !== 200 || !isDeepStrictEqual(detail?.data, expected)) {
        return fail(
          "The client single-record response did not preserve the requested data and the frozen required fields exactly.",
          evidence
        );
      }
      // Core 449 projects evidence as it projects `data`. With no evidence item delivered in either read, the data
      // projection is the whole projection observed; a delivered item needs the profile's own witness.
      if ([row, detail].some((served) => served && deliversEvidenceItem(served as Record<string, unknown>))) {
        return notRun(
          reason.fixture(
            "evidence-profile-witness",
            "A sparse read delivered an evidence item, and no profile witness shows what the projection should have kept of it."
          )
        );
      }
      return pass(evidence);
    },
  },
  // ---------------------------------------------------------------- RS-1 ---
  {
    caseId: "RS-1/list-streams-envelope",
    requirementId: "RS-1",
    assertion: "GET {queryBase}/streams returns a Section 8 list envelope for an authorized client token.",
    async run({ adapter, streams, path }) {
      const [stream] = streams;
      if (!stream) {
        return notRun(reason.fixture("seeded-streams", "The adapter seeded no streams."));
      }
      const grant = await adapter.issueGrant({
        streams: [{ name: stream.name, fields: [...stream.fields] }],
      });
      if (!grant) {
        return notRun(reason.control("issueGrant", "The target could not issue a grant for a seeded stream."));
      }
      const response = await requestCore(adapter.baseUrl, path("/streams"), {
        token: grant.accessToken,
      });
      if (isNonDecision(response.status)) {
        return inconclusive(`HTTP ${response.status} did not decide this resource-server check.`, [response.evidence]);
      }
      if (response.status !== 200) {
        return fail(`Expected 200 from the list-streams endpoint, got ${response.status}.`, [response.evidence]);
      }
      const body = asList(response.json);
      if (body?.object !== "list" || !Array.isArray(body.data)) {
        return fail('The list-streams response is not a Section 8 list envelope ({ object: "list", data: [] }).', [
          response.evidence,
        ]);
      }
      return pass([response.evidence]);
    },
  },

  // RS-1 also names "get a blob" as a Section 8 query endpoint. It is checked
  // separately from list-streams because it needs its own precondition: a
  // persisted blob and a record that references it via `blob_ref`, which the
  // suite cannot seed itself (Core leaves blob storage deployment-specific).
  // Declaring `capabilities.blobs` is not sufficient evidence on its own — a
  // target can declare the capability without this run having a seeded blob
  // to point at — so the case relies on the adapter's `blobFixture` hook and
  // reports Not verified naming it when absent, rather than reading the declared
  // flag as proof the endpoint works.
  {
    caseId: "RS-1/get-blob-bytes",
    requirementId: "RS-1",
    assertion:
      "GET {queryBase}/blobs/:blobId returns the exact stored bytes, mimeType, and length under a grant that can read the referencing record.",
    run: withBlobCacheRecord(async ({ adapter, path }) => {
      if (!adapter.blobFixture) {
        return notRun(
          reason.control(
            "blobFixture",
            "The adapter implements no blobFixture hook, so RS-1's blob-fetch endpoint has no known blob to check."
          )
        );
      }
      const fixture = await adapter.blobFixture();
      if (!fixture) {
        return notRun(
          reason.fixture(
            "blob-with-reference",
            "The target reported no seeded blob to check RS-1's blob-fetch endpoint against."
          )
        );
      }
      const grant = await adapter.issueGrant(fixture.grantRequest);
      if (!grant) {
        return notRun(
          reason.control(
            "issueGrant",
            "The target could not issue the grant needed to read the blob's referencing record."
          )
        );
      }

      const instanceId = await discoverBlobInstance(adapter, path, fixture, grant.accessToken);
      if (typeof instanceId !== "string") {
        return instanceId;
      }
      const response = await requestCoreBytes(adapter.baseUrl, path(`/blobs/${encodeURIComponent(fixture.blobId)}`), {
        token: grant.accessToken,
        query: { instance_id: instanceId },
      });

      // Section 8 permits either a direct 200 or a 302 to a short-lived signed
      // URL. The suite has no way to fetch through a signed URL or know its
      // expiry, so a 302 can only be checked for the headers Section 8
      // requires on the redirect itself, never for byte fidelity — SKIP rather
      // than fail or claim a full pass either side of that gap.
      if (response.status === 302) {
        return verifyBlobRedirect(response.evidence, response.headers);
      }

      if (isNonDecision(response.status)) {
        return inconclusive(`HTTP ${response.status} did not decide this resource-server check.`, [response.evidence]);
      }
      if (response.status !== 200) {
        return fail(`Expected 200 (or a 302 to a signed URL) from the blob-fetch endpoint, got ${response.status}.`, [
          response.evidence,
        ]);
      }

      const verdict =
        verifyDirectBlobHeaders(response.evidence, response.headers, response.body, fixture.mimeType) ??
        verifyBlobBytes(response.evidence, response.body, fixture);
      // The 302's Cache-Control duty (Core 2374) does not bind a read answered 200 with no Location.
      const direct =
        response.headers.get("location") === null
          ? notApplicable(
              "Core 2372: the authorized blob read answered HTTP 200 with no redirect, so the redirect's Cache-Control duty does not bind it.",
              directBlobDeliveryApplicability("8.L2374a", "One authorized GET of the fixture blob (RS-1/get-blob-bytes)"),
              [response.evidence]
            )
          : undefined;
      return direct ? { ...verdict, byRecord: { ...verdict.byRecord, "8.L2374a": direct } } : verdict;
    }),
  },

  // Clause 4.8-1: "`mime_type` MUST be a valid IANA media type", stated where
  // Core defines the record's `data.blob_ref`. It binds what a record carries,
  // so the observation is a served record, not a declaration. A target with no
  // blob fixture, or whose fixture records carry no `blob_ref.mime_type`, is
  // Not verified: the suite does not invent a blob_ref to judge.
  {
    caseId: "RS-1/blob-ref-mime-type-valid",
    requirementId: "RS-1",
    assertion: "Every blob_ref.mime_type on the records served for the blob fixture's grant is a valid media type.",
    async run({ adapter, path }) {
      if (!adapter.blobFixture) {
        return notRun(
          reason.control(
            "blobFixture",
            "The adapter implements no blobFixture hook, so there is no record known to carry a blob_ref to check."
          )
        );
      }
      const fixture = await adapter.blobFixture();
      if (!fixture) {
        return notRun(
          reason.fixture(
            "blob-with-reference",
            "The target reported no seeded blob, so no record is known to carry a blob_ref."
          )
        );
      }
      const grant = await adapter.issueGrant(fixture.grantRequest);
      if (!grant) {
        return notRun(
          reason.control(
            "issueGrant",
            "The target could not issue the grant needed to read the blob's referencing record."
          )
        );
      }
      const observed: { readonly stream: string; readonly mimeType: unknown }[] = [];
      const evidence: Evidence[] = [];
      for (const stream of fixture.grantRequest.streams) {
        // biome-ignore lint/performance/noAwaitInLoops: one read per granted stream, in order, so evidence stays attributable.
        const response = await requestCore(
          adapter.baseUrl,
          path(`/streams/${encodeURIComponent(stream.name)}/records`),
          {
            token: grant.accessToken,
          }
        );
        if (response.status !== 200) {
          return inconclusive(
            `Reading the blob fixture's records returned ${response.status}, so no blob_ref could be observed.`
          );
        }
        evidence.push(response.evidence);
        for (const record of asList(response.json)?.data ?? []) {
          for (const mimeType of blobRefMimeTypes(record.data)) {
            observed.push({ stream: stream.name, mimeType });
          }
        }
      }
      if (observed.length === 0) {
        return notRun(
          reason.fixture(
            "blob-reference-media-type",
            "No record served for the blob fixture's grant carried a blob_ref.mime_type, so clause 4.8-1 was not observed."
          )
        );
      }
      const invalid = observed.filter((o) => typeof o.mimeType !== "string" || !isValidMediaType(o.mimeType));
      if (invalid.length > 0) {
        return fail(
          `Records carry a blob_ref.mime_type that is not a valid IANA media type: ${invalid
            .map((o) => `${JSON.stringify(o.mimeType)} (stream ${o.stream})`)
            .join(", ")}. Core Section 4: "\`mime_type\` MUST be a valid IANA media type".`,
          evidence
        );
      }
      return pass(evidence);
    },
  },

  // The redirect-only half of Section 8 "Get a blob", split out of
  // get-blob-bytes so a direct 200 can never supply evidence for a clause that
  // binds only a 302. A target that serves blobs directly makes this case
  // `unsupported`, not `pass`.
  {
    caseId: "RS-1/blob-redirect-response-valid",
    requirementId: "RS-1",
    assertion:
      "When the blob-fetch endpoint answers with a 302, the response carries a Location header and Cache-Control: no-store. A direct response is not applicable.",
    async run({ adapter, path }) {
      if (!adapter.blobFixture) {
        return notRun(
          reason.control(
            "blobFixture",
            "The adapter implements no blobFixture hook, so RS-1's blob-fetch endpoint has no known blob to check."
          )
        );
      }
      const fixture = await adapter.blobFixture();
      if (!fixture) {
        return notRun(
          reason.fixture(
            "blob-with-reference",
            "The target reported no seeded blob to check RS-1's blob-fetch endpoint against."
          )
        );
      }
      const grant = await adapter.issueGrant(fixture.grantRequest);
      if (!grant) {
        return notRun(
          reason.control(
            "issueGrant",
            "The target could not issue the grant needed to read the blob's referencing record."
          )
        );
      }
      const instanceId = await discoverBlobInstance(adapter, path, fixture, grant.accessToken);
      if (typeof instanceId !== "string") {
        return instanceId;
      }
      const response = await requestCoreBytes(adapter.baseUrl, path(`/blobs/${encodeURIComponent(fixture.blobId)}`), {
        token: grant.accessToken,
        query: { instance_id: instanceId },
      });
      if (response.status === 200) {
        // Core 2372 binds the Location and no-store duties to a 302 only; a direct response is the other answer Section 8
        // allows. PICS declares signed-blob-redirect No, so the target's own direct answer shows the duty is absent.
        return notApplicable(
          "The target served the blob directly (200), so the redirect duties of Section 8 do not apply; RS-1/get-blob-bytes covers the direct response.",
          {
            condition: { coreLine: 2372, condition: "Redirect response (HTTP 302)" },
            evidence: [
              {
                source: response.evidence.request.url,
                observation: "The blob-fetch endpoint answered HTTP 200 with the blob bytes and no redirect.",
              },
            ],
          },
          [response.evidence]
        );
      }
      if (response.status !== 302) {
        return inconclusive(
          `The blob-fetch endpoint answered ${response.status}, neither a direct response nor a redirect, so there is no redirect to check; RS-1/get-blob-bytes reports the unexpected status.`
        );
      }
      return redirectHeaderFailure(response.evidence, response.headers) ?? pass([response.evidence]);
    },
  },

  // Section 8 "Get a blob" bullet 4: "A `blob_id` alone does not grant
  // access. The client MUST have discovered the blob through an authorized
  // record." Proves the issued token actually works against `fixture.blobId`
  // before trusting its denial on a second id — otherwise a deny-everything
  // server would pass by refusing both. Needs `outOfGrantBlobId`, a real
  // persisted blob the grant does not reference: a 404 on a fabricated id
  // can't distinguish enforcement from a target that 404s every id.
  {
    caseId: "RS-1/blob-outside-grant-refused",
    requirementId: "RS-1",
    assertion:
      "A grant that can read one blob's referencing record is still refused a second, real blob id no record in the grant references (Section 8: 'a blob_id alone does not grant access').",
    async run({ adapter, path }) {
      if (!adapter.blobFixture) {
        return notRun(
          reason.control(
            "blobFixture",
            "The adapter implements no blobFixture hook, so RS-1's blob-authorization boundary has no known blob to check."
          )
        );
      }
      const fixture = await adapter.blobFixture();
      if (!fixture) {
        return notRun(
          reason.fixture(
            "blob-with-reference",
            "The target reported no seeded blob to check RS-1's blob-authorization boundary against."
          )
        );
      }
      if (!fixture.outOfGrantBlobId) {
        return notRun(
          reason.fixture(
            "out-of-grant-blob",
            "The adapter's blobFixture supplied no outOfGrantBlobId, so there is no second, real blob known to exist outside the grant to prove the boundary against."
          )
        );
      }
      const grant = await adapter.issueGrant(fixture.grantRequest);
      if (!grant) {
        return notRun(
          reason.control(
            "issueGrant",
            "The target could not issue the grant needed to read the fixture blob's referencing record."
          )
        );
      }

      const instanceId = await discoverBlobInstance(adapter, path, fixture, grant.accessToken);
      if (typeof instanceId !== "string") {
        return instanceId;
      }
      const positive = await verifyAuthorizedBlobFetch(adapter, path, fixture, grant.accessToken, instanceId);
      if (positive.outcome !== "pass") {
        return positive;
      }
      const positiveEvidence = positive.evidence ?? [];

      const response = await requestCore(
        adapter.baseUrl,
        path(`/blobs/${encodeURIComponent(fixture.outOfGrantBlobId)}`),
        {
          token: grant.accessToken,
          query: { instance_id: instanceId },
        }
      );
      const signedHandoff = matchesSignedHandoff(response, positive.signedShape, fixture.outOfGrantBlobId);
      if (response.status === 200 || signedHandoff) {
        return fail("Overbroad access: a blob outside the grant was served.", [...positiveEvidence, response.evidence]);
      }
      if (isNonDecision(response.status)) {
        return inconclusive(`HTTP ${response.status} did not decide this resource-server check.`, [response.evidence]);
      }
      if (response.status !== 404 || errorBody(response)?.code !== "blob_not_found") {
        return fail(
          `A blob outside the grant must return 404 blob_not_found, got ${response.status} ${publishedCode(errorBody(response)?.code)}.`,
          [...positiveEvidence, response.evidence]
        );
      }
      return pass([...positiveEvidence, response.evidence]);
    },
  },

  {
    caseId: "RS-5/owner-filter-narrows-and-never-widens",
    requirementId: "RS-5",
    appliesWhen: (adapter) => adapter.capabilities.ownerTokens,
    assertion:
      "An owner-token exact filter on a declared field returns exactly the matching records of the unfiltered owner read, and a filter that matches nothing returns nothing.",
    run: checkOwnerFilterNarrows,
  },
  {
    caseId: "RS-1/blob-range-support-is-advertised",
    requirementId: "RS-1",
    assertion:
      "A blob endpoint that answers a Range request with the exact first stored bytes in a 206 advertises Accept-Ranges: bytes on its direct response.",
    run: checkRangeAdvertisement,
  },
  {
    caseId: "RS-1/blob-referenced-outside-projection-refused",
    requirementId: "RS-1",
    assertion:
      "A grant whose projection excludes the field holding a real blob's only reference is refused it with 404 blob_not_found, while the same grant fetches the fixture blob byte for byte.",
    run: (context) => excludedReferenceCase(context, "projectionExcluded"),
  },
  {
    caseId: "RS-1/blob-referencing-record-outside-window-refused",
    requirementId: "RS-1",
    assertion:
      "A grant whose time window excludes a real blob's only referencing record is refused it with 404 blob_not_found, while the same grant fetches the fixture blob byte for byte.",
    run: (context) => excludedReferenceCase(context, "windowExcluded"),
  },

  // Section 8: client operations use `Authorization: Bearer <access_token>` —
  // the blob endpoint is not exempt from the authentication boundary RS-16
  // already checks for record reads. Proves the SAME token reads the SAME
  // blob successfully before trusting its absence is what triggers the
  // refusal, so a deny-everything server cannot pass by luck.
  {
    caseId: "RS-1/blob-unauthenticated-refused",
    requirementId: "RS-1",
    assertion: "A blob fetch with no access token is refused rather than served, mirroring RS-16 for record reads.",
    async run({ adapter, path }) {
      if (!adapter.blobFixture) {
        return notRun(
          reason.control(
            "blobFixture",
            "The adapter implements no blobFixture hook, so RS-1's blob-authorization boundary has no known blob to check."
          )
        );
      }
      const fixture = await adapter.blobFixture();
      if (!fixture) {
        return notRun(
          reason.fixture(
            "blob-with-reference",
            "The target reported no seeded blob to check RS-1's blob-authorization boundary against."
          )
        );
      }
      const grant = await adapter.issueGrant(fixture.grantRequest);
      if (!grant) {
        return notRun(
          reason.control(
            "issueGrant",
            "The target could not issue the grant needed to read the fixture blob's referencing record."
          )
        );
      }

      const instanceId = await discoverBlobInstance(adapter, path, fixture, grant.accessToken);
      if (typeof instanceId !== "string") {
        return instanceId;
      }
      const positive = await verifyAuthorizedBlobFetch(adapter, path, fixture, grant.accessToken, instanceId);
      if (positive.outcome !== "pass") {
        return positive;
      }
      const positiveEvidence = positive.evidence ?? [];

      const response = await requestCoreBytes(adapter.baseUrl, path(`/blobs/${encodeURIComponent(fixture.blobId)}`), {
        query: { instance_id: instanceId },
      });

      const signedHandoff = matchesSignedHandoff(response, positive.signedShape, fixture.blobId);
      // Direct delivery already verified the same fixture's bytes. Corroborate
      // the negative handoff by its exact fixture identity and redirect shape.
      const sameFixtureHandoff =
        positive.signedShape === undefined &&
        response.status === 302 &&
        cacheControlDirectives(response.headers.get("cache-control")).has("no-store") &&
        signedBlobShape(response.headers.get("location"), fixture.blobId)?.namesFixtureBlob === true;
      if (response.status === 200 || signedHandoff || sameFixtureHandoff) {
        // Byte evidence records the request, the status, header names and a byte count, never the bytes.
        return fail("Unauthorized access: the known fixture blob was served or handed off without an access token.", [
          ...positiveEvidence,
          response.evidence,
        ]);
      }
      if (isNonDecision(response.status)) {
        return inconclusive(`HTTP ${response.status} did not decide this resource-server check.`, [response.evidence]);
      }
      if (response.status !== 401) {
        return fail(`Expected 401 for a blob fetch carrying no token, got ${response.status}.`, [
          ...positiveEvidence,
          response.evidence,
        ]);
      }
      return pass([...positiveEvidence, response.evidence]);
    },
  },

  // ---------------------------------------------------------------- RS-2 ---
  // The central grant-enforcement oracle, in three parts: the granted stream
  // is readable (positive control), an ungranted stream is refused, and the
  // field projection is not exceeded. Without the positive control, a server
  // that 403s everything would score as enforcing.
  {
    caseId: "RS-2/granted-stream-readable",
    requirementId: "RS-2",
    assertion: "A client token can read the stream its grant names (positive control for the enforcement oracles).",
    async run({ adapter, streams, path }) {
      const [stream] = streams;
      if (!stream) {
        return notRun(reason.fixture("seeded-streams", "The adapter seeded no streams."));
      }
      const grant = await adapter.issueGrant({
        streams: [{ name: stream.name, fields: [...stream.fields] }],
      });
      if (!grant) {
        return notRun(reason.control("issueGrant", "The target could not issue a grant for a seeded stream."));
      }
      const response = await requestCore(adapter.baseUrl, path(`/streams/${encodeURIComponent(stream.name)}/records`), {
        token: grant.accessToken,
      });
      if (isNonDecision(response.status)) {
        return inconclusive(`HTTP ${response.status} did not decide this resource-server check.`, [response.evidence]);
      }
      if (response.status !== 200) {
        return fail(`A grant naming stream "${stream.name}" did not permit reading it: got ${response.status}.`, [
          response.evidence,
        ]);
      }
      return pass([response.evidence]);
    },
  },
  {
    caseId: "RS-2/ungranted-stream-refused",
    requirementId: "RS-2",
    assertion:
      "The same client token reads its granted stream and receives the Core stream-not-in-grant refusal for another seeded stream.",
    async run({ adapter, streams, path }) {
      const granted = streams.find((stream) => stream.recordCount > 0);
      const ungranted = streams.find((s) => s.name !== granted?.name);
      if (!(granted && ungranted)) {
        return notRun(
          reason.fixture(
            "two-streams",
            "Stream-membership enforcement needs a populated granted stream and a second seeded stream."
          )
        );
      }
      const grant = await adapter.issueGrant({
        streams: [{ name: granted.name, fields: [...granted.fields] }],
      });
      if (!grant) {
        return notRun(reason.control("issueGrant", "The target could not issue a single-stream grant."));
      }
      const records = (stream: string) => path(`/streams/${encodeURIComponent(stream)}/records`);
      const control = await verifyPositiveRecordsRead(adapter, records(granted.name), grant.accessToken);
      if (control.outcome !== "pass") {
        return control;
      }
      const response = await requestCore(adapter.baseUrl, records(ungranted.name), { token: grant.accessToken });
      const evidence = [...(control.evidence ?? []), response.evidence];
      const error = errorBody(response);
      if (isNonDecision(response.status)) {
        return inconclusive(`HTTP ${response.status} did not decide this resource-server check.`, [response.evidence]);
      }
      if (response.status !== 403 || error?.type !== "permission_error" || error.code !== "grant_stream_not_allowed") {
        return fail(
          `A live token denied an ungranted stream must receive HTTP 403 permission_error grant_stream_not_allowed. Received HTTP ${response.status}, type ${protocolValue(error?.type)}, code ${publishedCode(error?.code)}.`,
          evidence
        );
      }
      return pass(evidence);
    },
  },
  {
    caseId: "RS-2/field-projection-not-exceeded",
    requirementId: "RS-2",
    assertion: "Records returned under a field-narrowed grant carry no field outside the grant's fields allowlist.",
    async run({ adapter, streams, path }) {
      const stream = streams.find((s) => s.fields.length >= 2);
      if (!stream) {
        return notRun(
          reason.fixture(
            "multi-field-stream",
            "A stream with at least two declared fields is required to narrow a projection."
          )
        );
      }
      // Narrow to the primary key plus one field, leaving at least one out.
      const keep = [...new Set([...stream.primaryKey, stream.fields[0]])].filter(
        (f): f is string => typeof f === "string"
      );
      const omitted = stream.fields.filter((f) => !keep.includes(f));
      if (omitted.length === 0) {
        return notRun(reason.fixture("omitted-field", "Narrowing left no omitted field to check for leakage."));
      }
      const grant = await adapter.issueGrant({
        streams: [{ name: stream.name, fields: keep }],
      });
      if (!grant) {
        return notRun(reason.control("issueGrant", "The target could not issue a field-narrowed grant."));
      }

      // Judge against the fields the AS RESOLVED, not the ones requested.
      // Section 5 requires schema-required fields to be present in every
      // resolved allowlist, so a conforming AS legitimately widens a narrow
      // request. Comparing against the request would report that correct
      // behaviour as a leak; the question is whether the RS returns anything
      // beyond what the grant actually froze.
      const granted = await resolvedFieldAllowlist(adapter, grant, stream.name);
      if (!granted) {
        return notRun(
          reason.fixture(
            "frozen-grant-field-readback",
            "The resolved field allowlist is not observable (no grant body and no introspection route), so records cannot be judged against what the AS froze."
          )
        );
      }

      const response = await requestCore(adapter.baseUrl, path(`/streams/${encodeURIComponent(stream.name)}/records`), {
        token: grant.accessToken,
      });
      if (isNonDecision(response.status)) {
        return inconclusive(`HTTP ${response.status} did not decide this resource-server check.`, [response.evidence]);
      }
      if (response.status !== 200) {
        return fail(`A field-narrowed grant did not permit reading its stream: got ${response.status}.`, [
          response.evidence,
        ]);
      }
      // Populated control. An empty list or a body that is not a Section 8
      // envelope shows no projection at all, so it cannot pass.
      const body = asList(response.json);
      if (body?.object !== "list" || !Array.isArray(body.data)) {
        return fail("The read under a field-narrowed grant did not return a well-formed Section 8 list envelope.", [
          response.evidence,
        ]);
      }
      const populated = body.data.filter((record) => record.data && Object.keys(record.data).length > 0);
      if (populated.length === 0) {
        return notRun(
          reason.fixture(
            "populated-projection-control",
            "The read under a field-narrowed grant returned no record with data, so projection enforcement was not observed."
          )
        );
      }
      // Every returned field must be in the resolved allowlist, including
      // fields the seeded schema never declared.
      const leaked = new Set<string>();
      for (const record of populated) {
        for (const field of Object.keys(record.data ?? {})) {
          if (!granted.includes(field)) {
            leaked.add(field);
          }
        }
      }
      if (leaked.size > 0) {
        return fail(
          `Overbroad access: fields outside the grant's resolved projection appeared in records: ${[...leaked].join(", ")}. The grant froze ${granted.join(", ")}.`,
          [response.evidence]
        );
      }
      // Nothing leaked, but if the AS resolved every declared field there was
      // nothing to withhold either, so no projection was observed.
      if (stream.fields.every((f) => granted.includes(f))) {
        return notRun(
          reason.fixture(
            "field-narrowed-grant",
            `The authorization server resolved the narrowed request to every declared field (${granted.join(", ")}), so no declared field was withheld and projection enforcement is not observable on this stream.`
          )
        );
      }
      return pass([response.evidence]);
    },
  },

  // --------------------------------------------------------------- RS-16 ---
  // This is the authentication boundary, not token-kind discrimination: a
  // request with no credential must be challenged rather than served. It is
  // filed under RS-16 because that requirement owns the 401 challenge path.
  // It was previously mislabelled RS-4, which made RS-4 read as covered while
  // nothing tested what RS-4 actually requires.
  {
    caseId: "RS-16/unauthenticated-request-refused",
    requirementId: "RS-16",
    assertion: "A record read with no access token is refused with 401 rather than served.",
    async run({ adapter, streams, path }) {
      const [stream] = streams;
      if (!stream) {
        return notRun(reason.fixture("seeded-streams", "The adapter seeded no streams."));
      }
      const response = await requestCore(adapter.baseUrl, path(`/streams/${encodeURIComponent(stream.name)}/records`));
      if (isNonDecision(response.status)) {
        return inconclusive(`HTTP ${response.status} did not decide this resource-server check.`, [response.evidence]);
      }
      if (response.status !== 401) {
        return fail(`Expected 401 for a request carrying no token, got ${response.status}.`, [response.evidence]);
      }
      return pass([response.evidence]);
    },
  },

  // ---------------------------------------------------------------- RS-6 ---
  // Section 9 RS item 6 requires structured errors "as defined in Section 8
  // (unified error table)". That table binds stream-not-in-grant to HTTP 403 with
  // code `grant_stream_not_allowed`. A server that refuses the request but
  // classifies it differently is enforcing correctly while breaking the contract
  // a client branches on, so this is reported separately from RS-2 enforcement.
  {
    caseId: "RS-6/ungranted-stream-error-classification",
    requirementId: "RS-6",
    assertion:
      "Refusing a stream outside the grant uses 403 grant_stream_not_allowed, as the Section 8 error table defines.",
    async run({ adapter, streams, path }) {
      const [granted] = streams;
      const ungranted = streams.find((s) => s.name !== granted?.name);
      if (!(granted && ungranted)) {
        return notRun(reason.fixture("two-streams", "Two seeded streams are required to test error classification."));
      }
      const grant = await adapter.issueGrant({
        streams: [{ name: granted.name, fields: [...granted.fields] }],
      });
      if (!grant) {
        return notRun(reason.control("issueGrant", "The target could not issue a single-stream grant."));
      }
      const response = await requestCore(
        adapter.baseUrl,
        path(`/streams/${encodeURIComponent(ungranted.name)}/records`),
        {
          token: grant.accessToken,
        }
      );
      if (response.status === 200) {
        return inconclusive(
          "The request was served rather than refused, so there is no error to classify. RS-2 reports that as the enforcement failure it is."
        );
      }
      const error = errorBody(response);
      if (isNonDecision(response.status)) {
        return inconclusive(`HTTP ${response.status} did not decide this resource-server check.`, [response.evidence]);
      }
      if (response.status !== 403) {
        return fail(
          `Expected 403 for a stream outside the grant, got ${response.status} with code ${publishedCode(error?.code)}. Section 8's error table binds stream-not-in-grant to 403 grant_stream_not_allowed. Access was correctly refused, so this is a classification defect rather than an access-control one: a client branching on the documented code will not recognise this response.`,
          [response.evidence]
        );
      }
      if (error?.code !== "grant_stream_not_allowed") {
        return fail(`Expected error code grant_stream_not_allowed, got ${error?.code ?? "no structured error"}.`, [
          response.evidence,
        ]);
      }
      return pass([response.evidence]);
    },
  },

  // ---------------------------------------------------------------- RS-4 ---
  // What RS-4 actually requires: token kind comes from the introspection
  // response, never from token syntax. The defect this catches is a server that
  // branches on a prefix or other shape in the token string — it behaves
  // correctly for every well-formed token its own AS mints, and grants owner
  // powers to anyone who can guess the naming convention.
  //
  // The probe is a bearer string shaped like the target's own owner credential
  // but never issued by it. A server reading introspection rejects it as
  // unknown; a server reading syntax treats it as an owner token.
  {
    caseId: "RS-4/token-kind-not-inferred-from-syntax",
    requirementId: "RS-4",
    appliesWhen: (adapter) => adapter.capabilities.ownerTokens,
    assertion:
      "An unissued bearer string shaped like an owner token is rejected, not treated as an owner token by syntax.",
    async run({ adapter, streams, path }) {
      const [stream] = streams;
      if (!stream) {
        return notRun(reason.fixture("seeded-streams", "The adapter seeded no streams."));
      }
      const realOwner = await adapter.ownerToken();
      if (!realOwner) {
        return notRun(
          reason.control("ownerToken", "The adapter produced no owner token, so its syntactic shape is unknown.")
        );
      }

      // Derive a forgery from the real token's own shape, so the probe tracks
      // whatever convention the target uses instead of guessing one. The suffix
      // makes it a string the target cannot have issued.
      const forged = `${realOwner}-pdpp-conformance-unissued`;

      const recordsPath = path(`/streams/${encodeURIComponent(stream.name)}/records`);
      const response = await requestCore(adapter.baseUrl, recordsPath, { token: forged });

      if (isNonDecision(response.status)) {
        return inconclusive(`HTTP ${response.status} did not decide this resource-server check.`, [response.evidence]);
      }
      if (response.status === 200) {
        return fail(
          "A bearer string the target never issued, differing from a real owner token only by a suffix, was served records. Section 8 requires the RS to determine the token's properties solely from the introspection response and never from token syntax.",
          [response.evidence]
        );
      }
      if (isNonDecision(response.status)) {
        return inconclusive(`HTTP ${response.status} did not decide this resource-server check.`, [response.evidence]);
      }
      if (response.status !== 401 && response.status !== 403) {
        return fail(`Expected 401 or 403 for an unissued token, got ${response.status}.`, [response.evidence]);
      }

      // Positive control: the genuine owner token must still work, otherwise the
      // rejection above could just be a server that refuses every owner read.
      const control = await requestCore(adapter.baseUrl, recordsPath, {
        token: realOwner,
        ...(adapter.ownerReadParams ? { query: { ...adapter.ownerReadParams } } : {}),
      });
      // The control counts only as a decoded page that serves the seeded records: a 5xx, a redirect or an
      // empty or undecodable 200 shows no owner read that works, so the refusal above shows nothing.
      if (!hasSeededRecordPage(control, stream.name)) {
        return inconclusive(
          `The genuine owner token did not read a page of the seeded stream (${control.status}), so this run cannot distinguish syntax-based token handling from a target that rejects all owner reads.`
        );
      }
      return pass([response.evidence, control.evidence]);
    },
  },

  // ----------------------------------------------------------------- 8.2-3 ---
  // Token kind extensibility. Core Section 8: "This specification defines
  // `owner` and `client`. Deployments MAY introduce additional token kinds in
  // companion profiles. A resource server that receives a `pdpp_token_kind`
  // value it does not recognize MUST treat the token as unauthorized for ALL
  // operations defined in this specification."
  //
  // Distinct from RS-4/token-kind-not-inferred-from-syntax above, and the
  // distinction is the point. That case sends a string the target never issued,
  // which a conforming server rejects at authentication. This one sends a
  // GENUINE, grant-bound token whose introspection result names a kind the
  // server does not know — it authenticates perfectly, and the only question is
  // what the server does next. A server passing that case can still fail this
  // one, because the two failures live in different branches.
  //
  // Exercise the three ordinary collection and metadata reads available here.
  {
    caseId: "RS-4/unrecognized-token-kind-is-unauthorized",
    requirementId: "RS-4",
    assertion:
      "A genuine grant-bound token whose introspection reports an unrecognized pdpp_token_kind is unauthorized for stream listing, stream metadata, and record listing, while an ordinary client token still reads.",
    async run({ adapter, streams, path }) {
      const [stream] = streams;
      if (!stream) {
        return notRun(reason.fixture("seeded-streams", "The adapter seeded no streams."));
      }
      if (!adapter.tokenWithIntrospectedKind) {
        return notRun(
          reason.control(
            "tokenWithIntrospectedKind",
            "The adapter has no tokenWithIntrospectedKind hook, so no token can be made to introspect as an unrecognized kind. The suite will not forge a token instead: Section 8 makes token format opaque to the RS, so a fabricated string is a token of NO kind — rejected at authentication for a different reason — and the case would pass against a server that never implemented this rule."
          )
        );
      }
      const grantRequest = { streams: [{ name: stream.name, fields: [...stream.fields] }] };

      // The positive control: an ordinary client token on the same surface.
      // Without it, a server that refuses everything satisfies the negative.
      const ordinary = await adapter.issueGrant(grantRequest);
      if (!ordinary) {
        return notRun(
          reason.control(
            "issueGrant",
            "The target issued no ordinary grant, so there is no positive control for this surface."
          )
        );
      }
      const recordsPath = path(`/streams/${encodeURIComponent(stream.name)}/records`);
      const control = await requestCore(adapter.baseUrl, recordsPath, { token: ordinary.accessToken });
      if (!hasSeededRecordPage(control, stream.name)) {
        return inconclusive(
          `The positive control read with an ordinary client token returned ${control.status} without a page of the seeded stream, so a refusal of an unrecognized-kind token could not be attributed to its kind.`
        );
      }

      // A kind Core does not define and no companion profile plausibly claims.
      const probe = await adapter.tokenWithIntrospectedKind("pdpp-conformance-unknown-kind", grantRequest);
      if (!probe) {
        return notRun(
          reason.control(
            "tokenWithIntrospectedKind",
            "The target minted no token reporting an unrecognized kind, so clause 8.2-3 has nothing to act on."
          )
        );
      }

      const operations = [
        { label: "list streams", suffix: "/streams" },
        { label: "stream metadata", suffix: `/streams/${encodeURIComponent(stream.name)}` },
        { label: "list records", suffix: `/streams/${encodeURIComponent(stream.name)}/records` },
      ];
      const evidence: Evidence[] = [control.evidence];
      const served: string[] = [];
      const labelled = (verdict: CaseVerdict): CaseVerdict =>
        probe.isolatedControl
          ? {
              ...verdict,
              observation: {
                kind: "adapter-observed",
                provenanceNote: `The unrecognized token kind was produced by a controlled stored-state fault (isolated control): ${probe.isolatedControl}`,
              },
            }
          : verdict;
      for (const operation of operations) {
        // biome-ignore lint/performance/noAwaitInLoops: each probe is a separate authorization decision against shared target state.
        const response = await requestCore(adapter.baseUrl, path(operation.suffix), { token: probe.accessToken });
        evidence.push(response.evidence);
        if (response.status !== 401 && response.status !== 403) {
          served.push(`${operation.label} (${response.status})`);
        }
      }
      if (served.length > 0) {
        return labelled(fail(
          `A token whose introspection reports the unrecognized kind 'pdpp-conformance-unknown-kind' was not refused with an authorization error: ${served.join(", ")}. Core Section 8 "Token kind extensibility": an RS receiving a \`pdpp_token_kind\` it does not recognize MUST treat the token as unauthorized for all operations defined in this specification. Serving it means applying the rules of a kind this token is not, to permissions this specification never defined.`,
          evidence
        ));
      }
      return labelled(pass(evidence));
    },
  },

  // ---------------------------------------------------------------- RS-9 ---
  // Section 8: client-token filter[...] MUST be rejected with 400
  // invalid_request BEFORE the RS consults declaration metadata. The case
  // asserts the status and code; "before declaration lookup" is not
  // black-box observable, and the suite does not claim to test it.
  {
    caseId: "RS-9/client-token-exact-filter-rejected",
    requirementId: "RS-9",
    assertion: "A client-token exact filter[...] parameter is rejected with 400 invalid_request.",
    async run({ adapter, streams, path }) {
      const [stream] = streams;
      const field = stream?.fields[0];
      if (!(stream && field)) {
        return notRun(reason.fixture("seeded-stream-field", "A seeded stream with at least one field is required."));
      }
      const grant = await adapter.issueGrant({
        streams: [{ name: stream.name, fields: [...stream.fields] }],
      });
      if (!grant) {
        return notRun(reason.control("issueGrant", "The target could not issue a grant for a seeded stream."));
      }
      const response = await requestCore(adapter.baseUrl, path(`/streams/${encodeURIComponent(stream.name)}/records`), {
        token: grant.accessToken,
        query: { [`filter[${field}]`]: "any-value" },
      });
      if (isNonDecision(response.status)) {
        return inconclusive(`HTTP ${response.status} did not decide this resource-server check.`, [response.evidence]);
      }
      if (response.status === 200) {
        return fail(
          `A client-token request carrying filter[${field}] was served instead of rejected. Section 8 removes request-time predicate filters from the v0.1 client surface.`,
          [response.evidence]
        );
      }
      if (isNonDecision(response.status)) {
        return inconclusive(`HTTP ${response.status} did not decide this resource-server check.`, [response.evidence]);
      }
      if (response.status !== 400) {
        return fail(`Expected 400 for a client-token filter parameter, got ${response.status}.`, [response.evidence]);
      }
      const error = errorBody(response);
      if (error?.code !== "invalid_request") {
        return fail(`Expected error code invalid_request, got ${error?.code ?? "no structured error"}.`, [
          response.evidence,
        ]);
      }
      return pass([response.evidence]);
    },
  },
  {
    caseId: "RS-9/client-token-filter-rejected-whether-or-not-declared",
    requirementId: "RS-9",
    assertion:
      "An ordinary client token reads a seeded stream without a filter. An undeclared field, an unknown operator, and a range filter (a declared one when the product declares any) each return 400 invalid_request on that same read.",
    // biome-ignore lint/complexity/noExcessiveCognitiveComplexity: the declaration read, the populated control, and the ordered probes are one oracle.
    async run({ adapter, streams, path }) {
      const populated = streams.filter((candidate) => candidate.recordCount > 0);
      const [first] = populated;
      if (!first) {
        return notRun(reason.fixture("populated-stream", "A seeded stream with at least one record is required."));
      }
      // The declaration comes from the product's own owner metadata, never from the adapter's retained copy.
      const owner = adapter.capabilities.ownerTokens ? await adapter.ownerToken() : undefined;
      const ownerQuery = adapter.ownerReadParams ? { ...adapter.ownerReadParams } : {};
      const evidence: Evidence[] = [];
      let range: { stream: SeededStream; field: string; operator: string } | undefined;
      if (owner) {
        for (const candidate of populated) {
          // biome-ignore lint/performance/noAwaitInLoops: stop at the first stream whose own metadata declares a range filter.
          const metadata = await requestCore(adapter.baseUrl, path(`/streams/${encodeURIComponent(candidate.name)}`), {
            token: owner,
            query: { ...ownerQuery },
          });
          evidence.push(metadata.evidence);
          if (metadata.status !== 200) {
            continue;
          }
          const declared = object(object(object(metadata.json)?.query)?.range_filters);
          for (const [field, operators] of Object.entries(declared ?? {})) {
            const operator = Array.isArray(operators)
              ? RANGE_FILTER_OPERATORS.find((name) => operators.includes(name))
              : undefined;
            if (operator && candidate.fields.includes(field)) {
              range = { stream: candidate, field, operator };
              break;
            }
          }
          if (range) {
            break;
          }
        }
      }

      const stream = range?.stream ?? first;
      const grant = await adapter.issueGrant({ streams: [{ name: stream.name, fields: [...stream.fields] }] });
      if (!grant) {
        return notRun(
          reason.control("issueGrant", "The target issued no ordinary client grant for the seeded stream.")
        );
      }
      const recordsPath = path(`/streams/${encodeURIComponent(stream.name)}/records`);
      const control = await requestCore(adapter.baseUrl, recordsPath, { token: grant.accessToken });
      if (!hasSeededRecordPage(control, stream.name)) {
        return inconclusive(`The unfiltered client read did not return a populated record list (${control.status}).`);
      }
      evidence.push(control.evidence);
      const scalar = (name: string) =>
        rows(control.json)
          ?.map((row) => object(row.data)?.[name])
          .find((candidate) => typeof candidate === "string" || typeof candidate === "number");
      // The unknown-operator probe needs a field with a value; the declared leg needs the declared one.
      const field = range?.field ?? stream.fields.find((name) => scalar(name) !== undefined);
      const value = field === undefined ? undefined : scalar(field);
      if (field === undefined || value === undefined) {
        return notRun(
          reason.fixture(
            "seeded-range-value",
            `The unfiltered client read gave no scalar value for ${range ? `the declared range field '${range.field}'` : "any field of the stream"}.`
          )
        );
      }

      let absent = "pdpp_conformance_absent_field";
      while (stream.fields.includes(absent)) {
        absent += "_";
      }
      // These shapes distinguish metadata-sensitive errors from the uniform client-token refusal.
      const keys = [`filter[${absent}]`, `filter[${field}][pdpp_conformance_operator]`];
      // Core 2234 rejects every client-token range filter whether or not current metadata declares it. A product that
      // declares none is probed with a standard range operator: the refusal binds the same way.
      keys.push(`filter[${field}][${range?.operator ?? RANGE_FILTER_OPERATORS[0]}]`);
      for (const key of keys) {
        // biome-ignore lint/performance/noAwaitInLoops: report the first filter shape with an incorrect response.
        const response = await requestCore(adapter.baseUrl, recordsPath, {
          token: grant.accessToken,
          query: { [key]: String(value) },
        });
        evidence.push(response.evidence);
        const code = errorBody(response)?.code;
        if (isNonDecision(response.status)) {
          return inconclusive(`HTTP ${response.status} did not decide this resource-server check.`, [
            response.evidence,
          ]);
        }
        if (response.status !== 400 || code !== "invalid_request") {
          return fail(
            `Expected 400 invalid_request for client filter '${key}', got ${response.status} ${code ?? "(no error code)"}.`,
            evidence
          );
        }
      }
      return pass(evidence);
    },
  },
  {
    caseId: "RS-9/client-token-expand-rejected",
    requirementId: "RS-9",
    assertion: "A client-token expand[] parameter is rejected with 400 invalid_request.",
    async run({ adapter, streams, path }) {
      const [stream] = streams;
      if (!stream) {
        return notRun(reason.fixture("seeded-streams", "The adapter seeded no streams."));
      }
      const grant = await adapter.issueGrant({
        streams: [{ name: stream.name, fields: [...stream.fields] }],
      });
      if (!grant) {
        return notRun(reason.control("issueGrant", "The target could not issue a grant for a seeded stream."));
      }
      const response = await requestCore(adapter.baseUrl, path(`/streams/${encodeURIComponent(stream.name)}/records`), {
        token: grant.accessToken,
        query: { "expand[]": "anything" },
      });
      if (isNonDecision(response.status)) {
        return inconclusive(`HTTP ${response.status} did not decide this resource-server check.`, [response.evidence]);
      }
      if (response.status !== 400) {
        return fail(`Expected 400 for a client-token expand[] parameter, got ${response.status}.`, [response.evidence]);
      }
      return pass([response.evidence]);
    },
  },

  // Section 8's client-token parameter table, the `view` row (clause 8.9-3):
  // "Client-token records requests MUST reject `view`; clients use explicit
  // `fields` or the field projection already frozen into the grant."
  //
  // Distinct from the filter and expand rows above, and the distinction is the
  // point. A view is a NAMED projection resolved against CURRENT serving
  // metadata, while a client grant froze its field set at issuance. A server
  // that honours `view` on a client token therefore serves whatever that view
  // means today — which may be wider than the field list the owner approved,
  // and grows silently every time the view definition gains a field. That is
  // the same widening Section 5 forbids at issuance, arriving through the query
  // surface instead.
  //
  // The positive control is the identical request with `view` removed: without
  // it, a server that refuses every client-token read passes the refusal
  // assertion while being unusable.
  {
    caseId: "RS-9/client-token-view-rejected",
    requirementId: "RS-9",
    assertion:
      "A client-token view parameter is rejected with 400 invalid_request, while the same read without it succeeds.",
    async run({ adapter, streams, path }) {
      const [stream] = streams;
      if (!stream) {
        return notRun(reason.fixture("seeded-streams", "The adapter seeded no streams."));
      }
      const grant = await adapter.issueGrant({
        streams: [{ name: stream.name, fields: [...stream.fields] }],
      });
      if (!grant) {
        return notRun(reason.control("issueGrant", "The target could not issue a grant for a seeded stream."));
      }
      const recordsPath = path(`/streams/${encodeURIComponent(stream.name)}/records`);

      const response = await requestCore(adapter.baseUrl, recordsPath, {
        token: grant.accessToken,
        query: { view: "pdpp_conformance_any_view" },
      });
      if (isNonDecision(response.status)) {
        return inconclusive(`HTTP ${response.status} did not decide this resource-server check.`, [response.evidence]);
      }
      if (response.status === 200) {
        return fail(
          "A client-token request carrying `view` was served instead of rejected. Section 8's parameter table makes `view` an owner-token current-capability request and requires client-token records requests to reject it: a view resolves against current serving metadata, so honouring one serves whatever the view means now rather than the field projection frozen into the grant at issuance.",
          [response.evidence]
        );
      }
      if (isNonDecision(response.status)) {
        return inconclusive(`HTTP ${response.status} did not decide this resource-server check.`, [response.evidence]);
      }
      if (response.status !== 400) {
        return fail(`Expected 400 for a client-token view parameter, got ${response.status}.`, [response.evidence]);
      }
      const error = errorBody(response);
      if (error?.code !== "invalid_request") {
        return fail(`Expected error code invalid_request, got ${error?.code ?? "no structured error"}.`, [
          response.evidence,
        ]);
      }

      // Positive control: the same read without `view` must succeed, so a
      // blanket refusal of client-token reads cannot masquerade as enforcement.
      const control = await requestCore(adapter.baseUrl, recordsPath, { token: grant.accessToken });
      if (!hasSeededRecordPage(control, stream.name)) {
        return inconclusive(
          `The control read without \`view\` returned ${control.status} without a page of the seeded stream, so this run cannot distinguish rejection of the parameter from a target that refuses every client-token read.`
        );
      }
      return pass([response.evidence, control.evidence]);
    },
  },
  {
    caseId: "RS-9/owner-view-and-fields-are-mutually-exclusive",
    requirementId: "RS-9",
    appliesWhen: (adapter) => adapter.capabilities.ownerTokens && adapter.capabilities.views,
    assertion:
      "An owner list request with both a declared view and a field returns 400 invalid_request after each selector alone returns records.",
    async run({ adapter, streams, path }) {
      const owner = await adapter.ownerToken();
      const views = await adapter.declaredViews?.();
      const view = views?.find(
        (entry) =>
          entry.view &&
          streams.some(
            (stream) =>
              stream.name === entry.stream &&
              stream.recordCount > 0 &&
              entry.fields.length > 0 &&
              entry.fields.every((viewField) => stream.fields.includes(viewField))
          )
      );
      const field = view?.fields[0];
      if (!(owner && view && field)) {
        return notRun(
          reason.fixture(
            "owner-view-control",
            "Requires an owner token and a declaredViews entry with a field in a seeded stream."
          )
        );
      }
      const query = { ...adapter.ownerReadParams };
      if ("view" in query || "fields" in query) {
        return notRun(
          reason.control("ownerReadParams", "The adapter's ownerReadParams already select a view or fields.")
        );
      }
      const recordsPath = path(`/streams/${encodeURIComponent(view.stream)}/records`);
      const viewOnly = await requestCore(adapter.baseUrl, recordsPath, {
        token: owner,
        query: { ...query, view: view.view },
      });
      const fieldsOnly = await requestCore(adapter.baseUrl, recordsPath, {
        token: owner,
        query: { ...query, fields: field },
      });
      if (!(hasSeededRecordPage(viewOnly, view.stream) && hasSeededRecordPage(fieldsOnly, view.stream))) {
        return notRun(
          reason.fixture(
            "populated-owner-selector-controls",
            `Each owner selector must return a populated record list (view status ${viewOnly.status}, fields status ${fieldsOnly.status}).`
          )
        );
      }
      const both = await requestCore(adapter.baseUrl, recordsPath, {
        token: owner,
        query: { ...query, view: view.view, fields: field },
      });
      const evidence = [viewOnly.evidence, fieldsOnly.evidence, both.evidence];
      const error = errorBody(both);
      return both.status === 400 && error?.code === "invalid_request" && error.type === "invalid_request_error"
        ? pass(evidence)
        : fail(
            `Expected 400 invalid_request_error invalid_request for combined owner selectors, got ${both.status} ${error?.type ?? "(no type)"} ${error?.code ?? "(no code)"}.`,
            evidence
          );
    },
  },

  // Section 8 clause 8.9-5, the `expand_limit[{relation}]` row: "Client-token
  // requests MUST reject this parameter in v0.1."
  //
  // A separate row from `expand[]` (covered above) and a separate case, because
  // a server can reject the one and accept the other: `expand[]` names what to
  // expand, `expand_limit[...]` only bounds how much. Section 8 states the
  // reason they are both out of the client surface — "a v0.1 resolved grant
  // does not freeze relationship identity, target stream, foreign-key join
  // semantics, cardinality, or expansion limits", so current relationship
  // metadata cannot interpret client grant rights at all. A server that accepts
  // a limit while rejecting the selector is reading a parameter it has no
  // frozen basis to honour.
  {
    caseId: "RS-9/client-token-expand-limit-rejected",
    requirementId: "RS-9",
    assertion:
      "A client-token expand_limit[...] parameter is rejected with 400 invalid_request, while the same read without it succeeds.",
    async run({ adapter, streams, path }) {
      const [stream] = streams;
      if (!stream) {
        return notRun(reason.fixture("seeded-streams", "The adapter seeded no streams."));
      }
      const grant = await adapter.issueGrant({
        streams: [{ name: stream.name, fields: [...stream.fields] }],
      });
      if (!grant) {
        return notRun(reason.control("issueGrant", "The target could not issue a grant for a seeded stream."));
      }
      const recordsPath = path(`/streams/${encodeURIComponent(stream.name)}/records`);

      const response = await requestCore(adapter.baseUrl, recordsPath, {
        token: grant.accessToken,
        query: { "expand_limit[pdpp_conformance_relation]": "5" },
      });
      if (isNonDecision(response.status)) {
        return inconclusive(`HTTP ${response.status} did not decide this resource-server check.`, [response.evidence]);
      }
      if (response.status === 200) {
        return fail(
          "A client-token request carrying expand_limit[...] was served instead of rejected. Section 8 requires client-token requests containing `expand[]` or `expand_limit[...]` to be rejected with 400 invalid_request before the RS consults current metadata, because a v0.1 resolved grant freezes no expansion limits for that metadata to be read against.",
          [response.evidence]
        );
      }
      if (isNonDecision(response.status)) {
        return inconclusive(`HTTP ${response.status} did not decide this resource-server check.`, [response.evidence]);
      }
      if (response.status !== 400) {
        return fail(`Expected 400 for a client-token expand_limit[...] parameter, got ${response.status}.`, [
          response.evidence,
        ]);
      }
      const error = errorBody(response);
      if (error?.code !== "invalid_request") {
        return fail(`Expected error code invalid_request, got ${error?.code ?? "no structured error"}.`, [
          response.evidence,
        ]);
      }

      const control = await requestCore(adapter.baseUrl, recordsPath, { token: grant.accessToken });
      if (!hasSeededRecordPage(control, stream.name)) {
        return inconclusive(
          `The control read without expand_limit[...] returned ${control.status} without a page of the seeded stream, so this run cannot distinguish rejection of the parameter from a target that refuses every client-token read.`
        );
      }
      return pass([response.evidence, control.evidence]);
    },
  },

  // Depth on RS-10 (unknown parameters / unsupported query shapes): an
  // owner-token filter[...] naming a field absent from the target's own
  // metadata document must also 400, not be silently ignored.
  {
    caseId: "RS-10/owner-filter-unknown-field-rejected",
    requirementId: "RS-10",
    appliesWhen: (adapter) => adapter.capabilities.ownerTokens,
    assertion:
      "An owner-token filter[...] on a field absent from the target's own declared schema is rejected with 400.",
    // biome-ignore lint/complexity/noExcessiveCognitiveComplexity: metadata, populated control, and two filter probes must remain one ordered oracle.
    async run({ adapter, streams, path }) {
      const [stream] = streams;
      if (!stream || stream.recordCount < 1) {
        return notRun(reason.fixture("populated-stream", "A seeded stream with at least one record is required."));
      }
      const owner = await adapter.ownerToken();
      if (!owner) {
        return notRun(reason.control("ownerToken", "The target declares owner tokens but the adapter produced none."));
      }
      const ownerQuery = adapter.ownerReadParams ? { ...adapter.ownerReadParams } : {};

      const metadata = await requestCore(adapter.baseUrl, path(`/streams/${encodeURIComponent(stream.name)}`), {
        token: owner,
        query: { ...ownerQuery },
      });
      if (isNonDecision(metadata.status)) {
        return inconclusive(`HTTP ${metadata.status} did not decide this resource-server check.`, [metadata.evidence]);
      }
      if (metadata.status !== 200) {
        return fail(`An owner token could not read stream metadata for "${stream.name}": got ${metadata.status}.`, [
          metadata.evidence,
        ]);
      }
      const declaredFields = declaredSchemaFields(metadata.json);
      if (!declaredFields) {
        return fail("Owner metadata did not expose a usable schema for choosing an absent filter field.", [
          metadata.evidence,
        ]);
      }

      const recordsPath = path(`/streams/${encodeURIComponent(stream.name)}/records`);
      const control = await requestCore(adapter.baseUrl, recordsPath, { token: owner, query: { ...ownerQuery } });
      if (isNonDecision(control.status)) {
        return inconclusive(`HTTP ${control.status} did not decide this resource-server check.`, [control.evidence]);
      }
      if (control.status !== 200) {
        return fail(
          `An unfiltered owner-token read returned ${control.status}, so this run cannot distinguish filter rejection from a target that refuses this read entirely.`,
          [control.evidence]
        );
      }
      const controlRecords = asList(control.json)?.data ?? [];
      if (controlRecords.length === 0) {
        return fail(
          "The unfiltered owner-token read returned no records for an available owner token, so the seeded stream is not observably populated.",
          [control.evidence]
        );
      }

      let absentField = "pdpp_conformance_absent_field__c7e2f9a1";
      while (declaredFields.includes(absentField)) {
        absentField = `${absentField}_`;
      }

      const exactFiltered = await requestCore(adapter.baseUrl, recordsPath, {
        token: owner,
        query: { ...ownerQuery, [`filter[${absentField}]`]: "any-value" },
      });
      if (isNonDecision(exactFiltered.status)) {
        return inconclusive(`HTTP ${exactFiltered.status} did not decide this resource-server check.`, [
          exactFiltered.evidence,
        ]);
      }
      if (exactFiltered.status === 200) {
        return fail(
          `An owner-token filter[${absentField}] on a field absent from the declared schema was served (200) instead of rejected. Section 8 requires 400 invalid_request or unknown_field for an unknown filter field.`,
          [control.evidence, exactFiltered.evidence]
        );
      }
      if (isNonDecision(exactFiltered.status)) {
        return inconclusive(`HTTP ${exactFiltered.status} did not decide this resource-server check.`, [
          exactFiltered.evidence,
        ]);
      }
      if (exactFiltered.status !== 400) {
        return fail(`Expected 400 for an owner-token filter on an unknown field, got ${exactFiltered.status}.`, [
          exactFiltered.evidence,
        ]);
      }
      const exactError = errorBody(exactFiltered);
      if (exactError?.code !== "invalid_request" && exactError?.code !== "unknown_field") {
        return fail(
          `Expected error code invalid_request or unknown_field, got ${exactError?.code ?? "no structured error"}.`,
          [exactFiltered.evidence]
        );
      }

      const rangeFiltered = await requestCore(adapter.baseUrl, recordsPath, {
        token: owner,
        query: { ...ownerQuery, [`filter[${absentField}][gte]`]: "0" },
      });
      if (isNonDecision(rangeFiltered.status)) {
        return inconclusive(`HTTP ${rangeFiltered.status} did not decide this resource-server check.`, [
          rangeFiltered.evidence,
        ]);
      }
      if (rangeFiltered.status === 200) {
        return fail(
          `An owner-token filter[${absentField}][gte] on a field absent from the declared schema was served (200) instead of rejected.`,
          [control.evidence, rangeFiltered.evidence]
        );
      }
      if (isNonDecision(rangeFiltered.status)) {
        return inconclusive(`HTTP ${rangeFiltered.status} did not decide this resource-server check.`, [
          rangeFiltered.evidence,
        ]);
      }
      if (rangeFiltered.status !== 400) {
        return fail(`Expected 400 for an owner-token range filter on an unknown field, got ${rangeFiltered.status}.`, [
          rangeFiltered.evidence,
        ]);
      }
      const rangeError = errorBody(rangeFiltered);
      if (rangeError?.code !== "invalid_request" && rangeError?.code !== "unknown_field") {
        return fail(
          `Expected error code invalid_request or unknown_field, got ${rangeError?.code ?? "no structured error"}.`,
          [rangeFiltered.evidence]
        );
      }

      return pass([control.evidence, exactFiltered.evidence, rangeFiltered.evidence]);
    },
  },

  // Prove each token can read before checking unsupported query rejection.
  {
    caseId: "RS-10/unsupported-bracketed-shape-rejected",
    requirementId: "RS-10",
    assertion:
      "limit[x], an unsupported bracketed shape of a known parameter, is rejected with 400 on both client-token and owner-token reads, each proved live by a populated positive read first.",
    async run({ adapter, streams, path }) {
      const [stream] = streams;
      if (!stream || stream.recordCount < 1) {
        return notRun(reason.fixture("populated-stream", "A seeded stream with at least one record is required."));
      }
      const grant = await adapter.issueGrant({
        streams: [{ name: stream.name, fields: [...stream.fields] }],
      });
      if (!grant) {
        return notRun(reason.control("issueGrant", "The target could not issue a grant for a seeded stream."));
      }
      const recordsPath = path(`/streams/${encodeURIComponent(stream.name)}/records`);

      const clientPositive = await verifyPositiveRecordsRead(adapter, recordsPath, grant.accessToken);
      if (clientPositive.outcome !== "pass") {
        return clientPositive;
      }
      const evidence = [...(clientPositive.evidence ?? [])];

      const clientResponse = await requestCore(adapter.baseUrl, recordsPath, {
        token: grant.accessToken,
        query: { "limit[x]": "5" },
      });
      evidence.push(clientResponse.evidence);
      const clientVerdict = unsupportedShapeVerdict(clientResponse, "client", evidence);
      if (clientVerdict.outcome !== "pass") {
        return clientVerdict;
      }

      if (!adapter.capabilities.ownerTokens) {
        return pass(evidence);
      }

      // The capability is advertised, so owner coverage is required, not
      // optional: an owner token that fails to materialize is incomplete
      // evidence, not grounds to pass on the client leg alone.
      const owner = await adapter.ownerToken();
      if (!owner) {
        return notRun(
          reason.control(
            "ownerToken",
            "The target declares owner tokens but the adapter produced none, so owner-token coverage of this requirement is incomplete. The client-token leg passed: see evidence."
          )
        );
      }
      const ownerQuery = adapter.ownerReadParams ? { ...adapter.ownerReadParams } : {};

      const ownerPositive = await verifyPositiveRecordsRead(adapter, recordsPath, owner, ownerQuery);
      if (ownerPositive.outcome !== "pass") {
        return ownerPositive;
      }
      evidence.push(...(ownerPositive.evidence ?? []));

      const ownerResponse = await requestCore(adapter.baseUrl, recordsPath, {
        token: owner,
        query: { ...ownerQuery, "limit[x]": "5" },
      });
      evidence.push(ownerResponse.evidence);
      return unsupportedShapeVerdict(ownerResponse, "owner", evidence);
    },
  },

  // Choose an undeclared relation from metadata returned by this target.
  {
    caseId: "RS-10/owner-expand-undeclared-relation-rejected",
    requirementId: "RS-10",
    appliesWhen: (adapter) => adapter.capabilities.ownerTokens,
    assertion:
      "An owner-token expand[] naming a relation absent from the target's ACTUAL returned metadata (relationships and query.expand) is rejected with 400 invalid_expand.",
    async run({ adapter, streams, path }) {
      const [stream] = streams;
      if (!stream || stream.recordCount < 1) {
        return notRun(reason.fixture("populated-stream", "A seeded stream with at least one record is required."));
      }
      const owner = await adapter.ownerToken();
      if (!owner) {
        return notRun(reason.control("ownerToken", "The target declares owner tokens but the adapter produced none."));
      }
      const ownerQuery = adapter.ownerReadParams ? { ...adapter.ownerReadParams } : {};
      const recordsPath = path(`/streams/${encodeURIComponent(stream.name)}/records`);
      const metadataPath = path(`/streams/${encodeURIComponent(stream.name)}`);

      const positive = await verifyPositiveRecordsRead(adapter, recordsPath, owner, ownerQuery);
      if (positive.outcome !== "pass") {
        return positive;
      }
      const evidence = [...(positive.evidence ?? [])];

      const metadataResponse = await requestCore(adapter.baseUrl, metadataPath, {
        token: owner,
        query: { ...ownerQuery },
      });
      evidence.push(metadataResponse.evidence);
      if (isNonDecision(metadataResponse.status)) {
        return inconclusive(`HTTP ${metadataResponse.status} did not decide this resource-server check.`, [
          metadataResponse.evidence,
        ]);
      }
      if (metadataResponse.status !== 200) {
        return fail(
          `An owner token could not read stream metadata for "${stream.name}": got ${metadataResponse.status}.`,
          evidence
        );
      }
      const relations = declaredRelationNames(metadataResponse.json as StreamMetadataBody | undefined);
      if ("malformed" in relations) {
        return fail(`Owner-token stream metadata is malformed: ${relations.malformed}`, evidence);
      }

      let undeclaredRelation = "pdpp_conformance_undeclared_relation__c7e2f9a1";
      while (relations.declared.has(undeclaredRelation) || relations.expandable.has(undeclaredRelation)) {
        undeclaredRelation = `${undeclaredRelation}_`;
      }

      const expanded = await requestCore(adapter.baseUrl, recordsPath, {
        token: owner,
        query: { ...ownerQuery, "expand[]": undeclaredRelation },
      });
      evidence.push(expanded.evidence);
      if (isNonDecision(expanded.status)) {
        return inconclusive(`HTTP ${expanded.status} did not decide this resource-server check.`, [expanded.evidence]);
      }
      if (expanded.status === 200) {
        return fail(
          `An owner-token expand[]=${undeclaredRelation} naming a relation absent from the target's returned metadata was served (200) instead of rejected. Section 8 makes structural presence under 'relationships' distinct from expandability under 'query.expand'; a relation this stream's own metadata never declared cannot be expanded.`,
          evidence
        );
      }
      if (isNonDecision(expanded.status)) {
        return inconclusive(`HTTP ${expanded.status} did not decide this resource-server check.`, [expanded.evidence]);
      }
      if (expanded.status !== 400) {
        return fail(
          `Expected 400 for an owner-token expand[] naming an undeclared relation, got ${expanded.status}.`,
          evidence
        );
      }
      const expandError = errorBody(expanded);
      if (expandError?.code !== "invalid_expand") {
        return fail(`Expected error code invalid_expand, got ${expandError?.code ?? "no structured error"}.`, evidence);
      }

      return pass(evidence);
    },
  },

  // --------------------------------------------------------------- RS-10 ---
  {
    caseId: "RS-10/unknown-parameter-rejected",
    requirementId: "RS-10",
    assertion: "An unknown query parameter is rejected with 400 rather than silently ignored.",
    async run({ adapter, streams, path }) {
      const [stream] = streams;
      if (!stream) {
        return notRun(reason.fixture("seeded-streams", "The adapter seeded no streams."));
      }
      const grant = await adapter.issueGrant({
        streams: [{ name: stream.name, fields: [...stream.fields] }],
      });
      if (!grant) {
        return notRun(reason.control("issueGrant", "The target could not issue a grant for a seeded stream."));
      }
      const recordsPath = path(`/streams/${encodeURIComponent(stream.name)}/records`);
      const control = await verifyPositiveRecordsRead(adapter, recordsPath, grant.accessToken);
      if (control.outcome !== "pass") {
        return notRun(
          reason.fixture(
            "populated-granted-list",
            "A populated list on the same granted path before judging an unknown parameter"
          ),
          control.evidence
        );
      }
      const response = await requestCore(adapter.baseUrl, recordsPath, {
        token: grant.accessToken,
        query: { pdpp_conformance_unknown_param: "1" },
      });
      const evidence = [...(control.evidence ?? []), response.evidence];
      if (isNonDecision(response.status)) {
        return inconclusive(`HTTP ${response.status} did not decide this resource-server check.`, evidence);
      }
      if (response.status !== 400) {
        return fail(`Expected 400 for an unknown query parameter, got ${response.status}.`, evidence);
      }
      return pass(evidence);
    },
  },

  // --------------------------------------------------------------- RS-11 ---
  {
    caseId: "RS-11/unsupported-version-rejected",
    requirementId: "RS-11",
    assertion: "An unsupported HTTP contract identifier returns 400 unsupported_version without selecting a contract.",
    async run({ adapter, streams, path }) {
      const [stream] = streams;
      if (!stream) {
        return notRun(reason.fixture("seeded-streams", "The adapter seeded no streams."));
      }
      const grant = await adapter.issueGrant({
        streams: [{ name: stream.name, fields: [...stream.fields] }],
      });
      if (!grant) {
        return notRun(reason.control("issueGrant", "The target could not issue a grant for a seeded stream."));
      }
      const endpoint = path(`/streams/${encodeURIComponent(stream.name)}/records`);
      const control = await request(adapter.baseUrl, endpoint, {
        token: grant.accessToken,
        headers: { "PDPP-Version": "0.1" },
      });
      if (isNonDecision(control.status)) {
        return inconclusive(`HTTP ${control.status} did not decide this resource-server check.`, [control.evidence]);
      }
      if (control.status !== 200) {
        return fail(`The supported 0.1 control read returned ${control.status}.`, [control.evidence]);
      }
      const response = await request(adapter.baseUrl, endpoint, {
        token: grant.accessToken,
        headers: { "PDPP-Version": "0.1.0" },
      });
      if (response.status === 200 && response.headers.get("pdpp-version") === "0.1.0") {
        return inconclusive(
          "This target serves 0.1.0 as a distinct contract, so the request did not exercise an unsupported identifier."
        );
      }
      const evidence = [control.evidence, response.evidence];
      const error = errorBody(response);
      if (isNonDecision(response.status)) {
        return inconclusive(`HTTP ${response.status} did not decide this resource-server check.`, [response.evidence]);
      }
      const unsupported =
        response.status === 400 && error?.code === "unsupported_version"
          ? pass(evidence)
          : fail("Expected 400 unsupported_version for the unsupported 0.1.0 identifier.", evidence);
      const param = versionErrorParam(response, evidence);
      const omission = rejectedVersionHeader(response, evidence);
      const result = [unsupported, param, omission].find(({ outcome }) => outcome !== "pass") ?? pass(evidence);
      return { ...result, byRecord: { "8.17-7": unsupported, "8.17-11": param, "8.17-13": omission } };
    },
  },
  {
    caseId: "RS-11/http-contract-confirmation-on-read",
    requirementId: "RS-11",
    assertion:
      "An absent or exact PDPP-Version selects 0.1 on a read, and a quoted identifier is rejected without selection.",
    async run({ adapter, streams, path }) {
      const [stream] = streams;
      if (!stream) {
        return notRun(reason.fixture("seeded-streams", "The adapter seeded no streams."));
      }
      const grant = await adapter.issueGrant({ streams: [{ name: stream.name, fields: [...stream.fields] }] });
      if (!grant) {
        return notRun(reason.control("issueGrant", "The target could not issue a grant for a seeded stream."));
      }
      const endpoint = path(`/streams/${encodeURIComponent(stream.name)}/records`);
      const token = grant.accessToken;
      const implicit = await request(adapter.baseUrl, endpoint, { token });
      const explicit = await request(adapter.baseUrl, endpoint, { token, headers: { "PDPP-Version": "0.1" } });
      const malformed = await request(adapter.baseUrl, endpoint, { token, headers: { "PDPP-Version": '"0.1"' } });
      const selectionEvidence = [implicit.evidence, explicit.evidence];
      const selected = versionSelection([implicit, explicit], selectionEvidence);
      const evidence = [malformed.evidence];
      const status = quotedVersionStatus(malformed, evidence);
      const param = versionErrorParam(malformed, evidence);
      const omission = rejectedVersionHeader(malformed, evidence);
      const outcomes = [selected, status, param, omission];
      const result =
        outcomes.find(({ outcome }) => outcome === "fail") ??
        outcomes.find(isUndecidedOutcome) ??
        pass([...selectionEvidence, ...evidence]);
      return {
        ...result,
        byRecord: { "8.17-7": selected, "8.17-10": status, "8.17-11": param, "8.17-13": omission },
      };
    },
  },

  // ---------------------------------------------------------------- 7.4-2 ---
  // The OTHER version axis. Core Section 7 "Version layering" names three and
  // says they "MUST NOT be conflated": `grant.version` is the grant schema,
  // `PDPP-Version` is the HTTP API contract, and `source_declaration.version`
  // is opaque evidence metadata. The case above covers the header axis; this
  // one covers the grant axis, which no case could reach until the adapter
  // could mint a grant at an arbitrary schema version.
  //
  // The distinction has teeth. A server that validates only the header will
  // pass the case above and then enforce a grant written against a schema it
  // has never seen — reading the fields it recognizes, ignoring the ones it
  // does not, and calling the result an authorization decision. Any constraint
  // expressed in the part it skipped is simply not applied.
  {
    caseId: "RS-11/unsupported-grant-schema-version-rejected",
    requirementId: "RS-11",
    assertion:
      "A token bound to a grant whose schema major version is unsupported is rejected with 400 unsupported_version, while a grant at the supported version still reads.",
    async run({ adapter, streams, path }) {
      const [stream] = streams;
      if (!stream) {
        return notRun(reason.fixture("seeded-streams", "The adapter seeded no streams."));
      }
      if (!adapter.grantWithSchemaVersion) {
        return notRun(
          reason.control(
            "grantWithSchemaVersion",
            "The adapter cannot arrange an enforcement context at a chosen grant schema version."
          )
        );
      }
      const supportedVersion = REQUIRED_GRANT_VERSION;
      const unsupportedVersion = "9000.1.0";
      const grantRequest = { streams: [{ name: stream.name, fields: [...stream.fields] }] };
      const recordsPath = path(`/streams/${encodeURIComponent(stream.name)}/records`);

      // The positive control FIRST, and it is not optional: a target that
      // refuses every token this hook produces would satisfy the negative below
      // while being unable to serve anything. Minted through the same hook, so
      // the only difference between the two tokens is the schema version.
      const supported = await adapter.grantWithSchemaVersion(supportedVersion, grantRequest);
      if (!supported) {
        return notRun(
          reason.control(
            "grantWithSchemaVersion",
            `The target minted no grant at the Core grant schema version '${supportedVersion}', so there is no positive control and a refusal of the unsupported version could not be attributed to the version.`
          )
        );
      }
      const control = await requestCore(adapter.baseUrl, recordsPath, { token: supported.accessToken });
      if (!hasSeededRecordPage(control, stream.name)) {
        return inconclusive(
          `The positive control read returned ${control.status} without a page of the seeded stream: this target does not serve a grant minted at schema version '${supportedVersion}' at all, so a refusal of an unsupported version proves nothing about version checking.`
        );
      }

      const unsupported_ = await adapter.grantWithSchemaVersion(unsupportedVersion, grantRequest);
      if (!unsupported_) {
        return notRun(
          reason.input(
            "capability:separated-topology",
            `The target declined to mint a grant at schema version '${unsupportedVersion}'. Refusing to ISSUE such a grant is not the obligation clause 7.4-2 states, which is on the RS refusing to ENFORCE one, so this is recorded as missing evidence rather than as compliance.`
          )
        );
      }
      const response = await requestCore(adapter.baseUrl, recordsPath, { token: unsupported_.accessToken });
      const evidence = [control.evidence, response.evidence];

      if (isNonDecision(response.status)) {
        return inconclusive(`HTTP ${response.status} did not decide this resource-server check.`, [response.evidence]);
      }
      if (response.status === 200) {
        return fail(
          `A token bound to a grant at schema version '${unsupportedVersion}' was honoured and served records, while '${supportedVersion}' is the required Core schema version. Core Section 7 "Version layering": the RS MUST reject grants with unsupported major versions, returning 400 unsupported_version. Enforcing a grant written against an unknown schema means applying the parts the server happens to recognize and silently ignoring the rest, including any constraint the owner relied on.`,
          evidence
        );
      }
      if (isNonDecision(response.status)) {
        return inconclusive(`HTTP ${response.status} did not decide this resource-server check.`, [response.evidence]);
      }
      if (response.status !== 400) {
        return fail(
          `A grant at unsupported schema version '${unsupportedVersion}' was refused with ${response.status} rather than 400. Core names 400 unsupported_version for this axis specifically; a 401 or 403 tells the client its credential or permissions are at fault and invites a retry that can never succeed.`,
          evidence
        );
      }
      const error = errorBody(response);
      if (error?.code !== "unsupported_version") {
        return fail(
          `The grant was refused with 400 but classified as "${error?.code ?? "no structured error"}" rather than unsupported_version.`,
          evidence
        );
      }
      return pass(evidence);
    },
  },

  // --------------------------------------------------------------- RS-12 ---
  // Cross-subject isolation. Without a second subject the target cannot
  // DEMONSTRATE scoping, so the case is skipped rather than passed: absence of
  // a foreign token is absence of evidence, not evidence of isolation.
  {
    caseId: "RS-12/foreign-subject-cannot-read",
    requirementId: "RS-12",
    appliesWhen: (adapter) => adapter.capabilities.ownerTokens,
    assertion: "An owner token for another subject cannot read the seeded subject's records.",
    async run({ adapter, streams, path }) {
      const [stream] = streams;
      if (!stream) {
        return notRun(reason.fixture("seeded-streams", "The adapter seeded no streams."));
      }
      if (!adapter.foreignSubjectOwnerToken) {
        return notRun(
          reason.control(
            "foreignSubjectOwnerToken",
            "The adapter cannot mint a second subject's owner token, so subject scoping is not demonstrable."
          )
        );
      }
      const foreign = await adapter.foreignSubjectOwnerToken();
      if (!foreign) {
        return notRun(
          reason.control("foreignSubjectOwnerToken", "The adapter returned no foreign-subject owner token.")
        );
      }
      const recordsPath = path(`/streams/${encodeURIComponent(stream.name)}/records`);
      const readParams = adapter.ownerReadParams ? { query: { ...adapter.ownerReadParams } } : {};

      // Control: what the SEEDED subject's own owner token reads. An owner
      // token selects a subject's store, so a foreign token reading a stream of
      // the same name reads its own records; only a record the seeded subject
      // owns, appearing under the foreign token, is a disclosure.
      const ownerToken = await adapter.ownerToken();
      if (!ownerToken) {
        return notRun(
          reason.control(
            "ownerToken",
            "The adapter returned no seeded-subject owner token to establish what the seeded store holds."
          )
        );
      }
      const seeded = await requestCore(adapter.baseUrl, recordsPath, { token: ownerToken, ...readParams });
      const seededRecords = seeded.status === 200 ? (asList(seeded.json)?.data ?? []) : [];
      if (seededRecords.length === 0) {
        return notRun(
          reason.fixture(
            "seeded-streams",
            `The seeded subject's own owner read returned ${seeded.status === 200 ? "no records" : seeded.status}, so there is no record whose disclosure could be detected.`
          )
        );
      }

      const response = await requestCore(adapter.baseUrl, recordsPath, { token: foreign, ...readParams });
      if (response.status === 200) {
        return await judgeForeignRecords(adapter, stream.name, seeded, response, seededRecords);
      }
      if (isNonDecision(response.status)) {
        return inconclusive(`HTTP ${response.status} did not decide this resource-server check.`, [response.evidence]);
      }
      // A foreign owner's credential from another authority is inactive here, and Core 2434 and 2598 item 19 answer every
      // inactive access token with 401 invalid_token. That is a refusal, as 403 and 404 are; any data in it is not.
      const refused = response.status === 401 || response.status === 403 || response.status === 404;
      if (!refused || Object.hasOwn(object(response.json) ?? {}, "data")) {
        return fail(
          `Expected the foreign-subject read to be refused with 401, 403 or 404 and no data, got ${response.status}.`,
          [response.evidence]
        );
      }
      return pass([response.evidence]);
    },
  },

  // --------------------------------------------------------------- RS-13 ---
  {
    caseId: "RS-13/self-export-supported",
    requirementId: "RS-13",
    assertion:
      "An owner token reads the owner's own records through the client query endpoints without a client grant.",
    async run({ adapter, streams, path, wellKnownPath }) {
      const target = URL.parse(adapter.baseUrl);
      const targetRoute = (route: string) => {
        if (!target || (target.protocol !== "https:" && target.protocol !== "http:")) {
          return;
        }
        const url = URL.parse(route, target);
        return url && url.origin === target.origin && !url.username && !url.password && !url.search && !url.hash
          ? url
          : undefined;
      };
      const metadataUrl = targetRoute(wellKnownPath());
      const metadataPath = "/.well-known/oauth-protected-resource";
      if (
        !metadataUrl ||
        (metadataUrl.pathname !== metadataPath && !metadataUrl.pathname.startsWith(`${metadataPath}/`))
      ) {
        return notRun(reason.fixture("self-export-metadata", "The assessed origin's protected-resource metadata URL."));
      }
      const metadata = await request(adapter.baseUrl, metadataUrl.href, { redirect: "manual" });
      const evidence = [metadata.evidence];
      if (isNonDecision(metadata.status)) {
        return inconclusive(`HTTP ${metadata.status} did not decide the protected-resource metadata check.`, evidence);
      }
      if (metadata.status !== 200) {
        return notRun(
          reason.productAnswered(
            "protectedResourceMetadata",
            `The protected-resource metadata route returned HTTP ${metadata.status}; RS-16 judges publication.`
          ),
          evidence
        );
      }
      const availableMetadata = object(metadata.json);
      const resource = availableMetadata?.resource;
      // Invert the suite's RFC 9728 route, not the document's self-asserted identity.
      const assessedResource = new URL(`${metadataUrl.origin}${metadataUrl.pathname.slice(metadataPath.length)}`).href;
      if (
        resolveResponseLink(metadata, "") !== metadataUrl.href ||
        typeof resource !== "string" ||
        URL.parse(resource)?.href !== assessedResource
      ) {
        return notRun(
          reason.fixture(
            "self-export-metadata-resource",
            "Metadata that identifies the assessed resource at its own URL."
          ),
          evidence
        );
      }
      if (!(availableMetadata && Object.hasOwn(availableMetadata, "pdpp_self_export_supported"))) {
        return notRun(
          reason.productAnswered(
            "protectedResourceMetadata",
            "The metadata omitted pdpp_self_export_supported; RS-16 judges required member presence."
          ),
          evidence
        );
      }
      const supported = availableMetadata.pdpp_self_export_supported;
      if (typeof supported !== "boolean") {
        return fail("Protected-resource metadata must publish pdpp_self_export_supported as a boolean.", evidence);
      }
      if (!supported) {
        return warning(
          "The resource server advertises that it does not support owner self-export (Core SHOULD).",
          evidence
        );
      }
      return ownerSelfExportVerdict({ adapter, streams, path }, targetRoute, evidence);
    },
  },

  // --------------------------------------------------------------- RS-14 ---
  // The owner-metadata completeness oracle: the mirror image of RS-15. An
  // owner token carries no grant, so Section 9 item 14 requires the WHOLE
  // current document back — schema, and current query/view/relationship
  // capability — never truncated as if a grant were being projected against.
  //
  // The expectation is the adapter's own retained declaration
  // (`expectedOwnerMetadata`), not the metadata endpoint under test: a case
  // that compared the endpoint to itself could never observe truncation.
  {
    caseId: "RS-14/owner-metadata-full-current-document",
    requirementId: "RS-14",
    appliesWhen: (adapter) => adapter.capabilities.ownerTokens,
    assertion:
      "An owner-token stream-metadata read returns the full current schema and declared query/view/relationship capabilities, not a grant-projected subset.",
    async run({ adapter, streams, path }) {
      // Prefer the stream whose retained declaration carries query power: the query comparison below is the
      // last check of this case, and a stream with none can only end in the "declare" stop.
      const wide = streams.filter((s) => s.fields.length >= 2);
      const stream = wide.find((s) => hasDeclaredCapability(s.expectedOwnerMetadata?.query)) ?? wide[0];
      if (!stream) {
        return notRun(
          reason.fixture(
            "multi-field-stream",
            "A stream with at least two declared fields is required to detect schema truncation."
          )
        );
      }
      const owner = await adapter.ownerToken();
      if (!owner) {
        return notRun(reason.control("ownerToken", "The target declares owner tokens but the adapter produced none."));
      }
      const expected = stream.expectedOwnerMetadata;
      if (!expected) {
        return notRun(
          reason.fixture(
            "retained-owner-schema",
            `The adapter supplied no retained declaration of "${stream.name}"'s query/view/relationship capabilities to check against.`
          )
        );
      }

      // Arrange a client grant that narrows the field projection, so the
      // fixture also proves the owner read is not merely echoing whatever a
      // concurrent grant happens to allow: a field outside the grant, plus the
      // stream's actual declared capabilities, are both in the known fixture.
      const keep = [...new Set([...stream.primaryKey, stream.fields[0]])].filter(
        (f): f is string => typeof f === "string"
      );
      await adapter.issueGrant({ streams: [{ name: stream.name, fields: keep }] });

      const response = await requestCore(adapter.baseUrl, path(`/streams/${encodeURIComponent(stream.name)}`), {
        token: owner,
        ...(adapter.ownerReadParams ? { query: { ...adapter.ownerReadParams } } : {}),
      });
      if (isNonDecision(response.status)) {
        return inconclusive(`HTTP ${response.status} did not decide this resource-server check.`, [response.evidence]);
      }
      if (response.status !== 200) {
        return fail(`An owner token could not read stream metadata for "${stream.name}": got ${response.status}.`, [
          response.evidence,
        ]);
      }
      const body = response.json as StreamMetadataBody | undefined;

      const exposedProperties = body?.schema?.properties ?? {};
      const exposed = Object.keys(exposedProperties);
      const missingFields = stream.fields.filter((f) => !exposed.includes(f));
      if (missingFields.length > 0) {
        return fail(
          `Owner-token stream metadata omitted declared schema field(s): ${missingFields.join(", ")}. Section 9 item 14 requires the full current schema, not a client-grant projection (a concurrent client grant narrowed to ${keep.join(", ")} does not authorize this shortfall).`,
          [response.evidence]
        );
      }

      // Field presence alone cannot catch a target that keeps every field name
      // but silently changes what one of them declares (e.g. narrows a type),
      // which is why this checks declared per-field type content separately.
      const corruptedFields = corruptedSchemaFields(expected.schemaFieldTypes, exposedProperties);
      if (corruptedFields.length > 0) {
        return fail(
          `Owner-token stream metadata declared schema field(s) with the wrong type: ${corruptedFields.join(", ")}. Section 9 item 14 requires the full CURRENT schema, and this target's declaration of ${corruptedFields.join(", ")} does not match its own retained schema.`,
          [response.evidence]
        );
      }

      // Nested per-field constraints (e.g. array items.type) are part of the
      // current schema too; a target can keep a field's flat type correct
      // while still narrowing or dropping what it declares about its content.
      const corruptedNested = corruptedNestedConstraints(expected.schemaFieldItemTypes, exposedProperties);
      if (corruptedNested.length > 0) {
        return fail(
          `Owner-token stream metadata declared schema field(s) with the wrong nested constraint: ${corruptedNested.join(", ")}. Section 9 item 14 requires the full CURRENT schema, and this target's declaration of ${corruptedNested.join(", ")}'s nested content does not match its own retained schema.`,
          [response.evidence]
        );
      }

      const missingRequired = missingRequiredFields(expected.schemaRequired, exposed, body?.schema?.required);
      if (missingRequired.length > 0) {
        return fail(
          `Owner-token stream metadata's schema omitted declared required field(s) from \`required\`: ${missingRequired.join(", ")}. Section 9 item 14 requires the full current schema, and this target's own retained declaration marks ${missingRequired.join(", ")} required.`,
          [response.evidence]
        );
      }

      if (declaredCapabilityMismatch(expected.views, body?.views)) {
        return fail(
          "Owner-token stream metadata omitted or misstated the stream's declared views. Section 9 item 14 requires current view capability to be included, matching the stream's own retained declaration, for an owner-token read.",
          [response.evidence]
        );
      }
      if (declaredCapabilityMismatch(expected.relationships, body?.relationships)) {
        return fail(
          "Owner-token stream metadata omitted or misstated the stream's declared relationships. Section 9 item 14 requires current relationship capability to be included, matching the stream's own retained declaration, for an owner-token read.",
          [response.evidence]
        );
      }
      if (declaredCapabilityMismatch(expected.query, body?.query)) {
        return fail(
          "Owner-token stream metadata omitted or misstated the stream's declared query capability. Section 9 item 14 requires current query capability to be included, matching the stream's own retained declaration, for an owner-token read.",
          [response.evidence]
        );
      }

      noteCandidate490OwnerViews(response.evidence, expected.views, body?.views);
      // Core 2228 (8.12-7): advanced query power MUST be declared under `query`. With no query power in the target's
      // retained declaration, the comparison above never ran, so the run shows nothing about the declaration.
      if (!hasDeclaredCapability(expected.query)) {
        return notRun(
          reason.control(
            "declare",
            `The query power "${stream.name}" serves, as the target's expectedOwnerMetadata.query declares it, to compare with the owner metadata's query member. With none declared, the run cannot tell whether the resource server serves query power it does not declare.`
          ),
          [response.evidence]
        );
      }
      return pass([response.evidence]);
    },
  },

  // --------------------------------------------------------------- RS-15 ---
  // The metadata-projection oracle. A client-token stream-metadata read must
  // not disclose current capability or post-issuance declaration changes. This
  // is the quiet leak: the records endpoint can be perfectly enforced while
  // metadata hands the client the full current schema.
  {
    caseId: "RS-15/client-metadata-projection-closed",
    requirementId: "RS-15",
    assertion:
      "Client-token stream metadata exposes only granted fields and omits current view/relationship/query capability.",
    async run({ adapter, streams, path }) {
      const stream = streams.find((s) => s.fields.length >= 2);
      if (!stream) {
        return notRun(
          reason.fixture(
            "multi-field-stream",
            "A stream with at least two declared fields is required to narrow a projection."
          )
        );
      }
      const keep = [...new Set([...stream.primaryKey, stream.fields[0]])].filter(
        (f): f is string => typeof f === "string"
      );
      const omitted = stream.fields.filter((f) => !keep.includes(f));
      if (omitted.length === 0) {
        return notRun(reason.fixture("omitted-field", "Narrowing left no omitted field to check for disclosure."));
      }
      const grant = await adapter.issueGrant({
        streams: [{ name: stream.name, fields: keep }],
      });
      if (!grant) {
        return notRun(reason.control("issueGrant", "The target could not issue a field-narrowed grant."));
      }

      // As in the records case: the resolved allowlist is the oracle, because a
      // conforming AS adds schema-required fields to a narrow request.
      const granted = await resolvedFieldAllowlist(adapter, grant, stream.name);
      if (!granted) {
        return notRun(
          reason.fixture("frozen-grant-field-readback", "The grant's resolved field allowlist could not be observed.")
        );
      }
      const stillOmitted = stream.fields.filter((f) => !granted.includes(f));
      if (stillOmitted.length === 0) {
        return notRun(
          reason.fixture(
            "field-narrowed-grant",
            `The authorization server resolved the narrowed request to every declared field (${granted.join(", ")}), so metadata projection is not observable on this stream.`
          )
        );
      }

      const response = await requestCore(adapter.baseUrl, path(`/streams/${encodeURIComponent(stream.name)}`), {
        token: grant.accessToken,
      });
      if (isNonDecision(response.status)) {
        return inconclusive(`HTTP ${response.status} did not decide this resource-server check.`, [response.evidence]);
      }
      if (response.status !== 200) {
        return fail(
          `A client token holding a grant on "${stream.name}" could not read its stream metadata: got ${response.status}.`,
          [response.evidence]
        );
      }
      const body = response.json as
        | {
            schema?: { properties?: Record<string, unknown> };
            views?: unknown[];
            relationships?: unknown[];
            query?: Record<string, unknown>;
          }
        | undefined;

      if (
        !body?.schema?.properties ||
        typeof body.schema.properties !== "object" ||
        Array.isArray(body.schema.properties)
      ) {
        return fail("The client metadata omitted the granted schema projection.", [response.evidence]);
      }
      const currentMembers = ["cursor_field", "primary_key", "consent_time_field", "selection"];
      if (currentMembers.some((key) => Object.hasOwn(body, key))) {
        return fail("Client metadata exposed current declaration members outside the grant.", [response.evidence]);
      }
      const exposed = Object.keys(body.schema.properties);
      const leakedFields = exposed.filter((f) => !granted.includes(f));
      if (leakedFields.length > 0) {
        return fail(
          `Client-token stream metadata disclosed ungranted schema fields: ${leakedFields.join(", ")}. The grant froze ${granted.join(", ")}.`,
          [response.evidence]
        );
      }
      if (granted.some((field) => !exposed.includes(field))) {
        return fail("Client metadata omitted a field explicitly listed in the resolved grant.", [response.evidence]);
      }
      if (Array.isArray(body.views) && body.views.length > 0) {
        return fail(
          "Client-token stream metadata disclosed current views. Section 9 item 15 closes the client projection to frozen grant facts.",
          [response.evidence]
        );
      }
      if (Array.isArray(body.relationships) && body.relationships.length > 0) {
        return fail(
          "Client-token stream metadata disclosed current relationships, which a v0.1 grant does not freeze.",
          [response.evidence]
        );
      }
      if (body.query && Object.keys(body.query).length > 0) {
        return fail(
          `Client-token stream metadata disclosed current query capability (${Object.keys(body.query).join(", ")}), which a v0.1 grant does not freeze.`,
          [response.evidence]
        );
      }
      return pass([response.evidence]);
    },
  },

  // --------------------------------------------------------------- RS-16 ---
  {
    caseId: "RS-16/protected-resource-metadata-published",
    requirementId: "RS-16",
    assertion: "RFC 9728 protected resource metadata is published with `resource` and the four pdpp_ members.",
    async run({ adapter, wellKnownPath }) {
      const response = await request(adapter.baseUrl, wellKnownPath());
      if (isNonDecision(response.status)) {
        return inconclusive(`HTTP ${response.status} did not decide this resource-server check.`, [response.evidence]);
      }
      if (response.status !== 200) {
        return fail(`Expected 200 at the RFC 9728 metadata location, got ${response.status}.`, [response.evidence]);
      }
      const body = response.json as Record<string, unknown> | undefined;
      if (!body || typeof body.resource !== "string") {
        return fail("The metadata document is missing the RFC 9728 `resource` member.", [response.evidence]);
      }
      if (!hasCoreMetadataValues(body, body.resource)) {
        return fail("Protected resource metadata is missing a required PDPP member or carries an invalid value.", [
          response.evidence,
        ]);
      }
      return pass([response.evidence]);
    },
  },
  {
    caseId: "RS-16/401-carries-resource-metadata-challenge",
    requirementId: "RS-16",
    assertion: "A 401 carries a WWW-Authenticate: Bearer challenge with the resource_metadata parameter.",
    async run({ adapter, streams, path }) {
      const [stream] = streams;
      if (!stream) {
        return notRun(reason.fixture("seeded-streams", "The adapter seeded no streams."));
      }
      const response = await requestCore(adapter.baseUrl, path(`/streams/${encodeURIComponent(stream.name)}/records`), {
        token: "pdpp-conformance-invalid-token",
      });
      if (isNonDecision(response.status)) {
        return inconclusive(`HTTP ${response.status} did not decide this resource-server check.`, [response.evidence]);
      }
      if (response.status !== 401) {
        return fail(`Expected 401 for a rejected token, got ${response.status}.`, [response.evidence]);
      }
      const challenge = response.headers.get("www-authenticate");
      if (!challenge) {
        return fail(
          'The 401 on a REJECTED token carries no WWW-Authenticate header. RFC 6750 Section 3 requires the challenge on every 401, and Core Section 8 requires it to carry resource_metadata plus error="invalid_token" when a token was presented and rejected. Note this is the rejected-token path specifically: a server may answer a request with no Authorization header correctly and still omit the challenge here.',
          [response.evidence]
        );
      }
      if (!BEARER_SCHEME.test(challenge)) {
        return fail(`Expected a Bearer challenge, got "${challenge}".`, [response.evidence]);
      }
      if (!challenge.includes("resource_metadata=")) {
        return fail(`The Bearer challenge omits the RFC 9728 resource_metadata parameter: "${challenge}".`, [
          response.evidence,
        ]);
      }
      if (!INVALID_TOKEN_ERROR.test(challenge)) {
        return fail(
          `A token was presented and rejected, so the challenge must set error="invalid_token": "${challenge}". This is a PDPP requirement, not an inherited one: RFC 6750 Section 3 makes the error attribute optional ("MAY"/"SHOULD" depending on the parameter), while Core Section 8 "Protected resource metadata" states the resource server "MUST set error="invalid_token" when a token was presented and rejected".`,
          [response.evidence]
        );
      }
      return pass([response.evidence]);
    },
  },
];
