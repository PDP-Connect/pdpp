// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

// Machine checks that a signed statement must pass before it can close a slot.
// A signature identifies the author of an assertion. It does not adjudicate it, so a
// statement never changes an observed outcome, a role score or the exit code, and it
// never covers a required executable observation. Design: docs/design/
// conformance-report-model.md, section 5.
//
// Policy stays out of this file. The trust root (which signers and reviewers are
// trusted, and which key each uses) is an input through `SignatureVerifier`.

import { createHash, createPublicKey, verify } from "node:crypto";
import type { AssessedAssertion, AssessmentReport, SignedStatement } from "./result.ts";
import { isHeldDataStorageStatementOnly } from "./held-data-storage-statement.ts";
import { readingsCovered } from "./readings.ts";
import type { SubjectPins } from "./subject.ts";
import { byCode, readSubjectPins } from "./subject.ts";
import { INPUT, isUndecidedOutcome, isUndecidedVerdict } from "./verdict.ts";

export type AttestationLabel = "Attested, not reviewed" | "Attested — reviewed";

/** Why a statement, a slot or a review was refused. */
export type RefusalReason =
  | "malformed"
  | "unsigned"
  | "bad-signature"
  | "unknown-signer"
  | "revoked"
  | "wrong-scope"
  | "wrong-subject"
  | "stale"
  | "reviewer-not-independent"
  | "executable-observation-required"
  | "slot-not-open"
  /** The statement was signed for text this run did not read: the product served other words, or the statement names none. */
  | "text-changed"
  /** The statement is sound, but another text this run read for the same record has no accepted statement. */
  | "reading-incomplete";

export interface Refusal {
  readonly detail: string;
  readonly reason: RefusalReason;
  /** Set when the refusal concerns one named slot and not the whole statement. */
  readonly requirementId?: string;
}

/** The signed fields. `statement` is the warranty text a reader sees. */
export interface StatementFields {
  /** ISO date-time after which the warranty no longer holds. */
  readonly expiresAt: string;
  /** ISO date-time the signer issued the warranty. */
  readonly issuedAt: string;
  readonly kind: "self-signed" | "reviewed";
  readonly requirementIds: readonly string[];
  /**
   * Digests (`readingSha256`) of the exact product text this statement was made after reading. Present only on a statement
   * about a reading; the record it closes is bound to these words, so different text closes nothing.
   */
  readonly readings?: readonly string[];
  readonly reviewer?: string;
  readonly signer: string;
  readonly statement: string;
  /** `subjectSha256(pins)` of the exact subject the statement warrants. */
  readonly subjectSha256: string;
}

/** A `SignedStatement` carrying what the checks need. The review signature is the committee's. */
export type AttestedStatement = SignedStatement & {
  readonly expiresAt: string;
  readonly issuedAt: string;
  readonly readings?: readonly string[];
  readonly reviewSignature?: string;
  readonly subjectSha256: string;
};

/** Verifies one signature against the trust root. The caller supplies the trust root and its policy. */
export interface SignatureVerifier {
  /**
   * Who stands behind a trust-root entry: a stable principal and the fingerprint of its key.
   * Two entries with the same principal or the same key are one party, whatever their names.
   */
  readonly identify: (input: {
    readonly party: string;
    readonly role: "signer" | "reviewer";
  }) => { readonly keyFingerprint: string; readonly principal: string } | undefined;
  readonly verify: (input: {
    readonly party: string;
    readonly payload: string;
    readonly role: "signer" | "reviewer";
    readonly signature: string;
  }) => "valid" | "invalid-signature" | "unknown-signer";
}

export interface AttestationContext {
  /** Reject a statement issued longer ago than this, whatever its own expiry says. */
  readonly maxAgeDays?: number;
  readonly now: Date;
  /** Statement digests (`statementSha256`) the signer's authoritative status location marks revoked. */
  readonly revokedStatementSha256: ReadonlySet<string>;
  readonly subject: SubjectPins;
  readonly verifier: SignatureVerifier;
}

