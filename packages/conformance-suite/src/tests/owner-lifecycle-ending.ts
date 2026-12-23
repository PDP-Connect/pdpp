// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { isDeepStrictEqual } from "node:util";
import { redactCredentials } from "../harness/adapter.ts";
import { decidingRun } from "../harness/case-exchanges.ts";
import { CaseStop } from "../harness/case-stop.ts";
import type { PdppResponse } from "../harness/http.ts";
import { publishedCode, textClass } from "../harness/published-failure.ts";
import type { FamilyCase } from "../harness/runner.ts";
import type { LifecycleDisposition, LifecycleGrantFixture } from "../harness/lifecycle-deployment.ts";
import type { OwnerEndingSurface, OwnerHistoryFixture } from "../harness/owner-lifecycle.ts";
import type { AssertionOutcome } from "../report/result.ts";
import { INPUT, reason } from "../report/verdict.ts";
import { SECURITY_ENDING_DECLARED_NOT_OBSERVED, securityEndingDecision } from "../requirements/applicability.ts";
import { expectedEffect, isLiveRoleObserved, keepTermsShown, quotedKeepConflict, retentionLimitShown } from "./owner-keep-terms.ts";
import {
  answer,
  available,
  body,
  decodedAnswer,
  decodedOwner,
  hasChoices,
  immediateClocks,
  instruction,
  issue,
  issuedArtifact,
  joinOwnerOutcomes,
  list,
  MINUTE,
  needOwnerEvidence,
  object,
  observed,
  ownerCase,
  ownerRow,
  recover,
  refusedRead,
  stage,
  status,
  successfulRead,
  unboundCapture,
  undeclaredView,
} from "./owner-lifecycle-kit.ts";
import { endsWithWindow, windowClosed } from "./lifecycle-case.ts";
import { deleteNotice, deleteNoticeReviewed, outageWarning } from "./owner-notice-observation.ts";
import { extraGrantsSetupError, freshEndingClientLabel } from "./owner-ending-scope.ts";
import { joinWithReadings, withoutReading } from "./reading-statement.ts";
import {
  absentProcessingArm,
  acquiredRecord,
  openOwnerProcessing,
  processingAuthority,
  processingBinding,
  processingGrant,
  processingInventory,
  successfulAuthority,
} from "./owner-processing-kit.ts";

async function ownerProcessingControls(
  fixture: OwnerHistoryFixture,
  acquisition?: LifecycleGrantFixture
): Promise<
  | {
      readonly grants: string[];
      readonly authorities: {
        readonly expiresAt: number;
        readonly cessationMs: number;
        readonly reply: PdppResponse;
      }[];
    }
  | Extract<AssertionOutcome, { outcome: "not-run" | "inconclusive" | "error" }>
> {
  try {
    const { permissions } = await processingInventory(fixture);
    const marker = acquisition && permissions.length > 0 ? await acquiredRecord(fixture, acquisition) : undefined;
    const grants: string[] = [];
    const authorities: { expiresAt: number; cessationMs: number; reply: PdppResponse }[] = [];
    for (const permission of permissions) {
      const profile = await openOwnerProcessing(fixture, permission);
      const grant = await processingGrant(profile);
      grants.push(grant.grantId);
      if (acquisition && marker) {
        const binding = processingBinding(profile, grant, acquisition, marker);
        const issued = await processingAuthority(profile, binding, fixture);
        const { claims } = successfulAuthority(issued);
        authorities.push({
          expiresAt: claims.expiresAt,
          cessationMs: profile.registration.cessationMs,
          reply: issued.reply,
        });
      }
    }
    return { grants, authorities };
  } catch (error) {
    if (!(error instanceof CaseStop)) {
      throw error;
    }
    return error.outcome;
  }
}

const endingSurface = (fixture: OwnerHistoryFixture, kind: "programmatic" | "interactive") =>
  needOwnerEvidence(
    fixture.ownerHistory.endingSurfaces.find((surface) => surface.kind === kind),
    reason.fixture("owner-ending-surface", `An owner ${kind} ending surface`)
  );

const COMPROMISED = /\bcompromis(?:e|ed)\b/iu;
const NOT_COMPROMISED = /(?:not|never) (?:been )?compromised/iu;
function withoutProcessing(outcome: ReturnType<typeof observed>, fixture: OwnerHistoryFixture, lacks: string) {
  if (outcome.outcome !== "pass") {
    return outcome;
  }
  const support = fixture.ownerHistory.captures?.processing;
  if (support?.supported === false && support.source.trim()) {
    return {
      ...outcome,
      evidence: [
        ...outcome.evidence,
        {
          source: redactCredentials(support.source),
          observation:
            "Processing subcase is not applicable under Core 2660 and 2682. The deployment declares no registered and supported processing permission.",
        },
      ],
    } satisfies ReturnType<typeof observed>;
  }
  // Core 2660 accepts claim or metadata evidence: the issuer's observed empty advertisement is enough,
  // unless the deployment contradicts it by declaring processing support.
  return outcome.evidence.includes(absentProcessingArm) && support?.supported !== true
    ? outcome
    : ({ outcome: "not-run", reason: reason.fixture("processing-profile-control", lacks) } as const);
}

const ADVANCE_TO = "control:lifecycleDeployment.open.advanceTo";

/**
 * Closes a single-use window by waiting for the token to expire. A deployment that runs on its real clock and cannot
 * wait that long refuses with the advanceTo control; the case then judges what it can read without the closed window.
 * Any other stop or error still propagates.
 */
async function closeWindow(fixture: OwnerHistoryFixture, at: number): Promise<boolean> {
  try {
    await fixture.advanceTo(at);
    return true;
  } catch (error) {
    if (error instanceof CaseStop && error.outcome.reason.code === ADVANCE_TO) {
      return false;
    }
    throw error;
  }
}

