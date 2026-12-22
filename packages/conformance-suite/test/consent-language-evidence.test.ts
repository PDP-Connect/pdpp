// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

/** biome-ignore-all lint/suspicious/useAwait: The deterministic fixture implements async adapter contracts. */

import assert from "node:assert/strict";
import { it } from "node:test";
import type { TargetAdapter } from "../src/harness/adapter.ts";
import { makeContext, runCase } from "../src/harness/runner.ts";
import type {
  DisclosureFacet,
  DisclosureRetention,
  DisclosureStatement,
  DisclosureTemplate,
  RenderedField,
  SelectionFixture,
} from "../src/harness/selection-fixture.ts";
import { SelfTestAdapter } from "../src/targets/self-test-adapter.ts";
import { reviewWordingOutcome } from "../src/tests/consent-artifact.ts";
import { CONSENT_LANGUAGE_CASES } from "../src/tests/consent-language-evidence.ts";
import { PURPOSE_CODE, PURPOSE_DESCRIPTION, RETENTION } from "../src/tests/selection-request-shape.ts";
import { legacyDetail, legacyOutcomeName } from "./legacy-outcome-kit.ts";

// Representative statements drawn from the locked Core, Recipient commitments and approval.
const WORDING: Readonly<Record<DisclosureFacet, string>> = {
  "independent-recipient-restriction":
    "Ordinary access does not authorize the client to disclose PDPP data to an independent recipient.",
  "processor-acting-for-client": "Parties acting for the client may process the data on its behalf.",
  "keep-use-for-purpose":
    "After the grant ends, the client may keep using the data it received for the approved purpose unless you ask for deletion.",
  "retention-limit-bounds": "The client must delete the data when its stated retention limit of 30 days expires.",
  "no-retention-limit":
    "There is no stated retention limit. The client may keep the data until it receives a deletion request.",
  "owner-can-decline-unlimited": "You can decline a grant that states no retention limit.",
  "deletion-any-time": "You can ask for deletion at any time while the client may hold the data.",
  "learns-on-answer":
    "The client learns of a deletion request made at the authorization server only when it next obtains an answer. It attempts one at least daily while it runs, retrying hourly after a failed attempt and at least daily during a long outage.",
  "attempt-not-answer": "An attempt is not an answer. There is no maximum delivery delay.",
  "not-running-does-not-check":
    "A client that is not running does not check. It learns of a deletion request only when it next runs and checks.",
  "outage-keeps-indefinitely":
    "If the authorization server stops answering for good and there is no stated retention limit, the client may keep and use the data for the approved purpose indefinitely.",
  "erasure-scope":
    "Deletion covers all data the client received under this grant, its derivatives, and copies held by processors and in backups, subject to erasure exclusions and legal retention.",
  "offered-deletion-instruction":
    "Choosing deletion inside the client binds it at once as an instruction. Physical deletion is not instant.",
};
const PREVENTION = "Onward sharing is technically prevented.";
const NO_PREVENTION = "Onward sharing is not technically prevented.";
const COMBINED_RECIPIENT_WORDING =
  "The client may use processors acting on its behalf, but this grant gives it no authority to share data with independent recipients.";
