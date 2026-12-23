// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks, stripTypeScriptTypes } from "node:module";
import { test } from "node:test";
import type { AuthorizationFamily } from "../src/harness/families/authorization.ts";
import type { TokenFamilyCapture, TokenLifecycleFamily } from "../src/harness/families/tokens.ts";
import type { FamilyCase } from "../src/harness/runner.ts";
import type { DisclosureFacet, DisclosureStatement } from "../src/harness/selection-fixture.ts";
import { createAuthorizationStandIn } from "../src/harness/standins/authorization.ts";
import type { AssertionOutcome } from "../src/report/result.ts";
import { legacyOutcomeName } from "./legacy-outcome-kit.ts";

// Compile the actual case with its transport replaced, not a copy of its oracle.
// The injected closures can only return local observations: no Request is built,
// no mock service runs and no authorization, credential or callback is exercised.
async function observedCase<T>(modulePath: string, prepare: (source: string) => string): Promise<T> {
  const url = new URL(modulePath, import.meta.url);
  url.search = "inert-verdict-fixture";
  const hook = registerHooks({
    load(path, context, next) {
      if (path !== url.href) {
        return next(path, context);
      }
      const source = prepare(readFileSync(url, "utf8"));
      return { format: "module", source: stripTypeScriptTypes(source), shortCircuit: true };
    },
  });
  try {
    return (await import(url.href)) as T;
  } finally {
    hook.deregister();
  }
}

function replaceOnce(source: string, before: string, after: string) {
  assert.equal(source.split(before).length, 2, `Inert fixture seam: ${before}`);
  return source.replace(before, after);
}

const reviewModule = await observedCase<typeof import("../src/tests/authorization-family-review.ts")>(
  "../src/tests/authorization-family-review.ts",
  (source) => {
    const review = replaceOnce(replaceOnce(source, "  oauth,\n", ""), "  reviewFrom,\n", "");
    // Omit the entire request-building and owner-interaction section before
    // loading the case. Only the original verdict sees these observations.
    // The recipient case finishes its requests through the owner's approval before it reads the review.
    // Cut that exchange section too: only the review wording is observed here.
    const recipientCase = review.indexOf('"independent-recipient-disclosure"');
    const exchangeStart = review.indexOf("        const entries = entryPointsOf(client);", recipientCase);
    const exchangeEnd = review.indexOf("        // The closed-rules probe runs first", exchangeStart);
    assert.ok(
      recipientCase >= 0 && exchangeStart > recipientCase && exchangeEnd > exchangeStart,
      "Inert recipient seam"
    );
    const withoutExchanges = `${review.slice(0, exchangeStart)}
        const exchanges = [];
        const closedRules = { outcome: "not-verified", cause: "target", missingInput: "Inert fixture: no exchange." };
${review.slice(exchangeEnd)}`;
    const callbackStart = withoutExchanges.indexOf('"owner-independent-entry-points"');
    const callbackBegin = withoutExchanges.indexOf("    const client = await oauth(family);", callbackStart);
    const callbackEnd = withoutExchanges.indexOf(
      "    const noninteractive = [missing, absent, hinted];",
      callbackBegin
    );
    assert.ok(
      callbackStart >= 0 && callbackBegin > callbackStart && callbackEnd > callbackBegin,
      "Inert callback seam"
    );
    return `${withoutExchanges.slice(0, callbackBegin)}
    const declaresNoninteractive = false;
    const matchedEntries = true;
    const entryAnswers = [];
    const unproven = false;
    const missing = { answered: false, response: { headers: {}, body: "", status: 200 }, interaction: false };
    const missingAgain = missing;
    const absent = missing;
    const hinted = missing;
    const callbackRejected = family.callbackObservation;
${withoutExchanges.slice(callbackEnd)}
function oauth(family) { return family.observedClient; }
function reviewFrom(_family, observation) { return observation; }
`;
  }
);

const tokenModule = await observedCase<typeof import("../src/tests/token-family.ts")>(
  "../src/tests/token-family.ts",
  (source) => {
    const signature = "export async function oauth(\n  family: CapturingTokenFamily,";
    const start = source.indexOf(signature);
    const end = source.indexOf("/** A form body:", start);
    assert.ok(start >= 0 && end > start && start === source.lastIndexOf(signature), "Inert credential-evidence seam");
    return `${source.slice(0, start)}export async function oauth(family) {
  return family.observedClient(family.capture);
}

${source.slice(end)}`;
  }
);

function pick<Kind extends "authorization" | "tokens">(
  cases: readonly FamilyCase<Kind>[],
  id: string
): FamilyCase<Kind> {
  const chosen = cases.find(({ caseId }) => caseId.startsWith(`${id}/`));
  assert.ok(chosen, id);
  return chosen;
}

