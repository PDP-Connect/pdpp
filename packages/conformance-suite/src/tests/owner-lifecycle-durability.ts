// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Durability of the events the token family states (Core 1810-1828, 2560, 2689), read through ordinary routes only.
//
//   AS-44b  The AS records the events Core lists before a response discloses or relies on them: the grant and its
//           identifiers, a refresh supersession, an erasure instruction, the pairwise identifier, a consumed single-use
//           window, a redeemed code. The same verdict judges 7.23-17, the clause of AS-44 that states this order.
//           Observation: the response that disclosed each one is received, then the operator's process is killed
//           (SIGKILL, so nothing unflushed survives) and started again on the same state. The new process is asked on
//           ordinary routes. What the response disclosed must be there, unchanged, and no identifier may come back.
//   AS-44g  While the history is unavailable the AS accepts, records and later applies the owner's revocation,
//           disposition and erasure requests. Observation: a throwaway server whose history is behind its evidence (an
//           older backup of the database is put back, a path the deployment declares detected) takes the owner's three
//           requests; the owner's routes show them pending; a killed-and-restarted process still shows them; after the
//           owner's re-establishment the first answer for each grant already reflects its request.
//
// Both build on a throwaway server; the kill and the restore are done from outside it (its process, its files). Each
// record is labelled "isolated control". No product code, state edit or clock move is used.

import { performControl } from "../controls/perform.ts";
import { preflightCaseHistory, requireCaseHistoryRepair } from "../harness/case-product-history.ts";
import { budgetRestartSteps, requireProductRepair, restartStepFits } from "../harness/case-time-limit.ts";
import { restoreStage } from "../harness/restore-timeline.ts";
import { decidingRun } from "../harness/case-exchanges.ts";
import { established, needed } from "../harness/case-stop.ts";
import type { OwnerLifecycleFixture, OwnerLifecycleGrant } from "../harness/owner-lifecycle.ts";
import type { FamilyCase } from "../harness/runner.ts";
import { disruptiveCase } from "../harness/runner.ts";
import type { AssertionOutcome } from "../report/result.ts";
import { reason } from "../report/verdict.ts";
import { entry, matches, object, time } from "./lifecycle-case.ts";
import { tokenDecision } from "./lifecycle-issuance.ts";
import type { Query } from "./owner-lifecycle-kit.ts";
import { issue, ownerFixtureCase } from "./owner-lifecycle-kit.ts";

type Outcomes = Readonly<Record<string, AssertionOutcome>>;

const SOURCE = "Isolated control: throwaway server, process killed or restore made from outside it";

const control = (member: string, text: string) => reason.control(`tokens.openOwnerLifecycle.${member}`, text);

const pass = (...lines: readonly [string, ...string[]]): AssertionOutcome => ({
  outcome: "pass",
  evidence: lines.map((observation) => ({ source: SOURCE, observation })) as [
    { source: string; observation: string },
    ...{ source: string; observation: string }[],
  ],
});

const fail = (detail: string): AssertionOutcome => ({
  outcome: "fail",
  detail,
  evidence: [{ source: SOURCE, observation: detail }],
});

const undecided = (text: string): AssertionOutcome => ({ outcome: "inconclusive", reason: reason.rerun(text) });

const notRun = (name: string, text: string): AssertionOutcome => ({
  outcome: "not-run",
  reason: reason.fixture(name, text),
});

const worst = (...parts: readonly AssertionOutcome[]): AssertionOutcome =>
  parts.find(({ outcome }) => outcome === "fail") ??
  parts.find(({ outcome }) => outcome !== "pass") ??
  pass(
    ...(parts.flatMap((part) => (part.outcome === "pass" ? part.evidence.map(({ observation }) => observation) : [])) as [
      string,
      ...string[],
    ])
  );

/** Whether the same owner and client pair kept the pairwise identifier disclosed before the kills. */
export function judgePairwiseAfterCrash(before: string | undefined, after: string | undefined): AssertionOutcome {
  if (before === undefined || after === undefined) {
    return notRun("pairwise-identifier", "The issued grants did not show their pairwise identifier.");
  }
  return before === after
    ? pass("The same owner and client received the same pairwise identifier after restart.")
    : fail("The pairwise identifier for the same owner and client changed after restart.");
}

