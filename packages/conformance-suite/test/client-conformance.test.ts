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
import { PreconditionFailed } from "../src/harness/adapter.ts";
import type { ClientDefect, ClientUnderTest, CoreClientFixture } from "../src/harness/client-adapter.ts";
import { createPdppClientUnderTest } from "../src/harness/client-adapter.ts";
import { makeContext, runCase } from "../src/harness/runner.ts";
import { ReferenceTargetAdapter } from "../src/targets/reference-adapter.ts";
import { CLIENT_CASES } from "../src/tests/client.ts";
import { CLIENT_DISCRIMINATION_MATRIX } from "./fixtures/proof-registry.ts";

const CURSOR_VALUE = /eyJjdXJzb3IiOi|constructed-by-client/u;

function caseById(caseId: string) {
  const conformanceCase = CLIENT_CASES.find((candidate) => candidate.caseId === caseId);
  assert.ok(conformanceCase, `No client case with id ${caseId}`);
  return conformanceCase;
}

async function runClientCase(caseId: string, defects: readonly ClientDefect[]) {
  const client = await createPdppClientUnderTest(defects);
  const target = new ReferenceTargetAdapter();
  try {
    return await runCase(caseById(caseId), { ...makeContext(target, []), client });
  } finally {
    await client.fixture.close();
  }
}

it("CL-3 records the completed exchange without exposing either cursor", async () => {
  const id = "CL-3/forwards-cursors-as-opaque-values";
  const clean = await runClientCase(id, []);
  assert.equal(clean.outcome, "pass", clean.detail ?? "(no detail)");
  assert.equal(clean.evidence?.length, 2);
  assert.ok(JSON.stringify(clean.evidence).includes("issued cursor was forwarded unchanged"));
  assert.doesNotMatch(JSON.stringify(clean), CURSOR_VALUE);
  const bad = await runClientCase(id, ["construct-cursor"]);
  assert.equal(bad.outcome, "fail", bad.detail ?? "(no detail)");
  assert.doesNotMatch(JSON.stringify(bad), CURSOR_VALUE);
});

it("CL-32 fails a decoded seeded read missing its known record and leaves an undecoded read unverified", async () => {
  const assertReadOutcome = async (
    readResult: { ok: boolean; status: number; recordIds?: readonly string[] },
    expected: "fail" | "not-verified",
    surfacesPeerOutcome = false
  ) => {
    const client = await createPdppClientUnderTest();
    try {
      const result = await runCase(caseById("CL-32/pins-http-version-on-record-read"), {
        ...makeContext(new ReferenceTargetAdapter(), []),
        client: {
          ...client,
          surfacesPeerOutcome,
          readPage: async (stream) => {
            await client.readPage(stream);
            return readResult;
          },
        },
      });
      assert.equal(result.outcome, expected, JSON.stringify(result));
    } finally {
      await client.fixture.close();
    }
  };
  await assertReadOutcome({ ok: true, status: 200, recordIds: [] }, "fail");
  await assertReadOutcome({ ok: true, status: 200, recordIds: ["unrelated"] }, "fail");
  await assertReadOutcome({ ok: false, status: 200 }, "not-verified");
  await assertReadOutcome({ ok: true, status: 200 }, "not-verified");
  await assertReadOutcome({ ok: false, status: 500 }, "not-verified", true);
});

it("CL-32 reports an observed missing version header even when the seeded page is undecodable", async () => {
  const client = await createPdppClientUnderTest(["omit-http-version"]);
  const target = new ReferenceTargetAdapter();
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
    assert.equal(result.outcome, "fail", result.detail ?? "");
  } finally {
    await client.fixture.close();
  }
});

describe("client cases pass against the synthetic client adapter and fail injected defects", () => {
  for (const { caseId, defect } of CLIENT_DISCRIMINATION_MATRIX) {
    it(`${caseId} has a discriminating receipt for ${defect}`, async () => {
      const clean = await runClientCase(caseId, []);
      assert.equal(clean.outcome, "pass", `${caseId} clean run: ${clean.detail ?? "(no detail)"}`);

      const violating = await runClientCase(caseId, [defect]);
      assert.equal(
        violating.outcome,
        "fail",
        `${caseId} accepted injected defect ${defect}; observed: ${violating.detail ?? "(no detail)"}`
      );
      assert.ok(violating.detail, `${caseId} failed without reviewable receipt detail`);
    });
  }
});

