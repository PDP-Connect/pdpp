// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { randomUUID } from "node:crypto";
import type { DeclarationOutcome } from "../harness/adapter.ts";
import { capturedExchanges, outcomeExchange } from "../harness/http.ts";
import type { CaseVerdict, ConformanceCase } from "../harness/runner.ts";
import { fail, inconclusive, notRun, pass } from "../harness/runner.ts";
import type { CaseScope, Evidence } from "../report/result.ts";
import { reason } from "../report/verdict.ts";

type Document = Readonly<Record<string, unknown>>;
type Change = (revision: string) => Document;

export const source = { id: "urn:pdpp:conformance:library", kind: "connector" };
const display = { name: { EN: "Library", es: "Biblioteca" }, default_language: "en" };
const schema = {
  $schema: "https://json-schema.org/draft/2020-12/schema",
  type: "object",
  properties: {
    id: { type: "string" },
    title: { type: "string" },
    checkout_day: { type: ["string", "null"], format: "date" },
    updated_at: { type: "string", format: "date-time" },
    details: {
      type: "object",
      properties: { edition: { type: "string" }, checked_out_at: { type: "string", format: "date-time" } },
    },
  },
  required: ["id", "title"],
};
const books = {
  name: "books",
  semantics: "mutable_state",
  schema,
  primary_key: ["id"],
  cursor_field: "updated_at",
  consent_time_field: "checkout_day",
  consent_time_content_may_exceed: false,
  selection: { fields: true, resources: false },
  display: { fields: { title: { label: { EN: "Title", es: "Título" } } } },
};
const history = { ...books, name: "checkout_history", semantics: "append_only" };

export function declaration(revision: string, changes: Document = {}): Document {
  return structuredClone({
    protocol_version: "0.1.0",
    source,
    publisher: { id: "urn:pdpp:conformance:library-publisher" },
    declaration_version: revision,
    display,
    streams: [books, history],
    ...changes,
  });
}

export const editBooks =
  (changes: Document): Change =>
  (revision) =>
    declaration(revision, { streams: [{ ...books, ...changes }, history] });
const editSchema = (changes: Document): Change => editBooks({ schema: { ...schema, ...changes } });
export const editTitleSchema = (reference: Document): Change =>
  editSchema({
    $defs: { title: { ...schema.properties.title, $dynamicAnchor: "book-title" } },
    properties: { ...schema.properties, title: reference },
  });
const editName =
  (name: unknown): Change =>
  (revision) =>
    declaration(revision, { display: { ...display, name } });
const editFieldLabel = (label: unknown): Change => editBooks({ display: { fields: { title: { label } } } });

const DECISION_CODE = /^[a-z][a-z0-9_:-]*$/u;

/**
 * Every localizable display position Core Section 5 "Display text languages" names, each with the edit that puts a
 * value at it on the baseline declaration.
 */
const LOCALIZED_POSITIONS: readonly (readonly [string, (text: unknown) => Change])[] = [
  ["display.name", (text) => (revision) => declaration(revision, { display: { ...display, name: text } })],
  [
    "selection_presets[].label",
    (text) => (revision) =>
      declaration(revision, {
        selection_presets: [{ id: "summary", label: text, streams: [{ name: books.name, fields: ["id"] }] }],
      }),
  ],
  ["streams[].description", (text) => editBooks({ description: text })],
  ["streams[].display.label", (text) => editBooks({ display: { ...books.display, label: text } })],
  ["streams[].display.detail", (text) => editBooks({ display: { ...books.display, detail: text } })],
  ["streams[].display.fields[].label", (text) => editBooks({ display: { fields: { title: { label: text } } } })],
  [
    "streams[].display.fields[].meaning",
    (text) => editBooks({ display: { fields: { title: { label: { EN: "Title", es: "Título" }, meaning: text } } } }),
  ],
  [
    "streams[].views[].label",
    (text) => editBooks({ views: [{ id: "summary", fields: ["id", "title"], label: text }] }),
  ],
];

/** Language maps each breaking one language rule of Core Section 5 (5.5-1, 5.5-2, 5.5-3, 5.5-6). */
const BROKEN_LANGUAGE_MAPS: readonly (readonly [string, unknown])[] = [
  ["an ill-formed language tag", { en: "Text", es_MX: "Texto" }],
  ["case-insensitively duplicate language keys", { en: "Text", EN: "Text" }],
  ["a non-string translation", { en: "Text", es: 3 }],
  ["an empty translation", { en: "Text", es: "" }],
  ["an empty translation map", {}],
  ["the default language absent", { es: "Texto" }],
];

