// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Applicability is a finding, not a switch. A capability or topology flag says what a
// target claims; it can start a case, never remove a duty. A duty leaves the assessment
// as Not applicable only when evidence the design names shows the Core condition is false
// (conformance-report-model §1, §2): a role manifest or verified metadata. Everything
// else is Not run, naming the evidence that would settle it.

import { createHash } from "node:crypto";
import type { AssertionEvidence } from "../report/result.ts";
import type { NeedCode, Reason } from "../report/verdict.ts";
import { INPUT, reason } from "../report/verdict.ts";
import type { CoreCondition } from "./catalog.ts";

/**
 * Evidence the design accepts for a topology condition. A bare flag or an operator's say-so is not on the list.
 * `observed-process` is the suite's own reading of the machine it runs on, so a declaration file may not carry it.
 */
export const TOPOLOGY_EVIDENCE_KINDS = ["role-manifest", "verified-metadata", "observed-process"] as const;
export type TopologyEvidenceKind = (typeof TOPOLOGY_EVIDENCE_KINDS)[number];

export interface TopologyEvidence {
  readonly kind: TopologyEvidenceKind;
  /** Legacy prose may be parsed for compatibility but is never evidence. */
  readonly observation?: string;
  /** The independently observed state and content identity of its evidence document. */
  readonly observedState?: "separated" | "co-located";
  readonly sha256?: string;
  readonly source: string;
}

/** What the target declares about how its authorization server and resource server are deployed. */
export type TopologyDeclaration =
  | { readonly state: "separated"; readonly evidence: readonly TopologyEvidence[] }
  | { readonly state: "co-located"; readonly evidence: readonly TopologyEvidence[] }
  | { readonly state: "unknown" };

export type ApprovalCapability = "identifier-election" | "representative-approval";

export interface ApprovalCapabilityDeclaration {
  readonly supported: boolean;
  /** Identifies the assessed deployment's own role manifest or verified metadata. */
  readonly kind: "role-manifest" | "verified-metadata";
  readonly source: string;
  readonly sha256: string;
  readonly observedSupported: boolean;
}

/** Captured role/metadata document for the optional AS-initiated security ending. */
export interface SecurityEndingDeclaration extends ApprovalCapabilityDeclaration {
  /** Exact captured JSON bytes (UTF-8), containing a boolean `security-ending` member. */
  readonly document: string;
}

/** Validate the content, not just the spelling of the digest or source label. */
export function securityEndingEvidence(value: unknown): SecurityEndingDeclaration | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return;
  const entry = value as Partial<SecurityEndingDeclaration>;
  const { supported, kind, source, sha256, observedSupported, document } = entry;
  if (
    typeof supported !== "boolean" ||
    (kind !== "role-manifest" && kind !== "verified-metadata") ||
    !nonBlank(source) ||
    typeof observedSupported !== "boolean" ||
    typeof sha256 !== "string" ||
    !digest.test(sha256) ||
    typeof document !== "string" ||
    document.length > 16_384 ||
    createHash("sha256").update(document, "utf8").digest("hex") !== sha256
  ) return;
  let decoded: unknown;
  try {
    decoded = JSON.parse(document) as unknown;
  } catch {
    return;
  }
  if (!decoded || typeof decoded !== "object" || Array.isArray(decoded) ||
      !Object.hasOwn(decoded, "security-ending") ||
      (decoded as Record<string, unknown>)["security-ending"] !== observedSupported) return;
  return { supported, kind, source, sha256, observedSupported, document };
}

export const SECURITY_ENDING_CONDITION: CoreCondition = {
  coreLine: 2777,
  condition: "The AS MAY also end a grant for a security reason",
};

/**
 * Why a declared-absent security ending leaves its records Not run. No request starts or refuses an AS-initiated
 * security ending, so the captured document is the deployment's declaration, not something the run observed; a record
 * is Not applicable only on what the run saw.
 */
export const SECURITY_ENDING_DECLARED_NOT_OBSERVED =
  "An AS-initiated security ending to observe (Core 2777): the deployment declares it never ends a grant for a security reason, and a declaration is not an observation, so the duties that follow such an ending (1572, 2673 P7) stay unobserved.";

