// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// AS-34 (label choice) decides on the visible text, not on optional language metadata; AS-28c and AS-28d (time
// disclosures) accept any phrasing that conveys the duty and fail only a contradiction bound to the time bound;
// wording they do not recognise, or recognise only outside the time-bound statement, is not-verified (Core 5, "Rendering": the AS MAY use any language and phrasing).

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { ConsentDisplayValue, LocalizedConsentInput, TargetAdapter } from "../src/harness/adapter.ts";
import type { AuthorizationFamily, AuthorizationReview } from "../src/harness/families/authorization.ts";
import { makeContext, runCase } from "../src/harness/runner.ts";
import { createAuthorizationStandIn } from "../src/harness/standins/authorization.ts";
import { ALL_CASES } from "../src/suite.ts";
import { SelfTestAdapter } from "../src/targets/self-test-adapter.ts";
import { AUTHORIZATION_CASES } from "../src/tests/authorization-family.ts";
import { legacyDetail, legacyOutcomeName, runLegacyFamilyAssertions } from "./legacy-outcome-kit.ts";

const MEMBER = "streams.items.display.label";
const TEXT = { en: "Notebook entries", es: "Entradas del cuaderno", fr: "Entrées du carnet" } as const;
const FALLBACK_LEG = /unsupported language fallback/u;
const OWNER_LEG = /owner preference/u;
const ID = "AS-34/localized-consent-selects-owner-request-or-default-language";

/** What the page shows for each request: the label text alone, with no language tag. */
function chosen(input: LocalizedConsentInput): keyof typeof TEXT {
  if (input.ownerLanguage) {
    return "en";
  }
  switch (input.uiLocales) {
    case "es-MX":
    case "eo es-MX en-US":
      return "es";
    case "eo es-MX- en-US":
      return "en";
    default:
      return "fr";
  }
}

async function as34(
  render: (input: LocalizedConsentInput) => { rendered: ConsentDisplayValue[] } | null
): Promise<{ outcome: string; detail: string }> {
  const testCase = ALL_CASES.find(({ caseId }) => caseId === ID);
  assert.ok(testCase);
  const adapter = new SelfTestAdapter() as TargetAdapter;
  adapter.renderLocalizedConsent = async (input) => render(input);
  const result = await runCase(testCase, makeContext(adapter, []));
  return { outcome: legacyOutcomeName(result.outcome), detail: legacyDetail(result) };
}

describe("AS-34 label choice decides on the visible text", () => {
  it("passes a correct label shown without any language metadata", async () => {
    const result = await as34((input) => ({ rendered: [{ member: MEMBER, text: TEXT[chosen(input)] }] }));
    assert.equal(result.outcome, "pass", result.detail);
  });

  it("fails a wrong visible label even when the language metadata is absent", async () => {
    const result = await as34((input) => ({
      rendered: [{ member: MEMBER, text: input.uiLocales === "eo" ? TEXT.es : TEXT[chosen(input)] }],
    }));
    assert.equal(result.outcome, "fail");
    assert.match(result.detail, FALLBACK_LEG);
  });

  it("does not fail when the page showed no label, and does not pass the legs it did not see", async () => {
    const result = await as34(() => ({ rendered: [] }));
    assert.equal(result.outcome, "not-verified");
    const nothing = await as34(() => null);
    assert.equal(nothing.outcome, "not-verified");
  });

  it("fails a wrong label on one leg although another leg was not arranged", async () => {
    const result = await as34((input) =>
      input.ownerLanguage
        ? null
        : { rendered: [{ member: MEMBER, text: input.uiLocales === "eo" ? TEXT.es : TEXT[chosen(input)] }] }
    );
    assert.equal(result.outcome, "fail");
  });

  it("does not pass when only some legs were observed", async () => {
    const result = await as34((input) =>
      input.ownerLanguage ? null : { rendered: [{ member: MEMBER, text: TEXT[chosen(input)] }] }
    );
    assert.equal(result.outcome, "not-verified");
    assert.match(result.detail, OWNER_LEG);
  });
});

function reviewingTime(timeExplanation: (original: string) => string): AuthorizationFamily {
  const base = createAuthorizationStandIn();
  const { review } = base;
  assert.ok(review);
  return {
    ...base,
    review: async (location: string, choice?: Parameters<NonNullable<AuthorizationFamily["review"]>>[1]) => {
      const observed: AuthorizationReview | null | undefined = await review(location, choice);
      const text = observed?.shown?.timeExplanation;
      if (!(observed && text && observed.shown && observed.artifact)) {
        return observed;
      }
      const next = timeExplanation(text);
      return {
        ...observed,
        shown: { ...observed.shown, timeExplanation: next },
        artifact: { ...observed.artifact, timeExplanation: next },
      };
    },
  };
}

