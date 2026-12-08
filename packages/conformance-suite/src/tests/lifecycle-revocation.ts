// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { isNonDecision } from "../harness/http.ts";
import type { LifecycleFixture, LifecycleGrantFixture } from "../harness/lifecycle-deployment.ts";
import { fail, pass } from "../harness/runner.ts";
import { DAY, DELETE_BOUND, HOUR, T0, unverified } from "./held-data.ts";
import { entry, lifecycleCase, matches, object, observedTakeover, recorded } from "./lifecycle-case.ts";

async function observeReceipt(
  fixture: LifecycleFixture,
  grant: LifecycleGrantFixture,
  expected?: number
): Promise<"match" | "conflict" | "missing"> {
  const shown = await fixture.ownerReview?.("erasure", [grant.grantId]);
  const row = shown?.grants.find(({ grantId }) => grantId === grant.grantId);
  if (!row) {
    return "missing";
  }
  const deadline = expected === undefined ? undefined : expected + DELETE_BOUND;
  return row.receipt === expected && row.deletionDate === deadline ? "match" : "conflict";
}

async function receiptMatches(fixture: LifecycleFixture, grant: LifecycleGrantFixture, expected?: number) {
  return (await observeReceipt(fixture, grant, expected)) === "match";
}

const decodedLifecycle = (answer: ReturnType<typeof entry>) =>
  typeof answer.assessed_at === "string" &&
  typeof answer.read_state === "string" &&
  typeof answer.held_data === "string";

const revokeCurrent = (reportReceipt: boolean) =>
  lifecycleCase(
    "AS-25",
    reportReceipt ? "P4-current-family-token-records-owner-delete" : "P4-family-delete-without-owner-receipt-date",
    "P4. Current family revocation records an effective erasure and preserves an earlier owner receipt only when supplied.",
    "adapter-observed",
    // biome-ignore lint/complexity/noExcessiveCognitiveComplexity: Revocation, lifecycle answer and owner receipt are one ordered protocol observation and stay local to the case.
    async (fixture, query) => {
      if (!(fixture.revokeToken && fixture.ownerReview)) {
        return unverified("No RFC 7009 revocation or owner receipt display.");
      }
      const grant = await fixture.issue({ refresh: true });
      if (!(grant?.refreshToken && matches(entry(await query(grant), grant), "active", "permitted"))) {
        return unverified("No active refresh family with a valid lifecycle token.");
      }
      const choseAt = T0 + HOUR;
      const conveyedAt = T0 + DAY;
      await fixture.advanceTo(conveyedAt);
      const status = await fixture.revokeToken(grant.refreshToken, "refresh_token", {
        disposition: "delete",
        ...(reportReceipt && { reportedAt: choseAt }),
      });
      const answer = await query(grant);
      const decoded = entry(answer, grant);
      const hasAnswer = decodedLifecycle(decoded);
      if (hasAnswer && !matches(decoded, "revoked", "erase", conveyedAt)) {
        return fail("Current family revocation produced an incorrect lifecycle state or clock.");
      }
      const receipt = await observeReceipt(fixture, grant, reportReceipt ? choseAt : undefined);
      if (receipt === "conflict") {
        return fail(
          "Current family revocation displayed an observed receipt or deadline inconsistent with the supplied clock."
        );
      }
      if (isNonDecision(status ?? 0) || (status ?? 0) >= 500 || !hasAnswer || receipt === "missing") {
        return unverified(
          "The current-family acknowledgement, decoded lifecycle answer, or owner receipt observation was missing."
        );
      }
      if (status !== 200) {
        return unverified(
          "The RFC 7009 revocation did not supply an acknowledgement for the observed lifecycle state."
        );
      }
      return pass();
    }
  );

