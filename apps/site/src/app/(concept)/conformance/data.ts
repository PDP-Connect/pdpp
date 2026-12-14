// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

export interface ClauseGuide {
  applicability: string;
  line: number;
  procedure?: string;
  statement: string;
}

interface ProcedureGuide {
  applicabilityEvidence: string;
  controls: string;
  method: string;
  observe: string;
  profileScope?: string;
  review?: string;
  setup: string;
}

export interface CorePlan {
  cases: Record<string, string>;
  clauses: Record<string, ClauseGuide>;
  evidence: Record<string, ProcedureGuide>;
  items: { id: string; statement: string; specAnchor: string; appliesWhen?: string }[];
  mandatory: number;
  procedures: number;
}

interface Capture {
  detail?: string;
  outcome: string;
  record: Record<string, string>;
  status: number;
}

export interface ConformancePageData {
  demo: { caseId: string; fixtureDigest: string; approvedFields: string[]; before: Capture; after: Capture };
  plans: Record<"resource-server" | "authorization-server" | "client", CorePlan>;
  revision: string;
  runnerArchive?: { path: string; sha256: string };
  setups: Record<"resource-server" | "authorization-server" | "client" | "source", { file: string; markdown: string }>;
  spec: { revision: string; sha256: string; version: string };
  suiteSha: string;
}
