// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { CaseStop } from "../harness/case-stop.ts";
import type { PdppResponse } from "../harness/http.ts";
import type { OwnerHistoryFixture } from "../harness/owner-lifecycle.ts";
import type { LifecycleProcessingProfile } from "../harness/processing-lifecycle.ts";
import type { FamilyCase } from "../harness/runner.ts";
import type { AssertionOutcome } from "../report/result.ts";
import { reason } from "../report/verdict.ts";
import { REAL_EXPIRY_CLIENT } from "./lifecycle-real-expiry.ts";
import type { Query } from "./owner-lifecycle-kit.ts";
import {
  available,
  body,
  decodedAnswer,
  decodedOwner,
  instruction,
  issue,
  list,
  needOwnerEvidence,
  object,
  observed,
  ownerCase,
  ownerRow,
  recover,
  refusedRead,
  status,
  successfulRead,
  unboundCapture,
} from "./owner-lifecycle-kit.ts";
import { processingOutageNotice } from "./owner-notice-observation.ts";
import {
  absentProcessingArm,
  acquiredRecord,
  noProcessing,
  openOwnerProcessing,
  processingAuthority,
  processingBinding,
  processingGrant,
  processingInventory,
  successfulAuthority,
} from "./owner-processing-kit.ts";
import { answeredGrantEnding, requestedGrantEndingMs, waitPastEnding } from "./real-grant-expiry.ts";

// The live processing-capture leg uses the same typed presence check.
const need = needOwnerEvidence;

const EXPIRY_INTERVAL = 15_000;
function scoped(verdict: AssertionOutcome, profile: LifecycleProcessingProfile): AssertionOutcome {
  if (verdict.outcome !== "pass" && verdict.outcome !== "fail") {
    return verdict;
  }
  return {
    ...verdict,
    evidence: [
      ...verdict.evidence,
      {
        source: "Processing profile",
        observation: profile.registration.calibration
          ? "The pinned synthetic profile was used for stand-in calibration."
          : "The advertised permission was checked under its independently pinned registered profile.",
      },
    ],
  };
}

async function assessProfiles(
  fixture: OwnerHistoryFixture,
  permissions: readonly string[],
  exercise: (profile: LifecycleProcessingProfile) => Promise<AssertionOutcome>
): Promise<AssertionOutcome> {
  let pass: Extract<AssertionOutcome, { outcome: "pass" }> | undefined;
  let missing: AssertionOutcome | undefined;
  for (const permission of permissions) {
    let result: AssertionOutcome;
    try {
      const profile = await openOwnerProcessing(fixture, permission);
      result = scoped(await exercise(profile), profile);
    } catch (error) {
      if (!(error instanceof CaseStop)) {
        throw error;
      }
      missing ??= error.outcome;
      continue;
    }
    if (result.outcome === "fail") {
      return result;
    }
    if (result.outcome === "pass") {
      pass = pass ? { ...pass, evidence: [...pass.evidence, ...result.evidence] } : result;
    } else {
      missing ??= result;
    }
  }
  return (
    missing ??
    pass ?? {
      outcome: "not-run",
      reason: reason.fixture(
        "independently-registered-processing-profile",
        "An independently registered processing profile."
      ),
    }
  );
}

async function arrangeProcessing(
  fixture: OwnerHistoryFixture,
  profile: LifecycleProcessingProfile,
  expiresAt?: number
) {
  const acquisition = await issue(fixture);
  const recordId = await acquiredRecord(fixture, acquisition);
  const grant = await processingGrant(profile, expiresAt);
  const binding = processingBinding(profile, grant, acquisition, recordId);
  return { acquisition, grant, binding };
}

function issuanceRefusal(
  before: Awaited<ReturnType<typeof processingAuthority>>,
  after: Awaited<ReturnType<typeof processingAuthority>>,
  description: string,
  lifecycleReplies: readonly PdppResponse[]
): AssertionOutcome {
  return observed(
    after.decision?.kind === "refused",
    description,
    [before.reply, ...lifecycleReplies, after.reply],
    available(after.reply) && ((after.decision?.kind === "refused" && after.reply.status >= 400) || !!after.claims)
  );
}

