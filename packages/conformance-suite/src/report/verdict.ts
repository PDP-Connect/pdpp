// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The result vocabulary (NORMS v3 Rule 4): a verdict, a typed reason and an evidence mode are three separate
// fields. This module is the one place that says which reason belongs to which verdict and who must act on it.
// It imports nothing from the suite, so a product page can copy it as it is.
//
// A reason is a code plus suite-authored text. The code decides the verdict and the actor through `REASON_KINDS`,
// and `reason.*` is the only way to build one, so a constructor cannot pair a verdict with a reason of the wrong
// kind. `text` is the suite's own wording. It may quote a status and a registered error code and never product prose.

export const VERDICTS = ["pass", "warning", "fail", "inconclusive", "not-run", "error"] as const;
export type Verdict = (typeof VERDICTS)[number];

/** How the verdict is reached, or for an undecided record, the route that will decide it. */
export const EVIDENCE_MODES = ["observed", "judged:maker", "judged:programme", "attested"] as const;
export type EvidenceMode = (typeof EVIDENCE_MODES)[number];

/** Who acts on a reason: the developer of the product, the suite's maintainers, or the programme that owns the rules. */
export const OWNERS = ["developer", "suite", "programme"] as const;
export type Owner = (typeof OWNERS)[number];

export type ViolationCode = "violation";
export type WarningCode = "should-departure" | `pending-errata:${string}`;
export type RerunCode = "rerun";
/** The key is the id of a catalog record whose Fail blocks this case. */
export type BlockedByCode = `blocked-by:${string}`;
export type ProductAnsweredCode = `product-answered:${string}`;
export type NeedCode = `control:${string}` | `input:${string}` | `fixture:${string}` | ProductAnsweredCode;
export type NotRunCode = BlockedByCode | NeedCode;
export type ErrorCode = "adapter-error" | "suite-error";
export type ReasonCode = ViolationCode | WarningCode | RerunCode | NotRunCode | ErrorCode;

/** `text` is suite-authored. It may quote a status and a registered OAuth or PDPP error code, never product prose. */
export interface Reason<C extends ReasonCode = ReasonCode> {
  readonly code: C;
  readonly text: string;
}

/** The single pairing and ownership table. Every derived fact (the verdict of a reason, who acts) reads it. */
export const REASON_KINDS = {
  violation: { verdict: "fail", owner: "developer" },
  "should-departure": { verdict: "warning", owner: "developer" },
  "pending-errata": { verdict: "warning", owner: "programme" },
  rerun: { verdict: "inconclusive", owner: "developer" },
  "blocked-by": { verdict: "not-run", owner: "developer" },
  control: { verdict: "not-run", owner: "developer" },
  input: { verdict: "not-run", owner: "developer" },
  // The developer supplies a fixture and also acts when a bound product step must succeed.
  fixture: { verdict: "not-run", owner: "developer" },
  "product-answered": { verdict: "not-run", owner: "developer" },
  "adapter-error": { verdict: "error", owner: "developer" },
  "suite-error": { verdict: "error", owner: "suite" },
} as const satisfies Record<string, { readonly verdict: Exclude<Verdict, "pass">; readonly owner: Owner }>;

export type ReasonKind = keyof typeof REASON_KINDS;

/** The kinds whose code carries a key after the first colon. The rest are bare words. */
const KEYED_KINDS: ReadonlySet<ReasonKind> = new Set([
  "pending-errata",
  "blocked-by",
  "control",
  "input",
  "fixture",
  "product-answered",
]);

const REASON_KIND_NAMES = Object.keys(REASON_KINDS) as readonly ReasonKind[];

const isReasonKind = (value: string): value is ReasonKind => (REASON_KIND_NAMES as readonly string[]).includes(value);

/**
 * A key is one token without whitespace. It may hold ':' ('input:capability:owner-narrowing'), '/' and '.' because
 * catalog record ids ('RS-11/http-contract-confirmation-on-read') and operation names ('owner-review.approve') do.
 */
const KEY = /^[A-Za-z0-9][A-Za-z0-9._:/-]*$/u;

