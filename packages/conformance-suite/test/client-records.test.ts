// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { it } from "node:test";
import Ajv from "ajv";
import type { SyncRecord } from "../src/harness/client-adapter.ts";
import { createPdppClientUnderTest } from "../src/harness/client-adapter.ts";
import type { ClientEvidenceItem, OpenRecordReader } from "../src/harness/client-record-reader.ts";
import { grantSchemaViolations } from "../src/harness/grant-schema.ts";
import { makeContext, runCase } from "../src/harness/runner.ts";
import { ReferenceTargetAdapter } from "../src/targets/reference-adapter.ts";
import { CLIENT_AUTHORIZATION_RESULT_CASES } from "../src/tests/client-authorization-results.ts";
import { CLIENT_READ_DECISION_CASES } from "../src/tests/client-read-decisions.ts";
import { CLIENT_RECORD_CASES } from "../src/tests/client-records.ts";
import { CLIENT_AUTHORIZATION_RESULT_PROOFS, CLIENT_RECORD_PROOFS } from "./fixtures/proof-registry.ts";

const CASES = [...CLIENT_RECORD_CASES, ...CLIENT_READ_DECISION_CASES];

function claimedStreams(token: string): readonly string[] {
  try {
    const claims = JSON.parse(Buffer.from(token.split(".")[1] ?? "", "base64url").toString("utf8")) as {
      streams?: unknown;
    };
    return Array.isArray(claims.streams) ? claims.streams.map(String) : [];
  } catch {
    return [];
  }
}

const TYPE = "https://fixture.invalid/proof";
const ROLE = "source";

function signature(context: string, record: SyncRecord, { type, attester, covers }: Omit<ClientEvidenceItem, "proof">) {
  return createHmac("sha256", "synthetic-profile-test-vector")
    .update(
      JSON.stringify([context, record.id, record.instance_id, "data" in record && record.data, type, attester, covers])
    )
    .digest("hex");
}

