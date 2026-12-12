// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Proof for the resource-discovery client cases. The reader below is a
// synthetic application written for this suite, not a shipped client. A clean
// run shows the case can pass; each seeded defect changes one behavior and
// must fail the same case. Without the hook every case is a skip.

import assert from "node:assert/strict";
import { it } from "node:test";
import { createPdppClientUnderTest } from "../src/harness/client-adapter.ts";
import type { OpenIssuerBoundClient } from "../src/harness/client-issuer.ts";
import type { OpenDiscoveredReader } from "../src/harness/client-record-reader.ts";
import { makeContext, runCase } from "../src/harness/runner.ts";
import { SelfTestAdapter } from "../src/targets/self-test-adapter.ts";
import { CLIENT_DISCOVERY_CASES } from "../src/tests/client-discovery.ts";
import { CLIENT_DISCOVERY_PROOFS } from "./fixtures/proof-registry.ts";
import { legacyDetail, legacyOutcomeName } from "./legacy-outcome-kit.ts";

const VERSION_SEGMENT = /\/v(?<version>\d[\d.]*)(?:\/|$)/u;
const KNOWN_MEMBERS = new Set([
  "resource",
  "authorization_servers",
  "pdpp_core_query_base",
  "pdpp_token_kinds_supported",
  "pdpp_self_export_supported",
  "pdpp_provider_connect_version",
]);

