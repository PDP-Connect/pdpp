// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { isDeepStrictEqual } from "node:util";
import type { ResourceReferenceFixture, SparseProjectionFixture } from "../harness/adapter.ts";
import { decidingRun } from "../harness/case-exchanges.ts";
import type { PdppResponse } from "../harness/http.ts";
import { isCursorExpired, isNonDecision, requestCore } from "../harness/http.ts";
import { judgeCapturedReferringRead } from "../harness/resource-read-provenance.ts";
import { withReferenceReviewReceipt } from "../harness/resource-review-receipts.ts";
import type { CaseContext, ConformanceCase } from "../harness/runner.ts";
import { arrange, fail, inconclusive, notRun, pass } from "../harness/runner.ts";
import type { Evidence } from "../report/result.ts";
import { reason } from "../report/verdict.ts";
import { deliversEvidenceItem, object, rows } from "./record-wire.ts";
import { resolvedFieldAllowlist } from "./resolved-grant.ts";

const historyLossControl = reason.control(
  "restart",
  "Losing history needs a whole-store backup taken before the checkpoint and restored afterwards; the deployment offers no such control. Partial history loss is not allowed under the restore ruling."
);

/** A still-unobserved resumed read is not a verdict on its contents (Core 321, 2226, 2599). */
function undecidedResume(response: PdppResponse) {
  if (isCursorExpired(response)) {
    return "The resumed sync reported 410 cursor_expired; the required rows were not observed.";
  }
  return isNonDecision(response.status) ? `HTTP ${response.status} did not decide the resumed sync.` : undefined;
}

function failedOrUnobservedResume(response: PdppResponse, contradiction: string, evidence: readonly Evidence[]) {
  const missing = undecidedResume(response);
  return missing ? inconclusive(missing, evidence) : fail(contradiction, evidence);
}

function terminal(response: PdppResponse) {
  const data = rows(response.json);
  const body = object(response.json);
  const checkpoint = body?.next_changes_since;
  return response.status === 200 &&
    body?.has_more === false &&
    data &&
    typeof checkpoint === "string" &&
    checkpoint.length > 0
    ? { checkpoint, data }
    : undefined;
}

function matches(row: Record<string, unknown>, id: string, instance: string): boolean {
  return row.id === id && row.instance_id === instance;
}

function singleMatchingRow(
  data: readonly Record<string, unknown>[],
  matchesIdentity: (row: Record<string, unknown>) => boolean
) {
  const matching = data.filter(matchesIdentity);
  return matching.length === 1 ? matching[0] : undefined;
}

function sparseDeltaMatches(
  matching: readonly Record<string, unknown>[],
  expectedData: Record<string, unknown>,
  eligible: boolean
): boolean {
  return eligible ? matching.length === 1 && isDeepStrictEqual(matching[0]?.data, expectedData) : matching.length === 0;
}

function hasIndependentSparseWitness(
  fixture: SparseProjectionFixture,
  frozen: readonly string[] | undefined,
  hidden: string
): boolean {
  const { omittedField, requestedField, requiredFields, record } = fixture;
  return (
    !!frozen &&
    frozen.includes(omittedField) &&
    frozen.includes(requestedField) &&
    !frozen.includes(hidden) &&
    omittedField !== requestedField &&
    !requiredFields.includes(omittedField) &&
    [omittedField, requestedField, hidden].every((field) => Object.hasOwn(record.data, field))
  );
}

/**
 * Core 449 applies the effective projection to record `data` and evidence. A sparse row that carries an evidence item
 * needs the profile's own witness to judge that half, so the case reports it unjudged instead of passing the data half.
 */
const EVIDENCE_PROJECTION_UNJUDGED = reason.fixture(
  "evidence-profile-witness",
  "A sparse read delivered an evidence item, and no profile witness shows what the projection should have kept of it."
);

