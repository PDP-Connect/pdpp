// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Passive verification of lifecycle wire authentication, credential recovery
// and revocation-retry obligations (Core 7.21, 10.8).
//
// The suite sends nothing here. A deployment hands over sanitized records that
// its operator already holds: ordinary valid requests captured at the client,
// the AS's recorded decisions, credential configuration, revocation records and
// refusal audit entries written before the run. Records carry digests and
// non-secret claims only. The verifier recomputes every conformance fact from
// the claims and the independent credential control; a record's own label
// ("passed", an expected outcome, a stated reason) never counts.

import { createHash } from "node:crypto";
import Ajv from "ajv";

/** Epoch milliseconds. */
export type EpochMs = number;

export interface DpopClaims {
  readonly alg: string;
  /** Base64url SHA-256 of the access token, as the proof stated it. */
  readonly ath?: string;
  readonly htm: string;
  readonly htu: string;
  readonly iat: EpochMs;
  readonly jti: string;
  /** RFC 7638 thumbprint of the key that signed the proof. */
  readonly jwkThumbprint: string;
  readonly typ: string;
}

export interface AssertionClaims {
  readonly aud: string;
  readonly exp?: EpochMs;
  readonly jti?: string;
}

/** Presence and non-secret values of the form parameters. Parameter values that carry credentials are never recorded. */
export interface LifecycleForm {
  /** Name of the client authentication method the request used, never the secret itself. */
  readonly authMethod?: string;
  readonly contentType: string;
  readonly disposition?: string;
  readonly grantIdCount: number;
  /** The non-secret grant identifiers the request named. Recovery is judged only for a grant the request names. */
  readonly grantIds?: readonly string[];
  /** The non-secret identifier of the instruction a report names. */
  readonly instructionId?: string;
  readonly instructionIdPresent: boolean;
  readonly malformed?: boolean;
  readonly report?: string;
  readonly reportedAt?: string;
  readonly retainedUntil?: string;
  readonly tokenTypeHint?: string;
}

/** What one lifecycle request carried, with every credential reduced to a digest. */
export interface WireClaims {
  readonly assertion?: AssertionClaims;
  readonly dpop?: DpopClaims;
  readonly form?: LifecycleForm;
  readonly method: string;
  readonly operation: "query" | "write";
  readonly url: string;
}

export type CredentialKind = "access" | "refresh" | "recovery" | "client-assertion";

/** Independent configuration or issuance record. It never holds a credential. */
export interface CredentialControl {
  /** RFC 7638 thumbprint of the key an access, refresh or recovery token is bound to. */
  readonly boundKeyThumbprint?: string;
  readonly clientId: string;
  readonly clientType: "public" | "confidential";
  readonly disabledAt?: EpochMs;
  /** When the credential's own lifetime ran out, apart from any disabling. Absent when it has no end. */
  readonly expiredAt?: EpochMs;
  readonly grantIds: readonly string[];
  readonly id: string;
  readonly issuedAt: EpochMs;
  readonly kind: CredentialKind;
  /** The client's registered token endpoint authentication method. */
  readonly registeredAuthMethod?: string;
  /** Lowercase hex SHA-256 of the token. Absent for a client-assertion credential. */
  readonly tokenSha256?: string;
}

/** Captured at the client's egress for a request the operator's client really sent. */
export interface ClientEgress {
  readonly claims: WireClaims;
  readonly claimsSha256: string;
  readonly clientId: string;
  readonly credentialId: string;
  readonly sentAt: EpochMs;
  readonly transactionId: string;
}

/** Captured at the AS: the request as received and the decision it returned. */
export interface AsDecision {
  readonly claims: WireClaims;
  readonly claimsSha256: string;
  readonly clientId: string;
  readonly credentialId: string;
  /** The captured response body was decoded into a protocol decision. */
  readonly decoded?: boolean;
  readonly error?: string;
  readonly origin: "ordinary-request" | "refusal-audit";
  readonly receivedAt: EpochMs;
  readonly status: number;
  readonly transactionId: string;
}

export interface RecoveryApproval {
  readonly approvalId: string;
  readonly approvedGrantIds: readonly string[];
  readonly clientId: string;
  readonly dataGrantIdsCreated: readonly string[];
  readonly issuedAt: EpochMs;
  readonly readAuthority: boolean;
  readonly recoveryCredentialId: string;
  readonly refreshTokenIssued: boolean;
}

/** The durably retained revocation request, read from the AS's own store. */
export interface RetainedRevocation {
  readonly credentialId: string;
  readonly disposition: "keep" | "delete";
  /** When the revocation's own effects were applied, so the credential stopped authorizing. */
  readonly effectsAppliedAt: EpochMs;
  readonly reportedAt?: EpochMs;
  readonly requestId: string;
  /**
   * Each grant's instruction identifier and clock as the AS retained them when the effects were applied.
   * Core says retries preserve them; without this snapshot a retry cannot be judged against it.
   */
  readonly retainedInstructions?: readonly RetainedInstruction[];
  readonly scopeGrantIds: readonly string[];
}

export interface RetainedInstruction {
  readonly grantId: string;
  readonly instructionId: string;
  readonly recordedAt: EpochMs;
}

/** Captured at the client's egress: an authorization request the client sent to recover lifecycle access. */
export interface ClientRecoveryRequest {
  readonly clientId: string;
  /** The `type` of every authorization detail in the request, in order. */
  readonly detailTypes: readonly string[];
  readonly requestId: string;
  /** True when any detail asks for read or processing authority, whatever its type. */
  readonly requestsReadOrProcessing: boolean;
  readonly sentAt: EpochMs;
}

/** Captured at the client's egress: a revocation request the client sent, beside the owner's recorded choice. */
export interface ClientRevocationRequest {
  readonly clientId: string;
  /** The owner's choice about held data, as the operator recorded it when the owner made it. Absent when none was made. */
  readonly ownerChoice?: "keep" | "delete";
  /** When the owner made that choice. */
  readonly ownerChoiceAt?: EpochMs;
  /** The `pdpp_disposition` the request carried. Absent when it carried none. */
  readonly pdppDisposition?: string;
  /** The `reported_at` the request carried. Absent when it carried none. */
  readonly reportedAt?: EpochMs;
  readonly requestId: string;
  readonly sentAt: EpochMs;
}

/** A request made with a credential after its revocation took effect. */
export interface RevocationRetry {
  readonly credentialId: string;
  readonly disposition?: "keep" | "delete";
  readonly grantIds: readonly string[];
  readonly receivedAt: EpochMs;
  readonly report?: string;
  readonly reportedAt?: EpochMs;
  readonly status: number;
  readonly transactionId: string;
}

/** Durable instruction records, read independently of the request log. */
export interface InstructionRecord {
  readonly credentialId: string;
  readonly disposition: "keep" | "delete";
  readonly grantId: string;
  readonly instructionId: string;
  readonly recordedAt: EpochMs;
  readonly reportedAt?: EpochMs;
  readonly transactionId?: string;
}

export interface LifecycleWireTrace {
  readonly approvals: readonly RecoveryApproval[];
  /** Revocation requests as the client sent them. Absent when the client captured none. */
  readonly clientRevocations?: readonly ClientRevocationRequest[];
  /** The deployment's configured lifecycle endpoint and issuer, stated apart from the captured claims. */
  readonly configuration?: {
    readonly endpoint: string;
    readonly issuer: string;
    readonly assertionClockSkewMs?: number;
  };
  readonly controls: readonly CredentialControl[];
  readonly decisions: readonly AsDecision[];
  readonly egress: readonly ClientEgress[];
  /** Declared cross-clock allowance for client send versus AS receipt; zero when not measured. */
  readonly egressClockSkewMs?: number;
  readonly instructions: readonly InstructionRecord[];
  /** The deployment's configured proof acceptance window, from its configuration. */
  readonly proofWindowMs: number;
  /**
   * Only ordinary operator traffic can verify a deployment. `suite-peer-observed` is what the suite's own peer logged of a
   * client it drove through its ordinary routes: one capture standing for both sides, so it can judge only what the client
   * sent (a client group) and never what an authorization server decided.
   */
  readonly provenance: {
    readonly captureId: string;
    readonly configurationDigest?: string;
    readonly source?: "live" | "seeded";
    readonly origin: "operator-ordinary-traffic" | "suite-peer-observed" | "synthetic-fixture";
  };
  /** Recovery authorization requests as the client sent them. Absent when the client captured none. */
  readonly recoveryRequests?: readonly ClientRecoveryRequest[];
  readonly retries: readonly RevocationRetry[];
  readonly revocations: readonly RetainedRevocation[];
}

/** Values the verifier takes from live discovery and deployment configuration. */
export interface WireExpectations {
  /** The allowance configured at the AS. An elapsed expiry is inconclusive without it. */
  readonly assertionClockSkewMs?: number;
  readonly endpoint: string;
  readonly issuer: string;
  readonly proofWindowMs: number;
}

export type FacetState = "verified" | "violated" | "unobserved";
export interface WireFinding {
  readonly detail: string;
  readonly facet: string;
  readonly state: FacetState;
}
export interface WireEvaluation {
  readonly findings: readonly WireFinding[];
  /** Evidence that cannot be used at all. Any entry leaves every facet unverified. */
  readonly problems: readonly string[];
}

