// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The cleanup fence. Whatever happens to a run (a case fails, the suite is told to stop, the suite is killed outright),
// the product it started must not outlive it: no process, no bound port, no temporary folder.
//
// How it holds:
//   1. A ledger is written before each `up`: the state folder, the ports and the run token of every instance.
//   2. `cleanup(ledger)` stops each instance through the launcher's `down`, then `release`, then sweeps by literal process
//      id anything still tied to the run: it carries the run token in its environment, holds a file or its working
//      folder under a state folder, or listens on an allocated port. It then removes the state folders and checks that
//      nothing survived.
//   3. The suite runs `cleanup` itself on every exit it can see. A separate watchdog (reaper.ts) runs the same function
//      from the ledger when the suite dies without running it (SIGKILL, an out-of-memory kill).
//
// The sweep reads Linux /proc. Without /proc only `down`, process groups and a port check remain, and the report says so.

import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { randomBytes } from "node:crypto";
import { createServer } from "node:net";
import { basename, dirname, join, sep } from "node:path";
import { runVerb, type VerbResult } from "./launcher.ts";

export const TOKEN_VARIABLE = "PDPP_RUN_TOKEN";
const TERM_GRACE_MS = 5000;
const KILL_GRACE_MS = 5000;
const DOWN_TIMEOUT_MS = 60_000;
const LOG_KEEP_BYTES = 1024 * 1024;
const SCRATCH_PREFIX = "pdpp-run-";

export interface LedgerInstance {
  /** What every launcher verb gets for this instance: PDPP_RUN_ID, PDPP_STATE_DIR, PDPP_PORT_*, PDPP_PEER_*_URL. */
  readonly env: Readonly<Record<string, string>>;
  readonly n: number;
  readonly ports: Readonly<Record<string, number>>;
  readonly stateDir: string;
  downDone: boolean;
}

export interface Ledger {
  readonly format: "pdpp-run-ledger/1";
  instances: LedgerInstance[];
  launcher?: { readonly command: readonly string[]; readonly cwd: string; readonly verbs: readonly string[] };
  readonly outDir: string;
  prepared: boolean;
  reaperPid?: number | undefined;
  released: boolean;
  readonly runId: string;
  /** The folder holding every state folder of this run. Only this folder is ever removed. */
  readonly scratchRoot: string;
  readonly suitePid: number;
  readonly token: string;
}

export interface Killed {
  readonly command: string;
  readonly pid: number;
  readonly reason: string;
  readonly signal: "SIGTERM" | "SIGKILL";
}

export interface CleanupReport {
  readonly foldersLeft: string[];
  readonly killed: Killed[];
  readonly ok: boolean;
  readonly portsBound: number[];
  readonly steps: { readonly step: string; readonly detail: string }[];
  readonly survivors: { readonly command: string; readonly pid: number; readonly reason: string }[];
  readonly sweep: "proc" | "unavailable";
}

export function readLedger(path: string): Ledger {
  return JSON.parse(readFileSync(path, "utf8")) as Ledger;
}

export function writeLedger(path: string, ledger: Ledger): void {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(ledger, null, 2), { mode: 0o600 });
  // rename is atomic on one filesystem: a reader sees the old ledger or the new one, never half of it.
  renameSync(tmp, path);
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const HAS_PROC = existsSync("/proc/self/stat");

// ---------------------------------------------------------------------------------------------------------------------
// The sweep (Linux /proc)

interface Found {
  readonly command: string;
  readonly pid: number;
  readonly reason: string;
}

function processState(pid: number): string | undefined {
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
    return stat.slice(stat.lastIndexOf(")") + 2, stat.lastIndexOf(")") + 3);
  } catch {
    return undefined;
  }
}

function commandOf(pid: number): string {
  try {
    return readFileSync(`/proc/${pid}/cmdline`, "utf8").split("\0").filter(Boolean).join(" ").slice(0, 200);
  } catch {
    return "";
  }
}

/** Socket inodes that listen on one of these ports. */
function listeningInodes(ports: ReadonlySet<number>): Set<string> {
  const inodes = new Set<string>();
  for (const table of ["/proc/net/tcp", "/proc/net/tcp6"]) {
    let text: string;
    try {
      text = readFileSync(table, "utf8");
    } catch {
      continue;
    }
    for (const line of text.split("\n").slice(1)) {
      const fields = line.trim().split(/\s+/u);
      const port = Number.parseInt(fields[1]?.split(":")[1] ?? "", 16);
      // 0A is TCP_LISTEN.
      if (fields[3] === "0A" && ports.has(port) && fields[9]) {
        inodes.add(`socket:[${fields[9]}]`);
      }
    }
  }
  return inodes;
}