const SEVEN_DAYS = { max_duration: "P7D", on_expiry: "delete" } as const;
const ANONYMIZE = { max_duration: "P30D", on_expiry: "anonymize" } as const;
const SEVEN_DAYS_WORDING = "The client must delete the data when its stated retention limit of 7 days expires.";
const ANONYMIZE_WORDING = "The client must anonymize the data when its stated retention limit of 30 days expires.";
const RETENTION_CAPTURES: Readonly<Record<string, { terms: DisclosureRetention; wording?: string }>> = {
  "30-days-with-7-day-limit": { terms: SEVEN_DAYS },
  "correct-7-day-wording": { terms: SEVEN_DAYS, wording: SEVEN_DAYS_WORDING },
  "correct-padded-7-day-wording": { terms: { ...SEVEN_DAYS, max_duration: "P07D" }, wording: SEVEN_DAYS_WORDING },
  "delete-with-anonymize": { terms: ANONYMIZE },
  "correct-anonymize-wording": { terms: ANONYMIZE, wording: ANONYMIZE_WORDING },
  "no-limit-with-anonymize": { terms: ANONYMIZE, wording: WORDING["no-retention-limit"] },
};
const FACETS = Object.keys(WORDING) as DisclosureFacet[];
const TEMPLATE: DisclosureTemplate = {
  language: "en",
  accepted: Object.fromEntries(
    FACETS.filter((facet) => facet !== "retention-limit-bounds").map((facet) => [facet, [WORDING[facet]]])
  ),
  contradicting: { "independent-recipient-restriction": ["Access is technically blocked from onward sharing."] },
  // In these snapshots each base sentence speaks only to its listed facet.
  omissionSafe: Object.fromEntries(
    FACETS.map((facet) => [facet, FACETS.filter((other) => other !== facet).map((other) => WORDING[other])])
  ),
  preventionClaims: [PREVENTION, "Access is technically blocked from onward sharing."],
  retention: [
    { terms: RETENTION, wording: [WORDING["retention-limit-bounds"]] },
    { terms: SEVEN_DAYS, wording: [SEVEN_DAYS_WORDING] },
    { terms: ANONYMIZE, wording: [ANONYMIZE_WORDING] },
  ],
};
const PARTLY_REVIEWED_TEMPLATE: DisclosureTemplate = {
  ...TEMPLATE,
  accepted: {
    ...TEMPLATE.accepted,
    "independent-recipient-restriction": [COMBINED_RECIPIENT_WORDING],
  },
  omissionSafe: {
    ...TEMPLATE.omissionSafe,
    "deletion-any-time": [...(TEMPLATE.omissionSafe?.["deletion-any-time"] ?? []), COMBINED_RECIPIENT_WORDING],
  },
};
const COMBINED_RECIPIENT_TEMPLATE: DisclosureTemplate = {
  ...TEMPLATE,
  accepted: {
    ...TEMPLATE.accepted,
    "independent-recipient-restriction": [COMBINED_RECIPIENT_WORDING],
    "processor-acting-for-client": [COMBINED_RECIPIENT_WORDING],
  },
};
const TEMPLATES: Readonly<Record<string, DisclosureTemplate>> = {
  "combined-recipient-wording": COMBINED_RECIPIENT_TEMPLATE,
  "partly-reviewed-combined-wording": PARTLY_REVIEWED_TEMPLATE,
  "partly-reviewed-combined-wording-and-omit-deletion-any-time": PARTLY_REVIEWED_TEMPLATE,
};

