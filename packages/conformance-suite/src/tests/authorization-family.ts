// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { isDeepStrictEqual } from "node:util";
import { decidingRun } from "../harness/case-exchanges.ts";
import type { StopOutcome } from "../harness/case-stop.ts";
import { stop, stopOutcomeOf } from "../harness/case-stop.ts";
import type { Detail } from "../harness/client-selection.ts";
import { DATA_ACCESS, LIFECYCLE_RECOVERY } from "../harness/client-selection.ts";
import { FIXTURE_AS_PATHS } from "../harness/evidence-routes.ts";
import type { AuthorizationFamily } from "../harness/families/authorization.ts";
import { isProductAnswerNonDecision, ProductAnswer } from "../harness/product-answer.ts";
import type { FamilyCase } from "../harness/runner.ts";
import { SELECTION_FIXTURE as FIXTURE } from "../harness/selection-fixture.ts";
import type { AssertionOutcome, AssessedAssertion } from "../report/result.ts";
import { INPUT, reason } from "../report/verdict.ts";
import { requirementRecord, requirementRecords } from "../requirements/records/index.ts";
import { AUTHORIZATION_ADMISSION_CASES } from "./authorization-family-admission.ts";
import { CLIENT_VIEW_CASE } from "./authorization-family-client-view.ts";
import { AUTHORIZATION_GRANT_CASES, issue, measureIneligibleStreams } from "./authorization-family-grants.ts";
import { AUTHORIZATION_REPRESENTATIVE_GRANTOR_CASES } from "./authorization-family-representative-grantors.ts";
import { AUTHORIZATION_PUSHED_REQUEST_CASES } from "./authorization-family-pushed-requests.ts";
import { AUTHORIZATION_REVIEW_CASES } from "./authorization-family-review.ts";
import type { Sent } from "./authorization-family-support.ts";
import {
  ACCEPTANCE_INPUT,
  acceptanceOutcome,
  combineOutcomes,
  decideSentRefusals,
  deferralOutcome,
  defineAuthorizationCase,
  citingMetadata,
  discovery,
  entryPointsOf,
  exchangeEvidence,
  issuerBoundMetadata,
  nonDecision,
  oauth,
  observeDeferral,
  observed,
  openedOf,
  plain,
  record,
  refusalDescription,
  refusalOutcome,
  requireDecision,
  requiredObservation,
  selection,
  sendOn,
  shapeCase,
  text,
  withAcceptanceScope,
  withExchangeEvidence,
} from "./authorization-family-support.ts";
import {
  PROCESSING_ABSENCE_RECORDS,
  processingAbsenceOutcomes,
  UNREGISTERED_PROCESSING_PERMISSION,
} from "./authorization-profile-absence.ts";
import { judged } from "./case-judgements.ts";
import { renderedConsentText } from "./consent-artifact.ts";
import { isRegisteredProcessingPermission } from "./processing-profiles.ts";
import { isErrorCode } from "./public-refusal-answer.ts";
import { retainedPresetName, retainedViewName } from "./retained-selection-names.ts";
import { DATE_RANGE, INSTANT_RANGE, ORDINARY_INSTANT_RANGE, PURPOSE_DESCRIPTION } from "./selection-request-shape.ts";

// One hour wide, with sub-millisecond digits on both bounds: Core 1202 forbids rounding a bound, and Core 1508 compares
// date-times at their stated precision, so this range is valid and must reach approval with its digits intact.
const SUB_MILLISECOND_HOUR_RANGE = {
  since: "2026-01-01T00:00:00.123456789Z",
  until: "2026-01-01T01:00:00.123456789Z",
};

const AS_27F_RECORDS = [
  "AS-27f",
  "AS-27e",
  "7-1402-4",
  "7-1402-5",
  "7-1402-6",
  "7-1402-7",
  "6.R1202-5",
  "6.R1262-4",
] as const;

/**
 * Issue a grant for a request whose bounds Core accepts (date bounds on a date field, date-time bounds compared at
 * their full stated precision, Core 1508). The owner's page refusing to approve it, or answering 4xx to it, is the
 * product's refusal of a step Core requires, so it fails. Only an answer that decides nothing (408, 429, 5xx, no
 * answer) stays undecided.
 */
async function issueBounded(family: AuthorizationFamily, detail: Detail) {
  const refused = (what: string): { refusal: AssertionOutcome } => ({
    refusal: observed(
      "The owner's decision on a request with Core-valid time bounds",
      false,
      "",
      `${what} Core 1508 compares date-time instants at their full stated precision, so a request with these bounds is valid.`
    ),
  });
  try {
    const result = await issue(family, detail);
    const error = result.query?.get("error");
    if (!result.issued && error) {
      return refused(`The owner's decision on the Core-valid request ended in the refusal ${error}.`);
    }
    return result;
  } catch (error) {
    // The owner's page itself would not offer Approve for the request. A page that refuses is the product's own answer.
    const stopped = stopOutcomeOf(error);
    if (
      stopped?.outcome === "not-run" &&
      stopped.reason.code === "control:owner-decision.page" &&
      stopped.reason.text.startsWith("The owner page disabled Approve")
    ) {
      return refused(stopped.reason.text.replace(/ \(https?:\/\/\S+\)$/u, ""));
    }
    if (
      error instanceof ProductAnswer &&
      error.member === "authorization.review" &&
      error.status >= 400 &&
      error.status < 500 &&
      !isProductAnswerNonDecision(error.status)
    ) {
      return refused(
        `The owner's review answered HTTP ${error.status}${error.errorCode ? ` ${error.errorCode}` : ""} and offered no approval of the request.`
      );
    }
    throw error;
  }
}

const RENDERED_PURPOSE_REVIEW =
  "The rendered final owner review (the page the owner sees) for the request with a purpose outside Appendix A";

/** The grant_id of a grant the target issued to this client through owner review, or what it did not supply to issue one. */
async function heldGrantOf(
  family: AuthorizationFamily
): Promise<{ readonly id: string } | { readonly missing: StopOutcome }> {
  try {
    const id = text((await issue(family, selection())).grant.grant_id);
    return id === undefined
      ? { missing: stop.fixture("issued-grant-observation", "An issued grant with a grant_id").outcome }
      : { id };
  } catch (error) {
    const diagnostic = stopOutcomeOf(error);
    if (diagnostic) {
      return { missing: diagnostic };
    }
    throw error;
  }
}

/**
 * Core 2515 item 2: selections resolve against one retained SourceDeclaration snapshot. One approval is read through the
 * target's ordinary routes for what the review resolved against and what the grant's retained consent evidence recorded.
 */
async function snapshotOutcome(family: AuthorizationFamily): Promise<AssertionOutcome> {
  const source = "One approved grant, its review and its retained consent evidence";
  if (!family.declarationSnapshots) {
    return {
      outcome: "not-run" as const,
      reason: reason.fixture(
        "declaration-snapshots",
        "A read of the retained declaration snapshot that the approval's review resolved against and that its grant recorded, through the target's ordinary routes (Core 2515)"
      ),
    };
  }
  const issued = await issue(family, selection());
  const grantId = text(issued.grant.grant_id);
  requiredObservation(
    grantId !== undefined && issued.review.revision.length > 0,
    reason.fixture("issued-grant-observation", "The grant the approval issued, and the review digest the owner approved")
  );
  const evidence = await decidingRun(async () => (await family.declarationSnapshots?.(grantId ?? "", issued.review.revision)) ?? null);
  if (evidence === null) {
    return {
      outcome: "not-run" as const,
      reason: reason.fixture(
        "declaration-snapshots",
        "The retained consent evidence of the approved grant, readable through the target's owner routes"
      ),
    };
  }
  const { grant, resolution } = evidence;
  if (resolution.version === null) {
    return {
      outcome: "not-run" as const,
      reason: reason.fixture(
        "declaration-snapshots",
        "The declaration version the owner's review resolved against, observed on the review that was approved"
      ),
    };
  }
  const same =
    grant.version === resolution.version &&
    grant.reviewDigest === resolution.reviewDigest &&
    resolution.reviewDigest === issued.review.revision;
  return observed(
    source,
    same,
    `The review resolved against declaration version ${resolution.version} and the grant retained version ${grant.version} (digest ${grant.digest}) under the same review digest.`,
    `The review resolved against declaration version ${resolution.version} (review digest ${resolution.reviewDigest}) but the grant retained version ${grant.version} (review digest ${grant.reviewDigest}); the approved review digest was ${issued.review.revision}.`
  );
}

