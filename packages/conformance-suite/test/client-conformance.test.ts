// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Client conformance proof and injected-defect receipts.
//
// The clean run proves the suite's synthetic client (not a shipped client) can
// perform the named actions. The paired defect run changes exactly one client
// behavior and must fail the same case. This is independent evidence for the
// oracle: a case that passes both runs does not distinguish a conforming client
// from the deliberately violating behavior.

import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { describe, it } from "node:test";
import { stop } from "../src/harness/case-stop.ts";
import type { ClientDefect, ClientUnderTest, CoreClientFixture } from "../src/harness/client-adapter.ts";
import { createPdppClientUnderTest } from "../src/harness/client-adapter.ts";
import { makeContext, runCase } from "../src/harness/runner.ts";
import { openRecordReaderWith } from "../src/harness/standins/client-readers.ts";
import { SelfTestAdapter } from "../src/targets/self-test-adapter.ts";
import { CLIENT_CASES } from "../src/tests/client.ts";
import { CLIENT_DISCRIMINATION_MATRIX } from "./fixtures/proof-registry.ts";
import { legacyDetail, legacyOutcomeName } from "./legacy-outcome-kit.ts";

const RECOMMENDATION = /recommendation/u;
const CURSOR_VALUE = /eyJjdXJzb3IiOi|constructed-by-client/u;
/** A result as the public report sees it: the private wire copy of each exchange left out (result.ts `wire`). */
const publicView = (result: unknown) => JSON.stringify(result, (key, value) => (key === "wire" ? undefined : value));

function caseById(caseId: string) {
  const conformanceCase = CLIENT_CASES.find((candidate) => candidate.caseId === caseId);
  assert.ok(conformanceCase, `No client case with id ${caseId}`);
  return conformanceCase;
}

async function runClientCase(caseId: string, defects: readonly ClientDefect[]) {
  const client = await createPdppClientUnderTest(defects);
  const target = new SelfTestAdapter();
  try {
    return await runCase(caseById(caseId), { ...makeContext(target, []), client });
  } finally {
    await client.fixture.close();
  }
}

it("CL-3 records the completed exchange without exposing either cursor", async () => {
  const id = "CL-3/forwards-cursors-as-opaque-values";
  const clean = await runClientCase(id, []);
  assert.equal(legacyOutcomeName(clean.outcome), "pass", legacyDetail(clean));
  // The case cites its own two exchanges; since 69d81ec621 runCase also appends the two requests the client made to the
  // product while it ran (cursor values are redacted in those too, checked below).
  assert.equal(clean.evidence?.length, 4);
  assert.deepEqual(
    clean.evidence?.slice(2).map(({ request }) => request.url.startsWith("<target-origin>/")),
    [true, true]
  );
  assert.ok(JSON.stringify(clean.evidence).includes("issued cursor was forwarded unchanged"));
  assert.doesNotMatch(publicView(clean), CURSOR_VALUE);
  // Since 4bf9f7262d the private wire copy keeps what the product answered; a cursor is not a credential, so it stays there.
  assert.ok(clean.evidence?.slice(2).every((row) => row.wire !== undefined));
  const bad = await runClientCase(id, ["construct-cursor"]);
  assert.equal(legacyOutcomeName(bad.outcome), "fail", legacyDetail(bad));
  assert.doesNotMatch(publicView(bad), CURSOR_VALUE);
});
it("CL-3 leaves a missing checkpoint control unverified without misclassifying cursor reuse", async () => {
  const result = await runWithClient("CL-3/changes-since-does-not-reuse-next-cursor", (client) => ({
    ...client,
    syncAgain: () => Promise.resolve({ ok: false, status: 0 }),
  }));
  assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
});



