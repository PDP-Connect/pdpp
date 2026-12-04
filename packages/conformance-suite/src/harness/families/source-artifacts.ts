// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { ConformanceFamily } from "../family.ts";

/** The parsed declaration under assessment, supplied by its publisher or reviewer. */
export interface SourceArtifactsFamily extends ConformanceFamily<"sourceArtifacts"> {
  readonly declaration: unknown;
}

export const SOURCE_ARTIFACT_FAULTS = ["4.6-3", "4.6-4", "5.3-3"] as const;
export type SourceArtifactFault = (typeof SOURCE_ARTIFACT_FAULTS)[number];
export type SourceArtifactStandIn = SourceArtifactsFamily & { fault: (id?: SourceArtifactFault) => void };