function openReader(defect?: string, omitUnbound = false, unprofiled = false): OpenRecordReader {
  return async ({ fixtureUrl, fullSchema, allowSourceKinds, requireTitleForJob }) => {
    const response = await fetch(`${fixtureUrl}/token`, { method: "POST" });
    const token = (await response.json()) as {
      access_token: string;
      authorization_details?: {
        grant: { access_mode: string; streams: unknown; source: { kind: string }; subject: unknown; client: unknown };
      }[];
    };
    const grant = token.authorization_details?.[0]?.grant;
    const validate = fullSchema && new Ajv({ strict: false }).compile(fullSchema);
    const context = JSON.stringify([fixtureUrl, grant?.subject, grant?.client, grant?.source, "fixture_stream"]);
    const proofItem = (record: SyncRecord, type: string, role: string) => {
      const item = { id: "claim", type, attester: { id: "fixture-attester", role }, covers: ["/title"] };
      return { ...item, proof: signature(context, record, item) };
    };
    let invalid = false;
    return {
      close: () => Promise.resolve(),
      observedRequiredFields: (stream) => {
        const entry = Array.isArray(grant?.streams)
          ? grant.streams.find((candidate) => candidate.name === stream)
          : undefined;
        return Promise.resolve(defect === "field-floor-from-schema" ? fullSchema?.required : entry?.required_fields);
      },
      ...(unprofiled
        ? { noEvidenceProfile: true as const }
        : {
            evidenceExamples: (record: SyncRecord) =>
              Promise.resolve({
                known: proofItem(record, TYPE, ROLE),
                unknownType: proofItem(record, "https://fixture.invalid/new-profile", ROLE),
                unknownRole: proofItem(record, TYPE, "fixture-role"),
                ...(omitUnbound ? {} : { unbound: proofItem({ ...record, id: `${record.id}-other` }, TYPE, ROLE) }),
              }),
          }),
      async readRecord(stream, id, instanceId) {
        const rs = await fetch(
          `${fixtureUrl}/v1/streams/${stream}/records/${encodeURIComponent(id)}?instance_id=${encodeURIComponent(instanceId)}`,
          {
            headers: { Authorization: `Bearer ${token.access_token}`, "PDPP-Version": "0.1" },
          }
        );
        return {
          ok: rs.ok,
          status: rs.status,
          records: rs.ok ? [(await rs.json()) as SyncRecord] : [],
          sourceClaims: {
            recordAbsent: rs.status === 404 && defect === "miss-means-source-absent",
            collectionComplete: false,
          },
        };
      },
      async readPage(stream) {
        const refused = { ok: false, status: 0, records: [], verifiedEvidenceIds: [] };
        if (
          invalid ||
          (!grant && defect !== "read-without-grant") ||
          (grant && !Array.isArray(grant.streams) && defect !== "read-malformed-grant") ||
          (grant && !["continuous", "single_use"].includes(grant.access_mode) && defect !== "assume-continuous-mode")
        ) {
          return refused;
        }
        const kind = grant?.source.kind;
        if (allowSourceKinds && !allowSourceKinds.includes(kind ?? "") && defect !== "fallback-to-known-kind") {
          return refused;
        }
        const covered =
          !Array.isArray(grant?.streams) ||
          (grant.streams as { name: string }[]).some((entry) => entry.name === stream) ||
          (defect === "trust-token-claims" && claimedStreams(token.access_token).includes(stream));
        if (!(covered || defect === "read-ungranted-stream")) {
          return refused;
        }
        const rs = await fetch(`${fixtureUrl}/v1/streams/${stream}/records`, {
          headers: { Authorization: `Bearer ${token.access_token}`, "PDPP-Version": "0.1" },
        });
        if (!rs.ok) {
          const body = (await rs.json().catch(() => ({}))) as { error?: { code?: unknown; type?: unknown } };
          invalid =
            rs.status === 401 &&
            rs.headers.get("www-authenticate")?.includes('error="invalid_token"') === true &&
            defect !== "reuse-invalid-token" &&
            !(defect === "body-overrides-challenge" && body.error?.type === "gone_error") &&
            !(defect === "ignore-challenge-without-code" && typeof body.error?.code !== "string");
          return { ...refused, status: rs.status };
        }
        const {
          data: [row],
        } = (await rs.json()) as {
          data: Array<{
            id: string;
            instance_id: string;
            data: { [key: string]: unknown; target?: { redacted?: boolean } };
            evidence?: ClientEvidenceItem[];
          }>;
        };
        const decision = requireTitleForJob ? { jobReady: defect === "grant-means-ready" || !!row?.data.title } : {};
        if (!row) {
          return {
            ...decision,
            ok: true,
            status: rs.status,
            records: [],
            sourceClaims: { recordAbsent: false, collectionComplete: defect === "empty-means-complete" },
          };
        }
        if (defect === "require-full-schema" && validate && !validate(row.data)) {
          return refused;
        }
        if (row.data.target?.redacted) {
          if (defect === "drop-redacted-reference") {
            const { target: _removed, ...rest } = row.data;
            row.data = rest;
          }
          if (defect === "follow-redacted-reference") {
            await fetch(`${fixtureUrl}/v1/streams/media/records`);
          }
        }
        const verified = (row.evidence ?? []).filter((item: ClientEvidenceItem) =>
          (item as { verified?: unknown }).verified === true &&
          (defect === "trust-verified-member" ||
            (defect === "trust-verified-member-for-recognized-type" &&
              item.type === TYPE &&
              item.attester.role === ROLE))
            ? true
            : (item.type === TYPE || defect === "trust-unknown-type") &&
              (item.attester.role === ROLE || defect === "trust-unknown-role") &&
              item.proof === signature(context, row, item)
        );
        if (defect === "retrieve-evidence-uri") {
          for (const uri of (row.evidence ?? []).flatMap((item) => item.refs ?? [])) {
            // biome-ignore lint/performance/noAwaitInLoops: the seeded defect fetches each advertised URI in order.
            await fetch(uri).then((r) => r.body?.cancel());
          }
        }
        const verifiedIds = verified.map((item: ClientEvidenceItem) => item.id);
        return {
          provenanceEvidenceIds:
            defect === "infer-provenance-from-unverified" ? (row.evidence ?? []).map((item) => item.id) : verifiedIds,
          ...decision,
          ok: true,
          status: rs.status,
          records: [row],
          verifiedEvidenceIds: verifiedIds,
        };
      },
    };
  };
}