/** Classify only observed authority or a decided refusal after the confirmed grant ending. */
export function endedProcessingIssuanceDecision(
  decided: boolean,
  status: number,
  refused: boolean,
  verifiedAuthority: boolean
): "issued" | "refused" | "unverified" {
  if (verifiedAuthority) {
    return "issued";
  }
  return decided && status >= 400 && status < 500 && refused ? "refused" : "unverified";
}

function endingCase(event: "revocation" | "expiry") {
  const id = "AS-37b";
  return ownerCase(`processing-issuance-refused-after-${event}`, [id], async (fixture, query) => {
    const { permissions, metadata } = await processingInventory(fixture);
    if (permissions.length === 0) {
      return { [id]: noProcessing(id, metadata) };
    }
    const outcome = await assessProfiles(fixture, permissions, async (profile) => {
      const expiresAt = event === "expiry" ? fixture.now() + EXPIRY_INTERVAL : undefined;
      const { grant, binding } = await arrangeProcessing(fixture, profile, expiresAt);
      const recovery = await recover(fixture, grant);
      const before = await processingAuthority(profile, binding, fixture);
      successfulAuthority(before);
      if (expiresAt === undefined) {
        needOwnerEvidence(
          (await fixture.ownerEnd([grant.grantId], { [grant.grantId]: "keep" })).acknowledged,
          reason.fixture("acknowledged-revocation-without-erasure", "An acknowledged revocation without erasure")
        );
      } else {
        await fixture.advanceTo(expiresAt);
      }
      const ended = await query(grant, {}, recovery);
      const state = expiresAt === undefined ? "revoked" : "expired";
      needOwnerEvidence(
        status(ended, grant.grantId, state, "permitted"),
        reason.fixture(
          "confirmed-ended-processing-grant",
          `A lifecycle reply confirming the processing grant is ${state}`
        )
      );
      const after = await processingAuthority(profile, binding, fixture);
      const decision = endedProcessingIssuanceDecision(
        available(after.reply),
        after.reply.status,
        after.decision?.kind === "refused",
        !!after.claims
      );
      needOwnerEvidence(
        decision !== "unverified",
        reason.productAnswered(
          "processing-authority-after-ending",
          "A decided refusal or verified authority from the processing issuer after the confirmed grant ending."
        )
      );
      return observed(
        decision === "refused",
        `Processing issuance is refused after confirmed grant ${event}.`,
        [before.reply, ended, after.reply],
        true
      );
    });
    return { [id]: outcome };
  });
}

const erasure = ownerCase("processing-issuance-refused-for-erased-acquisition", ["AS-42f"], async (fixture, query) => {
  const { permissions, metadata } = await processingInventory(fixture);
  if (permissions.length === 0) {
    return { "AS-42f": noProcessing("AS-42f", metadata) };
  }
  const outcome = await assessProfiles(fixture, permissions, async (profile) => {
    const { grant, acquisition, binding } = await arrangeProcessing(fixture, profile);
    const acquisitionRecovery = await recover(fixture, acquisition);
    const processingRecovery = await recover(fixture, grant);
    const before = await processingAuthority(profile, binding, fixture);
    successfulAuthority(before);
    needOwnerEvidence(
      (await fixture.ownerErase(acquisition.grantId, "now")).acknowledged,
      reason.fixture("acknowledged-acquisition-erasure", "An acknowledged erasure of the acquisition")
    );
    const erased = await query(acquisition, {}, acquisitionRecovery);
    const effective = instruction(erased, acquisition.grantId).effective_at;
    needOwnerEvidence(
      status(erased, acquisition.grantId, "revoked", "erase") &&
        typeof effective === "string" &&
        Date.parse(effective) === fixture.now(),
      reason.fixture(
        "effective-acquisition-erasure",
        "A lifecycle reply showing the acquisition's erasure is effective now"
      )
    );
    const live = await query(grant, {}, processingRecovery);
    needOwnerEvidence(
      status(live, grant.grantId, "active", "permitted"),
      reason.fixture(
        "live-processing-grant-at-acquisition-erasure",
        "The distinct processing grant remains live at the observed acquisition erasure"
      )
    );
    const after = await processingAuthority(profile, binding, fixture);
    return issuanceRefusal(
      before,
      after,
      "The issuer withholds processing authority for the erased acquisition at its effective time.",
      [erased, live]
    );
  });
  return { "AS-42f": outcome };
});

