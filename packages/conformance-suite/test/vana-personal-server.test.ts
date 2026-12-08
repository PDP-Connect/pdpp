// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { MissingFamilyInput, runFamilyAssertions, runFamilyCase } from "../src/harness/runner.ts";
import { assessFamilies } from "../src/suite.ts";
import { resolvePlaceholders, vanaTargetFromConfig } from "../src/targets/vana-personal-server.ts";
import type { VanaFamilyConfig } from "../src/targets/vana-ps-families.ts";
import { VANA_DECLARATION_INPUT, vanaFamilies, vanaFamiliesWithSetup } from "../src/targets/vana-ps-families.ts";
import { FAMILY_CASES } from "../src/tests/family-registry.ts";
import { TOKEN_LIFECYCLE_CASES } from "../src/tests/token-family.ts";

const placeholder = (name: string) => `$\u007b${name}}`;
const SET_NOT_SET = /Set NOT_SET/u;

const config: VanaFamilyConfig = {
  baseUrl: "http://ps.test",
  clientId: "music_recommendations",
  redirectUri: "https://app.example.com/callback",
  operatorToken: "operator-secret",
  ownerBootstrapToken: "boot-secret",
  purposeCode: "https://pdpp.dev/purpose/personalization",
  sourceId: "https://registry.pdpp.dev/connectors/spotify",
  stream: { name: "top_artists", fields: ["id", "name"] },
};

interface Call {
  readonly body: string;
  readonly headers: Headers;
  readonly method: string;
  readonly url: string;
}

/** A fake server: records every call and answers by route. */
function fakeServer(answer: (call: Call) => Response) {
  const calls: Call[] = [];
  const http = ((input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const request = new Request(input, init);
    return request.text().then((body) => {
      const call = { url: request.url, method: request.method, headers: request.headers, body };
      calls.push(call);
      return answer(call);
    });
  }) as typeof fetch;
  return { calls, http };
}

const json = (body: unknown, status = 200) => Response.json(body, { status });

test("introspection mints an owner bearer from the boot credential, then asks the co-located route", async () => {
  const { calls, http } = fakeServer((call) =>
    call.url.endsWith("/pdpp/v1/owner/token") ? json({ access_token: "owner-bearer" }) : json({ active: true })
  );
  const { tokens } = vanaFamilies(config, http);
  assert.deepEqual(await tokens?.introspect("client-token"), { active: true });
  assert.equal(calls[0]?.headers.get("authorization"), "Bearer boot-secret");
  assert.equal(calls[1]?.url, "http://ps.test/pdpp/v1/introspect");
  assert.equal(calls[1]?.headers.get("authorization"), "Bearer owner-bearer");
  assert.equal(new URLSearchParams(calls[1]?.body).get("token"), "client-token");
});

test("an owner credential the server refuses is a named missing input, not an inactive token", async () => {
  const { http } = fakeServer(() => json({ error: "invalid_token" }, 401));
  const { tokens } = vanaFamilies(config, http);
  await assert.rejects(tokens?.introspect("t") ?? Promise.reject(new Error("no tokens family")), MissingFamilyInput);
});

test("the token family reads with the token over the server's own stream route and names the ordinary selection", async () => {
  const { calls, http } = fakeServer(() => json({ data: [] }));
  const { tokens } = vanaFamilies(config, http);
  assert.ok(tokens);
  await tokens.read("client-token");
  assert.equal(calls[0]?.url, "http://ps.test/v1/streams/top_artists/records?limit=1");
  assert.equal(calls[0]?.headers.get("authorization"), "Bearer client-token");
  assert.equal(calls[0]?.headers.get("PDPP-Version"), "0.1");
  assert.equal(tokens.metadataUrl, "http://ps.test/.well-known/oauth-authorization-server/pdpp/v1");
  assert.deepEqual(tokens.ordinaryDetail, {
    type: "https://pdpp.dev/data-access",
    source: { id: "https://registry.pdpp.dev/connectors/spotify" },
    purpose_code: "https://pdpp.dev/purpose/personalization",
    access_mode: "continuous",
    streams: [{ name: "top_artists", fields: ["id", "name"] }],
  });
});

