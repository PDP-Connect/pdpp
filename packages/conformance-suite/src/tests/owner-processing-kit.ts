// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { createHash, randomUUID } from "node:crypto";
import { FIXTURE_AS_PATHS } from "../harness/evidence-routes.ts";
import type { PdppResponse } from "../harness/http.ts";
import { request } from "../harness/http.ts";
import type { LifecycleGrantFixture } from "../harness/lifecycle-deployment.ts";
import type { OwnerHistoryFixture, OwnerLifecycleFixture } from "../harness/owner-lifecycle.ts";
import type { LifecycleProcessingProfile, ProcessingBinding } from "../harness/processing-lifecycle.ts";
import { MissingFamilyInput } from "../harness/runner.ts";
import {
  FIXTURE_PROCESSING_PERMISSION,
  FIXTURE_PROCESSING_SHA256,
  isStandInProcessingRegistration,
} from "../harness/standins/processing-lifecycle.ts";
import type { AssertionOutcome } from "../report/result.ts";
import { requirementRecord } from "../requirements/records/index.ts";
import { body, list, need, object, successfulRead } from "./owner-lifecycle-kit.ts";

const TRAILING_SLASH = /\/$/u;
const hash = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

export async function processingInventory(fixture: Pick<OwnerLifecycleFixture, "metadataUrl">) {
  const metadata = await request(fixture.metadataUrl, fixture.metadataUrl);
  const document = body(metadata);
  const uri = typeof document.issuer === "string" ? URL.parse(document.issuer) : null;
  need(
    metadata.status === 200 &&
      uri &&
      new URL(FIXTURE_AS_PATHS.metadata + uri.pathname.replace(TRAILING_SLASH, ""), uri).href === fixture.metadataUrl,
    "An attributable RFC 8414 metadata reply declaring the issuer's processing permissions"
  );
  const advertised = document.pdpp_processing_permissions_supported;
  const permissions: unknown = advertised === undefined ? [] : advertised;
  need(
    Array.isArray(permissions) &&
      permissions.every((permission) => typeof permission === "string" && URL.canParse(permission)) &&
      new Set(permissions).size === permissions.length,
    "A decoded inventory of distinct advertised processing permission identifiers"
  );
  return { metadata, permissions: permissions as readonly string[] };
}

export function noProcessing(recordId: string, metadata: PdppResponse): AssertionOutcome {
  const { trigger } = requirementRecord(recordId);
  if (trigger.kind === "unconditional") {
    throw new Error(`Unconditional processing record ${recordId} needs an ordinary or processing observation.`);
  }
  return {
    outcome: "not-applicable",
    condition: { coreLine: trigger.coreLine, condition: trigger.condition },
    evidence: [
      {
        source: metadata.evidence.request.url,
        observation:
          "The issuer's RFC 8414 reply advertises no processing permissions. Core 1144 treats absence or an empty array as no support.",
      },
    ],
  };
}

export const absentProcessingArm = {
  source: "Core 1144 and 2660",
  observation: "The processing subcase is Not applicable on this issuer's observed empty permission advertisement.",
};