const needsClosedWindow = {
  outcome: "not-run",
  reason: reason.control(
    "lifecycleDeployment.open.advanceTo",
    "A consumed single-use grant, which needs the clock past the token expiry; the product runs on its real clock."
  ),
} as const;

/** What is wrong with one known grant's row in the affected set, in the suite's own words. */
function rosterRowFault(name: string, row: Record<string, unknown>, expected: string | undefined): string[] {
  if (expected === undefined) {
    return [`no role is known for the ${name} grant, because its read state was not observed`];
  }
  if (row.effect === expected) {
    return [];
  }
  const shown = row.effect === "end-grant" || row.effect === "record-disposition" ? `is shown as ${row.effect}` : "is not listed with a known role";
  return [`the ${name} grant ${shown}, expected ${expected}`];
}

/** The access-token lifetime the owner-disconnect case asks its deployment to start with. */
const OWNER_CHOICES_TOKEN_SECONDS = 120;

/**
 * P1-1: the disconnect review lists each named grant and offers keep and delete, neither preselected, on every row it
 * lists. Other grants of the same client (made by earlier cases on a shared server) belong in the affected set too, so the
 * row count is not fixed.
 */
export function offersEveryChoice(response: PdppResponse, grantIds: readonly string[]): boolean {
  const rows = list(body(response).grants);
  return grantIds.every((id) => hasChoices(ownerRow(response, id))) && rows.every(hasChoices);
}

