// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Test helper (not a test file): what each token and lifecycle case and seeded fault must judge.
// token-family.test.ts and token-family-no-par.test.ts both read it, so the PAR and no-PAR journeys
// are held to one set of expectations.

import type { TokenLifecycleFault } from "../src/harness/families/tokens.ts";
import type { FamilyCase } from "../src/harness/runner.ts";
import { familyPlanItems } from "../src/harness/runner.ts";
import type { LegacyAssertionResult } from "./legacy-view.ts";

/** Cases whose client registration holds a secret. */
export const CONFIDENTIAL = new Set(["AS-25", "AS-44i", "7-1739-0", "D3-2", "7-1720-0", "7-1746-3"]);

// A case is cited by a fault when it names the fault or a record the fault is named to fail.
// A table entry names a record id, one case id for a record shared by two cases, or one case's record (`case@record`)
// when a record is judged by several cases and the fault reaches only one of them.
export const namedFor = (fault: string) => FAULT_FAILS[fault as TokenLifecycleFault];
export const cites = (testCase: FamilyCase<"tokens">, fault: string) =>
  testCase.requirements.some(({ id }) => id === fault || (namedFor(fault)?.includes(id) ?? false)) ||
  (namedFor(fault)?.some((entry) => entry === testCase.caseId || entry.startsWith(`${testCase.caseId}@`)) ?? false);

export function expectedCleanOutcome(caseId: string): string {
  if (NOT_APPLICABLE_IN_CLEAN_RUN.includes(caseId)) {
    return "not-applicable";
  }
  return unverifiedInCleanRun(caseId) ? "not-verified" : "pass";
}

/**
 * Cases that need an adapter control the synthetic stand-in does not supply (durable restore, a receipt-time view,
 * a shared credential ending, the event and digest stores): every assertion is Not verified, each naming its input.
 * A case on this list has no seeded fault, because a named-input case cannot pass.
 */
export const NOT_VERIFIED_CLEAN = [
  // The binding case needs a refusal of a multi-detail request; a token positively resolved to another grant or client is
  // the only Fail, covered by token-family-false-fails.test.ts (Core 2028, 2522). The stand-in refuses the request over
  // PAR, where the case passes (test/token-family.test.ts); without PAR it decodes no answer and the case stays open.
  "AS-9/",
  "AS-26/",
  // The authenticated introspection call exists only in a separated deployment; the stand-in is one, so the case names its input.
  "AS-18a/",
  "P4-3/",
  "AS-44a/",
  "AS-44b/",
  "AS-44g/",
  "AS-44h/",
  "D1-1/",
  "D4-2/",
  "7-1718-0/",
  "7.23-36b/",
] as const;
/** Cases whose every assertion is Not verified in a clean run, by design. */
export const UNVERIFIED_PREFIXES = [...NOT_VERIFIED_CLEAN] as const;
/**
 * The AS-10 record stays Not verified on a clean run; its sibling 8.L2000a is observed and passes.
 * AS-8 (Core 2785) is decided from the case's own introspection of an access token and a refresh-token family before and
 * just after revocation, so it passes on the stand-in; it is no longer listed here.
 */
export const UNVERIFIED_RECORDS: readonly string[] = [
  // AS-39 (Core 1713) names the expired token among those a query must accept. That leg waits for a grant to end on the
  // product's own clock, which needs a client the target registers with a short grant lifetime (expiryClient). The
  // stand-in registers none, so AS-39 stays open here; the kit supplies one. The report also gates the record on digest
  // storage, disablement and the retry interval (SUMMARY_RECORD_COMPONENTS, summary-components-1212.test.ts).
  "AS-39/token-family-retired-public-query-only@AS-39",
];
/**
 * AS-10 and 7.8-4 pass on a clean run: the single-use code is redeemed by several requests at once, then again inside
 * the window. A seeded fault that gives a single-use grant a refresh token leaves them open, because the successor
 * exception then needs a refresh-token family this case does not exercise.
 */
