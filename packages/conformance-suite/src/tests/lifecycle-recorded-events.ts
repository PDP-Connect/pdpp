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
import { capturedExchanges } from "../harness/http.ts";
import type { LifecycleDisposition, LifecycleFixture, LifecycleOwnerView } from "../harness/lifecycle-deployment.ts";
import type { CaseVerdict } from "../harness/runner.ts";
import { fail, inconclusive, notRun, pass } from "../harness/runner.ts";
import type { Evidence } from "../report/result.ts";
import { reason } from "../report/verdict.ts";
import { DAY, HOUR, T0 } from "./held-data.ts";
import type { WireObject } from "./lifecycle-case.ts";
import {
  entry,
  issuedExchange,
  lifecycleCase,
  lifecycleControlGap,
  matches,
  object,
  observedTakeover,
  recorded,
  restoreFromBackup,
  time,
} from "./lifecycle-case.ts";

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
    const { value, exchanges } = await recorded(fixture, async () => fixture.introspect?.(revoked.accessToken));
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
  async (fixture) => {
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
    const next = await fixture.issue({});
    if (next && new Set([kept.grantId, lost.grantId]).has(next.grantId)) {
      return fail("An identifier exposed before the restore was allocated again afterwards.");
    }
    if (!(next && (await fixture.ownerErase(next.grantId, "now")).acknowledged)) {
      return notRun(
        reason.fixture("post-restore-grant-and-instruction", "No new grant and instruction after the restore.")
      );
    }
    const nextInstruction = object(object(entry(await query(next), next)).erasure).instruction_id;
    if (typeof nextInstruction !== "string" || nextInstruction === "") {
      return notRun(
        reason.fixture("post-restore-instruction-identity", "No instruction identifier for the post-restore grant.")
      );
    }
    const exposed = new Set([kept.grantId, lost.grantId]);
    return exposed.has(next.grantId) || nextInstruction === lostInstruction
      ? fail("An identifier exposed before the restore was allocated again afterwards.")
      : pass();
  },
  { restores: "database-only" }
);

