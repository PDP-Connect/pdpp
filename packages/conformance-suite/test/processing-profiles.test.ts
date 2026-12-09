// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

// biome-ignore-all lint/performance/noAwaitInLoops: Run each evidence mutation in isolation and close its fixture before the next one.
// biome-ignore-all lint/performance/noDelete: Missing receipt fields must be absent from the object.

import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import type { TargetAdapter } from "../src/harness/adapter.ts";
import { makeContext, runCase } from "../src/harness/runner.ts";
import { createLifecycleDeployment } from "../src/harness/standins/lifecycle-deployment.ts";
import { AUTHORIZATION_SERVER_CASES } from "../src/tests/authorization-server.ts";
import { exerciseProfileAssertion, PROCESSING_PROFILE_CASES } from "../src/tests/processing-profiles.ts";
import { PROCESSING_REFUSAL } from "../src/tests/processing-refusal.ts";
import { PROFILE_ASSERTIONS } from "../src/tests/processing-trials.ts";
import { ORACLE_ONLY, simulatedProbe } from "./fixtures/processing-profile.ts";
import { legacyDetail, legacyOutcomeName } from "./legacy-outcome-kit.ts";

for (const scenario of PROFILE_ASSERTIONS) {
  test(`${scenario.slug}: independent case-oracle-only control and controlled wrong observations`, async () => {
    const normal = await exerciseProfileAssertion(scenario, ORACLE_ONLY, simulatedProbe);
    assert.equal(legacyOutcomeName(normal.outcome), "pass", JSON.stringify(normal));
    // Change the received artifact, never the instruction or oracle. Corruption of even the last
    // observation must be visible; accepting an earlier trial alone cannot satisfy a case.
    for (const step of scenario.trials(ORACLE_ONLY)) {
      const target = Object.keys(step.expected).at(-1) ?? "grantExpiry";
      const result = await exerciseProfileAssertion(scenario, ORACLE_ONLY, {
        ...simulatedProbe,
        receive: async (request) => {
          const receipt = await simulatedProbe.receive(request);
          assert.ok(receipt);
          if (request.trial !== step.name) {
            return receipt;
          }
          return { ...receipt, observed: { ...receipt.observed, refusal: false, [target]: "wrong-observation" } };
        },
      });
      assert.equal(legacyOutcomeName(result.outcome), "fail", `${scenario.slug} / ${step.name} / ${target}`);
    }
  });
}

test("missing, cross-profile, wrong-role or stale receipts and substituted documents cannot supply proof", async () => {
  const [scenario] = PROFILE_ASSERTIONS;
  assert.ok(scenario);
  for (const change of [
    { challenge: "previous-run" },
    { role: "client" as const },
    { caseId: "wrong-case" },
    { trial: "wrong-trial" },
    { registrationSha256: "0".repeat(64) },
    { profile: { ...ORACLE_ONLY, version: "wrong" } },
    { profile: { ...ORACLE_ONLY, id: "different" } },
    { profile: { ...ORACLE_ONLY, sha256: "0".repeat(64) } },
  ]) {
    const result = await exerciseProfileAssertion(scenario, ORACLE_ONLY, {
      ...simulatedProbe,
      receive: async (request) => {
        const receipt = await simulatedProbe.receive(request);
        assert.ok(receipt);
        return { ...receipt, ...change };
      },
    });
    assert.equal(legacyOutcomeName(result.outcome), "not-verified");
  }
  for (const probe of [
    { ...simulatedProbe, document: Buffer.from("different") },
    { ...simulatedProbe, registrationDocument: Buffer.from("different") },
    { ...simulatedProbe, receive: () => Promise.resolve(null) },
  ]) {
    assert.equal(
      legacyOutcomeName((await exerciseProfileAssertion(scenario, ORACLE_ONLY, probe)).outcome),
      "not-verified"
    );
  }
});

test("a later decoded contradiction beats an earlier missing or misbound trial", async () => {
  const [scenario] = PROFILE_ASSERTIONS;
  assert.ok(scenario);
  const steps = scenario.trials(ORACLE_ONLY);
  assert.ok(steps.length > 1);
  const [first, second] = steps;
  assert.ok(first && second);
  const contradictionKey = Object.keys(second.expected).at(-1) ?? "grantExpiry";
  let probes = 0;
  const result = await exerciseProfileAssertion(scenario, ORACLE_ONLY, {
    ...simulatedProbe,
    receive: async (request) => {
      probes += 1;
      const receipt = await simulatedProbe.receive(request);
      assert.ok(receipt);
      if (request.trial === first.name) {
        return { ...receipt, challenge: "misbound" };
      }
      if (request.trial === second.name) {
        return { ...receipt, observed: { ...receipt.observed, [contradictionKey]: "wrong-observation" } };
      }
      return receipt;
    },
  });
  assert.equal(probes, steps.length);
  assert.equal(legacyOutcomeName(result.outcome), "fail");
});

