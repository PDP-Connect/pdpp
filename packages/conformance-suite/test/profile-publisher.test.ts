// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { inspectProfilePublisherEvidence } from "../src/profile-publisher.ts";
import { inspectReportVerdicts } from "../src/publisher/report-verdicts.ts";
import { inspectReportClassification } from "../src/report/classification.ts";

const sha = (label: Uint8Array | string) => createHash("sha256").update(label).digest("hex");

function observations(clauseId: string, evidence?: unknown) {
  return {
    formatVersion: 1,
    provenance: "synthetic",
    clauseId,
    applicability: "applicable",
    profile: {
      documentSha256: sha("companion specification"),
      version: "experimental-profile-v1",
      binding: "example-companion-binding",
      deploymentSha256: sha("test deployment manifest"),
      featureInventorySha256: sha("test feature inventory"),
    },
    evidence,
  };
}

function evaluate(clauseId: string, evidence: unknown) {
  return inspectProfilePublisherEvidence(Buffer.from(JSON.stringify(observations(clauseId, evidence))));
}

const packageRef = sha("companion package alias");

function child(name: string) {
  const association = {
    sourceRef: sha(`source ${name}`),
    clientRef: sha("same synthetic client for both grants"),
    resourceRef: sha(`resource ${name}`),
    projectionSha256: sha(`same-named record with distinct fixture data ${name}`),
  };
  const grant = sha(`frozen approved grant ${name}`);
  return {
    approved: {
      ...association,
      captureSha256: sha(`owner-approved grant ${name}`),
      grantSha256: grant,
      localName: "shared-local-name",
    },
    control: {
      ...association,
      captureSha256: sha(`single-grant control ${name}`),
      credentialRef: sha(`single-grant alias ${name}`),
      outcome: "allowed",
    },
    dispatch: {
      ...association,
      captureSha256: sha(`ordinary companion dispatch ${name}`),
      credentialRef: packageRef,
      requestedChild: grant,
      dispatchedChild: grant,
      enforcedGrantSha256: grant,
      outcome: "allowed",
    },
  };
}

// The frozen Core clause is the oracle. A direct Core read alone exercises
// neither the normal child dispatch nor the actual enforced client association.
test("7.3-11 detects swapped dispatch, source and client associations with overlapping names", () => {
  const first = child("a");
  const second = child("b");
  const issued = {
    captureSha256: sha("ordinary companion package issuance"),
    credentialRef: packageRef,
    grantSha256s: [first.approved.grantSha256, second.approved.grantSha256],
  };
  const check = (candidate: unknown) => evaluate("7.3-11", { package: issued, children: [first, candidate] }).status;

  assert.equal(check(second), "incomplete", "synthetic evidence cannot report a deployment pass");
  assert.equal(evaluate("7.3-11", { children: [first, second] }).status, "incomplete");
  assert.equal(
    check({ ...second, dispatch: { ...second.dispatch, dispatchedChild: first.approved.grantSha256 } }),
    "fail"
  );
  assert.equal(check({ ...second, dispatch: { ...second.dispatch, sourceRef: first.approved.sourceRef } }), "fail");
  assert.equal(check({ ...second, dispatch: { ...second.dispatch, clientRef: sha("wrong client") } }), "fail");
  assert.equal(check({ ...second, dispatch: { ...second.dispatch, clientRef: null } }), "fail");
  assert.equal(check({ ...second, dispatch: { ...second.dispatch, clientRef: undefined } }), "incomplete");
  assert.equal(
    check({ ...second, dispatch: { ...second.dispatch, credentialRef: second.control.credentialRef } }),
    "incomplete"
  );
  assert.equal(check({ ...second, control: { ...second.control, outcome: "denied" } }), "incomplete");
});

