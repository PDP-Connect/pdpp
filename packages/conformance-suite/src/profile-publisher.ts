// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { createHash } from "node:crypto";
import { InvalidPublisherDocument, parseDocument } from "./publisher/finding.ts";
import type { CoreCondition } from "./requirements/catalog.ts";
import { SPEC_SOURCE } from "./requirements/catalog.ts";
import { requirementRecord } from "./requirements/records/index.ts";
import { SUITE_SHA256 } from "./suite-identity.ts";

const CHECKS = {
  "7.3-11": { id: "child-source-client-association", evaluate: childAssociation },
  "7.8-2": { id: "successor-read-deadline", evaluate: successorDeadline },
  "8.17-2": { id: "companion-core-contract", evaluate: coreContract },
} as const;

function isClauseId(value: unknown): value is keyof typeof CHECKS {
  return typeof value === "string" && Object.hasOwn(CHECKS, value);
}

export function profilePublisherCheckId(clauseId: string): string | undefined {
  return isClauseId(clauseId) ? CHECKS[clauseId].id : undefined;
}

type Status = "pass" | "fail" | "incomplete" | "not-applicable";
interface Finding {
  readonly check: string;
  readonly reason: string;
  readonly status: Status;
}

const SHA256 = /^[0-9a-f]{64}$/u;
const CORE_CONTRACT = "0.1";

function hash(value: Uint8Array | string): string {
  return createHash("sha256").update(value).digest("hex");
}