export const OPEN_UNDER_FAULT = [
  "AS-10/token-family-first-single-use-window@AS-10",
  "AS-10/token-family-first-single-use-window@7.8-4",
] as const;
/** Assertions a case leaves Not verified by a reasoned judgement: the stand-in cannot show the duty it names. */
export const UNJUDGED_BY_DESIGN: readonly string[] = [];
/** Assertions whose Core condition is absent on a clean run: the token has an expiration, so the no-expiration duty is not triggered. */
export const NOT_APPLICABLE_IN_CLEAN_RUN = [
  "AS-35/token-family-continuous-token-finite-expiration@S10-token-security-8",
  "AS-35/token-family-continuous-token-finite-expiration@S10-token-security-9",
  "AS-35/token-family-continuous-token-finite-expiration@8.L2000b",
  "8.L1995a/token-family-introspection-response-members@S10-token-security-3",
];
const unverifiedInCleanRun = (caseId: string) =>
  [...UNVERIFIED_PREFIXES].some((prefix) => caseId.startsWith(prefix)) ||
  UNVERIFIED_RECORDS.includes(caseId) ||
  UNJUDGED_BY_DESIGN.includes(caseId);

/** The records a seeded fault fails, where the case records more than the one the fault is named for. */
const FAULT_FAILS: Partial<Record<TokenLifecycleFault, readonly string[]>> = {
  "AS-20": ["AS-20", "S10-token-security-18"],
  // A refused retired-token query breaks the aggregate duty and its own record (Core 1713).
  "AS-39": ["AS-39", "7.21-6", "S10-revocation-19"],
  // An access token that survives its revocation also fails the revocation cases that revoke and then introspect.
  // P4-5 and P5-4 now introspect the revoked family/single-use tokens too, so a surviving token fails them.
  // AS-44c's owner-ending case introspects the ended grant's access token.
  "AS-8": [
    "AS-8",
    "S10-revocation-20",
    "S10-revocation-4",
    "S10-revocation-5",
    "P4-5",
    "P5-4",
    "S10-revocation-4/token-family-refresh-revocation-ends-family-tokens@AS-25",
    "AS-44c/token-family-owner-ending-yields-no-token",
  ],
  // AS-25's refresh and access revocation arms are judged by their sibling cases; this fault breaks only the disposition.
  "AS-25": ["AS-25/token-family-retired-refresh-disposition-after-interruption@AS-25", "P4-2", "P4-6", "P4-8", "P4-9"],
  "P4-5": ["P4-5", "S10-revocation-19"],
  "S10-revocation-19": ["P4-5", "S10-revocation-19"],
  "P5-2": ["P4-5", "P5-1", "P5-2", "S10-revocation-19"],
  "P5-4": ["P5-4", "S10-revocation-6", "S10-revocation-5/token-family-access-revocation-scope@AS-25"],
  "P8-2": ["P8-2"],
  // A refused superseded refresh token also breaks AS-39's superseded-token query arm (Core 1713).
  "P8-3": ["P8-3", "AS-39/token-family-retired-public-query-only@AS-39"],
  "S10-revocation-4": [
    "AS-8",
    "AS-20",
    "S10-token-security-6",
    "S10-token-security-13",
    "S10-token-security-16",
    "S10-token-security-17",
    "P8-1",
    "S10-revocation-4",
    // The family tokens P4-5 presents after the superseded revocation survive this fault too.
    "P4-5",
    "S10-revocation-4/token-family-refresh-revocation-ends-family-tokens@AS-25",
  ],
  // RS-19 now reads its control token after revoking it; a token that survives revocation is served.
  "S10-revocation-5": ["P5-3", "S10-revocation-5", "RS-19"],
  "S10-revocation-6": ["P5-3", "S10-revocation-6", "S10-revocation-5/token-family-access-revocation-scope@AS-25"],
  "S10-revocation-9": [
    "AS-8",
    "AS-40",
    "P4-5",
    "P5-1",
    "S10-revocation-19",
    "S10-revocation-4",
    "S10-revocation-9",
    "S10-revocation-4/token-family-refresh-revocation-ends-family-tokens@AS-25",
  ],
  // An advertised revocation endpoint that does not answer fails every revocation exchange.
  "S10-revocation-10": [
    "P4-5",
    "S10-revocation-10",
    "S10-revocation-13",
    "P5-1",
    "S10-revocation-4",
    "S10-revocation-9",
    "P5-3",
    "P5-4",
    "S10-revocation-5",
    "S10-revocation-6",
    "S10-revocation-4/token-family-refresh-revocation-ends-family-tokens@AS-25",
    "S10-revocation-5/token-family-access-revocation-scope@AS-25",
  ],
  // A disposition that moves an ended grant's ending also breaks the first-ending rule 7-1720-0 judges, but only on a
  // clock that reads later after the ending. The frozen stand-in clock here never does (the case moves no clock), so
  // 7-1731-0/7-1731-3 are shown failing against a ticking clock in token-family-decidable.test.ts.
  "S10-revocation-12a": ["P4-8", "S10-revocation-12a", "S10-revocation-12b"],
  "S10-revocation-12b": ["P4-8", "S10-revocation-12b"],
  "S10-revocation-13": ["S10-revocation-13"],
  // A code that is never consumed also yields a token to every one of several simultaneous redemptions.
  // A single-use grant whose code is never consumed is issued again inside its window too (AS-10, 7.8-4).
  "S10-token-security-12": [
    // AS-44c's owner-ending case presents the ended grant's authorization code again.
    "AS-44c/token-family-owner-ending-yields-no-token",
    "7.8-4",
    "AS-10",
    "AS-19a",
    "AS-19b",
    "S10-token-security-11",
    "S10-token-security-12",
    "S10-token-security-12-mn",
  ],
  // A check-then-act race fails only the simultaneous probe: a repeat sent after the first redemption is still refused.
  "AS-19a": ["AS-19a", "S10-token-security-11"],
  "S10-token-security-10": ["S10-token-security-10"],
  // AS-44c's owner-ending case also writes with the ended grant's token (Core 2560 lifecycle write authentication).
  "7-1714-3": ["7-1714-3", "D5-2", "7-1808-11", "AS-44c/token-family-owner-ending-yields-no-token"],
  "7-1731-0": ["7-1731-0", "7-1731-3"],
  "D3-3": ["D3-3"],
  "7-1720-0": ["7-1720-0"],
  "7-1720-1": ["7-1720-1"],
  "7-1739-0": ["7-1739-0"],
  "7.21-5": ["7.21-5"],
  "7-1739-1": ["7-1739-1"],
  "D3-1": ["D3-1", "7.21-15", "7.21-16"],
  "7-1717-0": ["7-1717-0"],
  "D3-2": ["D3-2"],
  "7-1748-6": ["7-1748-6"],
  "S10-token-security-6": ["AS-35", "AS-35b", "7-1484-4", "7-1484-4b", "8.L2006a", "S10-token-security-6"],
  // Without an expiration a continuous token is a SHOULD fail (Core 1484). The refresh-issued token is the S10-token-security-6 record.
  "AS-35": ["AS-35", "AS-35b", "7-1484-4", "7-1484-4b", "8.L2006a", "S10-token-security-6"],
  "AS-10": ["8.L2000a"],
  // Omitting grant_id from introspection is a shape defect the member records decide; it is not a token bound to another grant, so the AS-9 binding case stays Not verified (Core 2028, 2522).
  "AS-9": ["8.L1999a", "8.L2028a"],
  "8.L1995a": ["8.L1995a"],
  // A missing or malformed member fails its own record and, for the authorization details, the refresh result (AS-32).
  // It does not fail the AS-9 binding case: only a token positively resolved to another grant or client does (Core 2028, 2522).
  "8.L1996a": ["8.L1996a"],
  "8.L1998a": ["8.L1998a"],
  // Bindings are judged on the resource server's channel only; the client channel is AS-18b.
  "8.L2002a": ["8.L2002a", "8.L2006a"],
  // The owner's bindings are a separate observation; a missing one fails its record and the complete-context record.
  "8.L2002b": ["8.L2002b", "8.L2006a"],
  "8.L2001a": ["8.L2001a", "8.L2006a", "AS-32"],
  // A grant that lost members is also not the complete client-visible grant 8.L2001a now requires (Core 2001).
  "8.L2028a": ["8.L2028a", "8.L2001a", "8.L2006a", "AS-32"],
  // Core 2014 repeats Core 2534: the one client-channel observation judges both records.
  "AS-18b": ["AS-18b", "8.3-18"],
  // Introspection that reports a revoked self-contained token active breaks every case that revokes and then introspects.
  "S10-token-security-3": [
    "AS-8",
    "S10-revocation-20",
    "AS-10",
    "AS-20",
    "S10-token-security-6",
    "S10-token-security-13",
    "S10-token-security-16",
    "S10-token-security-17",
    "AS-44c/token-family-expiry-yields-no-token",
    "S10-token-security-3",
    "P8-1",
    "P5-3",
    "S10-revocation-4",
    "S10-revocation-5",
    "P4-5",
    "P5-4",
    "S10-revocation-4/token-family-refresh-revocation-ends-family-tokens@AS-25",
    "AS-44c/token-family-owner-ending-yields-no-token",
  ],
  "S10-token-security-7": ["S10-token-security-7"],
  // The introspection response without an expiry is also not the complete context the RS enforces from (Core 2006).
  "S10-token-security-8": ["S10-token-security-8", "8.L2006a"],
  // The token still reports its expiration through introspection, so it has a finite expiration (AS-35, Core 1484 and 2551
  // hold); only the response's missing expires_in (S10-token-security-9) and its disagreement with exp (-7) fail.
  "S10-token-security-9": ["S10-token-security-6", "S10-token-security-7", "S10-token-security-9", "8.L2000b"],
  // The superseded refresh token stays current, so a public client's revocation of it is honored and records a disposition.
  "S10-token-security-13": ["AS-20", "S10-token-security-13", "P4-5"],
  // P5-3 refreshes the sibling credential after revoking one access token; this fault breaks that refresh.
  "S10-token-security-15": ["S10-token-security-15", "P4-5", "P5-3"],
  "S10-token-security-16": [
    "AS-20",
    "S10-token-security-6",
    "S10-token-security-13",
    "S10-token-security-16",
    "S10-token-security-17",
    "P8-1",
  ],
  "S10-token-security-17": [
    "AS-20",
    "S10-token-security-6",
    "S10-token-security-13",
    "S10-token-security-16",
    "S10-token-security-17",
    "P8-1",
  ],
};