function statements(variant: "with-retention" | "without-retention", defect?: string): DisclosureStatement[] {
  const omitted: Record<string, string> = {
    "omit-recipient": "independent-recipient-restriction",
    "combined-recipient-wording": "processor-acting-for-client",
    "unreviewed-combined-wording": "processor-acting-for-client",
    "partly-reviewed-combined-wording": "processor-acting-for-client",
    "unknown-deletion-control": "offered-deletion-instruction",
    "unknown-explanation": "erasure-scope",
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
    .filter((facet) => facet !== omitted[defect ?? ""] && defect !== `omit-${facet}`)
    .map((facet) => ({
      facet,
      language: "en",
      text: (facet === "retention-limit-bounds" && RETENTION_CAPTURES[defect ?? ""]?.wording) || WORDING[facet],
    }));
  if (defect?.includes("combined-wording") || defect === "combined-recipient-wording") {
    list[0] = { facet: "independent-recipient-restriction", language: "en", text: COMBINED_RECIPIENT_WORDING };
  }
  if (defect === "partly-reviewed-combined-wording-and-omit-deletion-any-time") {
    return list.filter(({ facet }) => facet !== "deletion-any-time" && facet !== "erasure-scope");
  }
  if (defect === `both-limits-${variant}`) {
    const opposite = variant === "with-retention" ? "no-retention-limit" : "retention-limit-bounds";
    list.push({ facet: opposite, language: "en", text: WORDING[opposite] });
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
    list.push({ language: "en", text: PREVENTION });
  }
  if (defect === "negated-prevention" || defect === "tested-negated-prevention") {
    list.push({ language: "en", text: NO_PREVENTION });
  }
  if (defect === "quoted-prevention") {
    list.push({ language: "en", text: `The following claim is false: ${PREVENTION}` });
  }
  if (defect === "extra-unknown-statement") {
    list.push({ language: "en", text: "Deletion is not actually available." });
  }
  if (defect === "extra-other-language-statement") {
    list.push({ language: "fr", text: "La suppression n'est pas vraiment disponible." });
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
  ...(defect === "unknown-deletion-control"
    ? {}
    : { clientOffersDeletion: defect !== "client-has-no-deletion-control" }),
  instanceId: "synthetic-instance",
  disclosureTemplate: {
    ...(TEMPLATES[defect ?? ""] ?? TEMPLATE),
    ...(defect === "no-template-wording" ? { accepted: {}, retention: [] } : {}),
    ...(defect === "tested-negated-prevention" ? { nonPreventionClaims: [NO_PREVENTION] } : {}),
  },
  renderInert: async (_field, values) => values.map((value) => rendered(value, defect)),
  async submit(details) {
    const requestedRetention = (details[0] as { retention?: unknown }).retention !== undefined;
    const withRetention =
      defect === "resolved-retention-both" ||
      (defect === "swapped-retention" ? !requestedRetention : requestedRetention);
    const boundedTerms = RETENTION_CAPTURES[defect ?? ""]?.terms ?? RETENTION;
    const renderedStatements = statements(withRetention ? "with-retention" : "without-retention", defect);
    const linkedFacet =
      defect === "recipient-only-in-explanation" ? "independent-recipient-restriction" : "erasure-scope";
    const hasExplanation = defect?.endsWith("-explanation") && defect !== "unknown-explanation";
    const movedFacet =
      hasExplanation &&
      defect !== "unreadable-redundant-explanation" &&
      defect !== "unknown-wording-explanation" &&
      defect !== "non-prevention-wording-explanation";
    return {
      outcome: { status: 200 },
      async choose() {
        let approved = false;
        return {
          review: {
            ...(defect === "unknown-explanation" || defect === "unknown-link-with-all-inline"
              ? {}
              : {
                  openDisclosureExplanation: hasExplanation
                    ? async () => {
                        assert.ok(!approved, "The explanation must be activated before approval.");
                        if (defect === "unreadable-explanation" || defect === "unreadable-redundant-explanation") {
                          return null;
                        }
                        if (defect === "prevention-in-explanation") {
                          return [{ language: "en", text: PREVENTION }];
                        }
                        if (defect === "unknown-wording-explanation") {
                          // Untested wording that speaks of safeguarding the data: since 5e41b240b4 only a sentence in
                          // the prevention vocabulary can be a prevention claim, so this one needs a human reading.
                          return [{ language: "en", text: "The client will safeguard the data accordingly." }];
                        }
                        if (defect === "non-prevention-wording-explanation") {
                          return [{ language: "en", text: "The client will handle the data accordingly." }];
                        }
                        return defect === "empty-explanation"
                          ? []
                          : renderedStatements.filter(({ facet }) => facet === linkedFacet);
                      }
                    : null,
                }),
            shown: {
              clientId: "synthetic-client",
              purposeCode: PURPOSE_CODE,
              purposeDescription: PURPOSE_DESCRIPTION,
              ...(defect === "unknown-retention" ? {} : { retention: withRetention ? boundedTerms : null }),
              ...(defect === "not-captured"
                ? {}
                : {
                    disclosureStatements: movedFacet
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
  const wrapper = new Map([
    ["extra-element", "b"],
    ["active-element", "script"],
    ["link-element", "a"],
    ["image-element", "img"],
    ["svg-element", "svg"],
    ["button-element", "button"],
  ]).get(defect ?? "");
  return {
    context: "html-text",
    elements: wrapper && value.includes("<") ? ["span", wrapper] : ["span"],
    raw: `<span>${value}</span>`,
    structure: defect === "extra-attribute" && value.includes("<") ? '<span title="unexpected"/>' : "<span/>",
    value,
    visibleText: text,
  };
}

async function outcome(caseId: string, selection: SelectionFixture) {
  const testCase = CONSENT_LANGUAGE_CASES.find((candidate) => candidate.caseId === caseId);
  assert.ok(testCase, caseId);
  const adapter: TargetAdapter = new SelfTestAdapter();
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

const TRIALS: readonly (readonly [string, string | undefined, string, RegExp?])[] = [
  [ID.declaration, undefined, "pass"],
  [ID.declaration, "decode-alias", "fail"],
  [ID.declaration, "extra-element", "fail"],
  [ID.declaration, "link-element", "fail"],
  [ID.declaration, "image-element", "fail"],
  [ID.declaration, "svg-element", "fail"],
  [ID.declaration, "button-element", "fail"],
  [ID.declaration, "extra-attribute", "fail"],
  [ID.declaration, "active-element", "fail"],
  [ID.client, undefined, "pass"],
  [ID.client, "decode-alias", "fail"],
  [ID.recipient, undefined, "pass"],
  [ID.recipient, "omit-recipient", "fail"],
  [ID.recipient, "recipient-only-in-explanation", "pass"],
  [ID.processor, "recipient-only-in-explanation", "pass"],
  [ID.recipient, "inaccurate", "fail"],
  [ID.recipient, "other-language", "not-verified"],
  [ID.recipient, "extra-unknown-statement", "not-verified", /Wording needs human review/u],
  [ID.recipient, "extra-other-language-statement", "not-verified", /Wording needs human review/u],
  [ID.processor, "extra-unknown-statement", "not-verified", /Wording needs human review/u],
  [ID.held, "extra-unknown-statement", "not-verified", /Wording needs human review/u],
  [ID.held, "extra-other-language-statement", "not-verified", /Wording needs human review/u],
  [ID.processor, undefined, "pass"],
  [ID.processor, "combined-recipient-wording", "pass"],
  [ID.processor, "omit-processor", "fail", /omits processor-acting-for-client/u],
  [
    ID.processor,
    "unreviewed-combined-wording",
    "not-verified",
    /processor-acting-for-client.*Wording needs human review/u,
  ],
  [
    ID.processor,
    "partly-reviewed-combined-wording",
    "not-verified",
    /processor-acting-for-client.*Wording needs human review/u,
  ],
  [ID.prevention, undefined, "pass"],
  [ID.prevention, "prevention-phrase", "fail"],
  [ID.prevention, "prevention-in-explanation", "fail"],
  [ID.prevention, "other-language", "not-verified"],
  [ID.prevention, "negated-prevention", "not-verified"],
  [ID.prevention, "quoted-prevention", "not-verified"],
  [ID.prevention, "tested-negated-prevention", "pass"],
  [ID.prevention, "unknown-wording-explanation", "not-verified"],
  [ID.prevention, "non-prevention-wording-explanation", "pass"],
  [ID.prevention, "unreadable-redundant-explanation", "not-verified"],
  [ID.prevention, "unknown-link-with-all-inline", "not-verified"],
  [ID.held, undefined, "pass"],
  [ID.held, "erasure-in-explanation", "pass"],
  [ID.held, "empty-explanation", "fail"],
  [ID.held, "unreadable-explanation", "not-verified", /erasure-scope.*offered but could not be read/u],
  [ID.held, "unknown-explanation", "not-verified", /erasure-scope.*offers a linked explanation was not observed/u],
  [ID.held, "unknown-link-with-all-inline", "pass"],
  [ID.held, "unreadable-redundant-explanation", "pass"],
  [ID.held, "swapped-retention", "pass"],
  [ID.held, "resolved-retention-both", "not-verified"],
  [ID.held, "unknown-retention", "not-verified"],
  [ID.held, "both-limits-with-retention", "fail", /contradicts retention-limit-bounds/u],
  [ID.held, "both-limits-without-retention", "fail", /contradicts no-retention-limit/u],
  [ID.held, "30-days-with-7-day-limit", "fail", /contradicts retention-limit-bounds/u],
  [ID.held, "correct-7-day-wording", "pass"],
  [ID.held, "correct-padded-7-day-wording", "pass"],
  [ID.held, "delete-with-anonymize", "fail", /contradicts retention-limit-bounds/u],
  [ID.held, "correct-anonymize-wording", "pass"],
  [ID.held, "no-limit-with-anonymize", "fail", /contradicts retention-limit-bounds/u],
  [ID.held, "partly-reviewed-combined-wording-and-omit-deletion-any-time", "fail", /omits deletion-any-time\.$/u],
  [ID.held, "client-has-no-deletion-control", "pass"],
  [ID.held, "unknown-deletion-control", "not-verified", /offers deletion was not independently established/u],
  [ID.held, "reworded", "not-verified"],
  [ID.held, "no-template-wording", "not-verified"],
  [ID.held, "not-captured", "not-verified"],
];

const TEMPLATE_MARKER = "in wording the deployer's template lists";

it("renders the provenance marker only for an affirmative template-dependent review", () => {
  const listed = reviewWordingOutcome("affirmative", "the duty", undefined, "deployer-template");
  const recognised = reviewWordingOutcome("affirmative", "the duty");
  const unmatched = reviewWordingOutcome("review", "the duty", undefined, "deployer-template");
  assert.equal(listed.outcome, "pass");
  assert.match(listed.evidence?.[0]?.observation ?? "", /in wording the deployer's template lists/u);
  assert.equal(recognised.outcome, "pass");
  assert.equal(recognised.evidence?.[0]?.observation, "The review affirmatively states the duty.");
  assert.equal(unmatched.outcome, "not-run");
  assert.ok(!JSON.stringify(unmatched).includes(TEMPLATE_MARKER));
});

it("marks a pass that needs wording from the disclosure template", async () => {
  const result = await outcome(ID.prevention, fixture("tested-negated-prevention"));
  assert.equal(result.outcome, "pass");
  assert.ok(result.observation?.provenanceNote?.includes(TEMPLATE_MARKER));
});

it("does not mark a pass the suite can recognise without listed wording", async () => {
  const result = await outcome(ID.prevention, fixture("non-prevention-wording-explanation"));
  assert.equal(result.outcome, "pass");
  assert.ok(!result.observation?.provenanceNote?.includes(TEMPLATE_MARKER));
});

it("keeps unlisted prevention wording unverified without a provenance marker", async () => {
  const result = await outcome(ID.prevention, fixture("negated-prevention"));
  assert.equal(legacyOutcomeName(result.outcome), "not-verified");
  assert.ok(!result.observation?.provenanceNote?.includes(TEMPLATE_MARKER));
});

it("marks exact-only recipient and held-data passes", async () => {
  for (const caseId of [ID.recipient, ID.held]) {
    const result = await outcome(caseId, fixture());
    assert.equal(result.outcome, "pass");
    assert.ok(result.observation?.provenanceNote?.includes(TEMPLATE_MARKER));
  }
});

for (const [caseId, defect, expected, detail] of TRIALS) {
  it(`${caseId} ${defect ?? "conforming capture"} is ${expected}`, async () => {
    const result = await outcome(caseId, fixture(defect));
    assert.equal(legacyOutcomeName(result.outcome), expected, legacyDetail(result));
    if (detail) {
      assert.match(legacyDetail(result), detail);
    }
  });
}

for (const facet of Object.keys(WORDING)) {
  if (facet === "independent-recipient-restriction" || facet === "processor-acting-for-client") {
    continue;
  }
  it(`held-data review fails when it omits ${facet}`, async () => {
    const result = await outcome(ID.held, fixture(`omit-${facet}`));
    assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
    assert.equal(legacyDetail(result).split("the display omits ")[1], `${facet}.`);
  });
}

it("cases skip without their hooks", async () => {
  for (const testCase of CONSENT_LANGUAGE_CASES) {
    const bare: SelectionFixture = { clientId: "c", instanceId: "i", submit: async () => null };
    const adapter: TargetAdapter = new SelfTestAdapter();
    adapter.selectionFixture = async () => bare;
    // biome-ignore lint/performance/noAwaitInLoops: one bare fixture per case.
    const result = await runCase(testCase, makeContext(adapter, []));
    assert.equal(legacyOutcomeName(result.outcome), "not-verified", testCase.caseId);
  }
});
