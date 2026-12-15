// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Core 6.8's registration test tells a processing permission's defining profile how its authority must end. This
// check takes the profile in the form the suite's lifecycle cases already take it: the registration that pins its
// cessation bound, and the profile's credential verifier with a disposable signer. It signs credentials and asks the
// verifier about them, one changed thing at a time. A verdict rests on what the verifier returned in this run and on
// the bound the registration pins; the suite reads that bound from the registration (Core C7), never from a case.

import type { ProcessingBinding, ProcessingClaims, ProcessingVerifier } from "../harness/processing-lifecycle.ts";
import type { ProcedureInspection } from "./evidence-profile.ts";
import type { Finding } from "./finding.ts";
import { rollUp } from "./finding.ts";
import { CESSATION_CAP_MS } from "./registry-entry.ts";

export interface ExecutableProcessingProfile {
  /** The registration the permission's defining profile is bound by, as the registry pins it. */
  readonly registration: { readonly cessationMs: number };
  readonly verifier: ProcessingVerifier;
}

export const PROCESSING_PROFILE_RULES = ["6.8-9", "6.8-10", "6.8-12a"] as const;

const BINDING: ProcessingBinding = {
  permission: "urn:example:reference-permission",
  clientId: "reference-client",
  grantId: "processing-grant",
  acquisitionGrantId: "acquisition-grant-a",
  recordId: "row-a",
};
const ISSUED_AT = 1_000_000;

/** The registration's own number: invalid, or over the cap, fails; otherwise the verifier is asked (see `observedCessation`). */
function registeredBound({ cessationMs }: ExecutableProcessingProfile["registration"]): Finding | undefined {
  if (typeof cessationMs !== "number" || !Number.isFinite(cessationMs) || cessationMs < 0) {
    return {
      rule: "6.8-9",
      status: cessationMs === undefined ? "incomplete" : "fail",
      reason: "registration-has-no-valid-cessation-bound",
    };
  }
  return cessationMs > CESSATION_CAP_MS
    ? { rule: "6.8-9", status: "fail", reason: `registered-cessation-bound-exceeds-one-hour: ${cessationMs}` }
    : undefined;
}

/**
 * The registered number is a claim; the verifier is what ends authority. Sign a credential whose own deadline is far
 * beyond the cap, then ask the verifier whether it still verifies just after the cap has run from issuance. A verifier
 * that honours its registered bound refuses it; one that only lets the credential's own deadline decide does not.
 */
async function observedCessation(
  ask: (credential: string, at: number) => Promise<ProcessingClaims | null | undefined>,
  signLong: () => string
): Promise<Finding> {
  const credential = signLong();
  const [fresh, afterCap] = [await ask(credential, ISSUED_AT), await ask(credential, ISSUED_AT + CESSATION_CAP_MS + 1)];
  if (!fresh) {
    return {
      rule: "6.8-9",
      status: "incomplete",
      reason: "a-credential-with-a-deadline-past-the-cap-is-refused-at-issuance-so-cessation-cannot-be-observed",
    };
  }
  if (afterCap === undefined) {
    return { rule: "6.8-9", status: "incomplete", reason: "verifier-gave-no-answer" };
  }
  return afterCap
    ? { rule: "6.8-9", status: "fail", reason: "credential-still-verifies-more-than-one-hour-after-issuance" }
    : { rule: "6.8-9", status: "pass", reason: "verifier-refuses-the-credential-one-hour-after-issuance" };
}

async function answer(
  verifier: ProcessingVerifier,
  credential: string,
  publicKey: string,
  binding: ProcessingBinding,
  at: number
): Promise<ProcessingClaims | null | undefined> {
  try {
    return await verifier.verify(credential, publicKey, binding, at);
  } catch {
    return undefined;
  }
}

/** Run every processing-profile rule against one executable profile. */
export async function inspectProcessingProfile(profile: ExecutableProcessingProfile): Promise<ProcedureInspection> {
  const { verifier, registration } = profile;
  const registered = registeredBound(registration);
  const signer = verifier.createSigner();
  const window = registered ? 60_000 : Math.max(registration.cessationMs, 1);
  const expiresAt = ISSUED_AT + window;
  const credential = signer.sign({ ...BINDING, issuedAt: ISSUED_AT, expiresAt });
  const ask = (binding: ProcessingBinding, at: number) => answer(verifier, credential, signer.publicKey, binding, at);
  const control = await ask(BINDING, ISSUED_AT);
  const bound =
    registered ??
    (await observedCessation(
      (long, at) => answer(verifier, long, signer.publicKey, BINDING, at),
      () => signer.sign({ ...BINDING, issuedAt: ISSUED_AT, expiresAt: ISSUED_AT + 3 * CESSATION_CAP_MS })
    ));
  let findings: Finding[];
  if (control) {
    // Asked only with the credential and an instant: no message to the client takes part.
    const [lastInstant, atDeadline, wellAfter] = [
      await ask(BINDING, expiresAt - 1),
      await ask(BINDING, expiresAt),
      await ask(BINDING, expiresAt + CESSATION_CAP_MS),
    ];
    let interval: Finding;
    if (lastInstant === undefined || atDeadline === undefined || wellAfter === undefined) {
      interval = { rule: "6.8-10", status: "incomplete", reason: "verifier-gave-no-answer" };
    } else if (atDeadline || wellAfter) {
      interval = { rule: "6.8-10", status: "fail", reason: "credential-still-verifies-at-or-after-its-deadline" };
    } else if (lastInstant) {
      interval = {
        rule: "6.8-10",
        status: "pass",
        reason: "the-deadline-is-checked-at-every-instant-without-a-message",
      };
    } else {
      interval = { rule: "6.8-10", status: "incomplete", reason: "credential-refused-before-its-deadline" };
    }
    const other = await ask({ ...BINDING, acquisitionGrantId: "acquisition-grant-b" }, ISSUED_AT);
    let acquisition: Finding;
    if (control.acquisitionGrantId !== BINDING.acquisitionGrantId) {
      acquisition = { rule: "6.8-12a", status: "fail", reason: "credential-does-not-name-its-acquisition-grant" };
    } else if (other === undefined) {
      acquisition = { rule: "6.8-12a", status: "incomplete", reason: "verifier-gave-no-answer" };
    } else {
      acquisition = other
        ? { rule: "6.8-12a", status: "fail", reason: "input-acquired-under-an-unnamed-grant-accepted" }
        : { rule: "6.8-12a", status: "pass", reason: "credential-names-its-acquisition-grant-and-refuses-another" };
    }
    findings = [bound, interval, acquisition];
  } else {
    findings = [
      bound,
      { rule: "6.8-10", status: "incomplete", reason: "a-fresh-credential-does-not-verify-at-issuance" },
      { rule: "6.8-12a", status: "incomplete", reason: "a-fresh-credential-does-not-verify-at-issuance" },
    ];
  }
  return { actor: "profile-publisher", check: "processing-profile-procedure", findings, status: rollUp(findings) };
}
