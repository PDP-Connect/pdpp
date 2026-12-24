// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { redactCredentials } from "../harness/adapter.ts";
import { decidingRun } from "../harness/case-exchanges.ts";
import type { PdppResponse } from "../harness/http.ts";
import type { FamilyCase } from "../harness/runner.ts";
import { disruptiveCase } from "../harness/runner.ts";
import type { AssertionOutcome } from "../report/result.ts";
import { reason } from "../report/verdict.ts";
import { requirementRecord } from "../requirements/records/index.ts";
import {
  beforeEnding,
  CLOCK_SLACK_MS,
  isShortGrant,
  issueShortGrant,
  recordedWithinRequest,
  sleepUntil,
  waitPastEnding,
} from "./lifecycle-real-expiry.ts";
import type { OwnerHistoryFixture } from "../harness/owner-lifecycle.ts";
import type { Query } from "./owner-lifecycle-kit.ts";
import {
  answer,
  available,
  body,
  decodedAnswer,
  decodedOwner,
  immediateClocks,
  instruction,
  issue,
  MINUTE,
  needOwnerEvidence,
  object,
  observed,
  ownerCase,
  ownerRow,
  refusedRead,
  sameInstruction,
  stage,
  status,
  storedInstruction,
  successfulRead,
} from "./owner-lifecycle-kit.ts";

const ADVANCEMENT_IDS = ["AS-42c", "7-1746-2", "7-1746-4"] as const;
const STOP_USE_AFTER_MS = 48 * 60 * MINUTE;

/** Every record of the case ends Not run for the same arrangement gap. */
function allNotRun(need: string, description: string): Readonly<Record<string, AssertionOutcome>> {
  return Object.fromEntries(
    ADVANCEMENT_IDS.map((id) => [id, { outcome: "not-run", reason: reason.fixture(need, description) } as const])
  );
}

const NO_SHORT_GRANT = () =>
  allNotRun("short-lived-grant", "Three grants with a short real expiry, issued on the product's expiry client.");

const when = (value: unknown) => (typeof value === "string" ? Date.parse(value) : Number.NaN);

interface RequestWindow {
  readonly sentAt: number;
  readonly receivedAt: number;
}
type OwnerView = Parameters<typeof ownerRow>[0];
type StoredReply = Awaited<ReturnType<typeof storedInstruction>>;
type Wire = Readonly<Record<string, unknown>>;

const requestWindow =
  (fixture: OwnerHistoryFixture) =>
  async <T>(act: () => Promise<T>) => {
    const sentAt = fixture.now();
    const value = await decidingRun(act);
    return { value, sentAt, receivedAt: fixture.now() };
  };

const insideRequest =
  (allowed: number) =>
  ({ sentAt, receivedAt }: RequestWindow, value: unknown): boolean =>
    recordedWithinRequest(when(value), sentAt, receivedAt, allowed);

/** An instruction with an identity, whose use deadline runs from its effective time. */
const hasClocks = (wire: Wire, accepted: (value: unknown) => boolean, effective: (value: unknown) => boolean): boolean =>
  typeof wire.instruction_id === "string" &&
  accepted(wire.accepted_at) &&
  effective(wire.effective_at) &&
  when(wire.stop_use_by) === when(wire.effective_at) + STOP_USE_AFTER_MS;

/**
 * Core 1654 has the owner see the instruction; the stored ledger, when served, is a second witness. A deployment that
 * serves none is judged on the owner's grant list, which carries the instruction's identity and times.
 */
function recordedAs(view: OwnerView, reply: StoredReply, grantId: string, wire: Wire): boolean {
  return reply
    ? reply.status === 200 && sameInstruction(object(body(reply).instruction), wire)
    : ownerShows(view, grantId, wire);
}

