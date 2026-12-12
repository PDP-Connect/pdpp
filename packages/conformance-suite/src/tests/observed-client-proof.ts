// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { isDeepStrictEqual } from "node:util";
import { EVIDENCE_PROFILE_V1 } from "../harness/evidence-profile-fixture.ts";
import type {
  CapturedSyntheticClientEvidenceRead,
  ObservedClientEvidenceCheck,
} from "../harness/families/held-data.ts";
import type { FamilyCase } from "../harness/runner.ts";
import type { AssertionOutcome, Evidence } from "../report/result.ts";
import { recordedExample, sampledPass } from "../report/tested-example.ts";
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
async function capturedProofDecision(capture: ObservedClientEvidenceCheck): Promise<boolean | undefined> {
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

function observedStatus(): Evidence {
  return {
    request: { method: "GET", url: "/v1/streams/*/records/*", headers: {} },
    response: { status: 200, headers: {}, body: "<synthetic record and proof omitted>" },
  };
}

export const OBSERVED_CLIENT_PROOF_CASES: readonly FamilyCase<"heldData">[] = [
  {
    caseId,
    family: "heldData",
    requirements: [requirementRecord("4.7-35")],
    async run({ observedEvidenceChecks }): Promise<AssertionOutcome> {
      const outcomes = await Promise.all((observedEvidenceChecks ?? []).map(capturedProofDecision));
      const source = "Independent pinned synthetic verifier and captured client outputs";
      if (outcomes.includes(false)) {
        const detail =
          "The client credited an evidence item after a single covered value changed and the pinned verifier rejected its proof.";
        return { outcome: "fail", detail, evidence: [{ source, observation: detail }] };
      }
      if (!outcomes.includes(true)) {
        const text =
          "A positive synthetic pinned-profile control accepted by the client and a matched read of the same record changing only its covered value, with client readbacks of both verification decisions.";
        return {
          outcome: "not-run",
          reason: observedEvidenceChecks
            ? reason.fixture("synthetic-profile-controls", text)
            : reason.control("observedEvidenceChecks", text),
        };
      }
      const assertion =
        "The captured client credited the valid control and did not credit the same proof after its covered value changed.";
      const example = recordedExample({ caseId, assertion, evidence: [observedStatus(), observedStatus()] });
      return {
        outcome: "pass",
        evidence: [
          { source, observation: assertion },
          {
            source: "Scope",
            observation:
              "This sample judges reliance on a changed covered value, not the verifier's implementation or every authenticated component.",
          },
        ],
        ...(example && sampledPass([example])),
      };
    },
  },
];
