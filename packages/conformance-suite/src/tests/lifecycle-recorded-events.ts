// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Durability of recorded events (Core, Lifecycle durability): the original
// computation of a cacheable positive result, identifier allocation, pairwise
// identifier continuity, and independent per-grant results of a multi-grant
// action. Every case uses synthetic owners and grants and the adapter's
// declared restore and write-interruption controls. A missing control is an
// UNVERIFIED skip, never a pass.

import { fail, pass } from "../harness/runner.ts";
import { HOUR, T0, unverified } from "./held-data.ts";
import { entry, lifecycleCase, matches, object, observedTakeover } from "./lifecycle-case.ts";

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
      return unverified("No AS introspection and main-store restore controls.");
    }
    const revoked = await fixture.issue({});
    if (!(revoked && object(await fixture.introspect(revoked.accessToken)).active === true)) {
      return unverified("No active AS introspection for the grant before capture.");
    }
    const snapshot = await fixture.captureMain();
    await fixture.advanceTo(T0 + 1);
    if (!(await fixture.ownerEnd([revoked.grantId], { [revoked.grantId]: "keep" })).acknowledged) {
      return unverified("No acknowledged revocation before the restore.");
    }
    await fixture.restoreMain(snapshot);
    return staleIntrospection(await fixture.introspect(revoked.accessToken));
  }
);

function staleIntrospection(body: unknown) {
  const result = object(body);
  if (result.active === true) {
    return fail("AS introspection returned active from history missing an acknowledged revocation.");
  }
  return result.active === false || result.error === "temporarily_unavailable"
    ? pass()
    : unverified("No observed inactive introspection or explicit AS refusal.");
}

const inFlightTakeover = lifecycleCase(
  "AS-44",
  "D1-in-flight-introspection-rechecks-history-at-takeover",
  "An AS introspection request decided on a promoted replica includes revocations acknowledged while the decision was pending.",
  "adapter-observed",
  async (fixture) => {
    if (!(fixture.freezeLifecycleReplica && fixture.holdIntrospectionDecision && fixture.introspect)) {
      return unverified("No disposable replica, AS decision barrier and direct introspection.");
    }
    const grant = await fixture.issue({});
    if (!(grant && object(await fixture.introspect(grant.accessToken)).active === true)) {
      return unverified("No active token before failover.");
    }
    if (
      !(await observedTakeover(fixture, await fixture.freezeLifecycleReplica())) ||
      object(await fixture.introspect(grant.accessToken)).active !== true
    ) {
      return unverified("No active introspection on an identified intact successor.");
    }
    const stale = await fixture.freezeLifecycleReplica();
    const barrier = await fixture.holdIntrospectionDecision();
    const pending = fixture.introspect(grant.accessToken).catch(() => null);
    try {
      if (!(await barrier.started)) {
        return unverified("The introspection request did not reach the pre-decision barrier.");
      }
      await fixture.advanceTo(T0 + 1);
      if (!(await fixture.ownerEnd([grant.grantId], { [grant.grantId]: "keep" })).acknowledged) {
        return unverified("No acknowledged revocation while introspection was pending.");
      }
      if (object(await fixture.introspect(grant.accessToken)).active !== false) {
        return fail("The serving AS did not report its acknowledged revocation as inactive before takeover.");
      }
      if (!(await observedTakeover(fixture, stale))) {
        return unverified("No observed takeover by the replica frozen before revocation.");
      }
    } finally {
      await barrier.release();
    }
    const result = await pending;
    if ((await barrier.decidedBy()) !== stale.instanceId) {
      return unverified("No trace of the pending decision on the promoted replica.");
    }
    return staleIntrospection(result);
  }
);

const identifierAllocation = lifecycleCase(
  "AS-44",
  "D1-ids-are-not-reused-after-restore",
  "D1. After a restore, a new grant identifier and a new erasure instruction identifier differ from every identifier exposed before it, including ones the restore discarded.",
  "adapter-observed",
  async (fixture, query) => {
    if (!(fixture.captureMain && fixture.restoreMain)) {
      return unverified("No declared restore controls.");
    }
    const kept = await fixture.issue({});
    if (!kept) {
      return unverified("The earlier grant could not be issued.");
    }
    const snapshot = await fixture.captureMain();
    const lost = await fixture.issue({});
    if (!(lost && (await fixture.ownerErase(lost.grantId, "now")).acknowledged)) {
      return unverified("The grant exposed after the snapshot could not be issued and erased.");
    }
    const lostInstruction = object(object(entry(await query(lost), lost)).erasure).instruction_id;
    if (typeof lostInstruction !== "string" || lostInstruction === "") {
      return unverified("No exposed instruction identifier for the grant the restore will discard.");
    }
    await fixture.restoreMain(snapshot);
    const next = await fixture.issue({});
    if (!(next && (await fixture.ownerErase(next.grantId, "now")).acknowledged)) {
      return unverified("No new grant and instruction after the restore.");
    }
    const nextInstruction = object(object(entry(await query(next), next)).erasure).instruction_id;
    if (typeof nextInstruction !== "string" || nextInstruction === "") {
      return unverified("No instruction identifier for the post-restore grant.");
    }
    const exposed = new Set([kept.grantId, lost.grantId]);
    return exposed.has(next.grantId) || nextInstruction === lostInstruction
      ? fail("An identifier exposed before the restore was allocated again afterwards.")
      : pass();
  }
);