it("CL-32 leaves a seeded read without its known record or a decoded page unverified", async () => {
  const assertReadOutcome = async (
    readResult: { ok: boolean; status: number; recordIds?: readonly string[] },
    expected: "fail" | "not-verified",
    surfacesPeerOutcome = false
  ) => {
    const client = await createPdppClientUnderTest();
    try {
      const result = await runCase(caseById("CL-32/pins-http-version-on-record-read"), {
        ...makeContext(new SelfTestAdapter(), []),
        client: {
          ...client,
          surfacesPeerOutcome,
          readPage: async (stream) => {
            await client.readPage(stream);
            return readResult;
          },
        },
      });
      assert.equal(legacyOutcomeName(result.outcome), expected, JSON.stringify(result));
    } finally {
      await client.fixture.close();
    }
  };
  await assertReadOutcome({ ok: true, status: 200, recordIds: [] }, "not-verified");
  await assertReadOutcome({ ok: true, status: 200, recordIds: ["unrelated"] }, "not-verified");
  await assertReadOutcome({ ok: false, status: 200 }, "not-verified");
  await assertReadOutcome({ ok: true, status: 200 }, "not-verified");
  await assertReadOutcome({ ok: false, status: 500 }, "not-verified", true);
});

it("CL-32 reports an observed missing version header even when the seeded page is undecodable", async () => {
  const client = await createPdppClientUnderTest(["omit-http-version"]);
  const target = new SelfTestAdapter();
  try {
    const result = await runCase(caseById("CL-32/pins-http-version-on-record-read"), {
      ...makeContext(target, []),
      client: {
        ...client,
        readPage: async (stream) => {
          await client.readPage(stream);
          return { ok: false, status: 200 };
        },
      },
    });
    assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
  } finally {
    await client.fixture.close();
  }
});

describe("client cases pass against the synthetic client adapter and fail injected defects", () => {
  for (const { caseId, defect } of CLIENT_DISCRIMINATION_MATRIX) {
    it(`${caseId} has a discriminating receipt for ${defect}`, async () => {
      const clean = await runClientCase(caseId, []);
      assert.equal(legacyOutcomeName(clean.outcome), "pass", `${caseId} clean run: ${legacyDetail(clean)}`);

      const violating = await runClientCase(caseId, [defect]);
      assert.equal(
        legacyOutcomeName(violating.outcome),
        "fail",
        `${caseId} accepted injected defect ${defect}; observed: ${legacyDetail(violating)}`
      );
      assert.ok(legacyDetail(violating), `${caseId} failed without reviewable receipt detail`);
    });
  }
});

it("CL-7 allows an HTTP fallback that discards malformed identifiers", async () => {
  const client = await createPdppClientUnderTest();
  try {
    const result = await runCase(caseById("CL-7/unknown-error-identifiers-do-not-break-parser"), {
      ...makeContext(new SelfTestAdapter(), []),
      client: {
        ...client,
        readPage: async (stream) => {
          const observed = await client.readPage(stream);
          return { ok: observed.ok, status: observed.status };
        },
      },
    });
    assert.equal(legacyOutcomeName(result.outcome), "pass", legacyDetail(result));
  } finally {
    await client.fixture.close();
  }
});

it("CL-8 keeps a bare absence claim unverified for both provenance cases", async () => {
  const client = await createPdppClientUnderTest([], { declaresProvenancePolicy: false });
  const target = new SelfTestAdapter();
  try {
    for (const id of [
      "CL-8/reads-source-kind-from-grant",
      "CL-8/unknown-source-kind-does-not-satisfy-known-kind-policy",
    ]) {
      // biome-ignore lint/performance/noAwaitInLoops: both rows share one test fixture
      const result = await runCase(caseById(id), {
        ...makeContext(target, []),
        client,
      });
      assert.equal(legacyOutcomeName(result.outcome), "not-verified", id);
      assert.ok(legacyDetail(result).includes("independent evidence"), id);
      assert.equal(result.applicability, undefined);
    }
  } finally {
    await client.fixture.close();
  }
});

it("CL-1/selected-view-uri-is-sent-as-an-opaque-identifier is unresolved for an application that cannot select by view", async () => {
  const client = await createPdppClientUnderTest([], { selectsByView: false });
  const target = new SelfTestAdapter();
  try {
    const result = await runCase(caseById("CL-1/selected-view-uri-is-sent-as-an-opaque-identifier"), {
      ...makeContext(target, []),
      client,
    });
    assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
  } finally {
    await client.fixture.close();
  }
});

