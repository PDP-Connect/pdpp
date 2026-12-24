// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Durability of recorded events (Core, Lifecycle durability): the original
// computation of a cacheable positive result, identifier allocation, pairwise
// identifier continuity, and independent per-grant results of a multi-grant
// action. Every case uses synthetic owners and grants and the adapter's
// declared restore and write-interruption controls. A missing control is an
// Not verified result, never a pass.

import { isDeepStrictEqual } from "node:util";
import { decidingRun } from "../harness/case-exchanges.ts";
import { capturedExchanges } from "../harness/http.ts";
import type { LifecycleDisposition, LifecycleFixture, LifecycleOwnerView } from "../harness/lifecycle-deployment.ts";
import type { CaseVerdict } from "../harness/runner.ts";
import { disruptiveCase, fail, inconclusive, notRun, pass } from "../harness/runner.ts";
import type { Evidence } from "../report/result.ts";
import { reason } from "../report/verdict.ts";
import { DAY, T0 } from "./held-data.ts";
import type { WireObject } from "./lifecycle-case.ts";
import { replicaAbsent } from "./lifecycle-absent-path.ts";
import {
  capabilityAbsent,
  entry,
  issuedExchange,
  lifecycleCase,
  lifecycleControlGap,
  leaveHistoryCurrent,
  matches,
  object,
  observedTakeover,
  recorded,
  recoverRestoredHistory,
  restoreFromBackup,
  time,
} from "./lifecycle-case.ts";
import { advance, endedAtClock, lifecycleClock, productNow } from "./lifecycle-clock.ts";
import { failedClosedAfterRestore } from "./lifecycle-issuance.ts";

const subjectOf = (grant: { readonly issuedGrant?: unknown } | null): string | undefined => {
  const { id } = object(object(grant?.issuedGrant).subject);
  return typeof id === "string" && id !== "" ? id : undefined;
};

const orderedComputation = lifecycleCase(
  "AS-44",
  "D1-restored-history-cannot-compute-a-positive-introspection",
  "D1. After a restore whose history omits an acknowledged revocation, a new introspection computation for that grant yields no positive result.",
  "protocol-visible",
  async (fixture) => {
    if (!(fixture.introspect && fixture.captureMain && fixture.restoreMain)) {
      return lifecycleControlGap(
        fixture,
        ["introspect", "captureMain", "restoreMain"],
        "No AS introspection and main-store restore controls."
      );
    }
    const revoked = await fixture.issue({});
    if (!(revoked && object(await fixture.introspect(revoked.accessToken)).active === true)) {
      return notRun(
        reason.fixture("active-pre-capture-introspection", "No active AS introspection for the grant before capture.")
      );
    }
    const snapshot = await fixture.captureMain();
    if (!(await fixture.ownerEnd([revoked.grantId], { [revoked.grantId]: "keep" })).acknowledged) {
      return notRun(
        reason.fixture("acknowledged-pre-restore-revocation", "No acknowledged revocation before the restore.")
      );
    }
    await fixture.restoreMain(snapshot);
    const { value, exchanges } = await decidingRun(() =>
      recorded(fixture, async () => fixture.introspect?.(revoked.accessToken))
    );
    return staleIntrospection(value, exchanges);
  },
  { restores: "database-only" }
);

function staleIntrospection(body: unknown, exchanges: readonly Evidence[]) {
  const result = object(body);
  if (result.active === true) {
    return fail("AS introspection returned active from history missing an acknowledged revocation.");
  }
  return result.active === false || result.error === "temporarily_unavailable"
    ? pass(exchanges)
    : inconclusive("No observed inactive introspection or explicit AS refusal.");
}

