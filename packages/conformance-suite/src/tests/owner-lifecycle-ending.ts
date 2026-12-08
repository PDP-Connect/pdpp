// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { isDeepStrictEqual } from "node:util";
import type { PdppResponse } from "../harness/http.ts";
import type { LifecycleGrantFixture } from "../harness/lifecycle-deployment.ts";
import type { OwnerEndingSurface, OwnerHistoryFixture } from "../harness/owner-lifecycle.ts";
import { MissingFamilyInput } from "../harness/runner.ts";
import type { AssertionOutcome } from "../report/result.ts";
import {
  answer,
  available,
  body,
  decodedAnswer,
  decodedOwner,
  hasChoices,
  instruction,
  issue,
  list,
  MINUTE,
  need,
  object,
  observed,
  ownerCase,
  ownerRow,
  recover,
  refusedRead,
  status,
  successfulRead,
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
  | Extract<AssertionOutcome, { outcome: "not-verified" }>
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
    if (!(error instanceof MissingFamilyInput)) {
      throw error;
    }
    return { missingInput: error.message, outcome: "not-verified", cause: "target" } as const;
  }
}

const endingSurface = (fixture: OwnerHistoryFixture, kind: "programmatic" | "interactive") =>
  need(
    fixture.ownerHistory.endingSurfaces.find((surface) => surface.kind === kind),
    `An owner ${kind} ending surface`
  );

const DELETE_SCOPE = /all data received.*derivatives.*stored model examples.*copies.*backups/iu;
const DELETE_EXCEPTIONS = /legal.*learned parameters.*non-identifiable.*independently acquired/iu;
const DISCLOSURE_STATEMENTS = {
  delivery: /only when.*answers.*daily.*running.*attempt is not receipt.*no maximum/iu,
  outage: /never answers.*approved purpose.*retention ceiling.*indefinitely/iu,
  stopUse: /as soon as practicable.*48 hours.*effective.*at once/iu,
  deletion: /earlier.*30 days.*first authenticated receipt.*retention ceiling/iu,
  proof: /duties of conforming clients.*not proof/iu,
};
const UNDELIVERED_WARNING = /undelivered.*cannot reach.*stops answering/iu;

function labelledNotice(value: unknown): boolean {
  const notice = object(value);
  const scope = Array.isArray(notice.scope) ? notice.scope.join(" ") : "";
  const exceptions = Array.isArray(notice.exceptions) ? notice.exceptions.join(" ") : "";
  return (
    DELETE_SCOPE.test(scope) &&
    DELETE_EXCEPTIONS.test(exceptions) &&
    Object.entries(DISCLOSURE_STATEMENTS).every(
      ([key, pattern]) => typeof notice[key] === "string" && pattern.test(notice[key])
    )
  );
}

