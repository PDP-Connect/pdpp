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
import { decidingRun } from "../harness/case-exchanges.ts";
import { errorBody, isNonDecision, requestCore } from "../harness/http.ts";
import { evaluateLiveUpstreamScope } from "../harness/live-upstream-scope.ts";
import { evaluateOwnerDelete } from "../harness/owner-delete-transcript.ts";
import { evaluateOwnerViewSync, evaluateOwnerViewSyncRestart } from "../harness/owner-view-sync-evidence.ts";
import { type Evaluation, unobserved } from "../harness/passive-findings.ts";
import { publishedCode } from "../harness/published-failure.ts";
import type { CaseContext, CaseVerdict, ConformanceCase } from "../harness/runner.ts";
import { arrange, fail, inconclusive, notRun, pass } from "../harness/runner.ts";
import { evaluateRsSignedTokenStatus } from "../harness/signed-token-status.ts";
import { evaluateSyncExpansion } from "../harness/sync-expansion-transcript.ts";
import { evaluateWithheldRecord } from "../harness/withheld-record-evidence.ts";
import type { CaseScope } from "../report/result.ts";
import { reason } from "../report/verdict.ts";
import { object, rows } from "./record-wire.ts";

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
  evaluate: (evidence: NonNullable<PassiveOperatorEvidence[S]>, context: CaseContext) => Evaluation,
  variant?: string,
  /** The adapter's reads are the exchanges the verdict rests on, so they are kept as deciding rows. */
  decidedByReads = false
): ConformanceCase {
  return {
    ...scope,
    caseId: `${scope.requirementId ?? scope.clauseId}/${slug}`,
    assertion,
    observation: { kind: "adapter-observed" },
    async run(context: CaseContext) {
      const { adapter } = context;
      const read = () =>
        arrange("passiveOperatorEvidence", async () => adapter.passiveOperatorEvidence?.(section, variant));
      const evidence = await (decidedByReads ? decidingRun(read) : read());
      const records = evidence?.[section];
      return records
        ? evidenceVerdict(evaluate(records as NonNullable<PassiveOperatorEvidence[S]>, context))
        : notRun(
            section === "liveUpstreamScope"
              ? reason.input("capability:live-passthrough", "The operator supplied no liveUpstreamScope records.")
              : reason.fixture("passive-operator-records", `The operator supplied no ${section} records.`)
          );
    },
  };
}

function targetStreamsUrl(context: CaseContext): URL {
  return new URL(context.path("/streams/"), context.adapter.baseUrl);
}

const clientDetailExpansion = {
  clauseId: "8.13-7",
  caseId: "8.13-7/recorded-client-detail-expansion-refusal",
  assertion:
    "A client-token single-record read that sends expand[] is refused with HTTP 400 invalid_request, whether or not the product declares any expansion. The declared-relation leg and the declaration lookup order are not observed.",
  observation: { kind: "protocol-visible" },
  async run({ adapter, streams, path }) {
    const stream = streams[0];
    if (!stream) {
      return notRun(reason.fixture("seeded-streams", "A seeded stream for the ordinary client reads."));
    }
    const grant = await adapter.issueGrant({ streams: [{ name: stream.name, fields: [...stream.fields] }] });
    if (!grant) {
      return notRun(reason.control("issueGrant", "The target could not issue a grant for a seeded stream."));
    }
    const base = path(`/streams/${encodeURIComponent(stream.name)}/records`);
    const listed = await requestCore(adapter.baseUrl, base, { token: grant.accessToken, query: { limit: "1" } });
    const first = listed.status === 200 ? rows(listed.json)?.[0] : undefined;
    const key = first?.key ?? first?.id;
    if (typeof key !== "string") {
      return notRun(
        reason.fixture("client-readable-record", "A record readable under the client grant, to ask for in detail."),
        [listed.evidence]
      );
    }
    const refused = await decidingRun(() =>
      requestCore(adapter.baseUrl, `${base}/${encodeURIComponent(key)}`, {
        token: grant.accessToken,
        query: { "expand[]": "pdpp_conformance_undeclared_relation" },
      })
    );
    if (isNonDecision(refused.status)) {
      return inconclusive(`HTTP ${refused.status} did not decide this resource-server check.`, [
        listed.evidence,
        refused.evidence,
      ]);
    }
    const code = object(object(refused.json)?.error)?.code;
    if (refused.status !== 400 || code !== "invalid_request") {
      return fail(
        `Expected HTTP 400 invalid_request for a client-token detail read with expand[], got ${refused.status}${typeof code === "string" ? ` ${code}` : ""}.`,
        [listed.evidence, refused.evidence]
      );
    }
    return pass([listed.evidence, refused.evidence]);
  },
} satisfies ConformanceCase;

/**
 * Where the operator supplies no recorded trial, the same duty is observed with the deployment's own owner reads: an
 * owner sync checkpoint of a named view, the view's published fields changed through the deployment's declaration
 * route, then the unused checkpoint presented again (Core 2253, 2492, 2600).
 */
