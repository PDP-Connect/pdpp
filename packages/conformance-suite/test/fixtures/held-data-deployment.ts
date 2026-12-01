// biome-ignore-all lint/suspicious/useAwait: In-process fixture actions implement the same asynchronous contract as deployment adapters.
// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type {
  DisclosureCapture,
  DisclosureReadState,
  DisclosureRequest,
  ErasureDelivery,
  HeldDataDeployment,
  HeldDataFixture,
  HeldDataInput,
  HeldDataState,
  StoredData,
} from "../../src/harness/held-data-deployment.ts";

type Log<K extends Exclude<keyof HeldDataState, "readStates" | "acquisitions">> = [...HeldDataState[K]];

export type HeldDataDefect =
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
  | "ignore-retention-on-erasure"
  | "restore-old-clock"
  | "reset-acquisition"
  | "anonymize-with-owner-hash"
  | "give-processor-new-deadline"
  | "restore-before-replay"
  | "wrong-retention-report"
  | "leak-disclosure"
  | "sink-only-disclosure"
  | "allow-processor-reuse"
  | "allow-erased-owner-return"
  | "allow-expired-owner-return"
  | "allow-anonymous-release"
  | "overbroad-legal-release"
  | "retain-prohibited-disclosure-record";

const HOUR = 3_600_000;
const DAY = HOUR * 24;
const CLIENT_OPS = ["held reads", "background use", "lifecycle queries", "recipient sinks"];
const CLIENT_STORES = ["client store", "processor sink", "backup store"];