export interface AcceptedStatement {
  readonly closes: readonly string[];
  /** Derived from the checked review. The signed `kind` on the statement is never rewritten. */
  readonly label: AttestationLabel;
  /** Named slots this statement could not close, with the reason for each. */
  readonly refusedSlots: readonly Refusal[];
  readonly statement: AttestedStatement;
}

export interface RefusedStatement {
  readonly refusals: readonly Refusal[];
  readonly statement: AttestedStatement;
}

export interface SlotAttestation {
  readonly caseId: string;
  readonly label: AttestationLabel;
  readonly requirementId: string;
}

export interface AttestationScreening {
  readonly accepted: readonly AcceptedStatement[];
  readonly refused: readonly RefusedStatement[];
  /**
   * The report with only accepted statements attached, exactly as signed. A statement
   * whose review fails is refused and attached nowhere. Outcomes and the exit code are
   * untouched.
   */
  readonly report: AssessmentReport;
  readonly slots: readonly SlotAttestation[];
}

const KINDS: readonly string[] = ["self-signed", "reviewed"];

export function attestationLabel(kind: StatementFields["kind"]): AttestationLabel {
  return kind === "reviewed" ? "Attested — reviewed" : "Attested, not reviewed";
}

function canonical(value: unknown): string {
  return JSON.stringify(value, (_key, v: unknown) =>
    v && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => byCode(a, b)))
      : v
  );
}

const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");

/** Digest of the exact subject: party, artifacts (order-free) and configuration. */
export function subjectSha256({ party, artifactSha256, configSha256 }: SubjectPins): string {
  return sha256(canonical({ party, artifactSha256: [...artifactSha256].sort(byCode), configSha256 }));
}

/** The exact bytes the signer signs. Signing and checking both derive them from the fields. */
export function statementPayload(fields: StatementFields): string {
  return canonical({
    expiresAt: fields.expiresAt,
    issuedAt: fields.issuedAt,
    kind: fields.kind,
    requirementIds: [...fields.requirementIds].sort(byCode),
    ...(fields.readings && fields.readings.length > 0 ? { readings: [...fields.readings].sort(byCode) } : {}),
    ...(fields.reviewer === undefined ? {} : { reviewer: fields.reviewer }),
    signer: fields.signer,
    statement: fields.statement,
    subjectSha256: fields.subjectSha256,
  });
}

/** The identity of a statement, used by status lists to revoke it. */
export function statementSha256(fields: StatementFields): string {
  return sha256(statementPayload(fields));
}

/** The exact bytes the reviewer signs: the statement digest and the reviewer's name. */
export function reviewPayload(fields: StatementFields): string {
  return canonical({ reviewer: fields.reviewer ?? "", statementSha256: statementSha256(fields) });
}

/** SHA-256 of the key's SPKI bytes, or undefined when the PEM is not a public key. */
function fingerprint(pem: string): string | undefined {
  try {
    return createHash("sha256")
      .update(createPublicKey(pem).export({ type: "spki", format: "der" }))
      .digest("hex");
  } catch {
    return undefined;
  }
}

/**
 * A verifier over Ed25519 public keys the caller trusts, keyed by party name.
 * Signatures are base64. The same table serves signers and reviewers unless the caller
 * passes a separate table for each.
 */
export function ed25519Verifier(
  signers: Readonly<Record<string, string>>,
  reviewers: Readonly<Record<string, string>> = signers,
  /** Optional party name -> stable principal. A party with no entry is its own principal. */
  principals: Readonly<Record<string, string>> = {}
): SignatureVerifier {
  return {
    identify({ party, role }) {
      const table = role === "signer" ? signers : reviewers;
      const pem = Object.hasOwn(table, party) ? table[party] : undefined;
      const keyFingerprint = pem === undefined ? undefined : fingerprint(pem);
      return keyFingerprint === undefined
        ? undefined
        : { keyFingerprint, principal: Object.hasOwn(principals, party) ? (principals[party] as string) : party };
    },
    verify({ party, payload, role, signature }) {
      const table = role === "signer" ? signers : reviewers;
      const pem = Object.hasOwn(table, party) ? table[party] : undefined;
      if (pem === undefined) {
        return "unknown-signer";
      }
      try {
        const ok = verify(null, Buffer.from(payload), createPublicKey(pem), Buffer.from(signature, "base64"));
        return ok ? "valid" : "invalid-signature";
      } catch {
        return "invalid-signature";
      }
    },
  };
}