/** 7-1746-4: a client's authenticated delete on a grant with no instruction records a new one at the time of the request. */
function newErasureOutcome(
  grantId: string,
  seen: {
    readonly before: StoredReply;
    readonly viewBefore: OwnerView;
    readonly ending: RequestWindow & { readonly value: PdppResponse };
    readonly storage: StoredReply;
    readonly viewAfter: OwnerView;
    readonly allowed: number;
  }
): AssertionOutcome {
  const { before, viewBefore, ending, storage, viewAfter } = seen;
  const inside = insideRequest(seen.allowed);
  const created = instruction(ending.value, grantId);
  const noneBefore = before
    ? body(before).instruction === undefined
    : ownerRow(viewBefore, grantId).instructionId === undefined;
  return observed(
    noneBefore &&
      status(ending.value, grantId, "revoked", "erase") &&
      hasClocks(
        created,
        (value) => inside(ending, value),
        (value) => inside(ending, value)
      ) &&
      recordedAs(viewAfter, storage, grantId, created),
    "A new authenticated erasure is accepted and effective at the recorded request time",
    [...(before ? [before] : []), ending.value, ...(storage ? [storage] : []), viewAfter],
    decodedAnswer(ending.value) &&
      (!before || available(before)) &&
      (!storage || available(storage)) &&
      decodedOwner(viewAfter)
  );
}

/**
 * A product that offers no deletion chosen in advance (Core 1578, "MAY"): the two rules about such a choice do not apply,
 * by the kit's statement (Core 2660), and a new erasure is still judged. Intake refuses that statement in a kit whose
 * deletion request carries the time of the deletion.
 */
async function withoutAdvanceErasure(
  fixture: OwnerHistoryFixture,
  query: Query,
  source: string
): Promise<Readonly<Record<string, AssertionOutcome>>> {
  const window = requestWindow(fixture);
  const grant = await issue(fixture);
  const before = await decidingRun(() => storedInstruction(fixture, grant.grantId));
  const viewBefore = await decidingRun(() => fixture.ownerHistory.view("erasure"));
  const ending = await window(() => query(grant, { pdpp_disposition: "delete" }));
  const storage = await decidingRun(() => storedInstruction(fixture, grant.grantId));
  const viewAfter = await decidingRun(() => fixture.ownerHistory.view("erasure"));
  const noChoice = (id: string): AssertionOutcome => {
    const { trigger } = requirementRecord(id);
    if (trigger.kind === "unconditional") {
      throw new Error(`${id} applies to every product, so a declared absence cannot settle it.`);
    }
    return {
      outcome: "not-applicable",
      condition: { coreLine: trigger.coreLine, condition: trigger.condition },
      evidence: [
        { source, observation: "The kit declares that the product offers no deletion chosen before a grant ends (Core 1578)." },
      ],
    };
  };
  return {
    "AS-42c": noChoice("AS-42c"),
    "7-1746-2": noChoice("7-1746-2"),
    "7-1746-4": newErasureOutcome(grant.grantId, {
      before,
      viewBefore,
      ending,
      storage,
      viewAfter,
      allowed: fixture.ownerHistory.captures?.clockUncertaintyMs ?? CLOCK_SLACK_MS,
    }),
  };
}

/**
 * The grants end on the product's own short grant lifetime (the expiry client), and the case waits for the real ending:
 * no clock is moved. The clocks are judged against the ending the product answered at issuance and the windows of the
 * requests that caused each record.
 */