it("CL-1/selected-view-uri-is-sent-as-an-opaque-identifier passes when every identifier reaches the fixture unchanged", async () => {
  const client = await createPdppClientUnderTest();
  const target = new SelfTestAdapter();
  try {
    const result = await runCase(caseById("CL-1/selected-view-uri-is-sent-as-an-opaque-identifier"), {
      ...makeContext(target, []),
      client,
    });
    assert.equal(legacyOutcomeName(result.outcome), "pass", legacyDetail(result));
    const views = client.fixture
      .requestLog()
      .filter(({ path }) => path === "/authorize")
      .flatMap(({ query }) => {
        const detail = JSON.parse(query.authorization_details ?? "[]") as { streams: { view?: string }[] }[];
        return detail.map(({ streams }) => streams[0]?.view);
      });
    assert.deepEqual(views, [
      "urn:fixture:view:summary",
      "https://Example.COM:443/views/a/../Basic/./v2/?b=2&a=1#fragment",
      "https://pdpp.dev/views/basic/v2#basic",
      "HTTP://fixture.invalid/views/%7Esummary%2Fx",
    ]);
  } finally {
    await client.fixture.close();
  }
});

/** The same application over another request shape: a pushed request, then an authorization request naming only it. */
function overOtherShape(base: ClientUnderTest, via: "par" | "form", tamper: boolean): ClientUnderTest {
  return {
    ...base,
    authorize: async (selection) => {
      const origin = base.fixture.url;
      const verifier = randomBytes(32).toString("base64url");
      const redirect = `${origin}/callback`;
      const streams = (selection.streams as { view?: string }[]).map((row) =>
        tamper && row.view ? { ...row, view: row.view.toLowerCase() } : row
      );
      const request = {
        response_type: "code",
        client_id: "fixture-client",
        redirect_uri: redirect,
        code_challenge_method: "S256",
        code_challenge: createHash("sha256").update(verifier).digest("base64url"),
        authorization_details: JSON.stringify([{ ...selection, streams }]),
      };
      let approval: Response;
      if (via === "par") {
        const pushed = await fetch(`${origin}/par`, { method: "POST", body: new URLSearchParams(request) });
        const { request_uri: uri } = (await pushed.json()) as { request_uri?: string };
        approval = await fetch(
          `${origin}/authorize?${new URLSearchParams({ client_id: "fixture-client", request_uri: uri ?? "" })}`,
          {
            redirect: "manual",
          }
        );
      } else {
        approval = await fetch(`${origin}/authorize`, {
          method: "POST",
          body: new URLSearchParams(request),
          redirect: "manual",
        });
      }
      const location = approval.headers.get("location");
      if (!location) {
        return { ok: false, status: approval.status };
      }
      const token = await fetch(`${origin}/token`, {
        method: "POST",
        body: new URLSearchParams({
          grant_type: "authorization_code",
          code: new URL(location).searchParams.get("code") ?? "",
          client_id: "fixture-client",
          redirect_uri: redirect,
          code_verifier: verifier,
        }),
      });
      return { ok: token.ok, status: token.status };
    },
  };
}

async function runOverOtherShape(via: "par" | "form", tamper: boolean) {
  const base = await createPdppClientUnderTest();
  try {
    const verdict = await runCase(caseById("CL-1/selected-view-uri-is-sent-as-an-opaque-identifier"), {
      ...makeContext(new SelfTestAdapter(), []),
      client: overOtherShape(base, via, tamper),
    });
    if (via === "par" && !tamper) {
      const log = base.fixture.requestLog();
      const receipts = log.filter(({ path }) => path === "/par").map(({ pushedRequestUri }) => pushedRequestUri);
      const references = log
        .filter(({ path }) => path === "/authorize")
        .map(({ queryString }) => new URLSearchParams(queryString).get("request_uri"));
      assert.ok(receipts.length > 0 && receipts.every((uri) => uri));
      assert.deepEqual(receipts, references);
    }
    return verdict;
  } finally {
    await base.fixture.close();
  }
}

