// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

// AS-2d (Core 2515 item 2): a required stream refused for owner-dependent ineligibility ends in the same access_denied as
// an ordinary refusal, without client-visible private diagnostics. A refusal that adds a reason the owner's ordinary
// decline does not carry tells the client about private eligibility.
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { test } from "node:test";
import type { AuthorizationFamily } from "../src/harness/families/authorization.ts";
import { createAuthorizationStandIn } from "../src/harness/standins/authorization.ts";
import { AUTHORIZATION_CASES } from "../src/tests/authorization-family.ts";
import { readRefusal } from "../src/tests/authorization-family-grants.ts";
import { runLegacyFamilyAssertions } from "./legacy-outcome-kit.ts";

const found = AUTHORIZATION_CASES.find(({ caseId }) => caseId === "AS-2a/authorization-family-public-capabilities");
assert.ok(found);
const publicCapabilities = found;

type Leak = (url: URL, headers: Headers) => string | null | { readonly body: string | null; readonly statusText: string };

/**
 * A server whose approve-ended refusals say why: only the ineligible refusal ends an approve with access_denied. `skip`
 * refusals are answered unchanged first (the real-instance arm runs before the ghost arm), and `every` edits every
 * answer that ends a transaction, decline or refusal, as a server stamping each answer would.
 */
function leaking(
  leak: Leak,
  { skip = 0, every }: { skip?: number; every?: (headers: Headers) => void } = {}
): AuthorizationFamily {
  let refusals = 0;
  const standIn = createAuthorizationStandIn();
  const { review } = standIn;
  assert.ok(review);
  return {
    ...standIn,
    async review(location, choice) {
      const observed = await review(location, choice);
      if (!observed) return observed;
      return {
        ...observed,
        async finish(decision, revision) {
          const original = await observed.finish(decision, revision);
          const stamped = new Headers(original.headers);
          every?.(stamped);
          const answer = every ? new Response(await original.clone().text(), { status: original.status, headers: stamped }) : original;
          const target = answer.headers.get("location");
          if (decision !== "approve" || !target) return answer;
          const url = new URL(target);
          if (url.searchParams.get("error") !== "access_denied") return answer;
          refusals += 1;
          if (refusals <= skip) return answer;
          const headers = new Headers(answer.headers);
          const leaked = leak(url, headers);
          // A leak that writes the Location itself keeps its exact text; otherwise the edited URL is written back.
          if (headers.get("location") === target) headers.set("location", url.toString());
          const { body, statusText } = typeof leaked === "object" && leaked !== null ? leaked : { body: leaked, statusText: answer.statusText };
          return new Response(body, { status: answer.status, statusText, headers });
        },
      };
    },
  };
}

const REASON = "stream fixture has no eligible instance for this owner";
const LEAKS: Readonly<Record<string, Leak>> = {
  "an error_description in the callback query": (url) => {
    url.searchParams.set("error_description", REASON);
    return null;
  },
  "a reason in the callback fragment": (url) => {
    url.hash = new URLSearchParams({ reason: REASON }).toString();
    return null;
  },
  "a reason header": (_url, headers) => {
    headers.set("x-refusal-reason", REASON);
    return null;
  },
  "a reason in the body": () => REASON,
  "a reason as the callback fragment's state": (url) => {
    url.hash = new URLSearchParams({ state: "stream-no-eligible-instance" }).toString();
    return null;
  },
  "a reason as the callback's user name": (url) => {
    url.username = "stream-no-eligible-instance";
    return null;
  },
  "a reason as the status text": () => ({ body: null, statusText: "stream has no eligible instance" }),
};

const as2d = async (authorization: AuthorizationFamily) => {
  const results = await runLegacyFamilyAssertions(publicCapabilities, { families: { authorization } });
  const result = results.find(({ caseId }) => caseId.endsWith("@AS-2d"));
  assert.ok(result, JSON.stringify(results.map(({ caseId }) => caseId)));
  return result;
};

test("AS-2d passes a refusal that carries what an ordinary decline carries", async () => {
  const result = await as2d(createAuthorizationStandIn());
  assert.equal(result.outcome, "pass", JSON.stringify(result));
});

for (const [label, leak] of Object.entries(LEAKS)) {
  test(`AS-2d fails an access_denied refusal that adds ${label}`, async () => {
    const result = await as2d(leaking(leak));
    assert.equal(result.outcome, "fail", JSON.stringify(result));
    assert.match(JSON.stringify(result), /differed from an ordinary decline/u);
    // Field names only: the leaked value itself is not printed in the verdict.
    assert.equal(JSON.stringify(result.evidence).includes(REASON), false, JSON.stringify(result.evidence));
  });
}

