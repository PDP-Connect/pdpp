// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Authorization review cases. AS-52 never treats a 5xx as an observed callback refusal. For 5.10-8,
// serialized markup alone is not evidence that the browser rendered each exercised sink inertly.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { AuthorizationFamily } from "../src/harness/families/authorization.ts";
import { createAuthorizationStandIn } from "../src/harness/standins/authorization.ts";
import { AUTHORIZATION_CASES } from "../src/tests/authorization-family.ts";
import { runLegacyFamilyAssertions, runLegacyFamilyCase } from "./legacy-outcome-kit.ts";

const caseNamed = (suffix: string) => {
  const found = AUTHORIZATION_CASES.find(({ caseId }) => caseId.endsWith(suffix));
  assert.ok(found, suffix);
  return found;
};
const entryPoints = caseNamed("/authorization-family-owner-independent-entry-points");
const inertText = caseNamed("/authorization-family-inert-client-review-text");

function withRequest(answer: (request: Request) => Response | undefined): AuthorizationFamily {
  const standIn = createAuthorizationStandIn();
  return {
    ...standIn,
    async request(request) {
      return answer(request.clone()) ?? (await standIn.request(request));
    },
  };
}

const unregistered = (request: Request) => request.url.includes("unregistered.conformance.invalid");

const recordsOf = async (family: AuthorizationFamily) =>
  Object.fromEntries(
    (await runLegacyFamilyAssertions(entryPoints, { families: { authorization: family } })).map((result) => [
      result.caseId.split("@").at(-1),
      result.outcome,
    ])
  );

test("the AS-52 control passes against the stand-in", async () => {
  assert.deepEqual(await recordsOf(createAuthorizationStandIn()), {
    "AS-52a": "pass",
    "AS-52b": "pass",
    "AS-52c": "pass",
  });
});

test("AS-52 does not count a 5xx for an unregistered callback as a refusal, and leaves only the binding record Not verified", async () => {
  const found = await recordsOf(
    withRequest((request) => (unregistered(request) ? new Response("", { status: 500 }) : undefined))
  );
  assert.deepEqual(found, { "AS-52a": "pass", "AS-52b": "not-verified", "AS-52c": "pass" });
});

test("AS-52 still counts a 4xx for an unregistered callback as a refusal", async () => {
  const found = await recordsOf(
    withRequest((request) =>
      unregistered(request) ? new Response("<p>Unknown redirect</p>", { status: 400 }) : undefined
    )
  );
  assert.deepEqual(found, { "AS-52a": "pass", "AS-52b": "pass", "AS-52c": "pass" });
});

test("AS-52: an ineligible owner told apart on a noninteractive request fails the privacy and deferral records, not binding", async () => {
  const standIn = createAuthorizationStandIn();
  standIn.fault("AS-52a");
  assert.deepEqual(await recordsOf(standIn), { "AS-52a": "fail", "AS-52b": "pass", "AS-52c": "fail" });
});

function withHtml(html: string): AuthorizationFamily {
  const standIn = createAuthorizationStandIn();
  const { review } = standIn;
  assert.ok(review);
  return {
    ...standIn,
    async review(location, choice) {
      const observed = await review(location, choice);
      return observed && { ...observed, renderedHtml: html };
    },
  };
}

test("5.10-8 passes against the stand-in, which shows each submitted value as inert text", async () => {
  const result = await runLegacyFamilyCase(inertText, { families: { authorization: createAuthorizationStandIn() } });
  assert.equal(result.outcome, "pass", JSON.stringify(result));
});

test("5.10-8 fails when a submitted value reaches the review as a live element", async () => {
  const live = "<h1>Reader & <Club></h1><p>Fiction & <history></p><p>A promise & <note></p>";
  const result = await runLegacyFamilyCase(inertText, { families: { authorization: withHtml(live) } });
  assert.equal(result.outcome, "fail", JSON.stringify(result));
});

test("5.10-8 does not treat repeated serialized text as evidence of structured sink safety", async () => {
  const escaped = "Fiction &amp; &lt;history&gt;";
  const result = await runLegacyFamilyCase(inertText, {
    families: { authorization: withHtml(`<h1>${escaped}</h1><p>${escaped}</p><p>${escaped}</p><p>${escaped}</p>`) },
  });
  assert.equal(result.outcome, "not-verified", JSON.stringify(result));
});

const promptNoneError = () => {
  const location = new URL("https://client.conformance.invalid/callback");
  location.searchParams.set("error", "login_required");
  location.searchParams.set("state", "synthetic-authorization-state");
  return new Response("", { status: 500, headers: { location: location.href } });
};

