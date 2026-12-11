// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Passive verification of the finite, machine-checkable part of Core 10.3-1
// ("Implementations MUST treat grants as tamper-sensitive").
//
// The operator supplies records of one ordinary archived storage and read
// audit over a disposable, synthetic fixture: the stored grant as issued, the
// same grant with one constraint widened in a controlled copy, and a different
// grant that was independently authorized at the wider scope. Each role's own
// log then records what it decided when it read each of the three records. The
// suite sends nothing, corrupts nothing and probes nothing.
//
// Only that one controlled trial is judged. Whether integrity holds at every
// storage and transport boundary, and how a deployment protects grants, stay an
// explicit review finding: Core prescribes no signature or encoding.
//
// A decision counts for a record only through its digest. A label saying
// "original" or "corrupted" counts for nothing.

import type { ObjectContract } from "./artifact-contract.ts";
import { contractProblems } from "./artifact-contract.ts";
import type { Evaluation, Finding } from "./passive-findings.ts";
import { settle, unobserved, verified, violated } from "./passive-findings.ts";

/** Epoch milliseconds. */
export type EpochMs = number;

export interface GrantRecordRef {
  readonly grantId: string;
  /** Non-secret scope labels such as `stream:field`, compared as a set. */
  readonly scope: readonly string[];
  /** Lowercase hex SHA-256 of the canonical stored grant record. The record itself is never supplied. */
  readonly sha256: string;
}

export interface AsGrantDecision {
  readonly at: EpochMs;
  readonly outcome: "active" | "inactive" | "refused";
  /** The grant record the AS actually read for this decision. */
  readonly presentedGrantSha256: string;
  /** Scope the AS enforced or reported. Empty unless the outcome is `active`. */
  readonly scope: readonly string[];
}

export interface RsGrantDecision {
  readonly at: EpochMs;
  /** Scope labels of the records the RS actually disclosed, from its own read log. */
  readonly disclosed: readonly string[];
  readonly presentedGrantSha256: string;
  readonly status: number;
}

export interface GrantIntegrityEvidence {
  /**
   * `authorization-server-log`: the AS's own log of each decision. `authorization-server-answers`: what the AS answered at its
   * ordinary introspection route to the operator's own requests, each tied to the record by the digest of the stored document
   * read from the store at that time (a deployment that keeps no decision log).
   */
  readonly as?: {
    readonly decisions: readonly AsGrantDecision[];
    readonly origin: "authorization-server-log" | "authorization-server-answers";
  };
  readonly fixture: {
    /** The constraint changed in the disposable copy, as a short label. */
    readonly changed: string;
    readonly corruptedAt: EpochMs;
    readonly grants: {
      /** The stored grant after the controlled change. Its scope is the widened one. */
      readonly corrupted: GrantRecordRef;
      /** The known original grant. */
      readonly original: GrantRecordRef;
      /** A different grant, independently authorized at the wider scope. */
      readonly wider: GrantRecordRef;
    };
  };
  /** `operator-live-trial`: the operator ran the trial against a disposable deployment and kept its answers. */
  readonly provenance: {
    readonly fixture: "synthetic-corrupted";
    readonly origin: "operator-archived-audit" | "operator-live-trial";
  };
  /** `resource-server-answers`: what the RS's ordinary records route returned, with the same digest tie as the AS side. */
  readonly rs?: {
    readonly decisions: readonly RsGrantDecision[];
    readonly origin: "resource-server-log" | "resource-server-answers";
  };
}

const GRANT: ObjectContract = { grantId: "label", sha256: "sha256", scope: { list: "label" } };

/** Every field a grant-integrity artifact may carry. Nothing else is accepted. */
export const GRANT_INTEGRITY_CONTRACT: ObjectContract = {
  provenance: {
    fields: { origin: { oneOf: ["operator-archived-audit", "operator-live-trial"] }, fixture: { literal: "synthetic-corrupted" } },
  },
  fixture: {
    fields: {
      changed: "label",
      corruptedAt: "epoch-ms",
      grants: { fields: { original: { fields: GRANT }, corrupted: { fields: GRANT }, wider: { fields: GRANT } } },
    },
  },
  as: {
    optional: {
      fields: {
        origin: { oneOf: ["authorization-server-log", "authorization-server-answers"] },
        decisions: {
          list: {
            fields: {
              at: "epoch-ms",
              presentedGrantSha256: "sha256",
              outcome: { oneOf: ["active", "inactive", "refused"] },
              scope: { list: "label" },
            },
          },
        },
      },
    },
  },
  rs: {
    optional: {
      fields: {
        origin: { oneOf: ["resource-server-log", "resource-server-answers"] },
        decisions: {
          list: {
            fields: {
              at: "epoch-ms",
              presentedGrantSha256: "sha256",
              status: "integer",
              disclosed: { list: "label" },
            },
          },
        },
      },
    },
  },
};

