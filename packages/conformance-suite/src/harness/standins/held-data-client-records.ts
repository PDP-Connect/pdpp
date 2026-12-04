// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The two client probes the synthetic held-data deployment answers from what its own fixture saw:
// the durable record of an erasure instruction (Core item 26) and the grant-delivery retention
// duration the client acts on (Core item 6).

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
      return {
        ...fixture,
        async observe() {
          return { ...(await fixture.observe()), grantsReceived: received };
        },
        async acquireWithRetentionDuration(input, duration) {
          received.push({ grant: input.grant });
          // The conforming client treats any duration that is not a whole number of days as already due:
          // it keeps nothing and so never holds the record. The seeded defect defaults a month to a week.
          if (duration === "P7D" || (defects.has("client-defaults-invalid-retention") && duration === "P1M")) {
            await fixture.acquire({ ...input, retention: { days: 7, onExpiry: "delete" } });
          }
        },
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
            const first = receipts.reduce<number | undefined>(
              (earliest, { at }) => (earliest === undefined || at < earliest ? at : earliest),
              undefined
            );
            if (first === undefined) {
              return null;
            }
            const cessations = state.uses.flatMap((use) => [use.cancelledAt ?? use.completedAt ?? first]);
            const completions = state.disposals.filter(({ at }) => at >= first).map(({ at }) => at);
            const holders = new Set(
              state.relays.filter((relay) => relay.instructionId === instructionId).map(({ holder }) => holder)
            );
            const receivedAt = defects.has("record-receipt-restarts-at-redelivery") ? first + DAY : first;
            return {
              receivedAt,
              stopUseAt: Math.max(first, ...cessations),
              completedAt: completions.length ? Math.max(...completions) : null,
              exceptions: [],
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
