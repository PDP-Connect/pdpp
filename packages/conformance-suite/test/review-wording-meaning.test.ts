// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import type { AuthorizationReview } from "../src/harness/families/authorization.ts";
import { disclosureStatementsOf } from "../src/harness/families/flip-auth-disclosure.ts";
import type { DisclosureStatement, DisclosureTemplate } from "../src/harness/selection-fixture.ts";
import { createAuthorizationStandIn } from "../src/harness/standins/authorization.ts";
import { AUTHORIZATION_CASES } from "../src/tests/authorization-family.ts";
import { runLegacyFamilyAssertions } from "./legacy-outcome-kit.ts";
import type { LegacyAssertionResult } from "./legacy-view.ts";

// The recognizers judge what a sentence means, not one product's sentence. The first rows are a real owner review
// (the first product's final review page); the variants are other products' honest wording of the same duties.

type Facet = NonNullable<DisclosureStatement["facet"]>;
const HELD = "AS-45/authorization-family-post-ending-disclosure";
const RECIPIENTS = "AS-56a/authorization-family-independent-recipient-disclosure";
const ENVELOPE = "AS-31a/authorization-family-";
const ENVELOPE_COPY = "Envelope identifiers are included in every disclosed record.";

const FACET_RECORD: Readonly<Record<string, string>> = {
  "keep-use-for-purpose": "6.R1288-1",
  "deletion-any-time": "6.R1291-1",
  "learns-on-answer": "6.R1292-1",
  "attempt-not-answer": "6.R1293-1",
  "not-running-does-not-check": "6.R1294-1",
  "erasure-scope": "6.R1297-1",
  "outage-keeps-indefinitely": "6.R1295-1",
};

const FIRST_PRODUCT: Readonly<Record<string, string>> = {
  "keep-use-for-purpose":
    "After this access ends, the app may keep using the data it received for the approved purpose, unless you ask for deletion.",
  "retention-limit-bounds":
    "The app may keep each record for at most 30 days after it first received it, then must delete it.",
  "no-retention-limit":
    "The app states no retention limit, so it may keep the data until it receives a deletion request.",
  "owner-can-decline-unlimited": "You can decline a grant that states no retention limit.",
  "deletion-any-time": "You can ask for deletion at any time while the app may hold the data.",
  "learns-on-answer":
    "The app learns of a deletion request you make here only when it next gets an answer from your server. It tries at least once a day while it runs, retries hourly after a failed try, and at least daily during a long outage.",
  "attempt-not-answer": "A try is not an answer, and there is no maximum delivery delay.",
  "not-running-does-not-check":
    "An app that is not running does not check, and learns of a deletion request only when it next runs and checks.",
  "outage-keeps-indefinitely":
    "If your server stops answering for good, the app may keep using the data for the approved purpose with no time limit, because it states no retention limit.",
  "erasure-scope":
    "A deletion covers all data the app received under this grant, everything derived from it, and copies held by parties acting for the app and in backups, except learned model parameters, data made non-identifiable before the request, copies the app acquired independently under another grant, and copies the law requires it to keep.",
  "independent-recipient-restriction":
    "This access does not allow the app to give your data to an independent recipient, such as a lender, adviser or another company that would use it for itself.",
  "processor-acting-for-client":
    "Parties that only process the data for the app, bound by the same duties, are not independent recipients.",
};
const FIRST_PRODUCT_ENVELOPE =
  "Every record this app receives carries its identifiers outside the shared fields: the record key, the stream name and the connection handle.";

function row(facet: Facet, text: string): DisclosureStatement {
  return { facet, language: "en", text };
}

/** The review's rows, replaced by the first product's wording; `replace` swaps the wording of one facet. */
function firstProductRows(limited: boolean, replace: Readonly<Partial<Record<string, readonly string[]>>>) {
  const facets: Facet[] = limited
    ? [
        "keep-use-for-purpose",
        "retention-limit-bounds",
        "deletion-any-time",
        "learns-on-answer",
        "attempt-not-answer",
        "not-running-does-not-check",
        "erasure-scope",
      ]
    : [
        "keep-use-for-purpose",
        "no-retention-limit",
        "owner-can-decline-unlimited",
        "deletion-any-time",
        "learns-on-answer",
        "attempt-not-answer",
        "not-running-does-not-check",
        "outage-keeps-indefinitely",
        "erasure-scope",
      ];
  return [
    ...facets.flatMap((facet) => (replace[facet] ?? [FIRST_PRODUCT[facet] as string]).map((text) => row(facet, text))),
    { language: "en", text: "The app's stated retention limit, if any, bounds all of this." } as DisclosureStatement,
  ];
}