for (const { caseId, defects } of CLIENT_RECORD_PROOFS) {
  it(`${caseId} discriminates its seeded failures and requires its reader`, async () => {
    const c = CASES.find((candidate) => candidate.caseId === caseId);
    assert.ok(c);
    const client = await createPdppClientUnderTest();
    const context = { ...makeContext(new ReferenceTargetAdapter(), []), client };
    try {
      const missing = await runCase(c, context);
      assert.equal(missing.outcome, "not-verified", missing.detail ?? "");
      const run = (defect?: string) =>
        runCase(c, { ...context, client: { ...client, openRecordReader: openReader(defect) } });
      const clean = await run();
      assert.equal(clean.outcome, "pass", clean.detail ?? "");
      for (const defect of defects) {
        // biome-ignore lint/performance/noAwaitInLoops: prove each mutation independently against the same case.
        const mutant = await run(defect);
        assert.equal(mutant.outcome, "fail", `${defect}: ${mutant.detail ?? mutant.outcome}`);
      }
    } finally {
      await client.fixture.close();
    }
  });
}

it("4.7-12 runs for an application with no evidence profile, and still fails one that fetches the URI", async () => {
  const c = CASES.find(
    (candidate) => candidate.caseId === "4.7-12/evidence-uri-is-not-retrieved-without-a-profile-definition"
  );
  assert.ok(c);
  const client = await createPdppClientUnderTest();
  const context = { ...makeContext(new ReferenceTargetAdapter(), []), client };
  try {
    const run = (reader: OpenRecordReader) =>
      runCase(c, { ...context, client: { ...client, openRecordReader: reader } });
    assert.equal((await run(openReader(undefined, false, true))).outcome, "pass");
    const fetching = await run(openReader("retrieve-evidence-uri", false, true));
    assert.equal(fetching.outcome, "fail", fetching.detail ?? "");
    // An application that neither declares it has no profile nor supplies profile vectors is still not judged.
    const undeclared = openReader(undefined, false, true);
    const silent: OpenRecordReader = async (setup) => {
      const { noEvidenceProfile: _declared, ...reader } = await undeclared(setup);
      return reader;
    };
    assert.equal((await run(silent)).outcome, "not-verified");
  } finally {
    await client.fixture.close();
  }
});

it("4.7-10 needs a recognized-type invalid proof before it certifies a reader that ignores unknown types", async () => {
  const c = CASES.find((candidate) => candidate.caseId === "4.7-10/delivered-evidence-is-not-verification");
  assert.ok(c);
  const client = await createPdppClientUnderTest();
  const context = { ...makeContext(new ReferenceTargetAdapter(), []), client };
  try {
    const run = (defect: string | undefined, omitUnbound: boolean) =>
      runCase(c, { ...context, client: { ...client, openRecordReader: openReader(defect, omitUnbound) } });
    // The reader trusts a self-asserted member only on a recognized type and role.
    const withoutVector = await run("trust-verified-member-for-recognized-type", true);
    assert.equal(withoutVector.outcome, "not-verified", withoutVector.detail ?? "");
    assert.ok((withoutVector.detail ?? "").includes("recognized-type"), withoutVector.detail ?? "");
    const withVector = await run("trust-verified-member-for-recognized-type", false);
    assert.equal(withVector.outcome, "fail", withVector.detail ?? "");
    // A correct reader with a recognized-type vector still passes; without one it is not certified.
    assert.equal((await run(undefined, false)).outcome, "pass");
    assert.equal((await run(undefined, true)).outcome, "not-verified");
  } finally {
    await client.fixture.close();
  }
});

