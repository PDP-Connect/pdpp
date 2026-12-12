// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import type { AuthorizationFamily } from "../src/harness/families/authorization.ts";
import { createAuthorizationStandIn } from "../src/harness/standins/authorization.ts";
import { AUTHORIZATION_CASES } from "../src/tests/authorization-family.ts";
import { exchangeEvidence, oauth, withExchangeEvidence } from "../src/tests/authorization-family-support.ts";
import { legacyOutcomeName, runLegacyFamilyAssertions } from "./legacy-outcome-kit.ts";

test("authorization evidence binds accepted and refused purpose exchanges to different records", async () => {
  const authorization = createAuthorizationStandIn();
  const testCase = AUTHORIZATION_CASES.find(({ caseId }) => caseId.endsWith("-extension-purpose"));
  assert.ok(testCase);
  const [acceptance, refusal] = await runLegacyFamilyAssertions(testCase, { families: { authorization } });
  assert.equal(acceptance?.outcome, "pass");
  assert.equal(refusal?.outcome, "pass");
  const accepted = acceptance.evidence.filter(({ source }) => source.endsWith("(POST)"));
  const refused = refusal.evidence.filter(({ source }) => source.endsWith("(POST)"));
  assert.equal(accepted.length, 1);
  assert.equal(refused.length, 1);
  assert.ok(accepted[0]?.observation.startsWith("HTTP 201;"));
  assert.ok(refused.every(({ observation }) => observation.startsWith("HTTP 400;")));
  assert.ok(accepted[0]?.observation.includes("request_uri present"));
  assert.ok(refused.every(({ observation }) => observation.includes("request_uri absent")));
});

test("authorization evidence reports the actual no-PAR response without exposing the redirect", async () => {
  const authorization = createAuthorizationStandIn(undefined, { pushedRequests: false });
  const testCase = AUTHORIZATION_CASES.find(({ caseId }) => caseId.endsWith("-rar-envelope"));
  assert.ok(testCase);
  const [result, unknownType] = await runLegacyFamilyAssertions(testCase, { families: { authorization } });
  assert.equal(result?.outcome, "pass");
  assert.equal(unknownType?.outcome, "pass");
  const sourceIsDirect = ({ source }: { source: string }) => source === "OAuth authorization endpoint (GET)";
  assert.equal(result.evidence.filter(sourceIsDirect).length, 1);
  const exchanges = unknownType.evidence.filter(sourceIsDirect);
  assert.equal(exchanges.length, 2);
  assert.ok(exchanges.every(({ observation }) => observation.startsWith("HTTP 302;")));
  assert.ok(exchanges.some(({ observation }) => observation.includes("registered callback")));
  assert.ok(exchanges.every(({ observation }) => !observation.includes("https://")));
});

test("a played client entry leaves AS-1 Not verified and labels its exchanges as the step really sent", async () => {
  const standIn = createAuthorizationStandIn(undefined, { pushedRequests: false });
  const played = new WeakSet<Response>();
  const authorization: AuthorizationFamily = {
    ...standIn,
    request: async (request: Request) => {
      const response = await standIn.request(request);
      if (request.method === "GET" && request.url !== standIn.metadataUrl) {
        played.add(response);
      }
      return response;
    },
    playedEntry: {
      exchangeOf: (response) => (played.has(response) ? "Owner-session route, played for the client entry" : undefined),
      missing: "A client-reachable authorization entry in the assessed deployment",
    },
  };
  const testCase = AUTHORIZATION_CASES.find(({ caseId }) => caseId.endsWith("-rar-envelope"));
  assert.ok(testCase);
  const results = await runLegacyFamilyAssertions(testCase, { families: { authorization } });
  const entry = results.find(({ caseId }) => caseId.endsWith("@AS-1"));
  assert.equal(entry?.outcome, "not-verified", JSON.stringify(entry));
  assert.equal(entry.missingInput, "A client-reachable authorization entry in the assessed deployment");
  // The server's own validation of the unknown detail type keeps its verdict, under the honest label.
  const validation = results.find(({ caseId }) => caseId.endsWith("@8.4-3"));
  assert.equal(validation?.outcome, "pass", JSON.stringify(validation));
  const sources = validation.evidence.map(({ source }) => source);
  assert.ok(sources.includes("Owner-session route, played for the client entry"), JSON.stringify(sources));
  assert.ok(!sources.includes("OAuth authorization endpoint (GET)"), JSON.stringify(sources));
});