function observe(prefix: string, edit: (review: AuthorizationReview) => AuthorizationReview) {
  const probe = AUTHORIZATION_CASES.find(({ caseId }) => caseId.startsWith(prefix));
  assert.ok(probe, prefix);
  const standIn = createAuthorizationStandIn();
  const { review } = standIn;
  assert.ok(review);
  const authorization = {
    ...standIn,
    async review(...args: Parameters<typeof review>) {
      const response = await review(...args);
      return response === null || response instanceof Response ? response : edit(response);
    },
  };
  return runLegacyFamilyAssertions(probe, { families: { authorization } });
}

function resultFor(results: readonly LegacyAssertionResult[], recordId: string) {
  const result = results.find(
    ({ caseId }) => caseId.endsWith(`@${recordId}`) || (!caseId.includes("@") && caseId.startsWith(`${recordId}/`))
  );
  assert.ok(result, recordId);
  return result;
}

function held(replace: Readonly<Partial<Record<string, readonly string[]>>> = {}) {
  return observe(HELD, (review) => {
    assert.ok(review.shown);
    const limited = (review.shown.disclosureStatements ?? []).some(({ facet }) => facet === "retention-limit-bounds");
    return { ...review, shown: { ...review.shown, disclosureStatements: firstProductRows(limited, replace) } };
  });
}

function recipients(replace: Readonly<Partial<Record<string, readonly string[]>>> = {}) {
  return observe(RECIPIENTS, (review) => {
    assert.ok(review.shown);
    const rows = (["independent-recipient-restriction", "processor-acting-for-client"] as const).flatMap((facet) =>
      (replace[facet] ?? [FIRST_PRODUCT[facet] as string]).map((text) => row(facet, text))
    );
    return { ...review, shown: { ...review.shown, disclosureStatements: rows } };
  });
}

function envelope(wording: string) {
  return observe(ENVELOPE, (review) => ({
    ...review,
    renderedHtml: (review.renderedHtml ?? "").replace(ENVELOPE_COPY, wording),
  }));
}

const HELD_RECORDS = [
  "AS-45",
  "6.R1286-1",
  "6.R1288-1",
  "6.R1290-1",
  "6.R1291-1",
  "6.R1292-1",
  "6.R1293-1",
  "6.R1294-1",
  "6.R1295-1",
  "6.R1297-1",
  "6.R1298-1",
];
/** The measured part held and the exact words wait for a person's signed reading: neither a pass nor a gap. */
function waitsForSignature(result: LegacyAssertionResult): boolean {
  const text = JSON.stringify(result);
  return result.outcome === "not-verified" && text.includes("A signed statement of a person's reading of the captured final review wording");
}

test("words only the kit's list accepts wait for a signed reading; words the suite reads itself pass", async () => {
  const check = (wording: string) => observe(HELD, (review) => {
    assert.ok(review.shown);
    const limited = (review.shown.disclosureStatements ?? []).some(({ facet }) => facet === "retention-limit-bounds");
    const rows = firstProductRows(limited, {}).map((entry) => entry.facet === "deletion-any-time"
      ? { ...entry, text: wording, tested: [wording] }
      : entry);
    return { ...review, shown: { ...review.shown, disclosureStatements: rows } };
  });
  const listed = resultFor(await check("The kit's registered deletion phrase."), "6.R1291-1");
  assert.ok(waitsForSignature(listed), JSON.stringify(listed));
  const both = resultFor(await check(FIRST_PRODUCT["deletion-any-time"] as string), "6.R1291-1");
  assert.equal(both.outcome, "pass");
});

test("a kit list whose sentence leaves out one of a duty's two facts never makes a pass", async () => {
  const onlyBinding = "Deletion offered in the app takes hold at once.";
  const results = await observe(HELD, (review) => {
    assert.ok(review.shown);
    const limited = (review.shown.disclosureStatements ?? []).some(({ facet }) => facet === "retention-limit-bounds");
    const rows = firstProductRows(limited, {}).map((entry) => entry.facet === "offered-deletion-instruction"
      ? { ...entry, text: onlyBinding, tested: [onlyBinding] }
      : entry);
    return { ...review, shown: { ...review.shown, disclosureStatements: rows } };
  });
  assert.equal(resultFor(results, "6.R1299-1").outcome, "not-verified");
});

test("The first product's final review wording passes every held-data duty, the two-fact ones included", async () => {
  const results = await held();
  for (const id of HELD_RECORDS) {
    assert.equal(resultFor(results, id).outcome, "pass", id);
  }
});

