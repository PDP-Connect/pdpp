// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// One launcher verb (contract section 4.1): an executable run as `<command> <verb> [flags]` in the kit directory.
// Exit 0 is done, exit 3 is not offered, anything else is an adapter error. A verb that does not answer in time is
// stopped with its whole process group, so a hung launcher is a refusal that names the verb and the wait.

import { spawn } from "node:child_process";

export const NOT_OFFERED = 3;
const KEEP = 64 * 1024;
const GRACE_MS = 3000;
const DRAIN_MS = 250;

export type VerbStatus = "done" | "not-offered" | "error" | "timeout" | "aborted" | "spawn-failed";

export interface VerbResult {
  readonly exit: number | null;
  readonly ms: number;
  readonly status: VerbStatus;
  readonly stderr: string;
  readonly stdout: string;
  readonly verb: string;
}

export interface VerbCall {
  readonly command: readonly string[];
  readonly cwd: string;
  readonly env: NodeJS.ProcessEnv;
  readonly flags?: readonly string[];
  readonly signal?: AbortSignal;
  readonly timeoutMs: number;
  readonly verb: string;
}

const tail = (text: string) => (text.length > KEEP ? text.slice(-KEEP) : text);

function killGroup(pid: number | undefined, signal: NodeJS.Signals) {
  if (pid === undefined) {
    return;
  }
  try {
    process.kill(-pid, signal);
  } catch {
    // The group is already gone.
  }
}

/** Run one verb. It never throws: the result says what happened. */
export function runVerb(call: VerbCall): Promise<VerbResult> {
  const started = Date.now();
  const [executable = "", ...leading] = call.command;
  return new Promise((resolve) => {
    let stdout = "";
    let stderr = "";
    let settled = false;
    let stopReason: "timeout" | "aborted" | undefined;
    let timer: NodeJS.Timeout | undefined;
    function onAbort() {
      stop("aborted");
    }
    const finish = (status: VerbStatus, exit: number | null) => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timer);
      call.signal?.removeEventListener("abort", onAbort);
      resolve({ verb: call.verb, status, exit, ms: Date.now() - started, stdout: tail(stdout), stderr: tail(stderr) });
    };
    let child: ReturnType<typeof spawn>;
    try {
      // Its own process group, so a stop reaches what the verb started in that group and nothing else.
      child = spawn(executable, [...leading, call.verb, ...(call.flags ?? [])], {
        cwd: call.cwd,
        detached: true,
        env: call.env,
        stdio: ["ignore", "pipe", "pipe"],
      });
    } catch (error) {
      stderr = String(error);
      finish("spawn-failed", null);
      return;
    }
    const stop = (reason: "timeout" | "aborted") => {
      if (stopReason) {
        return;
      }
      stopReason = reason;
      killGroup(child.pid, "SIGTERM");
      setTimeout(() => killGroup(child.pid, "SIGKILL"), GRACE_MS).unref();
      // A verb that cannot be killed must still not hang the run.
      setTimeout(() => finish(reason, null), GRACE_MS + 2000).unref();
    };
    timer = setTimeout(() => stop("timeout"), call.timeoutMs);
    if (call.signal?.aborted) {
      onAbort();
    } else {
      call.signal?.addEventListener("abort", onAbort, { once: true });
    }
    child.stdout?.on("data", (chunk: Buffer) => {
      stdout += chunk.toString("utf8");
    });
    child.stderr?.on("data", (chunk: Buffer) => {
      stderr += chunk.toString("utf8");
    });
    child.on("error", (error) => {
      stderr += `${error.message}\n`;
      finish("spawn-failed", null);
    });
    // A verb that starts a product leaves it holding the verb's pipes. Judge the verb by its own exit, not by pipe close.
    child.on("exit", (code, signal) => {
      setTimeout(() => {
        child.stdout?.destroy();
        child.stderr?.destroy();
        if (stopReason) {
          // The group may hold stragglers a timed-out verb left behind; the fence sweeps the rest.
          killGroup(child.pid, "SIGKILL");
          finish(stopReason, code);
        } else if (code === 0) {
          finish("done", 0);
        } else if (code === NOT_OFFERED) {
          finish("not-offered", NOT_OFFERED);
        } else {
          if (code === null) {
            stderr += `killed by ${signal}\n`;
          }
          finish("error", code);
        }
      }, DRAIN_MS);
    });
  });
}