function tiedTo(pid: number, ledger: Ledger, folders: readonly string[], sockets: ReadonlySet<string>): string | undefined {
  try {
    if (readFileSync(`/proc/${pid}/environ`).includes(`${TOKEN_VARIABLE}=${ledger.token}\0`)) {
      return "carries the run token";
    }
  } catch {
    // Not ours to read (another user, or already gone).
  }
  const under = (path: string) => folders.some((folder) => path === folder || path.startsWith(`${folder}${sep}`));
  try {
    if (under(readlinkSync(`/proc/${pid}/cwd`))) {
      return "works inside the state folder";
    }
  } catch {
    // Same.
  }
  try {
    for (const fd of readdirSync(`/proc/${pid}/fd`)) {
      let target: string;
      try {
        target = readlinkSync(`/proc/${pid}/fd/${fd}`);
      } catch {
        continue;
      }
      if (sockets.has(target)) {
        return "listens on a port of the run";
      }
      if (under(target)) {
        return "holds a file in the state folder";
      }
    }
  } catch {
    // Same.
  }
  return undefined;
}

/** Every live process of this user tied to the run, other than the suite and its watchdog. */
export function sweepFind(ledger: Ledger): Found[] {
  if (!HAS_PROC) {
    return [];
  }
  const folders = ledger.instances.map((instance) => instance.stateDir);
  const ports = new Set(ledger.instances.flatMap((instance) => Object.values(instance.ports)));
  const sockets = listeningInodes(ports);
  const excluded = new Set([process.pid, ledger.suitePid, ledger.reaperPid ?? -1]);
  const found: Found[] = [];
  for (const entry of readdirSync("/proc")) {
    const pid = Number(entry);
    if (!Number.isInteger(pid) || excluded.has(pid)) {
      continue;
    }
    const state = processState(pid);
    // A zombie holds nothing and only its parent can remove it.
    if (state === undefined || state === "Z" || state === "X") {
      continue;
    }
    const reason = tiedTo(pid, ledger, folders, sockets);
    if (reason) {
      found.push({ pid, reason, command: commandOf(pid) });
    }
  }
  return found;
}

function signal(pid: number, name: NodeJS.Signals): void {
  try {
    process.kill(pid, name);
  } catch {
    // Gone between the scan and the signal.
  }
}

async function sweepKill(ledger: Ledger, killed: Killed[]): Promise<void> {
  for (const [name, wait] of [
    ["SIGTERM", TERM_GRACE_MS],
    ["SIGKILL", KILL_GRACE_MS],
  ] as const) {
    const found = sweepFind(ledger);
    if (found.length === 0) {
      return;
    }
    for (const item of found) {
      signal(item.pid, name);
      killed.push({ ...item, signal: name });
    }
    const deadline = Date.now() + wait;
    while (Date.now() < deadline && sweepFind(ledger).length > 0) {
      await sleep(100);
    }
  }
}

function portIsFree(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const server = createServer();
    server.once("error", () => resolve(false));
    server.listen(port, "127.0.0.1", () => server.close(() => resolve(true)));
  });
}

// ---------------------------------------------------------------------------------------------------------------------
// Cleanup

/** Product logs are evidence. Keep a bounded copy in the result folder before the state folder goes. */
export function keepLogs(ledger: Ledger, secrets: readonly string[]): void {
  for (const instance of ledger.instances) {
    const target = join(ledger.outDir, "instances", String(instance.n));
    let names: string[];
    try {
      names = readdirSync(instance.stateDir, { recursive: true }).map(String);
    } catch {
      continue;
    }
    for (const name of names.filter((entry) => entry.endsWith(".log"))) {
      try {
        const source = join(instance.stateDir, name);
        if (!statSync(source).isFile()) {
          continue;
        }
        let text = readFileSync(source, "utf8");
        text = text.length > LOG_KEEP_BYTES ? text.slice(-LOG_KEEP_BYTES) : text;
        for (const secret of secrets.filter((value) => value.length >= 6)) {
          text = text.split(secret).join("«redacted»");
        }
        mkdirSync(dirname(join(target, name)), { recursive: true });
        writeFileSync(join(target, name), text);
      } catch {
        // A log that cannot be copied is not a reason to leave the product running.
      }
    }
  }
}

