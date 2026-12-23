// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { ResourcesFamily } from "./families/resources.ts";
import type { PdppResponse } from "./http.ts";

/** Independent deployment configuration for a known-provenance decision and three producer controls. */
export interface ResourceProvenanceProbe {
  readonly close: () => Promise<void>;
  readonly family: ResourcesFamily;
  readonly policy: {
    readonly knownKinds: readonly string[];
    readonly unknownKind: string;
  };
  /** Three disposable streams with independently installed append_only, mutable_state and unrecognized semantics. */
  readonly streams: readonly { readonly name: string; readonly field: string; readonly semantics: string }[];
  /** Decode the documented producer's actual acknowledgement. Undefined means no attributable decision. */
  readonly writeDecision: (response: PdppResponse) => "accepted" | "conflict" | "rejected" | undefined;
}

export type ProvenanceClass = "known" | "unknown";