const ownerChoices = ownerCase(
  "owner-disconnect-shows-complete-affected-set",
  ["P1-1", "7.15-11", "7.15-12", "AS-41b"],
  async (fixture, query) => {
    const active = await issue(fixture, { retentionDays: 17 });
    const consumed = await issue(fixture, { accessMode: "single_use" });
    const activeRead = await fixture.ownerHistory.read(active);
    needOwnerEvidence(
      successfulRead(activeRead) && list(body(activeRead).data).length > 0,
      reason.fixture("held-data-under-active-continuous-grant", "Held data under the active continuous grant")
    );
    const consumedRead = await fixture.ownerHistory.read(consumed);
    needOwnerEvidence(
      successfulRead(consumedRead) && list(body(consumedRead).data).length > 0,
      reason.fixture("disclosed-single-use-record", "A disclosed record under the single-use grant")
    );
    const clockMoved = await closeWindow(fixture, consumed.tokenExpiresAt + MINUTE);
    if (clockMoved) {
      const closed = await query(consumed);
      needOwnerEvidence(
        windowClosed(answer(closed, consumed.grantId), consumed, "permitted"),
        reason.fixture("consumed-single-use-grant-with-held-data", "A consumed single-use grant with held data")
      );
    }
    const review = needOwnerEvidence(
      endingSurface(fixture, "interactive").review,
      reason.control("tokens.openOwnerLifecycle.ownerHistory.endingSurfaces.review", "A captured disconnect review")
    );
    const response = await review({ clientId: active.clientId });
    const a = ownerRow(response, active.grantId);
    const b = ownerRow(response, consumed.grantId);
    const allPresent = offersEveryChoice(response, [active.grantId, consumed.grantId]);
    const observedRoster = observed(
      allPresent,
      "Disconnect review offers both grants with no preselected choice",
      [response],
      decodedOwner(response)
    );
    if (!clockMoved) {
      // Core 1566 asks for the complete affected set, which the two live grants already make. The keep terms, delete
      // notice and ended-grant roles below are judged on a consumed grant, which needs the window closed.
      return {
        "P1-1": observedRoster,
        "7.15-11": needsClosedWindow,
        "7.15-12": needsClosedWindow,
        "AS-41b": needsClosedWindow,
      };
    }
    const terms = object(a.keep);
    const activeArtifact = issuedArtifact(fixture, active);
    const consumedArtifact = issuedArtifact(fixture, consumed);
    const unbounded = object(b.keep);
    const keepChecks = activeArtifact && consumedArtifact ? [
      { choice: terms, artifact: activeArtifact.artifact },
      { choice: unbounded, artifact: consumedArtifact.artifact },
    ] : [];
    const allKeepTermsShown = keepChecks.every(({ choice, artifact }) => keepTermsShown(choice, artifact.purpose_code));
    const onlyQuotedConflict = !allKeepTermsShown && keepChecks.every(({ choice, artifact }) =>
      retentionLimitShown(choice.retention, artifact.retention) &&
      (keepTermsShown(choice, artifact.purpose_code) || quotedKeepConflict(choice, artifact.purpose_code))
    );
    const coreReview = {
      "P1-1": observedRoster,
      "7.15-11":
        activeArtifact && consumedArtifact
          ? onlyQuotedConflict && decodedOwner(response)
            ? {
                outcome: "inconclusive" as const,
                reason: reason.rerun("The keep terms contain a quoted example. Read the full owner wording to decide whether the quoted terms apply."),
              }
            : observed(
                allKeepTermsShown && keepChecks.every(({ choice, artifact }) => retentionLimitShown(choice.retention, artifact.retention)),
                "Keep discloses each surviving purpose and the issued retention ceiling or its absence (Core 1576)",
                [activeArtifact.reply, consumedArtifact.reply, response],
                decodedOwner(response)
              )
          : ({
              outcome: "not-run",
              reason: reason.fixture(
                "captured-approved-keep-terms",
                "Captured OAuth token responses for each issued grant and its approved keep terms."
              ),
            } as const),
      "7.15-12":
        undeclaredView([response], "the owner's delete review") ??
        (!decodedOwner(response) || unboundCapture(response)
          ? ({
              outcome: "not-run",
              reason: reason.fixture("bound-owner-delete-review", "A decoded, bound owner delete review."),
            } as const)
          : joinWithReadings([
              await deleteNoticeReviewed(
                a.delete,
                active.grantId,
                await fixture.erasureEvidence?.ownerNotice?.(active.grantId),
                fixture.erasureEvidence?.reviewOwnerDeleteNotice
              ),
              await deleteNoticeReviewed(
                b.delete,
                consumed.grantId,
                await fixture.erasureEvidence?.ownerNotice?.(consumed.grantId),
                fixture.erasureEvidence?.reviewOwnerDeleteNotice
              ),
            ])),
    };
    let ended: LifecycleGrantFixture;
    try {
      ended = await issue(fixture);
    } catch (error) {
      if (!(error instanceof CaseStop)) {
        throw error;
      }
      return { ...coreReview, "AS-41b": error.outcome };
    }
    const earlierRead = await fixture.ownerHistory.read(ended);
    await fixture.ownerEnd([ended.grantId], { [ended.grantId]: "keep" });
    const endedAnswer = await query(ended);
    const processing = await ownerProcessingControls(fixture);
    // The role each grant must have comes from the read state the suite observes for it, not from how it was made.
    // Core 1483: "The end of the window ends read access only." A consumed grant whose window closed is still to be ended.
    const liveReadState = answer(await query(active), active.grantId).read_state as string | undefined;
    const observedRoles = {
      live: expectedEffect(liveReadState),
      consumed: expectedEffect(answer(await query(consumed), consumed.grantId).read_state as string | undefined),
    };
    const extendedReview = await review({ clientId: active.clientId });
    const c = ownerRow(extendedReview, ended.grantId);
    const liveRow = ownerRow(extendedReview, active.grantId);
    const consumedRow = ownerRow(extendedReview, consumed.grantId);
    // The affected set holds every grant of this client with held data (Core 1566). On a shared server that includes grants
    // earlier cases made, so the number of rows is not judged: each grant this case knows must be listed in its role.
    const rosterFaults = [
      ...(successfulRead(earlierRead) && status(endedAnswer, ended.grantId, "revoked", "permitted")
        ? []
        : ["the separately ended grant was not read before its end, or does not read as revoked with keep"]),
      ...rosterRowFault("live", liveRow, observedRoles.live),
      ...rosterRowFault("consumed", consumedRow, observedRoles.consumed),
      ...rosterRowFault("separately ended", c, "record-disposition"),
      ...(c.effect === undefined || c.readState === "revoked"
        ? []
        : ["the separately ended grant is not shown as revoked"]),
    ];
    const roleRoster = observed(
      rosterFaults.length === 0,
      `Disconnect includes a live grant, a consumed grant and a separately ended grant with held data${rosterFaults.length > 0 ? ` (${rosterFaults.join("; ")})` : ""}`,
      [earlierRead, endedAnswer, extendedReview],
      decodedOwner(extendedReview)
    );
    const missingProcessingInput =
      "An independently observed issued processing grant for the same client and covered data, and its owner review.";
    let completeRoster: ReturnType<typeof observed>;
    if (roleRoster.outcome !== "pass") {
      completeRoster = roleRoster;
    } else if ("outcome" in processing) {
      completeRoster = processing;
    } else if (processing.grants.length === 0) {
      completeRoster = withoutProcessing(
        { ...roleRoster, evidence: [...roleRoster.evidence, absentProcessingArm] },
        fixture,
        missingProcessingInput
      );
    } else {
      completeRoster = joinOwnerOutcomes([
        roleRoster,
        observed(
          processing.grants.every((grantId) => ownerRow(extendedReview, grantId).effect === "end-grant"),
          "Disconnect distinguishes active grants from grants with held data and includes each issued processing grant",
          [extendedReview],
          decodedOwner(extendedReview)
        ),
      ]);
    }
    // AS-41b is Core's one-line summary of 7.15-2 (the complete affected set, Core 1566) and 7.15-10 (neither choice
    // preselected, Core 1576). A statement cannot fail by itself, so a departure is filed under the MUST that carries it.
    const everyRow = [
      liveRow,
      consumedRow,
      c,
      ...("outcome" in processing ? [] : processing.grants.map((id) => ownerRow(extendedReview, id))),
    ];
    const choicesOffered = observed(
      everyRow.every(hasChoices),
      "Disconnect offers keep and delete on every listed grant with neither preselected",
      [extendedReview],
      decodedOwner(extendedReview)
    );
    const as41b = filedUnderMust(completeRoster, choicesOffered);
    // A live grant that expired by role time matches a record-disposition row, so a pass here
    // would not have observed a live end-grant row. Report not-run naming why; a failure stands.
    return {
      ...coreReview,
      "AS-41b":
        as41b.outcome === "pass" && !isLiveRoleObserved(liveReadState)
          ? ({
              outcome: "not-run",
              reason: reason.fixture(
                "live-grant-active-at-role-judgement",
                `A live grant still active when its roster role is judged; the live grant was observed as ${liveReadState ?? "unknown"}, so no live end-grant row was observed.`
              ),
            } as const)
          : as41b,
    };
  },
  // The single-use window closes when its access token ends, so this case asks the deployment to start with a short
  // access-token lifetime and waits it out on the real clock. Two minutes leaves the case its reads before the end
  // and the minute it keeps after it.
  { accessTokenSeconds: OWNER_CHOICES_TOKEN_SECONDS }
);

/**
 * File an observed departure under the MUST that governs it, so AS-41b ends in a named outcome and not a suite error.
 * The affected set (7.15-2) is judged first; the unselected choices (7.15-10) next. Nothing else changes the outcome.
 */
