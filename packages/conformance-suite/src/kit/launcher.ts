// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The launcher runner. A kit's launcher is any executable that answers the verbs of ADAPTER-CONTRACT.md 3.1 and prints
// one JSON object on stdout. The suite runs `launch <verb> <flags>`, validates what it printed, and records it as
// kit-supplied context (never as deciding evidence).
// biome-ignore-all lint/complexity/noExcessiveCognitiveComplexity: a port of the shell runners; the style rule is not about behaviour.
// biome-ignore-all lint/complexity/noForEach: a port of the shell runners; the style rule is not about behaviour.
// biome-ignore-all lint/performance/noAwaitInLoops: a port of the shell runners; the style rule is not about behaviour.
// biome-ignore-all lint/performance/useTopLevelRegex: a port of the shell runners; the style rule is not about behaviour.
// biome-ignore-all lint/style/noExcessiveClassesPerFile: a port of the shell runners; the style rule is not about behaviour.
// biome-ignore-all lint/style/noIncrementDecrement: a port of the shell runners; the style rule is not about behaviour.
// biome-ignore-all lint/style/noNestedTernary: a port of the shell runners; the style rule is not about behaviour.
// biome-ignore-all lint/style/useDestructuring: a port of the shell runners; the style rule is not about behaviour.
// biome-ignore-all lint/style/useErrorCause: a port of the shell runners; the style rule is not about behaviour.
// biome-ignore-all lint/style/useNamedCaptureGroup: a port of the shell runners; the style rule is not about behaviour.
// biome-ignore-all lint/style/useTemplate: a port of the shell runners; the style rule is not about behaviour.
// biome-ignore-all lint/suspicious/noExplicitAny: a port of the shell runners; the style rule is not about behaviour.
// biome-ignore-all lint/suspicious/noReturnAssign: a port of the shell runners; the style rule is not about behaviour.
// biome-ignore-all lint/suspicious/noThenProperty: a port of the shell runners; the style rule is not about behaviour.
// biome-ignore-all lint/suspicious/useArraySortCompare: a port of the shell runners; the style rule is not about behaviour.
// biome-ignore-all lint/suspicious/useIterableCallbackReturn: a port of the shell runners; the style rule is not about behaviour.

import { spawn } from "node:child_process";
import { stopProcessGroup } from "./process-group.ts";
import type { LauncherVerb } from "./schemas.ts";
import { validateLauncherOutput } from "./schemas.ts";

/** The launcher failed to run a verb: it exited non-zero, timed out, or printed something that is not the contract. */
export class LauncherError extends Error {
  readonly verb: LauncherVerb;
  constructor(verb: LauncherVerb, launcher: string, detail: string) {
    super(`The launcher ${launcher} could not run \`${verb}\`: ${detail}`);
    this.name = "LauncherError";
    this.verb = verb;
  }
}

export interface LauncherCall {
  readonly env?: NodeJS.ProcessEnv;
  readonly flags?: readonly string[];
  /** Reports a group's ID on ordinary exit, so the caller can verify it after teardown. */
  readonly onExitGroup?: (group: number) => void;
  readonly launcher: string;
  /** Aborting terminates the verb's process group and waits for it to be empty. */
  readonly signal?: AbortSignal;
  readonly timeoutMs?: number;
  readonly verb: LauncherVerb;
}

const TAIL = 600;
const DEFAULT_TIMEOUT_MS = 30 * 60 * 1000;
const TERMINATION_GRACE_MS = 5000;

/** Run one verb; resolves with the validated JSON object the launcher printed. */
export function runLauncher(call: LauncherCall): Promise<Record<string, unknown>> {
  const { launcher, verb } = call;
  return new Promise((resolve, reject) => {
    const child = spawn(launcher, [verb, ...(call.flags ?? [])], {
      detached: true,
      env: call.env ?? process.env,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    let failure: string | undefined;
    let stopping = false;
    const terminate = (reason: string) => {
      if (stopping) {
        return;
      }
      stopping = true;
      stopWatching();
      stopProcessGroup(child.pid, TERMINATION_GRACE_MS)
        .finally(() => {
          // A worker can keep the pipes open past the cleanup deadline.
          child.stdout.destroy();
          child.stderr.destroy();
          child.unref();
        })
        .then(() => reject(new LauncherError(verb, launcher, reason)), reject);
    };
    const timeoutMs = call.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    const timer = setTimeout(() => {
      terminate(`no answer within ${timeoutMs} ms`);
    }, timeoutMs);
    const onAbort = () => terminate("interrupted by a signal");
    const stopWatching = () => {
      clearTimeout(timer);
      call.signal?.removeEventListener("abort", onAbort);
    };
    if (call.signal?.aborted) {
      onAbort();
    } else {
      call.signal?.addEventListener("abort", onAbort, { once: true });
    }
    child.stdout.on("data", (chunk: Buffer) => {
      stdout += chunk.toString("utf8");
    });
    child.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString("utf8");
    });
    child.on("error", (error) => {
      failure ??= error.message;
    });
    child.on("close", (code) => {
      stopWatching();
      if (stopping) {
        return;
      }
      if (child.pid !== undefined) {
        call.onExitGroup?.(child.pid);
      }
      if (failure !== undefined) {
        reject(new LauncherError(verb, launcher, failure));
        return;
      }
      if (code !== 0) {
        reject(new LauncherError(verb, launcher, `exit ${code}. ${stderr.trim().slice(-TAIL)}`));
        return;
      }
      let value: unknown;
      try {
        value = JSON.parse(stdout);
      } catch {
        reject(new LauncherError(verb, launcher, `stdout is not one JSON object: ${stdout.trim().slice(0, TAIL)}`));
        return;
      }
      try {
        validateLauncherOutput(verb, launcher, value);
      } catch (error) {
        reject(new LauncherError(verb, launcher, error instanceof Error ? error.message : String(error)));
        return;
      }
      resolve(value as Record<string, unknown>);
    });
  });
}
