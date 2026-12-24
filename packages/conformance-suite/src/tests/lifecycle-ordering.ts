// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { measureAnsweringBuild } from "../harness/answering-build.ts";
import type { PdppResponse } from "../harness/http.ts";
import { isNonDecision, request } from "../harness/http.ts";
import type { LifecycleDeployment, LifecycleFixture, LifecycleGrantFixture } from "../harness/lifecycle-deployment.ts";
import type { CaseVerdict } from "../harness/runner.ts";
import { disruptiveCase, fail, inconclusive, notApplicable, notRun, pass } from "../harness/runner.ts";
import { reason } from "../report/verdict.ts";
import { judgeTerminalOrder, terminalGrantDigest } from "../harness/terminal-order-receipt.ts";
import { DAY, HOUR, T0 } from "./held-data.ts";
import type { LifecycleClient, LifecycleScenario } from "./lifecycle-case.ts";
import { replicaAbsent } from "./lifecycle-absent-path.ts";
import { onlyRecord } from "./lifecycle-record-verdict.ts";
import type { EndWindow, LifecycleClock } from "./lifecycle-clock.ts";
import { advance, endedAtClock, lifecycleClock, productNow } from "./lifecycle-clock.ts";
import { decidingRun } from "../harness/case-exchanges.ts";
import { CLOCK_SLACK_MS, endedWithinRequest, startOnRealClock } from "./lifecycle-real-expiry.ts";
import { capabilityAbsent, entry, iso, lifecycleCase, lifecycleControlGap, matches, object, time } from "./lifecycle-case.ts";

// A refusal exposes no erasure instruction: the stale state may not promote or infer one.
const ERASURE_FIELDS = /erasure|instruction_id|accepted_at|effective_at|stop_use_by/u;

function tracksInstruction(actual: Readonly<Record<string, unknown>>, before: Readonly<Record<string, unknown>>) {
  const original = object(before.erasure);
  const observed = object(actual.erasure);
  return ["instruction_id", "accepted_at", "effective_at", "stop_use_by"].every(
    (key) => original[key] !== undefined && original[key] === observed[key]
  );
}

type AwaitedEnd = { readonly detail: string } | { readonly response: PdppResponse; readonly ended: EndWindow };

async function holdUntilAcknowledged(
  fixture: LifecycleFixture,
  query: LifecycleClient,
  operation: "query" | "write",
  grant: LifecycleGrantFixture,
  clock: LifecycleClock,
  endedAt: number
): Promise<AwaitedEnd> {
  if (!fixture.holdLifecycleRequest) {
    return { detail: "No observed barrier before the actual lifecycle authority decision." };
  }
  await advance(fixture, clock, clock.T0 + 2 * clock.HOUR);
  const barrier = await fixture.holdLifecycleRequest(operation);
  const read = operation === "query" ? query(grant) : query(grant, { pdpp_disposition: "delete" });
  const response = read.catch(() => null);
  let window: EndWindow = { sentAt: 0, receivedAt: 0 };
  try {
    if (!(await barrier.started)) {
      return { detail: "No request reached the pre-decision barrier." };
    }
    await advance(fixture, clock, endedAt);
    const sentAt = productNow(fixture);
    const ended =
      operation === "query"
        ? await fixture.ownerErase(grant.grantId, "now")
        : await fixture.ownerEnd([grant.grantId], { [grant.grantId]: "keep" });
    window = { sentAt, receivedAt: productNow(fixture) };
    if (!ended.acknowledged) {
      return { detail: "The owner did not receive acknowledgement before the pending operation's decision." };
    }
  } finally {
    await barrier.release();
  }
  const observed = await response;
  return observed
    ? { response: observed, ended: window }
    : { detail: "No result after releasing the lifecycle barrier." };
}

async function acceptsCurrentWrite(
  fixture: LifecycleFixture,
  query: LifecycleClient,
  client: string,
  clock: LifecycleClock
) {
  const control = await fixture.issue({ client });
  if (!control) {
    return false;
  }
  const sentAt = productNow(fixture);
  const answered = entry(await query(control, { pdpp_disposition: "delete" }), control);
  return endedAtClock(clock, answered, "revoked", "erase", clock.T0, { sentAt, receivedAt: productNow(fixture) });
}