/** Canonical UTC at millisecond precision at most: `YYYY-MM-DDTHH:MM:SS[.s[s[s]]]Z`. */
const ISO_TIME = /^(?<whole>\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(?<fraction>\d{1,3}))?Z$/u;
const MAX_AGE_DAYS_LIMIT = 3650;
const SHA256 = /^[a-f0-9]{64}$/u;
const DAY_MS = 86_400_000;

/** Milliseconds since the epoch, or NaN unless the text is a real calendar instant in canonical UTC. */
export function instant(value: unknown): number {
  const match = typeof value === "string" ? ISO_TIME.exec(value) : null;
  if (!match) {
    return Number.NaN;
  }
  const canonicalText = `${match.groups?.whole}.${(match.groups?.fraction ?? "").padEnd(3, "0")}Z`;
  const ms = Date.parse(canonicalText);
  // A rolled-over date (02-30, hour 24) parses but does not print back as itself.
  return Number.isNaN(ms) || new Date(ms).toISOString() !== canonicalText ? Number.NaN : ms;
}

/** Refuse a configuration that would silently skip a freshness check. */
const DEFAULT_FRESHNESS_DAYS = 365;

function assertContext({ now, maxAgeDays, subject, revokedStatementSha256 }: AttestationContext): void {
  readSubjectPins(subject);
  if (!(revokedStatementSha256 instanceof Set)) {
    throw new TypeError("An explicit authoritative statement-revocation set is required.");
  }
  if (!(now instanceof Date && Number.isFinite(now.getTime()))) {
    throw new RangeError("The evaluator clock (now) must be a valid date.");
  }
  if (
    maxAgeDays !== undefined &&
    !(Number.isFinite(maxAgeDays) && maxAgeDays > 0 && maxAgeDays <= MAX_AGE_DAYS_LIMIT)
  ) {
    throw new RangeError(`maxAgeDays must be a finite number from above 0 to ${MAX_AGE_DAYS_LIMIT}.`);
  }
}

function malformed(s: AttestedStatement): Refusal | null {
  const fields = [s.signer, s.statement];
  if (fields.some((v) => typeof v !== "string" || v.trim() === "")) {
    return { reason: "malformed", detail: "The statement needs a signer and a statement text." };
  }
  if (!KINDS.includes(s.kind)) {
    return { reason: "malformed", detail: "The statement kind must be self-signed or reviewed." };
  }
  if (!(Array.isArray(s.requirementIds) && s.requirementIds.length > 0)) {
    return { reason: "malformed", detail: "The statement names no requirement." };
  }
  if (s.requirementIds.some((id) => typeof id !== "string" || id.trim() === "")) {
    return { reason: "malformed", detail: "Every requirement ID must be a non-empty string." };
  }
  if (typeof s.subjectSha256 !== "string" || !SHA256.test(s.subjectSha256)) {
    return { reason: "malformed", detail: "The subject digest must be a lowercase SHA-256." };
  }
  if (s.readings !== undefined && !(Array.isArray(s.readings) && s.readings.every((digest) => typeof digest === "string" && SHA256.test(digest)))) {
    return { reason: "malformed", detail: "The readings a statement names must be lowercase SHA-256 digests." };
  }
  if (Number.isNaN(instant(s.issuedAt)) || Number.isNaN(instant(s.expiresAt))) {
    return { reason: "malformed", detail: "Issue and expiry need real UTC date-times (YYYY-MM-DDTHH:MM:SSZ)." };
  }
  if (instant(s.expiresAt) <= instant(s.issuedAt)) {
    return { reason: "malformed", detail: "The statement must expire after it was issued." };
  }
  return null;
}

function freshness(s: AttestedStatement, { now, maxAgeDays }: AttestationContext): Refusal | null {
  const at = now.getTime();
  const issued = instant(s.issuedAt);
  const expires = instant(s.expiresAt);
  if (issued > at) {
    return { reason: "stale", detail: "The statement is dated in the future." };
  }
  if (expires <= at) {
    return { reason: "stale", detail: "The statement expired." };
  }
  const windowDays = maxAgeDays ?? DEFAULT_FRESHNESS_DAYS;
  if (at - issued > windowDays * DAY_MS || expires - issued > windowDays * DAY_MS) {
    return { reason: "stale", detail: `The statement age or validity exceeds the ${windowDays}-day freshness window.` };
  }
  return null;
}

