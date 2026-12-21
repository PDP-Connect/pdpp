// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { AsyncLocalStorage } from "node:async_hooks";
import { performance } from "node:perf_hooks";

const MAX_STAGES = 128;
export type RestoreStage = "snapshot" | "restore" | "start" | "boot-adoption" | "handoff" |
  "owner-proof" | "owner-credential" | "preflight-read" | "protected-read" | "history-repair" |
  "clock-step" | "grant-setup" | "product-read" | "owner-read" | "evidence-finalize";
export type RestoreCredentialSource = "bootstrap-bearer" | "owner-cookie" | "minted-owner-token" | "none";
export interface RestoreStageRow {
  readonly stage: RestoreStage;
  readonly offsetMs: number;
  readonly elapsedMs: number;
  readonly result: "returned" | "threw" | "pending";
  readonly httpStatus?: number;
  readonly credentialSource?: RestoreCredentialSource;
  readonly credentialGeneration?: number;
}
type MutableRow = { stage: RestoreStage; start: number; end?: number; result: RestoreStageRow["result"];
  httpStatus?: number; credentialSource?: RestoreCredentialSource; credentialGeneration?: number };
const timeline = new AsyncLocalStorage<{ start: number; rows: MutableRow[] }>();
const elapsed = (n: number) => Math.max(0, Math.round(n));

/** Keep the newest rows: the step a case reached last is the one a reader needs. */
function keep(rows: MutableRow[], row: MutableRow): void {
  if (rows.length >= MAX_STAGES) rows.shift();
  rows.push(row);
}

/** A diagnostic reader must never replace the value of the step it describes. */
function readStatus<T>(value: T, statusOf?: (value: T) => number | undefined): number | undefined {
  try {
    const status = statusOf?.(value);
    return typeof status === "number" && Number.isInteger(status) && status >= 100 && status <= 599 ? status : undefined;
  } catch {
    return undefined;
  }
}

export function activeRestoreStage(): RestoreStage | undefined {
  return timeline.getStore()?.rows.filter(({ result }) => result === "pending").at(-1)?.stage;
}

export async function withRestoreTimeline<T>(run: () => Promise<T>): Promise<{ value: T; restoreTimeline: readonly RestoreStageRow[] }> {
  const log = { start: performance.now(), rows: [] as MutableRow[] };
  const value = await timeline.run(log, run);
  const now = performance.now();
  return {
    value,
    restoreTimeline: log.rows.map(({ stage, start, end, result, httpStatus, credentialSource, credentialGeneration }) => ({
      stage, result, offsetMs: elapsed(start - log.start), elapsedMs: elapsed((end ?? now) - start),
      ...(httpStatus !== undefined && { httpStatus }),
      ...(credentialSource !== undefined && { credentialSource }),
      ...(credentialGeneration !== undefined && { credentialGeneration }),
    })),
  };
}

/** Record only closed labels and validated counts. Never serialize a response, thrown value, token or URL. */
export async function restoreStage<T>(
  stage: RestoreStage,
  run: () => Promise<T>,
  statusOf?: (value: T) => number | undefined
): Promise<T> {
  const log = timeline.getStore();
  if (!log) return await run();
  const row: MutableRow = { stage, start: performance.now(), result: "pending" };
  keep(log.rows, row);
  try {
    const value = await run();
    const status = readStatus(value, statusOf);
    if (status !== undefined) row.httpStatus = status;
    row.result = "returned";
    return value;
  } catch (error) {
    row.result = "threw";
    throw error;
  } finally {
    row.end = performance.now();
  }
}

export function recordRestoreCredential(source: RestoreCredentialSource, generation: number | undefined): void {
  const log = timeline.getStore();
  if (!log) return;
  const now = performance.now();
  keep(log.rows, {
    stage: "owner-credential", start: now, end: now, result: "returned", credentialSource: source,
    ...(typeof generation === "number" && Number.isSafeInteger(generation) && generation >= 0 && { credentialGeneration: generation }),
  });
}
