// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { isDeepStrictEqual } from "node:util";
import { redactCredentials } from "../harness/adapter.ts";
import { CaseStop } from "../harness/case-stop.ts";
import type { PdppResponse } from "../harness/http.ts";
import type { LifecycleDisposition, LifecycleGrantFixture } from "../harness/lifecycle-deployment.ts";
import type { OwnerEndingSurface, OwnerHistoryFixture } from "../harness/owner-lifecycle.ts";
import type { AssertionOutcome } from "../report/result.ts";
import { reason } from "../report/verdict.ts";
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
} from "./owner-lifecycle-kit.ts";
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
      // biome-ignore lint/performance/noAwaitInLoops: Keep each isolated grant approval and receipt in order.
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

const DELETE_CONTENT = [
  /(?:all|every) (?:covered |received )?data|all data received/iu,
  /derivatives?/iu,
  /(?:model|training) examples/iu,
  /copies/iu,
  /backups/iu,
  /legally required|legal obligations?/iu,
  /learned parameters/iu,
  /non-identifiable|no longer identifiable/iu,
  /independently acquired|acquired independently/iu,
  /(?:only when|until).*(?:answer|responds?)/iu,
  /daily|every (?:day|24 hours)/iu,
  /while (?:it )?(?:runs|running|operating)/iu,
  /(?:attempt|try).*(?:is not|does not count as|isn't).*(?:answer|receipt|delivery)/iu,
  /no maximum (?:delivery )?delay|no upper (?:limit|bound) on (?:the )?(?:delivery )?delay/iu,
  /never (?:answers|responds|replies)|stops (?:answering|responding) for good/iu,
  /approved purpose/iu,
  /retention (?:ceiling|limit)|retain until/iu,
  /indefinitely|no time limit/iu,
  /as soon as practicable|as soon as (?:reasonably )?(?:possible|feasible)/iu,
  /48 hours|two days/iu,
  /effective (?:time|date|event)/iu,
  /at once|immediately/iu,
  /earlier|whichever (?:comes|is) first/iu,
  /30 days|thirty days/iu,
  /first authenticated receipt|first receives? (?:an |the )?authenticated/iu,
  /duties of conforming clients|conforming clients must/iu,
  /not proof|does not prove/iu,
];
const CONTRARY_DELETE =
  /(?:need not|must not|should not) (?:stop|delete)|(?:not all|only some) (?:covered |received )?data|(?:attempt|try) counts as receipt|(?:request|instruction) proves (?:remote )?deletion/iu;
const UNKNOWN_UNDELIVERED = /undelivered|not (?:yet )?(?:delivered|received)|still pending/iu;
const CANNOT_DELIVER =
  /cannot (?:reach|learn|receive|deliver)|will (?:not|never) (?:reach|learn|receive|deliver)|no longer.*(?:deliver|receive)/iu;
const FINAL_OUTAGE = /stops? (?:answering|responding)|shuts? down|goes offline for good/iu;
const COMPROMISED = /\bcompromis(?:e|ed)\b/iu;
const NOT_COMPROMISED = /(?:not|never) (?:been )?compromised/iu;
const ORDINARY_USE = /approved purpose/iu;
const USE_LIMIT = /(?:only|within|limited to)/iu;

const listText = (value: unknown) => (Array.isArray(value) ? value.filter((item) => typeof item === "string") : []);

// These reviews concern ordinary grants. The processing-specific outage statement is judged by 7.18-28.
function labelledNotice(value: unknown): boolean {
  const text = Object.values(object(value))
    .flatMap((part) => {
      if (typeof part === "string") {
        return [part];
      }
      return listText(part);
    })
    .join("\n");
  return !CONTRARY_DELETE.test(text) && DELETE_CONTENT.every((criterion) => criterion.test(text));
}

function withoutProcessing(outcome: ReturnType<typeof observed>, fixture: OwnerHistoryFixture, missingInput: string) {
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
    : ({ outcome: "not-run", reason: reason.fixture("processing-profile-control", missingInput) } as const);
}

const choices = ownerCase(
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
    await fixture.advanceTo(consumed.tokenExpiresAt + MINUTE);
    const closed = await query(consumed);
    needOwnerEvidence(
      status(closed, consumed.grantId, "window_closed", "permitted"),
      reason.fixture("consumed-single-use-grant-with-held-data", "A consumed single-use grant with held data")
    );
    const review = needOwnerEvidence(
      endingSurface(fixture, "interactive").review,
      reason.control("tokens.openOwnerLifecycle.ownerHistory.endingSurfaces.review", "A captured disconnect review")
    );
    const response = await review({ clientId: active.clientId });
    const a = ownerRow(response, active.grantId);
    const b = ownerRow(response, consumed.grantId);
    const allPresent = list(body(response).grants).length === 2 && hasChoices(a) && hasChoices(b);
    const observedRoster = observed(
      allPresent,
      "Disconnect review offers both grants with no preselected choice",
      [response],
      decodedOwner(response)
    );
    const terms = object(a.keep);
    const activeArtifact = issuedArtifact(fixture, active);
    const consumedArtifact = issuedArtifact(fixture, consumed);
    const unbounded = object(b.keep);
    const coreReview = {
      "P1-1": observedRoster,
      "7.15-11":
        activeArtifact && consumedArtifact
          ? observed(
              terms.purpose === activeArtifact.artifact.purpose_code &&
                typeof activeArtifact.artifact.purpose_code === "string" &&
                terms.allowsNewUse === false &&
                terms.independentRecipientDisclosure === false &&
                typeof terms.ordinarySurvivingUse === "string" &&
                ORDINARY_USE.test(terms.ordinarySurvivingUse) &&
                USE_LIMIT.test(terms.ordinarySurvivingUse) &&
                isDeepStrictEqual(terms.retention, activeArtifact.artifact.retention) &&
                unbounded.purpose === consumedArtifact.artifact.purpose_code &&
                unbounded.allowsNewUse === false &&
                unbounded.independentRecipientDisclosure === false &&
                typeof unbounded.ordinarySurvivingUse === "string" &&
                ORDINARY_USE.test(unbounded.ordinarySurvivingUse) &&
                USE_LIMIT.test(unbounded.ordinarySurvivingUse) &&
                unbounded.retention === null,
              "Keep discloses each surviving purpose and the issued retention ceiling or its absence",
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
      "7.15-12": observed(
        labelledNotice(a.delete) && labelledNotice(b.delete),
        "Delete discloses scope, exceptions, delivery, use, and deletion duties",
        [response],
        decodedOwner(response)
      ),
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
    const extendedReview = await review({ clientId: active.clientId });
    const c = ownerRow(extendedReview, ended.grantId);
    const liveRow = ownerRow(extendedReview, active.grantId);
    const consumedRow = ownerRow(extendedReview, consumed.grantId);
    const roleRoster = observed(
      successfulRead(earlierRead) &&
        status(endedAnswer, ended.grantId, "revoked", "permitted") &&
        // Setup can stop after issuing a processing grant. Its absence from our evidence is not a bad roster.
        ("outcome" in processing || list(body(extendedReview).grants).length === 3 + processing.grants.length) &&
        [liveRow, consumedRow, c].every(hasChoices) &&
        liveRow.effect === "end-grant" &&
        consumedRow.effect === "record-disposition" &&
        c.effect === "record-disposition" &&
        c.readState === "revoked",
      "Disconnect includes a live grant, a consumed grant and a separately ended grant with held data",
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
          processing.grants.every((grantId) => {
            const row = ownerRow(extendedReview, grantId);
            return hasChoices(row) && row.effect === "end-grant";
          }),
          "Disconnect distinguishes active grants from grants with held data and includes each issued processing grant",
          [extendedReview],
          decodedOwner(extendedReview)
        ),
      ]);
    }
    return { ...coreReview, "AS-41b": completeRoster };
  }
);

