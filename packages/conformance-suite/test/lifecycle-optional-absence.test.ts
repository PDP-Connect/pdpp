// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { createServer } from "node:http";
import test from "node:test";
import type { LifecycleDeployment } from "../src/harness/lifecycle-deployment.ts";
import { closeLoopback, listenLoopback } from "../src/harness/loopback.ts";
import { makeContext, runCase } from "../src/harness/runner.ts";
import { legacyAssertionResults } from "../src/report/plan.ts";
import type { CaseResult } from "../src/report/result.ts";
import { requirementRecord } from "../src/requirements/records/index.ts";
import { capabilityAbsent } from "../src/tests/lifecycle-case.ts";
import { LIFECYCLE_ISSUANCE_CASES } from "../src/tests/lifecycle-issuance.ts";
import { targetWith } from "./fixtures/lifecycle-decided.ts";

const absent = { supported: false, source: "fixture declares the capability absent" } as const;
const declared = { "device-code": absent, "token-redelivery": absent } as const;
const DEVICE_CONDITION = /device-code issuance is a deployed issuance/u;
const DEVICE_GRANT = "urn:ietf:params:oauth:grant-type:device_code";
const issuance = (path: "device-code" | "token-redelivery") => {
  const found = LIFECYCLE_ISSUANCE_CASES.find(({ caseId }) => caseId.includes(`D1a-no-${path}-issuance`));
  assert.ok(found);
  return found;
};

test("adapter declarations alone never produce not-applicable", () => {
  const deployment = {
    capabilities: { ...declared, "security-revoke": absent },
    open: async () => null,
  } as unknown as LifecycleDeployment;
  assert.equal(capabilityAbsent(deployment, "device-code")?.outcome, "not-run");
  assert.equal(capabilityAbsent(deployment, "token-redelivery")?.outcome, "not-run");
  assert.equal(capabilityAbsent(deployment, "security-revoke" as never)?.outcome, "not-run");
});

test("only returned metadata establishes device-code absence, with one matching capture", async () => {
  let fields: Record<string, unknown> = { grant_types_supported: ["authorization_code"] };
  let gets = 0;
  let staged = 0;
  const server = createServer((_request, response) => {
    gets += 1;
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const origin = `http://127.0.0.1:${address.port}`;
    response.writeHead(200, { "Content-Type": "application/json" });
    response.end(JSON.stringify({ issuer: origin, pdpp_grant_lifecycle_endpoint: `${origin}/lifecycle`, ...fields }));
  });
  await listenLoopback(server);
  try {
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const metadataUrl = `http://127.0.0.1:${address.port}/.well-known/oauth-authorization-server`;
    const base = targetWith(() => ({
      metadataUrl,
      stageIssuance: () => {
        staged += 1;
        return Promise.resolve(null);
      },
    }));
    const deployment = base.lifecycleDeployment;
    assert.ok(deployment);
    const target = {
      ...base,
      lifecycleDeployment: { ...deployment, capabilities: { ...deployment.capabilities, ...declared } },
    };
    const run = () => runCase(issuance("device-code"), makeContext(target, []));
    const outcome = await run();
    assert.equal(outcome.outcome, "not-applicable");
    assert.equal(staged, 0);
    assert.equal(gets, 1);
    assert.equal(outcome.evidence?.[0]?.request.method, "GET");
    assert.equal(outcome.evidence?.[0]?.response.status, 200);
    assert.ok(outcome.evidence?.[0]?.request.url.endsWith("/.well-known/oauth-authorization-server"));

    fields = { grant_types_supported: ["authorization_code", DEVICE_GRANT] };
    assert.equal((await run()).outcome, "not-run");
    assert.equal(staged, 2);
    assert.equal(gets, 2);

    fields = { grant_types_supported: ["authorization_code"], device_authorization_endpoint: "/device" };
    assert.equal((await run()).outcome, "not-run");
    assert.equal(staged, 4);
    assert.equal(gets, 3);
  } finally {
    await closeLoopback(server);
  }
});

test("declared token redelivery absence is not-run without opening the fixture", async () => {
  const base = targetWith(() => ({}));
  const deployment = base.lifecycleDeployment;
  assert.ok(deployment);
  let opened = false;
  const target = {
    ...base,
    lifecycleDeployment: {
      ...deployment,
      capabilities: { ...deployment.capabilities, ...declared },
      open: () => {
        opened = true;
        return Promise.resolve(null);
      },
    },
  };
  const result = await runCase(issuance("token-redelivery"), makeContext(target, []));
  assert.equal(result.outcome, "not-run");
  assert.equal(opened, false);
});

/** Serve RFC 8414 metadata with `fields` and run the device-code probe, with or without the declaration. */
async function deviceCodeOnMetadata(fields: Record<string, unknown>, declare: boolean) {
  let staged = 0;
  const server = createServer((_request, response) => {
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const origin = `http://127.0.0.1:${address.port}`;
    response.writeHead(200, { "Content-Type": "application/json" });
    response.end(JSON.stringify({ issuer: origin, pdpp_grant_lifecycle_endpoint: `${origin}/lifecycle`, ...fields }));
  });
  await listenLoopback(server);
  try {
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const metadataUrl = `http://127.0.0.1:${address.port}/.well-known/oauth-authorization-server`;
    const base = targetWith(() => ({
      metadataUrl,
      stageIssuance: () => {
        staged += 1;
        return Promise.resolve(null);
      },
    }));
    const deployment = base.lifecycleDeployment;
    assert.ok(deployment);
    const capabilities = declare ? { ...deployment.capabilities, ...declared } : deployment.capabilities;
    assert.equal(Object.hasOwn(capabilities ?? {}, "device-code"), declare);
    const target = { ...base, lifecycleDeployment: { ...deployment, capabilities } };
    return { result: await runCase(issuance("device-code"), makeContext(target, [])), staged };
  } finally {
    await closeLoopback(server);
  }
}

function resultAtRecord(result: CaseResult, recordId: string) {
  const [judgment] = legacyAssertionResults(
    {
      entries: [],
      outOfScope: [],
      cases: [
        {
          caseId: `${result.caseId}@${recordId}`,
          requirement: requirementRecord(recordId),
          legacy: { caseId: result.caseId },
        },
      ],
    },
    [result]
  );
  assert.ok(judgment);
  return judgment;
}

test("served device-code absence alone is not-applicable under Core 2560 and leaves D1a-1 unverified", async () => {
  const { result, staged } = await deviceCodeOnMetadata({ grant_types_supported: ["authorization_code"] }, false);
  assert.equal(result.outcome, "not-applicable");
  assert.equal(staged, 0);
  assert.equal(result.applicability?.condition.coreLine, 2560);
  assert.match(result.applicability?.condition.condition ?? "", DEVICE_CONDITION);
  assert.notEqual(resultAtRecord(result, "D1a-1").outcome, "not-applicable");
  assert.notEqual(resultAtRecord(result, "D1a-1").outcome, "pass");
});

test("a declaration with missing or undecodable grant types never earns not-applicable", async () => {
  for (const fields of [
    {},
    { grant_types_supported: "authorization_code" },
    { grant_types_supported: ["authorization_code", 7] },
    { grant_types_supported: ["authorization_code", ""] },
  ]) {
    // biome-ignore lint/performance/noAwaitInLoops: each trial serves its own metadata on its own loopback server.
    const { result, staged } = await deviceCodeOnMetadata(fields, true);
    assert.equal(result.outcome, "not-run", JSON.stringify(fields));
    assert.ok(staged > 0, JSON.stringify(fields));
  }
});