function readWindow() {
  const first = {
    accessMode: "single_use",
    captureSha256: sha("first token issuance"),
    credentialRef: sha("first token alias"),
    grantSha256: sha("single-use grant"),
    familyRef: sha("refresh family alias"),
    issuedAt: 100,
    expiresAt: 200,
  };
  const successor = {
    ...first,
    captureSha256: sha("same-family successor issuance"),
    credentialRef: sha("successor alias"),
    issuedAt: 150,
    expiresAt: 300,
  };
  const path = (name: string) => {
    const operationSha256 = sha(`read inputs ${name}`);
    const artifactRef = sha(`artifact alias ${name}`);
    const common = { credentialRef: successor.credentialRef, grantSha256: successor.grantSha256, operationSha256 };
    return {
      before: { ...common, artifactRef, captureSha256: sha(`before ${name}`), at: 199, outcome: "allowed" },
      boundary: { ...common, artifactRef, captureSha256: sha(`boundary ${name}`), at: 200, outcome: "denied" },
      control: {
        operationSha256,
        captureSha256: sha(`continuous control ${name}`),
        artifactRef: sha(`continuous artifact alias ${name}`),
        artifactIssuedAt: 190,
        credentialRef: sha(`continuous token alias ${name}`),
        grantSha256: sha("separately approved continuous grant"),
        at: 200,
        accessMode: "continuous",
        validUntil: 300,
        outcome: "allowed",
      },
    };
  };
  return {
    first,
    successor,
    grantExpiresAt: null,
    "live-read": path("live"),
    "cached-read": { ...path("cached"), support: "supported", artifactIssuedAt: 190, artifactExpiresAt: 250 },
    "signed-url": { ...path("signed"), support: "supported", artifactIssuedAt: 190, artifactExpiresAt: 200 },
  };
}

// Core fixes the deadline at first issuance. One working route cannot show
// how a different route enforces that deadline.
test("7.8-2 independently detects a cached read or signed URL still allowed at the original deadline", () => {
  const evidence = readWindow();
  const result = evaluate("7.8-2", evidence);
  assert.equal(result.status, "incomplete");
  assert.deepEqual(
    result.findings.map(({ status }) => status),
    ["pass", "pass", "pass"]
  );

  for (const path of ["cached-read", "signed-url"] as const) {
    const capture = evidence[path];
    const faulty = { ...evidence, [path]: { ...capture, boundary: { ...capture.boundary, outcome: "allowed" } } };
    const observed = evaluate("7.8-2", faulty);
    assert.equal(observed.status, "fail");
    assert.deepEqual(
      observed.findings.filter(({ status }) => status === "fail").map(({ check }) => check),
      [path]
    );
  }
});

test("7.8-2 distinguishes absent paths, unavailable captures and competing expiry from an observed boundary denial", () => {
  const evidence = readWindow();
  const check = (overrides: object) => evaluate("7.8-2", { ...evidence, ...overrides });
  const signed = evidence["signed-url"];

  const absent = check({ "signed-url": { support: "not-supported" }, "cached-read": { support: "not-supported" } });
  assert.equal(absent.status, "incomplete");
  assert.deepEqual(
    absent.findings.map(({ status }) => status),
    ["pass", "incomplete", "incomplete"]
  );
  assert.equal(check({ "signed-url": undefined }).status, "incomplete");
  assert.equal(check({ successor: { ...evidence.successor, familyRef: sha("another family") } }).status, "incomplete");
  assert.equal(check({ successor: { ...evidence.successor, expiresAt: 200 } }).status, "incomplete");
  assert.equal(check({ grantExpiresAt: 200 }).status, "incomplete");
  assert.equal(check({ "signed-url": { ...signed, artifactExpiresAt: 199 } }).status, "incomplete");
  assert.equal(
    check({ "signed-url": { ...signed, control: { ...signed.control, artifactIssuedAt: 191 } } }).status,
    "incomplete"
  );
  assert.equal(
    check({ "signed-url": { ...signed, control: { ...signed.control, validUntil: 200 } } }).status,
    "incomplete"
  );
  assert.equal(check({ "signed-url": { ...signed, boundary: { ...signed.boundary, at: 201 } } }).status, "incomplete");
  assert.equal(
    check({ "signed-url": { ...signed, boundary: { ...signed.boundary, artifactRef: undefined } } }).status,
    "incomplete"
  );
  assert.equal(
    check({ "cached-read": { ...evidence["live-read"], support: "supported", artifactExpiresAt: 250 } }).status,
    "incomplete"
  );
});

function coreReads() {
  const grantSha256 = sha("frozen grant for both routes");
  const inside = { operationSha256: sha("in-scope field read"), projectionSha256: sha("approved fixture projection") };
  const outside = { operationSha256: sha("read requesting fixture field outside grant") };
  const route = (name: string) => {
    const context = { grantSha256, requestedCore: "0.1", selectedCore: "0.1" };
    return {
      inside: { ...context, ...inside, captureSha256: sha(`${name} inside`), httpStatus: 200 },
      outside: {
        ...context,
        ...outside,
        captureSha256: sha(`${name} outside`),
        httpStatus: 403,
        errorCode: "field_not_granted",
        disclosed: false,
      },
    };
  };
  return { grantSha256, inside, outside, direct: route("direct"), companion: route("companion") };
}

