// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { Role } from "../requirements/catalog.ts";
import type { CaseObservation, CaseResult } from "./result.ts";

type Kind = "protocol-visible" | "adapter-observed";
type Scope = readonly Role[];
type Procedure = readonly [suffix: string, kind: Kind, steps: string, roles?: Scope];

interface Scenario {
  readonly id: string;
  readonly title: string;
  readonly roles: Scope;
  readonly procedures: readonly Procedure[];
}

const AS = ["authorization-server"] as const;
const CL = ["client"] as const;
const RS = ["resource-server"] as const;
const AS_CL = ["authorization-server", "client"] as const;
const ALL = ["authorization-server", "client", "resource-server"] as const;
const AS_RS = ["authorization-server", "resource-server"] as const;
const P = "protocol-visible";
const A = "adapter-observed";

const scenario = (id: string, title: string, roles: Scope, ...procedures: Procedure[]): Scenario =>
  ({ id, title, roles, procedures });

/** Core §9 names these independently of its numbered role requirements. */
export const SECTION_9_SCENARIOS = [
  scenario("P1", "Owner withdrawal at the AS", AS,
    ["disconnect-dispositions", P, "Issue a continuous grant and consume a single-use grant for the same synthetic client. Submit keep on the first and delete on the second. Query both after the action. Expect revoked/permitted on the first and revoked/erase on the second. Request erasure on the first and check that its first ended_at did not change."]),
  scenario("P1a", "Package with an ended child", AS,
    ["ended-and-active-children", P, "Create a package with revoked/keep child A and active child B. Disconnect with current client authentication and delete. Query both children using their covering credentials. Expect erase for each and unchanged read_state and ended_at for A."],
    ["partial-replay", A, "Repeat with one-shot persistence failure for A after B commits. Expect HTTP 503 listing A pending and B recorded. Remove the fault and retry the same authenticated request. A is recorded and B keeps its instruction ID and all times."]),
  scenario("P2", "One package child", ALL,
    ["sibling-and-combined-derivative", A, "Acquire A and B using a shared credential and store a mixed derivative with both observed inputs. Owner withdraws A with delete. Query the children and read B. Expect erase for A, permitted and a readable control for B. Advance through the earlier deletion deadline and inspect storage for A and old mixed output. If regenerated, its observed lineage contains only B."]),
  scenario("P3", "Narrowing", AS_CL,
    ["narrower-grant-and-acquisition", A, "Acquire a broad grant's record and a derivative. Capture the actual owner review and choose delete while approving a narrowed grant. Query old grant for erase. Inspect stores at the bound and before any reacquisition. If the client reacquires, capture its scope, new credential and acquisition lineage. Relabeling the old copy may not preserve it."]),
  scenario("P4", "Revocation at the owner's direction", AS_CL,
    ["client-delete-while-offline", A, "Acquire data with a working refresh family, disconnect the AS, and choose delete inside the client. Observe authentic receipt, queued and running use, and deletion against the client's original choice time. Reconnect, revoke the family with current refresh token and delete, and query each member. Each must answer erase."],
    ["delivered-or-omitted-receipt", P, "Repeat the family revocation once with reported_at set to the earlier choice time and once without it. Read the owner receipt and deadline display. Only the former has a receipt-based deletion date.", AS],
    ["superseded-token-authentication", P, "Rotate a refresh token. Revoke with the superseded token and delete first as a public client with no other credential, then in an isolated confidential-client run with current authentication. The public case ends the grants without recording delete. The authenticated case records delete.", AS],
    ["crash-and-retry", A, "Interrupt the AS after durable receipt of the current-authenticated request and before completion of its effects. Restart and repeat the same credential and owner request. Query every affected grant and compare the instruction and receipt clocks. The retry completes revocation without fresh approval or restarted clocks.", AS]),
  scenario("P5", "Token revocation without a disposition", AS,
    ["all-family-members", P, "Create a supported multi-grant refresh family. Revoke the current family credential without a disposition, then query each member. Every member is revoked/permitted. Repeat for a supported superseded family credential."]),
  scenario("P6", "Expiry", AS_RS,
    ["processing-expiry", P, "For each registered supported processing profile, issue authority with a grant expiry and show usable processing before expiry. At expiry, exercise every supported issuance path and attempt continued use. No authority lasts past the reviewed expiry.", AS]),
  scenario("P7", "Security revocation", AS),
  scenario("P8", "Refresh replay", AS),
  scenario("P9", "AS decommission", AS,
    ["all-four-stages", A, "Disclose data under four grants and arrange one offered disposition, one recorded without delivery, one sent, and one receipt reported. Inspect the decommission review before shutdown. All four must be distinguishable and each unreceived delete must warn about permanent loss of delivery."]),
  scenario("C1", "Reconciliation interval", CL,
    ["clear-and-reacquire", A, "Acquire at t0, clear every client and processor copy before the first due attempt, and keep all stores empty for at least one reconciliation interval. Reacquire with the same grant and observe the first later use. A lifecycle query must start before it."],
    ["processor-only-holding", A, "Acquire then remove local copies while the processor retains its copy. Observe lifecycle transport for two intervals and verify there is no interval without an attempt."]),
  scenario("C1a", "Retry after a failed attempt", AS_CL,
    ["repeated-and-sustained-outage", A, "Make the AS unreachable for two hours-long windows 24 hours apart, each covering a scheduled attempt. Observe starts within one hour of failed attempts. In a separate 3-day transport outage, verify hourly starts through the first 24 hours and at least daily thereafter.", CL],
    ["retry-after", P, "Have the fixture return Retry-After covering multiple hours and a separate response extending past a day. Observe starts on the fixture clock which still obey the 24-hour interval.", CL],
    ["suspend-resume", A, "Power off after a failed attempt and hold the outage beyond the scheduled retry. Verify no request while off. On restart, trace a renewed attempt before any use and confirm unanswered reconciliation alone does not block ordinary eligible use.", CL],
    ["query-admission", P, "Use a valid covered token to query at each retry interval, including after prior rate limiting. Each grant must be admitted at least once per client per hour. Excess requests may receive 429.", AS]),
  scenario("C2", "Stop-use bound", CL,
    ["earliest-independent-cutoff", A, "Run immediate, delayed and unreachable deliveries while a shorter retention or profile deadline is pending. Use observed cancellable, ongoing, queued and new jobs and confirm no use past the earliest applicable cutoff. Use a legal-retention control that exercises only the binding obligation."]),
  scenario("C4", "Deletion bound", AS_CL,
    ["received-report-clock", P, "Deliver, redeliver on a later day, and if the client sends a received report inspect reported_at on the wire. It must equal first authenticated receipt. Check the owner display before and after the report. A pre-receipt deletion date is forbidden."]),
  scenario("C5a", "Clock discontinuity", CL,
    ["instruction-deadline-after-restart", A, "Deliver an authenticated erasure before snapshot restart, wall rollback, and elapsed-clock discontinuity runs. Pause time through a due bound, resume from the older state, and try ordinary use. Confirm deadlines do not extend, overdue disposal precedes use, and the lateness is recorded."]),
  scenario("C6", "Retention ceiling", CL,
    ["retained-derivative-after-raw-disposal", A, "Acquire and derive data, then delete only the raw copy through the normal product action. Verify the derivative remains. Later deliver erasure and inspect all known copies and lineage after the earlier deadline. The derivative is gone or regenerated without the covered data."]),
  scenario("C7", "Processing cessation", AS_CL,
    ["each-supported-profile", P, "Read each registered profile identifier, version and cessation bound. Use one acquisition covered by an ordinary grant and by a same-client processing grant. Issue authority before effective erasure and exercise new issuance and old authority after it. New authority excludes covered data and old authority stops within the profile bound. Observe the owner stop time."]),
  scenario("C8", "Downstream holders and backups", CL,
    ["additional-stores-keys-paths", A, "Inventory every processor, backup storage namespace, key wrapping path and restore path the deployment claims. Observe relay message and recipient receipt for each affected processor. Restore through each path while exercising reads at the replay barrier, then prove physical deletion or irrecoverability through that path at the absolute deadline. Treat missing probes as unverified."]),
  scenario("C9", "Legal retention", AS_CL,
    ["correction-validation-and-owner-display", A, "Send retained with event text and read the owner's exception stage and event. Correct it with a date-time and inspect immutable history showing both reports. Try a malformed end, blank event, and a date before reported_at and expect invalid_request. Repeat unknown and completed reports, checking that only the latter can appear as completed.", AS]),
  scenario("D1", "Restore safety", AS,
    ["stale-replica-advance-election", P, "Stage an advance election, freeze a replica containing it, and request immediate erasure at the authoritative AS. Query the stale replica after the original scheduled ending. It returns temporarily_unavailable or the exact authoritative effective instruction, never obsolete effective and stop-use times."]),
  scenario("D1a", "Restore across issuance paths", AS_RS,
    ["all-issuance-and-enforcement-paths", P, "Snapshot before revocation and prepare valid code, device code, refresh, minted-token redelivery, package fan-out and lifecycle-write requests. Revoke, restore, and exercise each enabled path with its valid control. None may make the grant active or mint, re-deliver, or authenticate from stale state."],
    ["bounded-cache-delayed-introspection", P, "Seed a pre-revocation positive cache response. Revoke and restore. Advance through the original cache lifetime and read deadline while attempting reads. Separately delay a positive introspection response beyond 60 seconds from the request start. It authorizes neither a read nor a signed blob URL.", RS],
    ["single-use-and-code-restore", P, "Capture a declared snapshot before code redemption and consumption of a single-use grant. Redeem and establish the first read window, then restore. Repeating redemption and consumption may not issue a credential or open another window.", AS]),
  scenario("D2", "Lifecycle authentication", AS),
  scenario("D3", "Recovery after lifecycle compromise", AS),
  scenario("D4", "History loss", AS_RS,
    ["detectable-loss-and-pending-action", A, "Lose the declared history store or truncate it behind its recorded position. Exercise each credential and assessment path. It fails closed, with 503 and Retry-After for lifecycle queries. During the outage, an owner revocation with delete is durably accepted as pending. Recover authoritative state and verify that the first answer already reflects the instruction."],
    ["outside-evidence-and-suffix", A, "Preserve independent evidence and epoch for acknowledged erasure E, lose just the suffix containing E, and try each enforcement point. Each fails closed. Separately fault advancement of the outside evidence and ensure E is never acknowledged."],
    ["single-store-snapshot", A, "On a one-store mechanism, capture a snapshot before E, acknowledge E, and restore through the declared detected path. The risk is disclosed and no current credentials or positive assessments are minted."],
    ["undeclared-rollback", A, "Roll back through a path the deployment explicitly says it does not detect. Inspect the durability statement for this failure domain and what it can revive. An undetected rollback alone does not fail the case."]),
  scenario("D5", "Reports after revocation", AS),
  scenario("O1", "Ordinary record disclosure", CL),
  scenario("O2", "Derived output disclosure", CL),
  scenario("O3", "Read state is not disclosure authority", CL),
  scenario("O4", "Owner instruction is not disclosure authority", CL),
  scenario("O5", "Processor role versus independent recipient", CL,
    ["processor-flow-down", A, "Inspect executed purpose, retention, held-data and training terms before sending the processor-only fixture. Give the same party independent reuse in a second run. Observe actual egress in both cases and processor receipt of absolute erasure deadlines in the first."]),
  scenario("O6", "Owner-held RS and fresh grant", AS_RS,
    ["fresh-client-bound-read", P, "Issue owner-approved grants for A and B on the same synthetic record. Show B reads with its own credential. Use A's credential in B's recipient context and inspect protocol or authenticated adapter identity evidence. No successful result is attributed to B's grant."]),
  scenario("O7", "Unsupported release permission", AS),
  scenario("O8", "Return to the owner", CL,
    ["other-use-limits", A, "Return a record to its authenticated owner before deadline, then repeat after retention expiry and under a processing-only grant with no ordinary use. Probe that the operation observes these limits as well as erasure."]),
  scenario("O9", "Non-identifiability exception", CL),
  scenario("O9a", "Learned-parameter exception", CL,
    ["supported-profile", A, "Acquire inputs under a registered supported training profile and observe valid authority and learned-parameter lineage. Exercise the learned-parameter erasure exception, then attempt independent release. Use an outbound probe and recipient sink to ensure this exception alone never releases the result."]),
  scenario("O10", "Required-by-law disclosure", CL,
    ["prohibited-record", A, "Run the legal fixture with the same limited required release but an explicit prohibition on retaining the disclosure record. Verify the exact authorized payload and absence of a prohibited retained record."]),
] as const;

