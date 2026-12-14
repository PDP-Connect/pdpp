// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import type { BlobFixture } from "../harness/adapter.ts";
import { decidingRun } from "../harness/case-exchanges.ts";
import { isStop, stopEvidence } from "../harness/case-stop.ts";
import { judgeEvidenceProjection, type EvidenceProjectionReceipt } from "../harness/evidence-projection-receipt.ts";
import type { PdppResponse } from "../harness/http.ts";
import { errorBody, isNonDecision, requestCore, requestCoreBytes } from "../harness/http.ts";
import type { CaseVerdict, ConformanceCase } from "../harness/runner.ts";
import { fail, inconclusive, notApplicable, notRun, pass, suiteError } from "../harness/runner.ts";
import { cannotDecideFromWire } from "../harness/verdict-policy.ts";
import type { Evidence } from "../report/result.ts";
import { INPUT, reason } from "../report/verdict.ts";
import { requirementRecord } from "../requirements/records/index.ts";

type JsonObject = Record<string, unknown>;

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

/**
 * Core 416 lets a served record carry an `evidence` member, and the item rules below bind an item that is delivered. When
 * every client list and detail read this run decoded carried no item (an empty array reads as none), the condition did
 * not arise in the sampled replies: Not applicable, citing those reads. It says nothing about records the run did not
 * read, so any delivered item, or a read that did not decide, leaves the rule to be measured.
 */
function evidenceNotInSample(recordId: string, exchanges: readonly Evidence[]): CaseVerdict {
  const { trigger } = requirementRecord(recordId);
  if (trigger.kind === "unconditional") {
    throw new Error(`${recordId} binds every record, so a record without evidence cannot make it Not applicable.`);
  }
  return notApplicable(
    "The condition did not arise in the sampled replies: no sampled record carried an evidence item.",
    {
      condition: { coreLine: trigger.coreLine, condition: trigger.condition },
      evidence: [
        {
          source: "Sampled client list and detail reads",
          observation:
            "The decoded list read and the single-record read carried no evidence item (an empty array reads as none, Core 416), so no item was delivered in the sample.",
        },
      ],
    },
    exchanges
  );
}

/** Observe item-local rules without awarding profile validation from the served JSON shape. */
function evidenceMemberResult(
  overall: CaseVerdict,
  records: readonly JsonObject[],
  exchanges: readonly Evidence[],
  /** True only when the list read and the single-record read of the sampled record both decided. */
  readsDecided = false,
  receipts?: readonly EvidenceProjectionReceipt[]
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
  const decisions = readsDecided
    ? records.flatMap((record, index) => {
        const data = object(record.data);
        if (!deliversEvidenceItem(record)) {
          return [];
        }
        return [data ? judgeEvidenceProjection(index === records.length - 1 ? "detail" : "list", record, data, receipts) : "not-run"];
      })
    : [];
  const noneDelivered = readsDecided && !records.some(deliversEvidenceItem);
  const decided = (available: boolean, violated: boolean, missing: string, failure: string, recordId: string) => {
    if (noneDelivered) {
      return evidenceNotInSample(recordId, exchanges);
    }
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
        "An evidence item used an absolute URI identifier.",
        "4.7-2"
      ),
      "4.7-4": decided(
        allClaims.length > 0,
        allClaims.some((claim) => Object.keys(claim).some((key) => !EVIDENCE_MEMBERS.has(key))),
        "A delivered evidence item to inspect for added top-level members.",
        "The resource server delivered an evidence item with an added top-level member.",
        "4.7-4"
      ),
      "4.7-11": decided(
        local.length > 0,
        local.some((present) => !present),
        "A delivered evidence item with a local reference.",
        "A delivered local reference did not resolve within its own evidence array.",
        "4.7-11"
      ),
      "4.7-24": noneDelivered
        ? evidenceNotInSample("4.7-24", exchanges)
        : leakedCoveredField || decisions.includes("fail")
        ? fail("Delivered evidence disclosed data outside the served projection.", exchanges)
        : decisions.length > 0 && decisions.every((result) => result === "pass")
          ? pass(exchanges)
          : notRun(
              reason.control("reviewReceipts.evidenceProjection", "An independent profile projection for each sampled evidence-bearing list or detail record."),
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
      "A stored same-source resource_ref resolves with the target instance only when the same client grant can disclose the target.",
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
      return evidenceMemberResult(verdict, sampled, observations, true, adapter.families?.resources?.reviewReceipts?.evidenceProjection);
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
