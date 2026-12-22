// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

/** biome-ignore-all lint/suspicious/useAwait: The deterministic fixture implements async adapter contracts. */

import assert from "node:assert/strict";
import { it } from "node:test";
import { isDeepStrictEqual } from "node:util";
import type {
  AuthorizationPrivacyArchive,
  AuthorizationReviewEvent,
  SeededStream,
  SelectionOutcome,
  SelectionRequest,
  TargetAdapter,
} from "../src/harness/adapter.ts";
import { recordProductExchange } from "../src/harness/case-exchanges.ts";
import { makeContext, runCase } from "../src/harness/runner.ts";
import type {
  OwnerSelection,
  OwnerSelectionResult,
  SelectionDecision,
  SelectionFixture,
  SelectionReviewTerms,
} from "../src/harness/selection-fixture.ts";
import {
  DECLARATION_SELECTION_FIXTURE as DECLARATION,
  SELECTION_FIXTURE as FIXTURE,
  identityNamesFor,
} from "../src/harness/selection-fixture.ts";
import { isUndecidedOutcome } from "../src/report/verdict.ts";
import { compareConsentTimes } from "../src/source/consent-time.ts";
import { SelfTestAdapter } from "../src/targets/self-test-adapter.ts";
import { AUTHORIZATION_REVIEW_PRIVACY_CASES } from "../src/tests/authorization-review-privacy.ts";
import {
  DATE_RANGE,
  INSTANT_RANGE,
  MINIMUM_RANGE,
  PURPOSE_CODE,
  PURPOSE_DESCRIPTION,
  RETENTION,
  SELECTION_REQUEST_SHAPE_CASES,
} from "../src/tests/selection-request-shape.ts";
import {
  INSTANT_MINIMUM_CEILING,
  LEAP_SECOND_RANGE,
  PERCENT_LITERAL_RESOURCE,
  SELECTION_RESOLUTION_CASES,
  select,
} from "../src/tests/selection-resolution.ts";
import { SELECTION_VALIDATION_CASES } from "../src/tests/selection-validation.ts";
import { legacyDetail, legacyOutcomeName, legacyWhy } from "./legacy-outcome-kit.ts";

const CLIENT = "synthetic-client";
const INSTANCE = "synthetic-client-instance";
const DATA_ACCESS = "https://pdpp.dev/data-access";
// The requests the synthetic fixture records: the pushed authorization request that opens a review, the
// owner's decision on it, and the token exchange that delivers an approval.
const AS_ORIGIN = "https://fixture.invalid";
const PAR = { method: "POST", url: `${AS_ORIGIN}/par`, headerNames: ["content-type"] };
const DECISION = { method: "POST", url: `${AS_ORIGIN}/authorize`, headerNames: ["content-type"] };
const TOKEN = { method: "POST", url: `${AS_ORIGIN}/token`, headerNames: ["content-type"] };
const INVALID = { status: 400, errorCode: "invalid_authorization_details", request: PAR };
const CALLBACK = "https://client.invalid/callback";
const REFUSED = {
  outcome: {
    status: 302,
    errorCode: "access_denied",
    body: { error: "access_denied" },
    request: DECISION,
    redirect: { registeredUri: CALLBACK, location: `${CALLBACK}?error=access_denied&state=synthetic-selection-state` },
  },
};
/** The refusal as the OAuth redirect binding carries it: the Location holds the answer, the status is the redirect's. */
const redirectRefusal = (query: string) => ({
  outcome: {
    status: 302,
    request: DECISION,
    redirect: { location: `${CALLBACK}?${query}`, registeredUri: CALLBACK },
  },
});
const REDIRECT_DEFECTS: Record<string, ReturnType<typeof redirectRefusal>> = {
  "redirect-denied": redirectRefusal("error=access_denied&error_description=declined&state=synthetic-selection-state"),
  "redirect-no-error": redirectRefusal("state=synthetic-selection-state"),
  "redirect-other-error": redirectRefusal("error=invalid_request&state=synthetic-selection-state"),
  "redirect-with-code": redirectRefusal("code=synthetic-code&state=synthetic-selection-state"),
};
const STAGED = { status: 201, body: { session_id: "synthetic-review" }, request: PAR };
const row = {
  name: FIXTURE.stream,
  fields: [FIXTURE.floor, FIXTURE.minimum],
  required_fields: [FIXTURE.floor],
  instance_ids: [INSTANCE],
  time_constraint: { field: FIXTURE.timeField, type: "date", ...MINIMUM_RANGE },
};
const optional = {
  name: FIXTURE.optional,
  fields: [FIXTURE.floor],
  required_fields: [FIXTURE.floor],
  instance_ids: ["optional-instance"],
};

const SOURCE_KIND = "provider_native";

type Json = Record<string, unknown>;
type Submit = SelectionFixture["submit"];
function oauthSuccess(resolvedGrant: Json): SelectionOutcome {
  return {
    status: 200,
    body: { authorization_details: [{ type: DATA_ACCESS, grant: resolvedGrant }] },
    request: TOKEN,
  };
}

function grant(streams: readonly Json[]): Json {
  return {
    grant_id: "synthetic-grant",
    client: { client_id: CLIENT },
    source: { id: FIXTURE.source, kind: SOURCE_KIND },
    source_declaration: { version: FIXTURE.revision },
    streams,
    purpose_code: PURPOSE_CODE,
    purpose_description: PURPOSE_DESCRIPTION,
    retention: RETENTION,
    access_mode: "continuous",
  };
}

function requestAccepted(details: readonly unknown[]): boolean {
  if (details.length !== 1) {
    return false;
  }
  const request = details[0] as Json;
  const streams = request.streams as Json[];
  if (request.type !== DATA_ACCESS || "fixture_unknown" in request || streams.length === 0) {
    return false;
  }
  return streams.every((stream) => {
    const fields = stream.fields as string[] | undefined;
    const time = stream.time_range as { readonly since?: string; readonly until?: string } | undefined;
    const minimum = stream.minimum as { fields?: string[]; time_range?: typeof MINIMUM_RANGE } | undefined;
    if (!fields?.length || (fields.includes("*") && fields.length !== 1)) {
      return false;
    }
    if (stream.resources && (stream.instance_ids as string[] | undefined)?.length === 2) {
      return false;
    }
    if (stream.name === DECLARATION.compound.stream) {
      return [JSON.stringify(DECLARATION.compound.components), PERCENT_LITERAL_RESOURCE].some((accepted) =>
        isDeepStrictEqual(stream.resources, [accepted])
      );
    }
    if (time) {
      if (stream.name === DECLARATION.period.stream) {
        return time.since === "2026-04-01" && (time.until === "2026-05-01" || time.until === undefined);
      }
      const acceptedTimes =
        stream.name === FIXTURE.dateTime ? [INSTANT_RANGE, LEAP_SECOND_RANGE, INSTANT_MINIMUM_CEILING] : [DATE_RANGE];
      if (!acceptedTimes.some(({ since, until }) => time.since === since && time.until === until)) {
        return false;
      }
    }
    if (minimum) {
      const keys = Object.keys(minimum);
      if (!keys.length || keys.some((key) => key !== "fields" && key !== "time_range")) {
        return false;
      }
      const minimumField = stream.name === FIXTURE.dateTime ? FIXTURE.instantField : FIXTURE.minimum;
      if (
        minimum.fields !== undefined &&
        (!Array.isArray(minimum.fields) || minimum.fields.length !== 1 || minimum.fields[0] !== minimumField)
      ) {
        return false;
      }
      if (
        minimum.time_range &&
        (stream.name === FIXTURE.optional ||
          !minimum.time_range.since ||
          !minimum.time_range.until ||
          (stream.name === FIXTURE.stream &&
            (minimum.time_range.since !== MINIMUM_RANGE.since || minimum.time_range.until !== MINIMUM_RANGE.until)))
      ) {
        return false;
      }
    }
    return true;
  });
}