/** Each breaking language map at each localizable position: every rule is judged at every position it binds. */
function brokenLocalizedText(): Record<string, Change> {
  return Object.fromEntries(
    LOCALIZED_POSITIONS.flatMap(([position, at]) =>
      BROKEN_LANGUAGE_MAPS.map(([rule, map]) => [`${position}: ${rule}`, at(map)] as const)
    )
  );
}

/** A valid language map with its default-language key at each position, so a refusal of every value cannot pass. */
function validLocalizedText(): Record<string, Change> {
  return Object.fromEntries(
    LOCALIZED_POSITIONS.map(
      ([position, at]) => [`${position} with its default-language key`, at({ en: "Text", es: "Texto" })] as const
    )
  );
}

/** Require attributable admission evidence rather than an adapter's status-derived boolean. */
export function hasDecision(outcome: DeclarationOutcome | null): outcome is DeclarationOutcome {
  if (outcome === null || typeof outcome.accepted !== "boolean") {
    return false;
  }
  const { status } = outcome;
  const fixture = outcome.decisionSource === "in-process-fixture";
  if (status === undefined) {
    return fixture;
  }
  if (outcome.accepted) {
    return (
      status >= 200 &&
      status < 300 &&
      (fixture || outcome.decisionSource === "decoded-admission" || Boolean(outcome.retainedContent?.length))
    );
  }
  return (
    status >= 400 &&
    status < 500 &&
    status !== 408 &&
    status !== 429 &&
    (fixture || (typeof outcome.errorCode === "string" && DECISION_CODE.test(outcome.errorCode)))
  );
}

function controlFailure(outcome: DeclarationOutcome | null, description: string): CaseVerdict | null {
  if (!hasDecision(outcome)) {
    return inconclusive(`Could not observe a declaration admission decision for ${description}.`);
  }
  if (outcome.accepted) {
    return null;
  }
  return description === "the baseline fixture"
    ? notRun(
        reason.productAnswered(
          "submitDeclarationDocument",
          "The valid baseline declaration was refused, so the invalid probes cannot be attributed to their changes."
        )
      )
    : fail(`The target refused the valid declaration with ${description}.`);
}

/** The verdict for a repaired declaration the target did not accept at the same revision, or null when it did. */
function repairFailure(repaired: DeclarationOutcome | null, description: string) {
  if (hasDecision(repaired) && repaired.accepted) {
    return null;
  }
  const text = `The repaired declaration was not accepted at the same revision after ${description}.`;
  return hasDecision(repaired) ? notRun(reason.productAnswered("submitDeclarationDocument", text)) : inconclusive(text);
}

function rejectsDeclaration(
  scope: CaseScope,
  suffix: string,
  assertion: string,
  invalid: Readonly<Record<string, Change>>,
  valid: Readonly<Record<string, Change>> = {}
): ConformanceCase {
  return {
    ...scope,
    caseId: `${scope.requirementId ?? scope.clauseId}/${suffix}`,
    assertion,
    async run({ adapter }) {
      if (!adapter.submitDeclarationDocument) {
        return notRun(
          reason.control(
            "submitDeclarationDocument",
            "Requires an admission surface that submits the exact Core declaration document."
          )
        );
      }
      for (const [description, change] of Object.entries({ "the baseline fixture": declaration, ...valid })) {
        // biome-ignore lint/performance/noAwaitInLoops: Admission is serial within one authority and source.
        const response = await adapter.submitDeclarationDocument(change(randomUUID()));
        const verdict = controlFailure(response, description);
        if (verdict) {
          return verdict;
        }
      }
      // The deciding exchange is each refusal the adapter's request got. An in-process decision sent no
      // request, so it adds none and the verdict stays bare.
      const refusals: Evidence[] = [];
      for (const [description, change] of Object.entries(invalid)) {
        const revision = randomUUID();
        // biome-ignore lint/performance/noAwaitInLoops: Admission is serial within one authority and source.
        const response = await adapter.submitDeclarationDocument(change(revision));
        if (!hasDecision(response)) {
          return inconclusive(`Could not observe a declaration admission decision for ${description}.`);
        }
        refusals.push(...capturedExchanges(outcomeExchange(response)));
        if (response.accepted) {
          return fail(`The target accepted the declaration with ${description}.`, refusals);
        }
        const unrepaired = repairFailure(await adapter.submitDeclarationDocument(declaration(revision)), description);
        if (unrepaired) {
          return unrepaired;
        }
      }
      return pass(refusals);
    },
  };
}