test("the token family gets a callback through the server's owner review for that transaction", async () => {
  const callback = `${config.redirectUri}?code=synthetic-code&state=synthetic-state`;
  const { calls, http } = fakeServer(({ method, url }) => {
    switch (`${method} ${new URL(url).pathname}`) {
      case "POST /pdpp/v1/owner/token":
        return json({ access_token: "owner-bearer" });
      case "POST /pdpp/v1/authorize":
        return json({ session_id: "synthetic-session" }, 201);
      case "GET /pdpp/v1/authorize/synthetic-session/review":
        return json({ review: { review_digest: "server-review" } });
      case "POST /pdpp/v1/authorize/synthetic-session/approve":
        return json({ redirect_uri: callback });
      default:
        return json({ error: "not_found" }, 404);
    }
  });
  const { tokens } = vanaFamilies(config, http);
  assert.ok(tokens?.approve);
  const authorization = new URL("/pdpp/v1/authorize", config.baseUrl);
  const parameters = {
    client_id: config.clientId,
    redirect_uri: config.redirectUri,
    response_type: "code",
    state: "synthetic-state",
    code_challenge: "synthetic-challenge",
    code_challenge_method: "S256",
  };
  authorization.search = new URLSearchParams({
    ...parameters,
    authorization_details: JSON.stringify([tokens.ordinaryDetail]),
  }).toString();
  assert.equal(await tokens.approve(authorization.href), callback);
  const at = (route: string) => calls.filter(({ method, url }) => `${method} ${new URL(url).pathname}` === route);
  assert.deepEqual(JSON.parse(at("POST /pdpp/v1/authorize")[0]?.body ?? ""), {
    ...parameters,
    authorization_details: [tokens.ordinaryDetail],
  });
  assert.equal(at("GET /pdpp/v1/authorize/synthetic-session/review").length, 1);
  assert.deepEqual(JSON.parse(at("POST /pdpp/v1/authorize/synthetic-session/approve")[0]?.body ?? ""), {
    review_digest: "server-review",
  });
  assert.ok(
    calls
      .filter(({ url }) => !url.endsWith("/owner/token"))
      .every(({ headers }) => headers.get("authorization") === "Bearer owner-bearer")
  );
  assert.equal(tokens.legacyGrantIdForSetup?.({ grant_id: "issued-id" }), "issued-id");
  assert.equal(tokens.legacyGrantIdForSetup?.({ grant_id: 7 }), undefined);
  assert.equal(calls.filter(({ url }) => !url.endsWith("/owner/token")).length, 3);
});

test("declaration admission posts the operator credential and maps the server's decision", async () => {
  const { calls, http } = fakeServer((call) =>
    call.body.includes("bad")
      ? json({ error: "invalid_document", error_description: "invalid" }, 400)
      : json({
          source_id: "https://source.example",
          source_kind: "connector",
          version: "r1",
          digest: createHash("sha256").update(call.body).digest("hex"),
          streams: ["items"],
        })
  );
  const registry = vanaFamilies(config, http).authorization?.declarations;
  assert.ok(registry);
  assert.equal(await registry.admit({ declaration_version: "r1" }), "accepted");
  assert.equal(await registry.admit({ declaration_version: "bad" }), "rejected");
  assert.equal(calls[0]?.url, "http://ps.test/pdpp/declarations");
  assert.equal(calls[0]?.headers.get("authorization"), "Bearer operator-secret");
  assert.equal(calls[0]?.body, JSON.stringify({ declaration_version: "r1" }));
});

test("only a structured refusal of the document is a declaration refusal; any other answer is missing input", async () => {
  const answers: readonly [number, unknown][] = [
    [401, { error: "invalid_token" }],
    [403, { error: "forbidden" }],
    [404, { error: "not_found" }],
    [405, { error: "method_not_allowed" }],
    [429, { error: "rate_limited" }],
    [500, { error: "server_error" }],
    [502, {}],
    [400, undefined],
    [400, {}],
  ];
  await Promise.all(
    answers.map(async ([status, body]) => {
      const { http } = fakeServer(() => json(body ?? {}, status));
      const registry = vanaFamilies(config, http).authorization?.declarations;
      assert.ok(registry);
      await assert.rejects(registry.admit({ declaration_version: "bad" }), MissingFamilyInput, `HTTP ${status}`);
    })
  );
  const { http } = fakeServer(() => json({ error: "declaration_equivocation" }, 409));
  const admit = vanaFamilies(config, http).authorization?.declarations?.admit;
  assert.ok(admit);
  await assert.rejects(admit({}), MissingFamilyInput, "a conflict status alone does not establish document refusal");
});

