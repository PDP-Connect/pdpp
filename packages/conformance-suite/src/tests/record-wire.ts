// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import type { BlobFixture, IssuedGrant, ResourceReferenceFixture } from "../harness/adapter.ts";
import { decidingRun } from "../harness/case-exchanges.ts";
import { isStop, stopEvidence } from "../harness/case-stop.ts";
import type { PdppResponse } from "../harness/http.ts";
import { capturedExchanges, errorBody, isNonDecision, requestCore, requestCoreBytes } from "../harness/http.ts";
import type { CaseVerdict, ConformanceCase } from "../harness/runner.ts";
import { fail, inconclusive, notRun, pass, suiteError } from "../harness/runner.ts";
import { cannotDecideFromWire } from "../harness/verdict-policy.ts";
import type { Evidence } from "../report/result.ts";
import { INPUT, reason } from "../report/verdict.ts";

type JsonObject = Record<string, unknown>;

/** Core 589: the target must pass the grant's instance, resources, time and key-field constraints. */
const TARGET_CONSTRAINT_AXES = ["instance", "resources", "time", "key"] as const;

const DATA_ACCESS_TYPE = "https://pdpp.dev/data-access";

/** The data-access grant the token endpoint returned for this issued grant, or undefined when there is none to read. */
function issuedGrantRows(grant: IssuedGrant): readonly JsonObject[] | undefined {
  const details = object(grant.tokenResponseBody)?.authorization_details;
  const issued = (Array.isArray(details) ? details : [])
    .map(object)
    .filter((detail) => detail?.type === DATA_ACCESS_TYPE)
    .map((detail) => object(detail?.grant));
  const [only] = issued;
  if (issued.length !== 1 || only?.grant_id !== grant.grantId || !Array.isArray(only.streams)) {
    return;
  }
  return only.streams.map(object).filter((row) => row !== undefined);
}

const strings = (value: unknown) => (Array.isArray(value) ? value.filter((entry) => typeof entry === "string") : []);

/** Whether a time constraint's bounds leave out this value (Core 1185-1186: since inclusive, until exclusive). */
function outsideWindow(constraint: JsonObject, value: unknown): boolean {
  if (typeof value !== "string") {
    return false;
  }
  const at = (bound: unknown) => (constraint.type === "date-time" ? Date.parse(String(bound)) : String(bound));
  const v = at(value);
  if (typeof v === "number" && Number.isNaN(v)) {
    return false;
  }
  return (
    (typeof constraint.since === "string" && v < at(constraint.since)) ||
    (typeof constraint.until === "string" && v >= at(constraint.until))
  );
}

type RestrictedLeg = ResourceReferenceFixture["restricted"][number];

/**
 * The axes this fixture's restricted grants measure. Each counts once per grant of its own (no grant id shared with
 * another leg) whose issued scope excludes the target on that axis; the token exchange that issued it is cited.
 */
function measuredAxes(
  fixture: ResourceReferenceFixture,
  targetKey: string,
  targetTime: JsonObject | undefined,
  evidence: Evidence[]
): ReadonlySet<string> {
  const ids = [fixture.allowed, ...fixture.restricted].map(({ grant }) => grant.grantId);
  const measured = new Set<string>();
  for (const leg of fixture.restricted) {
    const { tokenRequest, tokenResponseStatus, grantId } = leg.grant;
    const own = ids.filter((id) => id === grantId).length === 1;
    const axis = own ? issuedAxis(leg, fixture.target, fixture.referring.stream, targetKey, targetTime) : undefined;
    if (axis && tokenRequest && tokenResponseStatus !== undefined) {
      measured.add(axis);
      evidence.push(
        ...capturedExchanges({
          request: tokenRequest,
          status: tokenResponseStatus,
          body: { restrictedAxis: axis, grantId },
        })
      );
    }
  }
  return measured;
}

/**
 * The target axis the product's own issued grant for this leg restricts, read from the token endpoint's answer (Core 589,
 * 1398-1403): the leg's claim is never taken on its word. A leg counts for an axis only when the issued grant lists the
 * referring stream on the leg's instance handle and the target stream's row (or its absence) excludes the target on that
 * axis. The time axis also needs the target's consent-time value, read from the product under the target-only grant.
 */