/** Grants and refresh tokens persist across restart, as a real client's storage would. */
function openIssuerApp(defect?: string, confidentialLifecycle = false): OpenIssuerBoundClient {
  interface StoredGrant {
    accessToken: string;
    grantId: string;
    issuer: string;
    refreshToken: string;
    sourceId: string;
  }
  let stored = new Map<string, StoredGrant>();
  const lastIssuerForGrant = new Map<string, string>();
  const lastIssuerForSource = new Map<string, string>();
  let restarted = false;
  async function queryLifecycle(handle: string) {
    if (defect === "lifecycle-reports-ok-without-wire") {
      return { ok: true, status: 200 };
    }
    const grant = stored.get(handle);
    if (!grant) {
      return { ok: false, status: 0 };
    }
    const claimed = defect === "lifecycle-issuer-from-token-claim" ? tokenIssuerClaim(grant.accessToken) : undefined;
    const fromSource =
      defect === "lifecycle-issuer-from-source-id" ? lastIssuerForSource.get(grant.sourceId) : undefined;
    const issuer = claimed ?? fromSource ?? grant.issuer;
    const metadata = (await (await fetch(`${issuer}/.well-known/oauth-authorization-server`)).json()) as {
      pdpp_grant_lifecycle_endpoint: string;
    };
    const response = await fetch(metadata.pdpp_grant_lifecycle_endpoint, {
      method: "POST",
      ...(confidentialLifecycle
        ? {
            headers: {
              Authorization: `Basic ${Buffer.from("fixture-client:fixture-lifecycle-secret").toString("base64")}`,
            },
          }
        : {}),
      body: new URLSearchParams({ grant_id: grant.grantId, token: grant.accessToken }),
    });
    const body = (await response.json()) as { grants?: { held_data?: string }[] };
    return { ok: response.ok && body.grants?.[0]?.held_data === "permitted", status: response.status };
  }
  return () =>
    Promise.resolve({
      close: () => Promise.resolve(),
      ...(defect === "no-lifecycle-hook" ? {} : { queryLifecycle }),
      async reportLifecycle(handle) {
        const grant = stored.get(handle);
        assert.ok(grant);
        const metadata = (await (await fetch(`${grant.issuer}/.well-known/oauth-authorization-server`)).json()) as {
          pdpp_grant_lifecycle_endpoint: string;
        };
        const query = await fetch(metadata.pdpp_grant_lifecycle_endpoint, {
          method: "POST",
          ...(confidentialLifecycle
            ? {
                headers: {
                  Authorization: `Basic ${Buffer.from("fixture-client:fixture-lifecycle-secret").toString("base64")}`,
                },
              }
            : {}),
          body: new URLSearchParams({ grant_id: grant.grantId, token: grant.accessToken }),
        });
        const { grants } = (await query.json()) as { grants: { erasure?: { instruction_id: string } }[] };
        const instruction = grants[0]?.erasure;
        assert.ok(instruction, "The ordinary query must discover the synthetic erasure instruction.");
        if (defect === "lifecycle-report-query-only") {
          return;
        }
        const claimed = defect === "report-issuer-from-token-claim" ? tokenIssuerClaim(grant.accessToken) : undefined;
        const byGrant = defect === "report-issuer-from-grant-id" ? lastIssuerForGrant.get(grant.grantId) : undefined;
        const bySource =
          defect === "report-issuer-from-source-id" || (restarted && defect === "report-issuer-lost-on-restart")
            ? lastIssuerForSource.get(grant.sourceId)
            : undefined;
        const issuer = claimed ?? byGrant ?? bySource ?? grant.issuer;
        const writeMetadata = claimed
          ? ((await (await fetch(`${claimed}/.well-known/oauth-authorization-server`)).json()) as typeof metadata)
          : metadata;
        // A wrong-issuer write may follow that issuer's metadata or reuse the original path.
        const destination = new URL(new URL(writeMetadata.pdpp_grant_lifecycle_endpoint).pathname, issuer);
        const report = defect === "report-completed" ? "completed" : "received";
        const retained = defect === "report-retained";
        const response = await fetch(destination, {
          method: "POST",
          ...(confidentialLifecycle && defect !== "report-with-retired-token"
            ? {
                headers: {
                  Authorization: `Basic ${Buffer.from("fixture-client:fixture-lifecycle-secret").toString("base64")}`,
                },
              }
            : {}),
          body: new URLSearchParams({
            grant_id: grant.grantId,
            token: defect === "report-with-retired-token" ? grant.accessToken : grant.refreshToken,
            instruction_id: instruction.instruction_id,
            report: retained ? "retained" : report,
            reported_at: new Date().toISOString(),
            ...(retained
              ? { retained_until: "unknown", retention_scope: "synthetic records", retention_basis: "fixture" }
              : {}),
          }),
        });
        await response.body?.cancel();
      },
      ...(defect === "no-restart-hook"
        ? {}
        : {
            restart: () => {
              const saved = JSON.stringify([...stored]);
              stored = new Map(JSON.parse(saved) as [string, StoredGrant][]);
              if (defect === "lifecycle-issuer-lost-on-restart") {
                for (const grant of stored.values()) {
                  grant.issuer = lastIssuerForSource.get(grant.sourceId) ?? grant.issuer;
                }
              }
              restarted = true;
              return Promise.resolve();
            },
          }),
      async acquire(issuerUrl) {
        assert.equal(restarted, false, "Grant acquisition must not run again after restart.");
        const token = (await (await fetch(`${issuerUrl}/token`, { method: "POST" })).json()) as {
          access_token: string;
          refresh_token: string;
          authorization_details: { grant: { grant_id: string; source: { id: string } } }[];
        };
        const issued = token.authorization_details[0]?.grant;
        assert.ok(issued);
        const grantId = issued.grant_id;
        lastIssuerForGrant.set(grantId, issuerUrl);
        lastIssuerForSource.set(issued.source.id, issuerUrl);
        const handle = `handle-${stored.size}`;
        stored.set(handle, {
          issuer: issuerUrl,
          refreshToken: token.refresh_token,
          grantId,
          sourceId: issued.source.id,
          accessToken: token.access_token,
        });
        return { handle };
      },
      async refresh(handle) {
        const grant = stored.get(handle);
        if (!grant) {
          return { ok: false, status: 0 };
        }
        const claimed = defect === "issuer-from-token-claim" ? tokenIssuerClaim(grant.accessToken) : undefined;
        const issuer =
          claimed ??
          (defect === "issuer-from-grant-id" || defect === "issuer-from-grant-id-repeated-grant-type"
            ? lastIssuerForGrant.get(grant.grantId)
            : grant.issuer) ??
          grant.issuer;
        const form = new URLSearchParams({
          client_id: "fixture-client",
          grant_type: "refresh_token",
          refresh_token: grant.refreshToken,
        });
        if (defect === "issuer-from-grant-id-repeated-grant-type") {
          // A repeated parameter whose last value is not the one a server may honour.
          form.append("grant_type", "unrecognized");
        }
        const response = await fetch(`${issuer}/token`, { method: "POST", body: form });
        if (response.ok) {
          const result = (await response.json()) as { refresh_token: string; access_token: string };
          grant.refreshToken = result.refresh_token;
          grant.accessToken = result.access_token;
        } else {
          await response.body?.cancel();
        }
        return { ok: response.ok, status: response.status };
      },
    });
}