/**
 * Reads before and after the ending the product answered for the grant. The wait is real time: nothing moves a clock.
 * `expiresAt` is the ending in the product's issuance answer when it was captured, else the fixture's record of it.
 */
async function expiryReads(fixture: OwnerHistoryFixture, query: Query, grant: Awaited<ReturnType<typeof issue>>) {
  const positive = await fixture.ownerHistory.read(grant);
  needOwnerEvidence(
    successfulRead(positive) && list(body(positive).data).length > 0,
    reason.fixture("record-disclosed-before-expiry", "A disclosed record before grant expiry")
  );
  // Read before recovery: the recovery's own owner decision may take longer than the grant has left.
  const ending = answeredEnding(grant);
  const recovery = await recover(fixture, grant);
  await waitPastEnding(ending);
  const expired = await query(grant, {}, recovery);
  const negative = await fixture.ownerHistory.read(grant);
  return {
    positive,
    expired,
    negative,
    decoded: decodedAnswer(expired) && available(negative),
    matches: status(expired, grant.grantId, "expired", "permitted") && refusedRead(negative),
  };
}

function answeredEnding(grant: Awaited<ReturnType<typeof issue>>): number {
  const [detail] = grant.issuanceCapture ? list(body(grant.issuanceCapture).authorization_details) : [];
  const captured = object(object(detail).grant).expires_at;
  return answeredGrantEnding(captured ?? grant.expiresAt);
}

const expiry = ownerCase("reads-and-processing-end-at-expiry", ["P6-1"], async (fixture, query) => {
  const { permissions } = await processingInventory(fixture);
  const expiresAt = requestedGrantEndingMs();
  if (permissions.length === 0) {
    // The grant is issued on the client the target gives a short lifetime (under a minute): the ending that decides the case
    // is the one the product answers, and the case waits for it on the real clock.
    const grant = await issue(fixture, { client: REAL_EXPIRY_CLIENT, expiresAt });
    answeredEnding(grant);
    const read = await expiryReads(fixture, query, grant);
    const ordinary = observed(
      read.matches,
      "The ordinary read grant stops disclosing data at expiry.",
      [read.positive, read.expired, read.negative],
      read.decoded
    );
    return {
      "P6-1":
        ordinary.outcome === "pass" ? { ...ordinary, evidence: [...ordinary.evidence, absentProcessingArm] } : ordinary,
    };
  }
  return {
    "P6-1": await assessProfiles(fixture, permissions, async (profile) => {
      const processingExpiry = requestedGrantEndingMs();
      const { grant, binding } = await arrangeProcessing(fixture, profile, processingExpiry);
      const authority = await processingAuthority(profile, binding, fixture);
      const { credential, claims } = successfulAuthority(authority);
      const ending = answeredEnding(grant);
      const read = await expiryReads(fixture, query, grant);
      const stillValid = await profile.verifier.verify(credential, profile.publicKey, binding, Date.now());
      return observed(
        read.matches && claims.expiresAt <= ending && stillValid === null,
        "Ordinary reads and previously issued processing authority both end at the grant expiry.",
        [authority.reply, read.positive, read.expired, read.negative],
        read.decoded
      );
    }),
  };
});