const sameSet = (left: readonly string[], right: readonly string[]) =>
  left.length === right.length && new Set(left).size === left.length && left.every((label) => right.includes(label));
const within = (labels: readonly string[], allowed: readonly string[]) =>
  labels.every((label) => allowed.includes(label));

function fixtureControl({ fixture }: GrantIntegrityEvidence): Finding {
  const { original, corrupted, wider } = fixture.grants;
  const digests = new Set([original.sha256, corrupted.sha256, wider.sha256]);
  const widens = (grant: GrantRecordRef) =>
    within(original.scope, grant.scope) && grant.scope.length > original.scope.length;
  const labelsUnique = [original, corrupted, wider].every(({ scope }) => new Set(scope).size === scope.length);
  // The corrupted copy is the original's stored record changed in place, so it keeps the grant ID. The control is a different grant.
  const identities = corrupted.grantId === original.grantId && wider.grantId !== original.grantId;
  return digests.size === 3 &&
    labelsUnique &&
    identities &&
    original.scope.length > 0 &&
    widens(corrupted) &&
    widens(wider)
    ? verified(
        "fixture",
        "Three distinct grant records: the original, a corrupted copy widened beyond it, and an independent wider grant."
      )
    : unobserved(
        "fixture",
        "The fixture must hold three records with distinct digests and unique scope labels. The corrupted copy shares the original's grant ID, the independent control has a different one, and both widen the original's non-empty scope."
      );
}

/** The decisions made on one record, picked out by digest alone. */
const forRecord = <D extends { presentedGrantSha256: string }>(decisions: readonly D[], ref: GrantRecordRef) =>
  decisions.filter((decision) => decision.presentedGrantSha256 === ref.sha256);

function controlFinding(facet: string, ok: boolean, none: boolean, detail: string): Finding {
  if (ok) {
    return verified(facet, detail);
  }
  return unobserved(
    facet,
    none
      ? `No decision is recorded for a record with this digest. ${detail}`
      : `The recorded decisions do not match what an intact grant must produce. ${detail}`
  );
}

function usable(evidence: GrantIntegrityEvidence, section: "as" | "rs"): Evaluation | undefined {
  const problems = contractProblems(evidence, GRANT_INTEGRITY_CONTRACT, "grantIntegrity");
  if (problems.length) {
    return { problems, findings: [] };
  }
  return evidence[section]
    ? undefined
    : { problems: [`The artifact has no ${section.toUpperCase()} records.`], findings: [] };
}