/** The pairwise identifier the issuance disclosed for the owner and client pair. */
const subjectId = (grant: { readonly issuedGrant?: unknown }): string | undefined => {
  const { id } = object(object(grant.issuedGrant).subject);
  return typeof id === "string" && id !== "" ? id : undefined;
};

const served = (status: number) => status >= 200 && status < 300;

const unavailableAnswer = (reply: { status: number; json?: unknown; headers: Headers }) =>
  reply.status === 503 && object(reply.json).error === "temporarily_unavailable" && Boolean(reply.headers.get("retry-after"));

// ---------------------------------------------------------------------------------------------------------------------
// AS-44g

/** The operator puts a database backup back (the path the deployment declares detected). */
async function restoreBackup(fixture: OwnerLifecycleFixture, snapshot: string, terminalEvent: string): Promise<void> {
  const performed = await performControl(
    "restart",
    { action: "restart", deployment: "owner-lifecycle", restoreFrom: "database-only", terminalEvent, backup: snapshot },
    {
      declared: fixture.controls,
      bindings: fixture.restoreMain
        ? {
            restart: {
              kind: "binding",
              run: async () => {
                await fixture.restoreMain?.(snapshot);
                return { state: "ready", persistedState: true };
              },
            },
          }
        : {},
    }
  );
  if (performed.outcome !== "observed" || performed.observation.state !== "ready") {
    throw needed(
      undefined,
      performed.outcome === "not-run"
        ? performed.reason
        : control("restart", "The deployment did not return to service after the restore from backup.")
    );
  }
}

interface PendingAction {
  readonly id: string;
  readonly recordedAt: string;
  readonly kind: string;
  readonly grants: readonly string[];
  readonly dispositions: Readonly<Record<string, unknown>>;
}

/** The owner's history route: whether it is current, and the owner actions it holds as pending. */
async function readHistory(fixture: OwnerLifecycleFixture) {
  const read = needed(fixture.readRestoreHistory, control("readRestoreHistory", "The owner's history read"));
  const answer = await decidingRun(() => read());
  const body = object(answer.body);
  const pending: PendingAction[] = (Array.isArray(body.pending_actions) ? body.pending_actions : []).flatMap((raw) => {
    const row = object(raw);
    return typeof row.action_id === "string" && typeof row.recorded_at === "string" && Array.isArray(row.grant_ids)
      ? [
          {
            id: row.action_id,
            recordedAt: row.recorded_at,
            kind: String(row.kind),
            grants: row.grant_ids.filter((grant): grant is string => typeof grant === "string"),
            dispositions: object(row.dispositions),
          },
        ]
      : [];
  });
  return { status: answer.status, current: body.current, pending };
}

const holds = (pending: readonly PendingAction[], grantId: string, kind: string) =>
  pending.find((action) => action.kind === kind && action.grants.includes(grantId));

/**
 * D4-4, "shows pending": the owner's review (the adapter's reading) and the product's own history listing, read raw
 * after the review, must both hold each accepted request as pending. A review stage the listing does not back is the
 * adapter's word only; the listing is the product's.
 */
export function judgeShownPending(
  stages: readonly (string | undefined)[],
  listed: { readonly status: number; readonly current: unknown; readonly pending: readonly PendingAction[] },
  requests: readonly { readonly grantId: string; readonly kind: string }[]
): AssertionOutcome {
  if (!stages.every((stage) => stage === "pending")) {
    return fail(`The owner's review did not show each request as pending (stages: ${stages.map(String).join(", ")}).`);
  }
  if (listed.status !== 200) {
    return undecided(`The owner's history route answered HTTP ${listed.status} when read after the review.`);
  }
  const missing = requests.filter(({ grantId, kind }) => !holds(listed.pending, grantId, kind));
  return missing.length > 0
    ? fail(
        `The owner's review showed each request as pending, but the owner's history route did not list ${missing.length} of them as pending actions.`
      )
    : pass(
        `The owner's review showed each of the ${requests.length} requests as pending, and the owner's history route, read after the review, listed each as a pending action.`
      );
}

