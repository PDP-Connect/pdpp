// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { PrivateSelectionVariant } from "../adapter.ts";
import type { ClientFixtureOwnerChoice, FixtureStreamGrant } from "../client-selection.ts";
import type { ConformanceFamily, FamilyControls, StandInFamily } from "../family.ts";
import type { GrantorBinding } from "../representative-approval.ts";
import type {
  DeclarationFetchScenario,
  DeclarationFetchTrace,
  DeclarationLabel,
  IdentifierElection,
  IdentityNames,
  SelectionReviewTerms,
} from "../selection-fixture.ts";

export type OwnerEligibility = "eligible" | "no-instance" | "optional-ineligible" | PrivateSelectionVariant;

export interface AuthorizationOwnerChoice {
  readonly expiresAt?: string;
  readonly language?: string;
  readonly representativeSessions?: readonly string[];
  readonly streams?: Readonly<Record<string, ClientFixtureOwnerChoice | null>>;
}

export interface AuthorizationReviewTerms extends SelectionReviewTerms {
  readonly accessMode: "single_use" | "continuous";
  readonly clientClaims?: readonly string[];
  readonly earlierDeclarationLabels: readonly DeclarationLabel[];
  readonly grantors?: readonly GrantorBinding[];
  readonly streams: readonly FixtureStreamGrant[];
}

export interface AuthorizationReview {
  readonly artifact: AuthorizationReviewTerms | null;
  readonly earlierSteps?: readonly { readonly label: DeclarationLabel; readonly affectedChoice: boolean }[];
  /** Only for the authenticated reviewer. */
  readonly eligibilityExplanation?: string;
  readonly finish: (decision: "approve" | "decline", revision: string) => Promise<Response>;
  readonly renderedHtml?: string;
  readonly representative?: {
    readonly events: readonly {
      readonly phase: "authenticated" | "verified" | "subject-review" | "approval";
      readonly session: string;
    }[];
    readonly surface: string;
    readonly approve: (session: string, revision: string) => Promise<boolean>;
  };
  readonly retained: () => Promise<AuthorizationReviewTerms | null>;
  readonly revision: string;
  readonly shown: AuthorizationReviewTerms | null;
}

export interface AuthorizationControls extends FamilyControls {
  /** Replace the synthetic persisted state and report whether its reader accepted it. */
  readonly loadAuthorizationState: (state: unknown) => Promise<boolean>;
  /** Changes synthetic eligibility without publishing public capabilities. */
  readonly publishNextDeclaration: () => Promise<{ readonly version: string; readonly addedField: string }>;
  readonly setClientIdentityNames: (names: IdentityNames, trusted: boolean) => Promise<void>;
  readonly setDeclarationLabel: (text: string) => Promise<void>;
  readonly setEligibility: (eligibility: OwnerEligibility) => Promise<void>;
  readonly setIdentifierElection: (clientId: string, election: IdentifierElection) => Promise<boolean>;
  readonly setSecondInstance: () => Promise<void>;
}

export interface AuthorizationPrivacyFinding {
  readonly entryPoint: string;
  readonly observationLimits: string;
  readonly status: "exercised" | "unverified";
  readonly timingMethod: string;
  readonly variants: readonly PrivateSelectionVariant[];
}

export interface AuthorizationFamily extends ConformanceFamily<"authorization", AuthorizationControls> {
  readonly client: {
    readonly id: string;
    readonly redirectUri: string;
  };
  readonly declarations?: {
    readonly admit: (document: unknown, protectedResource?: string) => Promise<"accepted" | "rejected">;
    readonly read: (source: string, revision: string) => Promise<unknown>;
    readonly fetch: (scenario: DeclarationFetchScenario) => Promise<DeclarationFetchTrace | null>;
  };
  /** Independent inventory of supported client entry points in this assessed scope. */
  readonly entryPoints?: readonly string[];
  /** Clients hosted on the synthetic HTTPS origin. No preregistration is performed. */
  readonly hostedClients?: Readonly<Record<"valid" | "invalid" | "policyDenied", AuthorizationFamily["client"]>>;
  /** Authenticated RS observation or its co-located equivalent. */
  readonly introspect?: (token: string) => Promise<unknown>;
  readonly metadataUrl: string;
  readonly narrowing?: (grantId: string) => Promise<{
    readonly keep: string;
    readonly delete: string;
    readonly preselected: "keep" | "delete" | null;
    readonly finish: (disposition: "keep" | "delete") => Promise<void>;
  } | null>;
  readonly otherClient?: AuthorizationFamily["client"];
  readonly privacyReport?: () => Promise<readonly AuthorizationPrivacyFinding[]>;
  readonly representativeSessions?: { readonly authorized: readonly string[]; readonly unauthorized: string };
  /** Ordinary OAuth exchanges. The adapter may connect to a deployment or dispatch in process. */
  readonly request: (request: Request) => Promise<Response>;
  /** Start the authenticated owner interaction through the adapter's isolated fixture. */
  readonly review?: (location: string, choice?: AuthorizationOwnerChoice) => Promise<AuthorizationReview | null>;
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
  "AS-3",
  "AS-4",
  "AS-11",
  "AS-13",
  "AS-15",
  "AS-16",
  "AS-24",
  "AS-28",
  "AS-29",
  "AS-30",
  "AS-31",
  "AS-46",
  "AS-51",
  "AS-53",
  "7.2-13",
  "AS-12",
  "AS-21",
  "AS-22",
  "AS-23",
  "AS-36",
  "AS-48",
  "AS-50",
  "5.10-2",
  "5.10-4",
  "5.10-8",
  "7.4-4",
  "7.4-5",
] as const;

export type AuthorizationFault = (typeof AUTHORIZATION_FAULTS)[number];
export type AuthorizationStandIn = StandInFamily<AuthorizationFamily, AuthorizationControls, AuthorizationFault>;

export const AUTHORIZATION_MEMORY_LIMIT =
  "In-process OAuth, synthetic owners and declarations, and in-memory state. No deployment, network timing, or crash-durability evidence.";
