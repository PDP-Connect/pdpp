// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { checkDeclaration } from "../src/source/declaration.ts";
import { runSourceSuite } from "../src/source/runner.ts";
import { parseSourceTarget } from "../src/source/target.ts";
import { runSourceCli } from "../src/source-cli.ts";
import {
  booksRecord,
  CURSOR,
  json,
  OWNER_TOKEN,
  PRIVATE_RECORD_VALUE,
  page,
  sourceDeclaration,
  sourceFixture,
} from "./fixtures/source-target.ts";

// The source lane can fail despite three independently healthy surfaces:
// declaration shape, reachable public URLs, and unprojected served records.
test("source suite reads every stream and page without exporting owner credentials or served data", async (t) => {
  const fixture = await sourceFixture(t);
  const report = await runSourceSuite(parseSourceTarget(fixture.manifest), OWNER_TOKEN);
  assert.equal(report.status, "pass");
  assert.equal(report.declaration.source_id, sourceDeclaration().source.id);
  assert.equal(report.declaration.declaration_version, "library-r7");
  assert.deepEqual(report.endpoint_inventory.probes, [{ index: 0, status: "pass", http_status: 204 }]);
  assert.deepEqual(report.records.streams, [
    { stream: "books", status: "pass", pages_checked: 2, records_checked: 2 },
    { stream: "loans", status: "pass", pages_checked: 1, records_checked: 1 },
  ]);
  const [declaration, probe, firstPage, nextPage] = fixture.requests;
  assert.equal(declaration?.authorization, undefined);
  assert.equal(probe?.authorization, undefined);
  assert.equal(probe?.method, "HEAD");
  assert.equal(firstPage?.authorization, `Bearer ${OWNER_TOKEN}`);
  assert.equal(firstPage?.version, "0.1");
  assert.deepEqual([...(firstPage?.url.searchParams ?? [])], [["limit", "25"]]);
  assert.equal(nextPage?.url.searchParams.get("cursor"), CURSOR);
  const serialized = JSON.stringify(report);
  for (const value of [OWNER_TOKEN, PRIVATE_RECORD_VALUE, CURSOR, fixture.origin]) {
    assert.ok(!serialized.includes(value));
  }
});

test("valid first page cannot hide a malformed served full record on a later page", async (t) => {
  const fixture = await sourceFixture(t, {
    serve(_request, response, url) {
      if (url.pathname === "/core/streams/books/records" && url.searchParams.has("cursor")) {
        json(response, page([booksRecord({ id: "book-1", title: 19 })]));
        return true;
      }
      return false;
    },
  });
  const report = await runSourceSuite(parseSourceTarget(fixture.manifest), OWNER_TOKEN);
  assert.equal(report.status, "fail");
  assert.equal(report.declaration.status, "pass");
  assert.equal(report.endpoint_inventory.status, "pass");
  assert.deepEqual(report.records.streams[0], {
    stream: "books",
    status: "fail",
    code: "record-data-schema-mismatch",
    pages_checked: 2,
    records_checked: 1,
    page: 2,
    record: 1,
  });
  assert.equal(report.records.streams[1]?.status, "pass");
});

test("cannot substitute records from a different stream or validate a projected client record as full", async (t) => {
  await t.test("wrong stream", async (caseContext) => {
    const fixture = await sourceFixture(caseContext, {
      serve(_request, response, url) {
        if (url.pathname !== "/core/streams/books/records") {
          return false;
        }
        json(response, page([{ ...booksRecord(), stream: "loans" }]));
        return true;
      },
    });
    const report = await runSourceSuite(parseSourceTarget(fixture.manifest), OWNER_TOKEN);
    assert.equal(report.records.streams[0]?.code, "invalid-record-envelope");
    assert.equal(report.status, "fail");
  });
  await t.test("projected record", async (caseContext) => {
    const fixture = await sourceFixture(caseContext, {
      serve(_request, response, url) {
        if (url.pathname !== "/core/streams/books/records") {
          return false;
        }
        json(response, page([{ ...booksRecord(), emitted_at: undefined }]));
        return true;
      },
    });
    const report = await runSourceSuite(parseSourceTarget(fixture.manifest), OWNER_TOKEN);
    assert.equal(report.records.streams[0]?.code, "owner-record-scope-unconfirmed");
    assert.equal(report.status, "not-tested");
  });
});

test("empty and forbidden streams do not turn an otherwise successful run into source evidence", async (t) => {
  const fixture = await sourceFixture(t, {
    serve(_request, response, url) {
      if (url.pathname === "/core/streams/books/records") {
        json(response, page([]));
        return true;
      }
      if (url.pathname === "/core/streams/loans/records") {
        response.writeHead(403).end();
        return true;
      }
      return false;
    },
  });
  const report = await runSourceSuite(parseSourceTarget(fixture.manifest), OWNER_TOKEN);
  assert.equal(report.status, "not-tested");
  assert.equal(report.records.streams[0]?.code, "no-served-records");
  assert.equal(report.records.streams[1]?.http_status, 403);
});

