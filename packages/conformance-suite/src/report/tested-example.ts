// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { isEvidenceQueryName, isEvidenceRouteSegment, REDACTED_TARGET_ORIGIN } from "../harness/evidence-routes.ts";
import type { CaseResult, Evidence } from "./result.ts";

export const SAMPLED_PASS_NOTE = "A pass means every tested example passed.";
export const TESTING_LIMIT =
  "“Testing cannot guarantee conformance to a specification since it detects errors rather than their absence.”";
export const TESTING_STANDARD = "ISO/IEC 9646-1 / ITU-T X.290";
export const TESTING_STANDARD_URL =
  "https://www.itu.int/rec/dologin_pub.asp?lang=e&id=T-REC-X.290-199504-I%21%21PDF-E&type=items";

interface RecordedExchange {
  /** One-based position in the case's evidence, including controls the case recorded. */
  readonly evidenceIndex: number;
  readonly operation: string;
  readonly status: number;
}

/** One published case and the exact exchange entries it returned as evidence on this run. */
export interface TestedExample {
  readonly assertion: string;
  readonly caseId: string;
  readonly exchanges: readonly [RecordedExchange, ...RecordedExchange[]];
}

export interface SampledPass {
  readonly sampleNote: typeof SAMPLED_PASS_NOTE;
  readonly testedOn: readonly [TestedExample, ...TestedExample[]];
}

export function sampledPass([first, ...rest]: readonly TestedExample[]): SampledPass | undefined {
  return first && { testedOn: [first, ...rest], sampleNote: SAMPLED_PASS_NOTE };
}

const METHODS = new Set(["DELETE", "GET", "HEAD", "OPTIONS", "PATCH", "POST", "PUT"]);

function exchangeOf({ request, response }: Evidence, evidenceIndex: number): RecordedExchange | undefined {
  // Client fixtures record a route without an origin. Server captures can carry the redacted origin marker.
  const origin = "https://example.invalid";
  const captured = request.url.replace(REDACTED_TARGET_ORIGIN, origin);
  const url = URL.parse(captured, captured.startsWith("/") ? origin : undefined);
  const { status } = response;
  if (
    !(url && ["http:", "https:"].includes(url.protocol) && Number.isInteger(status)) ||
    status < 100 ||
    status > 599
  ) {
    return;
  }
  const method = METHODS.has(request.method) ? request.method : "HTTP";
  const route = url.pathname
    .split("/")
    .map((segment) => (!segment || isEvidenceRouteSegment(segment) ? segment : "*"))
    .join("/");
  const query = [...url.searchParams.keys()].map((key) => (isEvidenceQueryName(key) ? key : "*"));
  const operation = `${method} ${route}${query.length ? ` (query: ${query.join(", ")})` : ""}`;
  return { evidenceIndex, status, operation };
}

type CaseEvidence = Pick<CaseResult, "evidence" | "testedExample"> & Partial<Pick<CaseResult, "caseId" | "assertion">>;

export function recordedExample(result: CaseEvidence): TestedExample | undefined {
  const { caseId, assertion, evidence, testedExample } = result;
  if (!(caseId && assertion?.trim())) {
    return;
  }
  if (!evidence) {
    // The shareable case retains this receipt while dropping the HTTP text.
    return testedExample?.caseId === caseId && testedExample.exchanges.length > 0 ? testedExample : undefined;
  }
  const [first, ...rest] = evidence.flatMap((exchange, index) => exchangeOf(exchange, index + 1) ?? []);
  return first && rest.length + 1 === evidence.length ? { caseId, assertion, exchanges: [first, ...rest] } : undefined;
}

export function describeTestedExample({ caseId, assertion, exchanges }: TestedExample): string {
  const captured = exchanges.map(
    ({ evidenceIndex, operation, status }) => `#${evidenceIndex} ${operation} → ${status}`
  );
  return `${caseId} · ${assertion} (${captured.join(", ")})`;
}
