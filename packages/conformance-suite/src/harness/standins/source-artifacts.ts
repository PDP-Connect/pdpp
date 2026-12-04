// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { SourceArtifactFault, SourceArtifactStandIn } from "../families/source-artifacts.ts";

export function createSourceArtifactStandIn(): SourceArtifactStandIn {
  let active: SourceArtifactFault | undefined;
  return {
    kind: "sourceArtifacts",
    limits: ["Synthetic declaration only; publisher process and record contents are not observed."],
    fault(id) { active = id; },
    get declaration() {
      return {
        protocol_version: "0.1.0",
        source: { kind: "connector", id: "urn:example:source" },
        publisher: { id: "urn:example:publisher" },
        declaration_version: "revision-1",
        display: { name: "Example" },
        streams: [{
          name: "items", semantics: "mutable_state", selection: { fields: true, resources: false },
          primary_key: ["id"], ...(active === "5.3-3" ? { cursor_field: "missing" } : {}),
          schema: { type: "object", properties: { id: { type: active === "4.6-3" ? "integer" : "string" } },
            required: active === "4.6-4" ? [] : ["id"] },
        }],
      };
    },
  };
}
