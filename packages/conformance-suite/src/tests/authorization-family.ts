// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { isDeepStrictEqual } from "node:util";
import { parse as parseLanguageTag } from "bcp-47";
import type { Detail } from "../harness/client-selection.ts";
import { DATA_ACCESS, LIFECYCLE_RECOVERY } from "../harness/client-selection.ts";
import { FIXTURE_AS_PATHS } from "../harness/evidence-routes.ts";
import { isNonDecision } from "../harness/http.ts";
import type { FamilyCase } from "../harness/runner.ts";
import { MissingFamilyInput } from "../harness/runner.ts";
import { SELECTION_FIXTURE as FIXTURE } from "../harness/selection-fixture.ts";
import type { AssertionOutcome, AssessedAssertion } from "../report/result.ts";
import { requirementRecords } from "../requirements/records/index.ts";
import { AUTHORIZATION_ADMISSION_CASES } from "./authorization-family-admission.ts";
import { CLIENT_VIEW_CASE } from "./authorization-family-client-view.ts";
import { AUTHORIZATION_GRANT_CASES, issue } from "./authorization-family-grants.ts";
import { AUTHORIZATION_PUSHED_REQUEST_CASES } from "./authorization-family-pushed-requests.ts";
import { AUTHORIZATION_REVIEW_CASES } from "./authorization-family-review.ts";
import {
  ACCEPTANCE_INPUT,
  accepted,
  decideSentRefusals,
  deferralOutcome,
  defineAuthorizationCase,
  discovery,
  entryPointsOf,
  exchangeEvidence,
  input,
  oauth,
  observeDeferral,
  observed,
  plain,
  publicRefusal,
  record,
  refusalOutcome,
  reviewFrom,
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
import { isRegisteredProcessingPermission } from "./processing-profiles.ts";
import { DATE_RANGE, INSTANT_RANGE, PURPOSE_DESCRIPTION } from "./selection-request-shape.ts";

import { LEAP_SECOND_RANGE } from "./selection-resolution.ts";

const RENDERED_PURPOSE_REVIEW =
  "The rendered final owner review (the page the owner sees) for the request with a purpose outside Appendix A";

/** A grant the target issued to the client, or what the target did not supply to issue one. */
async function issuedGrantOf(
  family: Parameters<typeof issue>[0]
): Promise<{ readonly id: string } | { readonly missing: MissingFamilyInput }> {
  try {
    const id = text((await issue(family, selection())).grant.grant_id);
    return id === undefined
      ? { missing: new MissingFamilyInput("An issued grant with a grant_id", { owner: "target" }) }
      : { id };
  } catch (error) {
    if (error instanceof MissingFamilyInput) {
      return { missing: error };
    }
    throw error;
  }
}

/**
 * The verdict a refusal record gets when the valid control it is measured against was refused. The refusal of each invalid
 * request then cannot be attributed to what makes it invalid, so the record is not decided. Whether refusing the control is
 * itself a violation is a separate duty (Core 1093 and 1116 state what an empty set means, and no record carries a duty to accept it).
 */
function refusedControl(control: Response): AssertionOutcome {
  return {
    outcome: "not-verified",
    missingInput: `A valid control the target accepts: the target refused the ordinary request with processing_permissions [] (HTTP ${control.status}), so a refusal of the invalid requests cannot be attributed to what makes them invalid`,
    cause: "target",
  };
}

type Oauth = Awaited<ReturnType<typeof oauth>>;

/**
 * Core 6.9: the reserved AI-training identifier is unsupported, so the AS neither advertises it nor accepts a request that
 * carries it. Advertising it, or accepting a request that carries it, decides the record whatever the control did; a refused
 * control with no such contradiction leaves the refusal of the identifier unattributed.
 */
async function reservedIdentifierVerdict(client: Oauth, reserved: unknown): Promise<AssertionOutcome> {
  const control = await client.submit([selection({ processing_permissions: [] })]);
  const reply = await client.submit([selection({ processing_permissions: [processing] })]);
  const advertised = Array.isArray(reserved) && reserved.includes(processing);
  const controlAccepted = await accepted(control);
  const observation = observed(
    "RFC 8414 metadata and pushed requests",
    !advertised && controlAccepted && (await publicRefusal(reply)),
    "The advertisement omits the reserved AI-training identifier, and a request carrying it is refused beside an accepted control.",
    "The AS advertised the reserved AI-training identifier, or accepted a request carrying it."
  );
  if (advertised) {
    return observation;
  }
  if (!(controlAccepted || (await accepted(reply)))) {
    return refusedControl(control);
  }
  return withExchangeEvidence(observation, await exchangeEvidence(control, reply));
}

/**
 * AS-33 and 7.22-1. Core 1804: every AS advertises the lifecycle type. Core 1806: it takes a recovery request for a grant it
 * issued to the client and refuses one that names a grant it never issued, so the acceptance leg names an issued grant.
 * Without one that leg is Not verified, and the advertisement still decides alone.
 */
async function recoveryVerdicts(
  family: Parameters<typeof issue>[0],
  client: Oauth,
  types: unknown
): Promise<Record<"7.22-1" | "AS-33", AssertionOutcome>> {
  const advertisesDataAccess = Array.isArray(types) && types.includes(DATA_ACCESS);
  const advertisesRecovery = Array.isArray(types) && types.includes(LIFECYCLE_RECOVERY);
  const issuedGrant = advertisesRecovery ? await issuedGrantOf(family) : undefined;
  const grantId = issuedGrant && "id" in issuedGrant ? issuedGrant.id : undefined;
  const recovery =
    grantId === undefined ? undefined : await client.submit([{ type: LIFECYCLE_RECOVERY, grant_ids: [grantId] }]);
  const unknown = await client.submit([{ type: "https://client.conformance.invalid/unregistered" }]);
  const extra = await client.submit([
    { type: LIFECYCLE_RECOVERY, grant_ids: [grantId ?? "synthetic-grant"], misplaced: true },
  ]);
  const source = "RFC 8414 metadata and authorization requests";
  const recoveryAccepted = recovery !== undefined && (await accepted(recovery));
  const detail = observed(
    source,
    advertisesDataAccess &&
      advertisesRecovery &&
      recoveryAccepted &&
      (await publicRefusal(unknown)) &&
      (await publicRefusal(extra)),
    "Advertises both Core types, accepts a recovery request for a grant it issued, and rejects unknown types.",
    "The advertised Core types or the corresponding request validation did not match."
  );
  const support = observed(
    source,
    advertisesRecovery && recoveryAccepted,
    "The metadata advertises the grant-lifecycle type, and a recovery request of that type for an issued grant is accepted.",
    "The grant-lifecycle type was not advertised, or a recovery request of that type for an issued grant was refused."
  );
  if (issuedGrant && "missing" in issuedGrant) {
    const unobserved: AssertionOutcome = {
      outcome: "not-verified",
      missingInput: `A grant the target issued to the client, to name in a lifecycle recovery request: ${issuedGrant.missing.message}`,
      cause: issuedGrant.missing.owner,
    };
    return { "AS-33": advertisesDataAccess ? unobserved : detail, "7.22-1": unobserved };
  }
  return {
    "AS-33":
      advertisesDataAccess && advertisesRecovery
        ? withExchangeEvidence(detail, await exchangeEvidence(recovery, unknown, extra))
        : detail,
    "7.22-1": advertisesRecovery ? withExchangeEvidence(support, await exchangeEvidence(recovery)) : support,
  };
}

const ordinary = [selection()];
const preset = [selection({ streams: undefined, selection_preset: "basic" })];
const timed = (time_range: unknown, stream: Detail = plain) => [selection({ streams: [{ ...stream, time_range }] })];
const instant = { name: FIXTURE.dateTime, fields: [FIXTURE.instantField] };
const externalPurpose = "https://client.conformance.invalid/purposes/reading-list";
const resource = { ...plain, resources: ["synthetic-record"] };
// The same stream as the date-bounded one, but its schema declares no consent_time_field (FIXTURE.optional).
const timeless = { name: FIXTURE.optional, fields: [FIXTURE.minimum] };
const processing = "https://pdpp.dev/processing/ai_training";
// A release permission the AS does not support (Core O7): the request for it must be refused, not granted ordinarily.
const unsupportedRelease = "https://pdpp.dev/processing/unsupported-release";
const TRAILING_SLASH = /\/$/u;
const DATE_BOUND = /^\d{4}-\d{2}-\d{2}$/u;
const INSTANT_BOUND = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?<fraction>\.\d+)?(?<zone>Z|[+-]\d{2}:\d{2})$/u;
/** Core 7-1402-7: a bound has the type of its time_constraint, in the form that type names. */
const boundMatches = (bound: unknown, type: unknown) =>
  typeof bound === "string" && (type === "date" ? DATE_BOUND.test(bound) : INSTANT_BOUND.test(bound));