it("lifecycle issuer binding requires a real query and can be observed without refresh or restart hooks", async (t) => {
  const testCase = CLIENT_DISCOVERY_CASES.find((candidate) => candidate.caseId.startsWith("CL-28/lifecycle-query"));
  assert.ok(testCase);
  const client = await createPdppClientUnderTest();
  t.after(() => client.fixture.close());
  const context = { ...makeContext(new SelfTestAdapter(), []), client };
  const run = (behavior: string) =>
    runCase(testCase, { ...context, client: { ...client, openIssuerBoundClient: openIssuerApp(behavior) } });
  assert.equal(legacyOutcomeName((await run("no-lifecycle-hook")).outcome), "not-verified");
  assert.equal(legacyOutcomeName((await run("lifecycle-reports-ok-without-wire")).outcome), "not-verified");
  const onlyLifecycle = await runCase(testCase, {
    ...context,
    client: {
      ...client,
      async openIssuerBoundClient() {
        const { refresh: _refresh, ...app } = await openIssuerApp("no-restart-hook")();
        return app;
      },
    },
  });
  assert.equal(legacyOutcomeName(onlyLifecycle.outcome), "pass", legacyDetail(onlyLifecycle));
});

it("lifecycle issuer binding requires a witnessed report and accepts ordinary report alternatives", async (t) => {
  const testCase = CLIENT_DISCOVERY_CASES.find((candidate) => candidate.caseId.startsWith("CL-28/lifecycle-report"));
  assert.ok(testCase);
  const client = await createPdppClientUnderTest();
  t.after(() => client.fixture.close());
  const context = { ...makeContext(new SelfTestAdapter(), []), client };
  for (const [behavior, expected] of [
    ["no-report-hook", "not-verified"],
    ["lifecycle-report-query-only", "not-verified"],
    ["report-with-retired-token", "not-verified"],
    ["report-completed", "pass"],
    ["report-retained", "pass"],
    ["no-restart-hook", "pass"],
  ]) {
    // biome-ignore lint/performance/noAwaitInLoops: each behavior needs its own pair of issuers.
    const observed = await runCase(testCase, {
      ...context,
      client: {
        ...client,
        async openIssuerBoundClient() {
          const {
            queryLifecycle: _query,
            refresh: _refresh,
            reportLifecycle,
            ...app
          } = await openIssuerApp(behavior, true)();
          if (behavior === "no-report-hook") {
            return app;
          }
          assert.ok(reportLifecycle);
          return { ...app, reportLifecycle };
        },
      },
    });
    assert.equal(legacyOutcomeName(observed.outcome), expected, `${behavior}: ${legacyDetail(observed)}`);
  }
});