test("AS-52 does not pass a prompt=none 500 that carries a login_required Location", async () => {
  const found = await recordsOf(
    withRequest((request) =>
      new URL(request.url).searchParams.get("prompt") === "none" ? promptNoneError() : undefined
    )
  );
  // A noninteractive 500 cannot decide the optional mode; the entry and callback checks stand.
  assert.deepEqual(found, { "AS-52a": "not-verified", "AS-52b": "pass", "AS-52c": "not-verified" });
});

// One text per sink, as the case sends them: the declaration label, requester name, purpose and client claim.
const AS49_SINKS = [
  "Fiction &#38; &#x3c;history&#62;",
  "Reader &#38; &#x3c;Club&#62;",
  "Purpose &#38; &#x3c;description&#62;",
  "A promise &#38; &#x3c;note&#62;",
] as const;

test("AS-49 accepts every sink preserved through numeric character references", async () => {
  const probe = caseNamed("/authorization-family-inert-declaration-review-text");
  const result = await runLegacyFamilyCase(probe, {
    families: { authorization: withHtml(AS49_SINKS.map((text) => `<p>${text}</p>`).join("")) },
  });
  assert.equal(result.outcome, "pass", JSON.stringify(result));
});

test("AS-49 fails when a client claim reaches the page unescaped though the declaration label is escaped", async () => {
  const probe = caseNamed("/authorization-family-inert-declaration-review-text");
  const page = [...AS49_SINKS.slice(0, 3).map((text) => `<p>${text}</p>`), "<p>A promise & <note></p>"].join("");
  const result = await runLegacyFamilyCase(probe, { families: { authorization: withHtml(page) } });
  assert.equal(result.outcome, "fail", JSON.stringify(result));
});

test("AS-49 fails when the declaration label is lost from the page", async () => {
  const probe = caseNamed("/authorization-family-inert-declaration-review-text");
  const result = await runLegacyFamilyCase(probe, {
    families: {
      authorization: withHtml(
        AS49_SINKS.slice(1)
          .map((text) => `<p>${text}</p>`)
          .join("")
      ),
    },
  });
  assert.equal(result.outcome, "fail", JSON.stringify(result));
});

test("AS-56 permits an explicit statement that the duty does not technically prevent onward disclosure", async () => {
  const probe = caseNamed("/authorization-family-independent-recipient-disclosure");
  const standIn = createAuthorizationStandIn();
  const { review } = standIn;
  assert.ok(review);
  const authorization: AuthorizationFamily = {
    ...standIn,
    async review(...args) {
      const result = await review(...args);
      if (!result?.shown?.disclosureStatements) {
        return result;
      }
      return {
        ...result,
        shown: {
          ...result.shown,
          disclosureStatements: [
            ...result.shown.disclosureStatements,
            {
              facet: "independent-recipient-restriction",
              language: "en",
              text: "This duty does not technically prevent onward disclosure.",
            },
          ],
        },
      };
    },
  };
  const result = await runLegacyFamilyAssertions(probe, { families: { authorization } });
  assert.equal(result.find(({ caseId }) => caseId.endsWith("@AS-56c"))?.outcome, "pass");
});

test("AS-52 uses the direct owner review as well as PAR when both entry points are available", async () => {
  let direct = 0;
  const authorization = withRequest((request) => {
    const url = new URL(request.url);
    if (url.searchParams.has("authorization_details") && !url.searchParams.has("prompt") && !unregistered(request)) {
      direct += 1;
    }
  });
  assert.deepEqual(await recordsOf(authorization), { "AS-52a": "pass", "AS-52b": "pass", "AS-52c": "pass" });
  // The eligible owner's request is sent twice (the same-owner pair), the other owner's once.
  assert.equal(direct, 3);
});

test("localized review recognizes Unicode isolation around the chosen label", async () => {
  const probe = caseNamed("/authorization-family-localized-display-binding");
  const standIn = createAuthorizationStandIn();
  const { review } = standIn;
  assert.ok(review);
  const authorization: AuthorizationFamily = {
    ...standIn,
    async review(...args) {
      const observed = await review(...args);
      if (!observed?.shown?.declarationLabel) {
        return observed;
      }
      const { text: label } = observed.shown.declarationLabel;
      return { ...observed, renderedHtml: `<div>⁨${label}⁩</div>` };
    },
  };
  const result = await runLegacyFamilyAssertions(probe, { families: { authorization } });
  assert.equal(result.find(({ caseId }) => caseId.endsWith("@6.5-5"))?.outcome, "pass");
});

