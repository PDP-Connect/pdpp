// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { createHash, createPublicKey, generateKeyPairSync, sign, verify } from "node:crypto";
import { readFileSync } from "node:fs";
import type { createFixtureGrants } from "../client-grants.ts";
import type {
  LifecycleProcessingProfile,
  ProcessingBinding,
  ProcessingClaims,
  ProcessingVerifier,
} from "../processing-lifecycle.ts";
import type { OwnerLifecycleFault } from "./owner-lifecycle-faults.ts";

export const FIXTURE_PROCESSING_PERMISSION = "urn:pdpp:conformance:processing:lifecycle-v1";
export const FIXTURE_PROCESSING_GRANT_TYPE = "urn:pdpp:conformance:processing:issue-v1";
export const FIXTURE_PROCESSING_SHA256 = "568b768f012eb17bb0af9ab27137c94c378f20feca024ca22376d0bb155547b6";
const CESSATION_MS = 60_000;
const RECORD_ID = "row-a";
const standInRegistrations = new WeakSet<LifecycleProcessingProfile["registration"]>();

export function isStandInProcessingRegistration(registration: LifecycleProcessingProfile["registration"]): boolean {
  return standInRegistrations.has(registration);
}
type Owner = ReturnType<typeof createFixtureGrants>["owner"];
type Row = ReturnType<Owner["knownGrants"]>[number];

function signer() {
  const keys = generateKeyPairSync("ed25519");
  return {
    publicKey: keys.publicKey.export({ type: "spki", format: "pem" }).toString(),
    sign(claims: ProcessingClaims) {
      const body = Buffer.from(JSON.stringify(claims));
      return `${body.toString("base64url")}.${sign(null, body, keys.privateKey).toString("base64url")}`;
    },
  };
}

function decodeSigned(credential: string, publicKey: string): ProcessingClaims | null {
  try {
    const [payload, signature, extra] = credential.split(".");
    if (!(payload && signature) || extra !== undefined) {
      return null;
    }
    const bytes = Buffer.from(payload, "base64url");
    return verify(null, bytes, createPublicKey(publicKey), Buffer.from(signature, "base64url"))
      ? (JSON.parse(bytes.toString()) as ProcessingClaims)
      : null;
  } catch {
    return null;
  }
}

const verifier: ProcessingVerifier = {
  name: "Ed25519 processing fixture verifier",
  createSigner: signer,
  verify(credential, publicKey, binding, at) {
    const claims = decodeSigned(credential, publicKey);
    const match =
      claims &&
      (Object.keys(binding) as (keyof ProcessingBinding)[]).every((key) => binding[key] === claims[key]) &&
      Number.isFinite(claims.issuedAt) &&
      Number.isFinite(claims.expiresAt) &&
      claims.issuedAt <= at &&
      at < claims.expiresAt
        ? claims
        : null;
    return Promise.resolve(match);
  },
};

function matchingBinding(form: URLSearchParams, clientId: string): ProcessingBinding | null {
  const permission = form.get("permission");
  const grantId = form.get("grant_id");
  const acquisitionGrantId = form.get("acquisition_grant_id");
  const recordId = form.get("record_id");
  return permission === FIXTURE_PROCESSING_PERMISSION && grantId && acquisitionGrantId && recordId === RECORD_ID
    ? { permission, clientId, grantId, acquisitionGrantId, recordId }
    : null;
}

function authorizedPair(owner: Owner, binding: ProcessingBinding) {
  const rows = owner.knownGrants();
  const grant = rows.find((row) => row.grant.grant_id === binding.grantId);
  const acquisition = rows.find((row) => row.grant.grant_id === binding.acquisitionGrantId);
  if (
    grant &&
    acquisition &&
    grant.grant.processing_permissions?.includes(binding.permission) &&
    grant.grant.client.client_id === binding.clientId &&
    acquisition.grant.client.client_id === binding.clientId &&
    grant.grant.subject.id === acquisition.grant.subject.id &&
    grant.grant.source.id === acquisition.grant.source.id
  ) {
    return { grant, acquisition };
  }
  return null;
}

