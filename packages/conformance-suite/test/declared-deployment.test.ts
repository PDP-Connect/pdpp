// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { createServer } from "node:http";
import { test } from "node:test";
import type { TargetAdapter } from "../src/harness/adapter.ts";
import type { ResourcesFamily } from "../src/harness/families/resources.ts";
import { closeLoopback, listenLoopback } from "../src/harness/loopback.ts";
import { startResourceStandIn } from "../src/harness/standins/resources.ts";
import { renderAssessmentMarkdown } from "../src/report/assessment-markdown.ts";
import { ed25519Verifier, statementPayload, statementSha256, subjectSha256 } from "../src/report/attestation.ts";
import { ALL_CASES, assessFamiliesObserved, runAssessedSuite } from "../src/suite.ts";
import { SelfTestAdapter } from "../src/targets/self-test-adapter.ts";

const file = "conformance/statements/declared-facts.json";
const target = { targetId: "fixture", targetVersion: "release-a" };
const subject = { party: { id: "fixture" }, artifactSha256: ["a".repeat(64)], configSha256: "b".repeat(64) };
const keys = generateKeyPairSync("ed25519");
const publicKey = keys.publicKey.export({ type: "spki", format: "pem" }).toString();
const context = {
  now: new Date("2026-12-12T00:00:00Z"),
  subject,
  verifier: ed25519Verifier({ fixture: publicKey }),
  revokedStatementSha256: new Set<string>(),
};
const artefact = Buffer.from("synthetic launcher trace");
const artifactDigest = createHash("sha256").update(artefact).digest("hex");
const roles = {
  claimed: ["authorization-server", "resource-server"],
  notClaimed: [
    "client",
    "collection-runtime",
    "conformance-report-publisher",
    "data-holder",
    "declaration-publisher",
    "profile-publisher",
    "registry-maintainer",
    "source-declaration",
    "specification-publisher",
  ],
};

function byCode(a: string, b: string): number {
  if (a === b) {
    return 0;
  }
  return a < b ? -1 : 1;
}

function canonical(value: unknown): string {
  return JSON.stringify(value, (_key, item: unknown) =>
    item && typeof item === "object" && !Array.isArray(item)
      ? Object.fromEntries(
          Object.keys(item)
            .sort(byCode)
            .map((key) => [key, (item as Record<string, unknown>)[key]])
        )
      : item
  );
}

function signedFile(
  options: {
    readonly signer?: string;
    readonly expiresAt?: string;
    readonly deployment?: typeof target;
    readonly facts?: readonly unknown[];
  } = {}
) {
  const body = {
    type: "pdpp.declared-deployment",
    schemaVersion: 1,
    deployment: options.deployment ?? target,
    facts: options.facts ?? [
      { id: "as-rs-one-process", value: true, corroboration: [{ artifact: "trace", sha256: artifactDigest }] },
      { id: "claimed-roles", value: roles, corroboration: [] },
    ],
  };
  const fields = {
    expiresAt: options.expiresAt ?? "2027-01-01T00:00:00Z",
    issuedAt: "2026-12-01T00:00:00Z",
    kind: "self-signed" as const,
    requirementIds: [],
    signer: options.signer ?? "fixture",
    statement: canonical(body),
    subjectSha256: subjectSha256(subject),
  };
  const { type: _, ...data } = body;
  return {
    ...data,
    ...fields,
    signature: sign(null, Buffer.from(statementPayload(fields)), keys.privateKey).toString("base64"),
  };
}

function input(document: unknown) {
  return { file, document, context, readArtifact: (name: string) => (name === "trace" ? artefact : undefined) };
}

function assess(document: unknown) {
  return assessFamiliesObserved(target, ["authorization-server", "resource-server", "client"], {
    declaredFacts: input(document),
    rerun: { caseIds: new Set() },
  });
}

const refusalCases: readonly [string, () => unknown, RegExp][] = [
  ["unsigned", () => ({ ...signedFile(), signature: "" }), /signature.*missing|unsigned|no signature/iu],
  ["bad signature", () => ({ ...signedFile(), signature: "c2lnbmF0dXJl" }), /signature.*verif|bad-signature/iu],
  ["expired", () => signedFile({ expiresAt: "2026-12-10T00:00:00Z" }), /expired/iu],
  ["untrusted", () => signedFile({ signer: "outside" }), /trust root/iu],
  [
    "unknown fact",
    () => signedFile({ facts: [{ id: "no-replica", value: true, corroboration: [] }] }),
    /unknown.*fact/iu,
  ],
  [
    "repeated fact",
    () => {
      const fact = { id: "as-rs-one-process", value: true, corroboration: [] };
      return signedFile({ facts: [fact, fact] });
    },
    /repeat|duplicate/iu,
  ],
  ["bad value", () => signedFile({ facts: [{ id: "as-rs-one-process", value: false, corroboration: [] }] }), /value/iu],
  [
    "modified roles",
    () => {
      const document = signedFile();
      return {
        ...document,
        facts: [
          { id: "claimed-roles", value: { claimed: roles.notClaimed, notClaimed: roles.claimed }, corroboration: [] },
        ],
      };
    },
    /statement.*match|signature/iu,
  ],
  [
    "digest mismatch",
    () =>
      signedFile({
        facts: [
          { id: "as-rs-one-process", value: true, corroboration: [{ artifact: "trace", sha256: "1".repeat(64) }] },
        ],
      }),
    /digest.*match|sha-256.*match/iu,
  ],
  [
    "deployment mismatch",
    () => signedFile({ deployment: { ...target, targetVersion: "release-b" } }),
    /deployment.*match/iu,
  ],
];