test("declared endpoints report public absence and inaccessible redirects without following them", async (t) => {
  const fixture = await sourceFixture(t, {
    serve(_request, response, url) {
      if (url.pathname !== "/redirect") {
        return false;
      }
      response.writeHead(302, { Location: "/unapproved" }).end();
      return true;
    },
  });
  fixture.manifest.endpoint_inventory.endpoints.push(
    { url: `${fixture.origin}/missing`, method: "GET", public: true },
    { url: `${fixture.origin}/redirect`, method: "GET", public: true }
  );
  const report = await runSourceSuite(parseSourceTarget(fixture.manifest), OWNER_TOKEN);
  assert.deepEqual(
    report.endpoint_inventory.probes.map(({ status }) => status),
    ["pass", "fail", "not-tested"]
  );
  assert.equal(report.records.status, "pass");
  assert.ok(!fixture.requests.some(({ url }) => url.pathname === "/unapproved"));
});

test("declaration pin rejects swapped bytes before any credential can be used", async (t) => {
  const fixture = await sourceFixture(t);
  fixture.manifest.declaration.sha256 = "0".repeat(64);
  const report = await runSourceSuite(parseSourceTarget(fixture.manifest), OWNER_TOKEN);
  assert.equal(report.declaration.code, "declaration-digest-mismatch");
  assert.equal(report.status, "fail");
  assert.ok(fixture.requests.every(({ authorization }) => authorization === undefined));
});

test("an unaccounted endpoint inventory is incomplete even when its listed addresses resolve", async (t) => {
  const fixture = await sourceFixture(t);
  fixture.manifest.endpoint_inventory.complete = false;
  const report = await runSourceSuite(parseSourceTarget(fixture.manifest), OWNER_TOKEN);
  assert.equal(report.status, "not-tested");
  assert.equal(report.endpoint_inventory.code, "endpoint-inventory-incomplete");
});

test("Core declaration checks accept localized labels, case-insensitive defaults, and a wildcard preset", () => {
  const declaration = sourceDeclaration();
  declaration.display.default_language = "i-klingon";
  const result = checkDeclaration({
    ...declaration,
    display: { name: { "i-klingon": "paQDI'norgh" }, default_language: "i-klingon" },
    selection_presets: [],
    streams: declaration.streams.map(({ display: _, ...stream }) => stream),
  });
  assert.equal(result.status, "pass");
  assert.equal(checkDeclaration(sourceDeclaration()).status, "pass");
});

test("Core declaration checks catch reference-schema drift and disallow actual remote schema references", () => {
  const fixture = sourceDeclaration();
  const [books, loans] = fixture.streams;
  assert.ok(books && loans);
  const invalid = {
    ...fixture,
    display: { name: { en: "Books", EN: "Books" }, default_language: "de" },
    streams: [
      {
        ...books,
        consent_time_content_may_exceed: "true",
        schema: {
          ...books.schema,
          properties: { ...books.schema.properties, id: { type: ["string", "null"] } },
          required: ["title", "undeclared"],
          allOf: [{ $ref: "https://example.test/remote-schema" }],
        },
      },
      loans,
    ],
  };
  assert.equal(checkDeclaration(invalid).status, "fail");
  const result = checkDeclaration({
    ...invalid,
    streams: [{ ...invalid.streams[0], consent_time_content_may_exceed: true }, loans],
  });
  assert.equal(result.status, "fail");
  assert.ok("issues" in result);
  for (const code of [
    "duplicate-display-language",
    "missing-default-display-language",
    "required-field-not-declared",
    "primary-key-must-be-required-string",
    "nonlocal-schema-reference",
  ]) {
    assert.ok(
      result.issues.some((issue) => issue.code === code),
      code
    );
  }
  const malformed = checkDeclaration({
    ...fixture,
    streams: [{ ...books, schema: { ...books.schema, type: "not-a-schema-type" } }, loans],
  });
  assert.equal(malformed.status, "fail");
  assert.ok("issues" in malformed && malformed.issues.some(({ code }) => code === "invalid-stream-metaschema"));
});

test("CLI requires an explicit read opt-in and produces a JSON report for a loopback fixture", async (t) => {
  const fixture = await sourceFixture(t);
  const scratch = await mkdtemp(join(tmpdir(), "source-suite-"));
  t.after(() => rm(scratch, { recursive: true, force: true }));
  const target = join(scratch, "target.json");
  await writeFile(target, JSON.stringify(fixture.manifest));
  const args = ["--target", target];
  const stdout: string[] = [];
  const stderr: string[] = [];
  const output = {
    stdout: (message: string) => stdout.push(message),
    stderr: (message: string) => stderr.push(message),
  };
  assert.equal(await runSourceCli(args, OWNER_TOKEN, output), 2);
  assert.equal(fixture.requests.length, 0);
  assert.ok(stderr.join("").includes("--allow-target-reads"));
  assert.equal(await runSourceCli([...args, "--allow-target-reads"], OWNER_TOKEN, output), 0);
  assert.equal(JSON.parse(stdout.join("")).status, "pass");
});
