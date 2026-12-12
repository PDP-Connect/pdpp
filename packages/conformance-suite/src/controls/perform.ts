// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { TargetAdapter } from "../harness/adapter.ts";
import { isStop, stop } from "../harness/case-stop.ts";
import { recordControlCall } from "../harness/control-calls.ts";
import { ObservedConformanceFailure } from "../harness/observed-conformance-failure.ts";
import { provenanceEnforced } from "../harness/provenance-mode.ts";
import { arrange } from "../harness/runner.ts";
import type { NeedCode, Reason } from "../report/verdict.ts";
import { reason } from "../report/verdict.ts";
import type { AdapterDispositionV1 } from "./adapter-mapping-v1.ts";
import { ADAPTER_CONTROL_MAPPING_V1 } from "./adapter-mapping-v1.ts";
import type { ControlBindingV1, ControlNameV1, ControlObservationsV1, ControlRequestsV1 } from "./v1.ts";
import { missingInputsV1, missingLineV1 } from "./v1.ts";

/**
 * What a case learns from performing one operation. Every variant is a report of what happened. None is a verdict:
 * the case judges the observation, and a missing control reads as Not run, never as Fail or Error.
 *
 * An observation is whatever the kit's code returned, so it is always `kit-supplied` (ADAPTER-CONTRACT.md, section 5).
 * A case may use it as a go signal (the deployment is back, the declaration was staged); a value that decides a pass
 * comes from an exchange the suite captured from the product, and an evidence row built from this observation must
 * carry `origin: "kit-supplied"`, which the result builder refuses as deciding evidence.
 */
export type ControlOutcomeV1<K extends ControlNameV1 = ControlNameV1> =
  | {
      readonly outcome: "observed";
      readonly origin: "kit-supplied";
      /**
       * Who acted: the deployment's declared binding (kit code), the case's own binding (suite code, such as a
       * fallback built from a fixture member), or a legacy adapter member the mapping names (kit code).
       * Flag-off runs report either binding as "binding".
       */
      readonly source: "binding" | "deployment" | "case" | "legacy";
      readonly observation: ControlObservationsV1[K];
    }
  | { readonly outcome: "tester-step"; readonly instructions: string }
  | { readonly outcome: "not-run"; readonly reason: Reason<NeedCode> };

/**
 * Performs one operation through an existing adapter member that the mapping names for it. It returns undefined when
 * that member cannot perform this request faithfully, so resolution continues with the next step.
 */
export interface LegacyControlInvokerV1 {
  readonly invoke: (adapter: TargetAdapter, request: never) => Promise<unknown>;
  readonly member: string;
  readonly operation: ControlNameV1;
}

/** Types one invoker for its operation. The member must be named for that operation in the mapping; resolution checks it. */
export function legacyInvoker<K extends ControlNameV1>(
  operation: K,
  member: string,
  invoke: (adapter: TargetAdapter, request: ControlRequestsV1[K]) => Promise<ControlObservationsV1[K] | undefined>
): LegacyControlInvokerV1 {
  return { operation, member, invoke: invoke as LegacyControlInvokerV1["invoke"] };
}

/**
 * Registered legacy invokers. Empty on purpose: no existing member performs an operation faithfully with its current
 * signature, so each family adds its invoker when it migrates. Until then the legacy step is never taken.
 */
export const LEGACY_CONTROL_INVOKERS_V1: readonly LegacyControlInvokerV1[] = [];

export interface ControlScopeV1 {
  /** The target. A legacy invoker reads its member from here; without it the legacy step is skipped. */
  readonly adapter?: TargetAdapter;
  /** The bindings for this run. A case may bind an operation to a fixture it has already arranged. */
  readonly bindings?: ControlBindingV1;
  /**
   * The bindings the deployment declares: `TargetAdapter.controls`, a lifecycle fixture's `controls`, or a family
   * context's `controls`. A declared binding is tried before the case's own binding, so a case that passes both
   * exercises the deployment's real control whenever the deployment binds it.
   */
  readonly declared?: ControlBindingV1 | undefined;
  /** The legacy invokers to try. Defaults to LEGACY_CONTROL_INVOKERS_V1. */
  readonly legacy?: readonly LegacyControlInvokerV1[];
}