export type WireGroup =
  | "dpop-binding"
  | "dpop-checks"
  | "assertion"
  | "invalid-request"
  | "disabled-token"
  | "recovery"
  | "revocation-retry"
  | "client-request-shape"
  | "client-authentication"
  | "client-dpop-claims"
  | "client-recovery"
  | "client-recovery-request"
  | "client-assertion-audience"
  | "client-assertion-jti"
  | "client-revocation-disposition"
  | "client-revocation-time"
  | "client-report-resend"
  | "client-recovery-read";

type ProofDefect =
  | "dpop-missing"
  | "dpop-htm"
  | "dpop-htu"
  | "dpop-ath"
  | "dpop-key"
  | "dpop-jti"
  | "dpop-alg"
  | "dpop-stale"
  | "assertion-missing"
  | "assertion-aud"
  | "assertion-jti"
  | "assertion-exp"
  | "assertion-exp-unconfirmed"
  | FormDefect;

type FormDefect =
  | "form-both-report-and-disposition"
  | "form-malformed"
  | "form-missing-parameter"
  | "form-unknown-value";

const FORM_DEFECTS: readonly FormDefect[] = [
  "form-malformed",
  "form-missing-parameter",
  "form-unknown-value",
  "form-both-report-and-disposition",
];
const REPORT_VALUES = ["received", "completed", "retained"];
const HINT_VALUES = ["access_token", "refresh_token"];
const FORM_TYPE = "application/x-www-form-urlencoded";

const DPOP_BINDING: readonly ProofDefect[] = ["dpop-missing", "dpop-key", "dpop-htm", "dpop-htu", "dpop-ath"];
const DPOP_CHECKS: readonly ProofDefect[] = ["dpop-jti", "dpop-alg", "dpop-stale"];
const ASSERTION: readonly ProofDefect[] = ["assertion-aud", "assertion-jti"];