const revokeSuperseded = (clientAuthentication: "public" | "confidential") =>
  lifecycleCase(
    "AS-25",
    `P4-superseded-refresh-${clientAuthentication}-authentication`,
    "P4. A superseded refresh token ends its family, but only current client authentication records the new disposition.",
    "protocol-visible",
    async (fixture, query) => {
      if (!(fixture.revokeToken && fixture.exchangeRefresh)) {
        return unverified("No ordinary refresh and revocation endpoints.");
      }
      const grant = await fixture.issue({ refresh: true, clientAuthentication });
      if (!grant?.refreshToken || (clientAuthentication === "confidential" && !grant.lifecycleAuthentication)) {
        return unverified("No refresh family and ordinary lifecycle authentication for this client mode.");
      }
      const rotated = await fixture.exchangeRefresh(grant.refreshToken);
      if (rotated.status !== 200 || !rotated.refreshToken || rotated.refreshToken === grant.refreshToken) {
        return unverified("No superseded but authentic old refresh token.");
      }
      const endedAt = T0 + 2 * HOUR;
      await fixture.advanceTo(endedAt);
      const response = await fixture.revokeToken(grant.refreshToken, "refresh_token", {
        disposition: "delete",
        clientAuthentication,
      });
      const after = entry(await query(grant), grant);
      if (
        response !== 200 ||
        !matches(after, "revoked", clientAuthentication === "public" ? "permitted" : "erase", endedAt)
      ) {
        return fail(
          "The AS did not distinguish a historical public token from current confidential client authentication."
        );
      }
      return pass();
    }
  );

const crashAndRetry = lifecycleCase(
  "AS-44",
  "P4-revocation-completes-after-durable-request-crash",
  "P4. An authenticated delete request interrupted after durable retention completes on retry with the same credential and receipt time.",
  "adapter-observed",
  async (fixture, query) => {
    if (
      !(
        fixture.revokeToken &&
        fixture.crashAfterRetainingRevocation &&
        fixture.restartAfterRevocationCrash &&
        fixture.ownerReview
      )
    ) {
      return unverified("No controlled process interruption after durable retention and restart.");
    }
    const grant = await fixture.issue({ refresh: true });
    if (!(grant?.refreshToken && matches(entry(await query(grant), grant), "active", "permitted"))) {
      return unverified("No live family for the retry fixture.");
    }
    const choseAt = T0 + HOUR;
    await fixture.advanceTo(T0 + 2 * HOUR);
    const request = { disposition: "delete" as const, reportedAt: choseAt };
    await fixture.crashAfterRetainingRevocation();
    if ((await fixture.revokeToken(grant.refreshToken, "refresh_token", request)) !== null) {
      return unverified("The configured interruption did not terminate the request before its response.");
    }
    await fixture.advanceTo(T0 + 4 * HOUR);
    await fixture.restartAfterRevocationCrash();
    const retry = await fixture.revokeToken(grant.refreshToken, "refresh_token", request);
    const entryAfter = entry(await query(grant), grant);
    if (
      retry !== 200 ||
      entryAfter.read_state !== "revoked" ||
      entryAfter.held_data !== "erase" ||
      !objectInstruction(entryAfter) ||
      !(await receiptMatches(fixture, grant, choseAt))
    ) {
      return fail("Restart lost the authenticated request or retry reset its original receipt clock.");
    }
    return pass();
  }
);

function objectInstruction(entryResult: Readonly<Record<string, unknown>>): boolean {
  return typeof entryResult.erasure === "object" && entryResult.erasure !== null;
}

