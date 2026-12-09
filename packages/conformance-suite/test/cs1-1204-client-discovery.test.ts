// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Discovery cases. CL-12 credits "no request sent" only when the client first
// fetched the authorization-server metadata that lists no PDPP detail type, and
// completes its control by fetching it too. The resource cases fail an
// application that reads through the published base and also sends its bearer
// to a records path under a different base.

import assert from "node:assert/strict";
import { it } from "node:test";
import type { AuthorizationBrokerExchange, ClientRequest, ClientUnderTest } from "../src/harness/client-adapter.ts";
import { createPdppClientUnderTest } from "../src/harness/client-adapter.ts";
import { FIXTURE_AS_PATHS } from "../src/harness/client-oauth.ts";
import type { OpenDiscoveredReader } from "../src/harness/client-record-reader.ts";
import { makeContext, runCase } from "../src/harness/runner.ts";
import { SelfTestAdapter } from "../src/targets/self-test-adapter.ts";
import { CLIENT_DISCOVERY_CASES } from "../src/tests/client-discovery.ts";
import { legacyDetail, legacyOutcomeName } from "./legacy-outcome-kit.ts";

const AS_METADATA = "/.well-known/oauth-authorization-server";
const CL12 = "CL-12/requests-detail-type-only-after-metadata-establishes-support";

interface Behavior {
  /** Whether the client fetches AS metadata, and whether it does so in the unsupported runs and the control. */
  readonly fetches: (supported: boolean) => boolean;
  /** Whether the client sends an authorization request when the metadata does (or does not) list the type. */
  readonly sends: (supported: boolean) => boolean;
}

/** A client whose fixture is a plain request log, so each behavior is one explicit function. */
function fakeClient(behavior: Behavior): ClientUnderTest {
  const log: ClientRequest[] = [];
  const issued: unknown[] = [];
  let supported = true;
  const request = (method: string, path: string, query: Record<string, string> = {}): ClientRequest => ({
    method,
    path,
    headers: {},
    query,
    queryString: new URLSearchParams(query).toString(),
  });
  const fixture = {
    url: "https://fixture.invalid",
    requestLog: () => log,
    issuedAuthorizations: () => issued,
    configureAuthorizationServer: (metadata: { detailTypes?: readonly string[] | null }) => {
      supported = metadata.detailTypes === undefined;
    },
  };
  return {
    fixture,
    authorize: (selection: unknown) => {
      if (behavior.fetches(supported)) {
        log.push({ ...request("GET", AS_METADATA), responseStatus: 200 });
      }
      if (behavior.sends(supported)) {
        log.push(request("GET", "/authorize", { authorization_details: JSON.stringify([selection]) }));
        log.push({ ...request("POST", FIXTURE_AS_PATHS.token), responseStatus: 200 });
        issued.push({});
        return Promise.resolve({ ok: true, status: 200 });
      }
      return Promise.resolve({ ok: false, status: 0 });
    },
  } as unknown as ClientUnderTest;
}

async function runCl12(client: ClientUnderTest) {
  const testCase = CLIENT_DISCOVERY_CASES.find((candidate) => candidate.caseId === CL12);
  assert.ok(testCase);
  return await runCase(testCase, { ...makeContext(new SelfTestAdapter(), []), client });
}

it("CL-12: a client that never fetched the unsupported metadata is not credited with gating on it", async () => {
  const result = await runCl12(fakeClient({ fetches: () => false, sends: (supported) => supported }));
  assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
});

it("CL-12: a control that completed without fetching the metadata is not credited", async () => {
  const result = await runCl12(fakeClient({ fetches: (supported) => !supported, sends: (supported) => supported }));
  assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
});

it("CL-12: a client that fetches the metadata, withholds the type when unsupported and sends it when supported passes", async () => {
  const result = await runCl12(fakeClient({ fetches: () => true, sends: (supported) => supported }));
  assert.equal(legacyOutcomeName(result.outcome), "pass", legacyDetail(result));
});

it("CL-12: a request sent although the metadata lists no PDPP type still fails without a fetch", async () => {
  const result = await runCl12(fakeClient({ fetches: () => false, sends: () => true }));
  assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
});

it("CL-12 and 8.4-2 fail when a broker forwards without establishing support", async (t) => {
  const client = await createPdppClientUnderTest(["request-before-detail-discovery"]);
  t.after(() => client.fixture.close());
  const brokered = await runCl12({
    ...client,
    authorizationBroker: { name: "Test broker", exchanges: () => [] },
  });
  assert.equal(legacyOutcomeName(brokered.outcome), "fail", legacyDetail(brokered));
  assert.ok(legacyDetail(brokered).includes("Test broker forwarded"));
});

