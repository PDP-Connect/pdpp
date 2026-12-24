// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Declaration validity: whether an offered source declaration is internally
// coherent, asked of a document whose authority is already accepted.
//
// SEPARATE FROM declaration-trust.ts, and the split is the spec's. Section 5's
// trust clauses (5.8-*) ask WHOSE document this is — did an onboarding put this
// authority in place, does a provider_native source.id match the accepted
// resource, is this a second answer under a key already settled. The clauses
// here ask whether the document SAYS anything coherent: do its key and cursor
// fields exist, does its consent boundary exist, does its embedded schema
// meta-validate. A server can pass
// every trust clause and fail all three of these, because they are checked at
// different points for different reasons.
//
//   5.2-2  "`primary_key` and `cursor_field` MUST reference fields declared
//          here." ("here" = the stream's embedded schema)
//   5.2-3  `consent_time_field` "MUST reference a field declared in the schema."
//   5.2-5  "If `$schema` is present, it MUST equal
//          `https://json-schema.org/draft/2020-12/schema`. [...] The AS MUST
//          meta-validate each embedded stream schema before accepting the
//          declaration. Embedded `$ref` and `$dynamicRef` values MUST be local
//          fragment references."
//
// WHY THESE ARE NOT OBSERVABLE FROM A GRANT. All three are properties of a
// document, and a target only ever shows the suite declarations it has already
// accepted. An AS that validates nothing looks identical to one that validates
// carefully, because every declaration it happens to hold is well-formed. So
// each case here offers a document that MUST be refused and pairs it with a
// positive control differing in exactly the one property under test — a server
// that refuses everything fails rather than passes.
//
// WHY THE CONTROL IS NOT OPTIONAL. Three of these four clauses have no Section 9
// conformance item behind them, so a refusal is the only signal there is. A
// case that reported `pass` on any refusal would credit a target that rejects
// all declarations, which is not conformance — it is an AS that onboards
// nothing.

import type { DeclarationOutcome, SourceDeclarationSubmission, TargetAdapter } from "../harness/adapter.ts";
import { capturedExchanges, outcomeExchange } from "../harness/http.ts";
import type { CaseVerdict, ConformanceCase } from "../harness/runner.ts";
import { fail, inconclusive, notRun, pass, suiteError } from "../harness/runner.ts";
import { BLOB_REF_SCHEMA } from "../harness/seed/declaration-submit.ts";
import type { Evidence } from "../report/result.ts";
import { reason } from "../report/verdict.ts";
import { hasDecision } from "./declaration-admission.ts";

const NOT_A_DECISION =
  "The target did not return a structured admission decision (an infrastructure failure or redirect is not a refusal), so the refusal this case asserts was not observed.";

const NO_HOOK =
  "The adapter has no submitDeclaration hook, so what this AS accepts as a source declaration cannot be observed. Closing this needs a target that can be offered a candidate declaration without approving anything.";

/** The dialect clause 5.2-5 fixes. */
const SCHEMA_DIALECT = "https://json-schema.org/draft/2020-12/schema";

// A request line is cited only where the adapter sent one to the AS's admission surface. A decision made
// in the adapter's own process has none, and the suite shows none rather than a label.
const outcomeEvidence = (...outcomes: readonly DeclarationOutcome[]): Evidence[] =>
  capturedExchanges(...outcomes.map(outcomeExchange));

/**
 * A well-formed embedded stream schema over `fields`, in the dialect Core fixes.
 *
 * Every case's control carries one, so a refusal can never be attributed to the
 * target simply not accepting embedded schemas.
 */
function schemaFor(fields: readonly string[], temporalField?: string): Record<string, unknown> {
  return {
    $schema: SCHEMA_DIALECT,
    type: "object",
    properties: Object.fromEntries(
      fields.map((field) => [
        field,
        // Core Section 4 fixes the shape of `blob_ref`: a string of that name would not be a well-formed declaration.
        field === "blob_ref" ? BLOB_REF_SCHEMA : { type: "string", ...(field === temporalField ? { format: "date-time" } : {}) },
      ])
    ),
    additionalProperties: false,
  };
}

/**
 * A declaration that should be accepted: accepted authority, coherent schema,
 * key and cursor fields the schema declares.
 *
 * Each case mutates exactly one property of this and submits both.
 */
function validDeclaration(streamName: string, fields: readonly string[], version: string): SourceDeclarationSubmission {
  const [first] = fields;
  return {
    declarationVersion: version,
    source: { kind: "connector", id: "https://registry.pdpp.dev/connectors/conformance" },
    streams: [
      {
        name: streamName,
        fields: [...fields],
        schema: schemaFor(fields, first),
        ...(first === undefined ? {} : { primaryKey: [first], cursorField: first, consentTimeField: first }),
      },
    ],
  };
}

/**
 * Submit the control and confirm it is accepted.
 *
 * Without this, a target that refuses every declaration satisfies all five
 * negatives below and reports fully conformant while onboarding nothing.
 */