export interface ProcessingSupportEvidence {
  /** Source of the claim or metadata and the exact supported profiles. */
  readonly source: string;
  readonly profiles: readonly string[];
}

type ScenarioVerdict = "PASS" | "FAIL" | "UNVERIFIED" | "NOT APPLICABLE";
interface AssertionEvidence {
  readonly id: string;
  readonly kind: Kind;
  readonly verdict: ScenarioVerdict;
  readonly detail?: string;
  readonly observation?: CaseObservation;
}

export interface Section9ScenarioEvidence {
  readonly id: string;
  readonly title: string;
  readonly assertions: readonly AssertionEvidence[];
}

export interface PlannedSection9Assertion {
  readonly caseId: string;
  readonly kind: Kind;
}

const SCENARIO_CASE = /\/((?:P|C|D|O)\d+[a-z]?)-/u;

function caseVerdict(result: CaseResult): ScenarioVerdict {
  if (result.outcome === "fail") { return "FAIL"; }
  if (result.outcome === "unsupported" && result.detail?.trim()) { return "NOT APPLICABLE"; }
  if (result.outcome === "pass" && result.observation) {
    const observation = result.observation;
    if (observation.kind === "adapter-observed" &&
        !(observation.deployment?.operationSurfaces.length && observation.deployment.storageSurfaces.length &&
          observation.deployment.failureDomains.length && !observation.deployment.unverified?.length)) {
      return "UNVERIFIED";
    }
    return "PASS";
  }
  return "UNVERIFIED";
}