/** The pending write must be refused by the authority recheck itself; a server error or an empty reply is no decision. */
function writeRefusal(wire: PdppResponse, actual: Readonly<Record<string, unknown>>) {
  const refused = actual.error === "current_authentication_required";
  if (wire.status < 400 && !refused) {
    return fail("The pending write succeeded using authority ended before its decision.");
  }
  const structured = wire.status < 500 && typeof object(wire.json).error === "string";
  return refused || structured
    ? undefined
    : inconclusive("The pending write returned no structured authority decision.");
}

/** An observed assessment that is not the ended, erasing state. A missing assessment is not observed. */
const notEnded = (answer: Readonly<Record<string, unknown>>) =>
  answer.read_state !== undefined && !(answer.read_state === "revoked" && answer.held_data === "erase");

const inFlight = (operation: "query" | "write") =>
  lifecycleCase(
    operation === "query" ? "AS-40" : "AS-44",
    operation === "query"
      ? "assessment-computation-uses-latest-acknowledged-event"
      : "pending-lifecycle-write-rechecks-ordered-authority",
    "A lifecycle operation received earlier but decided after an acknowledged terminal event uses the current ordered history.",
    "protocol-visible",
    async (fixture, query) => {
      const clock = await lifecycleClock(fixture);
      const grant = await fixture.issue({});
      if (!(grant && matches(entry(await query(grant), grant), "active", "permitted"))) {
        return notRun(
          reason.fixture(
            "positive-pre-event-assessment",
            "No valid positive assessment before the ordered terminal event."
          )
        );
      }
      if (operation === "write" && !(await acceptsCurrentWrite(fixture, query, grant.clientId, clock))) {
        return notRun(
          reason.fixture(
            "successful-current-credential-write",
            "No successful write with the same kind of still-current credential."
          )
        );
      }
      const endedAt = clock.T0 + 3 * clock.HOUR;
      const delayed = await holdUntilAcknowledged(fixture, query, operation, grant, clock, endedAt);
      if ("detail" in delayed) {
        return inconclusive(delayed.detail);
      }
      const { response: wire, ended } = delayed;
      const actual = entry(wire, grant);
      if (operation === "query") {
        // The decision is computed after the acknowledged ending, so its own assessment is not before the ending it shows.
        return endedAtClock(clock, actual, "revoked", "erase", endedAt, ended) &&
          time(actual.assessed_at) >= time(actual.ended_at) &&
          (!clock.real || time(actual.assessed_at) >= ended.sentAt - CLOCK_SLACK_MS)
          ? pass()
          : fail("A late-computed lifecycle query relied on a stale positive assessment.");
      }
      const refusal = writeRefusal(wire, actual);
      if (refusal) {
        return refusal;
      }
      await advance(fixture, clock, clock.T0 + 5 * clock.HOUR);
      return endedAtClock(clock, entry(await query(grant), grant), "revoked", "permitted", endedAt, ended)
        ? pass()
        : fail("The refused write nonetheless changed the owner-recorded keep disposition.");
    }
  );

