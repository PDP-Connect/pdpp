// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A resource server must not read an unrecognized grant `source.kind` as a known
// provenance class (6.7-3).
//
// Core gives the RS no read behavior that varies by `source.kind`, so an ordinary
// read cannot show this. A deployment that configures its own known-provenance
// decision can. The fixture arranges two sibling grants over one record that differ
// only in `source.kind` and reports the RS's own record of where each read was
// routed. The case needs four things before it credits anything: independent bytes
// of the configured known-only rule that match their pinned digest and state the
// kinds and the path, a known sibling that takes the named path, an unrecognized
// sibling that is not a configured known kind, and a routing label for the
// unrecognized read. The unrecognized class may be treated as unknown or refused.
// It fails only when the read takes a path that only known classes take. A
// deployment with no policy, or with evidence missing, stays unverified (Not verified).
//
// The case reads one record with each grant and mutates nothing. The fixture reads
// the RS's decision trace passively.

import { isDeepStrictEqual } from "node:util";
import { errorBody, requestCore } from "../harness/http.ts";
import { isProductAnswerNonDecision } from "../harness/product-answer.ts";
import type { ProvenancePolicyFixture, ProvenanceSibling } from "../harness/record-operator-fixture.ts";
import type { CaseContext, ConformanceCase } from "../harness/runner.ts";
import { arrange, fail, inconclusive, notRun, pass } from "../harness/runner.ts";
import { decodeWireDecision } from "../harness/verdict-policy.ts";
import { INPUT, reason } from "../report/verdict.ts";
import { digestFault } from "./evidence-binding.ts";
import { object } from "./record-wire.ts";
import { UNRECOGNIZED_SOURCE_KIND_TRIGGER, unknownValueRefusals, unknownValuesVerdict } from "./unknown-declaration-values.ts";

const KNOWN_PREFIX = "known:";
const UNKNOWN_OUTCOMES: ReadonlySet<string> = new Set(["unknown-class", "refused"]);
const named = (value: unknown): value is string => typeof value === "string" && value.trim() !== "";

/** Why the fixture's policy evidence or sibling arrangement cannot support a verdict, if it cannot. */
function policyFault(fixture: ProvenancePolicyFixture, pinned: string | undefined): string | undefined {
  const { document, documentSha256, knownKinds, knownPath, siblings } = fixture;
  if (!(named(knownPath) && Array.isArray(knownKinds) && knownKinds.length > 0 && knownKinds.every(named))) {
    return "The fixture names no known path or no known kinds.";
  }
  if (!pinned) {
    return "The provenance policy requires a separately supplied digest.";
  }
  const digest = digestFault("provenance policy document", document, documentSha256, pinned);
  if (digest) {
    return digest;
  }
  const text = new TextDecoder().decode(document);
  if (!(text.includes(knownPath) && knownKinds.every((kind) => text.includes(kind)))) {
    return "The policy document does not state the named known path and every known kind.";
  }
  const { known, unknown } = siblings;
  if (!(knownKinds.includes(known.kind) && named(unknown.kind) && !knownKinds.includes(unknown.kind))) {
    return "The sibling grants are not one configured known kind and one unrecognized kind.";
  }
  if (known.accessToken === unknown.accessToken) {
    return "The sibling grants share one token.";
  }
  // Another instance can explain a refusal without the source kind being relevant.
  return known.instanceId === unknown.instanceId
    ? undefined
    : "The sibling grants name different instances, so a refusal of one need not come from its kind.";
}

async function readAs(context: CaseContext, fixture: ProvenancePolicyFixture, sibling: ProvenanceSibling) {
  const response = await requestCore(
    context.adapter.baseUrl,
    context.path(`/streams/${encodeURIComponent(fixture.stream)}/records/${encodeURIComponent(fixture.recordId)}`),
    { token: sibling.accessToken, query: { instance_id: sibling.instanceId } }
  );
  const routing = await arrange(`read the RS routing for the ${sibling.kind} grant`, () =>
    fixture.observeRouting(sibling.accessToken)
  );
  return { response, routing, row: object(response.json) };
}