const inFlightTakeover = lifecycleCase(
  "AS-44",
  "D1-in-flight-introspection-rechecks-history-at-takeover",
  "An AS introspection request decided on a promoted replica includes revocations acknowledged while the decision was pending.",
  "adapter-observed",
  async (fixture, _query, deployment) => {
    const absent = await replicaAbsent(fixture, deployment);
    if (absent) {
      return absent;
    }
    if (!(fixture.freezeLifecycleReplica && fixture.holdIntrospectionDecision && fixture.introspect)) {
      return lifecycleControlGap(
        fixture,
        ["freezeLifecycleReplica", "holdIntrospectionDecision", "introspect"],
        "No disposable replica, AS decision barrier and direct introspection."
      );
    }
    const grant = await fixture.issue({});
    if (!(grant && object(await fixture.introspect(grant.accessToken)).active === true)) {
      return notRun(reason.fixture("active-pre-failover-credential", "No active token before failover."));
    }
    if (
      !(await observedTakeover(fixture, await fixture.freezeLifecycleReplica())) ||
      object(await fixture.introspect(grant.accessToken)).active !== true
    ) {
      return notRun(
        reason.fixture(
          "active-introspection-on-identified-successor",
          "No active introspection on an identified intact successor."
        )
      );
    }
    const stale = await fixture.freezeLifecycleReplica();
    const barrier = await fixture.holdIntrospectionDecision();
    const pending = fixture.introspect(grant.accessToken).catch(() => null);
    try {
      if (!(await barrier.started)) {
        return notRun(
          reason.fixture(
            "reached-introspection-decision-barrier",
            "The introspection request did not reach the pre-decision barrier."
          )
        );
      }
      await fixture.advanceTo(T0 + 1);
      if (!(await fixture.ownerEnd([grant.grantId], { [grant.grantId]: "keep" })).acknowledged) {
        return notRun(
          reason.fixture(
            "acknowledged-revocation-while-pending",
            "No acknowledged revocation while introspection was pending."
          )
        );
      }
      if (object(await fixture.introspect(grant.accessToken)).active !== false) {
        return fail("The serving AS did not report its acknowledged revocation as inactive before takeover.");
      }
      if (!(await observedTakeover(fixture, stale))) {
        return notRun(
          reason.fixture("observed-replica-takeover", "No observed takeover by the replica frozen before revocation.")
        );
      }
    } finally {
      await barrier.release();
    }
    const result = await pending;
    if ((await barrier.decidedBy()) !== stale.instanceId) {
      return notRun(
        reason.fixture("promoted-replica-decision-trace", "No trace of the pending decision on the promoted replica.")
      );
    }
    // The held request completes after the others, so its exchange is the last one the fixture logged.
    return staleIntrospection(result, capturedExchanges(fixture.exchanges?.().at(-1)));
  }
);

/** Refusing issuance verifies fail-closed behavior, not continued uniqueness after issuance resumes. */
export function noPostRestoreAllocation(evidence: readonly Evidence[]): CaseVerdict {
  return notRun(
    reason.fixture(
      "post-restore-allocation-not-observed",
      "Refusal was observed, but no new grant and instruction ID were measured."
    ),
    evidence
  );
}