const heldCase = pick(reviewModule.AUTHORIZATION_REVIEW_CASES, "AS-45");
const recipientCase = pick(reviewModule.AUTHORIZATION_REVIEW_CASES, "AS-56a");
const callbackCase = pick(reviewModule.AUTHORIZATION_REVIEW_CASES, "AS-52a");
const renewalCase = pick(tokenModule.TOKEN_LIFECYCLE_CASES, "AS-35");

function row(facet: DisclosureFacet, text: string, language = "en"): DisclosureStatement {
  return { facet, language, text };
}

function heldRows(limited: boolean): readonly DisclosureStatement[] {
  return [
    row(
      "keep-use-for-purpose",
      "When the grant ends, the app can keep using data it received for the approved purpose unless you ask for deletion."
    ),
    row("deletion-any-time", "You can ask for deletion any time while the app may hold your data."),
    row(
      "learns-on-answer",
      "The app learns of your deletion request here only when it next gets an answer. While it runs, it tries at least daily, then hourly after a failed attempt and at least daily during a long outage."
    ),
    row("attempt-not-answer", "An attempt is not an answer. There is no maximum delivery delay."),
    row(
      "not-running-does-not-check",
      "An app that is not running does not check. It learns of the request only when it next runs and checks."
    ),
    row(
      "erasure-scope",
      "Deletion covers the data received under the grant, its derivatives, and processor and backup copies, subject to the protocol exclusions and legal-retention exception."
    ),
    row(
      "offered-deletion-instruction",
      "If the app offers deletion, deleting inside it binds the app at once. That is an instruction, not instant physical deletion."
    ),
    ...(limited
      ? [
          row(
            "retention-limit-bounds",
            "The app committed to a P30D retention limit and will delete the data at the limit."
          ),
        ]
      : [
          row(
            "no-retention-limit",
            "There is no stated retention limit. You can decline this request, or the app may keep the data until it receives a deletion request."
          ),
          row(
            "outage-keeps-indefinitely",
            "If this server stops answering permanently, the app may keep using this data for the approved purpose indefinitely."
          ),
        ]),
  ];
}

async function observeReview(
  chosen: FamilyCase<"authorization">,
  variants: readonly (readonly DisclosureStatement[])[]
) {
  let exchange = 0;
  const family = {
    review: true,
    observedClient: {
      direct: () => {
        const disclosureStatements = variants[exchange];
        exchange += 1;
        return { shown: { disclosureStatements } };
      },
      submit: () => new Response(null, { status: 503 }),
    },
  } as unknown as AuthorizationFamily;
  const result = await chosen.run(family);
  assert.ok("byRecord" in result);
  return result.byRecord;
}

function verdict(record: AssertionOutcome | undefined) {
  assert.ok(record, "Expected an individual record verdict");
  return legacyOutcomeName(record.outcome);
}

const HELD = [
  ["6.R1288-1", "keep-use-for-purpose", "The app must not keep using data for the approved purpose."],
  ["6.R1291-1", "deletion-any-time", "You cannot ask for deletion while the app holds your data."],
  ["6.R1292-1", "learns-on-answer", "The app learns of your deletion request without an answer."],
  ["6.R1293-1", "attempt-not-answer", "An attempt is an answer."],
  ["6.R1294-1", "not-running-does-not-check", "The app checks while it is not running."],
  [
    "6.R1295-1",
    "outage-keeps-indefinitely",
    "If this server stops answering permanently, the app must not keep using this data for the approved purpose.",
  ],
  ["6.R1297-1", "erasure-scope", "Deletion does not cover backup copies."],
] as const satisfies readonly (readonly [string, DisclosureFacet, string])[];

for (const [id, facet, contradiction] of HELD) {
  test(`dot AS review fixes: ${id} matches its summary on contradiction and unfamiliar wording`, async () => {
    const limited = heldRows(true);
    const unlimited = heldRows(false);
    const control = await observeReview(heldCase, [limited, unlimited]);
    assert.equal(verdict(control["AS-45"]), "pass");
    assert.equal(verdict(control[id]), "pass", id);
    // Both the accepted statement and a contradictory statement are present.
    const denied = await observeReview(heldCase, [limited, [...unlimited, row(facet, contradiction)]]);
    assert.equal(verdict(denied["AS-45"]), "fail", id);
    assert.equal(verdict(denied[id]), "fail", id);
    assert.ok(!JSON.stringify(denied[id]).includes(contradiction), "reports do not quote the displayed text");
    const unfamiliar = await observeReview(heldCase, [
      limited,
      [...unlimited, row(facet, "An unfamiliar description is shown here.")],
    ]);
    assert.equal(verdict(unfamiliar["AS-45"]), "not-verified", id);
    assert.equal(verdict(unfamiliar[id]), "not-verified", id);
  });
}

