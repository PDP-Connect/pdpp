// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { SourceArtifactsFamily } from "../families/source-artifacts.ts";

export function v1PublishedPresets(...streamLists: unknown[]): SourceArtifactsFamily {
  return {
    declaration: { selection_presets: streamLists.map((streams) => ({ streams })) },
    kind: "sourceArtifacts",
    limits: ["Synthetic publisher declaration"],
  };
}
