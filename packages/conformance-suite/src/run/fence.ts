// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The cleanup fence. Whatever happens to a run (a case fails, the suite is told to stop, the suite is killed outright),
// the product it started must not outlive it: no process, no bound port, no temporary folder.
//
// How it holds:
//   1. A ledger is written before each `up`: the state folder, the ports, the run token and the time of every launcher call.
//      It lives in a private folder outside the result folder, and carries a keyed check so a changed ledger is refused.
//   2. `cleanup(ledger)` stops each instance through the launcher's `down`, then `release`, then finds what is still alive
//      and stops it by process id, then removes the state folders and confirms nothing is left.
//   3. The suite runs `cleanup` itself on every exit it can see. A separate watchdog (reaper.ts) runs the same function
//      from the ledger when the suite dies without running it (SIGKILL, an out-of-memory kill).
//
// What the sweep may kill. This machine also runs other people's servers, so a process is stopped only when the run itself
// made the link to it, never because of a port or a folder name alone:
//   - it carries the run's random token in its environment; or
//   - it holds the run's own state folder (as working folder or an open file) or listens on a port the run allocated, and
//     it started while a launcher call of this run was in progress; or
//   - its parent is a process already found this way, and it started after that parent.
// A process that holds the state folder or a run port without that link is reported as unclaimed, not signalled, and the
// cleanup is not confirmed. Before each signal the process is read again: a process id that now names a different process
// (a different start time) is left alone.
//
// The sweep reads Linux /proc. Without /proc the run command refuses to start, because it could not prove cleanup.

import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { closeSync, constants, existsSync, fstatSync, lstatSync, openSync, readdirSync, readFileSync, readlinkSync, readSync, realpathSync } from "node:fs";
import { createServer } from "node:net";
import { dirname, join, resolve, sep } from "node:path";
import { launcherEnv, runVerb, type VerbResult } from "./launcher.ts";
import { Redactor, ResultFolder, writePrivate } from "./output.ts";
import { Root } from "./safe-remove.ts";

export const TOKEN_VARIABLE = "PDPP_RUN_TOKEN";
const TERM_GRACE_MS = 5000;
const KILL_GRACE_MS = 5000;
const DOWN_TIMEOUT_MS = 60_000;
const LOG_KEEP_BYTES = 1024 * 1024;
export const SCRATCH_PREFIX = "pdpp-run-";
export const FENCE_PREFIX = "pdpp-fence-";
// A start time is read in whole ticks of 10 ms: a process may look up to one tick earlier than it began.
const TICK_MS = 20;
const AFTER_MS = 100;
const TICKS_PER_SECOND = 100;

export interface LedgerInstance {
  /** What every launcher verb gets for this instance: PDPP_RUN_ID, PDPP_STATE_DIR, PDPP_PORT_*, PDPP_PEER_*_URL. No credentials. */
  readonly env: Readonly<Record<string, string>>;
  readonly n: number;
  readonly ports: Readonly<Record<string, number>>;
  readonly stateDir: string;
  downDone: boolean;
  /** Version 3: the env file `up` writes once ready, and the operator events file (departure A22). The suite creates both. */
  envFile?: string;
  operatorEvents?: string;
}

export interface Ledger {
  readonly format: "pdpp-run-ledger/2";
  instances: LedgerInstance[];
  launcher?: { readonly command: readonly string[]; readonly cwd: string; readonly verbs: readonly string[] };
  readonly outDir: string;
  /** Names of the runner's environment the operator passed on to the launcher (names only). */
  readonly passEnv: readonly string[];
  prepared: boolean;
  /** Processes the suite itself runs for the executor: a crash never touches them, the final cleanup does. */
  protectedPids: number[];
  reaperPid?: number | undefined;
  released: boolean;
  readonly runId: string;
  /** The folder holding every state folder of this run. Only this folder is ever removed. */
  readonly scratchRoot: string;
  readonly suitePid: number;
  readonly token: string;
  /**
   * Time spans, in milliseconds on the machine's uptime clock (`uptimeMs`), during which a launcher call of this run was in
   * progress. A span with no `to` is still open: the call had not ended when the ledger was last written, and it counts as
   * open until the moment of the sweep, never until a time written in advance.
   */
  windows: { from: number; to?: number }[];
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
  /** Why the cleanup could not be confirmed, in words. Empty when it was. */
  readonly problems: string[];
  readonly steps: { readonly step: string; readonly detail: string }[];
  readonly survivors: { readonly command: string; readonly pid: number; readonly reason: string }[];
  readonly sweep: "proc" | "unavailable";
  /** Processes that hold the run's state folder or a run port but are not provably the run's. Not signalled. */
  readonly unclaimed: { readonly command: string; readonly pid: number; readonly reason: string }[];
}