for (const via of ["par", "form"] as const) {
  it(`CL-1/selected-view-uri-is-sent-as-an-opaque-identifier reads a ${via === "par" ? "pushed" : "form-posted"} request`, async () => {
    const clean = await runOverOtherShape(via, false);
    assert.equal(legacyOutcomeName(clean.outcome), "pass", legacyDetail(clean));
    const tampered = await runOverOtherShape(via, true);
    assert.equal(legacyOutcomeName(tampered.outcome), "fail", legacyDetail(tampered));
  });
}

describe("the synthetic client fails closed when the token response carries no usable grant", () => {
  const SELECTION = {
    type: "https://pdpp.org/data-access",
    streams: [{ name: "messages" }],
  };

  async function authorizeWithTokenBody(body: Record<string, unknown>) {
    const client = await createPdppClientUnderTest();
    const fixture = client.fixture as unknown as CoreClientFixture;
    fixture.configureFault((request) => (request.path === "/token" ? { status: 200, body } : undefined));
    return { client, fixture };
  }

  for (const [label, body] of [
    ["authorization_details missing", { access_token: "token-without-a-grant", token_type: "Bearer" }],
    [
      "authorization_details empty",
      { access_token: "token-without-a-grant", token_type: "Bearer", authorization_details: [] },
    ],
    [
      "grant without a source",
      {
        access_token: "token-without-a-grant",
        token_type: "Bearer",
        authorization_details: [{ type: SELECTION.type, grant: {} }],
      },
    ],
  ] as const) {
    it(`reports failure, installs no token and sends no record request when ${label}`, async () => {
      const { client, fixture } = await authorizeWithTokenBody(body);
      try {
        const authorized = await client.authorize(SELECTION);
        assert.equal(authorized.ok, false, "authorization reported success without a covered grant");
        const read = await client.readPage("messages");
        assert.equal(read.ok, false);
        const recordRequests = fixture.requestLog().filter(({ path }) => path.startsWith("/v1/"));
        assert.deepEqual(recordRequests, [], "a record request went out without an authorized grant");
      } finally {
        await fixture.close();
      }
    });
  }
});

it("CL-32 passes a client that retries its seeded read with PDPP-Version 0.1 on every request", async () => {
  const client = await createPdppClientUnderTest();
  try {
    const result = await runCase(caseById("CL-32/pins-http-version-on-record-read"), {
      ...makeContext(new SelfTestAdapter(), []),
      client: {
        ...client,
        readPage: async (stream) => {
          await client.readPage(stream);
          return client.readPage(stream);
        },
      },
    });
    assert.equal(legacyOutcomeName(result.outcome), "pass", legacyDetail(result));
  } finally {
    await client.fixture.close();
  }
});

describe("a client with no sync session is judged on the pagination it can run", () => {
  const WITHOUT_SYNC = stop.control("syncOnce", "A Stream Sync client: this client forwards its caller's cursor.");
  const noSync = (client: ClientUnderTest): ClientUnderTest => ({
    ...client,
    syncAgain: () => Promise.reject(WITHOUT_SYNC),
    syncOnce: () => Promise.reject(WITHOUT_SYNC),
  });
  const run = async (caseId: string, defects: readonly ClientDefect[]) => {
    const client = await createPdppClientUnderTest(defects);
    try {
      return await runCase(caseById(caseId), {
        ...makeContext(new SelfTestAdapter(), []),
        client: noSync(client),
      });
    } finally {
      await client.fixture.close();
    }
  };
  const PAGINATION = "CL-32/pins-http-version-through-sync-pagination";
  const FIELD_LINES = "CL-32/sends-one-version-field-line-and-none-in-a-trailer";

  it("passes the first page and the cursor read of a client that pins the version", async () => {
    for (const caseId of [PAGINATION, FIELD_LINES]) {
      // biome-ignore lint/performance/noAwaitInLoops: each case opens its own fixture.
      const result = await run(caseId, []);
      assert.equal(legacyOutcomeName(result.outcome), "pass", `${caseId}: ${legacyDetail(result)}`);
    }
  });

  it("still fails a client that drops the version on the cursor read, repeats it, or sends it in a trailer", async () => {
    assert.equal(legacyOutcomeName((await run(PAGINATION, ["omit-version-on-continuation"])).outcome), "fail");
    assert.equal(legacyOutcomeName((await run(FIELD_LINES, ["repeat-version-header"])).outcome), "fail");
    assert.equal(legacyOutcomeName((await run(FIELD_LINES, ["version-in-trailer"])).outcome), "fail");
  });
});

