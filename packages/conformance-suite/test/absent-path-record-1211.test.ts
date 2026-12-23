// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A case that measured its own issuance path absent (discovery does not offer it, a request on it was refused) stands
// outside a record whose trigger it does not match. It decides nothing for that record: the record's other cases decide
// it, and with none the record is Not run. A declared absence with no measured refusal is still an Error. Core 1818,
// 1814.

import assert from "node:assert/strict";
import { test } from "node:test";
import { assessPlan, buildAssessmentPlan, legacyAssertionResults } from "../src/report/plan.ts";
import type { AssertionResult, CaseResult } from "../src/report/result.ts";
import { once } from "node:events";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { notApplicable } from "../src/harness/runner.ts";
import { measuredAbsentPath } from "../src/tests/lifecycle-absent-path.ts";

const subject = { id: "fake adapter", version: "0", limits: [] };
const RECORD = "7.23-5";
const ABSENT = ["AS-44/D1a-no-device-code-issuance-from-restored-history", "AS-44/D1a-no-token-redelivery-issuance-from-restored-history"];
const evidence = [{ source: "s", observation: "o" }] as const;
const discovery = { source: "https://as.example/.well-known/oauth-authorization-server", observation: "Lists authorization_code and refresh_token only." };
const refusal = { source: "POST https://as.example/token", observation: "HTTP 400 unsupported_grant_type, no credential." };

const plan = buildAssessmentPlan({ roles: ["authorization-server"] });
const items = plan.cases.filter(({ requirement }) => requirement.id === RECORD);
const legacyId = (caseId: string) => `${caseId}@${RECORD}`;

function absentResult(caseId: string, measured: boolean): CaseResult {
  return {
    caseId,
    outcome: "not-applicable",
    assertion: "x",
    detail: "absent",
    evidence: [],
    applicability: {
      condition: { coreLine: 2560, condition: "device-code issuance is a deployed issuance or assessment path" },
      evidence: [{ source: "declared", observation: "Declared absent." }],
      recordEvidenceGap: "A deciding observation of the remaining applicable issuance paths.",
      ...(measured && { declaredAbsentPath: { path: "device-code", discovery, refusal } }),
    },
  } as never;
}

function recordOf(results: readonly AssertionResult[]) {
  const report = assessPlan({ subject, plan, results });
  const row = report.records.find(({ record }) => record.id === RECORD);
  assert.ok(row?.state === "selected" || row?.state === "not-applicable");
  return row;
}

const passing = (caseId: string): AssertionResult => {
  const legacy = items.find((item) => item.caseId === caseId)?.legacy?.caseId ?? caseId;
  return {
    caseId,
    outcome: "pass",
    evidence,
    testedOn: [{ assertion: "x", caseId: legacy, exchanges: [{ evidenceIndex: 1, operation: "GET /x", status: 200 }] }],
  } as never;
};

test("a measured absent path contributes nothing; the other cases decide the record and it names the path", () => {
  const legacy = items.flatMap(({ legacy: l }) => (l ? [l.caseId] : []));
  const legacyResults = legacyAssertionResults(plan, [
    ...ABSENT.map((id) => absentResult(id, true)),
  ]).filter(({ caseId }) => ABSENT.some((id) => caseId === legacyId(id)));
  assert.equal(legacyResults.length, 2);
  for (const result of legacyResults) {
    assert.ok(result.outcome === "not-applicable", JSON.stringify(result));
    assert.ok(result.absentPath);
  }
  const rest = items.filter(({ caseId }) => !ABSENT.some((id) => caseId === legacyId(id))).map(({ caseId }) => passing(caseId));
  assert.ok(rest.length > 0 && legacy.length === rest.length + 2);
  const row = recordOf([...legacyResults, ...rest]);
  assert.ok(row.state === "selected");
  assert.equal(row.verdict, "pass", JSON.stringify(row.reasons));
  assert.deepEqual(row.absentPaths?.map(({ path }) => path), ["device-code", "device-code"]);
  assert.deepEqual(row.absentPaths?.[0]?.evidence, [discovery, refusal]);
});