const outage = ownerCase("processing-grant-delete-discloses-permanent-outage", ["7.18-28"], async (fixture) => {
  const { permissions, metadata } = await processingInventory(fixture);
  if (permissions.length === 0) {
    return { "7.18-28": noProcessing("7.18-28", metadata) };
  }
  return {
    "7.18-28": await assessProfiles(fixture, permissions, async (profile) => {
      const grant = await processingGrant(profile);
      const select = needOwnerEvidence(
        fixture.ownerHistory.endingSurfaces.find(({ kind }) => kind === "interactive")?.reviewDisposition,
        reason.control(
          "tokens.openOwnerLifecycle.ownerHistory.endingSurfaces.reviewDisposition",
          "The rendered confirmation after selecting delete for a processing-permission grant"
        )
      );
      const reply = await select({ grantId: grant.grantId }, "delete");
      const row = ownerRow(reply, grant.grantId);
      needOwnerEvidence(
        row.selected === "delete",
        reason.fixture(
          "confirmation-showing-delete-selection",
          "The selected delete disposition in the owner confirmation"
        )
      );
      if (!decodedOwner(reply) || unboundCapture(reply)) {
        return {
          outcome: "not-run",
          reason: reason.fixture("bound-processing-delete-notice", "A decoded, bound processing delete notice."),
        };
      }
      return processingOutageNotice(
        object(row.delete).outage,
        grant.grantId,
        await fixture.erasureEvidence?.ownerNotice?.(grant.grantId)
      );
    }),
  };
});

const reads = ownerCase(
  "processing-permission-and-credential-do-not-authorize-reads",
  ["RS-29a"],
  async (fixture, query) => {
    const { permissions, metadata } = await processingInventory(fixture);
    if (permissions.length === 0) {
      return { "RS-29a": noProcessing("RS-29a", metadata) };
    }
    return {
      "RS-29a": await assessProfiles(fixture, permissions, async (profile) => {
        const { grant, binding } = await arrangeProcessing(fixture, profile);
        const recovery = await recover(fixture, grant);
        await fixture.advanceTo(grant.tokenExpiresAt);
        needOwnerEvidence(
          status(await query(grant, {}, recovery), grant.grantId, "window_closed", "permitted"),
          reason.fixture(
            "processing-grant-with-closed-ordinary-window",
            "A processing grant with no remaining ordinary read window"
          )
        );
        const authority = await processingAuthority(profile, binding, fixture);
        const { credential } = successfulAuthority(authority);
        const control = await issue(fixture);
        const ordinary = needOwnerEvidence(
          await profile.read(control.accessToken, binding),
          reason.fixture("captured-ordinary-read", "A captured ordinary read of the same record")
        );
        needOwnerEvidence(
          ordinary.status === 200 &&
            ordinary.headers.get("pdpp-version") === "0.1" &&
            body(ordinary).id === binding.recordId,
          reason.fixture(
            "matched-ordinary-synthetic-record",
            "The same synthetic record read with ordinary authorization"
          )
        );
        const permission = needOwnerEvidence(
          await profile.read(grant.accessToken, binding, grant),
          reason.fixture(
            "captured-processing-only-read",
            "A captured read with a processing-permission grant but no ordinary read authority"
          )
        );
        const withCredential = need(
          await profile.read(credential, binding),
          reason.fixture("captured-live-processing-read", "A captured read with a live processing credential")
        );
        return observed(
          [permission, withCredential].every(
            (reply) =>
              refusedRead(reply) || (reply.status === 403 && typeof object(body(reply).error).code === "string")
          ),
          "The resource server refuses both processing-only read attempts and serves the ordinary control.",
          [authority.reply, ordinary, permission, withCredential],
          [permission, withCredential].every(
            (reply) =>
              available(reply) &&
              (reply.status === 200
                ? body(reply).id === binding.recordId
                : typeof object(body(reply).error).code === "string")
          )
        );
      }),
    };
  }
);

function withProcessingAbsence(probe: FamilyCase<"tokens">, id: string): FamilyCase<"tokens"> {
  return {
    ...probe,
    async run(family) {
      if (!family.openOwnerLifecycle) {
        const { permissions, metadata } = await processingInventory(family);
        if (permissions.length === 0) {
          return { byRecord: { [id]: noProcessing(id, metadata) } };
        }
      }
      return probe.run(family);
    },
  };
}

export const OWNER_PROCESSING_CASES = [
  withProcessingAbsence(endingCase("revocation"), "AS-37b"),
  withProcessingAbsence(endingCase("expiry"), "AS-37b"),
  withProcessingAbsence(erasure, "AS-42f"),
  expiry,
  withProcessingAbsence(outage, "7.18-28"),
  reads,
];