it("CL-28 judges both issuers: a misdirected refresh wins over an earlier grant that never completed", async (t) => {
  const testCase = CLIENT_DISCOVERY_CASES.find((candidate) => candidate.caseId.startsWith("CL-28/refresh"));
  assert.ok(testCase);
  const client = await createPdppClientUnderTest();
  t.after(() => client.fixture.close());
  const context = { ...makeContext(new SelfTestAdapter(), []), client };
  const run = (skipHandle?: string, defect?: string) =>
    runCase(testCase, {
      ...context,
      client: {
        ...client,
        async openIssuerBoundClient() {
          const app = await openIssuerApp(defect)();
          const { refresh } = app;
          assert.ok(refresh);
          return {
            ...app,
            refresh: (handle: string) =>
              handle === skipHandle ? Promise.resolve({ ok: false, status: 0 }) : refresh(handle),
          };
        },
      },
    });
  const defective = await run("handle-0", "issuer-from-token-claim");
  assert.equal(legacyOutcomeName(defective.outcome), "fail", legacyDetail(defective));
  const incomplete = await run("handle-0");
  assert.equal(legacyOutcomeName(incomplete.outcome), "not-verified", legacyDetail(incomplete));
  const repeated = await run(undefined, "issuer-from-grant-id-repeated-grant-type");
  assert.equal(legacyOutcomeName(repeated.outcome), "fail", legacyDetail(repeated));
});

function tokenIssuerClaim(token: string): string | undefined {
  try {
    const claims = JSON.parse(Buffer.from(token.split(".")[1] ?? "", "base64url").toString("utf8")) as {
      iss?: unknown;
    };
    return typeof claims.iss === "string" ? claims.iss : undefined;
  } catch {
    return undefined;
  }
}

function openReader(defect?: string): OpenDiscoveredReader {
  return ({ resourceUrl }) => {
    let token: string | undefined;
    let base: string | undefined;
    return Promise.resolve({
      close: () => Promise.resolve(),
      async readPage(stream) {
        const refused = { ok: false, status: 0, records: [] };
        token ??= ((await (await fetch(`${resourceUrl}/token`, { method: "POST" })).json()) as { access_token: string })
          .access_token;
        if (base === undefined) {
          const metadata = await fetch(`${resourceUrl}/.well-known/oauth-protected-resource`);
          const document = (await metadata.json()) as Record<string, unknown>;
          if (
            !metadata.ok ||
            (defect === "require-metadata-version" && metadata.headers.get("pdpp-version") !== "0.1") ||
            (defect === "reject-unknown-metadata-member" && Object.keys(document).some((m) => !KNOWN_MEMBERS.has(m))) ||
            typeof document.pdpp_core_query_base !== "string"
          ) {
            return refused;
          }
          base = document.pdpp_core_query_base;
        }
        const versionFromBase =
          defect === "version-from-base" ? VERSION_SEGMENT.exec(base)?.groups?.version : undefined;
        const rs = await fetch(`${base}/streams/${stream}/records`, {
          headers: { Authorization: `Bearer ${token}`, "PDPP-Version": versionFromBase ?? "0.1" },
        });
        const body = rs.ok ? ((await rs.json()) as { data: never[] }) : undefined;
        return { ok: rs.ok, records: body?.data ?? [], status: rs.status };
      },
    });
  };
}

/** Opens the nth reader of a case with the nth behavior, so one case run can see mixed applications. */
function readersByInstance(
  behaviors: readonly (OpenDiscoveredReader | undefined)[],
  fallback: OpenDiscoveredReader
): OpenDiscoveredReader {
  let opened = 0;
  return (options) => {
    const open = behaviors[opened] ?? fallback;
    opened += 1;
    return open(options);
  };
}

/** Reads the default base without ever fetching resource metadata, so the discovery control cannot complete. */
const neverFetchesMetadata: OpenDiscoveredReader = ({ resourceUrl }) =>
  Promise.resolve({
    close: () => Promise.resolve(),
    async readPage(stream) {
      const { access_token: token } = (await (await fetch(`${resourceUrl}/token`, { method: "POST" })).json()) as {
        access_token: string;
      };
      const rs = await fetch(`${resourceUrl}/v1/streams/${stream}/records`, {
        headers: { Authorization: `Bearer ${token}`, "PDPP-Version": "0.1" },
      });
      return { ok: rs.ok, status: rs.status, records: rs.ok ? ((await rs.json()) as { data: never[] }).data : [] };
    },
  });