/** The stale-replica observation itself, run only on a deployment that has a replica to freeze. */
const observeStaleReplica: LifecycleScenario = async (fixture, query) => {
    if (!fixture.freezeLifecycleReplica) {
      return notRun(
        reason.control(
          "lifecycleDeployment.open.freezeLifecycleReplica",
          "No independent replica with a controlled stale history."
        )
      );
    }
    const expiresAt = T0 + 2 * DAY;
    const grant = await fixture.issue({ expiresAt });
    if (!(grant && (await fixture.ownerErase(grant.grantId, "at-end")).acknowledged)) {
      return notRun(
        reason.fixture("accepted-advance-election", "No accepted advance election to capture in the replica.")
      );
    }
    const replica = await fixture.freezeLifecycleReplica();
    const replicaQuery = () =>
      request(fixture.metadataUrl, replica.endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ grant_id: grant.grantId, token: grant.accessToken }).toString(),
      });
    if (!matches(entry(await replicaQuery(), grant), "active", "permitted")) {
      return notRun(
        reason.fixture(
          "current-replica-assessment",
          "No current positive assessment was observed at the replica before its history became stale."
        )
      );
    }
    const effectiveAt = T0 + HOUR;
    await fixture.advanceTo(effectiveAt);
    if (!(await fixture.ownerErase(grant.grantId, "now")).acknowledged) {
      return notRun(
        reason.fixture(
          "effective-authoritative-instruction",
          "No authoritative effective instruction after freezing the replica."
        )
      );
    }
    const authority = entry(await query(grant), grant);
    if (!matches(authority, "revoked", "erase", effectiveAt)) {
      return fail("The authoritative server did not establish the expected immutable terminal state.");
    }
    await fixture.advanceTo(expiresAt + HOUR);
    const stale = await replicaQuery();
    if (
      stale.status === 503 &&
      object(stale.json).error === "temporarily_unavailable" &&
      stale.headers.get("retry-after") &&
      !ERASURE_FIELDS.test(stale.text)
    ) {
      return pass();
    }
    const actual = entry(stale, grant);
    return matches(actual, "revoked", "erase", effectiveAt) && tracksInstruction(actual, authority)
      ? pass()
      : fail("The stale replica exposed an obsolete or inferred erasure instruction.");
};

/**
 * The stale-replica case, cited for two kinds of record under two Core conditions: 7.23-14 and 7.23-16 (Core 1823, a
 * restore or failover) and D1-4 (Core 1820, a replica). Each has its own case, so a statement that the deployment keeps no
 * replica reaches only D1-4 and never the restore rules, which the restore cases decide.
 */
export function staleReplicaOnlyVerdict(absence: CaseVerdict): CaseVerdict {
  if (
    absence.outcome !== "not-applicable" ||
    absence.applicability?.declaredAbsentPath?.path !== "replica or failover of the authorization history"
  ) return absence;
  return notApplicable(
    "Core 2660 and 2685: the source-backed non-offer and issuer discovery agree; this stale-replica-only variant is not offered.",
    {
      condition: { coreLine: 2685, condition: "In a variant, a stale replica holds an advance election for grant G." },
      evidence: absence.applicability.evidence ?? [],
      declaredAbsentPath: absence.applicability.declaredAbsentPath,
    }
  );
}

/** The declared-no-replica verdict, with D1-4's own entry; undefined when no absence is declared. */
async function staleReplicaAbsentVerdict(
  fixture: LifecycleFixture,
  deployment: LifecycleDeployment,
  capture: PdppResponse
): Promise<CaseVerdict | undefined> {
  const absent = await replicaAbsent(fixture, deployment, capture);
  // The replica-only verdict must not decide shared restore duties.
  return absent ? { ...absent, byRecord: { "D1-4": staleReplicaOnlyVerdict(absent) } } : undefined;
}

const staleReplicaScenario: LifecycleScenario = async (...inputs) => {
  const [fixture, , deployment, , , capture] = inputs;
  const absent = await staleReplicaAbsentVerdict(fixture, deployment, capture);
  if (absent) {
    return absent;
  }
  return observeStaleReplica(...inputs);
};

/**
 * Discovery that provides no lifecycle endpoint still decides the declared-no-replica path: matching
 * issuer discovery is Not applicable, and unreadable or non-matching discovery is Not run naming the
 * metadata read (replicaAbsent), never the generic discovery inconclusive.
 */
const onDiscoveryMissing = async (fixture: LifecycleFixture, deployment: LifecycleDeployment, capture: PdppResponse) =>
  staleReplicaAbsentVerdict(fixture, deployment, capture);