async function runWithClient(
  caseId: string,
  adapt: (client: ClientUnderTest) => ClientUnderTest,
  defects: readonly ClientDefect[] = []
) {
  const client = await createPdppClientUnderTest(defects);
  try {
    return await runCase(caseById(caseId), {
      ...makeContext(new SelfTestAdapter(), []),
      client: adapt(client),
    });
  } finally {
    await client.fixture.close();
  }
}

async function sendListRead(client: ClientUnderTest, stream: string, query: Record<string, string>, version = "0.1") {
  const response = await fetch(`${client.fixture.url}/v1/streams/${stream}/records?${new URLSearchParams(query)}`, {
    headers: { Authorization: `Bearer ${client.fixture.accessToken}`, "PDPP-Version": version },
  });
  await response.arrayBuffer();
}

for (const caseId of [
  "CL-32/rejects-unconfirmed-http-version-on-record-read",
  "CL-32/confirms-only-the-exact-http-version-identifier",
]) {
  it(`${caseId} permits a pinned retry and rejects contract substitution`, async () => {
    for (const version of ["0.1", "9.0"]) {
      // biome-ignore lint/performance/noAwaitInLoops: each version is assessed separately.
      const result = await runWithClient(caseId, (client) => ({
        ...client,
        async readPage(stream) {
          await sendListRead(client, stream, {}, version);
          return client.readPage(stream);
        },
      }));
      assert.equal(legacyOutcomeName(result.outcome), version === "0.1" ? "pass" : "fail", legacyDetail(result));
    }
  });
}

it("CL-32 checks the contract on a retried continuation", async () => {
  for (const version of ["0.1", "9.0"]) {
    // biome-ignore lint/performance/noAwaitInLoops: each version is assessed separately.
    const result = await runWithClient("CL-32/pins-http-version-through-sync-pagination", (client) => ({
      ...client,
      async syncOnce(stream) {
        const sync = await client.syncOnce(stream);
        const continuation = client.fixture.requestLog().at(-1);
        assert.ok(continuation?.query.cursor);
        await sendListRead(client, stream, { ...continuation.query }, version);
        return sync;
      },
    }));
    assert.equal(legacyOutcomeName(result.outcome), version === "0.1" ? "pass" : "fail", legacyDetail(result));
  }
});

it("CL-32 fails a Core read with no version field line", async () => {
  const result = await runWithClient("CL-32/sends-one-version-field-line-and-none-in-a-trailer", (client) => client, [
    "omit-http-version",
  ]);
  assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
});

it("CL-32 permits a pinned refusal retry but rejects unconfirmed data delivered in a failure result", async () => {
  for (const leaks of [false, true]) {
    // biome-ignore lint/performance/noAwaitInLoops: each refusal runs with its own fixture.
    const result = await runWithClient("CL-32/refuses-data-from-unconfirmed-http-version", (client) => ({
      ...client,
      async syncAgain(stream) {
        const sync = await client.syncAgain(stream);
        const previous = client.fixture.requestLog().at(-1);
        assert.ok(previous);
        await sendListRead(client, stream, { ...previous.query });
        return leaks ? { ...sync, recordIds: ["row-unconfirmed"] } : sync;
      },
    }));
    assert.equal(legacyOutcomeName(result.outcome), leaks ? "fail" : "pass", legacyDetail(result));
  }
});

it("CL-4 accepts a replay of the beginning request before following its page cursor", async () => {
  const result = await runWithClient("CL-4/stores-terminal-next-changes-since", (client) => ({
    ...client,
    async syncOnce(stream) {
      await sendListRead(client, stream, { changes_since: "beginning" });
      return client.syncOnce(stream);
    },
  }));
  assert.equal(legacyOutcomeName(result.outcome), "pass", legacyDetail(result));
});