const advancement = ownerCase(
  "advance-erasure-applies-at-expiry-or-explicit-ending",
  [...ADVANCEMENT_IDS],
  async (fixture, query, context) => {
    const absent = context?.applicability?.absentCapabilities?.["advance-erasure"];
    if (absent?.source.trim()) {
      return withoutAdvanceErasure(fixture, query, redactCredentials(absent.source.trim()));
    }
    const expiresIssue = await issueShortGrant(fixture);
    if (!isShortGrant(expiresIssue)) {
      return NO_SHORT_GRANT();
    }
    const clientEndsIssue = await issueShortGrant(fixture);
    if (!isShortGrant(clientEndsIssue)) {
      return NO_SHORT_GRANT();
    }
    const startsNewIssue = await issueShortGrant(fixture);
    if (!isShortGrant(startsNewIssue)) {
      return NO_SHORT_GRANT();
    }
    const { grant: expires, deadline: expiry } = expiresIssue;
    const { grant: clientEnds } = clientEndsIssue;
    const { grant: startsNew } = startsNewIssue;
    const window = requestWindow(fixture);
    const baseline = await decidingRun(() => fixture.ownerHistory.read(expires));

    const election = await window(() => fixture.ownerErase(expires.grantId, "at-end"));
    const otherElection = await window(() => fixture.ownerErase(clientEnds.grantId, "at-end"));
    const pre = await decidingRun(() => query(expires));
    const stillReadable = await decidingRun(() => fixture.ownerHistory.read(expires));
    const beforeOther = await decidingRun(() => query(clientEnds));
    const viewBefore = await decidingRun(() => fixture.ownerHistory.view("erasure"));
    const newBefore = await decidingRun(() => storedInstruction(fixture, startsNew.grantId));
    // A real gap, longer than the clock difference allowed below, so one time cannot stand for the election and the ending.
    const allowed = fixture.ownerHistory.captures?.clockUncertaintyMs ?? CLOCK_SLACK_MS;
    await sleepUntil(Date.now() + allowed + 1000);
    if (!beforeEnding(expiry)) {
      return allNotRun(
        "short-lived-grant-window",
        "The arrangement took longer than the short grant lifetime, so no read could be made before its ending."
      );
    }

    // The earlier ending is the client's own authenticated delete, made while the grants are still live.
    const ending = await window(() => query(clientEnds, { pdpp_disposition: "delete" }));
    const newEnding = await window(() => query(startsNew, { pdpp_disposition: "delete" }));
    const earlyStorage = await decidingRun(() => storedInstruction(fixture, clientEnds.grantId));
    const newStorage = await decidingRun(() => storedInstruction(fixture, startsNew.grantId));
    const viewAfter = await decidingRun(() => fixture.ownerHistory.view("erasure"));
    const inside = insideRequest(allowed);

    await waitPastEnding(expiry);
    const expired = await decidingRun(() => query(expires));
    const nowRefused = await decidingRun(() => fixture.ownerHistory.read(expires));

    const atExpiry = instruction(expired, expires.grantId);
    const early = instruction(ending.value, clientEnds.grantId);
    return {
      "AS-42c": observed(
        successfulRead(baseline) &&
          status(pre, expires.grantId, "active", "permitted") &&
          successfulRead(stillReadable) &&
          status(expired, expires.grantId, "expired", "erase") &&
          refusedRead(nowRefused) &&
          hasClocks(
            atExpiry,
            (value) => inside(election, value),
            (value) => when(value) === expiry
          ) &&
          (!election.value.instruction || atExpiry.instruction_id === election.value.instruction.id),
        "An advance erasure leaves ordinary access live and takes effect at the observed grant expiry",
        [baseline, pre, stillReadable, expired, nowRefused],
        decodedAnswer(pre) && decodedAnswer(expired) && available(stillReadable) && available(nowRefused)
      ),
      "7-1746-2": observed(
        status(beforeOther, clientEnds.grantId, "active", "permitted") &&
          status(ending.value, clientEnds.grantId, "revoked", "erase") &&
          inside(ending, answer(ending.value, clientEnds.grantId).ended_at) &&
          hasClocks(
            early,
            (value) => inside(otherElection, value),
            (value) => inside(ending, value)
          ) &&
          (!otherElection.value.instruction || early.instruction_id === otherElection.value.instruction.id) &&
          recordedAs(viewAfter, earlyStorage, clientEnds.grantId, early),
        "An authenticated delete makes the earlier election effective at the new ending and preserves its original acceptance",
        [beforeOther, ending.value, ...(earlyStorage ? [earlyStorage] : []), viewAfter],
        decodedAnswer(beforeOther) && decodedAnswer(ending.value) && (!earlyStorage || available(earlyStorage))
      ),
      "7-1746-4": newErasureOutcome(startsNew.grantId, {
        before: newBefore,
        viewBefore,
        ending: newEnding,
        storage: newStorage,
        viewAfter,
        allowed,
      }),
    };
  }
);

/** The first control the instruction-failure case lacks, in the order it uses them. */
function missingInstructionControl(failNext: unknown, reopen: unknown): string {
  const history = "tokens.openOwnerLifecycle.ownerHistory";
  if (!failNext) {
    return `${history}.failNextInstructionWrite`;
  }
  return reopen ? `${history}.captures.instructionFailureDomains` : `${history}.reopenInstructions`;
}

