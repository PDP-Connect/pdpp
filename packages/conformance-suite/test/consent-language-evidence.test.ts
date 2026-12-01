// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

/** biome-ignore-all lint/suspicious/useAwait: The deterministic fixture implements async adapter contracts. */

import assert from "node:assert/strict";
import { it } from "node:test";
import type { TargetAdapter } from "../src/harness/adapter.ts";
import { makeContext, runCase } from "../src/harness/runner.ts";
import type {
  DisclosureFacet,
  DisclosureStatement,
  DisclosureTemplate,
  RenderedField,
  SelectionFixture,
} from "../src/harness/selection-fixture.ts";
import { ReferenceTargetAdapter } from "../src/targets/reference-adapter.ts";
import { CONSENT_LANGUAGE_CASES } from "../src/tests/consent-language-evidence.ts";
import { PURPOSE_CODE, PURPOSE_DESCRIPTION, RETENTION } from "../src/tests/selection-request-shape.ts";

const FACETS: readonly DisclosureFacet[] = [
  "independent-recipient-restriction",
  "processor-acting-for-client",
  "keep-use-for-purpose",
  "retention-limit-bounds",
  "no-retention-limit",
  "owner-can-decline-unlimited",
  "deletion-any-time",
  "learns-on-answer",
  "attempt-not-answer",
  "not-running-does-not-check",
  "outage-keeps-indefinitely",
  "erasure-scope",
  "offered-deletion-instruction",
];
const wording = (facet: string) => `Tested wording for ${facet}.`;
const TEMPLATE: DisclosureTemplate = {
  language: "en",
  accepted: Object.fromEntries(FACETS.map((facet) => [facet, [wording(facet)]])),
  contradicting: { "independent-recipient-restriction": ["Access is technically blocked from onward sharing."] },
  preventionPhrases: ["technically blocked", "technically prevented"],
};

function statements(variant: "with-retention" | "without-retention", defect?: string): DisclosureStatement[] {
  const omitted: Record<string, string> = {
    "omit-erasure": "erasure-scope",
    "omit-recipient": "independent-recipient-restriction",
    "merge-processor": "processor-acting-for-client",
  };
  const retained =
    variant === "with-retention"
      ? ["retention-limit-bounds"]
      : ["no-retention-limit", "outage-keeps-indefinitely", "owner-can-decline-unlimited"];
  const facets = [
    "independent-recipient-restriction",
    "processor-acting-for-client",
    "keep-use-for-purpose",
    "deletion-any-time",
    "learns-on-answer",
    "attempt-not-answer",
    "not-running-does-not-check",
    "erasure-scope",
    "offered-deletion-instruction",
    ...retained,
  ] as DisclosureFacet[];
  const list: DisclosureStatement[] = facets
    .filter((facet) => facet !== omitted[defect ?? ""])
    .map((facet) => ({ facet, language: "en", text: wording(facet) }));
  if (defect === "merge-processor") {
    list.push({ language: "en", text: wording("independent-recipient-restriction") });
  }
  if (defect === "inaccurate") {
    return [
      {
        facet: "independent-recipient-restriction",
        language: "en",
        text: "Access is technically blocked from onward sharing.",
      },
      ...list.slice(1),
    ];
  }
  if (defect === "prevention-phrase") {
    list.push({ language: "en", text: "Your data is technically prevented from onward sharing." });
  }
  if (defect === "other-language") {
    return list.map((entry) => ({ ...entry, language: "fr", text: `Modèle ${entry.text}` }));
  }
  if (defect === "reworded") {
    return list.map((entry) =>
      entry.facet === "erasure-scope" ? { ...entry, text: "Different but plausible wording." } : entry
    );
  }
  return list;
}

