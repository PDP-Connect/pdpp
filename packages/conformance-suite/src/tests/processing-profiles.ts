// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { createHash, randomUUID } from "node:crypto";
import { FIXTURE_AS_PATHS } from "../harness/evidence-routes.ts";
import type { PdppResponse } from "../harness/http.ts";
import { request, requestUrlOnWire } from "../harness/http.ts";
import type { LifecycleFixture } from "../harness/lifecycle-deployment.ts";
import type {
  ProcessingProfilePin,
  ProcessingProfileProbe,
  ProcessingRegistration,
} from "../harness/processing-profile.ts";
import type { CaseVerdict } from "../harness/runner.ts";
import { fail, inconclusive, notApplicable, notRun, pass } from "../harness/runner.ts";
import type { ProcessingSupportEvidence } from "../report/profile-scope.ts";
import { INPUT, reason } from "../report/verdict.ts";
import { requirementById } from "../requirements/catalog.ts";
import { requirementRecord } from "../requirements/records/index.ts";
import { processingAdvertisementAbsent, processingNotApplicable } from "./authorization-profile-absence.ts";
import { deploymentCase, object } from "./lifecycle-case.ts";
import type { ProfileAssertion } from "./processing-trials.ts";
import { inspectTrial, PROFILE_ASSERTIONS } from "./processing-trials.ts";

// Only an independently approved, publicly recorded registration may be added here.
// The locked Core defines no active AI training or independent-recipient permission.
// Adapters cannot install registrations. The case-oracle-only contract lives under test/.
const REGISTERED: readonly ProcessingRegistration[] = [];
export const hasRegisteredProcessingPermissions = (): boolean => REGISTERED.length > 0;
export function isRegisteredProcessingPermission(uri: string): boolean {
  return REGISTERED.some(({ permission }) => permission === uri);
}

const hash = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

function matchesPin(actual: ProcessingProfilePin | undefined, expected: ProcessingProfilePin): boolean {
  return actual?.id === expected.id && actual.version === expected.version && actual.sha256 === expected.sha256;
}

/** Evaluate the received evidence. This helper makes no registration or deployment claim. */
export async function exerciseProfileAssertion(
  assertion: ProfileAssertion,
  registration: ProcessingRegistration,
  probe: ProcessingProfileProbe
): Promise<CaseVerdict> {
  if (
    !(probe.document instanceof Uint8Array && probe.registrationDocument instanceof Uint8Array) ||
    hash(probe.document) !== registration.sha256 ||
    hash(probe.registrationDocument) !== registration.registrationSha256
  ) {
    return notRun(
      reason.fixture(
        "documents-matching-registered-profile-digests",
        "The received defining profile or registration document differs from its immutable digest."
      )
    );
  }
  const caseId = `${assertion.requirement}/${assertion.slug}`;
  const role = requirementById(assertion.requirement)?.role;
  if (!role) {
    throw new Error(`Missing role for ${caseId}`);
  }
  const profile = { id: registration.id, version: registration.version, sha256: registration.sha256 };
  const unavailable: string[] = [];
  let contradiction: string | undefined;
  for (const step of assertion.trials(registration)) {
    const challenge = randomUUID();
    let receipt: Awaited<ReturnType<ProcessingProfileProbe["receive"]>>;
    try {
      // biome-ignore lint/performance/noAwaitInLoops: The isolated fixture must finish one trial before it resets for the next.
      receipt = await probe.receive({
        caseId,
        trial: step.name,
        profile,
        role,
        challenge,
        registrationSha256: registration.registrationSha256,
        input: structuredClone(step.input),
      });
    } catch {
      unavailable.push(`No observable receive result for ${step.name}.`);
      continue;
    }
    if (
      !(
        receipt &&
        receipt.challenge === challenge &&
        receipt.role === role &&
        receipt.caseId === caseId &&
        receipt.trial === step.name &&
        matchesPin(receipt.profile, registration) &&
        receipt.registrationSha256 === registration.registrationSha256 &&
        receipt.observed &&
        typeof receipt.observed === "object" &&
        !Array.isArray(receipt.observed)
      )
    ) {
      unavailable.push(`Missing or misbound observation for ${step.name}.`);
      continue;
    }
    const { contradiction: trialContradiction, missing } = inspectTrial(step, receipt.observed);
    if (trialContradiction) {
      contradiction ??= `The received ${trialContradiction} contradicts the ${step.name} observation.`;
    }
    if (missing) {
      unavailable.push(`Missing ${missing} observation for ${step.name}.`);
    }
  }
  if (contradiction) {
    return fail(contradiction);
  }
  if (unavailable.length) {
    return notRun(reason.fixture("complete-captured-processing-trials", unavailable.join(" ")));
  }
  return pass();
}

