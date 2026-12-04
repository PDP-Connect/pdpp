// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { PrivateSelectionVariant } from "../adapter.ts";
import type { ClientFixtureOwnerChoice, FixtureStreamGrant } from "../client-selection.ts";
import type { DeclarationLabel, SelectionReviewTerms } from "../selection-fixture.ts";
import type { ConformanceFamily, FamilyControls, StandInFamily } from "../family.ts";

export type OwnerEligibility = "eligible" | "no-instance" | "optional-ineligible" | PrivateSelectionVariant;

export interface AuthorizationOwnerChoice {
  readonly streams?: Readonly<Record<string, ClientFixtureOwnerChoice | null>>;
  readonly language?: string;
  readonly expiresAt?: string;
}

export interface AuthorizationReviewTerms extends SelectionReviewTerms {
  readonly clientClaims?: readonly string[];
  readonly accessMode: "single_use" | "continuous";
  readonly streams: readonly FixtureStreamGrant[];
  readonly earlierDeclarationLabels: readonly DeclarationLabel[];
}

export interface AuthorizationReview {
  readonly shown: AuthorizationReviewTerms | null;
  readonly renderedHtml?: string;
  readonly artifact: AuthorizationReviewTerms | null;
  readonly revision: string;
  /** Only for the authenticated reviewer. */
  readonly eligibilityExplanation?: string;
  readonly finish: (decision: "approve" | "decline", revision: string) => Promise<Response>;
  readonly retained: () => Promise<AuthorizationReviewTerms | null>;
}

export interface AuthorizationControls extends FamilyControls {
  /** Changes synthetic eligibility without publishing public capabilities. */
  readonly setEligibility: (eligibility: OwnerEligibility) => Promise<void>;
}

export interface AuthorizationPrivacyFinding {
  readonly entryPoint: string;
  readonly variants: readonly PrivateSelectionVariant[];
  readonly timingMethod: string;
  readonly observationLimits: string;
  readonly status: "exercised" | "unverified";
}

export interface AuthorizationFamily extends ConformanceFamily<"authorization", AuthorizationControls> {
  readonly client: {
    readonly id: string;
    readonly redirectUri: string;
  };
  readonly metadataUrl: string;
  /** Start the authenticated owner interaction through the adapter's isolated fixture. */
  readonly review?: (location: string, choice?: AuthorizationOwnerChoice) => Promise<AuthorizationReview | null>;
  readonly privacyReport?: () => Promise<readonly AuthorizationPrivacyFinding[]>;
  /** Independent inventory of supported client entry points in this assessed scope. */
  readonly entryPoints?: readonly string[];
  /** Ordinary OAuth exchanges. The adapter may connect to a deployment or dispatch in process. */
  readonly request: (request: Request) => Promise<Response>;
}

export const AUTHORIZATION_FAULTS = [
  "AS-1",
  "AS-2",
  "AS-5",
  "AS-6",
  "AS-14",
  "AS-27",
  "AS-33",
  "6.6-6",
  "6.11-4",
  "6.11-5",
  "AS-7",
  "AS-34",
  "AS-45",
  "AS-49",
  "AS-52",
  "AS-54",
  "AS-55",
  "AS-56",
  "AS-57",
] as const;

export type AuthorizationFault = (typeof AUTHORIZATION_FAULTS)[number];
export type AuthorizationStandIn = StandInFamily<AuthorizationFamily, AuthorizationControls, AuthorizationFault>;

export const AUTHORIZATION_MEMORY_LIMIT =
  "In-process OAuth, synthetic owners and declarations, and in-memory state. No deployment, network timing, or crash-durability evidence.";
