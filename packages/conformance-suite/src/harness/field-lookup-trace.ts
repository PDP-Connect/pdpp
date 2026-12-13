// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { Evidence } from "../report/result.ts";
import { reason } from "../report/verdict.ts";
import type { FieldReadEvent } from "./adapter.ts";
import type { CaseVerdict } from "./runner.ts";

const PREREQUISITES = ["syntax", "active-grant", "stream-authorized"] as const;
const LOOKUP_BOUNDARIES = ["source-schema", "record-data"] as const;

/** Judge traces only after the caller correlates the separate control and denial Request-Ids. */
export function judgeCorrelatedFieldLookup(
  positiveTrace: readonly FieldReadEvent[] | null | undefined,
  denialTrace: readonly FieldReadEvent[] | null | undefined,
  evidence: readonly Evidence[]
): CaseVerdict {
  if (denialTrace && LOOKUP_BOUNDARIES.some((step) => denialTrace.includes(step))) {
    return {
      outcome: "fail",
      detail: `The field denial performed a forbidden lookup: ${denialTrace.join(", ")}.`,
      evidence,
    };
  }
  const firstCompare = denialTrace?.indexOf("field-comparison") ?? -1;
  if (denialTrace && firstCompare >= 0 && PREREQUISITES.some((step) => denialTrace.indexOf(step) > firstCompare)) {
    return {
      outcome: "fail",
      detail: `The refusal trace placed a field comparison before a required check: ${denialTrace.join(", ")}.`,
      evidence,
    };
  }
  // A witnessed violation needs no positive control. To infer absence, we need to know
  // the instrument actually detects each boundary and have every relevant decision marker.
  if (
    !denialTrace ||
    firstCompare < 0 ||
    PREREQUISITES.some((step) => !denialTrace.includes(step)) ||
    !positiveTrace ||
    !LOOKUP_BOUNDARIES.every((step) => positiveTrace.includes(step))
  ) {
    return {
      outcome: "not-run",
      reason: reason.fixture(
        "granted-read-and-refusal-lookup-traces",
        "Correlated traces must show both source-schema and record-data lookups on the granted control and all prerequisite decisions on the refusal."
      ),
      evidence,
    };
  }
  return { outcome: "pass", evidence };
}
