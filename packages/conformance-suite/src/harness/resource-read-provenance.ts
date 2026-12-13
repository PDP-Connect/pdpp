// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { AssertionOutcome } from "../report/result.ts";
import { reason } from "../report/verdict.ts";
import { adjudicateRetainedProjection } from "../tests/retained-projection.ts";
import { evidenceRecordFingerprint } from "./evidence-projection-receipt.ts";

interface ReadKey {
  readonly build: string;
  readonly role: "owner" | "client";
  readonly route: string;
  readonly scopeDigest: string;
  readonly recordDigest: string;
  readonly snapshotDigest: string;
}

interface ReferenceReadback {
  readonly provenance: "independent-retained-set";
  readonly key: ReadKey;
  readonly sessionAlias: string;
  readonly observationAlias: string;
  readonly complete: boolean;
  readonly records: readonly string[];
}

interface ReferringProjectionReceipt {
  readonly provenance: "independent-expected-reference-projection";
  readonly observationAlias: string;
  readonly complete: boolean;
  readonly records: readonly {
    /** Fingerprint of the served record's id, instance_id, and stream (when present). */
    readonly recordDigest: string;
    /** A top-level synthetic reference field whose redacted value is expected in place. */
    readonly referenceField: string;
    readonly expected: unknown;
    readonly served: unknown;
  }[];
}

export interface ReferringReadReceipt {
  readonly observed: {
    readonly provenance: "independently-observed-redaction";
    readonly key: ReadKey;
    readonly sessionAlias: string;
    readonly observationAlias: string;
    readonly complete: boolean;
    readonly deletedPreviouslyVisibleTarget: boolean;
    readonly servedRedactedRecords: readonly string[];
    readonly projection?: ReferringProjectionReceipt;
  };
  readonly retained?: ReferenceReadback;
}

const limbs = ["stream", "instances", "fields", "requiredFields", "sortField", "timeConstraint", "resources"] as const;
type Constraints = Readonly<Partial<Record<(typeof limbs)[number], string | null>>>;
interface RouteRead {
  readonly request: {
    readonly provenance: "independent-frozen-grant";
    readonly grantDigest: string;
    readonly key: ReadKey;
    readonly frozen: Constraints;
  };
  readonly result?: {
    readonly provenance: "independent-routed-read";
    readonly grantDigest: string;
    readonly key: ReadKey;
    readonly applied: Constraints;
  };
}
export interface ResourceReadProvenance {
  readonly reference?: ReferringReadReceipt;
  readonly grants?: {
    readonly release: string;
    readonly provenance: "release-approved-route-inventory";
    readonly complete: boolean;
    readonly supportedRoutes: readonly string[];
    readonly samples: readonly RouteRead[];
  };
}
const digest = (value: unknown): value is string => typeof value === "string" && /^[0-9a-f]{64}$/u.test(value);

function matches(a: ReadKey | undefined, b: ReadKey | undefined): a is ReadKey {
  return a !== undefined && b !== undefined && !!a.build && a.build === b.build && a.role === b.role &&
    (a.role === "client" || a.role === "owner") && !!a.route && a.route === b.route &&
    (["scopeDigest", "recordDigest", "snapshotDigest"] as const).every(
      (field) => digest(a[field]) && a[field] === b[field]
    );
}
function values(value: readonly string[] | undefined): ReadonlySet<string> | undefined {
  return Array.isArray(value) && value.every(digest) && new Set(value).size === value.length ? new Set(value) : undefined;
}
function missing(member: string, detail: string): AssertionOutcome {
  return { outcome: "not-run", reason: reason.control(`reviewReceipts.readProvenance.${member}`, detail) };
}
function observed(ok: boolean, detail: string): AssertionOutcome {
  const evidence = [{ source: "Independent matched resource read and retained receipt", observation: detail }] as const;
  return ok ? { outcome: "pass", evidence } : { outcome: "fail", detail, evidence };
}