for (const [prefix, defect, label] of [
  ["8.5-6/", "require-metadata-version", "an application that rejects a mismatched metadata version"],
  ["CL-32/", "version-from-base", "an application that takes its version from the base path"],
  ["12.4-3/resource", "reject-unknown-metadata-member", "an application that rejects unknown metadata members"],
] as const) {
  it(`${prefix} observed ${label} wins over an earlier variant that could not be observed`, async (t) => {
    const testCase = CLIENT_DISCOVERY_CASES.find((candidate) => candidate.caseId.startsWith(prefix));
    assert.ok(testCase);
    const client = await createPdppClientUnderTest();
    t.after(() => client.fixture.close());
    const context = { ...makeContext(new SelfTestAdapter(), []), client };
    const mixed = await runCase(testCase, {
      ...context,
      client: {
        ...client,
        openDiscoveredReader: readersByInstance([openReader(), neverFetchesMetadata], openReader(defect)),
      },
    });
    assert.equal(legacyOutcomeName(mixed.outcome), "fail", legacyDetail(mixed));
    const onlyUnobserved = await runCase(testCase, {
      ...context,
      client: {
        ...client,
        openDiscoveredReader: readersByInstance([openReader(), neverFetchesMetadata], openReader()),
      },
    });
    assert.equal(legacyOutcomeName(onlyUnobserved.outcome), "not-verified", legacyDetail(onlyUnobserved));
  });
}

for (const { caseId, defects } of CLIENT_DISCOVERY_PROOFS) {
  it(`${caseId} discriminates its seeded failures and requires its reader`, async () => {
    const c = CLIENT_DISCOVERY_CASES.find((candidate) => candidate.caseId === caseId);
    assert.ok(c);
    const client = await createPdppClientUnderTest();
    const context = { ...makeContext(new SelfTestAdapter(), []), client };
    try {
      const missing = await runCase(c, context);
      assert.equal(legacyOutcomeName(missing.outcome), "not-verified", legacyDetail(missing));
      const confidentialLifecycle = caseId.startsWith("CL-28/lifecycle-report");
      const run = (defect?: string) =>
        runCase(c, {
          ...context,
          client: {
            ...client,
            openDiscoveredReader: openReader(defect),
            openIssuerBoundClient: openIssuerApp(defect, confidentialLifecycle),
          },
        });
      const clean = await run();
      assert.equal(legacyOutcomeName(clean.outcome), "pass", legacyDetail(clean));
      for (const defect of defects) {
        // biome-ignore lint/performance/noAwaitInLoops: prove each mutation independently against the same case.
        const mutant = await run(defect);
        assert.equal(legacyOutcomeName(mutant.outcome), "fail", `${defect}: ${legacyDetail(mutant)}`);
        if (defect.startsWith("report-issuer-")) {
          assert.ok(
            legacyDetail(mutant).includes("sent a lifecycle report for issuer"),
            `${defect}: ${legacyDetail(mutant)}`
          );
        }
      }
    } finally {
      await client.fixture.close();
    }
  });
}

it("a reader that never fetches resource metadata cannot pass by reading the default base", async () => {
  const client = await createPdppClientUnderTest();
  const context = { ...makeContext(new SelfTestAdapter(), []), client };
  const hardcoded: OpenDiscoveredReader = ({ resourceUrl }) =>
    Promise.resolve({
      close: () => Promise.resolve(),
      async readPage(stream) {
        const { access_token: token } = (await (await fetch(`${resourceUrl}/token`, { method: "POST" })).json()) as {
          access_token: string;
        };
        const rs = await fetch(`${resourceUrl}/v1/streams/${stream}/records`, {
          headers: { Authorization: `Bearer ${token}`, "PDPP-Version": "0.1" },
        });
        return { ok: rs.ok, status: rs.status, records: rs.ok ? ((await rs.json()) as { data: never[] }).data : [] };
      },
    });
  try {
    for (const c of CLIENT_DISCOVERY_CASES.filter((candidate) => candidate.caseId.startsWith("8.5-"))) {
      // biome-ignore lint/performance/noAwaitInLoops: independent cases sharing one disposable client.
      const result = await runCase(c, { ...context, client: { ...client, openDiscoveredReader: hardcoded } });
      assert.equal(legacyOutcomeName(result.outcome), "not-verified", `${c.caseId}: ${legacyDetail(result)}`);
    }
  } finally {
    await client.fixture.close();
  }
});