function signatureRefusal(s: AttestedStatement, context: AttestationContext): Refusal | null {
  if (typeof s.signature !== "string" || s.signature.trim() === "") {
    return { reason: "unsigned", detail: "The statement carries no signature." };
  }
  const verdict = context.verifier.verify({
    party: s.signer,
    payload: statementPayload(s),
    role: "signer",
    signature: s.signature,
  });
  if (verdict === "unknown-signer") {
    return { reason: "unknown-signer", detail: "The signer is not in the trust root." };
  }
  if (verdict === "invalid-signature") {
    return { reason: "bad-signature", detail: "The signature does not verify over the statement's exact bytes." };
  }
  return null;
}

/** Machine checks on the statement itself, before any slot is considered. */
function statementRefusals(s: AttestedStatement, context: AttestationContext): readonly Refusal[] {
  const problem = malformed(s) ?? signatureRefusal(s, context);
  if (problem) {
    return [problem];
  }
  const found: Refusal[] = [];
  const author = context.verifier.identify({ party: s.signer, role: "signer" });
  if (!author || author.principal !== context.subject.party.id) {
    found.push({ reason: "wrong-subject", detail: "The trusted signing key does not belong to the assessed party." });
  }
  if (context.revokedStatementSha256.has(statementSha256(s))) {
    found.push({ reason: "revoked", detail: "The signer withdrew this statement." });
  }
  if (s.subjectSha256 !== subjectSha256(context.subject)) {
    found.push({ reason: "wrong-subject", detail: "The statement warrants a different subject than this report." });
  }
  const stale = freshness(s, context);
  if (stale) {
    found.push(stale);
  }
  return found;
}

function reviewRefusal(s: AttestedStatement, context: AttestationContext): Refusal | null {
  if (s.kind !== "reviewed") {
    return null;
  }
  if (typeof s.reviewer !== "string" || s.reviewer.trim() === "" || !s.reviewSignature) {
    return { reason: "unsigned", detail: "The statement claims a review but carries no signed review." };
  }
  const author = context.verifier.identify({ party: s.signer, role: "signer" });
  const authorAsReviewer = context.verifier.identify({ party: s.signer, role: "reviewer" });
  const examiner = context.verifier.identify({ party: s.reviewer, role: "reviewer" });
  const examinerAsSigner = context.verifier.identify({ party: s.reviewer, role: "signer" });
  const authors = [author, authorAsReviewer].filter((id) => id !== undefined);
  const examiners = [examiner, examinerAsSigner].filter((id) => id !== undefined);
  const sameParty =
    s.reviewer === s.signer ||
    authors.some((a) => examiners.some((e) => a.principal === e.principal || a.keyFingerprint === e.keyFingerprint));
  if (sameParty) {
    return {
      reason: "reviewer-not-independent",
      detail: "The signer cannot review their own statement: the reviewer shares the signer's name, principal or key.",
    };
  }
  const verdict = context.verifier.verify({
    party: s.reviewer,
    payload: reviewPayload(s),
    role: "reviewer",
    signature: s.reviewSignature,
  });
  if (verdict === "unknown-signer") {
    return { reason: "unknown-signer", detail: "The reviewer is not in the trust root." };
  }
  if (verdict === "invalid-signature") {
    return { reason: "bad-signature", detail: "The review signature does not verify." };
  }
  return null;
}

/** The case ID prefix of a slot that waits for a statement and has no executable case. */
const STATEMENT_SLOT_CASE = "statement-slot";

export type StatementScope = Pick<AssessmentReport, "required" | "should" | "may" | "records">;

const ALL = (report: StatementScope): readonly AssessedAssertion[] => [
  ...report.required,
  ...report.should,
  ...report.may,
];