const fixture = (defect?: string): SelectionFixture => ({
  clientId: "synthetic-client",
  instanceId: "synthetic-instance",
  disclosureTemplate: defect === "no-template-wording" ? { ...TEMPLATE, accepted: {} } : TEMPLATE,
  renderInert: async (_field, values) => values.map((value) => rendered(value, defect)),
  async submit(details) {
    const withRetention = (details[0] as { retention?: unknown }).retention !== undefined;
    return {
      outcome: { status: 200 },
      async choose() {
        return {
          review: {
            shown: {
              clientId: "synthetic-client",
              purposeCode: PURPOSE_CODE,
              purposeDescription: PURPOSE_DESCRIPTION,
              retention: RETENTION,
              ...(defect === "not-captured"
                ? {}
                : { disclosureStatements: statements(withRetention ? "with-retention" : "without-retention", defect) }),
            },
            approve: async () => null,
          },
        };
      },
    };
  },
});

function rendered(value: string, defect?: string): RenderedField {
  const text =
    defect === "decode-alias" ? value.replaceAll("&amp;", "&").replaceAll("&lt;", "<").replaceAll("&gt;", ">") : value;
  return {
    context: "html-text",
    elements: defect === "extra-element" && value.includes("<") ? ["span", "b"] : ["span"],
    raw: `<span>${value}</span>`,
    value,
    visibleText: text,
  };
}

async function outcome(caseId: string, selection: SelectionFixture) {
  const testCase = CONSENT_LANGUAGE_CASES.find((candidate) => candidate.caseId === caseId);
  assert.ok(testCase, caseId);
  const adapter: TargetAdapter = new ReferenceTargetAdapter();
  adapter.selectionFixture = async () => selection;
  return runCase(testCase, makeContext(adapter, []));
}

const ID = {
  declaration: "AS-49/declaration-label-renders-as-data-in-each-sink",
  client: "5.10-8/client-authored-values-render-as-data-in-each-sink",
  recipient: "AS-56/final-review-states-no-independent-recipient-disclosure-authority",
  processor: "AS-45/final-review-distinguishes-processors-from-independent-recipients",
  prevention: "AS-56/final-review-does-not-call-the-client-duty-technical-prevention",
  held: "AS-45/final-review-shows-held-data-statements-with-and-without-retention",
};

const TRIALS: readonly (readonly [string, string | undefined, string])[] = [
  [ID.declaration, undefined, "pass"],
  [ID.declaration, "decode-alias", "fail"],
  [ID.declaration, "extra-element", "fail"],
  [ID.client, undefined, "pass"],
  [ID.client, "decode-alias", "fail"],
  [ID.recipient, undefined, "pass"],
  [ID.recipient, "omit-recipient", "fail"],
  [ID.recipient, "inaccurate", "fail"],
  [ID.recipient, "other-language", "skip"],
  [ID.processor, undefined, "pass"],
  [ID.processor, "merge-processor", "fail"],
  [ID.prevention, undefined, "pass"],
  [ID.prevention, "prevention-phrase", "fail"],
  [ID.prevention, "other-language", "skip"],
  [ID.held, undefined, "pass"],
  [ID.held, "omit-erasure", "fail"],
  [ID.held, "reworded", "skip"],
  [ID.held, "no-template-wording", "skip"],
  [ID.held, "not-captured", "skip"],
];

for (const [caseId, defect, expected] of TRIALS) {
  it(`${caseId} ${defect ?? "conforming capture"} is ${expected}`, async () => {
    const result = await outcome(caseId, fixture(defect));
    assert.equal(result.outcome, expected, result.detail ?? "");
  });
}

it("cases skip without their hooks", async () => {
  for (const testCase of CONSENT_LANGUAGE_CASES) {
    const bare: SelectionFixture = { clientId: "c", instanceId: "i", submit: async () => null };
    const adapter: TargetAdapter = new ReferenceTargetAdapter();
    adapter.selectionFixture = async () => bare;
    // biome-ignore lint/performance/noAwaitInLoops: one bare fixture per case.
    const result = await runCase(testCase, makeContext(adapter, []));
    assert.equal(result.outcome, "skip", testCase.caseId);
  }
});