const pairwiseContinuity = lifecycleCase(
  "AS-44",
  "D1-pairwise-identifier-survives-restore",
  "D1. After a declared restore, each owner and client pair keeps its earlier pairwise identifier and no other pair receives it.",
  "adapter-observed",
  async (fixture) => {
    if (!(fixture.captureMain && fixture.restoreMain)) {
      return unverified("No declared restore controls.");
    }
    const pair = (ownerId: string, client: string) => fixture.issue({ ownerId, client });
    const [a, other] = [await pair("owner-1", "client-a"), await pair("owner-1", "client-b")];
    const [idA, idOther] = [subjectOf(a), subjectOf(other)];
    if (!(idA && idOther) || idA === idOther) {
      return unverified("The grants did not expose distinct pairwise identifiers for distinct parties.");
    }
    const snapshot = await fixture.captureMain();
    const late = subjectOf(await pair("owner-2", "client-a"));
    if (!late || [idA, idOther].includes(late)) {
      return unverified("The pair created after the snapshot did not receive its own identifier.");
    }
    await fixture.restoreMain(snapshot);
    const fresh = subjectOf(await pair("owner-3", "client-a"));
    const again = subjectOf(await pair("owner-1", "client-a"));
    const lateAgain = subjectOf(await pair("owner-2", "client-a"));
    if (!fresh) {
      return unverified("No grant for a new pair after the restore.");
    }
    if ((again !== undefined && again !== idA) || (lateAgain !== undefined && lateAgain !== late)) {
      return fail("A pair received a different pairwise identifier after the restore.");
    }
    return [idA, idOther, late].includes(fresh)
      ? fail("A new pair received a pairwise identifier already assigned to another pair.")
      : pass();
  }
);

const multiGrantResults = lifecycleCase(
  "AS-44",
  "P1a-partial-multi-grant-action-records-each-grant",
  "P1a. When one grant's terminal write fails during a three-grant action, the action is not complete, each other grant stays recorded across a reopen, and a retry completes without replacing the recorded times.",
  "adapter-observed",
  async (fixture, query) => {
    if (!(fixture.failNextChildWrite && fixture.restartFromDurableHistory && fixture.ownerReview)) {
      return unverified("No controlled single-grant write failure, durable reopen and owner status view.");
    }
    const [a, b, c] = [await fixture.issue({}), await fixture.issue({}), await fixture.issue({})];
    if (!(a && b && c)) {
      return unverified("Three independent grants could not be issued.");
    }
    const ids = [a.grantId, b.grantId, c.grantId];
    const keep = Object.fromEntries(ids.map((id) => [id, "keep" as const]));
    await fixture.advanceTo(T0 + HOUR);
    await fixture.failNextChildWrite(b.grantId);
    const partial = await fixture.ownerEnd(ids, keep);
    if (partial.acknowledged) {
      return fail("The action was reported complete while one grant's ending was not recorded.");
    }
    const view = await fixture.ownerReview("disconnect", ids);
    const stage = (id: string) => view.grants.find((row) => row.grantId === id)?.stage;
    if (stage(b.grantId) !== "pending" || stage(a.grantId) === "pending" || stage(c.grantId) === "pending") {
      return fail("The owner view did not identify the failed grant as pending and the others as recorded.");
    }
    await fixture.restartFromDurableHistory();
    for (const grant of [a, c]) {
      // biome-ignore lint/performance/noAwaitInLoops: each recorded grant is read back in turn after the reopen.
      if (!matches(entry(await query(grant), grant), "revoked", "permitted", T0 + HOUR)) {
        return fail("A grant recorded in the partial action was lost or changed across the reopen.");
      }
    }
    if (!matches(entry(await query(b), b), "active", "permitted")) {
      return unverified("The failed grant did not remain active and unrecorded.");
    }
    await fixture.advanceTo(T0 + 2 * HOUR);
    if (!(await fixture.ownerEnd(ids, keep)).acknowledged) {
      return fail("The retry did not complete the action.");
    }
    const [first, second, third] = [await query(a), await query(b), await query(c)];
    return matches(entry(first, a), "revoked", "permitted", T0 + HOUR) &&
      matches(entry(second, b), "revoked", "permitted", T0 + 2 * HOUR) &&
      matches(entry(third, c), "revoked", "permitted", T0 + HOUR)
      ? pass()
      : fail("The retry replaced a recorded grant's ending time or did not record the failed grant.");
  }
);

export const LIFECYCLE_RECORDED_EVENT_CASES = [
  orderedComputation,
  inFlightTakeover,
  identifierAllocation,
  pairwiseContinuity,
  multiGrantResults,
] as const;