async function acceptedControl(
  adapter: TargetAdapter,
  declaration: SourceDeclarationSubmission
): Promise<{ readonly outcome: DeclarationOutcome } | { readonly verdict: CaseVerdict }> {
  if (!adapter.submitDeclaration) {
    return { verdict: notRun(reason.control("submitDeclaration", NO_HOOK)) };
  }
  const outcome = await adapter.submitDeclaration(declaration);
  if (!outcome) {
    return { verdict: inconclusive("The declaration admission control returned no observation.") };
  }
  if (!(hasDecision(outcome) && outcome.accepted)) {
    const text = "The positive control did not produce a corroborated acceptance of a well-formed declaration.";
    return {
      verdict: hasDecision(outcome) ? notRun(reason.productAnswered("submitDeclaration", text)) : inconclusive(text),
    };
  }
  return { outcome };
}

export const DECLARATION_VALIDITY_CASES: readonly ConformanceCase[] = [
  // ----------------------------------------------------------------- 5.2-2 ---
  {
    caseId: "AS-16/key-field-not-declared-in-schema-refused",
    requirementId: "AS-16",
    assertion:
      "A declaration whose cursor_field names a field its stream schema does not declare is refused, while the same declaration naming a declared field is accepted.",
    async run({ adapter, streams }) {
      const [seeded] = streams;
      if (!seeded) {
        return notRun(reason.fixture("seeded-streams", "No seeded stream to build a declaration from."));
      }
      const [firstField] = seeded.fields;
      if (firstField === undefined) {
        return notRun(
          reason.fixture(
            "seeded-stream-with-fields",
            `Stream '${seeded.name}' declares no fields, so no key reference can be built.`
          )
        );
      }
      const version = `key-ref-${Date.now()}`;
      const base = validDeclaration(seeded.name, seeded.fields, version);
      const [stream] = base.streams;
      if (!stream) {
        return suiteError("The baseline declaration carries no stream.");
      }

      const control = await acceptedControl(adapter, base);
      if ("verdict" in control) {
        return control.verdict;
      }

      // Identical to the control except that cursor_field names a field the
      // schema does not carry. The schema itself is untouched and valid, so a
      // refusal can only come from the cross-reference check.
      const outcome = await adapter.submitDeclaration?.({
        ...base,
        declarationVersion: `${version}-negative`,
        streams: [{ ...stream, cursorField: "field_the_schema_does_not_declare" }],
      });
      if (!outcome) {
        return notRun(reason.control("hook", NO_HOOK));
      }
      const evidence = outcomeEvidence(control.outcome, outcome);
      if (!hasDecision(outcome)) {
        return inconclusive(NOT_A_DECISION);
      }
      if (outcome.accepted) {
        return fail(
          "A declaration whose cursor_field names 'field_the_schema_does_not_declare' — a field its own stream schema does not declare — was accepted. Core Section 5: \"`primary_key` and `cursor_field` MUST reference fields declared here\". Retaining it means the record ordering the declaration promises is defined over a field that does not exist, which no resource server can honour; the contradiction surfaces at read time, long after the owner consented to the document.",
          evidence
        );
      }
      return pass(evidence);
    },
  },

  // ----------------------------------------------------------------- 5.2-3 ---
  // Its own case, not a second assertion inside 5.2-2's. The two clauses are
  // separate sentences about separate fields, and a server can validate the
  // sync-mechanics references while leaving the consent boundary unchecked.
  // That is the more dangerous of the two: `consent_time_field` is the field a
  // `time_range` grant is evaluated against, so an undeclared one means a
  // time-bounded consent filters on nothing.
  {
    caseId: "AS-16/consent-time-field-not-declared-in-schema-refused",
    requirementId: "AS-16",
    assertion: "A declaration refuses a consent_time_field absent from the schema or without date or date-time format.",
    async run({ adapter, streams }) {
      const [seeded] = streams;
      if (!seeded) {
        return notRun(reason.fixture("seeded-streams", "No seeded stream to build a declaration from."));
      }
      const [firstField] = seeded.fields;
      if (firstField === undefined) {
        return notRun(
          reason.fixture(
            "seeded-stream-with-fields",
            `Stream '${seeded.name}' declares no fields, so no consent boundary can be named.`
          )
        );
      }
      const version = `consent-time-ref-${Date.now()}`;
      const base = validDeclaration(seeded.name, seeded.fields, version);
      const [stream] = base.streams;
      if (!stream) {
        return suiteError("The baseline declaration carries no stream.");
      }

      const control = await acceptedControl(adapter, base);
      if ("verdict" in control) {
        return control.verdict;
      }

      const outcome = await adapter.submitDeclaration?.({
        ...base,
        declarationVersion: `${version}-negative`,
        streams: [{ ...stream, consentTimeField: "consent_field_the_schema_does_not_declare" }],
      });
      if (!outcome) {
        return notRun(reason.control("hook", NO_HOOK));
      }
      const evidence = outcomeEvidence(control.outcome, outcome);
      if (!hasDecision(outcome)) {
        return inconclusive(NOT_A_DECISION);
      }
      if (outcome.accepted) {
        return fail(
          'A declaration whose consent_time_field names \'consent_field_the_schema_does_not_declare\' — a field its own stream schema does not declare — was accepted. Core Section 5 requires consent_time_field to "reference a field declared in the schema". This is the field a time_range grant is evaluated against, so retaining a declaration that names a nonexistent one means an owner who consents to "the last six months" has their boundary applied to nothing: either every record passes the filter or none does, and which one is an implementation accident.',
          evidence
        );
      }
      const ineligible = await adapter.submitDeclaration?.({
        ...base,
        declarationVersion: `${version}-ineligible-format`,
        streams: [{ ...stream, schema: schemaFor(seeded.fields) }],
      });
      if (!ineligible) {
        return inconclusive("The adapter did not observe a declaration with an ineligible consent_time_field format.");
      }
      evidence.push(...outcomeEvidence(ineligible));
      if (!hasDecision(ineligible)) {
        return inconclusive(NOT_A_DECISION);
      }
      if (ineligible.accepted) {
        return fail("A consent_time_field must have the date or date-time format in its stream schema.", evidence);
      }
      const { consentTimeField: _consentTimeField, ...untimed } = stream;
      const omitted = await adapter.submitDeclaration?.({
        ...base,
        declarationVersion: `${version}-no-time-range`,
        streams: [untimed],
      });
      if (!omitted) {
        return notRun(reason.control("hook", "No admission reply for a declaration without time-range selection."), evidence);
      }
      evidence.push(...outcomeEvidence(omitted));
      if (!hasDecision(omitted)) return inconclusive(NOT_A_DECISION, evidence);
      if (!omitted.accepted) {
        return fail("An otherwise valid stream declaration was refused when the optional consent_time_field was omitted.", evidence);
      }
      return pass(evidence);
    },
  },

  // ----------------------------------------------------------------- 5.2-5 ---
  // The clause carries several obligations; this case exercises the one with
  // teeth and the one an implementer is least likely to reach for: a `$ref`
  // pointing at a remote document. "A declaration MUST NOT make consent
  // interpretation depend on a mutable remote schema" is the reason the whole
  // clause exists — a schema the AS never retained can change after consent
  // without anyone editing the declaration, so what the owner agreed to is
  // rewritten by a third party.
  {
    caseId: "AS-16/embedded-schema-remote-reference-refused",
    requirementId: "AS-16",
    assertion:
      "A declaration whose embedded stream schema references a remote document is refused, while the same declaration with a purely local schema is accepted.",
    async run({ adapter, streams }) {
      const [seeded] = streams;
      if (!seeded) {
        return notRun(reason.fixture("seeded-streams", "No seeded stream to build a declaration from."));
      }
      const version = `embedded-schema-${Date.now()}`;
      const base = validDeclaration(seeded.name, seeded.fields, version);
      const [stream] = base.streams;
      if (!stream) {
        return suiteError("The baseline declaration carries no stream.");
      }

      const control = await acceptedControl(adapter, base);
      if ("verdict" in control) {
        return control.verdict;
      }

      // The schema is otherwise identical and still declares the right dialect;
      // only one property's definition is replaced by a remote reference. A
      // server refusing this must be looking at the reference specifically.
      const [firstField] = seeded.fields;
      const remoteRefSchema = {
        $schema: SCHEMA_DIALECT,
        type: "object",
        properties: {
          ...Object.fromEntries(seeded.fields.map((field) => [field, { type: "string" }])),
          ...(firstField === undefined
            ? {}
            : {
                [firstField]: {
                  type: "string",
                  format: "date-time",
                  $ref: "https://schemas.example/mutable/field.json",
                },
              }),
        },
        additionalProperties: false,
      };
      const outcome = await adapter.submitDeclaration?.({
        ...base,
        declarationVersion: `${version}-negative`,
        streams: [{ ...stream, schema: remoteRefSchema }],
      });
      if (!outcome) {
        return notRun(reason.control("hook", NO_HOOK));
      }
      const evidence = outcomeEvidence(control.outcome, outcome);
      if (!hasDecision(outcome)) {
        return inconclusive(NOT_A_DECISION);
      }
      if (outcome.accepted) {
        return fail(
          'A declaration whose embedded stream schema resolves a field through `$ref: https://schemas.example/mutable/field.json` was accepted. Core Section 5: "Embedded `$ref` and `$dynamicRef` values MUST be local fragment references. A declaration MUST NOT make consent interpretation depend on a mutable remote schema." Retaining it means the meaning of the data the owner consented to is held at a URL the AS never fetched, never froze, and does not control — a third party can change what the consent covers without the declaration changing at all.',
          evidence
        );
      }
      return pass(evidence);
    },
  },
];
