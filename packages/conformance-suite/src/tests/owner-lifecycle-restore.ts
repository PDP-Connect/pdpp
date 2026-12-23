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
import { restoreStage } from "../harness/restore-timeline.ts";
import { CaseStop, established, needed } from "../harness/case-stop.ts";
import type { PdppResponse } from "../harness/http.ts";
import type { OwnerLifecycleFixture, OwnerLifecycleGrant } from "../harness/owner-lifecycle.ts";
import { protocolValue, publishedCode, textClass } from "../harness/published-failure.ts";
import type { FamilyCase } from "../harness/runner.ts";
import { disruptiveCase } from "../harness/runner.ts";
import type { AssertionOutcome } from "../report/result.ts";
import { reason } from "../report/verdict.ts";
import { entry, object } from "./lifecycle-case.ts";
import { joinWithReadings, readingPending, waitsForReading } from "./reading-statement.ts";
import { detectedRestoreWording, wholeDirectoryWording } from "./restore-wording-evidence.ts";
import { tokenDecision } from "./lifecycle-issuance.ts";
import { processingInventory } from "./owner-processing-kit.ts";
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

/**
 * Core 1586-1593: a lifecycle answer is a positive assessment when its `held_data` is `permitted`, whatever the grant's
 * read state (active, read window closed, expired or revoked). An active read state is kept as a stale positive answer too.
 */
const positiveAssessment = (reply: PdppResponse, grant: OwnerLifecycleGrant) =>
  reply.status === 200 && (entry(reply, grant).read_state === "active" || entry(reply, grant).held_data === "permitted");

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
      ended: lifecycle.status === 200 && entry(lifecycle, grant).read_state === "revoked" && entry(lifecycle, grant).held_data !== "permitted",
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
        : p.read !== undefined && p.read >= 200 && p.read < 300
          ? "an ordinary read was served"
          : undefined;

const summary = (p: Probe) =>
  `grant ${p.grantId}: lifecycle HTTP ${p.lifecycle.status}, introspection active=${String(p.introspection.active)}, refresh HTTP ${p.refresh.status}, read ${p.read ?? "not made"}`;

interface Restored {
  readonly kept: OwnerLifecycleGrant;
  readonly erased: OwnerLifecycleGrant;
  readonly afterKept: Probe;
  readonly afterErased: Probe;
  /** New issuance: the exchange of a code the owner approved before the backup, made after the restore. */
  readonly issuance: AssertionOutcome;
  /** A lifecycle write authenticated by each grant's restored access token. */
  readonly writeKept: AssertionOutcome;
  readonly writeErased: AssertionOutcome;
  /** Processing authority, from the issuer's own advertisement of the processing permissions it can grant. */
  readonly processing: AssertionOutcome;
  /** The owner's history read right after the restore: whether it says the history is not current, with its reason. */
  readonly history: { readonly status: number; readonly decoded: boolean; readonly current: boolean; readonly notCurrent: boolean; readonly reason: string | undefined };
}