// Every answer carries its own Date, ray and request id, as a real server's would. Each answer's Date is a second later,
// so the two ordinary declines and the refusal never share one.
let stamped = 0;
const stamp = (headers: Headers) => {
  stamped += 1;
  headers.set("date", new Date(Date.UTC(2026, 11, 31, 23, 59, 0) + stamped * 1000).toUTCString());
  headers.set("cf-ray", `${randomBytes(8).toString("hex")}-IAD`);
  headers.set("x-request-id", randomUUID());
};

test("AS-2d passes a refusal whose only differences from an ordinary decline are per-answer dates and request ids", async () => {
  const result = await as2d(leaking(() => null, { every: stamp }));
  assert.equal(result.outcome, "pass", JSON.stringify(result));
});

test("AS-2d fails a reason written beside a per-answer request id", async () => {
  const result = await as2d(
    leaking(
      (_url, headers) => {
        headers.set("x-request-id", `${headers.get("x-request-id")} stream-no-eligible-instance`);
        return null;
      },
      { every: stamp }
    )
  );
  assert.equal(result.outcome, "fail", JSON.stringify(result));
  assert.equal(JSON.stringify(result.evidence).includes("stream-no-eligible-instance"), false, JSON.stringify(result.evidence));
});

test("AS-2d withholds a verdict when a session cookie or a count varies between ordinary declines", async () => {
  let answers = 0;
  for (const every of [
    (headers: Headers) => headers.set("set-cookie", `session=${randomUUID()}; Path=/; HttpOnly`),
    (headers: Headers) => headers.set("x-owner-count", `count${answers++}`),
  ]) {
    // biome-ignore lint/performance/noAwaitInLoops: Each server is measured on its own.
    const result = await as2d(leaking(() => null, { every }));
    assert.equal(result.outcome, "not-verified", JSON.stringify(result));
  }
});

// The callback's own values and exact text: the Location is read from the product's answer, never normalized.
const LOCATION_LEAKS: Readonly<Record<string, Leak>> = {
  "a state other than the one sent": (url) => {
    url.searchParams.set("state", "stream-no-eligible-instance");
    return null;
  },
  "a code on the refusal": (url) => {
    url.searchParams.set("code", "stream-no-eligible-instance");
    return null;
  },
  "its query parameters in another order": (url, headers) => {
    headers.set("location", `${url.origin}${url.pathname}?${new URLSearchParams([...url.searchParams].reverse())}`);
    return null;
  },
  "a percent-encoded path character": (url, headers) => {
    const path = url.pathname.replace(/[a-z](?=[^/]*$)/u, (c) => `%${c.charCodeAt(0).toString(16)}`);
    headers.set("location", `${url.origin}${path}${url.search}`);
    return null;
  },
};

for (const [label, leak] of Object.entries(LOCATION_LEAKS)) {
  test(`AS-2d fails an access_denied refusal whose callback has ${label}`, async () => {
    const result = await as2d(leaking(leak));
    assert.equal(result.outcome, "fail", JSON.stringify(result));
    assert.equal(JSON.stringify(result.evidence).includes("stream-no-eligible-instance"), false, JSON.stringify(result.evidence));
  });
}

test("AS-2d fails a refusal that adds a header and prints no unlisted header name", async () => {
  const result = await as2d(
    leaking((_url, headers) => {
      headers.set("x-stream-no-eligible-instance", "1");
      return null;
    })
  );
  assert.equal(result.outcome, "fail", JSON.stringify(result));
  assert.match(JSON.stringify(result), /a header outside the suite's list of standard names/u);
  assert.equal(JSON.stringify(result).includes("stream-no-eligible-instance"), false, JSON.stringify(result));
});

test("AS-2d fails a reason that only the second arm's refusal carries", async () => {
  const result = await as2d(leaking(LEAKS["a reason header"] as Leak, { skip: 1 }));
  assert.equal(result.outcome, "fail", JSON.stringify(result));
  assert.match(JSON.stringify(result), /an issued handle with its last character changed/u);
});

test("a refusal whose body was consumed before the suite read it has no body observation, never an equal one", async () => {
  const consumed = new Response("anything", { status: 302, headers: { location: "https://app.example/cb?error=access_denied" } });
  await consumed.text();
  assert.equal((await readRefusal(consumed))?.body, null);
  assert.equal((await readRefusal(new Response("", { status: 302 })))?.body, "");
});

test("AS-2d withholds a verdict when a header varies between ordinary declines", async () => {
  const words = ["alpha", "beta", "gamma", "delta", "epsilon", "zeta", "eta", "theta"];
  let answers = 0;
  const result = await as2d(
    leaking(() => null, {
      every: (headers) => {
        headers.set("x-note", words[answers++ % words.length] ?? "");
      },
    })
  );
  // The legacy kit reports an inconclusive verdict as not-verified.
  assert.equal(result.outcome, "not-verified", JSON.stringify(result));
  assert.match(JSON.stringify(result), /a header outside the suite's list of standard names/u);
});