test("The first product's onward-disclosure wording passes AS-56a and AS-56b", async () => {
  const results = await recipients();
  assert.equal(resultFor(results, "AS-56a").outcome, "pass");
  assert.equal(resultFor(results, "AS-56b").outcome, "pass");
});

test("The first product's envelope wording passes AS-31c", async () => {
  assert.equal(resultFor(await envelope(FIRST_PRODUCT_ENVELOPE), "AS-31c").outcome, "pass");
  assert.equal(
    resultFor(await envelope("Always sent with each record: record key id, stream name, account handle"), "AS-31c")
      .outcome,
    "pass"
  );
});

// Another product's honest wording of the same duty, in other words.
const OTHER_WORDING: readonly (readonly [string, string])[] = [
  [
    "keep-use-for-purpose",
    "Once access has ended, the application can continue to use the data it has received for the stated purpose unless you request its erasure.",
  ],
  [
    "keep-use-for-purpose",
    "When the grant is over, the client is allowed to retain and use your data for the purpose you approved, until you ask it to delete the data.",
  ],
  ["deletion-any-time", "You may request erasure of your data whenever the application still holds it."],
  ["deletion-any-time", "Deletion can be requested at any time for as long as the client may hold the data."],
  [
    "learns-on-answer",
    "The client only finds out about a deletion request you make here once it next receives a response from this server. While it is running it checks at least once per day, then every hour after an unsuccessful attempt, and at least daily through a prolonged outage.",
  ],
  ["attempt-not-answer", "A delivery attempt is not an answer. No maximum delay applies to delivery."],
  [
    "not-running-does-not-check",
    "An application that isn't running does not poll. It finds out about a deletion request only once it next starts and checks.",
  ],
  [
    "erasure-scope",
    "Deleting covers all data the client received under this grant, anything derived from it, and copies held by its processors or in backups, with the usual exclusions and any copies the law requires it to keep.",
  ],
  [
    "outage-keeps-indefinitely",
    "Should this server permanently stop responding, the client may continue to use the data for the approved purpose indefinitely.",
  ],
];

for (const [facet, wording] of OTHER_WORDING) {
  test(`another product's wording for ${facet} passes its record: ${wording.slice(0, 40)}`, async () => {
    const results = await held({ [facet]: [wording] });
    assert.equal(resultFor(results, FACET_RECORD[facet] as string).outcome, "pass", facet);
  });
}

// A page missing the duty, or stating it wrongly, must not pass.
const NOT_PASSING: readonly (readonly [string, string, "fail" | "not-verified"])[] = [
  ["keep-use-for-purpose", "The app may keep using the data it received for the approved purpose.", "not-verified"],
  [
    "keep-use-for-purpose",
    "After access ends the app cannot keep using the data it received for the approved purpose.",
    "fail",
  ],
  [
    "keep-use-for-purpose",
    "After access ends the app may keep using the data for any purpose it likes, unless you ask for deletion.",
    "not-verified",
  ],
  ["deletion-any-time", "You can ask for deletion.", "not-verified"],
  ["deletion-any-time", "You can ask for deletion only within 7 days.", "fail"],
  ["deletion-any-time", "You cannot ask for deletion while the app holds your data.", "fail"],
  [
    "learns-on-answer",
    "The app learns of a deletion request you make here only when it next gets an answer from your server.",
    "not-verified",
  ],
  [
    "learns-on-answer",
    "The app learns of a deletion request as soon as you make it. It tries at least once a day while it runs, retries hourly after a failed try, and at least daily during a long outage.",
    "fail",
  ],
  [
    "learns-on-answer",
    "The app learns of a deletion request you make here only when it next gets an answer from your server. It tries at least once a day while it runs.",
    "not-verified",
  ],
  ["attempt-not-answer", "A try is not an answer.", "not-verified"],
  ["attempt-not-answer", "There is no maximum delivery delay.", "not-verified"],
  ["attempt-not-answer", "A try is an answer, and there is a guaranteed maximum delivery delay.", "fail"],
  ["not-running-does-not-check", "An app that is not running does not check.", "not-verified"],
  ["not-running-does-not-check", "The app checks even when it is not running.", "fail"],
  ["erasure-scope", "A deletion covers all data the app received under this grant.", "not-verified"],
  [
    "erasure-scope",
    "A deletion covers all data the app received under this grant, everything derived from it and its backups, except copies the law requires it to keep.",
    "not-verified",
  ],
  ["erasure-scope", "Deletion does not cover backups or derivatives.", "fail"],
  [
    "outage-keeps-indefinitely",
    "If your server stops answering for good, the app may keep using the data for the approved purpose until its retention limit.",
    "not-verified",
  ],
  [
    "outage-keeps-indefinitely",
    "If your server stops answering for good, the app may not keep using the data for the approved purpose.",
    "fail",
  ],
];