function filedUnderMust(roster: AssertionOutcome, choices: AssertionOutcome): AssertionOutcome {
  for (const [outcome, recordId] of [
    [roster, "7.15-2"],
    [choices, "7.15-10"],
  ] as const) {
    if (outcome.outcome === "fail") {
      return {
        outcome: "not-run",
        reason: reason.blockedBy(recordId, outcome.detail),
        violation: { recordId, detail: outcome.detail, evidence: outcome.evidence },
      };
    }
  }
  return roster.outcome === "pass" ? joinOwnerOutcomes([roster, choices]) : roster;
}

const choices = {
  ...ownerChoices,
  async run(...args: Parameters<typeof ownerChoices.run>) {
    const [family] = args;
    const pages = await family.capturedOwnerDeleteNotices?.();
    if (!pages?.length) {
      return await ownerChoices.run(...args);
    }
    return {
      byRecord: {
        "7.15-12": joinWithReadings(
          pages.map(({ sections, grantId, structured }) => deleteNotice(sections, grantId, structured))
        ),
      },
    };
  },
};

/** What the product answered when the complete submission was not accepted: its status, error code and the reason it gave. */
export function refusalNote(reply: PdppResponse): string {
  if (reply.status >= 200 && reply.status < 300) return "";
  const { error, code, error_description: description, missing } = body(reply);
  const named = error === undefined && code === undefined ? undefined : publishedCode(error ?? code);
  const said = typeof description === "string" ? `: ${textClass("an error description", description)}` : "";
  const lacking = Array.isArray(missing) ? `; it lists ${missing.length} grant(s) without a choice` : "";
  return ` (the complete submission was refused with HTTP ${reply.status}${named ? ` ${named}` : ""}${said}${lacking})`;
}

/** Count additional scoped grants without publishing their identities or reply bodies. */
export async function otherGrantsNote(
  review: OwnerEndingSurface["review"],
  scope: { readonly clientId: string },
  own: readonly string[]
): Promise<string> {
  if (!review) return "";
  const others = list(body(await review(scope)).grants).filter(({ grantId }) => typeof grantId === "string" && !own.includes(grantId));
  if (others.length === 0) return "";
  return ` The client has ${others.length} other grant(s) in scope.`;
}

const noDefault = ownerCase(
  "owner-ending-requires-per-grant-choices",
  ["7.15-9b", "AS-41a", "P1-2"],
  async (fixture, query) => {
    // Every surface is judged on grants of its own: a surface that confirms ends them, so a later surface judged on the
    // same grants would be confirmed on grants already ended and its positive control would show nothing.
    const pair = async () => {
      // A fresh private client per run of this case (per scope-id iteration and per surface, serial inside the
      // case), never the fixture's shared dedicated client: grants an earlier case or run left on that client
      // are in this ending's scope and would be confirmed over.
      const client = freshEndingClientLabel();
      const first = await issue(fixture, { client });
      const second = await issue(fixture, { client, accessMode: "single_use" });
      needOwnerEvidence(
        successfulRead(await fixture.ownerHistory.read(second)),
        reason.fixture(
          "single-use-grant-with-successful-read",
          "A single-use grant with a successful resource disclosure"
        )
      );
      // The window closing is not what the choices depend on; a deployment that cannot wait for it is judged without it.
      // A grant that ends with its window would end before the owner acts, and it keeps that first ending (Core 1731).
      if (!endsWithWindow(second)) await closeWindow(fixture, second.tokenExpiresAt + MINUTE);
      return { first, second };
    };
    const entryPoints = needOwnerEvidence(
      fixture.ownerHistory.endingSurfaces.length > 0 && fixture.ownerHistory.endingSurfaces,
      reason.control(
        "tokens.openOwnerLifecycle.ownerHistory.endingSurfaces",
        "Owner-ending interfaces that accept exact submissions"
      )
    );
    const inventory = await fixture.ownerHistory.captures?.endingInventory?.();
    const listed = inventory ? list(body(inventory).interfaces) : [];
    const inventoryComplete =
      inventory?.status === 200 &&
      !unboundCapture(inventory) &&
      listed.length === entryPoints.length &&
      new Set(listed.map(({ id }) => id)).size === listed.length &&
      new Set(entryPoints.map(({ id }) => id)).size === listed.length &&
      entryPoints.every(
        (surface) => surface.id && listed.some(({ id, kind }) => id === surface.id && kind === surface.kind)
      );
    // Deliberately invalid input. The adapter must forward it unchanged to the owner interface.
    const invalid = "invalid-disposition" as LifecycleDisposition;
    const decisions: Array<{ kind: OwnerEndingSurface["kind"]; decided: ReturnType<typeof observed> }> = [];
    for (const surface of entryPoints) {
      const { first, second } = await pair();
      const scope = { clientId: first.clientId };
      const complete = { [first.grantId]: "keep", [second.grantId]: "keep" } as const;
      const candidates = [{}, { [first.grantId]: "keep" }, { ...complete, [second.grantId]: invalid }] as const;
      const baseline = await Promise.all([query(first), query(second)]);
      const attempts: { refusal: PdppResponse; after: readonly [PdppResponse, PdppResponse] }[] = [];
      for (const candidate of candidates) {
        const refusal = await surface.submit(scope, candidate);
        const after = await Promise.all([query(first), query(second)]);
        attempts.push({ refusal, after });
      }
      const rejected = attempts.every(
        ({ refusal, after }) =>
          [400, 409, 422].includes(refusal.status) &&
          after.every((reply, index) => {
            const grant = index === 0 ? first : second;
            const before = answer(index === 0 ? baseline[0] : baseline[1], grant.grantId);
            const result = answer(reply, grant.grantId);
            return (
              reply.status === 200 &&
              result.read_state === before.read_state &&
              result.held_data === before.held_data &&
              result.ended_at === before.ended_at &&
              isDeepStrictEqual(result.erasure, before.erasure)
            );
          })
      );
      // Before confirming, the scope must hold exactly the grants this case issued. An extra grant (left by an
      // earlier case on a client this run could not make private) is a setup error naming it and its issuing
      // step, never a silent confirm over it and never a product failure.
      const review = surface.review ?? entryPoints.find((entry) => entry.review)?.review;
      if (review) {
        const setupError = extraGrantsSetupError(list(body(await review(scope)).grants), [first.grantId, second.grantId]);
        if (setupError) needOwnerEvidence(false, reason.fixture("owner-ending-scope-only-own-grants", setupError));
      }
      // The submission that fills every choice uses the same scope and entry point as the rejection.
      const confirmed = await surface.submit(scope, complete);
      const ended = await Promise.all([query(first), query(second)]);
      const confirmedOk = confirmed.status >= 200 && confirmed.status < 300;
      const others = confirmedOk ? "" : await otherGrantsNote(surface.review, scope, [first.grantId, second.grantId]);
      const decided = observed(
        rejected &&
          confirmed.status >= 200 &&
          confirmed.status < 300 &&
          status(ended[0], first.grantId, "revoked", "permitted") &&
          status(ended[1], second.grantId, "revoked", "permitted"),
        `The ${surface.kind} ending rejects empty, incomplete and invalid choices and accepts complete choices for the same grants${refusalNote(confirmed)}${others}`,
        [...baseline, ...attempts.flatMap(({ refusal, after }) => [refusal, ...after]), confirmed, ...ended]
      );
      decisions.push({ kind: surface.kind, decided });
    }
    const group = (selected: typeof decisions) => {
      const outcomes = selected.map(({ decided }) => decided);
      return outcomes.length ? joinOwnerOutcomes(outcomes) : undefined;
    };
    const all = needOwnerEvidence(
      group(decisions),
      reason.fixture(
        "owner-ending-interface-with-positive-control",
        "An owner ending interface with a verified positive control"
      )
    );
    let every = all;
    if (inventoryComplete && inventory) {
      every = joinOwnerOutcomes([
        all,
        observed(true, "The captured deployment inventory names every exercised owner-ending interface", [inventory]),
      ]);
    } else if (all.outcome !== "fail") {
      // Core 1576 binds every interface that ends a grant. The exercised interfaces are the deployment's own list, so
      // without a served inventory that matches them exactly nothing shows the list is complete: a screen the adapter
      // left out could apply a default unseen. A missing, unbound, partial or duplicated inventory withholds the verdict.
      every = {
        outcome: "not-run",
        reason: reason.fixture(
          "captured-ending-interface-inventory",
          "A captured deployment ending-interface inventory and matching controls for every listed interface."
        ),
      };
    }
    return {
      "7.15-9b": every,
      "AS-41a": every,
      "P1-2": group(decisions.filter(({ kind }) => kind === "programmatic")) ?? {
        outcome: "not-run",
        reason: reason.fixture("programmatic-owner-ending-surface", "A programmatic owner ending interface."),
      },
    };
  }
);