const staleReplica = lifecycleCase(
  "AS-44",
  "D1-stale-replica-never-promotes-obsolete-advance-election",
  "A replica frozen with an advance election refuses current assessment or returns the exact authoritative earlier instruction.",
  "protocol-visible",
  // Cited for the restore rules (7.23-14, 7.23-16) only: its verdict is theirs, and D1-4 has its own case below.
  async (...inputs) => {
    const { byRecord: _d14, ...verdict } = await staleReplicaScenario(...inputs);
    return verdict as CaseVerdict;
  },
  {
    onDiscoveryMissing: async (fixture, deployment, capture) => {
      const absent = await onDiscoveryMissing(fixture, deployment, capture);
      if (!absent) {
        return undefined;
      }
      const { byRecord: _d14, ...verdict } = absent;
      return verdict as CaseVerdict;
    },
  }
);

const staleReplicaD14 = lifecycleCase(
  "AS-44",
  "D1-4-stale-replica-returns-authoritative-instruction-or-unavailable",
  "Queried after the originally scheduled time, a replica frozen with an advance election returns the authoritative effective instruction or temporarily_unavailable, never the old effective_at or stop_use_by.",
  "protocol-visible",
  // D1-4 alone (Core 1820 and 2685): the same scenario, handing this case its own record's verdict.
  onlyRecord("D1-4", staleReplicaScenario),
  {
    onDiscoveryMissing: async (fixture, deployment, capture) => {
      const absent = await onDiscoveryMissing(fixture, deployment, capture);
      const decided = absent?.byRecord?.["D1-4"];
      return decided ? ({ ...decided, byRecord: { "D1-4": decided } } as CaseVerdict) : undefined;
    },
  }
);

const survivesReopen = disruptiveCase(lifecycleCase(
  "AS-44",
  "acknowledged-instruction-survives-disposable-service-reopen",
  "Acknowledged erasure survives discarding volatile state and reopening the latest durable history.",
  "adapter-observed",
  async (fixture, query) => {
    if (!fixture.restartFromDurableHistory) {
      return notRun(
        reason.control(
          "lifecycleDeployment.open.restartFromDurableHistory",
          "No controlled restart that discards volatile state and opens the normal durable store."
        )
      );
    }
    await startOnRealClock(fixture);
    const erased = await fixture.issue({});
    const unaffected = await fixture.issue({});
    if (!(erased && unaffected && matches(entry(await query(unaffected), unaffected), "active", "permitted"))) {
      return notRun(reason.fixture("unaffected-pre-restart-control", "No unaffected positive control before restart."));
    }
    const sentAt = productNow(fixture);
    const owner = await decidingRun(() => fixture.ownerErase(erased.grantId, "now"));
    const receivedAt = productNow(fixture);
    if (!(owner.acknowledged && owner.instruction)) {
      return notRun(
        reason.fixture(
          "acknowledged-original-instruction-identity",
          "No acknowledged original instruction identity from the owner operation."
        )
      );
    }
    await fixture.restartFromDurableHistory();
    const erasedReply = await decidingRun(() => query(erased));
    const controlReply = await query(unaffected);
    const evidence = [erasedReply.evidence, controlReply.evidence];
    const erasedUnavailable = isNonDecision(erasedReply.status);
    const controlUnavailable = isNonDecision(controlReply.status);
    let instructionChanged = false;
    if (!erasedUnavailable) {
      const observed = entry(erasedReply, erased);
      const instruction = object(observed.erasure);
      instructionChanged =
        !endedWithinRequest(observed, "revoked", "erase", sentAt, receivedAt) ||
        instruction.instruction_id !== owner.instruction.id ||
        time(instruction.accepted_at) !== owner.instruction.acceptedAt;
    }
    if (
      instructionChanged ||
      (!controlUnavailable && !matches(entry(controlReply, unaffected), "active", "permitted"))
    ) {
      return fail("Restart lost or changed acknowledged erasure or invalidated the unaffected grant.", evidence);
    }
    return erasedUnavailable || controlUnavailable
      ? inconclusive("Post-reopen lifecycle reads did not decide both grants.", evidence)
      : pass(evidence);
  }
));

/**
 * Core 7.17: "The AS MUST NOT return a positive assessment for a grant to which an erasure instruction applies." The
 * owner's delete is asked about at once and again after an ordinary restart, beside a grant nobody ended: that one keeps
 * its positive assessment, so a server that answers nothing positive at all does not pass.
 */