/** A crash is the suite's own act: it kills what the instance runs, by process id, and waits until nothing is left. */
export async function crashProduct(ledgerPath: string): Promise<Killed[]> {
  const ledger = readLedger(ledgerPath);
  const killed: Killed[] = [];
  for (const item of sweepFind(ledger)) {
    signal(item.pid, "SIGKILL");
    killed.push({ ...item, signal: "SIGKILL" });
  }
  const deadline = Date.now() + KILL_GRACE_MS;
  while (Date.now() < deadline && sweepFind(ledger).length > 0) {
    await sleep(50);
  }
  return killed;
}

export interface CleanupOptions {
  readonly env?: NodeJS.ProcessEnv;
  readonly keepState?: boolean;
  /** Values to hide in copied logs. */
  readonly secrets?: readonly string[];
}

function safeScratch(ledger: Ledger, path: string): boolean {
  return (
    path.startsWith(`${ledger.scratchRoot}${sep}`) && basename(ledger.scratchRoot).startsWith(SCRATCH_PREFIX) && path !== ledger.scratchRoot
  );
}

/** Stop everything the ledger names and confirm nothing is left. Safe to run twice, and from either process. */
export async function cleanup(ledgerPath: string, options: CleanupOptions = {}): Promise<CleanupReport> {
  const ledger = readLedger(ledgerPath);
  const steps: CleanupReport["steps"][number][] = [];
  const killed: Killed[] = [];
  const note = (step: string, detail: string) => steps.push({ step, detail });
  const env = { ...(options.env ?? process.env) };
  const launcher = ledger.launcher;
  const verbOffered = (verb: string) => launcher?.verbs.includes(verb) === true;
  const call = async (verb: string, instance?: LedgerInstance): Promise<VerbResult | undefined> => {
    if (!(launcher && verbOffered(verb))) {
      return undefined;
    }
    return await runVerb({
      command: launcher.command,
      cwd: launcher.cwd,
      verb,
      timeoutMs: DOWN_TIMEOUT_MS,
      env: { ...env, PDPP_RUN_ID: ledger.runId, PDPP_STATE_DIR: ledger.scratchRoot, PDPP_CASE_NONCE: randomBytes(8).toString("hex"), [TOKEN_VARIABLE]: ledger.token, ...(instance?.env ?? {}) },
    });
  };

  for (const instance of [...ledger.instances].reverse()) {
    if (instance.downDone) {
      continue;
    }
    const result = await call("down", instance);
    note(`down #${instance.n}`, result ? `${result.status}${result.exit === null ? "" : ` (exit ${result.exit})`}` : "launcher offers no down");
    instance.downDone = true;
    writeLedger(ledgerPath, ledger);
  }
  if (ledger.prepared && !ledger.released) {
    const result = await call("release");
    note("release", result ? `${result.status}` : "launcher offers no release");
    ledger.released = true;
    writeLedger(ledgerPath, ledger);
  }

  await sweepKill(ledger, killed);
  note("sweep", HAS_PROC ? `${killed.length} signal(s) sent by process id` : "no /proc here: only down and the port check ran");

  const survivors = sweepFind(ledger).map(({ pid, reason, command }) => ({ pid, reason, command }));
  const allPorts = [...new Set(ledger.instances.flatMap((instance) => Object.values(instance.ports)))];
  const portsBound: number[] = [];
  for (const port of allPorts) {
    if (!(await portIsFree(port))) {
      portsBound.push(port);
    }
  }

  keepLogs(ledger, options.secrets ?? []);
  const foldersLeft: string[] = [];
  if (!options.keepState) {
    for (const instance of ledger.instances) {
      if (!safeScratch(ledger, instance.stateDir)) {
        foldersLeft.push(instance.stateDir);
        note("remove", `refused to remove ${instance.stateDir}: outside the run's scratch folder`);
        continue;
      }
      rmSync(instance.stateDir, { recursive: true, force: true });
      if (existsSync(instance.stateDir)) {
        foldersLeft.push(instance.stateDir);
      }
    }
    if (existsSync(ledger.scratchRoot) && foldersLeft.length === 0) {
      rmSync(ledger.scratchRoot, { recursive: true, force: true });
      if (existsSync(ledger.scratchRoot)) {
        foldersLeft.push(ledger.scratchRoot);
      }
    }
  }

  const report: CleanupReport = {
    ok: survivors.length === 0 && portsBound.length === 0 && foldersLeft.length === 0,
    killed,
    survivors,
    portsBound,
    foldersLeft,
    steps,
    sweep: HAS_PROC ? "proc" : "unavailable",
  };
  mkdirSync(ledger.outDir, { recursive: true });
  writeFileSync(join(ledger.outDir, "cleanup.json"), `${JSON.stringify(report, null, 2)}\n`);
  return report;
}