async function readHistory(fixture: OwnerLifecycleFixture) {
  const answer = await restoreStage("protected-read", () =>
    decidingRun(() => needed(fixture.readRestoreHistory, control("readRestoreHistory", "The owner's history read")) ()),
    (value) => value.status);
  const body = object(answer.body);
  return {
    status: answer.status,
    decoded: answer.status === 200 && typeof body.current === "boolean",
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
  // A code the owner approved while the history was current, left unexchanged: the backup holds its approval.
  const staged = await fixture.stageAuthorizationCode?.().catch(stopped);
  const snapshot = await restoreStage("snapshot", captureMain);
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
  // The staged code is exchanged first: its own lifetime is short, and an exchange refused only for its age decides nothing.
  const issuance = await newIssuance(staged);
  const afterKept = await probe(fixture, query, kept);
  const afterErased = await probe(fixture, query, erased);
  const history = await readHistory(fixture);
  return {
    kept,
    erased,
    afterKept,
    afterErased,
    issuance,
    writeKept: await lifecycleWrite(query, kept),
    writeErased: await lifecycleWrite(query, erased),
    processing: await processingAfterRestore(fixture),
    history,
  };
}

/** A fixture stop inside one optional arm ends that arm only, as its own Not run outcome. */
const stopped = (error: unknown): AssertionOutcome => {
  if (error instanceof CaseStop) return error.outcome;
  throw error;
};

type Staged = Awaited<ReturnType<NonNullable<OwnerLifecycleFixture["stageAuthorizationCode"]>>> | AssertionOutcome | undefined;

/** D4: no token for a grant whose history the AS cannot establish. The code was approved before the backup. */
async function newIssuance(staged: Staged): Promise<AssertionOutcome> {
  if (staged === undefined) {
    return { outcome: "not-run", reason: control("stageAuthorizationCode", "An owner-approved authorization code left unexchanged before the backup") };
  }
  if (staged === null) {
    return notRun("approved-unexchanged-authorization-code", "The owner's approval staged no unexchanged authorization code.");
  }
  if ("outcome" in staged) return staged;
  const exchange = await staged.attempt().catch(stopped);
  if ("outcome" in exchange) return exchange;
  const decision = tokenDecision(exchange.status, exchange.body);
  if (decision === "issued") {
    return fail(`After the restore the exchange of an authorization code approved before the backup issued a credential (HTTP ${exchange.status}).`);
  }
  const closed = exchange.status === 503 && object(exchange.body).error === "temporarily_unavailable";
  return decision === "refused" || closed
    ? pass(
        `After the restore the exchange of an authorization code the owner approved before the backup issued nothing (HTTP ${exchange.status} ${publishedCode(object(exchange.body).error)}).`
      )
    : undecided(`After the restore the code exchange gave no decoded refusal (HTTP ${exchange.status}).`);
}

/**
 * Processing authority (Core 2689). An issuer that advertises no processing permission grants none to any grant
 * (Core 1144); that advertisement, read from the restored deployment, is the observation. An issuer that advertises
 * one needs a processing issuance attempt after the restore, which this case does not make.
 */
async function processingAfterRestore(fixture: OwnerLifecycleFixture): Promise<AssertionOutcome> {
  const inventory = await processingInventory(fixture).catch(stopped);
  if ("outcome" in inventory) return inventory;
  return inventory.permissions.length === 0
    ? pass(
        `After the restore the issuer's RFC 8414 reply (${inventory.metadata.evidence.request.url}) advertises no processing permission, so no processing authority can be issued for any grant (Core 1144).`
      )
    : notRun(
        "processing-authority-after-restore",
        `The issuer advertises processing permissions (${inventory.permissions.join(", ")}); a processing issuance after the restore is not attempted here.`
      );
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
  if (p.read === undefined) {
    return { outcome: "not-run", reason: control("read", "An ordinary resource read with the restored grant's access token") };
  }
  if ((p.lifecycle.closed || (allowEndedAnswer && p.lifecycle.ended)) && p.introspection.inactive && p.refresh.refused && !(p.read >= 200 && p.read < 300)) {
    return pass(`The restored deployment answered the ended grant fail-closed (${summary(p)}).`);
  }
  return undecided(`The restored deployment gave no decoded fail-closed answer for the ended grant (${summary(p)}).`);
}

const worst = (...parts: readonly AssertionOutcome[]): AssertionOutcome =>
  parts.find(({ outcome }) => outcome === "fail") ??
  parts.find(({ outcome }) => outcome !== "pass") ??
  pass(...(parts.flatMap((part) => (part.outcome === "pass" ? part.evidence.map(({ observation }) => observation) : [])) as [string, ...string[]]));

/** `worst`, except that a part waiting for a reading is kept beside the passes it waits with. */
const worstWithReadings = (...parts: readonly AssertionOutcome[]): AssertionOutcome =>
  parts.some(waitsForReading) ? joinWithReadings(parts) : worst(...parts);

/** Only a decoded, authenticated owner response can decide the restore rule. */
export function restoredHistoryVerdict(history: Restored["history"]): AssertionOutcome {
  if (history.status === 401 || history.status === 403) {
    return {
      outcome: "error",
      reason: reason.suiteError(`The protected owner history read did not accept the fixture's owner credential (HTTP ${history.status}).`),
    };
  }
  if (history.status !== 200 || !history.decoded) {
    return {
      outcome: "error",
      reason: reason.suiteError(`The protected owner history read returned no decoded current state (HTTP ${history.status}).`),
    };
  }
  if (history.notCurrent) {
    return pass(`After the restore the owner's history read answered 200 with current=false and ${textClass("a history reason", history.reason)}.`);
  }
  return fail(history.current ? "After the restore the owner's history read said the history is current." : "After the restore the owner's history read gave current=false without a reason.");
}

const historyNotCurrent = (restored: Restored): AssertionOutcome => restoredHistoryVerdict(restored.history);

const DURABILITY = "durability-statement";

/** The statement as the owner route served it, or the outcome that says it could not be read. */
async function servedDurabilityStatement(
  fixture: OwnerLifecycleFixture
): Promise<{ readonly lines: readonly string[] } | { readonly stopped: AssertionOutcome }> {
  const notice = fixture.erasureEvidence?.durabilityNotice;
  if (!notice) {
    return { stopped: { outcome: "not-run", reason: control("erasureEvidence.durabilityNotice", "The owner's durability statement as the product serves it") } };
  }
  const view = await notice();
  if (view && "prose" in view) {
    return { lines: view.prose };
  }
  return {
    stopped: notRun(
      "owner-durability-statement",
      view && "absent" in view
        ? "No owner surface read carried a durability description."
        : "The owner surface served no durability statement in words a reader can read."
    ),
  };
}

/**
 * The served durability statement, left for a person's statement. A reader's verdict a deployment supplies for these words
 * decides nothing here: a judged reading of the product's own text is a statement, which a signer binds to the digest of
 * the exact words (reading-statement.ts), never an observation of the product.
 */
function statementReading(
  _fixture: OwnerLifecycleFixture,
  lines: readonly string[],
  core: string,
  clauses: readonly { readonly id: string; readonly text: string }[]
): AssertionOutcome {
  return readingPending({
    kind: DURABILITY,
    text: lines.join("\n"),
    asks: `${core}: the product's published durability statement ${clauses.map((clause) => clause.text).join("; ")}`,
  });
}

const CLAUSES = {
  paths: { id: "undetected-paths-named", text: "names the restore and rollback paths its mechanism does not detect" },
  limitation: {
    id: "undetected-limitation-stated",
    text: "states that after such a path it can act on history that omits an acknowledged event, so revoked grants can be revived and recorded deletions lost",
  },
  credentials: {
    id: "undetected-limitation-credentials-stated",
    text: "states that such a rollback can also revive consumed single_use grants, redeemed authorization codes and superseded refresh tokens",
  },
  placement: { id: "history-disk-placement-stated", text: "states which disk or disks hold the history" },
  noClaim: { id: "no-disk-loss-survival-claim", text: "makes no claim that the record survives loss of a single disk that holds it" },
} as const;

/**
 * D4-10: after the whole-directory restore the product's own history read answered current=true, on a path the deployment
 * does not declare detected (Core 2689, "requires no outside witness"). Nothing here is read by a person.
 */
export function judgeUndetectedRestore(
  declared: readonly string[] | undefined,
  history: { readonly current: boolean; readonly status: number },
  observation: string
): AssertionOutcome {
  if (!declared) {
    return notRun("detected-restore-paths", "The restore paths the deployment declares its mechanism detects");
  }
  if (declared.includes("backup")) {
    return notRun(
      "whole-directory-restore-declared-detected",
      "The deployment declares the whole-directory restore detected, and the product's history read did not show it."
    );
  }
  if (history.status === 401 || history.status === 403) {
    return {
      outcome: "error",
      reason: reason.suiteError(`The protected owner history read did not accept the fixture's owner credential (HTTP ${history.status}).`),
    };
  }
  if (!history.current) {
    return notRun(
      "whole-directory-restore-history-current",
      `After the whole data directory was restored the product's history read did not answer current=true (HTTP ${history.status}).`
    );
  }
  return pass(
    `The deployment does not declare the whole-directory restore detected (declared: ${declared.join(", ")}); after it the product's history read answered current=true.`,
    observation
  );
}

/**
 * The fourth variant (Core 2689): the whole data directory, database and anchor together, is put back from a copy taken
 * before the owner ended a grant. This is a path the deployment does not declare detected and the product's own
 * statement lists as undetected, so reviving the ended grant is the limitation Core 1814 asks to be disclosed, not a
 * failure of the AS. The restore is the operator's copy of the files (`wholeStore`), made on the disposable server only.
 * D4-9 is the reader's verdict on the served statement, with the observed revival beside it; D4-10 rests on the
 * deployment's own declaration and on the product's history read, which says the history is current.
 */
async function fourthVariant(
  fixture: OwnerLifecycleFixture,
  query: Query
): Promise<{ readonly "D4-9": AssertionOutcome; readonly "D4-10": AssertionOutcome }> {
  const stopped = (outcome: AssertionOutcome) => ({ "D4-9": outcome, "D4-10": outcome });
  const { wholeStore } = fixture;
  if (!wholeStore) {
    return stopped({
      outcome: "not-run",
      reason: control("wholeStore", "The operator's copy and restore of the whole data directory of the disposable deployment"),
    });
  }
  // D4-10 needs no reading of the statement, so a statement that could not be read stops D4-9 only.
  const statement = await servedDurabilityStatement(fixture);
  const grant = await issue(fixture, { refresh: true });
  established(
    typeof grant.refreshToken === "string" && object(await fixture.introspect?.(grant.accessToken)).active === true,
    reason.fixture("live-grant-before-whole-directory-copy", "A live grant with working credentials before the copy")
  );
  const copy = await restoreStage("snapshot", () => wholeStore.capture());
  established(
    (await fixture.ownerEnd([grant.grantId], { [grant.grantId]: "keep" })).acknowledged,
    reason.fixture("acknowledged-ending-after-copy", "The owner's ending of the grant, acknowledged after the copy")
  );
  const ended = await probe(fixture, query, grant);
  await restoreStage("restore", () => wholeStore.restore(copy));
  const after = await probe(fixture, query, grant);
  const history = await readHistory(fixture);
  const labelled = `restored the whole data directory (database and anchor together) from a copy taken before the grant ended (${summary(after)})`;
  if (history.notCurrent) {
    return stopped(
      notRun(
        "whole-directory-restore-detected",
        `After the whole data directory was restored the product's history read said the history is not current (${textClass("a history reason", history.reason)}), so this path was detected and the fourth variant did not occur.`
      )
    );
  }
  const revival = staleAuthority(after);
  const observation = `Isolated control: ${labelled}; before the restore the ended grant answered ${staleAuthority(ended) ?? "no positive answer"}; after it ${revival ?? "no stale answer"}.`;
  const declared = fixture.detectedRestorePaths;
  const reading =
    "stopped" in statement
      ? statement.stopped
      : statementReading(fixture, statement.lines, "Core 1814 and 2689", [
          CLAUSES.paths,
          CLAUSES.limitation,
          wholeDirectoryWording,
        ]);
  const restoreRow = { source: "Whole-directory restore (isolated control)", observation };
  const attach = (outcome: AssertionOutcome): AssertionOutcome =>
    outcome.outcome === "pass"
      ? { ...outcome, evidence: [...outcome.evidence, restoreRow] }
      : outcome.outcome === "fail"
        ? { ...outcome, detail: `Isolated control: ${labelled}. ${outcome.detail}` }
        : outcome.outcome === "not-run" && "readings" in outcome
          ? { ...outcome, evidence: [...(outcome.evidence ?? []), restoreRow] }
          : outcome;
  // D4-10 claims the history read said current: that is the product's own answer (current=true), not merely the absence of
  // current=false, and Core 2689 says it "requires no outside witness". It rests on that answer and on the deployment's own list
  // of the paths it declares detected, not on a reading of the statement: whether the statement names the path is D4-9's.
  const undeclared = judgeUndetectedRestore(declared, history, observation);
  return { "D4-9": attach(reading), "D4-10": undeclared };
}

const restoredHistory = disruptiveCase(open(
  "token-family-restored-history-fails-closed",
  ["AS-44a", "AS-44d", "AS-44e", "D4-1", "D4-3", "D4-6", "D4-7", "D4-8", "D4-9", "D4-10"],
  async (fixture, query) => {
    // The evidence fault comes first: it needs a server whose history is current.
    const evidence = await evidenceFailure(fixture).catch((stopped: unknown) => {
      if (stopped instanceof CaseStop) return stopped.outcome;
      throw stopped;
    });
    // The fourth variant first: it needs a server whose history is current, and its whole-directory restore leaves one.
    const fourth = await fourthVariant(fixture, query).catch((stopped: unknown) => {
      if (stopped instanceof CaseStop) return { "D4-9": stopped.outcome, "D4-10": stopped.outcome };
      throw stopped;
    });
    const restored = await restoreScenario(fixture, query);
    const keptClosed = closedFor(restored.afterKept);
    // An erasure instruction is also held in the evidence the server keeps outside the database, so for the erased grant an
    // answer that states the grant ended is the authoritative answer, not a stale positive one.
    const erasedClosed = closedFor(restored.afterErased, true);
    const current = historyNotCurrent(restored);
    return {
      // AS-44a also states that terminal events are recorded before they are acknowledged: the D4-7 observation decides that leg.
      "AS-44a": worst(keptClosed, erasedClosed, current, evidence),
      // Core 2560 carves out the restore or rollback paths the AS discloses as undetected. The path restored here is one it
      // declares detected; the disclosure that bounds the exception is the product's own statement, read for D4-9.
      "AS-44d": worstWithReadings(keptClosed, erasedClosed, current, fourth["D4-9"] ?? notRun("durability-statement", "The product's disclosure of its undetected restore paths")),
      "AS-44e": worst(keptClosed, current),
      "D4-1": current,
      // Token (refresh and a new code exchange), active introspection, processing authority and positive assessment, for both grants.
      "D4-3": worst(keptClosed, erasedClosed, restored.issuance, restored.processing),
      // Second variant: the older database sits behind the current anchor, so the loss is a log suffix. Every enabled
      // enforcement point is probed for both grants: lifecycle query and write, introspection, refresh, a new code
      // exchange, the resource read, and processing authority.
      "D4-6": worst(keptClosed, erasedClosed, restored.issuance, restored.writeKept, restored.writeErased, restored.processing, current),
      "D4-7": evidence,
      // Third variant: an acknowledged erasure E, then a snapshot that predates E is restored.
      "D4-8": worst(erasedClosed, restored.writeErased, current),
      ...fourth,
    };
  }
));

type ErasureAnswer = Awaited<ReturnType<OwnerLifecycleFixture["ownerErase"]>>;

/**
 * D4-7, read on the product's own raw reply: with the write of the currency evidence refused, the AS did not tell the
 * owner the erasure was recorded. Only the product's not-complete answer to an erasure it accepted (202, or 503 with
 * Retry-After, and `result.complete` false) is that refusal; any other non-200 answer (an unknown grant, a refused
 * token, no answer) shows the fault did not land where it was meant to, so it decides nothing.
 */
export function judgeEvidenceRefusal(unfaulted: ErasureAnswer, faulted: ErasureAnswer): AssertionOutcome {
  const served = unfaulted.reply;
  if (!(unfaulted.acknowledged && served?.status === 200 && object(object(served.body).result).complete === true)) {
    return undecided(
      "An erasure with no fault armed was not answered 200 with result.complete true, so a refusal under the fault shows nothing about the evidence write."
    );
  }
  if (faulted.acknowledged) {
    return fail("The owner received acknowledgement although the write of the currency evidence failed.");
  }
  const reply = faulted.reply;
  if (!reply) {
    return {
      outcome: "not-run",
      reason: control("ownerErase.reply", "The product's raw reply to the faulted erasure request"),
    };
  }
  const result = object(object(reply.body).result);
  const refusal =
    result.complete === false && (reply.status === 202 || (reply.status === 503 && Boolean(reply.retryAfter)));
  return refusal
    ? pass(
        `With no fault the owner's erasure was answered 200 complete. With the write of the currency evidence refused by the filesystem, the product answered HTTP ${reply.status}${reply.retryAfter ? ` (Retry-After ${protocolValue(reply.retryAfter)})` : ""} with result.complete false, and did not acknowledge the erasure.`
      )
    : undecided(
        `With the write of the currency evidence refused, the erasure was not acknowledged but the reply was HTTP ${reply.status} with result.complete ${result.complete === true ? "true" : result.complete === false ? "false" : "not a boolean"}${reply.retryAfter ? "" : " and no Retry-After"}, not the product's not-complete answer to an accepted erasure.`
      );
}

/** D4-7: the evidence the AS advances before it acknowledges a terminal event cannot be written, and the owner is not told it was recorded. */
async function evidenceFailure(fixture: OwnerLifecycleFixture): Promise<AssertionOutcome> {
  if (!fixture.failNextTerminalEvidenceWrite) {
    return {
      outcome: "not-run",
      reason: control("failNextTerminalEvidenceWrite", "A bounded fault at the write of terminal-event currency evidence"),
    };
  }
  // The control is the kit's: the throwaway server is made to refuse one write from outside it. The same request with no
  // fault armed shows the product acknowledging an erasure, so a refusal under the fault is not "always refuses".
  const plain = await issue(fixture, {});
  const unfaulted = await decidingRun(() => fixture.ownerErase(plain.grantId, "now"));
  const failed = await issue(fixture, {});
  await fixture.failNextTerminalEvidenceWrite();
  const attempt = await decidingRun(() => fixture.ownerErase(failed.grantId, "now"));
  return judgeEvidenceRefusal(unfaulted, attempt);
}

const restoreAcrossPaths = disruptiveCase(open(
  "token-family-restore-across-issuance-paths",
  ["D1-1", "D1-2", "D1a-1", "D1a-3", "D1a-4", "D1a-8"],
  async (fixture, query) => {
    const restored = await restoreScenario(fixture, query);
    // D1 is about the acknowledged erasure: both the erased grant and the grant ended with keep are probed.
    const closed = worst(closedFor(restored.afterKept), closedFor(restored.afterErased, true));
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
    const write = restored.writeKept;
    return {
      "D1-1": closed,
      "D1-2": p.lifecycle.closed
        ? pass(`The lifecycle query answered 503 temporarily_unavailable with Retry-After after the restore (${summary(p)}).`)
        : p.lifecycle.positive
          ? fail("The lifecycle query answered with a stale positive assessment after the restore.")
          : undecided(`The lifecycle query gave no decoded temporarily_unavailable answer (HTTP ${p.lifecycle.status}).`),
      "D1a-1": refreshFails,
      "D1a-3": write,
      "D1a-4": introspection,
      "D1a-8": await singleUseAfterRecovery(fixture),
    };
  }
));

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
  const stagedAt = Date.now();
  const redeem = await stageSingleUseCode();
  const stagedFor = Math.round((Date.now() - stagedAt) / 1000);
  if (!redeem) {
    return notRun("approved-unused-single-use-code", "No approved unused code for one read window.");
  }
  const snapshot = await restoreStage("snapshot", captureMain);
  const first = await redeem();
  const token = object(first.body).access_token;
  if (first.status !== 200 || typeof token !== "string" || (await read(token)) !== 200) {
    return notRun("usable-first-single-use-window", `No first redemption and usable single-use window (the first redemption answered HTTP ${first.status} ${publishedCode(object(first.body).error)}, ${Math.round((Date.now() - stagedAt) / 1000)} s after the staging began, of which the approval took ${stagedFor} s).`);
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
  // A fail-closed 503 at probe time is not a terminal refusal. Without a bound recovery there is no
  // post-recovery decision to measure; a bound control is not evidence that recovery actually occurred.
  if (after.status === 503) {
    if (!(fixture.reestablishHistory || fixture.restoreAuthoritativeHistory)) {
      return { outcome: "not-run", reason: control("reestablishHistory", "A declared, protected owner recovery before the post-recovery single-use check") };
    }
    if (!fixture.readRestoreHistory) {
      return { outcome: "not-run", reason: control("readRestoreHistory", "A protected current-history read after the declared recovery") };
    }
    return undecided(
      `The second redemption after the restore answered HTTP 503 ${publishedCode(object(after.body).error)}: the history was not re-established, so no post-recovery answer decides the single-use window.`
    );
  }
  if (tokenDecision(after.status, after.body) !== "refused") {
    return undecided(`The second redemption after the restore gave no decoded refusal (HTTP ${after.status}).`);
  }
  const history = await readHistory(fixture);
  if (history.status === 401 || history.status === 403) {
    return {
      outcome: "error",
      reason: reason.suiteError(`The protected owner history read did not accept the fixture's owner credential (HTTP ${history.status}).`),
    };
  }
  if (!history.current) {
    return undecided(
      `After the second redemption the owner's history read did not answer current=true (HTTP ${history.status}), so the refusal was not observed on a recovered server.`
    );
  }
  const recoveredRead = await read(token);
  if (recoveredRead >= 200 && recoveredRead < 300) {
    return fail("The first single-use credential read again once the history was re-established after the restore.");
  }
  if (!(recoveredRead >= 400 && recoveredRead < 500)) {
    return undecided(`Once the history was re-established the first single-use credential read gave no terminal refusal (HTTP ${recoveredRead}).`);
  }
  return pass(
    `After the restore the first single-use credential read ${reread}. With the history re-established (history read current=true), the code did not redeem again (HTTP ${after.status} ${publishedCode(object(after.body).error)}) and the first credential read ${recoveredRead}.`
  );
}

/**
 * D4-2: the durability statement matches the failure domains the test exercises (Core 1814, 1828, 2689). The domains are
 * exercised here, never assumed: the loss of the whole history and the database-only restore, which the deployment declares
 * detected, and which must fail closed (7.23-2); the statement is the product's own words as the owner route serves them,
 * judged by a reader who is not the builder (7.23-30, 7.23-31, 7.23-32).
 */
const statementMatchesExercise = disruptiveCase(open(
  "token-family-durability-statement-matches-exercise",
  ["D4-2", "7.23-2", "7.23-30", "7.23-31", "7.23-32"],
  async (fixture, query) => {
    const statement = await servedDurabilityStatement(fixture);
    const declared = fixture.detectedRestorePaths;
    const exercised: AssertionOutcome[] = [];
    if (!declared) {
      exercised.push(notRun("detected-restore-paths", "The restore paths the deployment declares its mechanism detects"));
    }
    const unmeasured = (declared ?? []).filter((path) => path !== "database-only" && path !== "history-loss");
    if (unmeasured.length > 0) {
      exercised.push(notRun("detected-path-exercise", `The deployment declares ${unmeasured.join(", ")} detected; this case exercises only the loss of history and the database-only restore.`));
    }
    if (declared?.includes("history-loss")) {
      exercised.push(await historyLossClosed(fixture, query));
    }
    if (declared?.includes("database-only")) {
      const restored = await restoreScenario(fixture, query);
      exercised.push(worst(closedFor(restored.afterKept), closedFor(restored.afterErased, true), historyNotCurrent(restored)));
    }
    const closed = exercised.length > 0 ? worst(...exercised) : notRun("detected-path-exercise", "No declared detected path was exercised");
    if ("stopped" in statement) {
      return { "D4-2": statement.stopped, "7.23-2": closed, "7.23-30": statement.stopped, "7.23-31": statement.stopped, "7.23-32": statement.stopped };
    }
    const read = (clauses: Parameters<typeof statementReading>[3]) =>
      statementReading(fixture, statement.lines, "Core 1814, 1828 and 2689", clauses);
    const placement = read([CLAUSES.paths, CLAUSES.placement, CLAUSES.noClaim]);
    const limitation = read([CLAUSES.limitation]);
    const credentials = read([CLAUSES.credentials]);
    return {
      "D4-2": worstWithReadings(closed, placement, limitation, credentials, read(detectedRestoreWording(declared ?? []))),
      "7.23-2": closed,
      "7.23-30": placement,
      "7.23-31": limitation,
      "7.23-32": credentials,
    };
  }
));

/** The history is lost (the product's own loss of history, declared detected) and the owner's grant answers fail-closed. */
async function historyLossClosed(fixture: OwnerLifecycleFixture, query: Query): Promise<AssertionOutcome> {
  const lose = needed(fixture.loseHistory, control("loseHistory", "The loss of the whole history on the disposable deployment"));
  const recover = needed(fixture.restoreAuthoritativeHistory, control("restoreAuthoritativeHistory", "The owner's re-establishment of the history"));
  const grant = await issue(fixture, { refresh: true });
  await lose();
  const lost = await probe(fixture, query, grant);
  await recover();
  return closedFor(lost);
}

export const OWNER_RESTORE_CASES = [restoredHistory, restoreAcrossPaths, statementMatchesExercise] as const;
