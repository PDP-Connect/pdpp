// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { AssertionEvidence, AssertionOutcome } from "../report/result.ts";
import { INPUT, reason } from "../report/verdict.ts";
import { observeOwnerRemoval } from "./owner-removal-observation.ts";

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

type RemovalReason = "deleted" | "left_query";
interface RemovalObservation extends Observation {
  readonly recordDigest: string;
  readonly controlDigest: string;
  readonly instanceDigest: string;
  readonly queryDigest: string;
}

interface RemovalTrial {
  readonly action: RemovalObservation & {
    readonly provenance: "independent-owner-change";
    readonly cause: RemovalReason;
    readonly accepted: boolean;
  };
  readonly before: RemovalObservation & {
    readonly provenance: "owner-query-readback";
    readonly recordDigests: readonly string[];
  };
  readonly after?: RemovalObservation & {
    readonly provenance: "owner-query-readback";
    readonly recordDigests: readonly string[];
  };
  /** Ordinary query omission must never be repurposed as an authoritative live-store readback. */
  readonly store?: RemovalObservation & {
    readonly provenance: "authoritative-live-store-readback";
    /** Independently captured outside the product with the scoped store opened read-only. */
    readonly access?: "outside-product-read-only";
    readonly recordDigests: readonly string[];
  };
  /** Identity strings are digests; the same identifiers bind the action, live readback, and owner tombstone. */
  readonly tombstones?: RemovalObservation & {
    readonly provenance: "ordinary-owner-tombstone-readback";
    readonly rows: readonly Readonly<Record<string, unknown>>[];
  };
}

/**
 * The owner's own stream metadata, read back with the owner credential: the fields it declares a range filter for.
 * Core 354 says `left_query` is for a record that still exists but no longer passes the owner's query context, "for
 * example a range filter"; Core 2241 allows owner range filters only for fields the stream declares, and Core 2588 makes
 * owner-token filter behavior optional. `rangeFilterFields` names the declared fields whose range filter the product also
 * served on an owner `changes_since` read; where none is, the owner has no way to move a record out of a sync query, so a
 * `left_query` trial cannot be arranged and that half does not apply (the deletion half is still judged).
 */
interface OwnerQueryNarrowing extends Observation {
  readonly provenance: "owner-stream-metadata-readback";
  readonly rangeFilterFields: readonly string[];
}

export interface OwnerRemovalReceipt {
  readonly provenance: "independent-authorized-capture";
  readonly deleted?: RemovalTrial;
  readonly leftQuery?: RemovalTrial;
  readonly ownerQueryNarrowing?: OwnerQueryNarrowing;
}

const digest = (value: unknown): value is string => typeof value === "string" && /^[0-9a-f]{64}$/u.test(value);
const named = (value: unknown): value is string => typeof value === "string" && value.trim().length > 0;
const identity = ["sourceDigest", "streamDigest", "ownerScopeDigest"] as const;
const removalIdentity = ["recordDigest", "controlDigest", "instanceDigest", "queryDigest"] as const;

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

function matchesRemoval(a: RemovalObservation, b: RemovalObservation | undefined): b is RemovalObservation {
  return b !== undefined && matches(a, b) && a.recordDigest !== a.controlDigest &&
    removalIdentity.every((key) => digest(a[key]) && a[key] === b[key]);
}

/** Both arms use one unchanged fixture binding, but none of their observations can be shared. */
function comparableRemovalTrials(deleted: RemovalTrial | undefined, left: RemovalTrial | undefined): boolean {
  if (!deleted?.action || !left?.action) return true;
  if (!matchesRemoval(deleted.action, left.action)) return false;

  const aliases = (trial: RemovalTrial) =>
    [trial.action, trial.before, trial.after, trial.store, trial.tombstones].flatMap((row) => captured(row) ? [row.alias] : []);
  const deletedAliases = new Set(aliases(deleted));
  return aliases(left).every((alias) => !deletedAliases.has(alias));
}

function membership(value: readonly string[] | undefined) {
  return Array.isArray(value) && value.every(digest) && new Set(value).size === value.length
    ? new Set(value) : undefined;
}

interface CheckedRemoval {
  readonly evidence: AssertionEvidence[];
  readonly tombstone?: boolean;
  readonly omitted?: boolean;
  readonly live?: boolean;
  readonly controlRetained?: boolean;
}

