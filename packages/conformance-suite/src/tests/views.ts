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
import type { CaseVerdict, ConformanceCase } from "../harness/runner.ts";
import { SELECTION_FIXTURE } from "../harness/selection-fixture.ts";
import { fail, inconclusive, notRun, pass } from "../harness/runner.ts";
import type { Evidence } from "../report/result.ts";
import { INPUT, reason } from "../report/verdict.ts";
import { isProductAnswerNonDecision } from "../harness/product-answer.ts";
import { detail, selectionOf, terminalSelectionRefusal } from "./selection-request-shape.ts";
import { reachedReview } from "./selection-validation.ts";

const NO_VIEW_HOOK =
  "The owner stream metadata publishes no view and the adapter has no declaredViews hook naming one, so no view case can be constructed. Closing this needs a target that publishes at least one view.";

const NO_SELECTION_HOOK =
  "The adapter has no submitSelection hook, so a view-bearing selection request cannot be submitted without approving it.";

/** Core Section 6 maps selection/Source validation failures to this RFC 9396 code. */
const SELECTION_ERROR = "invalid_authorization_details";

/** A view the product publishes in owner stream metadata, with the schema its own answer declares. */
interface PublishedView {
  readonly fields: readonly string[];
  readonly schemaFields: readonly string[];
  readonly schemaRequired: readonly string[] | undefined;
  readonly stream: string;
  readonly view: string;
}

type Stop = ReturnType<typeof notRun> | ReturnType<typeof inconclusive>;

const stringList = (value: unknown): string[] | undefined =>
  Array.isArray(value) && value.every((item) => typeof item === "string") ? (value as string[]) : undefined;

/**
 * Read the views the product publishes, from its own owner stream metadata (Core Section 8), for each seeded stream.
 *
 * The adapter's view hooks are never the oracle here: Core Section 5 makes the AS authoritative for views, and the
 * product's published `views` and `schema` members are what it answered. A stream whose metadata cannot be read, or
 * that publishes no view, yields no view; with no owner token or no published view the case cannot run.
 */
async function readPublishedViews(
  adapter: TargetAdapter,
  streams: readonly { readonly name: string }[],
  path: (suffix: string) => string
): Promise<{ readonly evidence: Evidence[]; readonly views: PublishedView[] } | { readonly stop: Stop }> {
  const owner = await adapter.ownerToken?.();
  if (!owner) {
    return {
      stop: notRun(
        reason.control(
          "ownerToken",
          "An owner token to read the views the product publishes in its owner stream metadata. Without one the view definitions are known only from the adapter."
        )
      ),
    };
  }
  const query = adapter.ownerReadParams ? { ...adapter.ownerReadParams } : {};
  const evidence: Evidence[] = [];
  const views: PublishedView[] = [];
  let refused: { readonly stream: string; readonly status: number } | undefined;
  for (const stream of streams) {
    const response = await requestCore(adapter.baseUrl, path(`/streams/${encodeURIComponent(stream.name)}`), {
      token: owner,
      query,
    });
    evidence.push(response.evidence);
    const body = response.json as { schema?: unknown; views?: unknown } | null;
    if (response.status !== 200 || typeof body !== "object" || body === null) {
      refused ??= { stream: stream.name, status: response.status };
      continue;
    }
    const properties = (body.schema as { properties?: unknown } | undefined)?.properties;
    const schemaFields =
      typeof properties === "object" && properties !== null && !Array.isArray(properties)
        ? Object.keys(properties)
        : [];
    const schemaRequired = stringList((body.schema as { required?: unknown } | undefined)?.required);
    for (const entry of Array.isArray(body.views) ? body.views : []) {
      const { id, fields } = (typeof entry === "object" && entry !== null ? entry : {}) as {
        id?: unknown;
        fields?: unknown;
      };
      const list = stringList(fields);
      if (typeof id === "string" && id !== "" && list) {
        views.push({ stream: stream.name, view: id, fields: list, schemaFields, schemaRequired });
      }
    }
  }
  if (views.length === 0) {
    const text = refused
      ? `The owner read of stream metadata for '${refused.stream}' was answered ${refused.status}, so no published view could be read.`
      : "The owner stream metadata publishes no view to test against.";
    return {
      stop:
        refused && isProductAnswerNonDecision(refused.status)
          ? inconclusive(text, evidence)
          : notRun(reason.input(INPUT.capability("views"), text), evidence),
    };
  }
  return { evidence, views };
}