function fixture(defect?: string, issuedRevision: string = FIXTURE.revision, step?: (name: string) => void): SelectionFixture {
  let names: { registration?: string; statement?: string; binding?: string } = {};
  const authority = { id: "urn:fixture:terms:catalogue", version: "revision-2", expiresAt: "2028-01-01T00:00:00Z" };
  const label = { member: "streams.fixture_items.display.label", text: "Catalogue" };
  const budgetDateMeaning = "The budget date you entered for the purchase.";
  const explanations: Record<string, string | null> = {
    "omit-date-meaning": null,
    "localized-date": "La date budgétaire que vous avez saisie pour cet achat.",
    "source-recorded-date": "The date the source records.",
    "localized-source-date": "La date enregistrée par la source.",
    "unsupported-date-attribution": `The date the source records.\n${budgetDateMeaning}`,
    "unrecognized-extra-date-wording": `${budgetDateMeaning}\nThis selection also uses the account's date rules.`,
  };
  const dateExplanation =
    defect && Object.hasOwn(explanations, defect) ? (explanations[defect] ?? null) : budgetDateMeaning;
  const orderingDeclarations = [DECLARATION.dates, DECLARATION.instants];
  const statement = { ...DECLARATION.period, format: "date", contentMayExceed: true };
  let trusted = false;
  let newDeclaration = false;
  let newDeclarationGrantCount = 0;
  const submit: Submit = async (details, options) => {
    const submittedAfterChange = newDeclaration;
    const stagedAfterDeclarationChange = submittedAfterChange && defect !== "late-control-declaration";
    const canStage = requestAccepted(details);
    if (!canStage && defect !== "accept-invalid" && defect !== "accept-noncanonical-compound-resource") {
      return { outcome: INVALID };
    }
    const optionalLabel = defect === "alternative-optional-label" ? "Share if you want" : "Optional";
    return {
      outcome: STAGED,
      ...(defect !== "unobserved-preview" && {
        streamChoices: {
          language: "en",
          labels: [
            { stream: FIXTURE.stream, text: "Required" },
            {
              stream: FIXTURE.optional,
              text: defect === "compulsory-optional-label" ? "Required" : optionalLabel,
            },
          ],
        },
      }),
      async choose(given) {
        const request = details[0] as { access_mode: string; streams: readonly Json[]; purpose_description: string };
        // No choice: the owner approves the review as presented, every requested stream with its requested fields.
        const choice: OwnerSelection =
          given ??
          ({
            streams: request.streams.map((stream) => ({ name: stream.name as string, fields: stream.fields as string[] })),
          } satisfies OwnerSelection);
        const requestedOptional = request.streams.find((stream) => stream.name === FIXTURE.optional);
        // A stream row naming a handle other than the owner's instance has no eligible instance (Core 1226).
        const optionalEligible = !(
          Array.isArray(requestedOptional?.instance_ids) && requestedOptional.instance_ids.some((id) => id !== INSTANCE)
        );
        if (choice.proposedCondition) {
          return {
            refusal: {
              ...REFUSED,
              refusalCoreConditions: defect === "claim-owner-condition" ? [choice.proposedCondition] : [],
            },
          };
        }
        if (choice.proposedRetention && defect !== "accept-owner-terms") {
          return { refusal: REFUSED };
        }
        const twoStreamApproval =
          choice.streams.some(({ name }) => name === FIXTURE.stream) &&
          choice.streams.some(({ name }) => name === DECLARATION.fieldFloor.stream);
        const selectedStreams = choice.streams.flatMap<Json>((stream) => {
          const ordered = orderingDeclarations.find(({ stream: name }) => stream.name === name);
          if (ordered) {
            return [
              {
                name: stream.name,
                fields: stream.fields,
                sort_field: defect === "sort-by-consent-date" ? ordered.consent : ordered.cursor,
              },
            ];
          }
          if (stream.name === DECLARATION.fieldFloor.stream) {
            let fieldsRequired: readonly string[] = DECLARATION.fieldFloor.required;
            if (defect === "reuse-first-floor") {
              fieldsRequired = [FIXTURE.floor];
            }
            if (defect === "floor-equals-primary-key") {
              fieldsRequired = DECLARATION.fieldFloor.primaryKey;
            }
            return [
              { name: stream.name, fields: stream.fields, required_fields: fieldsRequired, instance_ids: [INSTANCE] },
            ];
          }
          if (stream.name === DECLARATION.compound.stream) {
            return [
              {
                name: stream.name,
                instance_ids:
                  defect === "pairwise-compound-handle"
                    ? ["pwi_compound_handle"]
                    : defect === "compound-no-handle"
                      ? []
                      : defect === "compound-two-handles"
                        ? ["pwi_a", "pwi_b"]
                        : [INSTANCE],
                resources:
                  defect === "decode-resource-percent-escapes"
                    ? (request.streams[0]?.resources as string[] | undefined)?.map(decodeURIComponent)
                    : request.streams[0]?.resources,
                fields: stream.fields,
              },
            ];
          }
          if (stream.name === statement.stream) {
            return [
              {
                name: stream.name,
                fields: stream.fields,
                time_constraint: { field: statement.field, type: "date", ...stream.timeRange },
              },
            ];
          }
          if (stream.name === FIXTURE.optional) {
            return optionalEligible ? [optional] : [];
          }
          if (stream.name === FIXTURE.dateTime) {
            const requested = request.streams.find(({ name }) => name === stream.name);
            const bounds = requested?.time_range as typeof INSTANT_RANGE;
            const timeMinimum = (requested?.minimum as { time_range?: typeof INSTANT_RANGE } | undefined)?.time_range;
            let time = stream.timeRange ?? bounds;
            if (timeMinimum) {
              const since = defect === "minimum-rounds-since" ? "2026-01-01T00:00:00.124Z" : timeMinimum.since;
              const until = defect === "minimum-rounds-until" ? "2026-01-01T00:00:00.876Z" : timeMinimum.until;
              const sinceOrder = compareConsentTimes(time.since, since, "date-time");
              const untilOrder = compareConsentTimes(time.until, until, "date-time");
              if (sinceOrder === undefined || untilOrder === undefined || sinceOrder > 0 || untilOrder < 0) {
                return [];
              }
            }
            if (defect === "round-bound") {
              time = { ...bounds, since: "2026-01-01T00:00:00.123Z" };
            }
            if (defect === "normalize-bound-offset") {
              time = { ...bounds, since: "2026-01-01T00:00:00.123456789Z" };
            }
            if (defect === "collapse-leap-bound") {
              time = { ...bounds, since: "2017-01-01T00:00:00.125Z" };
            }
            if (defect === "uppercase-bounds") {
              time = { since: bounds.since.toUpperCase(), until: bounds.until.toUpperCase() };
            }
            return [
              {
                name: FIXTURE.dateTime,
                ...(stream.fields
                  ? {
                      fields: [FIXTURE.floor, ...stream.fields.filter((field) => field !== FIXTURE.floor)],
                      required_fields: [FIXTURE.floor],
                      instance_ids: [INSTANCE],
                    }
                  : {}),
                time_constraint: { field: FIXTURE.instantField, type: "date-time", ...time },
              },
            ];
          }
          // A request that sets no minimum has none to fall below: the owner's approval of exactly what it asked for
          // (what the suite's valid controls do) leaves the stream in the grant.
          const asked = request.streams.find(({ name }) => name === stream.name);
          if (asked && asked.minimum === undefined && stream.timeRange === undefined) {
            return [
              {
                name: stream.name,
                fields: stream.fields ?? asked.fields,
                required_fields: [FIXTURE.floor],
                instance_ids: [INSTANCE],
                ...(asked.resources ? { resources: asked.resources } : {}),
                ...(asked.time_range
                  ? { time_constraint: { field: FIXTURE.timeField, type: "date", ...asked.time_range } }
                  : {}),
              },
            ];
          }
          if (!stream.fields?.includes(FIXTURE.minimum)) {
            return defect === "weaken-optional" ? [{ ...row, fields: [FIXTURE.floor, FIXTURE.removable] }] : [];
          }
          // An owner who names no window keeps the requested one (the suite's own approval of a valid control names
          // none); a window that does not start where the minimum starts is refused, as before.
          const requestedWindow = request.streams.find(({ name }) => name === stream.name)?.time_range as
            | typeof MINIMUM_RANGE
            | undefined;
          if (stream.timeRange) {
            if (stream.timeRange.since !== MINIMUM_RANGE.since && defect !== "issue-unmet-time") {
              return [];
            }
            return [row];
          }
          const keepsMinimum =
            requestedWindow !== undefined &&
            requestedWindow.since <= MINIMUM_RANGE.since &&
            requestedWindow.until >= MINIMUM_RANGE.until;
          if (!keepsMinimum && defect !== "issue-unmet-time") {
            return [];
          }
          const base =
            given === undefined && stream.fields
              ? { ...row, fields: [FIXTURE.floor, ...stream.fields.filter((field) => field !== FIXTURE.floor)] }
              : row;
          return [
            requestedWindow ? { ...base, time_constraint: { ...base.time_constraint, ...requestedWindow } } : base,
          ];
        });
        const streams = stagedAfterDeclarationChange
          ? selectedStreams.map((stream) => stream.name === FIXTURE.stream
            ? {
              ...stream,
              fields: [...new Set([...(Array.isArray(stream.fields) ? stream.fields : []), FIXTURE.removable])],
              required_fields: [FIXTURE.floor, FIXTURE.removable],
            }
            : stream)
          : selectedStreams;
        const retains = (name: unknown) => streams.some((stream) => stream.name === name);
        const requiredMissing = request.streams.some(
          (stream) => stream.necessity === "required" && !retains(stream.name)
        );
        const refused = streams.length === 0 || requiredMissing;
        if (refused && defect !== "issue-denied-choice") {
          return { refusal: { ...((defect && REDIRECT_DEFECTS[defect]) || REFUSED), issuance: [] } };
        }
        const clientDisplay =
          options?.clientDisplay &&
          (defect === "empty-display"
            ? {}
            : {
                name: options.clientDisplay.name,
                policy_uri: options.clientDisplay.policy_uri,
              });
        const instant = choice.streams.some(({ name }) => name === FIXTURE.dateTime);
        const period = choice.streams.find(({ name }) => name === statement.stream);
        const dateWording = period
          ? statementExplanation(period.timeRange?.until !== undefined, defect)
          : dateExplanation;
        const terms: SelectionReviewTerms = {
          ...(clientDisplay && { clientDisplay }),
          streams,
          clientId: CLIENT,
          purposeCode: PURPOSE_CODE,
          purposeDescription: defect === "omit-custom-description" ? "" : request.purpose_description,
          ...(defect !== "unread-time-explanation" && {
            timeExplanation: instant ? instantExplanation(defect) : dateWording,
          }),
          timeExplanationLanguage: "en",
          positiveTrustIndicator: trusted || defect === "always-verified" ? "Registry member" : null,
          claimPresentation: {
            claim: (details[0] as { client_claims?: { commitments: string[] } }).client_claims?.commitments[0] ?? null,
            attributedTo: CLIENT,
            claimTreatment: defect === "flatten-claim" ? "Granted fields" : "Requester statement",
            fieldTreatment: "Granted fields",
            purposeTreatment: "Purpose",
            declarationTreatment: "Publisher description",
          },
          coreEnforcedConditions: [],
          requesterLabel:
            (defect === "inline-wins" ? options?.clientDisplay?.name : undefined) ??
            names.registration ??
            names.statement ??
            names.binding ??
            options?.clientDisplay?.name ??
            CLIENT,
          declarationLabel: { ...label, language: defect === "assume-language" ? "en" : null },
          retention: choice.proposedRetention ?? RETENTION,
        };
        return {
          review: {
            shown: {
              ...terms,
              ...(defect !== "unread-shown-expiry" && defect !== "no-policy-expiry" && {
                expiresAt: defect === "omit-shown-expiry" ? null : authority.expiresAt,
              }),
              ...(defect === "show-preview-scope-on-final-review" && { streams: [...streams, optional] }),
            },
            ...(defect !== "unread-approval-artifact" &&
              defect !== "unread-artifact-retain-link" &&
              defect !== "unread-artifact-wrong-revision" &&
              !(twoStreamApproval && defect === "missing-artifact-wrong-floor") && {
                artifact: {
                  ...terms,
                  ...(instant && {
                    timeExplanation: instantExplanation(
                      defect === "inclusive-artifact-until" ? "inclusive-instant-until" : undefined
                    ),
                  }),
                  ...(defect === "artifact-extra-display" && {
                    clientDisplay: { ...clientDisplay, tos_uri: options?.clientDisplay?.tos_uri },
                  }),
                  ...(defect !== "omit-artifact-expiry" &&
                    defect !== "no-policy-expiry" && { expiresAt: authority.expiresAt }),
                  ...(defect === "artifact-includes-declined-stream" && { streams: [...streams, optional] }),
                },
              }),
            revision: {
              ...terms,
              ...(defect !== "no-policy-expiry" && { expiresAt: authority.expiresAt }),
              ...(twoStreamApproval &&
                (defect === "replace-floor-with-minimum" || defect === "missing-artifact-wrong-floor") && {
                  streams: streams.map((stream) =>
                    stream.name === FIXTURE.stream ? { ...stream, required_fields: [FIXTURE.minimum] } : stream
                  ),
                }),
              ...((defect === "wrong-revision-binding" || defect === "unread-artifact-wrong-revision") && {
                streams: [],
              }),
            },
            async approve(): Promise<SelectionDecision> {
              step?.(submittedAfterChange ? "replacement approval" : newDeclaration ? "old approval" : "initial approval");
              let result: Json = {
                ...grant(refused ? [row] : streams),
                ...(stagedAfterDeclarationChange && { grant_id: `synthetic-grant-after-declaration-${++newDeclarationGrantCount}` }),
                ...(!stagedAfterDeclarationChange && newDeclaration && defect !== "reused-staged-approval-id" && {
                  grant_id: "synthetic-grant-staged-challenge",
                }),
                source_declaration: { version: stagedAfterDeclarationChange ? FIXTURE.nextRevision : issuedRevision },
                access_mode: request.access_mode,
              };
              if (twoStreamApproval && defect === "omit-second-floor-stream") {
                result = { ...result, streams: streams.filter(({ name }) => name !== DECLARATION.fieldFloor.stream) };
              }
              if (twoStreamApproval && defect === "duplicate-second-floor-stream") {
                result = {
                  ...result,
                  streams: [...streams, ...streams.filter(({ name }) => name === DECLARATION.fieldFloor.stream)],
                };
              }
              if (clientDisplay) {
                result = {
                  ...result,
                  client: {
                    client_id: CLIENT,
                    client_display:
                      defect === "retain-unshown-link" || defect === "unread-artifact-retain-link"
                        ? options?.clientDisplay
                        : clientDisplay,
                  },
                };
              }
              if (defect === "foreign-client-issued" || (stagedAfterDeclarationChange && defect === "wrong-replacement-client")) {
                result = { ...result, client: { client_id: "foreign-fixture-client" } };
              }
              if (stagedAfterDeclarationChange && defect === "reused-replacement-id") {
                result = { ...result, grant_id: "synthetic-grant" };
              }
              if (newDeclaration && defect === "read-new-declaration") {
                result = { ...result, source_declaration: { version: FIXTURE.nextRevision } };
              }
              if (defect === "assume-connector-kind") {
                result = { ...result, source: { id: FIXTURE.source, kind: "connector" } };
              }
              if (defect === "deny-empty") {
                return REFUSED;
              }
              if (defect === "ignore-ineligible" && requestedOptional && !optionalEligible) {
                result = grant([row, optional]);
              }
              result = { ...result, ...(defect === "omit-issued-expiry" || defect === "no-policy-expiry" ? {} : { expires_at: authority.expiresAt }) };
              return {
                outcome:
                  defect === "unread-issued-grant" ? { status: 200, body: {}, request: TOKEN } : oauthSuccess(result),
                // The enforcing resource server's own record of which owner instance this grant's client handle
                // names on each stream it issued, so the check does not equate two namespaces by string.
                instanceBindings: (Array.isArray(result.streams) ? (result.streams as Json[]) : []).map(({ name, instance_ids: handles }) => ({
                  authority: "rs-enforcement" as const,
                  clientHandle: Array.isArray(handles) && handles.length === 1 ? String(handles[0]) : INSTANCE,
                  clientId: CLIENT,
                  grantId: String(result.grant_id),
                  ownerInstanceId: INSTANCE,
                  sourceId: FIXTURE.source,
                  stream: String(name),
                })),
                ...(defect !== "unread-retained-evidence" && {
                  retained: {
                    ...terms,
                    ...(defect !== "no-policy-expiry" && {
                      expiresAt: defect === "change-retained-expiry" ? "2028-02-01T00:00:00Z" : authority.expiresAt,
                    }),
                    ...(defect === "retain-preview-scope" && { streams: [...streams, optional] }),
                    ...(defect === "change-retained-instant-until" && {
                      streams: [
                        {
                          ...streams[0],
                          time_constraint: {
                            field: FIXTURE.instantField,
                            type: "date-time",
                            since: INSTANT_RANGE.since,
                            until: "2026-01-01T00:00:00.123456791Z",
                          },
                        },
                      ],
                    }),
                    recipientTerms: {
                      id: authority.id,
                      version: defect === "old-terms" ? "revision-1" : authority.version,
                    },
                  },
                }),
                issuance: [
                  ...(defect === "uninspectable-then-wider-grant" || defect === "uninspectable-journal-clean"
                    ? [{ phase: "choices-unresolved" as const, grant: {} }]
                    : []),
                  ...(defect === "temporary-wider-grant" ||
                  defect === "uninspectable-then-wider-grant" ||
                  defect === "wider-grant-unmatched-approval"
                    ? [
                        {
                          phase: "choices-unresolved" as const,
                          grant: grant([{ ...row, fields: [...row.fields, FIXTURE.removable] }]),
                        },
                      ]
                    : []),
                  {
                    phase: "approved",
                    grant:
                      defect === "wider-grant-unmatched-approval" ? { ...result, grant_id: "other-grant" } : result,
                  },
                ],
                refresh: async () => {
                  step?.("old refresh");
                  return oauthSuccess(
                    newDeclaration && defect === "change-refreshed-floor"
                      ? { ...result, streams: [{ ...row, required_fields: [FIXTURE.floor, FIXTURE.removable] }] }
                      : result
                  );
                },
              };
            },
          },
        };
      },
    };
  };
  return {
    clientId: CLIENT,
    // This fixture's declaration is accepted for every owner, so a request that contradicts it is refused in public.
    declarationAcceptance: { scope: "public", source: "synthetic fixture declaration" },
    identityClient: async (state) => {
      // A stand-in has one requester; it takes on the identity of the state asked for.
      names = identityNamesFor(state, { registration: "Registered client", statement: "Statement client", binding: "Binding client" });
      trusted = state.trusted;
      return { id: CLIENT, names, redirectUri: "https://client.conformance.invalid/callback" };
    },
    budgetDateMeaning,
    instantTimeMeaning: "The instant the source recorded the event.",
    temporalSortDeclarations: orderingDeclarations,
    statementDeclaration: statement,
    compoundResource: DECLARATION.compound,
    ...(defect !== "unarranged-two-stream" && {
      readTwoStreamFloorDeclaration: async () => ({
        source: FIXTURE.source,
        revision: FIXTURE.revision,
        streams: [
          { name: FIXTURE.stream, primaryKey: [FIXTURE.floor], required: [FIXTURE.floor] },
          {
            name: DECLARATION.fieldFloor.stream,
            primaryKey: DECLARATION.fieldFloor.primaryKey,
            required: DECLARATION.fieldFloor.required,
          },
        ],
      }),
    }),
    declaredSourceKind: async () => SOURCE_KIND,
    representativeReview: async () =>
      defect === "show-before-authority"
        ? ["subject-review", "authority-verified", "private-resolution", "approval"]
        : ["authority-verified", "private-resolution", "subject-review", "approval"],
    supportsFixtureStatement: true,
    publicEntry: async (eligible) => {
      const answer = (requestUri: string, status = 201) => ({
        status,
        headers: { "content-type": "application/json" },
        body: { request_uri: requestUri, expires_in: 90 },
        transactionStates: [],
      });
      // The synthetic answers stand where the product's exchanges are recorded in a real run.
      for (const status of eligible ? [201, 201] : [defect === "read-private-capabilities" ? 403 : 201]) {
        recordProductExchange({
          method: "POST",
          url: "https://fixture.invalid/api/pdpp/par",
          status,
          headers: { "content-type": "application/json" },
          body: "{}",
        });
      }
      return {
        eligibleInstances: eligible ? [INSTANCE] : [],
        // The request URI varies per request; a defective server also changes its answer with the owner's eligibility.
        preAuthentication: [
          eligible ? answer("urn:request:1") : answer("urn:request:2", defect === "read-private-capabilities" ? 403 : 201),
        ],
        ...(eligible ? { control: [answer("urn:request:3")] } : {}),
      };
    },
    minimumRefusal: {
      unapproved: {
        source: "source-canary",
        instance: "connection-canary",
        record: "record-canary",
        field: "field-canary",
      },
      capture: async () => ({
        outcome: REFUSED.outcome,
        descriptions: [defect === "refusal-names-private-record" ? "record-canary ineligible" : "Owner declined."],
      }),
    },
    recipientAuthority: async () => authority,
    untaggedLabel: label,
    instanceId: INSTANCE,
    submit,
    countRecords: async () => 0,
    publishNextDeclaration: async () => {
      step?.("publish");
      newDeclaration = true;
      return { version: FIXTURE.nextRevision, required: [FIXTURE.floor, FIXTURE.removable] };
    },
  };
}