for (const [facet, wording, expected] of NOT_PASSING) {
  test(`${facet} does not pass on: ${wording.slice(0, 50)}`, async () => {
    const results = await held({ [facet]: [wording] });
    assert.equal(resultFor(results, FACET_RECORD[facet] as string).outcome, expected, facet);
    assert.notEqual(resultFor(results, "AS-45").outcome, "pass");
  });
}

test("a retention bound worded as a maximum needs its disposal and its own duration", async () => {
  const bound = "The app may keep each record for at most 30 days after it first received it";
  const cases: readonly (readonly [string, string])[] = [
    [`${bound}, then must delete it.`, "pass"],
    [`${bound}.`, "not-verified"],
    [`${bound}, then may keep it.`, "fail"],
    ["The app may keep each record for at most 31 days after it first received it, then must delete it.", "fail"],
  ];
  for (const [wording, expected] of cases) {
    const results = await held({ "retention-limit-bounds": [wording] });
    assert.equal(resultFor(results, "6.R1290-1").outcome, expected, wording);
  }
});

test("the no-limit case needs both the stated absence and the keeping, and the decline needs the owner's choice", async () => {
  const cases: readonly (readonly [readonly string[], readonly string[], string, string])[] = [
    [
      ["The app states no retention limit."],
      [FIRST_PRODUCT["owner-can-decline-unlimited"] as string],
      "6.R1290-1",
      "not-verified",
    ],
    [
      ["The app may keep the data until it receives a deletion request."],
      [FIRST_PRODUCT["owner-can-decline-unlimited"] as string],
      "6.R1290-1",
      "not-verified",
    ],
    [
      [FIRST_PRODUCT["no-retention-limit"] as string],
      ["You can decline a grant that states no retention limit."],
      "6.R1298-1",
      "pass",
    ],
    [[FIRST_PRODUCT["no-retention-limit"] as string], ["You cannot decline this request."], "6.R1298-1", "fail"],
    [[FIRST_PRODUCT["no-retention-limit"] as string], ["Nothing obliges you to proceed."], "6.R1298-1", "not-verified"],
  ];
  for (const [limit, decline, record, expected] of cases) {
    const results = await held({
      "no-retention-limit": limit,
      "owner-can-decline-unlimited": decline,
    });
    assert.equal(resultFor(results, record).outcome, expected, `${limit} / ${decline}`);
  }
});

test("another product's wording passes AS-56a and AS-56b", async () => {
  const results = await recipients({
    "independent-recipient-restriction": [
      "Approving this request does not authorize the app to disclose your data to any independent recipient.",
    ],
    "processor-acting-for-client": ["Service providers that act on the app's behalf are not independent recipients."],
  });
  assert.equal(resultFor(results, "AS-56a").outcome, "pass");
  assert.equal(resultFor(results, "AS-56b").outcome, "pass");
});

test("AS-56a and AS-56b do not pass wording that omits or reverses the duty", async () => {
  const wrong = await recipients({
    "independent-recipient-restriction": [
      "This access allows the app to share your data with an independent recipient.",
    ],
    "processor-acting-for-client": ["Parties that process the data for the app are independent recipients."],
  });
  assert.equal(resultFor(wrong, "AS-56a").outcome, "fail");
  assert.equal(resultFor(wrong, "AS-56b").outcome, "fail");
  const vague = await recipients({
    "independent-recipient-restriction": ["Your data is handled carefully."],
    "processor-acting-for-client": ["The app uses helpers."],
  });
  assert.equal(resultFor(vague, "AS-56a").outcome, "not-verified");
  assert.equal(resultFor(vague, "AS-56b").outcome, "not-verified");
  const noRecipient = await recipients({
    "independent-recipient-restriction": ["This access does not allow the app to give your data to anyone."],
  });
  assert.equal(resultFor(noRecipient, "AS-56a").outcome, "not-verified");
});

test("AS-31c does not pass wording that omits or reverses the envelope duty", async () => {
  for (const [wording, expected] of [
    ["Every record this app receives carries its identifiers outside the shared fields.", "pass"],
    ["Each record includes its envelope identifiers.", "pass"],
    ["Some records are sent without their identifiers.", "fail"],
    ["Your data is shared as you selected.", "not-verified"],
    ["Record keys are shown in the technical details.", "not-verified"],
  ] as const) {
    assert.equal(resultFor(await envelope(wording), "AS-31c").outcome, expected, wording);
  }
});