/** The first answer for a grant once the owner has re-established the history; a 503 is no answer yet. */
async function firstAnswer(query: Query, grant: OwnerLifecycleGrant) {
  const deadline = Date.now() + 30_000;
  for (;;) {
    const reply = await decidingRun(() => query(grant));
    if (!(reply.status === 503 && object(reply.json).error === "temporarily_unavailable") || Date.now() >= deadline) {
      return { reply, answer: entry(reply, grant) };
    }
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
}

/**
 * These cases' own time limit. Each kills or stops the server up to six times, and each start is a whole start of the
 * product (over 90 s on one that starts several processes); the generic limit has room for about four.
 */
const RESTART_CASE_LIMIT_MS = 900_000;

const unavailableHistory = disruptiveCase(ownerFixtureCase(
  "token-family-history-unavailable-owner-requests",
  ["AS-44g", "7.23-22b", "7.23-23b", "7.23-23", "D4-4"],
  async (fixture, query): Promise<Outcomes> => {
    const gap = await preflightCaseHistory(fixture);
    established(gap === undefined, reason.fixture("history-handback", gap ?? "A protected owner history read and recovery"));
    const captureMain = needed(fixture.captureMain, control("captureMain", "A backup of the authorization history"));
    needed(fixture.restoreMain ?? fixture.controls?.restart, control("restoreMain", "The operator's restore of that backup"));
    const ownerReview = needed(fixture.ownerReview, control("ownerReview", "The owner's review of pending actions"));
    needed(fixture.reestablishHistory, control("reestablishHistory", "The owner's re-establishment of the history"));
    const crash = needed(fixture.restartAfterCrash, control("restartAfterCrash", "A crash of the process and its restart"));

    const ending = await issue(fixture, {});
    const deleting = await issue(fixture, {});
    const erasing = await issue(fixture, {});
    const grants = [ending, deleting, erasing];
    for (const grant of grants) {
      established(
        matches(entry(await query(grant), grant), "active", "permitted"),
        reason.fixture("live-grant-before-history-loss", "A live grant before the history becomes unavailable")
      );
    }
    // A backup of the database, then an ordinary ending of a scratch grant (so the evidence moves ahead of the database),
    // then the backup is put back: the three grants are in the restored history, which is behind the evidence.
    requireProductRepair();
    const snapshot = await captureMain();
    const scratch = await issue(fixture, {});
    established(
      (await fixture.ownerEnd([scratch.grantId], { [scratch.grantId]: "keep" })).acknowledged,
      reason.fixture("acknowledged-scratch-ending", "An ordinary ending that moves the evidence ahead of the backup")
    );
    established(restartStepFits(45_000), control("restart-budget", "Time to restore, observe pending actions and restart before case hand-back."));
    requireCaseHistoryRepair(fixture);
    await restoreBackup(fixture, snapshot, scratch.grantId);
    const lossAt = Date.now();
    const unavailable = await readHistory(fixture);
    established(
      unavailable.status === 200 && unavailable.current === false,
      reason.fixture("history-not-current-after-restore", "A history the owner's route reports as not current")
    );

    // While unavailable: the lifecycle query refuses with a retry instruction (D4-3, not judged here), and the owner's
    // three requests are accepted.
    const endAnswer = await decidingRun(() => fixture.ownerEnd([ending.grantId], { [ending.grantId]: "keep" }));
    const deleteAnswer = await decidingRun(() => fixture.ownerEnd([deleting.grantId], { [deleting.grantId]: "delete" }));
    const eraseAnswer = await decidingRun(() => fixture.ownerErase(erasing.grantId, "now"));
    const recorded = await readHistory(fixture);
    const endAction = holds(recorded.pending, ending.grantId, "end");
    const deleteAction = holds(recorded.pending, deleting.grantId, "end");
    const eraseAction = holds(recorded.pending, erasing.grantId, "erasure");
    const rejected = [
      !served(endAnswer.status) && "the revocation with keep",
      !served(deleteAnswer.status) && "the revocation with delete",
      !(eraseAnswer.acknowledged || eraseAction) && "the erasure request",
    ].filter((name): name is string => typeof name === "string");
    const accepted: AssertionOutcome =
      rejected.length > 0
        ? fail(`While the history was unavailable the AS did not accept ${rejected.join(", ")} (HTTP ${endAnswer.status}, ${deleteAnswer.status}).`)
        : endAction && deleteAction && deleteAction.dispositions[deleting.grantId] === "delete" && eraseAction
          ? pass(
              `While the owner's history route reported current=false, the owner's revocation with keep (HTTP ${endAnswer.status}), revocation with delete (HTTP ${deleteAnswer.status}) and erasure request were each accepted and listed as pending actions ${endAction.id}, ${deleteAction.id}, ${eraseAction.id}.`
            )
          : undecided("The owner's history route did not list each accepted request as a pending action.");

    // Shown to the owner as recorded and pending (the review and the product's own listing), and the lifecycle answer
    // meanwhile is the fail-closed 503.
    const review = await ownerReview("erasure", grants.map(({ grantId }) => grantId));
    const stages = grants.map((grant) => review.grants.find((row) => row.grantId === grant.grantId)?.stage);
    const listed = await readHistory(fixture);
    const listing = judgeShownPending(stages, listed, [
      { grantId: ending.grantId, kind: "end" },
      { grantId: deleting.grantId, kind: "end" },
      { grantId: erasing.grantId, kind: "erasure" },
    ]);
    const meanwhile = await Promise.all(grants.map((grant) => decidingRun(() => query(grant))));
    const shown: AssertionOutcome =
      listing.outcome !== "pass"
        ? listing
        : meanwhile.some((reply) => !unavailableAnswer(reply))
          ? fail("A lifecycle query for a grant with a pending request did not answer 503 temporarily_unavailable with Retry-After.")
          : pass(
              "The owner's review showed each of the three requests as pending, the owner's history route listed each as a pending action, and each grant's lifecycle query answered 503 temporarily_unavailable with Retry-After."
            );

    // Durable before acknowledged: the process is killed after the acknowledgements and started again.
    established(restartStepFits(), control("restart-budget", "Time to verify the restart before case hand-back."));
    await crash();
    const reopened = await readHistory(fixture);
    const same = recorded.pending.every((before) => {
      const after = reopened.pending.find((action) => action.id === before.id);
      return after?.recordedAt === before.recordedAt && after.kind === before.kind && after.grants.join() === before.grants.join();
    });
    const durable: AssertionOutcome =
      reopened.current !== false || reopened.status !== 200
        ? undecided(`After the process was killed and started again the history route answered HTTP ${reopened.status}, current=${String(reopened.current)}.`)
        : recorded.pending.length < 3
          ? undecided("Fewer than three pending actions were listed before the process was killed.")
          : same
            ? pass(
                "After the process was killed (SIGKILL) and started again on the same state, the owner's history route still listed each acknowledged request, with the same action id and recording time."
              )
            : fail("An owner request acknowledged while the history was unavailable was not in the owner's history route after the process was killed and started again.");

    // Applied before any answer, once the owner re-established the history.
    const recovery = await decidingRun(() => needed(fixture.reestablishHistory, control("reestablishHistory", "The owner's re-establishment of the history"))());
    established(
      recovery.status === 200,
      reason.fixture("history-reestablished", "The owner's re-establishment of the history answered 200")
    );
    const first = await Promise.all(grants.map((grant) => firstAnswer(query, grant)));
    const ended = (index: number, heldData: "permitted" | "erase") => {
      const answer = first[index]?.answer ?? {};
      const endedAt = time(answer.ended_at);
      return (
        endedAt >= lossAt &&
        endedAt <= Date.now() &&
        matches(answer, "revoked", heldData, endedAt) &&
        (heldData !== "erase" || typeof object(answer.erasure).instruction_id === "string")
      );
    };
    const results = [ended(0, "permitted"), ended(1, "erase"), ended(2, "erase")];
    const applied: AssertionOutcome = first.some(({ reply }) => reply.status === 503)
      ? undecided("A grant's lifecycle query still answered 503 thirty seconds after the owner's re-establishment.")
      : results.every(Boolean)
        ? pass(
            "After the owner's re-establishment the first lifecycle answer for each grant already showed it revoked as the owner asked (keep, delete, erase), with an ending time after the history was lost."
          )
        : fail(
            `The first answer after re-establishment did not reflect the owner's request for ${
              ["the keep revocation", "the delete revocation", "the erasure"].filter((_, index) => !results[index]).join(", ")
            }.`
          );

    return {
      "7.23-22b": accepted,
      "D4-4": worst(accepted, shown, applied),
      "7.23-23b": worst(durable, applied),
      // The same sentence under clause 7.23-23 (Core 1826): durable before acknowledged, applied before any answer.
      "7.23-23": worst(durable, applied),
      "AS-44g": worst(accepted, shown, durable, applied),
    };
  },
  undefined,
  RESTART_CASE_LIMIT_MS
));

// ---------------------------------------------------------------------------------------------------------------------
// AS-44b

/** One thing the response disclosed, and whether the restarted process still has it. */
interface Leg {
  readonly name: string;
  readonly outcome: AssertionOutcome;
}

const recordedBeforeDisclosure = disruptiveCase(ownerFixtureCase(
  "token-family-events-recorded-before-disclosure",
  ["AS-44b", "7.23-17"],
  async (fixture, query): Promise<Outcomes> => {
    const crash = needed(fixture.restartAfterCrash, control("restartAfterCrash", "A crash of the process and its restart"));
    const introspect = needed(fixture.introspect, control("introspect", "Token introspection"));
    const exchangeRefresh = needed(fixture.exchangeRefresh, control("exchangeRefresh", "The refresh exchange"));
    const legs: Leg[] = [];
    const restart = budgetRestartSteps(crash);
    const missingRestart = () => notRun("restart-budget", "Remaining time for the next deciding observation and any required restart and verified hand-back.");
    const finish = (incomplete?: AssertionOutcome): Outcomes => {
      const outcome = worst(...legs.map((leg) => leg.outcome), ...(incomplete ? [incomplete] : []));
      return { "AS-44b": outcome, "7.23-17": outcome };
    };
    const grantIds = new Set<string>();
    const instructionIds = new Set<string>();

    // 1. Issuance: the grant, its identifier and its first credentials were disclosed by the token response.
    if (!restartStepFits()) return finish(missingRestart());
    let legStarted = Date.now();
    let legCost = 0;
    const nextLegFits = () => {
      legCost = Math.max(legCost, Date.now() - legStarted);
      legStarted = Date.now();
      return restartStepFits(0, legCost);
    };
    const first = await restoreStage("grant-setup", () => issue(fixture, { refresh: true }));
    grantIds.add(first.grantId);
    const refresh1 = needed(first.refreshToken, reason.fixture("refresh-credential", "A refresh credential from the issuance"));
    if (!(await restart())) return finish(missingRestart());
    const afterIssue = entry(await decidingRun(() => query(first)), first);
    const active = object(await introspect(first.accessToken)).active === true;
    legs.push({
      name: "issuance",
      outcome:
        matches(afterIssue, "active", "permitted") && active
          ? pass(`The grant ${first.grantId} disclosed by the token response was still there, and its access token still active, after the process was killed and started again.`)
          : fail(`The grant ${first.grantId} and its credentials, disclosed by the token response, were not there after the process was killed and started again.`),
    });

    // 2. Refresh supersession: the exchange disclosed a new refresh credential and superseded the old one.
    if (!nextLegFits()) return finish(missingRestart());
    const rotated = await restoreStage("product-read", () => decidingRun(() => exchangeRefresh(refresh1)), (value) => value.status);
    const refresh2 = rotated.refreshToken;
    established(
      refresh2 !== undefined && tokenDecision(rotated.status, rotated.tokenResponseBody) === "issued",
      reason.fixture("refresh-exchange", "A refresh exchange that issued a new refresh credential")
    );
    if (!(await restart())) return finish(missingRestart());
    const successor = await decidingRun(() => exchangeRefresh(refresh2 as string));
    const replay = await decidingRun(() => exchangeRefresh(refresh1));
    const successorIssued = tokenDecision(successor.status, successor.tokenResponseBody) === "issued";
    const replayIssued = tokenDecision(replay.status, replay.tokenResponseBody) === "issued";
    legs.push({
      name: "refresh supersession",
      outcome: replayIssued
        ? fail("A refresh credential the AS had superseded before the process was killed was accepted again after it started.")
        : successorIssued
          ? pass("After the process was killed and started again the refresh credential the exchange disclosed was still accepted, and the one it superseded was not.")
          : undecided(`The refresh credential disclosed before the process was killed was not accepted afterwards (HTTP ${successor.status}).`),
    });

    // 3. An erasure instruction: its identifier and acceptance were disclosed to the owner and the client.
    if (!nextLegFits()) return finish(missingRestart());
    const erased = await restoreStage("grant-setup", () => issue(fixture, {}));
    grantIds.add(erased.grantId);
    const erasure = await restoreStage("owner-read", () => decidingRun(() => fixture.ownerErase(erased.grantId, "now")));
    established(
      erasure.acknowledged && erasure.instruction,
      reason.fixture("acknowledged-erasure-instruction", "An acknowledged erasure request that names its instruction")
    );
    const instruction = erasure.instruction as { readonly id: string; readonly acceptedAt: number };
    instructionIds.add(instruction.id);
    const before = object(entry(await decidingRun(() => query(erased)), erased).erasure);
    if (!(await restart())) return finish(missingRestart());
    const after = object(entry(await decidingRun(() => query(erased)), erased).erasure);
    legs.push({
      name: "erasure instruction",
      outcome:
        before.instruction_id === instruction.id && after.instruction_id === instruction.id && time(after.accepted_at) === instruction.acceptedAt && time(after.effective_at) === time(before.effective_at)
          ? pass(`The erasure instruction ${instruction.id} the owner was told of was returned, with the same acceptance and effective times, after the process was killed and started again.`)
          : fail(`The erasure instruction the owner was told of (${instruction.id}) was not returned unchanged after the process was killed and started again.`),
    });

    // 4. Identifiers are never reused: a grant and an instruction created after the restarts are new.
    if (!nextLegFits()) return finish(missingRestart());
    const later = await restoreStage("grant-setup", () => issue(fixture, {}));
    const laterErasure = await restoreStage("owner-read", () => decidingRun(() => fixture.ownerErase(later.grantId, "now")));
    const laterInstruction = laterErasure.instruction?.id;
    legs.push({
      name: "no reuse",
      outcome:
        grantIds.has(later.grantId) || (laterInstruction !== undefined && instructionIds.has(laterInstruction))
          ? fail("A grant identifier or instruction identifier created after the restarts repeated one disclosed before them.")
          : laterInstruction === undefined
            ? undecided("The later erasure request did not name its instruction, so its identifier could not be compared.")
            : pass(`After the kills and restarts a new grant (${later.grantId}) and a new instruction (${laterInstruction}) repeated none of the identifiers disclosed before.`),
    });

    // 5. The pairwise identifier: the issuance disclosed the owner and client pair's identifier, so a grant for the same
    // pair issued after the kills carries the same one (Core 1824, "on a declared path, it MUST NOT reassign").
    legs.push({ name: "pairwise identifier", outcome: judgePairwiseAfterCrash(subjectId(first), subjectId(later)) });

    // 6. A consumed single-use window and a redeemed code (the one authorization code is spent when the window opens).
    if (!nextLegFits()) return finish(missingRestart());
    legs.push({ name: "single-use window", outcome: await restoreStage("evidence-finalize", () => singleUseSurvivesCrash(fixture, restart)) });

    return finish();
  },
  undefined,
  RESTART_CASE_LIMIT_MS
));

async function singleUseSurvivesCrash(fixture: OwnerLifecycleFixture, restart: () => Promise<boolean>): Promise<AssertionOutcome> {
  const { stageSingleUseCode, read } = fixture;
  if (!(stageSingleUseCode && read)) {
    return {
      outcome: "not-run",
      reason: control("stageSingleUseCode", "A staged single-use authorization and a read"),
    };
  }
  const redeem = await stageSingleUseCode();
  if (!redeem) {
    return notRun("approved-unused-single-use-code", "No approved unused code for one read window.");
  }
  const opened = await decidingRun(redeem);
  const token = object(opened.body).access_token;
  if (opened.status !== 200 || typeof token !== "string" || (await read(token)) !== 200) {
    return notRun("usable-first-single-use-window", "No first redemption and usable single-use window.");
  }
  if (!(await restart())) return notRun("restart-budget", "Remaining time for the single-use restart and verified hand-back.");
  // Core 7 (single_use): the window "does not limit the client to one request". The token the first redemption issued
  // may still read until the window ends, so a read after the restart is not judged. What must survive the kill is the
  // consumption itself: the AS recorded it before it answered, so the same code cannot open a second window.
  const reread = await read(token);
  const second = await decidingRun(redeem);
  if (tokenDecision(second.status, second.body) === "issued") {
    return fail("The authorization code redeemed before the process was killed was redeemed again after it started.");
  }
  return tokenDecision(second.status, second.body) === "refused"
    ? pass(`After the process was killed and started again the code that opened the single-use window was refused; the window's own token read ${reread}, which Core allows until the window ends (HTTP ${second.status}).`)
    : undecided("The second redemption after the restart gave no decoded refusal.");
}

export const OWNER_DURABILITY_CASES = [unavailableHistory, recordedBeforeDisclosure] as const satisfies readonly FamilyCase<"tokens">[];
