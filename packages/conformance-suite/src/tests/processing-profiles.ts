// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { createHash, randomUUID } from "node:crypto";
import type { TargetAdapter } from "../harness/adapter.ts";
import { FIXTURE_AS_PATHS } from "../harness/evidence-routes.ts";
import { request } from "../harness/http.ts";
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
import type { CoreCondition } from "../requirements/catalog.ts";
import { requirementById } from "../requirements/catalog.ts";
import { CLAUSE_MATRIX } from "../requirements/matrix.ts";
import { CORE_RECORDS } from "../requirements/records/index.ts";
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
    async (fixture, _deployment, adapter) => {
      const absent = await processingAbsence(assertion, adapter);
      return absent ?? assessAdvertisedProfiles(assertion, fixture, adapter.processingSupport);
    }
  )
);

const TRAILING_SLASH = /\/$/u;
// Core 2660: "This rule also applies to processing subcases until the defining profile is registered and supported."
const PROCESSING_SUBCASE_RULE: CoreCondition = {
  coreLine: 2660,
  condition: "processing subcases until the defining profile is registered and supported",
};

/**
 * The permission advertisement of the issuer the target configured (`authorizationServerUrl`), read from the RFC 8414
 * route that issuer defines. The issuer comes from the target's configuration, never from the document: the document
 * counts only when its `issuer` equals the configured string unmodified (RFC 8414 Section 3.3). Any other answer is
 * no observation.
 */
async function observeTrustedAdvertisement(
  adapter: Pick<TargetAdapter, "authorizationServerUrl">
): Promise<{ readonly metadata: Readonly<Record<string, unknown>>; readonly source: string } | undefined> {
  const issuer = adapter.authorizationServerUrl;
  const parsed = issuer ? URL.parse(issuer) : null;
  if (!(issuer && parsed) || issuer !== issuer.trim()) {
    return;
  }
  const path = `${FIXTURE_AS_PATHS.metadata}${parsed.pathname.replace(TRAILING_SLASH, "")}`;
  let response: Awaited<ReturnType<typeof request>>;
  try {
    response = await request(parsed.origin, path);
  } catch {
    return;
  }
  const { json } = response;
  if (response.status !== 200 || !json || typeof json !== "object" || Array.isArray(json)) {
    return;
  }
  const metadata = json as Readonly<Record<string, unknown>>;
  return metadata.issuer === issuer ? { metadata, source: `${parsed.origin}${path}` } : undefined;
}

/**
 * Core 1144: absent or empty means the AS supports none. The same test as `processingAdvertisementAbsent` in
 * authorization-profile-absence.ts, which imports this file and so cannot be imported here.
 */
function advertisesNone(metadata: Readonly<Record<string, unknown>>): boolean {
  const advertised = metadata.pdpp_processing_permissions_supported;
  return (
    !hasRegisteredProcessingPermissions() &&
    (advertised === undefined || (Array.isArray(advertised) && !advertised.length))
  );
}

/**
 * The one Core condition under which every Core record this legacy case decides is not applicable, or undefined when
 * the records differ, one is unconditional, or one is not an optional-capability or conditional duty. A case that no
 * record links is judged by Core 2660 itself.
 */
function absenceCondition(caseId: string): CoreCondition | undefined {
  const triggers = CLAUSE_MATRIX.filter(({ caseIds }) => caseIds.includes(caseId)).map(
    ({ clauseId }) => CORE_RECORDS.find(({ id }) => id === clauseId)?.trigger
  );
  if (!triggers.length) {
    return PROCESSING_SUBCASE_RULE;
  }
  const [first] = triggers;
  return first &&
    first.kind !== "unconditional" &&
    triggers.every(
      (trigger) =>
        trigger?.kind === first.kind && trigger.coreLine === first.coreLine && trigger.condition === first.condition
    )
    ? { coreLine: first.coreLine, condition: first.condition }
    : undefined;
}

/**
 * Not applicable only on the target's own observed answer: the metadata of the configured issuer
 * advertises no processing permission (Core 1144) and no permission is registered (Core 1146, 2660). Anything less,
 * including a document whose issuer differs from the configured one, leaves the case to its other paths.
 */
async function processingAbsence(
  assertion: (typeof PROFILE_ASSERTIONS)[number],
  adapter: TargetAdapter
): Promise<CaseVerdict | undefined> {
  const observed = await observeTrustedAdvertisement(adapter);
  if (!(observed && advertisesNone(observed.metadata))) {
    return;
  }
  const condition = absenceCondition(`${assertion.requirement}/${assertion.slug}`);
  return (
    condition &&
    notApplicable(`Core line ${condition.coreLine}: the authorization server advertises no processing permission.`, {
      condition,
      evidence: [
        {
          source: observed.source,
          observation:
            "The metadata document of the configured issuer, with an equal `issuer`, lists no pdpp_processing_permissions_supported entry, so the AS supports no processing permission (Core 1144). No processing permission is registered (Core 1146).",
        },
      ],
    })
  );
}

async function assessAdvertisedProfiles(
  assertion: (typeof PROFILE_ASSERTIONS)[number],
  fixture: LifecycleFixture,
  claims: ProcessingSupportEvidence | undefined
): Promise<CaseVerdict> {
  if (!claims?.source.trim()) {
    return notRun(
      reason.input(
        INPUT.capability("processing-profiles"),
        "No sourced profile inventory to compare with independently registered permissions."
      )
    );
  }
  const metadataResponse = await request(fixture.metadataUrl, fixture.metadataUrl);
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