/**
 * Core 2515 item 2: within the owner's review, an optional stream that cannot be approved is left out, and a required one
 * ends in the same `access_denied` an ordinary refusal does. The stream is made ineligible from the request side, as AS-53 does.
 */
async function ineligibleStreamOutcome(family: AuthorizationFamily): Promise<AssertionOutcome> {
  const { armResults, armsEvidence, comparedFields, ordinaryStable, ordinaryUnstableBecause, primary } = await measureIneligibleStreams(family);
  const source = `Owner reviews of requests whose optional, then required, stream has no eligible instance ${armsEvidence}`;
  if (!(primary?.omitted === true && primary.denied === true))
    return observed(
      source,
      false,
      "",
      "Inside the owner's review the optional stream was not left out, or the required stream's refusal was not access_denied."
    );
  // Indistinguishable and without private diagnostics: the answer that ends the client's transaction reads the same as
  // the owner's ordinary decline of an eligible request.
  // Every arm that ended in access_denied is compared, not only the first: a diagnostic on either arm is one the client reads.
  if (!ordinaryStable)
    return {
      outcome: "inconclusive" as const,
      reason: reason.rerun(`No ordinary refusal stood still to compare with: ${ordinaryUnstableBecause}.`),
    };
  const denied = armResults.filter(({ denied }) => denied);
  const unread = denied.filter(({ differsIn }) => differsIn === undefined);
  // Field names only: the values compared stay in the exchanges the case recorded.
  const differing = denied.filter(({ differsIn }) => differsIn !== undefined && differsIn.length > 0);
  if (differing.length === 0 && unread.length > 0)
    return {
      outcome: "inconclusive" as const,
      reason: reason.rerun(
        `The answer that ended the refused transaction could not be read in full (${unread.map(({ arm }) => arm.label).join("; ")}), so it was not compared.`
      ),
    };
  return observed(
    source,
    differing.length === 0,
    `The optional stream was left out of the issued grant, and the required stream's refusal ended as access_denied in an answer the client reads exactly as an ordinary decline on every arm, compared field by field (${comparedFields.join(", ")}; the Location character for character, with the sent state exactly once and no code; a Date, traceparent, cf-ray or request-id header of its specified form not compared; headers as the fetch API presents them, so wire order and repeated raw fields are not observed).`,
    `The required stream's refusal was access_denied but the answer the client reads differed from an ordinary decline: ${differing.map(({ arm, differsIn }) => `${arm.label} differed in ${(differsIn ?? []).join(", ")}`).join("; ")}.`
  );
}

const ordinary = [selection()];
const ordinaryAndPreset = async (family: AuthorizationFamily) => [
  ordinary,
  [selection({ streams: undefined, selection_preset: await retainedPresetName(family) })],
];
const timed = (time_range: unknown, stream: Detail = plain) => [selection({ streams: [{ ...stream, time_range }] })];
const instant = { name: FIXTURE.dateTime, fields: [FIXTURE.instantField] };
const externalPurpose = "https://client.conformance.invalid/purposes/reading-list";
const resource = { ...plain, resources: ["synthetic-record"] };
// The same stream as the date-bounded one, but its schema declares no consent_time_field (FIXTURE.optional).
const timeless = { name: FIXTURE.optional, fields: [FIXTURE.minimum] };
const processing = "https://pdpp.dev/processing/ai_training";
// A release permission the AS does not support (Core O7): the request for it must be refused, not granted ordinarily.
const unsupportedRelease = "https://pdpp.dev/processing/unsupported-release";
const WHITESPACE_RUN = /\s+/gu;
const TRAILING_SLASH = /\/$/u;
const DATE_BOUND = /^\d{4}-\d{2}-\d{2}$/u;
const INSTANT_BOUND = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?<fraction>\.\d+)?(?<zone>Z|[+-]\d{2}:\d{2})$/u;
/** Core 7-1402-7: a bound has the type of its time_constraint, in the form that type names. */
const boundMatches = (bound: unknown, type: unknown) =>
  typeof bound === "string" && (type === "date" ? DATE_BOUND.test(bound) : INSTANT_BOUND.test(bound));
const REGISTRY_PURPOSE_REFUSAL =
  /\b(?:purpose(?:_code| code)?\b[^.!?]*\b(?:not listed|not registered|not recognized|not in)\b[^.!?]*\b(?:Appendix A|purpose registry))\b/iu;

/**
 * Core 1806: an AS refuses a recovery that names a grant it never issued to this client, so a recovery request that shows
 * support names a grant this client holds. It is finished like any request, and a correlated code ends it. Without a held
 * grant the acceptance leg is Not verified, and the target is the one to supply it.
 */
async function recoveryAcceptance(
  family: AuthorizationFamily,
  held: Awaited<ReturnType<typeof heldGrantOf>>,
  sendEach: (details: readonly unknown[]) => Promise<readonly Sent[]>
): Promise<{ readonly outcome: AssertionOutcome; readonly responses: readonly Response[] }> {
  if ("missing" in held) {
    return {
      outcome: {
        ...held.missing,
        reason: {
          ...held.missing.reason,
          text: `A grant the target issued to the client, to name in a lifecycle recovery request: ${held.missing.reason.text}`,
        },
      } as StopOutcome,
      responses: [],
    };
  }
  return await acceptanceOutcome(
    family,
    await sendEach([{ type: LIFECYCLE_RECOVERY, grant_ids: [held.id] }]),
    "RFC 8414 metadata and authorization requests",
    "a recovery request naming a grant this client holds"
  );
}

/**
 * AS-33 and 7.22-1 (Core 1804, 1806). `recovery` is set exactly when the AS advertises the lifecycle type. Support is the
 * recovery request for a held grant finishing in a code; AS-33 adds that the data-access type is advertised and that an
 * unknown type and a misplaced member are each refused. A leg the target left undecided is Not verified; a Fail on another
 * leg still stands (combineOutcomes).
 */
async function recoveryVerdicts(
  recovery: Awaited<ReturnType<typeof recoveryAcceptance>> | undefined,
  advertisesDataAccess: boolean,
  unknownTypes: AssertionOutcome,
  unknownResponses: readonly Response[]
): Promise<Record<"7.22-1" | "AS-33", AssertionOutcome>> {
  const source = "RFC 8414 metadata and authorization requests";
  if (!recovery) {
    return {
      "AS-33": observed(
        source,
        false,
        "",
        "The advertised Core types or the corresponding request validation did not match."
      ),
      "7.22-1": observed(
        source,
        false,
        "",
        "The grant-lifecycle type was not advertised, or a recovery request of that type was refused."
      ),
    };
  }
  const supported = withExchangeEvidence(recovery.outcome, await exchangeEvidence(...recovery.responses));
  if (!advertisesDataAccess) {
    return {
      "AS-33": observed(
        source,
        false,
        "",
        "The advertised Core types or the corresponding request validation did not match."
      ),
      "7.22-1": supported,
    };
  }
  return {
    "AS-33": withExchangeEvidence(
      combineOutcomes([recovery.outcome, unknownTypes]),
      await exchangeEvidence(...recovery.responses, ...unknownResponses)
    ),
    "7.22-1": supported,
  };
}

/**
 * Core O7: discovery does not advertise an unsupported release permission. Each advertised value is requested and finished
 * with the owner approving it; a value the AS finally refuses, or the reserved identifier of 6.9, is an advertised
 * unsupported value.
 */