/** Text before the first ':', or the whole code when it has none. */
export function kindOf(code: ReasonCode): ReasonKind {
  if (!parseReasonCode(code)) {
    throw new Error("Invalid reason code.");
  }
  const [kind = ""] = code.split(":", 1);
  if (!isReasonKind(kind)) {
    throw new Error("Unknown reason kind.");
  }
  return kind;
}

/** Text after the first ':', or undefined for a bare code. */
export function keyOf(code: ReasonCode): string | undefined {
  const at = code.indexOf(":");
  return at === -1 ? undefined : code.slice(at + 1);
}

export const verdictOf = (code: ReasonCode): Exclude<Verdict, "pass"> => REASON_KINDS[kindOf(code)].verdict;
export function ownerOf(code: ReasonCode): Owner {
  const kind = kindOf(code);
  // Developers supply run inputs and fixtures; the programme publishes its own trust root.
  return kind === "input" && keyOf(code) === INPUT.statementTrustRoot ? "programme" : REASON_KINDS[kind].owner;
}

/** For a JSON reader or a schema test: the code when `value` is a well-formed reason code, else undefined. */
export function parseReasonCode(value: unknown): ReasonCode | undefined {
  if (typeof value !== "string") {
    return;
  }
  const at = value.indexOf(":");
  const kind = at === -1 ? value : value.slice(0, at);
  if (!isReasonKind(kind)) {
    return;
  }
  const keyed = KEYED_KINDS.has(kind);
  if (!keyed) {
    return at === -1 ? (value as ReasonCode) : undefined;
  }
  return at !== -1 && KEY.test(value.slice(at + 1)) ? (value as ReasonCode) : undefined;
}

/** Fail > error > not-run > inconclusive > warning > pass. A needed control outranks a rerun: a rerun alone cannot decide. */
export const VERDICT_SEVERITY: Readonly<Record<Verdict, number>> = {
  pass: 0,
  warning: 1,
  inconclusive: 2,
  "not-run": 3,
  error: 4,
  fail: 5,
};

/** A decision only aggregates a non-empty set of observations. */
export function worstVerdict(verdicts: readonly [Verdict, ...Verdict[]]): Verdict {
  if (verdicts.length === 0) {
    throw new Error("A verdict cannot be decided without evidence.");
  }
  return verdicts.reduce((worst, verdict) => (VERDICT_SEVERITY[verdict] > VERDICT_SEVERITY[worst] ? verdict : worst));
}

/** The outcomes that decide nothing. A case or record in one of them has no verdict on the product yet. */
export type UndecidedVerdict = "inconclusive" | "not-run" | "error";

/**
 * True when an outcome decided nothing: Inconclusive, Not run or Error. Code that combines or forwards outcomes asks
 * this, never "is it not a pass", so an undecided outcome cannot fall through to Pass.
 */
export const isUndecidedOutcome = <T extends { readonly outcome: string }>(
  outcome: T
): outcome is Extract<T, { readonly outcome: UndecidedVerdict }> =>
  outcome.outcome === "inconclusive" || outcome.outcome === "not-run" || outcome.outcome === "error";

/** The verdicts that decide nothing, as a verdict of a record rather than the outcome of a case. */
export const isUndecidedVerdict = (verdict: Verdict): verdict is UndecidedVerdict =>
  verdict === "inconclusive" || verdict === "not-run" || verdict === "error";

/** Rule 4: Fail, Inconclusive, Not run and Error block the claim. Pass and Warning do not. */
export const blocksClaim = (verdict: Verdict): boolean => verdict !== "pass" && verdict !== "warning";

/** The levels a Core record carries. Same literals as `RequirementLevel`; a test keeps the two equal. */
export type DutyLevel = "must" | "must-not" | "should" | "should-not" | "may" | "normative-statement";

/**
 * What a Fail contribution becomes at the record's level. A SHOULD departure is a Warning: it never blocks the claim.
 * A normative statement is binding through its lead-in (Core 139), so a failed one is a Fail like a MUST. A permission
 * cannot itself judge the observed product behaviour: a contribution against one is the suite's work to re-file under
 * the governing MUST. Error never stands for a product failure.
 */
