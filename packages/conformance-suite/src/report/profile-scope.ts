// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { createHash } from "node:crypto";

import type { ProcessingProfilePin } from "../harness/processing-profile.ts";
import type { Role } from "../requirements/catalog.ts";

/** An independent procedure observation for one pinned profile, role and assessment subject. */
export interface ProcessingProcedureObservation {
  readonly caseId: string;
  readonly documentSha256: string;
  readonly idSha256: string;
  readonly observationId: string;
  readonly outcome: "reviewed" | "failed";
  readonly role: Role;
  readonly target: string;
  readonly versionSha256: string;
}

/** Additional processing contracts claimed by this deployment. Claims do not score a profile. */
export interface ProcessingSupportEvidence {
  /** Existing adapters can still supply identifiers. A versioned claim also identifies the defining bytes. */
  readonly profiles: readonly (string | ProcessingProfilePin)[];
  readonly procedureObservations?: readonly ProcessingProcedureObservation[];
  /** Procedures and roles the source inventory explicitly covers. Target is the assessment subject ID. */
  readonly procedureScopes?: readonly { readonly caseId: string; readonly role: Role; readonly target: string }[];
  readonly source: string;
}

const SHA256 = /^[a-f0-9]{64}$/u;
const digest = (value: string) => createHash("sha256").update(value).digest("hex");

/** Public identifiers are hashed because an adapter can supply sensitive labels. */
export function profileClaimReceipt(support?: ProcessingSupportEvidence) {
  if (!support) {
    return { status: "undeclared" as const };
  }
  if (!(Array.isArray(support.profiles) && typeof support.source === "string" && support.source.trim())) {
    throw new Error("A profile inventory requires a source and a list of supported profiles.");
  }
  const profiles = support.profiles.map((profile: ProcessingSupportEvidence["profiles"][number]) => {
    if (typeof profile === "string" && profile.trim()) {
      return { idSha256: digest(profile), status: "unpinned" as const };
    }
    if (
      typeof profile !== "object" ||
      !profile ||
      typeof profile.id !== "string" ||
      !profile.id.trim() ||
      typeof profile.version !== "string" ||
      !profile.version.trim() ||
      !SHA256.test(profile.sha256)
    ) {
      throw new Error("A pinned profile claim requires an identifier, a version and a lowercase SHA-256 digest.");
    }
    return {
      idSha256: digest(profile.id),
      versionSha256: digest(profile.version),
      documentSha256: profile.sha256,
      status: "declared" as const,
    };
  });
  return { status: "declared" as const, sourceSha256: digest(support.source), profiles };
}
