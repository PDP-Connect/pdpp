// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { AssertionOutcome, Evidence } from "../report/result.ts";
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

interface FieldLookupContext {
  readonly buildAlias: string;
  readonly fixtureAlias: string;
  readonly scopeAlias: string;
}

/** Saved observations only; the adapter correlates events to the original refusal and granted control. */
export interface FieldLookupCapture extends FieldLookupContext {
  readonly provenance: "independent-authorized-capture";
  readonly refusal: { readonly requestAlias: string; readonly status: number; readonly code: string };
  readonly trace: FieldLookupContext & {
    readonly requestAlias: string;
    readonly completeThroughDecision: boolean;
    /** Ordered events witnessed through the refusal decision, possibly missing events if incomplete. */
    readonly events: readonly FieldReadEvent[];
  };
  readonly control?: FieldLookupContext & {
    readonly requestAlias: string;
    readonly status: number;
    readonly events: readonly FieldReadEvent[];
  };
}

const FIELD_EVENTS = new Set<string>([...PREREQUISITES, "field-comparison", ...LOOKUP_BOUNDARIES]);

function fieldEvents(value: unknown): value is readonly FieldReadEvent[] {
  return Array.isArray(value) && value.every((entry) => typeof entry === "string" && FIELD_EVENTS.has(entry));
}

function sameFieldContext(leg: FieldLookupContext | undefined, capture: FieldLookupCapture): boolean {
  return (
    leg?.buildAlias === capture.buildAlias &&
    leg.fixtureAlias === capture.fixtureAlias &&
    leg.scopeAlias === capture.scopeAlias
  );
}

/** The 403 field-denial instrument is separate from 400 metadata and selector captures. */
export function reviewFieldLookupOrder(capture: FieldLookupCapture | undefined): AssertionOutcome {
  const missing = {
    outcome: "not-run",
    reason: reason.control(
      "reviewReceipts.fieldLookupOrder",
      "A matched 403 field_not_granted trace and a distinct same-build, same-fixture, same-scope granted control observing both lookups."
    ),
  } as const;
  if (
    capture?.provenance !== "independent-authorized-capture" ||
    !capture.buildAlias ||
    !capture.fixtureAlias ||
    !capture.scopeAlias
  )
    return missing;
  const { refusal, trace, control } = capture;
  if (
    !refusal?.requestAlias ||
    refusal.status !== 403 ||
    refusal.code !== "field_not_granted" ||
    trace?.requestAlias !== refusal.requestAlias ||
    !sameFieldContext(trace, capture) ||
    !fieldEvents(trace.events) ||
    control?.requestAlias === refusal.requestAlias
  )
    return missing;

  const observedControl =
    control?.requestAlias && control.status === 200 && sameFieldContext(control, capture) && fieldEvents(control.events)
      ? control.events
      : undefined;
  const evidence = [
    {
      source: "Independent field-denial capture",
      observation:
        "The correlated field-denial trace and any qualified lookup control were read from the saved receipt.",
    },
  ] as const;
  // The reused oracle takes HTTP exchanges for its live callers. This passive case never fabricates one.
  const observation = judgeCorrelatedFieldLookup(observedControl, trace.events, []);
  if (observation.outcome === "fail") {
    return { outcome: "fail", detail: observation.detail, evidence };
  }
  return trace.completeThroughDecision === true && observation.outcome === "pass"
    ? { outcome: "pass", evidence }
    : missing;
}
