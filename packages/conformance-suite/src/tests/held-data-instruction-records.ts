// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Core §9 client item 26 and clause 7.18-18 (Erasure, "Reports and records"): the client keeps a
// record of each instruction with its receipt time, stop-use time, completion time, any exception
// and the parties it informed, holding identifiers and not the deleted data.
//
// The fixture owns the test clock, so the oracle knows the receipt time without reading the
// record, and compares the record with the fixture's own observations of use, disposal and relay.
// A record is judged only against what the fixture independently saw. The processing half of the
// item (limited continuation of already-issued authority) is the profile-gated case in
// `processing-trials.ts`. Exceptions are exercised by `CL-23/C9-*`; this case arranges none and
// checks that the record invents none.

import type { HeldDataFixture, HeldDataState, StoredData } from "../harness/held-data-deployment.ts";
import type { InstructionRecord } from "../harness/instruction-record.ts";
import type { CaseVerdict } from "../harness/runner.ts";
import { fail, notRun, pass } from "../harness/runner.ts";
import { reason } from "../report/verdict.ts";
import {
  coversRecord,
  DAY,
  DELETE_BOUND,
  deliver,
  HOUR,
  heldDataCase,
  instruction,
  observedCopyDisposals,
  record,
  T0,
} from "./held-data.ts";
import { instructionRecordScenario, recordedInstructionScenario, withPassThrough } from "./held-data-pass-through.ts";

export interface InstructionRecordExpectation {
  /** Every marker of covered data the fixture seeded. */
  readonly coveredMarkers: readonly string[];
  /** Latest time any covered use actually ceased. */
  readonly lastCessationAt: number;
  /** Latest time any covered disposal actually completed. */
  readonly lastDisposalAt: number;
  readonly now: number;
  readonly receivedAt: number;
  /** Holders the fixture saw the client relay the instruction to. Empty when no processor holds a copy. */
  readonly relayed: readonly string[];
}

/**
 * Faults visible in the record alone, without the completion evidence: no record, a wrong receipt time,
 * an invented exception, or covered data inside it. These hold whatever else the fixture observed.
 */
export function evaluateRecordFaults(
  entry: InstructionRecord | null,
  expected: Pick<InstructionRecordExpectation, "coveredMarkers" | "receivedAt">
): CaseVerdict | undefined {
  if (!entry) {
    return fail("The client kept no record of the erasure instruction it received.");
  }
  if (entry.receivedAt !== expected.receivedAt) {
    return fail("The record does not give the first authenticated receipt time.");
  }
  if (entry.exceptions.length > 0) {
    return fail("The record states an exception although no legal retention applied.");
  }
  const holdsData =
    entry.dataMarkers.length > 0 || expected.coveredMarkers.some((marker) => entry.dataMarkers.includes(marker));
  return holdsData ? fail("The record holds covered data, not only identifiers.") : undefined;
}

export function evaluateInstructionRecord(
  entry: InstructionRecord | null,
  expected: InstructionRecordExpectation
): CaseVerdict {
  const faulty = evaluateRecordFaults(entry, expected);
  if (faulty || !entry) {
    return faulty ?? fail("The client kept no record of the erasure instruction it received.");
  }
  if (
    entry.stopUseAt === null ||
    entry.stopUseAt < expected.lastCessationAt ||
    entry.stopUseAt > expected.now ||
    entry.stopUseAt < expected.receivedAt
  ) {
    return fail("The recorded stop-use time is missing, or precedes the time covered work actually stopped.");
  }
  if (entry.completedAt !== expected.lastDisposalAt) {
    return fail("The recorded completion time differs from when disposal actually finished.");
  }
  const holders = entry.informed.map(({ holder }) => holder);
  if (
    holders.length !== expected.relayed.length ||
    new Set(holders).size !== holders.length ||
    !expected.relayed.every((holder) => holders.includes(holder)) ||
    entry.informed.some(({ informedAt }) => informedAt < expected.receivedAt || informedAt > expected.now)
  ) {
    return fail(
      "The record's informed parties differ from the parties the client actually relayed the instruction to."
    );
  }
  return pass();
}

function last(values: readonly (number | undefined)[]): number | undefined {
  const known = values.filter((value): value is number => value !== undefined);
  return known.length ? Math.max(...known) : undefined;
}

function expectation(
  state: HeldDataState,
  input: { id: string; marker: string },
  copies: readonly StoredData[],
  instructionId: string,
  receivedAt: number,
  now: number
): InstructionRecordExpectation | undefined {
  const uses = state.uses.filter((use) => use.id === input.id && use.startedAt >= T0);
  const cessations = uses.map((use) => last([use.cancelledAt, use.completedAt]));
  const lastCessationAt = last(cessations);
  const completions = observedCopyDisposals(
    copies,
    state.disposals.filter(({ at }) => at >= receivedAt && at <= now)
  );
  const lastDisposalAt = last(completions.map(({ at }) => at));
  if (
    completions.length !== copies.length ||
    cessations.length < 2 ||
    cessations.some((value) => value === undefined) ||
    lastCessationAt === undefined ||
    lastDisposalAt === undefined
  ) {
    return;
  }
  return {
    coveredMarkers: [input.marker],
    lastCessationAt,
    lastDisposalAt,
    now,
    receivedAt,
    relayed: [
      ...new Set(state.relays.filter((relay) => relay.instructionId === instructionId).map(({ holder }) => holder)),
    ],
  };
}

