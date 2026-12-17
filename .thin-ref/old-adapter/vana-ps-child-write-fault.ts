// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Isolated control: `failNextChildWrite`, `observeChildWriteInterruption` and `servingInstance` (Core 1827: an action that
// affects several grants records a result for each, and a partial result names each grant as recorded or pending).
//
// The product ends the grants of one owner action one by one: each grant is one commit (its disposition row and its
// ending), then a rewrite of the history anchor (a temporary file, fsync, rename over the anchor) before the next grant
// starts (packages/core/src/pdpp/lifecycle.ts endGrantsForOwner, auth-state.ts commit, history-node.ts writeDurably). A
// write that fails for one grant therefore leaves the earlier grants recorded and that grant pending: the action is not
// complete, and the next write the product makes (the next grant's, or the owner's retry) writes the evidence it owes.
// A failure that lasted would make the owner's views refuse (503, "recorded events are not yet durable"; pdpp-auth.ts
// R1), the product's own fail-closed rule, and leave no view to read. This fault is the one failed write.
//
// The fault is the one a failing disk makes, made from outside the throwaway server: the operator attaches `strace` to
// the server's process just before the owner's request and has the kernel answer EIO to the one rename call that is the
// chosen grant's anchor rewrite, and to no other. Nothing in the product changes, no store row is written, no flag or hook is set.
// The product's own process stays up, runs its own error path, and answers through its own routes.
//
// The witness is not the product's answer. It is two things read from outside: the tracer's own log (which rename calls
// the kernel failed, and which it let through), and the store's disposition rows, read read-only, in the order the
// product inserted them. The grant whose row is the one after the last rename that succeeded is the interrupted one. If
// the log shows any other rename, or the order does not fit, the member reports no observation and the case does not run.

import { type ChildProcess, spawn } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { LifecycleFixture } from "@pdpp/conformance-suite";
import { stop } from "@pdpp/conformance-suite";
import type { VanaClockProcess } from "./vana-ps-clock-process.ts";
import { ANCHOR_FILE } from "./vana-ps-deployment-events.ts";

const STORE_FILE = "pdpp-auth.db";
const NEED = "lifecycleDeployment.open.failNextChildWrite";

/** One rename call the tracer saw. */
export interface RenameCall {
  readonly pid: number;
  readonly to: string;
  /** `ok` went through, `injected` is the failure the operator made, `failed` is any other error. */
  readonly outcome: "ok" | "injected" | "failed";
}

const RENAME_LINE = /^(\d+)\s+rename(?:at2?)?\((.*)\)\s+=\s+(-?\d+)\b(.*)$/u;
const QUOTED = /"((?:[^"\\]|\\.)*)"/gu;

/** The rename calls in a `strace -f -o` log, in order. A line that is not a rename call is ignored. */
export function parseRenames(log: string): RenameCall[] {
  const calls: RenameCall[] = [];
  for (const line of log.split("\n")) {
    const match = RENAME_LINE.exec(line);
    if (!match) continue;
    const paths = [...(match[2] ?? "").matchAll(QUOTED)].map((quoted) => quoted[1] ?? "");
    const to = paths.at(-1);
    if (to === undefined) continue;
    const outcome = match[3] === "0" ? "ok" : (match[4] ?? "").includes("(INJECTED)") ? "injected" : "failed";
    calls.push({ pid: Number(match[1]), to, outcome });
  }
  return calls;
}

/**
 * How many of the product's anchor rewrites went through before the kernel failed one, when the log shows exactly that
 * and nothing else: every rename is onto the anchor, those before the first failure are all `ok`, the first failure is
 * the injected one, and it was made in the traced process. Otherwise null.
 */
export function anchorRewritesBeforeFailure(calls: readonly RenameCall[], anchor: string, pid: number): number | null {
  const first = calls.findIndex((call) => call.outcome !== "ok");
  const failed = calls[first];
  if (first < 0 || failed?.outcome !== "injected" || failed.pid !== pid) return null;
  return calls.every((call) => call.to === anchor) ? first : null;
}