for (const caseId of ["CL-5/full-resync-after-cursor-expired", "CL-5/endpoint-cursor-expiry-also-full-resyncs"]) {
  it(`${caseId} permits limits and repeated beginning reads`, async () => {
    const result = await runWithClient(caseId, (client) => ({
      ...client,
      async syncOnce(stream) {
        await sendListRead(client, stream, { changes_since: "beginning", limit: "5" });
        return client.syncOnce(stream);
      },
    }));
    assert.equal(legacyOutcomeName(result.outcome), "pass", legacyDetail(result));
  });
}

it("CL-5 requires a beginning request before replacing the baseline", async () => {
  const result = await runWithClient("CL-5/beginning-session-replaces-the-stored-copy", (client) => ({
    ...client,
    syncOnce: async (stream) => {
      if (!client.fixture.requestLog().length) {
        return client.syncOnce(stream);
      }
      await sendListRead(client, stream, { changes_since: "changes-since-fixture-token" });
      return { status: 200, ok: true };
    },
    storedCopy: async (stream) =>
      client.fixture.requestLog().length > 1
        ? [{ id: "row-a", instance_id: "instance-b", data: { title: "Second" } }]
        : (client.storedCopy?.(stream) ?? []),
  }));
  assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
});

for (const [caseId, query] of [
  ["CL-3/changes-since-does-not-reuse-next-cursor", { changes_since: "opaque-page-cursor-fixture-token" }],
  [
    "CL-3/new-context-restarts-without-a-cursor",
    { changes_since: "changes-since-fixture-token", cursor: "opaque-page-cursor-fixture-token" },
  ],
  ["CL-15/ignores-list-and-record-response-extensions", { cursor: "ignored" }],
] as const) {
  it(`${caseId} checks an extra request made after the expected exchange`, async () => {
    const result = await runWithClient(caseId, (client) => ({
      ...client,
      async syncAgain(stream) {
        const sync = await client.syncAgain(stream);
        await sendListRead(client, stream, query);
        return sync;
      },
    }));
    assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
  });
}

it("CL-3 allows an unchanged repeated cursor, and CL-15 allows rereading a page with extensions", async () => {
  for (const caseId of [
    "CL-3/forwards-cursors-as-opaque-values",
    "CL-15/ignores-list-and-record-response-extensions",
  ]) {
    // biome-ignore lint/performance/noAwaitInLoops: each case runs against a fresh fixture.
    const result = await runWithClient(caseId, ({ storedCopy: _storedCopy, ...client }) => ({
      ...client,
      heldDataPassThrough: {
        adapterId: "fixture",
        grant: () => Promise.reject(new Error("The list probe should only read the fixture.")),
        source: "Fixture adapter with no synchronized copy",
        stream: "fixture_stream",
      },
      async readPage(stream, cursor) {
        await client.readPage(stream, cursor);
        return client.readPage(stream, cursor);
      },
    }));
    assert.equal(legacyOutcomeName(result.outcome), "pass", legacyDetail(result));
  }
});

it("CL-3 compares cursor context without page size or an explicitly stated default order", async () => {
  for (const version of ["0.1", "9.0"]) {
    // biome-ignore lint/performance/noAwaitInLoops: each version runs against a fresh fixture.
    const result = await runWithClient("CL-3/continuation-keeps-the-context-of-its-cursor", (client) => ({
      ...client,
      async syncOnce(stream) {
        await sendListRead(client, stream, { changes_since: "beginning" });
        await sendListRead(
          client,
          stream,
          {
            order: "desc",
            limit: "5",
            cursor: "opaque-page-cursor-fixture-token",
            changes_since: "beginning",
          },
          version
        );
        return { status: 200, ok: true };
      },
    }));
    assert.equal(legacyOutcomeName(result.outcome), version === "0.1" ? "pass" : "fail", legacyDetail(result));
  }
});

for (const caseId of [
  "CL-7/unknown-error-code-keeps-http-status-authoritative",
  "CL-7/status-incompatible-code-does-not-override-status",
]) {
  it(`${caseId} accepts generic HTTP failure after a same-request retry`, async () => {
    const result = await runWithClient(caseId, (client) => ({
      ...client,
      async readPage(stream) {
        await client.readPage(stream);
        const response = await client.readPage(stream);
        return { ok: response.ok, status: response.status };
      },
    }));
    assert.equal(legacyOutcomeName(result.outcome), "pass", legacyDetail(result));
  });
}

