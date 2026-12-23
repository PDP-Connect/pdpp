// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { assessmentSummary } from "../src/report/assessment-summary.ts";
import { statementPayload, subjectSha256 } from "../src/report/attestation.ts";
import { test } from "node:test";
import { declarationExecutor, isDeclarationOnlyKit } from "../src/run/declaration-executor.ts";
import { declarationStatementCandidates, markDeclarationAttestations, screenDeclarationStatements } from "../src/run/declaration-statements.ts";
import type { ExecContext } from "../src/run/executor.ts";
import { CORE_RECORDS } from "../src/requirements/records/index.ts";
import { mixedCollectionExecutor } from "../src/run/mixed-collection-executor.ts";

const declRoles = ["source-declaration", "declaration-publisher"];
const gmailLike = {
  source: { kind: "connector", id: "https://example.invalid/mail" },
  display: { name: "Mail" },
  streams: [{
    name: "messages",
    primary_key: ["id"],
    cursor_field: "updated_at",
    consent_time_field: "updated_at",
    schema: {
      $schema: "https://json-schema.org/draft/2020-12/schema",
      type: "object",
      required: ["id"],
      properties: { id: { type: "string" }, updated_at: { type: "string", format: "date-time" } },
    },
    display: { name: "Messages", fields: { id: { label: "Message identifier" } } },
  }],
};

function context(text: string, roles = declRoles, published = true): ExecContext {
  const bytes = Buffer.from(text);
  return {
    declaration: { roles },
    parameters: { subjects: [{ kind: "source-declaration", name: "gmail-like", origin: published ? "published" : "served" }] },
    subjects: new Map([["gmail-like", { bytes }]]),
    signal: new AbortController().signal, select: [], skip: [],
    put: (path: string) => path,
  } as unknown as ExecContext;
}

test("plain published declaration: observed records pass, condition and signed gaps remain distinct", async () => {
  const executor = declarationExecutor();
  assert.equal(executor.needsProduct, false);
  const result = await executor.run(context(JSON.stringify(gmailLike)));
  assert.equal(result.exit, 2);
  const rows = new Map(result.rows.filter(({ role }) => declRoles.includes(role)).map((row) => [row.id, row]));
  const passIds = [...rows.values()].filter(({ verdict }) => verdict === "pass").map(({ id }) => id).sort();
  assert.deepEqual(passIds, ["4.6-3", "4.6-4", "5.3-3", "5.3-5", "5.4-1", "5.4-4-sd", "5.R875-1", "5.R798-1", "5.R798-4", "6.17-1"].sort());
  assert.equal(rows.get("5.5-4")?.verdict, "not-applicable");
  assert.equal(rows.get("5.5-2")?.verdict, "not-applicable");
  assert.deepEqual(rows.get("5.3-10")?.reasons, ["input:signed-statement"]);
  assert.equal(rows.get("4.8-1")?.verdict, "not-run", "source platform field names were not independently observed");
});

test("a non-string primary key really fails its calibrated declaration record", async () => {
  const defect = structuredClone(gmailLike);
  defect.streams[0]!.schema.properties.id.type = "integer";
  const result = await declarationExecutor().run(context(JSON.stringify(defect)));
  assert.equal(result.exit, 1);
  assert.equal(result.rows.find(({ id }) => id === "4.6-3")?.verdict, "fail");
  assert.equal(result.rows.find(({ id }) => id === "4.6-4")?.verdict, "pass");
});

test("language semantics are not inferred and raw duplicate keys remain observable", async () => {
  const text = JSON.stringify(gmailLike).replace('"name":"Mail"', '"default_language":"en","name":{"en":"Mail","en":"Other"}');
  const result = await declarationExecutor().run(context(text));
  assert.equal(result.rows.find(({ id }) => id === "5.5-2")?.verdict, "fail");
  const publisher = result.rows.find(({ id }) => id === "5.5-4");
  assert.equal(publisher?.verdict, "not-run");
  assert.deepEqual(publisher?.reasons, ["input:signed-statement"]);
  const missing = await declarationExecutor().run(context(JSON.stringify(gmailLike), declRoles, false));
  assert.equal(missing.rows.find(({ id }) => id === "4.6-3")?.verdict, "not-run");
});

test("Core kits keep their prior executor and the mixed leg uses actual declaration observations", async () => {
  assert.equal(isDeclarationOnlyKit({ roles: declRoles }), true);
  assert.equal(isDeclarationOnlyKit({ roles: [...declRoles, "resource-server"] }), false);
  assert.equal(isDeclarationOnlyKit({ roles: ["authorization-server"] }), false);
  const mixed = mixedCollectionExecutor({
    name: "fixture-collect",
    needsProduct: false,
    run: async () => ({ rows: [{ id: "4.6-1a", role: "collection-runtime", verdict: "pass", reasons: [] }],
      collectionRecordCounts: { "gmail-like": 3 }, notes: [], exit: 0 }),
  }, declarationExecutor());
  assert.equal(mixed.needsProduct, false);
  const result = await mixed.run(context(JSON.stringify(gmailLike), [...declRoles, "collection-runtime"]));
  assert.equal(result.exit, 2);
  assert.equal(result.rows.find(({ id }) => id === "4.6-1a")?.verdict, "pass");
  assert.equal(result.rows.find(({ id }) => id === "4.6-3")?.verdict, "pass");
  assert.equal(result.rows.find(({ id }) => id === "5.5-4")?.role, "declaration-publisher");
  assert.deepEqual(result.rows.find(({ id }) => id === "4.8-1")?.reasons, ["input:platformFieldNames"]);
  assert.deepEqual(result.rows.find(({ id }) => id === "5.6-4")?.reasons, ["control:observedPeriodRecords"]);
  assert.equal(result.rows.find(({ id }) => id === "5.R936-1")?.verdict, "not-applicable");
});