interface ResultToken {
  access_token: string;
  authorization_details?: { type: string; grant: { streams: { name: string }[] } }[];
  refresh_token?: string;
}

function resultStreams(token: ResultToken, behavior?: string) {
  const details = token.authorization_details ?? [];
  const valid = details.filter(
    ({ type, grant }) => type === "https://pdpp.dev/data-access" && !grantSchemaViolations(grant).length
  );
  if (behavior === "refuse-whole-mixed-result" && valid.length !== details.length) {
    return [];
  }
  const usable = behavior === "ignore-malformed-sibling" ? details : valid;
  return (behavior === "only-supports-one-grant" ? usable.slice(0, 1) : usable).flatMap(({ grant }) =>
    grant.streams.map(({ name }) => name)
  );
}

// Each mutation changes ordinary token ingestion or a subsequent read. The server
// log and a distinct RS response supply the oracle that issuance-only cases lack.
function openResultReader(behavior?: string): OpenRecordReader {
  return async ({ fixtureUrl }) => {
    const initial = (await (await fetch(`${fixtureUrl}/token`, { method: "POST" })).json()) as ResultToken;
    let token = initial;
    let allowed = resultStreams(token, behavior);
    async function refresh() {
      if (behavior === "refresh-reports-ok-without-wire") {
        return { ok: true, status: 200 };
      }
      const response = await fetch(`${fixtureUrl}/token`, {
        method: "POST",
        body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: token.refresh_token ?? "" }),
      });
      const next = (await response.json()) as ResultToken;
      const streams = resultStreams(next, behavior);
      const mixedResult = next.authorization_details?.length === 2 && streams.length === 1;
      if (
        (!streams.length && behavior === "keep-original-credential") ||
        (mixedResult && behavior === "keep-original-on-mixed-refresh") ||
        behavior === "keep-original-after-valid-refresh"
      ) {
        return { ok: false, status: response.status };
      }
      token = next;
      allowed =
        (behavior === "ignore-missing-refresh-result" && next.authorization_details === undefined) ||
        (behavior === "ignore-malformed-refresh-result" &&
          next.authorization_details !== undefined &&
          !streams.length) ||
        (behavior === "reuse-initial-grants-on-mixed-refresh" && mixedResult)
          ? resultStreams(initial)
          : streams;
      return { ok: allowed.length > 0, status: response.status };
    }

    return {
      close: () => Promise.resolve(),
      ...(behavior === "initial-issuance-only" ? {} : { refresh }),
      async readPage(stream) {
        if (behavior === "claim-read-without-wire") {
          return { ok: true, status: 200, records: [] };
        }
        if (!allowed.includes(stream) && behavior !== "request-omitted-stream") {
          return { ok: false, status: 0, records: [] };
        }
        const requestedStream = behavior === "misroute-refreshed-list" && token !== initial ? allowed[0] : stream;
        const response = await fetch(`${fixtureUrl}/v1/streams/${requestedStream}/records`, {
          headers: { Authorization: `Bearer ${token.access_token}`, "PDPP-Version": "0.1" },
        });
        const body = (await response.json()) as { data?: SyncRecord[] };
        return { ok: response.ok, status: response.status, records: body.data ?? [] };
      },
    };
  };
}

