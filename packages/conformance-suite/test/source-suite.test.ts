// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { chmod, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { makeContext, runCase } from "../src/harness/runner.ts";
import { caseRole } from "../src/report/requirements.ts";
import { SPEC_SOURCE } from "../src/requirements/catalog.ts";
import { compareConsentTimes } from "../src/source/consent-time.ts";
import { checkDeclaration } from "../src/source/declaration.ts";
import { declarationEvidence } from "../src/source/declaration-evidence.ts";
import { SOURCE_ARTIFACT_ORACLES } from "../src/source/family-oracles.ts";
import { repeatedLanguageKeyPointers } from "../src/source/raw-language-keys.ts";
import { runSourceSuite } from "../src/source/runner.ts";
import { parseSourceTarget } from "../src/source/target.ts";
import { runSourceCli } from "../src/source-cli.ts";
import { SelfTestAdapter } from "../src/targets/self-test-adapter.ts";
import { DECLARATION_ADMISSION_CASES } from "../src/tests/declaration-admission.ts";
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
import { legacyDetail, legacyOutcomeName } from "./legacy-outcome-kit.ts";

// The source lane can fail despite three independently healthy surfaces:
// declaration shape, reachable public URLs, and unprojected served records.
test("source suite reads every stream and page without exporting owner credentials or served data", async (t) => {
  const fixture = await sourceFixture(t);
  const target = parseSourceTarget(fixture.manifest);
  const report = await runSourceSuite(target, OWNER_TOKEN);
  assert.equal(report.status, "pass");
  assert.equal(report.suite_sha256.length, 64);
  assert.equal(report.spec_sha256, SPEC_SOURCE.sha256);
  assert.equal(report.declaration_sha256, fixture.manifest.declaration.sha256);
  assert.equal(report.deployment_revision, fixture.manifest.deployment_revision);
  assert.equal(report.target_sha256, createHash("sha256").update(JSON.stringify(target)).digest("hex"));
  assert.equal(report.declaration.source_id, sourceDeclaration().source.id);
  assert.equal(report.declaration.declaration_version, "library-r7");
  assert.deepEqual(
    report.declaration_evidence.map(({ actor, clause_id, result }) => [actor, clause_id, result]),
    [
      ...["4.6-3", "4.6-4", "5.3-2", "5.3-3", "5.3-5", "5.5-1", "5.5-2", "5.5-3"].map((clause) => [
        "source-declaration",
        clause,
        "pass",
      ]),
      ["source-declaration", "5.5-6", "not-tested"],
      ["source-declaration", "5.6-1", "partial"],
      ["source-declaration", "5.6-2", "not-tested"],
      ["source-declaration", "5.6-4", "review-required"],
    ]
  );
  assert.deepEqual(report.endpoint_inventory.probes, [
    { index: 0, status: "pass", diagnostic: true, http_status: 204 },
  ]);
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
  assert.equal(nextPage?.version, "0.1");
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

test("a fresh cursor cannot turn a repeated owner record into a complete Source result", async (t) => {
  for (const sameInstance of [true, false]) {
    // biome-ignore lint/performance/noAwaitInLoops: Each trial has a separate owner enumeration.
    await t.test(sameInstance ? "replayed identity" : "same key in another instance", async (context) => {
      const fixture = await sourceFixture(context, {
        serve(_request, response, url) {
          if (url.pathname !== "/core/streams/books/records" || !url.searchParams.has("cursor")) {
            return false;
          }
          const record = booksRecord();
          if (!sameInstance) {
            record.instance_id = url.searchParams.get("cursor") === CURSOR ? "second-instance" : "third-instance";
          }
          json(response, page([record], url.searchParams.get("cursor") === CURSOR ? "another-cursor" : undefined));
          return true;
        },
      });
      const report = await runSourceSuite(parseSourceTarget(fixture.manifest), OWNER_TOKEN);
      const [books] = report.records.streams;
      assert.equal(report.status, sameInstance ? "not-tested" : "pass");
      assert.equal(books?.code, sameInstance ? "repeated-record-identity" : undefined);
      assert.equal(books?.pages_checked, 3);
      assert.equal(books?.records_checked, sameInstance ? 1 : 3);
    });
  }
});

test("a malformed later page still fails after an owner record repeats", async (t) => {
  const fixture = await sourceFixture(t, {
    serve(_request, response, url) {
      if (url.pathname !== "/core/streams/books/records" || !url.searchParams.has("cursor")) {
        return false;
      }
      const secondPage = url.searchParams.get("cursor") === CURSOR;
      json(
        response,
        secondPage ? page([booksRecord()], "final-page") : page([booksRecord({ id: "book-1", title: 19 })])
      );
      return true;
    },
  });
  const report = await runSourceSuite(parseSourceTarget(fixture.manifest), OWNER_TOKEN);
  assert.equal(report.status, "fail");
  const [books] = report.records.streams;
  assert.equal(books?.code, "record-data-schema-mismatch");
  assert.equal(books?.page, 3);
  assert.equal(books?.records_checked, 1);
});

test("every successful source record page confirms the exact Core HTTP contract", async (t) => {
  const thirdPageCursor = "source-fixture-third-page";
  const controls = [
    { label: "exact", version: "0.1", code: undefined },
    { label: "missing", version: null, code: "missing-pdpp-version" },
    { label: "mismatch", version: "0.1.0", code: "mismatched-pdpp-version" },
    { label: "foreign", version: "source-fixture-foreign-contract", code: "mismatched-pdpp-version" },
    { label: "duplicate", version: ["0.1", "0.1"], code: "invalid-pdpp-version" },
    { label: "quoted", version: '"0.1"', code: "invalid-pdpp-version" },
  ];
  for (const { label, version, code } of controls) {
    // biome-ignore lint/performance/noAwaitInLoops: Sequence loopback fixtures and their test output.
    await t.test(label, async (context) => {
      const fixture = await sourceFixture(context, {
        recordVersion: (url) => (url.searchParams.get("cursor") === CURSOR ? version : "0.1"),
        serve(_request, response, url) {
          if (url.pathname !== "/core/streams/books/records" || url.searchParams.get("cursor") !== CURSOR) {
            return false;
          }
          json(
            response,
            page([{ ...booksRecord({ id: "book-mid", title: "Second book" }), id: "book-mid" }], thirdPageCursor)
          );
          return true;
        },
      });
      const report = await runSourceSuite(parseSourceTarget(fixture.manifest), OWNER_TOKEN);
      assert.equal(report.status, code ? "fail" : "pass");
      assert.equal(report.records.streams[1]?.status, "pass");
      assert.deepEqual(
        report.records.streams[0],
        code
          ? { stream: "books", status: "fail", code, pages_checked: 1, records_checked: 1, page: 2 }
          : { stream: "books", status: "pass", pages_checked: 3, records_checked: 3 }
      );
      assert.equal(
        fixture.requests.some(({ url }) => url.searchParams.get("cursor") === thirdPageCursor),
        !code
      );
      assert.ok(!JSON.stringify(report).includes("source-fixture-foreign-contract"));
    });
  }
});

function declarationWithConsentTime(
  property: Record<string, unknown>,
  definitions: Record<string, unknown> = {},
  schemaId?: string
) {
  const declaration = sourceDeclaration();
  const [books, loans] = declaration.streams;
  assert.ok(books && loans);
  return {
    ...declaration,
    streams: [
      {
        ...books,
        schema: {
          ...books.schema,
          ...(schemaId === undefined ? {} : { $id: schemaId }),
          $defs: { ...books.schema.$defs, ...definitions },
          properties: {
            ...books.schema.properties,
            checked_out: property,
            title: { $ref: "#/$defs/title", format: "email" },
          },
        },
      },
      loans,
    ],
  };
}

test("Source receipts distinguish each invalid static declaration constraint", async (t) => {
  const baseline = sourceDeclaration();
  const [books, loans] = baseline.streams;
  assert.ok(books && loans);
  const book = (change: Record<string, unknown>) => ({ ...baseline, streams: [{ ...books, ...change }, loans] });
  const display = (name: Record<string, unknown>, default_language?: string) => ({
    ...baseline,
    display: { name, default_language },
  });
  const rows = [
    {
      clauseId: "4.6-3",
      declaration: book({
        schema: { ...books.schema, properties: { ...books.schema.properties, id: { type: ["string", "null"] } } },
      }),
    },
    { clauseId: "4.6-4", declaration: book({ schema: { ...books.schema, required: ["title"] } }) },
    { clauseId: "5.3-2", declaration: display({ en: "Library" }) },
    { clauseId: "5.3-3", declaration: book({ cursor_field: "unlisted" }) },
    { clauseId: "5.3-5", declaration: book({ consent_time_field: "unlisted" }) },
    { clauseId: "5.5-1", declaration: display({ en: "Library", es_MX: "Biblioteca" }, "en") },
    { clauseId: "5.5-2", declaration: display({ en: "Library", EN: "Library" }, "en") },
    { clauseId: "5.5-3", declaration: display({ en: "Library", es: "" }, "en") },
    { clauseId: "5.5-6", declaration: display({ es: "Biblioteca" }, "en") },
    { clauseId: "5.6-2", declaration: declarationWithConsentTime({ type: "string", format: "duration" }) },
  ];
  for (const { clauseId, declaration } of rows) {
    // biome-ignore lint/performance/noAwaitInLoops: Each clause check reads an independent pinned declaration.
    await t.test(clauseId, async (context) => {
      const fixture = await sourceFixture(context, { declaration });
      const result = await runSourceSuite(parseSourceTarget(fixture.manifest), OWNER_TOKEN);
      assert.equal(result.status, "fail");
      assert.equal(result.declaration_evidence.find(({ clause_id }) => clauseId === clause_id)?.result, "fail");
      assert.ok(
        result.declaration_evidence.every(({ result: verdict }) => verdict === "fail" || verdict === "not-tested")
      );
    });
  }
});

test("a present empty primary key violates only the clause that requires one", () => {
  const declaration = {
    streams: [{ primary_key: [], schema: { properties: { id: { type: "string" } }, required: ["id"] } }],
  };
  assert.equal(SOURCE_ARTIFACT_ORACLES["4.6-3"](declaration), "violation");
  // Core 402 and 787 judge only that each named key is required and declared; naming none breaks neither.
  for (const clause of ["4.6-4", "5.3-3"] as const) {
    assert.equal(SOURCE_ARTIFACT_ORACLES[clause](declaration), "ok", clause);
  }
  // The named fault still fails: a key that is not required, or not declared.
  const unrequired = { streams: [{ primary_key: ["id"], schema: { properties: { id: {} }, required: [] } }] };
  assert.equal(SOURCE_ARTIFACT_ORACLES["4.6-4"](unrequired), "violation");
  const undeclared = { streams: [{ primary_key: ["id"], schema: { properties: {}, required: ["id"] } }] };
  assert.equal(SOURCE_ARTIFACT_ORACLES["5.3-3"](undeclared), "violation");
});

test("the primary-subtag key is not required for private-use or grandfathered tags", () => {
  const map = (names: Record<string, string>) => ({ display: { name: names }, streams: [] });
  assert.equal(SOURCE_ARTIFACT_ORACLES["5.L856-1"](map({ en: "A", "x-private": "B", "i-klingon": "C" })), "ok");
  assert.equal(SOURCE_ARTIFACT_ORACLES["5.L856-1"](map({ en: "A", "fr-CA": "B" })), "violation");
});

test("declaration checks report absent language-map and consent-time triggers as inapplicable with evidence", () => {
  const declaration = structuredClone(sourceDeclaration()) as unknown as {
    display: { name: unknown };
    selection_presets?: unknown;
    streams: Record<string, unknown>[];
  };
  declaration.display.name = "Library";
  declaration.selection_presets = undefined;
  declaration.streams = declaration.streams.map((stream) =>
    Object.fromEntries(
      Object.entries(stream).filter(([key]) => !["consent_time_field", "display", "description", "views"].includes(key))
    )
  );
  const checked = checkDeclaration(declaration);
  assert.equal(checked.status, "pass");
  const evidence = declarationEvidence(checked);
  for (const clause of ["5.5-6", "5.6-2"]) {
    const entry = evidence.find(({ clause_id }) => clause_id === clause);
    assert.equal(entry?.result, "not-applicable", clause);
    assert.ok(entry?.applicability?.condition && entry.applicability.evidence, clause);
  }
});

// Core 856: keys are unique without regard to case, so a literal repeat is a repeat too. JSON.parse keeps the
// last of two identical keys, so only the served text can show it.
test("Core 856: a pinned declaration whose raw text repeats a language key fails 5.5-2", async (t) => {
  const marker = "__NAME__";
  const text = JSON.stringify({ ...sourceDeclaration(), display: { name: marker, default_language: "en" } }).replace(
    JSON.stringify(marker),
    '{"en":"Library","en":"Bibliotheque","es":"Biblioteca"}'
  );
  const fixture = await sourceFixture(t, { declarationText: text });
  const result = await runSourceSuite(parseSourceTarget(fixture.manifest), OWNER_TOKEN);
  assert.equal(result.status, "fail");
  const row = result.declaration_evidence.find(({ clause_id }) => clause_id === "5.5-2");
  assert.equal(row?.result, "fail");
  assert.deepEqual(row?.issue_codes, ["duplicate-display-language"]);
});

test("the raw key scan names only language maps that repeat a key, and honours escapes", () => {
  const text = `{"display":{"name":{"en":"A","\\u0065n":"B"}},"streams":[{"description":{"es":"x","es-MX":"y"},
    "display":{"fields":{"a/b":{"label":{"fr":"1","fr":"2"},"meaning":"s,}\\"{"}}},
    "schema":{"properties":{"p":1,"p":2}}}]}`;
  assert.deepEqual(repeatedLanguageKeyPointers(text), ["/display/name", "/streams/0/display/fields/a~1b/label"]);
  assert.deepEqual(repeatedLanguageKeyPointers(JSON.stringify(sourceDeclaration())), []);
});

test("consent-time types are checked even with unknown schema annotations", () => {
  const annotations = { x_pdpp_role: "event_time", "connector-metadata": { type: "integer" } };
  const valid = checkDeclaration(
    declarationWithConsentTime({ type: ["string", "null"], format: "date-time", ...annotations })
  );
  assert.equal(valid.status, "pass");
  assert.equal(declarationEvidence(valid).find(({ clause_id }) => clause_id === "5.3-5")?.result, "pass");

  const invalid = checkDeclaration(declarationWithConsentTime({ type: ["integer", "null"], ...annotations }));
  assert.equal(invalid.status, "fail");
  assert.deepEqual(declarationEvidence(invalid).find(({ clause_id }) => clause_id === "5.3-5")?.issue_codes, [
    "invalid-consent-time-field",
  ]);
});

test("source consent-time declaration requires evidence that the field is string or nullable string", () => {
  for (const [property, code] of [
    [{ format: "date" }, "unverified-consent-time-type"],
    [{ format: "date", allOf: [{ type: "string" }] }, "unverified-consent-time-schema"],
  ] as const) {
    assert.deepEqual(checkDeclaration(declarationWithConsentTime(property)), {
      status: "not-tested",
      issues: [{ path: "/streams/0/consent_time_field", code }],
    });
  }
  assert.deepEqual(checkDeclaration(declarationWithConsentTime({ type: "integer", format: "date" })), {
    status: "fail",
    issues: [{ path: "/streams/0/consent_time_field", code: "invalid-consent-time-field", clauses: ["5.6-2"] }],
  });
});

test("Core §5.6 accepts a consent-time format declared through a local schema reference", () => {
  const temporal = { type: ["string", "null"], format: "date" };
  const inline = declarationWithConsentTime(temporal);
  const reference = { $ref: "#/$defs/temporal" };
  const referenced = declarationWithConsentTime(reference, { temporal });
  for (const [label, declaration] of [
    ["inline control", inline],
    ["local reference", referenced],
    [
      "local anchor",
      declarationWithConsentTime(
        { $ref: "#date" },
        { temporal: { ...temporal, $anchor: "date" } },
        "https://example.test/books-schema"
      ),
    ],
    ["escaped pointer", declarationWithConsentTime({ $ref: "#/$defs/date~1local" }, { "date/local": temporal })],
  ] as const) {
    const checked = checkDeclaration(declaration);
    assert.equal(checked.status, "pass", label);
    assert.deepEqual(checked.streams[0]?.consentTime, { field: "checked_out", format: "date" });
    const evidence = declarationEvidence(checked);
    assert.equal(evidence.find(({ clause_id }) => clause_id === "5.6-2")?.result, "pass");
    assert.equal(evidence.find(({ clause_id }) => clause_id === "5.6-4")?.result, "review-required");
  }
  const wrongFormat = declarationWithConsentTime(reference, { temporal: { ...temporal, format: "duration" } });
  const checked = checkDeclaration(wrongFormat);
  assert.equal(checked.status, "fail");
  assert.equal(declarationEvidence(checked).find(({ clause_id }) => clause_id === "5.6-2")?.result, "fail");
});

test("source declaration evidence does not pass applicability clauses when condition flags are absent", () => {
  const evidence = declarationEvidence({ status: "pass" });
  assert.equal(evidence.find(({ clause_id }) => clause_id === "5.5-6")?.result, "not-tested");
  assert.equal(evidence.find(({ clause_id }) => clause_id === "5.6-2")?.result, "not-tested");
});

test("Source checks both sides of a local consent-time reference", () => {
  const reference = { $ref: "#/$defs/temporal" };
  const temporal = { type: "string", format: "date" };
  const rows = [
    {
      name: "a sibling type cannot override the referenced type",
      property: { ...reference, ...temporal },
      definitions: { temporal: { type: "integer" } },
      status: "fail",
    },
    {
      name: "compatible types narrow to string",
      property: { ...reference, type: ["string", "integer"] },
      definitions: { temporal },
      status: "pass",
    },
    {
      name: "number and integer overlap alongside string",
      property: { ...reference, type: ["string", "number"] },
      definitions: { temporal: { ...temporal, type: ["string", "integer"] } },
      status: "fail",
    },
    {
      name: "different format annotations leave the consent format ambiguous",
      property: { ...reference, format: "date-time" },
      definitions: { temporal },
      status: "not-tested",
    },
    {
      name: "a sibling applicator can rule out all values",
      property: { ...reference, not: {} },
      definitions: { temporal },
      status: "not-tested",
    },
    {
      name: "a referenced applicator can narrow the sibling type to string",
      property: { ...reference, type: ["string", "integer"], format: "date" },
      definitions: { temporal: { allOf: [{ type: "string" }] } },
      status: "not-tested",
    },
    {
      name: "an intermediate reference can carry its own format annotation",
      property: reference,
      definitions: { temporal: { $ref: "#/$defs/base", format: "date-time" }, base: temporal },
      status: "not-tested",
    },
    {
      name: "a chain without sibling annotations is still outside the single-hop check",
      property: reference,
      definitions: { temporal: { $ref: "#/$defs/base" }, base: temporal },
      status: "not-tested",
    },
    {
      name: "unresolved reference with complete inline keywords",
      property: { $ref: "#/$defs/missing", ...temporal },
      definitions: {},
      status: "not-tested",
    },
  ];
  for (const { name, property, definitions, status } of rows) {
    const checked = checkDeclaration(declarationWithConsentTime(property, definitions));
    assert.equal(checked.status, status, name);
    assert.equal(declarationEvidence(checked).find(({ clause_id }) => clause_id === "5.6-2")?.result, status, name);
  }
});

test("Source checks the consent-time field against applicable stream schema constraints", async (t) => {
  const date = { type: "string", format: "date" };
  const reference = { $ref: "#/$defs/temporal" };
  const dateOrInteger = { ...date, type: ["string", "integer"] };
  type Verdict = "pass" | "fail" | "not-tested";
  const rows: Array<{
    name: string;
    nameOfField?: string;
    root: Record<string, unknown>;
    schemaIssue?: string;
    temporal?: Record<string, unknown>;
    type: Verdict;
    field: Verdict;
  }> = [
    {
      name: "allOf contradicts the referenced type",
      root: { allOf: [{ properties: { checked_out: { type: "integer" } } }] },
      type: "fail",
      field: "not-tested",
    },
    {
      name: "matching pattern contradicts the referenced type",
      root: { patternProperties: { "^checked_": { type: "integer" } } },
      type: "fail",
      field: "not-tested",
    },
    {
      name: "matching pattern contributes a competing format",
      root: { patternProperties: { "^checked_": { format: "date-time" } } },
      type: "not-tested",
      field: "not-tested",
    },
    {
      name: "allOf contributes a competing format",
      root: { allOf: [{ properties: { checked_out: { format: "date-time" } } }] },
      type: "not-tested",
      field: "not-tested",
    },
    {
      name: "allOf contradicts the referenced type alongside a competing format",
      root: { allOf: [{ properties: { checked_out: { type: "integer", format: "date-time" } } }] },
      type: "fail",
      field: "not-tested",
    },
    {
      name: "nested allOf narrows the referenced type to string",
      temporal: dateOrInteger,
      root: { allOf: [{ allOf: [{ properties: { checked_out: { type: "string" } } }] }] },
      type: "pass",
      field: "pass",
    },
    {
      name: "a matching pattern declares the format",
      temporal: { type: "string" },
      root: { patternProperties: { checked_out: { format: "date" } } },
      type: "pass",
      field: "pass",
    },
    {
      name: "nested additionalProperties applies without a sibling property declaration",
      root: { allOf: [{ properties: { id: true, title: true }, additionalProperties: { type: "integer" } }] },
      type: "fail",
      field: "not-tested",
    },
    {
      name: "a conditional can narrow the field based on another field",
      root: {
        if: { required: ["title"] },
        // biome-ignore lint/suspicious/noThenProperty: JSON Schema conditional keyword.
        then: { properties: { checked_out: { type: "integer" } } },
      },
      type: "not-tested",
      field: "not-tested",
    },
    {
      name: "a dependent schema may constrain the time when another field is present",
      root: { dependentSchemas: { title: { properties: { checked_out: { type: "integer" } } } } },
      type: "not-tested",
      field: "not-tested",
    },
    {
      name: "an alternative may constrain the time alongside a different field",
      root: { anyOf: [{ properties: { checked_out: { type: "integer" } } }, { required: ["title"] }] },
      type: "not-tested",
      field: "not-tested",
    },
    {
      name: "nested resource references cannot be resolved in the stream root scope",
      root: {
        allOf: [
          {
            $id: "urn:example:nested",
            $defs: { temporal: { type: "integer" } },
            properties: { checked_out: reference },
          },
        ],
      },
      type: "not-tested",
      field: "not-tested",
    },
    {
      name: "root references can constrain the time through the whole record",
      root: { $ref: "#/$defs/wholeRecord" },
      type: "not-tested",
      field: "not-tested",
    },
    {
      name: "a field declared only inside a composition lacks a top-level declaration",
      root: { allOf: [{ properties: { unlisted: date } }] },
      nameOfField: "unlisted",
      type: "fail",
      field: "fail",
    },
    {
      name: "malformed composition fails stream metaschema validation",
      root: { allOf: {} },
      type: "not-tested",
      field: "not-tested",
      schemaIssue: "invalid-stream-metaschema",
    },
    {
      name: "record-only constraints and subschemas on other values do not change the time field",
      root: {
        minProperties: 3,
        propertyNames: { pattern: "^[a-z_]+$" },
        additionalProperties: { type: "integer" },
        unevaluatedProperties: { type: "integer" },
        patternProperties: { "^title$": { type: "string" } },
        allOf: [{ properties: { title: { type: "string", minLength: 2 } } }],
        anyOf: [{ properties: { title: { type: "string" } } }, { required: ["id"] }],
        dependentSchemas: { checked_out: { properties: { title: { minLength: 1 } } } },
      },
      type: "pass",
      field: "pass",
    },
  ];
  for (const { name, root, temporal = date, nameOfField = "checked_out", type, field, schemaIssue } of rows) {
    // biome-ignore lint/performance/noAwaitInLoops: Report each independent schema in fixture order.
    await t.test(name, () => {
      const declaration = declarationWithConsentTime(reference, {
        temporal,
        wholeRecord: { properties: { checked_out: { type: "integer" } } },
      });
      const [books, loans] = declaration.streams;
      assert.ok(books && loans);
      const checked = checkDeclaration({
        ...declaration,
        streams: [{ ...books, consent_time_field: nameOfField, schema: { ...books.schema, ...root } }, loans],
      });
      const evidence = declarationEvidence(checked);
      assert.equal(evidence.find(({ clause_id }) => clause_id === "5.6-2")?.result, type);
      assert.equal(evidence.find(({ clause_id }) => clause_id === "5.3-5")?.result, field);
      assert.equal(checked.status, schemaIssue === undefined ? type : "fail");
      if (schemaIssue !== undefined) {
        assert.ok("issues" in checked && checked.issues.some(({ code }) => code === schemaIssue));
      }
      if (checked.status === "pass") {
        assert.deepEqual(checked.streams[0]?.consentTime, { field: "checked_out", format: "date" });
        const data = { id: "book-1", title: "A Book", checked_out: "2026-02-01" };
        assert.equal(checked.streams[0]?.validate(data), true);
        assert.equal(checked.streams[0]?.validate({ ...data, checked_out: 7 }), false);
        assert.equal(checked.streams[0]?.validate({ ...data, title: "" }), false);
      }
    });
  }
});

test("Source needs a stream schema that can describe object records", () => {
  const declaration = sourceDeclaration();
  const [books, loans] = declaration.streams;
  assert.ok(books && loans);
  const check = (type: string[]) =>
    checkDeclaration({
      ...declaration,
      streams: [books, { ...loans, schema: { ...loans.schema, allOf: [{ allOf: [{ type }] }] } }],
    });

  const usable = check(["object", "string"]);
  assert.equal(usable.status, "pass");
  assert.equal(usable.streams[1]?.validate({ id: "book-1", copy_id: "copy-1", days: 7 }), true);
  const unusable = check(["number", "string"]);
  assert.equal(unusable.status, "not-tested");
  assert.deepEqual(unusable, {
    status: "not-tested",
    issues: [{ path: "/streams/1/schema", code: "stream-schema-excludes-objects" }],
  });
});

test("source validates each stored consent time using the declared RFC 3339 format", async (t) => {
  const examples = [
    { format: "date", valid: ["2024-02-29"], invalid: ["2026-02-29", "2024-02-29\n", 1_707_523_200] },
    {
      format: "date-time",
      valid: ["2026-01-01t00:00:00.0000001z", "2026-01-01T00:00:00-00:00", "2017-01-01T00:59:60+01:00"],
      invalid: ["2026-01-01T00:00:00", "2026-01-01T00:00:00+0100", "2014-12-31T23:59:60Z"],
    },
  ];
  for (const { format, valid, invalid } of examples) {
    const declaration = declarationWithConsentTime({ type: ["string", "null"], format });
    const records = [undefined, null, ...valid].map((checked_out, index) => {
      const id = `book-${index + 2}`;
      return { ...booksRecord({ id, title: "A Book", checked_out }), id };
    });
    for (const [index, stored] of [undefined, ...invalid].entries()) {
      // biome-ignore lint/performance/noAwaitInLoops: Sequence loopback fixtures and their test output.
      await t.test(`${format} ${index ? `invalid example ${index}` : "valid examples"}`, async (context) => {
        const fixture = await sourceFixture(context, {
          declaration,
          serve(_request, response, url) {
            if (url.pathname !== "/core/streams/books/records") {
              return false;
            }
            if (url.searchParams.has("cursor")) {
              json(response, page([booksRecord({ id: "book-1", title: "A Book", checked_out: stored })]));
            } else {
              json(response, page(records, stored === undefined ? undefined : CURSOR));
            }
            return true;
          },
        });
        const report = await runSourceSuite(parseSourceTarget(fixture.manifest), OWNER_TOKEN);
        assert.equal(report.declaration.status, "pass");
        assert.equal(report.status, stored === undefined ? "pass" : "fail");
        assert.equal(report.records.streams[0]?.code, stored === undefined ? undefined : "invalid-record-consent-time");
        assert.equal(report.records.streams[0]?.records_checked, records.length);
      });
    }
  }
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

test("probe indexes follow the endpoint order bound by the target digest", async (t) => {
  const fixture = await sourceFixture(t);
  fixture.manifest.endpoint_inventory.endpoints.push({
    url: `${fixture.origin}/missing`,
    method: "GET",
    public: true,
  });
  const forward = await runSourceSuite(parseSourceTarget(fixture.manifest), OWNER_TOKEN);
  fixture.manifest.endpoint_inventory.endpoints.reverse();
  const reversed = await runSourceSuite(parseSourceTarget(fixture.manifest), OWNER_TOKEN);

  assert.equal(forward.status, "fail");
  assert.equal(reversed.status, forward.status);
  assert.equal(forward.declaration.status, "pass");
  assert.deepEqual(reversed.declaration, forward.declaration);
  assert.equal(reversed.declaration_sha256, forward.declaration_sha256);
  assert.notEqual(reversed.target_sha256, forward.target_sha256);
  assert.deepEqual(forward.endpoint_inventory.probes, [
    { index: 0, status: "pass", diagnostic: true, http_status: 204 },
    { index: 1, status: "fail", diagnostic: true, code: "declared-public-endpoint-missing", http_status: 404 },
  ]);
  assert.deepEqual(reversed.endpoint_inventory.probes, [
    { index: 0, status: "fail", diagnostic: true, code: "declared-public-endpoint-missing", http_status: 404 },
    { index: 1, status: "pass", diagnostic: true, http_status: 204 },
  ]);
});

test("an unavailable declared public endpoint cannot verify the inventory", async (t) => {
  const healthy = await sourceFixture(t);
  const limited = await sourceFixture(t, {
    serve(_request, response, url) {
      if (url.pathname === "/public") {
        response.writeHead(429).end();
        return true;
      }
      return false;
    },
  });
  const healthyReport = await runSourceSuite(parseSourceTarget(healthy.manifest), OWNER_TOKEN);
  const limitedReport = await runSourceSuite(parseSourceTarget(limited.manifest), OWNER_TOKEN);
  assert.equal(healthyReport.endpoint_inventory.status, "pass");
  assert.equal(limitedReport.endpoint_inventory.status, "not-tested");
  assert.equal(limitedReport.status, "not-tested");
  assert.equal(limitedReport.endpoint_inventory.probes[0]?.diagnostic, true);
  assert.equal(limitedReport.endpoint_inventory.probes[0]?.status, "not-tested");
});

test("Source keeps record evidence incomplete when the pinned declaration cannot be verified", async (t) => {
  for (const available of [true, false]) {
    // biome-ignore lint/performance/noAwaitInLoops: Each observation owns a separate server.
    await t.test(available ? "the declaration changed" : "the declaration is unavailable", async (context) => {
      const fixture = await sourceFixture(context, {
        serve(_request, response, url) {
          if (url.pathname !== "/source.json") {
            return false;
          }
          if (available) {
            json(response, { ...sourceDeclaration(), declaration_version: "library-r8" });
          } else {
            response.writeHead(503).end();
          }
          return true;
        },
      });
      const report = await runSourceSuite(parseSourceTarget(fixture.manifest), OWNER_TOKEN);
      assert.equal(report.status, available ? "fail" : "not-tested");
      assert.deepEqual(
        report.declaration,
        available
          ? { status: "fail", code: "declaration-digest-mismatch" }
          : { status: "not-tested", code: "declaration-unavailable", http_status: 503 }
      );
      assert.equal(report.declaration_evidence.length, 12);
      assert.ok(report.declaration_evidence.every(({ result }) => result === "not-tested"));
      assert.deepEqual(report.endpoint_inventory, {
        status: "pass",
        probes: [{ index: 0, status: "pass", diagnostic: true, http_status: 204 }],
      });
      assert.deepEqual(report.records, {
        status: "not-tested",
        code: "declaration-unavailable-for-record-check",
        streams: [],
      });
      assert.deepEqual(
        fixture.requests.map(({ authorization, method, url }) => ({ authorization, method, path: url.pathname })),
        [
          { authorization: undefined, method: "GET", path: "/source.json" },
          { authorization: undefined, method: "HEAD", path: "/public" },
        ]
      );
    });
  }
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

test("exact AS admission cases distinguish each invalid declaration from valid submissions and unavailable evidence", async (t) => {
  for (const admissionCase of DECLARATION_ADMISSION_CASES) {
    // biome-ignore lint/performance/noAwaitInLoops: Keep each row's proof and assertions together.
    await t.test(admissionCase.caseId, async () => {
      assert.equal(caseRole(admissionCase.caseId), "authorization-server");
      const adapter = new SelfTestAdapter();
      const submit = adapter.submitDeclarationDocument.bind(adapter);
      const context = makeContext(adapter, []);
      let negativeDecisions = 0;
      adapter.submitDeclarationDocument = async (document) => {
        const decision = await submit(document);
        if (decision?.accepted === false) {
          negativeDecisions += 1;
        }
        return decision;
      };
      const nominal = await runCase(admissionCase, context);
      assert.equal(legacyOutcomeName(nominal.outcome), "pass", legacyDetail(nominal));
      assert.ok(negativeDecisions > 0);

      for (let defect = 1; defect <= negativeDecisions; defect += 1) {
        let rejected = 0;
        adapter.submitDeclarationDocument = async (document) => {
          const decision = await submit(document);
          if (decision?.accepted === false) {
            rejected += 1;
            if (rejected === defect) {
              return { accepted: true, status: 200, decisionSource: "in-process-fixture" };
            }
          }
          return decision;
        };
        // biome-ignore lint/performance/noAwaitInLoops: The selected defect is installed on the serial fixture.
        const result = await runCase(admissionCase, context);
        assert.equal(legacyOutcomeName(result.outcome), "fail");
        assert.ok(legacyDetail(result).includes("accepted the declaration"));
      }

      adapter.submitDeclarationDocument = async () => Promise.resolve({ accepted: false, status: 503 });
      assert.equal(legacyOutcomeName((await runCase(admissionCase, context)).outcome), "not-verified");
      const { adapter: _, ...otherContext } = context;
      const withoutDocumentHook = Object.create(adapter, { submitDeclarationDocument: { value: undefined } });
      assert.equal(
        legacyOutcomeName((await runCase(admissionCase, { ...otherContext, adapter: withoutDocumentHook })).outcome),
        "not-verified"
      );
    });
  }
});

test("AS embedded-schema admission distinguishes local fragments from references to other documents", async (t) => {
  const admissionCase = DECLARATION_ADMISSION_CASES.find(
    ({ caseId }) => caseId === "5.3-8/invalid-embedded-schema-refused"
  );
  assert.ok(admissionCase);
  const localRef = "#/$defs/title";
  const localDynamicRef = "#book-title";
  const remoteDynamicRef = "https://schemas.example/mutable/meta#book-title";
  const relativeRef = "field.json";
  const local = { accepted: true, status: 200, decisionSource: "in-process-fixture" as const };
  const nonlocal = { accepted: false, status: 400, decisionSource: "in-process-fixture" as const };
  for (const [reference, decision, expected] of [
    [undefined, undefined, "pass"],
    [localRef, nonlocal, "fail"],
    [localDynamicRef, nonlocal, "fail"],
    [remoteDynamicRef, local, "fail"],
    [relativeRef, local, "fail"],
    [relativeRef, null, "not-verified"],
  ] as const) {
    // biome-ignore lint/performance/noAwaitInLoops: Keep each decision and its expected verdict together.
    await t.test(`${reference ?? "clean decisions"} yields ${expected}`, async () => {
      const adapter = new SelfTestAdapter();
      const submit = adapter.submitDeclarationDocument.bind(adapter);
      const observed: string[] = [];
      adapter.submitDeclarationDocument = (document) => {
        const [stream] = (document as { streams: { schema: { properties: { title: Record<string, unknown> } } }[] })
          .streams;
        const { $ref, $dynamicRef } = stream?.schema.properties.title ?? {};
        const value = $ref ?? $dynamicRef;
        if (typeof value === "string") {
          observed.push(value);
          if (value === reference && decision !== undefined) {
            return Promise.resolve(decision);
          }
        }
        return submit(document);
      };
      const result = await runCase(admissionCase, makeContext(adapter, []));
      assert.equal(legacyOutcomeName(result.outcome), expected, legacyDetail(result));
      if (reference === undefined) {
        assert.deepEqual(observed, [localRef, localDynamicRef, remoteDynamicRef, relativeRef]);
      }
    });
  }
});

test("AS consent-time admission fails when only the nullable date-time control is refused", async () => {
  const admissionCase = DECLARATION_ADMISSION_CASES.find(
    ({ caseId }) => caseId === "AS-27/nonstring-consent-time-field-refused"
  );
  assert.ok(admissionCase);
  const adapter = new SelfTestAdapter();
  const submittedFormats: string[] = [];
  adapter.submitDeclarationDocument = (document) => {
    const time = (
      document as { streams: { schema: { properties: { checkout_day: { type: unknown; format: string } } } }[] }
    ).streams[0]?.schema.properties.checkout_day;
    assert.deepEqual(time?.type, ["string", "null"]);
    submittedFormats.push(time.format);
    return Promise.resolve(
      time.format === "date"
        ? { status: 200, accepted: true, decisionSource: "in-process-fixture" }
        : { status: 400, accepted: false, decisionSource: "in-process-fixture" }
    );
  };
  const result = await runCase(admissionCase, makeContext(adapter, []));
  assert.deepEqual(submittedFormats, ["date", "date-time"]);
  assert.equal(legacyOutcomeName(result.outcome), "fail");
  assert.equal(
    legacyDetail(result),
    "The target refused the valid declaration with a nullable date-time consent_time_field."
  );
});

test("Source declaration checks both simple and compound key components and duplicate stream names", () => {
  const declaration = sourceDeclaration();
  const [books, loans] = declaration.streams;
  assert.ok(books && loans);
  assert.equal(checkDeclaration(declaration).status, "pass");
  for (const [streams, expected] of [
    [[books, loans, { ...books, semantics: "append_only" }], "source.declaration.duplicate_stream_name"],
    [[{ ...books, primary_key: ["unlisted"] }, loans], "source.declaration.unknown_schema_field"],
    [[{ ...books, schema: { ...books.schema, required: ["title"] } }, loans], "primary-key-must-be-required-string"],
    [
      [
        books,
        {
          ...loans,
          schema: { ...loans.schema, properties: { ...loans.schema.properties, copy_id: { type: ["string"] } } },
        },
      ],
      "primary-key-must-be-required-string",
    ],
  ] as const) {
    const result = checkDeclaration({ ...declaration, streams });
    assert.equal(result.status, "fail");
    assert.ok("issues" in result && result.issues.some(({ code }) => code === expected), expected);
  }
});

test("Source full-record scans enforce canonical keys and nested JSON Schema requirements", async (t) => {
  const declaration = sourceDeclaration();
  const [books, loans] = declaration.streams;
  assert.ok(books && loans);
  const withNestedSchema = {
    ...declaration,
    streams: [
      books,
      {
        ...loans,
        schema: {
          ...loans.schema,
          properties: {
            ...loans.schema.properties,
            copy: { type: "object", properties: { label: { type: "string" } }, required: ["label"] },
          },
          required: [...loans.schema.required, "copy"],
        },
      },
    ],
  };
  const data = { id: "貸出-A", copy_id: "copy 1", days: 4, copy: { label: "Paperback" } };
  const id = '["貸出-A","copy 1"]';
  const variants = [
    { label: "canonical key and complete nested data", data, id, code: undefined },
    { label: "changed key case", data, id: '["貸出-a","copy 1"]', code: "invalid-record-primary-key" },
    { label: "noncanonical key spacing", data, id: '["貸出-A", "copy 1"]', code: "invalid-record-primary-key" },
    {
      label: "empty key component",
      data: { ...data, copy_id: "" },
      id: '["貸出-A",""]',
      code: "invalid-record-primary-key",
    },
    { label: "nested required field missing", data: { ...data, copy: {} }, id, code: "record-data-schema-mismatch" },
  ];
  for (const variant of variants) {
    // biome-ignore lint/performance/noAwaitInLoops: Sequence loopback fixtures and their test output.
    await t.test(variant.label, async (context) => {
      const fixture = await sourceFixture(context, {
        declaration: withNestedSchema,
        serve(_request, response, url) {
          if (url.pathname !== "/core/streams/loans/records") {
            return false;
          }
          json(response, page([{ ...booksRecord(variant.data), stream: "loans", id: variant.id }]));
          return true;
        },
      });
      const report = await runSourceSuite(parseSourceTarget(fixture.manifest), OWNER_TOKEN);
      assert.equal(report.declaration.status, "pass");
      assert.equal(report.records.streams[0]?.status, "pass");
      assert.equal(report.records.streams[1]?.code, variant.code);
      assert.equal(report.status, variant.code ? "fail" : "pass");
    });
  }
});

test("Core consent-time comparisons preserve fractional seconds, offsets, and actual leap seconds", () => {
  assert.equal(
    compareConsentTimes("2026-04-03T12:30:00.0010001-03:30", "2026-04-03T16:00:00.0010002Z", "date-time"),
    -1
  );
  assert.equal(
    compareConsentTimes("2026-04-03T12:30:00.0010001-03:30", "2026-04-03T16:00:00.00100010Z", "date-time"),
    0
  );
  assert.equal(
    Math.sign(compareConsentTimes("2017-01-01t00:59:60.125+01:00", "2017-01-01t00:00:00z", "date-time") ?? 0),
    -1
  );
  assert.equal(compareConsentTimes("2017-01-01t00:59:60.125+01:00", "2016-12-31T23:59:60.1250Z", "date-time"), 0);
  assert.equal(compareConsentTimes("2017-01-01t00:59:60.125+01:00", "2016-12-31T23:59:59.999Z", "date-time"), 1);
  assert.equal(compareConsentTimes("2016-12-31t00:59:60.125+01:00", "2017-01-01t00:00:00z", "date-time"), undefined);
  assert.equal(compareConsentTimes("2017-01-01t00:58:60.125+01:00", "2017-01-01t00:00:00z", "date-time"), undefined);
  assert.equal(compareConsentTimes("2026-04-03T16:00:00", "2026-04-03T16:00:00Z", "date-time"), undefined);
  assert.equal(compareConsentTimes("2024-02-29", "2024-03-01", "date"), -1);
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

test("Source refuses exact reruns without an observed immutable deployment revision", async (t) => {
  const fixture = await sourceFixture(t);
  const scratch = await mkdtemp(join(tmpdir(), "source-rerun-"));
  t.after(() => rm(scratch, { recursive: true, force: true }));
  const target = join(scratch, "target.json");
  const original = join(scratch, "original.json");
  const replay = join(scratch, "replay.json");
  const args = ["--target", target, "--allow-target-reads"];
  const stdout: string[] = [];
  const stderr: string[] = [];
  const output = {
    stdout: (message: string) => stdout.push(message),
    stderr: (message: string) => stderr.push(message),
  };
  await writeFile(target, JSON.stringify(fixture.manifest));
  assert.equal(await runSourceCli([...args, "--json", original], OWNER_TOKEN, output), 0);
  const originalBytes = await readFile(original, "utf8");
  const originalReport = JSON.parse(originalBytes);
  const before = fixture.requests.length;
  assert.equal(await runSourceCli([...args, "--match-report", original, "--json", replay], OWNER_TOKEN, output), 2);
  assert.ok(stderr.pop()?.includes("observed immutable deployment revision"));
  assert.equal(fixture.requests.length, before, "an unverifiable exact rerun must stop before reading the Source");
  assert.equal(originalReport.deployment_revision_basis, "declared");

  const observed = fixture.requests.length;
  await writeFile(target, JSON.stringify({ ...fixture.manifest, deployment_revision: "different-fixture" }));
  assert.equal(await runSourceCli([...args, "--match-report", original, "--json", replay], OWNER_TOKEN, output), 2);
  assert.ok(stderr.pop()?.includes("different Source target"));

  await writeFile(target, JSON.stringify(fixture.manifest));
  const stale = join(scratch, "stale.json");
  await writeFile(stale, JSON.stringify({ ...originalReport, suite_sha256: "0".repeat(64) }));
  assert.equal(await runSourceCli([...args, "--match-report", stale, "--json", replay], OWNER_TOKEN, output), 2);
  assert.ok(stderr.pop()?.includes("suite or Core revision"));

  const aliasedDirectory = join(scratch, "alias");
  await symlink(scratch, aliasedDirectory);
  const alias = join(aliasedDirectory, "original.json");
  assert.equal(await runSourceCli([...args, "--match-report", original, "--json", alias], OWNER_TOKEN, output), 2);
  assert.ok(stderr.pop()?.includes("distinct"));
  assert.equal(await readFile(original, "utf8"), originalBytes);
  assert.equal(fixture.requests.length, observed, "local replay checks must happen before probing a Source");
});

test("one page that lists the same owner record twice fails instead of reading as incomplete", async (t) => {
  const fixture = await sourceFixture(t, {
    serve(_request, response, url) {
      if (url.pathname !== "/core/streams/books/records" || url.searchParams.has("cursor")) {
        return false;
      }
      json(response, page([booksRecord(), booksRecord()]));
      return true;
    },
  });
  const report = await runSourceSuite(parseSourceTarget(fixture.manifest), OWNER_TOKEN);
  const [books] = report.records.streams;
  assert.equal(report.status, "fail");
  assert.equal(books?.status, "fail");
  assert.equal(books?.code, "repeated-record-identity-in-page");
});

test("an owner read error that omits or mismatches the Core contract fails instead of reading as unavailable", async (t) => {
  // Core API versioning: after selecting a contract the RS includes PDPP-Version on every response it
  // generates for the operation, errors included. A 401 is the authentication outcome and is left alone.
  const controls = [
    { label: "404 without the version", status: 404, version: null, code: "missing-pdpp-version" },
    { label: "302 without the version", status: 302, version: null, code: undefined },
    { label: "429 without the version", status: 429, version: null, code: undefined },
    { label: "403 with a mismatched version", status: 403, version: "0.1.0", code: "mismatched-pdpp-version" },
    { label: "403 with the exact version", status: 403, version: "0.1", code: undefined },
    { label: "401 without the version", status: 401, version: null, code: undefined },
  ];
  for (const { label, status, version, code } of controls) {
    // biome-ignore lint/performance/noAwaitInLoops: Sequence loopback fixtures and their test output.
    await t.test(label, async (context) => {
      const fixture = await sourceFixture(context, {
        recordVersion: () => version,
        serve(_request, response, url) {
          if (url.pathname !== "/core/streams/books/records") {
            return false;
          }
          if (version !== null) {
            response.setHeader("PDPP-Version", version);
          }
          response.writeHead(status).end();
          return true;
        },
      });
      const report = await runSourceSuite(parseSourceTarget(fixture.manifest), OWNER_TOKEN);
      const [books] = report.records.streams;
      assert.equal(books?.status, code ? "fail" : "not-tested", JSON.stringify(books));
      assert.equal(books?.code, code ?? "owner-read-unavailable");
    });
  }
});

test("an unconfirmed owner record does not hide a violation in a later record on the same page", async (t) => {
  const fixture = await sourceFixture(t, {
    serve(_request, response, url) {
      if (url.pathname !== "/core/streams/books/records") {
        return false;
      }
      const unconfirmed = { ...booksRecord(), emitted_at: undefined };
      const violating = { ...booksRecord({ id: "book-2", title: 19 }), id: "book-2" };
      json(response, page([unconfirmed, violating]));
      return true;
    },
  });
  const report = await runSourceSuite(parseSourceTarget(fixture.manifest), OWNER_TOKEN);
  const [books] = report.records.streams;
  assert.equal(report.status, "fail");
  assert.equal(books?.status, "fail");
  assert.equal(books?.code, "record-data-schema-mismatch");
  assert.equal(books?.record, 2);
});

test("an unconfirmed owner record does not hide a violation in the same record", async (t) => {
  const fixture = await sourceFixture(t, {
    serve(_request, response, url) {
      if (url.pathname !== "/core/streams/books/records") {
        return false;
      }
      json(response, page([{ ...booksRecord({ id: "book-1", title: 19 }), emitted_at: undefined }]));
      return true;
    },
  });
  const report = await runSourceSuite(parseSourceTarget(fixture.manifest), OWNER_TOKEN);
  const [books] = report.records.streams;
  assert.equal(report.status, "fail");
  assert.equal(books?.code, "record-data-schema-mismatch");
});

test("a failing Source report stays exit 1 and is printed when the report file cannot be written", async (t) => {
  const fixture = await sourceFixture(t, {
    serve(_request, response, url) {
      if (url.pathname !== "/core/streams/books/records" || url.searchParams.has("cursor")) {
        return false;
      }
      json(response, page([booksRecord(), booksRecord()]));
      return true;
    },
  });
  const scratch = await mkdtemp(join(tmpdir(), "source-unwritable-"));
  const locked = join(scratch, "locked");
  await mkdir(locked);
  t.after(async () => {
    await chmod(locked, 0o700);
    await rm(scratch, { recursive: true, force: true });
  });
  const target = join(scratch, "target.json");
  await writeFile(target, JSON.stringify(fixture.manifest));
  await chmod(locked, 0o500);
  const stdout: string[] = [];
  const stderr: string[] = [];
  const output = {
    stdout: (message: string) => stdout.push(message),
    stderr: (message: string) => stderr.push(message),
  };
  const code = await runSourceCli(
    ["--target", target, "--allow-target-reads", "--json", join(locked, "report.json")],
    OWNER_TOKEN,
    output
  );
  assert.ok(stderr.join("").includes("Could not write the Source report"));
  assert.equal(JSON.parse(stdout.join("")).status, "fail");
  assert.equal(code, 1);
});

test("a 200 fallback response does not verify a declared public endpoint", async (t) => {
  const fixture = await sourceFixture(t, {
    serve(_request, response, url) {
      if (url.pathname !== "/public") {
        return false;
      }
      response.writeHead(200, { "content-type": "text/html" }).end("<p>inert fallback</p>");
      return true;
    },
  });
  fixture.manifest.endpoint_inventory.endpoints.splice(0, 1, {
    url: `${fixture.origin}/public`,
    method: "GET",
    public: true,
  });
  const report = await runSourceSuite(parseSourceTarget(fixture.manifest), OWNER_TOKEN);
  assert.equal(report.endpoint_inventory.status, "not-tested");
  assert.equal(report.status, "not-tested");
});