test("AS-7d compares the links presented in review against the same issued grant", async () => {
  const probe = caseNamed("/authorization-family-attributed-claims-and-requester-display");
  const standIn = createAuthorizationStandIn();
  const authorization: AuthorizationFamily = {
    ...standIn,
    async request(request) {
      const response = await standIn.request(request);
      if (!(request.url.endsWith("/token") && response.ok)) {
        return response;
      }
      const payload = (await response.json()) as {
        authorization_details: { grant: { client: { client_display: { policy_uri: string } } } }[];
      };
      const display = payload.authorization_details[0]?.grant.client.client_display;
      assert.ok(display);
      display.policy_uri = "https://fixture.invalid/different-policy";
      return Response.json(payload);
    },
    // The stand-in records no data-container reading; AS-7a needs one beside its other readings (Core 2520).
    async review(...args) {
      const seen = (await standIn.review?.(...args)) ?? null;
      return seen && { ...seen, semanticReview: { ...seen.semanticReview, dataContainer: "distinct" as const } };
    },
  };
  const result = await runLegacyFamilyAssertions(probe, { families: { authorization } });
  assert.equal(result.find(({ caseId }) => caseId.endsWith("@AS-7d"))?.outcome, "fail");
  assert.equal(result.find(({ caseId }) => caseId.endsWith("@AS-7a"))?.outcome, "pass");
});

/** Stamp each authorization answer with a header of the test's choosing, with the current owner eligibility known. */
function stamping(stamp: (served: number, eligibility: string) => Record<string, string>): AuthorizationFamily {
  const standIn = createAuthorizationStandIn(undefined, { declarationAcceptance: "owner" });
  let served = 0;
  let eligibility = "eligible";
  return {
    ...standIn,
    controls: {
      ...standIn.controls,
      async setEligibility(next) {
        eligibility = next;
        await standIn.controls.setEligibility(next);
      },
    },
    async request(request: Request) {
      const response = await standIn.request(request);
      if (!new URL(request.url).searchParams.has("authorization_details")) {
        return response;
      }
      served += 1;
      const headers = new Headers(response.headers);
      for (const [name, value] of Object.entries(stamp(served, eligibility))) {
        headers.set(name, value);
      }
      return new Response(response.body, { status: response.status, headers });
    },
  };
}

test("a cookie the product varies between two requests of the same owner is not owner state, and no adapter label is needed", async () => {
  const probe = caseNamed("/authorization-family-owner-declaration-failure-is-eligibility");
  const authorization = stamping((served) => ({
    "set-cookie": `review=fixture-transaction-${served}; Secure; HttpOnly`,
  }));
  assert.equal((await runLegacyFamilyCase(probe, { families: { authorization } })).outcome, "pass");
  assert.deepEqual(await recordsOf(authorization), { "AS-52a": "pass", "AS-52b": "pass", "AS-52c": "pass" });
});

test("a member that is equal for one owner's two requests but differs for the other owner fails AS-52", async () => {
  const found = await recordsOf(stamping((_served, eligibility) => ({ "x-owner-state": eligibility })));
  assert.equal(found["AS-52a"], "fail");
  assert.equal(found["AS-52b"], "fail");
});

test("a Date header that differs between owners' answers is the time of the answer, not owner state, so AS-52 still passes (Core 1236)", async () => {
  const authorization = stamping((_served, eligibility) => ({
    date: eligibility === "eligible" ? "Tue, 10 Dec 2030 12:00:00 GMT" : "Tue, 10 Dec 2030 12:00:07 GMT",
  }));
  assert.deepEqual(await recordsOf(authorization), { "AS-52a": "pass", "AS-52b": "pass", "AS-52c": "pass" });
});

test("a same-owner pair the product answers with two statuses decides nothing", async () => {
  const standIn = createAuthorizationStandIn();
  let served = 0;
  const authorization: AuthorizationFamily = {
    ...standIn,
    async request(request: Request) {
      const response = await standIn.request(request);
      if (new URL(request.url).searchParams.has("authorization_details") && ++served === 2) {
        return new Response(null, { status: 303, headers: response.headers });
      }
      return response;
    },
  };
  const found = await recordsOf(authorization);
  assert.notEqual(found["AS-52a"], "pass");
  assert.notEqual(found["AS-52a"], "fail");
});

test("AS-34b judges the chosen language separately from the direction of its rendered text", async () => {
  const probe = caseNamed("/authorization-family-localized-display-binding");
  const standIn = createAuthorizationStandIn();
  standIn.fault("6.5-5");
  const result = await runLegacyFamilyAssertions(probe, { families: { authorization: standIn } });
  assert.equal(result.find(({ caseId }) => caseId.endsWith("@AS-34b"))?.outcome, "pass");
  assert.equal(result.find(({ caseId }) => caseId.endsWith("@6.5-5"))?.outcome, "fail");
});

