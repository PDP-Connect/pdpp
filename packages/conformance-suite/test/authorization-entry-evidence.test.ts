// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import {
  type AuthorizationEntryCapture,
  type AuthorizationEntryEvent,
  type AuthorizationEntryInventory,
  summarizeSyntheticAuthorizationEntries,
} from "../src/harness/authorization-entry-evidence.ts";
import type { AuthorizationFamily } from "../src/harness/families/authorization.ts";
import { clientEntryExpected, entryParametersSha256, judgeRealClientEntry } from "../src/harness/real-client-entry.ts";
import type { ClientEntryExpected, RealClientEntryCapture } from "../src/harness/real-client-entry.ts";
import { createAuthorizationStandIn } from "../src/harness/standins/authorization.ts";
import { AUTHORIZATION_CASES } from "../src/tests/authorization-family.ts";
import { runLegacyFamilyAssertions } from "./legacy-outcome-kit.ts";

const release = "fictional-suite-release";
const entries = [
  { name: "ordinary", binding: "interactive", route: "/ordinary-entry" },
  { name: "pushed", binding: "pushed", route: "/pushed-entry" },
  { name: "without-interaction", binding: "noninteractive", route: "/noninteractive-entry" },
] as const;

const inventory: AuthorizationEntryInventory = { kind: "synthetic", release, observer: "route-catalog", entries };

function fixture(entry: (typeof entries)[number]): AuthorizationEntryCapture {
  const transaction = `fixture-${entry.name}`;
  const at = <K extends AuthorizationEntryEvent["kind"], O extends string>(kind: K, observer: O, sequence: number) =>
    ({ kind, observer, sequence, release, transaction, entry: entry.name }) as const;
  const outside = (sequence: number) => at("client-observed", "client-reader", sequence);
  const inside = <K extends "owner-authenticated" | "owner-resolved" | "owner-reviewed">(kind: K, sequence: number) =>
    at(kind, "owner-reader", sequence);
  const validated = at("public-validated", "validation-reader", 10);
  return {
    release,
    transaction,
    entry: entry.name,
    binding: entry.binding,
    route: entry.route,
    events:
      entry.binding === "noninteractive"
        ? [validated, outside(20)]
        : [
            validated,
            outside(20),
            inside("owner-authenticated", 30),
            inside("owner-resolved", 40),
            inside("owner-reviewed", 50),
            outside(60),
          ],
  };
}

const captures = entries.map(fixture);

test("synthetic entry inventory reports only its three observed forms, with separate owner and client views", () => {
  const result = summarizeSyntheticAuthorizationEntries(inventory, captures);
  assert.equal(result.kind, "synthetic");
  assert.equal(result.status, "complete");
  assert.deepEqual(result.entries.map((row) => row.status), ["recorded", "recorded", "recorded"]);
  assert.deepEqual(result.entries[0]?.clientSequence, [20, 60]);
  assert.deepEqual(result.entries[0]?.ownerSequence, [30, 40, 50]);
  assert.equal(result.entries[1]?.resolutionSequence, 40);
  assert.deepEqual(result.entries[2]?.clientSequence, [20]);
  assert.equal(result.entries[2]?.resolutionSequence, undefined);
  assert.deepEqual(result.entries[2]?.diagnosticVisibility, { client: "unknown", owner: "unknown" });
});

test("an extra independently inventoried entry stays open rather than borrowing coverage from known forms", () => {
  const additional = { name: "extra", route: "/extra-entry", binding: "interactive" } as const;
  const result = summarizeSyntheticAuthorizationEntries({ ...inventory, entries: [...entries, additional] }, captures);
  assert.equal(result.status, "open");
  assert.deepEqual(result.entries.at(-1), { ...additional, status: "open", reason: "missing-capture" });
});

test("a broken transaction or release join never supplies owner resolution", () => {
  const known = fixture(entries[0]);
  for (const mismatch of [{ transaction: "another-fixture" }, { release: "another-fixture-release" }]) {
    const mixed = { ...known, events: known.events.map((event, index) => (index === 3 ? { ...event, ...mismatch } : event)) };
    const result = summarizeSyntheticAuthorizationEntries(inventory, [mixed, ...captures.slice(1)]);
    assert.equal(result.entries[0]?.status, "open");
    assert.equal(result.entries[0]?.reason, "unjoined-event");
    assert.equal(result.entries[0]?.resolutionSequence, undefined);
  }
});

