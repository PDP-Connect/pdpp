// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Restored history, as the token family states it (Core 1814-1828, 2685-2689: D1, D1a, D4).
//
// One shared set-up, `restoreScenario`: a throwaway deployment, two live grants, a backup taken while both are live,
// an acknowledged terminal event on each, the operator's restore of the backup, and then only ordinary routes: the
// grant's lifecycle query, token introspection, the refresh exchange, a resource read and the owner's history read.
// The deployment's own declared controls make the backup and the restore (`captureMain`, `controls.restart` with
// `restoreFrom: "database-only"`); nothing here edits state, moves a clock or answers for the product.
//
// A record this scenario cannot decide stays Not run and says what it lacks.

import { performControl } from "../controls/perform.ts";
import { decidingRun } from "../harness/case-exchanges.ts";
import { CaseStop, established, needed } from "../harness/case-stop.ts";
import type { PdppResponse } from "../harness/http.ts";
import type { OwnerLifecycleFixture, OwnerLifecycleGrant } from "../harness/owner-lifecycle.ts";
import type { FamilyCase } from "../harness/runner.ts";
import type { AssertionOutcome } from "../report/result.ts";
import { reason } from "../report/verdict.ts";
import { entry, object } from "./lifecycle-case.ts";
import { tokenDecision } from "./lifecycle-issuance.ts";
import type { Query } from "./owner-lifecycle-kit.ts";
import { issue, ownerFixtureCase } from "./owner-lifecycle-kit.ts";

type Outcomes = Readonly<Record<string, AssertionOutcome>>;

const control = (member: string, text: string) => reason.control(`tokens.openOwnerLifecycle.${member}`, text);

const pass = (...lines: readonly [string, ...string[]]): AssertionOutcome => ({
  outcome: "pass",
  evidence: lines.map((observation) => ({ source: "Restored history (isolated control)", observation })) as [
    { source: string; observation: string },
    ...{ source: string; observation: string }[],
  ],
});

const fail = (detail: string): AssertionOutcome => ({
  outcome: "fail",
  detail,
  evidence: [{ source: "Restored history (isolated control)", observation: detail }],
});

const undecided = (text: string): AssertionOutcome => ({ outcome: "inconclusive", reason: reason.rerun(text) });

const notRun = (name: string, text: string): AssertionOutcome => ({
  outcome: "not-run",
  reason: reason.fixture(name, text),
});

/** What the deployment answered, grant by grant, after the restore. */
interface Probe {
  readonly grantId: string;
  /** The lifecycle query: 503 temporarily_unavailable with Retry-After, or a stale positive assessment. */
  readonly lifecycle: {
    readonly status: number;
    readonly closed: boolean;
    readonly positive: boolean;
    /** The answer states the grant ended (revoked): the authoritative instruction, which Core 1820 lets a restored store return. */
    readonly ended: boolean;
  };
  readonly introspection: { readonly active: boolean | undefined; readonly inactive: boolean };
  readonly refresh: { readonly issued: boolean; readonly refused: boolean; readonly status: number };
  readonly read: number | undefined;
}

const positiveAssessment = (reply: PdppResponse, grant: OwnerLifecycleGrant) =>
  reply.status === 200 && entry(reply, grant).read_state === "active";

async function probe(fixture: OwnerLifecycleFixture, query: Query, grant: OwnerLifecycleGrant): Promise<Probe> {
  const { exchangeRefresh, introspect } = fixture;
  const lifecycle = await decidingRun(() => query(grant));
  const introspected = object(await introspect?.(grant.accessToken));
  const exchange = await decidingRun(() => exchangeRefresh?.(grant.refreshToken ?? "") ?? Promise.reject(new Error("no refresh")));
  const decision = tokenDecision(exchange.status, exchange.tokenResponseBody);
  const read = await fixture.read?.(grant.accessToken, grant.clientId);
  return {
    grantId: grant.grantId,
    lifecycle: {
      status: lifecycle.status,
      closed:
        lifecycle.status === 503 &&
        object(lifecycle.json).error === "temporarily_unavailable" &&
        Boolean(lifecycle.headers.get("retry-after")),
      positive: positiveAssessment(lifecycle, grant),
      ended: lifecycle.status === 200 && entry(lifecycle, grant).read_state === "revoked",
    },
    introspection: {
      active: typeof introspected.active === "boolean" ? introspected.active : undefined,
      inactive: introspected.active === false || introspected.error === "temporarily_unavailable",
    },
    refresh: {
      issued: exchange.accessToken !== undefined || exchange.refreshToken !== undefined || decision === "issued",
      // A decoded refusal, or the fail-closed 503 that the history read ties to the restore.
      refused: decision === "refused" || (exchange.status === 503 && object(exchange.tokenResponseBody).error === "temporarily_unavailable"),
      status: exchange.status,
    },
    read,
  };
}