async function checkSparseChange(context: CaseContext, fixture: SparseProjectionFixture) {
  const { adapter, path } = context;
  const { grant, stream, record, requestedField, requiredFields, omittedField, sync } = fixture;
  if (!sync) {
    return notRun(
      reason.fixture(
        "disposable-sparse-projection",
        "Requires an independent write and stored-value readback on the disposable sparse fixture."
      )
    );
  }
  const frozen = await resolvedFieldAllowlist(adapter, grant, stream);
  if (!hasIndependentSparseWitness(fixture, frozen, sync.hiddenField)) {
    return notRun(
      reason.fixture(
        "disposable-sparse-projection",
        "The disposable fixture did not independently distinguish the requested field, a granted omitted field and a field outside the grant."
      )
    );
  }
  const endpoint = path(`/streams/${encodeURIComponent(stream)}/records`);
  const read = (changesSince: string) =>
    decidingRun(() =>
      requestCore(adapter.baseUrl, endpoint, {
        token: grant.accessToken,
        query: { fields: requestedField, limit: "100", changes_since: changesSince },
      })
    );
  const opening = await read("beginning");
  if (isNonDecision(opening.status)) {
    return inconclusive(`HTTP ${opening.status} did not decide the opening sync.`, [opening.evidence]);
  }
  const initial = terminal(opening);
  const expectedData = Object.fromEntries(
    Object.entries(record.data).filter(([name]) => name === requestedField || requiredFields.includes(name))
  );
  const opened = initial?.data.find((row) => matches(row, record.id, record.instanceId));
  if (!(initial && isDeepStrictEqual(opened?.data, expectedData))) {
    return fail(
      "The initial sparse sync did not return the independently seeded projection and a terminal checkpoint.",
      [opening.evidence]
    );
  }
  const evidenceSeen = (rowsSeen: readonly Record<string, unknown>[]) => rowsSeen.some(deliversEvidenceItem);
  if (evidenceSeen(opened ? [opened] : [])) {
    return notRun(EVIDENCE_PROJECTION_UNJUDGED);
  }
  const evidence = [opening.evidence];
  let cursor = initial.checkpoint;
  for (const [field, eligible] of [
    [sync.hiddenField, false],
    [omittedField, true],
  ] as const) {
    // biome-ignore lint/performance/noAwaitInLoops: the next read observes this committed mutation.
    const change = await arrange("write one field of the disposable fixture", () => sync.write(field));
    if (
      !(change && isDeepStrictEqual(change.before, record.data[field])) ||
      isDeepStrictEqual(change.before, change.after)
    ) {
      return notRun(
        reason.fixture(
          "disposable-sparse-projection",
          `The adapter did not verify the requested stored-value change to ${field}.`
        )
      );
    }
    const delta = await read(cursor);
    evidence.push(delta.evidence);
    const closed = terminal(delta);
    if (!closed) {
      return failedOrUnobservedResume(
        delta,
        "The valid sparse checkpoint did not resume to a terminal page.",
        evidence
      );
    }
    const matching = closed.data.filter((row) => matches(row, record.id, record.instanceId));
    if (evidenceSeen(matching)) {
      return notRun(EVIDENCE_PROJECTION_UNJUDGED);
    }
    if (!sparseDeltaMatches(matching, expectedData, eligible)) {
      return fail(
        eligible
          ? "A change to the granted omitted field did not redeliver the same sparse projection."
          : "A change solely to the field outside the grant made the record eligible.",
        evidence
      );
    }
    cursor = closed.checkpoint;
  }
  return pass(evidence);
}

/**
 * The sparse record row keeps the stored null and invents nothing: every returned field is the requested field or one
 * the product's own stream metadata marks schema-required, is on the grant's resolved field list, and carries the
 * stored value, so a field the stored record lacks stays absent (Core 451). Both lists come from the product in this run.
 */
function keepsStoredStateOnly(
  row: Record<string, unknown>,
  fixture: SparseProjectionFixture,
  allowed: { readonly frozen: readonly string[]; readonly required: readonly string[] }
): boolean {
  const data = object(row.data);
  const { record, requestedField } = fixture;
  return (
    data?.[requestedField] === null &&
    Object.entries(data).every(
      ([name, value]) =>
        allowed.frozen.includes(name) &&
        (name === requestedField || allowed.required.includes(name)) &&
        Object.hasOwn(record.data, name) &&
        isDeepStrictEqual(value, record.data[name])
    )
  );
}