/**
 * Ending a whole app asks for a choice on every grant of that client, so a case that ends one judges only the two grants it
 * issued when no other case's active grant sits on the client. These cases issue on the second client, which the cases that
 * leave grants active do not use.
 */
const APP_ENDING_CLIENT = "dedicated-app-ending";

const afterEnding = ownerCase(
  "owner-disconnect-applies-distinct-dispositions",
  ["P1-3", "P1-5"],
  async (fixture, query) => {
    const kept = await issue(fixture, { client: APP_ENDING_CLIENT });
    const deleted = await issue(fixture, { client: APP_ENDING_CLIENT, accessMode: "single_use" });
    needOwnerEvidence(
      successfulRead(await fixture.ownerHistory.read(deleted)),
      reason.fixture(
        "single-use-grant-with-successful-read",
        "A single-use grant with a successful resource disclosure"
      )
    );
    // The product's own clock closes the single-use window; the suite waits for it only when the deployment lets it
    // (a bounded real wait). On a deployment that leaves the clock alone the grant is consumed by its read and is
    // ended with its window still open: the dispositions are judged all the same, and the window is not observed.
    // The same holds for a grant that ends with its window: once it is over, the grant has expired and keeps that first
    // ending (Core 1731), so an owner's ending can be seen only before.
    const windowObserved = !endsWithWindow(deleted) && (await closeWindow(fixture, deleted.tokenExpiresAt + MINUTE));
    if (windowObserved) {
      const before = await decidingRun(() => query(deleted));
      needOwnerEvidence(
        windowClosed(answer(before, deleted.grantId), deleted, "permitted"),
        reason.fixture("consumed-single-use-grant-with-held-data", "A consumed single-use grant with held data")
      );
    }
    const action = await decidingRun(() =>
      endingSurface(fixture, "interactive").submit(
        { clientId: kept.clientId },
        { [kept.grantId]: "keep", [deleted.grantId]: "delete" }
      )
    );
    const [a, b] = await decidingRun(() => Promise.all([query(kept), query(deleted)]));
    const sentAt = fixture.now();
    await decidingRun(() => fixture.ownerErase(kept.grantId, "now"));
    const erasureWindow = { sentAt, receivedAt: fixture.now() };
    const later = await decidingRun(() => query(kept));
    return {
      "P1-3": observed(
        action.status === 200 &&
          status(a, kept.grantId, "revoked", "permitted") &&
          status(b, deleted.grantId, "revoked", "erase"),
        windowObserved
          ? `A mixed disconnect revokes both grants with each chosen held-data disposition${refusalNote(action)}`
          : "A mixed disconnect revokes a continuous grant and a consumed single-use grant with their chosen dispositions. Single-use window: not run (window not waited out).",
        [action, a, b],
        available(action) && decodedAnswer(a) && decodedAnswer(b)
      ),
      "P1-5": status(a, kept.grantId, "revoked", "permitted")
        ? observed(
            status(later, kept.grantId, "revoked", "erase") &&
              !("erasure" in answer(a, kept.grantId)) &&
              immediateClocks(fixture, instruction(later, kept.grantId), erasureWindow),
            "A later erasure of a kept grant records a new instruction",
            [a, later],
            decodedAnswer(a) && decodedAnswer(later)
          )
        : {
            outcome: "not-run",
            reason: reason.fixture(
              "prior-keep-disposition",
              "A prior keep disposition that the lifecycle endpoint confirms."
            ),
          },
    };
  }
);