const JWT_SHAPE = /\beyJ[\w-]+\.[\w-]+\.[\w-]*/u;
// An opaque credential has no recognizable shape, so the scheme word and the
// parameter name carry the signal.
const BEARER_VALUE = /\bbearer\s+[\w.~+/=-]{8,}/iu;
// A `name=value` pair at the start of the text or after a separator: a bare form body, a query or a fragment.
const FORM_PAIR = /(?:^|[\s?#&;])(?<name>[^\s?#&;=]+)=(?=[^\s&;#])/gu;
const NAME_VALUE_CREDENTIAL =
  /\b(?:private[_ -]?key|session[_ -]?cookie|access[_ -]?token|refresh[_ -]?token|authorization|credentials?|client[_ -]?secret|client[_ -]?id|secret|password|passwd|api[_ -]?key|token)\s*:\s*["']?(?!(?:unavailable|absent|redacted|not\s+provided|none)\b)[^\s,"'}]+/iu;
const ASYMMETRIC_ALG = /^(?:RS|PS|ES)\d{3}$|^ES256K$|^EdDSA$/u;
const FORBIDDEN_KEYS = new Set([
  "accesstoken",
  "apikey",
  "bearer",
  "clientassertion",
  "clientsecret",
  "credential",
  "credentials",
  "refreshtoken",
  "secret",
  "token",
  "password",
  "passwd",
]);
const CREDENTIAL_PARAMETERS = new Set([
  ...FORBIDDEN_KEYS,
  "assertion",
  "authorization",
  "authorizationcode",
  "code",
  "codeverifier",
  "idtoken",
  "sessionid",
]);
const STRUCTURED_EVIDENCE_KEYS = new Set(["assertion", "authorization", "credential", "dpop"]);

const NON_ALPHANUMERIC = /[^a-z0-9]/gu;
const CREDENTIAL_CONTAINER_SUFFIX = /(?:^|[_-])(?:value|material)$/iu;
const TRAILING_PLURAL = /s$/u;

/** A name and its plural say the same thing: `tokens` and `credentials` hold credentials as `token` and `credential` do. */
const inSet = (names: ReadonlySet<string>, name: string) =>
  names.has(name) || names.has(name.replace(TRAILING_PLURAL, ""));

const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");

function compareKeys(a: string, b: string): number {
  if (a === b) {
    return 0;
  }
  return a < b ? -1 : 1;
}

const MAX_EVIDENCE_DEPTH = 64;
interface CredentialVisit {
  readonly depth: number;
  readonly found?: true;
  readonly path: string;
  readonly value: unknown;
}

function canonicalJsonAtDepth(value: unknown, depth: number): string {
  if (depth > MAX_EVIDENCE_DEPTH) {
    throw new RangeError("Lifecycle evidence exceeds the maximum nesting depth.");
  }
  if (Array.isArray(value)) {
    return `[${value.map((member) => canonicalJsonAtDepth(member, depth + 1)).join(",")}]`;
  }
  if (value !== null && typeof value === "object") {
    const members = Object.entries(value)
      .filter(([, member]) => member !== undefined)
      .toSorted(([a], [b]) => compareKeys(a, b))
      .map(([key, member]) => `${JSON.stringify(key)}:${canonicalJsonAtDepth(member, depth + 1)}`);
    return `{${members.join(",")}}`;
  }
  return JSON.stringify(value);
}

export const canonicalJson = (value: unknown): string => canonicalJsonAtDepth(value, 0);

function credentialChildren(value: unknown, path: string, depth: number): CredentialVisit[] {
  if (Array.isArray(value)) {
    return value.map((member, index) => ({ value: member, path: `${path}[${index}]`, depth: depth + 1 }));
  }
  if (value === null || typeof value !== "object") {
    return [];
  }
  return Object.entries(value).map(([key, member]) => {
    const memberPath = `${path}.${key}`;
    const found = credentialFieldPath(key, member, path, memberPath);
    return found
      ? { value: undefined, path: found, depth: 0, found: true }
      : { value: member, path: memberPath, depth: depth + 1 };
  });
}

export const claimsDigest = (claims: WireClaims): string => sha256(canonicalJson(claims));

/** The `code` member of a recorded error or response object is a protocol error code, not an authorization code. */
function isProtocolErrorCode(field: string, parentPath: string): boolean {
  const parent = parentPath.slice(parentPath.lastIndexOf(".") + 1).toLowerCase();
  return field === "code" && (parent === "error" || parent === "response");
}

function credentialFieldPath(key: string, value: unknown, parentPath: string, memberPath: string): string | null {
  if (JWT_SHAPE.test(key)) {
    return parentPath;
  }
  const field = key.toLowerCase().replaceAll(NON_ALPHANUMERIC, "");
  return inSet(FORBIDDEN_KEYS, field) ||
    (typeof value === "string" && isCredentialEvidenceName(key) && !isProtocolErrorCode(field, parentPath)) ||
    (value !== null &&
      typeof value === "object" &&
      CREDENTIAL_CONTAINER_SUFFIX.test(key) &&
      namesCredentialComponent(key))
    ? memberPath
    : null;
}

const CREDENTIAL_NAME_COMPONENTS = new Set([
  "assertion",
  "authorization",
  "bearer",
  "credential",
  "dpop",
  "cookie",
  "key",
  "private",
  "password",
  "secret",
  "token",
]);
/** A last component that says the member describes a credential rather than holding one. */
const DESCRIPTOR_COMPONENTS = new Set([
  "alg",
  "algorithm",
  "count",
  "digest",
  "endpoint",
  "hash",
  "hint",
  "id",
  "ids",
  "kind",
  "length",
  "present",
  "sha",
  "sha256",
  "status",
  "thumbprint",
  "type",
  "uri",
  "url",
]);
const DIGITS = /^\d+$/u;
const NAME_COMPONENT = /[A-Z]?[a-z]+|[A-Z]+(?![a-z])|\d+/gu;

/**
 * A string-valued field whose name has a credential word as one of its
 * components (`access_token_value`, `authorizationHeader`) carries a credential,
 * unless its last component marks it as a digest, identifier or other descriptor.
 */
function namesCredentialComponent(key: string): boolean {
  const components = (key.match(NAME_COMPONENT) ?? []).map((part) => part.toLowerCase());
  const last = components.findLast((part) => !DIGITS.test(part)) ?? "";
  const apiKey = components.some((part, index) => part === "api" && components[index + 1] === "key");
  return (
    (apiKey || components.some((part) => inSet(CREDENTIAL_NAME_COMPONENTS, part))) && !DESCRIPTOR_COMPONENTS.has(last)
  );
}

/** Shared credential-key rule for evidence capture that must redact values before serialization. */
export function isCredentialEvidenceName(key: string): boolean {
  const field = key.toLowerCase().replaceAll(NON_ALPHANUMERIC, "");
  return inSet(CREDENTIAL_PARAMETERS, field) || inSet(STRUCTURED_EVIDENCE_KEYS, field) || namesCredentialComponent(key);
}

function safeDecode(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

function carriesCredential(text: string): boolean {
  if (JWT_SHAPE.test(text) || BEARER_VALUE.test(text)) {
    return true;
  }
  for (const match of text.matchAll(FORM_PAIR)) {
    if (
      inSet(
        CREDENTIAL_PARAMETERS,
        safeDecode(match.groups?.name ?? "")
          .toLowerCase()
          .replaceAll(NON_ALPHANUMERIC, "")
      )
    ) {
      return true;
    }
  }
  const trimmed = text.trim();
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    try {
      if (findCredentialMaterial(JSON.parse(trimmed)) !== null) {
        return true;
      }
    } catch {
      // Continue with the name-value scan for partial serialized evidence.
    }
  }
  if (NAME_VALUE_CREDENTIAL.test(text)) {
    return true;
  }
  return false;
}

/** Name the first credential-shaped value, or return null. Traces carry digests only. */
export function findCredentialMaterial(value: unknown, path = "trace"): string | null {
  const pending: CredentialVisit[] = [{ value, path, depth: 0 }];
  while (pending.length) {
    const current = pending.pop();
    if (!current) {
      continue;
    }
    if (current.found) {
      return current.path;
    }
    if (current.depth > MAX_EVIDENCE_DEPTH) {
      return current.path;
    }
    if (typeof current.value === "string") {
      if (carriesCredential(current.value)) {
        return current.path;
      }
      continue;
    }
    const children = credentialChildren(current.value, current.path, current.depth);
    for (let index = children.length - 1; index >= 0; index -= 1) {
      const child = children[index];
      if (child) {
        pending.push(child);
      }
    }
  }
  return null;
}

function exceedsEvidenceDepth(value: unknown): boolean {
  const pending: Array<{ value: unknown; depth: number }> = [{ value, depth: 0 }];
  while (pending.length) {
    const current = pending.pop();
    if (!current) {
      continue;
    }
    if (current.depth > MAX_EVIDENCE_DEPTH) {
      return true;
    }
    if (Array.isArray(current.value)) {
      for (const member of current.value) {
        pending.push({ value: member, depth: current.depth + 1 });
      }
    } else if (current.value !== null && typeof current.value === "object") {
      for (const member of Object.values(current.value)) {
        pending.push({ value: member, depth: current.depth + 1 });
      }
    }
  }
  return false;
}
const base64urlOfHex = (hex: string) => Buffer.from(hex, "hex").toString("base64url");
const urlKey = (value: string): string | null => {
  try {
    return new URL(value).href;
  } catch {
    return null;
  }
};
const sameUrl = (a: string, b: string) => {
  const left = urlKey(a);
  return left !== null && left === urlKey(b);
};
const isAccessKind = (kind: CredentialKind) => kind === "access" || kind === "recovery";

function assertionDefects(claims: WireClaims, receivedAt: EpochMs, expected: WireExpectations): ProofDefect[] {
  const { assertion } = claims;
  if (!assertion) {
    return ["assertion-missing"];
  }
  const defects: ProofDefect[] = [];
  if (assertion.aud !== expected.issuer) {
    defects.push("assertion-aud");
  }
  if (typeof assertion.jti !== "string" || assertion.jti === "") {
    defects.push("assertion-jti");
  }
  if (assertion.exp === undefined || !Number.isFinite(assertion.exp)) {
    defects.push("assertion-exp");
  } else if (assertion.exp + (expected.assertionClockSkewMs ?? 0) <= receivedAt) {
    defects.push(expected.assertionClockSkewMs === undefined ? "assertion-exp-unconfirmed" : "assertion-exp");
  }
  return defects;
}

function dpopDefects(
  claims: WireClaims,
  control: CredentialControl,
  receivedAt: EpochMs,
  expected: WireExpectations
): ProofDefect[] {
  const proof = claims.dpop;
  if (!proof) {
    return ["dpop-missing"];
  }
  const defects: ProofDefect[] = [];
  if (proof.htm !== "POST") {
    defects.push("dpop-htm");
  }
  if (!sameUrl(proof.htu, expected.endpoint)) {
    defects.push("dpop-htu");
  }
  if (isAccessKind(control.kind) && (!control.tokenSha256 || proof.ath !== base64urlOfHex(control.tokenSha256))) {
    defects.push("dpop-ath");
  }
  if (proof.jwkThumbprint !== control.boundKeyThumbprint) {
    defects.push("dpop-key");
  }
  if (typeof proof.jti !== "string" || proof.jti === "") {
    defects.push("dpop-jti");
  }
  if (proof.typ !== "dpop+jwt" || !ASYMMETRIC_ALG.test(proof.alg)) {
    defects.push("dpop-alg");
  }
  if (!Number.isFinite(proof.iat) || Math.abs(receivedAt - proof.iat) > expected.proofWindowMs) {
    defects.push("dpop-stale");
  }
  return defects;
}

const isWriteForm = (form: LifecycleForm | undefined) => form?.report !== undefined || form?.disposition !== undefined;

function invalidGrantCount(form: LifecycleForm, clientType: CredentialControl["clientType"]): boolean {
  const count = form.grantIdCount;
  return !Number.isSafeInteger(count) || count < 0 || (count > 1 && (clientType === "public" || isWriteForm(form)));
}

function formDefects(form: LifecycleForm | undefined, control: CredentialControl): FormDefect[] {
  if (!form) {
    return [];
  }
  const defects: FormDefect[] = [];
  const { report, disposition } = form;
  const mediaType = form.contentType.split(";", 1)[0]?.trim().toLowerCase();
  const idsMalformed =
    form.grantIds !== undefined &&
    (form.grantIds.length !== form.grantIdCount ||
      new Set(form.grantIds).size !== form.grantIds.length ||
      form.grantIds.some((id) => !control.grantIds.includes(id)));
  if (mediaType !== FORM_TYPE || form.malformed || invalidGrantCount(form, control.clientType) || idsMalformed) {
    defects.push("form-malformed");
  }
  const missing =
    form.grantIdCount === 0 ||
    (report !== undefined && !(form.instructionIdPresent && form.reportedAt)) ||
    (report === "retained" && !form.retainedUntil);
  if (missing) {
    defects.push("form-missing-parameter");
  }
  const unknown =
    (report !== undefined && !REPORT_VALUES.includes(report)) ||
    (disposition !== undefined && disposition !== "delete") ||
    (form.tokenTypeHint !== undefined && !HINT_VALUES.includes(form.tokenTypeHint));
  if (unknown) {
    defects.push("form-unknown-value");
  }
  if (report !== undefined && disposition !== undefined) {
    defects.push("form-both-report-and-disposition");
  }
  return defects;
}

function proofDefects(
  claims: WireClaims,
  control: CredentialControl,
  receivedAt: EpochMs,
  expected: WireExpectations
): ProofDefect[] {
  const form = formDefects(claims.form, control);
  if (control.kind === "client-assertion") {
    return [...assertionDefects(claims, receivedAt, expected), ...form];
  }
  return control.boundKeyThumbprint ? [...dpopDefects(claims, control, receivedAt, expected), ...form] : form;
}

interface Transaction {
  /** The client's own capture of the same request exists. */
  readonly captured: boolean;
  readonly control: CredentialControl;
  readonly decision: AsDecision;
  readonly defects: readonly ProofDefect[];
}

const accepted = (status: number) => status >= 200 && status < 300;
/**
 * The one success answer Core 7.21 fixes is HTTP 200 with the lifecycle answers. The trace carries a status, not the
 * answer body, so any other 2xx (an empty 204, say) shows no assessment. It can still be an acceptance of a defect,
 * but it is no positive control.
 */
const answered = (status: number) => status === 200;
/** A decision on the credential. Rate limits and server faults decide nothing. */
const refused = (status: number) => status >= 400 && status < 500 && status !== 429;
/**
 * The refusals Core 7.21 fixes for a request the AS judged: 400 `invalid_request`, 401 `invalid_client` or
 * `invalid_token`. Another 4xx (a gateway's 403, a missing route's 404) is no AS decision on the defect.
 */
const judged = (status: number) => status === 400 || status === 401;
const noDecision = (status: number) => !(accepted(status) || refused(status));

function recordProblem(
  decision: AsDecision,
  control: CredentialControl | undefined,
  endpoint: string,
  issuanceClockSkewMs: number
): string | null {
  if (!Number.isFinite(decision.receivedAt)) {
    return `Transaction ${decision.transactionId} has no finite AS receipt timestamp.`;
  }
  if (!control || control.clientId !== decision.clientId) {
    return `Transaction ${decision.transactionId} has no independent credential control for its client.`;
  }
  if (!Number.isFinite(control.issuedAt)) {
    return `Transaction ${decision.transactionId} has no finite credential issuance timestamp.`;
  }
  if (decision.receivedAt < control.issuedAt - issuanceClockSkewMs) {
    return `Transaction ${decision.transactionId} was received before the credential was issued.`;
  }
  if (claimsDigest(decision.claims) !== decision.claimsSha256) {
    return `Transaction ${decision.transactionId} AS record does not match its own digest.`;
  }
  return decision.claims.method === "POST" && sameUrl(decision.claims.url, endpoint)
    ? null
    : `Transaction ${decision.transactionId} was not a POST to the configured lifecycle endpoint.`;
}

/** An ordinary request is evidence only with the client's own capture of the same bytes. */
function pairingProblem(decision: AsDecision, sent: ClientEgress | undefined): string | null {
  if (!sent) {
    return decision.origin === "ordinary-request"
      ? `Ordinary request ${decision.transactionId} has no capture from the client side to pair with.`
      : null;
  }
  return sent.clientId === decision.clientId &&
    sent.credentialId === decision.credentialId &&
    sent.claimsSha256 === decision.claimsSha256 &&
    claimsDigest(sent.claims) === sent.claimsSha256
    ? null
    : `Transaction ${decision.transactionId} client and AS records describe different requests.`;
}

/** A client record is a capture of the AS receipt only if it was sent no later than the receipt plus the allowance. */
function sentInTime(sent: ClientEgress | undefined, receivedAt: number, allowanceMs: number): boolean {
  return sent !== undefined && Number.isFinite(sent.sentAt) && sent.sentAt - receivedAt <= allowanceMs;
}

function buildTransactions(
  trace: LifecycleWireTrace,
  expected: WireExpectations,
  problems: string[]
): readonly Transaction[] {
  const controls = new Map<string, CredentialControl>();
  for (const control of trace.controls) {
    if (controls.has(control.id)) {
      problems.push(`Duplicate credential control ${control.id}.`);
    }
    controls.set(control.id, control);
  }
  const egress = new Map<string, ClientEgress>();
  for (const row of trace.egress) {
    if (egress.has(row.transactionId)) {
      problems.push(`Duplicate client request ${row.transactionId}.`);
    }
    egress.set(row.transactionId, row);
  }
  if (problems.length) {
    return [];
  }
  const seen = new Set<string>();
  const out: Transaction[] = [];
  const egressClockSkewMs = trace.egressClockSkewMs ?? 0;
  const issuanceClockSkewMs = trace.configuration?.assertionClockSkewMs ?? 0;
  for (const decision of trace.decisions) {
    const control = controls.get(decision.credentialId);
    const sent = egress.get(decision.transactionId);
    const problem =
      (seen.has(decision.transactionId) ? `Transaction ${decision.transactionId} appears twice.` : null) ??
      recordProblem(decision, control, expected.endpoint, issuanceClockSkewMs) ??
      pairingProblem(decision, sent);
    seen.add(decision.transactionId);
    if (problem) {
      problems.push(problem);
    } else if (control) {
      // The IDs and digests agree, but a send recorded after the AS received the request
      // (beyond the declared allowance) is not a capture of it. The AS decision itself still
      // stands, so its own defects remain observable.
      const captured = sentInTime(sent, decision.receivedAt, egressClockSkewMs);
      out.push({
        captured,
        control,
        decision,
        defects: proofDefects(decision.claims, control, decision.receivedAt, expected),
      });
    }
  }
  for (const row of trace.egress) {
    if (!seen.has(row.transactionId)) {
      problems.push(`Client request ${row.transactionId} has no AS observation to pair with.`);
    }
  }
  return out;
}

const verified = (facet: string, detail: string): WireFinding => ({ facet, state: "verified", detail });
const violated = (facet: string, detail: string): WireFinding => ({ facet, state: "violated", detail });
const unobserved = (facet: string, detail: string): WireFinding => ({ facet, state: "unobserved", detail });

type Family = "dpop" | "assertion" | "form";
const usesProof = (family: Family) => (tx: Transaction) => {
  if (family === "form") {
    return true;
  }
  return family === "assertion" ? tx.control.kind === "client-assertion" : Boolean(tx.control.boundKeyThumbprint);
};

/** A form-family positive control needs a form: a request with none was never an accepted valid form. */
const validControl = (family: Family) => (tx: Transaction) =>
  tx.defects.length === 0 && (family !== "form" || tx.decision.claims.form !== undefined);

/** A credential disabled at receipt is refused for that reason, before any proof defect is looked at. */
const live = (tx: Transaction) => tx.control.disabledAt === undefined || tx.control.disabledAt > tx.decision.receivedAt;

const ids = (transactions: readonly Transaction[]) => transactions.map((tx) => tx.decision.transactionId).join(", ");

/**
 * What the AS decided. A refusal proves a facet only when its single defect is
 * recomputed from the claims and the same credential was
 * accepted without defects, so the refusal cannot be an unrelated outage.
 */
function asFacet(
  facet: string,
  transactions: readonly Transaction[],
  family: Family,
  defect: ProofDefect
): WireFinding {
  let expectedError = "invalid_client";
  if (defect.startsWith("form-")) {
    expectedError = "invalid_request";
  } else if (defect.startsWith("dpop-")) {
    expectedError = "invalid_dpop_proof";
  }
  const pool = transactions.filter(usesProof(family));
  const acceptedBad = pool.filter((tx) => accepted(tx.decision.status) && tx.defects.includes(defect));
  if (acceptedBad.length) {
    return violated(facet, `The AS accepted ${defect}: ${ids(acceptedBad)}.`);
  }
  const refusals = pool.filter(
    (tx) =>
      judged(tx.decision.status) &&
      tx.decision.error === expectedError &&
      tx.defects.length === 1 &&
      tx.defects[0] === defect
  );
  const control = (tx: Transaction) =>
    live(tx) &&
    pool.some(
      (other) =>
        answered(other.decision.status) &&
        other.decision.decoded === true &&
        validControl(family)(other) &&
        live(other) &&
        other.decision.clientId === tx.decision.clientId &&
        other.control.id === tx.control.id
    );
  const paired = refusals.filter(control);
  if (paired.length) {
    return verified(facet, `The AS refused ${defect} in isolation (${ids(paired)}), beside an accepted valid request.`);
  }
  return unobserved(
    facet,
    refusals.length
      ? `A refusal for ${defect} has no accepted valid request on the same credential, or the credential was disabled when it was received.`
      : `No isolated ${defect} refusal was recorded.`
  );
}

interface ReplayKey {
  readonly jti: string;
  readonly scope: string;
  readonly validUntil?: EpochMs;
}

function replayKey(tx: Transaction, family: "dpop" | "assertion", windowMs: number): ReplayKey | null {
  if (family === "dpop") {
    const proof = tx.decision.claims.dpop;
    return proof?.jti
      ? {
          jti: proof.jti,
          scope: `${tx.decision.clientId}|${proof.jwkThumbprint}`,
          validUntil: proof.iat + windowMs,
        }
      : null;
  }
  const { assertion } = tx.decision.claims;
  return assertion?.jti
    ? {
        jti: assertion.jti,
        scope: tx.decision.clientId,
        ...(assertion.exp !== undefined && { validUntil: assertion.exp + windowMs }),
      }
    : null;
}

/** Later requests that repeat the jti of an earlier accepted request while that request is still valid. */
function reuses(transactions: readonly Transaction[], family: "dpop" | "assertion", windowMs: number): Transaction[] {
  const rows = transactions
    .filter(usesProof(family))
    .filter((tx) => tx.defects.length === 0 && !noDecision(tx.decision.status))
    .flatMap((tx) => {
      const key = replayKey(tx, family, windowMs);
      return key ? [{ tx, key }] : [];
    })
    .toSorted((a, b) => a.tx.decision.receivedAt - b.tx.decision.receivedAt);
  return rows
    .filter((row, index) =>
      rows
        .slice(0, index)
        .some(
          (prior) =>
            prior.key.scope === row.key.scope &&
            prior.key.jti === row.key.jti &&
            accepted(prior.tx.decision.status) &&
            prior.tx.decision.decoded === true &&
            prior.key.validUntil !== undefined &&
            row.tx.decision.receivedAt <= prior.key.validUntil
        )
    )
    .map(({ tx }) => tx);
}

function replayFacet(
  facet: string,
  transactions: readonly Transaction[],
  family: "dpop" | "assertion",
  windowMs: number
): WireFinding {
  const reused = reuses(transactions, family, windowMs);
  const accepting = reused.filter((tx) => accepted(tx.decision.status));
  if (accepting.length) {
    return violated(facet, `The AS accepted a reused jti: ${ids(accepting)}.`);
  }
  // As asFacet requires: a credential disabled at receipt is refused for that reason, whatever its jti.
  // The refusal proves replay detection only beside a live, answered, defect-free first use of the same credential.
  const expectedError = family === "dpop" ? "invalid_dpop_proof" : "invalid_client";
  const refusedReuse = reused.filter(
    (tx) => judged(tx.decision.status) && tx.defects.length === 0 && tx.decision.error === expectedError
  );
  const matchedFirstUse = (reuse: Transaction) => {
    const key = replayKey(reuse, family, windowMs);
    if (!key) {
      return;
    }
    return transactions
      .filter(usesProof(family))
      .filter((first) => first !== reuse && first.decision.receivedAt < reuse.decision.receivedAt)
      .filter((first) => {
        const firstKey = replayKey(first, family, windowMs);
        return (
          firstKey?.scope === key.scope &&
          firstKey.jti === key.jti &&
          firstKey.validUntil !== undefined &&
          reuse.decision.receivedAt <= firstKey.validUntil
        );
      })
      .toSorted((a, b) => b.decision.receivedAt - a.decision.receivedAt)[0];
  };
  const paired = refusedReuse.filter(
    (tx) =>
      live(tx) &&
      tx.decision.decoded === true &&
      tx.decision.error !== undefined &&
      (() => {
        const first = matchedFirstUse(tx);
        return (
          first !== undefined &&
          !reused.includes(first) &&
          answered(first.decision.status) &&
          first.decision.decoded === true &&
          first.defects.length === 0 &&
          live(first) &&
          first.control.id === tx.control.id &&
          first.decision.clientId === tx.decision.clientId
        );
      })()
  );
  if (paired.length) {
    return verified(facet, "The AS refused a jti reused while the first proof was still valid.");
  }
  return unobserved(
    facet,
    refusedReuse.length
      ? "A refusal of a reused jti has no live, answered first use of the same credential, or the credential was disabled when it was received."
      : "No reuse of an accepted jti inside its validity window was recorded."
  );
}

function dpopFindings(transactions: readonly Transaction[], group: "dpop-binding" | "dpop-checks", wMs: number) {
  if (group === "dpop-binding") {
    return [
      ...DPOP_BINDING.map((defect) => asFacet(`as-refuses:${defect}`, transactions, "dpop", defect)),
      asAcceptsValid("dpop", transactions, wMs),
    ];
  }
  return [
    ...DPOP_CHECKS.map((defect) => asFacet(`as-refuses:${defect}`, transactions, "dpop", defect)),
    replayFacet("as-refuses:dpop-jti-replay", transactions, "dpop", wMs),
    asAcceptsValid("dpop", transactions, wMs),
  ];
}

/** The positive control. A refusal of conforming claims proves nothing here: it may be a reuse whose first use is unrecorded. */
function asAcceptsValid(family: Family, transactions: readonly Transaction[], windowMs: number): WireFinding {
  const facet = `as-accepts-valid:${family}`;
  const reused = new Set<Transaction>(family === "form" ? [] : reuses(transactions, family, windowMs));
  const control = transactions
    .filter(usesProof(family))
    .some(
      (tx) =>
        validControl(family)(tx) &&
        !reused.has(tx) &&
        live(tx) &&
        answered(tx.decision.status) &&
        tx.decision.decoded === true
    );
  return control
    ? verified(facet, "The AS accepted a request with conforming claims.")
    : unobserved(facet, "No accepted request with conforming claims was recorded.");
}

function assertionFindings(transactions: readonly Transaction[], clockSkewMs: number) {
  // The audience and replay case does not require a separate expiry refusal.
  const expiry = asFacet("as-refuses:assertion-exp", transactions, "assertion", "assertion-exp");
  return [
    ...ASSERTION.map((defect) => asFacet(`as-refuses:${defect}`, transactions, "assertion", defect)),
    ...(expiry.state === "unobserved" ? [] : [expiry]),
    replayFacet("as-refuses:assertion-jti-replay", transactions, "assertion", clockSkewMs),
    asAcceptsValid("assertion", transactions, clockSkewMs),
  ];
}

const disabledCredentials = (trace: LifecycleWireTrace) =>
  trace.controls.filter((control) => control.disabledAt !== undefined);

function disabledTokenFinding(trace: LifecycleWireTrace, transactions: readonly Transaction[]): WireFinding {
  const disabledFacet = "disabled-never-presented-token-is-refused";
  const refusedAfterDisable = (control: CredentialControl) =>
    transactions.filter(
      (tx) =>
        tx.decision.credentialId === control.id &&
        control.disabledAt !== undefined &&
        tx.decision.receivedAt >= control.disabledAt
    );
  const disabled = disabledCredentials(trace);
  const leaked = disabled.flatMap(refusedAfterDisable).filter((tx) => accepted(tx.decision.status));
  const neverPresented = disabled.filter(
    (control) =>
      !transactions.some(
        (tx) => tx.decision.credentialId === control.id && tx.decision.receivedAt < (control.disabledAt ?? 0)
      )
  );
  const refusedNever = neverPresented
    .flatMap(refusedAfterDisable)
    .filter((tx) => tx.decision.status === 401 && tx.decision.error === "invalid_token");
  if (leaked.length) {
    return violated(disabledFacet, `A disabled credential still authenticated: ${ids(leaked)}.`);
  }
  // A refusal carrying an unrelated proof or form defect leaves the
  // disablement condition unobserved: the AS may have refused for that
  // defect alone. Only a defect-free refusal beside an accepted defect-free
  // request from the same client and credential kind verifies the facet.
  const defectFreeRefusals = refusedNever.filter((tx) => tx.defects.length === 0);
  const paired = defectFreeRefusals.filter((tx) =>
    transactions.some(
      (other) =>
        answered(other.decision.status) &&
        other.defects.length === 0 &&
        other.decision.clientId === tx.decision.clientId &&
        other.control.kind === tx.control.kind
    )
  );
  if (paired.length) {
    return verified(
      disabledFacet,
      "A credential disabled before its first use was refused as invalid_token in a defect-free request, " +
        "beside an accepted defect-free request from the same client and credential kind."
    );
  }
  if (defectFreeRefusals.length) {
    return unobserved(
      disabledFacet,
      "A defect-free refusal of a credential disabled before first use has no accepted defect-free request " +
        "from the same client and credential kind."
    );
  }
  if (refusedNever.length) {
    return unobserved(
      disabledFacet,
      "A credential disabled before first use was refused only with an unrelated proof or form defect, " +
        "so the disablement condition is unobserved."
    );
  }
  return unobserved(disabledFacet, "No credential disabled before first use was later presented.");
}

/** What the client itself sent: an ordinary request the client captured, not an AS-side refusal audit. */
const clientSent = (tx: Transaction) => tx.captured && tx.decision.origin === "ordinary-request";

/**
 * One common grant ties the story together: the disabled credential's scope, the approval, the recovery
 * authority and the accepted request all name it. Without that, "recovered" can describe a different grant
 * from the one that was lost. `clientSide` also requires the client's own capture of both requests.
 */
function recoveredFacet(trace: LifecycleWireTrace, transactions: readonly Transaction[], clientSide: boolean) {
  const disabled = disabledCredentials(trace);
  const facet = "recovery-yields-lifecycle-access-only";
  const controls = new Map(trace.controls.map((control) => [control.id, control]));
  const overreach = trace.approvals.filter(
    (approval) => approval.readAuthority || approval.refreshTokenIssued || approval.dataGrantIdsCreated.length > 0
  );
  if (overreach.length) {
    return violated(
      facet,
      `Recovery conferred read authority, a refresh token or a data grant: ${overreach.map((a) => a.approvalId).join(", ")}.`
    );
  }
  const seen = (tx: Transaction) => !clientSide || clientSent(tx);
  let observed = false;
  for (const approval of trace.approvals) {
    const recovery = controls.get(approval.recoveryCredentialId);
    if (recovery?.kind !== "recovery" || recovery.clientId !== approval.clientId) {
      continue;
    }
    const lostGrants = new Set(
      disabled.flatMap((control) => {
        const disabledAt = control.disabledAt ?? Number.POSITIVE_INFINITY;
        const refusedLost =
          control.clientId === approval.clientId &&
          disabledAt <= approval.issuedAt &&
          transactions.some(
            (tx) =>
              tx.decision.credentialId === control.id &&
              seen(tx) &&
              tx.decision.status === 401 &&
              tx.decision.error === "invalid_token" &&
              tx.defects.length === 0 &&
              tx.decision.receivedAt >= disabledAt &&
              tx.decision.receivedAt <= approval.issuedAt
          );
        return refusedLost ? control.grantIds.filter((id) => approval.approvedGrantIds.includes(id)) : [];
      })
    );
    if (lostGrants.size === 0) {
      continue;
    }
    if (recovery.grantIds.some((id) => !approval.approvedGrantIds.includes(id))) {
      return violated(
        facet,
        `Recovery approval ${approval.approvalId} issued a credential covering an unapproved grant.`
      );
    }
    observed ||= recovery.grantIds.some(
      (id) =>
        lostGrants.has(id) &&
        transactions.some(
          (tx) =>
            tx.decision.credentialId === recovery.id &&
            seen(tx) &&
            live(tx) &&
            answered(tx.decision.status) &&
            tx.decision.decoded === true &&
            tx.defects.length === 0 &&
            tx.decision.receivedAt >= approval.issuedAt &&
            tx.decision.claims.form?.grantIds?.includes(id) === true
        )
    );
  }
  if (observed) {
    return verified(
      facet,
      "After its token was disabled, the client recovered lifecycle access to the same grant with no data grant or read authority."
    );
  }
  return unobserved(
    facet,
    "No recovery approval for the grant whose credential was disabled and refused was then used, for that grant, in a lifecycle request."
  );
}

/** Core 7: the owner's choice reaches the AS as `pdpp_disposition` on the client's revocation request. */
function revocationFacet(
  trace: LifecycleWireTrace,
  facet: string,
  applies: (row: ClientRevocationRequest) => boolean,
  defective: (row: ClientRevocationRequest) => boolean,
  what: string
): WireFinding {
  const sent = (trace.clientRevocations ?? []).filter(applies);
  const bad = sent.filter(defective);
  if (bad.length) {
    return violated(facet, `The client's revocation request ${bad.map((row) => row.requestId).join(", ")} ${what}.`);
  }
  return sent.length
    ? verified(facet, `${sent.length} captured client revocation request(s) satisfy the duty.`)
    : unobserved(facet, "No captured client revocation request beside the owner's recorded choice.");
}

const revocationFindings = (trace: LifecycleWireTrace, group: "disposition" | "time"): WireFinding[] =>
  group === "disposition"
    ? [
        revocationFacet(
          trace,
          "client-revocation-conveys-the-owner-choice",
          (row) => row.ownerChoice !== undefined,
          (row) => row.pdppDisposition !== row.ownerChoice,
          "did not carry the owner's choice as pdpp_disposition"
        ),
      ]
    : [
        revocationFacet(
          trace,
          "client-revocation-reports-the-time-of-the-choice",
          (row) => row.ownerChoice === "delete" && row.ownerChoiceAt !== undefined,
          (row) => row.pdppDisposition !== "delete" || row.reportedAt !== row.ownerChoiceAt,
          "did not report the time of the owner's delete choice as reported_at"
        ),
      ];

/**
 * Core 7 (Reports): a report the AS refused because the credential had expired is sent again once the client
 * holds a credential that authenticates the write. Judged only where a later credential of the client exists.
 */
function reportResendFacet(trace: LifecycleWireTrace, transactions: readonly Transaction[]): WireFinding {
  const resend = "client-resends-a-report-refused-for-an-expired-credential";
  const captured = transactions.filter(clientSent);
  const turnedAway = captured.filter(
    (tx) =>
      tx.decision.claims.form?.report !== undefined &&
      tx.decision.status === 401 &&
      tx.decision.error === "invalid_token" &&
      tx.control.expiredAt !== undefined &&
      tx.control.expiredAt <= tx.decision.receivedAt
  );
  const pending = turnedAway.flatMap((tx) => {
    const later = trace.controls.filter(
      (control) =>
        control.clientId === tx.decision.clientId &&
        control.issuedAt > tx.decision.receivedAt &&
        control.grantIds.some((id) => tx.decision.claims.form?.grantIds?.includes(id))
    );
    return later.length
      ? [{ tx, later: new Set(later.map(({ id }) => id)), from: Math.min(...later.map((c) => c.issuedAt)) }]
      : [];
  });
  const missing = pending.filter(
    ({ tx, later, from }) =>
      !captured.some(
        (other) =>
          later.has(other.decision.credentialId) &&
          other.decision.receivedAt >= from &&
          other.decision.claims.form?.report === tx.decision.claims.form?.report &&
          other.decision.claims.form?.instructionId === tx.decision.claims.form?.instructionId
      )
  );
  if (missing.length) {
    return violated(
      resend,
      `The client did not send again the report in ${ids(missing.map(({ tx }) => tx))} once it held a credential that authenticates the write.`
    );
  }
  return pending.length
    ? verified(resend, `${pending.length} refused report(s) were sent again with a later credential.`)
    : unobserved(
        resend,
        "No captured report was refused for an expired credential before the client held a later credential."
      );
}

const RECOVERY_DETAIL_TYPE = "https://pdpp.dev/grant-lifecycle";

/** Core 7.22: a recovery request carries one recovery detail and no read or processing authority. */
function recoveryRequestFacet(trace: LifecycleWireTrace): WireFinding {
  const facet = "client-recovery-request-carries-only-the-recovery-detail";
  const sent = trace.recoveryRequests ?? [];
  const bad = sent.filter(
    (row) => row.detailTypes.length !== 1 || row.detailTypes[0] !== RECOVERY_DETAIL_TYPE || row.requestsReadOrProcessing
  );
  if (bad.length) {
    return violated(
      facet,
      `The client's recovery request ${bad.map((row) => row.requestId).join(", ")} carried another detail or asked for read or processing authority.`
    );
  }
  return sent.length
    ? verified(facet, `${sent.length} captured client recovery request(s) carry only the recovery detail.`)
    : unobserved(facet, "No captured client recovery request.");
}

/** Core 7.22: a recovery request asks for no read or processing authority. The detail-type rule is judged separately. */
function recoveryReadFacet(trace: LifecycleWireTrace): WireFinding {
  const facet = "client-recovery-request-asks-no-read-or-processing";
  const sent = trace.recoveryRequests ?? [];
  const bad = sent.filter((row) => row.requestsReadOrProcessing);
  if (bad.length) {
    return violated(
      facet,
      `The client's recovery request ${bad.map((row) => row.requestId).join(", ")} asked for read or processing authority.`
    );
  }
  return sent.length
    ? verified(facet, `${sent.length} captured client recovery request(s) ask for no read or processing authority.`)
    : unobserved(facet, "No captured client recovery request.");
}

function sameGrantScope(retried: readonly string[], retained: readonly string[]): boolean {
  const retriedIds = new Set(retried);
  return (
    retriedIds.size === retried.length &&
    retriedIds.size === retained.length &&
    new Set(retained).size === retained.length &&
    retained.every((id) => retriedIds.has(id))
  );
}

type Preservation = "no-snapshot" | "replaced" | "preserved";

/** Core: retries preserve existing instruction identifiers and clocks. Judged against the AS's retained snapshot. */
function instructionPreservation(
  instructions: readonly InstructionRecord[],
  revocation: RetainedRevocation
): Preservation {
  const snapshot = revocation.retainedInstructions;
  if (
    snapshot === undefined ||
    !revocation.scopeGrantIds.every((id) => snapshot.filter((row) => row.grantId === id).length === 1)
  ) {
    return "no-snapshot";
  }
  const rows = instructions.filter(
    (row) => row.credentialId === revocation.credentialId && revocation.scopeGrantIds.includes(row.grantId)
  );
  if (revocation.scopeGrantIds.some((id) => !rows.some((row) => row.grantId === id))) {
    return "no-snapshot";
  }
  // Keyed by grant: each grant keeps exactly its own retained identifier and clock. Matching the tuples
  // as unkeyed sets would let two grants exchange them, and a repeated or absent record changes cardinality.
  const grantIds = new Set([...snapshot.map((kept) => kept.grantId), ...rows.map((row) => row.grantId)]);
  return [...grantIds].every((id) => {
    const kept = snapshot.filter((entry) => entry.grantId === id);
    const recorded = rows.filter((entry) => entry.grantId === id);
    return (
      kept.length === 1 &&
      recorded.length === 1 &&
      kept[0]?.instructionId === recorded[0]?.instructionId &&
      kept[0]?.recordedAt === recorded[0]?.recordedAt &&
      recorded[0]?.disposition === revocation.disposition &&
      recorded[0]?.reportedAt === revocation.reportedAt
    );
  })
    ? "preserved"
    : "replaced";
}

/** Records for the revoked credential that fall outside the retained request, split by what the trace can order. */
function outsideRetainedRequest(
  instructions: readonly InstructionRecord[],
  retries: readonly RevocationRetry[],
  revocation: RetainedRevocation
) {
  const outside = instructions.filter(
    (row) =>
      row.credentialId === revocation.credentialId &&
      !(
        revocation.scopeGrantIds.includes(row.grantId) &&
        row.disposition === revocation.disposition &&
        row.reportedAt === revocation.reportedAt
      )
  );
  // A causal reference (the record names a retry received once the effects applied) orders a record whatever its
  // clock says. Without one, only a strictly later clock orders it; the same tick cannot be placed before or after.
  const causedByRetry = (row: InstructionRecord) =>
    row.transactionId !== undefined &&
    retries.some(
      (retry) =>
        retry.transactionId === row.transactionId &&
        retry.credentialId === revocation.credentialId &&
        retry.receivedAt >= revocation.effectsAppliedAt
    );
  return {
    after: outside.filter((row) => row.recordedAt > revocation.effectsAppliedAt || causedByRetry(row)),
    unordered: outside.filter((row) => row.recordedAt === revocation.effectsAppliedAt && !causedByRetry(row)),
  };
}

function scopeAndPreservationViolations(
  facet: string,
  instructions: readonly InstructionRecord[],
  retries: readonly RevocationRetry[],
  revocation: RetainedRevocation
): WireFinding[] {
  const found: WireFinding[] = [];
  const beyondScope = outsideRetainedRequest(instructions, retries, revocation).after;
  if (beyondScope.length) {
    found.push(
      violated(
        facet,
        `Instruction(s) ${beyondScope.map((row) => row.instructionId).join(", ")} were recorded with a revoked credential outside the retained request.`
      )
    );
  }
  if (instructionPreservation(instructions, revocation) === "replaced") {
    found.push(
      violated(
        facet,
        "A retry replaced a retained instruction identifier or restarted its clock; Core requires retries to preserve both."
      )
    );
  }
  return found;
}

function retryFindings(trace: LifecycleWireTrace): WireFinding[] {
  const facet = "retry-with-revoked-credential-authorizes-nothing-new";
  const findings: WireFinding[] = [];
  let matchingStatusWithoutAnswer = false;
  for (const revocation of trace.revocations) {
    const matches = (retry: RevocationRetry) =>
      sameGrantScope(retry.grantIds, revocation.scopeGrantIds) &&
      retry.disposition === revocation.disposition &&
      retry.reportedAt === revocation.reportedAt &&
      retry.report === undefined;
    const retries = trace.retries.filter(
      (retry) => retry.credentialId === revocation.credentialId && retry.receivedAt >= revocation.effectsAppliedAt
    );
    const recordedFor = (id: string) => trace.instructions.filter((row) => row.transactionId === id);
    findings.push(...scopeAndPreservationViolations(facet, trace.instructions, trace.retries, revocation));
    for (const retry of retries) {
      if (matches(retry)) {
        // A status-only trace has no answer body, so HTTP 200 cannot prove the retry returned the matching answer.
        matchingStatusWithoutAnswer ||= answered(retry.status);
      } else if (accepted(retry.status) || recordedFor(retry.transactionId).length) {
        findings.push(violated(facet, `Retry ${retry.transactionId} authorized a new scope, disposition or report.`));
      } else if (refused(retry.status)) {
        // A differing refusal remains useful only when paired with a decoded matching answer.
      }
    }
  }
  if (findings.length) {
    return findings;
  }
  if (!trace.revocations.length) {
    return [unobserved(facet, "No retained revocation request with applied effects was recorded.")];
  }
  if (
    trace.revocations.some((rev) => outsideRetainedRequest(trace.instructions, trace.retries, rev).unordered.length)
  ) {
    return [
      unobserved(
        facet,
        "A record outside the retained request carries the same timestamp as the revocation's effects and no causal reference, so it cannot be ordered against them."
      ),
    ];
  }
  return [
    unobserved(
      facet,
      matchingStatusWithoutAnswer
        ? "The matching retry returned HTTP 200, but the trace retains no answer body to verify which assessment it returned."
        : "No retained operation had both an accepted matching retry and a refused differing retry."
    ),
  ];
}

/** Core 7.21 fixes the refusal for a malformed request: HTTP 400 `invalid_request`. */
function invalidRequestFacet(transactions: readonly Transaction[], defect: FormDefect): WireFinding {
  const facet = `as-rejects-with-invalid-request:${defect}`;
  const wrong = transactions.filter(
    (tx) =>
      refused(tx.decision.status) &&
      live(tx) &&
      tx.defects.length === 1 &&
      tx.defects[0] === defect &&
      !(tx.decision.status === 400 && tx.decision.error === "invalid_request")
  );
  if (wrong.length) {
    return violated(facet, `The AS refused ${defect} without HTTP 400 invalid_request: ${ids(wrong)}.`);
  }
  return asFacet(facet, transactions, "form", defect);
}

const invalidRequestFindings = (transactions: readonly Transaction[]): WireFinding[] => [
  ...FORM_DEFECTS.map((defect) => invalidRequestFacet(transactions, defect)),
  asAcceptsValid("form", transactions, 0),
];

/** Requests the client really sent, judged by its own capture and the independent credential records. */
function clientFacet(
  facet: string,
  transactions: readonly Transaction[],
  applies: (tx: Transaction) => boolean,
  defective: (tx: Transaction) => boolean,
  what: string
): WireFinding {
  const sent = transactions.filter((tx) => tx.captured && applies(tx));
  const bad = sent.filter(defective);
  if (bad.length) {
    return violated(facet, `The client sent ${what} wrongly in ${ids(bad)}.`);
  }
  return sent.length
    ? verified(facet, `${sent.length} captured client request(s) carry ${what} correctly.`)
    : unobserved(facet, `No captured client request carried ${what}.`);
}

const writes = (tx: Transaction) => isWriteForm(tx.decision.claims.form);
const hasForm = (tx: Transaction) => tx.decision.claims.form !== undefined;
const proofDefected =
  (...interest: readonly ProofDefect[]) =>
  (tx: Transaction) =>
    tx.defects.some((defect) => interest.includes(defect));

function clientAssertionObservable(tx: Transaction): boolean {
  if (tx.control.kind !== "client-assertion") {
    return false;
  }
  // Expiry is adjudicated separately against the AS receipt clock. Other claims remain observable.
  return true;
}
const assertionDefected = (tx: Transaction) =>
  tx.defects.some(
    (defect) =>
      defect === "assertion-missing" ||
      defect === "assertion-aud" ||
      defect === "assertion-jti" ||
      (defect === "assertion-exp" &&
        (tx.decision.claims.assertion?.exp ?? Number.POSITIVE_INFINITY) > tx.decision.receivedAt)
  );

/** Requests the client sent whose assertion carries a jti that another request of the same client also carried. */
function repeatedAssertionIds(transactions: readonly Transaction[]): ReadonlySet<string> {
  const byJti = new Map<string, string[]>();
  for (const tx of transactions.filter(clientSent)) {
    const jti = tx.decision.claims.assertion?.jti;
    if (jti) {
      const key = `${tx.decision.clientId}|${jti}`;
      byJti.set(key, [...(byJti.get(key) ?? []), tx.decision.transactionId]);
    }
  }
  return new Set([...byJti.values()].filter((sent) => sent.length > 1).flat());
}

function clientFindings(
  transactions: readonly Transaction[],
  group:
    | "client-request-shape"
    | "client-authentication"
    | "client-assertion-audience"
    | "client-assertion-jti"
    | "client-dpop-claims"
): WireFinding[] {
  const bound = (tx: Transaction) => Boolean(tx.control.boundKeyThumbprint);
  if (group === "client-assertion-audience") {
    // Core 7 (Assertions and proofs): the audience is the AS issuer. Expiry is not part of this duty.
    return [
      clientFacet(
        "client-assertion-audience",
        transactions,
        clientAssertionObservable,
        (tx) => tx.defects.some((defect) => defect === "assertion-missing" || defect === "assertion-aud"),
        "an assertion audience naming the AS issuer"
      ),
    ];
  }
  if (group === "client-assertion-jti") {
    // Core 7 (Assertions and proofs): a non-empty jti that identifies the assertion uniquely for the client.
    const repeated = repeatedAssertionIds(transactions);
    return [
      clientFacet(
        "client-assertion-jti",
        transactions,
        clientAssertionObservable,
        (tx) =>
          tx.defects.some((defect) => defect === "assertion-missing" || defect === "assertion-jti") ||
          repeated.has(tx.decision.transactionId),
        "a non-empty jti that no other assertion of the client repeats"
      ),
    ];
  }
  if (group === "client-request-shape") {
    return [
      clientFacet(
        "client-public-names-the-grant-once",
        transactions,
        (tx) => tx.control.clientType === "public" && hasForm(tx),
        (tx) => tx.decision.claims.form?.grantIdCount !== 1,
        "grant_id once"
      ),
      clientFacet(
        "client-write-names-exactly-one-grant",
        transactions,
        writes,
        (tx) => tx.decision.claims.form?.grantIdCount !== 1,
        "exactly one grant in a write"
      ),
    ];
  }
  if (group === "client-authentication") {
    return [
      clientFacet(
        "client-confidential-authenticates-as-at-token-endpoint",
        transactions,
        (tx) =>
          tx.control.clientType === "confidential" && tx.control.registeredAuthMethod !== undefined && hasForm(tx),
        (tx) => tx.decision.claims.form?.authMethod !== tx.control.registeredAuthMethod,
        "its registered token-endpoint authentication method"
      ),
      clientFacet(
        "client-assertion-audience-and-jti",
        transactions,
        clientAssertionObservable,
        assertionDefected,
        "assertion audience, jti and expiry"
      ),
    ];
  }
  return [
    clientFacet(
      "client-dpop-proof-method-and-endpoint",
      transactions,
      bound,
      proofDefected("dpop-missing", "dpop-htm", "dpop-htu"),
      "DPoP htm and htu"
    ),
    clientFacet(
      "client-dpop-proof-binds-access-token",
      transactions,
      (tx) => bound(tx) && (tx.control.kind === "access" || tx.control.kind === "recovery"),
      proofDefected("dpop-missing", "dpop-ath"),
      "DPoP ath"
    ),
    clientFacet(
      "client-dpop-proof-is-valid-for-the-bound-key",
      transactions,
      bound,
      proofDefected("dpop-missing", "dpop-key", "dpop-jti", "dpop-alg", "dpop-stale"),
      "a DPoP proof for the key its token is bound to, with a jti, an asymmetric algorithm and a current time"
    ),
  ];
}

// The export is untrusted JSON. Records stay open on purpose: an unknown member
// (a record's own label, say) is ignored by the evaluator, and the credential
// scan below still covers every member. Check types here and let the evaluator decide
// the significance of captured values, including invalid protocol values.
interface TraceShape {
  readonly enum?: readonly string[];
  readonly items?: TraceShape;
  readonly properties?: Readonly<Record<string, TraceShape>>;
  readonly required?: readonly string[];
  readonly type?: "array" | "boolean" | "number" | "object" | "string";
}

const textShape = { type: "string" } as const;
const numberShape = { type: "number" } as const;
const booleanShape = { type: "boolean" } as const;
const listOf = (items: TraceShape): TraceShape => ({ type: "array", items });
const stringsShape = listOf(textShape);
const fields = (required: Record<string, TraceShape>, optional?: Record<string, TraceShape>): TraceShape => ({
  type: "object",
  properties: { ...required, ...optional },
  required: Object.keys(required),
});

const requestShape = {
  transactionId: textShape,
  clientId: textShape,
  credentialId: textShape,
  claimsSha256: textShape,
  claims: fields(
    { method: textShape, operation: { enum: ["query", "write"] }, url: textShape },
    {
      assertion: fields({ aud: textShape }, { exp: numberShape, jti: textShape }),
      dpop: fields(
        {
          alg: textShape,
          htm: textShape,
          htu: textShape,
          iat: numberShape,
          jti: textShape,
          jwkThumbprint: textShape,
          typ: textShape,
        },
        { ath: textShape }
      ),
      form: fields(
        { contentType: textShape, instructionIdPresent: booleanShape },
        {
          authMethod: textShape,
          grantIdCount: numberShape,
          grantIds: stringsShape,
          instructionId: textShape,
          disposition: textShape,
          malformed: booleanShape,
          report: textShape,
          reportedAt: textShape,
          retainedUntil: textShape,
          tokenTypeHint: textShape,
        }
      ),
    }
  ),
};

const dispositionShape = { enum: ["keep", "delete"] };
const traceShape = fields(
  {
    provenance: fields(
      {
        captureId: textShape,
        origin: { enum: ["operator-ordinary-traffic", "suite-peer-observed", "synthetic-fixture"] },
      },
      { source: { enum: ["live", "seeded"] } }
    ),
    proofWindowMs: numberShape,
    controls: listOf(
      fields(
        {
          id: textShape,
          clientId: textShape,
          clientType: { enum: ["public", "confidential"] },
          grantIds: stringsShape,
          issuedAt: numberShape,
          kind: { enum: ["access", "refresh", "recovery", "client-assertion"] },
        },
        {
          boundKeyThumbprint: textShape,
          disabledAt: numberShape,
          expiredAt: numberShape,
          registeredAuthMethod: textShape,
          tokenSha256: textShape,
        }
      )
    ),
    decisions: listOf(
      fields(
        {
          ...requestShape,
          origin: { enum: ["ordinary-request", "refusal-audit"] },
          receivedAt: numberShape,
          status: numberShape,
        },
        { error: textShape, decoded: booleanShape }
      )
    ),
    egress: listOf(fields({ ...requestShape, sentAt: numberShape })),
    approvals: listOf(
      fields({
        approvalId: textShape,
        approvedGrantIds: stringsShape,
        clientId: textShape,
        dataGrantIdsCreated: stringsShape,
        issuedAt: numberShape,
        readAuthority: booleanShape,
        recoveryCredentialId: textShape,
        refreshTokenIssued: booleanShape,
      })
    ),
    instructions: listOf(
      fields(
        {
          credentialId: textShape,
          disposition: dispositionShape,
          grantId: textShape,
          instructionId: textShape,
          recordedAt: numberShape,
        },
        { reportedAt: numberShape, transactionId: textShape }
      )
    ),
    retries: listOf(
      fields(
        {
          credentialId: textShape,
          grantIds: stringsShape,
          receivedAt: numberShape,
          status: numberShape,
          transactionId: textShape,
        },
        { disposition: dispositionShape, reportedAt: numberShape, report: textShape }
      )
    ),
    revocations: listOf(
      fields(
        {
          credentialId: textShape,
          disposition: dispositionShape,
          effectsAppliedAt: numberShape,
          requestId: textShape,
          scopeGrantIds: stringsShape,
        },
        {
          reportedAt: numberShape,
          retainedInstructions: listOf(
            fields({ grantId: textShape, instructionId: textShape, recordedAt: numberShape })
          ),
        }
      )
    ),
  },
  {
    configuration: fields({ endpoint: textShape, issuer: textShape }, { assertionClockSkewMs: numberShape }),
    egressClockSkewMs: numberShape,
    clientRevocations: listOf(
      fields(
        { clientId: textShape, requestId: textShape, sentAt: numberShape },
        {
          ownerChoice: dispositionShape,
          ownerChoiceAt: numberShape,
          pdppDisposition: textShape,
          reportedAt: numberShape,
        }
      )
    ),
    recoveryRequests: listOf(
      fields({
        clientId: textShape,
        detailTypes: stringsShape,
        requestId: textShape,
        requestsReadOrProcessing: booleanShape,
        sentAt: numberShape,
      })
    ),
  }
);

const validTrace = new Ajv({ allErrors: true, ownProperties: true, strictNumbers: false }).compile<LifecycleWireTrace>(
  traceShape
);

// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: This is the case evaluator; the depth guard is one fail-closed input precondition.
export function evaluateWire(trace: unknown, expected: WireExpectations, group: WireGroup): WireEvaluation {
  const problems: string[] = [];
  if (exceedsEvidenceDepth(trace)) {
    problems.push("The lifecycle evidence exceeds the maximum nesting depth.");
    return { problems, findings: [] };
  }
  if (!Number.isFinite(expected.proofWindowMs) || expected.proofWindowMs < 0) {
    problems.push("The AS proof acceptance window must be finite and nonnegative.");
  }
  if (
    typeof expected.endpoint !== "string" ||
    !expected.endpoint.trim() ||
    typeof expected.issuer !== "string" ||
    !expected.issuer.trim()
  ) {
    problems.push("The configured lifecycle endpoint and issuer must be present.");
  }
  const skew = expected.assertionClockSkewMs;
  if (skew !== undefined && (!Number.isSafeInteger(skew) || skew < 0)) {
    problems.push("The AS assertion clock allowance must be a nonnegative number of milliseconds.");
  }
  if (!validTrace(trace)) {
    for (const { instancePath, keyword, message, params } of validTrace.errors ?? []) {
      const missing = keyword === "required" ? `/${params.missingProperty}` : "";
      problems.push(`Trace${instancePath}${missing} ${message}.`);
    }
    return { problems, findings: [] };
  }
  const issuanceClockSkewMs = trace.configuration?.assertionClockSkewMs;
  if (issuanceClockSkewMs !== undefined && (!Number.isSafeInteger(issuanceClockSkewMs) || issuanceClockSkewMs < 0)) {
    problems.push("The trace's credential issuance clock allowance must be a nonnegative number of milliseconds.");
  }
  const { egressClockSkewMs } = trace;
  if (egressClockSkewMs !== undefined && (!Number.isSafeInteger(egressClockSkewMs) || egressClockSkewMs < 0)) {
    problems.push("The client-to-AS capture clock allowance must be a nonnegative number of milliseconds.");
  }
  if (trace.provenance.origin === "synthetic-fixture" && trace.provenance.source === "live") {
    problems.push("A synthetic fixture cannot have a live source.");
  }
  const peerObservedClientGroup = trace.provenance.origin === "suite-peer-observed" && group.startsWith("client-");
  if (trace.provenance.origin !== "operator-ordinary-traffic" && !peerObservedClientGroup) {
    problems.push(
      trace.provenance.origin === "suite-peer-observed"
        ? "Records the suite's own peer logged can judge only what a client sent, never what an authorization server decided."
        : "Only records from the operator's ordinary traffic can verify a deployment."
    );
  }
  const material = findCredentialMaterial(trace);
  if (material) {
    problems.push(`The trace holds credential material at ${material}. Supply digests only.`);
  }
  if (problems.length) {
    return { problems, findings: [] };
  }
  const transactions = buildTransactions(trace, expected, problems);
  if (problems.length) {
    return { problems, findings: [] };
  }
  switch (group) {
    case "dpop-binding":
    case "dpop-checks":
      return { problems, findings: dpopFindings(transactions, group, expected.proofWindowMs) };
    case "assertion":
      return { problems, findings: assertionFindings(transactions, skew ?? 0) };
    case "invalid-request":
      return { problems, findings: invalidRequestFindings(transactions) };
    case "client-request-shape":
    case "client-authentication":
    case "client-assertion-audience":
    case "client-assertion-jti":
    case "client-dpop-claims":
      return { problems, findings: clientFindings(transactions, group) };
    case "client-revocation-disposition":
      return { problems, findings: revocationFindings(trace, "disposition") };
    case "client-revocation-time":
      return { problems, findings: revocationFindings(trace, "time") };
    case "client-report-resend":
      return { problems, findings: [reportResendFacet(trace, transactions)] };
    case "client-recovery":
      return { problems, findings: [recoveredFacet(trace, transactions, true)] };
    case "recovery":
      return { problems, findings: [recoveredFacet(trace, transactions, false)] };
    case "client-recovery-request":
      return { problems, findings: [recoveryRequestFacet(trace)] };
    case "client-recovery-read":
      return { problems, findings: [recoveryReadFacet(trace)] };
    case "disabled-token":
      return { problems, findings: [disabledTokenFinding(trace, transactions)] };
    case "revocation-retry":
      return { problems, findings: retryFindings(trace) };
    default:
      return { problems: ["Unknown evidence group."], findings: [] };
  }
}
