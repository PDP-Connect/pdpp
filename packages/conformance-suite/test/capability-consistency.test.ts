// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

// biome-ignore-all lint/suspicious/useAwait: The synthetic fixtures implement async adapter contracts.
// biome-ignore-all lint/performance/useTopLevelRegex: Each literal sits beside its assertion and runs once.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { GUIDED_CAPABILITIES, matchesGuidedCapability } from "../src/cli/guided-start-catalog.ts";
import type { TargetAdapter } from "../src/harness/adapter.ts";
import type { ConformanceCase } from "../src/harness/runner.ts";
import { exitCodeFor } from "../src/report/result.ts";
import type { ConsistencyItem } from "../src/requirements/capability-consistency.ts";
import { requirementRecord } from "../src/requirements/records/index.ts";
import { runSuite } from "../src/suite.ts";
import type { CapabilityObservations } from "../src/tests/capability-consistency.ts";
import { capabilityConsistencyReport, checkCapabilityConsistency } from "../src/tests/capability-consistency.ts";

const issuer = "https://issuer.example.test";
const asMetadata = (body: Record<string, unknown>, status = 200): CapabilityObservations => ({
  authorizationMetadata: { body: { issuer, ...body }, expectedIssuer: issuer, status },
});
const records = (body: unknown, status = 200): CapabilityObservations => ({
  resourceRead: { body, kind: "record-list", status },
});
const view = (status = 200, fields: unknown = ["title"]): CapabilityObservations => ({
  viewSelection: {
    status,
    expectedViewFields: ["title"],
    observedNoViewFields: ["title", "kind"],
    observedViewFields: fields,
  },
});

const observations: readonly (readonly [ConsistencyItem, CapabilityObservations, string])[] = [
  ["token-revocation", asMetadata({ revocation_endpoint: `${issuer}/revoke` }), "revocation_endpoint"],
  ["localized-review", asMetadata({ ui_locales_supported: ["en-US", "es"] }), "ui_locales_supported"],
  [
    "refresh-tokens",
    asMetadata({ grant_types_supported: ["authorization_code", "refresh_token"] }),
    "grant_types_supported",
  ],
  [
    "freshness",
    records({ object: "list", data: [], freshness: [{ instance_id: "local-a", last_success_at: null }] }),
    "freshness",
  ],
  ["views", view(), "named view"],
  [
    "par",
    asMetadata({ pushed_authorization_request_endpoint: `${issuer}/par` }),
    "pushed_authorization_request_endpoint",
  ],
  [
    "confidential-clients",
    asMetadata({ token_endpoint_auth_methods_supported: ["none", "private_key_jwt"] }),
    "token_endpoint_auth_methods_supported",
  ],
];

for (const [item, evidence, sign] of observations) {
  test(`${item}: a matching maker answer passes and a contradictory one fails`, () => {
    assert.equal(checkCapabilityConsistency(item, { [item]: true }, evidence).outcome, "pass");
    const contradiction = checkCapabilityConsistency(item, { [item]: false }, evidence);
    assert.equal(contradiction.outcome, "fail");
    assert.equal(contradiction.item, item);
    assert.equal(contradiction.answer, false);
    assert.ok(contradiction.reason.text.includes(item));
    assert.ok(contradiction.reason.text.includes("answered no"));
    assert.ok(contradiction.reason.text.includes(sign));
    const unanswered = checkCapabilityConsistency(item, {}, evidence);
    assert.equal(unanswered.outcome, "not-run");
    assert.equal(unanswered.reason.code, `control:capability:${item}`);
  });
}

test("only explicit inventories establish a negative advertisement", () => {
  const grants = asMetadata({ grant_types_supported: ["authorization_code"] });
  const methods = asMetadata({ token_endpoint_auth_methods_supported: ["none"] });
  assert.equal(checkCapabilityConsistency("refresh-tokens", { "refresh-tokens": false }, grants).outcome, "pass");
  assert.equal(checkCapabilityConsistency("refresh-tokens", { "refresh-tokens": true }, grants).outcome, "fail");
  assert.equal(
    checkCapabilityConsistency("confidential-clients", { "confidential-clients": false }, methods).outcome,
    "pass"
  );
  assert.equal(
    checkCapabilityConsistency("confidential-clients", { "confidential-clients": true }, methods).outcome,
    "fail"
  );
});

