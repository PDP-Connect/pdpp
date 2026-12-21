// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { AuthorizationFamily } from "./families/authorization.ts";
import type { HeldDataFamily } from "./families/held-data.ts";
import type { ResourcesFamily } from "./families/resources.ts";
import type { SourceArtifactsFamily } from "./families/source-artifacts.ts";
import type { TokenLifecycleFamily } from "./families/tokens.ts";

export interface FamilyControls {
  /** Set the synthetic clock forward to this Unix millisecond. */
  advanceTo: (time: number) => Promise<void>;
  /** Stop the isolated service abruptly within the stated failure domain. */
  crash: () => Promise<void>;
  /** Reopen the isolated service using the family's stated state boundary. */
  restart: () => Promise<void>;
}

export interface FamilyAdapters {
  readonly authorization: AuthorizationFamily;
  readonly authorizationDiscovery: ConformanceFamily<"authorizationDiscovery"> & Pick<AuthorizationFamily, "metadataUrl" | "metadataIssuer" | "request">;
  readonly heldData: HeldDataFamily;
  readonly resources: ResourcesFamily;
  readonly sourceArtifacts: SourceArtifactsFamily;
  readonly tokens: TokenLifecycleFamily;
}

export interface ConformanceFamily<
  Kind extends keyof FamilyAdapters,
  Controls extends FamilyControls = FamilyControls,
> {
  /** Missing controls mean missing inputs for cases that need them. */
  readonly controls?: Partial<Controls>;
  readonly kind: Kind;
  /** Observation limits associated with the adapter's subject. */
  readonly limits: readonly string[];
  /**
   * The target's statement of why it supplies no given family member, keyed by member name: the product
   * feature or deployment control it lacks. See unavailableMember.
   */
  readonly unavailable?: Readonly<Record<string, string>>;
}

/** The target's statement for an absent family member, or the case's generic missing input. */
export function unavailableMember(
  family: Pick<ConformanceFamily<keyof FamilyAdapters>, "unavailable">,
  member: string,
  generic: string
): string {
  return family.unavailable?.[member] ?? generic;
}

export type StandInFamily<
  Family extends ConformanceFamily<keyof FamilyAdapters>,
  Controls extends FamilyControls,
  RequirementId extends string,
> = Family & {
  readonly controls: Controls;
  /** Enable one isolated fault for this fixture. Omit the ID to clear it. */
  fault: (requirementId?: RequirementId) => void;
};