function advertisedRegistrations(
  received: unknown,
  claims: ProcessingSupportEvidence,
  operation: ProfileAssertion["applies"]
): CaseVerdict | ProcessingRegistration[] {
  const metadata = object(received);
  const advertised =
    metadata.pdpp_processing_permissions_supported === undefined ? [] : metadata.pdpp_processing_permissions_supported;
  if (Array.isArray(advertised) && !advertised.length && !claims.profiles.length) {
    return notRun(
      reason.input(
        INPUT.capability("processing-profiles"),
        "The sourced empty profile inventory agrees with the observed permission advertisement."
      )
    );
  }
  if (!(Array.isArray(advertised) && advertised.length && claims.profiles.length)) {
    return notRun(
      reason.fixture(
        "advertised-and-registered-processing-profile",
        "No advertised permission with a declared, pinned and independently registered defining profile."
      )
    );
  }
  const registered = REGISTERED.filter((entry) => advertised.includes(entry.permission));
  if (
    advertised.some((uri) => !registered.some((entry) => uri === entry.permission)) ||
    claims.profiles.some(
      (claim) => typeof claim === "string" || !registered.some((entry) => matchesPin(claim, entry))
    ) ||
    registered.some((entry) => !claims.profiles.some((claim) => typeof claim !== "string" && matchesPin(claim, entry)))
  ) {
    return notRun(
      reason.fixture(
        "advertisement-and-registered-profile-pins",
        "The advertisement and profile claims do not match immutable, independently approved registrations."
      )
    );
  }
  const applicable = registered.filter((entry) => !operation || entry[operation]);
  if (!applicable.length) {
    return notRun(
      reason.fixture(
        "applicable-registered-processing-profile",
        "No registered and advertised profile defines this operation."
      )
    );
  }
  return applicable;
}

export const PROCESSING_PROFILE_CASES = PROFILE_ASSERTIONS.map((assertion) =>
  deploymentCase(
    assertion.requirement,
    assertion.slug,
    assertion.assertion,
    "adapter-observed",
    async (fixture, _deployment, { processingSupport: claims }) => assessAdvertisedProfiles(assertion, fixture, claims)
  )
);

/**
 * The Core record whose planned trigger a case's absent-advertisement outcome cites. A case lists only a record whose
 * trigger the observation answers: AS-36's approval records are conditioned on a processing permission in a detail
 * (Core 1154), and AS-43's stop-time record on a grant carrying a processing permission (Core 1650).
 * The five AS-37 records share their own support condition and are gated together below.
 */
const REPORTED_UNDER: Readonly<Record<string, string>> = {
  "AS-36/processing-approval": "6.8-20",
  "AS-43/processing-owner-stop-time": "7.18-20",
  // Core 1164 and 1172: a grant or detail carrying the AI training permission. An AS that advertises no processing
  // permission (Core 1144) and refuses the reserved one (Core 1120) issues no such grant.
  "AS-36/training-grant-input-scope": "6.9-2",
  "AS-36/training-consent-expiry": "6.10-2",
};

const PROCESSING_ISSUANCE_DUTIES = ["AS-37a", "AS-37b", "AS-37c", "AS-37d", "AS-37e"] as const;

/** Reads only this issuer's ordinary metadata. Undefined means the actual supported case still runs. */
export function processingIssuanceAvailability(
  response: PdppResponse,
  metadataUrl: string,
  claims?: ProcessingSupportEvidence
): CaseVerdict | undefined {
  const document = object(response.json);
  const issuer = typeof document.issuer === "string" ? URL.parse(document.issuer) : null;
  const expected = issuer && new URL(
    FIXTURE_AS_PATHS.metadata + issuer.pathname.replace(/\/$/u, ""),
    issuer.origin
  ).href;
  const metadataEvidence = [response.evidence];
  // The published evidence URL is redacted to a placeholder origin; the request actually sent is the wire URL.
  if (response.status !== 200 || !expected || expected !== metadataUrl ||
      requestUrlOnWire(response.evidence) !== expected) {
    return notRun(reason.fixture(
      "attributable-processing-metadata",
      "The assessed authorization server's own decoded RFC 8414 metadata response."
    ), metadataEvidence);
  }

  const advertised = document.pdpp_processing_permissions_supported;
  // This wire member is an array (Core 1144). A bare boolean false is malformed, not evidence of absence.
  if (advertised !== undefined &&
      (!Array.isArray(advertised) ||
       !advertised.every((entry) => typeof entry === "string" && URL.canParse(entry)) ||
       new Set(advertised).size !== advertised.length)) {
    return notRun(reason.fixture(
      "decoded-processing-permission-inventory",
      "A missing member or an array of distinct permission identifiers, as Core 1144 defines."
    ), metadataEvidence);
  }
  if (Array.isArray(advertised) && advertised.length > 0) return;
  if (claims?.source.trim() && claims.profiles.length > 0) {
    return fail("The target reports an implemented processing profile, but its own metadata advertises none.", metadataEvidence);
  }

  const evidence = [{
    source: expected,
    observation: "The issuer's RFC 8414 metadata advertises no processing permission: the member is absent or empty (Core 1144).",
  }] as const;
  const decide = (id: typeof PROCESSING_ISSUANCE_DUTIES[number]) => {
    const { trigger } = requirementRecord(id);
    if (trigger.kind === "unconditional") throw new Error(`AS-37 record ${id} needs its processing condition.`);
    return {
      ...notApplicable("This AS supports no processing permission.", {
        condition: { coreLine: trigger.coreLine, condition: trigger.condition },
        evidence,
      }),
      evidence: metadataEvidence,
    };
  };
  return {
    ...decide("AS-37a"),
    byRecord: Object.fromEntries(PROCESSING_ISSUANCE_DUTIES.map((id) => [id, decide(id)])),
  };
}

