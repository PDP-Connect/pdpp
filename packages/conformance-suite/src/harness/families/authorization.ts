// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { ConformanceFamily, FamilyControls, StandInFamily } from "../family.ts";

export interface AuthorizationFamily extends ConformanceFamily<"authorization"> {
  readonly client: {
    readonly id: string;
    readonly redirectUri: string;
  };
  readonly metadataUrl: string;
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
] as const;

export type AuthorizationFault = (typeof AUTHORIZATION_FAULTS)[number];
export type AuthorizationStandIn = StandInFamily<AuthorizationFamily, FamilyControls, AuthorizationFault>;

export const AUTHORIZATION_MEMORY_LIMIT =
  "In-process OAuth, synthetic owners and declarations, and in-memory state. No deployment, network timing, or crash-durability evidence.";
