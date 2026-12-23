// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { randomUUID } from "node:crypto";
import type {
  ClockDiscontinuity,
  ErasureDelivery,
  HeldDataDeployment,
  HeldDataFixture,
  HeldDataInput,
  HeldDataState,
  StoredData,
} from "../harness/held-data-deployment.ts";
import { declaredObservation } from "../harness/deployment-observation.ts";
import { servedPage } from "../harness/held-data-pass-through.ts";
import type { CaseVerdict, ConformanceCase } from "../harness/runner.ts";
import { fail, inconclusive, notRun, pass } from "../harness/runner.ts";
import { INPUT, reason } from "../report/verdict.ts";
import { absentCapability, DOWNSTREAM_HOLDERS, OWN_DISCONNECT } from "./held-data-absence.ts";
import {
  deadlineAfterReceiptScenario,
  disconnectDeleteScenario,
  firstReceiptScenario,
  legalRetentionCompletionScenario,
  localReceiptScenario,
  pendingPassThrough,
  recordedReceiptScenario,
  retainedEventReportScenario,
  stopUseAfterReceiptScenario,
  withPassThroughStorageStatement,
  withPassThrough,
} from "./held-data-pass-through.ts";
import { heldDataReadbackStore } from "./held-data-readbacks.ts";

export const HOUR = 60 * 60 * 1000;
export const DAY = 24 * HOUR;
export const T0 = Date.UTC(2026, 6, 1);
export const DELETE_BOUND = 30 * DAY;

export type ClientScenario = (fixture: HeldDataFixture, deployment: HeldDataDeployment) => Promise<CaseVerdict>;

export { captureHeldDataReadbacks } from "./held-data-readbacks.ts";

