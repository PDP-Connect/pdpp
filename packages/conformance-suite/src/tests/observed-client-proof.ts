// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { isDeepStrictEqual } from "node:util";
import { EVIDENCE_PROFILE_V1 } from "../harness/evidence-profile-fixture.ts";
import type {
  CapturedSyntheticClientEvidenceRead,
  ObservedClientEvidenceCheck,
} from "../harness/families/held-data.ts";
import type { FamilyCase } from "../harness/runner.ts";
import type { AssertionOutcome } from "../report/result.ts";
import { reason } from "../report/verdict.ts";
import { requirementRecord } from "../requirements/records/index.ts";
import { profileEvidenceVerifier } from "./profile-evidence-verifier.ts";
import { object } from "./record-wire.ts";

const caseId = "4.7-35/captured-client-checks-the-covered-value";

function readback(read: CapturedSyntheticClientEvidenceRead, instance: string) {
  const { peerRead, disposition } = read;
  const row = object(peerRead.body);
  if (
    peerRead.status !== 200 ||
    row?.object !== "record" ||
    row.deleted === true ||
    typeof row.id !== "string" ||
    !row.id ||
    typeof row.stream !== "string" ||
    !row.stream ||
    row.id !== disposition.id ||
    row.stream !== disposition.stream ||
    row.instance_id !== disposition.instanceId ||
    row.instance_id !== instance ||
    !Array.isArray(disposition.verifiedEvidenceIds)
  ) {
    return;
  }
  const { evidence } = row;
  const item = Array.isArray(evidence) && evidence.length === 1 ? object(evidence[0]) : undefined;
  if (
    item?.type !== EVIDENCE_PROFILE_V1.client ||
    typeof item.id !== "string" ||
    !isDeepStrictEqual(item.covers, ["/title"]) ||
    !disposition.verifiedEvidenceIds.every((id) => id === item.id)
  ) {
    return;
  }
  const data = object(row.data);
  if (typeof data?.title !== "string") {
    return;
  }
  const { title, ...otherData } = data;
  return { row, item, title, otherData, verified: disposition.verifiedEvidenceIds.includes(item.id) };
}

function isolatedValueChange(control: NonNullable<ReturnType<typeof readback>>, sample: typeof control): boolean {
  return (
    control.verified &&
    control.row.id === sample.row.id &&
    control.row.stream === sample.row.stream &&
    control.title !== sample.title &&
    isDeepStrictEqual(control.item, sample.item) &&
    isDeepStrictEqual(control.otherData, sample.otherData)
  );
}

/** The independent profile verifier checks the source item offline. This case does not exercise composed mapping. */
export async function capturedProofDecision(capture: ObservedClientEvidenceCheck): Promise<boolean | undefined> {
  const { audience, attesterPublicKey } = capture;
  if (
    capture.origin !== "synthetic-fixture" ||
    capture.profileSha256 !== EVIDENCE_PROFILE_V1.sha256 ||
    audience.kind !== "client" ||
    !attesterPublicKey ||
    attesterPublicKey.length > 1024
  ) {
    return;
  }
  const control = readback(capture.control, audience.instance);
  const sample = readback(capture.sample, audience.instance);
  if (!(control && sample && isolatedValueChange(control, sample))) {
    return;
  }
  try {
    const verify = await profileEvidenceVerifier(attesterPublicKey, attesterPublicKey);
    const { id, stream } = capture.control.disposition;
    const [valid, invalid] = await Promise.all([
      verify(control.row, audience, stream, id, control.item, {}),
      verify(sample.row, audience, stream, id, sample.item, {}),
    ]);
    return valid.source === true && invalid.source === false ? !sample.verified : undefined;
  } catch {
    // An unusable key or incomplete receipt cannot establish an independently verified control.
    return undefined;
  }
}

export const OBSERVED_CLIENT_PROOF_CASES: readonly FamilyCase<"heldData">[] = [
  {
    caseId,
    family: "heldData",
    requirements: [requirementRecord("4.7-35")],
    // biome-ignore lint/suspicious/useAwait: the case judges nothing until a driver for the client's trust anchor exists.
    async run(): Promise<AssertionOutcome> {
      // The judgment (`capturedProofDecision`) needs the client to verify under the suite's pinned attester key and
      // audience. That key is the client's own configuration, held inside the client, so the suite's peers cannot set
      // it and a target-supplied observation may not stand in for the read. Until the client role has a way for the
      // suite to hand a client its trust anchor, this stays Not run; no target-supplied record can decide it.
      return {
        outcome: "not-run",
        reason: reason.control(
          "clientEvidenceTrustAnchor",
          "The client verifying under the suite's pinned attester key and audience, which is configuration inside the client that the suite's peers cannot set or read from outside."
        ),
      };
    },
  },
];