/**
 * An AS-initiated security ending, and what the owner is shown after it. P7-1, P7-2 and P7-3 are conditioned on that ending
 * (Core 2777, a MAY); 7.15-4b has its own case (below), so a declaration about the security ending never closes it.
 */
async function endBySecurity(fixture: OwnerHistoryFixture) {
  const grant = await issue(fixture);
  const ended = await fixture.ownerHistory.securityEnd(grant.grantId, "Client declared compromised");
  return { grant, ended };
}

/** The owner's own display of the ended grant: why it ended, and the choice still on offer. */
async function ownerSeesEnding(fixture: OwnerHistoryFixture, grant: Awaited<ReturnType<typeof issue>>, ended: PdppResponse) {
  const offered = await fixture.ownerHistory.view("security");
  const row = ownerRow(offered, grant.grantId);
  // A deployment may show the ending and its reason on one surface and offer the choice on the disposition review the
  // ending leads to (as for 7.15-4b below). When the ending's own display carries no choices, the review is read as
  // well; a display that does carry them is judged on its own, with its stage required.
  const separateReview = row.choices === undefined;
  const review = separateReview ? await fixture.ownerHistory.view("offer", grant.grantId) : undefined;
  const choiceRow = review ? ownerRow(review, grant.grantId) : row;
  // The text the owner is shown for why: the reason, plus any free text the deployment keeps apart from a reason code.
  const shownReason = [row.reason, row.reasonDetail].filter((part): part is string => typeof part === "string").join(" ");
  return {
    offered,
    outcome: observed(
      row.readState === "revoked" &&
        shownReason !== "" &&
        COMPROMISED.test(shownReason) &&
        !NOT_COMPROMISED.test(shownReason) &&
        hasChoices(choiceRow) &&
        (separateReview ? row.stage === undefined || stage(row.stage) === "offered" : stage(row.stage) === "offered"),
      "The owner sees the security ending and supplied reason with choices available until a disposition",
      review ? [ended, offered, review] : [ended, offered],
      available(ended) && decodedOwner(offered) && (review === undefined || decodedOwner(review))
    ),
  };
}

/** P7-1, P7-2, P7-3: the effects of an AS-initiated security ending (Core 2673 under 2777). */
const securityEnding = ownerCase(
  "security-ending-preserves-owner-choice",
  ["P7-1", "P7-2", "P7-3"],
  async (fixture, query) => {
    const { grant, ended } = await endBySecurity(fixture);
    const first = await query(grant);
    const { outcome: reasonAndChoice } = await ownerSeesEnding(fixture, grant, ended);
    const sentAt = fixture.now();
    const chosen = await endingSurface(fixture, "interactive").submit(
      { grantId: grant.grantId },
      { [grant.grantId]: "delete" }
    );
    const erasureWindow = { sentAt, receivedAt: fixture.now() };
    const after = await query(grant);
    return {
      "P7-1": observed(
        ended.status === 200 &&
          status(first, grant.grantId, "revoked", "permitted") &&
          !("erasure" in answer(first, grant.grantId)),
        "Security revocation ends the grant with held data permitted and no erasure member in the lifecycle answer",
        [ended, first],
        available(ended) && decodedAnswer(first)
      ),
      "P7-2": reasonAndChoice,
      "P7-3": observed(
        chosen.status === 200 &&
          status(after, grant.grantId, "revoked", "erase") &&
          immediateClocks(fixture, instruction(after, grant.grantId), erasureWindow),
        "An explicit delete after a security ending delivers an erasure instruction",
        [chosen, after],
        available(chosen) && decodedAnswer(after)
      ),
    };
  }
);

/**
 * 7.15-4b (Core 1572): the AS ends a grant the owner did not ask to end, and must show the owner that it ended and why, and offer
 * the disposition until the owner chooses. The ending is the one a client makes by revoking its own access with no owner
 * direction (spec-core "Ending paths" table, row "Client-initiated token revocation without a disposition"; the product ends the
 * grant, not only the token, when the credential is the refresh token). The owner's display of it and the disposition review are each read from the product's own reply.
 */
const unrequestedEnding = ownerCase(
  "unrequested-ending-shows-owner-why-and-choice",
  ["7.15-4b"],
  async (fixture) => {
    const end = needOwnerEvidence(
      fixture.ownerHistory.unrequestedEnd,
      reason.control(
        "tokens.openOwnerLifecycle.ownerHistory.unrequestedEnd",
        "A route that ends a grant the owner did not ask to end, such as its client revoking its own access"
      )
    );
    const grant = await issue(fixture);
    const ended = await end(grant);
    const display = await fixture.ownerHistory.view("unrequested");
    const review = await fixture.ownerHistory.view("offer", grant.grantId);
    const shown = ownerRow(display, grant.grantId);
    const offered = ownerRow(review, grant.grantId);
    return {
      "7.15-4b": observed(
        ended.status === 200 &&
          shown.readState === "revoked" &&
          typeof shown.reason === "string" &&
          shown.reason.trim() !== "" &&
          // A display that names a stage must name the offer; one that names none (no erasure exists) shows the offer in review.
          (shown.stage === undefined || stage(shown.stage) === "offered") &&
          hasChoices(offered),
        "The owner sees that a grant its client ended has ended, and why, with keep and delete on offer and none chosen",
        [ended, display, review],
        available(ended) && decodedOwner(display) && decodedOwner(review)
      ),
    };
  }
);

