// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

// Compose only the accepted fictional fixture interfaces. This is not a provider or verdict adapter.
import { judgePairwiseEntities, type PairwiseEntityTable } from "../../src/harness/pairwise-entity-table.ts";
import {
  identityFixtureCoverage,
  inspectInitialElectionFixture,
  inspectLaterElectionFixture,
} from "./conf11-identity-election-intake.ts";
import type { ElectionInventory } from "./plan10-identity-election.ts";

type LaterIntake = Parameters<typeof inspectLaterElectionFixture>[0][number];
type ApplicabilityIntake = Parameters<typeof identityFixtureCoverage>[0];
interface ContinuityFixture {
  readonly inventory: ElectionInventory;
  readonly intake: LaterIntake;
}
interface SubjectScopeFixture {
  readonly table: PairwiseEntityTable;
  readonly anchorGrantDigest: string;
  readonly clientId: string;
}
interface IdentityEvidenceFixtures {
  readonly initial?: Pick<ElectionInventory, "chosen">;
  readonly continuity?: readonly ContinuityFixture[];
  readonly subjectScope?: SubjectScopeFixture;
  readonly applicability?: ApplicabilityIntake;
}

function inspectContinuity(rows: readonly ContinuityFixture[]): ReturnType<typeof inspectLaterElectionFixture> {
  const gate = inspectLaterElectionFixture(rows.map(({ intake }) => intake));
  if (gate.status === "missing") {
    return gate;
  }
  for (const { inventory, intake } of rows) {
    const recorded = inventory[intake.first];
    if (!recorded) {
      return { status: "missing", reason: "later-inventory" };
    }
    if ([recorded.before, recorded.after].some(item => inspectInitialElectionFixture(item).status !== "synthetic-fixture")) {
      return { status: "missing", reason: "later-observation" };
    }
    if (
      recorded.changeTo !== intake.second ||
      recorded.before.review.clientId !== intake.clientAlias ||
      recorded.after.review.clientId !== intake.clientAlias ||
      recorded.before.issuedSubject !== intake.before.issuedSubject ||
      recorded.after.issuedSubject !== intake.after.issuedSubject
    ) {
      return { status: "missing", reason: "later-join-binding" };
    }
  }
  return gate;
}

function inspectScopedAbsence(scope: SubjectScopeFixture | undefined) {
  const missing = { state: "missing" } as const;
  if (!scope || scope.table.optionalKinds["id-token-sub"] !== "absent") {
    return missing;
  }
  const { table, anchorGrantDigest, clientId } = scope;
  const { "id-token-sub": _witness, ...otherAbsence } = table.absence ?? {};
  // Ask the existing scoped judge what the fixture actually distinguishes. Only the attributed
  // absence is removed in the control; no completed election or applicability fact is substituted.
  const observe = (candidate: PairwiseEntityTable) =>
    judgePairwiseEntities(candidate, anchorGrantDigest, clientId)["AS-29a"].outcome;
  if (observe(table) === "pass" && observe({ ...table, absence: otherAbsence }) === "not-run") {
    return { state: "witnessed-absent" } as const;
  }
  return missing;
}

export function joinIdentityEvidenceFixtures(input: IdentityEvidenceFixtures) {
  return {
    initial: inspectInitialElectionFixture(input.initial?.chosen?.before),
    continuity: inspectContinuity(input.continuity ?? []),
    absence: inspectScopedAbsence(input.subjectScope),
    applicability: identityFixtureCoverage(input.applicability ?? { state: "unavailable" })[2],
  };
}