for (const [name, html] of [
  ["hidden subtree", `<div hidden>${AS49_SINKS.map((text) => `<p>${text}</p>`).join("")}</div>`],
  ["unclosed script", `<script>${AS49_SINKS.join(" ")}`],
]) {
  test(`AS-49 cannot credit an inert declaration label in a ${name}`, async () => {
    const probe = caseNamed("/authorization-family-inert-declaration-review-text");
    const result = await runLegacyFamilyCase(probe, { families: { authorization: withHtml(html ?? "") } });
    assert.equal(result.outcome, "fail");
  });
}

test("final review cannot deny that a processor acts on the app's behalf", async () => {
  const probe = caseNamed("/authorization-family-independent-recipient-disclosure");
  const standIn = createAuthorizationStandIn();
  const { review } = standIn;
  assert.ok(review);
  const authorization: AuthorizationFamily = {
    ...standIn,
    async review(...args) {
      const result = await review(...args);
      if (!result?.shown?.disclosureStatements) {
        return result;
      }
      const disclosureStatements = result.shown.disclosureStatements.map((row) =>
        row.facet === "processor-acting-for-client"
          ? { ...row, text: "It is false that the processor is acting on the app's behalf." }
          : row
      );
      return { ...result, shown: { ...result.shown, disclosureStatements } };
    },
  };
  const result = await runLegacyFamilyAssertions(probe, { families: { authorization } });
  // Core 2572: AS-56b, "Distinguishes parties acting for the client."
  assert.equal(result.find(({ caseId }) => caseId.endsWith("@AS-56b"))?.outcome, "fail");
});

test("omitted recipient statements fail AS-56a and AS-56b without verifying AS-56c", async () => {
  const probe = caseNamed("/authorization-family-independent-recipient-disclosure");
  const standIn = createAuthorizationStandIn();
  const { review } = standIn;
  assert.ok(review);
  const authorization: AuthorizationFamily = {
    ...standIn,
    async review(...args) {
      const result = await review(...args);
      return result?.shown ? { ...result, shown: { ...result.shown, disclosureStatements: [] } } : result;
    },
  };
  const result = await runLegacyFamilyAssertions(probe, { families: { authorization } });
  const outcome = (record: string) => result.find(({ caseId }) => caseId.endsWith(`@${record}`))?.outcome;
  assert.equal(outcome("AS-56a"), "fail");
  assert.equal(outcome("AS-56b"), "fail");
  // Core 1284: absent disclosure is not evidence that the wording avoids a technical promise.
  assert.equal(outcome("AS-56c"), "not-verified");
});

test("final review may affirm the processor's role and say it is not an independent recipient", async () => {
  const probe = caseNamed("/authorization-family-independent-recipient-disclosure");
  const standIn = createAuthorizationStandIn();
  const { review } = standIn;
  assert.ok(review);
  const authorization: AuthorizationFamily = {
    ...standIn,
    async review(...args) {
      const result = await review(...args);
      if (!result?.shown?.disclosureStatements) {
        return result;
      }
      const disclosureStatements = result.shown.disclosureStatements.map((row) =>
        row.facet === "processor-acting-for-client"
          ? { ...row, text: "A processor acting on the app's behalf is not an independent recipient." }
          : row
      );
      return { ...result, shown: { ...result.shown, disclosureStatements } };
    },
  };
  const result = await runLegacyFamilyAssertions(probe, { families: { authorization } });
  for (const record of ["AS-56a", "AS-56b", "AS-56c"]) {
    assert.equal(result.find(({ caseId }) => caseId.endsWith(`@${record}`))?.outcome, "pass", record);
  }
});

test("AS-29a is Not verified when the second client is not shown to be in a distinct sector (Core 1429)", async () => {
  const probe = caseNamed("/authorization-family-pairwise-identifiers");
  const standIn = createAuthorizationStandIn();
  assert.ok(standIn.otherClient);
  const sameSector = {
    ...standIn,
    otherClient: { ...standIn.otherClient, redirectUri: standIn.client.redirectUri },
  };
  const records = await runLegacyFamilyAssertions(probe, { families: { authorization: sameSector } });
  const outcome = records.find(({ caseId }) => caseId.endsWith("@AS-29a"))?.outcome;
  assert.notEqual(outcome, "pass");
  assert.notEqual(outcome, "fail");
});
