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
const wording = (facet: string) =>
  facet === "erasure-scope"
    ? "Deletion covers data received under this grant, its derivatives, and processor and backup copies, subject to erasure exclusions and legal retention."
    : `Tested wording for ${facet}.`;
const COMBINED_RECIPIENT_WORDING =
  "The client may use processors acting on its behalf, but this grant gives it no authority to share data with independent recipients.";
const TEMPLATE: DisclosureTemplate = {
  language: "en",
  accepted: Object.fromEntries(FACETS.map((facet) => [facet, [wording(facet)]])),
  contradicting: { "independent-recipient-restriction": ["Access is technically blocked from onward sharing."] },
  preventionPhrases: ["technically blocked", "technically prevented"],
};
const COMBINED_RECIPIENT_TEMPLATE: DisclosureTemplate = {
  ...TEMPLATE,
  accepted: {
    ...TEMPLATE.accepted,
    "independent-recipient-restriction": [COMBINED_RECIPIENT_WORDING],
    "processor-acting-for-client": [COMBINED_RECIPIENT_WORDING],
  },
};

function statements(variant: "with-retention" | "without-retention", defect?: string): DisclosureStatement[] {
  const omitted: Record<string, string> = {
    "omit-erasure": "erasure-scope",
    "omit-deletion-instruction": "offered-deletion-instruction",
    "omit-recipient": "independent-recipient-restriction",
    "combined-recipient-wording": "processor-acting-for-client",
    "omit-processor": "processor-acting-for-client",
  };
  const retained: readonly DisclosureFacet[] =
    variant === "with-retention"
      ? ["retention-limit-bounds"]
      : ["no-retention-limit", "outage-keeps-indefinitely", "owner-can-decline-unlimited"];
  const facets: readonly DisclosureFacet[] = [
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
  ];
  const list: DisclosureStatement[] = facets
    .filter((facet) => facet !== omitted[defect ?? ""])
    .map((facet) => ({ facet, language: "en", text: wording(facet) }));
  if (defect === "combined-recipient-wording") {
    list[0] = { language: "en", text: COMBINED_RECIPIENT_WORDING };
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
  if (defect === "client-has-no-deletion-control") {
    return list.filter(({ facet }) => facet !== "offered-deletion-instruction");
  }
  if (defect === "other-language") {
    return list.map((entry) => ({ ...entry, language: "fr", text: `Modèle ${entry.text}` }));
  }
  if (defect === "reworded") {
    return list.map((entry) =>
      entry.facet === "erasure-scope"
        ? { language: "en", text: "The instruction covers copies and results derived from your data." }
        : entry
    );
  }
  return list;
}

const fixture = (defect?: string): SelectionFixture => ({
  clientId: "synthetic-client",
  clientOffersDeletion: defect !== "client-has-no-deletion-control",
  instanceId: "synthetic-instance",
  disclosureTemplate: defect === "no-template-wording" ? { ...TEMPLATE, accepted: {} } : TEMPLATE,
  renderInert: async (_field, values) => values.map((value) => rendered(value, defect)),
  async submit(details) {
    const withRetention = (details[0] as { retention?: unknown }).retention !== undefined;
    const renderedStatements = statements(withRetention ? "with-retention" : "without-retention", defect);
    const linkedFacet =
      defect === "recipient-only-in-explanation" ? "independent-recipient-restriction" : "erasure-scope";
    const hasExplanation = defect?.endsWith("-explanation") ?? false;
    return {
      outcome: { status: 200 },
      async choose() {
        let approved = false;
        return {
          review: {
            openDisclosureExplanation: hasExplanation
              ? async () => {
                  assert.ok(!approved, "The explanation must be activated before approval.");
                  if (defect === "unreadable-explanation") {
                    return null;
                  }
                  if (defect === "prevention-in-explanation") {
                    return [{ language: "en", text: "Onward sharing is technically prevented." }];
                  }
                  return defect === "empty-explanation"
                    ? []
                    : renderedStatements.filter(({ facet }) => facet === linkedFacet);
                }
              : null,
            shown: {
              clientId: "synthetic-client",
              purposeCode: PURPOSE_CODE,
              purposeDescription: PURPOSE_DESCRIPTION,
              ...(withRetention ? { retention: RETENTION } : {}),
              ...(defect === "not-captured"
                ? {}
                : {
                    disclosureStatements: hasExplanation
                      ? renderedStatements.filter(({ facet }) => facet !== linkedFacet)
                      : renderedStatements,
                  }),
            },
            approve: async () => {
              approved = true;
              return null;
            },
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
  [ID.recipient, "recipient-only-in-explanation", "fail"],
  [ID.recipient, "inaccurate", "fail"],
  [ID.recipient, "other-language", "skip"],
  [ID.processor, undefined, "pass"],
  [ID.processor, "combined-recipient-wording", "pass"],
  [ID.processor, "omit-processor", "fail"],
  [ID.prevention, undefined, "pass"],
  [ID.prevention, "prevention-phrase", "fail"],
  [ID.prevention, "prevention-in-explanation", "fail"],
  [ID.prevention, "other-language", "skip"],
  [ID.held, undefined, "pass"],
  [ID.held, "erasure-in-explanation", "pass"],
  [ID.held, "empty-explanation", "fail"],
  [ID.held, "unreadable-explanation", "skip"],
  [ID.held, "client-has-no-deletion-control", "pass"],
  [ID.held, "omit-deletion-instruction", "fail"],
  [ID.held, "omit-erasure", "fail"],
  [ID.held, "reworded", "skip"],
  [ID.held, "no-template-wording", "skip"],
  [ID.held, "not-captured", "skip"],
];

for (const [caseId, defect, expected] of TRIALS) {
  it(`${caseId} ${defect ?? "conforming capture"} is ${expected}`, async () => {
    const selection = fixture(defect);
    const result = await outcome(
      caseId,
      defect === "combined-recipient-wording"
        ? { ...selection, disclosureTemplate: COMBINED_RECIPIENT_TEMPLATE }
        : selection
    );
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
