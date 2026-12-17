// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

export interface CitedRecord {
  readonly id: string;
  readonly item: string;
  readonly condition?: string;
}
export interface TestRecords {
  readonly records: ReadonlyMap<string, readonly CitedRecord[]>;
  readonly suite: any;
  refusals(input: { feature: string; testIds: readonly string[] }, ties?: Record<string, readonly string[]>): { test: string; reason: string }[];
}
export function loadTestRecords(load: (rel: string) => Promise<any>): Promise<TestRecords>;

export function subjectDigest(subject: { party: unknown; artifactSha256: readonly string[]; configSha256: string }): string;
export function declarationPayload(item: Record<string, unknown>): string;
export function checkDeclarations(input: {
  items: readonly unknown[];
  subject: unknown;
  trustRoot: unknown;
  pins: unknown;
  now: Date;
  observedCaseIds?: Set<string>;
  testRecords: TestRecords | undefined;
}): { closed: Record<string, string>; refused: { feature: string; reason: string }[] };