// ---------------------------------------------------------------------------------------------------------------------
// The ledger: private, checked, never in the result folder

export class LedgerRefused extends Error {}

const macOf = (key: string, ledger: Ledger) => createHmac("sha256", Buffer.from(key, "hex")).update(JSON.stringify(ledger)).digest("hex");

export const newKey = () => randomBytes(32).toString("hex");

/** Where the key of a ledger is kept for `run cleanup` after both the suite and its watchdog died. */
export const keyFileOf = (ledgerPath: string) => join(dirname(ledgerPath), "key");

/** The shape of a ledger, checked after its keyed check: a reader never acts on a field that is not what it expects. */
function ledgerShapeProblem(ledger: Ledger): string | undefined {
  const text = (value: unknown) => typeof value === "string" && value.length > 0;
  const numbers = (value: unknown) => Array.isArray(value) && value.every((item) => typeof item === "number" && Number.isFinite(item));
  if (!(ledger.format === "pdpp-run-ledger/2" && text(ledger.runId) && text(ledger.token) && text(ledger.outDir) && text(ledger.scratchRoot))) {
    return "a field of the ledger is missing";
  }
  if (!(Number.isInteger(ledger.suitePid) && numbers(ledger.protectedPids) && Array.isArray(ledger.passEnv) && ledger.passEnv.every((name) => typeof name === "string"))) {
    return "a process field of the ledger is not what it should be";
  }
  if (!(Array.isArray(ledger.windows) && ledger.windows.every((span) => typeof span?.from === "number" && (span.to === undefined || (typeof span.to === "number" && span.to >= span.from))))) {
    return "the time spans of the ledger are not numbers, or end before they start";
  }
  const launcher = ledger.launcher;
  if (launcher !== undefined && !(Array.isArray(launcher.command) && launcher.command.every((part) => typeof part === "string") && text(launcher.cwd) && Array.isArray(launcher.verbs))) {
    return "the launcher of the ledger is not what it should be";
  }
  if (ledger.reaperPid !== undefined && !Number.isInteger(ledger.reaperPid)) {
    return "the watchdog's process id is not a number";
  }
  if (
    !(
      Array.isArray(ledger.instances) &&
      ledger.instances.every(
        (instance) =>
          Number.isInteger(instance?.n) && text(instance.stateDir) && numbers(Object.values(instance.ports ?? {})) && typeof instance.downDone === "boolean"
      )
    )
  ) {
    return "an instance of the ledger is not what it should be";
  }
  return undefined;
}

export function readLedger(path: string, key?: string): Ledger {
  const wrapped = JSON.parse(readFileSync(path, "utf8")) as { ledger?: Ledger; mac?: string };
  const secret = key ?? readFileSync(keyFileOf(path), "utf8").trim();
  if (!(wrapped.ledger && typeof wrapped.mac === "string")) {
    throw new LedgerRefused("the ledger is not in the format this suite writes");
  }
  const expected = Buffer.from(macOf(secret, wrapped.ledger), "hex");
  const given = Buffer.from(wrapped.mac, "hex");
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) {
    throw new LedgerRefused("the ledger was changed after the suite wrote it; nothing it names will be stopped or removed");
  }
  const problem = ledgerShapeProblem(wrapped.ledger);
  if (problem) {
    throw new LedgerRefused(`the ledger is not usable: ${problem}`);
  }
  return wrapped.ledger;
}