/**
 * Records outside a fault's own record set whose oracle truly judges the same fact, so the fault must fail them too.
 * Each names one record; the stand-in change is a real violation of that record's own duty.
 */
const OVERLAPS: Partial<Record<TokenLifecycleFault, readonly string[]>> = {
  // The fault violates both the retired-query protection and the direct current-authentication requirement.
  "7-1714-3": ["AS-39", "7-1714-0"],
  // A later attempt that moves the first ending also moves the ending that a recorded disposition and a retry must preserve.
  "7-1731-0": ["P4-8", "S10-revocation-12a", "S10-revocation-12b"],
  "AS-47": ["7-1808-0"], // The same unauthorized recovery refresh token violates the exact Core response.
  "D3-3": ["AS-47", "7-1808-0"], // Data-access detail violates both lifecycle-only response duties.
  "S10-revocation-12b": ["7-1746-3"], // A repeated request replaces the effective instruction.
  "7-1748-6": ["7-1746-3"], // A pre-write reply omits the instruction that must be returned.
  // 7-1739-0 judges every request-level failure the case provokes (23b4c66995): malformed, failed client authentication
  // and the disabled token. Each of these faults breaks one of those answers, so it is also a violation of 7-1739-0.
  "7-1739-1": ["7-1739-0"],
  "D3-1": ["7-1739-0"],
  // AS-35b counts a stated expires_in as a finite expiration only when the token's introspected exp agrees with it.
  "S10-token-security-7": ["AS-35b"],
};