it("CL-7 allows an HTTP fallback that discards malformed identifiers", async () => {
  const client = await createPdppClientUnderTest();
  try {
    const result = await runCase(caseById("CL-7/unknown-error-identifiers-do-not-break-parser"), {
      ...makeContext(new ReferenceTargetAdapter(), []),
      client: {
        ...client,
        readPage: async (stream) => {
          const observed = await client.readPage(stream);
          return { ok: observed.ok, status: observed.status };
        },
      },
    });
    assert.equal(result.outcome, "pass", result.detail ?? "(no detail)");
  } finally {
    await client.fixture.close();
  }
});

it("CL-8 keeps a bare absence claim unverified for both provenance cases", async () => {
  const client = await createPdppClientUnderTest([], { declaresProvenancePolicy: false });
  const target = new ReferenceTargetAdapter();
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
      assert.equal(result.outcome, "not-verified", id);
      assert.ok(result.detail?.includes("independent evidence"), id);
      assert.equal(result.applicability, undefined);
    }
  } finally {
    await client.fixture.close();
  }
});

it("CL-1/selected-view-uri-is-sent-as-an-opaque-identifier is unresolved for an application that cannot select by view", async () => {
  const client = await createPdppClientUnderTest([], { selectsByView: false });
  const target = new ReferenceTargetAdapter();
  try {
    const result = await runCase(caseById("CL-1/selected-view-uri-is-sent-as-an-opaque-identifier"), {
      ...makeContext(target, []),
      client,
    });
    assert.equal(result.outcome, "not-verified", result.detail ?? "(no detail)");
  } finally {
    await client.fixture.close();
  }
});

it("CL-1/selected-view-uri-is-sent-as-an-opaque-identifier passes when every identifier reaches the fixture unchanged", async () => {
  const client = await createPdppClientUnderTest();
  const target = new ReferenceTargetAdapter();
  try {
    const result = await runCase(caseById("CL-1/selected-view-uri-is-sent-as-an-opaque-identifier"), {
      ...makeContext(target, []),
      client,
    });
    assert.equal(result.outcome, "pass", result.detail ?? "(no detail)");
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
      ...makeContext(new ReferenceTargetAdapter(), []),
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
    assert.equal(clean.outcome, "pass", clean.detail ?? "(no detail)");
    const tampered = await runOverOtherShape(via, true);
    assert.equal(tampered.outcome, "fail", tampered.detail ?? "(no detail)");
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
      ...makeContext(new ReferenceTargetAdapter(), []),
      client: {
        ...client,
        readPage: async (stream) => {
          await client.readPage(stream);
          return client.readPage(stream);
        },
      },
    });
    assert.equal(result.outcome, "pass", result.detail ?? "(no detail)");
  } finally {
    await client.fixture.close();
  }
});

describe("a client with no sync session is judged on the pagination it can run", () => {
  const WITHOUT_SYNC = new PreconditionFailed("A Stream Sync client: this client forwards its caller's cursor.");
  const noSync = (client: ClientUnderTest): ClientUnderTest => ({
    ...client,
    syncAgain: () => Promise.reject(WITHOUT_SYNC),
    syncOnce: () => Promise.reject(WITHOUT_SYNC),
  });
  const run = async (caseId: string, defects: readonly ClientDefect[]) => {
    const client = await createPdppClientUnderTest(defects);
    try {
      return await runCase(caseById(caseId), {
        ...makeContext(new ReferenceTargetAdapter(), []),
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
      assert.equal(result.outcome, "pass", `${caseId}: ${result.detail ?? "(no detail)"}`);
    }
  });

  it("still fails a client that drops the version on the cursor read, repeats it, or sends it in a trailer", async () => {
    assert.equal((await run(PAGINATION, ["omit-version-on-continuation"])).outcome, "fail");
    assert.equal((await run(FIELD_LINES, ["repeat-version-header"])).outcome, "fail");
    assert.equal((await run(FIELD_LINES, ["version-in-trailer"])).outcome, "fail");
  });
});