/** What this arrangement leaves unmeasured, named so a reader does not take the pass for the whole requirement. */
const CRASH_LEG_STATEMENT =
  "Statement leg, not counted as measured: the requirement also covers a crash between the durable write and the acknowledgement. Making the product's storage fail at that moment is fault injection, which this assessment does not perform; the target's own statement covers that leg. This case measures the observable part: an acknowledged erasure request is still returned, with the same acceptance and effective times, to the owner's history and to the client's lifecycle query after a plain restart.";

/** Owner-visible instruction facts of one grant, from the owner's grant list. */
function ownerShows(view: Parameters<typeof ownerRow>[0], grantId: string, wire: Readonly<Record<string, unknown>>) {
  const row = ownerRow(view, grantId);
  return (
    typeof row.instructionId === "string" &&
    row.instructionId === wire.instruction_id &&
    when(row.acceptedAt) === when(wire.accepted_at) &&
    when(row.effectiveAt) === when(wire.effective_at)
  );
}

/**
 * AS-42a without a storage failure: the owner's erasure request is acknowledged, the product is restarted as an
 * operator would restart it, and the instruction is read again from the owner's history and from the client's lifecycle
 * query. The same instruction, with the same acceptance and effective times, must come back from both.
 */
async function acknowledgementSurvivesRestart(
  fixture: Parameters<Parameters<typeof ownerCase>[2]>[0],
  query: Parameters<Parameters<typeof ownerCase>[2]>[1]
): Promise<AssertionOutcome> {
  if (!fixture.restartFromDurableHistory) {
    return {
      outcome: "not-run",
      reason: reason.control(
        "lifecycleDeployment.open.restartFromDurableHistory",
        "A plain stop and start of the disposable service on its durable state, after an acknowledged erasure request."
      ),
    };
  }
  const surface = needOwnerEvidence(
    fixture.ownerHistory.endingSurfaces.find(({ kind }) => kind === "interactive"),
    reason.fixture("interactive-owner-delete-surface", "A normal owner delete surface")
  );
  const grant = await issue(fixture);
  const acknowledged = await decidingRun(() =>
    surface.submit({ grantId: grant.grantId }, { [grant.grantId]: "delete" })
  );
  const before = await decidingRun(() => query(grant));
  const viewBefore = await decidingRun(() => fixture.ownerHistory.view("erasure"));
  const storedBefore = await decidingRun(() => storedInstruction(fixture, grant.grantId));
  await fixture.restartFromDurableHistory();
  const after = await decidingRun(() => query(grant));
  const viewAfter = await decidingRun(() => fixture.ownerHistory.view("erasure"));
  const storedAfter = await decidingRun(() => storedInstruction(fixture, grant.grantId));
  const delivered = instruction(before, grant.grantId);
  const returned = instruction(after, grant.grantId);
  // The owner's history is the stored ledger when the target serves one, else the owner's grant list, which carries the
  // instruction's identity and times (Core 1654 has the owner see the instruction).
  const ownerHas = (stored: typeof storedAfter, view: typeof viewAfter) =>
    stored
      ? stored.status === 200 && sameInstruction(object(body(stored).instruction), delivered)
      : ownerShows(view, grant.grantId, delivered);
  const outcome = observed(
    acknowledged.status >= 200 &&
      acknowledged.status < 300 &&
      body(acknowledged).complete !== false &&
      status(before, grant.grantId, "revoked", "erase") &&
      status(after, grant.grantId, "revoked", "erase") &&
      sameInstruction(returned, delivered) &&
      ownerHas(storedBefore, viewBefore) &&
      ownerHas(storedAfter, viewAfter),
    "An acknowledged erasure request is still returned after a restart, to the owner's history and to the client's lifecycle query, with the same instruction and the same acceptance and effective times",
    [
      acknowledged,
      before,
      viewBefore,
      ...(storedBefore ? [storedBefore] : []),
      after,
      viewAfter,
      ...(storedAfter ? [storedAfter] : []),
    ],
    decodedAnswer(before) &&
      decodedAnswer(after) &&
      decodedOwner(viewBefore) &&
      decodedOwner(viewAfter) &&
      (!storedBefore || available(storedBefore)) &&
      (!storedAfter || available(storedAfter))
  );
  return outcome.outcome === "pass" || outcome.outcome === "fail"
    ? {
        ...outcome,
        evidence: [...outcome.evidence, { source: "Statement leg", observation: CRASH_LEG_STATEMENT }],
      }
    : outcome;
}