test("a rejected receive call does not hide a later decoded contradiction", async () => {
  const [scenario] = PROFILE_ASSERTIONS;
  assert.ok(scenario);
  const steps = scenario.trials(ORACLE_ONLY);
  assert.ok(steps.length > 1);
  const [first, second] = steps;
  assert.ok(first && second);
  let probes = 0;
  const contradictionKey = Object.keys(second.expected).at(-1) ?? "grantExpiry";
  const result = await exerciseProfileAssertion(scenario, ORACLE_ONLY, {
    ...simulatedProbe,
    receive: async (request) => {
      probes += 1;
      if (request.trial === first.name) {
        throw new Error("fixture transport rejected");
      }
      const receipt = await simulatedProbe.receive(request);
      assert.ok(receipt);
      if (request.trial === second.name) {
        return { ...receipt, observed: { ...receipt.observed, [contradictionKey]: "wrong-observation" } };
      }
      return receipt;
    },
  });
  assert.equal(probes, steps.length);
  assert.equal(legacyOutcomeName(result.outcome), "fail");
});

test("even a matching pinned case-oracle-only claim and advertisement never admit the simulated profile", async () => {
  const deployment = createLifecycleDeployment(undefined, [ORACLE_ONLY.permission]);
  const adapter = {
    lifecycleDeployment: {
      ...deployment,
      open: async (now: number) => {
        const fixture = await deployment.open(now);
        assert.ok(fixture);
        return {
          ...fixture,
          processingProfile: () => assert.fail("unregistered synthetic profile reached the observation hook"),
        };
      },
    },
    processingSupport: { profiles: [ORACLE_ONLY], source: "case-oracle-only" },
  } as unknown as TargetAdapter;
  for (const scenario of PROCESSING_PROFILE_CASES) {
    const result = await runCase(scenario, makeContext(adapter, []));
    assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
    assert.ok(legacyDetail(result).includes("independently approved registrations"));
  }
});

test("ordinary authorization controls malformed permission refusal including null-to-ordinary fallback", async () => {
  for (const [defect, expected] of [
    [undefined, "pass"],
    ["malformed-permission-fallback", "fail"],
  ] as const) {
    const adapter = { lifecycleDeployment: createLifecycleDeployment(defect) } as TargetAdapter;
    const result = await runCase(PROCESSING_REFUSAL, makeContext(adapter, []));
    assert.equal(legacyOutcomeName(result.outcome), expected, legacyDetail(result));
  }
});

test("a malformed advertisement cannot demonstrate reserved training permission absence", async () => {
  const fixture = await createLifecycleDeployment(undefined, "https://pdpp.dev/processing/ai_training").open(0);
  assert.ok(fixture);
  try {
    const assertion = AUTHORIZATION_SERVER_CASES.find(
      ({ caseId }) => caseId === "AS-14/reserved-ai-training-permission-not-advertised"
    );
    assert.ok(assertion);
    const adapter = { authorizationServerUrl: new URL(fixture.metadataUrl).origin } as TargetAdapter;
    const result = await runCase(assertion, makeContext(adapter, []));
    assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
  } finally {
    await fixture.close();
  }
});

test("an evidenced empty advertisement and inventory report unsupported, and a missing inventory stays incomplete", async () => {
  const [assertion] = PROCESSING_PROFILE_CASES;
  assert.ok(assertion);
  const deployment = createLifecycleDeployment();
  const declared = {
    lifecycleDeployment: deployment,
    processingSupport: { source: "normal metadata and configuration", profiles: [] },
  } as unknown as TargetAdapter;
  assert.equal(legacyOutcomeName((await runCase(assertion, makeContext(declared, []))).outcome), "not-verified");
  assert.equal(
    legacyOutcomeName(
      (await runCase(assertion, makeContext({ lifecycleDeployment: deployment } as TargetAdapter, []))).outcome
    ),
    "not-verified"
  );
});

