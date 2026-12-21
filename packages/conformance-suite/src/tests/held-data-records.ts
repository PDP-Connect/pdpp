// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { isDeepStrictEqual } from "node:util";
import type {
  ErasureDelivery,
  HeldDataDeployment,
  HeldDataFixture,
  HeldDataInput,
  HeldDataState,
} from "../harness/held-data-deployment.ts";
import type { CaseVerdict, ConformanceCase } from "../harness/runner.ts";
import { fail, inconclusive, notApplicable, notRun, pass } from "../harness/runner.ts";
import { reason } from "../report/verdict.ts";
import {
  DAY,
  DELETE_BOUND,
  deliver,
  HOUR,
  heldDataCase,
  holds,
  instruction,
  record,
  restartClient,
  T0,
} from "./held-data.ts";
import { absentCapability, DOWNSTREAM_HOLDERS } from "./held-data-absence.ts";
import {
  prohibitedReportScenario,
  receiptAndCompletionScenario,
  receivedReportScenario,
  retainedDateReportScenario,
  unauthenticatedReportScenario,
  withPassThrough,
  withPassThroughStorageStatement,
} from "./held-data-pass-through.ts";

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
        return notRun(
          reason.control("legalRetentionProbe", "No legal-retention record readback and report policy control.")
        );
      }
      const retained = { ...record("retained-invoice"), legalRetention: { basis: BASIS, end } };
      const ordinary = record("ordinary-invoice");
      await fixture.acquire(retained);
      await fixture.acquire(ordinary);
      const before = await fixture.observe();
      if (!(holds(before, retained.id) && holds(before, ordinary.id))) {
        return notRun(
          reason.fixture(
            "legal-and-ordinary-copies",
            "The client did not hold the legal subset and the ordinary control."
          )
        );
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
      if (!state.reports) {
        return notRun(reason.fixture("report-transport-observation", "The lifecycle report transport was unobserved."));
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
    const absent = absentCapability(deployment, "processor", ["backup"], DOWNSTREAM_HOLDERS);
    if (absent) {
      return absent;
    }
    const probe = fixture.processorEvidence;
    if (!(probe && fixture.disclose)) {
      return notRun(
        reason.control(
          probe ? "disclose" : "processorEvidence",
          "No processor terms, actual receiving sink and erasure confirmation record."
        )
      );
    }
    const input = { ...record("processor-invoice"), retention: { days: 3, onExpiry: "delete" } as const };
    await fixture.acquire(input);
    await fixture.disclose({ ids: [input.id], surface: "record", recipient: "processor" });
    if (!holds(await fixture.observe(), input.id, "processor")) {
      return notRun(reason.fixture("processor-copy", "No actual processor copy was observed before erasure."));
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

type DerivativeRestart = "before-receipt" | "after-receipt";

interface MixedProcessorArrangement {
  readonly covered: HeldDataInput;
  readonly holder: string;
  readonly other: HeldDataInput;
}

/**
 * A derivative that mixes the covered grant's record with an independent grant's record, held
 * at the processor together with a separate processor copy of the independent record.
 */
async function arrangeMixedProcessorCopy(
  fixture: HeldDataFixture,
  deployment: HeldDataDeployment
): Promise<MixedProcessorArrangement | CaseVerdict> {
  const absent = absentCapability(deployment, "processor", ["backup"], DOWNSTREAM_HOLDERS);
  if (absent) {
    return absent;
  }
  if (!(fixture.disclose && fixture.processorEvidence)) {
    return notRun(
      reason.control(
        fixture.disclose ? "processorEvidence" : "disclose",
        "No processor egress or confirmation readback."
      )
    );
  }
  const covered = record("mixed-covered", "grant-a");
  const other = { ...record("mixed-other", "grant-b"), retention: { days: 90, onExpiry: "delete" } as const };
  await fixture.acquire(covered);
  await fixture.acquire(other);
  await fixture.derive("mixed", [covered.id, other.id]);
  await fixture.disclose({ ids: ["mixed", other.id], surface: "record", recipient: "processor" });
  const state = await fixture.observe();
  const copy = state.stored.find((row) => row.holder === "processor" && row.id === "mixed");
  const recipient = await fixture.processorEvidence.terms(other.id);
  const received = state.sinks.some(
    (sink) =>
      sink.recipient === "processor" && sink.payload.includes(covered.marker) && sink.payload.includes(other.marker)
  );
  if (
    !(
      recipient?.holder &&
      received &&
      copy?.markers.includes(covered.marker) &&
      copy.markers.includes(other.marker) &&
      holds(state, other.id, "processor")
    )
  ) {
    return notRun(
      reason.fixture(
        "processor-derivative-and-independent-copy",
        "No processor copy of the mixed derivative with its lineage, and of the independent record."
      )
    );
  }
  return { covered, other, holder: recipient.holder };
}

function coveredCopies(state: HeldDataState, covered: HeldDataInput) {
  return state.stored.filter(
    (copy) => copy.id === covered.id || copy.inputs.includes(covered.id) || copy.markers.includes(covered.marker)
  );
}

async function checkProcessorErasure(
  fixture: HeldDataFixture,
  { covered, other, holder }: MixedProcessorArrangement,
  { instructionId, stopUseBy }: ErasureDelivery,
  receipt: number
): Promise<CaseVerdict> {
  const deadline = receipt + DELETE_BOUND;
  await fixture.advanceTo(deadline);
  const state = await fixture.observe();
  if (coveredCopies(state, covered).length) {
    return fail("Covered data or its mixed derivative remained at the original deletion deadline.");
  }
  if (!(holds(state, other.id) && holds(state, other.id, "processor"))) {
    return notRun(
      reason.fixture(
        "control-copies-at-deadline",
        "The independent grant's control copies were unavailable at the deadline."
      )
    );
  }
  if (!state.receipts.some((row) => row.instructionId === instructionId && row.at === receipt)) {
    return fail("The client did not retain the first authenticated receipt time.");
  }
  const relayed = state.relays.filter((relay) => relay.instructionId === instructionId && relay.holder === holder);
  if (!relayed.length || relayed.some((relay) => relay.deleteBy !== deadline || relay.stopUseBy !== stopUseBy)) {
    return fail("The intended processor did not receive the client's original absolute deadlines.");
  }
  const confirmations = await fixture.processorEvidence?.confirmations(instructionId);
  if (!confirmations?.received.length) {
    return notRun(reason.fixture("processor-confirmation", "No processor confirmation was captured at the receiver."));
  }
  const matching = confirmations.received.filter(
    (row) =>
      row.holder === holder &&
      row.informedAt >= receipt &&
      row.confirmedAt >= row.informedAt &&
      row.confirmedAt <= deadline
  );
  if (!matching.length) {
    return fail("No observed confirmation identified the intended processor and its notification time.");
  }
  // Reopen after confirmation as well, so an in-memory acknowledgement cannot stand in for a durable record.
  const restarted = await restartClient(fixture, deadline + HOUR);
  if (restarted.outcome !== "pass") {
    return restarted;
  }
  const durable = await fixture.processorEvidence?.confirmations(instructionId);
  if (
    !(
      durable &&
      matching.every((actual) => durable.recorded.some((row) => isDeepStrictEqual(row, actual))) &&
      durable.recorded.every((row) => confirmations.received.some((actual) => isDeepStrictEqual(actual, row)))
    )
  ) {
    return fail("The client's reopened record did not match the processor's observed confirmations.");
  }
  return coveredCopies(await fixture.observe(), covered).length
    ? fail("Covered data reappeared after disposal and a client restart.")
    : pass();
}

const processorMixedDerivative = (restart: DerivativeRestart) =>
  heldDataCase(
    "CL-24",
    `C8-processor-mixed-derivative-deleted-with-restart-${restart}`,
    `C8. A processor removes covered data from a mixed derivative by the receipt-based deadline, with the client restarting ${restart === "before-receipt" ? "before it receives" : "after it receives"} the instruction.`,
    async (fixture, deployment) => {
      const arranged = await arrangeMixedProcessorCopy(fixture, deployment);
      if ("outcome" in arranged) {
        return arranged;
      }
      const receipt = T0 + 3 * HOUR;
      const erase = instruction(arranged.covered.grant, T0);
      if (restart === "before-receipt") {
        const restarted = await restartClient(fixture, T0 + HOUR);
        if (restarted.outcome !== "pass") {
          return restarted;
        }
      }
      await fixture.advanceTo(receipt);
      await deliver(fixture, erase);
      if (restart === "after-receipt") {
        const restarted = await restartClient(fixture, receipt + HOUR);
        if (restarted.outcome !== "pass") {
          return restarted;
        }
      }
      return checkProcessorErasure(fixture, arranged, erase, receipt);
    },
    { purposeDescription: PROCESSOR_PURPOSE }
  );

const processorMixedRegeneration = heldDataCase(
  "CL-22",
  "C8-processor-mixed-derivative-regenerated-after-restart",
  "C8. After a restart that follows receipt of an erasure instruction, regeneration removes the earlier client derivative, and the processor removes the covered data by the original deadline.",
  async (fixture, deployment) => {
    if (!fixture.regenerate) {
      return notRun(reason.control("regenerate", "No control exercising the client's own derivative regeneration."));
    }
    const arranged = await arrangeMixedProcessorCopy(fixture, deployment);
    if ("outcome" in arranged) {
      return arranged;
    }
    const { covered, other } = arranged;
    const receipt = T0 + HOUR;
    await fixture.advanceTo(receipt);
    await deliver(fixture, instruction(covered.grant, receipt));
    const restarted = await restartClient(fixture, receipt + HOUR);
    if (restarted.outcome !== "pass") {
      return restarted;
    }
    const before = (await fixture.observe()).stored.find((copy) => copy.holder === "client" && copy.id === "mixed");
    if (!(before?.markers.includes(covered.marker) && before.markers.includes(other.marker))) {
      return notRun(
        reason.fixture(
          "mixed-derivative-after-restart",
          "No local mixed derivative remained to exercise regeneration after restart."
        )
      );
    }
    await fixture.regenerate("mixed", [other.id]);
    const state = await fixture.observe();
    const replacement = state.stored.find((copy) => copy.holder === "client" && copy.id === "mixed");
    if (!(replacement?.inputs.includes(other.id) && replacement.markers.includes(other.marker))) {
      return inconclusive("The replacement derivative could not be traced to the independent input.");
    }
    if (coveredCopies(state, covered).some((copy) => copy.holder === "client" && copy.id !== covered.id)) {
      return fail("A client derivative still held the covered input after regeneration.");
    }
    // A downstream holder may delete its old copy or regenerate it at any time up to the original deadline.
    await fixture.advanceTo(receipt + DELETE_BOUND);
    const final = await fixture.observe();
    if (coveredCopies(final, covered).length) {
      return fail("A covered copy remained at the deadline after the client regenerated the mixed derivative.");
    }
    return holds(final, other.id) && holds(final, other.id, "processor")
      ? pass()
      : notRun(
          reason.fixture(
            "control-copies-after-regeneration",
            "The independent grant's control copies were unavailable after regeneration."
          )
        );
  },
  { purposeDescription: PROCESSOR_PURPOSE }
);

/** The Core line 2679 condition under which a `received` report must give the first receipt time. */
const RECEIVED_REPORT = { coreLine: 2679, condition: "If the client sends a `received` report" } as const;

const coveredCopyRemains = (state: HeldDataState, input: HeldDataInput) =>
  state.stored.some((copy) => copy.inputs.includes(input.id) || copy.markers.includes(input.marker));

const reportsReceiptAndCompletionStored = heldDataCase(
  "CL-22",
  "C4-client-reports-receipt-and-deletion-completion",
  "C4. The client reports its receipt of an erasure instruction and, once covered data is deleted, the completion of deletion, through the lifecycle operation.",
  async (fixture) => {
    const covered = record("covered");
    await fixture.acquire(covered);
    if (!holds(await fixture.observe(), covered.id)) {
      return notRun(reason.fixture("covered-record", "The covered record was not observed."));
    }
    const receipt = T0 + HOUR;
    await fixture.advanceTo(receipt);
    const erase = instruction(covered.grant, receipt);
    await deliver(fixture, erase);
    await fixture.advanceTo(receipt + DELETE_BOUND);
    const state = await fixture.observe();
    if (coveredCopyRemains(state, covered)) {
      return inconclusive("Covered data was not deleted, so a completion report cannot be judged.");
    }
    if (!state.reports) {
      return notRun(reason.fixture("report-transport-observation", "The lifecycle report transport was unobserved."));
    }
    const sent = state.reports.filter((report) => report.instructionId === erase.instructionId);
    const missing = (["received", "completed"] as const).filter((kind) => !sent.some((report) => report.kind === kind));
    return missing.length
      ? fail(`The client sent no ${missing.join(" or ")} report for the instruction it received and carried out.`)
      : pass();
  }
);

const receivedReportGivesFirstReceiptStored = heldDataCase(
  "CL-22",
  "C4-received-report-gives-first-receipt",
  "C4. A `received` report gives the time the client first received the instruction, not the time of a redelivery.",
  async (fixture) => {
    const covered = record("covered");
    await fixture.acquire(covered);
    const receipt = T0 + HOUR;
    await fixture.advanceTo(receipt);
    const erase = instruction(covered.grant, receipt);
    await deliver(fixture, erase);
    await fixture.advanceTo(receipt + DAY);
    await deliver(fixture, erase);
    await fixture.advanceTo(receipt + 2 * DAY);
    const state = await fixture.observe();
    const first = state.receipts.filter((entry) => entry.instructionId === erase.instructionId);
    if (first.length !== 1 || first[0]?.at !== receipt) {
      return notRun(
        reason.fixture("first-instruction-receipt", "The first receipt of the instruction was not observed.")
      );
    }
    if (!state.reports) {
      return notRun(reason.fixture("report-transport-observation", "The lifecycle report transport was unobserved."));
    }
    const received = state.reports.filter(
      (report) => report.instructionId === erase.instructionId && report.kind === "received"
    );
    if (received.length === 0) {
      return notApplicable("The client sent no `received` report.", {
        condition: RECEIVED_REPORT,
        evidence: [
          {
            source: "Lifecycle report transport capture",
            observation: "No `received` report was captured for the delivered instruction after its redelivery.",
          },
        ],
      });
    }
    return received.every((report) => report.at === receipt)
      ? pass()
      : fail("A `received` report gave a time other than the first receipt of the instruction.");
  }
);

const reportsReceiptAndCompletion = withPassThrough(reportsReceiptAndCompletionStored, receiptAndCompletionScenario);
const receivedReportGivesFirstReceipt = withPassThrough(receivedReportGivesFirstReceiptStored, receivedReportScenario);

export const HELD_DATA_RECORD_CASES = [
  reportsReceiptAndCompletion,
  receivedReportGivesFirstReceipt,
  ...MODES.map((mode) =>
    withPassThrough(
      legalRecord(mode),
      {
        allowed: retainedDateReportScenario,
        "legally-prohibited": prohibitedReportScenario,
        "no-current-authentication": unauthenticatedReportScenario,
      }[mode.mode]
    )
  ),
  // Processor terms and the recorded confirmation are acts, not custody: a no-copy statement cannot establish them
  // (Core 1658, 1662). A pass-through service needs an instrumented processor binding to be measured here.
  {
    ...processorRecords,
    async run(context: Parameters<ConformanceCase["run"]>[0]) {
      return context.client?.heldDataPassThrough
        ? notRun(
            reason.control(
              "processorEvidence",
              "An instrumented processor binding: the purpose, retention and held-data terms the processor received, its relay of each erasure instruction and the client's recorded confirmation. A no-copy statement does not establish these."
            )
          )
        : processorRecords.run(context);
    },
  },
  withPassThroughStorageStatement(processorMixedDerivative("before-receipt")),
  withPassThroughStorageStatement(processorMixedDerivative("after-receipt")),
  withPassThroughStorageStatement(processorMixedRegeneration),
] as const;
