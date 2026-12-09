// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { webcrypto } from "node:crypto";
import type { EvidenceProfileAudience } from "../harness/evidence-profile-fixture.ts";
import { object } from "./resource-family-kit.ts";

type Json = Readonly<Record<string, unknown>>;

function canonical(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map(canonical).join(",")}]`;
  }
  if (value !== null && typeof value === "object") {
    const members = object(value);
    const names = Object.keys(members).sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b)));
    return `{${names.map((name) => `${JSON.stringify(name)}:${canonical(members[name])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

const message = (value: unknown) => new TextEncoder().encode(canonical(value));

function context(audience: EvidenceProfileAudience, stream: string, id: string) {
  return [
    audience.issuer,
    audience.kind,
    audience.source,
    audience.subject,
    "client" in audience ? audience.client : null,
    audience.instance,
    stream,
    id,
  ];
}

function profileKey(spki: string) {
  return webcrypto.subtle.importKey("spki", Uint8Array.from(Buffer.from(spki, "base64url")), "Ed25519", false, [
    "verify",
  ]);
}

/**
 * Offline verifier independent of the RS. It uses only the served items,
 * covered projection, authorized context and the public keys pinned at setup.
 */
export async function profileEvidenceVerifier(attesterSpki: string, mappingSpki: string) {
  const [sourceKey, mapperKey] = await Promise.all([profileKey(attesterSpki), profileKey(mappingSpki)]);
  const verifies = (key: CryptoKey, signature: unknown, input: unknown) =>
    typeof signature === "string"
      ? webcrypto.subtle.verify("Ed25519", key, Uint8Array.from(Buffer.from(signature, "base64url")), message(input))
      : false;

  return async (
    row: Json,
    audience: EvidenceProfileAudience,
    stream: string,
    id: string,
    source: Json,
    mapping: Json
  ) => {
    const proof = object(source.proof);
    const mapProof = object(mapping.proof);
    const data = object(row.data);
    const binding = context(audience, stream, id);
    const covers = Array.isArray(source.covers) ? source.covers : [];
    const values = covers.map((pointer: unknown) => (typeof pointer === "string" ? data[pointer.slice(1)] : undefined));
    const sourceValid =
      proof.record === id &&
      proof.key === "attester" &&
      covers.length === 1 &&
      values.every((value) => typeof value === "string") &&
      (await verifies(sourceKey, proof.values, ["values", binding, values])) &&
      (await verifies(sourceKey, proof.claims, [
        "claims",
        binding,
        source.id,
        source.type,
        source.attester,
        covers,
        source.refs ?? [],
        proof.key,
        proof.record,
        proof.edition,
        proof.note ?? null,
        values,
      ]));
    const envelope = [mapping.id, mapping.type, mapping.attester, mapping.covers, mapping.refs];
    const named =
      typeof source.id === "string" &&
      Array.isArray(mapping.refs) &&
      mapping.refs.length === 1 &&
      mapping.refs[0] === source.id &&
      mapping.type === source.type &&
      object(mapping.attester).role === "resource_server" &&
      object(mapping.attester).id === "mapper" &&
      canonical(mapping.covers) === canonical(covers);
    const identifierSignature = await verifies(mapperKey, mapProof.identifier, [
      "identifier",
      binding,
      envelope,
      mapProof.record,
    ]);
    return {
      source: sourceValid,
      reference: named && (await verifies(mapperKey, mapProof.reference, ["reference", binding, envelope, source])),
      identifier: mapProof.record === proof.record && mapProof.record === id && identifierSignature,
      identifierSignature,
    };
  };
}