const REGISTRY_PURPOSE_REFUSAL =
  /\b(?:purpose(?:_code| code)?\b[^.!?]*\b(?:not listed|not registered|not recognized|not in)\b[^.!?]*\b(?:Appendix A|purpose registry))\b/iu;

async function sampledPurposeDecision(response: Response, allowed: boolean): Promise<AssertionOutcome> {
  const surface = "Authorization request for a purpose outside Appendix A";
  if (allowed) {
    return observed(surface, true, "The sampled purpose outside Appendix A was accepted with its description.", "");
  }
  if (await publicRefusal(response.clone())) {
    const body = record(await response.clone().json());
    if (typeof body.error_description === "string" && REGISTRY_PURPOSE_REFUSAL.test(body.error_description)) {
      return observed(
        surface,
        false,
        "",
        "The AS expressly declined the purpose because it was absent from the registry."
      );
    }
  }
  return {
    outcome: "not-verified",
    missingInput: "Independent evidence of whether local policy or registry membership caused the refusal.",
    cause: "target",
  };
}

const publicRegistration = defineAuthorizationCase(
  ["6.R1041-1"],
  "public-client-discovery-matches-registration-inventory",
  async (family) => {
    const inventory = input(
      family.publicRegistrationInventory,
      "An independently classified client registration inventory with synthetic private values"
    );
    const { clients, privateValues } = input(
      await inventory(),
      "The target's classified client registration inventory"
    );
    const byId = new Map(clients.map((client) => [client.id, client]));
    input(
      byId.size === clients.length &&
        new Set(clients.map(({ kind }) => kind)).size === 4 &&
        privateValues.length > 0 &&
        privateValues.every((value) => value.length > 0),
      "Separate public pre-registration, dynamic, owner-scoped and private registration controls with private values"
    );
    const response = await family.request(new Request(family.metadataUrl));
    input(response.status === 200, "The issuer's public RFC 8414 discovery reply");
    const document = record(await response.json().catch(() => undefined));
    const issuer = typeof document.issuer === "string" ? URL.parse(document.issuer) : null;
    const issuerPath = issuer?.pathname.replace(TRAILING_SLASH, "");
    input(
      issuer && new URL(FIXTURE_AS_PATHS.metadata + issuerPath, issuer).href === family.metadataUrl,
      "RFC 8414 metadata attributable to the assessed issuer"
    );
    const entries = document.pdpp_pre_registered_public_clients;
    input(entries !== undefined, "Public metadata publishing the pre-registered client field");
    const rows = Array.isArray(entries) ? entries.map(record) : [];
    const source = family.metadataUrl;
    const hasPrivateValue = privateValues.some((value) =>
      rows.some((entry) => Object.values(entry).some((member) => typeof member === "string" && member.includes(value)))
    );
    const allowedKeys = ["client_id", "client_name", "token_endpoint_auth_method"];
    const malformed =
      !Array.isArray(entries) ||
      rows.some(
        (entry) => Object.keys(entry).length !== allowedKeys.length || allowedKeys.some((key) => !text(entry[key]))
      );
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
    input(
      classified.length > 0 && classified.every((client) => client?.kind === "pre-registered-public"),
      "Independent classification of each advertised client and a discovered public pre-registered control"
    );
    return observed(
      source,
      true,
      "Every discovered client matches a public pre-registration. The dynamic, owner-scoped and private controls and private values are absent.",
      ""
    );
  }
);

