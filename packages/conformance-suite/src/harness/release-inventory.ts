// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The release contract inventory is approved by a signed document, not by a path the kit reads out of the product.
// A `release-inventory` subject is signed by a key the product team registered in the suite's trust root (the same
// signature check statements use: `SignatureVerifier`, `subjectSha256`, `instant`). The suite compares the approved
// inventory with the one it observed itself (`judgeReleaseInventory`); the kit can edit neither after signing.
//
// No inventory, or one the checks refuse, leaves the records not run, with the reason code they had before.

import type { AssertionOutcome } from "../report/result.ts";
import { type RefusalReason, type SignatureVerifier, instant, subjectSha256 } from "../report/attestation.ts";
import type { SubjectPins } from "../report/subject.ts";
import { reason } from "../report/verdict.ts";
import { canonicalJson } from "./lifecycle-wire-trace.ts";
import { judgeReleaseInventory, type ReleaseContractReceipt } from "./release-contract-receipt.ts";

type Approved = ReleaseContractReceipt["approved"];

/** The signed fields of a `release-inventory` document. */
export interface ReleaseInventoryFields {
  readonly approvalId: string;
  readonly contracts: Approved["contracts"];
  readonly expiresAt: string;
  readonly inventoryComplete: boolean;
  readonly issuedAt: string;
  readonly kind: "release-inventory";
  readonly releaseDigest: string;
  readonly routes: Approved["routes"];
  readonly signer: string;
  /** `subjectSha256(pins)` of the exact build the inventory approves. */
  readonly subjectSha256: string;
}

/** The exact bytes the signer signs; signing and checking both derive them from the fields. */
export const releaseInventoryPayload = (fields: ReleaseInventoryFields): string => canonicalJson(fields);

const MAX_AGE_DAYS = 365;
const DAY_MS = 86_400_000;
const SHA256 = /^[a-f0-9]{64}$/u;

interface Checked {
  readonly approved?: Approved;
  readonly detail?: string;
  readonly refusal?: RefusalReason;
}

const refuse = (refusal: RefusalReason, detail: string): Checked => ({ refusal, detail });

/** Check one document against the trust root, the pinned build and the clock. Nothing here reads the product. */
function check(document: unknown, context: { now: Date; releaseDigest: string; subject: SubjectPins; verifier: SignatureVerifier }): Checked {
  const raw = typeof document === "object" && document !== null && !Array.isArray(document) ? (document as Record<string, unknown>) : undefined;
  if (!raw || raw.kind !== "release-inventory") return refuse("malformed", "not a release-inventory document");
  const { signature, ...fields } = raw;
  if (typeof signature !== "string" || signature === "") return refuse("unsigned", "the document carries no signature");
  const f = fields as unknown as ReleaseInventoryFields;
  if (typeof f.signer !== "string" || !SHA256.test(String(f.releaseDigest)) || typeof f.approvalId !== "string" || f.approvalId === "") {
    return refuse("malformed", "the document lacks a signer, a release digest or an approval id");
  }
  const verdict = context.verifier.verify({ party: f.signer, payload: releaseInventoryPayload(f), role: "signer", signature });
  if (verdict === "unknown-signer") return refuse("unknown-signer", "the signer is not a key the product team registered");
  if (verdict !== "valid") return refuse("bad-signature", "the signature does not verify for these exact fields");
  if (f.subjectSha256 !== subjectSha256(context.subject)) return refuse("wrong-subject", "the inventory is signed for another build than the pinned one");
  if (f.releaseDigest !== context.releaseDigest) return refuse("wrong-subject", "the inventory is signed for another release than the one observed");
  const issued = instant(f.issuedAt);
  const expires = instant(f.expiresAt);
  if (Number.isNaN(issued) || Number.isNaN(expires)) return refuse("malformed", "issuedAt or expiresAt is not a canonical UTC time");
  const now = context.now.getTime();
  if (expires <= now || issued > now || now - issued > MAX_AGE_DAYS * DAY_MS) return refuse("stale", "the inventory is expired, not yet issued, or older than a year");
  if (f.inventoryComplete !== true) return refuse("malformed", "the signer did not mark the inventory complete");
  return { approved: { provenance: "release-owner-approved-inventory", releaseDigest: f.releaseDigest, approvalId: f.approvalId, inventoryComplete: true, contracts: f.contracts, routes: f.routes } };
}

/**
 * Judge the release contract records from a signed inventory and the inventory the suite observed. `document` is the
 * subject's content, fetched and digest-checked by intake; absent means none was declared.
 */
export function judgeSignedReleaseInventory(input: {
  readonly document: unknown;
  readonly now: Date;
  readonly observed: Omit<ReleaseContractReceipt, "approved" | "provenance">;
  readonly subject: SubjectPins;
  readonly verifier: SignatureVerifier;
}): AssertionOutcome {
  if (input.document === undefined || input.document === null) return judgeReleaseInventory(undefined);
  const checked = check(input.document, { now: input.now, releaseDigest: input.observed.releaseDigest, subject: input.subject, verifier: input.verifier });
  if (!checked.approved) {
    return {
      outcome: "not-run",
      reason: reason.control("reviewReceipts.contractInventory.approved", `No release-owner-approved inventory: the signed document was refused (${checked.refusal}: ${checked.detail}).`),
    };
  }
  return judgeReleaseInventory({ provenance: "independently-observed-release", ...input.observed, approved: checked.approved });
}
