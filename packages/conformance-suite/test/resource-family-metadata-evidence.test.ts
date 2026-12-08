// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { runFamilyAssertions } from "../src/harness/runner.ts";
import { startResourceStandIn } from "../src/harness/standins/resources.ts";
import { RESOURCE_CASES } from "../src/tests/resource-family.ts";
import { object, rows } from "../src/tests/resource-family-kit.ts";
import { behind, json, parsed } from "./fixtures/resource-front.ts";

test("client stream metadata follows the sort field the grant actually froze", async () => {
  const probe = RESOURCE_CASES.find(({ caseId }) => caseId.startsWith("RS-15a/"));
  assert.ok(probe);
  await behind(
    (peer) => ({
      edit: ({ url }, answer) => {
        if (!url.pathname.endsWith(`/streams/${peer.fixture.cast.streams.primary}`) || answer.status !== 200) {
          return answer;
        }
        const { sort_field: _omitted, ...body } = parsed(answer);
        return json(answer, body);
      },
    }),
    async (family) => {
      const resources = {
        ...family,
        grant: async (selection: Parameters<typeof family.grant>[0]) => {
          const grant = await family.grant(selection);
          const raw = object(grant.issuedGrant);
          return {
            ...grant,
            issuedGrant: {
              ...raw,
              streams: rows(raw.streams).map((entry) => {
                const { sort_field: _omitted, ...stream } = object(entry);
                return stream;
              }),
            },
          };
        },
      };
      const results = await runFamilyAssertions(probe, { families: { resources } });
      assert.equal(results.find(({ caseId }) => caseId.endsWith("@8.L2110b"))?.outcome, "pass");
    }
  );
});

test("the advertised Core query base may be a root-relative path", async () => {
  const probe = RESOURCE_CASES.find(({ caseId }) => caseId.endsWith("/metadata-names-issuer-and-query-base"));
  assert.ok(probe);
  await behind(
    {
      edit: ({ url }, answer) =>
        url.pathname === "/.well-known/oauth-protected-resource"
          ? json(answer, { ...parsed(answer), pdpp_core_query_base: "/v1/" })
          : answer,
    },
    async (family) => {
      const results = await runFamilyAssertions(probe, { families: { resources: family } });
      assert.equal(results.find(({ caseId }) => caseId.endsWith("@8.L2044a"))?.outcome, "pass");
    }
  );
});

test("a published issuer is verified independently of the missing Core query base", async () => {
  const peer = await startResourceStandIn();
  const nativeFetch = globalThis.fetch;
  globalThis.fetch = (input, init) => {
    const request = new Request(input, init);
    if (new URL(request.url).pathname === "/.well-known/oauth-protected-resource") {
      return Promise.resolve(
        request.headers.has("PDPP-Version")
          ? Response.json({ error: { code: "unsupported_version", type: "invalid_request_error" } }, { status: 400 })
          : Response.json({ authorization_servers: ["https://issuer.example"] })
      );
    }
    return nativeFetch(input, init);
  };
  try {
    const probe = RESOURCE_CASES.find(({ caseId }) => caseId.endsWith("/metadata-names-issuer-and-query-base"));
    assert.ok(probe);
    const result = await runFamilyAssertions(probe, { families: { resources: peer } });
    assert.equal(result.find(({ caseId }) => caseId.endsWith("@8.L2054a"))?.outcome, "pass");
    assert.equal(result.find(({ caseId }) => caseId.endsWith("@8.L2044a"))?.outcome, "fail");
  } finally {
    globalThis.fetch = nativeFetch;
    await peer.close();
  }
});

test("protected metadata can publish a root-relative Core query base", async (t) => {
  const peer = await startResourceStandIn();
  const nativeFetch = globalThis.fetch;
  const paths: string[] = [];
  const send: typeof fetch = (input, init) => {
    const request = new Request(input, init);
    const path = new URL(request.url).pathname;
    paths.push(path);
    return path === "/.well-known/oauth-protected-resource"
      ? Promise.resolve(
          Response.json({ authorization_servers: ["https://issuer.example"], pdpp_core_query_base: "/v1" })
        )
      : nativeFetch(input, init);
  };
  t.mock.method(globalThis, "fetch", send);
  try {
    const probe = RESOURCE_CASES.find(({ caseId }) => caseId.endsWith("/metadata-names-issuer-and-query-base"));
    assert.ok(probe);
    const result = await runFamilyAssertions(probe, { families: { resources: peer } });
    assert.equal(result.find(({ caseId }) => caseId.endsWith("@8.L2044a"))?.outcome, "pass");
    assert.ok(paths.includes("/v1/streams"));
  } finally {
    await peer.close();
  }
});

test("a refusal to select Core does not act as a missing header on a 401 challenge", async () => {
  const peer = await startResourceStandIn();
  const nativeFetch = globalThis.fetch;
  globalThis.fetch = (input, init) => {
    const request = new Request(input, init);
    if (request.url === peer.protectedUrl && request.headers.get("PDPP-Version") === "0.1") {
      return Promise.resolve(Response.json({ error: { code: "unsupported_version" } }, { status: 400 }));
    }
    return nativeFetch(input, init);
  };
  try {
    const probe = RESOURCE_CASES.find(({ caseId }) => caseId.endsWith("/protected-resource-metadata-and-challenge"));
    assert.ok(probe);
    const result = await runFamilyAssertions(probe, { families: { resources: peer } });
    const identity = result.find(({ caseId }) => caseId.endsWith("@8.L2038a"));
    const challenge = result.find(({ caseId }) => caseId.endsWith("@8.L2036a"));
    assert.equal(identity?.outcome, "pass");
    assert.equal(challenge?.outcome, "not-verified");
    assert.ok(challenge.missingInput.includes("Core HTTP 0.1"));
  } finally {
    globalThis.fetch = nativeFetch;
    await peer.close();
  }
});
