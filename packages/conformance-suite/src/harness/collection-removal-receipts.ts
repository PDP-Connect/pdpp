// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { AssertionEvidence, AssertionOutcome } from "../report/result.ts";
import { reason } from "../report/verdict.ts";

interface Observation {
  readonly build: string;
  readonly sourceDigest: string;
  readonly streamDigest: string;
  readonly ownerScopeDigest: string;
  readonly alias: string;
  readonly order: number;
  readonly complete: boolean;
}

interface MinimumArm {
  readonly owner: Observation & {
    readonly provenance: "owner-list-readback";
    readonly liveCount: number;
  };
  readonly declaration: Observation & {
    readonly provenance: "independent-collection-declaration";
    readonly state: "complete" | "not-complete";
  };
  readonly approval: Observation & {
    readonly provenance: "observed-authorization-approval";
    readonly minimumDigest: string;
    readonly requestDigest: string;
    readonly outcome: "issued" | "refused" | "non-decision";
    readonly grantedMinimumDigest: string | null;
  };
}

export interface MinimumCollectionReceipt {
  readonly provenance: "independent-authorized-capture";
  readonly before?: MinimumArm;
  readonly after?: MinimumArm;
}

type MinimumCollectionLeg = (MinimumArm["owner"] | MinimumArm["declaration"] | MinimumArm["approval"]) & {
  readonly phase: "before" | "after";
  readonly captureDigest: string;
  readonly receiptDigest: string;
  readonly observerAlias: string;
};

/** Read-only, normalized observations from an independently approved comparison. Never opens an owner session. */
export interface MinimumCollectionCapture {
  readonly provenance: "approved-minimum-collection-recording";
  readonly binding: Pick<Observation, "build" | "sourceDigest" | "streamDigest" | "ownerScopeDigest"> & {
    /** Identifies the reviewed comparison envelope, including its exact AS deployment and release. */
    readonly captureDigest: string;
    readonly anchorAlias: string;
    readonly requestDigest: string;
    readonly minimumDigest: string;
  };
  readonly observations: readonly MinimumCollectionLeg[];
}

const digest = (value: unknown): value is string => typeof value === "string" && /^[0-9a-f]{64}$/u.test(value);
const named = (value: unknown): value is string => typeof value === "string" && value.trim().length > 0;
const identity = ["sourceDigest", "streamDigest", "ownerScopeDigest"] as const;

function captured(row: Observation | undefined): row is Observation {
  return row?.complete === true && named(row.build) && named(row.alias) &&
    Number.isSafeInteger(row.order) && row.order >= 0 && identity.every((key) => digest(row[key]));
}

function matches(a: Observation, b: Observation | undefined): boolean {
  return captured(a) && captured(b) && a.build === b.build && identity.every((key) => a[key] === b[key]);
}

function unique(rows: readonly Observation[]): boolean {
  return new Set(rows.map(({ alias }) => alias)).size === rows.length &&
    new Set(rows.map(({ order }) => order)).size === rows.length;
}

function report(ok: boolean, detail: string, evidence: readonly AssertionEvidence[] = []): AssertionOutcome {
  const deciding = [{ source: "Independent ordered readbacks", observation: detail }, ...evidence] as const;
  return ok ? { outcome: "pass", evidence: deciding } : { outcome: "fail", detail, evidence: deciding };
}