test("a played client entry fails AS-1 from the advertised endpoint's own answer to the client's request", async () => {
  // Core 2514 read with Core 43 and RFC 6749 §3.1: a client sends its request to the authorization_endpoint the AS
  // advertises. The adapter hands over that endpoint's own 404, so AS-1 is judged from it, never from the played step.
  const standIn = createAuthorizationStandIn(undefined, { pushedRequests: false });
  const played = new WeakSet<Response>();
  const answers = new WeakMap<Response, Response>();
  const posts: string[] = [];
  const authorization: AuthorizationFamily = {
    ...standIn,
    request: async (request: Request) => {
      if (request.method === "POST" && new URL(request.url).pathname === "/authorize") {
        posts.push(await request.clone().text());
        return Response.json({ error: "unauthorized" }, { status: 401 });
      }
      const response = await standIn.request(request);
      if (request.method === "GET" && request.url !== standIn.metadataUrl) {
        played.add(response);
        const answer = Response.json({ error: { code: 404 } }, { status: 404 });
        Object.defineProperty(answer, "url", { value: request.url });
        answers.set(response, answer);
      }
      return response;
    },
    playedEntry: {
      exchangeOf: (response) => (played.has(response) ? "Owner-session route, played for the client entry" : undefined),
      missing: "A client-reachable authorization entry in the assessed deployment",
      clientAnswer: (response) => answers.get(response),
    },
  };
  const testCase = AUTHORIZATION_CASES.find(({ caseId }) => caseId.endsWith("-rar-envelope"));
  assert.ok(testCase);
  const results = await runLegacyFamilyAssertions(testCase, { families: { authorization } });
  const entry = results.find(({ caseId }) => caseId.endsWith("@AS-1"));
  assert.equal(entry?.outcome, "fail", JSON.stringify(entry));
  const observations = entry.evidence.map(({ source, observation }) => `${source}: ${observation}`);
  assert.ok(
    observations.some((line) => line.includes("(GET)") && line.includes("HTTP 404")),
    JSON.stringify(observations)
  );
  assert.ok(
    observations.some((line) => line.includes("(POST)") && line.includes("HTTP 401")),
    JSON.stringify(observations)
  );
  // The POST carries the same valid request the client sent by GET.
  assert.equal(posts.length, 1);
  assert.ok(new URLSearchParams(posts[0]).has("authorization_details"));
  // The server's own validation of the unknown detail type keeps its verdict.
  assert.equal(results.find(({ caseId }) => caseId.endsWith("@8.4-3"))?.outcome, "pass");
});

/** A stand-in whose client entry is played, with `answer` as the advertised endpoint's own raw answer to the client's GET. */
function playedWithAnswer(answer: (request: URL) => Response): AuthorizationFamily {
  const standIn = createAuthorizationStandIn(undefined, { pushedRequests: false });
  const played = new WeakSet<Response>();
  const answers = new WeakMap<Response, Response>();
  return {
    ...standIn,
    request: async (request: Request) => {
      if (request.method === "POST" && new URL(request.url).pathname === "/authorize") {
        return Response.json({ error: "unauthorized" }, { status: 401 });
      }
      const response = await standIn.request(request);
      if (request.method === "GET" && request.url !== standIn.metadataUrl) {
        played.add(response);
        answers.set(response, answer(new URL(request.url)));
      }
      return response;
    },
    playedEntry: {
      exchangeOf: (response) => (played.has(response) ? "Owner-session route, played for the client entry" : undefined),
      missing: "A client-reachable authorization entry in the assessed deployment",
      clientAnswer: (response) => answers.get(response),
    },
  };
}

const html = (body: string) =>
  new Response(body, { status: 200, headers: { "content-type": "text/html; charset=utf-8" } });

async function entryOutcome(authorization: AuthorizationFamily) {
  const testCase = AUTHORIZATION_CASES.find(({ caseId }) => caseId.endsWith("-rar-envelope"));
  assert.ok(testCase);
  const results = await runLegacyFamilyAssertions(testCase, { families: { authorization } });
  return results.find(({ caseId }) => caseId.endsWith("@AS-1"));
}

test("a dead-end page at the advertised endpoint fails AS-1: the page shows none of the request's identifiers", async () => {
  const standIn = createAuthorizationStandIn(undefined, { pushedRequests: false });
  const authorization: AuthorizationFamily = {
    ...standIn,
    request: async (request: Request) =>
      request.method === "GET" && new URL(request.url).pathname === "/authorize"
        ? html("<html><body><h1>This link is missing its request</h1></body></html>")
        : standIn.request(request),
  };
  const entry = await entryOutcome(authorization);
  assert.equal(entry?.outcome, "fail", JSON.stringify(entry));
  assert.ok(entry.detail.includes("dead end"), entry.detail);
});