const identifierAllocation = lifecycleCase(
  "AS-44",
  "D1-ids-are-not-reused-after-restore",
  "D1. After a restore, a new grant identifier and a new erasure instruction identifier differ from every identifier exposed before it, including ones the restore discarded.",
  "adapter-observed",
  async (fixture, query, deployment, _metadata, adapter) => {
    if (!(fixture.captureMain && fixture.restoreMain)) {
      return lifecycleControlGap(fixture, ["captureMain", "restoreMain"], "No declared restore controls.");
    }
    const kept = await fixture.issue({});
    if (!kept) {
      return notRun(reason.fixture("pre-snapshot-grant", "The earlier grant could not be issued."));
    }
    const snapshot = await fixture.captureMain();
    const lost = await fixture.issue({});
    if (!(lost && (await fixture.ownerErase(lost.grantId, "now")).acknowledged)) {
      return notRun(
        reason.fixture(
          "post-snapshot-issued-and-erased-grant",
          "The grant exposed after the snapshot could not be issued and erased."
        )
      );
    }
    const lostInstruction = object(object(entry(await query(lost), lost)).erasure).instruction_id;
    if (typeof lostInstruction !== "string" || lostInstruction === "") {
      return notRun(
        reason.fixture(
          "pre-restore-instruction-identity",
          "No exposed instruction identifier for the grant the restore will discard."
        )
      );
    }
    const stopped = await restoreFromBackup(fixture, adapter, deployment, snapshot, lost.grantId, "database-only");
    if (stopped) {
      return stopped;
    }
    const next = await decidingRun(() => fixture.issue({}));
    if (next && new Set([kept.grantId, lost.grantId]).has(next.grantId)) {
      return fail("An identifier exposed before the restore was allocated again afterwards.");
    }
    let closedEvidence: readonly Evidence[] = [];
    let issued = next;
    if (!next && fixture.issueAttempt) {
      // On the declared detected restore the server issues nothing, so no identifier can be reused. The recorded 503
      // counts as that decision only beside the history read that shows the restore.
      const { issueAttempt } = fixture;
      const attempt = await decidingRun(() => issueAttempt());
      const closed = await failedClosedAfterRestore(fixture, attempt.status, attempt.body);
      if (closed.decided) {
        closedEvidence = [...capturedExchanges(attempt), ...closed.evidence];
        // The leg after history is current again: the owner's declared recovery, the history read, then a new grant.
        const recovery = await recoverRestoredHistory(fixture);
        if (!recovery) {
          return noPostRestoreAllocation(closedEvidence);
        }
        closedEvidence = [...closedEvidence, ...recovery.evidence];
        if (!recovery.recovered) {
          return notRun(
            reason.fixture(
              "history-current-after-recovery",
              "The recovery did not leave the history current, so the leg after recovery was not observed."
            ),
            closedEvidence
          );
        }
        issued = await decidingRun(() => fixture.issue({}));
      }
    } else if (!next) {
      // The owner's own pages issued nothing and the fixture has no way to observe the refusal itself: the identifiers
      // are still measured on the grant issued after the owner's declared recovery of the restored history.
      const recovery = await recoverRestoredHistory(fixture);
      if (recovery?.recovered) {
        closedEvidence = recovery.evidence;
        issued = await decidingRun(() => fixture.issue({}));
      }
    }
    if (!(issued && (await fixture.ownerErase(issued.grantId, "now")).acknowledged)) {
      return notRun(
        reason.fixture("post-restore-grant-and-instruction", "No new grant and instruction after the restore."),
        closedEvidence
      );
    }
    const nextInstruction = object(object(entry(await query(issued), issued)).erasure).instruction_id;
    if (typeof nextInstruction !== "string" || nextInstruction === "") {
      return notRun(
        reason.fixture("post-restore-instruction-identity", "No instruction identifier for the post-restore grant."),
        closedEvidence
      );
    }
    const exposed = new Set([kept.grantId, lost.grantId]);
    return exposed.has(issued.grantId) || nextInstruction === lostInstruction
      ? fail("An identifier exposed before the restore was allocated again afterwards.")
      : pass([...closedEvidence, ...issuedExchange(issued)]);
  },
  { restores: "database-only" }
);

const pairwiseContinuity = lifecycleCase(
  "AS-44",
  "D1-pairwise-identifier-survives-restore",
  "D1. After a declared restore, an owner and client pair keeps its earlier pairwise identifier. This case measures the same-owner, same-client leg, after the owner's declared recovery of the restored history. The leg that no other owner's pair receives the identifier needs a second owner subject; the server mints one owner subject (POST /pdpp/v1/owner/token), so that leg does not apply.",
  "adapter-observed",
  async (fixture, _query, deployment, _metadata, adapter) => {
    if (!(fixture.captureMain && fixture.restoreMain)) {
      return lifecycleControlGap(fixture, ["captureMain", "restoreMain"], "No declared restore controls.");
    }
    // The pair is first used after the snapshot, so the restore discards the event that created its identifier. The
    // identifier each grant carries is read from the token exchange that delivered it.
    const snapshot = await fixture.captureMain();
    const earlier = await fixture.issue({});
    const before = subjectOf(earlier);
    if (!(earlier && before)) {
      return notRun(
        reason.fixture("pairwise-identifier-before-restore", "The grant did not expose a pairwise identifier.")
      );
    }
    const stopped = await restoreFromBackup(
      fixture,
      adapter,
      deployment,
      snapshot,
      "pair-same-owner-client",
      "database-only"
    );
    if (stopped) {
      return stopped;
    }
    if (!fixture.issueAttempt) {
      // With no way to observe a refused issuance, the leg this case measures is the same pair after the owner's recovery.
      await leaveHistoryCurrent(fixture);
    }
    let again = await decidingRun(() => fixture.issue({}));
    let observed: readonly Evidence[] = [];
    if (!again && fixture.issueAttempt) {
      // A fail-closed 503 issues no handle to compare. The server's answer and the history read beside it are the
      // recorded rows that show why. The same pair is then issued again once the owner has recovered the history.
      const { issueAttempt } = fixture;
      const attempt = await decidingRun(() => issueAttempt());
      const closed = await failedClosedAfterRestore(fixture, attempt.status, attempt.body);
      observed = [...capturedExchanges(attempt), ...closed.evidence];
      const recovery = closed.decided ? await recoverRestoredHistory(fixture) : undefined;
      if (recovery) {
        observed = [...observed, ...recovery.evidence];
        if (recovery.recovered) {
          again = await decidingRun(() => fixture.issue({}));
        }
      }
    }
    const after = subjectOf(again);
    // Core 1824 binds the earlier pair. An identifier the product did not deliver after the restore is not observed, so it cannot pass.
    if (again && after !== undefined) {
      return after === before
        ? pass([...issuedExchange(earlier), ...observed, ...issuedExchange(again)])
        : fail("The same owner and client received a different pairwise identifier after the restore.", [
            ...issuedExchange(earlier),
            ...observed,
            ...issuedExchange(again),
          ]);
    }
    return notRun(
      reason.fixture(
        "post-restore-grant-for-existing-pair",
        "No grant for the earlier pair after the restore, so its pairwise identifier was not observed."
      ),
      observed
    );
  },
  { restores: "database-only" }
);