// Identical selected versions alone cannot distinguish an adapter that
// broadens projection or drops a Core denial. The fixture and direct path are
// separate controls.
test("8.17-2 compares the negotiated contract, projection and outside-grant refusal through the companion", () => {
  const evidence = coreReads();
  const { companion, direct } = evidence;
  const check = (overrides: object) => evaluate("8.17-2", { ...evidence, ...overrides });

  assert.equal(check({}).status, "incomplete", "synthetic evidence cannot report a deployment pass");
  assert.equal(
    check({ companion: { ...companion, inside: { ...companion.inside, selectedCore: "1.0" } } }).status,
    "fail"
  );
  assert.equal(
    check({ companion: { ...companion, inside: { ...companion.inside, requestedCore: null } } }).status,
    "fail"
  );
  assert.equal(
    check({ companion: { ...companion, inside: { ...companion.inside, projectionSha256: sha("broader projection") } } })
      .status,
    "fail"
  );
  assert.equal(
    check({ companion: { ...companion, outside: { ...companion.outside, httpStatus: 200 } } }).status,
    "fail"
  );
  assert.equal(
    check({ companion: { ...companion, outside: { ...companion.outside, errorCode: "not_found" } } }).status,
    "fail"
  );
  assert.equal(
    check({ companion: { ...companion, outside: { ...companion.outside, disclosed: true } } }).status,
    "fail"
  );
  assert.equal(check({ direct: { ...direct, outside: { ...direct.outside, httpStatus: 200 } } }).status, "incomplete");
  assert.equal(check({ companion: { ...companion, outside: {} } }).status, "incomplete");
  for (const httpStatus of [429, 503]) {
    assert.equal(
      check({ companion: { ...companion, inside: { ...companion.inside, httpStatus } } }).status,
      "incomplete"
    );
    assert.equal(
      check({ companion: { ...companion, outside: { ...companion.outside, httpStatus, selectedCore: null } } }).status,
      "incomplete"
    );
    assert.equal(
      check({ companion: { ...companion, inside: { ...companion.inside, httpStatus, selectedCore: "1.0" } } }).status,
      "fail"
    );
    assert.equal(
      check({ companion: { ...companion, outside: { ...companion.outside, httpStatus, disclosed: true } } }).status,
      "fail"
    );
  }
});

const cli = fileURLToPath(new URL("../src/profile-publisher-cli.ts", import.meta.url));

test("the standalone publisher command pins each observation file and emits only safe, separately scoped findings", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "profile-publisher-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "observations.json");
  const invoke = (document: object) => {
    const bytes = Buffer.from(JSON.stringify(document));
    writeFileSync(path, bytes);
    const run = spawnSync(process.execPath, ["--import", "tsx", cli, "--observations", path], { encoding: "utf-8" });
    assert.ifError(run.error);
    return { ...run, bytes };
  };

  const fixture = observations("8.17-2", coreReads());
  const noEcho = "INERT-DO-NOT-ECHO";
  const run = invoke({ ...fixture, profile: { ...fixture.profile, binding: noEcho } });
  assert.equal(run.status, 2, run.stderr);
  assert.ok(!run.stdout.includes(noEcho));
  const output = JSON.parse(run.stdout);
  assert.equal(output.kind, "document-inspection");
  assert.equal(output.runVerdict, false);
  assert.equal(output.status, undefined);
  const { inspection: result } = output;
  assert.equal(result.actor, "profile-publisher");
  assert.equal(result.provenance, "synthetic");
  assert.equal(result.status, "incomplete");
  assert.equal(result.clauseId, "8.17-2");
  assert.equal(result.checkId, "companion-core-contract");
  assert.equal(result.profile.bindingSha256, sha(noEcho));
  assert.equal(result.profile.versionSha256, sha(fixture.profile.version));
  assert.equal(result.profile.documentSha256, fixture.profile.documentSha256);
  assert.equal(result.profile.deploymentSha256, fixture.profile.deploymentSha256);
  assert.equal(result.observationsSha256, sha(run.bytes));

  const unbound = invoke({ ...fixture, provenance: "deployment" });
  assert.equal(unbound.status, 0);
  assert.equal(JSON.parse(unbound.stdout).inspection.status, "pass");
  for (const read of [inspectReportClassification, inspectReportVerdicts, inspectProfilePublisherEvidence]) {
    assert.throws(() => read(Buffer.from(unbound.stdout)));
  }
  const inventory = JSON.stringify({ "8.17-2": false });
  const selfDeclaredAbsence = invoke({
    ...fixture,
    provenance: "deployment",
    applicability: "not-applicable",
    profile: { ...fixture.profile, featureInventorySha256: sha(inventory) },
    evidence: { featureInventory: inventory },
  });
  assert.equal(selfDeclaredAbsence.status, 2);
  assert.equal(JSON.parse(selfDeclaredAbsence.stdout).inspection.status, "incomplete");

  const failed = coreReads();
  failed.companion.outside.httpStatus = 200;
  assert.equal(invoke({ ...fixture, evidence: failed }).status, 1);
  assert.equal(invoke({ ...fixture, applicability: undefined }).status, 2);
  const absent = invoke({ ...fixture, applicability: "not-applicable", evidence: undefined });
  assert.equal(absent.status, 2);
  assert.equal(JSON.parse(absent.stdout).inspection.status, "incomplete");
});