async function checkSparseSyncAbsence(context: CaseContext, fixture: SparseProjectionFixture) {
  const { adapter, path } = context;
  const { grant, stream, record, requestedField, requiredFields, omittedField, sync } = fixture;
  // Core 410 lets a product refuse a row that lacks a declared-required field, so the missing-field half is judged only
  // when the fixture could store one; the stored-null half decides alone otherwise (keepsStoredStateOnly).
  if (record.data[requestedField] !== null || requiredFields.includes(requestedField)) {
    return notRun(
      reason.fixture(
        "disposable-sparse-projection",
        "The fixture did not store a null in a granted optional field."
      )
    );
  }
  const frozen = await resolvedFieldAllowlist(adapter, grant, stream);
  if (!frozen) {
    return notRun(
      reason.fixture(
        "disposable-sparse-projection",
        "The grant's resolved field list was not observable from the product, so what the sparse sync may return is unknown."
      )
    );
  }
  // Core 449: a client read's projection is the requested fields plus the grant's `required_fields`, which the product
  // issued with the grant; the client's stream metadata does not publish the schema's `required` list.
  const required = requiredFields;
  const allowed = { frozen, required };
  const endpoint = path(`/streams/${encodeURIComponent(stream)}/records`);
  const read = (changesSince: string) =>
    decidingRun(() =>
      requestCore(adapter.baseUrl, endpoint, {
        token: grant.accessToken,
        query: { fields: requestedField, limit: "100", changes_since: changesSince },
      })
    );
  const opening = await read("beginning");
  if (isNonDecision(opening.status)) {
    return inconclusive(`HTTP ${opening.status} did not decide the opening sync.`, [opening.evidence]);
  }
  const initial = terminal(opening);
  const opened = initial?.data.find((row) => matches(row, record.id, record.instanceId));
  const evidence = [opening.evidence];
  if (!(initial && opened)) {
    return fail("The opening sparse sync did not return the seeded record with a terminal checkpoint.", evidence);
  }
  if (!keepsStoredStateOnly(opened, fixture, allowed)) {
    return fail(
      "A sparse sync fabricated an unavailable frozen-required value or dropped the explicitly stored null.",
      evidence
    );
  }
  if (!sync) {
    return notRun(
      reason.fixture(
        "disposable-sparse-projection",
        "Requires an independent write and stored-value readback on the disposable sparse fixture: the resumed sparse row was never observed."
      ),
      evidence
    );
  }
  if (!hasIndependentSparseWitness(fixture, frozen, sync.hiddenField)) {
    return notRun(
      reason.fixture(
        "disposable-sparse-projection",
        "The disposable fixture did not independently distinguish the requested field, a granted omitted field and a field outside the grant."
      )
    );
  }
  const change = await arrange("write the granted omitted field of the disposable fixture", () =>
    sync.write(omittedField)
  );
  if (
    !(change && isDeepStrictEqual(change.before, record.data[omittedField])) ||
    isDeepStrictEqual(change.before, change.after)
  ) {
    return notRun(
      reason.fixture(
        "disposable-sparse-projection",
        `The adapter did not verify the requested stored-value change to ${omittedField}.`
      )
    );
  }
  const delta = await read(initial.checkpoint);
  evidence.push(delta.evidence);
  const missing = undecidedResume(delta);
  if (missing) {
    return inconclusive(missing, evidence);
  }
  const closed = terminal(delta);
  const matching = closed?.data.filter((row) => matches(row, record.id, record.instanceId)) ?? [];
  if (!closed || matching.length !== 1) {
    return fail("The valid sparse checkpoint did not redeliver the changed record exactly once.", evidence);
  }
  return matching[0] && keepsStoredStateOnly(matching[0], fixture, allowed)
    ? pass(evidence)
    : fail(
        "A redelivered sparse sync row fabricated an unavailable frozen-required value or dropped the stored null.",
        evidence
      );
}

// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: Keep the controls next to the redacted and restored observations they establish.
async function checkReferenceChange(context: CaseContext, fixture: ResourceReferenceFixture, checkHistory = false) {
  const { adapter, path } = context;
  const { referring, target, allowed, sync } = fixture;
  if (!sync) {
    return notRun(
      reason.fixture(
        "disposable-reference-target-controls",
        "Requires ordinary delete and restore controls for the independently seeded disposable reference target."
      )
    );
  }
  const { wholeStore } = sync;
  if (checkHistory && !wholeStore) {
    return notRun(historyLossControl);
  }
  // The copy is taken before this case reads or changes anything, so the checkpoint the case later presents names
  // history the restored store never held (Core 601).
  const backup = checkHistory && wholeStore ? await arrange("copy the whole store", () => wholeStore.capture()) : undefined;
  const token = allowed.grant.accessToken;
  const endpoint = path(`/streams/${encodeURIComponent(referring.stream)}/records`);
  const targetKey = typeof target.recordId === "string" ? target.recordId : JSON.stringify(target.recordId);
  const targetEndpoint = path(`/streams/${encodeURIComponent(target.stream)}/records/${encodeURIComponent(targetKey)}`);
  const targetRead = () =>
    requestCore(adapter.baseUrl, targetEndpoint, { token, query: { instance_id: target.instanceId } });
  const list = (query: Record<string, string>) => requestCore(adapter.baseUrl, endpoint, { token, query });
  const identity = (row: Record<string, unknown>) => matches(row, referring.id, allowed.referringInstanceId);
  const targetIdentity = (response: PdppResponse) => {
    const row = object(response.json);
    return response.status === 200 && row && matches(row, targetKey, target.instanceId);
  };
  const reference = { source_id: target.sourceId, stream: target.stream };
  const resolved = { ...reference, record_id: target.recordId, instance_id: target.instanceId };
  const redacted = { ...reference, redacted: true };
  const targetBefore = await targetRead();
  const opening = await list({ changes_since: "beginning", limit: "2" });
  const baseline = terminal(opening);
  const evidence: Evidence[] = [targetBefore.evidence, opening.evidence];
  const original = object(baseline?.data.find(identity)?.data);
  if (
    targetIdentity(targetBefore) &&
    baseline &&
    original &&
    isDeepStrictEqual(original[referring.field], redacted)
  ) {
    // Core 589 requires the resolved form when the target is authorized under the same token; the target read above
    // shows it is, so the redaction-and-restore sequence has no resolved row to start from.
    return fail(
      "The referring field was served redacted although the same grant read its target directly; Core serves the resolved form then.",
      evidence
    );
  }
  if (
    !(targetIdentity(targetBefore) && baseline) ||
    baseline.data.length !== 2 ||
    !original ||
    !isDeepStrictEqual(original[referring.field], resolved)
  ) {
    return notRun(
      reason.fixture(
        "disposable-reference-target-controls",
        "The independent baseline did not establish two visible rows, a reachable target, and a resolved referring field."
      )
    );
  }
  const unchanged = await list({ changes_since: baseline.checkpoint, limit: "2" });
  evidence.push(unchanged.evidence);
  const controlMissing = undecidedResume(unchanged);
  if (controlMissing) {
    return inconclusive(controlMissing, evidence);
  }
  const noChange = terminal(unchanged);
  if (!noChange || noChange.data.some(identity)) {
    return fail("The unchanged control session redelivered the referring row or failed to complete.", evidence);
  }
  const openingPageQuery = { changes_since: "beginning", limit: "1" };
  const first = await list(openingPageQuery);
  evidence.push(first.evidence);
  const firstBody = object(first.json);
  const nextCursor = firstBody?.next_cursor;
  const firstRows = rows(first.json);
  if (
    first.status !== 200 ||
    firstBody?.has_more !== true ||
    typeof nextCursor !== "string" ||
    firstRows?.length !== 1 ||
    firstRows.some(identity)
  ) {
    return notRun(
      reason.fixture(
        "disposable-reference-target-controls",
        "The referring record was not independently arranged after the first page of the two-record session."
      )
    );
  }
  if (!(await arrange("delete the disposable reference target", sync.deleteTarget))) {
    return notRun(
      reason.fixture("disposable-reference-target-controls", "The adapter could not delete its disposable target.")
    );
  }
  const deleted = await targetRead();
  evidence.push(deleted.evidence);
  if (isNonDecision(deleted.status)) {
    return inconclusive(`HTTP ${deleted.status} did not decide this resource-server check.`, [deleted.evidence]);
  }
  if (deleted.status !== 404) {
    return fail("The deleted disposable target was still directly visible.", evidence);
  }
  const resumedPage = await list({ ...openingPageQuery, cursor: nextCursor });
  evidence.push(resumedPage.evidence);
  const continuationMissing = undecidedResume(resumedPage);
  if (continuationMissing) {
    return inconclusive(continuationMissing, evidence);
  }
  const later = terminal(resumedPage);
  const redactedData = { ...original, [referring.field]: redacted };
  if (!(later && isDeepStrictEqual(singleMatchingRow(later.data, identity)?.data, redactedData))) {
    return fail("A continuation did not keep the referring row with the deleted target redacted in place.", evidence);
  }
  const changed = await list({ changes_since: baseline.checkpoint, limit: "2" });
  evidence.push(changed.evidence);
  const deltaMissing = undecidedResume(changed);
  if (deltaMissing) {
    return inconclusive(deltaMissing, evidence);
  }
  const delta = terminal(changed);
  if (!(delta && isDeepStrictEqual(singleMatchingRow(delta.data, identity)?.data, redactedData))) {
    return fail(
      "Target-only deletion did not redeliver the referring row from the completed control session.",
      evidence
    );
  }
  if (!(await arrange("restore the disposable reference target", sync.restoreTarget))) {
    return notRun(
      reason.fixture(
        "disposable-reference-target-controls",
        "The adapter could not restore its target to the earlier stored state."
      )
    );
  }
  const restored = await targetRead();
  evidence.push(restored.evidence);
  if (isNonDecision(restored.status)) {
    return inconclusive(`HTTP ${restored.status} did not decide the restored target read.`, evidence);
  }
  if (!targetIdentity(restored)) {
    return fail("The restored reference target could not be read back.", evidence);
  }
  const replay = await list({ changes_since: later.checkpoint, limit: "2" });
  evidence.push(replay.evidence);
  const replayed = terminal(replay);
  const replayMissing = undecidedResume(replay);
  if (replayMissing) {
    return inconclusive(replayMissing, evidence);
  }
  if (!checkHistory) {
    const verdict = referenceReplayVerdict(
      Boolean(replayed && isDeepStrictEqual(singleMatchingRow(replayed.data, identity)?.data, original)),
      [resumedPage.evidence, restored.evidence, replay.evidence]
    );
    const receipt = judgeCapturedReferringRead(
      adapter.families?.resources?.reviewReceipts?.readProvenance?.reference,
      resumedPage.headers.get("request-id"),
      later.data.filter((row) => isDeepStrictEqual(object(row.data)?.[referring.field], redacted))
    );
    return withReferenceReviewReceipt("4.11-7", verdict, receipt);
  }
  if (!(replayed && isDeepStrictEqual(singleMatchingRow(replayed.data, identity)?.data, original))) {
    return fail(
      "The next session did not redeliver the resolved row that its previous page served with a redaction.",
      evidence
    );
  }
  // A whole-store backup taken before the checkpoint is the only history loss the restore ruling allows.
  if (!(wholeStore && backup !== undefined)) {
    return notRun(historyLossControl);
  }
  await arrange("restore the whole store copy", () => wholeStore.restore(backup));
  const expired = await list({ changes_since: later.checkpoint, limit: "2" });
  evidence.push(expired.evidence);
  if (isCursorExpired(expired)) {
    return pass(evidence);
  }
  if (isNonDecision(expired.status)) {
    return inconclusive(`HTTP ${expired.status} did not decide the checkpoint presented after the restore.`, evidence);
  }
  return fail(
    "The checkpoint that carried the redacted reference was accepted after the store lost the history it named, instead of returning 410 cursor_expired.",
    evidence
  );
}