/** The published view to try first: one the adapter's hook names when the product publishes it, else the first published. */
async function preferredView(adapter: TargetAdapter, views: readonly PublishedView[]): Promise<PublishedView> {
  const hooked = (await adapter.declaredViews?.()) ?? [];
  return (
    views.find((view) => hooked.some((h) => h.stream === view.stream && h.view === view.view)) ??
    (views[0] as PublishedView)
  );
}

/**
 * A view this target defines, together with the stream it projects, as the adapter records it. Used only by the
 * cases whose verdict is the product's answer to a selection naming that view (AS-2, the opaque-URI case); the cases
 * that judge a view's definition read it from the product's owner metadata instead.
 */
async function firstDeclaredView(
  adapter: TargetAdapter
): Promise<{ readonly stream: string; readonly view: string; readonly fields: readonly string[] } | null> {
  const views = (await adapter.declaredViews?.()) ?? [];
  return views[0] ?? null;
}

/** A view URI no AS defines. Core treats a view URI as an opaque identifier, so it is an undefined name. */
const UNDEFINED_VIEW = "https://pdpp.dev/views/pdpp_conformance_undefined_view/v2#pdpp_conformance_undefined_view";

/**
 * AS-13 for a target that decides selections only in the owner's review: the request naming the undefined view is staged
 * on the disposable selection fixture, and both answers are kept (the entry's, then the review's decision). Refused at
 * either step, with no token or grant, passes; a grant for the undefined view fails.
 */
