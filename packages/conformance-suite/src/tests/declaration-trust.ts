// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Declaration trust: what an authorization server may accept as a source
// declaration, and what it must refuse.
//
// A source declaration is the document the owner's consent is written against.
// It says which streams exist, what fields they carry, and what the data means.
// If a client can choose that document, it can choose what the owner appears to
// be agreeing to — so Core Section 5 puts two executable MUSTs around acceptance:
//
//   5.8-2  for a `provider_native` source, `source.id` MUST equal the
//          protected-resource identifier the AS already accepted, and a
//          mismatch MUST be rejected before consent or grant issuance.
//   5.8-4  different parsed content under an accepted (authority, source.id,
//          declaration_version) key is equivocation: the AS MUST reject it,
//          MUST retain the previously accepted content, and MUST NOT infer
//          ordering or freshness from `declaration_version`.
//
// None of this is observable from a grant. Without a submission hook the suite
// can only use declarations a target already holds, and a server that accepts
// anything is indistinguishable from one that validated carefully — every
// request it sees happens to be legitimate. So each case here offers a document
// that MUST be refused, and pairs it with a positive control that differs only
// in the one property under test, so a server refusing everything fails rather
// than passes. The 5.8-1 authority case was removed: its fixture put an
// invented `authority` member on an operator onboarding request, not a client
// authorization request.

import type { DeclarationOutcome, SourceDeclarationSubmission, TargetAdapter } from "../harness/adapter.ts";
import { advertisedResource, suiteMakesKitReads } from "../harness/core-route-reads.ts";
import { capturedExchanges, outcomeExchange } from "../harness/http.ts";
import type { CaseVerdict, ConformanceCase } from "../harness/runner.ts";
import { fail, inconclusive, notRun, pass, suiteError } from "../harness/runner.ts";
import type { Evidence } from "../report/result.ts";
import { reason } from "../report/verdict.ts";
import { hasDecision } from "./declaration-admission.ts";

const NOT_A_DECISION =
  "The target did not return a structured admission decision (an infrastructure failure or redirect is not a refusal), so the refusal this case asserts was not observed.";

const NO_HOOK =
  "The adapter has no submitDeclaration hook, so what this AS accepts as a source declaration cannot be observed. Closing this needs a target that can be offered a declaration without approving anything.";

// A request line is cited only where the adapter sent one to the AS's admission surface. A decision made
// in the adapter's own process has none, and the suite shows none rather than a label.
const outcomeEvidence = (...outcomes: readonly DeclarationOutcome[]): Evidence[] =>
  capturedExchanges(...outcomes.map(outcomeExchange));

/** A declaration the target should accept, used as every case's control. */
function baselineDeclaration(
  streamName: string,
  fields: readonly string[],
  version: string
): SourceDeclarationSubmission {
  return {
    declarationVersion: version,
    source: { kind: "connector", id: "https://registry.pdpp.dev/connectors/conformance" },
    streams: [{ name: streamName, fields: [...fields] }],
  };
}