/** The case ids a seeded fault must fail: its own records, the records it is named for, and its asserted overlaps. */
export function expectedFailingCaseIds(fault: string, cases: readonly FamilyCase<"tokens">[]): string[] {
  const named = namedFor(fault);
  const overlaps = OVERLAPS[fault as TokenLifecycleFault] ?? [];
  const ownRecord = (testCase: FamilyCase<"tokens">, id: string) =>
    named
      ? named.includes(id) || named.includes(testCase.caseId) || named.includes(`${testCase.caseId}@${id}`)
      : !((fault === "AS-44i" && id === "7.23-34") || fault === "AS-10" || fault === "AS-35");
  return cases
    .filter((testCase) => cites(testCase, fault) || testCase.requirements.some(({ id }) => overlaps.includes(id)))
    .flatMap((testCase) =>
      familyPlanItems(testCase).filter(
        ({ requirement }) =>
          overlaps.includes(requirement.id) || (cites(testCase, fault) && ownRecord(testCase, requirement.id))
      )
    )
    .map(({ caseId }) => caseId)
    .sort((a, b) => a.localeCompare(b));
}

/**
 * Records a fault leaves Not verified because it breaks a step they depend on: the stand-in refuses the lifecycle
 * query they ask (AS-39), or never records the ending or instruction they start from. The prefix names the case or record.
 */