function object(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

function referringIdentityDigest(value: unknown): string | undefined {
  const row = object(value);
  if (!row || typeof row.id !== "string" || !row.id || typeof row.instance_id !== "string" || !row.instance_id ||
      (row.stream !== undefined && typeof row.stream !== "string")) return undefined;
  return evidenceRecordFingerprint({
    id: row.id,
    instance_id: row.instance_id,
    ...(row.stream === undefined ? {} : { stream: row.stream }),
  });
}

function coveredRedaction(
  projection: ReferringProjectionReceipt | undefined,
  servedDigests: ReadonlySet<string>,
  servedAlias: string,
  retainedAlias: string
): boolean {
  if (projection?.provenance !== "independent-expected-reference-projection" || projection.complete !== true ||
      typeof projection.observationAlias !== "string" || !projection.observationAlias ||
      projection.observationAlias === servedAlias || projection.observationAlias === retainedAlias ||
      !Array.isArray(projection.records) || projection.records.length !== servedDigests.size) {
    return false;
  }

  const witnessed = new Set<string>();
  for (const entry of projection.records) {
    if (!entry || !servedDigests.has(entry.recordDigest) || witnessed.has(entry.recordDigest) ||
        referringIdentityDigest(entry.served) !== entry.recordDigest ||
        typeof entry.referenceField !== "string" || !entry.referenceField) return false;
    const data = object(object(entry.expected)?.data);
    const redacted = data && Object.hasOwn(data, entry.referenceField) ? object(data[entry.referenceField]) : undefined;
    if (!redacted || Object.keys(redacted).length !== 3 || redacted.redacted !== true ||
        typeof redacted.source_id !== "string" || !redacted.source_id ||
        typeof redacted.stream !== "string" || !redacted.stream ||
        !["source_id", "stream", "redacted"].every((key) => Object.hasOwn(redacted, key)) ||
        adjudicateRetainedProjection([entry.expected], [entry.served]) !== "matched") return false;
    witnessed.add(entry.recordDigest);
  }
  return true;
}

export function judgeReferringRead(receipt: ReferringReadReceipt | undefined): AssertionOutcome {
  const need = () => missing("reference", "The actual referring records with matched redacted projections and a complete independent retained readback from the same session and snapshot.");
  const a = receipt?.observed;
  const b = receipt?.retained;
  if (a?.provenance !== "independently-observed-redaction" || b?.provenance !== "independent-retained-set" ||
      !matches(a.key, b.key) || a.key.role !== "client" || !a.sessionAlias || a.sessionAlias !== b.sessionAlias ||
      !a.observationAlias || !b.observationAlias || a.observationAlias === b.observationAlias ||
      a.complete !== true || b.complete !== true || a.deletedPreviouslyVisibleTarget !== true) {
    return need();
  }
  const offered = values(a.servedRedactedRecords);
  const retained = values(b.records);
  if (!offered || offered.size === 0 || !retained ||
      !coveredRedaction(a.projection, offered, a.observationAlias, b.observationAlias)) {
    return need();
  }
  const same = offered.size === retained.size && [...offered].every((row) => retained.has(row));
  return observed(same, same
    ? "Independent retention readback matched the actual redacted referring-record set for the captured session."
    : "Independent retention readback did not match the actual redacted referring-record set for the captured session.");
}

function routeDecision(sample: RouteRead, release: string): "pass" | "fail" | "not-run" {
  const { request, result } = sample;
  if (request?.provenance !== "independent-frozen-grant" || result?.provenance !== "independent-routed-read" ||
      !matches(request.key, result.key) || request.key.role !== "client" || request.key.build !== release ||
      !digest(request.grantDigest) || request.grantDigest !== result.grantDigest || !request.frozen || !result.applied) {
    return "not-run";
  }
  let complete = true;
  for (const limb of limbs) {
    const a = request.frozen[limb];
    const b = result.applied[limb];
    if ((a !== null && !digest(a)) || (b !== null && !digest(b))) {
      complete = false;
    } else if (a !== b) {
      return "fail";
    }
  }
  return complete ? "pass" : "not-run";
}

/** Run only on deciding samples: one immutable grant can freeze different constraints for different streams. */
function frozenContextsAgree(samples: readonly RouteRead[]): boolean {
  const byGrantStream = new Map<string, Constraints>();
  for (const { request: { grantDigest, frozen } } of samples) {
    const key = JSON.stringify([grantDigest, frozen.stream]);
    const previous = byGrantStream.get(key);
    if (previous && limbs.some((limb) => previous[limb] !== frozen[limb])) {
      return false;
    }
    byGrantStream.set(key, frozen);
  }
  return true;
}

export function judgeFrozenRoutes(receipt: ResourceReadProvenance["grants"] | undefined): AssertionOutcome {
  const gap = () => missing("grants", "A complete release route inventory and independently bound sample of each route's freeze constraints.");
  if (receipt?.provenance !== "release-approved-route-inventory" || !receipt.release ||
      !Array.isArray(receipt.supportedRoutes) || !Array.isArray(receipt.samples)) {
    return gap();
  }
  const routes = new Set(receipt.supportedRoutes);
  if (routes.size === 0 || routes.size !== receipt.supportedRoutes.length ||
      !receipt.supportedRoutes.every((route: unknown) => typeof route === "string" && route.length > 0)) {
    return gap();
  }
  const decisions = receipt.samples.map((sample: RouteRead) => ({
    route: sample?.request?.key?.route ?? "",
    result: sample ? routeDecision(sample, receipt.release) : "not-run",
  }));
  if (decisions.some(({ route, result }) => routes.has(route) && result === "fail")) {
    return observed(false, "A matched supported route applied constraints different from the frozen grant.");
  }
  if (receipt.complete !== true || decisions.some(({ route, result }) => !routes.has(route) || result !== "pass") ||
      [...routes].some((route) => !decisions.some((decision) => decision.route === route))) {
    return gap();
  }
  if (!frozenContextsAgree(receipt.samples)) {
    return missing("grants", "Consistent independent observations of the same frozen grant and stream across routes.");
  }
  return observed(true, "Each inventoried route matched all sampled frozen-constraint values or explicit absences.");
}

/** Separate passive records; no additional case is registered in the default fault matrix. */
export function reviewResourceReadProvenance(
  receipt: ResourceReadProvenance | undefined
): Readonly<Record<"4.11-7" | "RS-2a", AssertionOutcome>> {
  return { "4.11-7": judgeReferringRead(receipt?.reference), "RS-2a": judgeFrozenRoutes(receipt?.grants) };
}