/** What a captured security-ending declaration decides, shared by every case whose duty follows an AS-initiated ending. */
export type SecurityEndingDecision =
  | { readonly kind: "runs" }
  | { readonly kind: "missing" }
  | {
      readonly kind: "absent" | "contradicted";
      readonly evidence: readonly [{ readonly source: string; readonly observation: string }];
    };

export function securityEndingDecision(declared: unknown): SecurityEndingDecision {
  if (declared === undefined) return { kind: "runs" };
  const captured = securityEndingEvidence(declared);
  if (captured?.supported === true && captured.observedSupported) return { kind: "runs" };
  if (!captured) return { kind: "missing" };
  return {
    kind: captured.supported !== captured.observedSupported ? "contradicted" : "absent",
    evidence: [
      {
        source: `${captured.kind}: ${captured.source}`,
        observation: `Security-ending support observed as ${captured.observedSupported} (evidence SHA-256 ${captured.sha256}).`,
      },
    ],
  };
}

export interface ApplicabilityDeclarations {
  readonly securityEnding?: SecurityEndingDeclaration;
  readonly topology?: TopologyDeclaration;
  readonly approvalCapabilities?: Partial<Record<ApprovalCapability, ApprovalCapabilityDeclaration>>;
  /** The kit's statements of optional features the product does not offer. A statement alone decides nothing: a case also checks what it can observe. */
  readonly absentCapabilities?: Readonly<Partial<Record<"provider-native-source" | "advance-erasure" | "partial-update" | "browser-cross-origin", { readonly source: string }>>>;
}

/** Bare fixture absence and unsourced flags are not enough to decide applicability. */
export function declaredApprovalAbsence(
  declarations: ApplicabilityDeclarations | undefined,
  capability: ApprovalCapability
): ApprovalCapabilityDeclaration | undefined {
  const declared = declarations?.approvalCapabilities?.[capability];
  return declared?.supported === false &&
    (declared.kind === "role-manifest" || declared.kind === "verified-metadata") &&
    typeof declared.source === "string" &&
    declared.source.trim().length > 0 &&
    declared.observedSupported === false &&
    typeof declared.sha256 === "string" && digest.test(declared.sha256)
    ? declared
    : undefined;
}

export const IDENTIFIER_ELECTION_CONDITION: CoreCondition = {
  coreLine: 1433,
  condition: "only when the owner explicitly chooses to disclose it to that client",
};
export const REPRESENTATIVE_APPROVAL_CONDITION: CoreCondition = {
  coreLine: 1443,
  condition: "An authorization server that issues a grant with `grantors`",
};

export type TopologyCondition = "separated-deployment" | "co-located-deployment";

/** Core's own words for each topology condition, used when a case has no record of its own to cite. */
export const TOPOLOGY_CONDITIONS: Readonly<Record<TopologyCondition, CoreCondition>> = {
  "separated-deployment": { coreLine: 2534, condition: "For a separated AS and RS" },
  "co-located-deployment": { coreLine: 2006, condition: "A co-located AS and RS" },
};

export type ApplicabilityDecision =
  /** Run the case. `contradiction` records a declaration that the run itself disproves. */
  | { readonly outcome: "applies"; readonly contradiction?: string }
  | {
      readonly outcome: "not-applicable";
      readonly condition: CoreCondition;
      readonly evidence: readonly [AssertionEvidence, ...AssertionEvidence[]];
    }
  | { readonly outcome: "not-run"; readonly reason: Reason<NeedCode> };

/** The part of a target that applicability reads. */
export interface ApplicabilityTarget {
  readonly applicability?: ApplicabilityDeclarations;
  readonly capabilities: { readonly separatedDeployment: boolean };
  /** A hook that can capture the separated boundary. Its presence means separation can be observed. */
  readonly separatedIntrospectionFixture?: unknown;
}

const nonBlank = (value: unknown): value is string => typeof value === "string" && value.trim().length > 0;
const digest = /^[0-9a-f]{64}$/u;

