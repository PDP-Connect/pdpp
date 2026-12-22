// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The requester-attribution case gives each record its own verdict. A reader of a product's results sees which part of the
// consent review failed, not that all of a family of records failed together.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { AuthorizationFamily, AuthorizationReview } from "../src/harness/families/authorization.ts";
import type { DisclosureStatement } from "../src/harness/selection-fixture.ts";
import { createAuthorizationStandIn } from "../src/harness/standins/authorization.ts";
import { CORE_RECORDS } from "../src/requirements/records/index.ts";
import { AUTHORIZATION_CASES } from "../src/tests/authorization-family.ts";
import { relativeLabelVerdict } from "../src/tests/authorization-family-grants.ts";
import {
  accessModeVerdict,
  claimRegisterVerdict,
  defaultDisplayLabelVerdict,
  deletionInstructionWording,
  dataContainerVerdict,
  uiLocalesSupportedVerdict,
  exactClaimBindingVerdict,
  noTechnicalPreventionVerdict,
  retainedLinksVerdict,
  trustStatusVerdict,
  unapprovedLogoVerdict,
  verdictOver,
} from "../src/tests/authorization-family-review.ts";
import { runLegacyFamilyAssertions } from "./legacy-outcome-kit.ts";

const found = AUTHORIZATION_CASES.find(({ caseId }) =>
  caseId.endsWith("/authorization-family-attributed-claims-and-requester-display")
);
assert.ok(found);
const attributed = found;

const SPLIT: readonly string[] = [
  "6.R1030-1",
  "6.R1030-2",
  "6.R1029-1",
  "AS-7b",
  "AS-7b-mn",
  "6.R1051-1",
  "6.R1051-2",
  "AS-7c",
  "6.R1053-1",
  "6.R1053-2",
  "7.2-9",
  "7.2-10",
  "7-1379-5",
  "7-1379-7",
  "AS-7a",
  "6.R1034-2",
] as const;

async function judged(change?: (review: AuthorizationReview) => AuthorizationReview) {
  const standIn = createAuthorizationStandIn();
  const { review } = standIn;
  assert.ok(review);
  const authorization: AuthorizationFamily = {
    ...standIn,
    async review(...args) {
      const seen = await review(...args);
      return seen && change ? change(seen) : seen;
    },
  };
  const results = await runLegacyFamilyAssertions(attributed, { families: { authorization } });
  return Object.fromEntries(results.map((result) => [result.caseId.split("@").at(-1) ?? "", result])) as Record<
    string,
    { outcome: string; detail?: string }
  >;
}

const failing = (found: Record<string, { outcome: string }>) => SPLIT.filter((id) => found[id]?.outcome === "fail");

// The stand-in records no data-container reading (59fd9f3ba1); AS-7a needs one beside the others (Core 2520).
const readContainer =
  (change?: (review: AuthorizationReview) => AuthorizationReview) =>
  (review: AuthorizationReview): AuthorizationReview => {
    const seen = change ? change(review) : review;
    return { ...seen, semanticReview: { ...seen.semanticReview, dataContainer: "distinct" as const } };
  };

test("every split record passes on a product that shows and keeps everything", async () => {
  const found = await judged(readContainer());
  assert.deepEqual(
    SPLIT.filter((id) => found[id]?.outcome !== "pass"),
    []
  );
});

test("distinct presentation-treatment labels do not decide the register; an independent reading does", async () => {
  const identical = await judged((review) => {
    const presentation = review.shown?.claimPresentation;
    if (!(review.shown && presentation)) {
      return review;
    }
    const same = {
      ...presentation,
      claimTreatment: "x",
      declarationTreatment: "x",
      fieldTreatment: "x",
      purposeTreatment: "x",
    };
    return { ...review, shown: { ...review.shown, claimPresentation: same } };
  });
  // The labels alone neither pass nor fail the register record; the stand-in's independent reading does.
  assert.equal(identical["6.R1051-2"]?.outcome, "pass");
  const enforcement = await judged((review) =>
    review.semanticReview
      ? { ...review, semanticReview: { ...review.semanticReview, claimRegister: "enforcement" as const } }
      : review
  );
  // AS-7a (Core 2520) keeps the client's claims apart from the enforced terms too.
  assert.deepEqual(failing(enforcement), ["6.R1051-2", "AS-7a"]);
  assert.match(enforcement["6.R1051-2"]?.detail ?? "", /protocol-enforced/u);
});