export function writeLedger(path: string, ledger: Ledger, key: string): void {
  // rename is atomic on one filesystem: a reader sees the old ledger or the new one, never half of it.
  writePrivate(path, JSON.stringify({ ledger, mac: macOf(key, ledger) }, null, 2));
}

/** The secrets the run learned, in the private folder, for the watchdog and for `run cleanup` to hide in what they copy. */
export const secretsFileOf = (ledgerPath: string) => join(dirname(ledgerPath), "secrets.json");

export function readSecrets(ledgerPath: string): string[] {
  try {
    const parsed = JSON.parse(readFileSync(secretsFileOf(ledgerPath), "utf8")) as unknown;
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === "string") : [];
  } catch {
    return [];
  }
}

/** A redactor that knows what the run knew, and writes down anything it learns. */
export function redactorFor(ledgerPath: string): Redactor {
  return new Redactor((all) => writePrivate(secretsFileOf(ledgerPath), JSON.stringify(all)), readSecrets(ledgerPath));
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
export const HAS_PROC = existsSync("/proc/self/stat");

// ---------------------------------------------------------------------------------------------------------------------
// The sweep (Linux /proc)

interface Found {
  readonly command: string;
  readonly pid: number;
  readonly reason: string;
  readonly start: number;
}

interface Proc {
  readonly ppid: number;
  readonly pid: number;
  readonly group: number;
  readonly session: number;
  readonly start: number;
  readonly state: string;
}

function readProc(pid: number): Proc | undefined {
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
    const fields = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
    return { pid, state: fields[0] ?? "", ppid: Number(fields[1]), group: Number(fields[2]), session: Number(fields[3]), start: Number(fields[19]) };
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

/**
 * Milliseconds since the machine started, on the clock a process's start time is measured on. Windows and start times are
 * both read from this one clock, so a changed wall clock (a time sync, a suspend) cannot move one against the other.
 */
export function uptimeMs(): number {
  return Number.parseFloat(readFileSync("/proc/uptime", "utf8").split(" ")[0] ?? "0") * 1000;
}

const startedAtMs = (proc: Proc) => (proc.start * 1000) / TICKS_PER_SECOND;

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

/**
 * The one process that holds the listening sockets of every one of these ports, as the machine shows it. Undefined when
 * a port has no listener, when any port is held by more than one process, when two processes share the work, or when
 * the process table cannot be read. Each port is read on its own, so a process that holds one of them proves nothing.
 */
export function processListeningOnAll(ports: readonly number[], listEntries: () => readonly string[] = () => readdirSync("/proc")): { readonly pid: number; readonly start: number } | undefined {
  if (!HAS_PROC || ports.length === 0) return undefined;
  let entries: readonly string[];
  try {
    entries = listEntries();
  } catch {
    return undefined;
  }
  const pids = entries.map(Number).filter(Number.isInteger);
  const held = new Map<number, ReadonlySet<string>>();
  for (const pid of pids) {
    const sockets = new Set<string>();
    try {
      for (const fd of readdirSync(`/proc/${pid}/fd`)) {
        try {
          const target = readlinkSync(`/proc/${pid}/fd/${fd}`);
          if (target.startsWith("socket:")) sockets.add(target);
        } catch {
          // Closed since the folder was read.
        }
      }
    } catch {
      // Another user's process, or already gone.
    }
    held.set(pid, sockets);
  }
  let only: number | undefined;
  for (const port of new Set(ports)) {
    const inodes = [...listeningInodes(new Set([port]))];
    if (inodes.length === 0) return undefined;
    // Every listening socket of the port must be seen in a process: an unseen holder could be a second one.
    if (!inodes.every((inode) => [...held.values()].some((sockets) => sockets.has(inode)))) return undefined;
    const holders = [...held].filter(([, sockets]) => inodes.some((inode) => sockets.has(inode))).map(([pid]) => pid);
    if (holders.length !== 1 || (only !== undefined && holders[0] !== only)) return undefined;
    only = holders[0];
  }
  const proc = only === undefined ? undefined : readProc(only);
  return proc && proc.state !== "Z" && proc.state !== "X" ? { pid: proc.pid, start: proc.start } : undefined;
}

export function foregroundLauncherStart(pid: number | undefined): number | undefined {
  const leader = pid === undefined ? undefined : readProc(pid);
  return leader && leader.group === pid && leader.session === pid &&
    leader.state !== "Z" && leader.state !== "X" ? leader.start : undefined;
}

/** A stable local listener belonging to the current foreground launcher, not a port match alone. */
export function localLauncherListener(port: number, launcherPid: number, launcherStart: number): string | undefined {
  try {
    const leader = readProc(launcherPid);
    const listener = processListeningOnAll([port]);
    if (!leader || leader.start !== launcherStart || leader.group !== launcherPid || leader.session !== launcherPid ||
        leader.state === "Z" || leader.state === "X" || !listener) return undefined;
    const actual = readProc(listener.pid);
    if (!actual || actual.group !== launcherPid || actual.session !== launcherPid ||
        actual.start !== listener.start || actual.start < leader.start ||
        readlinkSync(`/proc/${actual.pid}/ns/net`) !== readlinkSync("/proc/self/ns/net")) return undefined;
    const again = processListeningOnAll([port]);
    if (!again || again.pid !== actual.pid || again.start !== actual.start ||
        readProc(launcherPid)?.start !== leader.start) return undefined;
    return `${launcherPid}:${leader.start}:${actual.pid}:${actual.start}`;
  } catch {
    return undefined;
  }
}

interface Ties {
  readonly holdsState: boolean;
  readonly listens: boolean;
  readonly token: boolean;
}

function tiesOf(pid: number, ledger: Ledger, folders: readonly string[], sockets: ReadonlySet<string>): Ties {
  let token = false;
  try {
    token = readFileSync(`/proc/${pid}/environ`).includes(`${TOKEN_VARIABLE}=${ledger.token}\0`);
  } catch {
    // Not ours to read (another user, or already gone).
  }
  const under = (path: string) => folders.some((folder) => path === folder || path.startsWith(`${folder}${sep}`));
  let holdsState = false;
  let listens = false;
  try {
    holdsState = under(readlinkSync(`/proc/${pid}/cwd`));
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
      listens ||= sockets.has(target);
      holdsState ||= under(target);
    }
  } catch {
    // Same.
  }
  return { token, holdsState, listens };
}

export interface Sweep {
  /** Processes the run made the link to. These are the only ones ever signalled. */
  readonly tied: Found[];
  /** Processes that hold the state folder or a run port without that link. Reported, never signalled. */
  readonly unclaimed: Found[];
}

/** Every live process of this user the run is linked to, other than the suite and its watchdog. */
export function sweepFind(ledger: Ledger, extraExcluded: ReadonlySet<number> = new Set()): Sweep {
  if (!HAS_PROC) {
    return { tied: [], unclaimed: [] };
  }
  const folders = ledger.instances.map((instance) => instance.stateDir);
  const ports = new Set(ledger.instances.flatMap((instance) => Object.values(instance.ports)));
  const sockets = listeningInodes(ports);
  const excluded = new Set([process.pid, ledger.suitePid, ledger.reaperPid ?? -1, ...extraExcluded]);
  const procs = new Map<number, Proc>();
  for (const entry of readdirSync("/proc")) {
    const pid = Number(entry);
    if (!Number.isInteger(pid) || excluded.has(pid)) {
      continue;
    }
    const proc = readProc(pid);
    // A zombie holds nothing and only its parent can remove it.
    if (proc && proc.state !== "Z" && proc.state !== "X") {
      procs.set(pid, proc);
    }
  }
  const now = uptimeMs();
  const inWindow = (proc: Proc) => {
    const at = startedAtMs(proc);
    return ledger.windows.some((window) => at >= window.from - TICK_MS && at <= (window.to ?? now) + AFTER_MS);
  };
  const tied = new Map<number, Found>();
  const unclaimed: Found[] = [];
  const found = (proc: Proc, reason: string): Found => ({ pid: proc.pid, start: proc.start, reason, command: commandOf(proc.pid) });
  for (const proc of procs.values()) {
    const ties = tiesOf(proc.pid, ledger, folders, sockets);
    if (ties.token) {
      tied.set(proc.pid, found(proc, "carries the run token"));
    } else if (ties.holdsState || ties.listens) {
      // A port is a number anyone can bind, and the suite frees it before `up`; a state folder has a name nobody else knows.
      // So a launcher-window start links a process through the folder only; a listener on a run port without the folder
      // or the token is reported and left alone.
      const what = ties.holdsState ? "holds the run's state folder" : "listens on a port of the run";
      if (ties.holdsState && inWindow(proc)) {
        tied.set(proc.pid, found(proc, `${what}, and started while the launcher was bringing the instance up`));
      } else {
        unclaimed.push(found(proc, `${what}, but nothing links it to this run`));
      }
    }
  }
  // Children of what the run found, started after their parent.
  for (let grew = true; grew; ) {
    grew = false;
    for (const proc of procs.values()) {
      const parent = tied.get(proc.ppid);
      if (!tied.has(proc.pid) && parent && proc.start >= parent.start) {
        tied.set(proc.pid, found(proc, `started by process ${proc.ppid}, which belongs to the run`));
        grew = true;
      }
    }
  }
  return { tied: [...tied.values()], unclaimed: unclaimed.filter((item) => !tied.has(item.pid)) };
}

/** Signal a process only if it is still the one that was found: same process id and the same start time. */
export function signalIfSame(item: { pid: number; start: number }, name: NodeJS.Signals): boolean {
  const now = readProc(item.pid);
  if (!now || now.start !== item.start || now.state === "Z" || now.state === "X") {
    return false;
  }
  try {
    process.kill(item.pid, name);
    return true;
  } catch {
    // Gone between the read and the signal.
    return false;
  }
}

async function sweepKill(ledger: Ledger, killed: Killed[]): Promise<void> {
  for (const [name, wait] of [
    ["SIGTERM", TERM_GRACE_MS],
    ["SIGKILL", KILL_GRACE_MS],
  ] as const) {
    const { tied } = sweepFind(ledger);
    if (tied.length === 0) {
      return;
    }
    for (const item of tied) {
      if (signalIfSame(item, name)) {
        killed.push({ pid: item.pid, reason: item.reason, command: item.command, signal: name });
      }
    }
    const deadline = Date.now() + wait;
    while (Date.now() < deadline && sweepFind(ledger).tied.length > 0) {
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
// Logs, crash, cleanup

/**
 * A regular file read without following a link, the last `LOG_KEEP_BYTES` of it. No part of the path may be a link either:
 * the path must be its own real path, so a folder the product swapped for a link cannot lead the read out of the state folder.
 * (A swap between this check and the open is a race a same-user product can win; docs/run-command.md lists it.)
 */
function readTail(path: string): string | undefined {
  let fd: number | undefined;
  try {
    if (realpathSync(path) !== resolve(path)) {
      return undefined;
    }
    fd = openSync(path, constants.O_RDONLY + constants.O_NOFOLLOW);
    const info = fstatSync(fd);
    if (!info.isFile()) {
      return undefined;
    }
    const length = Math.min(info.size, LOG_KEEP_BYTES);
    const buffer = Buffer.alloc(length);
    readSync(fd, buffer, 0, length, info.size - length);
    const text = buffer.toString("utf8");
    // A cut can leave half a line, and half of a secret with it: start at the next whole line.
    if (length >= info.size) {
      return text;
    }
    // With no line break in what is kept, nothing of it is kept: the cut fell inside one line.
    const lineBreak = text.indexOf("\n");
    return `[earlier output not kept]\n${lineBreak < 0 ? "" : text.slice(lineBreak + 1)}`;
  } catch {
    return undefined;
  } finally {
    if (fd !== undefined) {
      closeSync(fd);
    }
  }
}

function logFiles(root: string, relative = ""): string[] {
  let entries: import("node:fs").Dirent[];
  try {
    entries = readdirSync(join(root, relative), { withFileTypes: true });
  } catch {
    return [];
  }
  // A link is never followed: the product may have put one there.
  return entries.flatMap((entry) =>
    entry.isDirectory() ? logFiles(root, join(relative, entry.name)) : entry.isFile() && entry.name.endsWith(".log") ? [join(relative, entry.name)] : []
  );
}

/** Where the launcher's raw output waits, in the private folder, until every secret is known. */
export const rawLogDirOf = (ledgerPath: string) => join(dirname(ledgerPath), "launcher");

/**
 * Copy what the launcher printed into the result folder, hidden. The raw text stays in the private folder until now so a
 * secret that only a later verb names (`env` comes after `prepare` and `up`) is hidden in the earlier logs too.
 * `env`'s own output is never kept anywhere.
 */
export function publishLauncherLogs(ledgerPath: string, folder: ResultFolder): void {
  const dir = rawLogDirOf(ledgerPath);
  let names: string[];
  try {
    names = readdirSync(dir).sort();
  } catch {
    return;
  }
  for (const name of names) {
    const text = readTail(join(dir, name));
    if (text !== undefined) {
      folder.put(join("launcher", name), text);
    }
  }
}

/** Product logs are evidence. Keep a bounded, hidden copy in the result folder before the state folder goes. */
export function keepLogs(ledger: Ledger, folder: ResultFolder): void {
  for (const instance of ledger.instances) {
    for (const name of logFiles(instance.stateDir)) {
      const text = readTail(join(instance.stateDir, name));
      if (text === undefined) {
        continue;
      }
      try {
        folder.put(join("instances", String(instance.n), name), text);
      } catch {
        // A log that cannot be copied is not a reason to leave the product running.
      }
    }
  }
}

/**
 * A crash is the suite's own act: it kills what the instance runs, by process id, and waits until nothing is left.
 * The processes the suite runs for the executor are not the product and are left alone.
 */
export async function crashProduct(ledgerPath: string, key: string): Promise<Killed[]> {
  const ledger = readLedger(ledgerPath, key);
  const killed: Killed[] = [];
  const protectedPids = new Set(ledger.protectedPids);
  // The executor's own children carry the token too; keep them and everything below them out of a crash.
  const spared = (item: Found) => {
    let at: Proc | undefined = readProc(item.pid);
    for (let depth = 0; at && depth < 64; depth += 1) {
      if (protectedPids.has(at.pid)) {
        return true;
      }
      at = readProc(at.ppid);
    }
    return false;
  };
  for (const item of sweepFind(ledger).tied.filter((found) => !spared(found))) {
    if (signalIfSame(item, "SIGKILL")) {
      killed.push({ pid: item.pid, reason: item.reason, command: item.command, signal: "SIGKILL" });
    }
  }
  const deadline = Date.now() + KILL_GRACE_MS;
  while (Date.now() < deadline && sweepFind(ledger).tied.some((found) => !spared(found)))  {
    await sleep(50);
  }
  return killed;
}

/** The processes of the server that answers on one port, found before they are killed. */
export interface ServingProcesses {
  readonly found: readonly { readonly command: string; readonly pid: number; readonly reason: string; readonly start: number }[];
  readonly sessions: ReadonlySet<number>;
}

/**
 * The run's own processes in the session of the process that listens on `port`: the server itself and what it runs, not
 * the product's other servers. Reading them takes longer than a request does, so a kill that must land inside a request
 * finds them first. Empty when no process of the run listens there.
 */
export function servingProcesses(ledgerPath: string, key: string, port: number): ServingProcesses {
  const ledger = readLedger(ledgerPath, key);
  const sockets = HAS_PROC ? listeningInodes(new Set([port])) : new Set<string>();
  if (sockets.size === 0) return { found: [], sessions: new Set() };
  const protectedPids = new Set(ledger.protectedPids);
  const own = readProc(process.pid)?.session;
  const tied = sweepFind(ledger).tied.filter((item) => !protectedPids.has(item.pid));
  const sessionOf = (pid: number) => readProc(pid)?.session;
  const sessions = new Set(
    tied
      .filter((item) => tiesOf(item.pid, ledger, [], sockets).listens)
      .map((item) => sessionOf(item.pid))
      .filter((session): session is number => session !== undefined && session > 1 && session !== own)
  );
  return { found: tied.filter((item) => sessions.has(sessionOf(item.pid) ?? -1)), sessions };
}

/** Kill what `servingProcesses` found, at once. Synchronous, so the signals leave before anything else runs. */
export function killServing(serving: ServingProcesses): Killed[] {
  return serving.found
    .filter((item) => signalIfSame(item, "SIGKILL"))
    .map((item) => ({ pid: item.pid, reason: item.reason, command: item.command, signal: "SIGKILL" as const }));
}

/** After `killServing`: kill what the run still has in those sessions (a child started since), until nothing is left. */
export async function finishServingKill(ledgerPath: string, key: string, sessions: ReadonlySet<number>): Promise<void> {
  const ledger = readLedger(ledgerPath, key);
  const left = () => sweepFind(ledger).tied.filter((item) => sessions.has(readProc(item.pid)?.session ?? -1));
  const deadline = Date.now() + KILL_GRACE_MS;
  for (let rest = left(); rest.length > 0 && Date.now() < deadline; rest = left()) {
    for (const item of rest) signalIfSame(item, "SIGKILL");
    await sleep(50);
  }
}

export interface CleanupOptions {
  /** The ledger's key, when the caller holds it; otherwise the key file next to the ledger. */
  readonly key?: string;
  readonly keepState?: boolean;
  /** What is hidden in everything the cleanup writes. Default: what the run wrote into its secrets file. */
  readonly redact?: Redactor;
}

/** Stop everything the ledger names and confirm nothing is left. Safe to run twice, and from either process. */
export async function cleanup(ledgerPath: string, options: CleanupOptions = {}): Promise<CleanupReport> {
  const steps: CleanupReport["steps"][number][] = [];
  const problems: string[] = [];
  const killed: Killed[] = [];
  const note = (step: string, detail: string) => steps.push({ step, detail });
  let ledger: Ledger;
  try {
    ledger = readLedger(ledgerPath, options.key);
  } catch (error) {
    const report: CleanupReport = {
      ok: false,
      killed,
      survivors: [],
      unclaimed: [],
      portsBound: [],
      foldersLeft: [],
      problems: [error instanceof LedgerRefused ? error.message : `the ledger cannot be read: ${(error as Error).message}`],
      steps,
      sweep: HAS_PROC ? "proc" : "unavailable",
    };
    return report;
  }
  const redact = options.redact ?? redactorFor(ledgerPath);
  const folder = new ResultFolder(ledger.outDir, redact);
  const env = launcherEnv(process.env, ledger.passEnv);
  const launcher = ledger.launcher;
  const verbOffered = (verb: string) => launcher?.verbs.includes(verb) === true;
  const call = async (verb: string, instance?: LedgerInstance): Promise<VerbResult | undefined> => {
    if (!(launcher && verbOffered(verb))) {
      return undefined;
    }
    const result = await runVerb({
      command: launcher.command,
      cwd: launcher.cwd,
      verb,
      timeoutMs: DOWN_TIMEOUT_MS,
      env: { ...env, PDPP_RUN_ID: ledger.runId, PDPP_STATE_DIR: ledger.scratchRoot, PDPP_CASE_NONCE: randomBytes(8).toString("hex"), [TOKEN_VARIABLE]: ledger.token, ...(instance?.env ?? {}) },
    });
    // The cleanup's own calls open no window: a process that starts while the product is being stopped is not the product's.
    return result;
  };
  const failed = (result: VerbResult | undefined) => result !== undefined && result.status !== "done" && result.status !== "not-offered";

  const save = () => {
    const key = options.key ?? readFileSync(keyFileOf(ledgerPath), "utf8").trim();
    writeLedger(ledgerPath, ledger, key);
  };
  for (const instance of [...ledger.instances].reverse()) {
    if (instance.downDone) {
      continue;
    }
    const result = await call("down", instance);
    note(`down #${instance.n}`, result ? `${result.status}${result.exit === null ? "" : ` (exit ${result.exit})`}` : "launcher offers no down");
    if (failed(result)) {
      problems.push(`the launcher's down for instance ${instance.n} ${result?.status === "timeout" ? "did not finish" : `failed (exit ${result?.exit})`}`);
    } else {
      instance.downDone = true;
      save();
    }
  }
  if (ledger.prepared && !ledger.released) {
    const result = await call("release");
    note("release", result ? `${result.status}` : "launcher offers no release");
    if (failed(result)) {
      problems.push(`the launcher's release ${result?.status === "timeout" ? "did not finish" : `failed (exit ${result?.exit})`}`);
    } else {
      ledger.released = true;
      save();
    }
  }

  if (!HAS_PROC) {
    problems.push("this platform has no /proc: the suite cannot find what is left of the product, so cleanup cannot be confirmed");
  }
  await sweepKill(ledger, killed);
  note("sweep", HAS_PROC ? `${killed.length} signal(s) sent by process id` : "no /proc here: nothing swept");

  const after = sweepFind(ledger);
  const survivors = after.tied.map(({ pid, reason, command }) => ({ pid, reason, command }));
  const unclaimed = after.unclaimed.map(({ pid, reason, command }) => ({ pid, reason, command }));
  if (unclaimed.length > 0) {
    problems.push(`${unclaimed.length} process(es) hold the run's state folder or a run port but nothing links them to this run, so they were not stopped`);
  }
  const allPorts = [...new Set(ledger.instances.flatMap((instance) => Object.values(instance.ports)))];
  const portsBound: number[] = [];
  for (const port of allPorts) {
    if (!(await portIsFree(port))) {
      portsBound.push(port);
    }
  }

  keepLogs(ledger, folder);
  const foldersLeft: string[] = [];
  // A scratch folder that is already gone (an earlier cleanup removed it) leaves nothing to remove.
  const scratchPresent = (() => {
    try {
      lstatSync(ledger.scratchRoot);
      return true;
    } catch {
      return false;
    }
  })();
  if (!options.keepState && scratchPresent) {
    // Every delete is inside the scratch folder this run made: `Root.remove` refuses a path outside it, a path through a
    // link out of it, and a folder without this run's marker. A link in a state folder's place goes as a link.
    let scratch: Root | undefined;
    try {
      scratch = Root.adopt(ledger.scratchRoot, SCRATCH_PREFIX, ledger.runId);
    } catch (error) {
      note("remove", `refused to remove anything: ${(error as Error).message}`);
    }
    for (const instance of ledger.instances) {
      const expected = join(ledger.scratchRoot, `i${instance.n}`);
      if (!scratch || instance.stateDir !== expected) {
        foldersLeft.push(instance.stateDir);
        note("remove", `refused to remove ${instance.stateDir}: it is not ${expected} inside a scratch folder this run made`);
        continue;
      }
      try {
        scratch.remove(instance.stateDir);
      } catch (error) {
        note("remove", `refused to remove ${instance.stateDir}: ${(error as Error).message}`);
      }
      if (existsSync(instance.stateDir)) {
        foldersLeft.push(instance.stateDir);
      }
    }
    if (scratch && foldersLeft.length === 0 && existsSync(ledger.scratchRoot)) {
      try {
        scratch.dispose();
      } catch (error) {
        note("remove", `refused to remove ${ledger.scratchRoot}: ${(error as Error).message}`);
      }
      if (existsSync(ledger.scratchRoot)) {
        foldersLeft.push(ledger.scratchRoot);
      }
    }
  }

  const report: CleanupReport = {
    ok: problems.length === 0 && survivors.length === 0 && portsBound.length === 0 && foldersLeft.length === 0 && HAS_PROC,
    killed,
    survivors,
    unclaimed,
    portsBound,
    foldersLeft,
    problems,
    steps,
    sweep: HAS_PROC ? "proc" : "unavailable",
  };
  folder.putJson("cleanup.json", report);
  return report;
}
