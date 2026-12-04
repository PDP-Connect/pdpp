// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { ConformanceFamily, FamilyControls, StandInFamily } from "../family.ts";

export interface ResourcesFamily extends ConformanceFamily<"resources"> {
  /** Resource identifier, used to derive the RFC 9728 metadata location. */
  readonly resource: string;
  /** An ordinary protected endpoint for testing the authentication challenge. */
  readonly protectedUrl: string;
}

export type ResourceFault = "RS-16";
export type ResourceStandIn = StandInFamily<ResourcesFamily, FamilyControls, ResourceFault> & {
  close: () => Promise<void>;
};
export const RESOURCE_FAULTS = ["RS-16"] as const satisfies readonly ResourceFault[];
