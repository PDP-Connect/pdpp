// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { AssertionOutcome } from "../report/result.ts";
import { reason } from "../report/verdict.ts";

type Mode = "pairwise" | "chosen";

interface Witness {
  readonly asMetadataUrl: string;
  readonly fixtureDigest: string;
  readonly witnessDigest: string;
  readonly issuer: string;
  readonly subject: string;
  readonly clientId: string;
}

interface ElectionConsent {
  readonly election: Witness & {
    readonly authorized: true;
    readonly mode: "chosen";
    readonly identifierDigest: string;
  };
  readonly surfaces: readonly (Witness & {
    readonly kind: "issued-grant" | "approval-artifact" | "retained-approval";
    readonly selectionWitnessDigest: string;
    readonly grantDigest: string;
    /** Null is independently observed absence; a missing capture never stands in for it. */
    readonly identifierDigest: string | null;
    readonly receivingClientId: string | null;
  })[];
}

interface ElectionContinuity {
  readonly before: Witness & {
    readonly mode: Mode;
    readonly grantDigest: string;
    readonly identifierDigest: string;
    readonly sequence: number;
  };
  readonly change: Witness & {
    readonly from: Mode;
    readonly to: Mode;
    readonly originGrantDigest: string;
    readonly authorized: true;
    readonly applied: true;
  };
  readonly later: Witness & {
    readonly originGrantDigest: string;
    readonly changeWitnessDigest: string;
    readonly grantDigest: string;
    readonly identifierDigest: string;
    readonly sequence: number;
  };
}

/** Redacted, previously obtained observations from an independent authorized synthetic fixture. Not a control hook. */
export interface IdentifierElectionReceipt {
  readonly provenance: "independent-synthetic-election";
  readonly asMetadataUrl: string;
  readonly fixtureDigest: string;
  readonly initial?: ElectionConsent;
  readonly continuity?: readonly ElectionContinuity[];
}

interface AssessedFixture {
  readonly metadataUrl: string;
  readonly clientId: string;
  readonly otherClientId?: string;
}

const validDigest = (value: unknown): value is string => typeof value === "string" && /^[a-f0-9]{64}$/u.test(value);
const named = (value: unknown): value is string => typeof value === "string" && value.trim().length > 0;

function matchesReceipt(
  receipt: IdentifierElectionReceipt | undefined,
  fixture: AssessedFixture
): receipt is IdentifierElectionReceipt {
  return (
    receipt?.provenance === "independent-synthetic-election" &&
    named(fixture.metadataUrl) &&
    receipt.asMetadataUrl === fixture.metadataUrl &&
    validDigest(receipt.fixtureDigest)
  );
}

function witnessed(row: Witness | undefined, receipt: IdentifierElectionReceipt): row is Witness {
  return (
    row != null &&
    row.fixtureDigest === receipt.fixtureDigest &&
    row.asMetadataUrl === receipt.asMetadataUrl &&
    validDigest(row.witnessDigest) &&
    named(row.issuer) &&
    named(row.subject) &&
    named(row.clientId)
  );
}

const sameLineage = (one: Witness, two: Witness) =>
  one.issuer === two.issuer && one.subject === two.subject && one.clientId === two.clientId;

function chosenElection(receipt: IdentifierElectionReceipt, fixture: AssessedFixture) {
  const choice = receipt.initial?.election;
  return witnessed(choice, receipt) &&
    choice.clientId === fixture.clientId &&
    choice.mode === "chosen" &&
    choice.authorized === true &&
    validDigest(choice.identifierDigest)
    ? choice
    : undefined;
}

const witnessGap = (member: string, description: string): AssertionOutcome => ({
  outcome: "not-run",
  reason: reason.control(`identifierElectionReceipt.${member}`, description),
});

function observed(passes: boolean, observation: string): AssertionOutcome {
  const evidence = [
    {
      source: "Independent authorized synthetic election receipt",
      observation,
    },
  ] as const;
  return passes ? { outcome: "pass", evidence } : { outcome: "fail", detail: observation, evidence };
}