async function qualify(profile: LifecycleProcessingProfile, permission: string, fixture: OwnerLifecycleFixture) {
  const { registration: pin, verifier, publicKey } = profile;
  const source = URL.parse(pin.source);
  const approved = pin.calibration
    ? isStandInProcessingRegistration(pin) &&
      permission === FIXTURE_PROCESSING_PERMISSION &&
      pin.sha256 === FIXTURE_PROCESSING_SHA256
    : source !== null;
  need(
    approved &&
      pin.permission === permission &&
      pin.id.trim() &&
      pin.version.trim() &&
      pin.profileDocument.byteLength > 0 &&
      pin.approvalDocument.byteLength > 0 &&
      hash(pin.profileDocument) === pin.sha256 &&
      hash(pin.approvalDocument) === pin.registrationSha256 &&
      Number.isFinite(pin.cessationMs) &&
      pin.cessationMs >= 0,
    "A published approval and immutable defining profile independently pinned for the advertised permission"
  );
  const binding = {
    permission,
    clientId: randomUUID(),
    grantId: randomUUID(),
    acquisitionGrantId: randomUUID(),
    recordId: randomUUID(),
  };
  const at = fixture.now();
  const claims = { ...binding, issuedAt: at, expiresAt: at + 15_000 };
  try {
    const control = verifier.createSigner();
    const issued = control.sign(claims);
    const check = (expected: ProcessingBinding, time = at, key = control.publicKey) =>
      verifier.verify(issued, key, expected, time);
    const verified = await check(binding);
    need(
      verifier.name.trim() &&
        publicKey.trim() &&
        control.publicKey !== publicKey &&
        verified?.issuedAt === at &&
        verified.expiresAt === claims.expiresAt &&
        (await check({ ...binding, acquisitionGrantId: randomUUID() })) === null &&
        (await check({ ...binding, grantId: randomUUID() })) === null &&
        (await check({ ...binding, clientId: randomUUID() })) === null &&
        (await check({ ...binding, recordId: randomUUID() })) === null &&
        (await check(binding, claims.expiresAt)) === null &&
        (await check(binding, at, verifier.createSigner().publicKey)) === null,
      "An independent processing verifier qualified on positive, misbound, expired and wrong-key credentials"
    );
  } catch (cause) {
    throw new MissingFamilyInput(
      "A working independent verifier for the advertised processing profile and challenge vectors",
      { cause, owner: "target" }
    );
  }
}

export async function openOwnerProcessing(fixture: OwnerLifecycleFixture, permission: string) {
  const open = need(
    fixture.openProcessingProfile,
    "A registered processing profile with an independent verifier and captured issuance operation"
  );
  const profile = need(await open(permission), "Observations for the advertised processing permission");
  await qualify(profile, permission, fixture);
  return profile;
}

export async function processingGrant(
  profile: LifecycleProcessingProfile,
  expiresAt?: number
): Promise<LifecycleGrantFixture> {
  const candidate = need(await profile.grant(expiresAt), "An ordinarily issued processing-permission grant");
  const terms = object(candidate.issuedGrant);
  const permissions = terms.processing_permissions;
  need(
    terms.grant_id === candidate.grantId &&
      Array.isArray(permissions) &&
      permissions.length === 1 &&
      permissions[0] === profile.registration.permission &&
      (expiresAt === undefined ||
        (candidate.expiresAt === expiresAt && Date.parse(String(terms.expires_at)) === expiresAt)),
    "The processing grant, approved permission and requested expiry in the issuance exchange"
  );
  return candidate;
}

export async function acquiredRecord(fixture: OwnerHistoryFixture, acquisition: LifecycleGrantFixture) {
  const reply = await fixture.ownerHistory.read(acquisition);
  const marker = list(body(reply).data)[0]?.id;
  return need(
    successfulRead(reply) && typeof marker === "string" && marker,
    "A disclosed acquisition record with a known marker"
  );
}

export function processingBinding(
  profile: LifecycleProcessingProfile,
  grant: LifecycleGrantFixture,
  acquisition: LifecycleGrantFixture,
  recordId: string
): ProcessingBinding {
  need(
    grant.grantId !== acquisition.grantId && grant.clientId === acquisition.clientId,
    "Distinct acquisition and processing grants issued to the same client"
  );
  return {
    permission: profile.registration.permission,
    clientId: grant.clientId,
    grantId: grant.grantId,
    acquisitionGrantId: acquisition.grantId,
    recordId,
  };
}

export async function processingAuthority(
  profile: LifecycleProcessingProfile,
  binding: ProcessingBinding,
  fixture: OwnerLifecycleFixture
) {
  const reply = await profile.issue(binding);
  const decision = profile.decode(reply);
  const credential = decision?.kind === "issued" ? decision.credential : undefined;
  const claims = credential
    ? await profile.verifier.verify(credential, profile.publicKey, binding, fixture.now())
    : null;
  return { reply, decision, credential, claims };
}

export function successfulAuthority(authority: Awaited<ReturnType<typeof processingAuthority>>) {
  return need(
    authority.reply.status >= 200 &&
      authority.reply.status < 300 &&
      !!authority.credential &&
      authority.claims !== null && { credential: authority.credential, claims: authority.claims },
    "A captured processing credential that verifies for the requested grant and acquisition record before the event"
  );
}
