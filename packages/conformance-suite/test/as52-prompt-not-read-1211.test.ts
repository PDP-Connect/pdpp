// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

// AS-52 noninteractive case for an AS that never reads `prompt`: decided on prompt=none probes at each entry point,
// compared with an ordinary request apart from the members the server itself varies between two identical requests.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { AuthorizationPrivacyFixture, AuthorizationPrivacyTranscript } from "../src/harness/adapter.ts";
import { promptProbesOf } from "../src/harness/families/prompt-probes.ts";
import { recordProductExchange, withExchangeLog } from "../src/harness/case-exchanges.ts";
import type { CaseContext } from "../src/harness/runner.ts";
import { buildAssessmentPlan, legacyAssertionResults } from "../src/report/plan.ts";
import { AUTHORIZATION_REVIEW_PRIVACY_CASES } from "../src/tests/authorization-review-privacy.ts";

const scenario = AUTHORIZATION_REVIEW_PRIVACY_CASES.find(({ caseId }) => caseId.includes("/noninteractive-captures-"));
assert.ok(scenario);

const login = (next: string, status = 302): AuthorizationPrivacyTranscript => ({
  status,
  headers: { location: `/login?next=${next}`, "content-type": "text/html" },
  body: null,
  transactionStates: [],
});
const interactionError: AuthorizationPrivacyTranscript = {
  status: 302,
  headers: { location: "https://client.example/cb?error=login_required" },
  body: null,
  transactionStates: [],
};
const issued: AuthorizationPrivacyTranscript = {
  status: 302,
  headers: { location: "https://client.example/cb?code=abc" },
  body: null,
  transactionStates: [],
};

const probe = (
  entryPoint: string,
  overrides: Partial<{ none: AuthorizationPrivacyTranscript; hint: AuthorizationPrivacyTranscript; control: readonly [AuthorizationPrivacyTranscript, AuthorizationPrivacyTranscript] }> = {}
) => ({
  entryPoint,
  control: overrides.control ?? ([login("a"), login("b")] as const),
  promptNone: overrides.none ?? login("c"),
  promptNoneWithHint: overrides.hint ?? login("d"),
});

type Probes = NonNullable<AuthorizationPrivacyFixture["promptProbes"]>;

/**
 * The fixture as a kit takes it inside the case: each probe answer is sent, recorded, and names its exchange. With
 * `unrecorded`, the answers come back named but nothing was recorded, so only the adapter's account remains.
 */
const take = (promptProbes: Probes | undefined, unrecorded = false, longBody?: { readonly recorded: string; readonly reported: string }) => async () => {
  if (!promptProbes) {
    return {};
  }
  let sent = 0;
  const send = (answer: AuthorizationPrivacyTranscript): AuthorizationPrivacyTranscript => {
    sent += 1;
    const url = `https://as.example/authorize?probe=${sent}`;
    if (!unrecorded) {
      recordProductExchange({ method: "GET", url, status: answer.status, headers: answer.headers, body: longBody?.recorded ?? "" });
    }
    return { ...answer, ...(longBody ? { body: longBody.reported } : {}), recorded: { method: "GET", url } };
  };
  return {
    promptProbes: promptProbes.map((probe) => {
      const control = [send(probe.control[0]), send(probe.control[1])] as const;
      return { ...probe, control, promptNone: send(probe.promptNone), promptNoneWithHint: send(probe.promptNoneWithHint) };
    }),
  };
};

const run = (promptProbes?: Probes, unrecorded = false, longBody?: { readonly recorded: string; readonly reported: string }) =>
  scenario.run({
    adapter: { authorizationPrivacyFixture: take(promptProbes, unrecorded, longBody) },
  } as unknown as CaseContext);

test("prompt=none answered like an ordinary request, no credential: not applicable under Core 1234 with one row per entry point", async () => {
  const verdict = await run([probe("broker /pdpp/authorize"), probe("broker /api/pdpp/par")]);
  assert.equal(verdict.outcome, "not-applicable");
  const { applicability } = verdict as unknown as { applicability?: { condition: { coreLine: number }; evidence: readonly unknown[] } };
  assert.equal(applicability?.condition.coreLine, 1234);
  assert.equal(applicability?.evidence.length, 2);
  // Each probe answer the absence rests on is cited as the exchange the recorder kept, four per entry point.
  const cited = (verdict as { evidence?: readonly { request: { url: string }; wire?: unknown }[] }).evidence ?? [];
  assert.equal(cited.length, 8);
  assert.ok(cited.every((row) => row.wire !== undefined));
});

