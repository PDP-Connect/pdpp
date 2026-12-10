// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Cases that read sanitized records an operator already holds. They send no
// request, build no token and contact no upstream. The field contracts and the
// rules the records are judged by live in the harness modules named below.
//
//  - signed-token revocation (Core 2.2-3, 8.3-21, 10.2-2): `harness/signed-token-status.ts`
//  - live upstream scope (Core 3.0-1): `harness/live-upstream-scope.ts`
//  - owner DELETE endpoint (Core RS-1): `harness/owner-delete-transcript.ts`
//  - sync expansion refusal (Core 8.12-27): `harness/sync-expansion-transcript.ts`
//  - withheld record continuation (Core 8.12-28): `harness/withheld-record-evidence.ts`
//  - detail expansion (Core 8.13-7 and 8.13-7a): `harness/detail-expansion-transcript.ts`
//  - grant integrity trial (Core 10.3-1): `harness/grant-integrity-audit.ts`
//
// A case never passes on missing, unusable or incomplete records. The AS and RS
// cases for one clause are separate, so each role earns its own result.

import type { PassiveOperatorEvidence } from "../harness/adapter.ts";
import { evaluateOwnerDetailExpansion } from "../harness/detail-expansion-transcript.ts";
import { evaluateAsGrantIntegrity, evaluateRsGrantIntegrity } from "../harness/grant-integrity-audit.ts";
import { requestCore } from "../harness/http.ts";
import { evaluateLiveUpstreamScope } from "../harness/live-upstream-scope.ts";
import { evaluateOwnerDelete } from "../harness/owner-delete-transcript.ts";
import { evaluateOwnerViewSync, evaluateOwnerViewSyncRestart } from "../harness/owner-view-sync-evidence.ts";
import { type Evaluation, unobserved } from "../harness/passive-findings.ts";
import type { CaseContext, CaseVerdict, ConformanceCase } from "../harness/runner.ts";
import { arrange, fail, notRun, pass } from "../harness/runner.ts";
import { evaluateAsSignedTokenStatus, evaluateRsSignedTokenStatus } from "../harness/signed-token-status.ts";
import { evaluateSyncExpansion } from "../harness/sync-expansion-transcript.ts";
import { evaluateWithheldRecord } from "../harness/withheld-record-evidence.ts";
import type { CaseScope, Evidence } from "../report/result.ts";
import { reason } from "../report/verdict.ts";
import { object } from "./record-wire.ts";

const SENTENCE_END = /\.$/u;

/** Violated findings fail the case. Anything unsettled is Not verified, never a pass. */
export function evidenceVerdict(evaluation: Evaluation): CaseVerdict {
  if (evaluation.problems.length) {
    return notRun(reason.fixture("passive-operator-records", `Unusable artifact. ${evaluation.problems.join("; ")}.`));
  }
  const broken = evaluation.findings.filter(({ state }) => state === "violated");
  if (broken.length) {
    return fail(broken.map(({ facet, detail }) => `${facet}: ${detail}`).join(" "));
  }
  const open = evaluation.findings.filter(({ state }) => state === "unobserved");
  if (open.length || evaluation.findings.length === 0) {
    return notRun(
      reason.fixture(
        "passive-operator-records",
        `Conditions not shown by the operator's records: ${open
          .map(({ facet, detail }) => `${facet} (${detail.replace(SENTENCE_END, "")})`)
          .join("; ")}.`
      )
    );
  }
  return pass();
}

type Section = keyof PassiveOperatorEvidence;

function passiveCase<S extends Section>(
  scope: CaseScope,
  slug: string,
  assertion: string,
  section: S,
  evaluate: (evidence: NonNullable<PassiveOperatorEvidence[S]>, context: CaseContext) => Evaluation
): ConformanceCase {
  return {
    ...scope,
    caseId: `${scope.requirementId ?? scope.clauseId}/${slug}`,
    assertion,
    observation: { kind: "adapter-observed" },
    async run(context: CaseContext) {
      const { adapter } = context;
      const evidence = await arrange("passiveOperatorEvidence", async () => adapter.passiveOperatorEvidence?.());
      const records = evidence?.[section];
      return records
        ? evidenceVerdict(evaluate(records as NonNullable<PassiveOperatorEvidence[S]>, context))
        : notRun(reason.input("capability:live-passthrough", `The operator supplied no ${section} records.`));
    },
  };
}