test("declaration-only connector runs route the six formerly stranded duties separately", async () => {
  const executor = declarationExecutor();
  const run = await executor.run(context(JSON.stringify(gmailLike)));
  const rows = new Map(run.rows.map((row) => [row.id, row]));
  assert.equal(rows.get("5.R936-1")?.verdict, "not-applicable");
  assert.deepEqual(rows.get("5.R936-1")?.cases, ["5.R936-1/provider-native-source-id-is-the-accepted-resource"]);
  assert.equal(rows.get("6.17-1")?.verdict, "pass");
  assert.deepEqual(rows.get("6.17-1")?.cases, ["6.17-1/unique-stream-names-per-published-preset"]);
  for (const [id, code] of [
    ["4.8-1", "input:platformFieldNames"],
    ["5.6-4", "control:observedPeriodRecords"],
    ["S12-predicate-based-grant-scoping-2", "input:deployed-consent-ui"],
    ["S12-predicate-based-grant-scoping-4-m", "control:observedDerivedDeclarations"],
  ] as const) {
    assert.equal(rows.get(id)?.verdict, "not-run", id);
    assert.deepEqual(rows.get(id)?.reasons, [code], id);
  }
});

test("a duplicate preset fails only its own record, and a native source cannot attest its own accepted identifier", async () => {
  const executor = declarationExecutor();
  const declaration = {
    ...gmailLike,
    source: { kind: "provider_native", id: "https://example.invalid/resource" },
    selection_presets: [
      { id: "unreadable", streams: [null] },
      { id: "summary", label: "Summary", streams: [{ name: "messages" }, { name: "messages" }] },
    ],
  };
  const run = await executor.run(context(JSON.stringify(declaration)));
  const rows = new Map(run.rows.map((row) => [row.id, row]));
  assert.equal(run.exit, 1);
  assert.equal(rows.get("6.17-1")?.verdict, "fail");
  assert.equal(rows.get("5.R936-1")?.verdict, "not-run");
  assert.deepEqual(rows.get("5.R936-1")?.reasons, ["input:acceptedResourceIdentifier"]);
  assert.deepEqual(rows.get("5.6-4")?.reasons, ["control:observedPeriodRecords"]);
  const sameBetweenPresets = await executor.run(context(JSON.stringify({
    ...gmailLike,
    selection_presets: [
      { id: "first", streams: [{ name: "messages" }] },
      { id: "second", streams: [{ name: "messages" }] },
    ],
  })));
  assert.equal(sameBetweenPresets.rows.find(({ id }) => id === "6.17-1")?.verdict, "pass");
  const unreadable = await executor.run(context(JSON.stringify({ ...gmailLike, selection_presets: null })));
  assert.equal(unreadable.rows.find(({ id }) => id === "6.17-1")?.verdict, "not-run");
});


test("only a selected open maker record can carry a checked attestation label", async () => {
  const run = await declarationExecutor().run(context(JSON.stringify(gmailLike)));
  const candidates = declarationStatementCandidates(run.rows, CORE_RECORDS);
  assert.ok(candidates.some(({ record }) => record.id === "5.3-10"));
  assert.ok(!candidates.some(({ record }) => record.id === "5.5-4" || record.id === "4.8-1" || record.id === "4.6-3"));
  const [row] = markDeclarationAttestations(run.rows.filter(({ id }) => id === "5.3-10"), [{
    requirementId: "5.3-10", caseId: "statement-slot:5.3-10", label: "Attested, not reviewed",
  }]);
  assert.equal(row?.evidenceMode, "attested");
  assert.equal(row?.verdict, "not-run");
  assert.deepEqual(row?.reasons, ["attested:maker"]);
});

test("declaration screening refuses unverified build evidence before opening a bundle", async () => {
  const proposed = context(JSON.stringify(gmailLike));
  const run = await declarationExecutor().run(proposed);
  const candidates = declarationStatementCandidates(run.rows, CORE_RECORDS);
  const result = screenDeclarationStatements("/nonexistent", proposed, candidates);
  assert.deepEqual(result.slots, []);
  assert.match(result.notes.join("\n"), /did not verify the exact pinned build/u);
});

