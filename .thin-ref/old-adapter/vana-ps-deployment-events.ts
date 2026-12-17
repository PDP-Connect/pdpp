// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Deployment events on the disposable Personal Server: what a real operator or a real failure does to a running
// server, and nothing else. Core 2660 has these controls "declared deployment adapters". Each member here is honest
// only because of three facts, which the tests of this file hold in place:
//   1. A real operator action or failure produces the event: the process is killed with SIGKILL, the process is stopped
//      and started, the server's whole history store is removed while it is stopped, a file's mount is made read-only.
//   2. No store content is edited: no row, no crafted partial state, no hook or flag in product code. A whole file is
//      removed or mounted over; none is opened, read into, or written.
//   3. Afterwards the product's own process answers through its own routes, and the case reads those answers.
// The proxy in front of the server never answers for it. It only runs an operator action at a chosen point in the
// exchange: after the product has answered, before the caller sees the answer.
//
// Not supplied here, with the reason in the report (packet P1b): failNextChildWrite and the package child failure (no
// filesystem fault reaches one child's write inside one request), freezeLifecycleReplica and compactLifecycleHistory
// (the product has neither: see LIFECYCLE_ABSENT below).

import { execFile } from "node:child_process";
import { rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import type { LifecycleFixture } from "@pdpp/conformance-suite";
import { stop } from "@pdpp/conformance-suite";
import type { VanaClockProcess } from "./vana-ps-clock-process.ts";
import type { RequestHold } from "./vana-ps-recording-proxy.ts";
import { DATABASE_FILES } from "./vana-ltr20.ts";

const run = promisify(execFile);

/** The authorization history anchor: the file the product rewrites before it acknowledges a terminal event. */
export const ANCHOR_FILE = "pdpp-auth.db.history-anchor.json";

type EventProcess = Pick<VanaClockProcess, "proxy" | "crash" | "restart" | "stateDir" | "onClose">;

const REVOKE_PATH = "/pdpp/v1/token/revoke";

/**
 * The routes that record a terminal event (docs/pdpp-durability-statement.md, "What the AS records, and when"): each
 * commits its rows, then rewrites the anchor before it answers. A read is not one of them.
 */
const TERMINAL_EVENT_WRITES: ReadonlySet<string> = new Set([
  "/pdpp/v1/owner/grants/erasure",
  "/pdpp/v1/owner/grants/end",
  "/pdpp/v1/owner/decommission/confirm",
  "/pdpp/v1/token/revoke",
  "/pdpp/v1/revoke",
  "/pdpp/v1/grant-lifecycle",
]);

const pathOf = (target: string): string => URL.parse(target, "http://proxy.invalid")?.pathname ?? "";

/**
 * `crashAfterRetainingRevocation` and `restartAfterRevocationCrash` (P4): the next client revocation is sent to the
 * product, which records it durably and answers (the durability statement: the answer follows the commit and the anchor
 * write). The server process is then killed with SIGKILL before the caller receives that answer, so the request ends
 * with no response. The restart is the operator's: a plain start on the same state directory.
 */
export function crashAfterRevocationMembers(
  process: EventProcess,
  // The token the fixture's own revocation is sending now, so a hold takes that request and no other.
  revoking: () => string | undefined = () => undefined,
): Pick<LifecycleFixture, "crashAfterRetainingRevocation" | "restartAfterRevocationCrash"> & {
  readonly crashDuringRevocation: (afterMs: number) => Promise<void>;
} {
  let armed: ReturnType<EventProcess["proxy"]["afterNextAnswer"]> | undefined;
  // An after-answer crash already under way: arming again waits for it, as it waits for an in-request kill.
  let answering: Promise<unknown> | undefined;
  let crashed = false;
  // The in-request kill: settles once the process was killed, or at once when no revocation arrived.
  let during: Promise<void> | undefined;
  let held: RequestHold | undefined;
  // Arming either crash ends the other one first: a hold not yet used is withdrawn (an unheld request then passes), and a
  // kill already under way finishes before the new one is armed, so one revocation never meets two crashes.
  const disarmAll = async () => {
    armed?.disarm();
    armed = undefined;
    await answering;
    answering = undefined;
    await held?.release();
    held = undefined;
    await during;
    during = undefined;
  };
  return {
    /**
     * `crashDuringRevocation` (S10-revocation-16 and -17): the next client revocation is held at the proxy, forwarded
     * unchanged, and `afterMs` after its bytes were written to the server's connection the server process is killed with
     * SIGKILL, whether or not it has answered by then. A request that could not be written is not killed after.
     * An answer that came first reaches the caller; one that did not is never sent. The kill is the only act: the
     * request and any answer are the product's own.
     */
    crashDuringRevocation: async (afterMs: number) => {
      await disarmAll();
      crashed = false;
      // Only the fixture's own revocation: its token and client id in the form, so a stray revocation passes unheld.
      const hold = process.proxy.hold((request) => {
        if (!(request.method === "POST" && pathOf(request.path) === REVOKE_PATH)) return false;
        const form = new URLSearchParams(request.requestBody.toString("utf8"));
        const token = revoking();
        return token !== undefined && form.get("token") === token && Boolean(form.get("client_id"));
      });
      held = hold;
      during = (async () => {
        if (!(await hold.started)) return;
        await hold.release();
        if (!(await hold.written)) return;
        await new Promise((resume) => setTimeout(resume, afterMs));
        await process.crash();
        crashed = true;
      })();
    },
    crashAfterRetainingRevocation: async () => {
      await disarmAll();
      crashed = false;
      armed = process.proxy.afterNextAnswer(
        (request) => request.method === "POST" && pathOf(request.path) === REVOKE_PATH,
        ({ status }) => {
          // A refusal retained nothing: the product did not acknowledge, so there is nothing to crash after.
          if (status !== 200) return Promise.resolve("relay" as const);
          const crash = (async () => {
            await process.crash();
            crashed = true;
            return "drop" as const;
          })();
          answering = crash.catch(() => undefined);
          return crash;
        },
      );
    },
    restartAfterRevocationCrash: async () => {
      await during;
      during = undefined;
      held = undefined;
      if (!crashed) {
        armed?.disarm();
        throw new Error("The revocation crash did not happen: no revocation was acknowledged after it was armed");
      }
      armed = undefined;
      crashed = false;
      await process.restart();
    },
  };
}

/**
 * `restartAfterCrash`: the operator's recovery from a real crash. The server process is killed with SIGKILL (no chance to
 * finish a write, flush or answer), then started again on the same state directory. A case calls it right after the
 * product answered, so whatever the answer disclosed must already be in the store the new process opens.
 */
export function crashRestartMember(process: Pick<EventProcess, "crash" | "restart">): Pick<LifecycleFixture, "restartAfterCrash"> {
  return {
    restartAfterCrash: async () => {
      await process.crash();
      await process.restart();
    },
  };
}

/**
 * `loseHistory` and `restoreAuthoritativeHistory` (D4). The product declares this path detected
 * (held-data-statements.ts DURABILITY_STATEMENT: a database "replaced, or the anchor is missing or unreadable" is
 * detected and the server "fails closed"). Loss is the operator's: stop the server, remove the whole history store (the
 * database file and its write-ahead sidecars), start it. The anchor, the owner key and every other file are untouched.
 * Recovery is the product's own declared route, `reestablish`, not a copy of anything the server lost.
 */
export function historyLossMembers(
  process: Pick<EventProcess, "restart">,
  reestablish: () => Promise<{ readonly status: number }>,
): Pick<LifecycleFixture, "loseHistory" | "restoreAuthoritativeHistory"> {
  return {
    loseHistory: async () => {
      await process.restart(async (stateDir) => {
        for (const name of DATABASE_FILES) await rm(join(stateDir, name), { force: true });
      });
    },
    restoreAuthoritativeHistory: async () => {
      const answer = await reestablish();
      if (answer.status !== 200)
        throw new Error(`The server's own history re-establishment answered ${answer.status}`);
    },
  };
}

/** The operator commands the read-only mount needs. Injectable so a test sees them without a mount. */
export interface MountTools {
  /** True when the operator may mount without a password prompt. */
  readonly privileged: () => Promise<boolean>;
  /** Make `file` a read-only mount of itself, so nothing can be renamed over it or written through it. */
  readonly readOnly: (file: string) => Promise<void>;
  /** Undo `readOnly`. */
  readonly release: (file: string) => Promise<void>;
}

export const sudoMountTools: MountTools = {
  privileged: () => run("sudo", ["-n", "true"]).then(() => true, () => false),
  readOnly: async (file) => {
    await run("sudo", ["-n", "mount", "--bind", file, file]);
    try {
      await run("sudo", ["-n", "mount", "-o", "remount,bind,ro", file]);
    } catch (error) {
      await run("sudo", ["-n", "umount", file]).catch(() => undefined);
      throw error;
    }
  },
  release: async (file) => {
    await run("sudo", ["-n", "umount", file]);
  },
};

/**
 * `failNextTerminalEvidenceWrite` (7.18-1, 7.23-15). The evidence is the anchor file the product rewrites (temporary
 * file, fsync, rename over the anchor) after each commit and before it answers. The operator mounts that one file
 * read-only; the rename onto a mount point is refused by the filesystem (EBUSY), so the product's own write of the
 * evidence fails while its commit stands. After the product answers the next terminal-event write, the mount is undone, so
 * the fault is bounded to that one request and the owner's retry meets a writable file. The anchor's content is neither
 * read nor changed.
 *
 * A full disk would hit the commit first: the product commits its rows before the anchor, and the anchor is the smaller
 * write, so a size that lets the commit through and refuses the anchor is a margin of less than one block that moves with
 * the write-ahead log's reuse. The mount is the filesystem fault that reaches exactly the one write.
 */
export function evidenceWriteFaultMember(
  process: Pick<EventProcess, "proxy" | "stateDir" | "onClose">,
  tools: MountTools = sudoMountTools,
): Pick<LifecycleFixture, "failNextTerminalEvidenceWrite"> {
  let mounted = false;
  let registered = false;
  const anchorPath = () => join(process.stateDir, ANCHOR_FILE);
  const release = async () => {
    if (!mounted) return;
    mounted = false;
    await tools.release(anchorPath());
  };
  return {
    failNextTerminalEvidenceWrite: async () => {
      if (mounted) throw new Error("A read-only anchor is already in place");
      const anchor = anchorPath();
      if (!(await tools.privileged()))
        throw stop.control(
          "lifecycleDeployment.open.failNextTerminalEvidenceWrite",
          "A read-only mount of the history anchor needs the operator to mount without a password prompt (sudo -n); this launch has none.",
        );
      // Before any acknowledged event the product has written no anchor: there is no evidence write to refuse yet.
      await stat(anchor).catch(() => {
        throw new Error("The server has written no history anchor yet, so there is no evidence write to fail");
      });
      await tools.readOnly(anchor);
      mounted = true;
      if (!registered) {
        registered = true;
        process.onClose(release);
      }
      process.proxy.afterNextAnswer(
        (request) => request.method === "POST" && TERMINAL_EVENT_WRITES.has(pathOf(request.path)),
        async () => {
          await release();
          return "relay";
        },
      );
    },
  };
}

/**
 * Lifecycle members the Vana Personal Server does not have a counterpart for, each with the product code that shows it.
 * A declaration of "not applicable" the suite takes only with its code citation and the Core condition that makes the
 * member inapplicable. The suite's `capabilities` accepts five names today; these two have none, so the kit publishes
 * them here until it does.
 */
export const LIFECYCLE_ABSENT = {
  "lifecycle-replica": {
    supported: false,
    source:
      "packages/server/src/pdpp/replica-authorization.ts:180-185 (the replica read path keeps no positive cache, takes no credential, grant, token or revocation state with its records, and asks the one issuer each time) and docs/pdpp-durability-statement.md 'Other limits' (the opt-in replica read path asks a remote issuer to introspect; the authorization history is one SQLite file in one process). A frozen copy of the authorization history that answers lifecycle queries does not exist. Core 1820 and D1 (2685) bind 'a replica or restored store' only where the deployment has one.",
  },
  "lifecycle-compaction": {
    supported: false,
    source:
      "docs/pdpp-durability-statement.md 'Other limits': the AS keeps every grant's lifecycle and authentication bindings indefinitely and does not compact resolved history; no code path deletes from pdpp_history_log or the lifecycle tables (packages/core/src/pdpp/history.ts, lifecycle-store.ts, auth-state.ts hold no DELETE of them). Core 1829: the AS 'MAY compact resolved history'.",
  },
} as const;
