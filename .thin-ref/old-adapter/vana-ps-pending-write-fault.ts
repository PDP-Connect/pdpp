// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Isolated control: `failNextPendingActionWrite` and `observePendingActionWriteFailure` (Core 1826: while its history is
// unavailable the AS "MUST record each such request durably before it acknowledges it").
//
// The record of an owner action taken while history is unavailable is a line appended to one file in the server's data
// directory (packages/core/src/pdpp/history.ts PendingActionJournal.append, history-node.ts appendDurably: open for
// append, write, fsync). The fault is the one a failing disk makes, made from outside the throwaway server: the operator
// attaches `strace` to the server's process and has the kernel answer EIO to the first open of that one path, and to
// nothing else. No product code changes, no file is created, edited or replaced, no flag or hook is set. The product's own
// process stays up, runs its own error path, and answers through its own routes. After the product answers the owner's
// next ending request the tracer is detached, so the fault is bounded to that one request.
//
// The witness that the premise held is the tracer's own log: the kernel failed an open of the record file for this
// request. If the log shows no failed open (the product wrote its record some other way, or never wrote one), the
// observation says so and the case does not run.

import { spawn } from "node:child_process";
import { join } from "node:path";
import type { LifecycleFixture } from "@pdpp/conformance-suite";
import { stop } from "@pdpp/conformance-suite";
import { attachTracer, type Tracer } from "./vana-ps-child-write-fault.ts";
import type { VanaClockProcess } from "./vana-ps-clock-process.ts";

/** The file the product keeps the record of owner actions taken while history is unavailable in (store path plus suffix). */
export const PENDING_ACTION_FILE = "pdpp-auth.db.pending-owner-actions.jsonl";

const NEED = "lifecycleDeployment.open.failNextPendingActionWrite";

/** The owner's ending routes: each can be taken while history is unavailable and is then recorded (lifecycle.ts acceptPending). */
const OWNER_ENDINGS: ReadonlySet<string> = new Set(["/pdpp/v1/owner/grants/end", "/pdpp/v1/owner/grants/erasure"]);

const pathOf = (target: string): string => URL.parse(target, "http://proxy.invalid")?.pathname ?? "";

/** Whether a `strace` log shows the kernel failing an open of `file` with the injected error. */
export function openFailedByOperator(log: string, file: string): boolean {
  return log
    .split("\n")
    .some((line) => /\bopenat\(/u.test(line) && line.includes(`"${file}"`) && line.includes("(INJECTED)"));
}

export interface PendingWriteTools {
  /** True when the operator may trace and run `strace` without a password prompt. */
  readonly privileged: () => Promise<boolean>;
  /** Attach to `pid`; fail with EIO the first open of `file` after the attach, and nothing else. Resolves once attached. */
  readonly failFirstOpenOf: (pid: number, file: string) => Promise<Tracer>;
}

export const sudoPendingWriteTools: PendingWriteTools = {
  privileged: () =>
    new Promise((resolve) => {
      const probe = spawn("sudo", ["-n", "strace", "-V"], { stdio: "ignore" });
      probe.once("error", () => resolve(false));
      probe.once("close", (code) => resolve(code === 0));
    }),
  failFirstOpenOf: (pid, file) =>
    attachTracer(
      pid,
      ["-P", file, "-e", "trace=openat", "-e", "inject=openat:error=EIO:when=1"],
      "pdpp-pending-write-",
    ),
};

type FaultProcess = Pick<VanaClockProcess, "pid" | "stateDir" | "proxy" | "onClose">;

export function pendingActionWriteFaultMember(
  process: FaultProcess,
  tools: PendingWriteTools = sudoPendingWriteTools,
): Pick<LifecycleFixture, "failNextPendingActionWrite" | "observePendingActionWriteFailure"> {
  let tracer: Tracer | undefined;
  let failed: boolean | undefined;
  let registered = false;
  const journal = () => join(process.stateDir, PENDING_ACTION_FILE);
  const detach = async () => {
    const attached = tracer;
    tracer = undefined;
    if (!attached) return;
    try {
      failed = openFailedByOperator(await attached.log(), journal());
    } finally {
      await attached.stop();
    }
  };
  return {
    failNextPendingActionWrite: async () => {
      if (!(await tools.privileged()))
        throw stop.control(
          NEED,
          "Failing the one write of the record of an owner action needs the operator to trace the throwaway server without a password prompt (sudo -n strace); this launch has none.",
        );
      const pid = process.pid;
      if (pid === undefined) throw new Error("The throwaway server is not running, so there is nothing to trace");
      failed = undefined;
      tracer = await tools.failFirstOpenOf(pid, journal());
      if (!registered) {
        registered = true;
        process.onClose(detach);
      }
      process.proxy.afterNextAnswer(
        (request) => request.method === "POST" && OWNER_ENDINGS.has(pathOf(request.path)),
        async () => {
          await detach();
          return "relay";
        },
      );
    },
    observePendingActionWriteFailure: async () => failed ?? false,
  };
}