// An observed failure wins over a missing input that only limits how a denial or a clean result is read.
test("7.8-2 keeps an observed boundary allow when the independent control is missing", () => {
  const evidence = readWindow();
  for (const path of ["live-read", "cached-read", "signed-url"] as const) {
    const capture = evidence[path];
    const faulty = {
      ...evidence,
      [path]: { ...capture, boundary: { ...capture.boundary, outcome: "allowed" }, control: undefined },
    };
    const observed = evaluate("7.8-2", faulty);
    assert.deepEqual(
      observed.findings.filter(({ status }) => status === "fail").map(({ check }) => check),
      [path]
    );
  }
  // Without a matched successor read before the deadline, an allow proves nothing about this successor.
  const live = evidence["live-read"];
  const unmatched = {
    ...evidence,
    "live-read": {
      ...live,
      boundary: { ...live.boundary, outcome: "allowed", credentialRef: sha("another credential") },
      control: undefined,
    },
  };
  assert.equal(evaluate("7.8-2", unmatched).findings[0]?.status, "incomplete");
  // A missing control still keeps a denial incomplete.
  assert.equal(evaluate("7.8-2", { ...evidence, "live-read": { ...live, control: undefined } }).status, "incomplete");
});

test("8.17-2 keeps a known companion mismatch when an unrelated field is missing", () => {
  const evidence = coreReads();
  const { companion } = evidence;
  const check = (overrides: object) => evaluate("8.17-2", { ...evidence, ...overrides });
  const inside = { ...companion.inside, selectedCore: "1.0", requestedCore: undefined };
  assert.equal(check({ companion: { ...companion, inside } }).status, "fail");
  const widened = { ...companion.inside, grantSha256: sha("a wider grant"), selectedCore: undefined };
  assert.equal(check({ companion: { ...companion, inside: widened } }).status, "fail");
  const wrongProjection = {
    ...companion.inside,
    projectionSha256: sha("broader projection"),
    requestedCore: undefined,
  };
  assert.equal(check({ companion: { ...companion, inside: wrongProjection } }).status, "fail");
  const disclosed = { ...companion.outside, disclosed: true, errorCode: undefined };
  assert.equal(check({ companion: { ...companion, outside: disclosed } }).status, "fail");
  // With nothing known to be wrong, a missing field is still an incomplete observation.
  const missing = { ...companion.inside, requestedCore: undefined };
  assert.equal(check({ companion: { ...companion, inside: missing } }).status, "incomplete");
});

test("7.3-11 keeps a child enforced under a different grant when another association is missing", () => {
  const first = child("a");
  const second = child("b");
  const issued = {
    captureSha256: sha("ordinary companion package issuance"),
    credentialRef: packageRef,
    grantSha256s: [first.approved.grantSha256, second.approved.grantSha256],
  };
  const run = (dispatch: object) =>
    evaluate("7.3-11", {
      package: issued,
      children: [first, { ...second, dispatch: { ...second.dispatch, ...dispatch } }],
    });
  const wrongGrant = run({ dispatchedChild: first.approved.grantSha256, sourceRef: undefined });
  assert.equal(wrongGrant.findings[1]?.status, "fail");
  assert.equal(wrongGrant.status, "fail");
  const wrongClient = run({ clientRef: sha("wrong client"), resourceRef: undefined });
  assert.equal(wrongClient.findings[1]?.status, "fail");
  // With nothing known to be wrong, the missing association stays incomplete.
  assert.equal(run({ sourceRef: undefined }).findings[1]?.status, "incomplete");
});
