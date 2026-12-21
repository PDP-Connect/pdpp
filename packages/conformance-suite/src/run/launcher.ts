// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// One launcher verb (contract section 4.1): an executable run as `<command> <verb> [flags]` in the kit directory.
// Exit 0 is done, exit 3 is not offered, anything else is an adapter error. A verb that does not answer in time is
// stopped with its whole process group, so a hung launcher is a refusal that names the verb and the wait.

import { spawn } from "node:child_process";
import { closeSync, openSync } from "node:fs";

export const NOT_OFFERED = 3;
const KEEP = 64 * 1024;
const GRACE_MS = 3000;
const DRAIN_MS = 250;

/** A shell reports a child ended by SIGTERM as 128 + 15. */
const SIGTERM_EXIT = 143;

/**
 * `stopped` and `killed` are a foreground verb the suite ended itself: on its SIGTERM (by that signal, exit 0, or 143 as a
 * shell reports it), or on its SIGKILL (a crash, or a stop SIGTERM did not finish).
 */
export type VerbStatus = "done" | "not-offered" | "error" | "timeout" | "aborted" | "spawn-failed" | "stopped" | "killed";

export interface VerbResult {
  readonly exit: number | null;
  readonly ms: number;
  readonly status: VerbStatus;
  readonly stderr: string;
  readonly stdout: string;
  readonly verb: string;
  /** A foreground verb the suite ended itself: `stop` (SIGTERM first) or `forced` (SIGKILL). */
  readonly endedBy?: "stop" | "forced";
}

export interface VerbCall {
  readonly command: readonly string[];
  readonly cwd: string;
  readonly env: NodeJS.ProcessEnv;
  readonly flags?: readonly string[];
  readonly signal?: AbortSignal;
  /**
   * A private file (0600, created) that gets everything the verb prints on stdout, for a verb whose output is its result
   * (`collect`). The result's `stdout` is then empty. Without one, only the trimmed tail is kept.
   */
  readonly stdoutFile?: string;
  readonly timeoutMs: number;
  readonly verb: string;
}

/**
 * The last `KEEP` characters of what a verb printed. Output is trimmed as it arrives, so a chatty launcher cannot grow the
 * suite's memory. A cut can land inside a word, and inside a secret with it, so a trimmed text starts at its next whole line.
 */
class Capture {
  private text = "";
  private cut = false;

  add(chunk: Buffer): void {
    this.text += chunk.toString("utf8");
    if (this.text.length > KEEP * 2) {
      this.text = this.text.slice(-KEEP);
      this.cut = true;
    }
  }

  addText(text: string): void {
    this.text += text;
  }

  value(): string {
    const kept = this.text.length > KEEP ? this.text.slice(-KEEP) : this.text;
    if (!(this.cut || this.text.length > KEEP)) {
      return kept;
    }
    // Nothing is kept of a cut text that has no line break: where the cut fell inside a word, the word is gone with it.
    const lineBreak = kept.indexOf("\n");
    return `[earlier output not kept]\n${lineBreak < 0 ? "" : kept.slice(lineBreak + 1)}`;
  }
}

/** The names of the runner's environment a launcher gets, besides what the suite sets: enough to find programs and a home. */
const BASE_NAMES = ["PATH", "HOME", "USER", "LOGNAME", "LANG", "LC_ALL", "LC_CTYPE", "TZ", "TMPDIR", "TERM"];

/**
 * What a launcher, the product it starts and the cleanup see of the runner's environment: a short fixed list, plus the
 * names an operator passes with `--pass-env`. The runner's credentials and tokens stay in the runner.
 */
export function launcherEnv(source: NodeJS.ProcessEnv, pass: readonly string[] = []): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const name of [...BASE_NAMES, ...pass]) {
    const value = source[name];
    if (value !== undefined) {
      env[name] = value;
    }
  }
  return env;
}

/** Send `signal` to the group, or with 0 only ask whether it still exists. True when the group was there to receive it. */
function killGroup(pid: number | undefined, signal: NodeJS.Signals | 0): boolean {
  // Never a group of 0 or 1: those name the caller's own group or every process.
  if (pid === undefined || pid <= 1) {
    return false;
  }
  try {
    process.kill(-pid, signal);
    return true;
  } catch {
    // The group is already gone.
    return false;
  }
}

/** Run one verb. It never throws: the result says what happened. */
export function runVerb(call: VerbCall): Promise<VerbResult> {
  const started = Date.now();
  const [executable = "", ...leading] = call.command;
  return new Promise((resolve) => {
    const stdout = new Capture();
    const stderr = new Capture();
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
      resolve({ verb: call.verb, status, exit, ms: Date.now() - started, stdout: stdout.value(), stderr: stderr.value() });
    };
    let child: ReturnType<typeof spawn>;
    let outFd: number | undefined;
    try {
      outFd = call.stdoutFile === undefined ? undefined : openSync(call.stdoutFile, "w", 0o600);
      // Its own process group, so a stop reaches what the verb started in that group and nothing else.
      child = spawn(executable, [...leading, call.verb, ...(call.flags ?? [])], {
        cwd: call.cwd,
        detached: true,
        env: call.env,
        stdio: ["ignore", outFd ?? "pipe", "pipe"],
      });
    } catch (error) {
      stderr.addText(String(error));
      finish("spawn-failed", null);
      return;
    } finally {
      // The child holds its own copy of the descriptor.
      if (outFd !== undefined) closeSync(outFd);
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
      stdout.add(chunk);
    });
    child.stderr?.on("data", (chunk: Buffer) => {
      stderr.add(chunk);
    });
    child.on("error", (error) => {
      stderr.addText(`${error.message}\n`);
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
            stderr.addText(`killed by ${signal}\n`);
          }
          finish("error", code);
        }
      }, DRAIN_MS);
    });
  });
}

