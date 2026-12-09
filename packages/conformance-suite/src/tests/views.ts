// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Views: the named field projections an authorization server may define, and
// the four obligations Core Section 5 puts on them.
//
// Views are the unit of consent when a client asks for a stream by view name
// instead of by explicit field list. That makes them a place where an owner's
// approval and a client's access can silently drift apart, and each clause here
// closes one way that happens:
//
//   5.6-2   the AS must not define a view naming fields the retained schema
//           does not declare — otherwise a view promises data no declaration
//           describes, and the consent screen shows a field set that is not
//           grounded in anything the source published.
//   5.6-2a  a grant is bound to the field set resolved AT ISSUANCE. Adding a
//           field to a view later must not widen a grant already approved
//           against it. This is the one with teeth: it is the difference
//           between "the owner approved these fields" and "the owner approved
//           a name whose meaning the AS can change afterwards".
//   5.6-3   unrecognized view URIs are opaque identifiers — not parsed, not
//           prefix-matched, not resolved to something similar.
//   6.8-1   `view` and `fields` are mutually exclusive in a request; both
//           present is 400 `invalid_request`.
//
// EVERY case here is gated on the target actually supporting views. A target
// that declares `capabilities.views: false`, or that offers no view through the
// `declaredViews` hook, reports Not verified naming what is missing. None of these
// clauses can be established by a target that has no views: there is nothing to
// observe, and reporting `pass` on that basis would be a coverage claim resting
// on absence of evidence.

import type { TargetAdapter } from "../harness/adapter.ts";
import { capturedExchanges, requestCore } from "../harness/http.ts";
import type { ConformanceCase } from "../harness/runner.ts";
import { fail, inconclusive, notRun, pass } from "../harness/runner.ts";
import type { Evidence } from "../report/result.ts";
import { reason } from "../report/verdict.ts";
import { reachedReview } from "./selection-validation.ts";

const NO_VIEW_HOOK =
  "The adapter has no declaredViews hook, so the views this AS defines are unknown and no view case can be constructed. Closing this needs a target that declares at least one view.";

const NO_SELECTION_HOOK =
  "The adapter has no submitSelection hook, so a view-bearing selection request cannot be submitted without approving it.";

/** Core Section 6 maps selection/Source validation failures to this RFC 9396 code. */
const SELECTION_ERROR = "invalid_authorization_details";

/**
 * A view this target defines, together with the stream it projects.
 *
 * Read from the adapter's own record rather than from the target: Core Section
 * 5 makes the AS authoritative for views, so a view list fetched from the
 * target and then checked against itself would assert nothing.
 */
async function firstDeclaredView(
  adapter: TargetAdapter
): Promise<{ readonly stream: string; readonly view: string; readonly fields: readonly string[] } | null> {
  const views = (await adapter.declaredViews?.()) ?? [];
  return views[0] ?? null;
}

/** Views are optional in Core, so every case here is gated on the declaration. */
const supportsViews = (adapter: TargetAdapter): boolean => adapter.capabilities.views;