test("a declared absence with no measured refusal stays an Error", () => {
  const [result] = legacyAssertionResults(plan, [absentResult(ABSENT[0] as string, false)]).filter(
    ({ caseId }) => caseId === legacyId(ABSENT[0] as string)
  );
  assert.equal(result?.outcome, "error");
});

test("when every case of the record measured its path absent, the record is Not run, not Error and not Not applicable", () => {
  const only = items.filter(({ caseId }) => ABSENT.some((id) => caseId === legacyId(id)));
  const results = legacyAssertionResults(
    { ...plan, cases: only } as never,
    ABSENT.map((id) => absentResult(id, true))
  );
  const subset = { ...plan, entries: [{ kind: "cases", record: only[0]?.requirement, cases: only }], cases: only } as never;
  const report = assessPlan({ subject, plan: subset, results });
  const row = report.records.find(({ record }) => record.id === RECORD);
  assert.ok(row?.state === "selected");
  assert.equal(row.verdict, "not-run", JSON.stringify(row.reasons));
  assert.match(JSON.stringify(row.reasons), /deciding-observation/u);
});


const declared = notApplicable("Core line 2560: declared absent.", {
  condition: { coreLine: 2560, condition: "device-code issuance is a deployed issuance or assessment path" },
  evidence: [{ source: "declared", observation: "Declared absent." }],
  recordEvidenceGap: "gap",
});

async function asServer(grants: string[], tokenReply: (grantType: string) => { status: number; body: object }) {
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => {
      const { port } = server.address() as AddressInfo;
      res.setHeader("content-type", "application/json");
      if (req.url?.startsWith("/.well-known")) {
        res.end(JSON.stringify({ issuer: `http://127.0.0.1:${port}`, token_endpoint: `http://127.0.0.1:${port}/token`, grant_types_supported: grants }));
        return;
      }
      const grantType = new URLSearchParams(Buffer.concat(chunks).toString()).get("grant_type") ?? "";
      const reply = tokenReply(grantType);
      res.statusCode = reply.status;
      res.end(JSON.stringify(reply.body));
    });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address() as AddressInfo;
  return { metadataUrl: `http://127.0.0.1:${port}/.well-known/oauth-authorization-server`, close: () => server.close() };
}

const UNSUPPORTED = { status: 400, body: { error: "unsupported_grant_type" } };

test("device code: metadata does not offer it and the token endpoint refuses it, so the absence is measured", async () => {
  const as = await asServer(["authorization_code", "refresh_token"], () => UNSUPPORTED);
  try {
    const verdict = await measuredAbsentPath(as as never, "device-code", declared);
    assert.equal(verdict.outcome, "not-applicable");
    assert.ok(verdict.outcome === "not-applicable" && verdict.applicability.declaredAbsentPath?.path === "device-code");
    assert.match(JSON.stringify(verdict), /unsupported_grant_type/u);
  } finally {
    as.close();
  }
});

test("device code: a refusal that is not unsupported_grant_type, or an issued credential, measures nothing", async () => {
  for (const reply of [
    { status: 400, body: { error: "invalid_client" } },
    { status: 200, body: { access_token: "t" } },
    { status: 503, body: { error: "temporarily_unavailable" } },
  ]) {
    const as = await asServer(["authorization_code", "refresh_token"], () => reply);
    try {
      const verdict = await measuredAbsentPath(as as never, "device-code", declared);
      assert.ok(verdict.outcome === "not-applicable" && verdict.applicability.declaredAbsentPath === undefined, JSON.stringify(reply));
    } finally {
      as.close();
    }
  }
});

test("device code: metadata that offers the grant contradicts the declaration and is Not run", async () => {
  const as = await asServer(["authorization_code", "urn:ietf:params:oauth:grant-type:device_code"], () => UNSUPPORTED);
  try {
    assert.equal((await measuredAbsentPath(as as never, "device-code", declared)).outcome, "not-run");
  } finally {
    as.close();
  }
});

