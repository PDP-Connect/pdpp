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
import { evaluateClientDetailExpansion, evaluateOwnerDetailExpansion } from "../harness/detail-expansion-transcript.ts";
import { evaluateAsGrantIntegrity, evaluateRsGrantIntegrity } from "../harness/grant-integrity-audit.ts";
import { CORE_HTTP_VERSION, isNonDecision, requestCore, requestUrlOnWire } from "../harness/http.ts";
import { evaluateLiveUpstreamScope } from "../harness/live-upstream-scope.ts";
import { evaluateOwnerDelete } from "../harness/owner-delete-transcript.ts";
import { evaluateOwnerViewSync, evaluateOwnerViewSyncRestart } from "../harness/owner-view-sync-evidence.ts";
import { type Evaluation, unobserved } from "../harness/passive-findings.ts";
import type { CaseContext, CaseVerdict, ConformanceCase } from "../harness/runner.ts";
import { arrange, fail, inconclusive, notRun, pass } from "../harness/runner.ts";
import { evaluateAsSignedTokenStatus, evaluateRsSignedTokenStatus } from "../harness/signed-token-status.ts";
import { evaluateSyncExpansion } from "../harness/sync-expansion-transcript.ts";
import { evaluateWithheldRecord } from "../harness/withheld-record-evidence.ts";
import type { CaseScope, Evidence } from "../report/result.ts";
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

/** The id and instance of the first record of a list reply, when it is a record of `streamName`. */
function firstListedRecord(
  json: unknown,
  streamName: string
): { readonly id: string; readonly instance: string } | undefined {
  const item = object(json)?.object === "list" ? rows(json)?.[0] : undefined;
  const id = item?.id;
  const instance = item?.instance_id;
  const usable =
    typeof id === "string" && id !== "" && id !== "." && id !== ".." && typeof instance === "string" && instance !== "";
  return usable && item?.stream === streamName ? { id, instance } : undefined;
}

/** The ordinary detail read of that record, unexpanded. */
function isPlainDetail(json: unknown, id: string, instance: string, streamName: string): boolean {
  const parent = object(json);
  return (
    parent?.object === "record" &&
    parent.id === id &&
    parent.instance_id === instance &&
    parent.stream === streamName &&
    parent.deleted !== true &&
    !!object(parent.data) &&
    !object(parent.expanded)
  );
}

/**
 * A relation name for the one added expand[]: from the live owner stream metadata when it advertises one, else from
 * the operator transcript as an input only. The transcript never supplies the route or either deciding answer.
 */
async function relationToExpand(
  context: CaseContext,
  streamPath: string,
  streamName: string
): Promise<{ readonly relation: string; readonly metadata?: Evidence } | undefined> {
  const { adapter } = context;
  const owner = await adapter.ownerToken().catch(() => null);
  const metadata = owner
    ? await requestCore(adapter.baseUrl, streamPath, { token: owner, query: { ...adapter.ownerReadParams } }).catch(
        () => undefined
      )
    : undefined;
  const document = metadata?.status === 200 ? object(metadata.json) : undefined;
  const advertised = document?.name === streamName ? object(document.query)?.expand : undefined;
  const fromMetadata = Array.isArray(advertised)
    ? advertised
        .map((entry) => object(entry)?.name)
        .find((name): name is string => typeof name === "string" && name.trim() !== "")
    : undefined;
  if (fromMetadata && metadata) {
    return { relation: fromMetadata, metadata: metadata.evidence };
  }
  const archived = await adapter.passiveOperatorEvidence?.().catch(() => undefined);
  const archivedUrl = archived?.detailExpansion?.client?.expanded?.request?.url;
  const relation =
    typeof archivedUrl === "string" && archivedUrl.length <= 4096
      ? URL.parse(archivedUrl)?.searchParams.get("expand[]")
      : undefined;
  return relation?.trim() ? { relation } : undefined;
}

const clientDetailExpansion = {
  clauseId: "8.13-7",
  caseId: "8.13-7/recorded-client-detail-expansion-refusal",
  assertion:
    "A live Core client detail request adding one expand[] to a working ordinary detail read returns HTTP 400 invalid_request; lookup order is not observed.",
  observation: { kind: "protocol-visible" },
  async run(context) {
    const { adapter, streams, path } = context;
    const [stream] = streams;
    if (!stream?.name || stream.name === "." || stream.name === "..") {
      return notRun(reason.fixture("seeded-streams", "A seeded stream suitable for a live client detail read."));
    }
    const grant = await adapter.issueGrant({ streams: [{ name: stream.name, fields: stream.fields }] });
    if (!grant?.accessToken) {
      return notRun(reason.control("issueGrant", "An ordinary client grant for the seeded detail stream."));
    }
    const token = grant.accessToken;
    const streamPath = path(`/streams/${encodeURIComponent(stream.name)}`);
    const recordsPath = `${streamPath}/records`;
    const list = await requestCore(adapter.baseUrl, recordsPath, { token, query: { limit: "1" } });
    const listed = list.status === 200 ? firstListedRecord(list.json, stream.name) : undefined;
    if (!listed) {
      return notRun(reason.fixture("disposable-owner-records", "A live list record with its stream and instance."), [
        list.evidence,
      ]);
    }
    const named = await relationToExpand(context, streamPath, stream.name);
    if (!named) {
      return notRun(reason.fixture("passive-operator-records", "One named expansion for the live detail request."), [
        list.evidence,
      ]);
    }
    const detail = `${recordsPath}/${encodeURIComponent(listed.id)}`;
    const query = { instance_id: listed.instance };
    const plain = await requestCore(adapter.baseUrl, detail, { token, query });
    const evidence = [list.evidence, ...(named.metadata ? [named.metadata] : []), plain.evidence];
    if (plain.status !== 200 || !isPlainDetail(plain.json, listed.id, listed.instance, stream.name)) {
      return notRun(
        reason.fixture("positive-control", "A working ordinary client detail for the same record."),
        evidence
      );
    }
    // The same credential and route; the only change is one added expand[].
    const expanded = await requestCore(adapter.baseUrl, detail, {
      token,
      query: { ...query, "expand[]": named.relation },
    });
    evidence.push(expanded.evidence);
    if (isNonDecision(expanded.status) || expanded.status >= 500) {
      return inconclusive("The live client detail did not return an expansion validation decision.", evidence);
    }
    const capture = (reply: typeof plain) => ({
      request: {
        method: "GET",
        credentialAlias: "live-client",
        credentialKind: "client" as const,
        url: requestUrlOnWire(reply.evidence) ?? "",
        version: CORE_HTTP_VERSION,
      },
      response: { body: reply.text, status: reply.status, version: reply.headers.get("PDPP-Version") ?? "" },
    });
    const verdict = evidenceVerdict(
      evaluateClientDetailExpansion(
        { client: { plain: capture(plain), expanded: capture(expanded) } },
        targetStreamsUrl(context)
      )
    );
    return {
      ...verdict,
      evidence,
      observation: {
        kind: "protocol-visible",
        wireTraceSource: "live",
        provenanceNote: named.metadata
          ? "Relation name from live owner stream metadata; declaration lookup order was not observed."
          : "Relation name from the operator transcript as input only; declaration lookup order was not observed.",
      },
    };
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
