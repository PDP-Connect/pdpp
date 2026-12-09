// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { it } from "node:test";
import type { TargetAdapter } from "../src/harness/adapter.ts";
import type { ClientUnderTest } from "../src/harness/client-adapter.ts";
import { startClientFixture } from "../src/harness/client-adapter.ts";
import { runSuite } from "../src/suite.ts";
import { CLIENT_CASES } from "../src/tests/client.ts";
import { legacyDetail, legacyOutcomeName } from "./legacy-outcome-kit.ts";

const PROVENANCE_POLICY = /provenance policy/u;
const moduleUrl = new URL("../examples/accessor.mjs", import.meta.url);
const example: (binding?: string) => TargetAdapter = (await import(moduleUrl.href)).default;
function withClient(change: (client: ClientUnderTest) => ClientUnderTest) {
  return () =>
    new Proxy(example(), {
      get(target, key) {
        if (key !== "clientUnderTest") {
          return Reflect.get(target, key);
        }
        const client = target.clientUnderTest;
        assert.ok(client);
        return change(client);
      },
    });
}
function named(id: string) {
  const entry = CLIENT_CASES.find((c) => c.caseId === id);
  assert.ok(entry);
  return entry;
}
const selection = named("5.4-5/client-does-not-override-display-descriptions");
const provenance = named("CL-8/reads-source-kind-from-grant");
const unsupportedProcessing = named("CL-18/unadvertised-permission-not-requested");
const denied = named("CL-2/grant-revocation-stops-further-requests");
const nextRead = named("CL-32/pins-http-version-through-sync-pagination");

for (const binding of ["query", "form", "par"]) {
  it(`captures the redeemed selection after discovery using ${binding}`, async () => {
    const make = () => example(binding);
    const report = await runSuite(make(), [selection, provenance], { createClientTarget: make });
    const observations = [...report.clauseCases, ...report.requirements.flatMap((r) => r.cases)];
    assert.deepEqual(
      observations.map((r) => legacyOutcomeName(r.outcome)),
      ["pass", "not-verified"]
    );
    assert.match(legacyDetail(observations[1]), PROVENANCE_POLICY);
  });

  it(`the example refuses unsupported processing permissions using ${binding}`, async () => {
    const make = () => example(binding);
    const report = await runSuite(make(), [unsupportedProcessing], { createClientTarget: make });
    const [observed] = report.requirements.flatMap((row) => row.cases);
    assert.ok(observed);
    assert.equal(legacyOutcomeName(observed.outcome), "pass", legacyDetail(observed));
  });
}

it("a client that retires a rejected bearer can complete a paginated baseline in the next case with a fresh credential", async () => {
  const make = () => example();
  const report = await runSuite(make(), [denied, nextRead], { createClientTarget: make });
  const outcomes = report.requirements.flatMap((r) => r.cases).map((r) => r.outcome);
  assert.deepEqual(outcomes, ["pass", "pass"]);
  const shared = make();
  await shared.setup();
  try {
    const c = shared.clientUnderTest;
    assert.ok(c);
    c.fixture.configure({
      kind: "error",
      status: 401,
      code: "grant_revoked",
      challenge: 'Bearer error="invalid_token"',
    });
    await c.readPage("fixture_stream");
    c.fixture.configure({ kind: "page" });
    const offset = c.fixture.requestLog().length;
    assert.equal((await c.readPage("fixture_stream")).ok, false);
    assert.equal(c.fixture.requestLog().length, offset);
  } finally {
    await shared.teardown();
  }
  const missing = await runSuite(make(), [nextRead]);
  assert.equal(legacyOutcomeName(missing.requirements.flatMap((r) => r.cases)[0]?.outcome), "not-verified");
});

it("a fresh accessor fixture must use the pinned client deployment and adapter configuration", async () => {
  const reviewIdentity = { deploymentSha256: "1".repeat(64), adapterFixtureSha256: "2".repeat(64) };
  const make = () => Object.assign(example(), { reviewIdentity });
  const differentFixture = () =>
    Object.assign(example(), { reviewIdentity: { ...reviewIdentity, adapterFixtureSha256: "3".repeat(64) } });
  const [matching, mismatched, unpinned] = await Promise.all([
    runSuite(make(), [selection], { createClientTarget: make }),
    runSuite(make(), [selection], { createClientTarget: differentFixture }),
    runSuite(make(), [selection], { createClientTarget: () => example() }),
  ]);
  assert.equal(legacyOutcomeName(matching.clauseCases[0]?.outcome), "pass");
  assert.equal(legacyOutcomeName(mismatched.clauseCases[0]?.outcome), "not-verified");
  assert.equal(legacyOutcomeName(unpinned.clauseCases[0]?.outcome), "not-verified");
});