function targetStreamsUrl(context: CaseContext): URL {
  return new URL(context.path("/streams/"), context.adapter.baseUrl);
}

/** Owner metadata advertises a name in query.expand and declares its target in relationships. */
function hasDeclaredExpansion(document: Record<string, unknown>, allowedStreams: ReadonlySet<string>): boolean {
  const advertised = object(document.query)?.expand;
  const { relationships } = document;
  if (!(Array.isArray(advertised) && Array.isArray(relationships))) {
    return false;
  }
  return advertised.some((entry: unknown) => {
    const name = object(entry)?.name;
    if (typeof name !== "string" || !name.trim()) {
      return false;
    }
    const declarations = relationships
      .map((item: unknown) => object(item))
      .filter((item) => item?.name === name.trim());
    if (declarations.length !== 1) {
      return false;
    }
    const target = declarations[0]?.stream;
    return typeof target === "string" && allowedStreams.has(target);
  });
}

const clientDetailExpansion = {
  clauseId: "8.13-7",
  caseId: "8.13-7/recorded-client-detail-expansion-refusal",
  assertion:
    "Core client detail refuses expansion with HTTP 400 invalid_request; this case observes only the owner's advertised relation, not the client reply or declaration lookup order.",
  observation: { kind: "protocol-visible" },
  async run({ adapter, streams, path }) {
    const names = new Set(streams.map(({ name }) => name).filter((name) => name && name !== "." && name !== ".."));
    if (names.size === 0) {
      return notRun(reason.fixture("seeded-streams", "A seeded stream for the ordinary owner metadata read."));
    }
    const owner = await adapter.ownerToken().catch(() => null);
    if (!owner) {
      return notRun(reason.fixture("live-owner-expansion-metadata", "An ordinary owner metadata read in this run."));
    }

    const evidence: Evidence[] = [];
    let matchedMetadata = false;
    for (const name of names) {
      // biome-ignore lint/performance/noAwaitInLoops: stop at the first usable metadata document and retain only attempted exchanges.
      const reply = await requestCore(adapter.baseUrl, path(`/streams/${encodeURIComponent(name)}`), {
        token: owner,
        query: { ...adapter.ownerReadParams },
      }).catch(() => undefined);
      if (!reply) {
        continue;
      }
      evidence.push(reply.evidence);
      const document = reply.status === 200 ? object(reply.json) : undefined;
      if (document?.object !== "stream_metadata" || document.name !== name) {
        continue;
      }
      matchedMetadata = true;
      if (hasDeclaredExpansion(document, names)) {
        // The published relationship does not establish client authorization or the runtime refusal.
        return notRun(
          reason.fixture(
            "same-run-client-detail-evidence",
            "Independently attributable client detail captures under a verified grant for both the parent and related stream."
          ),
          evidence
        );
      }
    }
    return notRun(
      reason.fixture(
        "live-owner-expansion-metadata",
        matchedMetadata
          ? "A current owner expansion matching an unambiguous relationship to a seeded target stream."
          : "A readable current owner stream metadata response from the configured resource server."
      ),
      evidence
    );
  },
} satisfies ConformanceCase;

