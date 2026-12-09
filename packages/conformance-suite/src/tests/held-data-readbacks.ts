// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { AsyncLocalStorage } from "node:async_hooks";
import type { AssertionEvidence } from "../report/result.ts";

const heldDataReadbacks = new AsyncLocalStorage<AssertionEvidence[]>();

/** Retain only authored, numeric readback facts. No opaque target labels, values or claim identifiers. */
export async function captureHeldDataReadbacks<T>(run: () => Promise<T>) {
  const evidence: AssertionEvidence[] = [];
  const result = await heldDataReadbacks.run(evidence, run);
  return { result, evidence };
}

/** Add one authored readback fact to the case being captured. Outside a capture this is a no-op. */
export function registerHeldDataReadback(source: string, observation: string): void {
  heldDataReadbacks.getStore()?.push({ source, observation });
}

/** The readbacks being captured, or undefined outside a capture. */
export function heldDataReadbackStore(): AssertionEvidence[] | undefined {
  return heldDataReadbacks.getStore();
}