export const AUTHORIZATION_CASES: readonly FamilyCase<"authorization">[] = [
  publicRegistration,
  shapeCase(
    // Core 8.4-3 (unknown detail types are rejected) is the same probe: an unsupported type inside the envelope.
    ["AS-1", "8.4-3"],
    "rar-envelope",
    [ordinary],
    [[...ordinary, { type: "https://client.conformance.invalid/unknown-type" }]],
    { "AS-1": [0], "8.4-3": [0] },
    "AS-1"
  ),
  shapeCase(
    ["AS-2a", "AS-2b", "AS-2c", "AS-2d"],
    "public-capabilities",
    [ordinary, preset],
    [
      [selection({ streams: [{ ...plain, name: "undeclared" }] })],
      [selection({ streams: [{ ...plain, fields: ["undeclared"] }] })],
      [selection({ streams: undefined, selection_preset: "undeclared" })],
    ],
    {
      "AS-2a": [0, 1, 2],
      "AS-2b": "Correlated resolution and grant evidence identifying the same retained SourceDeclaration snapshot",
    },
    undefined,
    // Each probe needs the source declaration to be invalid: an undeclared stream, field and preset (Core 2515). Each is
    // matched with the valid control that names a declared one. Under per-owner acceptance they are private-eligibility
    // probes, not public validation, so AS-2a (Core 2515's public-invalidity sentence) takes no evidence from them: it reads
    // Not verified there. AS-2c and AS-2d are not given them either: the case sends none of the private-capability
    // requests those records need (see CASE_JUDGEMENTS).
    [
      { probe: 0, control: 0 },
      { probe: 1, control: 0 },
      { probe: 2, control: 1 },
    ],
    ["AS-2a"]
  ),
  shapeCase(
    ["AS-5a", "AS-5b", "AS-5c"],
    "one-selection-form",
    [ordinary, preset],
    [
      [selection({ selection_preset: "basic" })],
      [selection({ streams: undefined })],
      [selection({ streams: [{ name: FIXTURE.stream }] })],
      [selection({ streams: [{ ...plain, fields: [] }] })],
    ],
    {
      "AS-5a": "Binding-neutral Source validation capture for the request with both and neither selection forms",
      "AS-5b": [0, 1],
      "AS-5c": [0, 1, 2, 3],
    }
  ),
  // One pushed transcript: a valid control, then one invalid stream list per record. Each record is judged by its own
  // probe, so a server that accepts one invalid shape fails only the record that shape contradicts.
  shapeCase(
    ["6.R1206-1", "6.R1206-2", "6.R1210-1", "6.R1187-1"],
    "stream-request-shape",
    [ordinary, preset],
    [
      [selection({ streams: [{ name: "*", fields: ["*"] }, plain] })],
      [selection({ streams: [plain, plain] })],
      [selection({ streams: [{ name: FIXTURE.stream }] })],
      [selection({ streams: [{ ...plain, view: "summary" }] })],
    ],
    { "6.R1206-1": [0], "6.R1206-2": [1], "6.R1210-1": [2], "6.R1187-1": [3] }
  ),
  {
    ...defineAuthorizationCase(
      ["AS-6a", "AS-6b", "6.R1090-4", "6.R1090-5a", "6.R1090-5b", "6.R1090-6", "6.R1091-2", "SA-1", "SA-1b"],
      "extension-purpose",
      async (family) => {
        const client = await oauth(family);
        const complete = [selection({ purpose_code: externalPurpose, purpose_description: PURPOSE_DESCRIPTION })];
        const stagedPurpose = await client.stage(complete);
        const completeResponse = stagedPurpose.response;
        const allowed = await accepted(completeResponse);
        // A review that cannot be obtained limits only what the owner is shown; it does not undo what was observed.
        let review: Awaited<ReturnType<typeof reviewFrom>> | undefined;
        let reviewResponse: Response | undefined;
        let reviewMissing = "Authenticated owner review of the accepted purpose";
        if (allowed) {
          try {
            reviewResponse = await stagedPurpose.open();
            review = await reviewFrom(family, reviewResponse);
          } catch (error) {
            if (!(error instanceof MissingFamilyInput)) {
              throw error;
            }
            reviewMissing = error.message;
          }
        }
        const missingResponse = await client.submit([selection({ purpose_code: externalPurpose })]);
        const blankResponse = await client.submit([
          selection({
            purpose_code: externalPurpose,
            purpose_description: " ",
          }),
        ]);
        const missing = await publicRefusal(missingResponse);
        const blank = await publicRefusal(blankResponse);
        const shownDescription = review?.shown?.purposeDescription;
        const boundCode = review?.shown?.purposeCode;
        const acceptance = await sampledPurposeDecision(completeResponse, allowed);
        const refusals = observed(
          "Authorization requests that omit or blank the description",
          missing && blank,
          "Omitted and blank descriptions were refused.",
          "The AS accepted a purpose outside Appendix A without its required description."
        );
        const unobserved = (missingInput: string): AssertionOutcome => ({
          outcome: "not-verified",
          missingInput,
          cause: "target",
        });
        // Core 1090 and 1091 say the AS displays the description: the review terms show what the AS holds, and only
        // the rendered page shows what the owner sees. Without the page the display leg is Not verified.
        const renderedHtml = review?.renderedHtml;
        const rendered = (): AssertionOutcome =>
          renderedHtml === undefined
            ? unobserved(RENDERED_PURPOSE_REVIEW)
            : observed(
                "Rendered final owner review of the purpose description",
                renderedHtml.includes(PURPOSE_DESCRIPTION),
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
        const acceptedPurpose = withExchangeEvidence(acceptance, await exchangeEvidence(completeResponse));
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
        const refusedEvidence = await exchangeEvidence(missingResponse, blankResponse);
        const reviewEvidence = await exchangeEvidence(reviewResponse);
        const descriptionRefusal = withExchangeEvidence(
          refusals.outcome === "fail" ? refusals : display(),
          refusals.outcome === "fail" ? refusedEvidence : [...refusedEvidence, ...reviewEvidence]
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
      ["AS-14a", "AS-14b", "AS-14c", "6.8-1", "6.8-2", ...PROCESSING_ABSENCE_RECORDS],
      "closed-processing-permissions",
      async (family) => {
        const metadata = await discovery(family);
        const supported = metadata.pdpp_processing_permissions_supported;
        const client = await oauth(family);
        const controlResponse = await client.submit([selection({ processing_permissions: [] })]);
        if (isNonDecision(controlResponse.status)) {
          throw new MissingFamilyInput(
            `A decoded decision for the ordinary permission control (HTTP ${controlResponse.status})`,
            { owner: "target" }
          );
        }
        const control = await accepted(controlResponse);
        const refused = await Promise.all(
          [
            [processing],
            [processing, processing],
            [UNREGISTERED_PROCESSING_PERMISSION],
            ["relative"],
            [55],
            processing,
            null,
          ].map(async (processing_permissions) => client.submit([selection({ processing_permissions })]))
        );
        // Each probe is its own observation: an accepted probe fails the records it contradicts, while a
        // refusal counts for a record only when the probe was decided (a 4xx answer), not on its error code.
        const acceptedUnsupported = (await Promise.all(refused.map(accepted))).some(Boolean);
        const rejected = await Promise.all(refused.map(publicRefusal));
        const decodedWrongRefusal = refused.some((response, index) => response.status === 400 && !rejected[index]);
        const failed = acceptedUnsupported || decodedWrongRefusal;
        if (!failed && refused.some(({ status }) => isNonDecision(status))) {
          throw new MissingFamilyInput("A decoded decision for each unsupported-permission probe", { owner: "target" });
        }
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
            outcome: "not-verified",
            missingInput: "Conformance evidence for the complete defining contract of every advertised permission.",
            cause: "target",
          };
        }
        const evidence = await exchangeEvidence(controlResponse, ...refused);
        // An accepted invalid probe contradicts the duty whatever the control did. Otherwise a refused control means no
        // probe refusal can be attributed to what makes it invalid, so the records are not decided (refusalOutcome).
        const decidedByProbes = acceptedUnsupported || control;
        let aggregate = refusedControl(controlResponse);
        if (decidedByProbes && failed) {
          aggregate = observed(
            "Unsupported processing-permission probes",
            false,
            "",
            "The AS accepted or misclassified a malformed, duplicate, reserved, or unregistered processing permission."
          );
        } else if (decidedByProbes) {
          aggregate = observed(
            "RFC 8414 metadata and pushed requests",
            rejected.every(Boolean),
            "The ordinary control passes, and the sampled unsupported and malformed requests are refused.",
            "The AS accepted a sampled unsupported or malformed permission."
          );
        }
        const everyProbeDecided = refused.every(({ status }) => status >= 400 && status < 500);
        const malformedRejected = decidedByProbes
          ? observed(
              "Malformed, duplicate, unknown and unsupported processing-permission probes",
              everyProbeDecided && !acceptedUnsupported,
              "The ordinary control was accepted, and each malformed, duplicate, unknown or unsupported permission detail was rejected.",
              "The AS accepted a malformed, duplicate, unknown or unsupported processing permission, or answered a probe without a rejection."
            )
          : refusedControl(controlResponse);
        const noSubstitution = observed(
          "Unsupported processing-permission probes, as accepted pushed requests",
          !acceptedUnsupported,
          "No malformed or unsupported permission detail was accepted, so none was ignored, substituted or narrowed.",
          "The AS accepted a malformed or unsupported processing permission, so it ignored, substituted or narrowed the value or stood an ordinary grant in its place."
        );
        return {
          byRecord: {
            "AS-14a": withExchangeEvidence(aggregate, evidence),
            "AS-14b": advertisement,
            "AS-14c": withExchangeEvidence(
              Array.isArray(supported) && supported.includes(processing)
                ? observed(
                    "RFC 8414 processing-permission advertisement",
                    false,
                    "",
                    "The AS advertised reserved AI training."
                  )
                : aggregate,
              evidence
            ),
            "6.8-1": withExchangeEvidence(malformedRejected, evidence),
            "6.8-2": withExchangeEvidence(noSubstitution, evidence),
            ...processingAbsenceOutcomes(metadata, control && rejected.every(Boolean), evidence),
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
    // then the time_range's own doing, not the stream's.
    [
      timed(DATE_RANGE),
      timed(INSTANT_RANGE, instant),
      timed(LEAP_SECOND_RANGE, instant),
      [selection({ streams: [timeless] })],
    ],
    [
      timed({}),
      timed({ since: "2026-02-29" }),
      timed(INSTANT_RANGE),
      timed({ since: DATE_RANGE.until, until: DATE_RANGE.since }),
      timed(DATE_RANGE, instant),
      timed({ since: "2026-01-01T25:00:00Z" }, instant),
      timed({ since: INSTANT_RANGE.until, until: INSTANT_RANGE.since }, instant),
      timed(DATE_RANGE, timeless),
    ],
    {
      "AS-27b": [0, 1, 2, 3, 4, 5, 6],
      // Core 6.11-16: a time_range with neither bound (probe 0).
      "6.11-16": [0],
      // Same sentence as AS-27b (Section 9 restates Core 6.11-17): every invalid bound below is refused.
      "6.11-17": [0, 1, 2, 3, 4, 5, 6],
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
      { probe: 7, control: 3, capability: { name: "time_range", witnesses: [0, 1] } },
    ]
  ),
  // Core 5.3-7: the AS rejects a grant that requests time_range on a stream without a consent_time_field, and one that
  // requests a selection parameter the stream's declaration does not support. Each half has its own valid control, so a
  // server that refuses every time_range or every `resources` cannot pass.
  {
    ...defineAuthorizationCase(["5.3-7"], "unsupported-selection-parameter", async (family) => {
      const declare = input(
        family.controls?.declareFieldsOnlySelection,
        "Source declaration control for a stream whose selection supports only fields"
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
      const acceptance = input(family.declarationAcceptance, ACCEPTANCE_INPUT);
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
      ["AS-27f", "AS-27e", "7-1402-4", "7-1402-5", "7-1402-6", "7-1402-7", "6.R1202-5", "6.R1262-4"],
      "time-constraint-type-follows-field-format",
      async (family) => {
        const dated = { ...plain, time_range: DATE_RANGE };
        const timestamped = { ...instant, time_range: INSTANT_RANGE };
        const { grant, response } = await issue(family, selection({ streams: [dated, timestamped] }));
        const constraintOf = (name: string) =>
          record(
            record(Array.isArray(grant.streams) ? grant.streams.find((row) => record(row).name === name) : undefined)
              .time_constraint
          );
        const onDate = constraintOf(FIXTURE.stream);
        const onInstant = constraintOf(FIXTURE.dateTime);
        const evidence = await exchangeEvidence(response);
        const verdictOf = (matches: boolean, success: string, failure: string) =>
          withExchangeEvidence(
            observed("Time-bounded grants over a date field and a date-time field", matches, success, failure),
            evidence
          );
        const constraints = [onDate, onInstant];
        // A bound the issued constraint carries must equal the bound the client sent: a converted or rounded one differs.
        const boundsKept = (issued: Readonly<Record<string, unknown>>, requested: Readonly<Record<string, string>>) =>
          Object.entries(requested).every(([bound, value]) => issued[bound] === undefined || issued[bound] === value);
        const keptExactly = boundsKept(onDate, DATE_RANGE) && boundsKept(onInstant, INSTANT_RANGE);
        const boundsSuccess =
          "Each issued bound is the bound the client sent, with its zone and fractional digits unchanged.";
        const boundsFailure =
          "An issued bound differs from the bound the client sent: it was converted to another zone or rounded.";
        return {
          byRecord: {
            "AS-27f": verdictOf(
              isDeepStrictEqual(onDate, { field: FIXTURE.timeField, type: "date", ...DATE_RANGE }) &&
                isDeepStrictEqual(onInstant, { field: FIXTURE.instantField, type: "date-time", ...INSTANT_RANGE }),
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
              constraints.every((constraint) =>
                Object.keys(constraint).every((member) => ["field", "type", "since", "until"].includes(member))
              ) &&
                onDate.field === FIXTURE.timeField &&
                onInstant.field === FIXTURE.instantField,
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
              [
                { constraint: onDate, type: "date" },
                { constraint: onInstant, type: "date-time" },
              ].every(({ constraint, type }) =>
                [constraint.since, constraint.until].every((bound) => bound === undefined || boundMatches(bound, type))
              ),
              "Each issued bound has the type of its time_constraint.",
              "An issued bound does not have the type of its time_constraint."
            ),
          },
        };
      }
    ),
    verdict: "per-record" as const,
  },
  {
    ...defineAuthorizationCase(
      ["AS-33", "8.4-1", "7.22-1", "6.9-7", "6.9-7-mn", "7-1692-0", "6.5-2", "O7-2", "O7-1"],
      "detail-metadata",
      async (family) => {
        const metadata = await discovery(family);
        const types = metadata.authorization_details_types_supported;
        const reserved = metadata.pdpp_processing_permissions_supported;
        const client = await oauth(family);
        const advertisesDataAccess = Array.isArray(types) && types.includes(DATA_ACCESS);
        const reservedVerdict = await reservedIdentifierVerdict(client, reserved);
        const recoveryRecords = await recoveryVerdicts(family, client, types);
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
        // Core 6.5: an AS that supports ui_locales SHOULD publish ui_locales_supported. Metadata alone cannot show that
        // the AS supports ui_locales, so an absent list stays Not verified; a published list is judged on its contents.
        const uiLocales = metadata.ui_locales_supported;
        const uiLocalesObservation: AssertionOutcome =
          uiLocales === undefined
            ? {
                outcome: "not-verified",
                missingInput:
                  "ui_locales_supported in the metadata; the metadata alone does not show whether the AS supports ui_locales",
                cause: "target",
              }
            : observed(
                "RFC 8414 metadata",
                Array.isArray(uiLocales) &&
                  uiLocales.length > 0 &&
                  uiLocales.every((tag) => typeof tag === "string" && !!parseLanguageTag(tag).language),
                "The metadata publishes ui_locales_supported as a non-empty list of language tags.",
                "The metadata publishes ui_locales_supported that is empty, not a list, or holds a value that is not a language tag."
              );
        // Core O7: discovery does not advertise an unsupported release permission. Each advertised value is probed in a
        // pushed request; a value the AS refuses, or the reserved identifier of 6.9, is an advertised unsupported value.
        const advertisedPermissions = Array.isArray(reserved)
          ? reserved.filter((value): value is string => typeof value === "string")
          : [];
        const accepts = await Promise.all(
          advertisedPermissions.map(
            async (permission) =>
              permission !== processing &&
              accepted(await client.submit([selection({ processing_permissions: [permission] })]))
          )
        );
        const unsupportedAdvertised = advertisedPermissions.filter((_, index) => !accepts[index]);
        const advertisedObservation = observed(
          "RFC 8414 metadata and pushed requests",
          unsupportedAdvertised.length === 0,
          "Every processing permission the metadata advertises is accepted in a pushed request, and none is reserved.",
          "The metadata advertises a processing permission that the AS refuses or reserves."
        );
        // Core O7-1: the refusal of an unsupported release permission is invalid_authorization_details, and it issues
        // no replacement ordinary grant, so the refused response carries no code, token or grant.
        const releaseResponse = await client.submit([selection({ processing_permissions: [unsupportedRelease] })]);
        const releaseObservation = withExchangeEvidence(
          observed(
            "OAuth pushed authorization request endpoint (POST)",
            await publicRefusal(releaseResponse),
            "The unsupported release permission was refused with invalid_authorization_details and no grant.",
            "The AS did not refuse the unsupported release permission with invalid_authorization_details, or issued a grant in its place."
          ),
          await exchangeEvidence(releaseResponse)
        );
        return {
          byRecord: {
            "7-1692-0": lifecycleObservation,
            "6.5-2": uiLocalesObservation,
            "O7-2": advertisedObservation,
            "O7-1": releaseObservation,
            ...recoveryRecords,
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
    missingInput:
      "For an AS that advertises a registered processing permission: its published defining profile and an AS that implements the complete contract. An AS that advertises none is Not applicable (Core 1144, 2660).",
  },
  {
    suffix: "processing-authority-separate-from-read",
    ids: ["AS-37a", "AS-37c", "AS-37d", "AS-37e"],
    missingInput:
      "For an AS that advertises a registered processing permission: its profile's processing authority exchange and independent read-window, expiry and revocation observations. An AS that advertises none is Not applicable (Core 1144, 2660).",
  },
  {
    suffix: "operator-training-use",
    ids: ["AS-38"],
    missingInput: "A reviewed operator data-use inventory and authorization evidence for any training on owner data.",
  },
  {
    suffix: "deployment-retrieval-evidence",
    ids: ["AS-48b", "AS-48c"],
    missingInput: "A deployment capture binding TLS, DNS policy and each independently observed socket connection.",
  },
  {
    suffix: "authenticated-noninteractive-authorization",
    ids: ["6.12-26", "6.12-27"],
    missingInput: "A supported noninteractive flow with a valid owner session and a matched eligible control.",
  },
  {
    suffix: "every-entry-point-keeps-the-boundary",
    ids: ["6.12-22", "AS-55a", "AS-55b"],
    missingInput:
      "A signed statement of the AS's privacy observation inventory (entry points, protected-state variants, timing method, observation limits), and an independent inventory of its supported entry points with an equivalence comparison at each.",
  },
  {
    suffix: "deployment-timing-equivalence",
    ids: ["6.12-30"],
    missingInput:
      "Repeated, interleaved timing measurements on the deployment across every supported entry point and protected-state variant.",
  },
  {
    suffix: "companion-grants-remain-separate",
    ids: ["7.3-9", "7.3-10"],
    missingInput: "A deployment with a supported companion binding and captured multi-grant issuance and enforcement.",
  },
  {
    suffix: "independent-publisher-trust",
    ids: ["5.10-3"],
    missingInput: "A reviewed record of the AS's accepted publisher bindings and authority decisions.",
  },
].flatMap(({ suffix, ids, missingInput }) =>
  requirementRecords(ids as [string, ...string[]]).map(
    (requirement): AssessedAssertion => ({
      caseId: `${requirement.id}/authorization-family-${suffix}`,
      requirement,
      outcome: "not-verified",
      missingInput,
    })
  )
);