const noDefault = ownerCase(
  "owner-ending-requires-per-grant-choices",
  ["7.15-9b", "AS-41a", "P1-2"],
  async (fixture, query) => {
    const first = await issue(fixture);
    const second = await issue(fixture, { accessMode: "single_use" });
    needOwnerEvidence(
      successfulRead(await fixture.ownerHistory.read(second)),
      reason.fixture(
        "single-use-grant-with-successful-read",
        "A single-use grant with a successful resource disclosure"
      )
    );
    await fixture.advanceTo(second.tokenExpiresAt + MINUTE);
    const scope = { clientId: first.clientId };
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
    const complete = { [first.grantId]: "keep", [second.grantId]: "keep" } as const;
    // Deliberately invalid input. The adapter must forward it unchanged to the owner interface.
    const invalid = "invalid-disposition" as LifecycleDisposition;
    const candidates = [{}, { [first.grantId]: "keep" }, { ...complete, [second.grantId]: invalid }] as const;
    type Attempts = readonly { refusal: PdppResponse; after: readonly [PdppResponse, PdppResponse] }[];
    const probes: Array<{
      surface: OwnerEndingSurface;
      baseline: readonly [PdppResponse, PdppResponse];
      attempts: Attempts;
    }> = [];
    for (const surface of entryPoints) {
      // biome-ignore lint/performance/noAwaitInLoops: sample the baseline before this surface's actions.
      const baseline = await Promise.all([query(first), query(second)]);
      const attempts: Attempts[number][] = [];
      for (const candidate of candidates) {
        // biome-ignore lint/performance/noAwaitInLoops: inspect the state immediately after each owner action.
        const refusal = await surface.submit(scope, candidate);
        const after = await Promise.all([query(first), query(second)]);
        attempts.push({ refusal, after });
      }
      probes.push({ surface, baseline, attempts });
    }
    const decisions: Array<{ kind: OwnerEndingSurface["kind"]; decided: ReturnType<typeof observed> }> = [];
    for (const { surface, baseline, attempts } of probes) {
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
      // The submission that fills every choice uses the same scope and entry point as the rejection.
      // biome-ignore lint/performance/noAwaitInLoops: full-scope confirmations enter the shared history in order.
      const confirmed = await surface.submit(scope, complete);
      const ended = await Promise.all([query(first), query(second)]);
      const decided = observed(
        rejected &&
          confirmed.status >= 200 &&
          confirmed.status < 300 &&
          status(ended[0], first.grantId, "revoked", "permitted") &&
          status(ended[1], second.grantId, "revoked", "permitted"),
        `The ${surface.kind} ending rejects empty, incomplete and invalid choices and accepts complete choices for the same grants`,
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

const afterEnding = ownerCase(
  "owner-disconnect-applies-distinct-dispositions",
  ["P1-3", "P1-5"],
  async (fixture, query) => {
    const kept = await issue(fixture);
    const deleted = await issue(fixture, { accessMode: "single_use" });
    needOwnerEvidence(
      successfulRead(await fixture.ownerHistory.read(deleted)),
      reason.fixture(
        "single-use-grant-with-successful-read",
        "A single-use grant with a successful resource disclosure"
      )
    );
    await fixture.advanceTo(deleted.tokenExpiresAt + MINUTE);
    const before = await query(deleted);
    needOwnerEvidence(
      status(before, deleted.grantId, "window_closed", "permitted"),
      reason.fixture("consumed-single-use-grant-with-held-data", "A consumed single-use grant with held data")
    );
    const action = await endingSurface(fixture, "interactive").submit(
      { clientId: kept.clientId },
      { [kept.grantId]: "keep", [deleted.grantId]: "delete" }
    );
    const [a, b] = await Promise.all([query(kept), query(deleted)]);
    const erasureTime = fixture.now();
    await fixture.ownerErase(kept.grantId, "now");
    const later = await query(kept);
    return {
      "P1-3": observed(
        action.status === 200 &&
          status(a, kept.grantId, "revoked", "permitted") &&
          status(b, deleted.grantId, "revoked", "erase"),
        "A mixed disconnect revokes both grants with each chosen held-data disposition",
        [action, a, b],
        available(action) && decodedAnswer(a) && decodedAnswer(b)
      ),
      "P1-5": status(a, kept.grantId, "revoked", "permitted")
        ? observed(
            status(later, kept.grantId, "revoked", "erase") &&
              !("erasure" in answer(a, kept.grantId)) &&
              immediateClocks(fixture, instruction(later, kept.grantId), erasureTime),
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

const securityEnding = ownerCase(
  "security-ending-preserves-owner-choice",
  ["P7-1", "P7-2", "7.15-4b", "P7-3"],
  async (fixture, query) => {
    const grant = await issue(fixture);
    const compromised = "Client declared compromised";
    const ended = await fixture.ownerHistory.securityEnd(grant.grantId, compromised);
    const first = await query(grant);
    const stored = await fixture.ownerHistory.instruction(grant.grantId);
    const offered = await fixture.ownerHistory.view("security");
    await fixture.advanceTo(fixture.now() + MINUTE);
    const stillOffered = await fixture.ownerHistory.view("security");
    const chosenAt = fixture.now();
    const chosen = await endingSurface(fixture, "interactive").submit(
      { grantId: grant.grantId },
      { [grant.grantId]: "delete" }
    );
    const after = await query(grant);
    const ownerEnding = (reply: Parameters<typeof ownerRow>[0]) => {
      const row = ownerRow(reply, grant.grantId);
      return (
        row.readState === "revoked" &&
        typeof row.reason === "string" &&
        COMPROMISED.test(row.reason) &&
        !NOT_COMPROMISED.test(row.reason) &&
        hasChoices(row) &&
        stage(row.stage) === "offered"
      );
    };
    const reasonAndChoice = observed(
      ownerEnding(offered) && ownerEnding(stillOffered),
      "The owner sees the security ending and supplied reason with choices available until a disposition",
      [ended, offered, stillOffered],
      available(ended) && decodedOwner(offered) && decodedOwner(stillOffered)
    );
    return {
      "P7-1": observed(
        ended.status === 200 &&
          status(first, grant.grantId, "revoked", "permitted") &&
          !("erasure" in answer(first, grant.grantId)) &&
          body(stored).instruction === undefined,
        "Security revocation ends the grant without creating an erasure instruction",
        [ended, first, stored],
        available(ended) && decodedAnswer(first) && stored.status === 200
      ),
      "P7-2": reasonAndChoice,
      "7.15-4b": reasonAndChoice,
      "P7-3": observed(
        chosen.status === 200 &&
          status(after, grant.grantId, "revoked", "erase") &&
          immediateClocks(fixture, instruction(after, grant.grantId), chosenAt),
        "An explicit delete after a security ending delivers an erasure instruction",
        [chosen, after],
        available(chosen) && decodedAnswer(after)
      ),
    };
  }
);

const immediate = ownerCase("immediate-erasure-ends-active-grant", ["AS-42b"], async (fixture, query) => {
  const grant = await issue(fixture);
  const before = await fixture.ownerHistory.read(grant);
  const erasureTime = fixture.now();
  await fixture.ownerErase(grant.grantId, "now");
  const after = await query(grant);
  const read = await fixture.ownerHistory.read(grant);
  return {
    "AS-42b": observed(
      successfulRead(before) &&
        status(after, grant.grantId, "revoked", "erase") &&
        refusedRead(read) &&
        immediateClocks(fixture, instruction(after, grant.grantId), erasureTime),
      "Immediate erasure revokes a previously readable grant",
      [before, after, read],
      decodedAnswer(after) && available(read)
    ),
  };
});

const disclosure = ownerCase("owner-erasure-discloses-processing-stop-time", ["AS-43a"], async (fixture, query) => {
  const grant = await issue(fixture);
  const control = await ownerProcessingControls(fixture, grant);
  const review = needOwnerEvidence(
    endingSurface(fixture, "interactive").review,
    reason.control("tokens.openOwnerLifecycle.ownerHistory.endingSurfaces.review", "A captured owner delete disclosure")
  );
  const response = await review({ grantId: grant.grantId });
  const row = ownerRow(response, grant.grantId);
  const notice = observed(
    labelledNotice(row.delete),
    "The owner sees the applicable stop-use and deletion statements",
    [response],
    decodedOwner(response)
  );
  if (notice.outcome !== "pass") {
    return { "AS-43a": notice };
  }
  if ("outcome" in control) {
    return { "AS-43a": control };
  }
  if (control.authorities.length === 0) {
    return {
      "AS-43a": withoutProcessing(
        { ...notice, evidence: [...notice.evidence, absentProcessingArm] },
        fixture,
        "A declared absence of processing support, or an actual overlapping processing grant with its observed cessation and the owner stop-time display."
      ),
    };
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
  const stopUseBy = new Date(
    Math.max(...control.authorities.map(({ expiresAt, cessationMs }) => Math.min(expiresAt, effectiveAt + cessationMs)))
  ).toISOString();
  const result = await fixture.ownerHistory.view("erasure");
  return {
    "AS-43a": observed(
      timeMatches(ownerRow(result, grant.grantId).processingStopsBy, stopUseBy),
      "The owner sees the covered processing stop time from the configured profile",
      [response, ...control.authorities.map(({ reply }) => reply), recorded, result],
      decodedOwner(result)
    ),
  };
});

function timeMatches(actual: unknown, expected: string) {
  return (
    typeof actual === "string" && Number.isFinite(Date.parse(expected)) && Date.parse(actual) === Date.parse(expected)
  );
}

const decommission = ownerCase(
  "decommission-distinguishes-disposition-progress",
  ["P9-1", "P9-2"],
  async (fixture, query) => {
    const grants: LifecycleGrantFixture[] = [];
    for (let index = 0; index < 4; index += 1) {
      // biome-ignore lint/performance/noAwaitInLoops: the same registered client issues each grant through consent.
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
      list(body(first).grants).length === grants.length &&
        grants.every((grant) => {
          const row = ownerRow(first, grant.grantId);
          return hasChoices(row) && stage(row.stage) === "offered";
        }),
      "Decommission offers a disposition for every grant with a held copy",
      [first],
      decodedOwner(first)
    );
    for (const grant of [recorded, sent, received]) {
      // biome-ignore lint/performance/noAwaitInLoops: owner choices enter the same history in order.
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
    const warned = (grant: LifecycleGrantFixture) =>
      typeof row(grant).deliveryWarning === "string" &&
      UNKNOWN_UNDELIVERED.test(String(row(grant).deliveryWarning)) &&
      CANNOT_DELIVER.test(String(row(grant).deliveryWarning)) &&
      FINAL_OUTAGE.test(String(row(grant).deliveryWarning));
    return {
      "P9-1": roster,
      "P9-2": observed(
        status(sentReply, sent.grantId, "revoked", "erase") &&
          status(delivered, received.grantId, "revoked", "erase") &&
          !!report &&
          status(report, received.grantId, "revoked", "erase") &&
          stage(row(offered).stage) === "offered" &&
          stage(row(recorded).stage) === "recorded" &&
          stage(row(sent).stage) === "sent" &&
          stage(row(received).stage) === "receipt-reported" &&
          warned(recorded) &&
          warned(sent),
        "Decommission shows distinct disposition stages and warns about undelivered instructions",
        [sentReply, delivered, ...(report ? [report] : []), last],
        decodedOwner(last)
      ),
    };
  }
);

export const OWNER_ENDING_CASES = [
  choices,
  noDefault,
  afterEnding,
  securityEnding,
  immediate,
  disclosure,
  decommission,
];