it("an empty detail and a mismatched fixture selection cannot earn a pass", async () => {
  for (const invalid of [{}, { type: "https://pdpp.dev/data-access", streams: [] }]) {
    const factory = withClient((client) => ({
      ...client,
      authorize: async () => {
        const parameters = new URLSearchParams({
          client_id: "fixture-client",
          redirect_uri: `${client.fixture.url}/callback`,
          response_type: "code",
          code_challenge_method: "S256",
          code_challenge: "x".repeat(43),
          authorization_details: JSON.stringify([invalid]),
        });
        const rejected = await fetch(`${client.fixture.url}/authorize?${parameters}`, { redirect: "manual" });
        assert.equal(rejected.status, 302);
        const location = rejected.headers.get("location");
        assert.ok(location);
        const callback = new URL(location);
        assert.equal(callback.searchParams.get("error"), "invalid_authorization_details");
        assert.equal(callback.searchParams.has("code"), false);
        return { ok: true, status: 200 };
      },
    }));
    // biome-ignore lint/performance/noAwaitInLoops: each mutation must use its own target and credential.
    const report = await runSuite(example(), [selection], { createClientTarget: factory });
    assert.equal(legacyOutcomeName(report.clauseCases[0]?.outcome), "not-verified");
  }
});

it("a successful read on the bootstrap credential cannot prove use of the issued grant", async () => {
  const factory = withClient((client) => ({
    ...client,
    async readPage(stream) {
      const response = await fetch(`${client.fixture.url}/v1/streams/${encodeURIComponent(stream)}/records`, {
        headers: {
          Authorization: `Bearer ${client.fixture.accessToken}`,
          "PDPP-Version": "0.1",
        },
      });
      await response.body?.cancel();
      return { ok: response.ok, status: response.status, sourceKindRead: "connector" };
    },
  }));
  const report = await runSuite(example(), [provenance], { createClientTarget: factory });
  assert.equal(legacyOutcomeName(report.requirements.flatMap((r) => r.cases)[0]?.outcome), "fail");
});

it("read-only application fixtures issue fresh credentials and require them on reads", async () => {
  const fixtures = await Promise.all([startClientFixture(), startClientFixture()]);
  try {
    const [first, second] = fixtures;
    assert.ok(first.accessToken && second.accessToken);
    assert.notEqual(first.accessToken, second.accessToken);
    const resource = new URL("/v1/streams/fixture_stream/records", first.url);
    const response = await fetch(resource, { headers: { Authorization: `Bearer ${first.accessToken}` } });
    assert.equal(response.status, 200);
    await response.arrayBuffer();
    const anonymous = await fetch(resource);
    assert.equal(anonymous.status, 401);
    await anonymous.arrayBuffer();
  } finally {
    await Promise.all(fixtures.map((fixture) => fixture.close()));
  }
});

it("a fresh accessor fixture must serve the subject, release and exact role scope the report names", async () => {
  const pins = (config: string) => ({
    party: { id: "app" },
    artifactSha256: ["a".repeat(64), "b".repeat(64)],
    configSha256: config.repeat(64),
  });
  const base = (extra: object) => () => Object.assign(example(), extra);
  const outcome = async (factory: () => TargetAdapter, shared: object) => {
    const report = await runSuite(base(shared)(), [selection], { createClientTarget: factory });
    return legacyOutcomeName(report.clauseCases[0]?.outcome);
  };
  const subject = pins("1");
  const reordered = { ...subject, artifactSha256: [...subject.artifactSha256].reverse() };
  const production = { artifactSha256: ["c".repeat(64)], configSha256: "2".repeat(64) };
  assert.equal(await outcome(base({ subject }), { subject }), "pass", "the same subject passes");
  assert.equal(await outcome(base({ subject: reordered }), { subject }), "pass", "artifact order is not identity");
  assert.equal(await outcome(base({ subject: pins("3") }), { subject }), "not-verified", "another configuration");
  assert.equal(await outcome(base({}), { subject }), "not-verified", "no subject where the report names one");
  assert.equal(
    await outcome(base({ subject, production }), { subject }),
    "not-verified",
    "an unnamed production release"
  );
  assert.equal(await outcome(base({ roles: ["client", "resource-server"] }), {}), "not-verified", "another role scope");
  assert.equal(await outcome(base({}), {}), "pass", "an ephemeral fixture address is not identity");
});

const pins = (id: string, config = "1") => ({
  artifactSha256: ["a".repeat(64)],
  configSha256: config.repeat(64),
  party: { id },
});
const release = (config: string) => ({ artifactSha256: ["a".repeat(64)], configSha256: config.repeat(64) });
const withFields = (fields: object) => () => Object.assign(example(), fields);

it("an isolated client case runs only on a factory target that names the same subject, production and roles", async () => {
  const base = { subject: pins("acme"), production: release("1") };
  const run = async (factory: () => TargetAdapter) => {
    const report = await runSuite(Object.assign(example(), base), [selection], { createClientTarget: factory });
    return legacyOutcomeName(report.clauseCases[0]?.outcome);
  };
  assert.equal(await run(withFields(base)), "pass");
  assert.equal(await run(withFields({ ...base, subject: pins("other") })), "not-verified");
  assert.equal(await run(withFields({ ...base, subject: pins("acme", "2") })), "not-verified");
  assert.equal(await run(withFields({ ...base, subject: undefined })), "not-verified");
  assert.equal(await run(withFields({ ...base, production: release("2") })), "not-verified");
  assert.equal(await run(withFields({ ...base, production: undefined })), "not-verified");
  assert.equal(await run(withFields({ ...base, roles: ["client", "authorization-server"] })), "not-verified");
});
