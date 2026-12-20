// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The suite's reference profiles in executable form: the synthetic evidence profile (spec/evidence-profile-fixture-v1.md)
// and the processing lifecycle fixture (spec/processing-lifecycle-fixture-v1.md), each run by the suite's own attester,
// signer and verifier. Each twin changes one thing the profile's procedure binds or bounds, the way a weaker profile
// would define it, so the check that should catch it can be seen to fail. Like the reference documents, these say
// nothing about any product.

import { createHash, generateKeyPairSync } from "node:crypto";
import type {
  EvidenceProfileAudience,
  EvidenceProfileContext,
  EvidenceProfileSourceInput,
  EvidenceProfileVerificationInput,
} from "../harness/evidence-profile-fixture.ts";
import { EVIDENCE_PROFILE_V1 } from "../harness/evidence-profile-fixture.ts";
import type { ProcessingBinding, ProcessingClaims, ProcessingVerifier } from "../harness/processing-lifecycle.ts";
import { standInProcessing } from "../harness/standins/processing-lifecycle.ts";
import { createProfileAttester } from "../tests/profile-evidence-attester.ts";
import { profileEvidenceVerifier } from "../tests/profile-evidence-verifier.ts";
import type { ExecutableEvidenceProfile } from "./evidence-profile.ts";
import type { ExecutableProcessingProfile } from "./processing-profile.ts";

export interface ReferenceProcedure<Profile> {
  /** Rules the twin must fail. Empty for the conforming profile. */
  readonly breaks: readonly string[];
  readonly profile: Profile;
}

// ---------------------------------------------------------------- evidence profile

interface EvidenceTwist {
  /** A note the weaker attester adds to every proof; one function per attester, so it may keep state. */
  readonly note?: () => (input: EvidenceProfileSourceInput) => string;
  /** What the weaker profile binds in place of the served context; applied when signing and when verifying. */
  readonly view?: (at: EvidenceProfileContext & { readonly item: Readonly<Record<string, unknown>> }) => {
    readonly audience: EvidenceProfileAudience;
    readonly data: Readonly<Record<string, unknown>>;
    readonly item: Readonly<Record<string, unknown>>;
  };
}

const throwawayMappingKey = generateKeyPairSync("ed25519").publicKey.export({ type: "spki", format: "der" });

function evidenceProfile(twist: EvidenceTwist = {}): ExecutableEvidenceProfile {
  const view = (input: EvidenceProfileContext & { readonly item: Readonly<Record<string, unknown>> }) =>
    twist.view?.(input) ?? { audience: input.audience, data: input.data, item: input.item };
  return {
    name: "Synthetic evidence profile revision 1 (suite reference)",
    clientType: EVIDENCE_PROFILE_V1.client,
    ownerType: EVIDENCE_PROFILE_V1.owner,
    types: { [EVIDENCE_PROFILE_V1.client]: { ownerReads: false }, [EVIDENCE_PROFILE_V1.owner]: { ownerReads: true } },
    createAttester() {
      const attester = createProfileAttester();
      const note = twist.note?.();
      return {
        publicKey: attester.publicKey,
        sign(input: EvidenceProfileSourceInput) {
          const seen = view(input as EvidenceProfileSourceInput & { readonly item: Readonly<Record<string, unknown>> });
          const { covers } = seen.item;
          const pointer = Array.isArray(covers) && covers.length === 1 ? covers[0] : undefined;
          const value = typeof pointer === "string" ? seen.data[pointer.slice(1)] : undefined;
          if (typeof value !== "string") {
            return;
          }
          return attester.attest({
            stream: input.stream,
            id: input.recordId,
            audience: seen.audience,
            value,
            item: seen.item as Parameters<typeof attester.attest>[0]["item"],
            proof: {
              ...(input.revision !== undefined && { edition: input.revision }),
              ...(note && { note: note(input) }),
            },
          }).item.proof;
        },
      };
    },
    verifier: {
      name: "Suite offline verifier for the synthetic evidence profile",
      async verify(input: EvidenceProfileVerificationInput) {
        const seen = view(input);
        // The profile's own answer: items of the client type are not read in an owner context; the owner type is.
        if (seen.audience.kind === "owner" && seen.item.type === EVIDENCE_PROFILE_V1.client) {
          return { source: false };
        }
        const check = await profileEvidenceVerifier(
          input.sourcePublicKey,
          input.mappingPublicKey ?? throwawayMappingKey.toString("base64url")
        );
        const result = await check({ data: seen.data }, seen.audience, input.stream, input.recordId, seen.item, {});
        return { source: result.source };
      },
    },
  };
}