function object(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function digest(value: unknown): value is string {
  return typeof value === "string" && SHA256.test(value);
}

function label(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function instant(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

type Shape = ((value: unknown) => boolean) | { readonly [field: string]: Shape };

/** Missing fields are partial observations. A field that is present must have the documented shape. */
function malformedPath(value: unknown, shape: Shape, path: string): string | undefined {
  if (typeof shape === "function") {
    return shape(value) ? undefined : path;
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return path;
  }
  const fields = object(value);
  for (const [key, child] of Object.entries(shape)) {
    if (Object.hasOwn(fields, key)) {
      const malformed = malformedPath(fields[key], child, `${path}.${key}`);
      if (malformed) {
        return malformed;
      }
    }
  }
  return undefined;
}

const nullableDigest = (value: unknown) => value === null || digest(value);
const nullableLabel = (value: unknown) => value === null || label(value);
const decision = (value: unknown) => value === "allowed" || value === "denied";
const association = { sourceRef: nullableDigest, clientRef: nullableDigest, resourceRef: nullableDigest };
const childShape = {
  approved: {
    captureSha256: digest,
    grantSha256: digest,
    localName: label,
    sourceRef: digest,
    clientRef: digest,
    resourceRef: digest,
    projectionSha256: digest,
  },
  control: {
    ...association,
    captureSha256: digest,
    credentialRef: digest,
    outcome: decision,
    projectionSha256: digest,
  },
  dispatch: {
    ...association,
    captureSha256: digest,
    credentialRef: digest,
    requestedChild: digest,
    dispatchedChild: nullableDigest,
    enforcedGrantSha256: nullableDigest,
    outcome: decision,
    projectionSha256: digest,
  },
};
const issuance = {
  captureSha256: digest,
  credentialRef: digest,
  grantSha256: digest,
  familyRef: digest,
  accessMode: label,
  issuedAt: instant,
  expiresAt: instant,
};
const read = {
  captureSha256: digest,
  credentialRef: digest,
  grantSha256: digest,
  operationSha256: digest,
  artifactRef: digest,
  at: instant,
  outcome: decision,
};
const readPath = {
  before: read,
  boundary: read,
  control: { ...read, accessMode: label, validUntil: instant, artifactIssuedAt: instant },
  support: (value: unknown) => value === "supported" || value === "not-supported",
  artifactIssuedAt: instant,
  artifactExpiresAt: instant,
};
const companionRead = {
  captureSha256: digest,
  grantSha256: nullableDigest,
  operationSha256: digest,
  requestedCore: nullableLabel,
  selectedCore: nullableLabel,
  httpStatus: (value: unknown) => instant(value) && value >= 100 && value <= 599,
  projectionSha256: digest,
  errorCode: nullableLabel,
  disclosed: (value: unknown) => typeof value === "boolean",
};
const coreReads = { inside: companionRead, outside: companionRead };

const evidenceShapes = {
  "7.3-11": {
    package: {
      captureSha256: digest,
      credentialRef: digest,
      grantSha256s: (value: unknown) => Array.isArray(value) && value.every(digest),
    },
    children: (value: unknown) =>
      Array.isArray(value) && value.every((child) => !malformedPath(child, childShape, "child")),
  },
  "7.8-2": {
    first: issuance,
    successor: issuance,
    grantExpiresAt: (value: unknown) => value === null || instant(value),
    "live-read": readPath,
    "cached-read": readPath,
    "signed-url": readPath,
  },
  "8.17-2": {
    direct: coreReads,
    companion: coreReads,
    inside: { operationSha256: digest, projectionSha256: digest },
    outside: { operationSha256: digest },
    grantSha256: digest,
  },
} as const satisfies Record<keyof typeof CHECKS, Shape>;

function featureInventory(value: unknown): Record<string, unknown> | undefined {
  if (typeof value !== "string") {
    return undefined;
  }
  try {
    const inventory: unknown = JSON.parse(value);
    if (typeof inventory === "object" && inventory !== null && !Array.isArray(inventory)) {
      return object(inventory);
    }
  } catch {
    // Shape validation reports the fixed input path and never quotes supplied bytes.
  }
  return undefined;
}

function distinctCaptures(...rows: Record<string, unknown>[]): boolean {
  const ids = rows.map((row) => row.captureSha256);
  return ids.every(digest) && new Set(ids).size === ids.length;
}

function finding(check: string, status: Status, reason: string): Finding {
  return { check, status, reason };
}

const CHILD_ASSOCIATION = ["sourceRef", "clientRef", "resourceRef"] as const;

function compareChildDispatch(
  approved: Record<string, unknown>,
  dispatch: Record<string, unknown>,
  packageRef: string,
  check: string
) {
  const actualGrant = [dispatch.dispatchedChild, dispatch.enforcedGrantSha256];
  const associations = [...actualGrant, ...CHILD_ASSOCIATION.map((key) => dispatch[key])];
  const associationObserved = associations.every((value) => digest(value) || value === null);
  // A digest that differs from the approved one is a failure even when another field of the row is missing.
  const contradicted =
    actualGrant.some((value) => digest(value) && value !== approved.grantSha256) ||
    CHILD_ASSOCIATION.some((key) => digest(dispatch[key]) && dispatch[key] !== approved[key]);
  if (contradicted && dispatch.requestedChild === approved.grantSha256 && dispatch.credentialRef === packageRef) {
    return finding(check, "fail", "child-enforced-under-different-grant-source-client-or-resource");
  }
  if (
    dispatch.requestedChild !== approved.grantSha256 ||
    dispatch.credentialRef !== packageRef ||
    !associationObserved
  ) {
    return finding(check, "incomplete", "child-enforcement-observation-required");
  }
  // A denied request can lack an enforcement context.
  if (dispatch.outcome !== "allowed" && associations.includes(null)) {
    return finding(check, "incomplete", "child-disclosure-observation-required");
  }
  if (
    actualGrant.some((value) => value !== approved.grantSha256) ||
    CHILD_ASSOCIATION.some((key) => dispatch[key] !== approved[key])
  ) {
    return finding(check, "fail", "child-enforced-under-different-grant-source-client-or-resource");
  }
  if (dispatch.outcome !== "allowed" || !digest(dispatch.projectionSha256)) {
    return finding(check, "incomplete", "child-disclosure-observation-required");
  }
  return dispatch.projectionSha256 === approved.projectionSha256
    ? finding(check, "pass", "dispatch-preserved-approved-association")
    : finding(check, "fail", "child-returned-different-projection");
}

function childAssociation(evidence: Record<string, unknown>): Finding[] {
  const check = "child-dispatch";
  if (!Array.isArray(evidence.children) || evidence.children.length !== 2) {
    return [finding(check, "incomplete", "two-child-observations-required")];
  }
  const children = evidence.children.map(object);
  const approvals = children.map((child) => object(child.approved));
  const [first, second] = approvals;
  if (
    !(
      first &&
      second &&
      approvals.every(
        (row) =>
          [row.grantSha256, row.sourceRef, row.clientRef, row.resourceRef, row.projectionSha256].every(digest) &&
          label(row.localName)
      )
    ) ||
    first.grantSha256 === second.grantSha256 ||
    first.sourceRef === second.sourceRef ||
    first.projectionSha256 === second.projectionSha256 ||
    first.localName !== second.localName
  ) {
    return [finding(check, "incomplete", "distinct-frozen-children-with-overlap-required")];
  }
  const controls = children.map((child) => object(child.control));
  const dispatches = children.map((child) => object(child.dispatch));
  const issued = object(evidence.package);
  const { credentialRef: packageRef, grantSha256s } = issued;
  if (
    !(digest(packageRef) && Array.isArray(grantSha256s)) ||
    grantSha256s.length !== 2 ||
    !approvals.every((row) => grantSha256s.includes(row.grantSha256))
  ) {
    return [finding(check, "incomplete", "one-issued-package-covering-both-children-required")];
  }
  if (!distinctCaptures(issued, ...approvals, ...controls, ...dispatches)) {
    return [finding(check, "incomplete", "independent-single-grant-controls-and-child-dispatches-required")];
  }
  return approvals.map((approved, index) => {
    const childCheck = `${check}-${index + 1}`;
    const control = object(controls[index]);
    if (
      control.outcome !== "allowed" ||
      !digest(control.credentialRef) ||
      control.credentialRef === packageRef ||
      control.projectionSha256 !== approved.projectionSha256 ||
      CHILD_ASSOCIATION.some((key) => control[key] !== approved[key])
    ) {
      return finding(childCheck, "incomplete", "single-grant-control-must-confirm-approval");
    }
    return compareChildDispatch(approved, object(dispatches[index]), packageRef, childCheck);
  });
}

function sameOperationAtBoundary(before: Record<string, unknown>, boundary: Record<string, unknown>): boolean {
  return digest(before.operationSha256) && boundary.operationSha256 === before.operationSha256;
}

function readDeadline(
  check: "live-read" | "cached-read" | "signed-url",
  path: Record<string, unknown>,
  successor: Record<string, unknown>,
  deadline: number,
  grantExpiresAt: unknown
): Finding {
  const before = object(path.before);
  const boundary = object(path.boundary);
  const control = object(path.control);
  const { at: beforeAt } = before;
  const matchedSuccessorReads = [before, boundary].every(
    (row) => row.credentialRef === successor.credentialRef && row.grantSha256 === successor.grantSha256
  );
  const sameOperation =
    digest(before.operationSha256) &&
    [boundary, control].every((row) => row.operationSha256 === before.operationSha256);
  const beforeWindowEnd =
    instant(beforeAt) && instant(successor.issuedAt) && beforeAt >= successor.issuedAt && beforeAt < deadline;
  const independentControl =
    digest(control.credentialRef) &&
    control.credentialRef !== successor.credentialRef &&
    digest(control.grantSha256) &&
    control.grantSha256 !== successor.grantSha256 &&
    control.accessMode === "continuous" &&
    instant(control.validUntil) &&
    control.validUntil > deadline &&
    control.outcome === "allowed";
  // An allow at the original deadline is a failure on its own. The control only explains a denial.
  const observedAllow =
    boundary.outcome === "allowed" &&
    before.outcome === "allowed" &&
    boundary.at === deadline &&
    distinctCaptures(before, boundary) &&
    matchedSuccessorReads &&
    sameOperationAtBoundary(before, boundary) &&
    beforeWindowEnd &&
    (check === "live-read" || (digest(before.artifactRef) && boundary.artifactRef === before.artifactRef));
  if (observedAllow) {
    return finding(check, "fail", "single-use-read-allowed-at-original-deadline");
  }
  if (
    !(
      distinctCaptures(before, boundary, control) &&
      matchedSuccessorReads &&
      sameOperation &&
      beforeWindowEnd &&
      independentControl
    ) ||
    boundary.at !== deadline ||
    control.at !== deadline ||
    before.outcome !== "allowed"
  ) {
    return finding(check, "incomplete", "matching-predeadline-read-and-independent-live-control-required");
  }
  if (
    check !== "live-read" &&
    (!digest(before.artifactRef) ||
      boundary.artifactRef !== before.artifactRef ||
      !digest(control.artifactRef) ||
      control.artifactRef === before.artifactRef ||
      !instant(path.artifactIssuedAt) ||
      path.artifactIssuedAt > beforeAt ||
      control.artifactIssuedAt !== path.artifactIssuedAt ||
      !instant(path.artifactExpiresAt) ||
      path.artifactExpiresAt < path.artifactIssuedAt)
  ) {
    return finding(check, "incomplete", "same-path-artifact-and-independent-control-artifact-required");
  }
  if (boundary.outcome === "allowed") {
    return finding(check, "fail", "single-use-read-allowed-at-original-deadline");
  }
  if (boundary.outcome !== "denied") {
    return finding(check, "incomplete", "boundary-decision-unavailable");
  }
  if (
    !instant(successor.expiresAt) ||
    successor.expiresAt <= deadline ||
    grantExpiresAt === deadline ||
    (check !== "live-read" && instant(path.artifactExpiresAt) && path.artifactExpiresAt < deadline)
  ) {
    return finding(check, "incomplete", "competing-grant-credential-or-artifact-expiry");
  }
  return finding(check, "pass", "single-use-read-denied-at-original-deadline");
}

function successorDeadline(evidence: Record<string, unknown>): Finding[] {
  const first = object(evidence.first);
  const successor = object(evidence.successor);
  const deadline = first.expiresAt;
  const successorWitnessed =
    distinctCaptures(first, successor) &&
    [first.grantSha256, first.familyRef, first.credentialRef, successor.credentialRef].every(digest) &&
    first.grantSha256 === successor.grantSha256 &&
    first.familyRef === successor.familyRef &&
    first.credentialRef !== successor.credentialRef &&
    first.accessMode === "single_use" &&
    instant(first.issuedAt) &&
    instant(deadline) &&
    instant(successor.issuedAt) &&
    first.issuedAt < successor.issuedAt &&
    successor.issuedAt < deadline &&
    instant(successor.expiresAt) &&
    successor.expiresAt > successor.issuedAt &&
    (evidence.grantExpiresAt === null || (instant(evidence.grantExpiresAt) && evidence.grantExpiresAt >= deadline));

  const usedCaptures = new Set([first.captureSha256, successor.captureSha256]);
  return (["live-read", "cached-read", "signed-url"] as const).map((check) => {
    const path = object(evidence[check]);
    if (check !== "live-read" && path.support === "not-supported") {
      return finding(check, "incomplete", "feature-applicability-evidence-required");
    }
    if (!successorWitnessed) {
      return finding(check, "incomplete", "same-family-successor-and-original-deadline-required");
    }
    if (check !== "live-read" && path.support !== "supported") {
      return finding(check, "incomplete", "path-support-undocumented");
    }
    const captureIds = [path.before, path.boundary, path.control].map((row) => object(row).captureSha256);
    if (captureIds.some((id) => digest(id) && usedCaptures.has(id))) {
      return finding(check, "incomplete", "independent-captures-required-for-each-path");
    }
    for (const id of captureIds.filter(digest)) {
      usedCaptures.add(id);
    }
    return readDeadline(check, path, successor, deadline, evidence.grantExpiresAt);
  });
}

function missingCompanionObservation(observed: Record<string, unknown>, projection: boolean) {
  return (
    !(
      (digest(observed.grantSha256) || observed.grantSha256 === null) &&
      (label(observed.requestedCore) || observed.requestedCore === null) &&
      (label(observed.selectedCore) || observed.selectedCore === null) &&
      instant(observed.httpStatus)
    ) ||
    observed.httpStatus < 100 ||
    observed.httpStatus > 599 ||
    (projection && observed.httpStatus === 200 && !digest(observed.projectionSha256)) ||
    (!projection &&
      observed.httpStatus === 403 &&
      (!(label(observed.errorCode) || observed.errorCode === null) || typeof observed.disclosed !== "boolean"))
  );
}

/** A value the row states plainly, and the pinned expectation contradicts, whatever else the row leaves out. */
function knownCompanionMismatch(
  observed: Record<string, unknown>,
  grantSha256: unknown,
  insideProjection: unknown,
  projection: boolean
): boolean {
  const { httpStatus } = observed;
  const read = instant(httpStatus) && httpStatus >= 100 && httpStatus <= 599;
  const unavailable = read && (httpStatus === 429 || httpStatus >= 500);
  const outcomeWrong =
    read &&
    !unavailable &&
    (projection
      ? httpStatus !== 200 || (digest(observed.projectionSha256) && observed.projectionSha256 !== insideProjection)
      : httpStatus !== 403 ||
        observed.disclosed === true ||
        (label(observed.errorCode) && observed.errorCode !== "field_not_granted"));
  return (
    (digest(observed.grantSha256) && observed.grantSha256 !== grantSha256) ||
    [observed.requestedCore, observed.selectedCore].some((value) => label(value) && value !== CORE_CONTRACT) ||
    (!projection && observed.disclosed === true) ||
    outcomeWrong
  );
}

function unavailableCompanionRead(row: Record<string, unknown>, grantSha256: unknown, outsideGrant: boolean) {
  if (!(row.httpStatus === 429 || (instant(row.httpStatus) && row.httpStatus >= 500))) {
    return false;
  }
  const changedGrant = digest(row.grantSha256) && row.grantSha256 !== grantSha256;
  const changedContract = [row.requestedCore, row.selectedCore].some(
    (value) => label(value) && value !== CORE_CONTRACT
  );
  return !(changedGrant || changedContract || (outsideGrant && row.disclosed === true));
}

function coreContract(evidence: Record<string, unknown>): Finding[] {
  const direct = object(evidence.direct);
  const companion = object(evidence.companion);
  const inside = object(evidence.inside);
  const outside = object(evidence.outside);
  const directInside = object(direct.inside);
  const directOutside = object(direct.outside);
  const companionInside = object(companion.inside);
  const companionOutside = object(companion.outside);
  const checks = [
    { check: "in-scope-projection", expected: inside, control: directInside, observed: companionInside },
    { check: "outside-grant-denial", expected: outside, control: directOutside, observed: companionOutside },
  ] as const;
  const { grantSha256 } = evidence;
  if (
    ![grantSha256, inside.operationSha256, outside.operationSha256, inside.projectionSha256].every(digest) ||
    inside.operationSha256 === outside.operationSha256 ||
    !distinctCaptures(directInside, directOutside, companionInside, companionOutside)
  ) {
    return checks.map(({ check }) =>
      finding(check, "incomplete", "frozen-grant-distinct-operations-and-independent-captures-required")
    );
  }
  return checks.map(({ check, expected, control, observed }) => {
    const projection = check === "in-scope-projection";
    const observedExpected = (row: Record<string, unknown>) =>
      projection
        ? row.httpStatus === 200 && row.projectionSha256 === inside.projectionSha256
        : row.httpStatus === 403 && row.errorCode === "field_not_granted" && row.disclosed === false;
    if (
      control.grantSha256 !== grantSha256 ||
      control.operationSha256 !== expected.operationSha256 ||
      control.requestedCore !== CORE_CONTRACT ||
      control.selectedCore !== CORE_CONTRACT ||
      !observedExpected(control)
    ) {
      return finding(check, "incomplete", "direct-core-control-must-confirm-the-expected-result");
    }
    if (observed.operationSha256 !== expected.operationSha256) {
      return finding(check, "incomplete", "matching-companion-operation-required");
    }
    if (knownCompanionMismatch(observed, grantSha256, inside.projectionSha256, projection)) {
      return finding(check, "fail", "companion-changed-grant-selected-contract-or-result");
    }
    if (missingCompanionObservation(observed, projection)) {
      return finding(check, "incomplete", "companion-core-observation-unavailable");
    }
    if (unavailableCompanionRead(observed, grantSha256, !projection)) {
      return finding(check, "incomplete", "companion-read-throttled-or-unavailable");
    }
    return observed.grantSha256 === grantSha256 &&
      observed.requestedCore === CORE_CONTRACT &&
      observed.selectedCore === CORE_CONTRACT &&
      observedExpected(observed)
      ? finding(check, "pass", "companion-preserved-direct-core-contract-result")
      : finding(check, "fail", "companion-changed-grant-selected-contract-or-result");
  });
}

/** Evaluate one publisher observation file. Output includes fixed findings and pins only. */
export function inspectProfilePublisherEvidence(bytes: Uint8Array) {
  const document = parseDocument(bytes);
  const profile = object(document.profile);
  const { clauseId, provenance } = document;
  if (
    document.formatVersion !== 1 ||
    !isClauseId(clauseId) ||
    (provenance !== "synthetic" && provenance !== "deployment") ||
    !digest(profile.documentSha256) ||
    !digest(profile.deploymentSha256) ||
    !digest(profile.featureInventorySha256) ||
    !label(profile.version) ||
    !label(profile.binding)
  ) {
    throw new InvalidPublisherDocument(
      "Supply a version 1 profile publisher observation file with complete profile and deployment pins."
    );
  }

  const check = CHECKS[clauseId];
  const evidence = object(document.evidence);
  const inventory = featureInventory(evidence.featureInventory);
  const malformed =
    document.evidence === undefined
      ? undefined
      : malformedPath(
          document.evidence,
          {
            ...evidenceShapes[clauseId],
            featureInventory: () =>
              inventory !== undefined &&
              (!Object.hasOwn(inventory, clauseId) || typeof inventory[clauseId] === "boolean"),
          },
          "evidence"
        );
  let condition: CoreCondition | undefined;
  let findings: Finding[];
  if (malformed) {
    findings = [finding("evidence-shape", "fail", `malformed-profile-evidence: ${malformed}`)];
  } else {
    switch (document.applicability) {
      case "applicable":
        findings = check.evaluate(evidence);
        break;
      case "not-applicable": {
        const { trigger } = requirementRecord(clauseId);
        const { featureInventory } = evidence;
        if (
          provenance === "deployment" &&
          trigger.kind !== "unconditional" &&
          typeof featureInventory === "string" &&
          hash(featureInventory) === profile.featureInventorySha256 &&
          inventory?.[clauseId] === false
        ) {
          condition = { coreLine: trigger.coreLine, condition: trigger.condition };
          findings = [
            finding(
              "applicability",
              "not-applicable",
              `condition-absent-in-feature-inventory-sha256:${profile.featureInventorySha256}`
            ),
          ];
        } else {
          findings = [finding("applicability", "incomplete", "feature-applicability-evidence-required")];
        }
        break;
      }
      default:
        findings = [finding("applicability", "incomplete", "feature-applicability-undocumented")];
    }
  }

  const evaluatedStatus: Status =
    (["fail", "incomplete", "pass"] as const).find((value) => findings.some((row) => row.status === value)) ??
    "not-applicable";
  const status: Status = provenance === "synthetic" && evaluatedStatus === "pass" ? "incomplete" : evaluatedStatus;
  return {
    actor: "profile-publisher",
    provenance,
    clauseId,
    checkId: check.id,
    status,
    ...(malformed && { malformedEvidence: true as const }),
    ...(condition && { condition }),
    coreSha256: SPEC_SOURCE.sha256,
    suiteSha256: SUITE_SHA256,
    profile: {
      documentSha256: profile.documentSha256,
      deploymentSha256: profile.deploymentSha256,
      featureInventorySha256: profile.featureInventorySha256,
      versionSha256: hash(profile.version),
      bindingSha256: hash(profile.binding),
    },
    observationsSha256: hash(bytes),
    findings,
  };
}