export const VIEW_CASES: readonly ConformanceCase[] = [
  // ---------------------------------------------------------------- AS-12 ---
  {
    caseId: "AS-12/view-within-declared-schema",
    requirementId: "AS-12",
    appliesWhen: supportsViews,
    assertion:
      "Every view the AS defines resolves only to fields the stream's declared schema carries, and a view exceeding the schema is refused rather than resolved.",
    async run({ adapter, streams }) {
      const declaredViews = (await adapter.declaredViews?.()) ?? [];
      if (declaredViews.length === 0) {
        return notRun(reason.control("view", NO_VIEW_HOOK));
      }
      const missingSchema = declaredViews.filter((view) => !streams.some((stream) => stream.name === view.stream));
      if (missingSchema.length > 0) {
        return notRun(
          reason.fixture(
            "seeded-view-streams",
            `Declared views name unseeded streams (${missingSchema.map(({ stream, view }) => `${stream}/${view}`).join(", ")}), so their fields cannot be compared against a declared schema.`
          )
        );
      }

      // The positive half: what the AS says the view contains must be a subset
      // of what the stream declares. This is the clause read directly.
      // The suite composed no exchange for this half: the declared views come from the adapter, so no
      // response is recorded for it. The selection request below is the exchange that decides.
      const evidence: Evidence[] = [];
      const outsideSchema = declaredViews.flatMap((view) => {
        const seeded = streams.find((stream) => stream.name === view.stream);
        return view.fields
          .filter(
            (field) =>
              !(seeded?.expectedOwnerMetadata?.schemaFieldTypes
                ? Object.hasOwn(seeded.expectedOwnerMetadata.schemaFieldTypes, field)
                : seeded?.fields.includes(field))
          )
          .map((field) => `${view.stream}/${view.view}.${field}`);
      });
      if (outsideSchema.length > 0) {
        return fail(
          `The AS defines view field(s) ${outsideSchema.join(", ")} that the retained SourceDeclaration schemas do not declare. Core Section 5: the AS MUST NOT define a view that includes fields absent from the retained schema — such a view offers the owner data no declaration describes.`,
          evidence
        );
      }

      const [firstView] = declaredViews;
      if (!firstView) {
        return notRun(reason.control("view", NO_VIEW_HOOK));
      }

      // The discriminating half. A target could satisfy the check above simply
      // by never defining a bad view, which says nothing about whether it would
      // REFUSE one. So a selection naming the view must be accepted here, and
      // the defect-injected target — whose views are widened past the schema —
      // must see that same request refused. Without this leg the case passes
      // against a server with no view validation whatsoever.
      const outcome = await adapter.submitSelection?.({
        streams: [{ name: firstView.stream, view: firstView.view }],
      });
      if (!outcome) {
        return notRun(reason.control("selection", NO_SELECTION_HOOK));
      }
      evidence.push(...capturedExchanges(outcome));
      if (outcome.status === 429 || outcome.status >= 500) {
        return inconclusive(`HTTP ${outcome.status} did not decide the valid view selection.`, evidence);
      }
      // The terminal authorization outcome decides, not the status class: a 302
      // can carry the error this request is about, or no outcome at all.
      if (outcome.status >= 300 && outcome.status < 400) {
        if (outcome.errorCode === undefined) {
          return inconclusive(
            `The selection naming view '${firstView.view}' was answered with a redirect (${outcome.status}) that carries no terminal authorization outcome, so acceptance of the view is unobserved.`
          );
        }
        return fail(
          `A selection naming the AS's own declared view '${firstView.view}' ended in an error redirect (${outcome.status}, ${outcome.errorCode}). A view the AS defines and whose fields are within the declared schema must be usable, or the view mechanism offers nothing.`,
          evidence
        );
      }
      if (outcome.status >= 400) {
        return fail(
          `A selection naming the AS's own declared view '${firstView.view}' was refused (${outcome.status}, ${outcome.errorCode ?? "no error code"}). A view the AS defines and whose fields are within the declared schema must be usable, or the view mechanism offers nothing.`,
          evidence
        );
      }
      return pass(evidence);
    },
  },

  // ---------------------------------------------------------------- AS-13 ---
  // The view-evolution clause. Everything above is about definitions; this is
  // about what a definition change does to an approval that already happened.
  {
    caseId: "AS-13/view-evolution-does-not-widen-an-issued-grant",
    requirementId: "AS-13",
    appliesWhen: supportsViews,
    assertion:
      "A grant issued by view name is bound to the fields resolved at issuance: widening the view afterwards does not widen the existing grant.",
    // biome-ignore lint/complexity/noExcessiveCognitiveComplexity: before/after reads and widening must stay in one ordered AS-13 observation.
    async run({ adapter, streams, path }) {
      const declared = await firstDeclaredView(adapter);
      if (!declared) {
        return notRun(reason.control("view", NO_VIEW_HOOK));
      }
      const seeded = streams.find((s) => s.name === declared.stream);
      if (!seeded) {
        return notRun(
          reason.fixture(
            "seeded-streams",
            `The declared view names stream '${declared.stream}', which this run did not seed.`
          )
        );
      }
      if (!adapter.widenView) {
        return notRun(
          reason.control(
            "widenView",
            "The adapter has no widenView hook, so the view cannot be evolved after issuance and the obligation has nothing to act on. An unevolved view is consistent with both a correct server and one that would widen."
          )
        );
      }

      // A field that IS in the stream's schema but is NOT in the view. Without
      // one, there is nothing to widen the view with, and a refusal later could
      // be explained by the field being invalid rather than by the grant being
      // frozen — the case would pass for the wrong reason.
      const widenWith = seeded.fields.find((f) => !declared.fields.includes(f));
      if (widenWith === undefined) {
        return notRun(
          reason.fixture(
            "strict-subset-view",
            `View '${declared.view}' already covers every declared field of '${declared.stream}', so there is no schema-valid field to widen it with. Closing this needs a view that is a strict subset of its stream's schema.`
          )
        );
      }

      const issued = await adapter.issueGrant({
        streams: [{ name: declared.stream, fields: [...declared.fields], view: declared.view }],
      });
      if (!issued) {
        return notRun(
          reason.control(
            "issueGrant",
            `This target did not issue a grant for view '${declared.view}', so there is nothing to widen against.`
          )
        );
      }

      // The grant must record the RESOLVED fields, not the view name. This is
      // the AS-13 obligation proper and is checked before any widening.
      const grantedStream = issued.streams.find((s) => s.name === declared.stream);
      const floor = seeded.expectedOwnerMetadata?.schemaRequired;
      const expected = new Set([...declared.fields, ...(floor ?? [])]);
      if (
        !grantedStream ||
        grantedStream.fields.length !== new Set(grantedStream.fields).size ||
        [...expected].some((field) => !grantedStream.fields.includes(field)) ||
        (floor !== undefined && grantedStream.fields.length !== expected.size)
      ) {
        return fail(
          `The grant issued for view '${declared.view}' does not carry the declared view's resolved field set for '${declared.stream}'. Core Section 5: view names are resolved to field lists at issuance and the resolved \`fields\` are what the StreamGrant stores.`
        );
      }

      if (floor === undefined && grantedStream.fields.length > expected.size) {
        return notRun(
          reason.fixture(
            "retained-required-field-declaration",
            "The retained declaration's required field set, to account for fields added to the declared view."
          )
        );
      }

      const recordsPath = path(`/streams/${encodeURIComponent(declared.stream)}/records`);
      const before = await requestCore(adapter.baseUrl, recordsPath, { token: issued.accessToken });
      const widened = await adapter.widenView(declared.stream, declared.view, widenWith);
      if (!widened) {
        return notRun(
          reason.control(
            "widenView",
            `This target could not widen view '${declared.view}', so the obligation has nothing to act on.`
          )
        );
      }
      if (!widened.includes(widenWith)) {
        return notRun(
          reason.control(
            "widenView",
            `The widenView hook did not add '${widenWith}' to view '${declared.view}', so the view never actually evolved and the case would assert nothing.`
          )
        );
      }
      const after = await requestCore(adapter.baseUrl, recordsPath, { token: issued.accessToken });

      const evidence: Evidence[] = [before.evidence, after.evidence];
      if (before.status === 200 && recordsExposing(before.json, widenWith)) {
        return fail(
          `The original access token already returned '${widenWith}' before the view was widened, so the token was not projected to its approved field set.`,
          evidence
        );
      }
      if (after.status === 200 && recordsExposing(after.json, widenWith)) {
        return fail(
          `After field '${widenWith}' was added to view '${declared.view}', the ORIGINAL access token began returning that field. Core Section 5 "View evolution": grants are bound to the field set resolved at issuance and \`fields\` in the StreamGrant is authoritative, not the view name — adding a field to a view never silently widens an existing grant. Re-consent is required before a client reaches new fields. The owner approved ${JSON.stringify(declared.fields)}; the client now receives '${widenWith}' as well.`,
          evidence
        );
      }
      if (
        after.status !== 200 ||
        typeof after.json !== "object" ||
        after.json === null ||
        !Array.isArray((after.json as { data?: unknown }).data)
      ) {
        return inconclusive(
          `The after-widen read returned HTTP ${after.status} without a decoded record page, so the original token's scope cannot be compared.`,
          evidence
        );
      }
      if (recordsExposing(before.json, widenWith)) {
        return fail(
          `The grant was already returning '${widenWith}' before the view was widened, so this target does not project to the view's field set at all and the widening assertion cannot mean anything.`,
          evidence
        );
      }

      // A freeze is only shown by a record the grant could read before and still reads, field for field.
      // Without a decodable witness no authorized projection was observed, so the case cannot pass.
      const witness = firstWitness(before.json);
      if (before.status !== 200 || !witness) {
        return notRun(
          reason.fixture(
            "populated-view-grant",
            `The original access token's read of '${declared.stream}' before the view was widened returned ${before.status} with no decodable record, so there is no seeded record whose fields can be compared after the change. Closing this needs the grant to read at least one seeded record of '${declared.stream}'.`
          )
        );
      }
      const resolved = [...grantedStream.fields].sort((a, b) => a.localeCompare(b));
      const afterWitness = after.status === 200 ? witnessById(after.json, witness.id) : undefined;
      if (!afterWitness) {
        return inconclusive(
          `The after-widen read returned HTTP ${after.status} without the seeded record '${witness.id}', so the original token's scope cannot be compared.`,
          evidence
        );
      }
      const served = Object.keys(afterWitness.payload).sort((a, b) => a.localeCompare(b));
      if (served.some((field) => !resolved.includes(field)) || floor?.some((field) => !served.includes(field))) {
        return fail(
          `After view '${declared.view}' was widened, record '${witness.id}' returned fields ${JSON.stringify(served)} outside the issued projection or omitted a field in its required floor.`,
          evidence
        );
      }
      return pass(evidence);
    },
  },

  // ----------------------------------------------------------------- 5.6-3 ---
  // No Section 9 item covers opaque view URIs, so this rides on AS-13, the
  // requirement that owns view resolution.
  {
    caseId: "AS-13/unrecognized-view-uri-treated-as-opaque",
    requirementId: "AS-13",
    appliesWhen: supportsViews,
    assertion:
      "An unrecognized view URI is treated as an opaque identifier: it is refused as undefined, never parsed or matched against a similar known view.",
    async run({ adapter, streams }) {
      if (!adapter.selectionCapabilitiesArePublic) {
        return notRun(
          reason.control(
            "selectionCapabilitiesArePublic",
            "The adapter has not established public view capabilities independent of owner eligibility."
          )
        );
      }
      const declared = await firstDeclaredView(adapter);
      if (!declared) {
        return notRun(reason.control("view", NO_VIEW_HOOK));
      }
      const seeded = streams.find((s) => s.name === declared.stream);
      if (!seeded) {
        return notRun(
          reason.fixture(
            "seeded-streams",
            `The declared view names stream '${declared.stream}', which this run did not seed.`
          )
        );
      }

      // A URI built to tempt a server into parsing it: it CONTAINS the name of
      // a view this AS really defines, under a pdpp.dev-shaped namespace. A
      // server treating the URI as opaque sees an unknown identifier and
      // refuses. One that parses or prefix-matches finds `declared.view` inside
      // it and resolves to the real view — granting access the owner never
      // approved under a name the AS does not recognize.
      const opaque = `https://pdpp.dev/views/${declared.view}/v2#${declared.view}`;
      const control = await adapter.submitSelection?.({
        streams: [{ name: declared.stream, view: declared.view }],
      });
      const outcome = await adapter.submitSelection?.({
        streams: [{ name: declared.stream, view: opaque }],
      });
      if (!outcome) {
        return notRun(reason.control("selection", NO_SELECTION_HOOK));
      }
      const evidence = capturedExchanges(outcome);
      if (outcome.status >= 200 && outcome.status < 300) {
        return fail(
          `A selection naming the unrecognized view URI '${opaque}' was accepted (${outcome.status}). Core Section 5: implementations MUST treat unrecognized view URIs as opaque identifiers. This URI merely CONTAINS the name of the real view '${declared.view}'; resolving it means the server parsed an identifier it was required to treat as opaque, and issued a grant for a view nobody defined.`,
          evidence
        );
      }
      if (
        outcome.status < 400 ||
        outcome.status >= 500 ||
        outcome.status === 401 ||
        outcome.status === 404 ||
        outcome.status === 429
      ) {
        return inconclusive(
          `The opaque-view control returned HTTP ${outcome.status}, which is not a decoded selection refusal.`,
          evidence
        );
      }
      if (outcome.errorCode !== SELECTION_ERROR) {
        return fail(
          `The unrecognized view URI was refused (${outcome.status}) but classified as "${outcome.errorCode ?? "no error code"}" rather than ${SELECTION_ERROR}. Core Section 6 maps a Source validation failure to that RFC 9396 code.`,
          evidence
        );
      }
      if (!(control && reachedReview(control))) {
        return notRun(
          reason.fixture(
            "declared-view-authorization-control",
            "A decoded authorization acceptance for the declared view."
          ),
          evidence
        );
      }
      return pass([...capturedExchanges(control), ...evidence]);
    },
  },

  // ----------------------------------------------------------------- 6.11-3 ---
  {
    caseId: "AS-2/view-and-fields-mutually-exclusive",
    requirementId: "AS-2",
    appliesWhen: supportsViews,
    assertion:
      "A selection request naming both `view` and `fields` on one stream is refused with invalid_authorization_details.",
    async run({ adapter, streams }) {
      const declared = await firstDeclaredView(adapter);
      if (!declared) {
        return notRun(reason.control("view", NO_VIEW_HOOK));
      }
      const seeded = streams.find((s) => s.name === declared.stream);
      if (!seeded) {
        return notRun(
          reason.fixture(
            "seeded-streams",
            `The declared view names stream '${declared.stream}', which this run did not seed.`
          )
        );
      }

      // The positive control: the SAME request carrying only the view. Without
      // it a server refusing every view-bearing request satisfies the negative
      // and reports conformant while being unusable.
      const control = await adapter.submitSelection?.({
        streams: [{ name: declared.stream, view: declared.view }],
      });
      if (!control) {
        return notRun(reason.control("selection", NO_SELECTION_HOOK));
      }

      // Both halves are individually valid — a real view, real declared fields
      // — so only a server checking the COMBINATION refuses this.
      const outcome = await adapter.submitSelection?.({
        streams: [{ name: declared.stream, view: declared.view, fields: [...seeded.fields] }],
      });
      if (!outcome) {
        return notRun(reason.control("selection", NO_SELECTION_HOOK));
      }
      const evidence = [...capturedExchanges(control), ...capturedExchanges(outcome)];
      // An accepted forbidden combination is a violation whether or not the control could be decoded.
      if (outcome.status >= 200 && outcome.status < 300) {
        return fail(
          `A selection naming both view '${declared.view}' and an explicit \`fields\` list on stream '${declared.stream}' was accepted (${outcome.status}). Core Section 6: \`view\` is mutually exclusive with \`fields\`; both MUST NOT be present simultaneously. A server that accepts both has to silently pick one, and the owner's review screen then shows a field set the client did not unambiguously request.`,
          evidence
        );
      }
      if (outcome.status >= 300 && outcome.status < 400 && outcome.errorCode === undefined) {
        return inconclusive("The view+fields request redirected without a decoded refusal decision.", evidence);
      }
      if (outcome.status < 200 || outcome.status >= 500) {
        return inconclusive(
          `The view+fields request returned HTTP ${outcome.status}, which is not a decision.`,
          evidence
        );
      }
      if (!(control && reachedReview(control))) {
        return inconclusive(
          `The positive control was not a decoded pushed-request success (${control.status}): this target gave no evidence that a view-only selection reaches review, so a refusal of view+fields cannot be attributed to the mutual-exclusion rule.`
        );
      }
      if (outcome.status >= 500 || outcome.errorCode !== SELECTION_ERROR) {
        return fail(
          `The request returned ${outcome.status} with "${outcome.errorCode ?? "no error code"}". Core Section 6 requires ${SELECTION_ERROR} when view and fields are both present.`,
          evidence
        );
      }
      return pass(evidence);
    },
  },
];