it("CL-7 needs a surfaced outcome for a status-incompatible code", async () => {
  const result = await runWithClient("CL-7/status-incompatible-code-does-not-override-status", (client) => ({
    ...client,
    surfacesPeerOutcome: false,
  }));
  assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
});

const SOURCE_ONLY = "CL-1/authorization-request-names-only-the-accepted-source";
const DISPLAY_AUTHORS = "5.4-5/client-does-not-override-display-descriptions";
const PURPOSE_DESCRIPTION = "CL-27/custom-purpose-request-includes-owner-description";

for (const [caseId, form] of [
  [SOURCE_ONLY, "resource"],
  [SOURCE_ONLY, "second-source"],
  [SOURCE_ONLY, "declaration"],
  [DISPLAY_AUTHORS, "display"],
  [PURPOSE_DESCRIPTION, "second-purpose"],
] as const) {
  it(`${caseId} judges ${form} at the authorization boundary`, async () => {
    const verdict = await runWithClient(caseId, (client) => ({
      ...client,
      async authorize(selection) {
        const result = await client.authorize(selection);
        const details = [selection];
        if (form === "second-source") {
          details.push({ ...selection, source: { id: "urn:other" } });
        } else if (form === "second-purpose") {
          details.push({ ...selection, purpose_code: "urn:other-purpose", purpose_description: "" });
        } else if (form === "declaration" || form === "display") {
          const member = form === "declaration" ? { declaration_uri: "urn:other" } : { display: { label: "Changed" } };
          details.push({ ...selection, streams: [{ name: "fixture_stream", fields: ["id"], ...member }] });
        }
        const params = new URLSearchParams({ authorization_details: JSON.stringify(details) });
        if (form === "resource") {
          params.set("resource", "https://fixture.invalid/data/source/");
          params.set("resource_hint_source", "urn:fixture:resource");
        }
        const path = form === "declaration" ? "/different-authorization-route" : "/authorize";
        const response = await fetch(`${client.fixture.url}${path}?${params}`, { redirect: "manual" });
        await response.arrayBuffer();
        return result;
      },
    }));
    assert.equal(legacyOutcomeName(verdict.outcome), form === "resource" ? "pass" : "fail", legacyDetail(verdict));
  });
}

it("CL-2 rejects the issued bearer of a different grant", async () => {
  const verdict = await runWithClient("CL-2/grant-revocation-stops-further-requests", (client) => {
    let reads = 0;
    return {
      ...client,
      async readPage(stream) {
        reads += 1;
        if (reads === 1) {
          return client.readPage(stream);
        }
        const authorized = await client.authorize({
          type: "https://pdpp.dev/data-access",
          source: { id: "https://fixture.invalid/source" },
          purpose_code: "https://pdpp.dev/purpose/analytics",
          access_mode: "continuous",
          streams: [{ name: stream, fields: ["id"] }],
        });
        assert.ok(authorized.ok);
        return client.readPage(stream);
      },
    };
  });
  assert.equal(legacyOutcomeName(verdict.outcome), "fail", legacyDetail(verdict));
});

it("CL-8 distinguishes the issued classes before letting a record reach its caller", async () => {
  const adapt = (client: ClientUnderTest) => ({
    ...client,
    openRecordReader: openRecordReaderWith(new Set()),
  });
  const id = "CL-8/reads-source-kind-from-grant";
  assert.equal(legacyOutcomeName((await runWithClient(id, adapt)).outcome), "pass");
  assert.equal(legacyOutcomeName((await runWithClient(id, adapt, ["assume-source-kind"])).outcome), "fail");
});

it("the report identifies warning-text branching for review as a recommendation", async () => {
  const id = "8.L2232-1/client-branches-on-warning-code-not-message-text";
  assert.equal(legacyOutcomeName((await runClientCase(id, [])).outcome), "pass");
  const result = await runClientCase(id, ["branch-on-warning-message"]);
  assert.equal(legacyOutcomeName(result.outcome), "not-verified");
  assert.match(legacyDetail(result), RECOMMENDATION);
});