for (const [label, document, diagnostic] of refusalCases) {
  test(`the kit refuses a declared-facts file with ${label}`, async () => {
    await assert.rejects(assess(document()), diagnostic);
  });
}

const topology = [
  "8.3-1",
  "8.L2002d",
  "8.3-7",
  "8.L2006b",
  "8.L2006c",
  "8.3-10",
  "8.3-17a",
  "8.3-17b",
  "AS-18a",
  "RS-3a",
  "RS-24a",
  "RS-24b",
  "D1a-7",
  "S10-token-security-1",
  "S10-token-security-2",
];

test("a signed Vana declaration derives exactly the 15 topology exclusions and sources role scope", async () => {
  const document = signedFile();
  const { assessment } = await assess(document);
  const records = new Map(assessment.records.map((row) => [row.record.id, row]));
  const digest = statementSha256(document);
  for (const id of topology) {
    const row = records.get(id);
    assert.ok(row?.state === "not-applicable" && "condition" in row.basis, id);
    assert.deepEqual(
      row.basis.declaredDeployment,
      {
        source: "Declared",
        file,
        payloadSha256: digest,
        corroboration: [{ artifact: "trace", sha256: artifactDigest }],
      },
      id
    );
  }
  const declared = assessment.records.filter(
    (row) => row.state === "not-applicable" && "condition" in row.basis && row.basis.declaredDeployment
  );
  assert.deepEqual(declared.map((row) => row.record.id).sort(byCode), [...topology].sort(byCode));
  for (const id of ["8.L2006d", "8.3-11", "RS-3b", "D1a-6", "8.3-16"]) {
    assert.notEqual(records.get(id)?.state, "not-applicable", id);
  }
  for (const id of ["C2-2", "C2-3", "C8-4", "C8-5", "CL-1", "P3-4"]) {
    const row = records.get(id);
    assert.ok(row?.state === "not-applicable" && "role" in row.basis, id);
    assert.equal(row.basis.declaredDeployment?.file, file, id);
    assert.equal(row.basis.declaredDeployment?.runCheck, "none-possible", id);
  }
  const markdown = renderAssessmentMarkdown(assessment);
  assert.equal(markdown.match(/Not applicable, by declared deployment/gu)?.length, 15);
  assert.ok(markdown.includes(digest));
  assert.ok(markdown.includes("by declared deployment (no check against the run is possible)"));
});

test("the sparse-read case retains the unconditional record's independent result", async () => {
  const sparse = ALL_CASES.find(({ caseId }) =>
    caseId.endsWith("/separated-sparse-read-follows-frozen-introspected-floor")
  );
  assert.ok(sparse);
  const adapter = new SelfTestAdapter();
  const fixture: TargetAdapter = Object.assign(adapter, target, {
    capabilities: { ...adapter.capabilities, separatedDeployment: false },
  });
  const resources = await startResourceStandIn();
  const { records, streams } = resources.fixture.cast;
  const emptied = new Set<string>();
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://fixture.invalid");
    if (
      request.method !== "GET" ||
      url.pathname !== `/v1/streams/${streams.primary}/records/${records.shared}` ||
      url.searchParams.get("fields") !== "title" ||
      request.headers["pdpp-version"] !== "0.1"
    ) {
      response.writeHead(404).end();
      return;
    }
    const bearer = request.headers.authorization?.slice(7) ?? "";
    const data = emptied.has(bearer) ? { title: "Sample" } : { id: records.shared, title: "Sample" };
    response
      .writeHead(200, { "content-type": "application/json", "pdpp-version": "0.1" })
      .end(JSON.stringify({ object: "record", id: records.shared, data }));
  });
  try {
    const address = await listenLoopback(server);
    const { openSeparatedResources: _separated, introspection, ...local } = resources;
    assert.ok(introspection);
    Object.defineProperty(fixture, "families", {
      value: {
        resources: {
          ...local,
          queryBase: `http://127.0.0.1:${address.port}/v1`,
          introspection: {
            ...introspection,
            localEquivalent: true,
            answer(token: string, change: string) {
              assert.equal(change, "floor-emptied");
              emptied.add(token);
              return Promise.resolve();
            },
          },
        },
      },
    });
    const { assessment, observations } = await runAssessedSuite(
      fixture,
      [sparse],
      { declaredFacts: input(signedFile()), group: { legacy: new Set([sparse.caseId]), family: new Set() } },
      true
    );
    const [result] = observations.legacy;
    assert.equal(result?.byRecord?.["8.3-10"]?.outcome, "not-applicable");
    assert.equal(result?.byRecord?.["8.3-16"]?.outcome, "pass", JSON.stringify(result?.byRecord?.["8.3-16"]));
    const floor = assessment?.records.find(({ record }) => record.id === "8.3-16");
    assert.ok(floor?.state === "selected" && floor.verdict === "pass");
  } finally {
    await Promise.all([closeLoopback(server), resources.close()]);
  }
});