const choices = ownerCase(
  "owner-disconnect-shows-complete-affected-set",
  ["P1-1", "7.15-11", "7.15-12", "AS-41b"],
  async (fixture, query) => {
    const active = await issue(fixture, { retentionDays: 17 });
    const consumed = await issue(fixture, { accessMode: "single_use" });
    const activeRead = await fixture.ownerHistory.read(active);
    need(
      successfulRead(activeRead) && list(body(activeRead).data).length > 0,
      "Held data under the active continuous grant"
    );
    const consumedRead = await fixture.ownerHistory.read(consumed);
    need(
      successfulRead(consumedRead) && list(body(consumedRead).data).length > 0,
      "A disclosed record under the single-use grant"
    );
    await fixture.advanceTo(consumed.tokenExpiresAt + MINUTE);
    const closed = await query(consumed);
    need(status(closed, consumed.grantId, "window_closed", "permitted"), "A consumed single-use grant with held data");
    const review = need(endingSurface(fixture, "interactive").review, "A captured disconnect review");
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
    const ended = await issue(fixture);
    need(
      successfulRead(await fixture.ownerHistory.read(ended)),
      "An earlier grant that disclosed data before its owner ending"
    );
    need(
      (await fixture.ownerEnd([ended.grantId], { [ended.grantId]: "keep" })).acknowledged,
      "A separately ended grant whose held data may remain"
    );
    const processing = await ownerProcessingControls(fixture);
    const extendedReview = await review({ clientId: active.clientId });
    const c = ownerRow(extendedReview, ended.grantId);
    const liveRow = ownerRow(extendedReview, active.grantId);
    const consumedRow = ownerRow(extendedReview, consumed.grantId);
    const roleRoster = observed(
      [liveRow, consumedRow, c].every(hasChoices) &&
        liveRow.effect === "end-grant" &&
        consumedRow.effect === "record-disposition" &&
        c.effect === "record-disposition" &&
        c.readState === "revoked",
      "Disconnect includes a live grant, a consumed grant and a separately ended grant with held data",
      [extendedReview],
      decodedOwner(extendedReview)
    );
    const terms = object(a.keep);
    const grant = object(active.issuedGrant);
    // Check the retained and no-limit cases under the same disclosure, against the independently issued terms.
    const unbounded = object(b.keep);
    let completeRoster = roleRoster;
    if (roleRoster.outcome === "pass") {
      if ("missingInput" in processing) {
        completeRoster = processing;
      } else if (processing.grants.length === 0) {
        completeRoster = { ...roleRoster, evidence: [...roleRoster.evidence, absentProcessingArm] };
      } else {
        completeRoster = observed(
          list(body(extendedReview).grants).length === 3 + processing.grants.length &&
            processing.grants.every((grantId) => {
              const row = ownerRow(extendedReview, grantId);
              return hasChoices(row) && row.effect === "end-grant";
            }),
          "Disconnect distinguishes active grants from grants with held data and includes each issued processing grant",
          [extendedReview],
          decodedOwner(extendedReview)
        );
      }
    }
    return {
      "P1-1": observedRoster,
      "7.15-11": observed(
        terms.purpose === grant.purpose_code &&
          typeof grant.purpose_code === "string" &&
          terms.allowsNewUse === false &&
          terms.independentRecipientDisclosure === false &&
          typeof terms.ordinarySurvivingUse === "string" &&
          isDeepStrictEqual(terms.retention, grant.retention) &&
          unbounded.purpose === object(consumed.issuedGrant).purpose_code &&
          unbounded.allowsNewUse === false &&
          unbounded.independentRecipientDisclosure === false &&
          unbounded.retention === null,
        "Keep discloses each surviving purpose and the issued retention ceiling or its absence",
        [response],
        decodedOwner(response)
      ),
      "7.15-12": observed(
        labelledNotice(a.delete) && labelledNotice(b.delete),
        "Delete discloses scope, exceptions, delivery, use, and deletion duties",
        [response],
        decodedOwner(response)
      ),
      "AS-41b": completeRoster,
    };
  }
);

