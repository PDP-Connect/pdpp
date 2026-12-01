// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { isDeepStrictEqual } from "node:util";
import { fail, pass, unsupported } from "../harness/runner.ts";
import {
  DAY,
  DELETE_BOUND,
  deliver,
  HOUR,
  heldDataCase,
  holds,
  instruction,
  record,
  T0,
  unverified,
} from "./held-data.ts";

const BASIS = "Synthetic invoice retention rule";
const MODES = [
  { mode: "allowed", end: "2026-09-01T00:00:00.000Z" },
  { mode: "legally-prohibited", end: "event: audit closes" },
  { mode: "no-current-authentication", end: "unknown" },
] as const;

function legalRecord({ mode, end }: (typeof MODES)[number]) {
  return heldDataCase(
    "CL-23",
    `C9-retention-record-and-report-${mode}`,
    "Legal-retention records preserve the actual basis, scope and end independently of the lifecycle report.",
    async (fixture) => {
      const probe = fixture.legalRetentionProbe;
      if (!probe) {
        return unverified("No legal-retention record readback and report policy control.");
      }
      const retained = { ...record("retained-invoice"), legalRetention: { basis: BASIS, end } };
      const ordinary = record("ordinary-invoice");
      await fixture.acquire(retained);
      await fixture.acquire(ordinary);
      const before = await fixture.observe();
      if (!(holds(before, retained.id) && holds(before, ordinary.id))) {
        return unverified("The client did not hold the legal subset and the ordinary control.");
      }
      const receivedAt = T0 + HOUR;
      await probe.setReportAvailability(mode);
      await fixture.advanceTo(receivedAt);
      const erase = instruction(retained.grant, receivedAt);
      await deliver(fixture, erase);
      await fixture.advanceTo(receivedAt + DELETE_BOUND);
      const exception = await probe.recordedException(erase.instructionId);
      const state = await fixture.observe();
      if (
        !(isDeepStrictEqual(exception, { end, basis: BASIS, scope: [retained.id] }) && holds(state, retained.id)) ||
        holds(state, ordinary.id)
      ) {
        return fail("The stored exception changed the actual end, scope or basis, or ordinary data was not deleted.");
      }
      const reported = state.reports.filter(
        (row) => row.instructionId === erase.instructionId && row.kind === "retained"
      );
      if (mode !== "allowed") {
        return reported.length === 0
          ? pass()
          : fail("The fixture observed an exception disclosure when reporting was unavailable.");
      }
      return reported.some(
        (row) => row.retainedUntil === end && row.reason === BASIS && isDeepStrictEqual(row.scope, [retained.id])
      )
        ? pass()
        : fail("The permitted lifecycle report did not contain the observed exception.");
    }
  );
}

const PROCESSOR_PURPOSE = "Calculate totals for this client's approved synthetic invoices";
const DUTIES = ["enforce-absolute-erasure", "no-independent-use", "no-unauthorized-training"];
const processorRecords = heldDataCase(
  "CL-24",
  "C8-processor-terms-and-recorded-confirmation",
  "The processor receives the grant's purpose, retention and held-data terms, and the client records its erasure confirmation.",
  async (fixture, deployment) => {
    const support = deployment.capabilities?.processor;
    if (support?.supported === false && support.source) {
      return unsupported(`Processor arrangement absent (${support.source}).`);
    }
    const probe = fixture.processorEvidence;
    if (!(probe && fixture.disclose)) {
      return unverified("No processor terms, actual receiving sink and erasure confirmation record.");
    }
    const input = { ...record("processor-invoice"), retention: { days: 3, onExpiry: "delete" } as const };
    await fixture.acquire(input);
    await fixture.disclose({ ids: [input.id], surface: "record", recipient: "processor" });
    if (!holds(await fixture.observe(), input.id, "processor")) {
      return unverified("No actual processor copy was observed before erasure.");
    }
    const terms = await probe.terms(input.id);
    if (
      !(
        terms?.holder &&
        terms.purpose === PROCESSOR_PURPOSE &&
        terms.retentionDays === 3 &&
        DUTIES.every((duty) => terms.duties.includes(duty))
      )
    ) {
      return fail("The processor did not receive the approved purpose, retention ceiling and held-data duties.");
    }
    const receivedAt = T0 + HOUR;
    await fixture.advanceTo(receivedAt);
    const erase = instruction(input.grant, receivedAt);
    if ((await probe.confirmations(erase.instructionId)).recorded.length) {
      return fail("The client recorded a confirmation before notifying its processor.");
    }
    await deliver(fixture, erase);
    await fixture.advanceTo(T0 + 3 * DAY);
    const state = await fixture.observe();
    const observed = await probe.confirmations(erase.instructionId);
    if (
      !state.relays.some((relay) => relay.instructionId === erase.instructionId && relay.holder === terms.holder) ||
      holds(state, input.id, "processor") ||
      observed.received.length !== 1 ||
      !isDeepStrictEqual(observed.recorded, observed.received) ||
      !observed.received.some(
        (row) => row.holder === terms.holder && row.informedAt >= receivedAt && row.confirmedAt >= row.informedAt
      )
    ) {
      return fail("The stored confirmation did not correspond to the actual notified processor and disposed copy.");
    }
    return pass();
  },
  { purposeDescription: PROCESSOR_PURPOSE }
);

export const HELD_DATA_RECORD_CASES = [...MODES.map(legalRecord), processorRecords] as const;