test("a redirect that repeats the probe's own query is no decision; one that names another account is", async () => {
  const echo = (hint: string) => login(`d&prompt=none&login_hint=${hint}`);
  const own = await run([probe("broker /pdpp/authorize", { none: login("c&prompt=none"), hint: echo("owner%40conformance.invalid") })]);
  assert.equal(own.outcome, "not-applicable");
  const other = await run([probe("broker /pdpp/authorize", { hint: echo("someone%40example.com") })]);
  assert.equal(other.outcome, "inconclusive");
  const longer = await run([probe("broker /pdpp/authorize", { hint: echo("owner%40conformance.invalid.known") })]);
  assert.equal(longer.outcome, "inconclusive");
  const recased = await run([probe("broker /pdpp/authorize", { hint: echo("Owner%40conformance.invalid") })]);
  assert.equal(recased.outcome, "inconclusive");
  const nested = await run([probe("broker /pdpp/authorize", { hint: login("d%26prompt%3Dnone%26login_hint%3Downer%2540conformance.invalid") })]);
  assert.equal(nested.outcome, "not-applicable");
});

test("a hint in the answer to the probe that sent none is not that probe's own echo", async () => {
  const verdict = await run([probe("broker /pdpp/authorize", { none: login("c&prompt=none&login_hint=owner%40conformance.invalid") })]);
  assert.equal(verdict.outcome, "inconclusive");
});

test("prompt=none probes the recorder did not keep leave the absence unobserved: not run, never not applicable", async () => {
  const { value: verdict } = await withExchangeLog(() => run([probe("broker /pdpp/authorize")], true));
  assert.equal(verdict.outcome, "not-run");
  assert.match(JSON.stringify(verdict), /recorded-prompt-probes/u);
});

test("a credential for prompt=none without an owner session fails", async () => {
  const verdict = await run([probe("broker /pdpp/authorize", { hint: issued })]);
  assert.equal(verdict.outcome, "fail");
});

test("an entry point that answers with a missing-interaction error handles noninteractive requests: inconclusive without the owner control", async () => {
  const verdict = await run([probe("broker /pdpp/authorize", { none: interactionError })]);
  assert.equal(verdict.outcome, "inconclusive");
});

test("prompt=none answered differently in a member the ordinary pair holds steady is inconclusive, never not applicable", async () => {
  const other = { ...login("c"), status: 200 };
  const verdict = await run([probe("broker /pdpp/authorize", { none: other })]);
  assert.equal(verdict.outcome, "inconclusive");
});

test("a server error or no response to a probe is inconclusive", async () => {
  const verdict = await run([probe("broker /pdpp/authorize", { none: { ...login("c"), status: 503 } })]);
  assert.equal(verdict.outcome, "inconclusive");
});

test("repeated or blank entry point names are not run", async () => {
  const verdict = await run([probe("same"), probe("same")]);
  assert.equal(verdict.outcome, "not-run");
});

test("no probes and no captures stays not run", async () => {
  const verdict = await run();
  assert.equal(verdict.outcome, "not-run");
});

// Core 1232 names every entry point, so 6.12-22 is unconditional: the measured absence of noninteractive requests stands
// beside it and decides nothing there. Before, the not-applicable verdict was a suite error for that record.
test("the not-applicable verdict is no suite error for the unconditional record 6.12-22 and still applies under Core 1234", async () => {
  const verdict = await run([probe("broker /pdpp/authorize")]);
  const plan = buildAssessmentPlan({ roles: ["authorization-server"] });
  const caseId = scenario.caseId;
  const results = legacyAssertionResults(plan, [
    { caseId, outcome: "not-applicable", assertion: "x", detail: "d", evidence: [], applicability: (verdict as never as { applicability: object }).applicability },
  ] as never);
  const wide = results.find((result) => result.caseId === `${caseId}@6.12-22`);
  assert.ok(wide);
  assert.equal(wide.outcome, "not-applicable");
  assert.ok("absentPath" in wide && wide.absentPath);
  const own = results.filter((result) => result.caseId.startsWith(`${caseId}@`));
  assert.ok(own.length > 1);
  assert.ok(own.every((result) => result.outcome !== "error"), JSON.stringify(own.filter((r) => r.outcome === "error")));
});