test("the owner's page for this request at the advertised endpoint passes AS-1", async () => {
  // The stand-in's own direct entry: its answer leads to the owner's review of this request, which issues a code.
  const entry = await entryOutcome(createAuthorizationStandIn(undefined, { pushedRequests: false }));
  assert.equal(entry?.outcome, "pass", JSON.stringify(entry));
});

test("a played step never passes AS-1, even when the adapter hands over a page as the endpoint's answer", async () => {
  const entry = await entryOutcome(
    playedWithAnswer((request) =>
      html(`<form><input type="hidden" name="state" value="${request.searchParams.get("state")}">Approve</form>`)
    )
  );
  assert.equal(entry?.outcome, "not-verified", JSON.stringify(entry));
});

test("an adapter that hands back the played response as the endpoint's answer decides nothing for AS-1", async () => {
  const base = playedWithAnswer(() => Response.json({}, { status: 404 }));
  const played = base.playedEntry;
  assert.ok(played);
  const entry = await entryOutcome({ ...base, playedEntry: { ...played, clientAnswer: (response) => response } });
  assert.equal(entry?.outcome, "not-verified", JSON.stringify(entry));
});

test("a 404 that does not say it came from the client's request URL decides nothing for AS-1", async () => {
  // No url, or a url for another path or another request: the adapter's word alone never fails the product.
  const withUrl = (url: string) => () => {
    const answer = Response.json({}, { status: 404 });
    Object.defineProperty(answer, "url", { value: url });
    return answer;
  };
  for (const answer of [() => Response.json({}, { status: 404 }), withUrl("not a url")]) {
    const entry = await entryOutcome(playedWithAnswer(answer));
    assert.equal(entry?.outcome, "not-verified", JSON.stringify(entry));
  }
  const elsewhere = await entryOutcome(
    playedWithAnswer((request) => withUrl(`${request.origin}/elsewhere${request.search}`)())
  );
  assert.equal(elsewhere?.outcome, "not-verified", JSON.stringify(elsewhere));
  const otherRequest = await entryOutcome(
    playedWithAnswer((request) => withUrl(`${request.origin}${request.pathname}`)())
  );
  assert.equal(otherRequest?.outcome, "not-verified", JSON.stringify(otherRequest));
  const same = await entryOutcome(playedWithAnswer((request) => withUrl(request.href)()));
  assert.equal(same?.outcome, "fail", JSON.stringify(same));
});

test("an answer url with an extra or repeated parameter is not this request's answer and decides nothing for AS-1", async () => {
  const withUrl = (url: string) => {
    const answer = Response.json({}, { status: 404 });
    Object.defineProperty(answer, "url", { value: url });
    return answer;
  };
  const extra = await entryOutcome(playedWithAnswer((request) => withUrl(`${request.href}&tenant=other`)));
  assert.equal(extra?.outcome, "not-verified", JSON.stringify(extra));
  const repeated = await entryOutcome(
    playedWithAnswer((request) => withUrl(`${request.href}&client_id=${request.searchParams.get("client_id")}`))
  );
  assert.equal(repeated?.outcome, "not-verified", JSON.stringify(repeated));
});

