// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { ConsentBindingReceipt, ExpectedTerms } from "../../src/harness/retained-consent-binding.ts";

/** Fictional, separately shaped inputs only. No product observation, authorization, or approved signer identity. */
export function retainedTermsAcceptanceFixture() {
  const approval = {
    grantId: "fixture-terms-grant",
    subjectAlias: "fixture-terms-owner",
    revision: "fixture-approved-policy-r2",
    requestTerms: {
      purposeCode: "summarize",
      purposeDescription: "Summarize fictional notes",
      retention: { max_duration: "P2D" },
    },
  } as const;

  // The sent request and an independently selected recipient policy are different candidate sources.
  // Their terms versions are not aliases for the revision of the actual consent.
  const requested = {
    grantId: "fixture-terms-grant",
    subjectAlias: "fixture-terms-owner",
    revision: "fixture-approved-policy-r2",
    provenance: "independent-authorized-input",
    standingAuthorized: false,
    terms: {
      id: "fixture-request-terms",
      version: "fixture-request-v1",
      source: "request",
      purposeCode: "summarize",
      purposeDescription: "Summarize fictional notes",
      retention: { max_duration: "P2D" },
    },
  } as const satisfies ExpectedTerms;
  const standing = {
    grantId: "fixture-terms-grant",
    subjectAlias: "fixture-terms-owner",
    revision: "fixture-approved-policy-r2",
    provenance: "independent-authorized-input",
    standingAuthorized: true,
    terms: {
      id: "fixture-recipient-policy",
      version: "fixture-standing-v3",
      source: "recipient-standing",
      purposeCode: "classify",
      purposeDescription: "Classify fictional topics",
      retention: { max_duration: "P1D" },
    },
  } as const satisfies ExpectedTerms;

  // Literal readbacks are deliberately separate from the selected inputs; they are never deployed evidence.
  const retainedRequest = {
    grantId: "fixture-terms-grant",
    subjectAlias: "fixture-terms-owner",
    revision: "fixture-approved-policy-r2",
    provenance: "independent-owner-readback",
    floor: null,
    terms: {
      id: "fixture-request-terms",
      version: "fixture-request-v1",
      source: "request",
      purposeCode: "summarize",
      purposeDescription: "Summarize fictional notes",
      retention: { max_duration: "P2D" },
    },
  } as const satisfies ConsentBindingReceipt;
  const retainedStanding = {
    grantId: "fixture-terms-grant",
    subjectAlias: "fixture-terms-owner",
    revision: "fixture-approved-policy-r2",
    provenance: "independent-owner-readback",
    floor: null,
    terms: {
      id: "fixture-recipient-policy",
      version: "fixture-standing-v3",
      source: "recipient-standing",
      purposeCode: "classify",
      purposeDescription: "Classify fictional topics",
      retention: { max_duration: "P1D" },
    },
  } as const satisfies ConsentBindingReceipt;
  const unexpected = {
    grantId: "fixture-terms-grant",
    subjectAlias: "fixture-terms-owner",
    revision: "fixture-approved-policy-r2",
    provenance: "independent-owner-readback",
    floor: null,
    terms: {
      id: "fixture-unattributed-terms",
      version: "fixture-unattributed-v0",
      source: "request",
      purposeCode: "archive",
      purposeDescription: "Archive fictional examples",
      retention: { max_duration: "P5D" },
    },
  } as const satisfies ConsentBindingReceipt;

  return { scope: "synthetic-only", approval, requested, standing, retainedRequest, retainedStanding, unexpected } as const;
}