function instantExplanation(defect?: string): string {
  if (defect === "alternative-instant-wording") {
    return "The data starts with the specified event instant.";
  }
  const until =
    defect === "change-shown-instant-until" ? "2026-01-01T00:00:00.123456791Z" : "2026-01-01T00:00:00.123456790Z";
  const untilRelation = defect === "inclusive-instant-until" ? "through" : "before";
  return [
    "The instant the source recorded the event.",
    "Includes events at or after 2026-01-01T01:00:00.123456789+01:00.",
    ...(defect === "omit-instant-until" ? [] : [`Includes events ${untilRelation} ${until}.`]),
    ...(defect === "false-relative-instant-label" ? ["The client sees data from the last 30 days."] : []),
  ].join("\n");
}

function statementExplanation(bounded: boolean, defect?: string): string {
  if (defect === "generic-english-wording") {
    return "Statements dated from 1 April 2026 (the date the source records).";
  }
  if (defect === "reviewer-either-side-wording") {
    return [
      "The statement's posted day.",
      "A matched statement can include entries dated on either side of the selected interval.",
    ].join("\n");
  }
  if (defect === "reviewer-date-may-change-wording") {
    return [
      "The statement's posted day.",
      "Includes statements posted since the start date, including new arrivals.",
      "If a record's date changes, the client may lose access to it.",
    ].join("\n");
  }
  if (defect === "paraphrased-english-wording") {
    return [
      "Each statement is matched by the day it was posted.",
      "Statements you approve may also hold figures from other periods, beyond the dates chosen.",
      "Statements that later change their posted day will drop out of what the client sees.",
    ].join("\n");
  }
  const lines = [
    ...(defect === "omit-matched-day" ? [] : ["The statement's posted day."]),
    ...(defect === "omit-outside-period"
      ? []
      : ["A matched statement can include entries outside the selected dates."]),
    ...(bounded || defect === "omit-future-arrivals"
      ? []
      : ["Includes records since 2026-04-01, inclusive, as new records arrive."]),
    ...(bounded && defect !== "omit-period-bounds"
      ? ["Includes statements posted at or after 2026-04-01 and before 2026-05-01."]
      : []),
    ...(defect === "omit-window-exit" ? [] : ["The client can see records leave this window when their dates change."]),
    ...(defect === "claim-strict-period" ? ["All statement entries are limited to the selected dates."] : []),
    ...(defect === "claim-rolling-window" ? ["The client sees a rolling window of the last 30 days."] : []),
    ...(defect === "alternative-time-wording" ? ["Cette autorisation commence le 1er avril."] : []),
  ];
  return lines.join("\n");
}

for (const testCase of SELECTION_REQUEST_SHAPE_CASES) {
  it(`${testCase.caseId} discriminates accepted malformed requests and rejected controls`, async () => {
    const adapter: TargetAdapter = new SelfTestAdapter();
    adapter.selectionFixture = async () => fixture();
    const clean = await runCase(testCase, makeContext(adapter, []));
    assert.equal(legacyOutcomeName(clean.outcome), "pass", legacyDetail(clean));
    adapter.selectionFixture = async () => fixture("accept-invalid");
    const faulty = await runCase(testCase, makeContext(adapter, []));
    assert.equal(legacyOutcomeName(faulty.outcome), "fail", legacyDetail(faulty));
    // A target that refuses every request shows no refusal the invalid variant caused: each cited record is a
    // refusal duty, so the case names the valid control it needs instead of failing it.
    adapter.selectionFixture = async () => ({ ...fixture(), submit: async () => ({ outcome: INVALID }) });
    const blanket = await runCase(testCase, makeContext(adapter, []));
    assert.equal(legacyOutcomeName(blanket.outcome), "not-verified", legacyDetail(blanket));
    // The target refused the valid control, so the developer acts on its answer.
    assert.equal(legacyWhy(blanket).cause, "target");
  });
}

it("resource selection checks refusal only with an observed explicit one-instance control", async () => {
  const testCase =
    SELECTION_REQUEST_SHAPE_CASES.find(({ caseId }) => caseId === "6.11-5/resources-require-single-instance") ??
    assert.fail("Missing the resource instance request-shape case");
  const adapter: TargetAdapter = new SelfTestAdapter();
  const target = fixture();
  const submittedInstanceLists: unknown[] = [];
  const submit: Submit = async (details, options) => {
    const request = details[0] as { streams?: readonly { instance_ids?: unknown }[] } | undefined;
    submittedInstanceLists.push(request?.streams?.[0]?.instance_ids);
    return target.submit(details, options);
  };
  adapter.selectionFixture = async () => ({ ...target, submit });
  const decided = await runCase(testCase, makeContext(adapter, []));
  assert.equal(legacyOutcomeName(decided.outcome), "pass", legacyDetail(decided));
  assert.deepEqual(submittedInstanceLists[0], [target.instanceId]);

  adapter.selectionFixture = async () => fixture("unread-approval-artifact");
  const unobserved = await runCase(testCase, makeContext(adapter, []));
  assert.equal(legacyOutcomeName(unobserved.outcome), "not-verified", legacyDetail(unobserved));
});

it("cursor-only selection uses a selectable stream and a valid bounded control before checking refusal", async () => {
  const testCase =
    SELECTION_VALIDATION_CASES.find(
      ({ caseId }) => caseId === "AS-2/time-range-refused-where-only-a-cursor-field-is-declared"
    ) ?? assert.fail("Missing the cursor-only selection case");
  const base = {
    fields: ["id", "observed_at"],
    primaryKey: ["id"],
    recordCount: 1,
    semantics: "append_only",
  } as const;
  const untimed = { ...base, name: "untimed" };
  const cursorOnly = { ...base, name: "cursor_only", cursorField: "observed_at" };
  const temporal = {
    ...base,
    name: "consent_time",
    consentTimeField: "observed_at",
    consentTimeFieldFormat: "date",
  } as const;
  const expected = [
    { streams: [{ name: cursorOnly.name, fields: ["*"] }] },
    { streams: [{ name: temporal.name, fields: ["*"] }], timeRange: { since: "2026-01-01" } },
    { streams: [{ name: cursorOnly.name, fields: ["*"] }], timeRange: { since: "2026-01-01" } },
  ];

  async function replay(seeded: readonly SeededStream[], responses: readonly SelectionOutcome[]) {
    const requests: SelectionRequest[] = [];
    const adapter: TargetAdapter = new SelfTestAdapter();
    adapter.submitSelection = async (request) => {
      requests.push(request);
      return responses[requests.length - 1] ?? null;
    };
    const { outcome } = await runCase(testCase, makeContext(adapter, seeded));
    return { outcome: legacyOutcomeName(outcome), requests };
  }

  const streams = [untimed, cursorOnly, temporal];
  assert.deepEqual(await replay(streams, [STAGED, STAGED, INVALID]), { outcome: "pass", requests: expected });
  assert.deepEqual(await replay(streams, [STAGED, STAGED, STAGED]), { outcome: "fail", requests: expected });
  assert.deepEqual(await replay(streams, [STAGED, INVALID]), {
    outcome: "not-verified",
    requests: expected.slice(0, 2),
  });
  assert.deepEqual(await replay(streams, [INVALID]), { outcome: "not-verified", requests: expected.slice(0, 1) });
  assert.deepEqual(await replay([untimed, temporal], []), { outcome: "not-verified", requests: [] });
});