function issuedAxis(
  leg: RestrictedLeg,
  target: ResourceReferenceFixture["target"],
  referringStream: string,
  targetKey: string,
  targetTime: JsonObject | undefined
): (typeof TARGET_CONSTRAINT_AXES)[number] | undefined {
  const issued = issuedGrantRows(leg.grant);
  const referringRow = issued?.find(({ name }) => name === referringStream);
  if (!(issued && referringRow && strings(referringRow.instance_ids).includes(leg.referringInstanceId))) {
    return;
  }
  const targetRow = issued.find(({ name }) => name === target.stream);
  if (leg.constraint === "stream" || leg.constraint === "key") {
    // Core 402 and 1188: a grant that holds the target's key holds the target stream, so a grant without it lacks the key.
    return targetRow === undefined ? "key" : undefined;
  }
  if (!targetRow) {
    return;
  }
  const handles = strings(targetRow.instance_ids);
  if (leg.constraint === "instance") {
    return handles.length > 0 && !handles.includes(leg.referringInstanceId) ? "instance" : undefined;
  }
  if (!handles.includes(leg.referringInstanceId)) {
    return;
  }
  if (leg.constraint === "resources") {
    const { resources } = targetRow;
    return Array.isArray(resources) && resources.length > 0 && !strings(resources).includes(targetKey)
      ? "resources"
      : undefined;
  }
  const constraint = object(targetRow.time_constraint);
  const field = constraint?.field;
  return constraint && typeof field === "string" && targetTime && outsideWindow(constraint, targetTime[field])
    ? "time"
    : undefined;
}

export function object(value: unknown): JsonObject | undefined {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as JsonObject) : undefined;
}

export function rows(value: unknown): JsonObject[] | undefined {
  const data = object(value)?.data;
  if (!Array.isArray(data)) {
    return undefined;
  }
  const result = data.map(object);
  return result.every((row) => row !== undefined) ? result : undefined;
}

const URI_SCHEME = /^[a-z][a-z0-9+.-]*:/iu;
const DATA_POINTER = /^\/(?:[^/~]|~[01])*$/u;
const EVIDENCE_MEMBERS = new Set(["id", "type", "attester", "covers", "refs", "proof"]);

function coveredFieldsArePresent(claim: JsonObject, data: JsonObject | undefined): boolean {
  return (
    !!data &&
    Array.isArray(claim.covers) &&
    claim.covers.length > 0 &&
    claim.covers.every(
      (pointer) =>
        typeof pointer === "string" &&
        DATA_POINTER.test(pointer) &&
        Object.hasOwn(data, pointer.slice(1).replaceAll("~1", "/").replaceAll("~0", "~"))
    )
  );
}

function hasTypedAttestation(claim: JsonObject): boolean {
  const attester = object(claim.attester);
  return (
    Object.keys(claim).every((key) => EVIDENCE_MEMBERS.has(key)) &&
    typeof claim.type === "string" &&
    URI_SCHEME.test(claim.type) &&
    typeof attester?.id === "string" &&
    typeof attester.role === "string" &&
    Object.hasOwn(claim, "proof")
  );
}

/** Core can check the envelope and disclosed pointers independently of a profile's proof format. */
export function evidenceFault(record: JsonObject): string | undefined {
  const items = record.evidence;
  if (!Array.isArray(items)) {
    return "evidence is not an array";
  }
  const ids = new Set<string>();
  const references: string[] = [];
  for (const item of items) {
    const claim = object(item);
    if (!(claim && hasTypedAttestation(claim))) {
      return "an evidence item did not match the closed typed claim envelope";
    }
    const { id, refs } = claim;
    if (id !== undefined && (typeof id !== "string" || URI_SCHEME.test(id) || ids.has(id))) {
      return "an evidence item has a duplicate, non-string, or absolute URI id";
    }
    if (typeof id === "string") {
      ids.add(id);
    }
    if (refs !== undefined && !(Array.isArray(refs) && refs.every((ref) => typeof ref === "string" && ref !== id))) {
      return "an evidence item's refs is malformed or refers to itself";
    }
    if (Array.isArray(refs)) {
      references.push(...refs);
    }
    if (!coveredFieldsArePresent(claim, object(record.data))) {
      return "an evidence item does not cover only present top-level members of served data";
    }
  }
  return references.some((ref) => !(URI_SCHEME.test(ref) || ids.has(ref)))
    ? "an evidence item refers to a local id absent from the array"
    : undefined;
}