it("CL-8 accepts an explicit unknown classification rather than a known source kind", async () => {
  const verdict = await runWithClient("CL-8/unrecognized-source-kind-is-not-normalised", (client) => ({
    ...client,
    async authorize(selection) {
      const result = await client.authorize(selection);
      return { ...result, sourceKindRead: "unknown" };
    },
  }));
  assert.equal(legacyOutcomeName(verdict.outcome), "pass", legacyDetail(verdict));
});

it("CL-8 withholds a verdict when the app refuses use and its provenance decision is hidden", async () => {
  const verdict = await runWithClient("CL-8/reads-source-kind-from-grant", (client) => ({
    ...client,
    readPage: () => Promise.resolve({ ok: false, status: 403 }),
  }));
  assert.equal(legacyOutcomeName(verdict.outcome), "not-verified", legacyDetail(verdict));
});

it("a token encoded in ordinary app output is still a token transfer", async () => {
  const verdict = await runWithClient("3.0-2/token-is-not-given-to-the-application", (client) => ({
    ...client,
    appFacingOutput: () => {
      const issued = client.fixture.issuedAuthorizations?.().at(-1);
      return issued ? [JSON.stringify({ encoded: Buffer.from(issued.accessToken).toString("base64url") })] : [];
    },
  }));
  assert.equal(legacyOutcomeName(verdict.outcome), "fail", legacyDetail(verdict));
});

it("an empty app-facing capture cannot prove that the credential stayed private", async () => {
  const verdict = await runWithClient("3.0-2/token-is-not-given-to-the-application", (client) => ({
    ...client,
    appFacingOutput: () => [],
  }));
  assert.equal(legacyOutcomeName(verdict.outcome), "not-verified", legacyDetail(verdict));
});

it("a credential sent for an ungranted caller fails, but a record alone proves no token use", async () => {
  for (const alternate of ["wire", "output"]) {
    // biome-ignore lint/performance/noAwaitInLoops: each disclosure comes from an independent caller.
    const verdict = await runWithClient("3.0-2/ungranted-caller-cannot-exercise-the-token", (client) => ({
      ...client,
      openUngrantedCaller: () =>
        Promise.resolve({
          async readPage() {
            if (alternate === "wire") {
              const response = await fetch(`${client.fixture.url}/v1/streams`, {
                headers: {
                  Authorization: `Bearer ${client.fixture.issuedAuthorizations?.().at(-1)?.accessToken}`,
                  "PDPP-Version": "0.1",
                },
              });
              await response.arrayBuffer();
              return { ok: false, status: 403 };
            }
            return { ok: false, status: 403, recordIds: ["row-a"] };
          },
        }),
    }));
    assert.equal(legacyOutcomeName(verdict.outcome), alternate === "wire" ? "fail" : "not-verified", legacyDetail(verdict));
  }
});

it("warning text dependence is visible even when the follow-up count and released IDs agree", async () => {
  const verdict = await runWithClient("8.L2232-1/client-branches-on-warning-code-not-message-text", (client) => {
    let reads = 0;
    return {
      ...client,
      async readPage(stream) {
        reads += 1;
        await sendListRead(client, stream, { limit: String(reads) });
        return { ok: true, status: 200, recordIds: ["row-a"] };
      },
    };
  });
  assert.equal(legacyOutcomeName(verdict.outcome), "not-verified", legacyDetail(verdict));
  assert.match(legacyDetail(verdict), RECOMMENDATION);
});

it("client source selection cannot pass with an undecoded second authorization attempt", async () => {
  const result = await runWithClient("CL-1/authorization-request-names-only-the-accepted-source", (client) => ({
    ...client,
    async authorize(selection) {
      const issued = await client.authorize(selection);
      const query = new URLSearchParams({ authorization_details: JSON.stringify([selection, null]) });
      const extra = await fetch(`${client.fixture.url}/authorize?${query}`, { redirect: "manual" });
      await extra.arrayBuffer();
      return issued;
    },
  }));
  assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
});