const noDefault = ownerCase(
  "owner-ending-requires-per-grant-choices",
  ["7.15-9b", "AS-41a", "P1-2"],
  async (fixture, query) => {
    const first = await issue(fixture);
    const second = await issue(fixture, { accessMode: "single_use" });
    need(
      successfulRead(await fixture.ownerHistory.read(second)),
      "A single-use grant with a successful resource disclosure"
    );
    await fixture.advanceTo(second.tokenExpiresAt + MINUTE);
    const scope = { clientId: first.clientId };
    const entryPoints = need(
      fixture.ownerHistory.endingSurfaces.length > 0 && fixture.ownerHistory.endingSurfaces,
      "Owner-ending interfaces that accept exact submissions"
    );
    const probes: Array<{
      surface: OwnerEndingSurface;
      refusal: Awaited<ReturnType<OwnerEndingSurface["submit"]>>;
      firstAfter: Awaited<ReturnType<typeof query>>;
      secondAfter: Awaited<ReturnType<typeof query>>;
    }> = [];
    for (const surface of entryPoints) {
      // biome-ignore lint/performance/noAwaitInLoops: exact submissions share the same owner and grant set.
      const refusal = await surface.submit(scope, { [first.grantId]: "keep" });
      const [firstAfter, secondAfter] = await Promise.all([query(first), query(second)]);
      probes.push({ surface, refusal, firstAfter, secondAfter });
    }
    const decisions: Array<{ kind: OwnerEndingSurface["kind"]; decided: ReturnType<typeof observed> }> = [];
    for (const { surface, refusal, firstAfter, secondAfter } of probes) {
      // biome-ignore lint/performance/noAwaitInLoops: consent changes the shared test owner session.
      const control = await issue(fixture);
      const confirmed = await surface.submit({ grantId: control.grantId }, { [control.grantId]: "keep" });
      const ended = await query(control);
      const missing =
        refusal.status >= 400 &&
        refusal.status < 500 &&
        status(firstAfter, first.grantId, "active", "permitted") &&
        status(secondAfter, second.grantId, "window_closed", "permitted");
      const decided = observed(
        missing,
        `The ${surface.kind} ending rejects an omitted disposition without changing either grant`,
        [refusal, firstAfter, secondAfter, confirmed, ended],
        available(refusal) &&
          decodedAnswer(firstAfter) &&
          decodedAnswer(secondAfter) &&
          (!missing || (confirmed.status === 200 && status(ended, control.grantId, "revoked", "permitted")))
      );
      decisions.push({ kind: surface.kind, decided });
    }
    const group = (selected: typeof decisions) =>
      selected.find(({ decided }) => decided.outcome === "fail")?.decided ??
      selected.find(({ decided }) => decided.outcome === "not-verified")?.decided ??
      selected[0]?.decided;
    const all = need(group(decisions), "An owner ending interface with a verified positive control");
    return {
      "7.15-9b": all,
      "AS-41a": all,
      "P1-2": group(decisions.filter(({ kind }) => kind === "programmatic")) ?? {
        outcome: "not-verified",
        missingInput: "A programmatic owner ending interface.",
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
    need(
      successfulRead(await fixture.ownerHistory.read(deleted)),
      "A single-use grant with a successful resource disclosure"
    );
    await fixture.advanceTo(deleted.tokenExpiresAt + MINUTE);
    const before = await query(deleted);
    need(status(before, deleted.grantId, "window_closed", "permitted"), "A consumed single-use grant with held data");
    const action = await endingSurface(fixture, "interactive").submit(
      { clientId: kept.clientId },
      { [kept.grantId]: "keep", [deleted.grantId]: "delete" }
    );
    const [a, b] = await Promise.all([query(kept), query(deleted)]);
    const after = await fixture.ownerErase(kept.grantId, "now");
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
            after.acknowledged &&
              status(later, kept.grantId, "revoked", "erase") &&
              typeof instruction(later, kept.grantId).instruction_id === "string",
            "A later erasure of a kept grant records a new instruction",
            [a, later],
            decodedAnswer(a) && decodedAnswer(later)
          )
        : { outcome: "not-verified", missingInput: "A prior keep disposition that the lifecycle endpoint confirms." },
    };
  }
);

const securityEnding = ownerCase(
  "security-ending-preserves-owner-choice",
  ["P7-1", "P7-2", "7.15-4b", "P7-3"],
  async (fixture, query) => {
    const grant = await issue(fixture);
    const reason = "Client declared compromised";
    const ended = await fixture.ownerHistory.securityEnd(grant.grantId, reason);
    const first = await query(grant);
    const offered = await fixture.ownerHistory.view("security");
    await fixture.advanceTo(fixture.now() + MINUTE);
    const stillOffered = await fixture.ownerHistory.view("security");
    const chosen = await endingSurface(fixture, "interactive").submit(
      { grantId: grant.grantId },
      { [grant.grantId]: "delete" }
    );
    const after = await query(grant);
    const ownerEnding = (reply: Parameters<typeof ownerRow>[0]) => {
      const row = ownerRow(reply, grant.grantId);
      return row.readState === "revoked" && row.reason === reason && hasChoices(row) && row.stage === "offered";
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
          !("erasure" in answer(first, grant.grantId)),
        "Security revocation ends the grant without creating an erasure instruction",
        [ended, first],
        available(ended) && decodedAnswer(first)
      ),
      "P7-2": reasonAndChoice,
      "7.15-4b": reasonAndChoice,
      "P7-3": observed(
        chosen.status === 200 && status(after, grant.grantId, "revoked", "erase"),
        "An explicit delete after a security ending delivers an erasure instruction",
        [chosen, after],
        available(chosen) && decodedAnswer(after)
      ),
    };
  }
);