test("the advertised endpoint's own query reaches it once, and the request's own parameters win a name clash", async () => {
  // RFC 6749 §3.1: the endpoint URI's query is kept when the request's parameters are added. A name the request also
  // sends (here `state`) is sent once, with the request's value.
  const standIn = createAuthorizationStandIn(undefined, { pushedRequests: false });
  const own = "tenant=acme&state=endpoint-state";
  const gets: URL[] = [];
  const postUrls: URL[] = [];
  const postBodies: URLSearchParams[] = [];
  const played = new WeakSet<Response>();
  const answers = new WeakMap<Response, Response>();
  const authorization: AuthorizationFamily = {
    ...standIn,
    request: async (request: Request) => {
      if (request.url === standIn.metadataUrl) {
        const metadata = (await (await standIn.request(request)).json()) as Record<string, unknown>;
        return Response.json({ ...metadata, authorization_endpoint: `${metadata.authorization_endpoint}?${own}` });
      }
      const url = new URL(request.url);
      if (url.pathname === "/authorize" && request.method === "POST") {
        postUrls.push(url);
        postBodies.push(new URLSearchParams(await request.clone().text()));
        return Response.json({ error: "unauthorized" }, { status: 401 });
      }
      if (url.pathname !== "/authorize" || request.method !== "GET") {
        return standIn.request(request);
      }
      gets.push(url);
      const forwarded = new URL(url);
      forwarded.searchParams.delete("tenant");
      const response = await standIn.request(new Request(forwarded, { redirect: "manual" }));
      played.add(response);
      const answer = Response.json({}, { status: 404 });
      Object.defineProperty(answer, "url", { value: request.url });
      answers.set(response, answer);
      return response;
    },
    playedEntry: {
      exchangeOf: (response) => (played.has(response) ? "Owner-session route, played for the client entry" : undefined),
      missing: "A client-reachable authorization entry in the assessed deployment",
      clientAnswer: (response) => answers.get(response),
    },
  };
  const entry = await entryOutcome(authorization);
  assert.ok(gets.length > 0);
  for (const url of gets) {
    assert.deepEqual(url.searchParams.getAll("tenant"), ["acme"], url.href);
    assert.equal(url.searchParams.getAll("state").length, 1, url.href);
    assert.notEqual(url.searchParams.get("state"), "endpoint-state", url.href);
  }
  assert.equal(postUrls.length, 1);
  assert.deepEqual(postUrls[0]?.searchParams.getAll("tenant"), ["acme"]);
  assert.equal(postUrls[0]?.searchParams.has("state"), false, postUrls[0]?.href);
  assert.equal(postBodies[0]?.getAll("state").length, 1);
  assert.equal(entry?.outcome, "fail", JSON.stringify(entry));
});

test("only an HTML page by its media type can be a dead end", async () => {
  const deadEnd = (contentType: string) => {
    const standIn = createAuthorizationStandIn(undefined, { pushedRequests: false });
    return {
      ...standIn,
      request: async (request: Request) =>
        request.method === "GET" && new URL(request.url).pathname === "/authorize"
          ? new Response("<html><body><h1>This link is missing its request</h1></body></html>", {
              status: 200,
              headers: { "content-type": contentType },
            })
          : standIn.request(request),
    } satisfies AuthorizationFamily;
  };
  assert.equal((await entryOutcome(deadEnd("Application/XHTML+XML; charset=utf-8")))?.outcome, "fail");
  assert.notEqual((await entryOutcome(deadEnd("text/htmlx")))?.outcome, "fail");
});

test("a public validation decision does not prove the retained declaration snapshot", async () => {
  // AS-2b is decided by a read of the retained snapshot (5a47141abf); without that read, a passing AS-2a proves nothing about it.
  const { declarationSnapshots: _read, ...authorization } = createAuthorizationStandIn();
  const testCase = AUTHORIZATION_CASES.find(({ caseId }) => caseId.endsWith("-public-capabilities"));
  assert.ok(testCase);
  const evidence = await runLegacyFamilyAssertions(testCase, { families: { authorization } });
  assert.equal(evidence[0]?.caseId.endsWith("@AS-2a"), true, String(evidence[0]?.caseId));
  assert.equal(evidence[0]?.outcome, "pass");
  assert.equal(evidence[1]?.caseId.endsWith("@AS-2b"), true, String(evidence[1]?.caseId));
  assert.equal(evidence[1]?.outcome, "not-verified");
  assert.ok(evidence[1].missingInput.includes("retained declaration snapshot"), evidence[1].missingInput);
});

test("an unavailable OAuth entry point blocks selection verdicts and retains independent discovery failures", async () => {
  const standIn = createAuthorizationStandIn(undefined, { pushedRequests: false });
  const authorization = {
    ...standIn,
    request: async (request: Request) => {
      if (request.url !== standIn.metadataUrl) {
        return Response.json({ error: { code: "not_found" } }, { status: 404 });
      }
      const { pdpp_grant_lifecycle_endpoint: _missing, ...metadata } = (await (
        await standIn.request(request)
      ).json()) as Record<string, unknown>;
      return Response.json(metadata);
    },
  };
  const results = (slug: string) => {
    const testCase = AUTHORIZATION_CASES.find(({ caseId }) => caseId.endsWith(slug));
    assert.ok(testCase);
    return runLegacyFamilyAssertions(testCase, { families: { authorization } });
  };
  const envelope = await results("-rar-envelope");
  assert.equal(envelope.find(({ caseId }) => caseId.endsWith("@AS-1"))?.outcome, "fail");
  assert.equal(envelope.find(({ caseId }) => caseId.endsWith("@8.4-3"))?.outcome, "not-verified");

  const purpose = await results("-extension-purpose");
  const description = purpose.find(({ caseId }) => caseId.endsWith("@6.R1090-5a"));
  assert.equal(description?.outcome, "not-verified");
  assert.ok(description.missingInput.includes("authorization entry point"));
  assert.ok(description.missingInput.includes("HTTP 404"));

  const metadata = await results("-detail-metadata");
  assert.equal(metadata.find(({ caseId }) => caseId.endsWith("@6.9-7"))?.outcome, "not-verified");
  assert.equal(metadata.find(({ caseId }) => caseId.endsWith("@7-1692-0"))?.outcome, "fail");
});