function withOwnerReads(recorded: ConformanceCase): ConformanceCase {
  return {
    ...recorded,
    async run(context: CaseContext) {
      const result = await recorded.run(context);
      if (result.outcome !== "not-run") {
        return result;
      }
      return (await ownerViewReads(context)) ?? result;
    },
  };
}

async function ownerViewReads(context: CaseContext): Promise<CaseVerdict | undefined> {
  const { adapter, path } = context;
  const family = adapter.families?.resources;
  const view = family?.fixture.ownerQuery?.view;
  const change = family?.fixture.ownerQuery?.changeView;
  const token = family?.ownerToken;
  const stream = family?.fixture.cast.streams.primary;
  if (!(family && view && change && token && stream)) {
    return undefined;
  }
  const list = (query: Record<string, string>) =>
    requestCore(adapter.baseUrl, path(`/streams/${encodeURIComponent(stream)}/records`), {
      token,
      query: { view, limit: "100", ...query },
    });
  const checkpointOf = (reply: Awaited<ReturnType<typeof list>>) => {
    const body = object(reply.json);
    return reply.status === 200 && body?.has_more === false && typeof body.next_changes_since === "string"
      ? body.next_changes_since
      : undefined;
  };
  const first = await list({ changes_since: "beginning" });
  const second = await list({ changes_since: "beginning" });
  const used = checkpointOf(first);
  const unused = checkpointOf(second);
  const evidence = [first.evidence, second.evidence];
  if (!(used && unused)) {
    return inconclusive("A terminal owner checkpoint for the named view, issued twice before the view changes.", evidence);
  }
  const stable = await list({ changes_since: used });
  evidence.push(stable.evidence);
  if (checkpointOf(stable) === undefined) {
    return inconclusive("The first checkpoint worked before the view changed.", evidence);
  }
  await arrange("change the fields the view publishes", () => change(["body"]));
  try {
    const restarted = await list({ changes_since: "beginning" });
    const resumed = await list({ changes_since: unused });
    evidence.push(restarted.evidence, resumed.evidence);
    const names = new Set((rows(restarted.json) ?? []).flatMap((row) => Object.keys(object(row.data) ?? {})));
    if (checkpointOf(restarted) === undefined || !names.has("body") || names.has("title")) {
      return inconclusive("A fresh session that serves the view's changed fields.", evidence);
    }
    if (isNonDecision(resumed.status)) {
      return inconclusive(`HTTP ${resumed.status} did not decide the checkpoint presented after the view changed.`, evidence);
    }
    return resumed.status === 400 && errorBody(resumed)?.code === "invalid_cursor"
      ? pass(evidence)
      : fail(
          `The checkpoint of the unchanged view returned HTTP ${resumed.status} ${publishedCode(errorBody(resumed)?.code)} after the view resolved to other fields, instead of 400 invalid_cursor.`,
          evidence
        );
  } finally {
    await arrange("restore the fields the view publishes", () => change(["title"]));
  }
}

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
    evaluateAsGrantIntegrity,
    undefined,
    true
  ),
  passiveCase(
    { requirementId: "RS-2" },
    "corrupted-grant-record-discloses-nothing-beyond-original",
    "In an archived audit of a synthetic corrupted grant, the RS's own reads serve the original and an independently authorized wider grant, and under the widened copy refuse and disclose nothing beyond the original scope. Integrity at every other boundary is left to review.",
    "grantIntegrity",
    evaluateRsGrantIntegrity,
    undefined,
    true
  ),
  passiveCase(
    { requirementId: "RS-7" },
    "next-owner-session-returns-withheld-tombstone",
    "The next owner sync under the same scope and query returns a tombstone for a record withheld after deletion.",
    "withheldRecord",
    ({ deleted }, context) =>
      deleted
        ? evaluateWithheldRecord(deleted, "deleted", targetStreamsUrl(context))
        : { problems: ["Missing deletion trial"], findings: [] },
    "deleted",
    true
  ),
  passiveCase(
    { requirementId: "RS-7" },
    "next-owner-session-returns-withheld-reinserted-record",
    "The next owner sync under the same scope and query returns the current version of the withheld record after reinsertion with identical projected data.",
    "withheldRecord",
    ({ reinserted }, context) =>
      reinserted
        ? evaluateWithheldRecord(reinserted, "reinserted", targetStreamsUrl(context))
        : { problems: ["Missing reinsertion trial"], findings: [] },
    "reinserted",
    true
  ),
  passiveCase(
    { clauseId: "3.0-1" },
    "live-passthrough-stays-within-upstream-grant",
    "A downstream read that is served live from a synthetic upstream makes only upstream requests inside the upstream grant and returns only data inside it, with a complete upstream log and independently seeded scope.",
    "liveUpstreamScope",
    evaluateLiveUpstreamScope
  ),
  withOwnerReads(
    passiveCase(
      { requirementId: "RS-21" },
      "owner-view-field-change-invalidates-checkpoint",
      "The resource server refuses an existing owner sync checkpoint after the same named view resolves to different fields. The checkpoint works before the change and a fresh session works after it.",
      "ownerViewSync",
      (records, context) => evaluateOwnerViewSync(records, targetStreamsUrl(context))
    )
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
