// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { declarationExecutor, isDeclarationOnlyKit } from "../src/run/declaration-executor.ts";
import { declarationStatementCandidates, markDeclarationAttestations, screenDeclarationStatements } from "../src/run/declaration-statements.ts";
import type { ExecContext } from "../src/run/executor.ts";
import { CORE_RECORDS } from "../src/requirements/records/index.ts";
import { mixedCollectionExecutor } from "../src/run/mixed-collection-executor.ts";

const declRoles = ["source-declaration", "declaration-publisher"];
const gmailLike = {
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
  assert.deepEqual(passIds, ["4.6-3", "4.6-4", "5.3-3", "5.3-5", "5.4-1", "5.4-4-sd", "5.R875-1", "5.R798-1", "5.R798-4"].sort());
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
  assert.deepEqual(result.rows.find(({ id }) => id === "4.8-1")?.reasons, ["input:upstream-timestamp-availability"]);
  assert.deepEqual(result.rows.find(({ id }) => id === "5.6-4")?.reasons, ["input:record-content-outside-consent-time"]);
  assert.deepEqual(result.rows.find(({ id }) => id === "5.R936-1")?.reasons, ["input:authorization-server-accepted-resource"]);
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
