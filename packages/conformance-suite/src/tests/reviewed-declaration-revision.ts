// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { Evidence } from "../report/result.ts";
import { record } from "./authorization-family-support.ts";

/** Only the product's successful, captured owner review, never the grant or fixture, can name its revision. */
export function reviewedDeclarationRevisions(exchanges: readonly Pick<Evidence, "response" | "wire">[]): readonly string[] {
  const observed = new Set<string>();
  for (const exchange of exchanges) {
    if (exchange.response.status < 200 || exchange.response.status >= 300 || exchange.wire?.response.bodyTruncated) {
      continue;
    }
    try {
      const json: unknown = JSON.parse(exchange.wire?.response.body ?? exchange.response.body);
      const declaration = record(record(record(json).review).data).source_declaration_version;
      if (typeof declaration === "string" && declaration.trim()) {
        observed.add(declaration);
      }
    } catch {
      // HTML and truncated or malformed JSON cannot establish a reviewed revision.
    }
  }
  return [...observed];
}

export function reviewedDeclarationRevision(exchanges: readonly Pick<Evidence, "response" | "wire">[]): string | undefined {
  const revisions = reviewedDeclarationRevisions(exchanges);
  return revisions.length === 1 ? revisions[0] : undefined;
}