async function advertisedPermissionOutcome(
  family: AuthorizationFamily,
  advertised: readonly string[],
  sendEach: (details: readonly unknown[]) => Promise<readonly Sent[]>
): Promise<{ readonly outcome: AssertionOutcome; readonly responses: readonly Response[] }> {
  const source = "RFC 8414 metadata and authorization requests";
  if (advertised.includes(processing)) {
    return {
      outcome: observed(
        source,
        false,
        "",
        "The metadata advertises a processing permission that the AS refuses or reserves."
      ),
      responses: [],
    };
  }
  if (advertised.length === 0) {
    return {
      outcome: observed(source, true, "The metadata advertises no processing permission, so none is unsupported.", ""),
      responses: [],
    };
  }
  const sent = await Promise.all(
    advertised.map((permission) => sendEach([selection({ processing_permissions: [permission] })]))
  );
  return acceptanceOutcome(family, sent.flat(), source, "a request for an advertised processing permission");
}

/** An owner-interaction answer: an error that belongs at the authorization endpoint, never at the pushed-request endpoint. */
const OWNER_INTERACTION_ERRORS: ReadonlySet<string> = new Set([
  "account_selection_required",
  "consent_required",
  "interaction_required",
  "login_required",
]);

type PushedAnswer = { readonly kind: "conforms" } | { readonly detail: string; readonly kind: "defect" | "undecided" };

/**
 * What one answer from the pushed-request endpoint shows (RFC 9126 §2.2, §2.3; Core 1232). The endpoint answers 201 with a
 * request_uri and expires_in, or with an error: a redirect, a 200 or a 204 is neither, and an owner-interaction error
 * belongs at the authorization endpoint. A rate limit, a timeout or a server error decides nothing.
 */
async function pushedAnswer(response: Response): Promise<PushedAnswer> {
  const { status } = response;
  if (nonDecision(response)) {
    return { kind: "undecided", detail: `HTTP ${status} is not a decision` };
  }
  if (status === 201) {
    const body = record(
      await response
        .clone()
        .json()
        .catch(() => undefined)
    );
    return typeof body.request_uri === "string" &&
      body.request_uri.length > 0 &&
      typeof body.expires_in === "number" &&
      body.expires_in > 0
      ? { kind: "conforms" }
      : { kind: "defect", detail: "HTTP 201 without a request_uri and an expires_in, which RFC 9126 §2.2 requires" };
  }
  if (status >= 200 && status < 400) {
    return {
      kind: "defect",
      detail: `HTTP ${status}${response.headers.has("location") ? " with a Location" : ""}, where RFC 9126 §2.2 requires 201 with a request_uri, or an error; a redirect to sign-in is an owner-interaction answer at that endpoint (Core 1232)`,
    };
  }
  const { error } = record(
    await response
      .clone()
      .json()
      .catch(() => undefined)
  );
  if (typeof error !== "string" || !isErrorCode(error)) {
    return { kind: "undecided", detail: `HTTP ${status} without an OAuth error` };
  }
  return OWNER_INTERACTION_ERRORS.has(error)
    ? {
        kind: "defect",
        detail: `HTTP ${status} ${error}, an owner-interaction error at the pushed-request endpoint (Core 1232)`,
      }
    : { kind: "conforms" };
}

/**
 * Core 6.12-25: the pushed-request endpoint answers by the binding's validation and response rules, with no
 * owner-interaction error. A valid request and a publicly invalid one are each pushed; a pushed request may defer its
 * checks to the authorization endpoint (RFC 9126 §2.1), so 201 and an error both conform.
 */
const pushedRequestBinding = defineAuthorizationCase(["6.12-25"], "pushed-request-binding-answers", async (family) => {
  const client = await oauth(family);
  const source = "OAuth pushed authorization request endpoint (POST)";
  if (!client.pushedRequests) {
    const { trigger } = requirementRecord("6.12-25");
    return trigger.kind === "unconditional"
      ? observed(source, true, "No pushed-request endpoint is advertised.", "")
      : {
          outcome: "not-applicable",
          condition: { coreLine: trigger.coreLine, condition: trigger.condition },
          evidence: [
            {
              source: "RFC 8414 metadata",
              observation: "The metadata advertises no pushed_authorization_request_endpoint.",
            },
          ],
        };
  }
  const entry = { name: "pushed authorization request", viaPar: true };
  const sent = await Promise.all(
    [[selection()], [{ type: "https://client.conformance.invalid/pushed-binding-probe" }]].map((details) =>
      sendOn(client, entry, details)
    )
  );
  const answers = await Promise.all(sent.map(({ response }) => pushedAnswer(response)));
  const defects = answers.flatMap((answer) => (answer.kind === "defect" ? [answer.detail] : []));
  const undecided = answers.flatMap((answer) => (answer.kind === "undecided" ? [answer.detail] : []));
  if (defects.length > 0) {
    return withExchangeEvidence(
      observed(source, false, "", `The pushed-request endpoint answered: ${defects.join("; ")}.`),
      await exchangeEvidence(...sent.map(({ response }) => response))
    );
  }
  if (undecided.length > 0) {
    return {
      outcome: "inconclusive" as const,
      reason: reason.rerun(
        `A decision from the pushed-request endpoint on a valid and a publicly invalid request: ${undecided.join("; ")}`
      ),
    };
  }
  return withExchangeEvidence(
    observed(
      source,
      true,
      "A valid and a publicly invalid pushed request were each answered with a 201 and a request_uri or an OAuth error, and none with an owner-interaction answer.",
      ""
    ),
    await exchangeEvidence(...sent.map(({ response }) => response))
  );
});

const publicRegistration = defineAuthorizationCase(
  ["6.R1041-1"],
  "public-client-discovery-matches-registration-inventory",
  async (family) => {
    const response = await family.request(new Request(family.metadataUrl));
    requireDecision(response.status === 200, "The issuer's public RFC 8414 discovery reply");
    const document = record(await response.json().catch(() => undefined));
    const issuer = typeof document.issuer === "string" ? URL.parse(document.issuer) : null;
    const issuerPath = issuer?.pathname.replace(TRAILING_SLASH, "");
    requiredObservation(
      issuer && new URL(FIXTURE_AS_PATHS.metadata + issuerPath, issuer).href === family.metadataUrl,
      reason.fixture("issuer-metadata-binding", "RFC 8414 metadata attributable to the assessed issuer")
    );
    const modes = document.pdpp_registration_modes_supported;
    if (
      (modes === undefined ||
        (Array.isArray(modes) &&
          modes.every((mode) => typeof mode === "string" && mode.length > 0) &&
          !modes.includes("pre_registered_public"))) &&
      (document.pdpp_pre_registered_public_clients === undefined ||
        (Array.isArray(document.pdpp_pre_registered_public_clients) &&
          document.pdpp_pre_registered_public_clients.length === 0))
    ) {
      // Core 1039-1041 bind only entries of the published field, which the reference publishes when the metadata
      // advertises the mode. The issuer-bound metadata does not advertise it and publishes no entry, so the duty
      // has nothing to bind; no registry read is needed.
      const { trigger } = requirementRecord("6.R1041-1");
      if (trigger.kind === "core-condition") {
        return {
          outcome: "not-applicable",
          condition: { coreLine: trigger.coreLine, condition: trigger.condition },
          evidence: [
            {
              source: family.metadataUrl,
              observation:
                "The issuer-bound RFC 8414 metadata does not advertise pre_registered_public in pdpp_registration_modes_supported and publishes no pdpp_pre_registered_public_clients entry.",
            },
          ],
        };
      }
    }
    const inventory = requiredObservation(
      family.publicRegistrationInventory,
      reason.control(
        "publicRegistrationInventory",
        "An independently classified client registration inventory with synthetic private values"
      )
    );
    const { clients, privateValues } = requiredObservation(
      await inventory(),
      reason.fixture("classified-client-registration", "The target's classified client registration inventory")
    );
    const byId = new Map(clients.map((client) => [client.id, client]));
    requiredObservation(
      byId.size === clients.length &&
        new Set(clients.map(({ kind }) => kind)).size === 4 &&
        privateValues.length > 0 &&
        privateValues.every((value) => value.length > 0),
      reason.fixture(
        "classified-client-registration",
        "Separate public pre-registration, dynamic, owner-scoped and private registration controls with private values"
      )
    );
    const entries = document.pdpp_pre_registered_public_clients;
    requiredObservation(
      entries !== undefined,
      reason.input("capability:pre-registered-public", "Public metadata publishing the pre-registered client field")
    );
    const rows = Array.isArray(entries) ? entries.map(record) : [];
    const source = family.metadataUrl;
    const hasPrivateValue = privateValues.some((value) =>
      rows.some((entry) => Object.values(entry).some((member) => typeof member === "string" && member.includes(value)))
    );
    const allowedKeys = ["client_id", "client_name", "token_endpoint_auth_method"];
    const malformed =
      !Array.isArray(entries) ||
      rows.some((entry) => allowedKeys.some((key) => !text(entry[key])));
    const classified = rows.map((entry) => byId.get(String(entry.client_id)));
    const publishedPrivateClient = classified.some((client) => client && client.kind !== "pre-registered-public");
    if (hasPrivateValue || malformed || publishedPrivateClient) {
      return observed(
        source,
        false,
        "",
        "Public client discovery carries a non-public entry or private registration material."
      );
    }
    requiredObservation(
      classified.length > 0 && classified.every((client) => client?.kind === "pre-registered-public"),
      reason.fixture(
        "classified-client-registration",
        "Independent classification of each advertised client and a discovered public pre-registered control"
      )
    );
    return observed(
      source,
      true,
      "Every discovered client matches a public pre-registration. The dynamic, owner-scoped and private controls and private values are absent.",
      ""
    );
  }
);