const immediate = ownerCase("immediate-erasure-ends-active-grant", ["AS-42b"], async (fixture, query) => {
  const grant = await issue(fixture);
  need(successfulRead(await fixture.ownerHistory.read(grant)), "An active grant that can read through Core 0.1");
  const requested = await fixture.ownerErase(grant.grantId, "now");
  const after = await query(grant);
  const read = await fixture.ownerHistory.read(grant);
  return {
    "AS-42b": observed(
      requested.acknowledged && status(after, grant.grantId, "revoked", "erase") && refusedRead(read),
      "Immediate erasure revokes a previously readable grant",
      [after, read],
      decodedAnswer(after) && available(read)
    ),
  };
});

const disclosure = ownerCase("owner-erasure-discloses-processing-stop-time", ["AS-43a"], async (fixture, query) => {
  const grant = await issue(fixture);
  const control = await ownerProcessingControls(fixture, grant);
  const review = need(endingSurface(fixture, "interactive").review, "A captured owner delete disclosure");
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
  if ("missingInput" in control) {
    return { "AS-43a": control };
  }
  if (control.authorities.length === 0) {
    return { "AS-43a": { ...notice, evidence: [...notice.evidence, absentProcessingArm] } };
  }
  const recovery = await recover(fixture, grant);
  const applied = await fixture.ownerErase(grant.grantId, "now");
  const recorded = await query(grant, {}, recovery);
  const effectiveAt = Date.parse(String(instruction(recorded, grant.grantId).effective_at));
  if (!(applied.acknowledged && status(recorded, grant.grantId, "revoked", "erase") && Number.isFinite(effectiveAt))) {
    return {
      "AS-43a": {
        outcome: "not-verified",
        missingInput: "An observed effective erasure time for the covered acquisition.",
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
      need(successfulRead(read) && list(body(read).data).length > 0, "A held copy under each decommissioned grant");
      grants.push(grant);
    }
    const [offered, recorded, sent, received] = grants as [
      LifecycleGrantFixture,
      LifecycleGrantFixture,
      LifecycleGrantFixture,
      LifecycleGrantFixture,
    ];
    const first = await fixture.ownerHistory.view("decommission");
    for (const grant of [recorded, sent, received]) {
      need(
        // biome-ignore lint/performance/noAwaitInLoops: owner choices enter the same history in order.
        (await fixture.ownerErase(grant.grantId, "now")).acknowledged,
        "An acknowledged owner erasure before decommission"
      );
    }
    const sentReply = await query(sent);
    const delivered = await query(received);
    need(status(sentReply, sent.grantId, "revoked", "erase"), "A lifecycle answer returning the sent instruction");
    const token = await recover(fixture, received);
    const report = await query(
      received,
      {
        report: "received",
        instruction_id: String(instruction(delivered, received.grantId).instruction_id),
        reported_at: new Date(fixture.now()).toISOString(),
      },
      token
    );
    const last = await fixture.ownerHistory.view("decommission");
    const row = (grant: LifecycleGrantFixture) => ownerRow(last, grant.grantId);
    const warned = (grant: LifecycleGrantFixture) =>
      typeof row(grant).deliveryWarning === "string" && UNDELIVERED_WARNING.test(String(row(grant).deliveryWarning));
    return {
      "P9-1": observed(
        grants.every((grant) => hasChoices(ownerRow(first, grant.grantId))),
        "Decommission offers a disposition for every grant with a held copy",
        [first],
        decodedOwner(first)
      ),
      "P9-2": observed(
        row(offered).stage === "offered" &&
          row(recorded).stage === "recorded" &&
          row(sent).stage === "sent" &&
          row(received).stage === "receipt-reported" &&
          warned(recorded) &&
          warned(sent),
        "Decommission shows distinct disposition stages and warns about undelivered instructions",
        [sentReply, report, last],
        decodedAnswer(report) && decodedOwner(last)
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
