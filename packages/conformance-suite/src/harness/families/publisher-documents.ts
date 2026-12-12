// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { ExecutableEvidenceProfile } from "../../publisher/evidence-profile.ts";
import type { ExecutableProcessingProfile } from "../../publisher/processing-profile.ts";
import type { ExternalClauseActor } from "../../requirements/catalog.ts";
import type { ConformanceFamily } from "../family.ts";

/** The kit's independently selected executable and the assessed configuration it belongs to. */
interface PublisherProcedureBinding<Profile> {
  readonly subject: { readonly id: string; readonly version: string };
  readonly profile: Profile;
}

export interface PublisherProcedureBindings {
  readonly evidenceProfile?: PublisherProcedureBinding<ExecutableEvidenceProfile>;
  readonly processingProfile?: PublisherProcedureBinding<ExecutableProcessingProfile>;
}

/**
 * What a publisher or collection runtime supplies for its own duties: documents as published (exact bytes, so the
 * report can name their digest) and, for a profile, its attester, signer and verifiers. Each member is optional; a
 * case whose member is absent reports the missing artefact, and the actor's records are assessed only for the members
 * supplied. None of these come from a deployment's wire: they are the actor's own artefacts.
 */
export interface PublisherDocumentsFamily extends ConformanceFamily<"publisherDocuments"> {
  /** A published assessment, version 3: the `assessment.json` a run writes (src/report/record-result.ts). */
  readonly assessment?: Uint8Array;
  /** A profile publisher's evidence profile: its attester, independent verifier and the types it defines. */
  readonly evidenceProfile?: ExecutableEvidenceProfile;
  /** A processing permission's defining profile: its registration and its credential verifier. */
  readonly processingProfile?: ExecutableProcessingProfile;
  /** Profile-publisher observation files or processing-profile applicability claims, keyed by clause. */
  readonly profileObservations?: Readonly<Record<string, Uint8Array>>;
  /** A registry entry for one processing permission. */
  readonly registryEntry?: Uint8Array;
  /** A published conformance report, full (it names the deployment the adapter observed). */
  readonly report?: Uint8Array;
  /** The RECORD envelopes a collection runtime emitted (src/publisher/runtime-records.ts). */
  readonly runtimeOutput?: Uint8Array;
  /** The shareable form of a published conformance report (src/report/shareable.ts). */
  readonly shareableReport?: Uint8Array;
}

/** The external actors whose artefacts this family supplies, so their records join the plan. */
export function publisherArtifacts(family: PublisherDocumentsFamily | undefined): readonly ExternalClauseActor[] {
  if (!family) {
    return [];
  }
  const actors: ExternalClauseActor[] = [];
  if (family.runtimeOutput) {
    actors.push("collection-runtime");
  }
  if (family.report || family.shareableReport || family.assessment) {
    actors.push("conformance-report-publisher");
  }
  if (family.registryEntry) {
    actors.push("registry-maintainer");
  }
  if (family.evidenceProfile || family.processingProfile || family.profileObservations) {
    actors.push("profile-publisher");
  }
  return actors;
}