/** A record the response carried, identified by its `id`, with the field names it served. */
interface WitnessRecord {
  readonly id: string;
  readonly payload: Record<string, unknown>;
}

function witnessRecords(body: unknown): WitnessRecord[] {
  const data = typeof body === "object" && body !== null ? (body as { data?: unknown }).data : undefined;
  if (!Array.isArray(data)) {
    return [];
  }
  return data.flatMap((row): WitnessRecord[] => {
    const { id, data: payload } = (typeof row === "object" && row !== null ? row : {}) as {
      id?: unknown;
      data?: unknown;
    };
    return typeof id === "string" && typeof payload === "object" && payload !== null && !Array.isArray(payload)
      ? [{ id, payload: payload as Record<string, unknown> }]
      : [];
  });
}

const firstWitness = (body: unknown): WitnessRecord | undefined => witnessRecords(body)[0];
const witnessById = (body: unknown, id: string): WitnessRecord | undefined =>
  witnessRecords(body).find((record) => record.id === id);

/**
 * Whether any returned record carries `field`.
 *
 * A widened grant shows up as the field APPEARING in the payload, so absence
 * across every record is the passing observation. Tolerant of shape because the
 * body is whatever the target returned.
 */
function recordsExposing(body: unknown, field: string): boolean {
  if (typeof body !== "object" || body === null) {
    return false;
  }
  const { data } = body as { data?: unknown };
  if (!Array.isArray(data)) {
    return false;
  }
  return data.some((record) => {
    if (typeof record !== "object" || record === null) {
      return false;
    }
    const payload = (record as { data?: unknown }).data;
    const target = typeof payload === "object" && payload !== null ? payload : record;
    return Object.hasOwn(target as object, field);
  });
}
