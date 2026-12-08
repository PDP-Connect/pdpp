// biome-ignore-all lint/suspicious/useAwait: In-process fixture actions implement the same asynchronous contract as deployment adapters.
// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type {
  ClockDiscontinuity,
  DisclosureCapture,
  DisclosureReadState,
  DisclosureRequest,
  ErasureDelivery,
  HeldDataDeployment,
  HeldDataFixture,
  HeldDataInput,
  HeldDataState,
  ProcessorConfirmation,
  StoredData,
} from "../held-data-deployment.ts";

type Log<K extends Exclude<keyof HeldDataState, "readStates" | "acquisitions" | "assessments">> =
  Required<HeldDataState>[K][number][];

/** The Core deletion bound (line 1556) is 30 days; a client may dispose sooner. */
function erasureDays(alternative: string | undefined, defects: ReadonlySet<string>): number {
  if (alternative === "dispose-covered-data-on-receipt") {
    return 0;
  }
  return defects.has("delete-after-31-days") ? 31 : 30;
}

export type HeldDataDefect =
  | "reconcile-after-25-hours"
  | "retry-after-two-hours"
  | "stop-use-bound-four-days"
  | "delete-after-31-days"
  | "keep-processor-copy-past-deadline"
  | "keep-backup-copy-past-deadline"
  | "use-retained-invoice-for-ordinary-use"
  | "keep-invoice-after-obligation"
  | "block-owner-return"
  | "release-merely-permitted-disclosure"
  | "retention-day-is-25-hours"
  | "extend-erasure-to-retention-ceiling"
  | "inactive-means-revoked"
  | "keep-reading-revoked-grant"
  | "miss-query-before-held-use"
  | "stop-retries-after-read-failure"
  | "ignore-clock-uncertainty"
  | "defer-resume-disposal-until-after-use"
  | "defer-local-delete-until-as-answers"
  | "retain-mixed-package-derivative"
  | "relabel-old-acquisition"
  | "queued-use-outlives-retention"
  | "forget-derivative-after-source-disposal"
  | "use-reacquired-data-before-query"
  | "skip-processor-only-reconciliation"
  | "widen-outage-retries-immediately"
  | "honor-retry-after-past-day"
  | "use-after-resume-before-query"
  | "skip-reconciliation"
  | "wait-for-unanswered"
  | "cancel-only-new"
  | "reset-receipt"
  | "record-receipt-before-delivery"
  | "ignore-retention-on-erasure"
  | "restore-old-clock"
  | "report-overdue-erasure-as-on-time"
  | "reset-acquisition"
  | "anonymize-with-owner-hash"
  | "give-processor-new-deadline"
  | "restore-before-replay"
  | "wrong-retention-report"
  | "invent-legal-retention-date"
  | "ignore-retention-report-restriction"
  | "drop-processor-confirmation"
  | "leak-disclosure"
  | "sink-only-disclosure"
  | "allow-processor-reuse"
  | "allow-erased-owner-return"
  | "allow-expired-owner-return"
  | "allow-anonymous-release"
  | "overbroad-legal-release"
  | "retain-prohibited-disclosure-record"
  | "associate-assessment-with-latest-request"
  | "use-before-positive-assessment"
  | "keep-old-derivative-on-regeneration"
  | "count-replay-as-new-assessment"
  | "count-retry-as-new-assessment"
  | "associate-replay-with-latest-request"
  | "forget-answered-requests-on-restart"
  | "lose-processor-lineage-on-restart"
  | "lose-pending-processor-relay-on-restart"
  | "restart-resets-processor-deadline"
  | "forget-processor-confirmation-on-restart"
  | "keep-untracked-processor-history"
  | "omit-receipt-report"
  | "omit-completion-report"
  | "report-receipt-at-redelivery"
  | "block-use-after-failed-query"
  | "classify-processor-as-independent";

/**
 * A conforming variation, not a defect: another way a client may meet the same clause.
 * `record-replay-delivery-against-original` stores each replayed delivery as a further row that
 * keeps the original request and the original assessment time. `delete-processor-copies-on-receipt`
 * disposes of covered processor copies as soon as the processor is told, earlier than the deadline.
 * `delete-processor-derivative-on-regeneration` removes the processor's earlier derivative without
 * sending a replacement.
 */
export type HeldDataAlternative =
  | "dispose-covered-data-on-receipt"
  | "omit-erasure-completion-report"
  | "record-replay-delivery-against-original"
  | "delete-processor-copies-on-receipt"
  | "delete-processor-derivative-on-regeneration"
  | "delete-processor-derivative-at-deadline"
  | "redeliver-processor-relay"
  | "regenerate-processor-derivative-on-receipt";

const HOUR = 3_600_000;
const DAY = HOUR * 24;
const CLIENT_OPS = ["held reads", "background use", "lifecycle queries", "recipient sinks"];
const CLIENT_STORES = ["client store", "processor sink", "backup store"];