/** A tracer attached to the server's process: it fails renames from a count on, and its log is readable while it runs. */
export interface Tracer {
  readonly log: () => Promise<string>;
  /** Detach. The log read until now stays available through `log`. */
  readonly stop: () => Promise<void>;
}

export interface TraceTools {
  /** True when the operator may trace and run `strace` without a password prompt. */
  readonly privileged: () => Promise<boolean>;
  /** Attach to `pid`; fail with EIO the `from`th rename call after the attach (1 is the first), and no other. Resolves once attached. */
  readonly failRenamesFrom: (pid: number, from: number) => Promise<Tracer>;
}

const within = <T>(promise: Promise<T>, ms: number): Promise<T | undefined> =>
  Promise.race([promise, new Promise<undefined>((resolve) => setTimeout(resolve, ms, undefined))]);

const exitOf = (child: ChildProcess): Promise<void> =>
  new Promise((resolve) => {
    if (child.exitCode !== null || child.signalCode !== null) resolve();
    else child.once("close", () => resolve());
  });

/** Attach `sudo strace -f -p pid` with `tracing` (the filter and injection options) and return the tracer once it is attached. */
export async function attachTracer(pid: number, tracing: readonly string[], logPrefix = "pdpp-child-write-"): Promise<Tracer> {
  const dir = await mkdtemp(join(tmpdir(), logPrefix));
  const path = join(dir, "strace.log");
  const child = spawn("sudo", ["-n", "strace", "-f", "-p", String(pid), ...tracing, "-o", path], {
    stdio: ["ignore", "ignore", "pipe"],
  });
  child.stderr?.setEncoding("utf8");
  let said = "";
  const attached = new Promise<boolean>((resolve) => {
    child.stderr?.on("data", (text: string) => {
      said += text;
      if (said.includes("attached")) resolve(true);
    });
    child.once("close", () => resolve(false));
  });
  const closed = exitOf(child);
  if (!(await within(attached, 10_000))) {
    child.kill("SIGTERM");
    await within(closed, 3000);
    await rm(dir, { recursive: true, force: true });
    throw new Error(`The tracer did not attach to the server process: ${said.trim() || "no output"}`);
  }
  let kept: string | undefined;
  return {
    log: async () => kept ?? (await readFile(path, "utf8").catch(() => "")),
    stop: async () => {
      if (kept !== undefined) return;
      kept = await readFile(path, "utf8").catch(() => "");
      // sudo passes the signal to strace, which detaches from the server and ends.
      child.kill("SIGTERM");
      if (!(await within(closed, 5000))) child.kill("SIGKILL");
      await rm(dir, { recursive: true, force: true });
    },
  };
}

export const sudoTraceTools: TraceTools = {
  privileged: () =>
    new Promise((resolve) => {
      const probe = spawn("sudo", ["-n", "strace", "-V"], { stdio: "ignore" });
      probe.once("error", () => resolve(false));
      probe.once("close", (code) => resolve(code === 0));
    }),
  failRenamesFrom: (pid, from) =>
    attachTracer(pid, [
      "-e", "trace=rename,renameat,renameat2",
      "-e", `inject=rename,renameat,renameat2:error=EIO:when=${from}`,
    ]),
};

/** The disposition rows the product inserted after `after`, oldest first, read without opening the store for writing. */
function dispositionRows(stateDir: string, after: number): { id: number; grantId: string }[] {
  const db = new DatabaseSync(join(stateDir, STORE_FILE), { readOnly: true });
  try {
    const rows = db
      .prepare("SELECT id, grant_id FROM pdpp_owner_dispositions WHERE id > ? ORDER BY id")
      .all(after) as { id: number; grant_id: string }[];
    return rows.map((row) => ({ id: Number(row.id), grantId: row.grant_id }));
  } finally {
    db.close();
  }
}