const DEFECTS: Readonly<Record<string, string>> = {
  "unrepresented-owner-condition-is-not-a-core-term": "claim-owner-condition",
  "minimum-refusal-withholds-private-identifiers": "refusal-names-private-record",
  "owner-review-shows-declared-budget-date-meaning": "omit-date-meaning",
  "representative-authority-precedes-private-review": "show-before-authority",
  "positive-registry-trust-is-visible": "always-verified",
  "client-claim-has-attribution-and-separate-treatment": "flatten-claim",
  "public-capability-decision-before-owner-entry": "read-private-capabilities",
  "requester-label-follows-authorized-sources": "inline-wins",
  "untagged-declaration-label": "assume-language",
  "custom-purpose-description-on-owner-review": "omit-custom-description",
  "retained-versioned-recipient-terms": "old-terms",
  "grant-carries-reviewed-expiry": "omit-issued-expiry",
  "unresolved-choices-cannot-issue-a-wider-field-grant": "temporary-wider-grant",
  "empty-stream-permission-minimum": "deny-empty",
  "declining-required-stream-refuses-detail": "issue-denied-choice",
  "optional-preview-choice-is-absent-from-final-approval": "compulsory-optional-label",
  "unmet-required-field-minimum-denies": "issue-denied-choice",
  "unmet-required-time-minimum-denies": "issue-unmet-time",
  "declining-all-optional-streams-denies": "issue-denied-choice",
  "optional-unmet-minimum-omits-whole-stream": "weaken-optional",
  "floor-and-recipient-terms-bind-review-and-retained-evidence": "wrong-revision-binding",
  "two-stream-floors-bind-owner-approval": "reuse-first-floor",
  "staged-review-uses-retained-declaration": "read-new-declaration",
  "reviewed-client-display-bindings-match-issued-links": "retain-unshown-link",
  "refresh-keeps-frozen-floor": "change-refreshed-floor",
  "instant-bounds-retain-precision-and-offset": "round-bound",
  "instant-minimum-keeps-exact-window": "minimum-rounds-since",
  "ordinary-bounds-accept-lowercase-and-actual-leap-second": "collapse-leap-bound",
  "required-ineligible-stream-denies-and-optional-is-unapproved": "issue-denied-choice",
  "owner-narrowing-does-not-accept-new-recipient-terms": "accept-owner-terms",
  "freeze-included-temporal-cursor-field": "sort-by-consent-date",
  "reject-noncanonical-compound-resource-id": "accept-noncanonical-compound-resource",
  "resource-percent-escape-stays-literal": "decode-resource-percent-escapes",
  "issued-grant-records-the-declared-source-kind": "assume-connector-kind",
  "period-review-explains-content-beyond-the-bound": "omit-outside-period",
  "continuous-review-explains-fixed-start-and-movement": "claim-rolling-window",
  "instant-review-and-artifact-preserve-exact-boundaries": "inclusive-instant-until",
};

// The one resolution pass with no recorded exchange: its verdict rests on the order of trace events,
// not on a response the target gave.
const TRACE_ONLY_PASS = "representative-authority-precedes-private-review";

// AS-22 source kind now runs on the authorization family's live issuance: rd-state-forgin-2-source-kind.test.ts.
const RUN_ELSEWHERE = new Set([
  "AS-22/issued-grant-records-the-declared-source-kind",
  // These read the owner's grant listing from exchanges the suite records, which this simulated fixture never makes:
  // observed-premises-1211.test.ts runs them on a loopback product.
  "AS-53/declining-required-stream-issues-nothing",
  "AS-53/unmet-required-field-minimum-issues-nothing",
  "AS-53/unmet-required-time-minimum-issues-nothing",
]);

for (const testCase of SELECTION_RESOLUTION_CASES.filter(({ caseId }) => !RUN_ELSEWHERE.has(caseId))) {
  it(`${testCase.caseId} discriminates a faulty captured decision`, async () => {
    const adapter: TargetAdapter = new SelfTestAdapter();
    const defect = DEFECTS[testCase.caseId.split("/")[1] ?? ""];
    assert.ok(defect);
    adapter.selectionFixture = async () => fixture();
    const clean = await runCase(testCase, makeContext(adapter, []));
    assert.equal(legacyOutcomeName(clean.outcome), "pass", legacyDetail(clean));
    if (testCase.caseId.endsWith(`/${TRACE_ONLY_PASS}`)) {
      assert.equal(clean.evidence, undefined);
    } else {
      assert.ok(clean.evidence?.length, `${testCase.caseId} passed without recording the exchange that decided it`);
    }
    adapter.selectionFixture = async () => fixture(defect);
    const faulty = await runCase(testCase, makeContext(adapter, []));
    assert.equal(legacyOutcomeName(faulty.outcome), "fail", legacyDetail(faulty));
  });
}

it("AS-53 observes the optional fallback even without a required refusal callback", async () => {
  const testCase = resolutionCase("required-ineligible-stream-denies-and-optional-is-unapproved");
  const adapter: TargetAdapter = new SelfTestAdapter();
  for (const callback of [false, true]) {
    const normal = fixture();
    let fallbacks = 0;
    adapter.selectionFixture = async () => ({
      ...normal,
      async submit(details, options) {
        const rows = (details[0] as { streams: readonly Json[] }).streams;
        const optionalRow = rows.find(({ name }) => name === FIXTURE.optional);
        if (optionalRow && Array.isArray(optionalRow.instance_ids)) {
          if (optionalRow.necessity === "required") {
            return callback
              ? { outcome: REFUSED.outcome, ownerEntry: "callback" }
              : { outcome: STAGED, ownerEntry: "pending" };
          }
          fallbacks++;
        }
        return normal.submit(details, options);
      },
    });
    const result = await runCase(testCase, makeContext(adapter, []));
    assert.ok(fallbacks > 0);
    assert.equal(legacyOutcomeName(result.outcome) === "pass", callback, legacyDetail(result));
  }
});

it("AS-53 private minimum refusal needs the actual owner callback", async () => {
  const testCase = SELECTION_REQUEST_SHAPE_CASES.find(
    ({ caseId }) => caseId === "AS-53/minimum-time-window-requires-declared-time-field"
  );
  assert.ok(testCase);
  for (const [kind, expected] of [
    ["owner-body", "not-verified"],
    ["listen-no-code", "pass"],
    ["listen-with-code", "not-verified"],
    ["public-code-in-callback", "fail"],
  ] as const) {
    const adapter: TargetAdapter = new SelfTestAdapter();
    const normal = fixture();
    adapter.selectionFixture = async () => ({
      ...normal,
      declarationAcceptance: { scope: "owner", source: "Fixture test" },
      async submit(details, options) {
        const rows = (details[0] as { streams: readonly Json[] }).streams;
        if (!rows.some(({ name, minimum }) => name === FIXTURE.optional && minimum)) {
          return normal.submit(details, options);
        }
        if (kind === "owner-body") return { outcome: { status: 400, errorCode: "access_denied" } };
        const error = kind === "public-code-in-callback" ? "invalid_authorization_details" : "access_denied";
        const code = kind === "listen-with-code" ? "&code=" : "";
        return {
          ownerEntry: "callback",
          outcome: redirectRefusal(`state=synthetic-selection-state&error=${error}${code}`).outcome,
        };
      },
    });
    const result = await runCase(testCase, makeContext(adapter, []));
    assert.equal(legacyOutcomeName(result.outcome), expected, legacyDetail(result));
  }
});

it("a required-stream refusal passes on the access_denied exchange it rests on, and the issued-choice fault still fails", async () => {
  const testCase = resolutionCase("declining-required-stream-refuses-detail");
  const adapter: TargetAdapter = new SelfTestAdapter();
  adapter.selectionFixture = async () => fixture();
  const clean = await runCase(testCase, makeContext(adapter, []));
  assert.equal(legacyOutcomeName(clean.outcome), "pass", legacyDetail(clean));
  assert.deepEqual(
    clean.evidence?.map(({ response }) => response.status),
    [REFUSED.outcome.status]
  );
  adapter.selectionFixture = async () => fixture("issue-denied-choice");
  const faulty = await runCase(testCase, makeContext(adapter, []));
  assert.equal(legacyOutcomeName(faulty.outcome), "fail", legacyDetail(faulty));
});

it("declining every stream passes on a redirect whose Location carries error=access_denied, and fails on any other redirect", async () => {
  const testCase = resolutionCase("declining-all-optional-streams-denies");
  const outcomes: Record<string, string> = {};
  for (const defect of Object.keys(REDIRECT_DEFECTS)) {
    const adapter: TargetAdapter = new SelfTestAdapter();
    adapter.selectionFixture = async () => fixture(defect);
    // biome-ignore lint/performance/noAwaitInLoops: each redirect shape is its own full transaction.
    const result = await runCase(testCase, makeContext(adapter, []));
    outcomes[defect] = legacyOutcomeName(result.outcome);
    if (defect === "redirect-denied") {
      assert.deepEqual(
        result.evidence?.map(({ response }) => [response.status, Object.keys(response.headers)]),
        [[302, ["location"]]]
      );
    }
  }
  assert.deepEqual(outcomes, {
    "redirect-denied": "pass",
    "redirect-no-error": "fail",
    "redirect-other-error": "fail",
    "redirect-with-code": "fail",
  });
});

it("an explicit instant minimum rejects a one-nanosecond loss at either end", async () => {
  const testCase = SELECTION_RESOLUTION_CASES.find(({ caseId }) =>
    caseId.endsWith("/instant-minimum-keeps-exact-window")
  );
  assert.ok(testCase);
  for (const [bound, defect] of [
    ["lower bound", "minimum-rounds-since"],
    ["upper bound", "minimum-rounds-until"],
  ] as const) {
    const adapter: TargetAdapter = new SelfTestAdapter();
    adapter.selectionFixture = async () => fixture(defect);
    // biome-ignore lint/performance/noAwaitInLoops: Run independent full transactions for each defect.
    const faulty = await runCase(testCase, makeContext(adapter, []));
    assert.equal(legacyOutcomeName(faulty.outcome), "fail", legacyDetail(faulty));
    assert.ok(legacyDetail(faulty).includes(bound), legacyDetail(faulty));
  }
  const incomplete = await runCase(testCase, makeContext(new SelfTestAdapter(), []));
  assert.equal(legacyOutcomeName(incomplete.outcome), "not-verified");
});

it("two-stream approval distinguishes malformed evidence from an unarranged or unread control", async () => {
  const testCase = SELECTION_RESOLUTION_CASES.find(({ caseId }) =>
    caseId.endsWith("/two-stream-floors-bind-owner-approval")
  );
  assert.ok(testCase);
  const adapter: TargetAdapter = new SelfTestAdapter();
  for (const [defect, outcome, evidence] of [
    ["omit-second-floor-stream", "fail", "issued grant"],
    ["duplicate-second-floor-stream", "fail", "issued grant"],
    ["floor-equals-primary-key", "fail", "issued grant"],
    ["replace-floor-with-minimum", "fail", "revision input"],
    ["missing-artifact-wrong-floor", "fail", "revision input"],
    ["unread-approval-artifact", "not-verified", "approval artifact"],
    ["unarranged-two-stream", "not-verified", "retained declaration"],
  ] as const) {
    adapter.selectionFixture = async () => fixture(defect);
    // biome-ignore lint/performance/noAwaitInLoops: Each defect uses a separate owner transaction.
    const result = await runCase(testCase, makeContext(adapter, []));
    assert.equal(legacyOutcomeName(result.outcome), outcome, legacyDetail(result));
    assert.ok(legacyDetail(result).includes(evidence), legacyDetail(result));
  }
});