test("controls the server lacks stay named missing inputs rather than guesses", async () => {
  const { http } = fakeServer(() => json({}));
  const { authorization } = vanaFamilies(config, http);
  assert.ok(authorization?.declarations);
  await assert.rejects(authorization.declarations.read("s", "r"), MissingFamilyInput);
  await assert.rejects(authorization.declarations.admit({}, "https://other.example"), MissingFamilyInput);
  // The owner review is supplied; no eligibility, identity or state control is, because the server has none.
  assert.equal(typeof authorization.review, "function");
  assert.equal(authorization.controls, undefined);
});

test("no operator credential means no declaration admission control", () => {
  const { operatorToken: _omitted, ...withoutOperator } = config;
  assert.equal(vanaFamilies(withoutOperator).authorization?.declarations, undefined);
});

test("the families are offered, the source declaration only to name it missing", () => {
  const offered = vanaFamilies(config);
  assert.deepEqual(
    Object.keys(offered).sort((a, b) => a.localeCompare(b)),
    ["authorization", "resources", "sourceArtifacts", "tokens"]
  );
  // Owner revocation is the only token control the server has a route for.
  assert.deepEqual(Object.keys(offered.tokens?.controls ?? {}), ["endGrant"]);
});

test("every token case reads Not verified with a named input when the server lacks the control", async () => {
  const { http } = fakeServer(() => json({}));
  const families = vanaFamilies(config, http);
  const results = await Promise.all(TOKEN_LIFECYCLE_CASES.map((testCase) => runFamilyCase(testCase, { families })));
  for (const result of results) {
    assert.equal(result.outcome, "not-verified", JSON.stringify(result));
    assert.ok("missingInput" in result && result.missingInput.length > 0, JSON.stringify(result));
  }
});

test("environment placeholders resolve, and a missing one is an error", () => {
  assert.deepEqual(resolvePlaceholders({ a: [placeholder("X_TOKEN")], b: "plain" }, { X_TOKEN: "v" }), {
    a: ["v"],
    b: "plain",
  });
  assert.throws(() => resolvePlaceholders(placeholder("NOT_SET"), {}), SET_NOT_SET);
});