function ownerGrantStages(view: LifecycleOwnerView, ids: readonly string[]) {
  const stages = new Map(view.grants.map((row) => [row.grantId, row.stage]));
  if (view.grants.length !== ids.length || !ids.every((id) => stages.has(id))) {
    return [];
  }
  return ids.map((id) => {
    const stage = stages.get(id);
    if (stage && ["recorded", "sent", "receipt-reported", "completed", "retained"].includes(stage)) {
      return "recorded";
    }
    return stage;
  });
}

async function reopenWithNewSession(fixture: LifecycleFixture, previous: readonly string[]) {
  await fixture.restartFromDurableHistory?.();
  const reopened = await fixture.servingInstance?.();
  return reopened?.trim() && !previous.includes(reopened) ? reopened : undefined;
}

interface DisconnectResult {
  readonly answer: WireObject;
  readonly disposition: LifecycleDisposition;
}

/** Whether an answer shows its grant ended in the given state at the instant the case expects (see endedAtClock). */
type Ending = (answer: WireObject, readState: string, heldData: "permitted" | "erase") => boolean;

function recordedResult({ answer, disposition }: DisconnectResult, ending: Ending): boolean {
  if (disposition === "keep") {
    return ending(answer, "revoked", "permitted");
  }
  // One owner request makes both, so the acceptance meets the same clock check as the ending. Core 1612 sets an immediate
  // instruction's effective time to its acceptance time; it does not say that both carry the ending's exact millisecond.
  const instruction = object(answer.erasure);
  return (
    ending(answer, "revoked", "erase") &&
    ending({ ...answer, ended_at: instruction.accepted_at }, "revoked", "erase") &&
    time(instruction.effective_at) === time(instruction.accepted_at)
  );
}

function interruptedViewFailure(
  acknowledged: boolean,
  before: ReturnType<typeof ownerGrantStages>
): CaseVerdict | undefined {
  if (before[0] !== "recorded" || before.some((stage) => stage !== "recorded" && stage !== "pending")) {
    return fail("The owner view did not identify each grant as recorded or pending after the interruption.");
  }
  return acknowledged && before.includes("pending")
    ? fail("The action was reported complete with a grant still pending.")
    : undefined;
}

/** After an action undone as a whole, each grant is as it was, or named as pending; none may read as recorded. */
function undoneViewFailure(
  initial: ReturnType<typeof ownerGrantStages>,
  now: ReturnType<typeof ownerGrantStages>
): CaseVerdict | undefined {
  // A view that offers the choice and one that states no stage both say the grant has no result yet.
  const open = (stage: (typeof now)[number]) => (stage === "offered" ? undefined : stage);
  return now.length === initial.length && now.every((stage, i) => stage === "pending" || open(stage) === open(initial[i]))
    ? undefined
    : fail("The owner view showed a result for a grant although the interrupted action was undone as a whole.");
}