async function timeRecord(record: "AS-28c" | "AS-28d", family: AuthorizationFamily): Promise<string> {
  const testCase = AUTHORIZATION_CASES.find(({ caseId }) => caseId.startsWith("AS-28a/authorization-family-"));
  assert.ok(testCase);
  const results = await runLegacyFamilyAssertions(testCase, { families: { authorization: family } });
  const own = results.find(({ caseId }) => caseId.endsWith(`@${record}`));
  assert.ok(own, record);
  return own.outcome;
}

const SENTENCE_OUTSIDE = "Matching records can contain data from outside the selected window.";
const SENTENCE_LEAVE = "The app can see records leave this window.";

describe("AS-28c and AS-28d accept free wording", () => {
  it("passes the product's own phrasing, which Core allows", async () => {
    const family = reviewingTime((text) =>
      text
        .replace(SENTENCE_OUTSIDE, "A matching record can include data from outside these dates.")
        .replace(
          SENTENCE_LEAVE,
          "While access continues, the app can see a record leave these dates when its day value changes."
        )
    );
    assert.equal(await timeRecord("AS-28c", family), "pass");
    assert.equal(await timeRecord("AS-28d", family), "pass");
  });

  it("fails an explicit contradiction", async () => {
    const family = reviewingTime((text) =>
      text
        .replace(SENTENCE_OUTSIDE, "Matching records contain only data inside the selected window.")
        .replace(SENTENCE_LEAVE, "The app cannot see records leave this window.")
    );
    assert.equal(await timeRecord("AS-28c", family), "fail");
    assert.equal(await timeRecord("AS-28d", family), "fail");
  });

  it("leaves a review that says nothing related to a reader, not a fail", async () => {
    const family = reviewingTime((text) => text.replace(SENTENCE_OUTSIDE, "").replace(SENTENCE_LEAVE, ""));
    assert.equal(await timeRecord("AS-28c", family), "not-verified");
    assert.equal(await timeRecord("AS-28d", family), "not-verified");
  });

  it("leaves other-language wording to a reader, not a fail", async () => {
    const family = reviewingTime((text) =>
      text
        .replace(SENTENCE_OUTSIDE, "Los registros pueden incluir datos fuera de estas fechas.")
        .replace(SENTENCE_LEAVE, "La aplicación puede ver cuándo un registro sale de estas fechas.")
    );
    assert.equal(await timeRecord("AS-28c", family), "not-verified");
    assert.equal(await timeRecord("AS-28d", family), "not-verified");
  });

  it("does not read an unrelated restriction as a contradiction", async () => {
    const family = reviewingTime((text) =>
      text
        .replace(
          SENTENCE_OUTSIDE,
          "Only data within the fields you share is sent. The app cannot see records you did not select."
        )
        .replace(SENTENCE_LEAVE, "The app cannot see records leave the fields you share.")
    );
    assert.equal(await timeRecord("AS-28c", family), "not-verified");
    assert.equal(await timeRecord("AS-28d", family), "not-verified");
  });

  it("does not pass a recognised phrase that is not about the records or the client", async () => {
    const family = reviewingTime((text) =>
      text
        .replace(SENTENCE_OUTSIDE, "The owner may review the settings outside the selected window.")
        .replace(SENTENCE_LEAVE, "The owner can see records leave this window.")
    );
    assert.equal(await timeRecord("AS-28c", family), "not-verified");
    assert.equal(await timeRecord("AS-28d", family), "not-verified");
  });

  it("does not pass a negated client observation that names no time bound", async () => {
    const family = reviewingTime((text) => text.replace(SENTENCE_LEAVE, "The app cannot see records leave."));
    assert.equal(await timeRecord("AS-28d", family), "not-verified");
  });

  it("leaves related but unrecognised wording to a reader", async () => {
    const family = reviewingTime((text) =>
      text
        .replace(SENTENCE_OUTSIDE, "Figures beyond the window may be part of a matching record.")
        .replace(
          SENTENCE_LEAVE,
          "Records that stop matching disappear from the app's view, and the app notices when they leave."
        )
    );
    assert.equal(await timeRecord("AS-28c", family), "not-verified");
    assert.equal(await timeRecord("AS-28d", family), "not-verified");
  });
});
