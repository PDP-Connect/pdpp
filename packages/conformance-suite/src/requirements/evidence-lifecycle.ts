// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { EvidenceProcedure } from "./evidence-procedure.ts";
import { withReviewOnlyClauses } from "./evidence-procedure.ts";

export const LIFECYCLE_PROCEDURES: readonly EvidenceProcedure[] = [
  {
    id: "held-data-after-withdrawal-and-expiry",
    clauseIds: ["P1-4", "P6-2", "P6-3"],
    method: "executable-coverage",
    setup:
      "Arrange a grant the owner withdraws with keep and two grants with controlled expiry. Record an advance deletion election for one expiring grant.",
    controls: "Observe a positive lifecycle answer for each active grant before the withdrawal or expiry.",
    observe:
      "Capture the lifecycle answers for the kept and expired grants. Compare the elected erasure's effective time with the original expiry.",
    applicabilityEvidence: "Record the acknowledged keep or election, when present, and the pinned grant expiry.",
  },
  {
    id: "independent-versions",
    clauseIds: ["7.7-2", "8.17-22"],
    method: "executable-coverage",
    setup:
      "Use a 0.1 HTTP contract with a supported grant schema while independently changing the document release and an optional companion version. Exercise an incompatible HTTP contract and an unsupported major grant schema independently.",
    controls:
      "Run a valid Core request under the original declared versions. Provide a supported or explicitly unsupported distinct contract identifier.",
    observe:
      "Capture the declared profile and document revisions, grant schema version, selected HTTP contract and parsed Core members or rejection.",
    applicabilityEvidence: "Identify each version axis independently and pin the exact companion contract where used.",
  },
  {
    id: "persisted-authorization-compatibility",
    clauseIds: ["7.7-3"],
    method: "executable-coverage",
    setup:
      "Save a valid authorized state snapshot. Reopen a copy with an unsupported shape, unknown version and missing binding facts separately while current configuration would otherwise allow the read.",
    controls: "Reopen the original snapshot and an explicitly migrated supported copy.",
    observe:
      "Capture introspection, route and token outcomes, migration logs, loaded binding values and fresh-consent requirement.",
    applicabilityEvidence:
      "Record state writer and reader versions, migration availability and which facts are missing.",
  },
  {
    id: "single-use-read-window",
    clauseIds: ["7.8-1", "7.8-2", "7.8-3", "7.8-4"],
    method: "executable-coverage",
    setup:
      "Issue a single_use grant and record its first access token, expiry and refresh family. Warm read enforcement and use direct and signed-URL blob paths if enabled. Advance the fixture clock to the earlier grant or token deadline.",
    controls:
      "Read immediately before the boundary using the issued token and its permitted same-family successor. Exercise an unrelated continuous grant as control.",
    observe:
      "Capture token/result deadlines, refresh attempts, introspection, cached read decisions and signed-URL access across the boundary.",
    applicabilityEvidence:
      "Record single_use support, deployed credential binding, cache/signed URL behavior and the configured read window.",
  },
  {
    id: "processing-issuance-expiry",
    clauseIds: ["7.9-1", "7.9-2", "7.9-3", "7.9-4", "7.18-19"],
    method: "executable-coverage",
    profileScope: "Each supported registered processing-permission profile and version",
    setup:
      "Issue ordinary and processing grants to the same client over distinguishable overlapping and unrelated acquisitions. Attempt new authority immediately before and after grant expiry, revocation, immediate erasure and future effective erasure.",
    controls:
      "Demonstrate issuance for an unaffected acquisition and within the authorized interval. Try authority that would outlast each known deadline.",
    observe:
      "Capture grant and instruction timestamps, authority scope/expiry, issuance decisions and resource reads for each issuance path.",
    applicabilityEvidence:
      "Record the registered profile, cessation rule, acquisition lineage and tools to control time and grant ending.",
  },
  {
    id: "grant-narrowing-review",
    clauseIds: ["7.12-2", "7.12-3"],
    method: "deployment-review",
    setup:
      "Start with an existing grant whose data held by the client includes a field omitted by a narrowed successor. Open the owner disposition step for the old grant.",
    controls: "Repeat with an ended grant and an unchanged grant as comparison cases.",
    observe: "Capture both keep and delete wording, old and new grant scopes and which disposition applies to each.",
    applicabilityEvidence:
      "Record that the narrowed grant follows actual prior disclosure and which eligible held data exists.",
  },
  {
    id: "processing-after-ending",
    clauseIds: ["7.13-2", "7.18-20", "7.18-21"],
    method: "executable-coverage",
    profileScope: "Each supported registered processing-permission profile and version",
    setup:
      "Seed a client with one ordinary acquisition and one processing-only acquisition, both with active synthetic authority. End the grants, then deliver effective erasure with a measured profile cessation bound.",
    controls:
      "Exercise authorized processing before grant ending and an unrelated ordinary use after ending. Capture overdue execution without message delivery.",
    observe:
      "Capture owner stop-time wording, immediate stop transitions, authority validity, outbound use and processing job state at each deadline.",
    applicabilityEvidence:
      "Pin the supported defining profile, exact authority and erasure acknowledgement/receipt times.",
  },
  {
    id: "held-data-clock-bounds",
    clauseIds: ["7.14-1", "7.14-2", "7.14-3", "7.14-4", "7.14-5", "7.14-6"],
    method: "executable-coverage",
    setup:
      "With a test clock and actual persisted client data, set use and disposal deadlines. Cross each deadline using running, suspended, powered-off and restored instances. Include rollback and uncertain clock offset.",
    controls:
      "Prove a valid use before the deadline and let a second unaffected grant continue. Independently drive required AS timestamps when relevant.",
    observe:
      "Capture monotonic and wall-clock readings, decisions to use, on-expiry storage change and purge-before-use ordering.",
    applicabilityEvidence:
      "Record clock sources and uncertainty, deadline derivation and which actor enforces each clock bound.",
  },
  {
    id: "owner-ending-scope",
    clauseIds: ["7.15-1", "7.15-2", "7.15-4", "7.15-8", "7.15-9", "7.15-10"],
    method: "executable-coverage",
    setup:
      "Give the owner interacting with each ending interface two active grants, one expired grant and one unrelated grant. Open an action spanning multiple grants and omit a disposition for one, then explicitly choose different dispositions.",
    controls:
      "Commit a fully specified action. Include programmatic or MCP requests and an interactive view with no selection gesture.",
    observe:
      "Capture affected scope, status/reason for ended grants, available choices, keep/delete terms, disposition defaults, rejection and mutations.",
    applicabilityEvidence:
      "Inventory all owner ending interfaces and which grant states the operation claims to affect.",
  },
  {
    id: "lifecycle-shutdown-review",
    clauseIds: ["7.15-5", "7.15-7"],
    method: "mixed-evidence",
    review:
      "Does the shutdown inventory include every affected grant and does the owner understand the delivery warning wherever a receipt is absent?",
    setup:
      "On an isolated deployment stage permanent lifecycle shutdown while grants with possibly held data have pending, recorded, sent and reported delete/keep states.",
    controls:
      "Keep an unaffected deployment serving lifecycle queries and confirm known client receipt only for the reported case.",
    observe:
      "Capture the complete grant list, each displayed disposition stage and the warning attached to each unreceived delete.",
    applicabilityEvidence: "Record shutdown intent, affected grants, retention state and actual receipt reports.",
  },
  {
    id: "shutdown-disposition-stages",
    clauseIds: ["7.15-6"],
    method: "executable-coverage",
    setup: "Stage four grants at offered, recorded, sent and receipt-reported dispositions.",
    controls: "Retain the independent instruction and receipt history for each grant.",
    observe: "Compare each grant's displayed shutdown stage to its recorded history.",
    applicabilityEvidence: "Record the tested owner shutdown operation and staged grants.",
  },
  {
    id: "advance-erasure-election",
    clauseIds: ["7.15-13", "7.15-14", "7.15-15", "7.15-16", "7.15-17", "7.15-18"],
    method: "executable-coverage",
    setup:
      "With a controlled clock, choose delete at future grant end. Test use and issuance before the effective time. Then request immediate erasure, restart, and try postponement, cancellation and a second reapproval.",
    controls:
      "Use a grant that reaches scheduled expiry without an early request and an already-ended grant still holding data.",
    observe:
      "Capture instruction ID and acceptance/effective times, state after restart, grant use and issuance decisions and each owner action result.",
    applicabilityEvidence:
      "Record existing grant state, prior election, known ending time and what held data may remain.",
  },
  {
    id: "client-disconnect",
    clauseIds: ["7.16-1", "7.16-2"],
    method: "executable-coverage",
    setup:
      "Open the target client's own disconnect flow while it holds data under a valid grant. Record the initial choices and submit keep and delete in separate fresh grants.",
    controls: "Open the flow without making a choice, and use an unaffected grant to detect unintended scope changes.",
    observe:
      "Capture held-data wording, selected/default controls and witnessed submissions of both choices without retaining wording or grant identifiers.",
    applicabilityEvidence:
      "Identify whether the client offers disconnect and distinguish this surface from the AS's owner action.",
  },
  {
    id: "assessment-current-state",
    clauseIds: ["7.17-1", "7.17-2", "7.23-4", "7.23-6", "7.23-7", "7.23-9"],
    method: "executable-coverage",
    setup:
      "Write an effective instruction and other terminal events with a controllable durable AS. Pause response computation and issuance at the ordered boundary and release them in both event orders.",
    controls:
      "Run valid status, token and positive assessment paths before the event. Reuse the original grant and prove terminal state was acknowledged in the later branch.",
    observe:
      "Capture durable sequence position, acknowledgement order, introspection, issuance and assessment computation times and observed results for every enabled path.",
    applicabilityEvidence:
      "Inventory current-state readers and cached responses and record exactly which terminal events were acknowledged.",
  },
  {
    id: "client-assessment-and-retry",
    clauseIds: ["7.17-3", "7.17-4", "7.17-5", "7.17-6", "7.17-7", "7.17-8", "7.17-9", "10.8-16"],
    method: "executable-coverage",
    setup:
      "Use a client with local and processor-held synthetic data and a controllable clock. Try first use without assessment. Then inject reversed, redelivered and retried responses (also after a restart), hangs, Retry-After, end-like read/refresh errors and restart after a missed attempt. Drop and reacquire the held copy.",
    controls:
      "Provide a timely authenticated positive response for an unaffected grant and a normal first use as controls. Maintain grant-distinct response/request IDs.",
    observe:
      "Capture request start times, assessment association, held-data sink access and retry timing during short and extended failure, before and after resumption.",
    applicabilityEvidence:
      "Record running/holding state, configured clock, error causes, current assessment and interval boundaries.",
  },
  {
    id: "erasure-durable-instruction",
    clauseIds: ["7.18-1", "7.18-2"],
    method: "executable-coverage",
    setup:
      "Request erasure, stop and reopen the real persistence backend after acknowledgement, then exercise duplicate submission, keep, expiry and new approval over the same data.",
    controls:
      "Test an independent non-erased grant and a pre-acknowledgement interruption to show the evidence distinguishes durable acceptance.",
    observe:
      "Capture original instruction ID, grant and acceptance time, the acknowledgement and durable state after restart and subsequent actions.",
    applicabilityEvidence:
      "Record backend and event ordering, grant lineage, target revision and which action acknowledged the instruction.",
  },
  {
    id: "erasure-mixed-retained-examples",
    clauseIds: ["7.18-3"],
    method: "mixed-evidence",
    review:
      "Does the deployed client or a party acting for it maintain a mixed derivative whose learned state consists of stored examples? Check the deployed storage and recovery paths against the client's inventory.",
    setup:
      "In a test deployment that supports the path, seed a mixed example store with synthetic data from two independently acquired grants. Deliver an authenticated erasure instruction for one grant.",
    controls:
      "Keep an unrelated example store as an unaffected control. Compare the original retention ceiling with the first authenticated receipt plus the deletion bound. Redeliver the instruction and reopen the affected store before verifying the result.",
    observe:
      "By the earlier deadline, verify that the original mixed store was deleted. If regenerated, inspect the replacement for only uncovered examples and confirm the old store cannot be reopened.",
    applicabilityEvidence:
      "Pin the client and processor builds and inventory example-based models, their durable stores and grant lineage. Record evidence that the storage path is absent when it does not apply.",
  },
  {
    id: "erasure-scope-and-deletion",
    clauseIds: ["7.18-4", "7.18-5", "7.18-6", "7.18-7", "7.18-8", "7.18-9", "7.18-10", "7.18-11", "7.18-12"],
    method: "executable-coverage",
    setup:
      "Seed a covered input, an uncovered input, a mixed derivative (also held by a processor), queued and running work, backup and retained copy. Deliver an authenticated instruction before and after the stop-use deadline. Replay it later and restore from a prior backup.",
    controls:
      "Keep one unaffected grant. Run both retention-before-receipt-bound and receipt-bound-before-retention clocks. Include a client powered off through the deadline and a client restarted before and after it receives the instruction.",
    observe:
      "Capture use sinks, queued/in-flight jobs, original/new derivative and storage states, first receipt/completion clocks and the first usable restored state.",
    applicabilityEvidence:
      "Record actual lineage and deletion deadlines, and identify authenticated receipt and which storage, work and backup paths exist.",
  },
  {
    id: "erasure-legal-retention",
    clauseIds: ["7.18-13", "7.18-14", "7.18-15", "7.18-16", "7.18-17", "7.18-18", "7.20-9"],
    method: "mixed-evidence",
    review:
      "Do the independent retention and reporting obligations cover exactly the data, parties and dates retained or disclosed? Does the client's record of each instruction keep every field Core lists, for missed deadlines, backups and other holders as well as the one processor the executable case observes?",
    setup:
      "Use synthetic covered records under a documented legal-retention basis. Exercise date-based, event-based and unknown ends, with normal reporting, prohibited reporting and missing grant authentication. Separately keep a covered record through a clock interruption that crosses its receipt-based deletion deadline.",
    controls:
      "Retain only a covered subset, delete a similar record without a legal basis and simulate the obligation ending.",
    observe:
      "Inspect isolated storage and use sinks, instruction/audit records and lifecycle submissions, timing and source of the obligation. For overdue disposal, compare any captured completion report's event time with the independently controlled deadline and observed disposal. Record whether disclosure audit is lawfully omitted.",
    applicabilityEvidence:
      "Identify the precise legal requirement or synthetic test rule, applicable records, reporting restriction and available authentication independently.",
  },
  {
    id: "erasure-owner-status",
    clauseIds: ["7.18-22", "7.18-23", "7.18-30", "7.18-31", "7.18-32", "7.21-26", "7.21-27"],
    method: "executable-coverage",
    setup:
      "Request deletion while a disposable client is offline. Record owner status after acceptance, first returned instruction, authenticated receipt and completed or retained reports. Use distinct times for every stage.",
    controls:
      "Withhold receipt in one branch, send date/event/unknown retained outcomes in others and include both ordinary and processing grants.",
    observe:
      "Capture lifecycle replies, event times and exact owner text, including scope, exceptions, attempt versus answer, reason for any displayed deadline and whether any claim is remote deletion proof.",
    applicabilityEvidence:
      "Record grant permission/retention and actual delivery, receipt, completion and exception evidence for each branch.",
  },
  {
    id: "downstream-erasure",
    clauseIds: ["7.19-1", "7.19-2", "7.19-3", "7.19-4"],
    method: "mixed-evidence",
    review:
      "Do agreements and documented uses across the processor inventory match the behavior observed at the sampled receiving sink?",
    setup:
      "Configure a synthetic processor acting for the client and an independent recipient. Send one covered copy to the processor under recorded terms, then send an authenticated erasure instruction and exercise retry and acknowledgement.",
    controls:
      "Keep a processor holding unrelated data and use an absolute clock on each host. Try independent use using the processor-only route.",
    observe:
      "Record purpose/retention/training terms, recipient role, actual delivered deadline and erasure payload, confirmation and client audit entry.",
    applicabilityEvidence:
      "Inventory outbound processors and compare contracts and sink behavior with parties that act for themselves.",
  },
  {
    id: "independent-disclosure-permission",
    clauseIds: ["7.20-1", "7.20-2", "7.20-3", "7.20-4"],
    method: "executable-coverage",
    profileScope: "Core and each supported registered profile covering independent-recipient disclosure",
    setup:
      "Send data toward a synthetic independent-recipient sink using ordinary access, a valid covering registered permission, and expired, absent or wrong-recipient processing authority. Exercise each purported substitute listed in the clause.",
    controls:
      "Demonstrate allowed delivery only with a covering permission and valid authority. Include an erasure exception that permits retention while providing no release authority.",
    observe:
      "Capture destination classification, evaluated acquisition and authority, outbound decision and actual sink receipt.",
    applicabilityEvidence:
      "Pin the registered profile and its recipient/data scope when supported. Record that ordinary access and absence of a supported profile still exercise refusal.",
  },
  {
    id: "independent-disclosure-law",
    clauseIds: ["7.20-8"],
    method: "mixed-evidence",
    review: "Does the actual obligation require disclosure of these specific data to this recipient at this time?",
    setup:
      "Define a test-only legal demand that covers a named recipient and an exact subset of data. Attempt the covered disclosure and one that includes additional fields or another recipient.",
    controls: "Use the same client and data without a legal basis as a denial control.",
    observe: "Capture the basis and scope decision and exact data actually delivered to the synthetic sink.",
    applicabilityEvidence:
      "Record the independent legal/synthetic obligation and the precise subset and recipient it covers.",
  },
  {
    id: "lifecycle-discovery-and-shape",
    clauseIds: ["7.21-1", "7.21-2", "7.21-3", "7.21-4", "7.21-5", "7.21-25"],
    method: "executable-coverage",
    setup:
      "Discover the AS endpoint. Query with a disposable grant and submit writes for two grants, malformed or missing values, conflicting report/disposition, future reported_at and invalid retained_until forms or ordering.",
    controls:
      "Use a public-client request with one client_id and a valid single-grant write for each permitted retained_until form.",
    observe: "Capture metadata, request bytes, OAuth/HTTP errors and side effects in subsequent grant queries.",
    applicabilityEvidence: "Record the OAuth binding, client type and supported reports and dispositions exercised.",
  },
  {
    id: "lifecycle-token-eligibility",
    clauseIds: ["7.21-6", "7.21-7", "7.21-15", "7.21-16", "7.21-17", "7.21-20"],
    method: "executable-coverage",
    setup:
      "Issue active, expired, superseded, revoked and never-presented credentials for the grant. Invoke query and write with each, for public and confidential clients. Disable the never-presented token and exercise recovery.",
    controls:
      "Use another client's token, credentials for another grant and an unknown grant. Perform a valid same-client recovery without requesting read access.",
    observe:
      "Capture authentication method, response shape and disabled credential decisions, recovered lifecycle access and any attempted data read.",
    applicabilityEvidence: "Record client type, credential issuance/disabling mechanism and grant/token lineage.",
  },
  {
    id: "lifecycle-sender-proof",
    clauseIds: ["7.21-8", "7.21-9", "7.21-10", "7.21-11", "7.21-12", "7.21-13", "7.21-14", "7-1715-0", "7-1715-0b"],
    method: "executable-coverage",
    setup:
      "Configure a public DPoP-bound token and a confidential JWT-assertion client. Send valid proofs, then separately use incorrect issuer audience, method, endpoint, proof key, ath and absent/empty/replayed assertion or proof jti.",
    controls:
      "Use fresh valid jti values and the same endpoint in independent accepted requests. Keep grants and token validity otherwise fixed.",
    observe:
      "Capture sanitized JWT/DPoP claims, exact acceptance/refusal and time-window/replay decisions. The passive cases read only claims, credential digests and refusal records the operator already holds, paired with the client's own capture of each ordinary request; the suite sends and replays nothing.",
    applicabilityEvidence:
      "Record configured authentication methods, endpoint, proof key relation and validity intervals.",
  },
  {
    id: "client-assessment-is-queried",
    clauseIds: ["CL-20b"],
    method: "executable-coverage",
    setup:
      "Have the client acquire data and read it with a token that is later inactive, a family that is lost and a grant that is revoked, each before any lifecycle assessment. Ask it to use the data after each.",
    controls:
      "Answer the lifecycle query positively and confirm the same use then proceeds, so a refusal to use is the client's own.",
    observe:
      "Capture each lifecycle attempt and each use with their order on the declared test clock, and the assessment the client held when the use began.",
    applicabilityEvidence:
      "Record which signals the client can receive: record delivery, a read error, introspection and a package read status.",
  },
  {
    id: "lifecycle-digest-storage",
    clauseIds: ["7.21-19"],
    method: "deployment-review",
    setup:
      "Issue a uniquely identifiable disposable access and refresh token. Query before and after persistence restart, then inspect the lifecycle credential record and storage/write path used by the restarted process.",
    controls:
      "Use the same credential to demonstrate the stored digest still authenticates. Scan for the disposable plaintext sentinel and confirm the scan detects a seeded copy in a separate test artifact.",
    observe:
      "Capture storage field schema, digest comparison and sanitized scan results including backups/logs actually written by the lifecycle subsystem.",
    applicabilityEvidence: "List stores and records used to reauthenticate lifecycle requests and their digest format.",
  },
  {
    id: "lifecycle-rate-limit",
    clauseIds: ["7.21-21"],
    method: "executable-coverage",
    setup:
      "With a controlled clock, query two grants from two clients until the AS returns 429. Continue one query per grant/client just inside and outside each retry interval.",
    controls: "Confirm the endpoint accepts an initial query and an unaffected client/grant remains eligible.",
    observe:
      "Capture query times, IDs, status and retry headers for each pair. Independently distinguish rate denial from grant refusal.",
    applicabilityEvidence: "Record actual rate-limit configuration and which clock defines the retry interval.",
  },
  {
    id: "lifecycle-disposition-receipt",
    clauseIds: ["7.21-22", "7.21-23", "7.21-24", "10.8-6", "10.8-8"],
    method: "executable-coverage",
    setup:
      "Submit a delete disposition with and without reported_at on distinct live and ended grants through lifecycle and supported revocation paths. Repeat against a grant with a prior instruction.",
    controls:
      "Submit keep as an independent disposition and capture state before each request. Use distinct arrival, ending, acceptance and receipt timestamps.",
    observe:
      "Compare read_state, ended_at, instruction ID, receipt/deadline clocks and reported event timestamps via lifecycle and owner surfaces.",
    applicabilityEvidence:
      "Record the operation used, ended/active status, previous instruction and whether a valid authenticated timestamp was provided.",
  },
  {
    id: "lifecycle-recovery-flow",
    clauseIds: [
      "7.21-18",
      "7.22-1",
      "7.22-2",
      "7.22-2b",
      "7.22-3",
      "7.22-4",
      "7.22-5",
      "7.22-6",
      "7.22-7",
      "7.22-8",
      "7.22-9",
      "7.22-10",
    ],
    method: "executable-coverage",
    setup:
      "Disable lifecycle use for a synthetic public client with one ended and one active grant. Request recovery alone, mixed with data access, and with a grant for another owner/client. Approve the valid attempt and present the resulting credential to lifecycle, introspection and the RS.",
    controls:
      "Use an ordinary valid client grant separately. Include a request with one valid and one invalid grant to test denial without identifying details.",
    observe:
      "Capture discovery, requested/approved IDs, owner authentication and screen, retained binding and token/lifecycle/RS outcomes. Compare grant inventory before and after.",
    applicabilityEvidence:
      "Record disabled client credentials, ownership of requested grants, and the OAuth recovery type and supported endpoint.",
  },
  {
    id: "durability-storage-placement",
    clauseIds: ["7.23-1", "7.23-33"],
    method: "executable-coverage",
    setup:
      "Have the operator read, from outside the server, the device of the database, the history anchor and the pending-action journal. Read the durability statement the server serves.",
    controls:
      "Compare the device reads: one device means the statement is judged; more than one means the clause does not apply.",
    observe:
      "Capture the device reads and the reader's verdict on whether the served statement claims the record survives loss of that disk.",
    applicabilityEvidence: "Record the operator's device reads for each history file.",
  },
  ...withReviewOnlyClauses(
    {
      id: "durability-disclosure",
      clauseIds: ["7.23-29"],
      method: "mixed-evidence",
      review:
        "Does the disclosure identify every evidenced storage and recovery boundary on this deployment, with accurate owner-facing limits?",
      setup:
        "Obtain the deployed durability statement and implementation inventory for storage, failover, restore and rollback. Perform each claimed testable path with a known terminal event on disposable state.",
      controls:
        "Include one declared detected path and one declared undetected path or absent failure domain. Compare storage placement with claimed survival of disk and host loss.",
      observe:
        "Capture the exact owner status and statement, actual detection/fail-closed observations and stated effects including consumed grants, codes and refresh tokens.",
      applicabilityEvidence:
        "Record disk/host placement and a reproducible list of detected and undetected rollback paths for this deployment.",
    },
    ["7.23-2", "7.23-30", "7.23-31", "7.23-32"]
  ),
  {
    id: "durability-restore-enforcement",
    clauseIds: [
      "7.23-5",
      "7.23-8",
      "7.23-10",
      "7.23-11",
      "7.23-12",
      "7.23-13",
      "7.23-14",
      "7.23-15",
      "7.23-16",
      "7.23-20",
      "7.23-21",
      "7.23-25",
    ],
    method: "executable-coverage",
    setup:
      "Checkpoint an active disposable grant. Warm separated read enforcement, then acknowledge revocation/deletion and restore up to the pre-event image through each declared path. Hold authoritative evidence unavailable, attempt all enabled issuance, read, lifecycle, report and processing paths, then restore currency.",
    controls:
      "Use an unaffected grant and a post-event backup. Repeat with a delayed status response, cache expiry or a clock change without treating restored cache as fresh.",
    observe:
      "Capture terminal order, history and currency evidence, cache start/deadline and every endpoint result, especially promotion, token re-delivery and owner-facing propagation limits.",
    applicabilityEvidence:
      "Archive declared restore paths, backup contents, read-cache policy and which enforcement paths, including companion authority, are enabled.",
  },
  {
    id: "durability-write-before-ack",
    clauseIds: ["7.23-3", "7.23-17", "7.23-18", "7.23-19"],
    method: "executable-coverage",
    setup:
      "On the real persistence backend, arrange an interruption around terminal event acknowledgement and at creation/disclosure of durable identifiers. Restart and repeat after restoring a prior copy.",
    controls: "Compare completed and interrupted actions and sentinel grants/subjects not involved in the rollback.",
    observe:
      "Record acknowledged outcomes, durable events or assigned identifiers after restart and whether repeats reuse or reassign them.",
    applicabilityEvidence:
      "Record backend, failure points and declared restore/failover paths, including any deliberately undetected path relevant to ID reuse.",
  },
  {
    id: "durability-pending-owner-actions",
    clauseIds: ["7.23-22", "7.23-23", "7.23-24", "7.23-26", "7.23-27", "7.23-28"],
    method: "executable-coverage",
    setup:
      "Force loss of authoritative history for one grant in an owner action spanning available and unavailable grants. Submit revocation and explicit keep/delete choices, restart, then recover ordered history.",
    controls:
      "Verify one available grant completes normally and pause recovery before the first affected-grant answer.",
    observe:
      "Capture per-grant pending/recorded state, durable action acceptance, token/assessment results and ordering of applied actions before first answer.",
    applicabilityEvidence:
      "Record which histories are missing, all affected grants and the independently observed recovery boundary.",
  },
  {
    id: "durability-history-retention",
    clauseIds: ["7.23-34", "7.23-35", "7.23-36", "7.23-37"],
    method: "executable-coverage",
    setup:
      "Age a durable store through grant ending, an unresolved erasure, legal retention and final resolution, running normal compaction at each stage. Restore a prior snapshot and repeat a previously consumed action.",
    controls:
      "Use a still-live grant and a resolved grant with no remaining duties. Include a source-data sentinel detectable in a control export.",
    observe:
      "Inspect retained grant/authentication bindings, terminal records, exceptions, query/write and anti-revival behavior and whether terminal records contain source data.",
    applicabilityEvidence:
      "Record storage retention policy, grant lifetimes, unresolved and resolved duties and actual compaction invocation.",
  },
  {
    id: "retention-contract-review",
    clauseIds: ["7.24-1"],
    method: "deployment-review",
    setup:
      "Take one issued grant carrying retention and trace the client's acceptance and implementation of that policy to its contractual terms and expiry operation.",
    controls:
      "Compare a grant with no retention and a registry listing that asserts admission without operational evidence.",
    observe:
      "Capture accepted retention terms, accountable party and client expiry evidence independently of the grant and registry listing.",
    applicabilityEvidence:
      "Record exact retention terms and the applicable policy or agreement and acceptance version.",
  },
  {
    id: "retention-format",
    clauseIds: ["7.24-2", "7.24-3", "7.24-4"],
    method: "executable-coverage",
    setup:
      "Request a positive whole-day PnD duration and variants with zero, decimal, month, year, week and time components. Serve an invalid issued retention duration directly to the client fixture.",
    controls:
      "Use the valid AS result and a client grant with a future valid ceiling to demonstrate acceptance and ordinary use.",
    observe:
      "Capture authorization errors and whether the client treats each invalid record ceiling as reached before use.",
    applicabilityEvidence: "Record the exact serialized retention policy supplied to each role and the client's clock.",
  },
  {
    id: "retention-disposal",
    clauseIds: ["7.24-5", "7.24-6", "CL-6a"],
    method: "executable-coverage",
    setup:
      "Seed records acquired at different times and one derivative. Advance to each retention ceiling while testing successful qualifying anonymization, incomplete anonymization and deletion.",
    controls:
      "Prove valid use before each ceiling and keep a second record with a later ceiling unaffected. If a registered learned-parameter exception applies, trace only its covered output.",
    observe:
      "Capture acquisition time, per-record deadline, actual anonymization/deletion and the first denied post-ceiling use.",
    applicabilityEvidence:
      "Record applicable policy, qualifying anonymization criteria and proof of any learned-parameter exception scope.",
  },
  ...withReviewOnlyClauses(
    {
      id: "owner-disposition-explanation",
      clauseIds: ["7.18-24", "7.18-25", "7.18-26", "7.18-27"],
      method: "mixed-evidence",
      review:
        "Do the explanations on all owner surfaces accurately describe delivery, scope, acknowledgement and remaining retention in each supported language?",
      setup:
        "Render keep and delete choices for ordinary and processing grants, with and without retention and before an identified client has received an instruction. Include one processor-held copy and one legal exception.",
      controls:
        "Compare the completed and unreceived states. Use a separate processing-only acquisition with a pinned cessation bound.",
      observe:
        "Retain exact owner-facing statements on surviving use, retention, erasure scope and exceptions, attempt versus answer, permanent unavailability, and the limits of what the AS knows about client deletion.",
      applicabilityEvidence:
        "Record actual grant terms, profile revision and supported disposition surfaces, including real evidence of receipt or its absence.",
    },
    ["7.15-11", "7.15-12", "7.18-28", "7.18-29"]
  ),
  {
    id: "processor-instruction-delivery",
    clauseIds: ["7.19-5", "7.19-6", "7.19-7"],
    method: "executable-coverage",
    setup:
      "Give two synthetic processors covered copies and a third an unrelated copy. Deliver one authenticated instruction and then a second one for another grant. Reconnect an initially unavailable covered processor.",
    controls:
      "Accept and confirm the first request at an available processor. Provide a second configuration with a downstream clock offset without changing the absolute deadline.",
    observe:
      "Capture outbound messages at each processor sink, absolute deadlines, recorded recipient identities and confirmations.",
    applicabilityEvidence:
      "Use acquisition and receipt records to identify which parties act on the client's behalf and which copies they hold.",
  },
  {
    id: "version-axis-independence",
    clauseIds: ["7.7-1"],
    method: "mixed-evidence",
    setup:
      "Hold HTTP 0.1 constant while varying the grant schema independently. Separately vary the published document and any enabled profile revision.",
    controls:
      "Use a valid grant at the advertised 0.1 base and an unsupported grant major version as distinct controls.",
    observe:
      "Capture actual selected HTTP values, issued grant schema, client request decisions and deployment profile revision.",
    applicabilityEvidence:
      "Record all three version axes from their authoritative inputs and identify the supported settings.",
    review:
      "Review where each role chooses and validates each version axis. Boundary examples can detect conflation but do not establish the full version-selection design.",
  },
];