test("authorization evidence refuses a Pass when only the control exchange was decoded", async () => {
  const standIn = createAuthorizationStandIn();
  const client = await oauth({
    ...standIn,
    request: (request) =>
      request.method === "POST"
        ? Promise.resolve(new Response("opaque synthetic response", { status: 400 }))
        : standIn.request(request),
  });
  const control = await oauth(standIn);
  const decoded = await control.submit([]);
  const opaque = await client.submit([]);
  const verdict = {
    outcome: "pass",
    evidence: [{ source: "Fixture verdict", observation: "The assertion claimed both exchanges were decoded." }],
  } as const;
  assert.equal(
    legacyOutcomeName(withExchangeEvidence(verdict, await exchangeEvidence(decoded, opaque)).outcome),
    "not-verified"
  );
  assert.equal(
    legacyOutcomeName(withExchangeEvidence(verdict, await exchangeEvidence(decoded, undefined)).outcome),
    "not-verified"
  );
});

test("a structured approval artifact cannot prove the owner disclosure was absent", async () => {
  await Promise.all(
    ["-post-ending-disclosure", "-independent-recipient-disclosure"].map(async (slug) => {
      const standIn = createAuthorizationStandIn();
      const { review } = standIn;
      assert.ok(review);
      const authorization = {
        ...standIn,
        async review(...args: Parameters<typeof review>) {
          const rendered = await review(...args);
          if (!rendered?.shown) {
            return rendered;
          }
          const { disclosureStatements: _disclosures, ...shown } = rendered.shown;
          const { renderedHtml: _html, ...artifactOnly } = rendered;
          return { ...artifactOnly, shown };
        },
      };
      const testCase = AUTHORIZATION_CASES.find(({ caseId }) => caseId.endsWith(slug));
      assert.ok(testCase);
      const [verdict] = await runLegacyFamilyAssertions(testCase, { families: { authorization } });
      assert.equal(verdict?.outcome, "not-verified");
      assert.ok(verdict.missingInput.includes("rendered owner disclosure"));
      const [control] = await runLegacyFamilyAssertions(testCase, { families: { authorization: standIn } });
      assert.equal(control?.outcome, "pass");
    })
  );
});

test("invalid-selection verdicts exercise PAR and direct requests when both are supported", async () => {
  const standIn = createAuthorizationStandIn();
  const testCase = AUTHORIZATION_CASES.find(({ caseId }) => caseId.endsWith("-stream-request-shape"));
  assert.ok(testCase);
  const negativeMethods: string[] = [];
  const authorization: AuthorizationFamily = {
    ...standIn,
    authorizationEntry: "direct",
    async request(request) {
      const encoded =
        request.method === "POST"
          ? new URLSearchParams(await request.clone().text())
          : new URL(request.url).searchParams;
      if (encoded.get("authorization_details")?.includes('"view":"summary"')) {
        negativeMethods.push(request.method);
      }
      return standIn.request(request);
    },
  };
  const results = await runLegacyFamilyAssertions(testCase, { families: { authorization } });
  assert.ok(results.some(({ outcome }) => outcome === "pass"));
  assert.deepEqual(
    negativeMethods.toSorted((left, right) => left.localeCompare(right)),
    ["GET", "POST"]
  );
});

test("the closed-permission case accepts an omitted empty advertisement", async () => {
  const testCase = AUTHORIZATION_CASES.find(({ caseId }) => caseId.endsWith("-closed-processing-permissions"));
  assert.ok(testCase);
  const standIn = createAuthorizationStandIn();
  const authorization: AuthorizationFamily = {
    ...standIn,
    async request(request) {
      const response = await standIn.request(request);
      if (request.url !== standIn.metadataUrl) {
        return response;
      }
      const { pdpp_processing_permissions_supported: _empty, ...metadata } = (await response.json()) as Record<
        string,
        unknown
      >;
      return Response.json(metadata);
    },
  };
  const results = await runLegacyFamilyAssertions(testCase, { families: { authorization } });
  assert.equal(results.find(({ caseId }) => caseId.endsWith("@AS-14b"))?.outcome, "pass");
});