/** Whether any process of the group still runs. */
function groupAlive(pid: number | undefined): boolean {
  return killGroup(pid, 0);
}

async function groupGone(pid: number | undefined, withinMs: number): Promise<boolean> {
  const until = Date.now() + withinMs;
  while (groupAlive(pid)) {
    if (Date.now() >= until) {
      return false;
    }
    await new Promise((done) => setTimeout(done, 50));
  }
  return true;
}

/** A verb that keeps running in the foreground: version 3's `up` (contract section 4.1). */
export interface ForegroundVerb {
  readonly pid: number | undefined;
  /** Settles when the verb's own process exits, with what it printed; never rejects. */
  readonly exited: Promise<VerbResult>;
  /**
   * Stop the instance the way the contract says: SIGTERM to the whole group, then SIGKILL after `graceMs`. `clean` is true
   * when every process of the group ended after SIGTERM alone.
   */
  stop(graceMs?: number): Promise<{ readonly clean: boolean }>;
  /** Crash the instance: SIGKILL to the whole group at once. `gone` is true when no process of the group is left. */
  kill(): Promise<{ readonly gone: boolean }>;
}

/**
 * Start a verb that stays in the foreground in its own process group. Readiness is not its exit: the caller waits for what
 * it writes (the env file). Output is kept as for `runVerb`.
 */
export function startForeground(call: Omit<VerbCall, "timeoutMs">): ForegroundVerb {
  const started = Date.now();
  const [executable = "", ...leading] = call.command;
  const stdout = new Capture();
  const stderr = new Capture();
  let child: ReturnType<typeof spawn> | undefined;
  let spawnError: string | undefined;
  try {
    child = spawn(executable, [...leading, call.verb, ...(call.flags ?? [])], {
      cwd: call.cwd,
      detached: true,
      env: call.env,
      stdio: ["ignore", "pipe", "pipe"],
    });
  } catch (error) {
    spawnError = String(error);
  }
  const result = (status: VerbStatus, exit: number | null): VerbResult => ({
    verb: call.verb,
    status,
    exit,
    ms: Date.now() - started,
    stdout: stdout.value(),
    stderr: stderr.value(),
  });
  /** What the suite did to end it, set before the signal is sent. */
  let ending: "stop" | "forced" | undefined;
  const exited = new Promise<VerbResult>((resolve) => {
    if (!child) {
      stderr.addText(spawnError ?? "");
      resolve(result("spawn-failed", null));
      return;
    }
    child.stdout?.on("data", (chunk: Buffer) => stdout.add(chunk));
    child.stderr?.on("data", (chunk: Buffer) => stderr.add(chunk));
    child.on("error", (error) => {
      stderr.addText(`${error.message}\n`);
      resolve(result("spawn-failed", null));
    });
    child.on("exit", (code, signal) => {
      // Draining output takes time. A later stop/kill must not rewrite why an already exited child ended.
      const interventionAtExit = ending;
      setTimeout(() => {
        child?.stdout?.destroy();
        child?.stderr?.destroy();
        if (code === null) {
          stderr.addText(`ended by ${signal}\n`);
        }
        const stopped = interventionAtExit === "stop" && (code === 0 || code === SIGTERM_EXIT || signal === "SIGTERM");
        const status: VerbStatus =
          interventionAtExit === "forced" ? "killed" : stopped ? "stopped" : code === 0 ? "done" : code === NOT_OFFERED ? "not-offered" : "error";
        resolve({ ...result(status, code), ...(interventionAtExit && { endedBy: interventionAtExit }) });
      }, DRAIN_MS);
    });
  });
  const pid = child?.pid;
  const onAbort = () => killGroup(pid, "SIGKILL");
  call.signal?.addEventListener("abort", onAbort, { once: true });
  void exited.then(() => call.signal?.removeEventListener("abort", onAbort));
  return {
    pid,
    exited,
    async stop(graceMs = GRACE_MS) {
      ending = "stop";
      killGroup(pid, "SIGTERM");
      const clean = await groupGone(pid, graceMs);
      if (!clean) {
        ending = "forced";
        killGroup(pid, "SIGKILL");
        await groupGone(pid, GRACE_MS);
      }
      return { clean };
    },
    async kill() {
      ending = "forced";
      killGroup(pid, "SIGKILL");
      return { gone: await groupGone(pid, GRACE_MS) };
    },
  };
}
