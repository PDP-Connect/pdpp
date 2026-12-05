// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { ConformanceFamily } from "../family.ts";

/** The parsed declaration under assessment, supplied by its publisher or reviewer. */
export interface SourceArtifactsFamily extends ConformanceFamily<"sourceArtifacts"> {
  readonly declaration: unknown;
  /**
   * The declaration exactly as published, before parsing. JSON.parse keeps one of two identical keys, so a
   * parsed declaration cannot show that a language map repeated one (Core 5.5-2); 5.5-2 reads this text.
   * Without it, 5.5-2 cannot pass.
   */
  readonly declarationText?: string;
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