test("the closed-permission case fails an unregistered permission independently from the refusal of invalid requests", async () => {
  const testCase = AUTHORIZATION_CASES.find(({ caseId }) => caseId.endsWith("-closed-processing-permissions"));
  assert.ok(testCase);
  const standIn = createAuthorizationStandIn();
  const authorization: AuthorizationFamily = {
    ...standIn,
    async request(request) {
      const response = await standIn.request(request);
      return request.url === standIn.metadataUrl
        ? Response.json({
            ...((await response.json()) as Record<string, unknown>),
            pdpp_processing_permissions_supported: ["https://fixture.invalid/permission/example"],
          })
        : response;
    },
  };
  const results = await runLegacyFamilyAssertions(testCase, { families: { authorization } });
  assert.equal(results.find(({ caseId }) => caseId.endsWith("@AS-14b"))?.outcome, "fail");
  assert.equal(results.find(({ caseId }) => caseId.endsWith("@AS-14a"))?.outcome, "pass");
});

test("only an explicit registry-membership refusal decides the extension-purpose requirement", async () => {
  const standIn = createAuthorizationStandIn();
  const probe = AUTHORIZATION_CASES.find(({ caseId }) => caseId.endsWith("-extension-purpose"));
  assert.ok(probe);
  const resultFor = async (description: string) => {
    const authorization = {
      ...standIn,
      async request(request: Request) {
        const form = request.method === "POST" ? new URLSearchParams(await request.clone().text()) : undefined;
        if (form?.get("authorization_details")?.includes('"purpose_description":')) {
          return Response.json(
            { error: "invalid_authorization_details", error_description: description },
            { status: 400 }
          );
        }
        return standIn.request(request);
      },
    };
    const results = await runLegacyFamilyAssertions(probe, { families: { authorization } });
    return results.find(({ caseId }) => caseId.endsWith("@6.R1090-6"))?.outcome;
  };
  assert.equal(await resultFor("This purpose code is not listed in Appendix A."), "fail");
  assert.equal(await resultFor("Local policy declines this purpose."), "not-verified");
});

test("extension-purpose refusal keeps explicit cause from the registered direct callback", async () => {
  const standIn = createAuthorizationStandIn();
  const probe = AUTHORIZATION_CASES.find(({ caseId }) => caseId.endsWith("-extension-purpose"));
  assert.ok(probe);
  const authorization: AuthorizationFamily = {
    ...standIn,
    authorizationEntry: "direct",
    request(request) {
      const { searchParams } = new URL(request.url);
      const details = searchParams.get("authorization_details");
      if (request.method === "GET" && details?.includes('"purpose_description":')) {
        const location = new URL(standIn.client.redirectUri);
        // A callback answers the request that was sent, so it carries that request's state (RFC 6749 §4.1.2.1).
        location.searchParams.set("state", searchParams.get("state") ?? "");
        location.searchParams.set("error", "invalid_authorization_details");
        location.searchParams.set("error_description", "This purpose code is not listed in Appendix A.");
        return Promise.resolve(new Response(null, { status: 302, headers: { location: location.href } }));
      }
      return standIn.request(request);
    },
  };
  const results = await runLegacyFamilyAssertions(probe, { families: { authorization } });
  assert.equal(results.find(({ caseId }) => caseId.endsWith("@6.R1090-6"))?.outcome, "fail");
});

test("a failing AS-33 cites the metadata exchange it read, unmarked", async () => {
  const authorization = createAuthorizationStandIn(undefined, {});
  authorization.fault("AS-33");
  const testCase = AUTHORIZATION_CASES.find(({ caseId }) => caseId.startsWith("AS-33/"));
  assert.ok(testCase);
  const results = await runLegacyFamilyAssertions(testCase, { families: { authorization } });
  const result = results.find(({ caseId }) => caseId.endsWith("@AS-33"));
  assert.equal(result?.outcome, "fail");
  const metadata = result.evidence.filter(({ source }) => source === "RFC 8414 metadata");
  assert.equal(metadata.length, 1);
  assert.ok(metadata[0]?.observation.startsWith("HTTP 200; GET "), metadata[0]?.observation ?? "");
  assert.equal("appended" in (metadata[0] ?? {}), false);
});