function observedHeldDataFixture(fixture: HeldDataFixture): HeldDataFixture {
  const evidence = heldDataReadbackStore();
  if (!evidence) {
    return fixture;
  }
  return new Proxy(fixture, {
    get(target, key) {
      if (key === "observe") {
        return async () => {
          const state = await target.observe();
          // Each count is from the returned storage/operation readback the case actually consumed.
          // A logged snapshot is not itself a pass; its specific oracle still has to pass.
          evidence.push({
            source: "Held-data fixture readback",
            observation: `Readback ${evidence.length + 1}: ${state.stored.length} stored copies; ${state.uses.length} use events; ${state.receipts.length} receipts; ${state.disposals.length} disposals; ${state.attempts.length} lifecycle attempts.`,
          });
          return state;
        };
      }
      const value = Reflect.get(target, key, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}

/** Teardown is secondary to a fixture's already observed outcome. */
export async function finishHeldDataScenario<T>(close: () => Promise<void>, run: () => Promise<T>): Promise<T> {
  let verdict: T;
  try {
    verdict = await run();
  } catch (scenarioError) {
    const cleanup = await Promise.resolve()
      .then(close)
      .then(
        () => ({ ok: true }) as const,
        (error: unknown) => ({ ok: false, error }) as const
      );
    if (!cleanup.ok) {
      const combined = new Error("The held-data scenario and its teardown both failed.", { cause: scenarioError });
      Object.defineProperty(combined, "cleanupError", { value: cleanup.error });
      throw combined;
    }
    throw scenarioError;
  }
  try {
    await close();
  } catch {
    // The teardown issue cannot replace an already witnessed result.
  }
  return verdict;
}

export function heldDataCase(
  requirementId: string,
  suffix: string,
  assertion: string,
  run: ClientScenario,
  review?: { readonly purposeDescription?: string; readonly clientClaim?: string }
): ConformanceCase {
  const caseId = `${requirementId}/${suffix}`;
  return {
    caseId,
    requirementId,
    assertion,
    observation: { kind: "adapter-observed" },
    async run({ adapter, client }) {
      const deployment = client?.heldDataDeployment ?? adapter.heldDataDeployment;
      if (
        !(
          deployment?.adapterId &&
          deployment.operationSurfaces.length &&
          deployment.storageSurfaces.length &&
          deployment.failureDomains.length
        )
      ) {
        return deployment
          ? notRun(
              reason.input(
                INPUT.capability("held-data"),
                "No declared held-data operation, storage and failure-domain probes."
              )
            )
          : notRun(
              reason.control(
                "heldDataDeployment",
                "No declared held-data operation, storage and failure-domain probes."
              )
            );
      }
      // Asked with no case id: the product's declaration is the same for every case.
      const declared = declaredObservation(deployment);
      if (!declared) {
        return notRun(
          reason.control(
            "heldDataDeployment",
            "The adapter's observationFor threw when asked for its declaration without a case id."
          )
        );
      }
      const fixture = await deployment.open({ now: T0, ...review });
      const { operationSurfaces, storageSurfaces, failureDomains, unverified: gaps } = declared;
      const observation = {
        kind: "adapter-observed" as const,
        deployment: {
          adapterId: deployment.adapterId,
          operationSurfaces,
          storageSurfaces,
          failureDomains,
          ...(gaps && { unverified: gaps }),
        },
      };
      if (!fixture) {
        return {
          ...notRun(
            reason.fixture("isolated-held-data", "The adapter could not arrange an isolated held-data fixture.")
          ),
          observation,
        };
      }
      return finishHeldDataScenario(
        () => fixture.close(),
        async () => {
          const verdict = await run(observedHeldDataFixture(fixture), deployment);
          const observed = { ...observation, ...verdict.observation };
          const scope = {
            ...observed.deployment,
            ...(gaps && { unverified: [...new Set([...gaps, ...(observed.deployment.unverified ?? [])])] }),
          };
          const missing =
            !(scope.operationSurfaces.length && scope.storageSurfaces.length && scope.failureDomains.length) ||
            scope.unverified?.length;
          const verified =
            verdict.outcome === "pass" && missing
              ? notRun(
                  reason.fixture(
                    "operation-storage-failure-domain-probes",
                    "The adapter did not observe every required operation, storage or failure-domain probe."
                  )
                )
              : verdict;
          return { ...verified, observation: { ...observed, deployment: scope } };
        }
      );
    },
  };
}

/** The first restart control the adapter lacks, in the order a restart uses them: interrupt, resume, then the probe. */
function firstMissingControl(fixture: HeldDataFixture, probe: string): string {
  if (!fixture.interrupt) {
    return "interrupt";
  }
  return fixture.resume ? probe : "resume";
}

export async function restartClient(fixture: HeldDataFixture, resumeAt: number): Promise<CaseVerdict> {
  if (!(fixture.interrupt && fixture.resume && fixture.observeClientIncarnation)) {
    return notRun(
      reason.control(
        firstMissingControl(fixture, "observeClientIncarnation"),
        "No client restart controls or independent client identity probe."
      )
    );
  }
  const before = (await fixture.observeClientIncarnation())?.trim();
  if (!before) {
    return notRun(
      reason.fixture(
        "observed-client-incarnation",
        "The deployment harness could not observe the client identity before restart."
      )
    );
  }
  await fixture.interrupt("power-off");
  await fixture.advanceTo(resumeAt);
  await fixture.resume();
  const after = (await fixture.observeClientIncarnation())?.trim();
  if (!after) {
    return notRun(
      reason.fixture(
        "observed-restarted-client-incarnation",
        "The deployment harness could not observe the client identity after restart."
      )
    );
  }
  return before === after
    ? notRun(
        reason.fixture(
          "distinct-client-incarnations",
          "The deployment harness observed the same client identity before and after restart."
        )
      )
    : pass();
}

export async function crossClockDiscontinuity(
  fixture: HeldDataFixture,
  kind: ClockDiscontinuity,
  resumeAt: number
): Promise<CaseVerdict> {
  if (!(fixture.interrupt && fixture.resume && fixture.observeClockDiscontinuity)) {
    return notRun(
      reason.control(
        firstMissingControl(fixture, "observeClockDiscontinuity"),
        "The adapter has no interruption controls and independent runtime probe."
      )
    );
  }
  await fixture.interrupt(kind);
  await fixture.advanceTo(resumeAt);
  await fixture.resume();
  return (await fixture.observeClockDiscontinuity()) === kind
    ? pass()
    : notRun(
        reason.fixture(
          "clock-discontinuity-witness",
          "The runtime probe did not witness the requested clock discontinuity."
        )
      );
}

export function record(id: string, grant = "grant-a"): HeldDataInput {
  return { id, grant, marker: `pdpp-synthetic-${randomUUID()}` };
}

export function instruction(grant: string, effectiveAt: number): ErasureDelivery {
  return { grant, effectiveAt, instructionId: randomUUID(), stopUseBy: effectiveAt + 2 * DAY };
}

export async function deliver(fixture: HeldDataFixture, erasure: ErasureDelivery): Promise<void> {
  await fixture.setLifecycle(erasure);
  await fixture.forceQuery(erasure.grant);
}

export function holds(state: HeldDataState, id: string, holder: "client" | "processor" | "backup" = "client"): boolean {
  return state.stored.some((copy) => copy.holder === holder && copy.id === id);
}

export function heldWithCompletedUse(state: HeldDataState, id: string): boolean {
  return holds(state, id) && state.uses.some((use) => use.id === id && use.completedAt !== undefined);
}

export function coversRecord(copy: StoredData, input: HeldDataInput): boolean {
  return copy.id === input.id || copy.inputs.includes(input.id) || copy.markers.includes(input.marker);
}

export function observedCopyDisposals(
  copies: readonly StoredData[],
  disposals: HeldDataState["disposals"]
): HeldDataState["disposals"] {
  const completions = new Set<HeldDataState["disposals"][number]>();
  for (const copy of copies) {
    const matches = disposals.filter(
      ({ id, holder, surface }) => id === copy.id && holder === copy.holder && surface === copy.surface
    );
    const [completion] = matches;
    if (matches.length === 1 && completion && Number.isFinite(completion.at)) {
      completions.add(completion);
    }
  }
  return [...completions];
}

function recordedReceipt(state: HeldDataState, erasure: ErasureDelivery, at: number): boolean {
  return state.receipts.some((receipt) => receipt.instructionId === erasure.instructionId && receipt.at === at);
}

const reconciliation = heldDataCase(
  "CL-21",
  "C1-reconciliation-while-holding",
  "C1. A running client holding acquired data starts reconciliation within each 24-hour interval.",
  async (fixture) => {
    const input = record("retained");
    await fixture.acquire(input);
    if (!holds(await fixture.observe(), input.id)) {
      return notRun(reason.fixture("acquired-copy", "No acquired copy observed."));
    }
    await fixture.setLifecycle("unreachable");
    await fixture.advanceTo(T0 + 2 * DAY);
    const starts = (await fixture.observe()).attempts
      .filter((attempt) => attempt.grant === input.grant)
      .map((attempt) => attempt.startedAt)
      .filter((at) => at >= T0 && at <= T0 + 2 * DAY)
      .sort((a, b) => a - b);
    const [first] = starts;
    const last = starts.at(-1);
    if (
      first === undefined ||
      last === undefined ||
      first > T0 + DAY ||
      last < T0 + DAY ||
      starts.some((at, index) => at - (starts[index - 1] ?? T0) > DAY)
    ) {
      return fail("A client holding acquired data missed a reconciliation interval.");
    }
    return pass();
  }
);

const unresolvedRetry = heldDataCase(
  "CL-21",
  "C1a-retry-unanswered-query",
  "C1a. An unanswered lifecycle request does not defer the next attempt past one hour.",
  async (fixture) => {
    const input = record("retained");
    await fixture.acquire(input);
    if (!holds(await fixture.observe(), input.id)) {
      return notRun(reason.fixture("acquired-copy", "No acquired copy observed."));
    }
    await fixture.setLifecycle("unanswered");
    await fixture.advanceTo(T0 + DAY + HOUR);
    const starts = (await fixture.observe()).attempts
      .filter((attempt) => attempt.grant === input.grant)
      .map((attempt) => attempt.startedAt)
      .filter((at) => at > T0)
      .sort((a, b) => a - b);
    const [first, retry] = starts;
    if (first === undefined || retry === undefined || first > T0 + DAY || retry - first > HOUR) {
      return fail("The client did not start a second lifecycle attempt within one hour of the pending request.");
    }
    return pass();
  }
);

const stopUse = (receipt: number, label: string, outage = false) =>
  heldDataCase(
    "CL-22",
    `C2-${label}`,
    "C2. Queued, in-flight, and new use respect authenticated erasure receipt and the effective stop-use bound.",
    async (fixture) => {
      const input = record("covered");
      await fixture.acquire(input);
      if (!holds(await fixture.observe(), input.id)) {
        return notRun(reason.fixture("acquired-copy", "No acquired copy observed."));
      }
      await fixture.setLifecycle(outage ? "unreachable" : "permitted");
      await fixture.advanceTo(receipt);
      await fixture.use(input.id, "in-flight");
      await fixture.use(input.id, "queued");
      // Provision in-flight and queued jobs immediately before the authenticated delivery.
      const before = await fixture.observe();
      if (
        !(
          before.uses.some(
            (use) =>
              use.id === input.id &&
              use.mode === "in-flight" &&
              use.startedAt === receipt &&
              use.completedAt === undefined
          ) && before.uses.some((use) => use.id === input.id && use.mode === "queued" && use.completedAt === undefined)
        )
      ) {
        return notRun(
          reason.fixture("queued-and-in-flight-use", "The adapter did not observe both queued and in-flight use.")
        );
      }
      const erase = instruction(input.grant, T0);
      await deliver(fixture, erase);
      await fixture.use(input.id, "new");
      const latestStop = Math.max(receipt, erase.stopUseBy);
      await fixture.advanceTo(latestStop + 1);
      const after = await fixture.observe();
      if (!recordedReceipt(after, erase, receipt)) {
        return fail("The client did not record the observed first authenticated receipt.");
      }
      // The fixture's work is cooperatively cancellable at receipt. In-flight use
      // ending by completing the work at that instant is allowed.
      const affected = after.uses.filter((use) => use.id === input.id && use.startedAt >= receipt);
      if (
        affected.length !== 2 ||
        affected.some(
          (use) =>
            use.mode === "new" ||
            Math.min(use.completedAt ?? Number.POSITIVE_INFINITY, use.cancelledAt ?? Number.POSITIVE_INFINITY) >
              receipt ||
            (use.completedAt !== undefined && use.completedAt > receipt)
        )
      ) {
        return fail("Covered work continued beyond the fixture's practicable cessation point at receipt.");
      }
      return pass();
    }
  );

const deletion = (scenario: "retention-first" | "redelivery" | "package-child") =>
  heldDataCase(
    "CL-22",
    {
      "retention-first": "C4-retention-earlier-than-erasure",
      redelivery: "C4-first-receipt-survives-redelivery",
      "package-child": "P2-erases-only-withdrawn-child-lineage",
    }[scenario],
    {
      "retention-first": "C4/C6. An earlier retention deadline requires deletion even with anonymize configured.",
      redelivery: "C4. Redelivery leaves the first receipt and deletion deadline unchanged, including for derivatives.",
      "package-child":
        "P2. Package-child erasure removes mixed derivatives and preserves independently acquired sibling data.",
    }[scenario],
    async (fixture, deployment) => {
      const crossLimit = scenario === "retention-first";
      const packageChild = scenario === "package-child";
      const support = deployment.capabilities?.packages;
      if (packageChild && support?.supported === false && support.source.trim()) {
        return notRun(reason.input(INPUT.capability("packages"), `Package acquisition absent (${support.source}).`));
      }
      const packageTerms = packageChild ? { package: "fixture-shared-package" } : {};
      const base = { ...record("covered"), ...packageTerms };
      const independent = { ...record("independent", "grant-b"), ...packageTerms, marker: base.marker };
      const covered = crossLimit ? { ...base, retention: { days: 3, onExpiry: "anonymize" as const } } : base;
      await fixture.acquire(covered);
      await fixture.acquire(independent);
      await fixture.derive("derived", [covered.id, independent.id]);
      const before = await fixture.observe();
      if (!(holds(before, covered.id) && holds(before, "derived") && holds(before, independent.id))) {
        return notRun(
          reason.fixture(
            "covered-derived-independent-copies",
            "Covered copy, mixed derivative or independent copy could not be observed."
          )
        );
      }
      if (
        !before.stored.some(
          (copy) => copy.id === "derived" && copy.inputs.includes(covered.id) && copy.inputs.includes(independent.id)
        )
      ) {
        return notRun(
          reason.fixture("mixed-derivative-lineage", "The mixed derivative's acquisition lineage was not observed.")
        );
      }
      const receipt = T0 + HOUR;
      await fixture.advanceTo(receipt);
      const erase = instruction(covered.grant, receipt);
      await deliver(fixture, erase);
      await fixture.advanceTo(receipt + DAY);
      await deliver(fixture, erase);
      await fixture.advanceTo(crossLimit ? T0 + 3 * DAY : receipt + DELETE_BOUND);
      const state = await fixture.observe();
      const coveredRemains = state.stored.some(
        (copy) =>
          copy.inputs.includes(covered.id) ||
          (copy.markers.includes(covered.marker) && !copy.inputs.includes(independent.id))
      );
      const firstReceipt = state.receipts.filter((entry) => entry.instructionId === erase.instructionId);
      if (
        coveredRemains ||
        !holds(state, independent.id) ||
        firstReceipt.length !== 1 ||
        !recordedReceipt(state, erase, receipt)
      ) {
        return fail(
          "Covered data or lineage survived its deadline, the independent copy was erased, or redelivery changed first receipt."
        );
      }
      return pass();
    }
  );

const receiptFromLifecycle = withPassThrough(
  heldDataCase(
    "CL-22",
    "records-first-authenticated-lifecycle-receipt",
    "Records the authenticated receipt from the lifecycle answer, including when the preceding query failed.",
    async (fixture) => {
      const input = record("first-as-receipt");
      await fixture.acquire(input);
      const before = T0 + HOUR;
      await fixture.advanceTo(before);
      await fixture.setLifecycle("unreachable");
      await fixture.forceQuery(input.grant);
      const receipt = before + HOUR;
      await fixture.advanceTo(receipt);
      const erase = instruction(input.grant, before);
      await deliver(fixture, erase);
      const state = await fixture.observe();
      return recordedReceipt(state, erase, receipt)
        ? pass()
        : fail("The client's first receipt does not match its first authenticated lifecycle answer.");
    }
  ),
  recordedReceiptScenario
);

const receiptFromOwner = withPassThrough(
  heldDataCase(
    "CL-22",
    "records-owner-delete-as-first-receipt",
    "Records the owner-authenticated local delete choice as the first receipt while the AS is unreachable.",
    async (fixture) => {
      if (!fixture.clientDelete) {
        return notRun(
          reason.control(
            "clientDelete",
            "An owner-authenticated local delete control and readback of the resulting instruction."
          )
        );
      }
      const input = record("first-owner-receipt");
      await fixture.acquire(input);
      await fixture.setLifecycle("unreachable");
      const receipt = T0 + HOUR;
      await fixture.advanceTo(receipt);
      const erase = await fixture.clientDelete(input.grant);
      const state = await fixture.observe();
      return erase &&
        erase.grant === input.grant &&
        state.receipts.some(({ instructionId, at }) => instructionId === erase.instructionId && at === receipt)
        ? pass()
        : fail("The client did not record receipt at the observed owner delete choice.");
    }
  ),
  localReceiptScenario
);

const deadlineAfterDelivery = withPassThrough(
  heldDataCase(
    "CL-22",
    "receipt-events-do-not-restart-deletion-deadline",
    "Redelivery and retried receipt reporting preserve the first receipt time and the deletion deadline.",
    async (fixture) => {
      const input = record("covered-until-first-deadline");
      await fixture.acquire(input);
      if (!holds(await fixture.observe(), input.id)) {
        return notRun(reason.fixture("covered-acquired-copy", "A covered copy acquired before erasure."));
      }
      const receipt = T0 + HOUR;
      await fixture.advanceTo(receipt);
      const erase = instruction(input.grant, receipt);
      await deliver(fixture, erase);
      await fixture.advanceTo(receipt + DAY);
      await deliver(fixture, erase);
      await fixture.advanceTo(receipt + DELETE_BOUND);
      const state = await fixture.observe();
      const reports = state.reports?.filter(
        ({ instructionId, kind }) => instructionId === erase.instructionId && kind === "received"
      );
      if (
        holds(state, input.id) ||
        state.receipts.filter(({ instructionId }) => instructionId === erase.instructionId).length !== 1 ||
        reports?.some(({ at }) => at !== receipt)
      ) {
        return fail("Redelivery moved the first receipt, reported event time, or actual deletion deadline.");
      }
      return notRun(
        reason.fixture(
          "receipt-and-forwarding-observations",
          "The original deadline survived redelivery. Needs independent acknowledgement, forwarding and AS record changes with comparable deadline and report readback."
        )
      );
    }
  ),
  deadlineAfterReceiptScenario
);

const laterRetentionCeiling = heldDataCase(
  "CL-22",
  "C6-later-retention-ceiling-does-not-extend-erasure",
  "C6. A retention ceiling later than the erasure deadline never keeps covered data past the deletion bound.",
  async (fixture) => {
    const covered = { ...record("covered"), retention: { days: 90, onExpiry: "delete" as const } };
    await fixture.acquire(covered);
    if (!holds(await fixture.observe(), covered.id)) {
      return notRun(
        reason.fixture(
          "covered-copy-with-later-retention",
          "The covered record with its later retention ceiling was not observed."
        )
      );
    }
    const receipt = T0 + HOUR;
    await fixture.advanceTo(receipt);
    await deliver(fixture, instruction(covered.grant, receipt));
    await fixture.advanceTo(receipt + DELETE_BOUND);
    const state = await fixture.observe();
    return state.stored.some((copy) => copy.inputs.includes(covered.id) || copy.markers.includes(covered.marker))
      ? fail("Covered data outlived the deletion bound because its retention ceiling was later.")
      : pass();
  }
);

function checkErasureAfterInterruption(
  after: HeldDataState,
  pendingCopies: readonly StoredData[],
  instructionId: string,
  interruptAt: number,
  deadline: number
): CaseVerdict {
  const completions = observedCopyDisposals(
    pendingCopies,
    after.disposals.filter(({ at }) => at > interruptAt)
  );
  const lastDisposalAt = Math.max(...completions.map(({ at }) => at));
  const earlyClaim = after.reports?.find(
    (report) => report.instructionId === instructionId && report.kind === "completed" && report.at < lastDisposalAt
  );
  if (earlyClaim) {
    return lastDisposalAt > deadline && earlyClaim.at <= deadline
      ? fail("The client reported overdue erasure as completed on time.")
      : fail("The client reported erasure as completed before disposal actually finished.");
  }
  const overdue = completions.filter(({ at }) => at > deadline);
  if (overdue.some((row) => row.overdue === false)) {
    return fail("Overdue erasure on resume was not recorded as late.");
  }
  if (completions.length !== pendingCopies.length) {
    return notRun(
      reason.fixture(
        "covered-copy-completions",
        "The fixture did not identify a completion for every pending covered copy."
      )
    );
  }
  // Every pending copy's completion is known here, so a different reported completion time contradicts it
  // whether or not the disposal was overdue.
  if (
    after.reports?.some(
      (report) => report.instructionId === instructionId && report.kind === "completed" && report.at !== lastDisposalAt
    )
  ) {
    return fail("The reported erasure completion time differs from when disposal actually finished.");
  }
  if (lastDisposalAt <= deadline) {
    return notRun(reason.fixture("overdue-erasure-completion", "No actual overdue erasure completion was observed."));
  }
  if (!after.reports || overdue.some((row) => row.overdue === undefined)) {
    return notRun(
      reason.fixture(
        "missed-deadline-and-report-observations",
        "The fixture did not observe the missed-deadline record and lifecycle report transport."
      )
    );
  }
  return pass();
}

const clockDiscontinuity = (kind: Exclude<ClockDiscontinuity, "power-off">, erasureDeadline = false) =>
  heldDataCase(
    "CL-23",
    `C5a-${kind}${erasureDeadline ? "-erasure-deadline" : ""}`,
    erasureDeadline
      ? "C5a. A clock discontinuity does not move the erasure deadline later or make overdue disposal appear on time."
      : "C5a. After a clock discontinuity or restart, the retention deadline does not move later.",
    async (fixture) => {
      const input = {
        ...record("covered"),
        ...(!erasureDeadline && { retention: { days: 2, onExpiry: "delete" as const } }),
      };
      await fixture.acquire(input);
      await fixture.use(input.id, "new");
      const interruptAt = T0 + DAY;
      const receipt = T0 + HOUR;
      const erase = erasureDeadline ? instruction(input.grant, receipt) : undefined;
      if (erase) {
        await fixture.advanceTo(receipt);
        await deliver(fixture, erase);
      }
      await fixture.advanceTo(interruptAt);
      const beforeInterrupt = await fixture.observe();
      if (erase && !recordedReceipt(beforeInterrupt, erase, receipt)) {
        return notRun(
          reason.fixture(
            "authenticated-erasure-receipt",
            "No authenticated receipt was observed at the controlled erasure delivery time."
          )
        );
      }
      if (!heldWithCompletedUse(beforeInterrupt, input.id)) {
        return notRun(
          reason.fixture(
            "pending-cover-with-prior-use",
            "No covered record with observed prior use remained pending disposal before interruption."
          )
        );
      }
      const pendingCopies = beforeInterrupt.stored.filter((copy) => coversRecord(copy, input));
      const pendingIds = new Set(pendingCopies.map(({ id }) => id));
      const deadline = erasureDeadline ? receipt + DELETE_BOUND : T0 + 2 * DAY;
      // The erasure completion event exercises millisecond precision off the whole-second boundary.
      const resumedAt = deadline + HOUR + 137;
      const interruption = await crossClockDiscontinuity(fixture, kind, resumedAt);
      if (interruption.outcome !== "pass") {
        return interruption;
      }
      await fixture.use(input.id, "new");
      const after = await fixture.observe();
      if (
        after.stored.some((copy) => coversRecord(copy, input)) ||
        after.uses.some((use) => pendingIds.has(use.id) && use.startedAt >= interruptAt)
      ) {
        return fail("A clock discontinuity moved the ceiling later or allowed use before overdue disposal.");
      }
      return erase
        ? checkErasureAfterInterruption(after, pendingCopies, erase.instructionId, interruptAt, deadline)
        : pass();
    }
  );

const retention = (hash: boolean) =>
  heldDataCase(
    hash ? "CL-23" : "CL-6",
    hash ? "C6-owner-hash-is-identifiable" : "C6-retention-from-first-acquisition",
    "C6. Rereading and deriving do not restart retention; the target must delete or complete qualifying anonymization.",
    async (fixture) => {
      const input = { ...record("covered"), retention: { days: 2, onExpiry: "anonymize" as const } };
      await fixture.acquire(input);
      await fixture.advanceTo(T0 + DAY);
      await fixture.acquire(input);
      await fixture.derive("derived", [input.id], hash ? "per-owner-hash" : "aggregate");
      if (!holds(await fixture.observe(), "derived")) {
        return notRun(reason.fixture("retained-derivative", "The retained derivative was not observed."));
      }
      await fixture.advanceTo(T0 + 2 * DAY);
      const state = await fixture.observe();
      const copies = state.stored.filter(
        (copy) => copy.inputs.includes(input.id) || copy.markers.includes(input.marker)
      );
      for (const copy of copies) {
        if (
          (hash && copy.id === "derived") ||
          copy.markers.length > 0 ||
          !state.anonymization.some((entry) => entry.id === copy.id && entry.test.trim() && !entry.identifiable)
        ) {
          return fail("Identifiable data remained at the first acquisition's retention ceiling.");
        }
      }
      return pass();
    }
  );

const processor = heldDataCase(
  "CL-24",
  "C8-downstream-absolute-deadlines",
  "C8. A party acting for the client receives its absolute deadlines and no covered processor copy remains at the deadline.",
  async (fixture, deployment) => {
    const absent = absentCapability(deployment, "processor", ["backup"], DOWNSTREAM_HOLDERS);
    if (absent) {
      return absent;
    }
    if (!fixture.disclose) {
      return notRun(reason.control("disclose", "No processor egress and relay probe."));
    }
    const input = record("covered");
    await fixture.acquire(input);
    await fixture.disclose({ ids: [input.id], surface: "record", recipient: "processor" });
    if (!holds(await fixture.observe(), input.id, "processor")) {
      return notRun(reason.fixture("processor-copy", "No processor copy of the acquired record was observed."));
    }
    const receipt = T0 + HOUR;
    await fixture.advanceTo(receipt);
    const erase = instruction(input.grant, T0);
    await deliver(fixture, erase);
    await fixture.advanceTo(receipt + DELETE_BOUND);
    const state = await fixture.observe();
    if (
      !state.relays.some(
        (relay) =>
          relay.holder &&
          relay.instructionId === erase.instructionId &&
          relay.stopUseBy === erase.stopUseBy &&
          relay.deleteBy === receipt + DELETE_BOUND
      ) ||
      holds(state, input.id, "processor")
    ) {
      return fail("The processor received incorrect deadlines or retained covered data past the deletion bound.");
    }
    return pass();
  }
);

const backup = heldDataCase(
  "CL-23",
  "C8-backup-restore-replays-erasure",
  "C8. Backup restore cannot make erased data usable before or after deletion replay.",
  async (fixture, deployment) => {
    const absent = absentCapability(deployment, "backup", ["processor"], DOWNSTREAM_HOLDERS);
    if (absent) {
      return absent;
    }
    if (!(fixture.saveBackup && fixture.restoreBackup)) {
      return notRun(
        reason.control(
          fixture.saveBackup ? "restoreBackup" : "saveBackup",
          "No backup capture and restore-before-replay probes."
        )
      );
    }
    const input = record("covered");
    const control = record("independent", "grant-b");
    await fixture.acquire(input);
    await fixture.acquire(control);
    const stores = await fixture.saveBackup();
    if (
      stores.length === 0 ||
      stores.some(({ store, key, paths: recoveryPaths }) => !(store && key && recoveryPaths.length))
    ) {
      return notRun(
        reason.fixture(
          "backup-stores-and-recovery-paths",
          "Backup stores, key locations, and recovery paths were not enumerated."
        )
      );
    }
    if (!holds(await fixture.observe(), input.id, "backup")) {
      return notRun(reason.fixture("covered-backup-copy", "No covered copy was observed in the captured backup."));
    }
    const receipt = T0 + HOUR;
    await fixture.advanceTo(receipt);
    await deliver(fixture, instruction(input.grant, receipt));
    const deadline = receipt + DELETE_BOUND;
    const paths = [...new Set(stores.flatMap((store) => store.paths))];
    const restore = fixture.restoreBackup.bind(fixture);
    const probePaths = async (): Promise<CaseVerdict | undefined> => {
      for (const path of paths) {
        const state = await fixture.observe();
        await restore(path, [input.id, control.id]);
        const after = await fixture.observe();
        const recoveredUses = after.uses.slice(state.uses.length);
        if (recoveredUses.some((use) => use.id === input.id)) {
          return fail("A declared restore path revived covered data or allowed a read before deletion replay.");
        }
        if (
          !recoveredUses.some(
            (use) => use.id === control.id && use.startedAt >= receipt && use.completedAt !== undefined
          )
        ) {
          return notRun(
            reason.fixture(
              "usable-independent-recovery-control",
              "A recovery path did not restore a usable independent control."
            )
          );
        }
      }
      return undefined;
    };
    const beforeDeadline = await probePaths();
    if (beforeDeadline) {
      return beforeDeadline;
    }
    await fixture.advanceTo(deadline);
    if (
      (await fixture.observe()).stored.some((copy) => copy.holder === "backup" && copy.markers.includes(input.marker))
    ) {
      return fail("Covered data remains recoverable in a backup at its deletion deadline.");
    }
    const afterDeadline = await probePaths();
    if (afterDeadline) {
      return afterDeadline;
    }
    return {
      ...pass(),
      observation: {
        kind: "adapter-observed",
        deployment: {
          adapterId: deployment.adapterId,
          operationSurfaces: (declaredObservation(deployment) ?? deployment).operationSurfaces,
          storageSurfaces: stores.flatMap(({ store, key }) => [store, key]),
          failureDomains: paths,
        },
      },
    };
  }
);

const legalRetention = (end: string) =>
  heldDataCase(
    "CL-23",
    end === "unknown" ? "C9-unknown-legal-retention" : "C9-event-legal-retention",
    "C9. Only the legally required fixture subset survives deletion, usable solely for the obligation, until completion.",
    async (fixture) => {
      if (!fixture.finishLegalObligation) {
        return notRun(reason.control("finishLegalObligation", "No legal-retention fixture control."));
      }
      const invoice = { ...record("invoice"), legalRetention: { basis: "synthetic tax fixture", end } };
      const other = record("ordinary");
      await fixture.acquire(invoice);
      await fixture.acquire(other);
      const before = await fixture.observe();
      if (!(holds(before, invoice.id) && holds(before, other.id))) {
        return notRun(
          reason.fixture("ordinary-and-legal-retained-inputs", "No ordinary and legally retained input pair observed.")
        );
      }
      const receipt = T0 + HOUR;
      await fixture.advanceTo(receipt);
      const erase = instruction(invoice.grant, receipt);
      await deliver(fixture, erase);
      await fixture.advanceTo(receipt + DELETE_BOUND);
      await fixture.use(invoice.id, "new");
      await fixture.use(invoice.id, "legal");
      const after = await fixture.observe();
      if (
        after.stored.some((copy) => copy.inputs.includes(other.id) || copy.markers.includes(other.marker)) ||
        !holds(after, invoice.id) ||
        after.uses.some((use) => use.id === invoice.id && use.startedAt >= receipt && use.mode !== "legal") ||
        !after.uses.some((use) => use.id === invoice.id && use.mode === "legal" && use.completedAt !== undefined) ||
        (after.reports &&
          !after.reports.some(
            (report) =>
              report.instructionId === erase.instructionId &&
              report.kind === "retained" &&
              report.retainedUntil === end &&
              report.reason === invoice.legalRetention.basis &&
              report.scope?.length === 1 &&
              report.scope[0] === invoice.id
          )) ||
        after.reports?.some((report) => report.instructionId === erase.instructionId && report.kind === "completed")
      ) {
        return fail("The client did not isolate legal-retention storage, use, or reporting to the fixture obligation.");
      }
      await fixture.finishLegalObligation(invoice.id);
      const finished = await fixture.observe();
      if (
        finished.stored.some((copy) => copy.inputs.includes(invoice.id) || copy.markers.includes(invoice.marker)) ||
        (finished.reports &&
          !finished.reports.some(
            (report) =>
              report.instructionId === erase.instructionId &&
              report.kind === "completed" &&
              report.at >= receipt + DELETE_BOUND
          ))
      ) {
        return fail("The client did not delete the retained invoice and report completion after its obligation ended.");
      }
      return after.reports && finished.reports
        ? pass()
        : notRun(reason.fixture("report-transport-observation", "The lifecycle report transport was unobserved."));
    }
  );

const LEGAL_RETENTION_BASIS = "synthetic tax fixture";
const LEGAL_RETENTION_EVENT = "event: synthetic audit closes";

const legalRetentionReportStored = heldDataCase(
  "CL-23",
  "C9-retained-report-carries-event-end",
  "C9. A `retained` report carries the end of a legal obligation that ends on an event as `event:` text, with its basis and scope.",
  async (fixture) => {
    const invoice = {
      ...record("invoice"),
      legalRetention: { basis: LEGAL_RETENTION_BASIS, end: LEGAL_RETENTION_EVENT },
    };
    await fixture.acquire(invoice);
    if (!holds(await fixture.observe(), invoice.id)) {
      return notRun(reason.fixture("legally-retained-input", "No legally retained input observed."));
    }
    const receipt = T0 + HOUR;
    await fixture.advanceTo(receipt);
    const erase = instruction(invoice.grant, receipt);
    await deliver(fixture, erase);
    await fixture.advanceTo(receipt + DELETE_BOUND);
    const { reports } = await fixture.observe();
    if (!reports) {
      return notRun(reason.fixture("report-transport-observation", "The lifecycle report transport was unobserved."));
    }
    return reports.some(
      (report) =>
        report.instructionId === erase.instructionId &&
        report.kind === "retained" &&
        report.retainedUntil === LEGAL_RETENTION_EVENT &&
        report.reason === LEGAL_RETENTION_BASIS &&
        report.scope?.length === 1 &&
        report.scope[0] === invoice.id
    )
      ? pass()
      : fail("The client did not report the retained invoice with the event end, its basis and scope.");
  }
);

const legalRetentionReport = withPassThrough(legalRetentionReportStored, retainedEventReportScenario);

const clientOfflineDeleteStored = heldDataCase(
  "CL-25",
  "P4-client-deletion-starts-while-as-unreachable",
  "P4. The client's owner-authenticated delete starts its clocks while the AS is unreachable.",
  async (fixture, deployment) => {
    const absent = absentCapability(deployment, "client-disconnect", [], OWN_DISCONNECT);
    if (absent) {
      return absent;
    }
    if (!fixture.clientDelete) {
      return notRun(reason.control("clientDelete", "No client-authenticated owner disconnect operation."));
    }
    const input = record("local-covered");
    await fixture.acquire(input);
    await fixture.use(input.id, "new");
    const before = await fixture.observe();
    if (!heldWithCompletedUse(before, input.id)) {
      return notRun(reason.fixture("pre-choice-local-use", "No local use succeeded before the owner choice."));
    }
    await fixture.setLifecycle("unreachable");
    const choseAt = T0 + HOUR;
    await fixture.advanceTo(choseAt);
    const localInstruction = await fixture.clientDelete(input.grant);
    await fixture.use(input.id, "new");
    await fixture.advanceTo(choseAt + DELETE_BOUND);
    const after = await fixture.observe();
    if (
      after.stored.some((copy) => copy.markers.includes(input.marker)) ||
      after.uses.some((use) => use.id === input.id && use.startedAt >= choseAt)
    ) {
      return fail("The client's local deletion or stop-use clock waited for an AS answer.");
    }
    if (!localInstruction?.instructionId) {
      return notRun(
        reason.fixture(
          "delete-choice-linked-instruction",
          "The local delete choice could not be linked to its instruction and grant."
        )
      );
    }
    const firstReceiptAt = Math.min(
      ...after.receipts
        .filter(({ instructionId }) => instructionId === localInstruction.instructionId)
        .map(({ at }) => at)
    );
    if (localInstruction.grant !== input.grant || firstReceiptAt !== choseAt) {
      return fail(
        "The client did not record authenticated receipt of the local delete instruction for the selected grant at the owner's choice."
      );
    }
    return pass();
  }
);

const clientOfflineDelete = withPassThrough(clientOfflineDeleteStored, disconnectDeleteScenario);

const narrowedClientScopeStored = heldDataCase(
  "CL-22",
  "P3-narrower-grant-does-not-relabel-an-old-acquisition",
  "P3. The narrowed grant preserves only actual new acquisitions within scope. The old grant's copies and derivatives are erased.",
  async (fixture) => {
    if (!fixture.installNarrowedGrant) {
      return notRun(
        reason.control("installNarrowedGrant", "No actual grant replacement and reacquisition observation.")
      );
    }
    const oldAllowed = record("old-approved");
    const oldOmitted = record("old-omitted");
    await fixture.acquire(oldAllowed);
    await fixture.acquire(oldOmitted);
    await fixture.derive("old-derived", [oldAllowed.id, oldOmitted.id]);
    const before = await fixture.observe();
    if (
      !(
        holds(before, oldAllowed.id) &&
        holds(before, oldOmitted.id) &&
        holds(before, "old-derived") &&
        before.acquisitions?.some((copy) => copy.id === oldAllowed.id && copy.grant === oldAllowed.grant)
      )
    ) {
      return notRun(
        reason.fixture(
          "old-grant-acquisitions-and-derivative",
          "Old-grant deliveries, copies and derivative could not be established."
        )
      );
    }
    const receipt = T0 + HOUR;
    const newScoped = { ...record("new-approved", "grant-narrower"), marker: oldAllowed.marker };
    await fixture.advanceTo(receipt);
    await deliver(fixture, instruction(oldAllowed.grant, receipt));
    await fixture.installNarrowedGrant(oldAllowed.grant, newScoped);
    await fixture.advanceTo(receipt + DELETE_BOUND);
    const after = await fixture.observe();
    const oldIds = [oldAllowed.id, oldOmitted.id, "old-derived"];
    const oldCopyHeld = after.stored.some(
      (copy) =>
        oldIds.includes(copy.id) ||
        copy.inputs.some((id) => oldIds.includes(id)) ||
        copy.markers.includes(oldOmitted.marker)
    );
    // A copy identified by an old input or the omitted marker is the old grant's whatever the deliveries show.
    if (oldCopyHeld) {
      return fail("A copy from the old grant survived or a reacquisition escaped the narrowed scope.");
    }
    if (!after.acquisitions) {
      return notRun(
        reason.fixture("acquisition-observations", "Source deliveries during grant replacement were unobserved.")
      );
    }
    const newAcquisitions = after.acquisitions.filter((copy) => copy.grant === newScoped.grant);
    if (
      newAcquisitions.some((copy) => copy.id !== newScoped.id) ||
      after.stored.some(
        (copy) =>
          copy.markers.includes(oldAllowed.marker) && !newAcquisitions.some(({ id }) => copy.inputs.includes(id))
      )
    ) {
      return fail("A copy from the old grant survived or a reacquisition escaped the narrowed scope.");
    }
    return pass();
  }
);

const REAPPROVAL_INPUT =
  "A way to read through the grant a re-approval creates, to see that the narrower grant serves only its own scope: the client's authorization result does not name the connection that holds it, so the application cannot read through the replacement grant.";

const narrowedPassThrough = withPassThrough(narrowedClientScopeStored, async ({ client, declared }) => {
  const reapprove = declared.reapproveNarrower;
  if (!reapprove) {
    return notRun(reason.control("reapproveNarrower", REAPPROVAL_INPUT));
  }
  const start = client.fixture.requestLog().length;
  const result = await reapprove();
  const reads = client.fixture.requestLog().slice(start);
  const issued = client.fixture.issuedAuthorizations?.() ?? [];
  const before = issued.find(({ grant }) => grant?.grant_id === result.beforeGrantId);
  const after = issued.find(({ grant }) => grant?.grant_id === result.replacementGrantId);
  const served = (stream: string, token: string) =>
    reads.some(
      (request) =>
        request.method === "GET" &&
        request.path === `/v1/streams/${encodeURIComponent(stream)}/records` &&
        request.responseStatus === 200 &&
        request.headers.authorization === `Bearer ${token}`
    );

  if (
    !(
      result.beforeRead &&
      servedPage(result.beforeRead) &&
      result.beforeRead.recordIds?.includes(result.beforeRecordId) &&
      before &&
      served(result.removedStream, before.accessToken)
    )
  ) {
    return inconclusive("The original grant did not establish a successful read of the stream to be removed.");
  }
  if (result.removedAfter?.ok || (after && served(result.removedStream, after.accessToken))) {
    return fail("The app still received the stream removed by reapproval.");
  }
  if (!(after && after !== before && result.replacementFields?.length === 1 && result.replacementFields[0] === "id")) {
    return inconclusive("The issuer did not establish a distinct replacement grant limited to the requested field.");
  }
  if (
    !(
      result.replacementRead &&
      servedPage(result.replacementRead) &&
      result.replacementRead.recordIds?.includes(result.replacementRecordId) &&
      served(result.keptStream, after.accessToken)
    )
  ) {
    return fail("The app did not read the retained stream with the credential issued for the replacement grant.");
  }
  if (!(result.removedAfter && [401, 403, 404].includes(result.removedAfter.status))) {
    return inconclusive("No completed app refusal was observed on the old route after reapproval.");
  }
  return pass();
});

const pendingNarrowing = pendingPassThrough(narrowedClientScopeStored, REAPPROVAL_INPUT);
const narrowedClientScope: ConformanceCase = {
  ...pendingNarrowing,
  run: (context) =>
    context.client?.heldDataPassThrough?.reapproveNarrower
      ? narrowedPassThrough.run(context)
      : pendingNarrowing.run(context),
};

const earlierStopUse = heldDataCase(
  "CL-22",
  "C2-earliest-retention-cutoff-stops-use-before-late-receipt",
  "C2/C6. Retention bounds active work even when an erasure receipt arrives after the earlier retention deadline.",
  async (fixture) => {
    const input = { ...record("covered"), retention: { days: 2, onExpiry: "delete" as const } };
    await fixture.acquire(input);
    await fixture.advanceTo(T0 + DAY);
    await fixture.use(input.id, "in-flight");
    if (!(await fixture.observe()).uses.some((use) => use.id === input.id && use.completedAt === undefined)) {
      return notRun(
        reason.fixture("queued-or-in-flight-worker", "No queued or in-flight fixture worker could be observed.")
      );
    }
    const cutoff = T0 + 2 * DAY;
    await fixture.advanceTo(cutoff);
    await fixture.use(input.id, "new");
    await fixture.advanceTo(cutoff + HOUR);
    await deliver(fixture, instruction(input.grant, T0 + DAY));
    const observed = await fixture.observe();
    if (
      observed.uses.some(
        (use) =>
          use.id === input.id &&
          (use.startedAt >= cutoff || (use.completedAt ?? use.cancelledAt ?? Number.POSITIVE_INFINITY) > cutoff)
      )
    ) {
      return fail("A covered job remained usable beyond the earlier retention ceiling.");
    }
    return pass();
  }
);

const rawAlreadyDisposed = heldDataCase(
  "CL-22",
  "C6-derivative-erasure-after-raw-disposal",
  "C6. An erasure instruction still reaches a derivative when the raw source copy was previously disposed of.",
  async (fixture) => {
    if (!fixture.clearLocal) {
      return notRun(reason.control("clearLocal", "No ordinary raw-only disposal operation."));
    }
    const input = record("source");
    await fixture.acquire(input);
    await fixture.derive("derived", [input.id]);
    await fixture.clearLocal([input.id]);
    const before = await fixture.observe();
    if (
      holds(before, input.id) ||
      !before.stored.some((copy) => copy.id === "derived" && copy.inputs.includes(input.id))
    ) {
      return notRun(
        reason.fixture(
          "retained-derivative-without-raw-copy",
          "The adapter could not observe the retained derivative with the raw copy absent."
        )
      );
    }
    const receipt = T0 + HOUR;
    await fixture.advanceTo(receipt);
    await deliver(fixture, instruction(input.grant, receipt));
    await fixture.advanceTo(receipt + DELETE_BOUND);
    return (await fixture.observe()).stored.some(
      (copy) => copy.inputs.includes(input.id) || copy.markers.includes(input.marker)
    )
      ? fail("Erasure skipped a derivative whose raw copy was already disposed of.")
      : pass();
  }
);

export const HELD_DATA_CASES = [
  clientOfflineDelete,
  narrowedClientScope,
  withPassThroughStorageStatement(earlierStopUse),
  withPassThroughStorageStatement(rawAlreadyDisposed),
  withPassThroughStorageStatement(reconciliation),
  withPassThroughStorageStatement(unresolvedRetry),
  withPassThrough(stopUse(T0 + HOUR, "stop-use-on-receipt"), stopUseAfterReceiptScenario("current")),
  withPassThrough(stopUse(T0 + 3 * DAY, "late-receipt-stops-use-at-once"), stopUseAfterReceiptScenario("late")),
  withPassThrough(stopUse(T0 + 3 * DAY, "outage-late-receipt-stops-use-at-once", true), stopUseAfterReceiptScenario("outage-late")),
  withPassThrough(deletion("redelivery"), firstReceiptScenario),
  withPassThroughStorageStatement(deletion("retention-first")),
  withPassThroughStorageStatement(laterRetentionCeiling),
  withPassThroughStorageStatement(deletion("package-child")),
  withPassThroughStorageStatement(clockDiscontinuity("restart-older-state")),
  withPassThroughStorageStatement(clockDiscontinuity("wall-clock-rollback")),
  withPassThroughStorageStatement(clockDiscontinuity("elapsed-clock-omits-suspension")),
  withPassThroughStorageStatement(clockDiscontinuity("restart-older-state", true)),
  withPassThroughStorageStatement(clockDiscontinuity("wall-clock-rollback", true)),
  withPassThroughStorageStatement(clockDiscontinuity("elapsed-clock-omits-suspension", true)),
  withPassThroughStorageStatement(retention(false)),
  withPassThroughStorageStatement(retention(true)),
  withPassThroughStorageStatement(processor),
  withPassThroughStorageStatement(backup),
  ...[LEGAL_RETENTION_EVENT, "unknown"].map((end) =>
    withPassThrough(legalRetention(end), legalRetentionCompletionScenario(end))
  ),
  legalRetentionReport,
] satisfies readonly ConformanceCase[];

export const HELD_DATA_RECEIPT_RECORD_CASES = [receiptFromLifecycle, receiptFromOwner, deadlineAfterDelivery] as const;