test("missing or ambiguous wire signs stay not-run even after a no answer", () => {
  const ambiguous: readonly (readonly [ConsistencyItem, CapabilityObservations])[] = [
    ["token-revocation", asMetadata({})],
    ["localized-review", asMetadata({ ui_locales_supported: ["en-US"] })],
    ["localized-review", asMetadata({ ui_locales_supported: ["en-US", "en-us"] })],
    ["refresh-tokens", asMetadata({})],
    ["freshness", records({ object: "list", data: [] })],
    ["freshness", records({ object: "list", data: [{ freshness: [] }] })],
    ["views", view(200, ["title", "kind"])],
    ["par", asMetadata({ pushed_authorization_request_endpoint: "" })],
    ["confidential-clients", asMetadata({ token_endpoint_auth_methods_supported: ["none", "unknown-method"] })],
    [
      "token-revocation",
      asMetadata({ issuer: "https://different.example.test", revocation_endpoint: `${issuer}/revoke` }),
    ],
  ];
  for (const [item, evidence] of ambiguous) {
    const finding = checkCapabilityConsistency(item, { [item]: false }, evidence);
    assert.equal(finding.outcome, "not-run", item);
    assert.equal(finding.reason.code, `fixture:${item}`);
  }
});

test("429 and 5xx decide nothing regardless of response content", () => {
  for (const evidence of [
    asMetadata({ revocation_endpoint: `${issuer}/revoke` }, 429),
    asMetadata({ revocation_endpoint: `${issuer}/revoke` }, 503),
  ]) {
    const finding = checkCapabilityConsistency("token-revocation", { "token-revocation": false }, evidence);
    assert.equal(finding.outcome, "inconclusive");
    assert.equal(finding.reason.code, "rerun");
  }
  assert.equal(
    checkCapabilityConsistency("freshness", { freshness: true }, records({ freshness: [] }, 502)).outcome,
    "inconclusive"
  );
  assert.equal(checkCapabilityConsistency("views", { views: true }, view(429)).outcome, "inconclusive");
});

test("the diagnostic aggregates without changing the caller's capability answers", () => {
  const answers = Object.freeze({ "refresh-tokens": false });
  const result = capabilityConsistencyReport(answers, asMetadata({ grant_types_supported: ["refresh_token"] }));
  assert.equal(result.caseId, "capability-consistency");
  assert.equal(result.outcome, "fail");
  assert.equal(result.findings.find(({ item }) => item === "refresh-tokens")?.outcome, "fail");
  assert.equal(result.findings.find(({ item }) => item === "views")?.outcome, "not-run");
  assert.deepEqual(answers, { "refresh-tokens": false });
});

