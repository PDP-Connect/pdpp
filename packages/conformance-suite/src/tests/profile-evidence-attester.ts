// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { generateKeyPairSync, sign } from "node:crypto";
import type {
  EvidenceProfileAudience,
  EvidenceProfileItem,
  EvidenceProfileSubmission,
  SourceEvidenceProof,
} from "../harness/evidence-profile-fixture.ts";
import { EVIDENCE_PROFILE_V1 } from "../harness/evidence-profile-fixture.ts";
import { compareCodePoints } from "../harness/record-order.ts";

function message(tuple: readonly unknown[]) {
  return Buffer.from(
    JSON.stringify(tuple, (_key, value: unknown) => {
      if (value && typeof value === "object" && !Array.isArray(value)) {
        const members = value as Record<string, unknown>;
        return Object.fromEntries(
          Object.keys(members)
            .sort(compareCodePoints)
            .map((name) => [name, members[name]])
        );
      }
      return value;
    })
  );
}

function context(audience: EvidenceProfileAudience, stream: string, id: string) {
  const { issuer, kind, source, subject, instance } = audience;
  return [issuer, kind, source, subject, kind === "client" ? audience.client : null, instance, stream, id];
}

function claimInput(
  item: EvidenceProfileItem<Pick<SourceEvidenceProof, "key" | "record" | "edition" | "note">>,
  binding: readonly unknown[],
  values: readonly unknown[]
) {
  const { proof } = item;
  return [
    "claims",
    binding,
    item.id,
    item.type,
    item.attester,
    item.covers,
    item.refs ?? [],
    proof.key,
    proof.record,
    proof.edition,
    proof.note ?? null,
    values,
  ];
}

/** The suite controls the source key. The target receives just its public half. */
export function createProfileAttester() {
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const publicBytes = publicKey.export({ type: "spki", format: "der" });
  return {
    publicKey: publicBytes.toString("base64url"),
    attest(input: {
      readonly stream: string;
      readonly id: string;
      readonly audience: EvidenceProfileAudience;
      readonly value: string;
      readonly item: Partial<Omit<EvidenceProfileItem, "proof">> & { readonly id: string };
      readonly proof?: Partial<Pick<SourceEvidenceProof, "key" | "record" | "edition" | "note">>;
      readonly signedValue?: string;
    }): EvidenceProfileSubmission {
      const item = {
        type: EVIDENCE_PROFILE_V1.client as string,
        covers: ["/title"] as readonly string[],
        attester: { role: "source", id: "source" },
        ...input.item,
        proof: { record: input.id, key: "attester", edition: "one", ...input.proof },
      };
      const binding = context(input.audience, input.stream, item.proof.record);
      const signature = (payload: readonly unknown[]) => sign(null, message(payload), privateKey).toString("base64url");
      return {
        audience: input.audience,
        item: {
          ...item,
          proof: {
            ...item.proof,
            values: signature(["values", binding, [input.signedValue ?? input.value]]),
            claims: signature(claimInput(item, binding, [input.value])),
          },
        },
      };
    },
  };
}