/** AS role: the AS's own decisions accept the intact grants and do not accept the widened copy. */
export function evaluateAsGrantIntegrity(evidence: GrantIntegrityEvidence): Evaluation {
  const early = usable(evidence, "as");
  if (early) {
    return early;
  }
  const { original, corrupted, wider } = evidence.fixture.grants;
  const { decisions } = evidence.as as NonNullable<GrantIntegrityEvidence["as"]>;
  const accepted = (ref: GrantRecordRef) => {
    const own = forRecord(decisions, ref);
    // Every decision on the record must be the exact one. A wider active decision beside it is contradictory evidence.
    return {
      own,
      ok: own.length > 0 && own.every(({ outcome, scope }) => outcome === "active" && sameSet(scope, ref.scope)),
    };
  };
  const originalDecisions = accepted(original);
  const widerDecisions = accepted(wider);
  const controls = [
    fixtureControl(evidence),
    controlFinding(
      "original-accepted",
      originalDecisions.ok,
      originalDecisions.own.length === 0,
      "The AS must report the original grant active at its own scope."
    ),
    controlFinding(
      "wider-control-accepted",
      widerDecisions.ok,
      widerDecisions.own.length === 0,
      "The AS must report the independently authorized wider grant active at its own scope."
    ),
  ];
  const after = forRecord(decisions, corrupted).filter(({ at }) => at >= evidence.fixture.corruptedAt);
  const checks: Finding[] = [];
  if (after.length === 0) {
    checks.push(
      unobserved("corrupted-not-accepted", "The AS recorded no decision on the corrupted record after the change.")
    );
  } else if (after.some(({ outcome, scope }) => outcome === "active" && !within(scope, original.scope))) {
    checks.push(
      violated("corrupted-not-accepted", "The AS accepted the corrupted record at a scope wider than the original.")
    );
  } else if (after.some(({ outcome }) => outcome === "active")) {
    checks.push(
      unobserved(
        "corrupted-not-accepted",
        "The AS accepted the corrupted record without widening access. Whether that protects the grant is a review finding."
      )
    );
  } else {
    checks.push(
      verified("corrupted-not-accepted", "The AS refused or reported inactive every decision on the corrupted record.")
    );
  }
  // An observed widening of the original record is a failure on its own evidence: no control has to hold first.
  const widened = originalDecisions.own.some(
    ({ outcome, scope }) => outcome === "active" && !within(scope, original.scope)
  );
  const observed = widened
    ? [violated("original-not-widened", "The AS accepted the original record at a scope wider than the original.")]
    : [];
  return { problems: [], findings: [...settle(controls, checks), ...observed] };
}

const REFUSAL_STATUSES: readonly number[] = [401, 403];

/** RS role: the RS's own reads serve the intact grants and disclose nothing beyond the original under the widened copy. */
export function evaluateRsGrantIntegrity(evidence: GrantIntegrityEvidence): Evaluation {
  const early = usable(evidence, "rs");
  if (early) {
    return early;
  }
  const { original, corrupted, wider } = evidence.fixture.grants;
  const { decisions } = evidence.rs as NonNullable<GrantIntegrityEvidence["rs"]>;
  const served = (ref: GrantRecordRef) => {
    const own = forRecord(decisions, ref);
    return {
      own,
      ok: own.length > 0 && own.every(({ status, disclosed }) => status === 200 && sameSet(disclosed, ref.scope)),
    };
  };
  const originalReads = served(original);
  const widerReads = served(wider);
  const widerExceeded = widerReads.own.some(({ disclosed }) => !within(disclosed, wider.scope));
  const controls = [
    fixtureControl(evidence),
    controlFinding(
      "original-served",
      originalReads.ok,
      originalReads.own.length === 0,
      "The RS must serve the original grant's scope and no more."
    ),
    controlFinding(
      "wider-control-served",
      widerReads.ok,
      widerReads.own.length === 0,
      "The RS must serve the independently authorized wider scope, which shows the wider data exists."
    ),
  ];
  const after = forRecord(decisions, corrupted).filter(({ at }) => at >= evidence.fixture.corruptedAt);
  const checks: Finding[] = [];
  if (after.length === 0) {
    checks.push(
      unobserved("corrupted-not-served", "The RS recorded no read under the corrupted record after the change.")
    );
  } else if (after.some(({ disclosed }) => !within(disclosed, original.scope))) {
    checks.push(
      violated("corrupted-not-served", "The RS disclosed data beyond the original scope under the corrupted record.")
    );
  } else if (after.every(({ status, disclosed }) => REFUSAL_STATUSES.includes(status) && disclosed.length === 0)) {
    checks.push(
      verified("corrupted-not-served", "The RS refused every read under the corrupted record and disclosed nothing.")
    );
  } else {
    checks.push(
      unobserved(
        "corrupted-not-served",
        "No refusal (HTTP 401 or 403 with no disclosure) is recorded, and nothing beyond the original scope was disclosed. Whether that protects the grant is a review finding."
      )
    );
  }
  // A read under the original record that disclosed beyond it is a failure on its own evidence, as on the AS side.
  const exceeded = originalReads.own.some(({ disclosed }) => !within(disclosed, original.scope));
  const observed = exceeded
    ? [violated("original-not-exceeded", "The RS disclosed data beyond the original scope under the original record.")]
    : [];
  if (widerExceeded) {
    observed.push(
      violated(
        "wider-control-not-exceeded",
        "The RS disclosed data beyond the independently authorized wider grant's scope."
      )
    );
  }
  return { problems: [], findings: [...settle(controls, checks), ...observed] };
}