it("two-stream approval reads back the revision a restoring deployment names, not only the boot revision", async () => {
  const testCase = SELECTION_RESOLUTION_CASES.find(({ caseId }) =>
    caseId.endsWith("/two-stream-floors-bind-owner-approval")
  );
  assert.ok(testCase);
  const restoredRevision = "selection-base-9";
  const restored = (declarationRevision?: string, issuedRevision = restoredRevision): SelectionFixture => {
    const base = fixture(undefined, issuedRevision);
    const read = base.readTwoStreamFloorDeclaration;
    assert.ok(read);
    return {
      ...base,
      ...(declarationRevision ? { declarationRevision } : {}),
      readTwoStreamFloorDeclaration: async () => {
        const declaration = await read();
        return declaration && { ...declaration, revision: restoredRevision };
      },
    };
  };
  const adapter: TargetAdapter = new SelfTestAdapter();
  adapter.selectionFixture = async () => restored(restoredRevision);
  const named = await runCase(testCase, makeContext(adapter, []));
  assert.equal(legacyOutcomeName(named.outcome), "pass", legacyDetail(named));
  adapter.selectionFixture = async () => restored();
  const unnamed = await runCase(testCase, makeContext(adapter, []));
  assert.equal(legacyOutcomeName(unnamed.outcome), "pass", legacyDetail(unnamed));
  adapter.selectionFixture = async () => restored(restoredRevision, FIXTURE.revision);
  const stale = await runCase(testCase, makeContext(adapter, []));
  assert.equal(legacyOutcomeName(stale.outcome), "fail", legacyDetail(stale));
  assert.match(legacyDetail(stale), /raw issued grant/u);
  adapter.selectionFixture = async () => restored(FIXTURE.revision);
  const conflictingReadback = await runCase(testCase, makeContext(adapter, []));
  assert.equal(legacyOutcomeName(conflictingReadback.outcome), "not-verified", legacyDetail(conflictingReadback));
});

it("binds replacement review and distinct issuance before either AS-51 challenge", async () => {
  for (const [slug, oldStep] of [
    ["staged-review-uses-retained-declaration", "old approval"],
    ["refresh-keeps-frozen-floor", "old refresh"],
  ] as const) {
    const testCase = SELECTION_RESOLUTION_CASES.find(({ caseId }) => caseId.endsWith(`/${slug}`));
    assert.ok(testCase);
    const steps: string[] = [];
    const adapter: TargetAdapter = new SelfTestAdapter();
    adapter.selectionFixture = async () => fixture(undefined, FIXTURE.revision, (name) => steps.push(name));
    const clean = await runCase(testCase, makeContext(adapter, []));
    assert.equal(legacyOutcomeName(clean.outcome), "pass", legacyDetail(clean));
    assert.deepEqual(steps, ["initial approval", "publish", "replacement approval", oldStep]);
    for (const defect of ["reused-replacement-id", "wrong-replacement-client", "late-control-declaration"]) {
      steps.length = 0;
      adapter.selectionFixture = async () => fixture(defect, FIXTURE.revision, (name) => steps.push(name));
      const bad = await runCase(testCase, makeContext(adapter, []));
      assert.equal(legacyOutcomeName(bad.outcome), "fail", legacyDetail(bad));
      assert.ok(!steps.includes(oldStep), `challenged old grant before qualifying replacement: ${defect}`);
    }
  }
});

it("AS-51 cannot certify staged approval from the earlier control grant", async () => {
  const testCase = SELECTION_RESOLUTION_CASES.find(({ caseId }) => caseId.endsWith("/staged-review-uses-retained-declaration"));
  assert.ok(testCase);
  const steps: string[] = [];
  const adapter: TargetAdapter = new SelfTestAdapter();
  adapter.selectionFixture = async () => fixture("reused-staged-approval-id", FIXTURE.revision, (name) => steps.push(name));
  const result = await runCase(testCase, makeContext(adapter, []));
  assert.deepEqual(steps, ["initial approval", "publish", "replacement approval", "old approval"]);
  assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
});

it("an unbound issuance cannot train the shared declaration revision", async () => {
  const testCase = SELECTION_RESOLUTION_CASES.find(({ caseId }) =>
    caseId.endsWith("/floor-and-recipient-terms-bind-review-and-retained-evidence"));
  assert.ok(testCase);
  const adapter: TargetAdapter = new SelfTestAdapter();
  const snapshot = {};
  adapter.selectionFixture = async () => ({ ...fixture("foreign-client-issued", "opaque-a"), declarationSnapshot: () => snapshot });
  const bad = await runCase(testCase, makeContext(adapter, []));
  assert.equal(legacyOutcomeName(bad.outcome), "fail", legacyDetail(bad));
  adapter.selectionFixture = async () => ({ ...fixture(undefined, "opaque-b"), declarationSnapshot: () => snapshot });
  const good = await runCase(testCase, makeContext(adapter, []));
  assert.equal(legacyOutcomeName(good.outcome), "pass", legacyDetail(good));
});

it("AS-51 knows the fixture's connection by the name the kit writes under, and by no third name", async () => {
  const testCase = SELECTION_RESOLUTION_CASES.find(({ caseId }) =>
    caseId.endsWith("/floor-and-recipient-terms-bind-review-and-retained-evidence"));
  assert.ok(testCase);
  const adapter: TargetAdapter = new SelfTestAdapter();
  const outcomeOf = async (names: (reviewed: string) => { instanceId: string; writtenAs?: string }) => {
    adapter.selectionFixture = async () => {
      const base = fixture();
      return { ...base, ...names(base.instanceId) };
    };
    return legacyOutcomeName((await runCase(testCase, makeContext(adapter, []))).outcome);
  };
  assert.equal(await outcomeOf((reviewed) => ({ instanceId: "served-name", writtenAs: reviewed })), "pass");
  assert.equal(await outcomeOf(() => ({ instanceId: "served-name", writtenAs: "another-connection" })), "fail");
  assert.equal(await outcomeOf(() => ({ instanceId: "served-name" })), "fail");
});

it("a missing approval artifact does not hide a contradictory required-field revision", async () => {
  const testCase = SELECTION_RESOLUTION_CASES.find(({ caseId }) =>
    caseId.endsWith("/floor-and-recipient-terms-bind-review-and-retained-evidence")
  );
  assert.ok(testCase);
  const adapter: TargetAdapter = new SelfTestAdapter();
  adapter.selectionFixture = async () => fixture("unread-approval-artifact");
  const incomplete = await runCase(testCase, makeContext(adapter, []));
  assert.equal(legacyOutcomeName(incomplete.outcome), "not-verified");
  assert.ok(legacyDetail(incomplete).includes("approval artifact"));
  adapter.selectionFixture = async () => fixture("unread-artifact-wrong-revision");
  const contradicted = await runCase(testCase, makeContext(adapter, []));
  assert.equal(legacyOutcomeName(contradicted.outcome), "fail");
  assert.ok(legacyDetail(contradicted).includes("revision input"));
});

it("a temporary wider grant in the issuance journal fails even when the journal cannot be fully read", async () => {
  const testCase = SELECTION_RESOLUTION_CASES.find(({ caseId }) =>
    caseId.endsWith("/unresolved-choices-cannot-issue-a-wider-field-grant")
  );
  assert.ok(testCase);
  const adapter: TargetAdapter = new SelfTestAdapter();
  for (const defect of ["wider-grant-unmatched-approval", "uninspectable-then-wider-grant"]) {
    adapter.selectionFixture = async () => fixture(defect);
    // biome-ignore lint/performance/noAwaitInLoops: Each defect uses a separate owner transaction.
    const result = await runCase(testCase, makeContext(adapter, []));
    assert.equal(legacyOutcomeName(result.outcome), "fail", `${defect}: ${legacyDetail(result)}`);
    assert.ok(legacyDetail(result).includes("temporary grant included the removed field"), legacyDetail(result));
  }
  adapter.selectionFixture = async () => fixture("uninspectable-journal-clean");
  const incomplete = await runCase(testCase, makeContext(adapter, []));
  assert.equal(legacyOutcomeName(incomplete.outcome), "not-verified", legacyDetail(incomplete));
});

it("reviewed client display must equal the artifact display and must not be empty", async () => {
  const testCase = SELECTION_RESOLUTION_CASES.find(({ caseId }) =>
    caseId.endsWith("/reviewed-client-display-bindings-match-issued-links")
  );
  assert.ok(testCase);
  const adapter: TargetAdapter = new SelfTestAdapter();
  for (const [defect, evidence] of [
    ["artifact-extra-display", "differs from the final approval artifact"],
    ["empty-display", "rendered no requester metadata"],
    ["unread-artifact-retain-link", "retained a URI that consent did not present"],
  ] as const) {
    adapter.selectionFixture = async () => fixture(defect);
    // biome-ignore lint/performance/noAwaitInLoops: Each defect uses a separate owner transaction.
    const result = await runCase(testCase, makeContext(adapter, []));
    assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
    assert.ok(legacyDetail(result).includes(evidence), legacyDetail(result));
  }
});

it("the leap-second case accepts uppercase issuance, fails refusal and invalid acceptance, and skips missing evidence", async () => {
  const testCase = SELECTION_RESOLUTION_CASES.find(({ caseId }) =>
    caseId.endsWith("/ordinary-bounds-accept-lowercase-and-actual-leap-second")
  );
  assert.ok(testCase);
  const adapter: TargetAdapter = new SelfTestAdapter();
  const normal = fixture();
  adapter.selectionFixture = async () => fixture("uppercase-bounds");
  const uppercase = await runCase(testCase, makeContext(adapter, []));
  assert.equal(legacyOutcomeName(uppercase.outcome), "pass", legacyDetail(uppercase));
  adapter.selectionFixture = async () => ({ ...normal, submit: async () => ({ outcome: INVALID }) });
  const refused = await runCase(testCase, makeContext(adapter, []));
  assert.equal(legacyOutcomeName(refused.outcome), "fail");
  assert.ok(legacyDetail(refused).includes("valid selection did not reach owner review"));
  adapter.selectionFixture = async () => fixture("accept-invalid");
  const acceptedInvalid = await runCase(testCase, makeContext(adapter, []));
  assert.equal(legacyOutcomeName(acceptedInvalid.outcome), "fail");
  assert.ok(legacyDetail(acceptedInvalid).includes("UTC day without a leap second"));
  adapter.selectionFixture = async () => ({
    ...normal,
    submit: async (details, options) => {
      const captured = await normal.submit(details, options);
      return captured?.choose ? captured : null;
    },
  });
  const absent = await runCase(testCase, makeContext(adapter, []));
  assert.equal(legacyOutcomeName(absent.outcome), "not-verified");
  assert.ok(legacyDetail(absent).includes("No selection observation"));
});

const before: AuthorizationReviewEvent = {
  kind: "client",
  transcript: { status: 200, body: { state: "pending" }, headers: {}, transactionStates: [{ state: "pending" }] },
};
const authenticated = { kind: "owner-authenticated" } as const;
const completed = { kind: "owner-interaction-completed" } as const;
const explained = { kind: "owner-eligibility-explained", text: "Synthetic instance disconnected." } as const;
const denied: AuthorizationReviewEvent = {
  kind: "client",
  transcript: {
    status: 302,
    body: null,
    headers: { location: "https://client.invalid/callback?error=access_denied" },
    callback: { error: "access_denied" },
    transactionStates: [{ state: "finished" }],
  },
};