/** An empty array means the same as no member (Core 416); anything else on a served record is a delivered item. */
export const deliversEvidenceItem = (row: Readonly<Record<string, unknown>>): boolean =>
  Object.hasOwn(row, "evidence") && !(Array.isArray(row.evidence) && row.evidence.length === 0);

/** Observe item-local rules without awarding profile validation from the served JSON shape. */
function evidenceMemberResult(
  overall: CaseVerdict,
  records: readonly JsonObject[],
  exchanges: readonly Evidence[],
  /** True only when the list read and the single-record read of the sampled record both decided. */
  readsDecided = false
): CaseVerdict {
  const groups = records.flatMap((row) => {
    if (!Array.isArray(row.evidence)) {
      return [];
    }
    return [{ data: object(row.data), claims: row.evidence.map(object).filter((claim) => claim !== undefined) }];
  });
  const ids = groups.flatMap(({ claims }) => claims.flatMap(({ id }) => (typeof id === "string" ? [id] : [])));
  const allClaims = groups.flatMap((group) => group.claims);
  const local = groups.flatMap(({ claims: entries }) => {
    const delivered = new Set(entries.map(({ id }) => id));
    return entries.flatMap(({ refs }) =>
      Array.isArray(refs)
        ? refs.flatMap((ref) => (typeof ref === "string" && !URI_SCHEME.test(ref) ? [delivered.has(ref)] : []))
        : []
    );
  });
  const leakedCoveredField = groups.some(
    ({ data, claims: entries }) =>
      data &&
      entries.some(
        ({ covers }) =>
          Array.isArray(covers) &&
          covers.some(
            (pointer) =>
              typeof pointer === "string" &&
              DATA_POINTER.test(pointer) &&
              !Object.hasOwn(data, pointer.slice(1).replaceAll("~1", "/").replaceAll("~0", "~"))
          )
      )
  );
  const decided = (available: boolean, violated: boolean, missing: string, failure: string) => {
    if (!available) {
      return notRun(reason.fixture("evidence-record", missing), exchanges);
    }
    return violated ? fail(failure, exchanges) : pass(exchanges);
  };
  return {
    ...overall,
    byRecord: {
      "4.7-2": decided(
        ids.length > 0,
        ids.some((id) => URI_SCHEME.test(id)),
        "A delivered evidence item with its optional identifier present.",
        "An evidence item used an absolute URI identifier."
      ),
      "4.7-4": decided(
        allClaims.length > 0,
        allClaims.some((claim) => Object.keys(claim).some((key) => !EVIDENCE_MEMBERS.has(key))),
        "A delivered evidence item to inspect for added top-level members.",
        "The resource server delivered an evidence item with an added top-level member."
      ),
      "4.7-11": decided(
        local.length > 0,
        local.some((present) => !present),
        "A delivered evidence item with a local reference.",
        "A delivered local reference did not resolve within its own evidence array."
      ),
      "4.7-24": leakedCoveredField
        ? fail("An evidence pointer revealed a field outside the served projection.", exchanges)
        : suiteError(
            "This case observes no covered values, proof inputs or disclosure under a narrower projection, and no adapter member supplies them, so it cannot judge this record.",
            exchanges
          ),
      // Core 459: a resource server MUST NOT deliver an item unless the delivery conditions hold; Core 466: one that
      // implements no evidence type delivers none and still conforms. When no sampled list or detail read delivered an
      // item, the prohibition held on every response observed. A read that delivers an item needs the profile's own
      // verification, caller binding and disclosure witness, which this case does not have.
      "4.7-28":
        readsDecided && !records.some(deliversEvidenceItem)
          ? pass(exchanges)
          : suiteError(
              "This case has no independent observation of profile support, verification, caller binding or disclosure, so it cannot judge this record."
            ),
      "4.7-29": suiteError(
        "This case has no profile-controlled item whose proof the resource server cannot check, so it cannot judge this record."
      ),
    },
  };
}

