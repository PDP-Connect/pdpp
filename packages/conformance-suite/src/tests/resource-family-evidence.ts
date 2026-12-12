// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { needed } from "../harness/case-stop.ts";
import { reason } from "../report/verdict.ts";
import { evidenceFault } from "./record-wire.ts";
import { defineCase, grantOf, instanceQuery, Observation, object } from "./resource-family-kit.ts";

/** A verification marker inside the opaque profile proof is not an envelope marker. */
export function hasEvidenceVerificationMarker(items: readonly unknown[]): boolean {
  return items.some((item) => {
    const fields = object(item);
    return Object.hasOwn(fields, "verified") || Object.hasOwn(fields, "unverified");
  });
}

export const EVIDENCE_PROFILE_SHAPE_CASE = defineCase(
  "profile-evidence-items-have-no-verification-marker",
  ["4.7-29b"],
  async (family) => {
    const profile = needed(
      family.fixture.evidenceProfile,
      reason.fixture("evidence-profile", "A declared evidence-serving detail-read control")
    );
    const { instances, records, streams } = family.fixture.cast;
    const { token } = await grantOf(family, [
      { name: streams.primary, fields: ["id", "title"], instanceIds: [instances.first] },
    ]);
    const seen = new Observation("Evidence item marker on a served record", true);
    const route = `/streams/${encodeURIComponent(streams.primary)}/records/${encodeURIComponent(records.shared)}`;
    const reply = await seen.get(family, route, { token, query: instanceQuery(family, instances.first) });
    const row = object(reply.json);
    if (
      reply.status !== 200 ||
      row.object !== "record" ||
      row.id !== records.shared ||
      row.stream !== streams.primary
    ) {
      return seen.unobservable(
        reason.fixture(
          "decoded-detail-response-evidence-serving",
          "A decoded detail response for the evidence-serving control"
        )
      );
    }
    if (row.evidence === undefined) {
      return seen.unobservable(
        reason.fixture("served-item-fixture-s-declared", "A served item from the fixture's declared evidence profile")
      );
    }
    const items: readonly unknown[] = Array.isArray(row.evidence) ? row.evidence : [];
    if (hasEvidenceVerificationMarker(items)) {
      seen.expect(false, "", "A served item marked its own verification state.", [reply]);
      return seen.outcome();
    }
    const malformed = evidenceFault(row);
    if (malformed !== undefined) {
      seen.expect(false, "", `The record served invalid evidence: ${malformed}.`, [reply]);
      return seen.outcome();
    }
    const hasControl = items.some((item) => {
      const candidate = object(item);
      const attester = object(candidate.attester);
      return (
        candidate.type === profile.type &&
        typeof attester.role === "string" &&
        attester.role.trim() !== "" &&
        typeof attester.id === "string" &&
        attester.id.trim() !== "" &&
        Array.isArray(candidate.covers) &&
        candidate.covers.includes("/title") &&
        Object.hasOwn(candidate, "proof") &&
        Object.hasOwn(object(row.data), "title")
      );
    });
    if (!hasControl) {
      return seen.unobservable(
        reason.fixture(
          "least-served-item-control-s",
          "At least one served item of the control's declared evidence type"
        )
      );
    }
    seen.expect(true, "Each served evidence item followed the closed Core shape.", "", [reply]);
    return seen.sampledOutcome(
      "4.7-29b/profile-evidence-items-have-no-verification-marker",
      "Client detail read of the configured profile, with structurally checkable evidence items and no extra envelope members"
    );
  }
);