test("summary counts attested separately from pass, fail and open slots", () => {
  const row = (id: string, verdict: string, code = "") => ({ state: "selected", verdict,
    record: { role: "source-declaration", id, coreLine: 1, text: id },
    reasons: code ? [{ code, text: "Signed statement needed." }] : [], violations: [] });
  const report = { subject: { id: "fixture", version: "1" },
    records: [row("p", "pass"), row("f", "fail"), row("a", "not-run", "input:signed-statement"), row("o", "not-run", "input:signed-statement")],
    slots: [{ caseId: "statement-slot:a", requirementId: "a", label: "Attested, not reviewed" }] };
  const lines = assessmentSummary(report as never, "Not measured");
  assert.ok(lines.some((line) => line.includes("Attested (maker statement)")));
  assert.ok(lines.some((line) => line.includes("| 1 | 1 | 1 (0 reviewed, 1 not reviewed) | 1 (1 not run")));
  assert.equal(lines.filter((line) => line.includes("Signed statement needed.")).length, 1);
});

test("declarationExecutor screens a fixture statements directory end to end", async () => {
  const keys = generateKeyPairSync("ed25519");
  const pins = { party: { id: "gmail-like" }, artifactSha256: ["a".repeat(64)], configSha256: "b".repeat(64) };
  const make = (checksum: string, badSignature = false) => {
    const dir = mkdtempSync(join(tmpdir(), "decl-statements-"));
    const fields = { kind: "self-signed" as const, signer: "Fixture maker", requirementIds: ["5.3-10"],
      statement: "Maker statement.", subjectSha256: checksum,
      issuedAt: new Date(Date.now() - 86400000).toISOString(), expiresAt: new Date(Date.now() + 86400000 * 30).toISOString() };
    const signature = sign(null, Buffer.from(statementPayload(fields)), keys.privateKey).toString("base64");
    writeFileSync(join(dir, "statements.json"), JSON.stringify([{ ...fields, signature: badSignature ? Buffer.from("bad").toString("base64") : signature }]));
    writeFileSync(join(dir, "trust-root.json"), JSON.stringify({ signers: { "Fixture maker": keys.publicKey.export({ type: "spki", format: "pem" }).toString() }, principals: { "Fixture maker": "gmail-like" } }));
    writeFileSync(join(dir, "subject.json"), JSON.stringify(pins));
    return dir;
  };
  const runWith = async (dir?: string) => {
    const outputs = new Map<string, string>();
    const ctx = context(JSON.stringify(gmailLike)) as unknown as Record<string, unknown>;
    ctx.declaration = { roles: declRoles, product: { name: "gmail-like", version: "1" } };
    ctx.parameters = { subject: { id: "gmail-like" }, subjects: [{ kind: "source-declaration", name: "gmail-like", version: "1", origin: "published" }] };
    ctx.preparedBuildVerified = true;
    ctx.subjectPins = pins;
    ctx.put = (path: string, text: string) => { outputs.set(path, text); return path; };
    const result = await declarationExecutor(dir ? { statementsDir: dir } : {}).run(ctx as never);
    return { result, outputs, row: result.rows.find(({ id }) => id === "5.3-10") };
  };
  const accepted = await runWith(make(subjectSha256(pins)));
  assert.equal(accepted.row?.verdict, "not-run");
  assert.equal(accepted.row?.evidenceMode, "attested");
  assert.ok(JSON.parse(accepted.outputs.get("declaration-attestations.json") ?? "{}").slots.length > 0);
  const bad = await runWith(make(subjectSha256(pins), true));
  assert.notEqual(bad.row?.evidenceMode, "attested");
  assert.match(bad.result.notes.join("\n"), /bad-signature/u);
  assert.match(bad.outputs.get("declaration-attestations.json") ?? "", /bad-signature/u);
  const wrong = await runWith(make("c".repeat(64)));
  assert.notEqual(wrong.row?.evidenceMode, "attested");
  assert.match(wrong.result.notes.join("\n"), /wrong-subject/u);
  const none = await runWith();
  assert.deepEqual(none.row?.reasons, ["input:signed-statement"]);
  assert.equal(none.outputs.has("declaration-attestations.json"), false);
});

test("a declaration receipt binds the exact fetched artifact, not the kit declaration digest", async () => {
  const text = JSON.stringify(gmailLike);
  const digest = `sha256:${createHash("sha256").update(text).digest("hex")}`;
  async function make(expected: string, preparedBuildVerified = true) {
    const writes = new Map<string, string>();
    const ctx = context(text) as unknown as Record<string, unknown>;
    ctx.declaration = { roles: declRoles, product: { name: "gmail-like", version: "1" } };
    ctx.parameters = { subject: { id: "gmail-like" },
      subjects: [{ kind: "source-declaration", name: "gmail-like", version: "1", origin: "published", digest: expected }] };
    ctx.preparedBuildVerified = preparedBuildVerified;
    ctx.put = (name: string, value: string) => { writes.set(name, value); return name; };
    await declarationExecutor().run(ctx as unknown as ExecContext);
    return writes.get("declaration-subject.json");
  }
  const bound = await make(digest);
  assert.ok(bound);
  assert.deepEqual(JSON.parse(bound), { connectorKey: "gmail-like", version: "1", declarationDigest: digest });
  assert.equal(await make(`sha256:${"a".repeat(64)}`), undefined);
  assert.equal(await make(digest, false), undefined);
});