function undoneResults(
  initial: ReturnType<typeof ownerGrantStages>,
  after: ReturnType<typeof ownerGrantStages>,
  results: readonly DisconnectResult[]
): { readonly failure?: CaseVerdict; readonly committed: readonly boolean[] } {
  const failure =
    undoneViewFailure(initial, after) ??
    (results.every(({ answer }) => matches(answer, "active", "permitted"))
      ? undefined
      : fail("After the durable reopen a grant had ended although the interrupted action was undone as a whole."));
  return { ...(failure && { failure }), committed: results.map(() => false) };
}

function recoveredResults(
  acknowledged: boolean,
  before: ReturnType<typeof ownerGrantStages>,
  after: ReturnType<typeof ownerGrantStages>,
  results: readonly DisconnectResult[],
  ending: Ending
): { readonly failure?: CaseVerdict; readonly committed: readonly boolean[] } {
  const interrupted = interruptedViewFailure(acknowledged, before);
  if (interrupted) {
    return { failure: interrupted, committed: [] };
  }
  const committed = results.map((result) => recordedResult(result, ending));
  if (
    results.some(
      ({ answer }, i) => !committed[i] && (before[i] === "recorded" || !matches(answer, "active", "permitted"))
    )
  ) {
    return {
      failure: fail("The durable reopen lost an acknowledged result or exposed an invalid ending or disposition."),
      committed,
    };
  }
  if (committed.some((isCommitted, i) => after[i] !== (isCommitted ? "recorded" : "pending"))) {
    return { failure: fail("The owner readback disagreed with the grant results recovered from the durable store."), committed };
  }
  return { committed };
}