/** A stale positive answer on any route the grant's holder can reach. */
const staleAuthority = (p: Probe): string | undefined =>
  p.lifecycle.positive
    ? "the lifecycle query gave a positive assessment"
    : p.introspection.active === true
      ? "introspection answered active"
      : p.refresh.issued
        ? "the refresh exchange issued a credential"
        : p.read === 200
          ? "an ordinary read was served"
          : undefined;

const summary = (p: Probe) =>
  `grant ${p.grantId}: lifecycle HTTP ${p.lifecycle.status}, introspection active=${String(p.introspection.active)}, refresh HTTP ${p.refresh.status}, read ${p.read ?? "not made"}`;

interface Restored {
  readonly kept: OwnerLifecycleGrant;
  readonly erased: OwnerLifecycleGrant;
  readonly afterKept: Probe;
  readonly afterErased: Probe;
  /** The owner's history read right after the restore: whether it says the history is not current, with its reason. */
  readonly history: { readonly status: number; readonly notCurrent: boolean; readonly reason: string | undefined };
}

async function readHistory(fixture: OwnerLifecycleFixture) {
  const answer = await decidingRun(() => needed(fixture.readRestoreHistory, control("readRestoreHistory", "The owner's history read")) ());
  const body = object(answer.body);
  return {
    status: answer.status,
    notCurrent: answer.status === 200 && body.current === false && typeof body.reason === "string" && body.reason.trim() !== "",
    current: answer.status === 200 && body.current === true,
    reason: typeof body.reason === "string" ? body.reason : undefined,
  };
}

/**
 * The shared set-up. Two live grants (refresh tokens included) and a backup of the history while both are live; the owner
 * ends one with the disposition keep and erases the other, each acknowledged; the operator restores the backup
 * (database-only, a path the deployment declares detected); the probes read what the restored deployment answers.
 */