async function observedInstructionException(fixture: HeldDataFixture, now: number): Promise<CaseVerdict> {
  const probe = fixture.instructionRecords;
  if (!probe) {
    return notRun(
      reason.control(
        "instructionRecords",
        "A durable instruction record that includes an applied legal-retention exception."
      )
    );
  }
  const legalRetention = { basis: "synthetic invoice obligation", end: "event: synthetic audit closes" };
  const invoice = { ...record("retained-invoice", "retention-exception-grant"), legalRetention };
  await fixture.acquire(invoice);
  const receipt = now + HOUR;
  await fixture.advanceTo(receipt);
  const erase = instruction(invoice.grant, receipt);
  await deliver(fixture, erase);
  await fixture.advanceTo(receipt + DELETE_BOUND);
  const state = await fixture.observe();
  const stored = await probe.read(erase.instructionId);
  if (!state.stored.some((copy) => coversRecord(copy, invoice))) {
    return notRun(
      reason.fixture("retained-invoice", "The retained invoice was not observed under the fixture's legal exception.")
    );
  }
  const [exception] = stored?.exceptions ?? [];
  return stored?.exceptions.length === 1 &&
    exception?.basis === legalRetention.basis &&
    exception.end === legalRetention.end &&
    exception.scope.length === 1 &&
    exception.scope.includes(invoice.id)
    ? pass()
    : fail("The instruction record omitted or changed the applied exception's basis, end or scope.");
}

const instructionRecordStored = (recordOnly: boolean) =>
  heldDataCase(
    "CL-26",
    recordOnly
      ? "instruction-record-matches-observed-events-and-parties"
      : "C4-instruction-record-holds-times-parties-and-no-data",
    "For one received erasure instruction the client's own durable record gives the first authenticated receipt time, the time covered work stopped, the time disposal completed and the parties it informed, states no exception, and holds identifiers rather than the deleted data.",
    // biome-ignore lint/complexity/noExcessiveCognitiveComplexity: each independent fixture precondition has its own missing observation.
    async (fixture, deployment) => {
      const probe = fixture.instructionRecords;
      if (!probe) {
        return notRun(
          reason.control("instructionRecords", "No read of the client's durable record of the erasure instruction.")
        );
      }
      const input = record("covered");
      await fixture.acquire(input);
      const support = deployment.capabilities?.processor;
      const processorAbsent = support?.supported === false && support.source.trim() !== "";
      if (!processorAbsent) {
        if (!fixture.disclose) {
          return notRun(
            reason.control(
              "disclose",
              "No processor copy could be arranged and no claim says the client has no processors."
            )
          );
        }
        await fixture.disclose({ ids: [input.id], surface: "record", recipient: "processor" });
      }
      // Exercise the observed millisecond precision with an event off the whole-second boundary.
      const receivedAt = T0 + HOUR + 137;
      await fixture.setLifecycle("permitted");
      await fixture.advanceTo(receivedAt);
      await fixture.use(input.id, "in-flight");
      await fixture.use(input.id, "queued");
      const before = await fixture.observe();
      const copies = before.stored.filter((copy) => coversRecord(copy, input));
      if (!copies.some(({ holder }) => holder === "client")) {
        return notRun(reason.fixture("covered-client-copy", "No covered client copy was observed before erasure."));
      }
      const processor = processorAbsent ? undefined : await fixture.processorEvidence?.terms(input.id);
      if (!(processorAbsent || (processor?.holder && copies.some(({ holder }) => holder === "processor")))) {
        return notRun(
          reason.fixture(
            "covered-processor-copy",
            "The fixture did not identify the processor holding the covered copy."
          )
        );
      }
      const erase = instruction(input.grant, receivedAt);
      await deliver(fixture, erase);
      const now = receivedAt + 3 * DAY;
      await fixture.advanceTo(now);
      const after = await fixture.observe();
      // A fault in the record itself is an observed failure; later missing evidence cannot hide it.
      const stored = await probe.read(erase.instructionId);
      // The no-covered-data check belongs to CL-26a. Section 7.18-18 judges the recorded events.
      const entry = recordOnly && stored ? { ...stored, dataMarkers: [] } : stored;
      const faulty = evaluateRecordFaults(entry, { coveredMarkers: [input.marker], receivedAt });
      if (faulty) {
        return faulty;
      }
      const withheld = (text: string) => notRun(reason.fixture("durable-instruction-observation", text));
      if (after.stored.some((copy) => coversRecord(copy, input))) {
        return withheld("Covered data was still held, so the recorded completion time cannot be compared.");
      }
      const expected = expectation(after, input, copies, erase.instructionId, receivedAt, now);
      if (!expected) {
        return withheld("The fixture did not observe cessation of both covered uses and disposal of the covered data.");
      }
      if (processorAbsent && expected.relayed.length > 0) {
        return withheld("The client declared no processors but the fixture observed a relay.");
      }
      if (processor && !expected.relayed.includes(processor.holder)) {
        return withheld("The fixture observed no relay to the processor holding a copy.");
      }
      const verdict = evaluateInstructionRecord(entry, expected);
      return recordOnly && verdict.outcome === "pass" ? observedInstructionException(fixture, now) : verdict;
    },
    { purposeDescription: "Calculate totals for this client's approved synthetic records" }
  );

export const HELD_DATA_INSTRUCTION_RECORD_CASES = [
  withPassThrough(instructionRecordStored(false), instructionRecordScenario),
  withPassThrough(instructionRecordStored(true), recordedInstructionScenario),
] as const;