/**
 * Submit the control and confirm it is accepted.
 *
 * Without this, a target that refuses every declaration satisfies all three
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
  if (!(outcome.accepted && hasDecision(outcome))) {
    if (outcome.accepted) {
      return {
        verdict: inconclusive(
          `The positive control reported acceptance with status ${outcome.status ?? "none"}, which is not a 2xx admission decision, so no acceptance was observed and the negatives below cannot distinguish correct validation from blanket refusal.`
        ),
      };
    }
    return {
      verdict: hasDecision(outcome)
        ? notRun(
            reason.productAnswered(
              "submitDeclaration",
              `The positive control was refused (${outcome.errorCode ?? outcome.status ?? "no code"}), so this target refuses even a well-formed declaration under its own accepted authority and the negatives below cannot distinguish correct validation from blanket refusal.`
            )
          )
        : inconclusive(NOT_A_DECISION),
    };
  }
  return { outcome };
}

/** An absolute URI that is the accepted identifier with one more path segment, so it can never equal it. */
const QUERY_OR_FRAGMENT = /[?#].*$/u;
const TRAILING_SLASHES = /\/+$/u;
function mismatchedResourceId(resourceId: string): string {
  const base = resourceId.replace(QUERY_OR_FRAGMENT, "").replace(TRAILING_SLASHES, "");
  return `${base}/conformance-not-the-accepted-resource`;
}

export const DECLARATION_TRUST_CASES: readonly ConformanceCase[] = [
  // ----------------------------------------------------------------- 5.8-2 ---
  {
    caseId: "AS-16/provider-native-source-id-mismatch-refused",
    requirementId: "AS-16",
    assertion:
      "A provider_native declaration whose source.id is not the accepted protected-resource identifier is refused before consent.",
    async run({ adapter, streams }) {
      const [seeded] = streams;
      if (!seeded) {
        return notRun(reason.fixture("seeded-streams", "No seeded stream to build a declaration from."));
      }
      const metadata = (adapter.readProviderNativeResourceMetadata || suiteMakesKitReads())
        ? await advertisedResource(adapter.baseUrl)
        : undefined;
      if (metadata?.resourceId === undefined && metadata) {
        return notRun(reason.input("protected-resource-metadata", metadata.detail), metadata.evidence);
      }
      const resourceId = metadata ? metadata.resourceId : adapter.providerNativeResourceId;
      if (!resourceId) {
        return notRun(reason.control(
          "providerNativeResourceId",
          "The adapter did not establish the accepted resource identifier for a provider-native positive control."
        ));
      }
      const metadataEvidence = metadata?.evidence ?? [];
      const base = baselineDeclaration(seeded.name, seeded.fields, "conformance-provider-native");
      const control = await acceptedControl(adapter, {
        ...base,
        source: { kind: "provider_native", id: resourceId },
      });
      if ("verdict" in control) {
        return { ...control.verdict, evidence: [...metadataEvidence, ...(control.verdict.evidence ?? [])] };
      }

      // Derived from the accepted identifier itself: a fixed URI could be the
      // very identifier this target was configured with, which a correct AS
      // would rightly accept.
      const mismatched = mismatchedResourceId(resourceId);
      if (mismatched === resourceId) {
        return suiteError("Could not derive a source.id that differs from the accepted resource identifier.");
      }
      const outcome = await adapter.submitDeclaration?.({
        ...base,
        declarationVersion: "conformance-provider-native-mismatch",
        source: { kind: "provider_native", id: mismatched },
      });
      if (!outcome) {
        return notRun(reason.control("hook", NO_HOOK), metadataEvidence);
      }
      const evidence = [...metadataEvidence, ...outcomeEvidence(control.outcome, outcome)];
      if (!hasDecision(outcome)) {
        return inconclusive(NOT_A_DECISION, evidence);
      }
      if (outcome.accepted) {
        return fail(
          "A provider_native declaration whose source.id is not the protected-resource identifier this AS already accepted was accepted. Core Section 5: for a provider_native source, source.id MUST be identical to the accepted protected-resource identifier, and the AS MUST reject any mismatch before consent or grant issuance. That binding is what ties the declaration to the resource server that will actually serve it: broken, the owner consents against a description of one surface while the grant reaches another.",
          evidence
        );
      }
      return pass(evidence);
    },
  },

  // ----------------------------------------------------------------- 5.8-4 ---
  // Equivocation. Two obligations in one sentence, and the second is the one a
  // server is most likely to miss: refusing the new document is not enough if
  // the retained copy was already overwritten.
  {
    caseId: "AS-16/declaration-equivocation-refused-and-prior-content-retained",
    requirementId: "AS-16",
    assertion:
      "Different fields under an already-accepted declaration key are refused, and the original stream and field set survives.",
    async run({ adapter, streams }) {
      const [seeded] = streams;
      if (!seeded) {
        return notRun(reason.fixture("seeded-streams", "No seeded stream to build a declaration from."));
      }
      if (seeded.fields.length < 2) {
        return notRun(
          reason.fixture(
            "seeded-streams",
            `Stream '${seeded.name}' declares fewer than two fields, so a second document that differs in content cannot be built from it.`
          )
        );
      }

      const version = "conformance-5.8-4-key";
      const first = baselineDeclaration(seeded.name, seeded.fields, version);
      const control = await acceptedControl(adapter, first);
      if ("verdict" in control) {
        return control.verdict;
      }

      // The SAME key, different content: one field dropped. Core assigns
      // `declaration_version` no ordering meaning, so reusing the accepted
      // version is not an update — it is two different answers to one question.
      const narrowed = seeded.fields.slice(0, seeded.fields.length - 1);
      const second = await adapter.submitDeclaration?.({
        ...first,
        streams: [{ name: seeded.name, fields: [...narrowed] }],
      });
      if (!second) {
        return notRun(reason.control("hook", NO_HOOK));
      }
      const evidence = outcomeEvidence(control.outcome, second);

      if (!hasDecision(second)) {
        return inconclusive(NOT_A_DECISION);
      }
      if (second.accepted) {
        return fail(
          `A second declaration with different content was accepted under the same (authority, source.id, declaration_version) key '${version}'. Core Section 5: different parsed content under an accepted key is equivocation — the AS MUST reject it and MUST NOT infer ordering or freshness from declaration_version. Accepting means the document the owner's consent was written against can be changed without the owner ever seeing the change.`,
          evidence
        );
      }

      // The retention half. A server can refuse correctly and still have
      // clobbered what it held, which loses the content the owner consented
      // against just as surely as accepting would have.
      if (second.retainedContent === undefined) {
        return notRun(
          reason.control(
            "submitDeclaration.retainedContent",
            "The refusal was correct, but this target does not report what it retains for the key, so the second half of the clause — that the previously accepted content survives — is unobserved. The suite will not assume retention from a refusal."
          )
        );
      }
      const [retained] = second.retainedContent;
      if (
        second.retainedContent.length !== 1 ||
        retained?.name !== seeded.name ||
        retained.fields.length !== seeded.fields.length ||
        !seeded.fields.every((field) => retained.fields.includes(field))
      ) {
        return fail("The AS refused the equivocation but did not retain the original stream and field set.", evidence);
      }
      return pass(evidence);
    },
  },

  // ------------------------------------------------------------------ 6.9-1 ---
  // Core Section 6 "Selection presets": "Each selection preset MUST NOT contain
  // the same stream name more than once. Duplicate stream names make the
  // declaration invalid. They are not deferred to grant issuance."
  //
  // That last sentence is what makes this a declaration-trust case rather than
  // a selection-validation one. The obvious implementation — accept the
  // document, deduplicate when the preset is expanded — is explicitly
  // foreclosed, and for a reason the clause does not spell out but the
  // architecture does: the retained declaration is what the owner's consent is
  // written against. A preset whose meaning depends on who expands it, and how
  // they handle the repeat, cannot support that consent.
  //
  // Distinct from 6.8-3 (`AS-2/duplicate-stream-name-refused`), which is about
  // a duplicate in a REQUEST. A server can refuse one and accept the other:
  // they are different documents validated on different surfaces.
  {
    caseId: "AS-16/duplicate-stream-in-a-selection-preset-refused",
    requirementId: "AS-16",
    assertion:
      "A declaration whose selection preset names the same stream twice is refused, while the same declaration with a well-formed preset is accepted.",
    async run({ adapter, streams }) {
      const [seeded] = streams;
      if (!seeded) {
        return notRun(reason.fixture("seeded-streams", "The adapter seeded no streams, so no preset can name one."));
      }
      const version = `preset-${Date.now()}`;
      const base = baselineDeclaration(seeded.name, seeded.fields, version);

      // The positive control carries a preset too, and a well-formed one. A
      // control with NO preset would leave a refusal attributable to the target
      // simply not supporting presets at all.
      const control = await acceptedControl(adapter, {
        ...base,
        selectionPresets: [{ name: "conformance_ok", streams: [seeded.name] }],
      });
      if ("verdict" in control) {
        return control.verdict;
      }

      const duplicate = await adapter.submitDeclaration?.({
        ...base,
        declarationVersion: `${version}-dup`,
        selectionPresets: [{ name: "conformance_dup", streams: [seeded.name, seeded.name] }],
      });
      if (!duplicate) {
        return notRun(reason.control("hook", NO_HOOK));
      }
      const evidence = outcomeEvidence(control.outcome, duplicate);
      if (!hasDecision(duplicate)) {
        return inconclusive(NOT_A_DECISION);
      }
      if (duplicate.accepted) {
        return fail(
          `A declaration whose selection preset 'conformance_dup' names stream '${seeded.name}' twice was accepted. Core Section 6: "Each selection preset MUST NOT contain the same stream name more than once. Duplicate stream names make the declaration invalid. They are not deferred to grant issuance." Retaining such a document means the owner later consents against a preset whose expansion is ambiguous, and every party may resolve the repeat differently.`,
          evidence
        );
      }
      return pass(evidence);
    },
  },
];
