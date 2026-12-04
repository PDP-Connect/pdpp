// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Resource Server family cases. Each case cites one duty sentence of Core Section 9 and a
// requirement id; the stand-in's fault for that id changes the behavior the case observes.

import type { ResourceFault, ResourcesFamily, ResourceStreamSelection } from "../harness/families/resources.ts";
import type { PdppResponse, RequestOptions } from "../harness/http.ts";
import { request } from "../harness/http.ts";
import type { FamilyCase } from "../harness/runner.ts";
import { MissingFamilyInput } from "../harness/runner.ts";
import type { AssertionEvidence, AssertionOutcome, Evidence } from "../report/result.ts";
import type { RequirementRecord } from "../requirements/catalog.ts";
import { RS_ITEMS } from "./resource-family-core.ts";

export const object = (value: unknown): Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
export const rows = (value: unknown): readonly unknown[] => (Array.isArray(value) ? value : []);

/** The Core record for sentence `index` of Section 9 Resource Server item `item`. */
export function rsRecord(
  item: number,
  index: number,
  evidenceMethod: RequirementRecord["evidenceMethod"] = "exchange"
): RequirementRecord {
  const entry = RS_ITEMS[item];
  const text = entry?.sentences[index];
  if (!(entry && text)) {
    throw new Error(`Core Section 9 Resource Server item ${item} has no sentence ${index}.`);
  }
  const level = /\bMUST NOT\b/u.test(text)
    ? "must-not"
    : /\bMUST\b/u.test(text)
      ? "must"
      : /\bSHOULD\b/u.test(text)
        ? "should"
        : "normative-statement";
  return {
    id: `RS-${item}`,
    role: "resource-server",
    coreLine: entry.line,
    level,
    ...(level === "normative-statement" ? { leadInLine: 2577 } : {}),
    text,
    trigger: { kind: "unconditional" },
    evidenceMethod,
  };
}

/** Collects exchanges and the first thing that did not match, then decides. */
export class Observation {
  private readonly exchanges: Evidence[] = [];
  private readonly problems: string[] = [];
  private readonly observed: string[] = [];

  constructor(private readonly source: string) {}

  async get(
    family: ResourcesFamily,
    path: string,
    options: RequestOptions & { readonly query?: Record<string, string | undefined> } = {}
  ): Promise<PdppResponse> {
    const response = await request(family.queryBase, `${family.queryBase}${path}`, options);
    this.exchanges.push(response.evidence);
    return response;
  }

  /** An exchange against any URL, for metadata and challenges. */
  async raw(family: ResourcesFamily, url: string, options: RequestOptions = {}): Promise<PdppResponse> {
    const response = await request(family.queryBase, url, options);
    this.exchanges.push(response.evidence);
    return response;
  }

  expect(matches: boolean, success: string, failure: string): void {
    if (matches) {
      this.observed.push(success);
    } else {
      this.problems.push(failure);
    }
  }

  outcome(): AssertionOutcome {
    const evidence: [AssertionEvidence, ...AssertionEvidence[]] = [
      {
        source: this.source,
        observation: this.problems.length ? this.problems.join(" ") : this.observed.join(" ") || "Observed.",
      },
    ];
    return this.problems.length
      ? { outcome: "fail", detail: this.problems.join(" "), evidence }
      : { outcome: "pass", evidence };
  }
}

export function input<T>(value: T | undefined | null | false, name: string): T {
  if (value === undefined || value === null || value === false) {
    throw new MissingFamilyInput(name);
  }
  return value;
}

export const dataOf = (response: PdppResponse): readonly Record<string, unknown>[] =>
  rows(object(response.json).data).map(object);
export const idsOf = (response: PdppResponse): readonly string[] =>
  dataOf(response).map((row) => `${row.instance_id}/${row.id}`);

export const errorOf = (response: PdppResponse) => object(object(response.json).error);

/** The grant a case needs, or the named missing input. */
export async function grantOf(family: ResourcesFamily, streams: readonly ResourceStreamSelection[]) {
  try {
    return await family.grant(streams);
  } catch {
    throw new MissingFamilyInput("An approved client grant for the case's synthetic selection");
  }
}

export function defineCase(
  slug: string,
  record: RequirementRecord,
  run: FamilyCase<"resources">["run"]
): FamilyCase<"resources"> {
  return { caseId: `${record.id}/${slug}`, family: "resources", requirement: record, run };
}