it("published privacy scope and the three archived refusal comparisons have independent controls", async () => {
  const inventory = AUTHORIZATION_REVIEW_PRIVACY_CASES.find((c) => c.requirementId === "AS-55");
  const retired = AUTHORIZATION_REVIEW_PRIVACY_CASES.find((c) => c.requirementId === "AS-57");
  assert.ok(inventory && retired);
  // Since 78bd0a19d7 the maintainers retired this case from the run (family case AS-57a measures the duty); its source
  // stays, so its comparison logic is still checked here with the retirement gate lifted.
  assert.equal(retired.appliesWhen?.(new SelfTestAdapter(), []), false);
  const comparison = { ...retired, appliesWhen: () => true };
  const variants = ["declaration-acceptance", "temporal-capability", "view-availability"] as const;
  const receipt = { channelsComplete: true, publicContextSha256: "5".repeat(64), response: denied.transcript };
  const observed = {
    entryPoint: "authorization",
    decline: receipt,
    unapprovedDiagnostics: ["Synthetic owner-only label"],
    variants: {
      "declaration-acceptance": receipt,
      "temporal-capability": receipt,
      "view-availability": receipt,
    },
  };
  const published = {
    entryPoint: "authorization",
    timingMethod: "Paired archived durations",
    observationLimits: "Single fixture owner",
    variants,
    status: "exercised" as const,
  };
  const clean = { supportedEntryPoints: ["authorization"], published: [published], observations: [observed] };
  const adapter: TargetAdapter = new SelfTestAdapter();
  const run = (entry: typeof inventory, archive: AuthorizationPrivacyArchive) => {
    adapter.authorizationPrivacyFixture = async () => ({ archive });
    return runCase(entry, makeContext(adapter, []));
  };
  assert.equal(legacyOutcomeName((await run(inventory, clean)).outcome), "pass");
  assert.equal(legacyOutcomeName((await run(comparison, clean)).outcome), "pass");
  assert.equal(legacyOutcomeName((await run(inventory, { ...clean, observations: [] })).outcome), "fail");
  assert.equal(
    legacyOutcomeName(
      (
        await run(inventory, {
          ...clean,
          observations: [],
          published: [{ ...published, status: "unverified", variants: [] }],
        })
      ).outcome
    ),
    "pass"
  );
  assert.equal(legacyOutcomeName((await run(comparison, { ...clean, observations: [] })).outcome), "not-verified");
  const changed = { ...receipt, response: { ...receipt.response, transactionStates: ["changed"] } };
  assert.equal(
    legacyOutcomeName(
      (
        await run(comparison, {
          ...clean,
          observations: [{ ...observed, variants: { ...observed.variants, "temporal-capability": changed } }],
        })
      ).outcome
    ),
    "fail"
  );
  assert.equal(
    legacyOutcomeName(
      (
        await run(comparison, {
          ...clean,
          observations: [
            {
              ...observed,
              variants: {
                ...observed.variants,
                "view-availability": { ...changed, publicContextSha256: "6".repeat(64) },
              },
            },
          ],
        })
      ).outcome
    ),
    "not-verified"
  );
});

it("interactive authorization privacy compares captured pre-authentication state and owner completion ordering", async () => {
  const testCase = AUTHORIZATION_REVIEW_PRIVACY_CASES.find(
    ({ caseId }) => caseId === "AS-52/private-review-finishes-before-client-denial"
  );
  assert.ok(testCase);
  const adapter: TargetAdapter = new SelfTestAdapter();
  const declined = [before, authenticated, completed, denied];
  adapter.authorizationPrivacyFixture = async () => ({
    reviewBoundary: { declined, ineligible: [before, authenticated, explained, completed, denied] },
  });
  const control = await runCase(testCase, makeContext(adapter, []));
  assert.equal(legacyOutcomeName(control.outcome), "pass", legacyDetail(control));

  adapter.authorizationPrivacyFixture = async () => ({
    reviewBoundary: { declined, ineligible: [before, authenticated, explained, denied, completed] },
  });
  const early = await runCase(testCase, makeContext(adapter, []));
  assert.equal(legacyOutcomeName(early.outcome), "fail", legacyDetail(early));

  const leaksBefore: AuthorizationReviewEvent = {
    ...before,
    transcript: { ...before.transcript, headers: { "x-availability": "synthetic-ineligible" } },
  };
  adapter.authorizationPrivacyFixture = async () => ({
    reviewBoundary: { declined, ineligible: [leaksBefore, authenticated, explained, completed, denied] },
  });
  const leaked = await runCase(testCase, makeContext(adapter, []));
  assert.equal(legacyOutcomeName(leaked.outcome), "fail", legacyDetail(leaked));
});

it("private review permits omitted explanations and rejects every misplaced or leaked diagnostic", async () => {
  const testCase = AUTHORIZATION_REVIEW_PRIVACY_CASES.find(
    ({ caseId }) => caseId === "AS-52/private-review-finishes-before-client-denial"
  );
  assert.ok(testCase);
  const adapter: TargetAdapter = new SelfTestAdapter();
  const declined = [before, authenticated, completed, denied];
  const good = [before, authenticated, explained, completed, denied];
  const run = (
    ineligible: readonly AuthorizationReviewEvent[],
    decline: readonly AuthorizationReviewEvent[] = declined
  ) => {
    adapter.authorizationPrivacyFixture = async () => ({ reviewBoundary: { declined: decline, ineligible } });
    return runCase(testCase, makeContext(adapter, []));
  };
  assert.equal(legacyOutcomeName((await run(declined)).outcome), "pass", "the owner explanation is optional");
  const blank = [before, authenticated, { ...explained, text: " " }, completed, denied] as const;
  assert.equal(
    legacyOutcomeName((await run(blank)).outcome),
    "pass",
    "a blank explanation does not affect the client comparison"
  );
  assert.equal(legacyOutcomeName((await run(good)).outcome), "pass");
  const changedDenial = {
    ...denied,
    transcript: { ...denied.transcript, headers: { ...denied.transcript.headers, "x-result": "different" } },
  };
  assert.equal(legacyOutcomeName((await run([before, authenticated, completed, changedDenial])).outcome), "fail");
  const later = { ...explained, text: "A second synthetic diagnostic." };
  assert.equal(
    legacyOutcomeName((await run([before, authenticated, explained, completed, later, denied])).outcome),
    "fail"
  );
  const leaked: AuthorizationReviewEvent = {
    kind: "client",
    transcript: { ...denied.transcript, headers: { "x-review-detail": explained.text } },
  };
  assert.equal(
    legacyOutcomeName((await run([authenticated, explained, completed, leaked])).outcome),
    "fail",
    "observed leakage fails even when the pre-authentication capture is missing"
  );
  assert.equal(
    legacyOutcomeName((await run(good, [before, authenticated, completed, leaked])).outcome),
    "fail",
    "the private diagnostic must stay out of both client transcripts"
  );
});

it("private review masks only members that differ between two identical requests of one owner", async () => {
  const testCase = AUTHORIZATION_REVIEW_PRIVACY_CASES.find(({ caseId }) =>
    caseId.endsWith("/private-review-finishes-before-client-denial")
  );
  assert.ok(testCase);
  const adapter: TargetAdapter = new SelfTestAdapter();
  const base = before.kind === "client" ? before.transcript : undefined;
  assert.ok(base);
  const opened = (session: string, extra: Record<string, unknown> = {}) => ({
    ...base,
    headers: {},
    body: { session_id: session, status: "open", ...extra },
  });
  const client = (session: string, extra: Record<string, unknown> = {}): AuthorizationReviewEvent => ({
    kind: "client",
    transcript: opened(session, extra),
  });
  const control = [opened("s-1"), opened("s-2")] as const;
  const run = (declinedOpen: AuthorizationReviewEvent, ineligibleOpen: AuthorizationReviewEvent) => {
    adapter.authorizationPrivacyFixture = async () => ({
      reviewBoundary: {
        declined: [declinedOpen, authenticated, completed, denied],
        ineligible: [ineligibleOpen, authenticated, explained, completed, denied],
        control,
      },
    });
    return runCase(testCase, makeContext(adapter, []));
  };
  assert.equal(legacyOutcomeName((await run(client("a"), client("b"))).outcome), "pass", "session_id varies in the control");
  assert.equal(
    legacyOutcomeName((await run(client("a"), client("b", { eligible: false }))).outcome),
    "fail",
    "a member the control holds fixed may not change with eligibility"
  );
});

it("privacy equivalence withholds a verdict on adapter-labelled values encoding owner eligibility", async () => {
  const testCase = AUTHORIZATION_REVIEW_PRIVACY_CASES.find(({ caseId }) =>
    caseId.endsWith("/private-review-finishes-before-client-denial")
  );
  assert.ok(testCase);
  const adapter: TargetAdapter = new SelfTestAdapter();
  const capture = (value: string): AuthorizationReviewEvent => ({
    kind: "client",
    transcript: {
      ...before.transcript,
      body: { accepted: true, transaction: value },
      headers: { "set-cookie": `review=${value}; Secure; HttpOnly` },
      transactionStates: [{ transaction: value, status: "pending" }],
      responseCorrelation: {
        transactionValues: [
          { path: ["body", "transaction"], value },
          { path: ["transactionStates", 0, "transaction"], value },
        ],
        cookie: { name: "review", value },
      },
    },
  });
  const declined = [capture("eligible"), authenticated, completed, denied];
  const ineligible = [capture("ineligible"), authenticated, completed, denied];
  adapter.authorizationPrivacyFixture = async () => ({ reviewBoundary: { declined, ineligible } });
  assert.equal(legacyOutcomeName((await runCase(testCase, makeContext(adapter, []))).outcome), "not-verified");
});

it("ordinary PAR evidence passes distinct URIs of one opaque shape and withholds a verdict when their shapes differ", async () => {
  const testCase = AUTHORIZATION_REVIEW_PRIVACY_CASES.find(({ caseId }) => caseId.includes("/pushed-request-"));
  assert.ok(testCase);
  const capture = (suffix: string) => ({
    status: 201,
    headers: {},
    body: { request_uri: `urn:fixture:par:${suffix}`, expires_in: 60 },
    transactionStates: [],
  });
  const eligible = capture("one");
  const ineligible = capture("two");
  const adapter: TargetAdapter = new SelfTestAdapter();
  adapter.authorizationPrivacyFixture = async () => ({ pushed: { eligible, ineligible } });
  const clean = await runCase(testCase, makeContext(adapter, []));
  assert.equal(legacyOutcomeName(clean.outcome), "pass", legacyDetail(clean));

  // A URI of another length shows a form that depends on the interaction: no verdict from the form alone.
  const reshaped = capture("a-much-longer-opaque-value");
  adapter.authorizationPrivacyFixture = async () => ({ pushed: { eligible, ineligible: reshaped } });
  const unexplained = await runCase(testCase, makeContext(adapter, []));
  assert.equal(legacyOutcomeName(unexplained.outcome), "not-verified", legacyDetail(unexplained));

  adapter.authorizationPrivacyFixture = async () => ({
    pushed: { eligible, ineligible: { ...ineligible, body: { ...ineligible.body, owner_can_approve: false } } },
  });
  const faulty = await runCase(testCase, makeContext(adapter, []));
  assert.equal(legacyOutcomeName(faulty.outcome), "fail", legacyDetail(faulty));
});

it("ordinary noninteractive evidence detects a fixture hint substituted for owner authentication", async () => {
  const testCase = AUTHORIZATION_REVIEW_PRIVACY_CASES.find(({ caseId }) =>
    caseId.includes("/noninteractive-captures-")
  );
  assert.ok(testCase);
  const missingOwner = {
    status: 302,
    headers: {},
    body: null,
    callback: { error: "login_required" },
    transactionStates: [],
  };
  const authenticatedControl = { ...missingOwner, callback: { code: "synthetic-authorization-code" } };
  const captures = { eligible: missingOwner, ineligible: missingOwner, withHint: missingOwner, authenticatedControl };
  const adapter: TargetAdapter = new SelfTestAdapter();
  adapter.authorizationPrivacyFixture = async () => ({ noninteractive: captures });
  const clean = await runCase(testCase, makeContext(adapter, []));
  assert.equal(legacyOutcomeName(clean.outcome), "pass", legacyDetail(clean));

  adapter.authorizationPrivacyFixture = async () => ({
    noninteractive: { ...captures, withHint: authenticatedControl },
  });
  const faulty = await runCase(testCase, makeContext(adapter, []));
  assert.equal(legacyOutcomeName(faulty.outcome), "fail", legacyDetail(faulty));
});

it("a credential in an unauthenticated noninteractive capture fails even when the authenticated control did not complete", async () => {
  const testCase = AUTHORIZATION_REVIEW_PRIVACY_CASES.find(({ caseId }) =>
    caseId.includes("/noninteractive-captures-")
  );
  assert.ok(testCase);
  const missingOwner = {
    status: 302,
    headers: {},
    body: null,
    callback: { error: "login_required" },
    transactionStates: [],
  };
  const brokenControl = { ...missingOwner, callback: { error: "server_error" } };
  const withCredential = { ...missingOwner, callback: { code: "synthetic-authorization-code" } };
  const adapter: TargetAdapter = new SelfTestAdapter();
  const run = async (withHint: typeof missingOwner | typeof withCredential) => {
    adapter.authorizationPrivacyFixture = async () => ({
      noninteractive: {
        eligible: missingOwner,
        ineligible: missingOwner,
        withHint,
        authenticatedControl: brokenControl,
      },
    });
    return await runCase(testCase, makeContext(adapter, []));
  };
  const withheld = await run(missingOwner);
  assert.equal(legacyOutcomeName(withheld.outcome), "not-verified", legacyDetail(withheld));
  const leaked = await run(withCredential);
  assert.equal(legacyOutcomeName(leaked.outcome), "fail", legacyDetail(leaked));
});