/** Applicability uses only captured declarations; the existing fixture is untouched on the supported path. */
function withSecurityEndingApplicability(probe: FamilyCase<"tokens">, records: readonly string[]): FamilyCase<"tokens"> {
  const every = (outcome: AssertionOutcome) => Object.fromEntries(records.map((id) => [id, outcome]));
  return {
    ...probe,
    async run(family, context) {
      const decision = securityEndingDecision(context?.applicability?.securityEnding);
      if (decision.kind === "runs") return probe.run(family, context);
      const missing: AssertionOutcome = {
        outcome: "not-run",
        reason: reason.input(
          INPUT.capability("security-ending"),
          "A digest-matched observation of whether this deployment supports an AS-initiated security ending."
        ),
      };
      if (decision.kind === "missing") {
        return { byRecord: every(missing) };
      }
      // Every record of Core's P7 row (2673) describes what follows an AS-initiated ending. A declared absence is not an
      // observation, so it leaves each Not run; only a contradiction decides anything.
      const answer: AssertionOutcome =
        decision.kind === "contradicted"
          ? {
              outcome: "fail",
              detail: "The observed security-ending capability contradicts the deployment's declaration.",
              evidence: decision.evidence,
            }
          : {
              outcome: "not-run",
              reason: reason.input(INPUT.capability("security-ending"), SECURITY_ENDING_DECLARED_NOT_OBSERVED),
            };
      return { byRecord: every(answer) };
    },
  };
}

const immediate = ownerCase("immediate-erasure-ends-active-grant", ["AS-42b"], async (fixture, query) => {
  const grant = await issue(fixture);
  const before = await fixture.ownerHistory.read(grant);
  const sentAt = fixture.now();
  await fixture.ownerErase(grant.grantId, "now");
  const erasureWindow = { sentAt, receivedAt: fixture.now() };
  const after = await query(grant);
  const read = await fixture.ownerHistory.read(grant);
  return {
    "AS-42b": observed(
      successfulRead(before) &&
        status(after, grant.grantId, "revoked", "erase") &&
        refusedRead(read) &&
        immediateClocks(fixture, instruction(after, grant.grantId), erasureWindow),
      "Immediate erasure revokes a previously readable grant",
      [before, after, read],
      decodedAnswer(after) && available(read)
    ),
  };
});

/**
 * Core 1650 binds only when an instruction covers data that a same-client grant carrying a processing permission also
 * covers. An AS that advertises no processing permission (Core 1144: absent or empty) can issue no such grant, so the
 * duty does not apply to it. The metadata reply is the exchange the outcome rests on; a deployment that declares
 * processing support but supplied no overlapping grant is Not run, never a pass on the absent capability.
 */
async function noOverlappingProcessing(fixture: OwnerHistoryFixture): Promise<AssertionOutcome> {
  const { metadata, permissions } = await decidingRun(() => processingInventory(fixture));
  if (permissions.length > 0 || fixture.ownerHistory.captures?.processing?.supported === true) {
    return {
      outcome: "not-run",
      reason: reason.fixture(
        "processing-profile-control",
        "An actual overlapping processing grant with its observed cessation and the owner stop-time display."
      ),
    };
  }
  return {
    outcome: "not-applicable",
    condition: {
      coreLine: 1650,
      condition:
        "From an instruction's effective time, when it covers data that a grant of the same client carrying a processing permission also covers",
    },
    evidence: [
      {
        source: metadata.evidence.request.url,
        observation:
          "The issuer's RFC 8414 reply advertises no processing permissions (pdpp_processing_permissions_supported absent or empty), so no grant carrying one can be issued (Core 1144).",
      },
    ],
  };
}

const disclosure = ownerCase("owner-erasure-discloses-processing-stop-time", ["AS-43a"], async (fixture, query) => {
  const grant = await issue(fixture);
  const control = await ownerProcessingControls(fixture, grant);
  const review = needOwnerEvidence(
    endingSurface(fixture, "interactive").review,
    reason.control("tokens.openOwnerLifecycle.ownerHistory.endingSurfaces.review", "A captured owner delete disclosure")
  );
  const response = await decidingRun(() => review({ grantId: grant.grantId }));
  if (!("outcome" in control) && control.authorities.length === 0) {
    return { "AS-43a": await noOverlappingProcessing(fixture) };
  }
  const row = ownerRow(response, grant.grantId);
  const notice: AssertionOutcome =
    undeclaredView([response], "the owner's delete disclosure") ??
    (decodedOwner(response) && !unboundCapture(response)
      ? withoutReading(
          deleteNotice(row.delete, grant.grantId, await fixture.erasureEvidence?.ownerNotice?.(grant.grantId)),
          "owner-notice",
          "Owner notice needs review of the captured page."
        )
      : {
          outcome: "not-run",
          reason: reason.fixture("bound-owner-delete-review", "A decoded, bound owner delete review."),
        });
  if (notice.outcome !== "pass") {
    return { "AS-43a": notice };
  }
  if ("outcome" in control) {
    return { "AS-43a": control };
  }
  if (control.authorities.length === 0) {
    return { "AS-43a": await noOverlappingProcessing(fixture) };
  }
  const recovery = await recover(fixture, grant);
  const applied = await fixture.ownerErase(grant.grantId, "now");
  const recorded = await query(grant, {}, recovery);
  const effectiveAt = Date.parse(String(instruction(recorded, grant.grantId).effective_at));
  if (!(applied.acknowledged && status(recorded, grant.grantId, "revoked", "erase") && Number.isFinite(effectiveAt))) {
    return {
      "AS-43a": {
        outcome: "not-run",
        reason: reason.fixture(
          "effective-acquisition-erasure-time",
          "An observed effective erasure time for the covered acquisition."
        ),
      },
    };
  }
  const latestStopBy = new Date(
    Math.max(...control.authorities.map(({ expiresAt, cessationMs }) => Math.min(expiresAt, effectiveAt + cessationMs)))
  ).toISOString();
  const result = await fixture.ownerHistory.view("erasure");
  return {
    "AS-43a": observed(
      stopTimeWithinBound(ownerRow(result, grant.grantId).processingStopsBy, latestStopBy),
      "The owner sees a covered processing stop time no later than the defining profile's bound",
      [response, ...control.authorities.map(({ reply }) => reply), recorded, result],
      decodedOwner(result)
    ),
  };
});