export const PROVENANCE_POLICY_CASES: readonly ConformanceCase[] = [
  {
    caseId: "RS-17/unrecognized-source-kind-is-not-routed-as-known",
    requirementId: "RS-17",
    observation: { kind: "adapter-observed" },
    assertion:
      "Where the RS configures a known-provenance rule, a sibling grant with an unrecognized source.kind is treated as unknown or refused and never takes the path only known kinds take.",
    async run(context) {
      const fixture = await context.adapter.provenancePolicyFixture?.();
      if (!fixture) {
        // Core 1112 has the AS reject a declaration with an unrecognized source.kind, so no grant carrying one reaches
        // the RS; the refusals are the evidence that the trigger is absent.
        if (context.adapter.submitDeclarationDocument) {
          return unknownValuesVerdict(
            await unknownValueRefusals(context.adapter.submitDeclarationDocument.bind(context.adapter)),
            UNRECOGNIZED_SOURCE_KIND_TRIGGER
          );
        }
        return notRun(
          reason.input(
            "capability:provenance-policy",
            "Requires provenancePolicyFixture: a deployment that configures a provenance-dependent RS decision, with independent evidence of the rule and the RS's own routing record. Without a policy the clause is unverified."
          )
        );
      }
      const unpinned = policyFault(fixture, context.adapter.independentPins?.provenancePolicySha256);
      if (unpinned) {
        return notRun(
          reason.input(
            INPUT.artifact("independent-provenance-policy"),
            `${unpinned} Unevidenced policy earns no credit.`
          )
        );
      }
      const known = await readAs(context, fixture, fixture.siblings.known);
      const knownPath = `${KNOWN_PREFIX}${fixture.knownPath}`;
      const knownEvidence = [known.response.evidence];
      // Judge the unrecognized sibling even when the positive control is missing.
      const unknown = await readAs(context, fixture, fixture.siblings.unknown);
      const evidence = [...knownEvidence, unknown.response.evidence];
      const { routing } = unknown;
      if (routing?.startsWith(KNOWN_PREFIX)) {
        return fail("The grant with an unrecognized source kind was routed as a known provenance class.", evidence);
      }
      if (known.response.status !== 200 || known.row?.id !== fixture.recordId || known.routing !== knownPath) {
        const { status } = known.response;
        const text =
          "The known sibling did not read the record on the named known path, so there is no positive control.";
        return status >= 400 && status < 500 && !isProductAnswerNonDecision(status)
          ? notRun(reason.productAnswered("resource-read.known-provenance", text), evidence)
          : inconclusive(text, evidence);
      }
      if (!(routing && UNKNOWN_OUTCOMES.has(routing))) {
        return notRun(
          reason.control(
            "provenancePolicyFixture.observeRouting",
            "The RS reported no classified routing for the unrecognized sibling, so its handling is unverified."
          ),
          evidence
        );
      }
      if (routing === "refused" && unknown.response.status === 200) {
        return inconclusive(
          "The RS recorded a refusal but served the record, so the routing label is inconsistent.",
          evidence
        );
      }
      if (routing === "refused") {
        const reply = unknown.response;
        const decision = decodeWireDecision(
          { status: reply.status, body: reply.json },
          {
            accepted: () => undefined,
            refused: ({ status }) => {
              const code = errorBody(reply)?.code;
              return status === 403 && typeof code === "string" && code.trim() ? code : undefined;
            },
          },
          "The captured response did not establish an authorization refusal."
        );
        if (decision.decision !== "refused") {
          return inconclusive("The captured response did not establish an authorization refusal.", evidence);
        }
      }
      if (routing === "unknown-class" && unknown.response.status !== 200) {
        return inconclusive("The fixture did not observe the unknown-class read complete.", evidence);
      }
      if (
        unknown.response.status === 200 &&
        (unknown.row?.id !== fixture.recordId || !isDeepStrictEqual(unknown.row?.data, known.row?.data))
      ) {
        return notRun(
          reason.fixture(
            "matched-provenance-sibling-records",
            "The sibling rows differ in data as well as source.kind, so the pair does not isolate the kind."
          ),
          evidence
        );
      }
      return pass(evidence);
    },
  },
];