function checkedTrial(trial: RemovalTrial | undefined, cause: RemovalReason): CheckedRemoval {
  const evidence: AssertionEvidence[] = [];
  const action = trial?.action;
  const before = trial?.before;
  if (action?.provenance !== "independent-owner-change" || action.cause !== cause || action.accepted !== true ||
      before?.provenance !== "owner-query-readback" || !matchesRemoval(action, before) ||
      !unique([action, before]) || before.order >= action.order) return { evidence };
  const initial = membership(before.recordDigests);
  if (!initial?.has(action.recordDigest) || !initial.has(action.controlDigest)) return { evidence };

  const captures: Observation[] = [before, action];
  const accepted = <T extends RemovalObservation>(sample: T | undefined): sample is T => {
    if (!matchesRemoval(action, sample) || sample.order <= action.order || !unique([...captures, sample])) return false;
    captures.push(sample);
    return true;
  };
  const after = trial?.after;
  const store = trial?.store;
  const readback = trial?.tombstones;
  const query = after?.provenance === "owner-query-readback" && accepted(after) ? membership(after.recordDigests) : undefined;
  const liveStore = store?.provenance === "authoritative-live-store-readback" &&
    store.access === "outside-product-read-only" && accepted(store)
    ? membership(store.recordDigests) : undefined;
  const omitted = query === undefined ? undefined : !query.has(action.recordDigest);
  const live = liveStore === undefined ? undefined : liveStore.has(action.recordDigest);
  const controlRetained = query?.has(action.controlDigest) === true && liveStore?.has(action.controlDigest) === true;
  if (omitted !== undefined) {
    evidence.push({ source: "Owner query readback", observation: omitted
      ? "The complete unchanged query omitted the selected record." : "The complete unchanged query still returned the selected record." });
  }
  if (live !== undefined) {
    evidence.push({ source: "Independent live-store readback", observation: live
      ? "The same record was still in the live store." : "The same record was absent from the scoped live store." });
  }

  const partial = { evidence, controlRetained, ...(omitted === undefined ? {} : { omitted }),
    ...(live === undefined ? {} : { live }) };
  const storeMatchesReason = live !== undefined && live === (cause === "left_query");
  if (omitted !== true || !controlRetained || !storeMatchesReason ||
      readback?.provenance !== "ordinary-owner-tombstone-readback" || !accepted(readback) ||
      !Array.isArray(readback.rows)) return partial;
  const rows: readonly Readonly<Record<string, unknown>>[] = readback.rows;
  const selected = rows.filter((row) => row?.id === action.recordDigest &&
    row.instance_id === action.instanceDigest && row.stream === action.streamDigest);
  if (selected.length === 0 && rows.length > 0) return partial;
  const tombstone = !rows.some((row) => row?.id === action.controlDigest) && observeOwnerRemoval({
    id: action.recordDigest, instanceId: action.instanceDigest, stream: action.streamDigest,
  }, selected, cause).matches;
  evidence.push({ source: "Ordinary owner tombstone readback", observation: tombstone
    ? "The selected tombstone and its time members matched the independent removal reason."
    : "The selected tombstone was omitted, repeated, or inconsistent with the independent removal reason." });
  return { ...partial, tombstone };
}

/** True when the capture, read in the same fixture binding after the deletion trial, shows the owner can use no range filter in a sync read. */
function leftQueryNotArrangeable(receipt: OwnerRemovalReceipt | undefined): boolean {
  const action = receipt?.deleted?.action;
  const narrowing = receipt?.ownerQueryNarrowing;
  const trial = receipt?.deleted;
  if (!action || !narrowing || narrowing.provenance !== "owner-stream-metadata-readback" ||
      !Array.isArray(narrowing.rangeFilterFields) || narrowing.rangeFilterFields.length !== 0 ||
      !matches(action, narrowing) || narrowing.order <= action.order) return false;
  const used = [trial?.action, trial?.before, trial?.after, trial?.store, trial?.tombstones].flatMap((row) => captured(row) ? [row] : []);
  return unique([...used, narrowing]);
}

export function judgeOwnerRemoval(receipt: OwnerRemovalReceipt | undefined): Readonly<Record<"RS-20d" | "8.14-3", AssertionOutcome>> {
  const accepted = receipt?.provenance === "independent-authorized-capture" ? receipt : undefined;
  const deleted = checkedTrial(accepted?.deleted, "deleted");
  const left = checkedTrial(accepted?.leftQuery, "left_query");
  const evidence = [...deleted.evidence, ...left.evidence];
  const comparable = comparableRemovalTrials(accepted?.deleted, accepted?.leftQuery);
  let owner: AssertionOutcome;
  if (comparable && (deleted.tombstone === false || left.tombstone === false)) {
    owner = report(false, "A scoped owner tombstone contradicted the independently checked removal reason or its time members.", evidence);
  } else if (comparable && deleted.tombstone === true && left.tombstone === true) {
    owner = report(true, "The observed deletion and retained record leaving the query produced their separate owner tombstones.", evidence);
  } else if (deleted.tombstone === true && left.tombstone === undefined && accepted?.leftQuery === undefined &&
      leftQueryNotArrangeable(accepted)) {
    // The deletion tombstone is observed and passed. The `left_query` half is for a record that leaves an owner query
    // context (Core 354); where the owner can use no range filter in a sync read, no owner query can move a record out
    // of its result, so that half does not apply (Core 2241, 2588 make owner filters optional).
    owner = report(
      true,
      "The observed deletion produced its separate owner tombstone. The left_query half does not apply: the product serves no range filter in an owner sync read, so no owner query could move a record out of its result.",
      [...evidence, { source: "Owner stream metadata readback", observation: "The owner could use no range filter in a sync read, so no owner query could be narrowed to move a record out of it." }]
    );
  } else {
    owner = { outcome: "not-run", reason: reason.control("resources.reviewReceipts.ownerRemoval",
      "Matched owner query, live-store and tombstone readbacks of both removal reasons on one exact fixture binding, with independent observations for each reason."),
      evidence };
  }

  let permanence: AssertionOutcome;
  if (deleted.omitted === false || deleted.live === true) {
    permanence = report(false, "The accepted deletion left the same record visible in the unchanged query or in the authoritative live store.", deleted.evidence);
  } else if (deleted.omitted === true && deleted.live === false && deleted.controlRetained) {
    permanence = {
      outcome: "not-run",
      observedPass: true,
      reason: reason.input(INPUT.statementList, "A separate owner or implementer signed commitment that the observed removal is permanent; a finite live-store readback does not establish permanence."),
      evidence: deleted.evidence,
    };
  } else {
    permanence = { outcome: "not-run", reason: reason.control("resources.reviewReceipts.ownerRemoval",
      "The accepted owner delete and independently matched unchanged query and live-store readbacks of the same record, before considering a separate permanence commitment."),
      evidence: deleted.evidence };
  }
  return { "RS-20d": owner, "8.14-3": permanence };
}