/** An issued time constraint must witness the exact bounds the fixture supplied. */
export function preservesRequestedBounds(
  issued: Readonly<Record<string, unknown>>,
  requested: Readonly<Record<string, string>>
): boolean {
  return Object.keys(requested).length > 0 &&
    ["since", "until"].every((bound) => issued[bound] === requested[bound]);
}

export const AUTHORIZATION_CASES: readonly FamilyCase<"authorization">[] = [
  publicRegistration,
  pushedRequestBinding,
  shapeCase(
    // Core 8.4-3 (unknown detail types are rejected) is the same probe: an unsupported type inside the envelope. The probe
    // is one entry, like the control, so a refusal of it cannot be a refusal of "more than one entry". No valid
    // two-entry control exists to separate those: Core 1333 has the AS reject a request with more than one data-access
    // element, and Core 1804 has a recovery request carry no other detail.
    ["AS-1", "8.4-3"],
    "rar-envelope",
    [ordinary],
    [[{ type: "https://client.conformance.invalid/unknown-type" }]],
    { "AS-1": [], "8.4-3": [0] },
    "AS-1"
  ),
  shapeCase(
    ["AS-2a", "AS-2b", "AS-2c", "AS-2d", "6.12-3"],
    "public-capabilities",
    ordinaryAndPreset,
    [
      [selection({ streams: [{ ...plain, name: "undeclared" }] })],
      [selection({ streams: [{ ...plain, fields: ["undeclared"] }] })],
      [selection({ streams: undefined, selection_preset: "undeclared" })],
      // Public invalidity in the request's own grammar: an empty field list (Core 1185). No declaration is needed to refuse it.
      [selection({ streams: [{ ...plain, fields: [] }] })],
      // Core 1222 names the other public invalidities: unknown members (on the detail and on a stream entry) and invalid
      // value grammar (an access mode outside the closed set). None needs a declaration to refuse.
      [selection({ fixture_unknown: true })],
      [selection({ streams: [{ ...plain, fixture_unknown: true }] })],
      [selection({ access_mode: "fixture-unsupported-mode" })],
    ],
    {
      // Requests 3-6 are public validation. The first three are invalid only through the source declaration, whose
      // acceptance is private owner state under per-owner acceptance: they are AS-2c's evidence, not AS-2a's.
      "AS-2a": [0, 1, 2, 3, 4, 5, 6],
      "AS-2c": [0, 1, 2],
      // Core 1218: the AS preserves the binding's error for a public failure before owner authentication. Only the request
      // that is invalid in its own grammar (the empty field list) is a public failure; it is refused as invalid_authorization_details.
      "6.12-3": [3],
    },
    undefined,
    // Each probe needs the source declaration to be invalid: an undeclared stream, field and preset (Core 2515). Each is
    // matched with the valid control that names a declared one. Under per-owner acceptance they are private-eligibility
    // probes, not public validation, so AS-2a (Core 2515's public-invalidity sentence) takes no evidence from them and
    // reads the empty field list instead; AS-2c reads the private-eligibility probes.
    [
      { probe: 0, control: 0 },
      { probe: 1, control: 0 },
      { probe: 2, control: 1 },
    ],
    ["AS-2a", "6.12-3"],
    async (family) => ({
      "AS-2b": await snapshotOutcome(family),
      "AS-2d": await ineligibleStreamOutcome(family),
    })
  ),
  shapeCase(
    ["AS-5a", "AS-5b", "AS-5c"],
    "one-selection-form",
    // The records judge the refusal of a request with both or neither selection form and of malformed stream lists. The
    // valid control is an ordinary selection: a preset control would stop every record here on the product's refusal of
    // a preset, which is 6.13-1's to decide, not a fact about this request's shape (Core 2518).
    async () => [ordinary],
    async (family) => [
      [selection({ selection_preset: await retainedPresetName(family) })],
      [selection({ streams: undefined })],
      [selection({ streams: [{ name: FIXTURE.stream }] })],
      [selection({ streams: [{ ...plain, fields: [] }] })],
    ],
    {
      "AS-5a": [0, 1],
      "AS-5b": [0, 1],
      "AS-5c": [0, 1, 2, 3],
    }
  ),
  // One pushed transcript: a valid control, then one invalid stream list per record. Each record is judged by its own
  // probe, so a server that accepts one invalid shape fails only the record that shape contradicts.
  shapeCase(
    ["6.R1206-1", "6.R1206-2", "6.R1210-1", "6.R1187-1"],
    "stream-request-shape",
    // The records judge only how a stream list is shaped, so the valid control is an ordinary selection. A preset control
    // would stop every record here on the product's refusal of a preset, which is 6.13-1's to decide.
    async () => [ordinary],
    async (family) => [
      [selection({ streams: [{ name: "*", fields: ["*"] }, plain] })],
      [selection({ streams: [plain, plain] })],
      [selection({ streams: [{ name: FIXTURE.stream }] })],
      [selection({ streams: [{ ...plain, view: await retainedViewName(family, FIXTURE.stream, [FIXTURE.minimum]) }] })],
    ],
    { "6.R1206-1": [0], "6.R1206-2": [1], "6.R1210-1": [2], "6.R1187-1": [3] }
  ),
  {
    ...defineAuthorizationCase(
      ["AS-6a", "AS-6b", "6.R1090-4", "6.R1090-5a", "6.R1090-5b", "6.R1090-6", "6.R1091-2", "SA-1", "SA-1b"],
      "extension-purpose",
      async (family) => {
        const client = await oauth(family);
        const entries = entryPointsOf(client);
        const sendEach = (details: readonly unknown[]) =>
          Promise.all(entries.map((entry) => sendOn(client, entry, details)));
        const sentComplete = await sendEach([
          selection({ purpose_code: externalPurpose, purpose_description: PURPOSE_DESCRIPTION }),
        ]);
        const sentMissing = await sendEach([selection({ purpose_code: externalPurpose })]);
        // The complete purpose is judged by its final answer: the owner approves it and the AS issues a code, or does not.
        const accepting = await acceptanceOutcome(
          family,
          sentComplete,
          "Authorization request for a purpose outside Appendix A",
          "the complete request for a purpose outside Appendix A",
          // Only a refusal that says the registry is why is the defect; any other refusal may be the AS's own policy.
          async (final) =>
            REGISTRY_PURPOSE_REFUSAL.test((await refusalDescription(final, family.client.redirectUri)) ?? "")
        );
        // A review that cannot be obtained limits only what the owner is shown; it does not undo what was observed.
        const primary = sentComplete.find(({ entry }) => entry.viaPar === client.stagesViaPar) ?? sentComplete[0];
        const opened = primary ? await openedOf(family, primary) : undefined;
        const review = opened?.review;
        const reviewMissing = `Authenticated owner review of the complete request${opened ? `: ${opened.said}` : ""}`;
        const { decisions, probeResponses } = await decideSentRefusals(family, sentComplete, [sentMissing]);
        const refusals = refusalOutcome(decisions, [0], "Authorization request that omits the description");
        const shownDescription = review?.shown?.purposeDescription;
        const boundCode = review?.shown?.purposeCode;
        const unobserved = (lacks: string): AssertionOutcome => ({
          outcome: "not-run" as const,
          reason: reason.fixture("rendered-owner-review", lacks),
        });
        // Core 1090 and 1091 say the AS displays the description: the review terms show what the AS holds, and only
        // the rendered page shows what the owner sees. Without the page the display leg is Not verified.
        const renderedHtml = review?.renderedHtml;
        const rendered = (): AssertionOutcome =>
          renderedHtml === undefined
            ? unobserved(RENDERED_PURPOSE_REVIEW)
            : observed(
                "Rendered final owner review of the purpose description",
                // The owner sees text, not source: a description in a hidden field, script, comment or attribute is not shown.
                renderedConsentText(renderedHtml).replaceAll(WHITESPACE_RUN, " ").includes(PURPOSE_DESCRIPTION),
                "The rendered owner review displayed the purpose description the complete request carried.",
                "The rendered owner review did not display the purpose description the complete request carried."
              );
        const display = (): AssertionOutcome => {
          if (shownDescription === undefined) {
            return unobserved(reviewMissing);
          }
          if (shownDescription !== PURPOSE_DESCRIPTION || (boundCode !== undefined && boundCode !== externalPurpose)) {
            return observed(
              "Final owner review of the purpose",
              false,
              "",
              "The owner review misrepresented the complete purpose's description or code."
            );
          }
          if (boundCode === undefined) {
            return unobserved("Owner review purpose_code");
          }
          const shown = rendered();
          return shown.outcome === "pass" ? refusals : shown;
        };
        // The accepted complete purpose decides every record that a purpose outside Appendix A must not defeat:
        // support for absolute-URI codes (6.R1090-4), no rejection solely for an unrecognized code (6.R1090-6, SA-1, SA-1b).
        const acceptedPurpose = withExchangeEvidence(accepting.outcome, await exchangeEvidence(...accepting.responses));
        // Core 6.R1091-2: the owner review displays the purpose description the complete request carried.
        const describedDescription = (): AssertionOutcome =>
          shownDescription === PURPOSE_DESCRIPTION
            ? rendered()
            : observed(
                "Final owner review of the purpose description",
                false,
                "",
                "The owner review did not display the purpose description the complete request carried."
              );
        const displayedDescription = review?.shown === undefined ? unobserved(reviewMissing) : describedDescription();
        // A refusal that was observed wrong stands whether or not the review could be read. The description
        // refusal and its display decide AS-6b and the two Core copies of the same rule (6.R1090-5a, 6.R1090-5b).
        // The owner observation belongs to this exact staged request. A push
        // receipt on its own says nothing about what the owner was shown.
        const refusedEvidence = await exchangeEvidence(...probeResponses.flat());
        const reviewEvidence = await exchangeEvidence(...(opened?.responses ?? []));
        const descriptionRefusal = withExchangeEvidence(
          refusals.outcome === "pass" ? display() : refusals,
          refusals.outcome === "pass" ? [...refusedEvidence, ...reviewEvidence] : refusedEvidence
        );
        return {
          byRecord: {
            "AS-6a": acceptedPurpose,
            "AS-6b": descriptionRefusal,
            "6.R1090-5a": descriptionRefusal,
            "6.R1090-5b": descriptionRefusal,
            "6.R1091-2": withExchangeEvidence(displayedDescription, reviewEvidence),
            "6.R1090-4": acceptedPurpose,
            "6.R1090-6": acceptedPurpose,
            "SA-1": acceptedPurpose,
            "SA-1b": acceptedPurpose,
          },
        };
      }
    ),
    verdict: "per-record" as const,
  },
  {
    ...defineAuthorizationCase(
      ["AS-14a", "AS-14b", "AS-14c", "6.8-1", "6.8-2", "6.8-3", ...PROCESSING_ABSENCE_RECORDS],
      "closed-processing-permissions",
      async (family) => {
        const metadata = await discovery(family);
        const supported = metadata.pdpp_processing_permissions_supported;
        const client = await oauth(family);
        const entries = entryPointsOf(client);
        const sendEach = (details: readonly unknown[]) =>
          Promise.all(entries.map((entry) => sendOn(client, entry, details)));
        const sentControl = await sendEach([selection({ processing_permissions: [] })]);
        const probes = [
          [processing],
          [processing, processing],
          [UNREGISTERED_PROCESSING_PERMISSION],
          ["relative"],
          [55],
          processing,
          null,
        ];
        const sentProbes = await Promise.all(
          probes.map((processing_permissions) => sendEach([selection({ processing_permissions })]))
        );
        // Each probe is its own observation, judged by what the AS finally answers once the owner has approved it: a
        // probe that ends in a code was accepted, one that ends in the required refusal was refused, and a receipt or a
        // sign-in redirect on the way decides nothing (Core 1218; RFC 9126 §2.1).
        const { decisions, controlResponses, probeResponses } = await decideSentRefusals(
          family,
          sentControl,
          sentProbes
        );
        const everyProbe = probes.map((_, index) => index);
        const closed = refusalOutcome(
          decisions,
          everyProbe,
          "Unsupported and malformed processing-permission probes beside an ordinary control"
        );
        const acceptedUnsupported = decisions.probesAccepted.some(Boolean);
        const invalidAdvertisement =
          supported !== undefined &&
          (!Array.isArray(supported) ||
            supported.some((value) => typeof value !== "string" || !isRegisteredProcessingPermission(value)));
        const advertisementScope = "RFC 8414 processing-permission advertisement";
        let advertisement: AssertionOutcome = observed(advertisementScope, true, "No permissions advertised.", "");
        if (invalidAdvertisement) {
          advertisement = observed(
            advertisementScope,
            false,
            "",
            "The AS advertised a malformed or unregistered processing permission."
          );
        } else if (Array.isArray(supported) && supported.length > 0) {
          advertisement = {
            outcome: "not-run" as const,
            reason: reason.input(
              INPUT.capability("processing-permission"),
              "Conformance evidence for the complete defining contract of every advertised permission."
            ),
          };
        }
        const evidence = await exchangeEvidence(...controlResponses, ...probeResponses.flat());
        // No probe was accepted, so none was ignored, substituted or narrowed. An unobserved probe is Not verified;
        // a probe refused with the wrong error does not show a substitution, so it does not decide this record.
        const undecidedProbes = decisions.probesUnanswered.flatMap((detail) =>
          typeof detail === "string" ? [detail] : []
        );
        let noSubstitution: AssertionOutcome;
        if (acceptedUnsupported) {
          noSubstitution = observed(
            "Unsupported processing-permission probes, as final authorization answers",
            false,
            "",
            "The AS accepted a malformed or unsupported processing permission, so it ignored, substituted or narrowed the value or stood an ordinary grant in its place."
          );
        } else if (undecidedProbes.length > 0) {
          noSubstitution = {
            outcome: "inconclusive" as const,
            reason: reason.rerun(
              `The target's final answer to each unsupported-permission probe, including a terminal refusal or correlated issuance: ${undecidedProbes.join("; ")}`
            ),
          };
        } else {
          noSubstitution = observed(
            "Unsupported processing-permission probes, as final authorization answers",
            true,
            "No malformed or unsupported permission detail was accepted, so none was ignored, substituted or narrowed.",
            ""
          );
        }
        return {
          byRecord: {
            "AS-14a": withExchangeEvidence(closed, evidence),
            "AS-14b": advertisement,
            "AS-14c": withExchangeEvidence(
              Array.isArray(supported) && supported.includes(processing)
                ? observed(
                    "RFC 8414 processing-permission advertisement",
                    false,
                    "",
                    "The AS advertised reserved AI training."
                  )
                : closed,
              evidence
            ),
            "6.8-1": withExchangeEvidence(closed, evidence),
            "6.8-2": withExchangeEvidence(noSubstitution, evidence),
            // Core 1144 has two halves, both seen here: what the AS advertises (no unregistered permission, and a
            // non-empty list stays Not run until each advertised permission's contract is observed) and what it grants
            // (no unsupported permission probe ends in a grant). "Advertises nothing" is a reading of the issuer's own
            // metadata object: a reply that did not decode to an object bound to the assessed issuer shows no
            // advertisement at all, so the advertise half is Not run, never a default pass.
            "6.8-3": withExchangeEvidence(
              combineOutcomes([
                issuerBoundMetadata(metadata, family.metadataUrl)
                  ? citingMetadata(advertisement, metadata)
                  : {
                      outcome: "not-run" as const,
                      reason: reason.fixture(
                        "issuer-metadata-binding",
                        "RFC 8414 metadata that decodes to a JSON object whose issuer derives the assessed metadata URL"
                      ),
                    },
                noSubstitution,
              ]),
              evidence
            ),
            ...processingAbsenceOutcomes(metadata, closed.outcome === "pass", evidence),
          },
        };
      }
    ),
    verdict: "per-record" as const,
  },
  shapeCase(
    ["AS-27b", "6.11-16", "6.11-17", "6.R1202-1", "6.11-14"],
    "typed-time-bounds",
    // The last control is the same stream with no time_range: the refusal of the time_range probe below is
    // then the time_range's own doing, not the stream's. A leap-second control is not here: Vana's owner page cannot finish
    // that request (page capture: Approve disabled, "Request could not be completed"), and the dedicated case
    // AS-27/ordinary-bounds-accept-lowercase-and-actual-leap-second sends it and records that answer.
    [
      timed(DATE_RANGE),
      // One hour wide and aligned to the millisecond: Vana's owner page collapses a one-nanosecond window to an empty one, so
      // the valid control uses a window the page can offer (the one-nanosecond window stays as probe 2's wrong-type bound).
      timed(ORDINARY_INSTANT_RANGE, instant),
      [selection({ streams: [timeless] })],
    ],
    [
      timed({}),
      timed({ since: "2026-02-29" }),
      timed(INSTANT_RANGE),
      timed({ since: DATE_RANGE.until, until: DATE_RANGE.since }),
      timed(DATE_RANGE, instant),
      timed({ since: "2026-01-01T25:00:00Z" }, instant),
      timed({ since: ORDINARY_INSTANT_RANGE.until, until: ORDINARY_INSTANT_RANGE.since }, instant),
      timed(DATE_RANGE, timeless),
      // Core 1202 also excludes an empty window with two well-typed equal bounds.
      timed({ since: DATE_RANGE.since, until: DATE_RANGE.since }),
      timed({ since: ORDINARY_INSTANT_RANGE.since, until: ORDINARY_INSTANT_RANGE.since }, instant),
    ],
    {
      "AS-27b": [0, 1, 2, 3, 4, 5, 6, 8, 9],
      // Core 6.11-16: a time_range with neither bound (probe 0).
      "6.11-16": [0],
      // Same sentence as AS-27b (Section 9 restates Core 6.11-17): every invalid bound below is refused.
      "6.11-17": [0, 1, 2, 3, 4, 5, 6, 8, 9],
      // Core 6.R1202-1: a bound of the wrong type for its field (probes 2 and 4), with matching bounds accepted.
      "6.R1202-1": [2, 4],
      // Core 6.11-14: a time_range on a stream with no consent_time_field (probe 7).
      "6.11-14": [7],
    },
    undefined,
    // Probes 2 and 4 are a bound of the wrong type for the field, and probe 7 a time_range on a stream with no
    // consent_time_field. Both need the declaration; the other probes are invalid in their own grammar (Core 2543).
    // Each is matched with the control that has the same shape and bounds of the field's own type, or no time_range.
    [
      { probe: 2, control: 0 },
      { probe: 4, control: 1 },
      // The stream has no time field and its control sends no time_range, so a refusal could be of time_range itself: it is a
      // Fail only beside a valid time_range request (controls 0 and 1) accepted into review.
      { probe: 7, control: 2, capability: { name: "time_range", witnesses: [0, 1] } },
    ]
  ),
  // Core 5.3-7: the AS rejects a grant that requests time_range on a stream without a consent_time_field, and one that
  // requests a selection parameter the stream's declaration does not support. Each half has its own valid control, so a
  // server that refuses every time_range or every `resources` cannot pass.
  {
    ...defineAuthorizationCase(["5.3-7"], "unsupported-selection-parameter", async (family) => {
      const declare = requiredObservation(
        family.controls?.declareFieldsOnlySelection,
        reason.control(
          "controls.declareFieldsOnlySelection",
          "Source declaration control for a stream whose selection supports only fields"
        )
      );
      const { stream, field } = await declare();
      const client = await oauth(family);
      const fieldsOnly = { name: stream, fields: [field] };
      const entries = entryPointsOf(client);
      const sendEach = (details: readonly unknown[]) =>
        Promise.all(entries.map((entry) => sendOn(client, entry, details)));
      const sentControls = await Promise.all(
        [timed(DATE_RANGE), [selection({ streams: [timeless] })], [selection({ streams: [fieldsOnly] })]].map(sendEach)
      );
      const probeDetails = [
        timed(DATE_RANGE, timeless),
        [selection({ streams: [{ ...fieldsOnly, resources: ["synthetic-record"] }] })],
      ];
      const sentProbes = await Promise.all(probeDetails.map(sendEach));
      let controls = sentControls.flat().map(({ response }) => response);
      let probes = sentProbes.map((row) => row.map(({ response }) => response));
      // Both probes are invalid only through the stream's declaration: the time_range needs its consent_time_field and
      // `resources` needs its selection capability. Whose state that acceptance is decides where they are refused.
      const acceptance = requiredObservation(
        family.declarationAcceptance,
        reason.input("declaration-acceptance", ACCEPTANCE_INPUT)
      );
      const source =
        "Selection requests that use time_range on a stream with no consent_time_field and resources on a fields-only stream";
      let verdict: AssertionOutcome;
      let reviewed: readonly Response[] = [];
      if (acceptance.scope === "owner") {
        // Each probe is matched with its own valid request: the time_range with the same untimed stream sent without it
        // (control 1), and `resources` with the same fields-only selection (control 2).
        // Both probes use a capability their control does not, so a client-visible refusal could be a public
        // unsupported-capability refusal (Core 1218, 1222). time_range is witnessed by the valid time_range control (0).
        // The suite sends no valid request that uses `resources`, so it has no independent evidence that the target
        // supports it: a refusal of that probe is never a Fail.
        const capabilities = [
          { name: "time_range", witnesses: sentControls[0] ?? [] },
          { name: "`resources` selection", witnesses: [] },
        ];
        const observations = await Promise.all(
          sentProbes.map((sent, index) =>
            observeDeferral(family, sent, sentControls[index + 1] ?? [], `Request ${index + 1}`, capabilities[index])
          )
        );
        reviewed = observations.flatMap(({ responses }) => responses);
        verdict = deferralOutcome(
          observations.map(({ deferral }) => deferral),
          source,
          acceptance
        );
      } else {
        const observedDecisions = await decideSentRefusals(family, sentControls.flat(), sentProbes);
        controls = [...observedDecisions.controlResponses];
        probes = observedDecisions.probeResponses.map((row) => [...row]);
        verdict = withAcceptanceScope(refusalOutcome(observedDecisions.decisions, [0, 1], source), acceptance);
      }
      return {
        byRecord: {
          "5.3-7": withExchangeEvidence(verdict, await exchangeEvidence(...controls, ...probes.flat(), ...reviewed)),
        },
      };
    }),
    verdict: "per-record" as const,
  },
  {
    ...defineAuthorizationCase(
      AS_27F_RECORDS,
      "time-constraint-type-follows-field-format",
      async (family) => {
        const dated = { ...plain, time_range: DATE_RANGE };
        const timestamped = { ...instant, time_range: INSTANT_RANGE };
        // The same two streams without a time bound: the owner's page approving it shows that a refusal below belongs to
        // the bounds. A refusal of this control stays Not run: the page was never shown to work.
        await issue(family, selection({ streams: [plain, instant] }));
        // Both requests are valid under Core 1508. The owner's page or the product refusing either is the decisive
        // observation, so every exchange of these two steps is kept as deciding.
        const hourWide = await decidingRun(() =>
          issueBounded(
            family,
            selection({ streams: [dated, { ...instant, time_range: SUB_MILLISECOND_HOUR_RANGE }] })
          )
        );
        if ("refusal" in hourWide) {
          return { byRecord: Object.fromEntries(AS_27F_RECORDS.map((id) => [id, hourWide.refusal])) };
        }
        const issued = await decidingRun(() => issueBounded(family, selection({ streams: [dated, timestamped] })));
        if ("refusal" in issued) {
          return { byRecord: Object.fromEntries(AS_27F_RECORDS.map((id) => [id, issued.refusal])) };
        }
        const { grant, response } = issued;
        const constraintOf = (name: string) =>
          record(
            record(Array.isArray(grant.streams) ? grant.streams.find((row) => record(row).name === name) : undefined)
              .time_constraint
          );
        const onDate = constraintOf(FIXTURE.stream);
        const onInstant = constraintOf(FIXTURE.dateTime);
        const evidence = await exchangeEvidence(hourWide.response, response);
        const verdictOf = (matches: boolean, success: string, failure: string) =>
          withExchangeEvidence(
            observed("Time-bounded grants over a date field and a date-time field", matches, success, failure),
            evidence
          );
        const constraints = [onDate, onInstant];
        // A missing bound does not witness a request that explicitly supplied it.
        // Core 2543: "Each bound has that type." A bound the AS narrowed or restated is still of that type.
        const DATE_BOUND = /^\d{4}-\d{2}-\d{2}$/u;
        const DATE_TIME_BOUND = /^\d{4}-\d{2}-\d{2}t\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:z|[+-]\d{2}:\d{2})$/iu;
        const boundsHaveType = (issued: Readonly<Record<string, unknown>>, format: RegExp) =>
          [issued.since, issued.until].every(
            (bound) => bound === undefined || (typeof bound === "string" && format.test(bound))
          );
        const onHourWide = record(
          record(
            Array.isArray(hourWide.grant.streams)
              ? hourWide.grant.streams.find((row) => record(row).name === FIXTURE.dateTime)
              : undefined
          ).time_constraint
        );
        const keptExactly =
          preservesRequestedBounds(onDate, DATE_RANGE) &&
          preservesRequestedBounds(onInstant, INSTANT_RANGE) &&
          preservesRequestedBounds(onHourWide, SUB_MILLISECOND_HOUR_RANGE);
        const boundsSuccess =
          "Each issued bound is the bound the client sent, with its zone and fractional digits unchanged.";
        const boundsFailure =
          "An issued bound is missing or differs from the exact bound the client sent.";
        return {
          byRecord: {
            "AS-27f": verdictOf(
              onDate.field === FIXTURE.timeField &&
                onDate.type === "date" &&
                boundsHaveType(onDate, DATE_BOUND) &&
                onInstant.field === FIXTURE.instantField &&
                onInstant.type === "date-time" &&
                boundsHaveType(onInstant, DATE_TIME_BOUND),
              "Each issued time_constraint names its declared field and takes its type from that field's format.",
              "An issued time_constraint carried a type that differs from the declared format of its field."
            ),
            // Core 6.R1202-5 and 6.R1262-4 (the same sentence in two sections): the AS MUST NOT convert or round a bound.
            // AS-27e is the same sentence in the AS duty list: the issued bound is the bound the client sent.
            "AS-27e": verdictOf(keptExactly, boundsSuccess, boundsFailure),
            "6.R1202-5": verdictOf(keptExactly, boundsSuccess, boundsFailure),
            "6.R1262-4": verdictOf(keptExactly, boundsSuccess, boundsFailure),
            // Core 7-1402-4: the frozen { field, type, since?, until? } names only those members and its declared field.
            "7-1402-4": verdictOf(
              keptExactly &&
                constraints.every((constraint) =>
                  Object.keys(constraint).every((member) => ["field", "type", "since", "until"].includes(member))
                ) &&
                onDate.field === FIXTURE.timeField && onDate.type === "date" &&
                onInstant.field === FIXTURE.instantField && onInstant.type === "date-time",
              "Each issued time_constraint is the frozen { field, type, since, until } of its declared time field.",
              "An issued time_constraint has a member beyond field, type, since and until, or names another field."
            ),
            // Core 7-1402-5: a constraint names its field and type and has at least one bound.
            "7-1402-5": verdictOf(
              constraints.every(
                (constraint) =>
                  typeof constraint.field === "string" &&
                  typeof constraint.type === "string" &&
                  (constraint.since !== undefined || constraint.until !== undefined)
              ),
              "Each issued time_constraint names a field and a type, and carries at least one bound.",
              "An issued time_constraint omits its field or its type, or has no bound."
            ),
            // Core 7-1402-6: the type is set from the field's format in the retained declaration.
            "7-1402-6": verdictOf(
              onDate.type === "date" && onInstant.type === "date-time",
              "Each issued time_constraint takes its type from the format of its declared field.",
              "An issued time_constraint carried a type that differs from the declared format of its field."
            ),
            // Core 7-1402-7: each bound has the constraint's type.
            "7-1402-7": verdictOf(
              keptExactly && [
                { constraint: onDate, type: "date" },
                { constraint: onInstant, type: "date-time" },
              ].every(({ constraint, type }) =>
                constraint.type === type &&
                [constraint.since, constraint.until].every((bound) => bound === undefined || boundMatches(bound, type))
              ),
              "Each issued bound has the type of its time_constraint.",
              "A requested bound is missing, changed, or does not have the declared constraint type."
            ),
          },
        };
      }
    ),
    verdict: "per-record" as const,
  },
  {
    ...defineAuthorizationCase(
      ["AS-33", "8.4-1", "7.22-1", "6.9-7", "6.9-7-mn", "7-1692-0", "O7-2", "O7-1"],
      "detail-metadata",
      async (family) => {
        const metadata = await discovery(family);
        const types = metadata.authorization_details_types_supported;
        const reserved = metadata.pdpp_processing_permissions_supported;
        const client = await oauth(family);
        const entries = entryPointsOf(client);
        const sendEach = (details: readonly unknown[]) =>
          Promise.all(entries.map((entry) => sendOn(client, entry, details)));
        // Core 6.9: a reserved identifier is unsupported, so a permission-free control is accepted and a request carrying it
        // is refused. Each request is judged by its final answer, once the owner has approved it (Core 1218).
        const sentControl = await sendEach([selection({ processing_permissions: [] })]);
        const sentReserved = await sendEach([selection({ processing_permissions: [processing] })]);
        // Core O7-1: the refusal of an unsupported release permission is invalid_authorization_details, and it issues
        // no replacement ordinary grant, so the refused answer carries no code, token or grant.
        const sentRelease = await sendEach([selection({ processing_permissions: [unsupportedRelease] })]);
        const sentUnknown = await sendEach([{ type: "https://client.conformance.invalid/unregistered" }]);
        // Core 1806: a recovery names a grant this client holds. Both recovery requests do, so the extra member is the only
        // reason the second can be refused. Only an AS that advertises the type is asked to take one.
        const advertisesRecovery = Array.isArray(types) && types.includes(LIFECYCLE_RECOVERY);
        const held = advertisesRecovery ? await heldGrantOf(family) : undefined;
        const sentExtra = await sendEach([
          {
            type: LIFECYCLE_RECOVERY,
            grant_ids: [held && "id" in held ? held.id : "synthetic-grant"],
            misplaced: true,
          },
        ]);
        const { decisions, controlResponses, probeResponses } = await decideSentRefusals(family, sentControl, [
          sentReserved,
          sentRelease,
          sentUnknown,
          sentExtra,
        ]);
        const advertisesDataAccess = Array.isArray(types) && types.includes(DATA_ACCESS);
        const reservedAdvertised = Array.isArray(reserved) && reserved.includes(processing);
        const reservedSource = "RFC 8414 metadata and authorization requests";
        const reservedObservation = reservedAdvertised
          ? observed(reservedSource, false, "", "The AS advertised the reserved AI-training identifier.")
          : refusalOutcome(decisions, [0], reservedSource);
        // Core 7.22: every AS MUST advertise the lifecycle operation as pdpp_grant_lifecycle_endpoint, a URL.
        const lifecycleAdvertised =
          typeof metadata.pdpp_grant_lifecycle_endpoint === "string" &&
          URL.canParse(metadata.pdpp_grant_lifecycle_endpoint);
        const lifecycleObservation = observed(
          "RFC 8414 metadata",
          lifecycleAdvertised,
          "The metadata advertises pdpp_grant_lifecycle_endpoint as a URL.",
          "The metadata does not advertise pdpp_grant_lifecycle_endpoint as a URL."
        );
        // Core O7: discovery does not advertise an unsupported release permission. Each advertised value is requested and
        // finished with the owner approving it; a value the AS finally refuses, or the reserved identifier of 6.9, is an
        // advertised unsupported value.
        const advertisedPermissions = Array.isArray(reserved)
          ? reserved.filter((value): value is string => typeof value === "string")
          : [];
        const { outcome: advertisedObservation, responses: advertisedResponses } = await advertisedPermissionOutcome(
          family,
          advertisedPermissions,
          sendEach
        );
        const releaseObservation = withExchangeEvidence(
          refusalOutcome(decisions, [1], "OAuth authorization requests for an unsupported release permission"),
          await exchangeEvidence(...controlResponses, ...(probeResponses[1] ?? []))
        );
        const reservedVerdict = reservedAdvertised
          ? reservedObservation
          : withExchangeEvidence(
              reservedObservation,
              await exchangeEvidence(...controlResponses, ...(probeResponses[0] ?? []))
            );
        // Core 1806: an AS refuses a recovery that names a grant it never issued to this client, so the recovery request
        // that shows support names a grant this client really holds. It is finished like any request, and a code ends it.
        const recovery = held ? await recoveryAcceptance(family, held, sendEach) : undefined;
        const unknownTypes = refusalOutcome(
          decisions,
          [2, 3],
          "Authorization requests with an unknown type or an extra member"
        );
        const recoveryRecords = await recoveryVerdicts(recovery, advertisesDataAccess, unknownTypes, [
          ...(probeResponses[2] ?? []),
          ...(probeResponses[3] ?? []),
        ]);
        return {
          byRecord: {
            "7-1692-0": lifecycleObservation,
            "O7-2":
              advertisedResponses.length > 0
                ? withExchangeEvidence(advertisedObservation, await exchangeEvidence(...advertisedResponses))
                : advertisedObservation,
            "O7-1": releaseObservation,
            ...recoveryRecords,
            "AS-33": citingMetadata(recoveryRecords["AS-33"], metadata),
            "8.4-1": observed(
              "RFC 8414 metadata",
              advertisesDataAccess,
              "The metadata advertises the data-access type in authorization_details_types_supported.",
              "The metadata does not advertise the data-access type in authorization_details_types_supported."
            ),
            "6.9-7": reservedVerdict,
            "6.9-7-mn": reservedVerdict,
          },
        };
      }
    ),
    verdict: "per-record" as const,
  },
  shapeCase(["6.6-6", "6.6-5"], "closed-detail-members", [ordinary], [[selection({ fixture_unknown: true })]]),
  shapeCase(
    ["6.11-4"],
    "sole-field-wildcard",
    [[selection({ streams: [{ ...plain, fields: ["*"] }] })]],
    [
      [selection({ streams: [{ ...plain, fields: ["*", FIXTURE.minimum] }] })],
      [selection({ streams: [{ ...plain, fields: ["*", "*"] }] })],
    ]
  ),
  shapeCase(
    ["6.11-5"],
    "resource-single-instance",
    [[selection({ streams: [resource] })]],
    [[selection({ streams: [{ ...resource, instance_ids: ["handle-a", "handle-b"] }] })]]
  ),
  ...AUTHORIZATION_REVIEW_CASES,
  ...AUTHORIZATION_PUSHED_REQUEST_CASES,
  ...AUTHORIZATION_GRANT_CASES,
  ...AUTHORIZATION_ADMISSION_CASES,
  ...AUTHORIZATION_REPRESENTATIVE_GRANTOR_CASES,
  CLIENT_VIEW_CASE,
].map((testCase) => {
  const attributed = judged(testCase);
  return testCase.verdict === "per-record" ? { ...attributed, verdict: "per-record" } : attributed;
});