const lastDispositionId = (stateDir: string): number => dispositionRows(stateDir, 0).at(-1)?.id ?? 0;

type FaultProcess = Pick<VanaClockProcess, "pid" | "stateDir" | "onClose">;

export interface ChildWriteFault {
  readonly members: Pick<LifecycleFixture, "failNextChildWrite" | "observeChildWriteInterruption" | "servingInstance">;
  /**
   * Called with the grants of the owner's next ending request, before it is sent: attaches the tracer for an armed
   * fault. Minting an owner token is itself a commit and an anchor rewrite, which would be counted among the renames the
   * fault is placed in, so the owner's token is minted first with `mint` and held (see `heldOwnerToken`) until the tracer is detached.
   */
  readonly beforeOwnerEnd: (grants: readonly string[], mint: () => Promise<string | null>) => Promise<void>;
  /** The owner token minted before the tracer attached, while the tracer is attached; otherwise undefined. */
  readonly heldOwnerToken: () => string | undefined;
  /** Detach the tracer. Called before the server is restarted, and when the fixture closes. */
  readonly detach: () => Promise<void>;
}

/**
 * The grants of an owner action are ended in the order the request names them (lifecycle.ts affectedSet, action
 * "revoke"), each with one anchor rewrite, so the chosen grant's write is the rewrite at its position in that list.
 */
export function childWriteFault(process: FaultProcess, tools: TraceTools = sudoTraceTools): ChildWriteFault {
  let armed: string | undefined;
  let active: { grants: readonly string[]; grantId: string; position: number; pid: number; after: number; tracer: Tracer } | undefined;
  let registered = false;
  let held: string | undefined;
  const anchor = () => join(process.stateDir, ANCHOR_FILE);
  const detach = async () => {
    const tracer = active?.tracer;
    held = undefined;
    await tracer?.stop();
  };
  return {
    members: {
      servingInstance: async () => (process.pid === undefined ? null : String(process.pid)),
      failNextChildWrite: async (grantId, mode = "interrupt") => {
        if (mode !== "interrupt") throw new Error(`failNextChildWrite does not offer the mode ${mode}`);
        if (!(await tools.privileged()))
          throw stop.control(
            NEED,
            "A failing write for one grant needs the operator to trace the throwaway server without a password prompt (sudo -n strace); this launch has none.",
          );
        armed = grantId;
      },
      observeChildWriteInterruption: async () => {
        if (!active) return null;
        const { grants, grantId, position, pid, after, tracer } = active;
        try {
          const written = anchorRewritesBeforeFailure(parseRenames(await tracer.log()), anchor(), pid);
          const rows = dispositionRows(process.stateDir, after);
          // The product recorded the grants in the order the request named them, up to and including the chosen one.
          const inOrder = grants.slice(0, position + 1).every((id, i) => rows[i]?.grantId === id);
          if (written !== position || !inOrder) return null;
          return { grantId, precedingGrantId: grants[position - 1] ?? "", instanceId: String(pid) };
        } catch {
          return null;
        }
      },
    },
    heldOwnerToken: () => held,
    beforeOwnerEnd: async (grants, mint) => {
      if (armed === undefined) return;
      const grantId = armed;
      armed = undefined;
      const position = grants.indexOf(grantId);
      if (position < 1) throw new Error("The armed grant is not after the first grant of the owner's ending request");
      const pid = process.pid;
      if (pid === undefined) throw new Error("The throwaway server is not running, so there is nothing to trace");
      const after = lastDispositionId(process.stateDir);
      const token = await mint();
      if (!token) throw new Error("No owner token could be minted before the fault was attached");
      // The rewrite for the grant at index `position` is the (position + 1)th after the attach.
      const tracer = await tools.failRenamesFrom(pid, position + 1);
      held = token;
      active = { grants: [...grants], grantId, position, pid, after, tracer };
      if (!registered) {
        registered = true;
        process.onClose(detach);
      }
    },
    detach,
  };
}