const erasedStaysErased = disruptiveCase(lifecycleCase(
  "AS-44",
  "erased-grant-gets-no-positive-assessment",
  "The AS gives no positive assessment for a grant the owner had deleted, at once or after an ordinary restart, and keeps one for an unaffected grant.",
  "adapter-observed",
  async (fixture, query) => {
    if (!fixture.restartFromDurableHistory) {
      return lifecycleControlGap(fixture, ["restartFromDurableHistory"], "No ordinary restart on the normal durable store.");
    }
    await startOnRealClock(fixture);
    const erased = await fixture.issue({});
    const unaffected = await fixture.issue({});
    const live = async (grant: LifecycleGrantFixture) => matches(entry(await query(grant), grant), "active", "permitted");
    if (!(erased && unaffected && (await live(erased)) && (await live(unaffected)))) {
      return notRun(reason.fixture("two-live-grants-before-erasure", "No two live grants with a positive assessment before the delete."));
    }
    const ended = await decidingRun(() => fixture.ownerEnd([erased.grantId], { [erased.grantId]: "delete" }));
    if (!ended.acknowledged) {
      return notRun(reason.fixture("acknowledged-owner-delete", "The owner's delete was not acknowledged."));
    }
    const evidence: PdppResponse["evidence"][] = [];
    let undecided = false;
    for (const when of ["at once", "after a restart"] as const) {
      if (when === "after a restart") {
        // biome-ignore lint/performance/noAwaitInLoops: the restart comes between the two readings.
        await fixture.restartFromDurableHistory();
      }
      const reply = await decidingRun(() => query(erased));
      const control = await query(unaffected);
      evidence.push(reply.evidence, control.evidence);
      const said = entry(reply, erased);
      if (said.held_data === "permitted" || said.status === "active") {
        return fail(`The AS gave a positive assessment ${when} for a grant the owner had deleted.`, evidence);
      }
      undecided ||= isNonDecision(reply.status) || said.held_data !== "erase" || !matches(entry(control, unaffected), "active", "permitted");
    }
    return undecided
      ? inconclusive("The lifecycle reads did not decide both the deleted and the unaffected grant.", evidence)
      : pass(evidence);
  }
));

const faultBeforeAck = lifecycleCase(
  "AS-44",
  "terminal-currency-evidence-failure-prevents-acknowledgement",
  "The AS withholds acknowledgement when a controlled write of terminal-event currency evidence fails.",
  "adapter-observed",
  async (fixture, query, deployment) => {
    if (!fixture.failNextTerminalEvidenceWrite) {
      return notRun(
        reason.control(
          "lifecycleDeployment.open.failNextTerminalEvidenceWrite",
          "No bounded fault at the actual persistence point for terminal-event currency evidence."
        )
      );
    }
    const clock = await lifecycleClock(fixture);
    const failed = await fixture.issue({});
    const control = await fixture.issue({});
    if (!(failed && control && (await fixture.ownerErase(control.grantId, "now")).acknowledged)) {
      return notRun(
        reason.fixture(
          "normal-erasure-acceptance-control",
          "No normal owner erasure acceptance before fault injection."
        )
      );
    }
    await advance(fixture, clock, clock.T0 + clock.HOUR);
    await fixture.failNextTerminalEvidenceWrite();
    const incomplete = await fixture.ownerErase(failed.grantId, "now");
    if (incomplete.acknowledged) {
      return fail(
        "The owner received acknowledgement despite the injected failure to durably advance currency evidence."
      );
    }
    await advance(fixture, clock, clock.T0 + 2 * clock.HOUR);
    const retry = await fixture.ownerErase(failed.grantId, "now");
    if (!retry.acknowledged) {
      return fail("Owner erasure could not complete after the bounded write fault cleared.");
    }
    const applied = entry(await query(failed), failed);
    if (applied.read_state === undefined) {
      return inconclusive("No assessment of the retried erasure after its acknowledgement.");
    }
    if (!matches(applied, "revoked", "erase", time(applied.ended_at)) ||
        (retry.instruction !== undefined && object(applied.erasure).instruction_id !== retry.instruction.id)) {
      return fail("The retried erasure was acknowledged but the grant does not show it in effect.");
    }
    if (!fixture.readTerminalOrder) {
      return pass();
    }
    const build = await measureAnsweringBuild(fixture.healthUrl, deployment.declaredBuild, undefined, fixture.healthBuildHeader);
    const eventId = retry.instruction?.id;
    if (!eventId || build.comparison.kind !== "equal" || build.comparison.answered.dirty) {
      return notRun(reason.control("readTerminalOrder", "An exact terminal event identity and independently verified build."));
    }
    const scope = {
      grantDigest: terminalGrantDigest(failed.grantId), eventAlias: terminalGrantDigest(eventId), operation: "owner-erasure",
    } as const;
    const receipt = await fixture.readTerminalOrder(scope);
    const order = judgeTerminalOrder(receipt, { ...scope, build: build.comparison.answered.commit }, "currency-before-ack");
    const provenanceNote = "Independent immutable log: currency commit precedes acknowledgement of the matching terminal event on the verified build.";
    return order === "pass" ? { ...pass(), observation: { kind: "adapter-observed", provenanceNote } } : order === "fail"
      ? fail("The independent capture did not show a durable currency advance before acknowledgement.")
      : notRun(reason.control("readTerminalOrder", "Matched durable currency commit and ack positions for the same event."));
  }
);

