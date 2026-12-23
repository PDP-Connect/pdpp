// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The control bindings one case called, kept per case.
//
// A control binding acts on the deployment (a restart, a declaration change) outside the suite's own HTTP requests,
// so the exchange log alone does not show that it ran. This log keeps which operation was called, through which
// binding, when, and how the call ended. It is a diagnostic: it never changes a case's outcome.

import { AsyncLocalStorage } from "node:async_hooks";
import { type RestoreStageRow, withRestoreTimeline } from "./restore-timeline.ts";

/** Per case. A case that calls more controls than this is not reviewable anyway. */
const MAX_CALLS_PER_CASE = 25;
const MAX_ERROR_CHARS = 500;

/** One call of a control binding while a case ran. */
export interface ControlCall {
  /** The operation's request action, when the request names one ("restart", "revise"). */
  readonly action?: string;
  /** "deployment": a binding the deployment declares. "case": a binding the case built over its own fixture. */
  readonly binding: "deployment" | "case";
  readonly durationMs: number;
  /** The thrown error's name and message, kept when the binding threw. */
  readonly error?: string;
  /** The suite control operation, e.g. "restart" or "declare". */
  readonly operation: string;
  readonly result: "returned" | "threw";
  /** When the binding was called, as an RFC 3339 date-time. */
  readonly startedAt: string;
}

const logs = new AsyncLocalStorage<ControlCall[]>();

function errorText(error: unknown): string {
  const text = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  return text.length > MAX_ERROR_CHARS ? `${text.slice(0, MAX_ERROR_CHARS)}...` : text;
}

/** Call `run` as one control binding call and keep the call for the case now running, if any. */
export async function recordControlCall<T>(
  call: Pick<ControlCall, "action" | "binding" | "operation">,
  run: () => Promise<T>
): Promise<T> {
  const log = logs.getStore();
  const started = Date.now();
  const keep = (ended: Pick<ControlCall, "error" | "result">) => {
    if (log && log.length < MAX_CALLS_PER_CASE) {
      log.push({ ...call, startedAt: new Date(started).toISOString(), durationMs: Date.now() - started, ...ended });
    }
  };
  try {
    const value = await run();
    keep({ result: "returned" });
    return value;
  } catch (error) {
    keep({ result: "threw", error: errorText(error) });
    throw error;
  }
}

/** Run `run` and return its value with the control binding calls made inside it. */
export async function withControlCallLog<T>(run: () => Promise<T>): Promise<{ calls: ControlCall[]; value: T; restoreTimeline: readonly RestoreStageRow[] }> {
  const calls: ControlCall[] = [];
  const recorded = await withRestoreTimeline(() => logs.run(calls, run));
  return { ...recorded, calls };
}

/** The `controlCalls` member of a result: present only when a binding was called. */
export const controlCallsOf = (calls: readonly ControlCall[], timeline: readonly RestoreStageRow[] = []) => ({
  ...(calls.length > 0 && { controlCalls: calls }),
  ...(timeline.length > 0 && { restoreTimeline: timeline }),
});