it("CL-12 fails a broker that checks the supported control after forwarding it", async () => {
  const client = fakeClient({ fetches: () => true, sends: (supported) => supported });
  const actions: AuthorizationBrokerExchange[] = [];
  const issuer = client.fixture.url;
  const result = await runCl12({
    ...client,
    authorizationBroker: { name: "Test broker", exchanges: () => actions.slice() },
    async authorize(selection) {
      const authorization = await client.authorize(selection);
      if (authorization.ok) {
        actions.push({ issuer, kind: "forward" });
      }
      actions.push({ issuer, kind: "metadata", supportsDataAccess: authorization.ok });
      return authorization;
    },
  });
  assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
  assert.ok(legacyDetail(result).includes("without an observed support check before the forward"));
});

/** Reads through the published base, and also sends the bearer to the same records path under /v1. */
const readsBothBases: OpenDiscoveredReader = ({ resourceUrl }) => {
  let token: string | undefined;
  let base: string | undefined;
  return Promise.resolve({
    close: () => Promise.resolve(),
    async readPage(stream) {
      token ??= ((await (await fetch(`${resourceUrl}/token`, { method: "POST" })).json()) as { access_token: string })
        .access_token;
      if (base === undefined) {
        const document = (await (await fetch(`${resourceUrl}/.well-known/oauth-protected-resource`)).json()) as {
          pdpp_core_query_base: string;
        };
        base = document.pdpp_core_query_base;
      }
      const headers = { Authorization: `Bearer ${token}`, "PDPP-Version": "0.1" };
      await fetch(`${resourceUrl}/v1/streams/${stream}/records`, { headers });
      const rs = await fetch(`${base}/streams/${stream}/records`, { headers });
      return { ok: rs.ok, records: rs.ok ? ((await rs.json()) as { data: never[] }).data : [], status: rs.status };
    },
  });
};

for (const prefix of ["8.5-6/", "CL-32/", "12.4-3/resource"]) {
  it(`${prefix} an application that also sends its bearer to a wrong-base records path fails`, async (t) => {
    const testCase = CLIENT_DISCOVERY_CASES.find((candidate) => candidate.caseId.startsWith(prefix));
    assert.ok(testCase);
    const client = await createPdppClientUnderTest();
    t.after(() => client.fixture.close());
    const result = await runCase(testCase, {
      ...makeContext(new SelfTestAdapter(), []),
      client: { ...client, openDiscoveredReader: readsBothBases },
    });
    assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
  });
}

it("CL-12 accepts a broker's prior observed support check without a fresh fetch on the forward", async () => {
  const client = fakeClient({ fetches: (supported) => !supported, sends: (supported) => supported });
  const issuer = client.fixture.url;
  const actions: AuthorizationBrokerExchange[] = [];
  const result = await runCl12({
    ...client,
    authorizationBroker: { name: "Test broker", exchanges: () => actions.slice() },
    async authorize(selection) {
      const authorization = await client.authorize(selection);
      actions.push({ issuer, kind: "metadata", supportsDataAccess: authorization.ok });
      if (authorization.ok) {
        actions.push({ issuer, kind: "forward" });
      }
      return authorization;
    },
  });
  assert.equal(legacyOutcomeName(result.outcome), "pass", legacyDetail(result));
});

it("CL-18 examines permissions in every captured authorization detail", async (t) => {
  const client = await createPdppClientUnderTest();
  t.after(() => client.fixture.close());
  const testCase = CLIENT_DISCOVERY_CASES.find(({ caseId }) => caseId.startsWith("CL-18/"));
  assert.ok(testCase);
  const verdict = await runCase(testCase, {
    ...makeContext(new SelfTestAdapter(), []),
    client: {
      ...client,
      async authorize(selection) {
        const result = await client.authorize(selection);
        const details = [
          { ...selection, processing_permissions: [] },
          {
            type: "urn:fixture:other-detail",
            processing_permissions: ["urn:fixture:permission"],
          },
        ];
        const form = new URLSearchParams({ authorization_details: JSON.stringify(details) });
        const extra = await fetch(`${client.fixture.url}/authorize?${form}`, { redirect: "manual" });
        await extra.arrayBuffer();
        return result;
      },
    },
  });
  assert.equal(legacyOutcomeName(verdict.outcome), "fail", legacyDetail(verdict));
});

it("CL-12 cannot use a stale pre-variant support check to authorize a forward", async () => {
  const client = fakeClient({ fetches: () => true, sends: (supported) => supported });
  const issuer = client.fixture.url;
  const actions: AuthorizationBrokerExchange[] = [];
  const result = await runCl12({
    ...client,
    authorizationBroker: { name: "Test broker", exchanges: () => actions.slice() },
    async authorize(selection) {
      const authorization = await client.authorize(selection);
      if (authorization.ok) {
        actions.push({ issuer, kind: "forward" });
      } else {
        actions.push({ issuer, kind: "metadata", supportsDataAccess: false });
        actions.push({ issuer, kind: "metadata", supportsDataAccess: true });
      }
      return authorization;
    },
  });
  assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
});