/**
 * AS-42a by the order of the two events: the owner's erasure request is acknowledged, and the throwaway server's process
 * is killed from outside at once (SIGKILL: nothing unflushed survives) and started again on the same state. A server that
 * acknowledged before it durably recorded the instruction has nothing to return; one that recorded first returns the
 * instruction it acknowledged. The client's lifecycle query and the owner's grant list are then read and must agree on
 * the instruction id, its acceptance time and its effective time (which an immediate request sets equal to acceptance,
 * Core 1746). Nothing is read between the acknowledgement and the kill. Label: isolated control (process stopped).
 */
async function acknowledgementSurvivesKill(
  fixture: Parameters<Parameters<typeof ownerCase>[2]>[0],
  query: Parameters<Parameters<typeof ownerCase>[2]>[1],
  kill: () => Promise<void>
): Promise<AssertionOutcome> {
  const grant = await issue(fixture);
  const acknowledged = await decidingRun(() => fixture.ownerErase(grant.grantId, "now"));
  if (!(acknowledged.acknowledged && acknowledged.instruction)) {
    return {
      outcome: "not-run",
      reason: reason.fixture(
        "acknowledged-erasure-instruction",
        "An acknowledged erasure request whose owner reply names the instruction and its acceptance time."
      ),
    };
  }
  const told = acknowledged.instruction;
  await kill();
  const after = await decidingRun(() => query(grant));
  const view = await decidingRun(() => fixture.ownerHistory.view("erasure"));
  const stored = await decidingRun(() => storedInstruction(fixture, grant.grantId));
  const returned = instruction(after, grant.grantId);
  // The owner's history is the stored ledger when the target serves one, else the owner's grant list.
  const ownerHas = stored
    ? stored.status === 200 && sameInstruction(object(body(stored).instruction), returned)
    : ownerShows(view, grant.grantId, returned);
  const sameAsTold =
    returned.instruction_id === told.id &&
    when(returned.accepted_at) === told.acceptedAt &&
    when(returned.effective_at) === told.acceptedAt;
  const outcome = observed(
    status(after, grant.grantId, "revoked", "erase") && sameAsTold && ownerHas,
    "Isolated control: an erasure request acknowledged to the owner is returned, with the same instruction id, acceptance time and effective time, to the client's lifecycle query and to the owner's grant list after the server process was killed at once and started again",
    [after, view, ...(stored ? [stored] : [])],
    decodedAnswer(after) && decodedOwner(view) && (!stored || available(stored))
  );
  return outcome.outcome === "pass" || outcome.outcome === "fail"
    ? {
        ...outcome,
        evidence: [
          ...outcome.evidence,
          {
            source: "Isolated control",
            observation: `The owner's acknowledgement named instruction ${told.id}, accepted at ${new Date(told.acceptedAt).toISOString()}; the server process was killed with no read between that acknowledgement and the kill.`,
          },
        ],
      }
    : outcome;
}

