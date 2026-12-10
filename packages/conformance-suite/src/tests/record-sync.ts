// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { isDeepStrictEqual } from "node:util";
import type { ResourceReferenceFixture, SparseProjectionFixture, TargetAdapter } from "../harness/adapter.ts";
import type { PdppResponse } from "../harness/http.ts";
import { errorBody, isCursorExpired, isNonDecision, requestCore } from "../harness/http.ts";
import type { CaseContext, ConformanceCase } from "../harness/runner.ts";
import { arrange, fail, inconclusive, notRun, pass } from "../harness/runner.ts";
import type { Evidence } from "../report/result.ts";
import { reason } from "../report/verdict.ts";
import { loseHistory, object, rows } from "./record-wire.ts";
import { resolvedFieldAllowlist } from "./resolved-grant.ts";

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
    requestCore(adapter.baseUrl, endpoint, {
      token: grant.accessToken,
      query: { fields: requestedField, limit: "100", changes_since: changesSince },
    });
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
  const unavailable = requiredFields.filter((field) => !Object.hasOwn(record.data, field));
  if (!unavailable.length || record.data[requestedField] !== null || requiredFields.includes(requestedField)) {
    return notRun(
      reason.fixture(
        "disposable-sparse-projection",
        "The fixture did not distinguish an unavailable frozen-required field from a granted optional field with stored null."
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
  const metadata = await requestCore(adapter.baseUrl, path(`/streams/${encodeURIComponent(stream)}`), {
    token: grant.accessToken,
  });
  if (isNonDecision(metadata.status)) {
    return inconclusive(`HTTP ${metadata.status} did not decide the stream metadata read.`, [metadata.evidence]);
  }
  const schemaRequired = object(object(metadata.json)?.schema)?.required;
  const required = (Array.isArray(schemaRequired) ? schemaRequired : []).filter(
    (field): field is string => typeof field === "string"
  );
  if (metadata.status !== 200 || required.length === 0) {
    return inconclusive("The stream metadata did not publish the schema-required fields the sparse sync must keep.", [
      metadata.evidence,
    ]);
  }
  const allowed = { frozen, required };
  const endpoint = path(`/streams/${encodeURIComponent(stream)}/records`);
  const read = (changesSince: string) =>
    requestCore(adapter.baseUrl, endpoint, {
      token: grant.accessToken,
      query: { fields: requestedField, limit: "100", changes_since: changesSince },
    });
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
  const first = await list({ changes_since: "beginning", limit: "1" });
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
  const resumedPage = await list({ cursor: nextCursor, limit: "1" });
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
    return referenceReplayVerdict(
      Boolean(replayed && isDeepStrictEqual(singleMatchingRow(replayed.data, identity)?.data, original)),
      [resumedPage.evidence, restored.evidence, replay.evidence]
    );
  }
  if (!(replayed && isDeepStrictEqual(singleMatchingRow(replayed.data, identity)?.data, original))) {
    return fail(
      "The next session did not redeliver the resolved row that its previous page served with a redaction.",
      evidence
    );
  }
  return await checkDependencyHistory(
    context.adapter,
    sync.removeDependencyHistory,
    list,
    later.checkpoint,
    replayed.checkpoint,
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

async function checkDependencyHistory(
  adapter: TargetAdapter,
  remove: NonNullable<ResourceReferenceFixture["sync"]>["removeDependencyHistory"],
  list: (query: Record<string, string>) => Promise<PdppResponse>,
  old: string,
  fresh: string,
  evidence: Evidence[]
) {
  const lost = remove
    ? await loseHistory(adapter, remove, old, {
        name: "disposable-reference-target-controls",
        text: "Requires independent evidence that the history for the original reference checkpoint is unavailable.",
      })
    : notRun(
        reason.fixture(
          "disposable-reference-target-controls",
          "Requires independent evidence that the history for the original reference checkpoint is unavailable."
        )
      );
  if (lost) {
    return lost;
  }
  const expired = await list({ changes_since: old, limit: "2" });
  const control = await list({ changes_since: fresh, limit: "2" });
  evidence.push(expired.evidence, control.evidence);
  if (isNonDecision(expired.status)) {
    return inconclusive(`HTTP ${expired.status} did not decide the dependency-history check.`, evidence);
  }
  if (expired.status !== 410 || errorBody(expired)?.code !== "cursor_expired") {
    return fail("Removing the reference dependency history did not expire the original checkpoint.", evidence);
  }
  const missing = undecidedResume(control);
  if (missing) {
    return inconclusive(missing, evidence);
  }
  return terminal(control)
    ? pass(evidence)
    : fail("The fresh checkpoint did not remain usable after dependency-history removal.", evidence);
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
      "Opening and resumed sparse sync rows keep a required field with no stored value absent and a stored null as null.",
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
      return fixture
        ? await checkReferenceChange(context, fixture)
        : notRun(reason.control("resourceReferenceFixture", "Requires resourceReferenceFixture."));
    },
  },
  {
    caseId: "RS-23/missing-reference-history-expires-the-original-checkpoint",
    requirementId: "RS-23",
    observation: { kind: "adapter-observed" },
    assertion:
      "A checkpoint that previously replayed a redacted reference expires after losing just its dependency history.",
    async run(context) {
      const fixture = await context.adapter.resourceReferenceFixture?.();
      return fixture?.sync?.removeDependencyHistory
        ? await checkReferenceChange(context, fixture, true)
        : notRun(
            reason.control(
              "seed",
              "Requires resourceReferenceFixture with ordinary target changes and a controlled dependency-history removal."
            )
          );
    },
  },
];