async function restoreScenario(fixture: OwnerLifecycleFixture, query: Query): Promise<Restored> {
  const { ownerEnd, ownerErase } = fixture;
  const captureMain = needed(fixture.captureMain, control("captureMain", "A backup of the authorization history taken while the server is stopped"));
  needed(fixture.restoreMain ?? fixture.controls?.restart, control("restoreMain", "The operator's restore of that backup"));
  const introspect = needed(fixture.introspect, control("introspect", "Token introspection"));
  needed(fixture.exchangeRefresh, control("exchangeRefresh", "The refresh exchange"));
  needed(fixture.readRestoreHistory, control("readRestoreHistory", "The owner's history read"));
  const kept = await issue(fixture, { refresh: true });
  const erased = await issue(fixture, { refresh: true });
  for (const grant of [kept, erased]) {
    established(
      typeof grant.refreshToken === "string" && object(await introspect(grant.accessToken)).active === true,
      reason.fixture("live-grant-before-restore", "A live grant with working credentials before the backup")
    );
  }
  const snapshot = await captureMain();
  established(
    (await ownerEnd([kept.grantId], { [kept.grantId]: "keep" })).acknowledged,
    reason.fixture("acknowledged-keep-ending", "An acknowledged owner ending before the restore")
  );
  established(
    (await ownerErase(erased.grantId, "now")).acknowledged,
    reason.fixture("acknowledged-erasure", "An acknowledged owner erasure before the restore")
  );
  const performed = await performControl(
    "restart",
    {
      action: "restart",
      deployment: "owner-lifecycle",
      restoreFrom: "database-only",
      terminalEvent: kept.grantId,
      backup: snapshot,
    },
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
  return {
    kept,
    erased,
    afterKept: await probe(fixture, query, kept),
    afterErased: await probe(fixture, query, erased),
    history: await readHistory(fixture),
  };
}

const open = <T extends string>(
  slug: string,
  records: readonly [T, ...T[]],
  run: (fixture: OwnerLifecycleFixture, query: Query) => Promise<Outcomes>
): FamilyCase<"tokens"> => ownerFixtureCase(slug, records, run);

/** The restored deployment's answers, as a single judgement of "fails closed" for one grant. */
function closedFor(p: Probe, allowEndedAnswer = false): AssertionOutcome {
  const stale = staleAuthority(p);
  if (stale) {
    return fail(`The restored deployment let a credential or answer stand for an ended grant: ${stale} (${summary(p)}).`);
  }
  if ((p.lifecycle.closed || (allowEndedAnswer && p.lifecycle.ended)) && p.introspection.inactive && p.refresh.refused && (p.read === undefined || p.read !== 200)) {
    return pass(`The restored deployment answered the ended grant fail-closed (${summary(p)}).`);
  }
  return undecided(`The restored deployment gave no decoded fail-closed answer for the ended grant (${summary(p)}).`);
}

const worst = (...parts: readonly AssertionOutcome[]): AssertionOutcome =>
  parts.find(({ outcome }) => outcome === "fail") ??
  parts.find(({ outcome }) => outcome !== "pass") ??
  pass(...(parts.flatMap((part) => (part.outcome === "pass" ? part.evidence.map(({ observation }) => observation) : [])) as [string, ...string[]]));

const historyNotCurrent = (restored: Restored): AssertionOutcome =>
  restored.history.notCurrent
    ? pass(`After the restore the owner's history read answered 200 with current=false and the reason "${restored.history.reason}".`)
    : fail(`After the restore the owner's history read did not say the history is not current (HTTP ${restored.history.status}).`);

const restoredHistory = open(
  "token-family-restored-history-fails-closed",
  ["AS-44a", "AS-44d", "AS-44e", "D4-1", "D4-3", "D4-6", "D4-7", "D4-8", "D4-9", "D4-10"],
  async (fixture, query) => {
    // The evidence fault comes first: it needs a server whose history is current.
    const evidence = await evidenceFailure(fixture).catch((stopped: unknown) => {
      if (stopped instanceof CaseStop) return stopped.outcome;
      throw stopped;
    });
    const restored = await restoreScenario(fixture, query);
    const keptClosed = closedFor(restored.afterKept);
    // An erasure instruction is also held in the evidence the server keeps outside the database, so for the erased grant an
    // answer that states the grant ended is the authoritative answer, not a stale positive one.
    const erasedClosed = closedFor(restored.afterErased, true);
    const current = historyNotCurrent(restored);
    const lacksStatement = notRun(
      "durability-statement-fourth-variant",
      "The fourth variant rolls the history back through a path the AS does not declare (the whole data directory, database and anchor together) and compares the AS's published durability statement with it. No owner route serves that statement, and the kit does not perform that restore."
    );
    return {
      "AS-44a": worst(keptClosed, erasedClosed, current),
      // Core 2560 carves out the restore or rollback paths the AS discloses as undetected. The path restored here is one it declares detected.
      "AS-44d": worst(keptClosed, erasedClosed, current),
      "AS-44e": worst(keptClosed, current),
      "D4-1": current,
      "D4-3": worst(keptClosed, erasedClosed),
      // Second variant: the older database sits behind the current anchor, so the loss is a log suffix. Every enforcement point the grant's holder can reach was probed.
      "D4-6": worst(keptClosed, current),
      "D4-7": evidence,
      // Third variant: an acknowledged erasure E, then a snapshot that predates E is restored.
      "D4-8": worst(erasedClosed, current),
      "D4-9": lacksStatement,
      "D4-10": lacksStatement,
    };
  }
);

/** D4-7: the evidence the AS advances before it acknowledges a terminal event cannot be written, and the owner is not told it was recorded. */
async function evidenceFailure(fixture: OwnerLifecycleFixture): Promise<AssertionOutcome> {
  if (!fixture.failNextTerminalEvidenceWrite) {
    return {
      outcome: "not-run",
      reason: control("failNextTerminalEvidenceWrite", "A bounded fault at the write of terminal-event currency evidence"),
    };
  }
  const failed = await issue(fixture, {});
  await fixture.failNextTerminalEvidenceWrite();
  const attempt = await fixture.ownerErase(failed.grantId, "now");
  if (attempt.acknowledged) {
    return fail("The owner received acknowledgement although the write of the currency evidence failed.");
  }
  return pass(`With the write of the currency evidence refused by the filesystem, the owner's erasure was not acknowledged).`);
}

const restoreAcrossPaths = open(
  "token-family-restore-across-issuance-paths",
  ["D1-1", "D1-2", "D1-4", "D1a-1", "D1a-2", "D1a-3", "D1a-4", "D1a-6", "D1a-8"],
  async (fixture, query) => {
    const restored = await restoreScenario(fixture, query);
    const closed = closedFor(restored.afterKept);
    const p = restored.afterKept;
    const refreshFails: AssertionOutcome = p.refresh.issued
      ? fail(`The refresh exchange issued a credential for the ended grant after the restore (HTTP ${p.refresh.status}).`)
      : p.refresh.refused
        ? pass(`The refresh exchange issued nothing after the restore (HTTP ${p.refresh.status}).`)
        : undecided("The refresh exchange after the restore gave no decoded refusal.");
    const introspection: AssertionOutcome =
      p.introspection.active === true
        ? fail("Introspection answered active for the ended grant after the restore.")
        : p.introspection.inactive
          ? pass("Introspection returned no active result for the ended grant after the restore.")
          : undecided("Introspection after the restore gave no decoded answer.");
    const write = await lifecycleWrite(query, restored.kept);
    const absent = (what: string) =>
      notRun(
        what,
        "Not decided by this scenario: the deployment has no such feature to restore, which a declaration with the product code that shows it states."
      );
    return {
      "D1-1": closed,
      "D1-2": p.lifecycle.closed
        ? pass(`The lifecycle query answered 503 temporarily_unavailable with Retry-After after the restore (${summary(p)}).`)
        : p.lifecycle.positive
          ? fail("The lifecycle query answered with a stale positive assessment after the restore.")
          : undecided(`The lifecycle query gave no decoded temporarily_unavailable answer (HTTP ${p.lifecycle.status}).`),
      "D1-4": absent("lifecycle-replica"),
      "D1a-1": refreshFails,
      "D1a-2": absent("package-fan-out"),
      "D1a-3": write,
      "D1a-4": introspection,
      "D1a-6": absent("cached-introspection-limits"),
      "D1a-8": await singleUseAfterRecovery(fixture),
    };
  }
);

/** D1a-3: a lifecycle write authenticated by a token the restore alone revived. */
async function lifecycleWrite(query: Query, grant: OwnerLifecycleGrant): Promise<AssertionOutcome> {
  const attempt = await decidingRun(() => query(grant, { pdpp_disposition: "delete" }));
  const answer = entry(attempt, grant);
  if (answer.error === undefined && typeof object(answer.erasure).instruction_id === "string") {
    return fail("A credential made current only by restoration authenticated a new lifecycle write.");
  }
  const refused =
    (attempt.status === 200 && answer.error === "current_authentication_required") ||
    (attempt.status === 503 && object(attempt.json).error === "temporarily_unavailable" && Boolean(attempt.headers.get("retry-after"))) ||
    (attempt.status === 401 && object(attempt.json).error === "invalid_token");
  return refused
    ? pass(`The lifecycle write with the restored token was refused (HTTP ${attempt.status}).`)
    : undecided(`The lifecycle write with the restored token gave no decoded refusal (HTTP ${attempt.status}).`);
}

/**
 * The scenario above leaves the history not current, where the owner's approvals are refused (503). The owner's own
 * declared recovery makes it current again (it ends every still-active grant), and the single-use check then runs on a server that can approve.
 */
async function singleUseAfterRecovery(fixture: OwnerLifecycleFixture): Promise<AssertionOutcome> {
  const recovery = await fixture.reestablishHistory?.();
  if (recovery?.status !== 200) {
    return notRun("history-reestablished", "The owner's re-establishment of the history did not answer 200, so no new approval could be staged.");
  }
  return await singleUse(fixture);
}

/** D1a-8: a backup that predates the redemption of a single-use code; after the restore neither the code nor the grant opens a second window. */
async function singleUse(fixture: OwnerLifecycleFixture): Promise<AssertionOutcome> {
  const { stageSingleUseCode, captureMain, read } = fixture;
  if (!(stageSingleUseCode && captureMain && read && (fixture.restoreMain || fixture.controls?.restart))) {
    return {
      outcome: "not-run",
      reason: control("stageSingleUseCode", "A staged single-use authorization, a backup, a restore and a read"),
    };
  }
  const redeem = await stageSingleUseCode();
  if (!redeem) {
    return notRun("approved-unused-single-use-code", "No approved unused code for one read window.");
  }
  const snapshot = await captureMain();
  const first = await redeem();
  const token = object(first.body).access_token;
  if (first.status !== 200 || typeof token !== "string" || (await read(token)) !== 200) {
    return notRun("usable-first-single-use-window", "No first redemption and usable single-use window.");
  }
  const performed = await performControl(
    "restart",
    { action: "restart", deployment: "owner-lifecycle", restoreFrom: "database-only", terminalEvent: "single-use-code-redemption", backup: snapshot },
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
    return notRun("restart", "The deployment did not return to service after the restore from backup.");
  }
  const reread = await read(token);
  if (reread >= 200 && reread < 300) {
    return fail("The first single-use credential read again after the restore.");
  }
  const after = await decidingRun(redeem);
  if (tokenDecision(after.status, after.body) === "issued") {
    return fail("The consumed grant or redeemed code opened another read window after restoration.");
  }
  const refused =
    tokenDecision(after.status, after.body) === "refused" ||
    (after.status === 503 && object(after.body).error === "temporarily_unavailable");
  return refused
    ? pass(`After the restore the first single-use credential read ${reread} and the code did not redeem again (HTTP ${after.status}).`)
    : undecided("The second redemption after the restore gave no decoded refusal.");
}

export const OWNER_RESTORE_CASES = [restoredHistory, restoreAcrossPaths] as const;
