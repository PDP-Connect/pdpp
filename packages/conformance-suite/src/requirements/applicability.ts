// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Applicability is a finding, not a switch. A capability or topology flag says what a
// target claims; it can start a case, never remove a duty. A duty leaves the assessment
// as Not applicable only when evidence the design names shows the Core condition is false
// (conformance-report-model §1, §2): a role manifest or verified metadata. Everything
// else is Not run, naming the evidence that would settle it.

import type { AssertionEvidence } from "../report/result.ts";
import type { NeedCode, Reason } from "../report/verdict.ts";
import { INPUT, reason } from "../report/verdict.ts";
import type { CoreCondition } from "./catalog.ts";

/** Evidence the design accepts for a topology condition. A bare flag or an operator's say-so is not on the list. */
export const TOPOLOGY_EVIDENCE_KINDS = ["role-manifest", "verified-metadata"] as const;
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

export interface ApplicabilityDeclarations {
  readonly topology?: TopologyDeclaration;
}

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
  /**
   * A hook that can capture the separated boundary. Its presence is not evidence of separation: a co-located
   * product can supply real introspection captures for shape-independent duties. It stands in for a topology
   * declaration only when the target made none.
   */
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
    return flagSeparated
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
  // Separation is observable from the target's own claim, or from a hook when the target declared no topology.
  const separationObservable =
    flagSeparated || (declaration === undefined && target.separatedIntrospectionFixture !== undefined);
  if (declaration?.state === "unknown") {
    if (condition === "separated-deployment" && separationObservable) {
      return {
        outcome: "applies",
        contradiction: "The topology declaration is unknown, but separation is observable.",
      };
    }
    return missing(condition, declaration);
  }
  if (condition === "separated-deployment") {
    if (separationObservable) {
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
  if (!root || Object.keys(root).some((key) => key !== "topology")) {
    throw new Error("Applicability declarations accept only `topology`.");
  }
  if (root.topology === undefined) {
    return {};
  }
  const topology = object(root.topology);
  if (topology?.state === "unknown") {
    return { topology: { state: "unknown" } };
  }
  if ((topology?.state !== "separated" && topology?.state !== "co-located") || !Array.isArray(topology.evidence)) {
    throw new Error("A topology declaration needs a state (separated, co-located or unknown) and its evidence.");
  }
  const evidence = topology.evidence.map((item): TopologyEvidence => {
    const entry = object(item);
    if (!(entry && TOPOLOGY_EVIDENCE_KINDS.some((kind) => kind === entry.kind) && nonBlank(entry.source))) {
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
  return { topology: { state: topology.state, evidence } };
}