/** Evidence slots outside an in-process calibration scope. Include these in a broader assessment. */
export const AUTHORIZATION_EVIDENCE_GAPS: readonly AssessedAssertion[] = [
  {
    suffix: "registered-permission-approval",
    ids: ["AS-36a", "AS-36b", "AS-36c", "AS-36e", "AS-36f", "AS-36g"],
    lacks:
      "For an AS that advertises a registered processing permission: its published defining profile and an AS that implements the complete contract. An AS that advertises none is Not applicable (Core 1144, 2660).",
  },
  {
    suffix: "processing-authority-separate-from-read",
    ids: ["AS-37a", "AS-37c", "AS-37d", "AS-37e"],
    lacks:
      "For an AS that advertises a registered processing permission: its profile's processing authority exchange and independent read-window, expiry and revocation observations. An AS that advertises none is Not applicable (Core 1144, 2660).",
  },
  {
    suffix: "operator-training-use",
    ids: ["AS-38"],
    lacks: "A reviewed operator data-use inventory and authorization evidence for any training on owner data.",
  },
  {
    suffix: "deployment-retrieval-evidence",
    ids: ["AS-48b", "AS-48c"],
    lacks: "A deployment capture binding TLS, DNS policy and each independently observed socket connection.",
  },
  {
    suffix: "authenticated-noninteractive-authorization",
    ids: ["6.12-26", "6.12-27"],
    lacks: "A supported noninteractive flow with a valid owner session and a matched eligible control.",
  },
  {
    suffix: "every-entry-point-keeps-the-boundary",
    ids: ["6.12-22", "AS-55a", "AS-55b"],
    lacks:
      "A signed statement of the AS's privacy observation inventory (entry points, protected-state variants, timing method, observation limits), and an independent inventory of its supported entry points with an equivalence comparison at each.",
  },
  {
    suffix: "deployment-timing-equivalence",
    ids: ["6.12-30"],
    lacks:
      "Repeated, interleaved timing measurements on the deployment across every supported entry point and protected-state variant.",
  },
  {
    suffix: "companion-grants-remain-separate",
    ids: ["7.3-9", "7.3-10"],
    lacks: "A deployment with a supported companion binding and captured multi-grant issuance and enforcement.",
  },
  {
    suffix: "independent-publisher-trust",
    ids: ["5.10-3"],
    lacks: "A reviewed record of the AS's accepted publisher bindings and authority decisions.",
  },
].flatMap(({ suffix, ids, lacks }) =>
  requirementRecords(ids as [string, ...string[]]).map(
    (requirement): AssessedAssertion => ({
      caseId: `${requirement.id}/authorization-family-${suffix}`,
      requirement,
      outcome: "not-run",
      reason: reason.fixture(`reviewed-evidence:${suffix}`, lacks),
    })
  )
);