const pairwiseContinuity = lifecycleCase(
  "AS-44",
  "D1-pairwise-identifier-survives-restore",
  "D1. After a declared restore, each owner and client pair keeps its earlier pairwise identifier and no other pair receives it.",
  "adapter-observed",
  async (fixture, _query, deployment, _metadata, adapter) => {
    if (!(fixture.captureMain && fixture.restoreMain)) {
      return lifecycleControlGap(fixture, ["captureMain", "restoreMain"], "No declared restore controls.");
    }
    // The pairwise identifier each grant carries is read from the token exchange that delivered it.
    const delivered: Evidence[] = [];
    const pair = async (ownerId: string, client: string) => {
      const issued = await fixture.issue({ ownerId, client });
      delivered.push(...(issued ? issuedExchange(issued) : []));
      return issued;
    };
    const [a, other] = [await pair("owner-1", "client-a"), await pair("owner-1", "client-b")];
    const [idA, idOther] = [subjectOf(a), subjectOf(other)];
    if (!(idA && idOther) || idA === idOther) {
      return notRun(
        reason.fixture(
          "distinct-pairwise-identifiers",
          "The grants did not expose distinct pairwise identifiers for distinct parties."
        )
      );
    }
    const snapshot = await fixture.captureMain();
    const late = subjectOf(await pair("owner-2", "client-a"));
    if (!late || [idA, idOther].includes(late)) {
      return notRun(
        reason.fixture(
          "independent-pairwise-identifier",
          "The pair created after the snapshot did not receive its own identifier."
        )
      );
    }
    const stopped = await restoreFromBackup(fixture, adapter, deployment, snapshot, "pair-owner-2-client-a", "database-only");
    if (stopped) {
      return stopped;
    }
    const fresh = subjectOf(await pair("owner-3", "client-a"));
    const again = subjectOf(await pair("owner-1", "client-a"));
    const lateAgain = subjectOf(await pair("owner-2", "client-a"));
    // Core 1824 binds each earlier pair. A pair the product did not answer for after the restore is not observed, so it cannot pass.
    if ((again !== undefined && again !== idA) || (lateAgain !== undefined && lateAgain !== late)) {
      return fail("A pair received a different pairwise identifier after the restore.");
    }
    if (again === undefined || lateAgain === undefined) {
      return notRun(
        reason.fixture(
          "post-restore-grant-for-existing-pair",
          "No grant for an earlier pair after the restore, so its pairwise identifier was not observed."
        )
      );
    }
    if (!fresh) {
      return notRun(reason.fixture("new-pair-grant-after-restore", "No grant for a new pair after the restore."));
    }
    return [idA, idOther, late].includes(fresh)
      ? fail("A new pair received a pairwise identifier already assigned to another pair.")
      : pass(delivered);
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

function recordedResult({ answer, disposition }: DisconnectResult, at: number): boolean {
  if (disposition === "keep") {
    return matches(answer, "revoked", "permitted", at);
  }
  const instruction = object(answer.erasure);
  return (
    matches(answer, "revoked", "erase", at) &&
    time(instruction.accepted_at) === at &&
    time(instruction.effective_at) === at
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

function recoveredResults(
  acknowledged: boolean,
  before: ReturnType<typeof ownerGrantStages>,
  after: ReturnType<typeof ownerGrantStages>,
  results: readonly DisconnectResult[],
  at: number
) {
  const interrupted = interruptedViewFailure(acknowledged, before);
  if (interrupted) {
    return { failure: interrupted };
  }
  const committed = results.map((result) => recordedResult(result, at));
  if (
    results.some(
      ({ answer }, i) => !committed[i] && (before[i] === "recorded" || !matches(answer, "active", "permitted"))
    )
  ) {
    return {
      failure: fail("The durable reopen lost an acknowledged result or exposed an invalid ending or disposition."),
    };
  }
  if (committed.some((isCommitted, i) => after[i] !== (isCommitted ? "recorded" : "pending"))) {
    return { failure: fail("The owner readback disagreed with the grant results recovered from the durable store.") };
  }
  return { committed };
}

const multiGrantResults = lifecycleCase(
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
    const endedAt = T0 + HOUR;
    const retryAt = T0 + 2 * HOUR;
    const terms = { expiresAt: T0 + DAY, tokenExpiresAt: T0 + DAY };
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
    await fixture.advanceTo(endedAt);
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
    const partial = await fixture.ownerEnd(ids, dispositions);
    const interruption = await fixture.observeChildWriteInterruption();
    if (
      interruption?.grantId !== b.grantId ||
      interruption.precedingGrantId !== a.grantId ||
      interruption.instanceId !== serving
    ) {
      return notRun(
        reason.fixture(
          "independently-witnessed-interrupted-write",
          "No independent witness of the interrupted write after the first grant's recorded result."
        )
      );
    }
    const before = ownerGrantStages(await fixture.ownerReview("disconnect", ids), ids);
    // What the owner view showed before the reopen is judged first: an observed failure outranks a missing reopen.
    const interrupted = interruptedViewFailure(partial.acknowledged, before);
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
    const recovered = recoveredResults(partial.acknowledged, before, after, original, endedAt);
    if (recovered.failure) {
      return recovered.failure;
    }

    await fixture.advanceTo(retryAt);
    if (!(await fixture.ownerEnd(ids, dispositions)).acknowledged) {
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
          recordedResult(result, previouslyCommitted ? endedAt : retryAt) &&
          // A recorded instruction is immutable: the retry returns the whole prior erasure record unchanged.
          (!previouslyCommitted || isDeepStrictEqual(result.answer.erasure, original[i]?.answer.erasure))
        );
      })
      ? pass()
      : fail("The retry changed a recorded result or failed to durably record every grant's ending and disposition.");
  }
);

export const LIFECYCLE_RECORDED_EVENT_CASES = [
  orderedComputation,
  inFlightTakeover,
  identifierAllocation,
  pairwiseContinuity,
  multiGrantResults,
] as const;