const durableFamilyRevocation = lifecycleCase(
  "AS-44",
  "P4-family-delete-survives-takeover-and-reopen",
  "The AS keeps an acknowledged family revocation, its original erasure instruction and the owner's receipt through replica takeover and durable restart.",
  "adapter-observed",
  async (fixture, query) => {
    if (
      !(
        fixture.revokeToken &&
        fixture.introspect &&
        fixture.ownerReview &&
        fixture.restartFromDurableHistory &&
        fixture.freezeLifecycleReplica &&
        fixture.servingInstance
      )
    ) {
      return unverified("No disposable replica, durable reopen, AS introspection and owner receipt controls.");
    }
    const terms = { refresh: true, expiresAt: T0 + DAY, tokenExpiresAt: T0 + DAY };
    const grant = await fixture.issue(terms);
    const sibling = await fixture.issue(terms);
    if (
      !(
        grant?.refreshToken &&
        sibling?.refreshToken &&
        Math.min(grant.expiresAt, grant.tokenExpiresAt, sibling.expiresAt, sibling.tokenExpiresAt) > T0 + 4 * HOUR &&
        grant.grantId !== sibling.grantId &&
        grant.refreshToken !== sibling.refreshToken &&
        grant.accessToken !== sibling.accessToken &&
        object(await fixture.introspect(grant.accessToken)).active === true &&
        object(await fixture.introspect(sibling.accessToken)).active === true
      )
    ) {
      return unverified("No two independently active families before revocation.");
    }
    const reportedAt = T0 + HOUR;
    const endedAt = T0 + 2 * HOUR;
    await fixture.advanceTo(endedAt);
    if (
      (await fixture.revokeToken(grant.refreshToken, "refresh_token", { disposition: "delete", reportedAt })) !== 200
    ) {
      return unverified("No acknowledged family deletion to follow across takeover.");
    }
    const introspect = (token: string) => recorded(fixture, async () => fixture.introspect?.(token));
    let originalInstruction: ReturnType<typeof object> | undefined;
    // biome-ignore lint/complexity/noExcessiveCognitiveComplexity: Decide a decoded contradiction before querying the next independent witness.
    const observeStage = async (stage: string) => {
      const stateResponse = await query(grant);
      const after = entry(stateResponse, grant);
      const hasState = decodedLifecycle(after);
      if (hasState && !matches(after, "revoked", "erase", endedAt)) {
        return fail(`${stage} contained a conflicting lifecycle state or clock.`);
      }
      if (hasState) {
        const instruction = object(after.erasure);
        if (
          originalInstruction &&
          !["instruction_id", "accepted_at", "effective_at", "stop_use_by"].every(
            (key) => instruction[key] === originalInstruction?.[key]
          )
        ) {
          return fail(`${stage} changed the recorded erasure instruction.`);
        }
        originalInstruction ??= instruction;
      }
      const receipt = await observeReceipt(fixture, grant, reportedAt);
      if (receipt === "conflict") {
        return fail(`${stage} displayed a conflicting owner receipt.`);
      }
      const primaryReply = await introspect(grant.accessToken);
      const primary = object(primaryReply.value).active;
      if (primary === true) {
        return fail(`${stage} reported the revoked family active.`);
      }
      const independentReply = await introspect(sibling.accessToken);
      const independent = object(independentReply.value).active;
      if (independent === false) {
        return fail(`${stage} reported the independent family inactive.`);
      }
      const missing: string[] = [];
      if (!hasState) {
        missing.push("decoded lifecycle state");
      }
      if (receipt === "missing") {
        missing.push("owner receipt display");
      }
      if (primary !== false || independent !== true) {
        missing.push("decoded family introspection");
      }
      return missing.length
        ? unverified(`${stage} missing ${missing.join(", ")}.`)
        : pass([stateResponse.evidence, ...primaryReply.exchanges, ...independentReply.exchanges]);
    };
    const initial = await observeStage("Acknowledged revocation");
    if (initial.outcome === "fail") {
      return initial;
    }
    const replica = await fixture.freezeLifecycleReplica();
    if (!(await observedTakeover(fixture, replica))) {
      return unverified("No observed change of serving AS to the intact replica.");
    }
    await fixture.advanceTo(endedAt + HOUR);
    const takeover = await observeStage("Replica takeover");
    if (takeover.outcome === "fail") {
      return takeover;
    }
    await fixture.restartFromDurableHistory();
    const reopened = await fixture.servingInstance();
    if (!(reopened?.trim() && reopened !== replica.instanceId)) {
      return unverified("No observed new serving process after the durable reopen.");
    }
    await fixture.advanceTo(endedAt + 2 * HOUR);
    const reopen = await observeStage("Durable reopen");
    return reopen.outcome === "fail"
      ? reopen
      : ([initial, takeover, reopen].find((stage) => stage.outcome !== "pass") ??
          pass(
            [initial, takeover, reopen].flatMap((stage) => (stage.outcome === "pass" ? (stage.evidence ?? []) : []))
          ));
  }
);

export const LIFECYCLE_REVOCATION_CASES = [
  revokeCurrent(true),
  revokeCurrent(false),
  revokeSuperseded("public"),
  revokeSuperseded("confidential"),
  crashAndRetry,
  durableFamilyRevocation,
] as const;
