// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { isDeepStrictEqual } from "node:util";
import { errorBody, isNonDecision, requestCore } from "../harness/http.ts";
import { caseReading } from "./reading-statement.ts";
import { judgeCapturedOwnerScope } from "../harness/resource-read-provenance.ts";
import { withReferenceReviewReceipt } from "../harness/resource-review-receipts.ts";
import type { ConformanceCase } from "../harness/runner.ts";
import { arrange, fail, inconclusive, notRun, pass } from "../harness/runner.ts";
import { reason } from "../report/verdict.ts";
import { object, rows } from "./record-wire.ts";

function ownerReferenceRecord(testCase: ConformanceCase): ConformanceCase {
  return {
    ...testCase,
    async run(context) {
      return withReferenceReviewReceipt("4.11-2", await testCase.run(context));
    },
  };
}

export const RECORD_DISCLOSURE_CASES: readonly ConformanceCase[] = [
  ownerReferenceRecord({
    caseId: "RS-23/owner-scope-controls-target-resolution-without-client-grant",
    requirementId: "RS-23",
    assertion: "Owner-token references resolve only when that same owner scope can read the target.",
    async run({ adapter, path }) {
      const fixture = await adapter.resourceReferenceFixture?.();
      const owner = fixture?.ownerLookup;
      if (!(fixture && owner) || owner.allowed.accessToken === owner.restricted.accessToken) {
        return notRun(
          reason.control(
            "identities",
            "Requires two independently scoped owner tokens over the same disposable reference."
          )
        );
      }
      const { referring, target } = fixture;
      const endpoint = (stream: string, key: string) =>
        path(`/streams/${encodeURIComponent(stream)}/records/${encodeURIComponent(key)}`);
      const read = (token: string, route: string, instance: string) =>
        requestCore(adapter.baseUrl, route, { token, query: { ...adapter.ownerReadParams, instance_id: instance } });
      const targetId = typeof target.recordId === "string" ? target.recordId : JSON.stringify(target.recordId);
      const targetPath = endpoint(target.stream, targetId);
      const allowedTarget = await read(owner.allowed.accessToken, targetPath, owner.targetInstanceId);
      const restrictedTarget = await read(owner.restricted.accessToken, targetPath, owner.targetInstanceId);
      const evidence = [allowedTarget.evidence, restrictedTarget.evidence];
      const actualTarget = object(allowedTarget.json);
      if (
        allowedTarget.status !== 200 ||
        actualTarget?.id !== targetId ||
        actualTarget.instance_id !== owner.targetInstanceId ||
        ![403, 404].includes(restrictedTarget.status)
      ) {
        return fail(
          "The independent owner reads did not establish the target's allowed and restricted scopes.",
          evidence
        );
      }
      const refPath = endpoint(referring.stream, referring.id);
      const base = { source_id: target.sourceId, stream: target.stream };
      const resolved = { ...base, record_id: target.recordId, instance_id: owner.targetInstanceId };
      const redacted = { ...base, redacted: true };
      const recorded = { allowed: null as string | null, excluded: null as string | null };
      for (const [kind, scope, expected] of [
        ["allowed", owner.allowed, resolved],
        ["excluded", owner.restricted, redacted],
      ] as const) {
        const response = await read(scope.accessToken, refPath, scope.referringInstanceId);
        evidence.push(response.evidence);
        recorded[kind] = response.headers.get("request-id");
        const row = object(response.json);
        if (isNonDecision(response.status)) {
          return inconclusive(`HTTP ${response.status} did not decide this resource-server check.`, [
            response.evidence,
          ]);
        }
        if (
          response.status !== 200 ||
          row?.id !== referring.id ||
          row.instance_id !== scope.referringInstanceId ||
          !isDeepStrictEqual(object(row.data)?.[referring.field], expected)
        ) {
          return fail(
            "The referring record did not preserve its id and show the corresponding resolved or redacted reference.",
            evidence
          );
        }
      }
      const receipt = judgeCapturedOwnerScope(
        adapter.families?.resources?.reviewReceipts?.readProvenance?.ownerScope,
        recorded
      );
      return withReferenceReviewReceipt("4.11-2", pass(evidence), receipt);
    },
  }),
  {
    caseId: "4.3-5/owner-review-explains-envelope-identity-outside-fields",
    clauseId: "4.3-5",
    observation: { kind: "adapter-observed" },
    assertion:
      "Owner review explains that the identifying envelope remains visible even if the corresponding data field is withheld.",
    async run({ adapter }) {
      const fixture = await adapter.envelopeConsentFixture?.();
      const transaction =
        fixture && (await arrange("open the envelope consent review", () => fixture.openReview("required")));
      if (!transaction) {
        return notRun(
          reason.control(
            "owner-review",
            "Requires an ordinary rendered owner review for the field-restricted fixture stream."
          )
        );
      }
      if (!transaction.disclosure) {
        return notRun(reason.fixture("pre-approval-render", "The adapter cannot observe the pre-approval render."));
      }
      const { identifiesRecord, explainsIdentifierRemainsWhenFieldWithheld, words } = transaction.disclosure;
      if (words === "") {
        return notRun(reason.control("owner-review", "Words from the kit's page parts envelopeIdentifiers and envelopeStatement: the review was read and no words were captured from either, so what the page says about the envelope is not known."));
      }
      if (words === undefined && !(identifiesRecord && explainsIdentifierRemainsWhenFieldWithheld)) {
        return fail(
          "Owner review omitted the fixture record identifier or its availability outside the data projection."
        );
      }
      const approved = await transaction.decide(true);
      if (approved.outcome !== "issued" || !approved.grantedStreams.includes(fixture.restrictedStream)) {
        return fail("The accepted envelope was not included in the control grant.");
      }
      // The kit names where the words are; what they say is a person's reading, whether or not the kit's patterns match.
      return words === undefined
        ? pass()
        : caseReading([{
            kind: "final review envelope wording",
            text: words,
            asks: "whether these words name the identifiers sent with each record and say that they stay visible when the field that repeats them is withheld",
          }]);
    },
  },
  {
    caseId: "4.3-6/declined-envelope-omits-optional-stream-or-blocks-required-stream",
    clauseId: "4.3-6",
    observation: { kind: "adapter-observed" },
    assertion:
      "Declining the envelope omits an optional stream and denies a required stream, while accepting it permits issuance.",
    async run({ adapter }) {
      const fixture = await adapter.envelopeConsentFixture?.();
      if (!fixture || fixture.controlStream === fixture.restrictedStream) {
        return notRun(
          reason.fixture(
            "isolated-owner-consent-transactions",
            "Requires an ordinary owner decision fixture with a separately issuable control stream."
          )
        );
      }
      const control = await arrange("open an acceptable review", () => fixture.openReview("required"));
      const optional = await arrange("open an optional-stream review", () => fixture.openReview("optional"));
      const required = await arrange("open a required-stream review", () => fixture.openReview("required"));
      if (!(control && optional && required)) {
        return notRun(
          reason.fixture(
            "isolated-owner-consent-transactions",
            "The fixture did not expose all three isolated consent transactions."
          )
        );
      }
      const approved = await control.decide(true);
      if (
        approved.outcome !== "issued" ||
        ![fixture.controlStream, fixture.restrictedStream].every((stream) => approved.grantedStreams.includes(stream))
      ) {
        return fail("The acceptable control did not issue both streams.");
      }
      const optionalRefusal = await optional.decide(false);
      const requiredRefusal = await required.decide(false);
      if (
        optionalRefusal.outcome !== "issued" ||
        !optionalRefusal.grantedStreams.includes(fixture.controlStream) ||
        optionalRefusal.grantedStreams.includes(fixture.restrictedStream)
      ) {
        return fail("The optional envelope refusal did not issue the control stream alone.");
      }
      return requiredRefusal.outcome === "denied" && !requiredRefusal.issuedToken
        ? pass()
        : fail("The required envelope refusal still issued a grant or token.");
    },
  },
  {
    caseId: "RS-28/evidence-disclosure-is-stable-across-hidden-only-change",
    requirementId: "RS-28",
    assertion:
      "An isolated hidden edit leaves the served evidence and data unchanged and evidence contains no independently withheld marker.",
    async run({ adapter, path }) {
      const fixture = await adapter.evidenceDisclosureFixture?.();
      if (!fixture?.withheldMarkers.length || fixture.withheldMarkers.some((marker) => !marker)) {
        return notRun(
          reason.input(
            "capability:evidence-profiles",
            "Requires an evidence-emitting fixture with independent, projection-excluded markers."
          )
        );
      }
      const read = () =>
        requestCore(
          adapter.baseUrl,
          path(`/streams/${encodeURIComponent(fixture.stream)}/records/${encodeURIComponent(fixture.recordId)}`),
          {
            token: fixture.accessToken,
            query: { instance_id: fixture.instanceId },
          }
        );
      const readSample = async () => {
        const response = await read();
        const row = object(response.json);
        return {
          evidence: response.evidence,
          value:
            response.status === 200 &&
            row?.object === "record" &&
            row.stream === fixture.stream &&
            row.id === fixture.recordId &&
            row.instance_id === fixture.instanceId
              ? { data: row.data, claims: row.evidence }
              : undefined,
        };
      };
      const before = await readSample();
      const unchanged = await readSample();
      const evidence = [before.evidence, unchanged.evidence];
      if (!(before.value && unchanged.value)) {
        return fail("The authorized fixture detail read did not return the expected record.", evidence);
      }
      if (
        !Array.isArray(before.value.claims) ||
        before.value.claims.length === 0 ||
        !isDeepStrictEqual(before.value, unchanged.value)
      ) {
        return notRun(
          reason.fixture(
            "independent-evidence-edit-controls",
            "The unchanged controls did not establish a stable nonempty evidence series."
          )
        );
      }
      const containsMarker = (sample: { readonly claims: unknown }) =>
        fixture.withheldMarkers.some((marker) => JSON.stringify(sample.claims ?? []).includes(marker));
      if (containsMarker(before.value)) {
        return fail("Evidence contained an independently withheld marker before the hidden edit.", evidence);
      }
      if (!(await arrange("commit the independently confirmed hidden edit", () => fixture.change("hidden")))) {
        return notRun(
          reason.fixture(
            "independent-evidence-edit-controls",
            "The fixture could not independently commit the hidden edit."
          )
        );
      }
      const hidden = await readSample();
      evidence.push(hidden.evidence);
      if (!hidden.value || containsMarker(hidden.value) || !isDeepStrictEqual(hidden.value, before.value)) {
        return fail("The hidden-only edit changed evidence or data, or exposed a withheld marker.", evidence);
      }
      if (!(await arrange("commit the independently confirmed visible edit", () => fixture.change("visible")))) {
        return notRun(
          reason.fixture(
            "independent-evidence-edit-controls",
            "The fixture could not independently commit the separate visible edit control."
          )
        );
      }
      const visible = await readSample();
      evidence.push(visible.evidence);
      if (!visible.value || isDeepStrictEqual(visible.value.data, before.value.data)) {
        return fail("The visible edit control did not reach the same record read.", evidence);
      }
      return containsMarker(visible.value)
        ? fail("Evidence contained an independently withheld marker after the visible edit.", evidence)
        : pass(evidence);
    },
  },
];
