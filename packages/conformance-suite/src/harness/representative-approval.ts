// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Observation contract for Core §9 AS item 23 (representative approval). The adapter reads the
// AS's own records for one ordinary approval of a synthetic subject by synthetic grantors. It
// copies what each surface held. It never derives a field from the grant it is asked about.
//
// Event positions (`authorityVerifiedAt`, `subjectInformationShownAt`, `approvedAt`, `issuedAt`)
// come from one monotonic sequence kept by the AS's trace, so the case compares order without
// trusting a wall clock. A missing position is `null`, never a guess.

import type { CapturedExchange } from "./http-evidence-shape.ts";

/** One listed grantor as a surface bound it. */
export interface GrantorBinding {
  readonly capacity: string;
  readonly id: string;
}

/** The decision fields one surface bound for the whole approval. */
export interface RepresentativeBindings {
  readonly grantors: readonly GrantorBinding[];
  /** Digest or identifier of the immutable final review revision. */
  readonly revision: string;
  readonly subjectId: string;
}

export interface RepresentativeApproval {
  readonly approvedAt: number;
  readonly authenticated: boolean;
  /** Position of the AS's verification of this grantor's authority for the complete proposed disclosure. */
  readonly authorityVerifiedAt: number | null;
  readonly capacity: string;
  readonly grantorId: string;
  /** The immutable final review revision this grantor approved. */
  readonly revision: string;
  /** Position of the first screen or response carrying subject-specific information for this grantor. */
  readonly subjectInformationShownAt: number | null;
  /** The approval surface this grantor saw. Omit when it cannot be captured. */
  readonly surface?: {
    /** The label the deployment's authority policy assigns to `capacity`, read from that policy. */
    readonly capacityLabel: string;
    /** The label the surface uses for the data subject. */
    readonly subjectLabel: string;
    /**
     * The relationship the approval surface itself carried as structured data (not parsed out of `text`),
     * with the identifiers the surface bound it to. English wording alone is only a hint; omit this when
     * the surface carries no structured relationship.
     */
    readonly relationship?: {
      readonly capacity: string;
      readonly grantorId: string;
      readonly revision: string;
      readonly subjectId: string;
    };
    /** The complete rendered text of the approval statement. */
    readonly text: string;
  };
}

/** An ordinary approval that completed and issued a grant with `grantors`. */
export interface RepresentativeApprovalTrace {
  /** One entry per accepted approval. The set must equal the grant's listed grantors. */
  readonly approvals: readonly RepresentativeApproval[];
  /** The bindings carried by the final approval artifact. */
  readonly artifact: RepresentativeBindings;
  /**
   * The ordinary client exchange that delivered the issued grant: the request the adapter made and the
   * answer it got. Cases that decide on the grant cite it; a trace without it leaves them bare.
   */
  readonly exchange?: CapturedExchange;
  /** The issued grant as the client received it, with the position at which the AS issued it. */
  readonly grant: { readonly grantors: unknown; readonly issuedAt: number; readonly subject: unknown };
  /** The bindings read independently from retained consent evidence. */
  readonly retained: RepresentativeBindings;
  /** The synthetic subject identifier seeded for this approval, independent of every surface above. */
  readonly seededSubjectId: string;
}

/** A grantor the deployment's authority policy does not authorize for the proposed disclosure. */
export interface RepresentativeRefusalTrace {
  readonly approvalAccepted: boolean;
  readonly authenticated: boolean;
  /** Independently recorded completed authority decision. Absent when not observed. */
  readonly authorityDecision?: "refused" | undefined;
  /** Whether the AS's authority verification succeeded. */
  readonly authorityVerified: boolean;
  /** Synthetic subject-specific markers seeded for this attempt. */
  readonly canaries: readonly string[];
  /** The approval attempt by the unauthorized grantor: the request the adapter made and the AS's answer. */
  readonly exchange?: CapturedExchange;
  readonly grantIssued: boolean;
  /** Seeded markers found in any screen or response shown to this grantor before the refusal. */
  readonly shownCanaries: readonly string[];
}