test("missing authentication, order, or independently sourced coverage leaves only that row open", () => {
  const known = fixture(entries[0]);
  const cases = [
    { events: known.events.filter(({ kind }) => kind !== "owner-authenticated"), why: "incomplete-observations" },
    {
      events: known.events.map((event) =>
        event.kind === "owner-resolved" ? { ...event, sequence: 25 } : event
      ),
      why: "unordered-observations",
    },
    {
      events: known.events.map((event) =>
        event.kind === "owner-authenticated" ? { ...event, observer: "client-reader" } : event
      ),
      why: "shared-observer",
    },
  ] as const;
  for (const { events, why } of cases) {
    const result = summarizeSyntheticAuthorizationEntries(inventory, [{ ...known, events }, ...captures.slice(1)]);
    assert.equal(result.status, "open");
    assert.equal(result.entries[0]?.reason, why);
    assert.equal(result.entries[1]?.status, "recorded");
  }
});

test("duplicate captures and unlisted paths cannot look like exhaustive coverage", () => {
  const known = fixture(entries[0]);
  const extra = { ...known, entry: "unlisted-entry" };
  const result = summarizeSyntheticAuthorizationEntries(inventory, [...captures, known, extra]);
  assert.equal(result.status, "open");
  assert.equal(result.reason, "unlisted-capture");
  assert.equal(result.entries[0]?.reason, "ambiguous-capture");
});

test("the route and binding must match the independent entry inventory", () => {
  const known = fixture(entries[0]);
  const mismatch = { ...known, route: entries[1].route, binding: entries[1].binding };
  const result = summarizeSyntheticAuthorizationEntries(inventory, [mismatch, ...captures.slice(1)]);
  assert.equal(result.entries[0]?.reason, "unjoined-event");
  assert.equal(result.entries[1]?.status, "recorded");
});

test("categorical diagnostic visibility is reported separately without exposing content", () => {
  const known = fixture(entries[0]);
  const capture = { ...known, events: known.events.map((event) =>
    event.kind === "owner-reviewed"
      ? { ...event, diagnostic: "observed" as const }
      : event.kind === "client-observed"
        ? { ...event, diagnostic: "not-observed" as const }
        : event
  ) };
  const result = summarizeSyntheticAuthorizationEntries(inventory, [capture, ...captures.slice(1)]);
  assert.deepEqual(result.entries[0]?.diagnosticVisibility, { client: "not-observed", owner: "observed" });
});

test("an independently named route with repeated identity is not an exhaustive inventory", () => {
  const result = summarizeSyntheticAuthorizationEntries({ ...inventory, entries: [...entries, entries[0]] }, captures);
  assert.equal(result.status, "open");
  assert.equal(result.reason, "invalid-inventory");
  assert.deepEqual(result.entries, []);
});


const wireRequest = new Request("https://fixture.invalid/entry?fixture=b&sample=two&sample=one", { redirect: "manual" });
const fixtureContinuation = entryParametersSha256(new URLSearchParams("sample=two&sample=one&fixture=b"));

function fictionalEntry(expect: ClientEntryExpected, surface: RealClientEntryCapture["surface"]): RealClientEntryCapture {
  return {
    provenance: "independent-signed-out-client-entry", method: "GET", requestSha256: expect.requestSha256,
    status: expect.status, responseSha256: expect.responseSha256, locationSha256: expect.locationSha256,
    surface, parametersExposure: "none", dataExposure: "none",
    continuation: { mode: "retained-reference", parametersSha256: fixtureContinuation },
  };
}

test("a separately observed ordinary sign-in redirect or authorization page can qualify", async () => {
  const redirect = new Response(null, { status: 302, headers: { location: "/fixture-sign-in" } });
  const redirected = await clientEntryExpected(wireRequest, redirect);
  assert.ok(redirected);
  const entered = fictionalEntry(redirected, "sign-in-redirect");
  assert.equal(judgeRealClientEntry(redirected, [entered]), "qualified");
  assert.equal(judgeRealClientEntry(redirected, [{ ...entered, continuation: null }]), "incomplete");
  const page = new Response("<main>Fictional authorization page</main>", { headers: { "content-type": "text/html" } });
  const rendered = await clientEntryExpected(wireRequest, page);
  assert.ok(rendered);
  const observed = fictionalEntry(rendered, "authorization-page");
  assert.equal(judgeRealClientEntry(rendered, [observed]), "qualified");
  assert.equal(judgeRealClientEntry(rendered, [{ ...observed, surface: "unrecognized" }]), "incomplete");
  assert.equal(judgeRealClientEntry(rendered, [{ ...observed, parametersExposure: "unobserved" }]), "incomplete");
  assert.equal(await page.text(), "<main>Fictional authorization page</main>", "only the clone was read");
});