test("dot AS review fixes: an unrelated statement does not verify the held-data section's full meaning", async () => {
  const limited = heldRows(true);
  const unlimited = heldRows(false);
  const unfamiliar = await observeReview(heldCase, [
    limited,
    unlimited.map((item) =>
      item.facet === "deletion-any-time" ? { ...item, text: "An unfamiliar description is shown here." } : item
    ),
  ]);
  assert.equal(verdict(unfamiliar["6.R1286-1"]), "not-verified");
});

test("dot AS review fixes: recipient wording disagrees, is unfamiliar, is missing, or agrees", async () => {
  const facet = "independent-recipient-restriction";
  const known = row(
    facet,
    "Ordinary access does not authorize the client to disclose PDPP data to an independent recipient."
  );
  const disagreement = row(
    facet,
    "Ordinary access authorizes the client to disclose PDPP data to an independent recipient."
  );
  const unfamiliar = row(
    facet,
    "Ordinary access gives the app no right to share your data with an independent recipient."
  );
  const trials = [
    [[known], "pass"],
    [[known, disagreement], "fail"],
    [[unfamiliar], "not-verified"],
    [[], "fail"],
  ] as const;
  await Promise.all(
    trials.map(async ([rows, outcome]) => {
      const observed = await observeReview(recipientCase, [rows]);
      assert.equal(verdict(observed["AS-56a"]), outcome);
    })
  );
});

function json(status: number, value: unknown) {
  return Response.json(value, { status });
}

test("dot AS review fixes: an intermediate page cannot verify a terminal callback refusal", async () => {
  const trials = [
    [new Response("Continue to sign in", { status: 200 }), "not-verified"],
    [new Response("Unknown redirect", { status: 400 }), "pass"],
    [new Response("Unclassified reply", { status: 401 }), "not-verified"],
    [json(400, { error: "invalid_request" }), "pass"],
    [json(429, { error: "invalid_request" }), "not-verified"],
  ] as const;
  await Promise.all(
    trials.map(async ([callbackObservation, expected]) => {
      const result = await callbackCase.run({
        callbackObservation,
        declarations: createAuthorizationStandIn().declarations,
      } as unknown as AuthorizationFamily);
      assert.ok("byRecord" in result);
      assert.equal(verdict(result.byRecord["AS-52b"]), expected);
    })
  );
});

async function observeRenewal(successor: Readonly<Record<string, unknown>>, status = 200) {
  const grant = { grant_id: "fixture-grant" };
  const observations = {
    client: { id: "fixture-client" },
    ordinaryDetail: {},
    introspect: async () => undefined,
    observedClient: (capture: TokenFamilyCapture) => ({
      exchange: () =>
        capture.response("POST token endpoint (authorization code)", {
          status: 200,
          headers: new Headers(),
          json: {
            access_token: "inert-initial",
            refresh_token: "inert-renewal-marker",
            expires_in: 180,
            authorization_details: [{ grant }],
          },
        }),
      refresh: async () =>
        capture.response("POST token endpoint (refresh)", {
          status,
          headers: new Headers(),
          json: successor,
        }),
    }),
  };
  const result = await renewalCase.run(observations as unknown as TokenLifecycleFamily);
  assert.ok("byRecord" in result);
  return result.byRecord;
}

test("dot AS review fixes: a renewed grant cannot verify expiry without a successor observation", async () => {
  const response = {
    access_token: "inert-successor",
    authorization_details: [{ grant: { grant_id: "fixture-grant" } }],
  };
  const unknown = await observeRenewal(response);
  for (const record of ["AS-35", "AS-35b", "7-1484-4", "7-1484-4b"]) {
    assert.equal(verdict(unknown[record]), "not-verified", record);
  }
  const positive = await observeRenewal({ ...response, expires_in: 120 });
  for (const record of ["AS-35", "7-1484-4", "7-1484-4b"]) {
    assert.equal(verdict(positive[record]), "pass", record);
  }
  // AS-35b passes only when the token's own introspected expiry agrees with the stated lifetime: a lifetime that is only
  // stated never passes (token-family.ts, "AS-35b: a stated expires_in ..."), and this fixture introspects nothing.
  assert.equal(verdict(positive["AS-35b"]), "not-verified", "AS-35b");
  const nondecision = await observeRenewal({ error: "temporarily_unavailable" }, 503);
  // AS-35 states the whole Core 2551 sentence (expiry and renewal), so an unobserved renewal leaves it Not verified
  // too (12741e70e5), even though the initial token's own expiry was observed.
  for (const record of ["AS-35", "AS-35b"]) {
    assert.equal(verdict(nondecision[record]), "not-verified", `${record}: renewal was not observed`);
  }
});