test("token re-delivery: the second exchange of one code is refused after the first issued", async () => {
  const as = await asServer(["authorization_code", "refresh_token"], () => UNSUPPORTED);
  try {
    for (const [second, measured] of [
      [{ status: 400, body: { error: "invalid_grant" } }, true],
      [{ status: 200, body: { access_token: "again" } }, false],
    ] as const) {
      let calls = 0;
      const fixture = {
        ...as,
        stageAuthorizationCode: async () => ({
          grantId: "g",
          attempt: async () => (++calls === 1 ? { status: 200, body: { access_token: "t" } } : second),
        }),
      };
      const verdict = await measuredAbsentPath(fixture as never, "token-redelivery", declared);
      assert.ok(verdict.outcome === "not-applicable");
      assert.equal(verdict.applicability.declaredAbsentPath !== undefined, measured);
    }
  } finally {
    as.close();
  }
});

// --- 7.23-14 (Core 1823): "a restore or failover". The restore half decides; a declared-absent replica decides nothing.
const FAILOVER = "7.23-14";
const REPLICA_CASES = [
  "AS-44/D1-stale-replica-never-promotes-obsolete-advance-election",
  "AS-44/D1-in-flight-introspection-rechecks-history-at-takeover",
];
const replicaItems = plan.cases.filter(({ requirement }) => requirement.id === FAILOVER);
const replicaLegacyId = (caseId: string) => `${caseId}@${FAILOVER}`;
const replicaDeclared = {
  path: "replica or failover of the authorization history",
  discovery: { source: "https://as.example/.well-known/oauth-authorization-server", observation: "The AS metadata document names no replica or failover endpoint." },
  refusal: { source: "packages/server/src/pdpp/replica-authorization.ts:175-190", observation: "Declared, not observable: no ordinary request can show that no replica exists." },
};
const replicaAbsentResult = (caseId: string, withPath: boolean): CaseResult =>
  ({
    caseId,
    outcome: "not-applicable",
    assertion: "x",
    detail: "absent",
    evidence: [],
    applicability: {
      condition: { coreLine: 1820, condition: "A replica or restored store may be unable to show that it includes those events (the replica half of the sentence)" },
      evidence: [{ source: "declared", observation: "Declared absent." }],
      recordEvidenceGap: "A deciding observation of a restored store, which the restore cases make.",
      ...(withPath && { declaredAbsentPath: replicaDeclared }),
    },
  }) as never;

test("7.23-14: a declared-absent replica decides nothing and the restore case decides the record", () => {
  const legacyResults = legacyAssertionResults(
    plan,
    REPLICA_CASES.map((id) => replicaAbsentResult(id, true))
  ).filter(({ caseId }) => REPLICA_CASES.some((id) => caseId === replicaLegacyId(id)));
  assert.equal(legacyResults.length, 2);
  for (const result of legacyResults) assert.ok(result.outcome === "not-applicable" && result.absentPath, JSON.stringify(result));
  const rest = replicaItems.filter(({ caseId }) => !REPLICA_CASES.some((id) => caseId === replicaLegacyId(id))).map(({ caseId }) => {
    const legacy = replicaItems.find((item) => item.caseId === caseId)?.legacy?.caseId ?? caseId;
    return {
      caseId,
      outcome: "pass",
      evidence,
      testedOn: [{ assertion: "x", caseId: legacy, exchanges: [{ evidenceIndex: 1, operation: "GET /x", status: 200 }] }],
    } as never as AssertionResult;
  });
  assert.ok(rest.length > 0);
  const report = assessPlan({ subject, plan, results: [...legacyResults, ...rest] });
  const row = report.records.find(({ record }) => record.id === FAILOVER);
  assert.ok(row?.state === "selected");
  assert.equal(row.verdict, "pass", JSON.stringify(row.reasons));
  assert.equal(row.absentPaths?.length, 2);
});