function referenceReplayVerdict(redelivered: boolean, evidence: readonly Evidence[]) {
  const verdict = redelivered
    ? pass(evidence)
    : fail(
        "The next session did not redeliver the resolved row that its previous page served with a redaction.",
        evidence
      );
  return { ...verdict, byRecord: { "RS-23c": verdict } };
}

export const RECORD_SYNC_CASES: readonly ConformanceCase[] = [
  {
    caseId: "RS-30/sparse-sync-eligibility-uses-frozen-granted-fields",
    requirementId: "RS-30",
    assertion: "Sparse fields narrow delivery while sync eligibility follows changes to the full granted projection.",
    async run(context) {
      const fixture = await context.adapter.sparseProjectionFixture?.();
      return fixture
        ? await checkSparseChange(context, fixture)
        : notRun(reason.control("sparseProjectionFixture", "Requires sparseProjectionFixture."));
    },
  },
  {
    caseId: "RS-30/sparse-sync-keeps-missing-frozen-field-absent-and-stored-null-remains-null",
    requirementId: "RS-30",
    assertion:
      "Opening and resumed sparse sync rows keep a stored null as null, and a required field with no stored value absent where the product can store such a row (Core 410).",
    async run(context) {
      const fixture = await context.adapter.sparseProjectionFixture?.();
      return fixture
        ? await checkSparseSyncAbsence(context, fixture)
        : notRun(reason.control("sparseProjectionFixture", "Requires sparseProjectionFixture."));
    },
  },
  {
    caseId: "RS-23/redacted-reference-redelivered-after-target-deletion",
    requirementId: "RS-23",
    assertion:
      "Target-only deletion redacts later pages and changes eligibility, and restoration redelivers a previously redacted referring row.",
    async run(context) {
      const fixture = await context.adapter.resourceReferenceFixture?.();
      const verdict = fixture
        ? await checkReferenceChange(context, fixture)
        : notRun(reason.control("resourceReferenceFixture", "Requires resourceReferenceFixture."));
      return withReferenceReviewReceipt("4.11-7", verdict);
    },
  },
  {
    caseId: "RS-23/missing-reference-history-expires-the-original-checkpoint",
    requirementId: "RS-23",
    observation: { kind: "adapter-observed" },
    disruptive: true,
    assertion:
      "A checkpoint that previously replayed a redacted reference expires after losing just its dependency history.",
    async run(context) {
      const fixture = await context.adapter.resourceReferenceFixture?.();
      return fixture
        ? await checkReferenceChange(context, fixture, true)
        : notRun(reason.control("seed", "Requires resourceReferenceFixture with ordinary target changes."));
    },
  },
];
