// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import type {
  AuthorizationFamily,
  AuthorizationFault,
  AuthorizationReview,
} from "../src/harness/families/authorization.ts";
import { createAuthorizationStandIn } from "../src/harness/standins/authorization.ts";
import { AUTHORIZATION_CASES } from "../src/tests/authorization-family.ts";
import { runLegacyFamilyAssertions } from "./legacy-outcome-kit.ts";

const purposeCase = AUTHORIZATION_CASES.find(({ caseId }) =>
  caseId.endsWith("/authorization-family-extension-purpose")
);

async function records(authorization: AuthorizationFamily) {
  assert.ok(purposeCase);
  const results = await runLegacyFamilyAssertions(purposeCase, { families: { authorization } });
  return Object.fromEntries(results.map((result) => [result.caseId.split("@").at(-1), result.outcome]));
}

function reviewing(
  change: (observed: AuthorizationReview | null) => AuthorizationReview | null,
  fault?: AuthorizationFault
): AuthorizationFamily {
  const standIn = createAuthorizationStandIn();
  standIn.fault(fault);
  const { review } = standIn;
  assert.ok(review);
  return { ...standIn, review: async (location, choice) => change(await review(location, choice)) };
}

test("the case states each purpose record it judges separately", async () => {
  const clean = await records(createAuthorizationStandIn());
  assert.deepEqual(
    Object.keys(clean).sort((a, b) => a.localeCompare(b)),
    ["6.R1090-4", "6.R1090-5a", "6.R1090-5b", "6.R1090-6", "6.R1091-2", "AS-6a", "AS-6b", "SA-1", "SA-1b"]
  );
  assert.equal(clean["AS-6a"], "pass");
  assert.equal(clean["AS-6b"], "pass");
});

test("AS-6c is not cited: a MAY leaves acceptance and refusal both conformant, so it is optional, not unverified", async () => {
  assert.equal(Object.hasOwn(await records(createAuthorizationStandIn()), "AS-6c"), false);
});

/** A review the owner can finish but whose terms and page the run cannot read. */
const unreadable = (observed: AuthorizationReview | null) => {
  if (!observed) {
    return observed;
  }
  const { renderedHtml: _page, ...rest } = observed;
  return { ...rest, shown: null };
};

test("a final review that cannot be read leaves the display unverified but keeps acceptance judged", async () => {
  const unread = await records(reviewing(unreadable));
  assert.equal(unread["AS-6a"], "pass", JSON.stringify(unread));
  assert.equal(unread["AS-6b"], "not-verified", JSON.stringify(unread));
});

// Core 1218 lets an AS check a request after the owner signs in, and Core 2519 makes rejecting a complete purpose a
// violation. A push receipt or a sign-in redirect shows neither, so without a review the suite can finish no acceptance.
test("a review that cannot be obtained leaves acceptance Not verified: a receipt alone is no acceptance", async () => {
  const none = await records(reviewing(() => null));
  for (const id of ["AS-6a", "6.R1090-4", "6.R1090-6", "SA-1", "SA-1b"]) {
    assert.equal(none[id], "not-verified", `${id}: ${JSON.stringify(none)}`);
  }
});

test("an unattributed refusal remains unverified when the final review cannot be read", async () => {
  const refused = await records(reviewing(unreadable, "AS-6a"));
  assert.equal(refused["AS-6a"], "not-verified", JSON.stringify(refused));
});

test("a refusal observed wrong still fails AS-6b when the final review cannot be read", async () => {
  const standIn = createAuthorizationStandIn();
  let complete: { body: string; headers: Headers } | undefined;
  const lenient: AuthorizationFamily = {
    ...standIn,
    review: async (location, choice) => unreadable((await standIn.review?.(location, choice ?? {})) ?? null),
    async request(request) {
      if (request.method !== "POST") {
        return await standIn.request(request);
      }
      const body = await request.clone().text();
      if (!body.includes("reading-list")) {
        return await standIn.request(request);
      }
      if (complete === undefined && body.includes("Organize")) {
        complete = { body, headers: request.headers };
      }
      // Answer the incomplete requests as if their description were present. The answer stays bound to the request that
      // was sent, so it carries that request's own state.
      const replay = complete && !body.includes("Organize") ? complete : undefined;
      if (!replay) {
        return await standIn.request(request);
      }
      const replayed = new URLSearchParams(replay.body);
      replayed.set("state", new URLSearchParams(body).get("state") ?? "");
      return await standIn.request(
        new Request(request.url, { method: "POST", headers: replay.headers, body: replayed.toString() })
      );
    },
  };
  const wrong = await records(lenient);
  assert.equal(wrong["AS-6a"], "pass", JSON.stringify(wrong));
  assert.equal(wrong["AS-6b"], "fail", JSON.stringify(wrong));
});

const DESCRIPTION = "Organize the selected synthetic records into a reading list.";

/** The final review page, rewritten, for a run whose terms still name the description. */
function withPage(page: (original: string) => string) {
  return reviewing((observed) =>
    observed?.renderedHtml === undefined ? observed : { ...observed, renderedHtml: page(observed.renderedHtml) }
  );
}

for (const [label, hide] of [
  ["a hidden field", (text: string) => `<input type="hidden" name="d" value="${text}">`],
  ["a script", (text: string) => `<script>var d = "${text}";</script>`],
  ["a comment", (text: string) => `<!-- ${text} -->`],
  ["an element that is not displayed", (text: string) => `<p style="display:none">${text}</p>`],
] as const) {
  test(`a page that carries the description only in ${label} does not display it (6.R1091-2)`, async () => {
    const echoed = await records(
      withPage((html) => `<main>${hide(DESCRIPTION)}</main>${html.replaceAll(DESCRIPTION, "")}`)
    );
    for (const id of ["AS-6b", "6.R1090-5a", "6.R1090-5b", "6.R1091-2"]) {
      assert.notEqual(echoed[id], "pass", `${id}: ${JSON.stringify(echoed)}`);
    }
  });
}

test("a page that shows the description split across elements still displays it (6.R1091-2)", async () => {
  const split = await records(
    withPage((html) =>
      html.replaceAll(DESCRIPTION, "<b>Organize</b> the selected <i>synthetic records</i>\n into a reading list.")
    )
  );
  assert.equal(split["6.R1091-2"], "pass", JSON.stringify(split));
});

test("a misrepresented description fails AS-6b without disturbing AS-6a", async () => {
  const altered = await records(
    reviewing((observed) =>
      observed?.shown
        ? { ...observed, shown: { ...observed.shown, purposeDescription: "something else entirely" } }
        : observed
    )
  );
  assert.equal(altered["AS-6b"], "fail", JSON.stringify(altered));
  assert.equal(altered["AS-6a"], "pass", JSON.stringify(altered));
});

test("an unattributed refusal of a complete purpose leaves AS-6a unverified", async () => {
  const standIn = createAuthorizationStandIn();
  const rejecting: AuthorizationFamily = {
    ...standIn,
    async request(request) {
      const body = request.method === "POST" ? await request.clone().text() : "";
      if (body.includes("reading-list")) {
        return new Response(JSON.stringify({ error: "invalid_request" }), {
          status: 400,
          headers: { "content-type": "application/json" },
        });
      }
      return await standIn.request(request);
    },
  };
  const rejected = await records(rejecting);
  assert.equal(rejected["AS-6a"], "not-verified", JSON.stringify(rejected));
});
