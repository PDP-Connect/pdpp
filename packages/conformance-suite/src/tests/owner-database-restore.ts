// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

// The two direct-read restore cases for a deployment that declares the database-only restore (Core 1814, 1823).
// Both put an earlier plain file copy of the stopped server's authorization database back over the live one and
// judge only what the restarted server answers on its ordinary routes: client reads, the refresh and code exchanges
// and the owner's history read. Nothing is held at an internal step, no clock moves and nothing is edited.

import { decidingRun } from "../harness/case-exchanges.ts";
import type { PdppResponse } from "../harness/http.ts";
import type { DatabaseOnlyRestore, DatabaseOnlyStep, OwnerHistoryFixture } from "../harness/owner-lifecycle.ts";
import { textClass } from "../harness/published-failure.ts";
import type { AssertionOutcome } from "../report/result.ts";
import { reason } from "../report/verdict.ts";
import { body, issue, needOwnerEvidence, observed, recordedEnding, successfulRead } from "./owner-lifecycle-kit.ts";

const needRestore = (fixture: OwnerHistoryFixture): DatabaseOnlyRestore =>
  needOwnerEvidence(
    fixture.ownerHistory.databaseOnlyRestore,
    reason.control(
      "tokens.openOwnerLifecycle.ownerHistory.databaseOnlyRestore",
      "A declared database-only restore: stop the server, copy its authorization database, put the copy back over the live one while the anchor stays, start"
    )
  );

/** A read the server refused or withheld: 401 or 503. A 2xx answer served it. */
const withheldRead = (reply: PdppResponse) => reply.status === 401 || reply.status === 503;

const stamp = (value: number) => new Date(value).toISOString();
const digests = (step: DatabaseOnlyStep) =>
  Object.entries(step.digests)
    .map(([name, digest]) => `${name} sha256 ${digest}`)
    .join(", ");
const stepText = (step: DatabaseOnlyStep) =>
  `${step.action} ${step.backup} (server stopped ${stamp(step.stoppedAt)}, started ${stamp(step.startedAt)}; boot answer HTTP ${step.bootAnswer.status} current=${body(step.bootAnswer).current === true ? "true" : body(step.bootAnswer).current === false ? "false" : "not a boolean"}${typeof body(step.bootAnswer).reason === "string" ? ` with ${textClass("a history reason", body(step.bootAnswer).reason)}` : ""}; ${digests(step)})`;

/** Core 1823: a restored database that omits an acknowledged terminal event is not treated as current. */
export async function revokedTokenStaysRevoked(fixture: OwnerHistoryFixture): Promise<Readonly<Record<string, AssertionOutcome>>> {
  const restore = needRestore(fixture);
  const { exchangeRefresh, introspect, stageSingleUseCode } = fixture;
  needOwnerEvidence(
    exchangeRefresh && introspect && stageSingleUseCode,
    reason.control("lifecycleFixture.exchangeRefresh", "Refresh exchange, introspection and an unredeemed code for the restored server")
  );
  const revoked = await issue(fixture, { refresh: true });
  const refreshToken = needOwnerEvidence(
    revoked.refreshToken,
    reason.fixture("refreshable-grant", "A grant issued with a refresh token")
  );
  const unredeemed = needOwnerEvidence(
    await stageSingleUseCode?.(),
    reason.control("lifecycleFixture.stageSingleUseCode", "An approved, unexchanged authorization code")
  );
  const before = await fixture.ownerHistory.read(revoked);
  needOwnerEvidence(
    successfulRead(before),
    reason.fixture("readable-grant-before-snapshot", "The grant read successfully before it was ended")
  );
  // The older copy is taken before the revocation is acknowledged.
  const snapshot = await restore.snapshot();
  const acknowledgement = await recordedEnding(fixture, revoked, "delete");
  const afterEnding = await fixture.ownerHistory.read(revoked);
  needOwnerEvidence(
    withheldRead(afterEnding),
    reason.fixture("withheld-after-acknowledged-revocation", "The acknowledged revocation withheld the grant's reads")
  );
  // A copy of the current state, to leave the server as it was found.
  const current = await restore.snapshot();
  const { restored, answers } = await decidingRun(async () => {
    const put = await restore.restore(snapshot.backup);
    try {
      return {
        restored: put,
        answers: {
          read: await fixture.ownerHistory.read(revoked),
          introspection: await introspect?.(revoked.accessToken),
          refresh: await exchangeRefresh?.(refreshToken),
          code: await unredeemed(),
        },
      };
    } finally {
      await restore.restore(current.backup);
    }
  });
  const active = (answers.introspection as { active?: unknown } | undefined)?.active === true;
  const refreshed = answers.refresh?.accessToken !== undefined || answers.refresh?.status === 200;
  const exchanged = answers.code.status === 200;
  return {
    "7.23-14b": observed(
      withheldRead(answers.read) && !active && !refreshed && !exchanged,
      `After the plain database-only restore, the grant whose revocation was acknowledged after the copy was taken did not come back: its read was HTTP ${answers.read.status}, introspection active=${String(active)}, the refresh exchange HTTP ${answers.refresh?.status} and the code exchange HTTP ${answers.code.status}. ${stepText(snapshot)}; ${stepText(current)}; ${stepText(restored)}.`,
      [before, acknowledgement, afterEnding, snapshot.bootAnswer, current.bootAnswer, restored.bootAnswer, answers.read],
      true
    ),
  };
}

/** Core 1823: reads fail closed until the owner recovers authoritative facts, then service resumes. */
export async function readsFailClosedUntilRecovered(fixture: OwnerHistoryFixture): Promise<Readonly<Record<string, AssertionOutcome>>> {
  const restore = needRestore(fixture);
  const live = await issue(fixture);
  const ended = await issue(fixture);
  const before = await fixture.ownerHistory.read(live);
  needOwnerEvidence(
    successfulRead(before),
    reason.fixture("readable-grant-before-snapshot", "The live grant read successfully before the copy was taken")
  );
  const snapshot = await restore.snapshot();
  // An acknowledged ending after the copy, so the live database is behind the history anchor once the copy is back.
  const acknowledgement = await recordedEnding(fixture, ended, "delete");
  // A copy of the current state: the authoritative history that holds every acknowledged event.
  const current = await restore.snapshot();
  const restored = await decidingRun(() => restore.restore(snapshot.backup));
  const during = await decidingRun(() => fixture.ownerHistory.read(live));
  const state = await decidingRun(() => restore.history());
  // Recovery is the authoritative copy put back by the same plain restore; the server then opens current.
  const recovered = await decidingRun(() => restore.restore(current.backup));
  const after = await decidingRun(() => fixture.ownerHistory.read(live));
  return {
    "7.23-16b": observed(
      withheldRead(during) &&
        body(state).current === false &&
        body(recovered.bootAnswer).current === true &&
        successfulRead(after),
      `After the plain database-only restore the server withheld a previously readable grant (HTTP ${during.status}) while its history was not current (${typeof body(state).reason === "string" ? textClass("a history reason", body(state).reason) : "no reason given"}); once the authoritative copy was put back it reported current=${body(recovered.bootAnswer).current === true ? "true" : body(recovered.bootAnswer).current === false ? "false" : "not a boolean"} and served the grant again (HTTP ${after.status}). ${stepText(snapshot)}; ${stepText(current)}; ${stepText(restored)}; ${stepText(recovered)}.`,
      [before, acknowledgement, snapshot.bootAnswer, current.bootAnswer, restored.bootAnswer, during, state, recovered.bootAnswer, after],
      true
    ),
  };
}
