// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { ConformanceFamily } from "../family.ts";

/** The parsed declaration under assessment, supplied by its publisher or reviewer. */
export interface SourceArtifactsFamily extends ConformanceFamily<"sourceArtifacts"> {
  readonly declaration: unknown;
  /**
   * The declaration text exactly as the publisher served it. A parsed declaration keeps only the last of two
   * identical keys, so without the text a repeated language key (5.5-2) cannot be ruled out.
   */
  readonly text?: string;
}

/** One requirement id per calibrated declaration check. */
export const SOURCE_ARTIFACT_FAULTS = [
  "4.6-3",
  "4.6-4",
  "5.3-3",
  "5.R798-1",
  "5.R798-3",
  "5.R798-4",
  "5.3-2",
  "5.3-5",
  "5.4-1",
  "5.4-4-sd",
  "5.5-1",
  "5.5-2",
  "5.5-3",
  "5.5-6",
  "5.L856-1",
  "5.R875-1",
  "5.R875-2",
  "5.8-1",
] as const;
export type SourceArtifactFault = (typeof SOURCE_ARTIFACT_FAULTS)[number];
export type SourceArtifactStandIn = SourceArtifactsFamily & { fault: (id?: SourceArtifactFault) => void };

/**
 * Faults whose single edit also breaks a second clause because Core states the
 * second clause over the same field. The listed ids fail together with the
 * fault's own id; no other case may fail.
 */
export const SOURCE_ARTIFACT_ALSO_FAILS: Readonly<
  Partial<Record<SourceArtifactFault, readonly SourceArtifactFault[]>>
> = {
  "5.R798-4": ["5.R798-3"],
  "5.3-2": ["5.5-6"],
  "5.3-5": ["5.R875-1"],
  "5.R875-2": ["5.R875-1"],
};