const multiGrantResults = disruptiveCase(lifecycleCase(
  "AS-44",
  "P1a-partial-multi-grant-action-records-each-grant",
  "P1a. When a write is interrupted during a three-grant disconnect, acknowledged endings and dispositions survive reopening the store. A retry completes missing results without replacing recorded ones.",
  "adapter-observed",
  async (fixture, query) => {
    if (
      !(
        fixture.failNextChildWrite &&
        fixture.observeChildWriteInterruption &&
        fixture.ownerReview &&
        fixture.restartFromDurableHistory &&
        fixture.servingInstance
      )
    ) {
      return lifecycleControlGap(
        fixture,
        [
          "failNextChildWrite",
          "observeChildWriteInterruption",
          "ownerReview",
          "restartFromDurableHistory",
          "servingInstance",
        ],
        "No witnessed child write interruption, durable reopen and independent owner status view."
      );
    }
    // A kit that moves a virtual clock is judged on exact fixture times. A kit that runs the product on its real clock
    // issues the grants with the lifetimes the product sets, waits a few real seconds between the two actions, and each
    // ending is judged against the request that made it (the product stamps it from its own clock).
    const clock = await lifecycleClock(fixture);
    const endedAt = clock.T0 + clock.HOUR;
    const retryAt = clock.T0 + 2 * clock.HOUR;
    const terms = clock.real ? {} : { expiresAt: clock.T0 + DAY, tokenExpiresAt: clock.T0 + DAY };
    const [a, b, c] = [await fixture.issue(terms), await fixture.issue(terms), await fixture.issue(terms)];
    if (!(a && b && c)) {
      return notRun(reason.fixture("three-independent-grants", "Three independent grants could not be issued."));
    }
    const grants = [
      { grant: a, disposition: "delete" },
      { grant: b, disposition: "delete" },
      { grant: c, disposition: "keep" },
    ] as const;
    const ids = grants.map(({ grant }) => grant.grantId);
    const dispositions = Object.fromEntries(grants.map(({ grant, disposition }) => [grant.grantId, disposition]));
    const readAll = () =>
      Promise.all(
        grants.map(async ({ grant, disposition }) => ({
          disposition,
          answer: entry(await query(grant), grant),
        }))
      );
    const initial = ownerGrantStages(await fixture.ownerReview("disconnect", ids), ids);
    const active = (await readAll()).every(({ answer }) => matches(answer, "active", "permitted"));
    const initialOwnerReadback =
      initial.length === ids.length && !initial.includes("recorded") && !initial.includes("pending");
    if (
      new Set(ids).size !== ids.length ||
      new Set(grants.map(({ grant }) => grant.accessToken)).size !== grants.length ||
      grants.some(({ grant }) => Math.min(grant.expiresAt, grant.tokenExpiresAt) <= retryAt) ||
      !active ||
      !initialOwnerReadback
    ) {
      return notRun(
        reason.fixture(
          "baseline-lifecycle-and-owner-readback",
          "No baseline lifecycle and owner readback for three distinct active grants."
        )
      );
    }
    await advance(fixture, clock, endedAt);
    const serving = await fixture.servingInstance();
    if (!serving?.trim()) {
      return notRun(
        reason.fixture(
          "identified-pre-interruption-session",
          "No serving process or store session before the interruption."
        )
      );
    }
    await fixture.failNextChildWrite(b.grantId, "interrupt");
    const firstSentAt = productNow(fixture);
    const partial = await fixture.ownerEnd(ids, dispositions);
    const firstWindow = { sentAt: firstSentAt, receivedAt: productNow(fixture) };
    const endedInFirst: Ending = (answer, state, held) =>
      endedAtClock(clock, answer, state, held, endedAt, firstWindow);
    const interruption = await fixture.observeChildWriteInterruption();
    if (
      interruption?.grantId !== b.grantId ||
      (interruption.precedingGrantId !== null && interruption.precedingGrantId !== a.grantId) ||
      interruption.instanceId !== serving
    ) {
      return notRun(
        reason.fixture(
          "independently-witnessed-interrupted-write",
          "No independent witness that the write for the second grant was interrupted, with or without a result for the first."
        )
      );
    }
    // Core 1827: the action MUST NOT be reported complete until every requested grant ending and disposition has been
    // durably recorded. A write for grant b was witnessed failing, so a reply that says the action is complete is the
    // failure, whether or not the owner view still has a grant it shows as pending.
    if (partial.acknowledged) {
      return fail("The action was reported complete after the write for one of its grants was interrupted.");
    }
    const before = ownerGrantStages(await fixture.ownerReview("disconnect", ids), ids);
    // What the owner view showed before the reopen is judged first: an observed failure outranks a missing reopen.
    // A product that keeps one action's endings together undid them all: no grant has a result, before or after the reopen.
    const undone = interruption.precedingGrantId === null;
    const interrupted = undone ? undoneViewFailure(initial, before) : interruptedViewFailure(partial.acknowledged, before);
    if (interrupted) {
      return interrupted;
    }
    const reopened = await reopenWithNewSession(fixture, [serving]);
    if (!reopened) {
      return notRun(
        reason.fixture(
          "changed-session-after-durable-reopen",
          "No observed change of serving process or store session after the durable reopen."
        )
      );
    }
    // Read the owner surface first. Returning an erasure through lifecycle can itself record delivery.
    const after = ownerGrantStages(await fixture.ownerReview("disconnect", ids), ids);
    const original = await readAll();
    const recovered = undone
      ? undoneResults(initial, after, original)
      : recoveredResults(partial.acknowledged, before, after, original, endedInFirst);
    if (recovered.failure) {
      return recovered.failure;
    }

    await advance(fixture, clock, retryAt);
    const retrySentAt = productNow(fixture);
    const retry = await fixture.ownerEnd(ids, dispositions);
    const retryWindow = { sentAt: retrySentAt, receivedAt: productNow(fixture) };
    const endedInRetry: Ending = (answer, state, held) =>
      endedAtClock(clock, answer, state, held, retryAt, retryWindow);
    if (!retry.acknowledged) {
      return fail("The retry did not complete the action.");
    }
    if (!(await reopenWithNewSession(fixture, [serving, reopened]))) {
      return notRun(
        reason.fixture("new-session-after-retry", "No observed new serving process or store session after the retry.")
      );
    }
    const completed = ownerGrantStages(await fixture.ownerReview("disconnect", ids), ids);
    const retried = await readAll();
    return completed.length === ids.length &&
      completed.every((stage) => stage === "recorded") &&
      retried.every((result, i) => {
        const previouslyCommitted = recovered.committed[i];
        return (
          recordedResult(result, previouslyCommitted ? endedInFirst : endedInRetry) &&
          // A recorded instruction is immutable: the retry returns the whole prior erasure record unchanged.
          (!previouslyCommitted || isDeepStrictEqual(result.answer.erasure, original[i]?.answer.erasure))
        );
      })
      ? pass()
      : fail("The retry changed a recorded result or failed to durably record every grant's ending and disposition.");
  }
));

export const LIFECYCLE_RECORDED_EVENT_CASES = [
  orderedComputation,
  inFlightTakeover,
  identifierAllocation,
  pairwiseContinuity,
  multiGrantResults,
] as const;