async function assessAdvertisedProfiles(
  assertion: (typeof PROFILE_ASSERTIONS)[number],
  fixture: LifecycleFixture,
  claims: ProcessingSupportEvidence | undefined
): Promise<CaseVerdict> {
  const metadataResponse = await request(fixture.metadataUrl, fixture.metadataUrl);
  if (assertion.requirement === "AS-37" && assertion.slug === "processing-issuance") {
    const gate = processingIssuanceAvailability(metadataResponse, fixture.metadataUrl, claims);
    if (gate) return gate;
  }
  if (
    metadataResponse.status === 200 &&
    metadataResponse.json &&
    typeof metadataResponse.json === "object" &&
    !Array.isArray(metadataResponse.json)
  ) {
    const metadata = object(metadataResponse.json);
    const advertised = metadata.pdpp_processing_permissions_supported;
    const recordId = REPORTED_UNDER[`${assertion.requirement}/${assertion.slug}`];
    // Core 1144: absent or empty means the AS supports none. With no registered permission (Core 1146) no profile
    // can be defined, so the duty has nothing to exercise (Core 2660). The observed metadata decides, not a claim.
    // The condition is the planned trigger of the record this case reports under; a record with no trigger to cite
    // (an unconditional one) never takes this outcome, so the case falls through to the declared-inventory path.
    const absent =
      recordId === undefined || !processingAdvertisementAbsent(metadata)
        ? undefined
        : processingNotApplicable(recordId, {
            source: fixture.metadataUrl,
            observation: `pdpp_processing_permissions_supported is ${advertised === undefined ? "absent" : "empty"} in the authorization-server metadata (Core 1144), and no processing permission is registered (Core 1146), so no defining profile is registered and supported (Core 2660).`,
          });
    if (absent?.outcome === "not-applicable") {
      return notApplicable(
        "Core 1144: the observed authorization-server metadata advertises no processing permission.",
        {
          condition: absent.condition,
          evidence: absent.evidence,
          recordEvidenceGap: `A deciding observation for the other records this case reports under; the absent advertisement answers only the condition of ${recordId}.`,
        },
        // The metadata reply the absence rests on, so the verdict cites the product's own answer.
        [metadataResponse.evidence]
      );
    }
  }
  if (!claims?.source.trim()) {
    return notRun(
      reason.input(
        INPUT.capability("processing-profiles"),
        "No sourced profile inventory to compare with independently registered permissions."
      )
    );
  }
  if (
    metadataResponse.status !== 200 ||
    !metadataResponse.json ||
    typeof metadataResponse.json !== "object" ||
    Array.isArray(metadataResponse.json)
  ) {
    return inconclusive("The fixture authorization server's permission advertisement could not be observed.");
  }
  const applicable = advertisedRegistrations(metadataResponse.json, claims, assertion.applies);
  if ("outcome" in applicable) {
    return applicable;
  }
  const missing: string[] = [];
  let contradiction: CaseVerdict | undefined;
  for (const entry of applicable) {
    let probe: ProcessingProfileProbe | null | undefined;
    try {
      // biome-ignore lint/performance/noAwaitInLoops: The fixture is isolated for one profile at a time.
      probe = await fixture.processingProfile?.({ id: entry.id, version: entry.version, sha256: entry.sha256 });
    } catch {
      missing.push(`The ${entry.id} profile probe did not return an observation.`);
      continue;
    }
    if (!probe) {
      missing.push(`No operation, acquisition and artifact observations for ${entry.id}.`);
      continue;
    }
    const verdict = await exerciseProfileAssertion(assertion, entry, probe);
    if (verdict.outcome === "fail") {
      contradiction ??= verdict;
    } else if (verdict.outcome !== "pass") {
      missing.push("detail" in verdict ? verdict.detail : verdict.reason.text);
    }
  }
  if (contradiction) {
    return contradiction;
  }
  return missing.length > 0
    ? notRun(reason.fixture("observed-registered-processing-profile", missing.join(" ")))
    : pass();
}
