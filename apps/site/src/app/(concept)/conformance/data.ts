// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

interface Plan {
  cases: Record<string, string>;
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
  plans: Record<"resource-server" | "authorization-server" | "client", Plan>;
  revision: string;
  spec: { revision: string; sha256: string; version: string };
  suiteSha: string;
}