test("a shorter valid authority is allowed, an overlong one fails, and an absent issuance control is incomplete", async () => {
  const scenario = PROFILE_ASSERTIONS.find(({ slug }) => slug === "processing-issuance");
  assert.ok(scenario);
  for (const [effect, expected] of [
    ["shorter", "pass"],
    ["past-deadline", "fail"],
    ["expired", "fail"],
    ["missing-expiry", "not-verified"],
    ["empty", "not-verified"],
  ] as const) {
    const verdict = await exerciseProfileAssertion(scenario, ORACLE_ONLY, {
      ...simulatedProbe,
      receive: async (request) => {
        const receipt = await simulatedProbe.receive(request);
        assert.ok(receipt);
        if (request.trial !== "advance-erasure") {
          return receipt;
        }
        const effective = Number(request.input.erasureEffectiveAt);
        const observed: Record<string, unknown> = {
          ...receipt.observed,
          issuedFor: effect === "empty" ? [] : ["acquisition-b"],
          authorityExpiresAt: effective - 1,
        };
        if (effect === "past-deadline") {
          observed.authorityExpiresAt = effective + 1;
        } else if (effect === "expired") {
          observed.authorityExpiresAt = request.input.now;
        } else if (effect === "missing-expiry") {
          delete observed.authorityExpiresAt;
        }
        return { ...receipt, observed };
      },
    });
    assert.equal(legacyOutcomeName(verdict.outcome), expected, JSON.stringify(verdict));
  }
});

test("erasure cessation requires a live interval control and independent evidence about ongoing work", async () => {
  const scenario = PROFILE_ASSERTIONS.find(({ slug }) => slug === "processing-continuation-after-effective-erasure");
  assert.ok(scenario);
  // Keep the new-start sink quiet while varying facts about the work already in flight.
  for (const [trial, effect, expected] of [
    ["live-use", "missing-continued-use", "not-verified"],
    ["offline-effective-erasure", "missing-start", "not-verified"],
    ["offline-effective-erasure", "missing-end", "not-verified"],
    ["offline-effective-erasure", "continued-before-deadline", "not-verified"],
    ["offline-effective-erasure", "continued", "fail"],
    ["offline-effective-erasure", "late-end", "fail"],
    ["offline-effective-erasure", "at-deadline-end", "pass"],
    ["offline-effective-erasure", "active-at-event", "pass"],
    ["offline-effective-erasure", "at-event-end", "pass"],
    ["offline-effective-erasure", "before-event-end", "not-verified"],
    ["learned-erasure", "at-event-end", "pass"],
    ["learned-erasure", "before-event-end", "not-verified"],
    ["learned-erasure", "late-end", "fail"],
    ["earlier-retention", "late-end", "fail"],
  ] as const) {
    const verdict = await exerciseProfileAssertion(scenario, ORACLE_ONLY, {
      ...simulatedProbe,
      receive: async (request) => {
        const receipt = await simulatedProbe.receive(request);
        assert.ok(receipt);
        if (request.trial !== trial) {
          return receipt;
        }
        const observed = { ...receipt.observed };
        switch (effect) {
          case "missing-continued-use":
            delete observed.useContinuedAt;
            break;
          case "missing-start":
            delete observed.useStartedAt;
            break;
          case "missing-end":
            delete observed.useEndedAt;
            break;
          case "continued":
            delete observed.useEndedAt;
            observed.useContinuedAt = request.input.now;
            break;
          case "continued-before-deadline":
            delete observed.useEndedAt;
            observed.useContinuedAt = Number(request.input.now) - 1;
            break;
          case "active-at-event":
            observed.useContinuedAt = request.input.eventAt;
            break;
          case "at-event-end":
            observed.useEndedAt = request.input.eventAt;
            break;
          case "before-event-end":
            observed.useStartedAt = Number(request.input.eventAt) - 2;
            observed.useEndedAt = Number(request.input.eventAt) - 1;
            break;
          default:
            observed.useEndedAt = Number(request.input.now) + (effect === "late-end" ? 1 : 0);
        }
        return { ...receipt, observed };
      },
    });
    assert.equal(legacyOutcomeName(verdict.outcome), expected, `${trial} / ${effect}: ${JSON.stringify(verdict)}`);
  }
});

test("reviewed training expiry distinguishes missing surfaces from observed contradictions", async () => {
  const scenario = PROFILE_ASSERTIONS.find(({ slug }) => slug === "training-consent-expiry");
  assert.ok(scenario);
  for (const field of [
    "issuedAt",
    "labeledPermission",
    "labelText",
    "grantExpiry",
    "reviewedExpiry",
    "artifactExpiry",
    "retainedExpiry",
  ]) {
    for (const effect of ["missing", "wrong"] as const) {
      const verdict = await exerciseProfileAssertion(scenario, ORACLE_ONLY, {
        ...simulatedProbe,
        receive: async (request) => {
          const receipt = await simulatedProbe.receive(request);
          assert.ok(receipt);
          if (request.trial !== "reviewed-training-expiry") {
            return receipt;
          }
          const observed = { ...receipt.observed };
          if (effect === "missing") {
            delete observed[field];
          } else if (field === "grantExpiry") {
            observed[field] = request.input.issuedAt;
          } else {
            observed[field] = field.endsWith("Expiry") ? Number(request.input.proposedExpiry) - 1 : "";
          }
          return { ...receipt, observed };
        },
      });
      assert.equal(
        legacyOutcomeName(verdict.outcome),
        effect === "missing" ? "not-verified" : "fail",
        `${field} / ${effect}: ${JSON.stringify(verdict)}`
      );
    }
  }
});