/** The served bytes equal the stored upload, by retained bytes or by independent digest and length. */
function blobBytesMatch(body: Uint8Array, fixture: BlobFixture): boolean {
  if (fixture.rawBytes) {
    return Buffer.from(body).equals(Buffer.from(fixture.rawBytes));
  }
  return (
    !!fixture.digest &&
    body.length === fixture.digest.length &&
    createHash("sha256").update(body).digest("hex") === fixture.digest.sha256
  );
}

export const RECORD_WIRE_CASES: readonly ConformanceCase[] = [
  {
    caseId: "RS-30/missing-frozen-field-remains-absent-and-stored-null-remains-null",
    requirementId: "RS-30",
    assertion:
      "A stored null survives sparse list and detail reads while a required field with no stored value stays absent. A fixture with no missing-field half is judged on the stored null alone: Core 410 lets a product refuse a row that lacks a declared-required field, so that half does not apply there.",
    async run({ adapter, path }) {
      const fixture = await adapter.sparseProjectionFixture?.();
      if (!fixture) {
        return notRun(
          reason.control(
            "seed",
            "Requires a sparseProjectionFixture whose persisted row has an unavailable frozen-required field and a nullable requested field."
          )
        );
      }
      const { grant, stream, record, requestedField, requiredFields } = fixture;
      const absent = requiredFields.filter((field) => !Object.hasOwn(record.data, field));
      // The missing-field half (`absent`) is judged only when the fixture could store such a row; a product that refuses
      // rows lacking a required field (Core 410) leaves it empty and the stored-null half decides alone.
      if (record.data[requestedField] !== null || requiredFields.includes(requestedField)) {
        return notRun(
          reason.fixture(
            "required-optional-field-contrast",
            "The fixture did not store a null in a granted optional field."
          )
        );
      }
      const endpoint = path(`/streams/${encodeURIComponent(stream)}/records`);
      const token = grant.accessToken;
      const query = { fields: requestedField };
      const [listed, detail] = await decidingRun(async () => {
        const list = await requestCore(adapter.baseUrl, endpoint, { token, query: { ...query, limit: "100" } });
        const one = await requestCore(adapter.baseUrl, `${endpoint}/${encodeURIComponent(record.id)}`, {
          token,
          query: { ...query, instance_id: record.instanceId },
        });
        return [list, one] as const;
      });
      const evidence = [listed.evidence, detail.evidence];
      if (isNonDecision(listed.status) || isNonDecision(detail.status)) {
        return inconclusive(
          `A read ended with HTTP ${isNonDecision(listed.status) ? listed.status : detail.status}, so the sparse read was not observed.`,
          evidence
        );
      }
      const inList = rows(listed.json)?.find((row) => row.id === record.id && row.instance_id === record.instanceId);
      const detailRow = object(detail.json);
      const detailMatches =
        detail.status === 200 && detailRow?.id === record.id && detailRow.instance_id === record.instanceId;
      if (listed.status === 200 && !inList && object(listed.json)?.has_more === true && detailMatches) {
        return suiteError(
          "The fixture record is not on the first page of the list read; the case reads one page of at most 100 rows.",
          evidence
        );
      }
      if (
        listed.status !== 200 ||
        detail.status !== 200 ||
        !inList ||
        detailRow?.id !== record.id ||
        detailRow.instance_id !== record.instanceId
      ) {
        return fail("The fixture record was not returned under its instance and id by both reads.", evidence);
      }
      return [inList, detailRow].every((row) => {
        const data = object(row.data);
        return data?.[requestedField] === null && absent.every((field) => !Object.hasOwn(data, field));
      })
        ? pass(evidence)
        : fail(
            "A sparse read fabricated an unavailable frozen-required value or dropped the explicitly stored null.",
            evidence
          );
    },
  },
  {
    caseId: "RS-23/client-resource-ref-resolves-or-redacts-in-place",
    requirementId: "RS-23",
    assertion:
      "A stored same-source resource_ref resolves with the target instance only when the same client grant can disclose the target. Restricted grants are measured on the instance, resources, time and key axes; key access is measured by a grant without the target stream (Core 402, 1188, 589).",
    async run({ adapter, path }) {
      const fixture = await adapter.resourceReferenceFixture?.();
      if (!fixture?.restricted.length) {
        return notRun(
          reason.control(
            "seed",
            "Requires resourceReferenceFixture with a same-source reference and both allowed and restricted grants."
          )
        );
      }
      const { referring, target, allowed, restricted } = fixture;
      const endpoint = path(`/streams/${encodeURIComponent(referring.stream)}/records`);
      const read = (leg: typeof allowed) =>
        requestCore(adapter.baseUrl, `${endpoint}/${encodeURIComponent(referring.id)}`, {
          token: leg.grant.accessToken,
          query: { instance_id: leg.referringInstanceId },
        });
      const targetId = typeof target.recordId === "string" ? target.recordId : JSON.stringify(target.recordId);
      const targetPath = path(`/streams/${encodeURIComponent(target.stream)}/records/${encodeURIComponent(targetId)}`);
      const authorizedTarget = await requestCore(adapter.baseUrl, targetPath, {
        token: allowed.grant.accessToken,
        query: { instance_id: target.instanceId },
      });
      const evidence = [authorizedTarget.evidence];
      const targetBody = object(authorizedTarget.json);
      if (isNonDecision(authorizedTarget.status)) {
        return inconclusive(`HTTP ${authorizedTarget.status} did not decide this resource-server check.`, [
          authorizedTarget.evidence,
        ]);
      }
      if (
        authorizedTarget.status !== 200 ||
        targetBody?.id !== targetId ||
        targetBody.instance_id !== target.instanceId
      ) {
        return fail(
          "The allowed fixture grant did not return its existing target record in the expected instance.",
          evidence
        );
      }
      const redacted = { source_id: target.sourceId, stream: target.stream, redacted: true };
      const resolved = {
        source_id: target.sourceId,
        stream: target.stream,
        record_id: target.recordId,
        instance_id: target.instanceId,
      };
      for (const leg of [allowed, ...restricted]) {
        // biome-ignore lint/performance/noAwaitInLoops: each independent grant read is recorded under its specific constraint.
        const response = await read(leg);
        evidence.push(response.evidence);
        const row = object(response.json);
        if (isNonDecision(response.status)) {
          return inconclusive(`HTTP ${response.status} did not decide this resource-server check.`, [
            response.evidence,
          ]);
        }
        if (response.status !== 200 || row?.id !== referring.id || row.instance_id !== leg.referringInstanceId) {
          return fail(
            "The fixture grant did not disclose the same referring record under its own instance handle.",
            evidence
          );
        }
        const reference = object(row.data)?.[referring.field];
        if (!isDeepStrictEqual(reference, "constraint" in leg ? redacted : resolved)) {
          const scope = "constraint" in leg ? leg.constraint : "authorized target";
          return fail(
            `The referring field under ${scope} did not carry the correct resolved or exactly redacted resource_ref in place.`,
            evidence
          );
        }
      }
      // Core 589 names four constraints a target must pass; one measured axis does not stand in for the others. An axis is
      // measured only by a grant of its own that the product issued with that restriction, as its token endpoint answered.
      // Key access: Core 402 makes the schema list every primary-key field in `required`, and Core 1188 puts the
      // schema-required fields in every grant of the stream, so a grant without the target's key is a grant without the
      // target stream.
      const targetOnly = fixture.independentLookup?.targetOnly;
      const timed = targetOnly
        ? await requestCore(adapter.baseUrl, targetPath, {
            token: targetOnly.accessToken,
            query: { instance_id: target.instanceId },
          })
        : undefined;
      // The target-only grant names the target's instance by its own handle; a reply for another record decides nothing.
      const timedRow =
        timed?.status === 200 && object(timed.json)?.id === targetId ? object(object(timed.json)?.data) : undefined;
      if (timed) {
        evidence.push(timed.evidence);
      }
      const measured = measuredAxes(fixture, targetId, timedRow, evidence);
      const missing = TARGET_CONSTRAINT_AXES.filter((axis) => !measured.has(axis));
      if (missing.length) {
        return notRun(
          reason.fixture(
            "restricted-target-axes",
            `Measured: ${TARGET_CONSTRAINT_AXES.filter((axis) => measured.has(axis)).join(", ") || "none"}. Supply, for each of ${missing.join(", ")}, a grant of its own whose issued scope (the token endpoint's answer, with its request) excludes the target on that axis. Key access is measured by a grant without the target stream (Core 402, 1188, 589).`
          ),
          evidence
        );
      }
      return pass(evidence);
    },
  },
  {
    caseId: "RS-28/served-evidence-stays-inside-record-envelope",
    requirementId: "RS-28",
    assertion:
      "Evidence on a client list or detail record has a closed item shape, covers disclosed fields, and resolves local references.",
    async run({ adapter, streams, path }) {
      const stream = streams.find((entry) => entry.recordCount > 0);
      if (!stream) {
        return notRun(
          reason.fixture(
            "evidence-record",
            "Seed a populated stream with a profile-supported evidence item to assess evidence delivery."
          )
        );
      }
      const grant = await adapter.issueGrant({ streams: [{ name: stream.name, fields: stream.fields }] });
      if (!grant) {
        return notRun(
          reason.control("issueGrant", "The target did not issue the grant needed to read the disposable records.")
        );
      }
      const endpoint = path(`/streams/${encodeURIComponent(stream.name)}/records`);
      const token = grant.accessToken;
      const list = await requestCore(adapter.baseUrl, endpoint, { token, query: { limit: "100" } });
      const listed = rows(list.json);
      if (cannotDecideFromWire(list.status)) {
        return inconclusive(`HTTP ${list.status} did not decide this resource-server check.`, [list.evidence]);
      }
      if (list.status !== 200 || !listed?.length) {
        const exchanges = [list.evidence];
        return evidenceMemberResult(
          fail("The granted populated stream did not return a record list.", exchanges),
          [],
          exchanges
        );
      }
      const sample = listed.find((row) => Object.hasOwn(row, "evidence")) ?? listed[0];
      if (typeof sample?.id !== "string" || typeof sample.instance_id !== "string") {
        const exchanges = [list.evidence];
        return evidenceMemberResult(
          fail("The sampled record lacked an id or instance_id for readback.", exchanges),
          listed,
          exchanges
        );
      }
      let detail: PdppResponse;
      try {
        detail = await requestCore(adapter.baseUrl, `${endpoint}/${encodeURIComponent(sample.id)}`, {
          token,
          query: { instance_id: sample.instance_id },
        });
      } catch (error) {
        if (!isStop(error)) {
          throw error;
        }
        const fault = listed
          .filter((row) => Object.hasOwn(row, "evidence"))
          .map(evidenceFault)
          .find((problem) => problem !== undefined);
        const missing = inconclusive(error.message, stopEvidence(error));
        return evidenceMemberResult(fault ? fail(fault, [list.evidence]) : missing, listed, [list.evidence]);
      }
      const single = object(detail.json);
      const observations = [list.evidence, detail.evidence];
      const matches = detail.status === 200 && single?.id === sample.id && single.instance_id === sample.instance_id;
      const sampled = matches ? [...listed, single] : listed;
      const delivered = sampled.filter((row) => Object.hasOwn(row, "evidence"));
      const fault = delivered.map(evidenceFault).find((problem) => problem !== undefined);
      if (fault) {
        return evidenceMemberResult(fail(fault, observations), sampled, observations);
      }
      if (cannotDecideFromWire(detail.status)) {
        return evidenceMemberResult(
          inconclusive(`HTTP ${detail.status} did not decide this resource-server check.`, observations),
          sampled,
          [list.evidence]
        );
      }
      if (!matches) {
        return evidenceMemberResult(
          fail("The single-record control did not return the sampled record and instance.", observations),
          sampled,
          [list.evidence]
        );
      }
      const verdict = delivered.some((row) => Array.isArray(row.evidence) && row.evidence.length > 0)
        ? pass(observations)
        : notRun(
            reason.input(
              INPUT.capability("evidence-profiles"),
              "The sampled populated list and detail reads carried no evidence items. Seed a verifiable item using a supported evidence profile."
            )
          );
      return evidenceMemberResult(verdict, sampled, observations, true);
    },
  },
  {
    caseId: "4.6-10/emission-time-stays-in-owner-envelope",
    clauseId: "4.6-10",
    assertion: "The same list and detail record omit emitted_at for a client and include it for the owner.",
    async run({ adapter, streams, path }) {
      const stream = streams.find((entry) => entry.recordCount > 0);
      const owner = await adapter.ownerToken();
      if (!(stream && owner && adapter.capabilities.selfExport)) {
        return notRun(
          reason.fixture(
            "owner-self-export-control",
            "Requires an owner self-export token and a populated stream that the fixture client can also read."
          )
        );
      }
      const grant = await adapter.issueGrant({ streams: [{ name: stream.name, fields: stream.fields }] });
      if (!grant) {
        return notRun(reason.control("issueGrant", "The target did not issue the fixture client grant."));
      }
      const endpoint = path(`/streams/${encodeURIComponent(stream.name)}/records`);
      const ownerList = await requestCore(adapter.baseUrl, endpoint, {
        token: owner,
        query: adapter.ownerReadParams ?? {},
      });
      const clientList = await requestCore(adapter.baseUrl, endpoint, { token: grant.accessToken });
      const evidence = [ownerList.evidence, clientList.evidence];
      const ownerRows = rows(ownerList.json);
      const clientRows = rows(clientList.json);
      if (ownerList.status !== 200 || clientList.status !== 200 || !ownerRows?.length || !clientRows?.length) {
        return fail("Expected populated list responses to both fixture tokens.", evidence);
      }
      // A client row that leaks emitted_at is observed already; no later missing input can undo it.
      if (clientRows.some((row) => Object.hasOwn(row, "emitted_at"))) {
        return fail("A client record exposed emitted_at.", evidence);
      }
      const [clientRecord] = clientRows;
      const ownerRecord = ownerRows.find((row) => row.id === clientRecord?.id);
      if (
        typeof clientRecord?.id !== "string" ||
        typeof clientRecord.instance_id !== "string" ||
        typeof ownerRecord?.instance_id !== "string"
      ) {
        return notRun(
          reason.fixture(
            "shared-owner-client-record",
            "The two list pages did not identify a common fixture record with both token-specific instance handles."
          )
        );
      }
      const detailPath = `${endpoint}/${encodeURIComponent(clientRecord.id)}`;
      const ownerDetail = await requestCore(adapter.baseUrl, detailPath, {
        token: owner,
        query: { ...adapter.ownerReadParams, instance_id: ownerRecord.instance_id },
      });
      const clientDetail = await requestCore(adapter.baseUrl, detailPath, {
        token: grant.accessToken,
        query: { instance_id: clientRecord.instance_id },
      });
      evidence.push(ownerDetail.evidence, clientDetail.evidence);
      const ownerBody = object(ownerDetail.json);
      const clientBody = object(clientDetail.json);
      if (
        ownerDetail.status !== 200 ||
        clientDetail.status !== 200 ||
        !ownerBody ||
        !clientBody ||
        ownerBody.id !== clientRecord.id ||
        clientBody.id !== clientRecord.id
      ) {
        return fail("Detail readback did not return the selected fixture record to both tokens.", evidence);
      }
      if ([...clientRows, clientBody].some((row) => Object.hasOwn(row, "emitted_at"))) {
        return fail("A client record exposed emitted_at.", evidence);
      }
      return [...ownerRows, ownerBody].every(
        (row) => typeof row.emitted_at === "string" && Number.isFinite(Date.parse(row.emitted_at))
      )
        ? pass(evidence)
        : fail("An owner record omitted its emission time or returned an invalid timestamp.", evidence);
    },
  },
  {
    caseId: "RS-23/blob-fetch-url-selects-and-requires-instance",
    requirementId: "RS-23",
    assertion:
      "A served blob reference includes its instance on fetch_url, and the same authorized blob fetch without it returns 400 invalid_request.",
    appliesWhen: (adapter) => adapter.capabilities.blobs === true,
    async run({ adapter, path }) {
      const fixture = await adapter.blobFixture?.();
      if (!fixture) {
        return notRun(
          reason.control(
            "blobFixture",
            "Requires blobFixture with an authorized stored blob and a record referencing it."
          )
        );
      }
      const grant = await adapter.issueGrant(fixture.grantRequest);
      const [stream] = fixture.grantRequest.streams;
      if (!(grant && stream)) {
        return notRun(reason.control("issueGrant", "Could not arrange the blob fixture grant."));
      }
      const token = grant.accessToken;
      const listed = await requestCore(adapter.baseUrl, path(`/streams/${encodeURIComponent(stream.name)}/records`), {
        token,
        query: { limit: "100" },
      });
      const evidence = [listed.evidence];
      const records = rows(listed.json);
      if (isNonDecision(listed.status)) {
        return inconclusive(`HTTP ${listed.status} did not decide this resource-server check.`, [listed.evidence]);
      }
      if (listed.status !== 200 || !records) {
        return fail("The grant could not list records for the blob fixture.", evidence);
      }
      const [match] = records.flatMap((record) => {
        const ref = Object.values(object(record.data) ?? {})
          .map(object)
          .find((value) => value?.blob_id === fixture.blobId);
        return ref ? [{ ref, instance: record.instance_id }] : [];
      });
      if (!match) {
        return notRun(
          reason.fixture(
            "blob-with-reference",
            "No reference to the arranged blob appeared in the sampled record page."
          )
        );
      }
      const { ref, instance } = match;
      if (typeof instance !== "string" || !instance || typeof ref.fetch_url !== "string") {
        return fail("The disclosed blob reference lacked fetch_url or its record lacked instance_id.", evidence);
      }
      const served = URL.parse(ref.fetch_url, adapter.baseUrl);
      if (!served?.searchParams.getAll("instance_id").includes(instance)) {
        return fail("The blob reference fetch_url did not carry the record's instance_id.", evidence);
      }
      const endpoint = path(`/blobs/${encodeURIComponent(fixture.blobId)}`);
      if (!served) {
        return fail("The blob reference fetch_url was not an absolute or resolvable URL.", evidence);
      }
      // The control is the served fetch_url itself. A redirect is captured, not followed.
      const withInstance = await requestCoreBytes(served.origin, `${served.pathname}${served.search}`, { token });
      evidence.push(withInstance.evidence);
      const without = await requestCore(adapter.baseUrl, endpoint, { token, redirect: "manual" });
      evidence.push(without.evidence);
      const refused = errorBody(without);
      if (!(without.status === 400 && refused?.code === "invalid_request")) {
        return fail("Omitting instance_id did not produce 400 invalid_request.", evidence);
      }
      const returnedBlob = Object.entries(object(without.json) ?? {}).some(
        ([member, value]) =>
          member !== "error" &&
          typeof value === "string" &&
          value.length > 0 &&
          blobBytesMatch(Buffer.from(value), fixture)
      );
      if (returnedBlob) {
        return fail("The refusal also returned the stored blob bytes without instance_id.", evidence);
      }
      if (isNonDecision(withInstance.status)) {
        return inconclusive(`HTTP ${withInstance.status} did not decide the instance-bearing blob read.`, evidence);
      }
      if (withInstance.status === 302) {
        return suiteError(
          "The served fetch_url answered with a redirect, which the suite does not follow, so no positive control read the blob."
        );
      }
      if (withInstance.status !== 200 || !blobBytesMatch(withInstance.body, fixture)) {
        return fail("The served fetch_url did not return the stored blob bytes.", evidence);
      }
      return pass(evidence);
    },
  },
];