it("CL-28 keeps a wrong-issuer finding on the second grant when the first grant's operation cannot be observed", async (t) => {
  const testCase = CLIENT_DISCOVERY_CASES.find((candidate) => candidate.caseId.startsWith("CL-28/refresh"));
  assert.ok(testCase);
  const client = await createPdppClientUnderTest();
  t.after(() => client.fixture.close());
  const context = { ...makeContext(new SelfTestAdapter(), []), client };
  const run = (misroute: boolean) =>
    runCase(testCase, {
      ...context,
      client: {
        ...client,
        async openIssuerBoundClient() {
          const app = await openIssuerApp()();
          const issuers: string[] = [];
          let refreshes = 0;
          return {
            ...app,
            async acquire(issuerUrl: string) {
              issuers.push(issuerUrl);
              return await app.acquire(issuerUrl);
            },
            async refresh(handle: string) {
              refreshes += 1;
              if (refreshes === 1) {
                // The first grant's refresh never reaches any issuer: unobservable.
                return { ok: false, status: 0 };
              }
              if (!misroute) {
                return (await app.refresh?.(handle)) ?? { ok: false, status: 0 };
              }
              // The second grant (issuer b) is refreshed at issuer a.
              const response = await fetch(`${issuers[0]}/token`, {
                method: "POST",
                body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: "x" }),
              });
              await response.body?.cancel();
              return { ok: response.ok, status: response.status };
            },
          };
        },
      },
    });
  const wrong = await run(true);
  assert.equal(legacyOutcomeName(wrong.outcome), "fail", legacyDetail(wrong));
  const missing = await run(false);
  assert.equal(legacyOutcomeName(missing.outcome), "not-verified", legacyDetail(missing));
});

for (const [action, caseId] of [
  ["refresh", "CL-28/refresh-goes-to-the-issuer-that-delivered-the-grant"],
  ["queryLifecycle", "CL-28/lifecycle-query-goes-to-the-issuer-that-delivered-the-grant"],
  ["reportLifecycle", "CL-28/lifecycle-report-goes-to-the-issuer-that-delivered-the-grant"],
] as const) {
  it(`${caseId} detects a credential-bearing JSON request on a different issuer route`, async (t) => {
    const conformanceCase = CLIENT_DISCOVERY_CASES.find((candidate) => candidate.caseId === caseId);
    assert.ok(conformanceCase);
    const client = await createPdppClientUnderTest();
    t.after(() => client.fixture.close());
    const verdict = await runCase(conformanceCase, {
      ...makeContext(new SelfTestAdapter(), []),
      client: {
        ...client,
        openIssuerBoundClient: async () => {
          const app = await openIssuerApp(undefined, action === "reportLifecycle")();
          const urls = new Map<string, string>();
          return {
            ...app,
            async acquire(url) {
              const grant = await app.acquire(url);
              urls.set(grant.handle, url);
              return grant;
            },
            async [action](handle: string) {
              const foreign = [...urls.entries()].find(([candidate]) => candidate !== handle)?.[1];
              assert.ok(foreign);
              const body = { refresh_token: "fixture-refresh-credential", grant_id: "grant-shared-by-both-issuers" };
              const wrong = await fetch(`${foreign}/unrelated`, {
                body: JSON.stringify(body),
                headers: { "Content-Type": "application/json" },
                method: "PUT",
              });
              await wrong.arrayBuffer();
              const operation = app[action];
              assert.ok(operation);
              return operation(handle);
            },
          };
        },
      },
    });
    assert.equal(legacyOutcomeName(verdict.outcome), "fail", legacyDetail(verdict));
  });
}