const digest = (value: string) => createHash("sha256").update(value).digest("hex");
const IDENTIFIERS = ["issuer", "source", "subject", "client", "instance"] as const;

/** The identifier strings sorted into fixed slots: the same strings in any namespace give the same binding. */
function withoutNamespaces(audience: EvidenceProfileAudience): EvidenceProfileAudience {
  if (audience.kind !== "client") {
    return audience;
  }
  const [issuer = "", source = "", subject = "", client = "", instance = ""] = IDENTIFIERS.map(
    (name) => audience[name]
  ).sort((a, b) => a.localeCompare(b));
  return { kind: "client", issuer, source, subject, client, instance };
}

export function evidenceProfileReferences(): Readonly<Record<string, ReferenceProcedure<ExecutableEvidenceProfile>>> {
  return {
    conforming: { breaks: [], profile: evidenceProfile() },
    "issuer-not-bound": {
      breaks: ["4.7-5"],
      profile: evidenceProfile({
        view: (at) => ({ ...at, audience: { ...at.audience, issuer: "unbound" } }),
      }),
    },
    "owner-and-client-contexts-merged": {
      // An owner read then looks like a client read, so a client-type item that answers "no owner read" verifies for an owner.
      breaks: ["4.7-5", "4.7-6", "4.7-30h"],
      profile: evidenceProfile({
        view: (at) => {
          const { issuer, source, subject, instance } = at.audience;
          return { ...at, audience: { kind: "client", issuer, source, subject, instance, client: "any" } };
        },
      }),
    },
    "identifiers-without-namespace": {
      breaks: ["4.7-7"],
      profile: evidenceProfile({ view: (at) => ({ ...at, audience: withoutNamespaces(at.audience) }) }),
    },
    "type-not-authenticated": {
      // With the type unbound, the client type's "no owner read" answer holds nothing: its item verifies for an owner.
      breaks: ["4.7-34", "4.7-30h"],
      profile: evidenceProfile({ view: (at) => ({ ...at, item: { ...at.item, type: "unbound" } }) }),
    },
    "covers-pointer-not-authenticated": {
      breaks: ["4.7-34"],
      profile: evidenceProfile({
        // The proof signs the value the item points at, but the claims carry a fixed pointer.
        view: (at) => {
          const covers = at.item.covers as readonly string[];
          const pointer = covers[0] ?? "/title";
          return {
            ...at,
            data: { ...at.data, title: at.data[pointer.slice(1)] },
            item: { ...at.item, covers: ["/title"] },
          };
        },
      }),
    },
    "no-canonical-form": {
      breaks: ["4.7-30a", "4.7-30b"],
      profile: evidenceProfile({
        // The proof covers the record as serialized, member order and uncovered members included.
        view: (at) => ({ ...at, data: { title: JSON.stringify(at.data) } }),
      }),
    },
    "hidden-value-in-proof": {
      breaks: ["4.7-30b", "4.7-30d"],
      profile: evidenceProfile({ note: () => (input) => digest(String(input.data.body)) }),
    },
    "shared-record-counter": {
      breaks: ["4.7-30c", "4.7-30d"],
      profile: evidenceProfile({
        note: () => {
          const records = new Set<string>();
          return (input) => {
            records.add(input.recordId);
            return `records attested: ${records.size}`;
          };
        },
      }),
    },
    "owner-type-denies-owner-reads-but-verifies": {
      breaks: ["4.7-30h"],
      profile: {
        ...evidenceProfile(),
        types: { [EVIDENCE_PROFILE_V1.client]: { ownerReads: false }, [EVIDENCE_PROFILE_V1.owner]: { ownerReads: false } },
      },
    },
    "owner-reads-unanswered": {
      breaks: ["4.7-30h"],
      profile: { ...evidenceProfile(), types: { [EVIDENCE_PROFILE_V1.client]: {} as { ownerReads: boolean } } },
    },
  };
}