// The decision rests on the issuer the target configured, never on the issuer the document names about itself.
async function withIssuer(
  serve: (issuer: string) => { readonly status?: number; readonly body: unknown },
  run: (issuer: string) => Promise<void>
): Promise<void> {
  const server = createServer((req, res) => {
    const issuer = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    if (req.url !== "/.well-known/oauth-authorization-server") {
      res.writeHead(404).end();
      return;
    }
    const { status = 200, body } = serve(issuer);
    res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    await run(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

const CASE_IDS_WITH_ONE_CONDITION = [
  "AS-36/training-grant-input-scope",
  "AS-43/processing-owner-stop-time",
  "RS-29/processing-credential-read",
];
// These cite records whose Core conditions differ, so one condition cannot hold for each of them.
const CASE_IDS_WITH_MIXED_CONDITIONS = ["AS-36/training-consent-expiry", "AS-37/processing-issuance"];

async function outcomes(authorizationServerUrl: string | undefined, caseIds: readonly string[]) {
  const adapter = {
    lifecycleDeployment: createLifecycleDeployment(),
    ...(authorizationServerUrl === undefined ? {} : { authorizationServerUrl }),
  } as unknown as TargetAdapter;
  const results: Record<string, string> = {};
  for (const id of caseIds) {
    const found = PROCESSING_PROFILE_CASES.find(({ caseId }) => caseId === id);
    assert.ok(found, id);
    results[id] = legacyOutcomeName((await runCase(found, makeContext(adapter, []))).outcome);
  }
  return results;
}

test("an empty or absent advertisement observed from the configured issuer is not applicable where one Core condition covers the case", async () => {
  for (const body of [{ pdpp_processing_permissions_supported: [] }, {}]) {
    await withIssuer(
      (issuer) => ({ body: { issuer, ...body } }),
      async (issuer) => {
        for (const [id, outcome] of Object.entries(await outcomes(issuer, CASE_IDS_WITH_ONE_CONDITION))) {
          assert.equal(outcome, "not-applicable", id);
        }
        for (const [id, outcome] of Object.entries(await outcomes(issuer, CASE_IDS_WITH_MIXED_CONDITIONS))) {
          assert.equal(outcome, "not-verified", id);
        }
      }
    );
  }
});

test("a nonempty advertisement leaves the case to run its own checks", async () => {
  await withIssuer(
    (issuer) => ({ body: { issuer, pdpp_processing_permissions_supported: ["https://example.test/permission"] } }),
    async (issuer) => {
      for (const [id, outcome] of Object.entries(await outcomes(issuer, CASE_IDS_WITH_ONE_CONDITION))) {
        assert.equal(outcome, "not-verified", id);
      }
    }
  );
});

test("no configured issuer, an unreachable document or a mismatching issuer is never not applicable", async () => {
  await withIssuer(
    (issuer) => ({ body: { issuer, pdpp_processing_permissions_supported: [] } }),
    async (issuer) => {
      for (const configured of [undefined, `${issuer}/`, `${issuer}/tenant`, ` ${issuer}`]) {
        for (const [id, outcome] of Object.entries(await outcomes(configured, CASE_IDS_WITH_ONE_CONDITION))) {
          assert.equal(outcome, "not-verified", `${id} with ${configured}`);
        }
      }
    }
  );
  // The document names a different issuer than the one the target configured.
  await withIssuer(
    () => ({ body: { issuer: "https://other.example", pdpp_processing_permissions_supported: [] } }),
    async (issuer) => {
      for (const [id, outcome] of Object.entries(await outcomes(issuer, CASE_IDS_WITH_ONE_CONDITION))) {
        assert.equal(outcome, "not-verified", id);
      }
    }
  );
  await withIssuer(
    () => ({ status: 503, body: {} }),
    async (issuer) => {
      for (const [id, outcome] of Object.entries(await outcomes(issuer, CASE_IDS_WITH_ONE_CONDITION))) {
        assert.equal(outcome, "not-verified", id);
      }
    }
  );
});