// A page answer longer than the recorder keeps (8192 characters) is cut in the record. The verdict reads each answer's
// status and headers, so it accepts the cut record only when the body the adapter reports is the one the recorder digested.
const PAGE = `<html>${"x".repeat(20_000)}</html>`;

test("an answer cut at the recorder's limit still counts when the reported body is the digested one", async () => {
  const verdict = await run([probe("broker GET /pdpp/authorize")], false, { recorded: PAGE, reported: PAGE });
  assert.equal(verdict.outcome, "not-applicable");
});

test("an answer cut at the recorder's limit does not count when the reported body is not the digested one", async () => {
  const { value: verdict } = await withExchangeLog(() =>
    run([probe("broker GET /pdpp/authorize")], false, { recorded: PAGE, reported: `${PAGE} ` })
  );
  assert.equal(verdict.outcome, "not-run");
  assert.match(JSON.stringify(verdict), /recorded-prompt-probes/u);
});

/** A server that takes pushed requests; `reads` makes it answer `prompt=none` with the interaction error at both entry points. */
function pushedServer(options: { readonly reads?: boolean; readonly refuses?: boolean } = {}) {
  const issuer = "https://as.example";
  let count = 0;
  const send = async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = new URL(String(input));
    const method = init.method ?? "GET";
    const answer = (status: number, body: unknown, headers: Record<string, string> = {}) => {
      const reply = body === null ? new Response(null, { status, headers }) : Response.json(body, { status, headers });
      recordProductExchange({ method, url: url.href, status, headers: Object.fromEntries(reply.headers), body: body === null ? "" : JSON.stringify(body) });
      return reply;
    };
    count += 1;
    if (url.pathname.startsWith("/.well-known/oauth-protected-resource")) return answer(200, { authorization_servers: [issuer] });
    if (url.pathname.startsWith("/.well-known/")) return answer(200, { issuer, authorization_endpoint: `${issuer}/authorize`, pushed_authorization_request_endpoint: `${issuer}/par` });
    if (url.pathname === "/par") {
      const form = new URLSearchParams(String(init.body));
      assert.equal(form.get("response_type"), "code");
      if (options.refuses) return answer(400, { error: "invalid_request" });
      return options.reads && form.get("prompt") === "none" ? answer(400, { error: "login_required" }) : answer(201, { request_uri: `urn:request:${count}`, expires_in: 60 });
    }
    return answer(302, null, { location: `/login?next=${encodeURIComponent(url.search)}` });
  };
  return send as typeof fetch;
}

const probed = async (server: typeof fetch) => {
  const own = globalThis.fetch;
  globalThis.fetch = server;
  try {
    return await scenario.run({
      adapter: {
        authorizationPrivacyFixture: async () => {
          const promptProbes = await promptProbesOf({
            bases: { as: "https://as.example" },
            client: { id: "https://client.example/id", redirectUri: "https://client.example/cb" },
            details: [{ type: "example" }],
            entryOf: (requestUri) => `https://as.example/authorize?request_uri=${encodeURIComponent(requestUri)}`,
            send: server,
            wait: async () => undefined,
          });
          return { ...(promptProbes && { promptProbes }) };
        },
      },
    } as unknown as CaseContext);
  } finally {
    globalThis.fetch = own;
  }
};

test("the suite's own probes show that neither entry point of a pushed-request server reads prompt", async () => {
  const verdict = await probed(pushedServer());
  assert.equal(verdict.outcome, "not-applicable", JSON.stringify(verdict).slice(0, 400));
  assert.match(JSON.stringify(verdict), /pushed authorization request endpoint/u);
  assert.match(JSON.stringify(verdict), /authorization page/u);
});

test("a server that answers prompt=none with an interaction error handles such requests, so its rules stay open", async () => {
  assert.equal((await probed(pushedServer({ reads: true }))).outcome, "inconclusive");
});

test("a server that refuses the ordinary pushed request shows nothing about prompt", async () => {
  assert.equal((await probed(pushedServer({ refuses: true }))).outcome, "not-run");
});