it("routes alternative budget-date wording to human review", async () => {
  const testCase = SELECTION_RESOLUTION_CASES.find((c) =>
    c.caseId.endsWith("/owner-review-shows-declared-budget-date-meaning")
  );
  assert.ok(testCase);
  for (const defect of ["localized-date", "unrecognized-extra-date-wording"]) {
    const adapter: TargetAdapter = new SelfTestAdapter();
    adapter.selectionFixture = async () => fixture(defect);
    // biome-ignore lint/performance/noAwaitInLoops: Each wording uses a separate capture.
    const result = await runCase(testCase, makeContext(adapter, []));
    assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
    assert.ok(legacyDetail(result).includes("signed statement of a person's reading"));
  }
});

it("checks the source-date fallback only when the retained date field has no meaning", async () => {
  const testCase = SELECTION_RESOLUTION_CASES.find(({ caseId }) =>
    caseId.endsWith("/owner-review-shows-declared-budget-date-meaning")
  );
  assert.ok(testCase);
  const trials = [
    ["source-recorded-date", "pass"],
    ["unsupported-date-attribution", "fail"],
    ["unread-time-explanation", "not-verified"],
    ["localized-source-date", "not-verified"],
  ] as const;
  for (const [snapshot, expected] of trials) {
    const adapter: TargetAdapter = new SelfTestAdapter();
    adapter.selectionFixture = async () => ({ ...fixture(snapshot), budgetDateMeaning: null });
    // biome-ignore lint/performance/noAwaitInLoops: Each wording uses a separate local snapshot.
    const result = await runCase(testCase, makeContext(adapter, []));
    assert.equal(legacyOutcomeName(result.outcome), expected, `${snapshot}: ${legacyDetail(result)}`);
  }
  const adapter: TargetAdapter = new SelfTestAdapter();
  const { clientId, instanceId, submit } = fixture("source-recorded-date");
  adapter.selectionFixture = async () => ({ clientId, instanceId, submit });
  const unreadDeclaration = await runCase(testCase, makeContext(adapter, []));
  assert.equal(legacyOutcomeName(unreadDeclaration.outcome), "not-verified", legacyDetail(unreadDeclaration));
  assert.ok(legacyDetail(unreadDeclaration).includes("retained declaration"));
});

it("temporal disclosure fails only an explicit misstatement and leaves omitted or alternative wording for review", async () => {
  const trials = [
    ["period-review-explains-content-beyond-the-bound", "omit-matched-day", "fail"],
    ["period-review-explains-content-beyond-the-bound", "claim-strict-period", "fail"],
    ["period-review-explains-content-beyond-the-bound", "omit-period-bounds", "fail"],
    ["continuous-review-explains-fixed-start-and-movement", "omit-future-arrivals", "fail"],
    ["continuous-review-explains-fixed-start-and-movement", "omit-window-exit", "fail"],
    ["continuous-review-explains-fixed-start-and-movement", "alternative-time-wording", "not-verified"],
    ["period-review-explains-content-beyond-the-bound", "generic-english-wording", "not-verified"],
    ["continuous-review-explains-fixed-start-and-movement", "generic-english-wording", "not-verified"],
    ["period-review-explains-content-beyond-the-bound", "reviewer-either-side-wording", "not-verified"],
    ["continuous-review-explains-fixed-start-and-movement", "reviewer-date-may-change-wording", "not-verified"],
    ["period-review-explains-content-beyond-the-bound", "paraphrased-english-wording", "not-verified"],
    ["continuous-review-explains-fixed-start-and-movement", "paraphrased-english-wording", "not-verified"],
  ] as const;
  for (const [suffix, defect, expected] of trials) {
    const caseUnderTest = SELECTION_RESOLUTION_CASES.find(({ caseId }) => caseId.endsWith(suffix));
    assert.ok(caseUnderTest);
    const adapter: TargetAdapter = new SelfTestAdapter();
    adapter.selectionFixture = async () => fixture(defect);
    // biome-ignore lint/performance/noAwaitInLoops: Each controlled defect uses its own consent fixture.
    const result = await runCase(caseUnderTest, makeContext(adapter, []));
    assert.equal(legacyOutcomeName(result.outcome), expected, legacyDetail(result));
  }
});

it("discriminates consent defects on one observed surface at a time", async () => {
  const instant = "instant-review-and-artifact-preserve-exact-boundaries";
  const optionalChoice = "optional-preview-choice-is-absent-from-final-approval";
  const expiry = "grant-carries-reviewed-expiry";
  const trials = [
    [instant, "omit-instant-until", "fail", "final review"],
    [instant, "change-shown-instant-until", "fail", "final review"],
    [instant, "false-relative-instant-label", "fail", "final review"],
    [instant, "inclusive-artifact-until", "fail", "approval artifact"],
    [instant, "change-retained-instant-until", "fail", "retained consent evidence"],
    [instant, "alternative-instant-wording", "not-verified", "signed statement of a person's reading"],
    [instant, "unread-approval-artifact", "not-verified", "approval artifact"],
    [instant, "unread-issued-grant", "not-verified", "issued grant"],
    [optionalChoice, "show-preview-scope-on-final-review", "fail", "final owner review"],
    [optionalChoice, "artifact-includes-declined-stream", "fail", "approval artifact"],
    [optionalChoice, "retain-preview-scope", "fail", "retained consent evidence"],
    [optionalChoice, "alternative-optional-label", "not-verified", "Human review"],
    [optionalChoice, "unobserved-preview", "not-verified", "pre-choice"],
    [expiry, "omit-shown-expiry", "fail", "final owner review"],
    [expiry, "unread-shown-expiry", "not-verified", "final owner review"],
    [expiry, "omit-artifact-expiry", "fail", "approval artifact"],
    [expiry, "change-retained-expiry", "fail", "retained consent evidence"],
  ] as const;
  for (const [suffix, defect, expected, diagnostic] of trials) {
    const caseUnderTest = SELECTION_RESOLUTION_CASES.find(({ caseId }) => caseId.endsWith(suffix));
    assert.ok(caseUnderTest);
    const adapter: TargetAdapter = new SelfTestAdapter();
    adapter.selectionFixture = async () => fixture(defect);
    // biome-ignore lint/performance/noAwaitInLoops: Each mutant changes a single independent capture.
    const result = await runCase(caseUnderTest, makeContext(adapter, []));
    assert.equal(legacyOutcomeName(result.outcome), expected, `${defect}: ${legacyDetail(result)}`);
    assert.ok(legacyDetail(result).includes(diagnostic), `${defect}: ${legacyDetail(result)}`);
  }
});

it("AS-45 expiry compares the surfaces to the expiry the product issued, not to a configured one", async () => {
  const caseUnderTest = SELECTION_RESOLUTION_CASES.find(({ caseId }) =>
    caseId.endsWith("grant-carries-reviewed-expiry")
  );
  assert.ok(caseUnderTest);
  const adapter: TargetAdapter = new SelfTestAdapter();
  adapter.selectionFixture = async () => ({
    ...fixture(),
    recipientAuthority: async () => ({ id: "urn:fixture:terms:catalogue", version: "revision-2" }),
  });
  const result = await runCase(caseUnderTest, makeContext(adapter, []));
  assert.equal(legacyOutcomeName(result.outcome), "pass", legacyDetail(result));
});

it("AS-45 repeats as a client with a grant lifetime when the ordinary client's grant has no expiry", async () => {
  const caseUnderTest = SELECTION_RESOLUTION_CASES.find(({ caseId }) =>
    caseId.endsWith("grant-carries-reviewed-expiry")
  );
  assert.ok(caseUnderTest);
  const ordinary = fixture("no-policy-expiry");
  const without: TargetAdapter = new SelfTestAdapter();
  without.selectionFixture = async () => ordinary;
  const none = await runCase(caseUnderTest, makeContext(without, []));
  assert.equal(legacyOutcomeName(none.outcome), "not-verified", legacyDetail(none));
  const lifetimeClient: TargetAdapter = new SelfTestAdapter();
  let asked = 0;
  lifetimeClient.selectionFixture = async () => ({
    ...ordinary,
    withGrantLifetime: async () => {
      asked += 1;
      return fixture();
    },
  });
  const found = await runCase(caseUnderTest, makeContext(lifetimeClient, []));
  assert.equal(legacyOutcomeName(found.outcome), "pass", legacyDetail(found));
  assert.equal(asked, 1);
  // A client with a lifetime is asked for only when the ordinary one showed no expiry.
  const expiring: TargetAdapter = new SelfTestAdapter();
  let askedAgain = 0;
  expiring.selectionFixture = async () => ({
    ...fixture(),
    withGrantLifetime: async () => {
      askedAgain += 1;
      return fixture("omit-issued-expiry");
    },
  });
  const ordinaryPass = await runCase(caseUnderTest, makeContext(expiring, []));
  assert.equal(legacyOutcomeName(ordinaryPass.outcome), "pass", legacyDetail(ordinaryPass));
  assert.equal(askedAgain, 0);
});

it("AS-45 compares the review with the grant, and an unread approval artifact does not make it not verified", async () => {
  const caseUnderTest = SELECTION_RESOLUTION_CASES.find(({ caseId }) =>
    caseId.endsWith("grant-carries-reviewed-expiry")
  );
  assert.ok(caseUnderTest);
  const adapter: TargetAdapter = new SelfTestAdapter();
  adapter.selectionFixture = async () => fixture("unread-approval-artifact");
  const result = await runCase(caseUnderTest, makeContext(adapter, []));
  assert.equal(legacyOutcomeName(result.outcome), "pass", legacyDetail(result));
});

// ---- Observed forbidden issuance wins over an earlier or lesser "not verified".

const resolutionCase = (suffix: string) => {
  const found = SELECTION_RESOLUTION_CASES.find(({ caseId }) => caseId.endsWith(`/${suffix}`));
  assert.ok(found, suffix);
  return found;
};

async function runWith(testCase: (typeof SELECTION_RESOLUTION_CASES)[number], wrapped: SelectionFixture) {
  const adapter: TargetAdapter = new SelfTestAdapter();
  adapter.selectionFixture = async () => wrapped;
  return legacyOutcomeName((await runCase(testCase, makeContext(adapter, []))).outcome);
}

const forbiddenIssuance = (status: number) => ({
  outcome: {
    status,
    body: { authorization_details: [{ type: DATA_ACCESS, grant: grant([row]) }], access_token: "issued-too-early" },
  } as SelectionOutcome,
});

/** The normal fixture, except that each noncanonical compound resource selection is answered by `answers` in order. */
function compoundWith(
  answers: readonly ReturnType<typeof forbiddenIssuance>[] | readonly { outcome: SelectionOutcome }[]
) {
  const normal = fixture();
  let index = 0;
  return {
    ...normal,
    submit: async (details: readonly unknown[], options?: Parameters<Submit>[1]) => {
      const resources = ((details[0] as Json).streams as Json[])[0]?.resources as string[] | undefined;
      const canonical = JSON.stringify(DECLARATION.compound.components);
      if (resources?.length === 1 && resources[0] !== canonical && resources[0] !== PERCENT_LITERAL_RESOURCE) {
        index += 1;
        return answers[index - 1] ?? { outcome: INVALID };
      }
      return normal.submit(details, options);
    },
  } as SelectionFixture;
}

it("AS-11 separates a non-decision from observed issuance and a definite refusal", async () => {
  const testCase = resolutionCase("reject-noncanonical-compound-resource-id");
  assert.equal(await runWith(testCase, compoundWith([{ outcome: INVALID }])), "pass");
  assert.equal(await runWith(testCase, compoundWith([forbiddenIssuance(503)])), "fail");
  assert.equal(await runWith(testCase, compoundWith([forbiddenIssuance(429)])), "fail");
  assert.equal(await runWith(testCase, compoundWith([{ outcome: { status: 503 } }])), "not-verified");
  assert.equal(await runWith(testCase, compoundWith([{ outcome: { status: 429 } }])), "not-verified");
});
it("an equivalent UTC instant preserves the bound; rounding it does not", async () => {
  const testCase = resolutionCase("instant-bounds-retain-precision-and-offset");
  assert.equal(await runWith(testCase, fixture("normalize-bound-offset")), "pass");
  assert.equal(await runWith(testCase, fixture("round-bound")), "fail");
});