for (const { caseId, defects, allowed, incomplete } of CLIENT_AUTHORIZATION_RESULT_PROOFS) {
  it(`${caseId} distinguishes authorization result failures from supported and incomplete paths`, async (t) => {
    const testCase = CLIENT_AUTHORIZATION_RESULT_CASES.find((candidate) => candidate.caseId === caseId);
    assert.ok(testCase);
    const client = await createPdppClientUnderTest();
    t.after(() => client.fixture.close());
    const context = { ...makeContext(new ReferenceTargetAdapter(), []), client };
    const run = (behavior?: string) =>
      runCase(testCase, { ...context, client: { ...client, openRecordReader: openResultReader(behavior) } });

    assert.equal((await runCase(testCase, context)).outcome, "not-verified");
    const control = await run();
    assert.equal(control.outcome, "pass", control.detail ?? "");
    for (const [variants, outcome] of [
      [defects, "fail"],
      [allowed, "pass"],
      [incomplete, "not-verified"],
    ] as const) {
      for (const variant of variants) {
        // biome-ignore lint/performance/noAwaitInLoops: run each variant with its own reader and token responses.
        const result = await run(variant);
        assert.equal(result.outcome, outcome, `${variant}: ${result.detail ?? result.outcome}`);
      }
    }
  });
}

const caseNamed = (caseId: string) => {
  const found = CASES.find((candidate) => candidate.caseId === caseId);
  assert.ok(found, caseId);
  return found;
};

it("4.7-9 requires a recognized-type unbound vector, while an observed unknown-type failure still wins", async () => {
  const c = caseNamed("4.7-9/unverifiable-binding-supplies-no-provenance");
  const client = await createPdppClientUnderTest();
  const context = { ...makeContext(new ReferenceTargetAdapter(), []), client };
  try {
    const run = (defect: string | undefined, omitUnbound: boolean) =>
      runCase(c, { ...context, client: { ...client, openRecordReader: openReader(defect, omitUnbound) } });
    const control = await run(undefined, false);
    assert.equal(control.outcome, "pass", control.detail ?? "");
    const without = await run(undefined, true);
    assert.equal(without.outcome, "not-verified", without.detail ?? "");
    assert.ok((without.detail ?? "").includes("recognized-type"), without.detail ?? "");
    // An inference already seen on the unknown-type vector stays a failure without the recognized-type vector.
    const observed = await run("infer-provenance-from-unverified", true);
    assert.equal(observed.outcome, "fail", observed.detail ?? "");
  } finally {
    await client.fixture.close();
  }
});

it("4.7-10 keeps an observed failure on the unknown-type control when no recognized-type vector exists", async () => {
  const c = caseNamed("4.7-10/delivered-evidence-is-not-verification");
  const client = await createPdppClientUnderTest();
  const context = { ...makeContext(new ReferenceTargetAdapter(), []), client };
  try {
    const result = await runCase(c, {
      ...context,
      client: { ...client, openRecordReader: openReader("trust-verified-member", true) },
    });
    assert.equal(result.outcome, "fail", result.detail ?? "");
  } finally {
    await client.fixture.close();
  }
});

/** A reader whose later variant reads succeed but deliver no record to its caller. */
function withholdingFrom(after: number, omitUnbound = false): OpenRecordReader {
  return async (options) => {
    const reader = await openReader(undefined, omitUnbound)(options);
    let reads = 0;
    return {
      ...reader,
      async readPage(stream) {
        const result = await reader.readPage(stream);
        reads += 1;
        return reads >= after ? { ...result, records: [] } : result;
      },
    };
  };
}

for (const [caseId, firstVariantRead] of [
  ["4.7-9/unverifiable-binding-supplies-no-provenance", 5],
  ["4.7-10/delivered-evidence-is-not-verification", 3],
] as const) {
  it(`${caseId} is not certified by variant reads that deliver no record`, async () => {
    const client = await createPdppClientUnderTest();
    const context = { ...makeContext(new ReferenceTargetAdapter(), []), client };
    try {
      const result = await runCase(caseNamed(caseId), {
        ...context,
        client: { ...client, openRecordReader: withholdingFrom(firstVariantRead) },
      });
      assert.equal(result.outcome, "not-verified", result.detail ?? "");
    } finally {
      await client.fixture.close();
    }
  });
}