export function foldFailForLevel(
  level: DutyLevel,
  violationText: string,
  governingMust?: string
): { verdict: Verdict; reason: Reason } {
  switch (level) {
    case "should":
    case "should-not":
      return { verdict: "warning", reason: reason.shouldDeparture(violationText) };
    case "must":
    case "must-not":
    case "normative-statement":
      return { verdict: "fail", reason: reason.violation(violationText) };
    case "may":
      return {
        verdict: "error",
        reason: reason.suiteError(
          `Product behaviour was observed that this record cannot judge: ${requireReasonText(violationText)}. File it under the governing MUST record${governingMust ? ` (${governingMust})` : ""}.`
        ),
      };
    default:
      throw new Error("Unknown Core duty level.");
  }
}

function keyedCode<K extends string>(kind: K, key: string): `${K}:${string}` {
  if (!KEY.test(key)) {
    throw new Error(`A ${kind} reason needs one token as its key (letters, digits, '.', ':', '/', '-'); got "${key}".`);
  }
  return `${kind}:${key}`;
}

function requireReasonText(text: string): string {
  if (typeof text !== "string" || !text.trim()) {
    throw new Error("A reason needs non-empty text.");
  }
  return text;
}

/** The only way to build a reason. Each constructor returns a code of the right kind. */
export const reason = {
  violation: (text: string): Reason<"violation"> => ({ code: "violation", text: requireReasonText(text) }),
  shouldDeparture: (text: string): Reason<"should-departure"> => ({
    code: "should-departure",
    text: requireReasonText(text),
  }),
  pendingErrata: (issue: string, text: string): Reason<`pending-errata:${string}`> => ({
    code: keyedCode("pending-errata", issue),
    text: requireReasonText(text),
  }),
  rerun: (text: string): Reason<"rerun"> => ({ code: "rerun", text: requireReasonText(text) }),
  blockedBy: (recordId: string, text: string): Reason<BlockedByCode> => ({
    code: keyedCode("blocked-by", recordId),
    text: requireReasonText(text),
  }),
  control: (op: string, text: string): Reason<`control:${string}`> => ({
    code: keyedCode("control", op),
    text: requireReasonText(text),
  }),
  input: (name: string, text: string): Reason<`input:${string}`> => ({
    code: keyedCode("input", name),
    text: requireReasonText(text),
  }),
  fixture: (name: string, text: string): Reason<`fixture:${string}`> => ({
    code: keyedCode("fixture", name),
    text: requireReasonText(text),
  }),
  adapterError: (text: string): Reason<"adapter-error"> => ({ code: "adapter-error", text: requireReasonText(text) }),
  suiteError: (text: string): Reason<"suite-error"> => ({ code: "suite-error", text: requireReasonText(text) }),
  productAnswered: (member: string, text: string): Reason<ProductAnsweredCode> => ({
    code: keyedCode("product-answered", member),
    text: requireReasonText(text),
  }),
};

/** Input names the suite itself uses. Other input names come from the control list (step 5). */
export const INPUT = {
  /** A line of the signed statement list (Rule 8). */
  statementList: "statement-list",
  /** The programme trust root that screens a reviewed statement. */
  statementTrustRoot: "statement-trust-root",
  implementationStatement: "implementation-statement",
  /** Run against the deployed Account, not the suite's model of it. */
  deployedAccount: "deployed-account",
  httpTarget: "http-target",
  /** The deployment's statement of which duties a hosted client service holds and which belong to the app it serves. */
  hostedClientDuties: "hosted-client-duties",
  roleManifest: "role-manifest",
  publisherSubjectMissing: "publisher-subject-missing",
  publisherSubjectMismatch: "publisher-subject-mismatch",
  publisherIndependentInventoryMissing: "publisher-independent-inventory-missing",
  publisherIndependentInventoryMismatch: "publisher-independent-inventory-mismatch",
  publisherIndependentInventoryNoAbsence: "publisher-independent-inventory-no-absence",
  publisherIndependentRoleEvidenceMissing: "publisher-independent-role-evidence-missing",
  /** A capability answer (Rule 3); step 4 turns it into a deselection. */
  capability: (item: string) => `capability:${item}`,
  /** A screen judgement (Rule 7). */
  review: (item: string) => `review:${item}`,
  artifact: (role: string) => `artifact:${role}`,
  /** A required Section 8 record the Section 8 aggregate (Core 1951) waits for. */
  aggregateMember: (recordId: string) => `aggregate-member:${recordId}`,
} as const;
