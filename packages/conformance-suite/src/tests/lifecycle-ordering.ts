// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { PdppResponse } from "../harness/http.ts";
import { isNonDecision, request } from "../harness/http.ts";
import type { LifecycleDeployment, LifecycleFixture, LifecycleGrantFixture } from "../harness/lifecycle-deployment.ts";
import type { CaseVerdict } from "../harness/runner.ts";
import { fail, inconclusive, notRun, pass } from "../harness/runner.ts";
import type { Evidence } from "../report/result.ts";
import { reason } from "../report/verdict.ts";
import { DAY, HOUR, T0 } from "./held-data.ts";
import type { LifecycleClient, WireObject } from "./lifecycle-case.ts";
import { forRecord } from "./lifecycle-record-verdict.ts";
import type { EndWindow, LifecycleClock } from "./lifecycle-clock.ts";
import { advance, endedAtClock, lifecycleClock } from "./lifecycle-clock.ts";
import { decidingRun } from "../harness/case-exchanges.ts";
import {
  beforeEnding,
  endedWithinRequest,
  isShortGrant,
  issueShortGrant,
  startOnRealClock,
  waitPastEnding,
} from "./lifecycle-real-expiry.ts";
import {
  capabilityAbsent,
  endedAsAnswered,
  entry,
  iso,
  lifecycleCase,
  lifecycleControlGap,
  matches,
  object,
  recorded,
  restorePathGate,
  time,
} from "./lifecycle-case.ts";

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
    const sentAt = Date.now();
    const ended =
      operation === "query"
        ? await fixture.ownerErase(grant.grantId, "now")
        : await fixture.ownerEnd([grant.grantId], { [grant.grantId]: "keep" });
    window = { sentAt, receivedAt: Date.now() };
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
  const sentAt = Date.now();
  const answered = entry(await query(control, { pdpp_disposition: "delete" }), control);
  return endedAtClock(clock, answered, "revoked", "erase", clock.T0, { sentAt, receivedAt: Date.now() });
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
          (!clock.real || time(actual.assessed_at) >= ended.sentAt)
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

type RestoredAnswer = "compliant" | "stale" | "undecided";

/**
 * The lifecycle answer for a grant whose immediate erasure the restore discarded (Core 1820). Compliant: HTTP 503
 * temporarily_unavailable with Retry-After and no erasure field, or the exact authoritative instruction with the
 * authoritative ending. Stale: a decoded answer for the grant that is anything else (the restored advance election, an
 * active or permitted state, an obsolete or inferred instruction), or a 503 that exposes an erasure field. Any other
 * reply decides nothing.
 */
function judgeRestored(reply: PdppResponse, grant: LifecycleGrantFixture, authority: WireObject): RestoredAnswer {
  if (reply.status === 503) {
    if (ERASURE_FIELDS.test(reply.text)) {
      return "stale";
    }
    return object(reply.json).error === "temporarily_unavailable" && reply.headers.get("retry-after")
      ? "compliant"
      : "undecided";
  }
  const answer = entry(reply, grant);
  if (Object.keys(answer).length === 0) {
    return "undecided";
  }
  return matches(answer, "revoked", "erase", time(authority.ended_at)) && tracksInstruction(answer, authority)
    ? "compliant"
    : "stale";
}

/**
 * D1-4 on a restored store (Core 2685; Core 1820 "a replica or restored store"). The restore is the deployment's
 * declared main-store restore on the isolated lifecycle deployment, admitted exactly as the
 * D1-restored-history-cannot-compute-a-positive-introspection case admits it: the Core 1814 gate for the database-only
 * path, then captureMain and restoreMain. No clock is moved: the grant is the expiry client's short grant, and the case
 * waits on the real clock past the ending the product answered. The snapshot holds the advance election; the owner then
 * requests immediate erasure at the authoritative server, and the restore puts the election back. Every read is a
 * product reply, kept as the verdict's evidence. A stale answer fails whenever it is read; a compliant answer passes only
 * when read after the originally scheduled time.
 */