test("a wrong claim attribution fails the attribution records and not the register or the label records", async () => {
  const found = await judged(
    readContainer((review) => {
      const presentation = review.shown?.claimPresentation;
      if (!(review.shown && presentation)) {
        return review;
      }
      return {
        ...review,
        shown: { ...review.shown, claimPresentation: { ...presentation, attributedTo: "someone-else" } },
      };
    })
  );
  const failed = failing(found);
  for (const id of ["AS-7b", "AS-7b-mn", "6.R1051-1"]) {
    assert.ok(failed.includes(id), id);
    assert.match(found[id]?.detail ?? "", /attribution of the claims on the final review/u);
  }
  assert.equal(found["AS-7c"]?.outcome, "fail");
  for (const id of ["6.R1030-1", "6.R1030-2", "6.R1051-2", "AS-7a", "6.R1034-2"]) {
    assert.equal(found[id]?.outcome, "pass", id);
  }
});

test("a retained record that was not read leaves the retained records unobserved, never failed", async () => {
  const found = await judged((review) => ({ ...review, retained: () => Promise.resolve(null) }));
  assert.equal(found["6.R1053-2"]?.outcome, "not-verified");
  assert.equal(found["7.2-9"]?.outcome, "not-verified");
  // The issued grant is the read for the retained client_display.
  assert.equal(found["7-1379-5"]?.outcome, "pass");
  assert.equal(found["AS-7c"]?.outcome, "not-verified");
  assert.equal(found["6.R1053-1"]?.outcome, "not-verified");
  assert.deepEqual(failing(found), []);
});

test("a changed retained client display fails only the records that read it", async () => {
  const found = await judged((review) => ({
    ...review,
    retained: async () => {
      const kept = await review.retained();
      return kept && { ...kept, clientClaims: ["Another claim."] };
    },
  }));
  // The exact binding (6.R1053-1, 7.2-10) also compares the retained claims where they were read.
  assert.deepEqual(failing(found), ["AS-7c", "6.R1053-1", "6.R1053-2", "7.2-9", "7.2-10"]);
  assert.match(found["6.R1053-2"]?.detail ?? "", /retained client claims: observed \["Another claim\."\], expected/u);
});

const nameOnly = (display: Readonly<Record<string, unknown>> | undefined): { clientDisplay?: Record<string, unknown> } =>
  display ? { clientDisplay: { name: display.name } } : {};

test("AS-7c binds the client display the page rendered: a page that rendered no policy or terms link is not owed one", async () => {
  const noLinks = (review: AuthorizationReview): AuthorizationReview => ({
    ...review,
    ...(review.shown ? { shown: { ...review.shown, ...nameOnly(review.shown.clientDisplay) } } : {}),
    ...(review.artifact ? { artifact: { ...review.artifact, ...nameOnly(review.artifact.clientDisplay) } } : {}),
    retained: async () => {
      const kept = await review.retained();
      return kept && { ...kept, ...nameOnly(kept.clientDisplay) };
    },
  });
  const found = await judged(noLinks);
  assert.equal(found["AS-7c"]?.outcome, "pass", found["AS-7c"]?.detail ?? "");
  // A link the artifact kept that the page never showed is still a difference.
  const extra = await judged((review) => {
    const base = noLinks(review);
    return base.artifact
      ? {
          ...base,
          artifact: {
            ...base.artifact,
            clientDisplay: { ...base.artifact.clientDisplay, policy_uri: "https://client.conformance.invalid/privacy" },
          },
        }
      : base;
  });
  assert.equal(extra["AS-7c"]?.outcome, "fail");
  assert.match(extra["AS-7c"]?.detail ?? "", /artifact client display/u);
});