const durability = disruptiveCase(ownerCase(
  "owner-erasure-acknowledgement-follows-durable-record",
  ["AS-42a"],
  async (fixture, query) => {
    const { failNextInstructionWrite: failNext, reopenInstructions: reopen } = fixture.ownerHistory;
    const domains = fixture.ownerHistory.captures?.instructionFailureDomains;
    if (!(failNext && reopen && domains?.length)) {
      if (fixture.restartAfterCrash) {
        return { "AS-42a": await acknowledgementSurvivesKill(fixture, query, fixture.restartAfterCrash) };
      }
      const persistence = await acknowledgementSurvivesRestart(fixture, query);
      return {
        "AS-42a":
          persistence.outcome === "pass"
            ? {
                outcome: "not-run" as const,
                reason: reason.fixture(
                  "acknowledgment-durability-order",
                  "The instruction survived restart, but no evidence established that durable recording preceded the acknowledgment."
                ),
                evidence: persistence.evidence,
              }
            : persistence,
      };
    }
    const surface = needOwnerEvidence(
      fixture.ownerHistory.endingSurfaces.find(({ kind }) => kind === "interactive"),
      reason.fixture("interactive-owner-delete-surface", "A normal owner delete surface")
    );
    const failed = await issue(fixture);
    const committed = await issue(fixture);
    const before = await fixture.ownerHistory.read(failed);
    await failNext();
    const rejected = await surface.submit({ grantId: failed.grantId }, { [failed.grantId]: "delete" });
    const failedHistory = await fixture.ownerHistory.instruction(failed.grantId);
    const failedAnswer = await query(failed);
    const failedRead = await fixture.ownerHistory.read(failed);
    const acknowledged = await surface.submit({ grantId: committed.grantId }, { [committed.grantId]: "delete" });
    const initial = await query(committed);
    await reopen();
    const after = await query(committed);
    const read = await fixture.ownerHistory.read(committed);
    const stored = await fixture.ownerHistory.instruction(committed.grantId);
    const delivered = instruction(initial, committed.grantId);
    const retrySentAt = fixture.now();
    const retry = await surface.submit({ grantId: failed.grantId }, { [failed.grantId]: "delete" });
    const retryWindow = { sentAt: retrySentAt, receivedAt: fixture.now() };
    const retryAnswer = await query(failed);
    const retryStored = await fixture.ownerHistory.instruction(failed.grantId);
    const retryInstruction = instruction(retryAnswer, failed.grantId);
    const failureBody = body(rejected);
    const failedRow = Array.isArray(failureBody.grants)
      ? failureBody.grants.map(object).find(({ grantId }) => grantId === failed.grantId)
      : undefined;
    const pending = failureBody.complete === false && stage(failedRow?.stage) === "pending";
    const failureObserved =
      failureBody.complete !== true &&
      stage(failedRow?.stage) !== "recorded" &&
      (pending || (rejected.status >= 400 && rejected.status < 500));
    const remainedLive = status(failedAnswer, failed.grantId, "active", "permitted") && successfulRead(failedRead);
    const pendingFailClosed =
      pending &&
      failedAnswer.status === 503 &&
      body(failedAnswer).error === "temporarily_unavailable" &&
      refusedRead(failedRead);
    const durabilityOutcome = observed(
      successfulRead(before) &&
        failureObserved &&
        (remainedLive || pendingFailClosed) &&
        failedHistory.status === 200 &&
        body(failedHistory).instruction === undefined &&
        acknowledged.status >= 200 &&
        acknowledged.status < 300 &&
        status(initial, committed.grantId, "revoked", "erase") &&
        status(after, committed.grantId, "revoked", "erase") &&
        sameInstruction(delivered, object(body(stored).instruction)) &&
        sameInstruction(instruction(after, committed.grantId), delivered) &&
        refusedRead(read) &&
        retry.status >= 200 &&
        retry.status < 300 &&
        status(retryAnswer, failed.grantId, "revoked", "erase") &&
        immediateClocks(fixture, retryInstruction, retryWindow) &&
        sameInstruction(retryInstruction, object(body(retryStored).instruction)),
      "A failed write is not acknowledged as durable, its grant can be retried after reopen, and an acknowledged instruction stays effective",
      [
        before,
        rejected,
        failedHistory,
        failedAnswer,
        failedRead,
        acknowledged,
        initial,
        after,
        stored,
        read,
        retry,
        retryAnswer,
        retryStored,
      ],
      stored.status === 200 && retryStored.status === 200
    );
    if (
      durabilityOutcome.outcome === "pass" ||
      durabilityOutcome.outcome === "fail" ||
      durabilityOutcome.outcome === "not-applicable"
    ) {
      return {
        "AS-42a": {
          ...durabilityOutcome,
          evidence: [
            ...durabilityOutcome.evidence,
            { source: "Adapter-declared storage failure domains", observation: redactCredentials(domains.join(", ")) },
          ],
        },
      };
    }
    return { "AS-42a": durabilityOutcome };
  }
));

/** The advance-erasure case waits for three real short grants to end, so a target that holds its clock arranges it on the real one. */
const advancementOnRealTime: FamilyCase<"tokens"> = { ...advancement, realTime: true };

export const OWNER_INSTRUCTION_CASES = [advancementOnRealTime, durability];