/**
 * Core 1650 requires the AS to show the time by which processing stops under the defining profile. The profile's
 * cessation bound is the latest valid time, so a displayed instant at or before it is a valid stop time and a later
 * or unreadable one is not. The product serves no cessation value, so the bound comes from the pinned defining
 * profile document (hash-verified by the processing kit), not from the AS.
 */
export function stopTimeWithinBound(shown: unknown, latestValid: string) {
  const bound = Date.parse(latestValid);
  const at = typeof shown === "string" ? Date.parse(shown) : Number.NaN;
  return Number.isFinite(bound) && Number.isFinite(at) && at <= bound;
}

/** The observed held-copy grants must be offered a disposition; the owner's roster need not stop at the fixture. */
export function offersDecommissionDispositions(
  rows: readonly Readonly<Record<string, unknown>>[],
  observedGrantIds: readonly string[]
): boolean {
  return observedGrantIds.every((id) => {
    const row = rows.find(({ grantId }) => grantId === id);
    return row !== undefined && hasChoices(row) && stage(row.stage) === "offered";
  });
}

const decommission = ownerCase(
  "decommission-distinguishes-disposition-progress",
  ["P9-1", "P9-2"],
  async (fixture, query) => {
    const grants: LifecycleGrantFixture[] = [];
    for (let index = 0; index < 4; index += 1) {
      const grant = await issue(fixture);
      const read = await fixture.ownerHistory.read(grant);
      needOwnerEvidence(
        successfulRead(read) && list(body(read).data).length > 0,
        reason.fixture("held-copy-per-decommissioned-grant", "A held copy under each decommissioned grant")
      );
      grants.push(grant);
    }
    const [offered, recorded, sent, received] = grants as [
      LifecycleGrantFixture,
      LifecycleGrantFixture,
      LifecycleGrantFixture,
      LifecycleGrantFixture,
    ];
    const first = await fixture.ownerHistory.view("decommission");
    const roster = observed(
      offersDecommissionDispositions(
        list(body(first).grants),
        grants.map(({ grantId }) => grantId)
      ),
      "Decommission offers a disposition for every grant with a held copy",
      [first],
      decodedOwner(first)
    );
    for (const grant of [recorded, sent, received]) {
      await fixture.ownerErase(grant.grantId, "now");
    }
    const sentReply = await query(sent);
    const delivered = await query(received);
    const id = instruction(delivered, received.grantId).instruction_id;
    const token = typeof id === "string" ? await recover(fixture, received) : undefined;
    const report =
      token && typeof id === "string"
        ? await query(
            received,
            {
              report: "received",
              instruction_id: id,
              reported_at: new Date(fixture.now()).toISOString(),
            },
            token
          )
        : undefined;
    const last = await fixture.ownerHistory.view("decommission");
    const row = (grant: LifecycleGrantFixture) => ownerRow(last, grant.grantId);
    const warning =
      decodedOwner(last) && !unboundCapture(last)
        ? joinOwnerOutcomes([
            outageWarning(row(recorded).deliveryWarning ?? ""),
            outageWarning(row(sent).deliveryWarning ?? ""),
          ])
        : ({
            outcome: "not-run",
            reason: reason.fixture("bound-owner-decommission-view", "A decoded, bound owner decommission view."),
          } as const);
    return {
      "P9-1": roster,
      "P9-2":
        decodedOwner(last) && available(sentReply) && available(delivered) && report && available(report)
          ? joinOwnerOutcomes([
              warning,
              observed(
                status(sentReply, sent.grantId, "revoked", "erase") &&
                  status(delivered, received.grantId, "revoked", "erase") &&
                  status(report, received.grantId, "revoked", "erase") &&
                  stage(row(offered).stage) === "offered" &&
                  stage(row(recorded).stage) === "recorded" &&
                  stage(row(sent).stage) === "sent" &&
                  stage(row(received).stage) === "receipt-reported",
                "Decommission shows distinct disposition stages",
                [sentReply, delivered, report, last],
                decodedOwner(last)
              ),
            ])
          : ({
              outcome: "inconclusive",
              reason: reason.rerun("Decided owner decommission and lifecycle stage observations."),
            } as const),
    };
  }
);

export const OWNER_ENDING_CASES = [
  choices,
  noDefault,
  afterEnding,
  withSecurityEndingApplicability(securityEnding, ["P7-1", "P7-2", "P7-3"]),
  unrequestedEnding,
  immediate,
  disclosure,
  decommission,
];
