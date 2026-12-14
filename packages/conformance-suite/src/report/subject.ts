// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

// The exact party and deployment a report or a signed statement describes.
// A display version never identifies a subject: only digests and identities do.
// Design: docs/design/conformance-report-model.md, sections 4 and 6.

/** The party that carries responsibility for the assessed role. */
export interface SubjectParty {
  /** The PDPP client identity, when the grant-bound client is the subject. */
  readonly clientId?: string;
  /** The organization or app that the report names as the subject. */
  readonly id: string;
  /** The issuer context, when the client's issuer binding is part of the claim. */
  readonly issuer?: string;
}

/** Everything that must match for a finding to describe this subject and no other. */
export interface SubjectPins {
  /** Full runtime artifact digests (image or bundle) of each evaluated workload. Order does not matter. */
  readonly artifactSha256: readonly string[];
  /** SHA-256 of the flag and configuration set that determines the evaluated behavior. */
  readonly configSha256: string;
  readonly party: SubjectParty;
}

/** The release that serves production, as a deployer records it. */
export interface ProductionRelease {
  readonly artifactSha256: readonly string[];
  readonly configSha256: string;
  /** The party the deployer recorded this release for. A release record binds to its party like any pin. */
  readonly party: SubjectParty;
}

/**
 * `matches-supplied-production` states only that the tested pins equal the production release the caller
 * supplied. Nothing in the run observes what production serves, so the label never says "production".
 */
export type DeploymentScope = "test-deployment" | "matches-supplied-production";

const isObjectLike = (value: unknown): value is SubjectParty => typeof value === "object" && value !== null;

export class SubjectPinError extends Error {}

export function byCode(a: string, b: string): number {
  if (a === b) {
    return 0;
  }
  return a < b ? -1 : 1;
}
const SHA256 = /^[a-f0-9]{64}$/u;
// biome-ignore lint/suspicious/noControlCharactersInRegex: reject terminal and bidi controls in untrusted metadata.
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028-\u202e\u2066-\u2069]/u;

function record(value: unknown, label: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new SubjectPinError(`${label} must be an object.`);
  }
  return value as Record<string, unknown>;
}

function line(value: unknown, label: string): string {
  if (typeof value !== "string" || value.trim() === "" || CONTROL.test(value)) {
    throw new SubjectPinError(`${label} must be nonempty single-line text.`);
  }
  return value;
}

/** A SHA-256 digest is the same digest in either case, so it is read in lowercase. */
function digest(value: unknown, label: string): string {
  const lower = typeof value === "string" ? value.toLowerCase() : value;
  if (typeof lower !== "string" || !SHA256.test(lower)) {
    throw new SubjectPinError(`${label} must be a SHA-256 digest.`);
  }
  return lower;
}

/** A pin names only fields this contract knows. An extra member could be the one that tells two subjects apart. */
function onlyKnown(value: Record<string, unknown>, known: readonly string[], label: string): void {
  if (Object.keys(value).some((key) => !known.includes(key))) {
    throw new SubjectPinError(`${label} has a field this report cannot compare.`);
  }
}

function digests(value: unknown, label: string): readonly string[] {
  if (!Array.isArray(value) || value.length === 0) {
    throw new SubjectPinError(`${label} must list at least one artifact digest.`);
  }
  const all = value.map((entry, index) => digest(entry, `${label} entry ${index + 1}`));
  if (new Set(all).size !== all.length) {
    throw new SubjectPinError(`${label} repeats a digest.`);
  }
  return [...all].sort(byCode);
}

/** Read untrusted subject pins. Artifact digests come back sorted so comparison ignores order. */
export function readSubjectPins(value: unknown, label = "Subject"): SubjectPins {
  const pins = record(value, label);
  onlyKnown(pins, ["party", "artifactSha256", "configSha256"], label);
  const party = record(pins.party, `${label} party`);
  onlyKnown(party, ["id", "clientId", "issuer"], `${label} party`);
  return {
    party: {
      id: line(party.id, `${label} party id`),
      ...(party.clientId === undefined ? {} : { clientId: line(party.clientId, `${label} client identity`) }),
      ...(party.issuer === undefined ? {} : { issuer: line(party.issuer, `${label} issuer`) }),
    },
    artifactSha256: digests(pins.artifactSha256, `${label} artifactSha256`),
    configSha256: digest(pins.configSha256, `${label} configSha256`),
  };
}

/** Names of the fields that differ. An empty list means the two pins describe the same subject. */
export function subjectMismatches(expected: SubjectPins, claimed: SubjectPins): readonly string[] {
  const differs: string[] = [];
  if (expected.party.id !== claimed.party.id) {
    differs.push("party.id");
  }
  if (expected.party.clientId !== claimed.party.clientId) {
    differs.push("party.clientId");
  }
  if (expected.party.issuer !== claimed.party.issuer) {
    differs.push("party.issuer");
  }
  const mine = [...expected.artifactSha256].sort(byCode);
  const theirs = [...claimed.artifactSha256].sort(byCode);
  if (mine.length !== theirs.length || mine.some((entry, index) => entry !== theirs[index])) {
    differs.push("artifactSha256");
  }
  if (expected.configSha256 !== claimed.configSha256) {
    differs.push("configSha256");
  }
  return differs;
}

/**
 * The tested artifacts and configuration must equal the production release the caller supplied.
 * Anything less keeps the test-deployment scope. Equality with a supplied record does not show that
 * production runs those pins, so the label stays qualified.
 */
export function deploymentScope(
  tested: SubjectPins,
  production: ProductionRelease | undefined
): { readonly scope: DeploymentScope; readonly reason: string } {
  if (production === undefined) {
    return { scope: "test-deployment", reason: "No production release is named, so production attribution is open." };
  }
  if (!isObjectLike(production.party)) {
    return { scope: "test-deployment", reason: "The production release does not name its party." };
  }
  const differs = subjectMismatches(tested, { ...production, party: production.party });
  if (differs.some((field) => field.startsWith("party."))) {
    return { scope: "test-deployment", reason: "The production release names a different party than the tested one." };
  }
  if (differs.includes("artifactSha256")) {
    return { scope: "test-deployment", reason: "The tested artifact digests differ from the production release." };
  }
  if (differs.includes("configSha256")) {
    return {
      scope: "test-deployment",
      reason: "The tested configuration digest differs from the production configuration.",
    };
  }
  return {
    scope: "matches-supplied-production",
    reason:
      "Artifact and configuration digests match the supplied production release. Production itself was not observed.",
  };
}