async function staleRestoredElection(
  fixture: LifecycleFixture,
  query: LifecycleClient,
  deployment: LifecycleDeployment
): Promise<CaseVerdict> {
  const undetected = restorePathGate(deployment, "database-only");
  if (undetected) {
    return undetected;
  }
  const { captureMain, restoreMain } = fixture;
  if (!(captureMain && restoreMain)) {
    return lifecycleControlGap(fixture, ["captureMain", "restoreMain"], "No declared restore controls.");
  }
  const issued = await issueShortGrant(fixture);
  if (!isShortGrant(issued)) {
    return issued;
  }
  const { grant, deadline } = issued;
  const rows: Evidence[] = [];
  const election = await recorded(fixture, () => fixture.ownerErase(grant.grantId, "at-end"));
  rows.push(...election.exchanges);
  if (!election.value.acknowledged) {
    return notRun(
      reason.fixture("accepted-advance-election", "No accepted advance election to capture in the restored store."),
      rows
    );
  }
  const snapshot = await captureMain();
  const immediate = await recorded(fixture, () => fixture.ownerErase(grant.grantId, "now"));
  rows.push(...immediate.exchanges);
  const authorityReply = await query(grant);
  rows.push(authorityReply.evidence);
  if (!(immediate.value.acknowledged && beforeEnding(deadline))) {
    return notRun(
      reason.fixture(
        "short-lived-grant-window",
        "No immediate erasure acknowledged before the short grant's scheduled end, so the restored store would hold no election still in advance."
      ),
      rows
    );
  }
  const authority = entry(authorityReply, grant);
  if (!(endedAsAnswered(authority, "revoked", "erase") && time(object(authority.erasure).effective_at) < deadline)) {
    return notRun(
      reason.fixture(
        "effective-authoritative-instruction",
        "The authoritative answer did not show the immediate erasure instruction in effect before the scheduled end."
      ),
      rows
    );
  }
  await restoreMain(snapshot);
  const early = await query(grant);
  rows.push(early.evidence);
  if (judgeRestored(early, grant, authority) === "stale") {
    return fail(
      "After the restore, the lifecycle answer came from the restored store's stale history (the advance election, a positive state, or an obsolete or inferred instruction), not the authoritative instruction or temporarily_unavailable.",
      rows
    );
  }
  await waitPastEnding(deadline);
  const late = await query(grant);
  rows.push(late.evidence);
  const judged = judgeRestored(late, grant, authority);
  if (judged === "stale") {
    return fail(
      "Queried after the originally scheduled time, the restored store answered with the old election's effective_at or stop_use_by, or an inferred or positive state, instead of the authoritative instruction or temporarily_unavailable.",
      rows
    );
  }
  return judged === "compliant"
    ? pass(rows)
    : inconclusive("No decided lifecycle answer for the grant after the restore.", rows);
}

const staleReplica = lifecycleCase(
  "AS-44",
  "D1-stale-replica-never-promotes-obsolete-advance-election",
  "A replica frozen with an advance election refuses current assessment or returns the exact authoritative earlier instruction.",
  "protocol-visible",
  // D1-4 is the D1 stale-replica variant (Core 2685): this case observes it, so its verdict is also D1-4's.
  forRecord("D1-4", async (fixture, query, deployment) => {
    if (!fixture.freezeLifecycleReplica) {
      // Core 1820 binds "a replica or restored store" alike, so without a replica the restored-store leg decides D1-4.
      // No declaration that a replica is absent decides anything.
      return fixture.captureMain && fixture.restoreMain
        ? staleRestoredElection(fixture, query, deployment)
        : notRun(
            reason.control(
              "lifecycleDeployment.open.freezeLifecycleReplica",
              "No independent replica with a controlled stale history, and no main-store restore controls (captureMain, restoreMain) for the restored-store leg."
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
  })
);

const survivesReopen = lifecycleCase(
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
    const sentAt = Date.now();
    const owner = await decidingRun(() => fixture.ownerErase(erased.grantId, "now"));
    const receivedAt = Date.now();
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
);

const faultBeforeAck = lifecycleCase(
  "AS-44",
  "terminal-currency-evidence-failure-prevents-acknowledgement",
  "The AS withholds acknowledgement when a controlled write of terminal-event currency evidence fails.",
  "adapter-observed",
  async (fixture, query) => {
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
    return matches(applied, "revoked", "erase", time(applied.ended_at)) &&
      (retry.instruction === undefined || object(applied.erasure).instruction_id === retry.instruction.id)
      ? pass()
      : fail("The retried erasure was acknowledged but the grant does not show it in effect.");
  }
);

const historyRetention = lifecycleCase(
  "AS-44",
  "compaction-preserves-unresolved-erasure-and-recovery-bindings",
  "Normal compaction with unresolved legal retention preserves the original instruction, exception and authentication bindings.",
  "adapter-observed",
  // biome-ignore lint/complexity/noExcessiveCognitiveComplexity: The compaction narrative keeps original and recovered grants adjacent to their independently observed lifecycle answers.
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
  survivesReopen,
  faultBeforeAck,
  historyRetention,
] as const;