test("7.23-14: a declared-absent replica with no path stays an Error", () => {
  const [result] = legacyAssertionResults(plan, [replicaAbsentResult(REPLICA_CASES[0] as string, false)]).filter(
    ({ caseId }) => caseId === replicaLegacyId(REPLICA_CASES[0] as string)
  );
  assert.equal(result?.outcome, "error");
});

import { packagesAbsentPath, replicaAbsent } from "../src/tests/lifecycle-absent-path.ts";
import { DEFAULT_NAMES } from "../src/harness/standins/resources-data.ts";
import { declProcedures } from "../src/run/flip-decl-procedures.ts";
import { staleReplicaOnlyVerdict } from "../src/tests/lifecycle-ordering.ts";

const replicaDeployment = {
  capabilities: { "lifecycle-replica": { supported: false, source: "packages/server/src/pdpp/replica-authorization.ts:175-190 keeps no history copy (Core 1820)." } },
} as never;

test("replicaAbsent: metadata that names no replica gives a declared absent path; one that names it is Not run", async () => {
  const plain = await asServer(["authorization_code"], () => UNSUPPORTED);
  try {
    const verdict = await replicaAbsent({ ...plain, metadataIssuer: new URL(plain.metadataUrl).origin } as never, replicaDeployment);
    assert.ok(verdict?.outcome === "not-applicable");
    assert.ok(verdict.outcome === "not-applicable" && verdict.applicability.declaredAbsentPath?.refusal.observation.startsWith("Declared, not observable"));
    assert.ok(verdict.applicability.recordEvidenceGap, "the original shared verdict leaves the restore duty unobserved");
    const only = staleReplicaOnlyVerdict(verdict);
    assert.equal(only.outcome, "not-applicable");
    assert.ok(only.outcome === "not-applicable" && only.applicability.condition?.coreLine === 2685);
    assert.ok(only.outcome === "not-applicable" && !only.applicability.recordEvidenceGap);
  } finally {
    plain.close();
  }
  assert.equal(await replicaAbsent({} as never, {} as never), undefined);
});