function erasureDeadline(row: Row): number {
  const instruction = row.erasure ?? row.advanceErasure;
  return instruction ? Date.parse(instruction.effective_at) : Number.POSITIVE_INFINITY;
}

export function standInProcessing(clock: () => number, fault: OwnerLifecycleFault | undefined) {
  const issuer = signer();
  const deadlines = new Map<string, number>();
  const profileDocument = readFileSync(new URL("../../../spec/processing-lifecycle-fixture-v1.md", import.meta.url));
  const approvalDocument = Buffer.from("Suite calibration only. No public approval or deployment authority.");
  const registration = {
    calibration: true,
    permission: FIXTURE_PROCESSING_PERMISSION,
    id: FIXTURE_PROCESSING_PERMISSION,
    version: "1",
    sha256: FIXTURE_PROCESSING_SHA256,
    registrationSha256: createHash("sha256").update(approvalDocument).digest("hex"),
    profileDocument,
    approvalDocument,
    source: "Pinned suite calibration document",
    cessationMs: CESSATION_MS,
    independentDisclosure: false,
    training: false,
  } as const satisfies LifecycleProcessingProfile["registration"];
  standInRegistrations.add(registration);

  return {
    permission: FIXTURE_PROCESSING_PERMISSION,
    publicKey: issuer.publicKey,
    registration,
    verifier,
    issue(form: URLSearchParams, clientId: string, owner: Owner) {
      const binding = matchingBinding(form, clientId);
      const pair = binding && authorizedPair(owner, binding);
      if (!(binding && pair)) {
        return;
      }
      const { grant, acquisition } = pair;
      const now = clock();
      const ended = grant.status.read_state === "revoked" || grant.status.read_state === "expired";
      if (ended && fault !== "processing-after-ending") {
        return;
      }
      const erasedAt = fault === "processing-after-erasure" ? Number.POSITIVE_INFINITY : erasureDeadline(acquisition);
      const grantExpiry =
        (ended && fault === "processing-after-ending") || fault === "processing-outlasts-expiry"
          ? Number.POSITIVE_INFINITY
          : Date.parse(grant.grant.expires_at ?? "") || Number.POSITIVE_INFINITY;
      const expiresAt = Math.min(now + CESSATION_MS, grantExpiry, erasedAt, erasureDeadline(grant));
      if (expiresAt <= now) {
        return;
      }
      deadlines.set(binding.acquisitionGrantId, Math.max(expiresAt, deadlines.get(binding.acquisitionGrantId) ?? 0));
      return { processing_credential: issuer.sign({ ...binding, issuedAt: now, expiresAt }) };
    },
    stopBy(row: Row) {
      const deadline = deadlines.get(row.grant.grant_id);
      if (row.erasure && deadline !== undefined && fault !== "processing-omit-stop-time") {
        return new Date(Math.min(deadline, Date.parse(row.erasure.effective_at) + CESSATION_MS)).toISOString();
      }
      return null;
    },
    faultyReadGrant(
      token: string,
      owner: Owner,
      issued: () => readonly { readonly accessToken: string; readonly grant: Row["grant"] }[]
    ) {
      if (fault === "processing-permission-read") {
        const known = issued().find(
          ({ accessToken, grant }) =>
            accessToken === token && grant.processing_permissions?.includes(FIXTURE_PROCESSING_PERMISSION)
        );
        return owner
          .knownGrants()
          .some(
            ({ grant, status }) => grant.grant_id === known?.grant.grant_id && status.read_state === "window_closed"
          )
          ? known?.grant
          : undefined;
      }
      if (fault === "processing-credential-read") {
        const claims = decodeSigned(token, issuer.publicKey);
        return claims && clock() < claims.expiresAt ? authorizedPair(owner, claims)?.grant.grant : undefined;
      }
      return null;
    },
  };
}

export type StandInProcessing = ReturnType<typeof standInProcessing>;
