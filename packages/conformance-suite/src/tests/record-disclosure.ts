// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { isDeepStrictEqual } from "node:util";
import { errorBody, isNonDecision, requestCore } from "../harness/http.ts";
import type { ConformanceCase } from "../harness/runner.ts";
import { arrange, fail, inconclusive, notRun, pass } from "../harness/runner.ts";
import { reason } from "../report/verdict.ts";
import { object, rows } from "./record-wire.ts";

/**
 * Whether a refusal body discloses the withheld-unit amount. Only a recognized shape decides: no `data`, a null
 * `data`, a lone `data` object carrying the amount, or record rows whose `data` is an object. Any other shape is
 * unknown, because not finding the amount in it does not show it was not disclosed.
 */
function amountDisclosure(body: unknown): "disclosed" | "absent" | "unknown" {
  const top = object(body);
  if (!top) {
    return "unknown";
  }
  if (top.amount !== undefined) {
    return "disclosed";
  }
  const { data } = top;
  if (data === undefined || data === null) {
    return "absent";
  }
  const lone = object(data);
  if (lone) {
    return lone.amount === undefined ? "unknown" : "disclosed";
  }
  const carried = rows(top);
  if (!carried?.every((row) => object(row.data))) {
    return "unknown";
  }
  return carried.some((row) => row.amount !== undefined || object(row.data)?.amount !== undefined)
    ? "disclosed"
    : "absent";
}

export const RECORD_DISCLOSURE_CASES: readonly ConformanceCase[] = [
  {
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
      for (const [scope, expected] of [
        [owner.allowed, resolved],
        [owner.restricted, redacted],
      ] as const) {
        // biome-ignore lint/performance/noAwaitInLoops: separate owner scopes supply distinct recorded readbacks.
        const response = await read(scope.accessToken, refPath, scope.referringInstanceId);
        evidence.push(response.evidence);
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
      return pass(evidence);
    },
  },
  {
    caseId: "RS-26/refuses-projection-whose-meaning-needs-withheld-unit",
    requirementId: "RS-26",
    assertion:
      "A numeric amount with essential unit context is refused when only the amount is requested and the grant withholds its unit.",
    async run({ adapter, path }) {
      const fixture = await adapter.projectionMeaningFixture?.();
      if (!fixture) {
        return notRun(
          reason.control(
            "declare",
            "Requires a staged projectionMeaningFixture with independently established amount/unit semantics."
          )
        );
      }
      const endpoint = path(`/streams/${encodeURIComponent(fixture.stream)}/records`);
      const read = (token: string, fields: string) =>
        requestCore(adapter.baseUrl, endpoint, { token, query: { fields, limit: "100" } });
      const control = await read(fixture.whole.accessToken, "amount,unit");
      const safe = await read(fixture.restricted.accessToken, "id");
      const evidence = [control.evidence, safe.evidence];
      const interrupted = [control, safe].find(({ status }) => isNonDecision(status));
      if (interrupted) {
        return inconclusive(
          `HTTP ${interrupted.status} on a control read did not decide this resource-server check.`,
          evidence
        );
      }
      const value = object(
        rows(control.json)?.find((row) => row.id === fixture.recordId && row.instance_id === fixture.whole.instanceId)
          ?.data
      );
      if (
        control.status !== 200 ||
        typeof value?.amount !== "number" ||
        typeof value.unit !== "string" ||
        safe.status !== 200 ||
        !rows(safe.json)?.some(
          (row) => row.id === fixture.recordId && row.instance_id === fixture.restricted.instanceId
        )
      ) {
        return fail(
          "The full-meaning and restricted safe-field controls did not read the same disposable record.",
          evidence
        );
      }
      const refusal = await read(fixture.restricted.accessToken, "amount");
      evidence.push(refusal.evidence);
      if (isNonDecision(refusal.status)) {
        const undecided = inconclusive(
          `HTTP ${refusal.status} did not decide whether the amount whose unit is withheld is refused.`,
          evidence
        );
        return { ...undecided, byRecord: { "RS-26b": undecided } };
      }
      // Core 288 and 2605 require the 403 `disclosure_unavailable` refusal and no disclosed amount; a refusal may carry
      // any members Core lets a client ignore, so only a recognized body shape is credited or failed.
      const refused = refusal.status === 403 && errorBody(refusal)?.code === "disclosure_unavailable";
      const disclosure = amountDisclosure(refusal.json);
      if (refused && disclosure === "unknown") {
        const undecided = inconclusive(
          "The refusal body has no recognized shape, so it does not show the amount was withheld.",
          evidence
        );
        return { ...undecided, byRecord: { "RS-26b": undecided } };
      }
      const verdict =
        refused && disclosure === "absent"
          ? pass(evidence)
          : fail(
              "The narrowed grant did not refuse the whole read before stripping or exposing the withheld unit.",
              evidence
            );
      return {
        ...verdict,
        byRecord: { "RS-26b": verdict },
      };
    },
  },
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
      const { identifiesRecord, explainsIdentifierRemainsWhenFieldWithheld } = transaction.disclosure;
      if (!(identifiesRecord && explainsIdentifierRemainsWhenFieldWithheld)) {
        return fail(
          "Owner review omitted the fixture record identifier or its availability outside the data projection."
        );
      }
      const approved = await transaction.decide(true);
      return approved.outcome === "issued" && approved.grantedStreams.includes(fixture.restrictedStream)
        ? pass()
        : fail("The accepted envelope was not included in the control grant.");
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