export function validTopologyEvidence(
  evidence: readonly TopologyEvidence[] | undefined,
  state: "separated" | "co-located"
) {
  const valid = (evidence ?? []).filter(
    (item) =>
      TOPOLOGY_EVIDENCE_KINDS.some((kind) => kind === item?.kind) &&
      nonBlank(item.source) &&
      item.observedState === state &&
      typeof item.sha256 === "string" &&
      digest.test(item.sha256)
  );
  const [first, ...rest] = valid.map(({ kind, source, sha256 }) => ({
    source: `${kind}: ${source}`,
    observation: `Observed ${state} deployment (evidence SHA-256 ${sha256}).`,
  }));
  return first ? ([first, ...rest] as const) : undefined;
}

function missing(condition: TopologyCondition, declaration: TopologyDeclaration | undefined): ApplicabilityDecision {
  const state = condition === "separated-deployment" ? "co-located" : "separated";
  const why =
    declaration?.state === state
      ? "The declared evidence does not include a matching observed state and document SHA-256."
      : "A topology flag alone cannot remove this duty.";
  return {
    outcome: "not-run",
    reason: reason.input(
      INPUT.roleManifest,
      `${why} Supply a role manifest or verified metadata showing the deployment is ${state}.`
    ),
  };
}

type ValidEvidence = NonNullable<ReturnType<typeof validTopologyEvidence>>;

/** The co-located-deployment duty: the mirror of the separated branch, including the contradiction record. */
function colocatedDuty(
  target: ApplicabilityTarget,
  declaration: TopologyDeclaration | undefined,
  cite: CoreCondition,
  separatedEvidence: ValidEvidence | undefined,
  colocatedEvidence: ValidEvidence | undefined
): ApplicabilityDecision {
  const flagSeparated = target.capabilities.separatedDeployment;
  if (separatedEvidence) {
    // A manifest cannot remove a duty when the target's own flag and hook say the opposite: the duty runs
    // and the disagreement is recorded.
    return flagSeparated || target.separatedIntrospectionFixture !== undefined
      ? { outcome: "not-applicable", condition: cite, evidence: separatedEvidence }
      : {
          outcome: "applies",
          contradiction:
            "A manifest declares the deployment separated, but the target neither claims nor exposes separation.",
        };
  }
  if (colocatedEvidence && flagSeparated) {
    return {
      outcome: "applies",
      contradiction: "A manifest declares the deployment co-located, but the target claims it is separated.",
    };
  }
  return flagSeparated ? missing("co-located-deployment", declaration) : { outcome: "applies" };
}

/**
 * Decide whether a topology-conditioned duty applies.
 *
 * - The boundary the duty observes is claimed or observable: run it. A declaration of the opposite
 *   topology cannot suppress a run the suite can witness; the contradiction is recorded.
 * - The opposite topology is declared with a role manifest or verified metadata: Not applicable,
 *   citing the Core condition and that evidence.
 * - Otherwise, including a false flag with nothing behind it and an unknown declaration: Not verified.
 */
export function topologyDecision(
  condition: TopologyCondition,
  target: ApplicabilityTarget,
  cite: CoreCondition = TOPOLOGY_CONDITIONS[condition]
): ApplicabilityDecision {
  const declaration = target.applicability?.topology;
  const separatedEvidence =
    declaration?.state === "separated" ? validTopologyEvidence(declaration.evidence, declaration.state) : undefined;
  const colocatedEvidence =
    declaration?.state === "co-located" ? validTopologyEvidence(declaration.evidence, declaration.state) : undefined;
  const flagSeparated = target.capabilities.separatedDeployment;
  if (declaration?.state === "unknown") {
    if (condition === "separated-deployment" && (flagSeparated || target.separatedIntrospectionFixture !== undefined)) {
      return {
        outcome: "applies",
        contradiction: "The topology declaration is unknown, but separation is observable.",
      };
    }
    return missing(condition, declaration);
  }
  if (condition === "separated-deployment") {
    if (flagSeparated || target.separatedIntrospectionFixture !== undefined) {
      return colocatedEvidence
        ? {
            outcome: "applies",
            contradiction: "A manifest declares the deployment co-located, but separation is observable.",
          }
        : { outcome: "applies" };
    }
    if (colocatedEvidence) {
      return { outcome: "not-applicable", condition: cite, evidence: colocatedEvidence };
    }
    return separatedEvidence ? { outcome: "applies" } : missing(condition, declaration);
  }
  return colocatedDuty(target, declaration, cite, separatedEvidence, colocatedEvidence);
}