test("absent, unrelated, ambiguous, or changed response rows cannot qualify an exact GET", async () => {
  const response = new Response(null, { status: 302, headers: { location: "/fixture-sign-in" } });
  const expected = await clientEntryExpected(wireRequest, response);
  assert.ok(expected);
  const match = fictionalEntry(expected, "sign-in-redirect");
  const unrelated = { ...match, requestSha256: "a".repeat(64) };
  assert.equal(judgeRealClientEntry(expected, null), "unjoined");
  assert.equal(judgeRealClientEntry(expected, [unrelated]), "unjoined");
  assert.equal(judgeRealClientEntry(expected, [unrelated, match]), "qualified");
  assert.equal(judgeRealClientEntry(expected, [match, match]), "ambiguous");
  assert.equal(judgeRealClientEntry(expected, [{ ...match, responseSha256: "b".repeat(64) }]), "unjoined");
  assert.equal(judgeRealClientEntry(expected, [{ ...match, locationSha256: null }]), "unjoined");
  assert.equal(await clientEntryExpected(new Request(wireRequest.url, { method: "POST", redirect: "manual" }), response), null);
  assert.equal(await clientEntryExpected(wireRequest, new Response("x".repeat(256 * 1024 + 1))), null);
});

test("only a bound entry 5xx, data disclosure, parameter disclosure or changed continuation decides adversely", async () => {
  const failed = await clientEntryExpected(wireRequest, new Response(null, { status: 502 }));
  assert.ok(failed);
  const errorEntry = fictionalEntry(failed, "unrecognized");
  assert.equal(judgeRealClientEntry(failed, [{ ...errorEntry, parametersExposure: "unobserved",
    dataExposure: "unobserved", continuation: null }]), "entry-error");
  assert.equal(judgeRealClientEntry(failed, []), "unjoined");
  const redirected = await clientEntryExpected(wireRequest, new Response(null, { status: 302, headers: { location: "/fixture-sign-in" } }));
  assert.ok(redirected);
  const entered = fictionalEntry(redirected, "sign-in-redirect");
  assert.equal(judgeRealClientEntry(redirected, [{ ...entered, dataExposure: "present" }]), "data-exposed");
  assert.equal(judgeRealClientEntry(redirected, [{ ...entered, parametersExposure: "present" }]), "parameters-exposed");
  assert.equal(judgeRealClientEntry(redirected, [{ ...entered, continuation: { mode: "next-hop",
    parametersSha256: entryParametersSha256(new URLSearchParams("fixture=b&sample=one&sample=two")) } }]), "parameters-replaced");
});

test("the opt-in case reads only the original direct control and never substitutes for 8.4-3", async () => {
  const picked = AUTHORIZATION_CASES.find(({ caseId }) => caseId.endsWith("-rar-envelope"));
  assert.ok(picked);
  for (const mode of ["unplayed", "played", "absent"] as const) {
    const standIn = createAuthorizationStandIn(undefined, { pushedRequests: false });
    const requests = new WeakMap<Response, Request>();
    let reads = 0;
    const family: AuthorizationFamily = {
      ...standIn,
      async request(request) {
        const response = await standIn.request(request);
        if (request.method === "GET" && request.url !== standIn.metadataUrl) requests.set(response, request);
        return response;
      },
      ...(mode === "played" ? { playedEntry: {
        exchangeOf: (response: Response) => requests.has(response) ? "Fictional played step" : undefined,
        missing: "The actual signed-out client entry",
      } } : {}),
      async realClientEntry(response) {
        reads++;
        const sent = requests.get(response);
        assert.ok(sent, "only the original response from the ordinary simulated GET is eligible");
        if (mode === "absent") return null;
        const expected = await clientEntryExpected(sent, response);
        assert.ok(expected);
        return [{ ...fictionalEntry(expected, "sign-in-redirect"), continuation: {
          mode: "next-hop", parametersSha256: expected.parametersSha256,
        } }];
      },
    };
    const result: Awaited<ReturnType<typeof runLegacyFamilyAssertions>> = await runLegacyFamilyAssertions(picked, { families: { ["authorization"]: family } });
    const expected = mode === "unplayed" ? ("pass") : ("not-verified");
    assert.equal(result.find(({ caseId }) => caseId.endsWith("@AS-1"))?.outcome, expected);
    assert.equal(result.find(({ caseId }) => caseId.endsWith("@8.4-3"))?.outcome, "pass");
    assert.equal(reads, mode === "played" ? 0 : 1);
  }
});

