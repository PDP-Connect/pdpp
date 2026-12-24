// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The terms an owner's retained consent record keeps for one approval, read as review terms. The record keeps the digest
// the approval bound, and per stream the required floor and the time window, plus the client claims, requester display,
// declaration display values and recipient terms. It keeps no copy of the other members, so the terms are the approved
// review's own, admitted only when the record's digest is the approval's digest. A record bound to another digest returns
// terms that carry nothing of the approval, which the cases read as changed. Never a copy of the review without a record.

import { displayValuesOf } from "../seed/consent-readback.ts";
import type { AuthorizationReviewTerms } from "./authorization.ts";

type Json = Record<string, unknown>;

const object = (value: unknown): Json => (typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Json) : {});
const rows = (value: unknown): readonly unknown[] => (Array.isArray(value) ? value : []);
const text = (value: unknown): string | undefined => (typeof value === "string" && value !== "" ? value : undefined);

/** The members the record itself keeps. A member it does not keep is left out, never inherited from the review. */
function membersTheRecordKeeps(evidence: Json, earlier: unknown): Partial<AuthorizationReviewTerms> {
  const claims = object(evidence.client_claims);
  const displayed = object(evidence.displayed);
  const client = object(displayed.client);
  const labels = rows(displayed.display_values ?? evidence.display_values)
    .map(object)
    .flatMap((entry) => (text(entry.id) && text(entry.value) ? [{ member: String(entry.id), language: text(entry.language) ?? null, text: String(entry.value) }] : []));
  const name = labels.find((label) => label.member === "display.name");
  const terms = object(evidence.recipient_terms);
  return {
    ...(Array.isArray(claims.commitments)
      ? { clientClaims: rows(claims.commitments).map(String), ...(typeof claims.attributed_to === "string" ? { claimAttribution: claims.attributed_to } : {}) }
      : {}),
    ...(Object.keys(object(client.display)).length > 0 ? { clientDisplay: object(client.display) } : {}),
    ...(text(client.display_name) ? { requesterLabel: String(client.display_name) } : {}),
    ...(name ? { declarationLabel: name } : {}),
    ...(earlier !== undefined ? { earlierDeclarationLabels: displayValuesOf(earlier) ?? [] } : {}),
    ...(text(terms.id) && text(terms.version) ? { recipientTerms: { id: String(terms.id), version: String(terms.version) } } : {}),
  } as Partial<AuthorizationReviewTerms>;
}

/**
 * The persisted consent evidence as terms, for the approval whose digest is `approvedDigest`; null when the record is another's.
 * `earlier` is the wording of earlier steps, where the kit names a list of the record that keeps it.
 */
export function retainedTermsOf(evidence: Json, approvedDigest: string, approved: AuthorizationReviewTerms, earlier?: unknown): AuthorizationReviewTerms | null {
  if (evidence.review_digest !== approvedDigest) return null;
  const {
    clientClaims: _claims, claimAttribution: _attribution,
    clientDisplay: _display, declarationLabel: _label, ...digestBound
  } = approved;
  const stored = rows(evidence.streams).map(object);
  const streams = rows(approved.streams).map(object).map((row) => {
    const kept = stored.find((entry) => entry.name === row.name);
    const window = object(kept?.time_window);
    const { time_constraint, required_fields: _floor, ...rest } = row;
    const reviewed = object(time_constraint);
    return {
      ...rest,
      // The floor the record itself stored; one it did not store is absent, never an empty list.
      ...(Array.isArray(kept?.required_fields) ? { required_fields: rows(kept?.required_fields).map(String) } : {}),
      ...(Object.keys(reviewed).length > 0 && (window.since !== undefined || window.until !== undefined)
        ? {
            time_constraint: {
              field: reviewed.field,
              type: text(window.type) ?? reviewed.type,
              ...(text(window.since) ? { since: String(window.since) } : {}),
              ...(text(window.until) ? { until: String(window.until) } : {}),
            },
          }
        : {}),
    };
  });
  return { ...digestBound, ...membersTheRecordKeeps(evidence, earlier), streams } as unknown as AuthorizationReviewTerms;
}
