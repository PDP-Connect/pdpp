// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { isDeepStrictEqual } from "node:util";
import { errorBody, isNonDecision, requestCore } from "../harness/http.ts";
import type { ConformanceCase } from "../harness/runner.ts";
import { arrange, fail, inconclusive, notRun, pass } from "../harness/runner.ts";
import { reason } from "../report/verdict.ts";
import { object, rows } from "./record-wire.ts";

const IDENTIFIERS = [/\brecord key\b/iu, /\bstream name\b/iu, /\bconnection handle\b/iu];
const SUBJECT = /\b(?:record key|key|stream name|connection handle|identifiers?|envelope)\b/iu;
const STILL_SHOWN = /\bdoes not hide\b|\b(?:remains?|stays?) (?:visible|shown|available)\b|\bis still shown\b/iu;
const WITHHELD = /\b(?:leav\w+|left|withh\w+|omit\w+|remov\w+|hid\w+) .*\b(?:out|field|data)\b|\b(?:field|data)\b.*\b(?:withheld|omitted|removed|left out)\b/iu;
// A sentence that carries any negation besides the canonical "does not hide" says something else.
const NEGATION = /\b(?:no|not|never|none|neither|nor|false|cannot|without|except)\b|n't/iu;

/**
 * Reads the rendered owner-review text. It binds the wording: every canonical identifier is listed (none negated), and one
 * sentence says the identifier stays visible when its field is withheld, with no other negation.
 */
export function readEnvelopeDisclosure(disclosure: {
  readonly statement?: string;
  readonly listedForRestrictedStream?: string;
}): "observed" | "missing" | "unrecognized" | "uncaptured" {
  const { statement, listedForRestrictedStream } = disclosure;
  if (statement === undefined && listedForRestrictedStream === undefined) return "uncaptured";
  if (!(statement?.trim() && listedForRestrictedStream?.trim())) return "missing";
  const listed = IDENTIFIERS.every((identifier) => identifier.test(listedForRestrictedStream)) && !NEGATION.test(listedForRestrictedStream);
  const sentences = statement.split(/(?<=[.!?])\s+/u);
  const clean = (sentence: string) => !NEGATION.test(sentence.replace(/\bdoes not hide\b/giu, ""));
  const outside = sentences.some((sentence) => SUBJECT.test(sentence) && /\boutside the shared fields\b/iu.test(sentence) && clean(sentence));
  const explained = sentences.some(
    (sentence) => SUBJECT.test(sentence) && STILL_SHOWN.test(sentence) && WITHHELD.test(sentence) && clean(sentence)
  );
  return listed && outside && explained ? "observed" : "unrecognized";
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
      const reading = transaction.disclosure ? readEnvelopeDisclosure(transaction.disclosure) : "uncaptured";
      if (reading === "uncaptured") {
        return notRun(reason.fixture("pre-approval-render", "The adapter captured no text of the pre-approval owner review."));
      }
      // A captured review that omits, or words wrongly, the envelope-identifier disclosure is the product's failure.
      if (reading !== "observed") {
        return fail(
          reading === "missing"
            ? "The captured owner review does not show the identifier list or the explanation that envelope identifiers stay visible when their field is withheld."
            : "The captured owner review does not state, in the canonical identifiers and one unnegated sentence, that envelope identifiers stay visible when their field is withheld."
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

/**
 * Out of the run, and not registered, by the maintainers' decision (Tim, 2026-12-10): the case asks for more than Core
 * defines. Core 288 and RS item 26 (Core 2605) name no machine-readable channel by which an RS knows a projection's
 * meaning depends on a withheld field (Core 817 is prose only). Entry: legacy:RS-26 in the maintainers' list
 * (lead/maintainers-list-1211.md); records 4.3-7, 4.3-8 and RS-26b show as uncovered (no case) until the maintainers
 * answer. The case stays in the source, as `SKIPPED_STORAGE_DECISION_CASES` does for
 * 8.L2427a, so its self-test keeps running. The measurable half of item 26 stays in family:RS-26a.
 */
export const SKIPPED_RECORD_DISCLOSURE_CASES: readonly ConformanceCase[] = [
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
      const verdict =
        refusal.status === 403 &&
        errorBody(refusal)?.code === "disclosure_unavailable" &&
        !Object.hasOwn(object(refusal.json) ?? {}, "data")
          ? pass(evidence)
          : fail(
              "The narrowed grant did not refuse the whole read before stripping or exposing the withheld unit.",
              evidence
            );
      return {
        ...verdict,
        byRecord: {
          "RS-26b": isNonDecision(refusal.status)
            ? inconclusive("A decided refusal or disclosure for the amount whose unit is withheld.", [refusal.evidence])
            : verdict,
        },
      };
    },
  },
];