/**
 * An executable record whose cases observed and passed the part they can see, and are undecided only for the
 * statement-scoped part (`observedPass`), may be closed for that part. The observed outcomes stay as measured:
 * nothing here edits them. One undecided case with any other reason keeps the whole record out of reach.
 */
export function isStatementResidueOnly(items: readonly AssessedAssertion[]): boolean {
  const undecided = items.filter(isUndecidedOutcome);
  return (
    undecided.length > 0 &&
    undecided.every(
      (item) =>
        item.outcome === "not-run" &&
        "observedPass" in item &&
        item.observedPass === true &&
        item.reason.code === `input:${INPUT.statementList}`
    )
  );
}

/**
 * The digests of the product text the run captured for a record's open slot and could not judge (`readings` on a Not run
 * case). Empty when the slot waits for no reading.
 */
export function neededReadings(report: StatementScope, requirementId: string): ReadonlySet<string> {
  return new Set(
    ALL(report)
      .filter((item) => item.requirement.id === requirementId && isUndecidedOutcome(item))
      .flatMap((item) => ("readings" in item && item.readings ? item.readings.map(({ sha256: digest }) => digest) : []))
  );
}

/** Per-slot rule: an open slot closes for a signed statement, or for the statement-scoped residue of an observed pass. */
function slotRefusal(report: StatementScope, requirementId: string, statement: AttestedStatement): Refusal | null {
  const items = ALL(report).filter(({ requirement }) => requirement.id === requirementId);
  const record = report.records.find(({ record: planned }) => planned.id === requirementId);
  if (items.length === 0 && !record) {
    return { reason: "wrong-scope", requirementId, detail: `${requirementId} is not in this report's plan.` };
  }
  const methods =
    items.length > 0 ? items.map(({ requirement }) => requirement.evidenceMethod) : [record?.record.evidenceMethod];
  if (methods.some((method) => method !== "signed-statement") && !isStatementResidueOnly(items) &&
      !isHeldDataStorageStatementOnly(items, statement.statement)) {
    return {
      reason: "executable-observation-required",
      requirementId,
      detail: `${requirementId} requires an executable observation. A statement cannot cover it, so it stays undecided.`,
    };
  }
  const open =
    items.length > 0
      ? items.some(isUndecidedOutcome)
      : record?.state === "selected" && isUndecidedVerdict(record.verdict);
  if (!open) {
    return { reason: "slot-not-open", requirementId, detail: `${requirementId} already has an outcome.` };
  }
  // A slot that waits for a reading closes only for a statement that names the exact words the run captured.
  const needed = neededReadings(report, requirementId);
  if (needed.size > 0) {
    const named = new Set(statement.readings ?? []);
    if (named.size === 0) {
      return {
        reason: "text-changed",
        requirementId,
        detail: `${requirementId} waits for a reading of captured text; this statement names no text digest.`,
      };
    }
    const unread = [...named].filter((digest) => !needed.has(digest));
    if (unread.length > 0) {
      return {
        reason: "text-changed",
        requirementId,
        detail: `The statement was made after reading text (${unread.map((digest) => digest.slice(0, 12)).join(", ")}) that this run did not capture for ${requirementId}; the product served other words.`,
      };
    }
  }
  return null;
}

function screenOne(
  report: StatementScope,
  statement: AttestedStatement,
  context: AttestationContext
): AcceptedStatement | RefusedStatement {
  const failed = statementRefusals(statement, context);
  if (failed.length > 0) {
    return { statement, refusals: failed };
  }
  const closes: string[] = [];
  const refusedSlots: Refusal[] = [];
  for (const id of new Set(statement.requirementIds)) {
    const refusal = slotRefusal(report, id, statement);
    if (refusal) {
      refusedSlots.push(refusal);
    } else {
      closes.push(id);
    }
  }
  if (closes.length === 0) {
    return { statement, refusals: refusedSlots };
  }
  // A reviewed statement claims a review. If that review fails, the claim is false and
  // the whole statement is refused: it closes no slot under any label.
  const review = reviewRefusal(statement, context);
  if (review) {
    return { statement, refusals: [review] };
  }
  return { statement, closes, label: attestationLabel(statement.kind), refusedSlots };
}