async function legacyObservation<K extends ControlNameV1>(
  operation: K,
  request: ControlRequestsV1[K],
  scope: ControlScopeV1
): Promise<ControlObservationsV1[K] | undefined> {
  const mapping: Readonly<Record<string, AdapterDispositionV1>> = ADAPTER_CONTROL_MAPPING_V1;
  if (!scope.adapter) {
    return undefined;
  }
  const target = scope.adapter;
  const adapter = target as unknown as Readonly<Record<string, unknown>>;
  for (const invoker of scope.legacy ?? LEGACY_CONTROL_INVOKERS_V1) {
    if (invoker.operation !== operation || mapping[invoker.member] !== operation) {
      continue;
    }
    if (typeof adapter[invoker.member] !== "function") {
      continue;
    }
    const invoke = invoker.invoke as (
      target: TargetAdapter,
      value: ControlRequestsV1[K]
    ) => Promise<ControlObservationsV1[K] | undefined>;
    // biome-ignore lint/performance/noAwaitInLoops: invokers are tried in registration order, and the first that performs the request wins.
    const observation = await invoke(target, request);
    if (observation !== undefined) {
      return observation;
    }
  }
  return undefined;
}

/**
 * Performs one suite-owned control for a case. Resolution order:
 *   1. the binding the deployment declares for the operation (`scope.declared`) acts and observes;
 *   2. otherwise the case's own binding for the operation acts and observes;
 *   3. otherwise a legacy invoker whose member the mapping names performs it through the existing adapter;
 *   4. otherwise a tester step, the deployment's first and then the case's;
 *   5. otherwise Not run naming the operation.
 * A missing input is Not run naming that input before any step runs. Every binding call is kept in the case's control
 * call log (operation, binding, start, duration and how it ended). A declared binding that throws stops the case as
 * Inconclusive, its error kept in that log; one that throws NotSupportedError is Not run naming the operation; a
 * product answer or an observed failure it throws keeps its own meaning. The case's own binding throwing stops the
 * case as an adapter error, as any arrangement does. This function never returns Error or Fail, and it never judges
 * an observation.
 */
export async function performControl<K extends ControlNameV1>(
  operation: K,
  request: ControlRequestsV1[K],
  scope: ControlScopeV1
): Promise<ControlOutcomeV1<K>> {
  const missing = missingInputsV1(operation, request);
  const [firstMissing] = missing;
  if (firstMissing !== undefined) {
    const text = missing.map((input) => missingLineV1({ kind: "input", operation, input })).join("\n");
    return { outcome: "not-run", reason: reason.input(firstMissing, text) };
  }
  const action = actionOf(request);
  const declared = scope.declared?.[operation] as ControlBindingV1[K] | undefined;
  if (declared?.kind === "binding") {
    const { run } = declared;
    const observation = await declaredCall(operation, action, () =>
      recordControlCall({ operation, binding: "deployment", ...(action && { action }) }, () => run(request))
    );
    return {
      outcome: "observed",
      origin: "kit-supplied",
      source: provenanceEnforced() ? "deployment" : "binding",
      observation,
    };
  }
  const binding = scope.bindings?.[operation] as ControlBindingV1[K] | undefined;
  if (binding?.kind === "binding") {
    const { run } = binding;
    const observation = await arrange(`${operation} binding`, () =>
      recordControlCall({ operation, binding: "case", ...(action && { action }) }, () => run(request))
    );
    return { outcome: "observed", origin: "kit-supplied", source: provenanceEnforced() ? "case" : "binding", observation };
  }
  const legacy = await legacyObservation(operation, request, scope);
  if (legacy !== undefined) {
    return { outcome: "observed", origin: "kit-supplied", source: "legacy", observation: legacy };
  }
  for (const step of [declared, binding]) {
    if (step?.kind === "tester-step" && step.instructions.trim()) {
      return { outcome: "tester-step", instructions: step.instructions };
    }
  }
  return {
    outcome: "not-run",
    reason: reason.control(operation, missingLineV1({ kind: "operation", operation })),
  };
}

const actionOf = (request: unknown): string | undefined => {
  const action = (request as { readonly action?: unknown } | null)?.action;
  return typeof action === "string" ? action : undefined;
};

/**
 * Call a binding the deployment declares. Its failure is not the product's answer and not the suite's: the case
 * could not observe what it set out to, so it stops as Inconclusive and the control call log keeps the error.
 */
async function declaredCall<T>(operation: string, action: string | undefined, call: () => Promise<T>): Promise<T> {
  try {
    return await call();
  } catch (error) {
    if (isStop(error) || error instanceof ObservedConformanceFailure) {
      throw error;
    }
    const performing = action ? ` ${action}` : "";
    if (error instanceof DOMException && error.name === "NotSupportedError") {
      throw stop.control(
        operation,
        `The deployment's ${operation} binding does not support${performing} for this case.`,
        error
      );
    }
    throw stop.rerun(
      `The deployment's ${operation} binding threw while performing${performing || " the control"}; the error is kept with the case's control calls.`,
      undefined,
      error
    );
  }
}