test("a separate-process boot manifest from the run contradicts all 15 declared topology exclusions", async () => {
  const document = signedFile();
  const { assessment } = await assessFamiliesObserved(
    {
      ...target,
      applicability: {
        topology: {
          state: "separated",
          evidence: [
            {
              kind: "role-manifest",
              observedState: "separated",
              sha256: artifactDigest,
              source: "this-run/boot-role-manifest",
            },
          ],
        },
      },
    },
    ["authorization-server", "resource-server"],
    {
      declaredFacts: input(document),
      rerun: { caseIds: new Set() },
    }
  );
  for (const id of topology) {
    const row = assessment.records.find(({ record }) => record.id === id);
    assert.ok(row?.state === "selected" && row.verdict === "fail", id);
    assert.ok(JSON.stringify(row.declaredContradiction).includes("this-run/boot-role-manifest"));
    assert.ok(JSON.stringify(row.declaredContradiction).includes(statementSha256(document)));
  }
  assert.ok(renderAssessmentMarkdown(assessment).includes("FAIL · AS-18a · The run contradicted"));
});

test("recorded replies from distinct deployed AS and RS origins contradict the topology fact", async () => {
  const evidence = (path: string) => ({
    request: { method: "POST", url: path, headers: {} },
    response: { status: 200, headers: {}, body: "{}" },
    wire: { request: { target: new URL(path).pathname, headers: {} }, response: { body: "{}", headers: {} } },
  });
  const document = signedFile();
  const { assessment } = await assessFamiliesObserved(
    {
      ...target,
      authorizationServerUrl: "https://as.example.invalid",
      baseUrl: "https://rs.example.invalid",
    },
    ["authorization-server", "resource-server"],
    {
      declaredFacts: input(document),
      rerun: { caseIds: new Set() },
      legacyResults: [
        {
          caseId: "recorded-adapter-path",
          requirementId: "AS-18",
          assertion: "Recorded HTTP replies from the two role endpoints.",
          outcome: "pass",
          durationMs: 0,
          evidence: [
            evidence("https://as.example.invalid/introspect"),
            evidence("https://rs.example.invalid/v1/records"),
          ],
        },
      ],
    }
  );
  const row = assessment.records.find(({ record }) => record.id === "AS-18a");
  assert.ok(row?.state === "selected" && row.verdict === "fail");
  assert.deepEqual(
    row.declaredContradiction?.evidence.map(({ source }) => source),
    ["Declared", "Recorded AS reply", "Recorded RS reply"]
  );
});

test("a launcher trace from the judged run contradicts co-location when the RS connects to its configured AS", async () => {
  const resources = await startResourceStandIn();
  try {
    assert.ok(resources.introspection);
    const resourcesWithHostTrace: ResourcesFamily = {
      ...resources,
      introspection: {
        ...resources.introspection,
        outbound: {
          mark: async () => 42,
          since: (mark) => {
            assert.equal(mark, 42);
            return Promise.resolve([{ family: "inet", address: "192.0.2.1", port: 443 }]);
          },
        },
      },
    };
    const { assessment } = await assessFamiliesObserved(
      {
        ...target,
        baseUrl: "https://192.0.2.2",
        authorizationServerUrl: "https://192.0.2.1",
        families: { resources: resourcesWithHostTrace },
      },
      ["authorization-server", "resource-server"],
      {
        declaredFacts: input(signedFile()),
        rerun: { caseIds: new Set() },
      }
    );
    const row = assessment.records.find(({ record }) => record.id === "AS-18a");
    assert.ok(row?.state === "selected" && row.verdict === "fail");
    assert.equal(row.declaredContradiction?.evidence[1]?.source, "Launcher host trace of the resource server process");
  } finally {
    await resources.close();
  }
});

test("unshipped corroboration is carried by name only", async () => {
  const document = signedFile({
    facts: [
      {
        id: "as-rs-one-process",
        value: true,
        corroboration: [{ artifact: "unshipped-trace", sha256: artifactDigest }],
      },
    ],
  });
  const { assessment } = await assess(document);
  const row = assessment.records.find(({ record }) => record.id === "AS-18a");
  assert.ok(row?.state === "not-applicable" && "condition" in row.basis);
  assert.deepEqual(row.basis.declaredDeployment?.corroboration, [{ artifact: "unshipped-trace" }]);
});