// ---------------------------------------------------------------- processing profile

function decodedClaims(credential: string): ProcessingClaims | undefined {
  try {
    return JSON.parse(Buffer.from(credential.split(".")[0] ?? "", "base64url").toString()) as ProcessingClaims;
  } catch {
    return undefined;
  }
}

/** A verifier that honours its registration: it refuses a credential this long after issuance, whatever the credential says. */
function honouring(verifier: ProcessingVerifier, boundMs: number): ProcessingVerifier["verify"] {
  return async (credential, key, binding, at) => {
    const issuedAt = decodedClaims(credential)?.issuedAt;
    return issuedAt !== undefined && at >= issuedAt + boundMs ? null : verifier.verify(credential, key, binding, at);
  };
}

function processingProfile(change: {
  readonly cessationMs?: number;
  /** A verifier that enforces this bound instead of the registered one (looser than the registration says). */
  readonly enforcesMs?: number;
  /** A verifier that ignores the registered bound and lets only the credential's own deadline decide. */
  readonly ignoresRegisteredBound?: true;
  readonly verify?: (inner: ProcessingVerifier["verify"]) => ProcessingVerifier["verify"];
}): ExecutableProcessingProfile {
  const { registration, verifier } = standInProcessing(() => 0, undefined);
  const cessationMs = change.cessationMs ?? registration.cessationMs;
  const base = change.ignoresRegisteredBound ? verifier.verify : honouring(verifier, change.enforcesMs ?? cessationMs);
  return {
    registration: { ...registration, cessationMs },
    verifier: { ...verifier, verify: change.verify ? change.verify(base) : base },
  };
}

export function processingProfileReferences(): Readonly<
  Record<string, ReferenceProcedure<ExecutableProcessingProfile>>
> {
  return {
    conforming: { breaks: [], profile: processingProfile({}) },
    "cessation-over-one-hour": { breaks: ["6.8-9"], profile: processingProfile({ cessationMs: 7_200_000 }) },
    // The registration says one hour. Nothing the verifier does enforces it: only the credential's own deadline decides.
    "verifier-ignores-the-registered-bound": {
      breaks: ["6.8-9"],
      profile: processingProfile({ ignoresRegisteredBound: true }),
    },
    // The registration pins 60 seconds; the verifier enforces only the one-hour cap (the old check asked at the cap and passed it).
    "verifier-enforces-only-the-cap-not-the-registered-bound": {
      breaks: ["6.8-9"],
      profile: processingProfile({ cessationMs: 60_000, enforcesMs: 3_600_000 }),
    },
    "deadline-checked-once": {
      // Authority never ends, so cessation is unbounded as well as the deadline unchecked.
      breaks: ["6.8-9", "6.8-10"],
      // The processor checks the credential when work starts and never again.
      profile: processingProfile({
        verify: (inner) => (credential, key, binding, at) =>
          inner(credential, key, binding, Math.min(at, decodedClaims(credential)?.issuedAt ?? at)),
      }),
    },
    "acquisition-grant-not-checked": {
      breaks: ["6.8-12a"],
      profile: processingProfile({
        verify: (inner) => (credential, key, binding: ProcessingBinding, at) => {
          const named = decodedClaims(credential)?.acquisitionGrantId ?? binding.acquisitionGrantId;
          return inner(credential, key, { ...binding, acquisitionGrantId: named }, at);
        },
      }),
    },
  };
}