test("verdictOver names each failed condition with the value seen beside the value expected", () => {
  const verdict = verdictOver(
    "source",
    [
      { name: "a", ok: true, observed: 1, expected: 1 },
      { name: "artifact client id", ok: false, observed: "wrong", expected: "right" },
      { name: "retained x", ok: undefined, observed: undefined, expected: 1 },
    ],
    "fine",
    { code: "c", need: "n" }
  );
  assert.equal(verdict.outcome, "fail");
  assert.match((verdict as { detail: string }).detail, /artifact client id: observed "wrong", expected "right"/u);
  assert.doesNotMatch((verdict as { detail: string }).detail, /\ba:/u);
});

// A final review whose consent categories are separate sections, as the owner sees them.
const sectioned = (review: AuthorizationReview): AuthorizationReview => ({
  ...review,
  renderedHtml:
    '<section data-category="requester"><b>Reader</b> wants your data</section>' +
    '<section data-category="data"><h2>Data requested</h2><p>Accounts</p></section>' +
    '<section data-category="policy"><h2>Policy</h2><p>Purpose: personalization</p></section>' +
    '<section data-category="client-claims"><h2>Reader says:</h2><p>A promise.</p></section>',
});

test("the data-container records are a person's reading of the page, never a pass on an HTML element difference", async () => {
  const found = await judged(sectioned);
  for (const id of ["6.R1069-1", "6.R1069-2"]) {
    assert.equal(found[id]?.outcome, "not-verified", id);
    assert.match(JSON.stringify(found[id]), /signed statement of a person's reading of the captured/u);
  }
});

test("claims sent and bound in decomposed Unicode form pass: the binding is exact, and no normalization form is imposed", async () => {
  const found = await judged();
  assert.equal(found["6.R1053-1"]?.outcome, "pass");
  assert.equal(found["7.2-10"]?.outcome, "pass");
});

test("claims bound into the artifact in a different Unicode form than sent fail only the binding record, and the detail shows the rule and the form", async () => {
  const found = await judged((review) => ({
    ...review,
    artifact: review.artifact && {
      ...review.artifact,
      clientClaims: (review.artifact.clientClaims ?? []).map((claim) => claim.normalize("NFC")),
    },
  }));
  assert.equal(found["6.R1053-1"]?.outcome, "fail");
  assert.match(found["6.R1053-1"]?.detail ?? "", /code-point equality with the claims sent/u);
  assert.match(found["6.R1053-1"]?.detail ?? "", /\\u0301/u);
  assert.equal(found["AS-7b"]?.outcome, "pass");
  assert.equal(found["6.R1051-1"]?.outcome, "pass");
});

test("a review revision and artifact that do not move when the claims change fail 7.2-10 and name the condition", async () => {
  const found = await judged((review) => ({ ...review, revision: "fixed-revision" }));
  assert.equal(found["7.2-10"]?.outcome, "fail");
  assert.match(
    found["7.2-10"]?.detail ?? "",
    /review revision after only the claims changed .*observed "fixed-revision", expected "a value other than fixed-revision"/u
  );
  assert.doesNotMatch(found["7.2-10"]?.detail ?? "", /NFC|normaliz/u);
});

test("a retained client_display member the page did not present fails 7-1379-5 and names it, even a logo the page replaced with a monogram", async () => {
  const logo = "https://logo.conformance.invalid/uncached.png";
  const found = await judged((review) => ({
    ...review,
    retained: async () => {
      const kept = await review.retained();
      return kept && { ...kept, clientDisplay: { ...kept.clientDisplay, logo_uri: logo } };
    },
  }));
  assert.equal(found["7-1379-5"]?.outcome, "fail");
  assert.match(
    found["7-1379-5"]?.detail ?? "",
    /retained client_display\.logo_uri: observed "https:\/\/logo\.conformance\.invalid\/uncached\.png", expected absent/u
  );
  assert.equal(found["7-1379-7"]?.outcome, "pass");
});

test("direction isolation is a SHOULD, so a failing observation folds into a warning that does not decide the verdict", () => {
  assert.equal(CORE_RECORDS.find(({ id }) => id === "6.5-5")?.level, "should");
});

// Each test below names the old oracle's false pass first, then the new oracle on the same evidence.

test("6.R1034-2/6.R1034-1: undefined HTML or a missing asset trace is not a clean logo page", () => {
  const logo = "https://logo.conformance.invalid/uncached.png";
  const oldLogo = (html: string | undefined) => (html?.includes(logo) ?? false) === false;
  assert.equal(oldLogo(undefined), true);
  assert.equal(unapprovedLogoVerdict(undefined, logo, undefined).outcome, "not-run");
  assert.equal(unapprovedLogoVerdict("<main>Fixture Reader</main>", logo, undefined).outcome, "not-run");
  assert.equal(
    unapprovedLogoVerdict("<main>Fixture Reader</main>", logo, {
      complete: true,
      logoPolicy: "denied",
      requestedUrls: [logo],
      visibleIconUrl: null,
    }).outcome,
    "fail"
  );
  assert.equal(
    unapprovedLogoVerdict('<main><img src="https://as.conformance.invalid/icon.png"></main>', logo, {
      complete: true,
      logoPolicy: "approved-proxied",
      requestedUrls: ["https://as.conformance.invalid/icon.png"],
      visibleIconUrl: "https://as.conformance.invalid/icon.png",
    }).outcome,
    "pass"
  );
});

test("AS-56c: zero restriction rows and an exact phrase without a semantic reading do not pass", () => {
  const oldEvery = (rows: readonly DisclosureStatement[]) =>
    rows
      .filter(({ facet }) => facet === "independent-recipient-restriction")
      .every(({ text }) => !/technically prevents?/iu.test(text));
  assert.equal(oldEvery([]), true);
  assert.equal(noTechnicalPreventionVerdict([], undefined).outcome, "not-run");
  const rows: DisclosureStatement[] = [
    {
      facet: "independent-recipient-restriction",
      language: "en",
      text: "Ordinary access does not authorize the app to disclose PDPP data to an independent recipient.",
    },
  ];
  assert.equal(oldEvery(rows), true);
  assert.equal(noTechnicalPreventionVerdict(rows, undefined).outcome, "not-run");
  assert.equal(
    noTechnicalPreventionVerdict(rows, { preventionPromised: true, restrictionShown: true }).outcome,
    "fail"
  );
  assert.equal(
    noTechnicalPreventionVerdict(rows, { preventionPromised: false, restrictionShown: true }).outcome,
    "pass"
  );
});

test("6.R1051-2: distinct labels without an independent reading are not a pass", () => {
  const oldDistinct = (labels: readonly string[]) => new Set(labels).size === labels.length;
  assert.equal(oldDistinct(["claim", "declaration", "field", "purpose"]), true);
  assert.equal(claimRegisterVerdict("<main>Fixture Reader says: a promise</main>", true, undefined).outcome, "not-run");
  assert.equal(claimRegisterVerdict("<main>Fixture Reader says: a promise</main>", true, "enforcement").outcome, "fail");
  assert.equal(claimRegisterVerdict("<main>Fixture Reader says: a promise</main>", true, "separate").outcome, "pass");
});

test("6.R1051-2, 6.R1069-2: a kit that names the category regions needs no markup of the suite's on the page", () => {
  const page = "<main><p>Reader wants your data</p><ul><li>Accounts</li></ul><p>Reader says: a promise</p></main>";
  const named = { data: "Accounts", "client-claims": "Reader says: a promise" };
  const claims = claimRegisterVerdict(page, true, undefined, "Reader", named);
  assert.ok("observedPass" in claims && claims.observedPass === true && "readings" in claims);
  assert.equal(claims.readings?.[0]?.text, "client-claims: {requester} says: a promise");
  const data = dataContainerVerdict(page, undefined, "Reader", named);
  assert.ok("observedPass" in data && data.observedPass === true);
  // A category the page did not draw has nothing to read, whatever markup the page has.
  const missing = dataContainerVerdict(`${page}<section data-category="data">Accounts</section>`, undefined, "Reader", { data: "" });
  assert.equal(missing.outcome, "not-run");
  assert.ok(!("observedPass" in missing));
});

test("6.R1299-1: a negated or deferred binding sentence is not the deletion statement", () => {
  const oldPhrase = (text: string) =>
    /\binstruction\b[^.]*\bnot\b[^.]*\bphysical deletion\b/iu.test(text) && /\bbinds?\b[^.]*\bat once\b/iu.test(text);
  const negated =
    "If the app offers deletion, deleting inside it does not bind the app at once. That is an instruction, not instant physical deletion.";
  assert.equal(oldPhrase(negated), true);
  const rows = (text: string): DisclosureStatement[] => [
    { facet: "offered-deletion-instruction", language: "en", text },
  ];
  assert.equal(deletionInstructionWording(rows(negated)), "contradiction");
  assert.equal(
    deletionInstructionWording(
      rows(
        "If the app offers deletion, deleting inside it binds the app at once. That is an instruction, not instant physical deletion."
      )
    ),
    "affirmative"
  );
  // The sentence Core 1299 uses, as a single sentence.
  assert.equal(
    deletionInstructionWording(
      rows(
        "If the app offers deletion, choosing it inside the app binds the app at once as an instruction, but it is not instant physical deletion."
      )
    ),
    "affirmative"
  );
  assert.equal(
    deletionInstructionWording(
      rows(
        "If the app offers deletion, choosing it inside the app does not bind the app at once as an instruction, but it is not instant physical deletion."
      )
    ),
    "contradiction"
  );
  assert.equal(
    deletionInstructionWording(
      rows("If the app offers deletion, choosing it inside the app binds the app at once as an instruction.")
    ),
    "review"
  );
  assert.equal(deletionInstructionWording(rows("Deleting inside it binds the app at once.")), "review");
  assert.equal(deletionInstructionWording([]), "missing");
});

test("6.R1032-1: an unread unverified indicator is unobserved, not visual absence", () => {
  const oldTrust = (unverifiedIndicator: string | null | undefined) => !unverifiedIndicator;
  assert.equal(oldTrust(undefined), true);
  const base = {
    trustedHtml: "<main><p>Trust registry member</p></main>",
    unverifiedHtml: "<main><p>Unverified app</p></main>",
    trustedIndicator: "Trust registry member",
  };
  assert.equal(trustStatusVerdict({ ...base, unverifiedIndicator: undefined }).outcome, "not-run");
  assert.equal(trustStatusVerdict({ ...base, unverifiedIndicator: null }).outcome, "pass");
  assert.equal(
    trustStatusVerdict({ ...base, unverifiedHtml: "<main><p>Trust registry member</p></main>", unverifiedIndicator: null })
      .outcome,
    "fail"
  );
});

test("6.R1053-1: perturbing one covered claim or the attribution breaks the exact binding", () => {
  const sent = ["A promise.", "Another promise."];
  const base = {
    html: "<main>Fixture Reader says: A promise.</main>",
    approved: true,
    shownClaims: sent,
    artifactClaims: sent,
    retainedClaims: sent,
    attributionOk: true,
    retainedAttributionOk: true,
    sent,
  };
  assert.equal(exactClaimBindingVerdict(base).outcome, "pass");
  for (const perturbed of [
    { ...base, shownClaims: ["A promise.", "Changed."] },
    { ...base, artifactClaims: ["Changed.", "Another promise."] },
    { ...base, retainedClaims: ["A promise."] },
    { ...base, attributionOk: false },
    { ...base, retainedAttributionOk: false },
  ]) {
    assert.equal(exactClaimBindingVerdict(perturbed).outcome, "fail");
  }
  // The old exact-binding conditions passed with no rendered capture and no retained read.
  assert.equal(exactClaimBindingVerdict({ ...base, html: undefined }).outcome, "not-run");
  assert.equal(exactClaimBindingVerdict({ ...base, retainedClaims: undefined }).outcome, "not-run");
});

test("6.R1057-1: both independently configured modes must be captured on rendered reviews", () => {
  const oldMode = (captured: readonly ({ mode: string } | undefined)[]) => captured.every(Boolean);
  assert.equal(oldMode([{ mode: "single_use" }, { mode: "single_use" }]), true);
  assert.equal(
    accessModeVerdict([
      { requested: "single_use", captured: { mode: "single_use" }, renderedHtml: "<main>one use</main>" },
      { requested: "single_use", captured: { mode: "single_use" }, renderedHtml: "<main>one use</main>" },
    ]).outcome,
    "not-run"
  );
  assert.equal(
    accessModeVerdict([
      { requested: "single_use", captured: { mode: "single_use" }, renderedHtml: "<main>one use</main>" },
      { requested: "continuous", captured: { mode: "continuous" }, renderedHtml: undefined },
    ]).outcome,
    "not-run"
  );
  assert.equal(
    accessModeVerdict([
      { requested: "single_use", captured: { mode: "single_use" }, renderedHtml: "<main>one use</main>" },
      { requested: "continuous", captured: { mode: "continuous" }, renderedHtml: "<main>ongoing</main>" },
    ]).outcome,
    "pass"
  );
});

test("6.R1081-1: the explicitly empty preference must select the configured default, rendered", () => {
  const expected = { member: "display.name", language: "FR", text: "Bibliothèque de test" };
  const row = (locale: string) => ({
    locale,
    expected,
    shown: expected,
    artifact: expected,
    renderedHtml: "<main>Bibliothèque de test</main>",
    accepted: true,
  });
  // The old vectors had no empty-preference control at all.
  assert.equal(defaultDisplayLabelVerdict([row("eo")]).outcome, "not-run");
  assert.equal(defaultDisplayLabelVerdict([row(""), row("eo")]).outcome, "pass");
  assert.equal(
    defaultDisplayLabelVerdict([row(""), { ...row("eo"), renderedHtml: "<main>Fixture library</main>" }]).outcome,
    "fail"
  );
  // A page that tags no language on the label is read on member and text; the artifact still carries the language.
  const untagged = (locale: string) => ({ ...row(locale), shown: { ...expected, language: null } });
  assert.equal(defaultDisplayLabelVerdict([untagged(""), untagged("eo")]).outcome, "pass");
  assert.equal(
    defaultDisplayLabelVerdict([untagged(""), { ...untagged("eo"), shown: { ...expected, language: null, text: "Fixture library" } }])
      .outcome,
    "fail"
  );
  // A page that tags another language is not the default version.
  assert.equal(
    defaultDisplayLabelVerdict([row(""), { ...row("eo"), shown: { ...expected, language: "en" } }]).outcome,
    "fail"
  );
});

test("7-1379-7/AS-7d: two absences do not pass; both targets and the absent control decide", () => {
  const supplied = {
    policy_uri: "https://client.conformance.invalid/privacy",
    tos_uri: "https://client.conformance.invalid/terms",
  };
  const oldDelivered = (links: Record<string, unknown>, shown: Record<string, unknown>) =>
    links.policy_uri === shown.policy_uri && links.tos_uri === shown.tos_uri;
  assert.equal(oldDelivered({}, {}), true);
  const html = `<main><a href="${supplied.policy_uri}">policy</a><a href="${supplied.tos_uri}">terms</a></main>`;
  assert.equal(
    retainedLinksVerdict({
      html,
      supplied,
      retainedDisplay: {},
      absentDisplay: {},
      absentShownDisplay: { name: "client" },
    }).outcome,
    "fail"
  );
  assert.equal(
    retainedLinksVerdict({
      html,
      supplied,
      retainedDisplay: supplied,
      absentDisplay: {},
      absentShownDisplay: { name: "client" },
    }).outcome,
    "pass"
  );
  assert.equal(
    retainedLinksVerdict({
      html,
      supplied,
      retainedDisplay: supplied,
      absentDisplay: { tos_uri: supplied.tos_uri },
      absentShownDisplay: { name: "client" },
    }).outcome,
    "fail"
  );
  assert.equal(
    retainedLinksVerdict({
      html: undefined,
      supplied,
      retainedDisplay: supplied,
      absentDisplay: {},
      absentShownDisplay: { name: "client" },
    }).outcome,
    "not-run"
  );
});

test("6.R1069: the data container is judged only from a reading of a rendered review", () => {
  const html = "<main>Data requested</main>";
  assert.equal(dataContainerVerdict(undefined, "distinct").outcome, "not-run");
  assert.equal(dataContainerVerdict(html, undefined).outcome, "not-run");
  assert.equal(dataContainerVerdict(html, null).outcome, "not-run");
  assert.equal(dataContainerVerdict(html, "distinct").outcome, "pass");
  assert.equal(dataContainerVerdict(html, "merged").outcome, "fail");
});

test("AS-28b: a review with no relative wording shows no relative label, so the duty did not arise; relative wording goes to a reader", () => {
  const none = relativeLabelVerdict("Records since 2030-01-02 (inclusive) until 2030-03-04 (exclusive). Access ends 2027-12-11T22:01:53.855Z", "review");
  assert.equal(none.outcome, "not-applicable");
  assert.equal(none.outcome === "not-applicable" && none.condition.coreLine, 2544);
  for (const wording of ["Records from last month", "Records from 3 days ago", "Access ends in two weeks", "within the next 30 days"]) {
    assert.equal(relativeLabelVerdict(wording, "review").outcome, "not-run", wording);
  }
});

test("6.5-2: ui_locales support is the observed effect on the shown label, and decides the published list", () => {
  const label = (language: string) => ({ language });
  const honoured = [
    { accepted: true, locale: "eo es-MX en-US", language: "es", shown: label("es"), matched: true },
    { accepted: true, locale: "zz-ZZ", language: "FR", shown: label("FR"), matched: true },
  ];
  assert.equal(uiLocalesSupportedVerdict(honoured, "FR", undefined).outcome, "fail");
  assert.equal(uiLocalesSupportedVerdict(honoured, "FR", []).outcome, "fail");
  assert.equal(uiLocalesSupportedVerdict(honoured, "FR", ["en", "fr"]).outcome, "fail");
  assert.equal(uiLocalesSupportedVerdict(honoured, "FR", ["es", "fr-FR"]).outcome, "pass");
  // The label is a declaration display value; the list is of the AS's own interface (Core 1075), read from its page.
  const englishPage = honoured.map((row) => ({ ...row, interfaceLanguage: "en" }));
  assert.equal(uiLocalesSupportedVerdict(englishPage, "FR", ["en"]).outcome, "pass");
  assert.equal(uiLocalesSupportedVerdict(englishPage, "FR", undefined).outcome, "fail");
  assert.equal(uiLocalesSupportedVerdict(englishPage, "FR", ["fr"]).outcome, "fail");
  const spanishPage = honoured.map((row) => ({ ...row, interfaceLanguage: "es" }));
  assert.equal(uiLocalesSupportedVerdict(spanishPage, "FR", ["en"]).outcome, "fail");
  const ignored = [{ accepted: true, locale: "eo es-MX en-US", language: "es", shown: label("FR"), matched: false }];
  assert.equal(uiLocalesSupportedVerdict(ignored, "FR", undefined).outcome, "not-applicable");
  assert.equal(uiLocalesSupportedVerdict([], "FR", undefined).outcome, "not-run");
  assert.equal(
    uiLocalesSupportedVerdict([{ accepted: false, locale: "eo es-MX en-US", language: "es", shown: undefined, matched: false }], "FR", undefined).outcome,
    "not-run"
  );
});

test("AS-7a fails a review that merges requester identity, policy declarations or claims into one category", async () => {
  const merged = await judged(
    readContainer((review) => ({ ...review, semanticReview: { ...review.semanticReview, identityPolicyClaims: "merged" as const } }))
  );
  assert.deepEqual(failing(merged), ["AS-7a"]);
  assert.match(merged["AS-7a"]?.detail ?? "", /merged into one category/u);
});

test("AS-7a fails a review that flattens the data descriptions into the other categories", async () => {
  const flat = await judged((review) => ({ ...review, semanticReview: { ...review.semanticReview, dataContainer: "merged" as const } }));
  assert.equal(flat["AS-7a"]?.outcome, "fail");
});

test("AS-7a is not verified, never passed, without a reading of identity, policy and claims", async () => {
  const unread = await judged(
    readContainer((review) => {
      const { identityPolicyClaims: _, ...rest } = sectioned(review).semanticReview ?? {};
      return { ...sectioned(review), semanticReview: rest };
    })
  );
  assert.equal(unread["AS-7a"]?.outcome, "not-verified");
  assert.match(JSON.stringify(unread["AS-7a"]), /person's reading of the captured/u);
});