/**
 * A record that waits for several readings closes only when accepted statements together name every text the run
 * captured for it. A statement that names some of them stays accepted for what it read, and closes nothing alone.
 */
function withCompleteReadings(
  report: StatementScope,
  screened: readonly (AcceptedStatement | RefusedStatement)[]
): readonly (AcceptedStatement | RefusedStatement)[] {
  const accepted = screened.filter((entry): entry is AcceptedStatement => "closes" in entry);
  const incomplete = new Set<string>();
  for (const id of new Set(accepted.flatMap(({ closes }) => closes))) {
    const needed = neededReadings(report, id);
    const named = new Set(
      accepted.filter(({ closes }) => closes.includes(id)).flatMap(({ statement }) => statement.readings ?? [])
    );
    if (needed.size > 0 && !readingsCovered(needed, named)) {
      incomplete.add(id);
    }
  }
  if (incomplete.size === 0) {
    return screened;
  }
  return screened.map((entry) => {
    if (!("closes" in entry)) {
      return entry;
    }
    const held = entry.closes.filter((id) => incomplete.has(id));
    if (held.length === 0) {
      return entry;
    }
    const refusals: Refusal[] = held.map((requirementId) => ({
      reason: "reading-incomplete",
      requirementId,
      detail: `${requirementId} read more than one text this run, and not every one has an accepted statement.`,
    }));
    const closes = entry.closes.filter((id) => !incomplete.has(id));
    return closes.length === 0
      ? { statement: entry.statement, refusals: [...entry.refusedSlots, ...refusals] }
      : { ...entry, closes, refusedSlots: [...entry.refusedSlots, ...refusals] };
  });
}

/** Each open slot a statement closes, with the best label any accepted statement gives it. */
function closedSlots(report: StatementScope, accepted: readonly AcceptedStatement[]): readonly SlotAttestation[] {
  const best = new Map<string, SlotAttestation>();
  for (const { closes, label } of accepted) {
    for (const assertion of ALL(report)) {
      const { caseId, requirement } = assertion;
      const key = `${requirement.id}/${caseId}`;
      const held = best.get(key);
      const closed = closes.includes(requirement.id) && isUndecidedOutcome(assertion);
      if (closed && (!held || label === "Attested — reviewed")) {
        best.set(key, { requirementId: requirement.id, caseId, label });
      }
    }
    // A planned statement slot has no case: the slot is the record itself.
    const cased = new Set(ALL(report).map(({ requirement }) => requirement.id));
    for (const row of report.records) {
      const { record } = row;
      const key = `${record.id}/${STATEMENT_SLOT_CASE}`;
      const held = best.get(key);
      if (
        !cased.has(record.id) &&
        closes.includes(record.id) &&
        row.state === "selected" &&
        isUndecidedVerdict(row.verdict) &&
        (!held || label === "Attested — reviewed")
      ) {
        best.set(key, { requirementId: record.id, caseId: `${STATEMENT_SLOT_CASE}:${record.id}`, label });
      }
    }
  }
  return [...best.values()];
}

/**
 * Check every statement against the report. A statement closes only the slots it
 * names, and only after all machine checks pass. Nothing here edits an outcome.
 */
export function screenStatementSlots(
  report: StatementScope,
  statements: readonly AttestedStatement[],
  context: AttestationContext
): Pick<AttestationScreening, "accepted" | "refused" | "slots"> {
  assertContext(context);
  const accepted: AcceptedStatement[] = [];
  const refused: RefusedStatement[] = [];
  for (const screened of withCompleteReadings(
    report,
    statements.map((statement) => screenOne(report, statement, context))
  )) {
    if ("closes" in screened) {
      accepted.push(screened);
    } else {
      refused.push(screened);
    }
  }
  return { accepted, refused, slots: closedSlots(report, accepted) };
}

export function screenAttestations(
  report: AssessmentReport,
  statements: readonly AttestedStatement[],
  context: AttestationContext
): AttestationScreening {
  const screened = screenStatementSlots(report, statements, context);
  const attached: SignedStatement[] = screened.accepted.map(({ statement }) => statement);
  return { ...screened, report: { ...report, signedStatements: attached, attestationScreenedAt: context.now.toISOString() } };
}
