// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { TargetAdapter } from "../harness/adapter.ts";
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
 */
export type ControlOutcomeV1<K extends ControlNameV1 = ControlNameV1> =
  | {
      readonly outcome: "observed";
      readonly source: "binding" | "legacy";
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
  /** The target. A legacy invoker reads its member from here. */
  readonly adapter: TargetAdapter;
  /** The bindings for this run. A case may bind an operation to a fixture it has already arranged. */
  readonly bindings?: ControlBindingV1;
  /** The legacy invokers to try. Defaults to LEGACY_CONTROL_INVOKERS_V1. */
  readonly legacy?: readonly LegacyControlInvokerV1[];
}

async function legacyObservation<K extends ControlNameV1>(
  operation: K,
  request: ControlRequestsV1[K],
  scope: ControlScopeV1
): Promise<ControlObservationsV1[K] | undefined> {
  const mapping: Readonly<Record<string, AdapterDispositionV1>> = ADAPTER_CONTROL_MAPPING_V1;
  const adapter = scope.adapter as unknown as Readonly<Record<string, unknown>>;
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
    const observation = await invoke(scope.adapter, request);
    if (observation !== undefined) {
      return observation;
    }
  }
  return undefined;
}

/**
 * Performs one suite-owned control for a case. Resolution order:
 *   1. the binding for the operation acts and observes;
 *   2. otherwise a legacy invoker whose member the mapping names performs it through the existing adapter;
 *   3. otherwise a tester step, when the bindings declare one;
 *   4. otherwise Not run naming the operation.
 * A missing input is Not run naming that input before any step runs. A binding's exception stops the case as an
 * adapter error, as any arrangement does. This function never returns Error or Fail, and it never judges an observation.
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
  const binding = scope.bindings?.[operation] as ControlBindingV1[K] | undefined;
  if (binding?.kind === "binding") {
    const { run } = binding;
    const observation = await arrange(`${operation} binding`, () => run(request));
    return { outcome: "observed", source: "binding", observation };
  }
  const legacy = await legacyObservation(operation, request, scope);
  if (legacy !== undefined) {
    return { outcome: "observed", source: "legacy", observation: legacy };
  }
  if (binding?.kind === "tester-step" && binding.instructions.trim()) {
    return { outcome: "tester-step", instructions: binding.instructions };
  }
  return {
    outcome: "not-run",
    reason: reason.control(operation, missingLineV1({ kind: "operation", operation })),
  };
}