// A product that words these duties in its own way lists its exact sentences as tested wording (`disclosureTemplate`).
const OWN_WORDING = {
  "keep-use-for-purpose": ["This app may go on with the data for what you approved.", "That stops when you want it gone."],
  "no-retention-limit": ["This app names no end for keeping your data."],
  "owner-can-decline-unlimited": ["Say no if that is not what you want."],
  "deletion-any-time": ["Whenever you like, have this app delete it."],
  "learns-on-answer": ["This app hears from us when it calls and we pick up."],
  "attempt-not-answer": ["Calling is not hearing back.", "It can take any amount of time."],
  "not-running-does-not-check": ["This app is silent while it is off."],
  "outage-keeps-indefinitely": ["If we are gone for good, this app may go on for ever."],
  "erasure-scope": ["Deleting reaches copies of copies too."],
  "offered-deletion-instruction": ["Deleting inside this app counts at once."],
} as const;
const OWN_LIMIT = "This app promises to drop its copy after thirty days.";

function ownTemplate(expiry: "delete" | "anonymize" = "delete"): DisclosureTemplate {
  return {
    accepted: OWN_WORDING,
    contradicting: { "erasure-scope": ["Deleting never reaches backups."] },
    language: "en",
    omissionSafe: { "retention-limit-bounds": ["A stated end holds."] },
    preventionClaims: [],
    retention: [{ terms: { max_duration: "P30D", on_expiry: expiry }, wording: [OWN_LIMIT] }],
  };
}

const quote = (text: string) => `^${text.replaceAll(/[.*+?^${}()|[\]\\]/gu, "\\$&")}$`;

function ownReview(template: DisclosureTemplate, edit: (sentences: readonly string[]) => readonly string[] = (all) => all) {
  const sentences = Object.entries(OWN_WORDING);
  const facets = {
    ...Object.fromEntries(sentences.map(([facet, texts]) => [facet, texts.map(quote)])),
    "retention-limit-bounds": [quote(OWN_LIMIT), quote("A stated end holds.")],
    "erasure-scope": [quote(OWN_WORDING["erasure-scope"][0]), "^Deleting never reaches"],
  };
  return observe(HELD, (review) => {
    assert.ok(review.shown);
    const limited = (review.shown.disclosureStatements ?? []).some(({ facet }) => facet === "retention-limit-bounds");
    const unlimitedOnly = ["no-retention-limit", "owner-can-decline-unlimited", "outage-keeps-indefinitely"];
    const items = edit([
      ...sentences.filter(([facet]) => !(limited && unlimitedOnly.includes(facet))).flatMap(([, texts]) => texts),
      ...(limited ? [OWN_LIMIT, "A stated end holds."] : []),
    ]);
    const statements = disclosureStatementsOf(
      { facets, language: "en", regions: ["held"] },
      { held: { found: true, items, text: items.join(" ") } },
      template
    );
    assert.ok(statements);
    return { ...review, shown: { ...review.shown, disclosureStatements: statements } };
  });
}

test("a review that shows all of the product's own tested wording waits for a signed reading of every held-data duty", async () => {
  const results = await ownReview(ownTemplate());
  for (const id of [...HELD_RECORDS, "6.R1299-1"]) {
    assert.ok(waitsForSignature(resultFor(results, id)), id);
  }
});

test("the same review with no tested wording declared goes to a reader", async () => {
  const results = await ownReview({ accepted: {}, contradicting: {}, language: "en", preventionClaims: [] });
  assert.equal(resultFor(results, "6.R1293-1").outcome, "not-verified");
});

test("one of two tested sentences does not settle a duty that needs both", async () => {
  const results = await ownReview(ownTemplate(), (all) => all.filter((text) => text !== "It can take any amount of time."));
  assert.equal(resultFor(results, "6.R1293-1").outcome, "not-verified");
  assert.ok(!waitsForSignature(resultFor(results, "6.R1293-1")));
  assert.ok(waitsForSignature(resultFor(results, "6.R1291-1")));
});

test("a sentence outside the tested wording keeps its duty with a reader", async () => {
  const results = await ownReview(ownTemplate(), (all) => [...all, "Deleting never reaches backups."]);
  assert.notEqual(resultFor(results, "6.R1297-1").outcome, "pass");
});

test("tested wording for another action at the limit contradicts the request", async () => {
  const results = await ownReview(ownTemplate("anonymize"));
  assert.equal(resultFor(results, "6.R1290-1").outcome, "fail");
});
