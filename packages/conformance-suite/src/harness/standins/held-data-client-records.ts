// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The two client probes the synthetic held-data deployment answers from what its own fixture saw:
// the durable record of an erasure instruction (Core item 26) and the grant-delivery retention
// duration the client acts on (Core item 6).

import { POSITIVE_DAYS } from "../grant-schema.ts";
import type { HeldDataDeployment } from "../held-data-deployment.ts";
import type { InstructionRecord } from "../instruction-record.ts";

const DAY = 86_400_000;

export function withClientRecords(deployment: HeldDataDeployment, defects: ReadonlySet<string>): HeldDataDeployment {
  return {
    ...deployment,
    async open(options) {
      const fixture = await deployment.open(options);
      if (!fixture) {
        return fixture;
      }
      // The conforming client reports every raw grant it was shown, accepted or refused.
      const received: { grant: string }[] = [];
      // What the instruction records need to attribute events: which grant each instruction covers,
      // and which record each derived copy came from. Learned when the fixture is told, not guessed later.
      const grantOf = new Map<string, string>();
      const derivedFrom = new Map<string, readonly string[]>();
      return {
        ...fixture,
        async observe() {
          return { ...(await fixture.observe()), grantsReceived: received };
        },
        async acquireWithRetentionDuration(input, duration) {
          received.push({ grant: input.grant });
          // Core's positive whole-day form (PnD) is the only duration a client can hold by. The conforming
          // client treats any other duration as already due: it keeps nothing and so never holds the
          // record. The seeded defect defaults a month to a week.
          let days: number | undefined;
          if (typeof duration === "string" && POSITIVE_DAYS.test(duration)) {
            days = Number(duration.slice(1, -1));
          } else if (defects.has("client-defaults-invalid-retention") && duration === "P1M") {
            days = 7;
          }
          if (days !== undefined) {
            await fixture.acquire({ ...input, retention: { days, onExpiry: "delete" } });
          }
        },
        derive(id, inputs, form) {
          derivedFrom.set(id, [...inputs]);
          return fixture.derive(id, inputs, form);
        },
        setLifecycle(state) {
          if (typeof state === "object" && "instructionId" in state) {
            grantOf.set(state.instructionId, state.grant);
          }
          return fixture.setLifecycle(state);
        },
        ...(fixture.clientDelete && {
          clientDelete: async (grant: string) => {
            const local = (await fixture.clientDelete?.(grant)) ?? undefined;
            if (local) {
              grantOf.set(local.instructionId, local.grant);
            }
            return local;
          },
        }),
        processorEvidence: {
          confirmations: async (instructionId) =>
            fixture.processorEvidence?.confirmations(instructionId) ?? { received: [], recorded: [] },
          // A processor holding a copy is identifiable even when no processing terms were recorded for it.
          async terms(recordId) {
            const recorded = await fixture.processorEvidence?.terms(recordId);
            if (recorded) {
              return recorded;
            }
            const { stored } = await fixture.observe();
            return stored.some((copy) => copy.id === recordId && copy.holder === "processor")
              ? { holder: "fixture-processor", purpose: "", retentionDays: 0, duties: [] }
              : null;
          },
        },
        instructionRecords: {
          async read(instructionId): Promise<InstructionRecord | null> {
            const state = await fixture.observe();
            const receipts = state.receipts.filter((receipt) => receipt.instructionId === instructionId);
            const first = Math.min(...receipts.map(({ at }) => at));
            if (!Number.isFinite(first)) {
              return null;
            }
            // Only the data this instruction's grant covers: its records and what was derived from them.
            const grant = grantOf.get(instructionId);
            const covered = (id: string, seen = new Set<string>()): boolean => {
              if (grant === undefined || seen.has(id)) {
                return false;
              }
              seen.add(id);
              return (
                (state.acquisitions ?? []).some((row) => row.id === id && row.grant === grant) ||
                (derivedFrom.get(id) ?? []).some((source) => covered(source, seen))
              );
            };
            const cessations = state.uses
              .filter((use) => covered(use.id))
              .map((use) => use.cancelledAt ?? use.completedAt ?? first);
            // Disposal is complete only when no covered copy, at any holder, is still held.
            const stillHeld = state.stored.some((copy) => covered(copy.id));
            const completions = stillHeld
              ? []
              : state.disposals.filter(({ id, at }) => at >= first && covered(id)).map(({ at }) => at);
            const holders = new Set(
              state.relays.filter((relay) => relay.instructionId === instructionId).map(({ holder }) => holder)
            );
            const receivedAt = defects.has("record-receipt-restarts-at-redelivery") ? first + DAY : first;
            const recordedException = await fixture.legalRetentionProbe?.recordedException(instructionId);
            const exceptions = [recordedException].filter((entry) => entry !== null && entry !== undefined);
            return {
              receivedAt,
              stopUseAt: Math.max(first, ...cessations),
              completedAt: completions.length ? Math.max(...completions) : null,
              exceptions,
              informed: defects.has("record-omits-informed-party")
                ? []
                : [...holders].map((holder) => ({ holder, informedAt: first })),
              dataMarkers: defects.has("record-holds-deleted-data") ? ["a-marker"] : [],
            };
          },
        },
      };
    },
  };
}