/** Assemble an existing approved capture. The case judge still decides the presence, chronology and outcomes. */
export function recordMinimumCollection(capture: MinimumCollectionCapture | undefined): MinimumCollectionReceipt | undefined {
  const binding = capture?.binding;
  if (capture?.provenance !== "approved-minimum-collection-recording" || !binding ||
      !named(binding.build) || !named(binding.anchorAlias) ||
      ![binding.captureDigest, binding.requestDigest, binding.minimumDigest].every(digest) ||
      !identity.every((key) => digest(binding[key])) ||
      !Array.isArray(capture.observations) || capture.observations.length !== 6) return undefined;

  const observations: readonly MinimumCollectionLeg[] = capture.observations;
  const { requestDigest, minimumDigest } = binding;
  const receipts = new Set<string>();
  const observers = new Map<string, MinimumCollectionLeg["provenance"]>();
  for (const observation of observations) {
    if (!captured(observation) || observation.build !== binding.build ||
        !identity.every((key) => observation[key] === binding[key]) ||
        observation.captureDigest !== binding.captureDigest ||
        !digest(observation.receiptDigest) || receipts.has(observation.receiptDigest) ||
        !named(observation.observerAlias) || observation.observerAlias === binding.anchorAlias ||
        observation.alias === binding.anchorAlias) return undefined;
    const prior = observers.get(observation.observerAlias);
    if (prior !== undefined && prior !== observation.provenance) return undefined;
    observers.set(observation.observerAlias, observation.provenance);
    receipts.add(observation.receiptDigest);
  }

  function arm(phase: MinimumCollectionLeg["phase"]): MinimumArm | undefined {
    const rows = observations.filter((observation) => observation.phase === phase);
    if (rows.length !== 3) return undefined;
    const owner = rows.find((row): row is MinimumCollectionLeg & MinimumArm["owner"] => row.provenance === "owner-list-readback");
    const declaration = rows.find((row): row is MinimumCollectionLeg & MinimumArm["declaration"] =>
      row.provenance === "independent-collection-declaration");
    const approval = rows.find((row): row is MinimumCollectionLeg & MinimumArm["approval"] =>
      row.provenance === "observed-authorization-approval");
    return owner && declaration && approval && approval.requestDigest === requestDigest && approval.minimumDigest === minimumDigest
      ? { owner, declaration, approval }
      : undefined;
  }

  const before = arm("before");
  const after = arm("after");
  return before && after ? { provenance: "independent-authorized-capture", before, after } : undefined;
}

export function judgeMinimumCollection(receipt: MinimumCollectionReceipt | undefined): AssertionOutcome {
  const gap = () => ({ outcome: "not-run" as const, reason: reason.control("authorization.minimumCollectionEvidence",
    "Independent complete owner reads of an empty stream and declarations of both collection states, paired with two approvals of the same exact request and minimum.") });
  if (receipt?.provenance !== "independent-authorized-capture" || !receipt.before || !receipt.after) return gap();
  const { before, after } = receipt;
  const anchor = before.owner;
  const rows = [before.owner, before.declaration, before.approval, after.owner, after.declaration, after.approval];
  if (!anchor || !rows.every((row) => matches(anchor, row)) || !unique(rows) ||
      before.declaration.provenance !== "independent-collection-declaration" ||
      after.declaration.provenance !== "independent-collection-declaration" ||
      before.declaration.state !== "not-complete" || after.declaration.state !== "complete" ||
      Math.max(before.owner.order, before.declaration.order) >= before.approval.order ||
      before.approval.order >= Math.min(after.owner.order, after.declaration.order) ||
      Math.max(after.owner.order, after.declaration.order) >= after.approval.order) return gap();
  for (const { owner, approval } of [before, after]) {
    if (owner.provenance !== "owner-list-readback" || owner.liveCount !== 0 ||
        approval.provenance !== "observed-authorization-approval" || !digest(approval.minimumDigest) ||
        !digest(approval.requestDigest) ||
        !(approval.outcome === "issued" && digest(approval.grantedMinimumDigest) ||
          approval.outcome === "refused" && approval.grantedMinimumDigest === null)) return gap();
  }
  if (before.approval.minimumDigest !== after.approval.minimumDigest ||
      before.approval.requestDigest !== after.approval.requestDigest) return gap();
  const issued = [before.approval, after.approval].every(
    (approval) => approval.outcome === "issued" && approval.grantedMinimumDigest === approval.minimumDigest
  );
  return report(issued, issued
    ? "The exact minimum was issued on the same owner-read empty stream before and after its independently declared completeness changed."
    : "An independently matched approval refused or changed the exact minimum on the owner-read empty stream.");
}