async function undefinedViewInReview(adapter: TargetAdapter): Promise<CaseVerdict> {
  const fixture = await adapter.selectionFixture?.();
  if (!fixture) {
    return notRun(
      reason.control(
        "selectionFixture",
        "The target decides a selection only in the owner's review, so the undefined view can be judged only through a selectionFixture that drives the review."
      )
    );
  }
  const staged = await fixture.submit([detail([{ name: SELECTION_FIXTURE.stream, view: UNDEFINED_VIEW }])]);
  if (!staged) {
    return inconclusive("No target observation for the request naming the undefined view.");
  }
  const entry = capturedExchanges(staged.outcome);
  if (isProductAnswerNonDecision(staged.outcome.status)) {
    return inconclusive(`The request returned HTTP ${staged.outcome.status}, which is not a decision.`, entry);
  }
  const issued = (outcome: { body?: unknown }) => {
    const body = typeof outcome.body === "object" && outcome.body !== null ? (outcome.body as Record<string, unknown>) : {};
    return body.authorization_details !== undefined || body.access_token !== undefined;
  };
  if (staged.outcome.status >= 400) {
    return staged.outcome.errorCode === SELECTION_ERROR
      ? pass(entry)
      : fail(
          `The undefined view URI was refused (${staged.outcome.status}) but classified as "${staged.outcome.errorCode ?? "no error code"}" rather than ${SELECTION_ERROR}.`,
          entry
        );
  }
  const opened = await staged.choose?.();
  if (!opened) {
    return notRun(reason.control("selectionFixture.choose", "The fixture's consent surface did not open the staged review."), entry);
  }
  const decision = "refusal" in opened ? opened.refusal : await opened.review.approve();
  if (!decision) {
    return inconclusive("The review returned no observed client result.", entry);
  }
  const shown = [...entry, ...capturedExchanges(decision.outcome)];
  if (issued(decision.outcome)) {
    return fail(
      `A selection naming the undefined view URI '${UNDEFINED_VIEW}' was approved and issued authority. Core Section 5: an unrecognized view URI is an opaque identifier and is refused as undefined.`,
      shown
    );
  }
  const { outcome } = decision;
  const refusedHere = outcome.status >= 400 && !isProductAnswerNonDecision(outcome.status);
  if (outcome.ownerPageRefusal !== undefined || outcome.refusedOnPage || (refusedHere && outcome.errorCode !== "access_denied") || terminalSelectionRefusal(outcome, SELECTION_ERROR)) {
    return pass(shown);
  }
  // The owner approved and the client still received access_denied and no code: the AS refused. Core 1228 has the AS give the
  // client that answer when the reason depends on the owner. The answer does not name the view, so the same request with its
  // fields listed must be issued for the refusal to be the view's.
  if (refusedHere || terminalSelectionRefusal(outcome, "access_denied")) {
    const listed = [detail([{ name: SELECTION_FIXTURE.stream, fields: [SELECTION_FIXTURE.floor, SELECTION_FIXTURE.minimum] }])];
    const control = await fixture.submit(listed);
    const review = await control?.choose?.(selectionOf(listed));
    const approved = review && "review" in review ? await review.review.approve() : null;
    const all = [...shown, ...(control ? capturedExchanges(control.outcome) : []), ...(approved ? capturedExchanges(approved.outcome) : [])];
    return approved && (issued(approved.outcome) || (approved.issuance?.length ?? 0) > 0)
      ? pass(all)
      : inconclusive(
          "The approved request naming the undefined view was answered access_denied, and the same request with its fields listed was not seen to be issued, so the refusal is not shown to be of the view.",
          all
        );
  }
  return inconclusive(`The review ended with HTTP ${outcome.status}, which neither refuses nor issues the request.`, shown);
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
    async run({ adapter, streams, path }) {
      const read = await readPublishedViews(adapter, streams, path);
      if ("stop" in read) {
        return read.stop;
      }

      // The positive half: what the product publishes for the view must be a subset of the schema its own
      // metadata answer declares for the stream. This is the clause read directly, from the product's answer.
      const evidence: Evidence[] = [...read.evidence];
      const outsideSchema = read.views.flatMap((view) =>
        view.fields.filter((field) => !view.schemaFields.includes(field)).map((field) => `${view.stream}/${view.view}.${field}`)
      );
      if (outsideSchema.length > 0) {
        return fail(
          `The AS publishes view field(s) ${outsideSchema.join(", ")} that the stream's own schema, in the same owner metadata answer, does not declare. Core Section 5: the AS MUST NOT define a view that includes fields absent from the retained schema — such a view offers the owner data no declaration describes.`,
          evidence
        );
      }

      const firstView = await preferredView(adapter, read.views);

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
      if (!adapter.widenView) {
        return notRun(
          reason.control(
            "widenView",
            "The adapter has no widenView hook, so the view cannot be evolved after issuance and the obligation has nothing to act on. An unevolved view is consistent with both a correct server and one that would widen."
          )
        );
      }
      const read = await readPublishedViews(adapter, streams, path);
      if ("stop" in read) {
        return read.stop;
      }
      // A view that is a strict subset of its stream's published schema, so the field to widen it with is a schema-valid
      // one that is NOT already in the view. Without one, a refusal later could be explained by the field being invalid
      // rather than by the grant being frozen, and the case would pass for the wrong reason.
      const strict = read.views.filter((view) => view.schemaFields.some((field) => !view.fields.includes(field)));
      const picked = strict.length > 0 ? await preferredView(adapter, strict) : undefined;
      if (!picked) {
        return notRun(
          reason.fixture(
            "strict-subset-view",
            "No published view is a strict subset of its stream's published schema, so there is no schema-valid field to widen a view with. Closing this needs a view that is a strict subset of its stream's schema."
          ),
          read.evidence
        );
      }
      const declared = { stream: picked.stream, view: picked.view, fields: picked.fields };
      const seeded = streams.find((s) => s.name === declared.stream);
      if (!seeded) {
        return notRun(
          reason.fixture(
            "seeded-streams",
            `The published view names stream '${declared.stream}', which this run did not seed.`
          ),
          read.evidence
        );
      }
      const widenWith = picked.schemaFields.find((f) => !declared.fields.includes(f));
      if (widenWith === undefined) {
        return notRun(reason.fixture("strict-subset-view", "No schema field is outside the published view."), read.evidence);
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
      const floor = picked.schemaRequired;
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
      // That the view evolved is the product's own answer, not the hook's return value: the owner stream metadata read
      // again must now publish the view with the added field. Anything else leaves the case with nothing to act on.
      const reread = await readPublishedViews(adapter, [{ name: declared.stream }], path);
      const evolved =
        "views" in reread
          ? reread.views.find((view) => view.stream === declared.stream && view.view === declared.view)
          : undefined;
      if (!evolved?.fields.includes(widenWith)) {
        return notRun(
          reason.control(
            "widenView",
            `The owner stream metadata, read again after the widenView hook ran, does not publish '${widenWith}' in view '${declared.view}', so the product does not show the view evolved and the case would assert nothing.`
          ),
          "views" in reread ? reread.evidence : read.evidence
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
        // The target validates a selection only in the owner's review. The view URI is still an undefined name, so the
        // request is staged and the owner's review is asked to decide it: it must not issue authority for the view.
        return await undefinedViewInReview(adapter);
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
      if (outcome.status < 200 || outcome.status >= 500 || isProductAnswerNonDecision(outcome.status)) {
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