test("optional absence rejects an issuer mismatch at the same derived discovery URL", async () => {
  const server = createServer((_incoming, reply) => {
    const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    reply.setHeader("content-type", "application/json");
    reply.end(JSON.stringify({ issuer: `${origin}/fixture/` }));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const fixture = { metadataIssuer: `${origin}/fixture`, metadataUrl: `${origin}/.well-known/oauth-authorization-server/fixture` } as never;
  try {
    assert.equal((await replicaAbsent(fixture, replicaDeployment))?.outcome, "not-run");
    const result = await packagesAbsentPath(fixture, { capabilities: { packages: { supported: false, source: "fixture declaration" } } } as never, { packageReply: true });
    assert.ok(result && "stopped" in result);
    assert.equal(result.stopped.outcome, "not-run");
  } finally {
    server.close();
  }
});

test("processing-permission absence preserves real metadata media type and issuer", async () => {
  const issuer = "https://as.example/fixture";
  const run = (returnedIssuer: string, mediaType: string) => declProcedures({
    addresses: { as: issuer }, queryBase: issuer, sourceId: "fixture", stream: { name: "notes", fields: ["id"] },
    send: async () => ({ status: 200, headers: { "content-type": mediaType }, body: JSON.stringify({ issuer: returnedIssuer }) }),
  }).processingPermission?.();
  assert.equal(await run(issuer, "text/plain"), undefined);
  assert.equal(await run(`${issuer}/`, "application/json"), undefined);
  assert.ok(await run(issuer, "application/json"));
});

test("a second instance is only looked for when the product took the write of its record", async () => {
  const run = async (registerStatus: number, ingestStatus: number) => {
    const server = createServer((incoming, reply) => {
      reply.statusCode = incoming.url === "/register" ? registerStatus : ingestStatus;
      reply.setHeader("content-type", "application/json");
      reply.end("{}");
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const route = (path: string) => ({ method: "POST", url: `${origin}${path}`, as: "none", json: {} });
    try {
      return await declProcedures({
        addresses: { rs: origin }, queryBase: origin, sourceId: "https://source.example", stream: { name: DEFAULT_NAMES.streams.primary, fields: ["id"] },
        ownerToken: "owner", send: async () => ({ status: 200, headers: { "content-type": "application/json" }, body: JSON.stringify({ data: [{ id: "r1", instance_id: "one" }] }) }),
        kit: { bases: { rs: origin }, parameters: { origins: { rs: origin, as: origin }, routes: { instanceRegister: route("/register"), ingest: route("/ingest") } }, secrets: {} } as never,
      }).secondInstance?.();
    } finally {
      server.close();
    }
  };
  assert.ok(await run(201, 201), "both writes were taken, so the list read after them decides");
  assert.equal(await run(201, 400), undefined);
  assert.equal(await run(201, 500), undefined);
  assert.equal(await run(409, 201), undefined);
});

test("the second-instance probe never writes over a record the first instance holds, and takes its own record out again", async () => {
  const seen: string[] = [];
  const server = createServer(async (incoming, reply) => {
    let body = "";
    for await (const chunk of incoming) body += String(chunk);
    seen.push(`${incoming.url} ${body.trim()}`);
    reply.setHeader("content-type", "application/json");
    reply.end("{}");
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const { records, streams } = DEFAULT_NAMES;
  const run = async (held: string) => {
    seen.length = 0;
    await declProcedures({
      addresses: { rs: origin }, queryBase: origin, sourceId: "https://source.example", stream: { name: streams.primary, fields: ["id"] },
      ownerToken: "owner", send: async () => ({ status: 200, headers: { "content-type": "application/json" }, body: JSON.stringify({ data: [{ id: held, instance_id: "one" }] }) }),
      kit: {
        bases: { rs: origin },
        parameters: {
          origins: { rs: origin, as: origin },
          routes: {
            ingest: { method: "POST", url: `${origin}/ingest`, as: "none", body: { $lines: "records", as: "record", body: { key: "{record.key}" } } },
            ingestDelete: { method: "POST", url: `${origin}/delete`, as: "none", body: { key: "{record.key}" } },
          },
        },
        secrets: {},
      } as never,
    }).secondInstance?.();
    return seen.map((line) => line.replace(/\s+/gu, " "));
  };
  try {
    const only = JSON.stringify({ key: records.secondOnly });
    assert.deepEqual(await run(records.shared), [`/ingest ${only}`, `/delete ${only}`]);
    assert.deepEqual(await run(records.secondOnly), [`/ingest ${only}`], "a record the seed had stored stays");
  } finally {
    server.close();
  }
});

test("a verdict a case gives one record decides that record, also in a case that judges its other records as a whole", () => {
  const caseId = "AS-42/P6-advance-election-effective-at-expiry";
  const own = (result: Partial<CaseResult>) =>
    legacyAssertionResults(plan, [{ caseId, assertion: "x", evidence: [], ...result } as never]).find((row) => row.caseId === `${caseId}@P6-3`);
  const absent = {
    outcome: "not-applicable",
    detail: "absent",
    applicability: { condition: { coreLine: 2672, condition: "the owner elected deletion in advance" }, evidence: [...evidence] },
  };
  const whole = {
    outcome: "not-applicable",
    detail: "absent",
    applicability: {
      condition: { coreLine: 1578, condition: "The AS MAY let the owner elect deletion before a grant ends" },
      evidence: [...evidence],
      recordEvidenceGap: "gap",
      declaredAbsentPath: { path: "advance", discovery, refusal },
    },
  };
  const decided = own({ ...whole, byRecord: { "P6-3": absent } } as never);
  assert.ok(decided?.outcome === "not-applicable");
  assert.equal(decided.absentPath, undefined);
  const wholeCase = own(whole as never);
  assert.ok(wholeCase?.outcome === "not-applicable" && wholeCase.absentPath, "with no verdict of its own the record takes the case's");
});
