// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { TerminalOrderAnchor } from "../../src/harness/terminal-order-receipt.ts";
import {
  inspectSyntheticClock, inspectSyntheticRecovery, inspectSyntheticTerminal,
  type ClockFixture, type TerminalFixture,
} from "./conf10-lifecycle-ordered-receipts.ts";
import {
  readLifecycleReceiptFixture, type LifecycleFileFixture, type LifecycleFileFixtureSubject,
} from "./conf11-lifecycle-file-fixture.ts";

type Normalized = Extract<LifecycleFileFixture, { status: "normalized-fixture" }>;
type Recorded = Extract<Normalized["stages"][number], { state: "recorded-fixture" }>;
type Step = TerminalFixture["witnessed"][number];
type Observation = ReturnType<typeof inspectSyntheticClock>;
type FictionalWitness = { readonly receipt: string; readonly value: string; readonly committed: boolean };
interface Evidence {
  readonly subject: LifecycleFileFixtureSubject;
  readonly clock: ClockFixture;
  readonly currency: FictionalWitness & {
    readonly previous: string;
    readonly previousRank: number;
    readonly retainedRank: number;
  };
  readonly disposition: FictionalWitness & { readonly choice: "retain" | "delete" };
  readonly revocation: FictionalWitness;
}
type Result = Exclude<LifecycleFileFixture, Normalized> |
  { readonly status: "missing"; readonly code: "clock-provenance-unbound" } |
  { readonly status: "fixture-only"; readonly clock: Observation; readonly currencyBeforeAck: Observation;
    readonly reopenedResult: Observation; readonly dispositionBeforeRevocation: Observation };

const source = {
  "currency-commit": "fixture-source-currency-commit",
  "outward-ack": "fixture-source-outward-ack",
  "reopened-result": "fixture-source-reopened-result",
  "disposition-conveyed": "fixture-source-disposition-conveyed",
  "family-revocation": "fixture-source-family-revocation",
} as const;
function matchesObservation(row: Recorded | undefined, witness: FictionalWitness): row is Recorded {
  return !!row && witness.committed === true && witness.receipt === row.receipt_alias && witness.value === row.value_sha256;
}

// This projection is only for the fixed fictional archive, not a production receipt parser or a recovery hook.
// A stage name, source label, or normalization success alone never supplies a fictional commit witness.
export function inspectArchivedLifecycle(archive: string, expected: LifecycleFileFixtureSubject, evidence: Evidence): Result {
  const packet = readLifecycleReceiptFixture(archive, expected);
  if (packet.status !== "normalized-fixture") return packet;
  const s = evidence.subject;
  const clock = evidence.clock;
  if (s.release_sha256 !== expected.release_sha256 || s.capture_alias !== expected.capture_alias ||
      s.family_alias !== expected.family_alias || s.log_alias !== expected.log_alias ||
      s.clock_alias !== expected.clock_alias || s.scope_sha256 !== expected.scope_sha256 ||
      !clock.declared || clock.declared.release !== expected.release_sha256 ||
      clock.declared.clock !== expected.clock_alias || clock.declared.capture !== expected.capture_alias ||
      [clock.earlier, clock.later].some((sample) =>
        sample && (sample.instant < packet.clock.start_tick || sample.instant > packet.clock.end_tick))) {
    return { status: "missing", code: "clock-provenance-unbound" };
  }
  const clockState = inspectSyntheticClock(clock);
  if (clockState === "missing") return { status: "missing", code: "clock-provenance-unbound" };

  function row(stage: Recorded["stage"]): Recorded | undefined {
    return packet.status === "normalized-fixture" ? packet.stages.find((item): item is Recorded =>
      item.state === "recorded-fixture" && item.stage === stage && item.source_alias === source[stage]) : undefined;
  }
  const commit = row("currency-commit");
  const ack = row("outward-ack");
  const reopened = row("reopened-result");
  const disposition = row("disposition-conveyed");
  const revoke = row("family-revocation");
  const erased: TerminalOrderAnchor = {
    build: expected.release_sha256, grantDigest: expected.scope_sha256, log: expected.log_alias,
    eventAlias: expected.family_alias, requestAlias: expected.capture_alias, operation: "owner-erasure",
  };
  const revoked: TerminalOrderAnchor = {
    ...erased, operation: "client-revocation", disposition: evidence.disposition.choice,
  };
  const makeStep = (
    anchor: TerminalOrderAnchor, artifact: Recorded, stage: Step["stage"], role: Step["witness"],
  ): Step => ({
    ...anchor, stage, witness: role, durable: true, immutable: true,
    transaction: artifact.transaction_sha256, sequence: artifact.sequence,
  });

  let currencyBeforeAck: Observation = "missing";
  if (matchesObservation(commit, evidence.currency) && ack?.value_sha256 === commit.value_sha256 && packet.joins.ack === "bound") {
    currencyBeforeAck = inspectSyntheticTerminal({
      anchor: erased,
      witnessed: [
        { ...makeStep(erased, commit, "currency-commit", "fixture-commit-observer"),
          previousCurrency: evidence.currency.previous, retainedCurrency: commit.value_sha256,
          previousRank: evidence.currency.previousRank, retainedRank: evidence.currency.retainedRank },
        makeStep(erased, ack, "acknowledgement", "fixture-return-observer"),
      ],
    }, erased, "currency-before-ack");
  }

  let reopenedResult: Observation = "missing";
  if (matchesObservation(commit, evidence.currency) && ack?.value_sha256 === commit.value_sha256 && reopened &&
      packet.joins.ack === "bound" && packet.joins.reopen === "bound") {
    const record = { release: expected.release_sha256, fixture: expected.log_alias, event: expected.family_alias };
    reopenedResult = inspectSyntheticRecovery({
      before: { ...record, sequence: ack.sequence, observation: ack.source_alias, storedDigest: ack.value_sha256,
        witness: "fixture-original-read" },
      after: { ...record, sequence: reopened.sequence, observation: reopened.source_alias, storedDigest: reopened.value_sha256,
        witness: "fixture-reopened-read" },
    });
  }

  let dispositionBeforeRevocation: Observation = "missing";
  if (matchesObservation(disposition, evidence.disposition) && matchesObservation(revoke, evidence.revocation) &&
      disposition.value_sha256 === revoke.value_sha256 && packet.joins.revocation === "bound") {
    dispositionBeforeRevocation = inspectSyntheticTerminal({
      anchor: revoked,
      witnessed: [
        makeStep(revoked, disposition, "disposition-commit", "fixture-commit-observer"),
        makeStep(revoked, revoke, "revocation-commit", "fixture-commit-observer"),
      ],
    }, revoked, "disposition-before-revocation");
  }
  return { status: "fixture-only", clock: clockState, currencyBeforeAck, reopenedResult, dispositionBeforeRevocation };
}