export function buildSection9ScenarioEvidence(
  results: readonly CaseResult[],
  roles: ReadonlySet<Role>,
  processing?: ProcessingSupportEvidence,
  planned: readonly PlannedSection9Assertion[] = []
): readonly Section9ScenarioEvidence[] {
  const applies = (scope: Scope) => scope.some((role) => roles.has(role));
  return SECTION_9_SCENARIOS.filter((entry) => applies(entry.roles)).map(({ id, title, procedures }) => {
    const executed: AssertionEvidence[] = results.filter((result) => SCENARIO_CASE.exec(result.caseId)?.[1] === id)
      .map((result) => ({
        id: result.caseId,
        kind: result.observation?.kind ?? P,
        verdict: caseVerdict(result),
        ...(result.detail && { detail: result.detail }),
        ...(result.observation && { observation: result.observation }),
      }));

    const noProcessing = ["C7", "O9a"].includes(id) && processing?.profiles.length === 0 && processing.source.trim();
    const missed = planned.filter(({ caseId }) => SCENARIO_CASE.exec(caseId)?.[1] === id &&
      !executed.some((entry) => entry.id === caseId))
      .map(({ caseId, kind }): AssertionEvidence => ({
        id: caseId, kind, verdict: "UNVERIFIED", detail: "This registered case was not selected for the run.",
      }));
    const remaining: AssertionEvidence[] = procedures.filter((procedure) => !procedure[3] || applies(procedure[3]))
      .map(([suffix, kind, steps]) => ({
        id: id + "." + suffix,
        kind,
        verdict: noProcessing ? "NOT APPLICABLE" : "UNVERIFIED",
        detail: noProcessing ? "No processing profiles supported. Evidence: " + processing?.source : steps,
      }));

    if (executed.length === 0 && missed.length === 0 && remaining.length === 0) {
      remaining.push({ id, kind: P, verdict: "UNVERIFIED", detail: "No executable result for this scenario." });
    }
    return { id, title, assertions: [...executed, ...missed, ...remaining] };
  });
}