/** Validate untyped JSON from a target configuration before any case consults it. */
export function parseApplicabilityDeclarations(value: unknown): ApplicabilityDeclarations {
  if (value === undefined) {
    return {};
  }
  const object = (candidate: unknown): Record<string, unknown> | undefined =>
    typeof candidate === "object" && candidate !== null && !Array.isArray(candidate)
      ? (candidate as Record<string, unknown>)
      : undefined;
  const root = object(value);
  if (!root || Object.keys(root).some((key) => key !== "topology" && key !== "approvalCapabilities" && key !== "securityEnding")) {
    throw new Error("Applicability declarations accept only topology, sourced approvalCapabilities or sourced securityEnding.");
  }
  let approvalCapabilities: Partial<Record<ApprovalCapability, ApprovalCapabilityDeclaration>> | undefined;
  if (root.approvalCapabilities !== undefined) {
    const capabilities = object(root.approvalCapabilities);
    if (!capabilities || Object.keys(capabilities).some((key) => key !== "identifier-election" && key !== "representative-approval")) {
      throw new Error("Unknown approval capability declaration.");
    }
    approvalCapabilities = {};
    for (const capability of ["identifier-election", "representative-approval"] as const) {
      if (!Object.hasOwn(capabilities, capability)) continue;
      const item = object(capabilities[capability]);
      if (!item || typeof item.supported !== "boolean" || !nonBlank(item.source) ||
        (item.kind !== "role-manifest" && item.kind !== "verified-metadata")) {
        throw new Error("An approval capability needs a supported boolean and a role manifest or verified metadata source.");
      }
      if (item.observedSupported !== item.supported || typeof item.sha256 !== "string" || !digest.test(item.sha256)) {
        throw new Error("An approval capability needs a matching observed value and the evidence document SHA-256.");
      }
      approvalCapabilities[capability] = {
        supported: item.supported,
        observedSupported: item.supported,
        kind: item.kind,
        source: item.source,
        sha256: item.sha256,
      };
    }
  }
  const securityEnding = securityEndingEvidence(root.securityEnding);
  if (root.securityEnding !== undefined && !securityEnding) {
    throw new Error("A securityEnding declaration needs a sourced, digest-matched observation document.");
  }
  const approvals = {
    ...(approvalCapabilities && { approvalCapabilities }),
    ...(securityEnding && { securityEnding }),
  };
  if (root.topology === undefined) {
    return approvals;
  }
  const topology = object(root.topology);
  if (topology?.state === "unknown") {
    return { ...approvals, topology: { state: "unknown" } };
  }
  if ((topology?.state !== "separated" && topology?.state !== "co-located") || !Array.isArray(topology.evidence)) {
    throw new Error("A topology declaration needs a state (separated, co-located or unknown) and its evidence.");
  }
  const evidence = topology.evidence.map((item): TopologyEvidence => {
    const entry = object(item);
    if (!(entry && (entry.kind === "role-manifest" || entry.kind === "verified-metadata") && nonBlank(entry.source))) {
      throw new Error("Topology evidence must be a role manifest or verified metadata, with its source.");
    }
    return {
      kind: entry.kind as TopologyEvidenceKind,
      source: entry.source as string,
      ...((entry.observedState === "separated" || entry.observedState === "co-located") && {
        observedState: entry.observedState,
      }),
      ...(typeof entry.sha256 === "string" && { sha256: entry.sha256 }),
    };
  });
  return { ...approvals, topology: { state: topology.state, evidence } };
}