const RACE_PROBE = "S10-token-security-14/token-family-refresh-races-family-revocation";
const LEFT_OPEN: Partial<Record<TokenLifecycleFault, readonly string[]>> = {
  "7-1748-6": ["7-1714-0/"], // A stale write echo hides the positive authenticated disposition control.
  "AS-25": ["AS-25/token-family-retired-refresh-disposition-after-interruption@S10-revocation-12b"],
  "AS-39": ["S10-revocation-4/", "S10-revocation-5/", "P4-5/"],
  // The refresh and revocation probe first confirms that an acknowledged revocation ends the family's first token; a fault
  // that breaks that, or the revocation endpoint, leaves it open and names the revocation records as the failure.
  "AS-8": [RACE_PROBE],
  "S10-token-security-3": [RACE_PROBE],
  "S10-revocation-4": [RACE_PROBE],
  // The recovery case first confirms the disabled token is refused with 401 invalid_token; D3-1 breaks that refusal, so the case is not run.
  "D3-1": ["7-1717-0/token-family-recovery-open-after-token-disable"],
  "P5-2": ["AS-25/"],
  "P8-3": ["AS-40/"],
  "S10-revocation-9": ["AS-25/", RACE_PROBE],
  "S10-revocation-10": ["AS-8/", "AS-25/", "AS-40/", "S10-revocation-19/", "RS-19/", RACE_PROBE],
  // A single-use response carrying a refresh credential leaves P5-4's no-family premise unobserved.
  "AS-20": ["S10-revocation-5/token-family-access-revocation-scope@P5-4"],
};

/** A fault run may leave a record passing, failing, or unjudged for the reasons the tables above give; nothing else. */
export function isAllowedFaultOutcome(result: LegacyAssertionResult, fault: string): boolean {
  return (
    result.outcome === "pass" ||
    result.outcome === "fail" ||
    (([...UNVERIFIED_PREFIXES, "AS-35/", "AS-20/"].some((prefix) => result.caseId.startsWith(prefix)) ||
      UNVERIFIED_RECORDS.includes(result.caseId)) &&
      result.outcome === "not-verified") ||
    // Without a boolean active member, every case that starts from an active token is not verified, with its missing input named.
    (fault === "8.L1995a" && result.outcome === "not-verified") ||
    (OPEN_UNDER_FAULT.includes(result.caseId as (typeof OPEN_UNDER_FAULT)[number]) && result.outcome === "not-verified") ||
    (UNJUDGED_BY_DESIGN.includes(result.caseId) && result.outcome === "not-verified") ||
    (result.outcome === "not-verified" &&
      (LEFT_OPEN[fault as TokenLifecycleFault] ?? []).some((prefix) => result.caseId.startsWith(prefix))) ||
    (NOT_APPLICABLE_IN_CLEAN_RUN.includes(result.caseId) && result.outcome === "not-applicable")
  );
}