/** 7.4-4: the independent owner choice, issued grant, final artifact, and retained approval are different witnesses. */
export function judgeInitialElection(
  receipt: IdentifierElectionReceipt | undefined,
  fixture: AssessedFixture
): AssertionOutcome {
  const gap = () =>
    witnessGap(
      "initial",
      "Separately witnessed authorized choice, issued grant, final approval and retained consent for the exact synthetic client."
    );
  if (!matchesReceipt(receipt, fixture)) {
    return gap();
  }
  const chosen = chosenElection(receipt, fixture);
  const surfaces = receipt.initial?.surfaces;
  if (!chosen || !Array.isArray(surfaces)) {
    return gap();
  }
  const matched = surfaces.filter(
    (row: ElectionConsent["surfaces"][number]) =>
      witnessed(row, receipt) &&
      sameLineage(chosen, row) &&
      row.selectionWitnessDigest === chosen.witnessDigest &&
      validDigest(row.grantDigest) &&
      (row.identifierDigest === null || validDigest(row.identifierDigest)) &&
      (row.receivingClientId === null || named(row.receivingClientId))
  );
  const kinds = ["issued-grant", "approval-artifact", "retained-approval"] as const;
  if (
    new Set([chosen.witnessDigest, ...matched.map(({ witnessDigest }) => witnessDigest)]).size !== matched.length + 1 ||
    kinds.some((kind) => matched.filter((row) => row.kind === kind).length > 1)
  ) {
    return gap();
  }
  const issued = matched.find(({ kind }) => kind === "issued-grant");
  if (!issued) {
    return gap();
  }
  const sameGrant = matched.filter(
    ({ grantDigest, kind }) => grantDigest === issued.grantDigest && kinds.includes(kind)
  );
  if (
    sameGrant.some(
      ({ identifierDigest, receivingClientId }) =>
        identifierDigest !== chosen.identifierDigest || receivingClientId !== chosen.clientId
    )
  ) {
    return observed(
      false,
      "An independently matched issuance or approval surface did not bind the elected identifier and receiving client."
    );
  }
  return sameGrant.length === kinds.length
    ? observed(
        true,
        "The independently authorized identifier and receiving client match the issuance, final approval and retained consent."
      )
    : gap();
}

function boundContinuities(
  receipt: IdentifierElectionReceipt,
  fixture: AssessedFixture
): readonly ElectionContinuity[] {
  const samples = receipt.continuity;
  if (!Array.isArray(samples)) {
    return [];
  }
  return samples.filter((sample: ElectionContinuity) => {
    const before = sample?.before;
    const later = sample?.later;
    const change = sample?.change;
    if (
      !witnessed(before, receipt) ||
      !witnessed(change, receipt) ||
      !witnessed(later, receipt) ||
      !sameLineage(before, change) ||
      !sameLineage(before, later)
    ) {
      return false;
    }
    const forward = before.mode === "pairwise" && change.to === "chosen" && before.clientId === fixture.clientId;
    const reverse =
      before.mode === "chosen" &&
      change.to === "pairwise" &&
      before.clientId === fixture.otherClientId &&
      fixture.otherClientId !== fixture.clientId;
    return (
      (forward || reverse) &&
      change.from === before.mode &&
      change.authorized === true &&
      change.applied === true &&
      validDigest(before.grantDigest) &&
      validDigest(later.grantDigest) &&
      before.grantDigest !== later.grantDigest &&
      change.originGrantDigest === before.grantDigest &&
      later.originGrantDigest === before.grantDigest &&
      later.changeWitnessDigest === change.witnessDigest &&
      Number.isSafeInteger(before.sequence) &&
      Number.isSafeInteger(later.sequence) &&
      before.sequence >= 0 &&
      later.sequence > before.sequence &&
      validDigest(before.identifierDigest) &&
      validDigest(later.identifierDigest)
    );
  });
}

/** 7.4-5: only an authorized observed change and a new exact same-lineage grant decide continuity. */
export function judgeElectionContinuity(
  receipt: IdentifierElectionReceipt | undefined,
  fixture: AssessedFixture
): AssertionOutcome {
  const gap = () =>
    witnessGap(
      "continuity",
      "Separate synthetic clients with opposite approved election orders, exact later same-lineage grants and independent change receipts."
    );
  if (!matchesReceipt(receipt, fixture)) {
    return gap();
  }
  const samples = boundContinuities(receipt, fixture);
  const witnessIds = samples.flatMap(({ before, change, later }) => [
    before.witnessDigest,
    change.witnessDigest,
    later.witnessDigest,
  ]);
  const grantIds = samples.flatMap(({ before, later }) => [before.grantDigest, later.grantDigest]);
  const modes = new Set(samples.map(({ before }) => before.mode));
  if (
    new Set(witnessIds).size !== witnessIds.length ||
    new Set(grantIds).size !== grantIds.length ||
    modes.size !== samples.length
  ) {
    return gap();
  }
  if (samples.some(({ before, later }) => before.identifierDigest !== later.identifierDigest)) {
    return observed(
      false,
      "A later grant changed the subject identifier of the exact client and subject after an authorized election change."
    );
  }
  return modes.size === 2
    ? observed(
        true,
        "In both independently witnessed election orders, the exact later same-lineage grants kept their original subject identifiers."
      )
    : gap();
}

export function evidenceOfElection(receipt: IdentifierElectionReceipt | undefined, fixture: AssessedFixture): boolean {
  if (!matchesReceipt(receipt, fixture)) {
    return false;
  }
  return (
    chosenElection(receipt, fixture) !== undefined ||
    boundContinuities(receipt, fixture).some(
      ({ before, change, later }) =>
        new Set([before.witnessDigest, change.witnessDigest, later.witnessDigest]).size === 3
    )
  );
}
