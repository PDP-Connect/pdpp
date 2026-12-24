// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { jsonPath } from "../harness/kit/route-template.ts";
import type { Evidence } from "../report/result.ts";

/** Where a review answer states the revision when the kit names no place of its own. */
const DEFAULT_PATH = "$.review.data.source_declaration_version";

/** Only the product's successful, captured owner review, never the grant or fixture, can name its revision. */
export function reviewedDeclarationRevisions(exchanges: readonly Pick<Evidence, "response" | "wire">[], path = DEFAULT_PATH): readonly string[] {
  const observed = new Set<string>();
  for (const exchange of exchanges) {
    if (exchange.response.status < 200 || exchange.response.status >= 300 || exchange.wire?.response.bodyTruncated) {
      continue;
    }
    try {
      const json: unknown = JSON.parse(exchange.wire?.response.body ?? exchange.response.body);
      const declaration = jsonPath(json, path);
      if (typeof declaration === "string" && declaration.trim()) {
        observed.add(declaration);
      }
    } catch {
      // HTML and truncated or malformed JSON cannot establish a reviewed revision.
    }
  }
  return [...observed];
}

export function reviewedDeclarationRevision(exchanges: readonly Pick<Evidence, "response" | "wire">[], path?: string): string | undefined {
  const revisions = reviewedDeclarationRevisions(exchanges, path);
  return revisions.length === 1 ? revisions[0] : undefined;
}