test("guided init worksheets decide case execution, and contradictory attached evidence gets its own report row", async (testContext) => {
  const dir = mkdtempSync(join(tmpdir(), "pdpp-worksheets-fixture-"));
  testContext.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(
    join(dir, "answers.json"),
    JSON.stringify({
      roles: ["authorization-server"],
      topology: "co-located",
      deployment: "test",
      capabilities: { "token-revocation": false },
    })
  );
  const init = new URL("../src/cli/guided-start.ts", import.meta.url).href;
  const generated = spawnSync(
    process.execPath,
    [
      "--import",
      import.meta.resolve("tsx"),
      "--input-type=module",
      "-e",
      `import { runGuidedStart } from ${JSON.stringify(init)}; process.exitCode = await runGuidedStart(["--answers", "answers.json"]);`,
    ],
    { cwd: dir, encoding: "utf8" }
  );
  assert.equal(generated.status, 0, generated.stderr);

  const operations: string[] = [];
  const adapter = {
    targetId: "synthetic-worksheet",
    targetVersion: "1",
    baseUrl: issuer,
    roles: ["authorization-server"],
    capabilities: {
      incrementalSync: false,
      ownerTokens: false,
      separatedDeployment: false,
      selfExport: false,
      singleUseGrants: false,
      views: false,
    },
    async setup() {
      operations.push("setup");
      return { streams: [] };
    },
    async capabilityObservations() {
      operations.push("capability-consistency");
      return asMetadata({ revocation_endpoint: `${issuer}/revoke` });
    },
    async teardown() {
      operations.push("teardown");
    },
    async issueGrant() {
      throw new Error("No grant issuance in this fixture.");
    },
    async revokeGrant() {
      throw new Error("No grant revocation in this fixture.");
    },
    async ownerToken() {
      throw new Error("No owner token in this fixture.");
    },
  } satisfies TargetAdapter;
  const cases: readonly ConformanceCase[] = [
    {
      caseId: "AS-25/advertises-supported-revocation-endpoint",
      requirementId: "AS-25",
      assertion: "Run the synthetic conditional check.",
      async run() {
        operations.push("conditional");
        return { outcome: "pass" };
      },
    },
    {
      caseId: "AS-1/worksheet-unconditional-control",
      requirementId: "AS-1",
      assertion: "Run the synthetic unconditional check.",
      async run() {
        operations.push("unconditional");
        return { outcome: "pass" };
      },
    },
  ];
  const unselected = await runSuite(adapter, cases);
  assert.deepEqual(operations, ["setup", "conditional", "unconditional", "teardown"]);
  assert.equal(unselected.capabilityConsistency, undefined);

  // On the old source this API is absent. Keep running the real suite so the
  // acceptance test goes red on actual selection, not on an import error.
  const guided = await import("../src/cli/guided-start.ts");
  const read = Reflect.get(guided, "readRunWorksheets") as
    | ((options: { directory: string; pics?: string; pixit?: string }) => {
        pics?: { answers: Record<string, boolean | null> };
        files: readonly string[];
      })
    | undefined;
  const defaultDocs = read?.({ directory: dir });
  operations.length = 0;
  const options = {
    verifyTarget: () => undefined,
    ...(defaultDocs?.pics && { capabilityAnswers: defaultDocs.pics.answers }),
  };
  const report = await runSuite(adapter, cases, options);
  assert.deepEqual(operations, ["setup", "capability-consistency", "unconditional", "teardown"]);
  assert.equal(defaultDocs?.pics?.answers["token-revocation"], false);
  assert.equal(report.clauseCoverage.mustTotal, unselected.clauseCoverage.mustTotal);
  assert.equal(report.clauseCoverage.total, unselected.clauseCoverage.total);
  assert.equal(report.capabilityConsistency?.caseId, "capability-consistency");
  assert.equal(report.capabilityConsistency?.outcome, "fail");
  const contradiction = report.capabilityConsistency?.findings.find(({ item }) => item === "token-revocation");
  assert.ok(contradiction && "reason" in contradiction);
  assert.equal(contradiction.answer, false);
  assert.match(contradiction.reason.text, /answered no.*revocation_endpoint/iu);
  assert.equal(exitCodeFor(report), 1);
  const held = report.requirements
    .find(({ requirement }) => requirement.id === "AS-25")
    ?.cases.find(({ caseId }) => caseId === "AS-25/advertises-supported-revocation-endpoint");
  assert.equal(held?.outcome, "not-verified");

  renameSync(join(dir, "pics.yaml"), join(dir, "capabilities.yaml"));
  renameSync(join(dir, "pixit.yaml"), join(dir, "deployment.yaml"));
  assert.deepEqual(
    read?.({ directory: dir, pics: "capabilities.yaml", pixit: "deployment.yaml" })?.pics,
    defaultDocs?.pics
  );

  writeFileSync(
    join(dir, "capabilities.yaml"),
    [
      "schemaVersion: 1",
      "roles: [authorization-server]",
      "items:",
      "  - item: imaginary-feature",
      "    answer: neither",
      "  - item: token-revocation",
      "    answer: true",
      "  - item: token-revocation",
      "    answer: false",
    ].join("\n")
  );
  writeFileSync(join(dir, "deployment.yaml"), "schemaVersion: 1\ntarget:\n  baseUrl: ftp://fixture.example\n");
  assert.throws(
    () => read?.({ directory: dir, pics: "capabilities.yaml", pixit: "deployment.yaml" }),
    (error: unknown) => {
      assert.ok(error instanceof Error);
      for (const problem of [
        "unknown capability item imaginary-feature",
        "answer must be true, false or null",
        "duplicate capability item token-revocation",
        "target.baseUrl is not a valid target setting",
      ]) {
        assert.ok(error.message.includes(problem));
      }
      return true;
    }
  );
});

test("a recommendation stays selected even when it shares an opted-out capability trigger", () => {
  const record = requirementRecord("AS-25");
  assert.equal(matchesGuidedCapability(GUIDED_CAPABILITIES["token-revocation"], record), true);
  for (const level of ["should", "should-not"] as const) {
    assert.equal(matchesGuidedCapability(GUIDED_CAPABILITIES["token-revocation"], { ...record, level }), false);
  }
});
