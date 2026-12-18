// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type {
  ConsentBindingReceipt,
  DeclarationFloorReadback,
  ExpectedTerms,
  RetainedFloorReadback,
} from "../../src/harness/retained-consent-binding.ts";

type Scope = Pick<ConsentBindingReceipt, "grantId" | "subjectAlias" | "revision"> & {
  readonly ownerAuthorized: boolean;
};

type RetainedObservation = {
  readonly observationId: string;
  readonly ordinal: number;
  readonly record: ConsentBindingReceipt;
};

/** Fictional file-shaped inputs only. No receipt collection, authentication, or product judgment. */
export function retainedConsentTransportFixture() {
  const declarations = [
    {
      provenance: "independent-declaration-readback",
      subjectAlias: "sample-transport-owner",
      observationId: "sample-catalog-older",
      ordinal: 1,
      revision: "sample-catalog-r1",
      floors: [
        { stream: "notes", requiredFields: ["note_id"] },
        { stream: "events", requiredFields: ["event_id"] },
      ],
    },
    {
      provenance: "independent-declaration-readback",
      subjectAlias: "sample-transport-owner",
      observationId: "sample-catalog-approved",
      ordinal: 2,
      revision: "sample-catalog-r2",
      floors: [
        { stream: "notes", requiredFields: ["note_id", "saved_day"] },
        { stream: "events", requiredFields: ["event_id", "display_kind"] },
      ],
    },
    {
      provenance: "independent-declaration-readback",
      subjectAlias: "sample-transport-owner",
      observationId: "sample-catalog-later",
      ordinal: 6,
      revision: "sample-catalog-r3",
      floors: [
        { stream: "notes", requiredFields: ["note_id", "edited_day"] },
        { stream: "events", requiredFields: ["event_id", "archived_kind"] },
      ],
    },
  ] as const satisfies readonly [DeclarationFloorReadback, DeclarationFloorReadback, DeclarationFloorReadback];
  const review = {
    grantId: "sample-transport-grant",
    subjectAlias: "sample-transport-owner",
    revision: "sample-catalog-r2",
    declarationRevision: "sample-catalog-r2",
    ordinal: 3,
    ownerAuthorized: true,
    requestTerms: {
      purposeCode: "sample-analysis",
      purposeDescription: "Summarize fictional observations",
      retention: { days: 2 },
    },
  } as const;
  const readbacks = [
    {
      observationId: "sample-owner-notes",
      ordinal: 4,
      record: {
        grantId: "sample-transport-grant",
        subjectAlias: "sample-transport-owner",
        revision: "sample-catalog-r2",
        provenance: "independent-owner-readback",
        floor: { stream: "notes", requiredFields: ["saved_day", "note_id"] },
        terms: {
          id: "sample-transport-terms",
          version: "r4",
          source: "request",
          purposeCode: "sample-analysis",
          purposeDescription: "Summarize fictional observations",
          retention: { days: 2 },
        },
      },
    },
    {
      observationId: "sample-owner-events",
      ordinal: 5,
      record: {
        grantId: "sample-transport-grant",
        subjectAlias: "sample-transport-owner",
        revision: "sample-catalog-r2",
        provenance: "independent-owner-readback",
        floor: { stream: "events", requiredFields: ["event_id", "display_kind"] },
        terms: null,
      },
    },
  ] as const satisfies readonly [RetainedObservation, RetainedObservation];
  const expectedTerms: ExpectedTerms = {
    grantId: "sample-transport-grant",
    subjectAlias: "sample-transport-owner",
    revision: "sample-catalog-r2",
    provenance: "independent-authorized-input",
    standingAuthorized: false,
    terms: {
      id: "sample-transport-terms",
      version: "r4",
      source: "request",
      purposeCode: "sample-analysis",
      purposeDescription: "Summarize fictional observations",
      retention: { days: 2 },
    },
  };

  // A test-only gate for the separately authored rows; nowhere is this a real owner authorization.
  function readRetained(scope: Scope | null): typeof readbacks | null {
    if (
      scope?.ownerAuthorized !== true ||
      scope.grantId !== "sample-transport-grant" ||
      scope.subjectAlias !== "sample-transport-owner" ||
      scope.revision !== "sample-catalog-r2"
    ) {
      return null;
    }
    return readbacks;
  }

  function joinRetainedEvidence(scope: Scope | null) {
    const observations = readRetained(scope);
    if (!observations) return null;
    const [prior, approved, later] = declarations;
    // Keep the review-selected declaration separate from the later catalog.
    if (review.declarationRevision !== approved.revision) return null;
    const unwrap = ({ observationId, ordinal, record }: RetainedObservation): RetainedFloorReadback =>
      ({ ...record, observationId, ordinal });
    return { prior, approved, later, approval: review, readbacks: [unwrap(observations[0]), unwrap(observations[1])] as const };
  }

  return { declarations, review, expectedTerms, readRetained, joinRetainedEvidence };
}