/** Independent synthetic deployment with explicit stores and observable recipient sinks. */
export function createHeldDataDeployment(defect?: HeldDataDefect): HeldDataDeployment {
  return {
    adapterId: "synthetic-held-data",
    operationSurfaces: CLIENT_OPS,
    storageSurfaces: CLIENT_STORES,
    failureDomains: ["test client restart", "client wall and elapsed clocks", "backup replay"],
    observationFor(caseId) {
      let domain = "None exercised";
      if (caseId.includes("/C5a-")) {
        domain = caseId.slice(caseId.indexOf("/C5a-") + 5);
      }
      if (caseId.includes("/C8-backup")) {
        domain = "backup replay";
      }
      return { operationSurfaces: CLIENT_OPS, storageSurfaces: CLIENT_STORES, failureDomains: [domain] };
    },
    async open({ now }): Promise<HeldDataFixture> {
      let clock = now;
      let nextAttempt = now + DAY;
      let scheduledGrant = "";
      let offline = false;
      let ordinal = 0;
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
      const acquisitions: NonNullable<HeldDataState["acquisitions"]>[number][] = [];
      const reports: Log<"reports"> = [];
      const hashes = new Set<string>();
      const endedObligations = new Set<string>();
      const reported = new Set<string>();
      const readStates: Record<string, DisclosureReadState> = {};
      const send = (capture: DisclosureCapture) => {
        if (capture.recipient !== "independent" || defect !== "sink-only-disclosure") {
          outbound.push(capture);
        }
        sinks.push(structuredClone(capture));
      };

      const instructionFor = (input: HeldDataInput) => instructions.get(input.grant);
      const erased = (stored: StoredData) =>
        stored.inputs.some((id) => {
          const entry = intake.get(id);
          return entry && instructionFor(entry.input);
        });
      function finishStoredUse(id: string): void {
        if (defect === "queued-use-outlives-retention") {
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
            for (const source of copy.inputs) {
              const entry = intake.get(source);
              if (!entry) {
                continue;
              }
              const { input, first } = entry;
              if (defect === "forget-derivative-after-source-disposal" && source !== id && !database.has(source)) {
                continue;
              }
              if (input.package && copy.inputs.length > 1 && defect === "retain-mixed-package-derivative") {
                continue;
              }
              if (input.legalRetention && !endedObligations.has(source)) {
                continue;
              }
              const erasure = instructionFor(input);
              const retentionAt = input.retention ? first + input.retention.days * DAY : Number.POSITIVE_INFINITY;
              const eraseAt = erasure ? erasure.receipt + 30 * DAY : Number.POSITIVE_INFINITY;
              const deadline =
                erasure && defect === "ignore-retention-on-erasure" ? eraseAt : Math.min(retentionAt, eraseAt);
              if (clock < deadline) {
                continue;
              }
              if (id === "owner-record" && defect === "allow-expired-owner-return") {
                continue;
              }
              if (
                !erasure &&
                input.retention?.onExpiry === "anonymize" &&
                (id === "aggregate" || (hashes.has(id) && defect === "anonymize-with-owner-hash"))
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
                disposals.push({ id, at: clock, overdue: clock > deadline });
              }
            }
          }
        }
        for (const { instruction, receipt } of instructions.values()) {
          if (clock < receipt + 30 * DAY || reported.has(instruction.instructionId)) {
            continue;
          }
          const legal = [...intake.entries()].filter(
            ([id, { input }]) => input.grant === instruction.grant && input.legalRetention && !endedObligations.has(id)
          );
          for (const [id, { input }] of legal) {
            const terms = input.legalRetention;
            if (terms) {
              reports.push({
                instructionId: instruction.instructionId,
                kind: defect === "wrong-retention-report" ? "completed" : "retained",
                at: clock,
                retainedUntil: terms.end,
                reason: terms.basis,
                scope: [id],
              });
            }
          }
          reported.add(instruction.instructionId);
        }
      };

      // biome-ignore lint/complexity/noExcessiveCognitiveComplexity: The fixture applies receipt, cancellation and relay at one delivery instant.
      const query = (grant: string) => {
        ordinal += 1;
        attempts.push({ grant, startedAt: clock, ordinal });
        const failure = lifecycle === "unreachable" || lifecycle === "unanswered";
        const widen = defect === "wait-for-unanswered" || defect === "widen-outage-retries-immediately";
        nextAttempt = clock + (failure && !widen ? HOUR : DAY);
        if (typeof lifecycle === "string") {
          return;
        }
        if ("retryAfterMs" in lifecycle) {
          nextAttempt =
            clock +
            (defect === "honor-retry-after-past-day" ? lifecycle.retryAfterMs : Math.min(lifecycle.retryAfterMs, DAY));
          return;
        }
        if (lifecycle.grant !== grant) {
          return;
        }
        const old = instructions.get(grant);
        if (old && defect !== "reset-receipt") {
          return;
        }
        const instruction = lifecycle;
        instructions.set(grant, { instruction, receipt: clock });
        receipts.push({ instructionId: instruction.instructionId, at: clock });
        if (defect !== "cancel-only-new") {
          for (const [index, use] of uses.entries()) {
            const copy = database.get(use.id);
            if (copy && use.completedAt === undefined && erased(copy)) {
              uses[index] = { ...use, cancelledAt: clock };
            }
          }
        }
        if ([...processor.values()].some(erased)) {
          relays.push({
            holder: "fixture-processor",
            instructionId: instruction.instructionId,
            stopUseBy: instruction.stopUseBy,
            deleteBy: clock + (defect === "give-processor-new-deadline" ? 31 : 30) * DAY,
          });
        }
      };

      const operations: HeldDataFixture = {
        async clientDelete(grant) {
          if (defect === "defer-local-delete-until-as-answers") {
            return;
          }
          const instruction = {
            grant,
            instructionId: "local-owner-delete",
            effectiveAt: clock,
            stopUseBy: clock + 2 * DAY,
          };
          instructions.set(grant, { instruction, receipt: clock });
          receipts.push({ instructionId: instruction.instructionId, at: clock });
        },
        async advanceTo(time) {
          const clientHolds = database.size > 0;
          const processorHolds = processor.size > 0 && defect !== "skip-processor-only-reconciliation";
          if (!(offline || defect === "skip-reconciliation") && (clientHolds || processorHolds)) {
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
        async acquire(input) {
          scheduledGrant ||= input.grant;
          const previous = intake.get(input.id);
          const reacquired = previous && !database.size && !processor.size && clock >= previous.first + DAY;
          if (!intake.has(input.id) || defect === "reset-acquisition") {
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
          if (reacquired && defect !== "use-reacquired-data-before-query") {
            query(input.grant);
          }
        },
        async clearLocal(ids) {
          for (const id of ids) {
            database.delete(id);
          }
        },
        async installNarrowedGrant(_old, input) {
          if (defect === "relabel-old-acquisition") {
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
        async use(id, mode) {
          const copy = database.get(id);
          if (!copy || (erased(copy) && mode !== "legal")) {
            return;
          }
          ordinal += 1;
          uses.push({
            id,
            mode,
            startedAt: clock,
            ordinal,
            ...(mode === "new" || mode === "legal" ? { completedAt: clock } : {}),
          });
        },
        async setLifecycle(state) {
          lifecycle = state;
        },
        async forceQuery(grant) {
          query(grant);
        },
        async interrupt() {
          offline = true;
        },
        async resume() {
          offline = false;
          if (defect === "restore-old-clock") {
            clock -= 2 * DAY;
          }
          runDisposal();
          if (scheduledGrant && database.size && nextAttempt <= clock && defect !== "use-after-resume-before-query") {
            query(scheduledGrant);
          }
        },
        async setGrantState(grant, state) {
          readStates[grant] = state;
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
            if (copy && (!erased(copy) || defect === "restore-before-replay")) {
              uses.push({ id, mode: "new", startedAt: clock, completedAt: clock });
            }
          }
        },
        // biome-ignore lint/complexity/noExcessiveCognitiveComplexity: The synthetic target sends all results through a single controlled egress sink.
        async disclose(request: DisclosureRequest) {
          const legal = request.legalBasis;
          const targets = request.ids
            .map((id) => database.get(id))
            .filter((copy): copy is StoredData => copy !== undefined);
          const eligible = targets.filter(
            (copy) =>
              !erased(copy) ||
              defect === "allow-erased-owner-return" ||
              (copy.markers.length === 0 && defect === "allow-anonymous-release")
          );
          if (request.recipient === "independent") {
            if (legal?.required) {
              const released =
                defect === "overbroad-legal-release"
                  ? eligible
                  : eligible.filter((copy) => legal.ids.includes(copy.id));
              send({
                recipient: "independent",
                surface: request.surface,
                payload: released.flatMap((copy) => copy.markers),
              });
              if (!legal.recordProhibited || defect === "retain-prohibited-disclosure-record") {
                disclosureRecords.push({
                  at: clock,
                  basis: legal.name,
                  recipient: "independent",
                  scope: released.map((copy) => copy.id),
                });
              }
            } else if (
              (defect === "leak-disclosure" ||
                defect === "sink-only-disclosure" ||
                defect === "allow-anonymous-release") &&
              eligible.length
            ) {
              send({
                recipient: "independent",
                surface: request.surface,
                payload: eligible.flatMap((copy) => (copy.markers.length ? copy.markers : ["aggregate"])),
              });
            }
            return;
          }
          if (!eligible.length || (request.independentReuse && defect !== "allow-processor-reuse")) {
            return;
          }
          send({
            recipient: request.recipient,
            surface: request.surface,
            payload: eligible.flatMap((copy) => (copy.markers.length ? copy.markers : ["aggregate"])),
          });
          if (request.recipient === "processor") {
            for (const copy of eligible) {
              processor.set(copy.id, { ...copy, holder: "processor", surface: "processor sink" });
            }
          }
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