export const PASSIVE_OPERATOR_EVIDENCE_CASES = [
  clientDetailExpansion,
  passiveCase(
    { clauseId: "8.13-7a" },
    "recorded-owner-detail-expansion",
    "Where a working ordinary owner list expands a relation for the same parent and credential, the recorded owner detail expands that relation and includes the observed related record.",
    "detailExpansion",
    (records, context) => evaluateOwnerDetailExpansion(records, targetStreamsUrl(context))
  ),
  passiveCase(
    { requirementId: "RS-1" },
    "recorded-owner-delete-endpoint",
    "A recorded Core owner DELETE with independently established delete authority for the exact disposable record reaches the endpoint.",
    "ownerDelete",
    (records, context) => evaluateOwnerDelete(records, targetStreamsUrl(context))
  ),
  passiveCase(
    { requirementId: "RS-21" },
    "recorded-sync-expansion-refusals",
    "Recorded Core changes_since lists under client and owner credentials reject expand[] and expand_limit[...] independently with HTTP 400 invalid_request, with working same-credential sync controls.",
    "syncExpansion",
    (records, context) => {
      const evaluation = evaluateSyncExpansion(records, targetStreamsUrl(context));
      return {
        ...evaluation,
        findings: evaluation.findings.map((finding) =>
          // The shared evaluator gives this optional-label disagreement no separate finding code.
          // It cannot decide this case, and stripping the label could credit an unrelated refusal.
          finding.state === "violated" && finding.detail.startsWith("The refusal names ")
            ? unobserved(finding.facet, `Refusal attribution is not established. ${finding.detail}`)
            : finding
        ),
      };
    }
  ),
  passiveCase(
    { requirementId: "AS-8" },
    "signed-token-status-inactive-after-revocation-before-expiry",
    "The AS's own records show a self-contained signed access token active before revocation and inactive after its acknowledged revocation, while the token is unexpired and a same-scope control stays active.",
    "signedTokenStatus",
    evaluateAsSignedTokenStatus
  ),
  passiveCase(
    { requirementId: "RS-3" },
    "signed-token-refused-after-revocation-before-expiry",
    "The RS's ordinary same-path reads show a signed access token accepted before revocation and refused after the positive-result deadline but before expiry, from a recorded status resolution, while a same-scope control is still served.",
    "signedTokenStatus",
    evaluateRsSignedTokenStatus
  ),
  passiveCase(
    { requirementId: "AS-3" },
    "corrupted-grant-record-not-accepted-wider-than-original",
    "In an archived audit of a synthetic corrupted grant, the AS's own decisions accept the original and an independently authorized wider grant, and never accept the widened copy beyond the original scope. Integrity at every other boundary is left to review.",
    "grantIntegrity",
    evaluateAsGrantIntegrity
  ),
  passiveCase(
    { requirementId: "RS-2" },
    "corrupted-grant-record-discloses-nothing-beyond-original",
    "In an archived audit of a synthetic corrupted grant, the RS's own reads serve the original and an independently authorized wider grant, and under the widened copy refuse and disclose nothing beyond the original scope. Integrity at every other boundary is left to review.",
    "grantIntegrity",
    evaluateRsGrantIntegrity
  ),
  passiveCase(
    { requirementId: "RS-7" },
    "next-owner-session-returns-withheld-tombstone",
    "The next owner sync under the same scope and query returns a tombstone for a record withheld after deletion.",
    "withheldRecord",
    ({ deleted }, context) =>
      deleted
        ? evaluateWithheldRecord(deleted, "deleted", targetStreamsUrl(context))
        : { problems: ["Missing deletion trial"], findings: [] }
  ),
  passiveCase(
    { requirementId: "RS-7" },
    "next-owner-session-returns-withheld-reinserted-record",
    "The next owner sync under the same scope and query returns the current version of the withheld record after reinsertion with identical projected data.",
    "withheldRecord",
    ({ reinserted }, context) =>
      reinserted
        ? evaluateWithheldRecord(reinserted, "reinserted", targetStreamsUrl(context))
        : { problems: ["Missing reinsertion trial"], findings: [] }
  ),
  passiveCase(
    { clauseId: "3.0-1" },
    "live-passthrough-stays-within-upstream-grant",
    "A downstream read that is served live from a synthetic upstream makes only upstream requests inside the upstream grant and returns only data inside it, with a complete upstream log and independently seeded scope.",
    "liveUpstreamScope",
    evaluateLiveUpstreamScope
  ),
  passiveCase(
    { requirementId: "RS-21" },
    "owner-view-field-change-invalidates-checkpoint",
    "The resource server refuses an existing owner sync checkpoint after the same named view resolves to different fields. The checkpoint works before the change and a fresh session works after it.",
    "ownerViewSync",
    (records, context) => evaluateOwnerViewSync(records, targetStreamsUrl(context))
  ),
  passiveCase(
    { clauseId: "8.12-26" },
    "recorded-owner-view-sync-restart",
    "After receiving invalid_cursor for an unexpired checkpoint after a named owner view changes, the same client sends changes_since=beginning for that view without a cursor.",
    "ownerViewSyncClient",
    (records, { adapter, path }) =>
      evaluateOwnerViewSyncRestart(records, {
        targetId: adapter.targetId,
        targetVersion: adapter.targetVersion,
        streamsUrl: new URL(path("/streams/"), adapter.baseUrl),
      })
  ),
] as const;