test("the standard command loads the committed target configuration and reads its role", () => {
  const scratch = mkdtempSync(join(tmpdir(), "pdpp-vana-target-"));
  try {
    const run = spawnSync(
      process.execPath,
      [
        "--import",
        "tsx",
        new URL("../src/cli.ts", import.meta.url).pathname,
        "--target",
        new URL("../targets/vana-personal-server.json", import.meta.url).pathname,
        "--check-target",
        "resource-server",
      ],
      {
        encoding: "utf8",
        env: {
          ...process.env,
          PDPP_VANA_BASE_URL: "http://127.0.0.1:8420",
          PDPP_VANA_TARGET_VERSION: "abc123",
          PDPP_VANA_OWNER_TOKEN: "owner",
          PDPP_VANA_OPERATOR_TOKEN: "operator",
          PDPP_VANA_BLOB_ID: "blob",
          PDPP_VANA_OUT_OF_GRANT_BLOB_ID: "other",
          PDPP_VANA_BLOB_SHA256: "0".repeat(64),
          PDPP_VANA_BLOB_SIZE: "1",
        },
      }
    );
    assert.equal(run.status, 0, `${run.stdout}${run.stderr}`);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
});

test("a target that supplies its source declaration is assessed on the source-declaration records", async () => {
  const subject = { targetId: "t", targetVersion: "v" };
  const without = await assessFamilies({ ...subject, families: {} }, ["resource-server"]);
  const supplied = await assessFamilies(
    {
      ...subject,
      families: { sourceArtifacts: { kind: "sourceArtifacts", limits: [], declaration: { streams: [] } } },
    },
    ["resource-server"]
  );
  const scoped = (report: typeof without) =>
    report.records.filter(({ record }) => record.role === "source-declaration");
  assert.equal(scoped(without).length, 0);
  assert.ok(scoped(supplied).length > 0);
});

test("the committed target configuration loads as an adapter that supplies the families", () => {
  const scratch = mkdtempSync(join(tmpdir(), "pdpp-vana-config-"));
  try {
    const path = new URL("../targets/vana-personal-server.json", import.meta.url).pathname;
    const env = {
      PDPP_VANA_BASE_URL: "http://127.0.0.1:8420",
      PDPP_VANA_TARGET_VERSION: "abc123",
      PDPP_VANA_OWNER_TOKEN: "owner",
      PDPP_VANA_OPERATOR_TOKEN: "operator",
      PDPP_VANA_BLOB_ID: "blob",
      PDPP_VANA_OUT_OF_GRANT_BLOB_ID: "other",
      PDPP_VANA_BLOB_SHA256: "0".repeat(64),
      PDPP_VANA_BLOB_SIZE: "1",
    };
    const previous = { ...process.env };
    Object.assign(process.env, env);
    try {
      const adapter = vanaTargetFromConfig(JSON.parse(readFileSync(path, "utf8")), path);
      assert.deepEqual(adapter?.roles, ["resource-server", "authorization-server"]);
      assert.deepEqual(
        Object.keys(adapter?.families ?? {}).sort((a, b) => a.localeCompare(b)),
        ["authorization", "resources", "sourceArtifacts", "tokens"]
      );
      assert.equal(vanaTargetFromConfig({ kind: "http" }, path), undefined);
    } finally {
      process.env = previous;
    }
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
});

test("the resources family uses its own source even when the target config names another", async () => {
  const sources: string[] = [];
  const { prepare } = vanaFamiliesWithSetup(config, (url, init) => {
    const target = String(url);
    if (target.endsWith("/pdpp/v1/owner/token")) {
      return Promise.resolve(Response.json({ access_token: "owner" }));
    }
    if (target.endsWith("/pdpp/v1/authorize")) {
      const body = JSON.parse(String(init?.body)) as { authorization_details: { source: { id: string } }[] };
      sources.push(body.authorization_details[0]?.source.id ?? "");
    }
    return Promise.resolve(new Response("{}", { status: 400 }));
  });
  await assert.rejects(prepare(), MissingFamilyInput);
  // The authorization cases' selection fixture is seeded first, under its own synthetic source.
  assert.deepEqual(sources, [
    "https://pdpp-conformance.invalid/source/selection",
    "https://registry.pdpp.dev/connectors/conformance-notes",
  ]);
});

test("a declaration admission the server did not judge is a missing input, not a refusal", async () => {
  const answers = [
    [401, { error: "invalid_token" }],
    [403, { error: "forbidden" }],
    [404, { error: "not_found" }],
    [500, { error: "server_error" }],
    [502, undefined],
  ] as const;
  await Promise.all(
    answers.map(async ([status, body]) => {
      const { http } = fakeServer(() =>
        body === undefined ? new Response("bad gateway", { status }) : json(body, status)
      );
      const registry = vanaFamilies(config, http).authorization?.declarations;
      assert.ok(registry);
      await assert.rejects(registry.admit({ declaration_version: "bad" }), MissingFamilyInput, `status ${status}`);
    })
  );
});

test("a declaration refusal needs a structured 4xx document error body", async () => {
  const { http } = fakeServer(() => new Response("<html>nope</html>", { status: 400 }));
  const registry = vanaFamilies(config, http).authorization?.declarations;
  assert.ok(registry);
  await assert.rejects(registry.admit({ declaration_version: "bad" }), MissingFamilyInput);
});

test("an introspection the server refused is a missing input, not an observed token state", async () => {
  await Promise.all(
    [401, 404, 500].map(async (status) => {
      const { http } = fakeServer((call) =>
        call.url.endsWith("/pdpp/v1/owner/token")
          ? json({ access_token: "owner-bearer" })
          : json({ error: "x" }, status)
      );
      const { tokens } = vanaFamilies(config, http);
      await assert.rejects(
        tokens?.introspect("t") ?? Promise.reject(new Error("no tokens family")),
        MissingFamilyInput
      );
    })
  );
});

test("the source-declaration records name the publisher's declaration as missing, never the launcher's fixture", async () => {
  const { sourceArtifacts } = vanaFamilies(config);
  assert.ok(sourceArtifacts);
  const results = (
    await Promise.all(
      (FAMILY_CASES.sourceArtifacts ?? []).map((testCase) =>
        runFamilyAssertions(testCase, { families: { sourceArtifacts } })
      )
    )
  ).flat();
  // The 8 records the run once passed on the launcher's own file name the publisher's declaration instead.
  const judged = ["4.6-3", "4.6-4", "5.3-3", "5.3-5", "5.R798-1", "5.R798-4", "5.R875-1", "5.4-1"];
  for (const record of judged) {
    assert.ok(
      results.some(({ caseId }) => caseId.startsWith(`${record}/`)),
      record
    );
  }
  for (const result of results) {
    assert.equal(result.outcome, "not-verified", JSON.stringify(result));
  }
  assert.ok(
    results
      .filter(({ caseId }) => judged.some((record) => caseId.startsWith(`${record}/`)))
      .every((result) => result.outcome === "not-verified" && result.missingInput === VANA_DECLARATION_INPUT)
  );
});