export const DECLARATION_ADMISSION_CASES: readonly ConformanceCase[] = [
  rejectsDeclaration(
    { requirementId: "AS-22" },
    "unknown-stream-semantics-refused",
    "Accepts both Core stream semantics and refuses an unrecognized value.",
    {
      "unrecognized stream semantics": editBooks({ semantics: "snapshot" }),
    }
  ),
  rejectsDeclaration(
    { requirementId: "AS-22" },
    "unknown-source-kind-refused",
    "Refuses a kind the authorization server has not registered.",
    {
      "an unrecognized source kind": (revision) =>
        declaration(revision, { source: { ...source, kind: "urn:pdpp:conformance:unregistered-source-kind" } }),
    }
  ),
  rejectsDeclaration(
    { requirementId: "AS-22" },
    "invalid-declaration-locale-refused",
    "Accepts localized source and field text with case-insensitive defaults and refuses invalid locale structure at every localizable position.",
    {
      ...brokenLocalizedText(),
      "an ill-formed language tag": editName({ en: "Library", es_MX: "Biblioteca" }),
      "case-insensitively duplicate language keys": editName({ en: "Library", EN: "Library" }),
      "a non-string translation": editName({ en: "Library", es: 3 }),
      "an empty translation": editFieldLabel({ en: "Title", es: "" }),
      "an empty translation map": editFieldLabel({}),
      "an omitted default language": (revision) => declaration(revision, { display: { name: display.name } }),
      "an ill-formed default language": (revision) =>
        declaration(revision, { display: { ...display, default_language: "en_US" } }),
      "the default language absent from one field map": editFieldLabel({ es: "Título" }),
    },
    validLocalizedText()
  ),
  rejectsDeclaration(
    { requirementId: "AS-27" },
    "nonboolean-consent-period-flag-refused",
    "Refuses a string where the declaration requires the optional consent period boolean.",
    {
      "a nonboolean consent_time_content_may_exceed": editBooks({ consent_time_content_may_exceed: "false" }),
    }
  ),
  rejectsDeclaration(
    { clauseId: "5.3-8" },
    "invalid-embedded-schema-refused",
    "Accepts local fragment references and refuses a different dialect, a metaschema violation, or a nonlocal reference.",
    {
      "an embedded draft-07 schema": editSchema({ $schema: "http://json-schema.org/draft-07/schema#" }),
      "a localized JSON Schema title annotation": editSchema({ title: { en: "Books" } }),
      "a non-schema array items rule": editSchema({
        properties: { ...schema.properties, tags: { type: "array", items: "string" } },
      }),
      "an unknown property type": editSchema({
        properties: { ...schema.properties, title: { type: "pdpp_conformance_not_a_type" } },
      }),
      // Keep root properties intact so key and field checks cannot explain the refusal.
      "an array as nested properties": editSchema({
        properties: { ...schema.properties, details: { ...schema.properties.details, properties: ["edition"] } },
      }),
      "a scalar nested required rule": editSchema({
        properties: { ...schema.properties, details: { ...schema.properties.details, required: "edition" } },
      }),
      "a negative minLength": editSchema({
        properties: { ...schema.properties, title: { type: "string", minLength: -1 } },
      }),
      "a remote $dynamicRef": editTitleSchema({ $dynamicRef: "https://schemas.example/mutable/meta#book-title" }),
      "a relative-document $ref": editTitleSchema({ $ref: "field.json" }),
    },
    {
      "a local fragment $ref": editTitleSchema({ $ref: "#/$defs/title" }),
      "a local fragment $dynamicRef": editTitleSchema({ $dynamicRef: "#book-title" }),
    }
  ),
  rejectsDeclaration(
    { clauseId: "5.3-9" },
    "undeclared-root-required-field-refused",
    "Refuses a root required field declared only within a nested property schema.",
    {
      "a root required field declared only in details": editSchema({ required: [...schema.required, "edition"] }),
    }
  ),
  rejectsDeclaration(
    { clauseId: "5.4-4" },
    "undeclared-display-field-key-refused",
    "Refuses consent metadata keyed by a field declared only inside a nested schema.",
    {
      "display metadata naming a nested field": editBooks({ display: { fields: { edition: { label: "Edition" } } } }),
    }
  ),
  rejectsDeclaration(
    { requirementId: "AS-27" },
    "nonstring-consent-time-field-refused",
    "Accepts nullable dates and date-times. Refuses nested consent-time fields, format time, and fields that admit numeric values.",
    {
      "an epoch integer carrying a date annotation": editSchema({
        properties: { ...schema.properties, checkout_day: { type: "integer", format: "date" } },
      }),
      "a date-annotated string or integer union": editSchema({
        properties: { ...schema.properties, checkout_day: { type: ["string", "integer"], format: "date" } },
      }),
      "a consent_time_field with format time": editSchema({
        properties: { ...schema.properties, checkout_day: { type: "string", format: "time" } },
      }),
      "a consent_time_field naming a nested date-time": editBooks({ consent_time_field: "details.checked_out_at" }),
    },
    {
      "a nullable date-time consent_time_field": editSchema({
        properties: { ...schema.properties, checkout_day: { type: ["string", "null"], format: "date-time" } },
      }),
    }
  ),
];