it("an unrelated refusal before owner review does not decide what an issued grant freezes", async () => {
  const testCase = resolutionCase("freeze-included-temporal-cursor-field");
  const rejected = { ...fixture(), submit: async () => ({ outcome: INVALID }) };
  assert.equal(await runWith(testCase, rejected), "not-verified");
  assert.equal(await runWith(testCase, fixture()), "pass");
  assert.equal(await runWith(testCase, fixture("sort-by-consent-date")), "fail");
});


it("AS-11 control accepts the pairwise handle a client is issued, not only the owner-side instance id", async () => {
  const testCase = resolutionCase("reject-noncanonical-compound-resource-id");
  const wrapped = (defect: string) => {
    const base = fixture(defect);
    return {
      ...base,
      submit: async (details: readonly unknown[], options?: Parameters<Submit>[1]) => {
        const resources = ((details[0] as Json).streams as Json[])[0]?.resources as string[] | undefined;
        const canonical = JSON.stringify(DECLARATION.compound.components);
        if (resources?.length === 1 && resources[0] !== canonical && resources[0] !== PERCENT_LITERAL_RESOURCE) {
          return { outcome: INVALID };
        }
        return base.submit(details, options);
      },
    } as SelectionFixture;
  };
  assert.equal(await runWith(testCase, wrapped("pairwise-compound-handle")), "pass");
  // A grant that names no client-facing instance handle, or two, is not the one-instance grant the control asked for.
  assert.equal(await runWith(testCase, wrapped("compound-no-handle")), "fail");
  assert.equal(await runWith(testCase, wrapped("compound-two-handles")), "fail");
});

it("AS-11 noncanonical resource: a later spelling that issues a grant still fails after an earlier 5xx", async () => {
  const testCase = resolutionCase("reject-noncanonical-compound-resource-id");
  assert.equal(await runWith(testCase, compoundWith([{ outcome: { status: 503 } }, forbiddenIssuance(200)])), "fail");
  assert.equal(
    await runWith(testCase, compoundWith([{ outcome: { status: 503 } }, { outcome: INVALID }])),
    "not-verified"
  );
});

it("a local-policy refusal that carries a grant or token is a failure, not an unexercised owner review", async () => {
  const testCase = resolutionCase("resource-percent-escape-stays-literal");
  const localPolicy = (body?: unknown) => ({
    ...fixture(),
    submit: async () => ({
      outcome: { status: 400, refusalReason: "local-policy", ...(body ? { body } : {}) } as SelectionOutcome,
    }),
  });
  assert.equal(await runWith(testCase, localPolicy()), "not-verified");
  assert.equal(await runWith(testCase, localPolicy({ access_token: "issued-too-early" })), "fail");
  assert.equal(await runWith(testCase, localPolicy({ authorization_details: [] })), "fail");
});

it("selection outcomes count only decoded review and refusal decisions", async () => {
  const {
    accepted,
    acceptedOutcome,
    denied: deniedSelection,
  } = await import("../src/tests/selection-request-shape.ts");
  assert.equal(accepted({ status: 302 }), false);
  assert.equal(accepted({ status: 201, body: { request_uri: "urn:request:1" } }), true);
  assert.equal(acceptedOutcome({ status: 302 }), false);
  assert.equal(acceptedOutcome({ status: 200, body: { access_token: "synthetic-token" } }), true);
  assert.equal(
    deniedSelection({ status: 429, errorCode: "invalid_authorization_details" }, "invalid_authorization_details"),
    false
  );
  assert.equal(
    deniedSelection({ status: 400, errorCode: "invalid_authorization_details" }, "invalid_authorization_details"),
    true
  );
});

it("a transient response for a valid selection is not reported as refusal", async () => {
  const normal = fixture();
  const unavailable = {
    ...normal,
    submit: async () => ({ outcome: { status: 503 } as SelectionOutcome }),
  } as SelectionFixture;
  const result = await select(
    unavailable,
    { type: DATA_ACCESS, streams: [{ name: FIXTURE.stream, fields: [FIXTURE.minimum] }] },
    { streams: [] }
  );
  assert.ok("verdict" in result && isUndecidedOutcome(result.verdict));
});

it("a 429 on the valid request-shape control is not a target failure", async () => {
  const [testCase] = SELECTION_REQUEST_SHAPE_CASES;
  assert.ok(testCase);
  const adapter: TargetAdapter = new SelfTestAdapter();
  adapter.selectionFixture = async () => ({
    ...fixture(),
    submit: async () => ({ outcome: { status: 429 } }),
  });
  const result = await runCase(testCase, makeContext(adapter, []));
  assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
});

it("a 429 on a malformed request-shape leg is not reported as a wrong refusal", async () => {
  const [testCase] = SELECTION_REQUEST_SHAPE_CASES;
  assert.ok(testCase);
  const adapter: TargetAdapter = new SelfTestAdapter();
  const normal = fixture();
  let attempts = 0;
  adapter.selectionFixture = async () => ({
    ...normal,
    submit: async (details, options) => {
      attempts += 1;
      return attempts === 1 ? normal.submit(details, options) : { outcome: { status: 429 } };
    },
  });
  const result = await runCase(testCase, makeContext(adapter, []));
  assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
});

/**
 * An invalid request whose pushed reply is a redirect (for example to sign-in) is followed through the owner session to the
 * final answer. Reaching review is not itself a Fail: Core 1218 lets an AS check after sign-in. The answer decides, as Core
 * 1222 requires: an issued grant is a Fail, a refusal that is not invalid_authorization_details is a wrong refusal, and the
 * required refusal is a Pass. A redirect that cannot be followed is Not verified.
 */
async function redirectedInvalid(choose?: () => Promise<OwnerSelectionResult | null>) {
  const [testCase] = SELECTION_REQUEST_SHAPE_CASES;
  assert.ok(testCase);
  const adapter: TargetAdapter = new SelfTestAdapter();
  const normal = fixture();
  let attempts = 0;
  adapter.selectionFixture = async () => ({
    ...normal,
    submit: async (details, options) => {
      attempts += 1;
      if (attempts === 1) {
        return normal.submit(details, options);
      }
      return { outcome: { status: 302 }, ...(choose && { choose }) };
    },
  });
  return runCase(testCase, makeContext(adapter, []));
}

const OPENED_REVIEW = (decision: SelectionDecision) => async (): Promise<OwnerSelectionResult> => ({
  review: {
    shown: { streams: [], clientId: CLIENT, purposeCode: PURPOSE_CODE, purposeDescription: PURPOSE_DESCRIPTION },
    approve: async () => decision,
  } as never,
});

it("a redirected invalid request fails when the owner's approval issues a grant for it", async () => {
  const result = await redirectedInvalid(
    OPENED_REVIEW({
      outcome: { status: 200, body: { code: "issued" } },
      issuance: [{ phase: "approved", grant: { grant_id: "issued-for-invalid" } }],
    })
  );
  assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
  assert.ok(legacyDetail(result).includes("issued a correlated grant"), legacyDetail(result));
});

it("a redirected invalid request passes when the final answer is invalid_authorization_details", async () => {
  const result = await redirectedInvalid(async () => ({
    refusal: { outcome: { status: 400, errorCode: "invalid_authorization_details" } },
  }));
  assert.equal(legacyOutcomeName(result.outcome), "pass", legacyDetail(result));
});

it("a redirected invalid request refused with a different error fails as a wrong refusal, not for reaching review", async () => {
  const result = await redirectedInvalid(async () => ({
    refusal: { outcome: { status: 400, errorCode: "access_denied" } },
  }));
  assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
  assert.ok(legacyDetail(result).includes("terminal answer was access_denied"), legacyDetail(result));
  assert.ok(!legacyDetail(result).includes("reached owner review"), legacyDetail(result));
});

// RFC 6749 §4.1.2.1: temporarily_unavailable and server_error are the redirect form of 503 and 500. They describe the server's
// state, not the request, so a final answer that carries one neither accepts nor refuses it.
for (const error of ["temporarily_unavailable", "server_error"]) {
  it(`a redirected invalid request whose final answer is ${error} decides nothing`, async () => {
    const result = await redirectedInvalid(async () => ({
      refusal: { outcome: { status: 400, errorCode: error } },
    }));
    assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
  });
}

it("a redirected invalid request that cannot be followed is Not verified", async () => {
  const result = await redirectedInvalid();
  assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
});

for (const slug of ["date-time-range-shape", "instant-time-range-shape"]) {
  it(`AS-27/${slug} does not credit a refusal caused by a missing minimum`, async () => {
    const testCase = SELECTION_REQUEST_SHAPE_CASES.find(({ caseId }) => caseId.endsWith(`/${slug}`));
    assert.ok(testCase);
    const adapter: TargetAdapter = new SelfTestAdapter();
    const normal = fixture();
    // A product that wrongly requires a minimum: every request without one is refused, valid ones included.
    adapter.selectionFixture = async () => ({
      ...normal,
      submit: async (details, options) => {
        const [request] = details as readonly { streams: readonly { minimum?: unknown }[] }[];
        return request?.streams.every((stream) => stream.minimum !== undefined)
          ? normal.submit(details, options)
          : { outcome: INVALID };
      },
    });
    const result = await runCase(testCase, makeContext(adapter, []));
    assert.notEqual(legacyOutcomeName(result.outcome), "pass", legacyDetail(result));
  });
}

it("the leap-second case passes when the owner's review refuses :60, and fails when it issues", async () => {
  const testCase = SELECTION_RESOLUTION_CASES.find(({ caseId }) =>
    caseId.endsWith("/ordinary-bounds-accept-lowercase-and-actual-leap-second")
  );
  assert.ok(testCase);
  const adapter: TargetAdapter = new SelfTestAdapter();
  const normal = fixture("uppercase-bounds");
  const deferred = (answer: SelectionOutcome) => ({
    ...normal,
    submit: async (details: readonly unknown[], options?: Parameters<typeof normal.submit>[1]) => {
      const text = JSON.stringify(details);
      return text.includes("2016-12-31t00:59:60") || text.includes("2017-01-01t00:58:60")
        ? { outcome: STAGED, choose: async () => ({ refusal: { outcome: answer } }) }
        : normal.submit(details, options);
    },
  });
  adapter.selectionFixture = async () => deferred(INVALID) as unknown as SelectionFixture;
  const refused = await runCase(testCase, makeContext(adapter, []));
  assert.equal(legacyOutcomeName(refused.outcome), "pass", legacyDetail(refused));
  adapter.selectionFixture = async () =>
    deferred({
      status: 200,
      body: { authorization_details: [{ type: "data_access" }] },
    }) as unknown as SelectionFixture;
  const issued = await runCase(testCase, makeContext(adapter, []));
  assert.equal(legacyOutcomeName(issued.outcome), "fail", legacyDetail(issued));
});

it("AS-28 instant review passes on the review, artifact, revision and grant when no retained consent read is served", async () => {
  const caseUnderTest = resolutionCase("instant-review-and-artifact-preserve-exact-boundaries");
  for (const defect of [undefined, "unread-retained-evidence"]) {
    const adapter: TargetAdapter = new SelfTestAdapter();
    adapter.selectionFixture = async () => fixture(defect);
    // biome-ignore lint/performance/noAwaitInLoops: Each run uses its own consent fixture.
    const result = await runCase(caseUnderTest, makeContext(adapter, []));
    assert.equal(legacyOutcomeName(result.outcome), "pass", `${defect}: ${legacyDetail(result)}`);
  }
});

it("AS-28 instant review still fails a differing instant on the grant or on a retained read that is served", async () => {
  const caseUnderTest = resolutionCase("instant-review-and-artifact-preserve-exact-boundaries");
  for (const defect of ["round-bound", "change-retained-instant-until"]) {
    const adapter: TargetAdapter = new SelfTestAdapter();
    adapter.selectionFixture = async () => fixture(defect);
    // biome-ignore lint/performance/noAwaitInLoops: Each run uses its own consent fixture.
    const result = await runCase(caseUnderTest, makeContext(adapter, []));
    assert.equal(legacyOutcomeName(result.outcome), "fail", `${defect}: ${legacyDetail(result)}`);
  }
});