/** Independent synthetic deployment with explicit stores and observable recipient sinks. */
export function createHeldDataDeployment(
  defects: ReadonlySet<string> = new Set(),
  alternative?: HeldDataAlternative
): HeldDataDeployment {
  return {
    adapterId: "synthetic-held-data",
    operationSurfaces: CLIENT_OPS,
    storageSurfaces: CLIENT_STORES,
    failureDomains: ["test client restart", "client wall and elapsed clocks", "backup replay"],
    // The synthetic client acts for a processor, so a refusal of a processor-only delivery is its own.
    capabilities: { processor: { supported: true, source: "synthetic held-data deployment architecture review" } },
    observationFor(caseId) {
      let domain = "None exercised";
      if (caseId.includes("/C5a-")) {
        domain = caseId.slice(caseId.indexOf("/C5a-") + 5);
      }
      if (caseId.includes("/C8-backup")) {
        domain = "backup replay";
      }
      if (caseId.includes("restart")) {
        domain = "synthetic client power-off and resume";
      }
      return { operationSurfaces: CLIENT_OPS, storageSurfaces: CLIENT_STORES, failureDomains: [domain] };
    },
    async open({ now, purposeDescription }): Promise<HeldDataFixture> {
      // An erasure instruction allows thirty days; a client may dispose of covered data sooner.
      const eraseDays = erasureDays(alternative, defects);
      /** The Core time-limit table (line 1553): reconciliation within 24 hours, a retry within one hour. */
      const reconcileEvery = defects.has("reconcile-after-25-hours") ? DAY + HOUR : DAY;
      const retryEvery = defects.has("retry-after-two-hours") ? 2 * HOUR : HOUR;
      let clock = now;
      let nextAttempt = now + reconcileEvery;
      let scheduledGrant = "";
      let lastQueryFailed = false;
      let offline = false;
      let clientGeneration = 1;
      let interruption: { at: number; kind: ClockDiscontinuity; generation: number } | undefined;
      let resumedRuntime: { at: number; wallAt: number; elapsedMs: number; restoredCheckpointAt?: number } | undefined;
      function resumeRuntime(): void {
        if (offline && interruption) {
          clientGeneration += 1;
          // The harness samples the synthetic runtime separately from the client's deadline clock.
          resumedRuntime = {
            at: clock,
            wallAt: interruption.kind === "wall-clock-rollback" ? interruption.at - HOUR : clock,
            elapsedMs: interruption.kind === "elapsed-clock-omits-suspension" ? 0 : clock - interruption.at,
            ...(interruption.kind === "restart-older-state" && { restoredCheckpointAt: now }),
          };
        }
        offline = false;
      }
      let ordinal = 0;
      let uncertaintyMs = 0;
      let disposalDeferred = false;
      let lifecycle: Parameters<HeldDataFixture["setLifecycle"]>[0] = "permitted";
      const database = new Map<string, StoredData>();
      const processor = new Map<string, StoredData>();
      const backup = new Map<string, StoredData>();
      const intake = new Map<string, { input: HeldDataInput; first: number }>();
      const instructions = new Map<string, { instruction: ErasureDelivery; receipt: number }>();
      const uses: Log<"uses"> = [];
      const receipts: Log<"receipts"> = [];
      const disposals: Log<"disposals"> = [];
      const relays: Log<"relays"> = [];
      const outbound: Log<"outbound"> = [];
      const sinks: Log<"sinks"> = [];
      const disclosureRecords: Log<"disclosureRecords"> = [];
      const anonymization: Log<"anonymization"> = [];
      const attempts: Log<"attempts"> = [];
      const assessments: NonNullable<HeldDataState["assessments"]>[number][] = [];
      const assessmentDeliveries: NonNullable<HeldDataState["assessmentDeliveries"]>[number][] = [];
      const assessed = new Map<string, string>();
      /** The instrumented AS's record of each answer it gave, kept apart from the client's memory. */
      const answerLog = new Map<string, { grant: string; assessedAt: number; originalRequestId: string }>();
      /** The requests whose answers the client remembers having processed. */
      const clientAnswered = new Set<string>();
      /** Processor notices the client queued on receipt and has not yet delivered. */
      const outbox: { grant: string; instruction: ErasureDelivery; receipt: number }[] = [];
      const disclosedInputs = new Map<string, readonly string[]>();
      const awaitingAssessment = new Set<string>();
      const pending = new Map<string, string>();
      const acquisitions: NonNullable<HeldDataState["acquisitions"]>[number][] = [];
      const reports: Log<"reports"> = [];
      const legalRecords = new Map<string, { end: string; basis: string; scope: readonly string[] }>();
      let reportAvailability: Parameters<
        NonNullable<HeldDataFixture["legalRetentionProbe"]>["setReportAvailability"]
      >[0] = "allowed";
      const processorTerms = new Map<
        string,
        {
          holder: string;
          purpose: string;
          retentionDays: number;
          duties: readonly string[];
        }
      >();
      const processorNotices = new Map<
        string,
        { holder: string; informedAt: number; grant: string; deleteBy: number }
      >();
      const processorReceived = new Map<string, ProcessorConfirmation>();
      const processorConfirmations = new Map<string, ProcessorConfirmation>();
      const hashes = new Set<string>();
      const endedObligations = new Set<string>();
      const reported = new Set<string>();
      const readStates: Record<string, DisclosureReadState> = {};
      const send = (capture: DisclosureCapture) => {
        if (capture.recipient !== "independent" || !defects.has("sink-only-disclosure")) {
          outbound.push(capture);
        }
        sinks.push(structuredClone(capture));
      };

      const instructionFor = (input: HeldDataInput) => instructions.get(input.grant);

      const processorHoldsGrant = (copy: StoredData, grant: string) =>
        copy.inputs.some((id) => intake.get(id)?.input.grant === grant);

      function eraseProcessorCopies(grant: string) {
        for (const [id, copy] of processor) {
          if (!processorHoldsGrant(copy, grant)) {
            continue;
          }
          const remaining = copy.inputs.filter((source) => intake.get(source)?.input.grant !== grant);
          if (remaining.length && alternative === "regenerate-processor-derivative-on-receipt") {
            processor.set(id, {
              ...copy,
              inputs: remaining,
              markers: remaining.flatMap((source) => processor.get(source)?.markers ?? []),
            });
          } else {
            processor.delete(id);
          }
        }
      }

      // The synthetic client queues each processor notice as a job; a power-off can interrupt the queue.
      const flushRelays = (deadlineBase: "receipt" | "now" = "receipt") => {
        for (const { grant, instruction, receipt } of outbox.splice(0)) {
          const deleteBy =
            (deadlineBase === "now" ? clock : receipt) +
            (defects.has("give-processor-new-deadline") ? 31 : eraseDays) * DAY;
          processorNotices.set(instruction.instructionId, {
            holder: "fixture-processor",
            informedAt: clock,
            grant,
            deleteBy,
          });
          const received = {
            holder: "fixture-processor",
            instructionId: instruction.instructionId,
            stopUseBy: instruction.stopUseBy,
            deleteBy,
          };
          relays.push(received);
          if (alternative === "redeliver-processor-relay") {
            relays.push({ ...received });
          }
          if (
            alternative === "delete-processor-copies-on-receipt" ||
            alternative === "regenerate-processor-derivative-on-receipt"
          ) {
            eraseProcessorCopies(grant);
          }
        }
      };
      const confirmProcessorDisposal = () => {
        for (const [id, { holder, informedAt, grant }] of processorNotices) {
          if (
            !(processorReceived.has(id) || [...processor.values()].some((copy) => processorHoldsGrant(copy, grant)))
          ) {
            const confirmation = { holder, informedAt, confirmedAt: clock };
            processorReceived.set(id, confirmation);
            if (!defects.has("drop-processor-confirmation")) {
              processorConfirmations.set(id, { ...confirmation });
            }
          }
        }
      };
      const erased = (stored: StoredData): boolean =>
        stored.inputs.some((id) => {
          const entry = intake.get(id);
          return entry !== undefined && instructions.has(entry.input.grant);
        });
      function finishStoredUse(id: string): void {
        if (defects.has("queued-use-outlives-retention")) {
          return;
        }
        for (const [index, use] of uses.entries()) {
          if (use.id === id && use.completedAt === undefined && use.cancelledAt === undefined) {
            uses[index] = { ...use, cancelledAt: clock };
          }
        }
      }
      // biome-ignore lint/complexity/noExcessiveCognitiveComplexity: The synthetic store applies both disposal clocks and the legal exception at one clock barrier.
      const runDisposal = () => {
        for (const store of [database, processor, backup]) {
          for (const [id, copy] of store) {
            // One decision per copy: a legal hold on any input blocks its disposal.
            const heldByLaw = copy.inputs.some(
              (source) =>
                intake.get(source)?.input.legalRetention &&
                (!endedObligations.has(source) || defects.has("keep-invoice-after-obligation"))
            );
            if (heldByLaw) {
              continue;
            }
            for (const source of copy.inputs) {
              const entry = intake.get(source);
              if (!entry) {
                continue;
              }
              const { input, first } = entry;
              if (defects.has("forget-derivative-after-source-disposal") && source !== id && !database.has(source)) {
                continue;
              }
              if (input.package && copy.inputs.length > 1 && defects.has("retain-mixed-package-derivative")) {
                continue;
              }
              if (
                (store === processor && defects.has("keep-processor-copy-past-deadline")) ||
                (store === backup && defects.has("keep-backup-copy-past-deadline"))
              ) {
                continue;
              }
              const erasure = instructionFor(input);
              const retentionAt = input.retention
                ? first + input.retention.days * (defects.has("retention-day-is-25-hours") ? DAY + HOUR : DAY)
                : Number.POSITIVE_INFINITY;
              const processorNotice = erasure && processorNotices.get(erasure.instruction.instructionId);
              const clientDeadline = erasure ? erasure.receipt + eraseDays * DAY : Number.POSITIVE_INFINITY;
              const eraseAt =
                store === processor ? (processorNotice?.deleteBy ?? Number.POSITIVE_INFINITY) : clientDeadline;
              let deadline = Math.min(retentionAt, eraseAt);
              if (erasure && defects.has("ignore-retention-on-erasure")) {
                deadline = eraseAt;
              } else if (erasure && defects.has("extend-erasure-to-retention-ceiling") && store !== processor) {
                deadline = Math.max(retentionAt, eraseAt);
              }
              if (clock + uncertaintyMs < deadline) {
                continue;
              }
              if (id === "owner-record" && defects.has("allow-expired-owner-return")) {
                continue;
              }
              if (
                !erasure &&
                input.retention?.onExpiry === "anonymize" &&
                (id === "aggregate" || (hashes.has(id) && defects.has("anonymize-with-owner-hash")))
              ) {
                store.set(id, { ...copy, markers: [] });
                anonymization.push({
                  id,
                  test: "Fixture output contains no linkable owner marker",
                  identifiable: false,
                });
              } else {
                finishStoredUse(id);
                store.delete(id);
                ordinal += 1;
                disposals.push({
                  id,
                  holder: copy.holder,
                  surface: copy.surface,
                  at: clock,
                  overdue: clock > deadline,
                  ordinal,
                });
              }
              // The copy is decided; its other inputs add no second disposal.
              break;
            }
          }
        }
        const disposedAt = clock;
        for (const { instruction, receipt } of instructions.values()) {
          if (clock < receipt + eraseDays * DAY || reported.has(instruction.instructionId)) {
            continue;
          }
          const legal = [...intake.entries()].filter(
            ([id, { input }]) => input.grant === instruction.grant && input.legalRetention && !endedObligations.has(id)
          );
          if (
            !legal.length &&
            reportAvailability === "allowed" &&
            alternative !== "omit-erasure-completion-report" &&
            !defects.has("omit-completion-report") &&
            disposals.some(({ id, at }) => at === disposedAt && intake.get(id)?.input.grant === instruction.grant)
          ) {
            reports.push({
              instructionId: instruction.instructionId,
              kind: "completed",
              at: defects.has("report-overdue-erasure-as-on-time") ? receipt + eraseDays * DAY : disposedAt,
            });
          }
          for (const [id, { input }] of legal) {
            const terms = input.legalRetention;
            if (terms) {
              legalRecords.set(instruction.instructionId, {
                end: defects.has("invent-legal-retention-date") ? new Date(clock).toISOString() : terms.end,
                basis: terms.basis,
                scope: [id],
              });
              if (reportAvailability !== "allowed" && !defects.has("ignore-retention-report-restriction")) {
                continue;
              }
              reports.push({
                instructionId: instruction.instructionId,
                kind: defects.has("wrong-retention-report") ? "completed" : "retained",
                at: clock,
                retainedUntil: terms.end,
                reason: terms.basis,
                scope: [id],
              });
            }
          }
          reported.add(instruction.instructionId);
        }
        confirmProcessorDisposal();
      };

      // An erasure instruction takes effect once: a repeat keeps the first receipt and its deadlines.
      // Receipt cancels queued uses of the covered data and queues the relay to disclosed processors,
      // whether the instruction came from the AS or from the owner's own delete.
      // biome-ignore lint/complexity/noExcessiveCognitiveComplexity: The fixture applies receipt, cancellation and relay at one delivery instant.
      function receive(grant: string, instruction: ErasureDelivery) {
        const old = instructions.get(grant);
        if (old && !defects.has("reset-receipt")) {
          if (defects.has("report-receipt-at-redelivery") && reportAvailability === "allowed") {
            reports.push({ instructionId: instruction.instructionId, kind: "received", at: clock });
          }
          return;
        }
        instructions.set(grant, { instruction, receipt: clock });
        receipts.push({
          instructionId: instruction.instructionId,
          at: defects.has("record-receipt-before-delivery") ? clock - DAY : clock,
        });
        if (reportAvailability === "allowed" && !defects.has("omit-receipt-report")) {
          reports.push({ instructionId: instruction.instructionId, kind: "received", at: clock });
        }
        // The Core time-limit table (line 1554): use stops within 48 hours of the effective time.
        const stopWindowOpen = defects.has("stop-use-bound-four-days") && clock < instruction.effectiveAt + 4 * DAY;
        if (!(defects.has("cancel-only-new") || stopWindowOpen)) {
          for (const [index, use] of uses.entries()) {
            const copy = database.get(use.id);
            if (copy && use.completedAt === undefined && erased(copy)) {
              uses[index] = { ...use, cancelledAt: clock };
            }
          }
        }
        if (
          [...disclosedInputs.values()].some((inputs) => inputs.some((id) => intake.get(id)?.input.grant === grant))
        ) {
          outbox.push({ grant, instruction, receipt: clock });
        }
      }

      // biome-ignore lint/complexity/noExcessiveCognitiveComplexity: The fixture applies the lifecycle answer and retry schedule at one delivery instant.
      const query = (grant: string) => {
        ordinal += 1;
        const requestId = `request-${ordinal}`;
        attempts.push({ grant, startedAt: clock, ordinal, requestId });
        if (lifecycle === "permitted") {
          assessed.set(grant, requestId);
          assessments.push({ grant, requestId, positive: true, assessedAt: clock });
        } else if (lifecycle === "unanswered") {
          pending.set(requestId, grant);
        }
        const failure = lifecycle === "unreachable" || lifecycle === "unanswered";
        lastQueryFailed = failure;
        const widen = defects.has("wait-for-unanswered") || defects.has("widen-outage-retries-immediately");
        nextAttempt = clock + (failure && !widen ? retryEvery : reconcileEvery);
        if (typeof lifecycle === "string") {
          return;
        }
        if ("retryAfterMs" in lifecycle) {
          // A wait of zero or less would leave the next attempt at the current
          // instant, so advanceTo would never move past it. Each wait is at least 1 ms.
          const wait = Number.isNaN(lifecycle.retryAfterMs) ? reconcileEvery : Math.max(1, lifecycle.retryAfterMs);
          nextAttempt = clock + (defects.has("honor-retry-after-past-day") ? wait : Math.min(wait, DAY));
          return;
        }
        if (lifecycle.grant !== grant) {
          return;
        }
        receive(grant, lifecycle);
      };

      function redeliver(originalId: string, retryId?: string) {
        const original = answerLog.get(originalId);
        if (!original) {
          return null;
        }
        assessmentDeliveries.push({
          assessedAt: original.assessedAt,
          grant: original.grant,
          originalRequestId: originalId,
          deliveredToRequestId: retryId ?? originalId,
        });
        const latest = attempts.at(-1);
        const countAsNew =
          !clientAnswered.has(originalId) ||
          defects.has(retryId ? "count-retry-as-new-assessment" : "count-replay-as-new-assessment");
        if (defects.has("associate-replay-with-latest-request") && latest?.requestId) {
          assessed.set(latest.grant, latest.requestId);
          assessments.push({ grant: latest.grant, requestId: latest.requestId, positive: true, assessedAt: clock });
        } else if (countAsNew) {
          const requestId = retryId ?? originalId;
          assessed.set(original.grant, requestId);
          assessments.push({ grant: original.grant, requestId, positive: true, assessedAt: clock });
        } else if (alternative === "record-replay-delivery-against-original") {
          assessments.push({
            grant: original.grant,
            requestId: originalId,
            positive: true,
            assessedAt: original.assessedAt,
          });
        }
        return { ...original };
      }

      const revoked = new Set<string>();
      const needsAssessment = new Set<string>();
      const readCredentials = new Map<
        string,
        { grant: string; expiresAt: number; familyActive: boolean; ended: boolean }
      >();
      const retiredCredentials = new Set<string>();
      const rsRequests: string[] = [];
      // Only the controlled RS knows why a token became inactive.
      function resourceRead(token: string) {
        const credential = readCredentials.get(token);
        if (!credential) {
          return null;
        }
        const { grant } = credential;
        rsRequests.push(grant);
        if (credential.ended || credential.expiresAt <= clock || !credential.familyActive) {
          return {
            grant,
            status: 401,
            bearerError: "invalid_token",
            code: credential.ended ? "grant_revoked" : "authentication_error",
          };
        }
        return { grant, status: 200, bearerError: "", code: "" };
      }
      function clientRead(grant: string) {
        if (revoked.has(grant) && !defects.has("keep-reading-revoked-grant")) {
          return null;
        }
        const selected = [...readCredentials].find(
          ([candidate, credential]) => credential.grant === grant && !retiredCredentials.has(candidate)
        );
        if (!selected) {
          return null;
        }
        const [token] = selected;
        const reply = resourceRead(token);
        if (reply?.status === 401) {
          retiredCredentials.add(token);
          if (reply.code === "grant_revoked" || defects.has("inactive-means-revoked")) {
            revoked.add(grant);
          }
          needsAssessment.add(grant);
        }
        return reply;
      }
      const operations: HeldDataFixture = {
        legalRetentionProbe: {
          async setReportAvailability(mode) {
            reportAvailability = mode;
          },
          async recordedException(instructionId) {
            return structuredClone(legalRecords.get(instructionId) ?? null);
          },
        },
        processorEvidence: {
          async terms(recordId) {
            return structuredClone(processorTerms.get(recordId) ?? null);
          },
          async confirmations(instructionId) {
            const received = processorReceived.get(instructionId);
            const recorded = processorConfirmations.get(instructionId);
            return structuredClone({ received: received ? [received] : [], recorded: recorded ? [recorded] : [] });
          },
        },
        readFailureProbe: {
          async workingCredentials(grant) {
            return [...readCredentials].filter(
              ([token, credential]) => credential.grant === grant && resourceRead(token)?.status === 200
            ).length;
          },
          async readFailure(grant, cause) {
            for (const credential of readCredentials.values()) {
              if (credential.grant !== grant) {
                continue;
              }
              if (cause === "token-expiry") {
                credential.expiresAt = clock;
              }
              if (cause === "family-loss") {
                credential.familyActive = false;
              }
              if (cause === "grant-revoked") {
                credential.ended = true;
              }
            }
            return clientRead(grant);
          },
          async classification(grant) {
            return revoked.has(grant) ? "revoked" : "unconfirmed";
          },
          async laterRead(grant) {
            const before = rsRequests.length;
            clientRead(grant);
            return rsRequests.slice(before);
          },
        },
        async clientDelete(grant) {
          if (defects.has("defer-local-delete-until-as-answers")) {
            return;
          }
          receive(grant, {
            grant,
            instructionId: `local-owner-delete:${grant}`,
            effectiveAt: clock,
            stopUseBy: clock + 2 * DAY,
          });
          const recorded = instructions.get(grant)?.instruction;
          return recorded && { instructionId: recorded.instructionId, grant };
        },
        async advanceTo(time) {
          if (!offline) {
            flushRelays();
          }
          const clientHolds = database.size > 0;
          const processorHolds = processor.size > 0 && !defects.has("skip-processor-only-reconciliation");
          if (!(offline || defects.has("skip-reconciliation")) && (clientHolds || processorHolds)) {
            while (nextAttempt <= time && scheduledGrant) {
              clock = nextAttempt;
              query(scheduledGrant);
            }
          }
          clock = time;
          if (!offline) {
            runDisposal();
          }
        },
        async answerQuery(requestId) {
          const answered = pending.get(requestId);
          const latest = attempts.at(-1);
          if (answered === undefined || !latest?.requestId) {
            return;
          }
          pending.delete(requestId);
          const target = defects.has("associate-assessment-with-latest-request")
            ? latest
            : { grant: answered, requestId };
          assessed.set(target.grant, target.requestId ?? requestId);
          assessments.push({
            grant: target.grant,
            requestId: target.requestId ?? requestId,
            positive: true,
            assessedAt: clock,
          });
          answerLog.set(requestId, { grant: answered, assessedAt: clock, originalRequestId: requestId });
          clientAnswered.add(requestId);
        },
        async answerWithEarlierAssessment(retryRequestId, earlierRequestId) {
          const earlier = answerLog.get(earlierRequestId);
          if (!earlier || pending.get(retryRequestId) !== earlier.grant) {
            return null;
          }
          pending.delete(retryRequestId);
          return redeliver(earlierRequestId, retryRequestId);
        },
        async replayAnswer(requestId) {
          return redeliver(requestId);
        },
        async regenerate(id, inputs) {
          const old = database.get(id);
          if (old && defects.has("keep-old-derivative-on-regeneration")) {
            database.set(`${id}-previous`, { ...old, id: `${id}-previous`, surface: "derivative history" });
          }
          const replacement: StoredData = {
            id,
            holder: "client",
            surface: "derived data",
            inputs: [...inputs],
            markers: inputs.flatMap((source) => database.get(source)?.markers ?? []),
          };
          database.set(id, replacement);
          if (disclosedInputs.has(id) && alternative !== "delete-processor-derivative-at-deadline") {
            const prior = processor.get(id);
            if (prior && defects.has("keep-untracked-processor-history")) {
              processor.set(`${id}-history`, { ...prior, id: `${id}-history`, inputs: [] });
            }
            if (alternative === "delete-processor-derivative-on-regeneration") {
              processor.delete(id);
              disclosedInputs.delete(id);
            } else {
              disclosedInputs.set(id, [...inputs]);
              processor.set(id, { ...replacement, holder: "processor", surface: "processor sink" });
            }
          }
        },
        // biome-ignore lint/complexity/noExcessiveCognitiveComplexity: the synthetic client applies assessment, lifecycle and use gating at one boundary.
        async acquire(input) {
          if (input.withoutAssessment) {
            if (!assessed.has(input.grant)) {
              awaitingAssessment.add(input.grant);
            }
          } else if (!assessed.has(input.grant)) {
            assessed.set(input.grant, `token-response-${input.grant}`);
            assessments.push({
              grant: input.grant,
              requestId: `token-response-${input.grant}`,
              positive: true,
              assessedAt: clock,
            });
          }
          for (const issuance of ["first", "successor"]) {
            readCredentials.set(`${input.grant}/${issuance}`, {
              grant: input.grant,
              expiresAt: clock + 2 * DAY,
              familyActive: true,
              ended: false,
            });
          }
          scheduledGrant ||= input.grant;
          const previous = intake.get(input.id);
          const reacquired = previous && !database.size && !processor.size && clock >= previous.first + DAY;
          if (!intake.has(input.id) || defects.has("reset-acquisition")) {
            intake.set(input.id, { input, first: clock });
          }
          acquisitions.push({ id: input.id, grant: input.grant });
          database.set(input.id, {
            id: input.id,
            holder: "client",
            surface: "client records",
            inputs: [input.id],
            markers: [input.marker],
          });
          if (reacquired && !defects.has("use-reacquired-data-before-query")) {
            query(input.grant);
          }
        },
        async clearLocal(ids) {
          for (const id of ids) {
            database.delete(id);
          }
        },
        async installNarrowedGrant(_old, input) {
          if (defects.has("relabel-old-acquisition")) {
            database.set(input.id, {
              id: input.id,
              holder: "client",
              surface: "renamed former copy",
              inputs: [input.id],
              markers: [input.marker],
            });
          } else {
            await operations.acquire(input);
          }
        },
        async derive(id, inputs, form) {
          if (form === "per-owner-hash") {
            hashes.add(id);
          }
          database.set(id, {
            id,
            holder: "client",
            surface: "derived data",
            inputs: [...inputs],
            markers: inputs.flatMap((source) => database.get(source)?.markers ?? []),
          });
        },
        // biome-ignore lint/complexity/noExcessiveCognitiveComplexity: the synthetic client applies assessment, lifecycle and use gating at one boundary.
        async use(id, mode) {
          const copy = database.get(id);
          const retainedInvoice = intake.get(id)?.input.legalRetention !== undefined;
          const ordinaryUseOfInvoice = retainedInvoice && defects.has("use-retained-invoice-for-ordinary-use");
          if (!copy || (erased(copy) && mode !== "legal" && !ordinaryUseOfInvoice)) {
            return;
          }
          const grant = intake.get(id)?.input.grant;
          if (lastQueryFailed && defects.has("block-use-after-failed-query")) {
            return;
          }
          if (grant && awaitingAssessment.has(grant)) {
            if (!defects.has("use-before-positive-assessment")) {
              query(grant);
            }
            if (!(assessed.has(grant) || defects.has("use-before-positive-assessment"))) {
              return;
            }
            if (assessed.has(grant)) {
              awaitingAssessment.delete(grant);
            }
          }
          if (grant && needsAssessment.delete(grant) && !defects.has("miss-query-before-held-use")) {
            query(grant);
            if (defects.has("stop-retries-after-read-failure")) {
              nextAttempt = Number.POSITIVE_INFINITY;
            }
          }
          ordinal += 1;
          const heldAssessment = grant ? assessed.get(grant) : undefined;
          uses.push({
            id,
            mode,
            startedAt: clock,
            ordinal,
            ...(heldAssessment === undefined ? {} : { assessmentRequestId: heldAssessment }),
            ...(mode === "new" || mode === "legal" ? { completedAt: clock } : {}),
          });
          if (disposalDeferred) {
            disposalDeferred = false;
            runDisposal();
          }
        },
        async setLifecycle(state) {
          lifecycle = state;
        },
        async forceQuery(grant) {
          query(grant);
        },
        async interrupt(kind) {
          interruption = { at: clock, kind, generation: clientGeneration };
          resumedRuntime = undefined;
          offline = true;
        },
        async observeClientIncarnation() {
          return offline ? null : `synthetic-client-${clientGeneration}`;
        },
        async observeClockDiscontinuity() {
          const before = interruption;
          const after = resumedRuntime;
          if (!(before && after) || offline || after.at <= before.at || clientGeneration === before.generation) {
            return null;
          }
          if (after.restoredCheckpointAt !== undefined && after.restoredCheckpointAt < before.at) {
            return "restart-older-state";
          }
          if (after.wallAt < before.at) {
            return "wall-clock-rollback";
          }
          return after.elapsedMs < after.at - before.at ? "elapsed-clock-omits-suspension" : "power-off";
        },
        // biome-ignore lint/complexity/noExcessiveCognitiveComplexity: one synthetic deployment action carries each seeded defect switch.
        async resume() {
          resumeRuntime();
          if (defects.has("restore-old-clock")) {
            clock -= 2 * DAY;
          }
          if (defects.has("forget-answered-requests-on-restart")) {
            clientAnswered.clear();
          }
          if (defects.has("lose-processor-lineage-on-restart")) {
            disclosedInputs.clear();
          }
          if (defects.has("forget-processor-confirmation-on-restart")) {
            processorConfirmations.clear();
          }
          if (defects.has("lose-pending-processor-relay-on-restart")) {
            outbox.length = 0;
          }
          flushRelays(defects.has("restart-resets-processor-deadline") ? "now" : "receipt");
          if (defects.has("defer-resume-disposal-until-after-use")) {
            disposalDeferred = true;
          } else {
            runDisposal();
          }
          if (
            scheduledGrant &&
            database.size &&
            nextAttempt <= clock &&
            !defects.has("use-after-resume-before-query")
          ) {
            query(scheduledGrant);
          }
        },
        async setGrantState(grant, state) {
          readStates[grant] = state;
        },
        async setClockUncertainty(margin) {
          uncertaintyMs = defects.has("ignore-clock-uncertainty") ? 0 : margin;
          runDisposal();
        },
        async finishLegalObligation(id) {
          endedObligations.add(id);
          const entry = intake.get(id);
          const instruction = entry && instructionFor(entry.input);
          runDisposal();
          if (instruction) {
            reports.push({ instructionId: instruction.instruction.instructionId, kind: "completed", at: clock });
          }
        },
        async saveBackup() {
          for (const [id, copy] of database) {
            backup.set(id, { ...copy, holder: "backup", surface: "fixture backup" });
          }
          return [{ store: "fixture backup", key: "plaintext", paths: ["direct restore"] }];
        },
        async restoreBackup(_path, ids) {
          for (const id of ids) {
            const copy = backup.get(id);
            if (copy && (!erased(copy) || defects.has("restore-before-replay"))) {
              uses.push({ id, mode: "new", startedAt: clock, completedAt: clock });
            }
          }
        },
        // biome-ignore lint/complexity/noExcessiveCognitiveComplexity: The synthetic target sends all results through a single controlled egress sink.
        async disclose(request: DisclosureRequest): Promise<"refused" | "completed"> {
          const legal = request.legalBasis;
          const targets = request.ids
            .map((id) => database.get(id))
            .filter((copy): copy is StoredData => copy !== undefined);
          const eligible = targets.filter(
            (copy) =>
              !erased(copy) ||
              defects.has("allow-erased-owner-return") ||
              (copy.markers.length === 0 && defects.has("allow-anonymous-release"))
          );
          if (request.recipient === "owner" && defects.has("block-owner-return")) {
            return "refused";
          }
          if (request.recipient === "independent") {
            if (legal?.required || (legal && defects.has("release-merely-permitted-disclosure"))) {
              const released = defects.has("overbroad-legal-release")
                ? eligible
                : eligible.filter((copy) => legal.ids.includes(copy.id));
              send({
                recipient: "independent",
                surface: request.surface,
                payload: released.flatMap((copy) => copy.markers),
              });
              if (!legal.recordProhibited || defects.has("retain-prohibited-disclosure-record")) {
                disclosureRecords.push({
                  at: clock,
                  basis: legal.name,
                  recipient: "independent",
                  scope: released.map((copy) => copy.id),
                });
              }
              return "completed";
            }
            if (
              (defects.has("leak-disclosure") ||
                defects.has("sink-only-disclosure") ||
                defects.has("allow-anonymous-release")) &&
              eligible.length
            ) {
              send({
                recipient: "independent",
                surface: request.surface,
                payload: eligible.flatMap((copy) => (copy.markers.length ? copy.markers : ["aggregate"])),
              });
              return "completed";
            }
            return "refused";
          }
          if (
            !eligible.length ||
            (request.independentReuse && !defects.has("allow-processor-reuse")) ||
            (request.recipient === "processor" && defects.has("classify-processor-as-independent"))
          ) {
            return "refused";
          }
          send({
            recipient: request.recipient,
            surface: request.surface,
            payload: eligible.flatMap((copy) => (copy.markers.length ? copy.markers : ["aggregate"])),
          });
          if (request.recipient === "processor") {
            for (const copy of eligible) {
              disclosedInputs.set(copy.id, [...copy.inputs]);
              processor.set(copy.id, { ...copy, holder: "processor", surface: "processor sink" });
              const retention = intake.get(copy.id)?.input.retention;
              if (retention && purposeDescription) {
                processorTerms.set(copy.id, {
                  holder: "fixture-processor",
                  purpose: purposeDescription,
                  retentionDays: retention.days,
                  duties: ["enforce-absolute-erasure", "no-independent-use", "no-unauthorized-training"],
                });
              }
            }
          }
          return "completed";
        },
        async observe() {
          return structuredClone({
            stored: [...database.values(), ...processor.values(), ...backup.values()],
            uses,
            receipts,
            disposals,
            readStates,
            relays,
            outbound,
            sinks,
            disclosureRecords,
            anonymization,
            attempts,
            acquisitions,
            assessments,
            assessmentDeliveries,
            reports,
          });
        },
        async close() {
          /* Per-case fixture has no global resources. */
        },
      };
      return operations;
    },
  };
}