for (const mode of ["qualified", "missing", "different-client", "different-continuation", "thrown"] as const) {
  test(`AS-1 judges a target-supplied ordinary entry after a played step: ${mode}`, async () => {
    const probe = AUTHORIZATION_CASES.find(({ caseId }) => caseId.endsWith("-rar-envelope"));
    assert.ok(probe);
    const standIn = createAuthorizationStandIn(undefined, { pushedRequests: false });
    const playedRequests = new WeakMap<Response, Request>();
    const handed: Request[] = [];
    const captureReads: Response[] = [];
    let actual: { request: Request; response: Response } | undefined;
    const family: AuthorizationFamily = {
      ...standIn,
      async request(request) {
        const response = await standIn.request(request);
        if (request.method === "GET" && request.url !== standIn.metadataUrl) playedRequests.set(response, request);
        return response;
      },
      playedEntry: {
        exchangeOf: (response) => playedRequests.has(response) ? "Fictional played step" : undefined,
        missing: "The actual signed-out client entry",
      },
      async clientEntry(request) {
        handed.push(request);
        if (mode === "missing") return null;
        if (mode === "thrown") throw new Error("The fictional entry is unavailable");
        const originalId = new URL(request.url).searchParams.get("client_id") ?? "";
        const query = new URLSearchParams({
          client_id: mode === "different-client" ? "a-different-fictional-client" : originalId,
          request_uri: "urn:example:fictional-pushed-request",
        });
        // These are Request/Response values only: no network request, cookies, sign-in, or redirect follow.
        actual = {
          request: new Request(`https://fictional.invalid/authorization?${query}`, { redirect: "manual" }),
          response: new Response(null, { status: 307, headers: { location: "/login?resume=fictional" } }),
        };
        return actual;
      },
      async realClientEntry(response) {
        captureReads.push(response);
        if (!actual || response !== actual.response) return null;
        const expected = await clientEntryExpected(actual.request, response);
        if (!expected) return null;
        return [{ ...fictionalEntry(expected, "sign-in-redirect"), continuation: {
          mode: "next-hop",
          parametersSha256: mode === "different-continuation"
            ? entryParametersSha256(new URLSearchParams("client_id=a-fixture&request_uri=urn:example:other-reference"))
            : entryParametersSha256(new URL(actual.request.url).searchParams),
        } }];
      },
    };

    const result = await runLegacyFamilyAssertions(probe, { families: { ["authorization"]: family } });
    const as1 = result.find(({ caseId }) => caseId.endsWith("@AS-1"));
    assert.ok(as1);
    assert.equal(result.find(({ caseId }) => caseId.endsWith("@8.4-3"))?.outcome, "pass",
      "AS-1 must not replace the original played exchange used by 8.4-3");
    assert.equal(handed.length, 1);
    const [asked] = handed;
    assert.ok(asked);
    assert.equal(asked.method, "GET");
    assert.equal(new URL(asked.url).searchParams.get("client_id"), standIn.client.id);
    if (mode === "qualified") {
      assert.equal(as1.outcome, "pass");
    } else if (mode === "different-continuation") {
      assert.ok(as1.outcome === "fail");
      assert.match(as1.detail, /did not preserve/u);
    } else {
      assert.ok(as1.outcome === "not-verified");
      assert.match(as1.missingInput, mode === "different-client"
        ? /does not name the client/u : /handed the client's request to no real entry/u);
    }
    if (mode === "qualified" || mode === "different-continuation") {
      assert.ok(actual);
      assert.deepEqual(captureReads, [actual.response]);
      assert.equal(playedRequests.has(actual.response), false);
    } else {
      assert.deepEqual(captureReads, []);
    }
  });
}