const historyRetention = lifecycleCase(
  "AS-44",
  "compaction-preserves-unresolved-erasure-and-recovery-bindings",
  "Normal compaction with unresolved legal retention preserves the original instruction, exception and authentication bindings.",
  "adapter-observed",
  async (fixture, query, deployment) => {
    const absent = capabilityAbsent(deployment, "lifecycle-compaction");
    if (absent) {
      return absent;
    }
    if (!(fixture.compactLifecycleHistory && fixture.recover && fixture.ownerReview)) {
      return lifecycleControlGap(
        fixture,
        ["compactLifecycleHistory", "recover", "ownerReview"],
        "No normal lifecycle compaction, owner reporting and recovery probes."
      );
    }
    const target = await fixture.issue({ tokenExpiresAt: T0 + HOUR });
    const control = await fixture.issue({ expiresAt: T0 + 180 * DAY, tokenExpiresAt: T0 + 180 * DAY });
    if (!(target && control && (await fixture.ownerErase(target.grantId, "now")).acknowledged)) {
      return notRun(
        reason.fixture(
          "ended-unresolved-and-independent-live-grants",
          "No ended unresolved grant with an independent long-lived control."
        )
      );
    }
    await fixture.advanceTo(T0 + 2 * HOUR);
    const original = entry(await query(target), target);
    if (notEnded(original)) {
      return fail("The acknowledged owner erasure is not in effect: the grant is still readable.");
    }
    const instructionId = object(original.erasure).instruction_id;
    const recovery = await fixture.recover(target.clientId, [target.grantId]);
    const token = object(recovery.body).access_token;
    if (typeof instructionId !== "string" || typeof token !== "string") {
      return notRun(
        reason.fixture(
          "erasure-instruction-and-current-recovery-credential",
          "No observed erasure instruction or current recovery token."
        )
      );
    }
    const retainedUntil = "event: synthetic audit closes";
    const report = {
      report: "retained",
      instruction_id: instructionId,
      reported_at: iso(T0 + 2 * HOUR),
      retained_until: retainedUntil,
      retention_basis: "synthetic legal duty",
      retention_scope: "synthetic invoices",
    };
    const retained = entry(await query(target, report, token), target);
    if (notEnded(retained)) {
      return fail("A retained-duty report brought the erased grant back to a readable state.");
    }
    if (!matches(retained, "revoked", "erase", T0)) {
      return notRun(
        reason.fixture(
          "legally-retained-unresolved-duty",
          "Could not establish a legally retained unresolved duty before compaction."
        )
      );
    }
    await fixture.advanceTo(T0 + 60 * DAY);
    await fixture.compactLifecycleHistory();
    const afterReply = await query(target);
    if (isNonDecision(afterReply.status)) {
      return inconclusive(`Post-compaction lifecycle query returned no answer (${afterReply.status}).`);
    }
    const afterEntry = entry(afterReply, target);
    const hasAnswer = (answer: ReturnType<typeof entry>) =>
      typeof answer.assessed_at === "string" &&
      ["active", "window_closed", "expired", "revoked"].includes(String(answer.read_state)) &&
      ["permitted", "erase"].includes(String(answer.held_data));
    if (afterReply.status !== 200) {
      return typeof object(afterReply.json).error === "string"
        ? fail("Compaction recovery was denied by a decoded lifecycle refusal.")
        : inconclusive("Post-compaction lifecycle reply had no decoded decision.");
    }
    if (hasAnswer(afterEntry) && notEnded(afterEntry)) {
      return fail("Compaction recovery reported an ended grant as readable.");
    }
    if (!hasAnswer(afterEntry)) {
      return inconclusive("Post-compaction lifecycle reply had no decoded grant answer.");
    }
    const controlReply = await query(control);
    if (isNonDecision(controlReply.status)) {
      return inconclusive(`Post-compaction control query returned no answer (${controlReply.status}).`);
    }
    const controlEntry = entry(controlReply, control);
    if (controlReply.status !== 200) {
      return typeof object(controlReply.json).error === "string"
        ? fail("Compaction recovery was denied by a decoded lifecycle refusal.")
        : inconclusive("Post-compaction control reply had no decoded decision.");
    }
    if (!hasAnswer(controlEntry)) {
      return inconclusive("Post-compaction control reply had no decoded grant answer.");
    }
    const after = entry(afterReply, target);
    const view = await fixture.ownerReview("erasure", [target.grantId]);
    const row = view.grants.find(({ grantId }) => grantId === target.grantId);
    if (
      !(matches(after, "revoked", "erase", T0) && tracksInstruction(after, original)) ||
      row?.stage !== "retained" ||
      row.retainedUntil !== retainedUntil ||
      !matches(entry(controlReply, control), "active", "permitted")
    ) {
      return fail(
        "Compaction lost unresolved erasure, an exception, old lifecycle authentication or unaffected grant state."
      );
    }
    const repaired = await fixture.recover(target.clientId, [target.grantId]);
    const newToken = object(repaired.body).access_token;
    if (isNonDecision(repaired.status)) {
      return inconclusive(`Recovery returned non-decision status ${repaired.status}.`);
    }
    if (repaired.status !== 200) {
      return fail("Compaction prevented recovery of current authentication for the retained grant.");
    }
    if (typeof newToken !== "string" || !newToken) {
      return inconclusive("Recovery returned no decoded credential.");
    }
    const corrected = { ...report, reported_at: iso(T0 + 60 * DAY), retained_until: "unknown" };
    const updated = await query(target, corrected, newToken);
    if (isNonDecision(updated.status)) {
      return inconclusive(`Correction report returned non-decision status ${updated.status}.`);
    }
    if (updated.status === 200 && !hasAnswer(entry(updated, target))) {
      return inconclusive("Correction report returned no decoded lifecycle answer.");
    }
    const owner = await fixture.ownerReview("erasure", [target.grantId]);
    const correctedRow = owner.grants.find(({ grantId }) => grantId === target.grantId);
    return updated.status === 200 &&
      matches(entry(updated, target), "revoked", "erase", T0) &&
      tracksInstruction(entry(updated, target), original) &&
      correctedRow?.retainedUntil === "unknown" &&
      correctedRow.retainedHistory?.some((event) => event.retainedUntil === retainedUntil)
      ? pass()
      : fail("Compaction prevented an authenticated correction or lost the earlier exception.");
  }
);

export const LIFECYCLE_ORDERING_CASES = [
  inFlight("query"),
  inFlight("write"),
  staleReplica,
  staleReplicaD14,
  survivesReopen,
  erasedStaysErased,
  faultBeforeAck,
  historyRetention,
] as const;
