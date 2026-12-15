// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// One run, in the order of contract section 5: intake, prepare, up, env, ready, cases, down, release, one result folder.
// The cleanup fence (fence.ts) wraps all of it. A refusal (a launcher that fails, a product that never answers) is a clear
// message and exit 70, never a hang.

import { type ChildProcess, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { cpSync, mkdirSync, mkdtempSync, openSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { readSuiteRevision } from "../suite-revision.ts";
import type { Executor, ExecResult, InstanceView, PeerSet } from "./executor.ts";
import { cleanup, crashProduct, type Ledger, type LedgerInstance, TOKEN_VARIABLE, writeLedger } from "./fence.ts";
import { fill, unresolved, type Values } from "./fill.ts";
import { type Contract, IntakeRefusal, intake } from "./intake.ts";
import { runVerb, type VerbResult } from "./launcher.ts";
import {
  atomicWrite,
  countVerdicts,
  coverage,
  isEmptyDirectory,
  type RunManifest,
  type RunStatus,
  writeManifest,
  writeRecords,
} from "./result-folder.ts";

export const EXIT = { usage: 64, refused: 70, cleanupUnconfirmed: 75 } as const;
const REAPER = new URL("./reaper.ts", import.meta.url).pathname;
const DEFAULT_START_S = 120;
const DEFAULT_VERB_MS = 120_000;
const DEFAULT_PREPARE_MS = 30 * 60_000;
const ALL_VERBS = ["prepare", "up", "env", "reset", "down", "release", "restart", "crash", "backup", "restore", "clock"];
const DEFAULT_WAIT_FLOOR_S = 30;
const SIGNAL_EXIT: Record<string, number> = { SIGHUP: 129, SIGINT: 130, SIGTERM: 143 };

export interface RunOptions {
  readonly caseTimeoutMs?: number;
  readonly declarationFile: string;
  readonly executor: Executor;
  /** A folder of suite fixtures, passed to `up` as `--fixtures`. */
  readonly fixtures?: string;
  /** A run whose only gaps are actions the kit does not offer exits 0 instead of 2. Both facts stay in run.json either way. */
  readonly acceptUnoffered?: boolean;
  readonly keepState?: boolean;
  readonly launcherCwd?: string;
  readonly outDir: string;
  readonly parametersFile: string;
  readonly prepareTimeoutMs?: number;
  readonly runTimeoutMs?: number;
  readonly select: readonly string[];
  readonly skip: readonly string[];
  readonly verbTimeoutMs?: number;
  /** The least wait the suite accepts from a kit's `timings`. A kit cannot force Not run with a tiny wait. Default 30 s. */
  readonly waitFloorSeconds?: number;
}

/** A failure of the setup the user can read and act on. */
class Refusal extends Error {}

const freePort = () =>
  new Promise<number>((done, fail) => {
    const server = createServer();
    server.once("error", fail);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      server.close(() => (typeof address === "object" && address ? done(address.port) : fail(new Error("no port"))));
    });
  });

function mask(text: string, secrets: ReadonlySet<string>): string {
  let masked = text;
  for (const secret of secrets) {
    masked = masked.split(secret).join("«redacted»");
  }
  return masked;
}

async function startWatchdog(ledgerPath: string, outDir: string): Promise<ChildProcess> {
  mkdirSync(join(outDir, ".fence"), { recursive: true });
  const log = openSync(join(outDir, ".fence", "watchdog.log"), "a");
  const { [TOKEN_VARIABLE]: _token, ...env } = process.env;
  const child = spawn(process.execPath, [...(process.execArgv.length > 0 ? process.execArgv : ["--import", "tsx"]), REAPER, ledgerPath], {
    detached: true,
    env,
    stdio: ["pipe", "pipe", log],
  });
  child.unref();
  await new Promise<void>((done, fail) => {
    const timer = setTimeout(() => fail(new Refusal("the cleanup watchdog did not start within 20 s")), 20_000);
    child.stdout?.once("data", () => {
      clearTimeout(timer);
      done();
    });
    child.once("exit", (code) => {
      clearTimeout(timer);
      fail(new Refusal(`the cleanup watchdog exited ${code} before it was ready (see .fence/watchdog.log)`));
    });
    child.once("error", (error) => {
      clearTimeout(timer);
      fail(new Refusal(`the cleanup watchdog could not start: ${error.message}`));
    });
  });
  // Nothing more is read from it; its stdin stays open until this process ends.
  child.stdout?.destroy();
  return child;
}

export async function run(options: RunOptions): Promise<number> {
  const outDir = resolve(options.outDir);
  if (!isEmptyDirectory(outDir)) {
    process.stderr.write(`The result folder ${outDir} is not empty. Give a new or empty folder.\n`);
    return EXIT.usage;
  }
  mkdirSync(outDir, { recursive: true });
  const started = new Date().toISOString();
  const revision = readSuiteRevision();
  let contract: Contract;
  try {
    contract = intake({
      declarationFile: options.declarationFile,
      parametersFile: options.parametersFile,
      ...(options.launcherCwd ? { launcherCwd: options.launcherCwd } : {}),
    });
  } catch (error) {
    if (!(error instanceof IntakeRefusal)) {
      throw error;
    }
    writeManifest(outDir, {
      format: "pdpp-run/1",
      status: "refused",
      started,
      finished: new Date().toISOString(),
      reasons: error.reasons,
    });
    process.stderr.write(`${error.message}\n`);
    return EXIT.usage;
  }

  const floor = options.waitFloorSeconds ?? DEFAULT_WAIT_FLOOR_S;
  const kitTimings = contract.parameters.timings ?? {};
  const floored: string[] = [];
  const atLeast = (name: "startSeconds" | "waitSeconds", fallback: number) => {
    const asked = kitTimings[name] ?? fallback;
    if (asked < floor) {
      floored.push(`${name}: the kit asked ${asked} s, the suite used ${floor} s`);
    }
    return Math.max(asked, floor);
  };
  const timings = { ...kitTimings, startSeconds: atLeast("startSeconds", DEFAULT_START_S), waitSeconds: atLeast("waitSeconds", 300) };
  const parameters: Contract["parameters"] = { ...contract.parameters, timings };
  const launcher = parameters.launcher;
  const verbs = launcher?.verbs ?? [];
  const runId = randomBytes(6).toString("hex");
  const token = randomBytes(16).toString("hex");
  const scratchRoot = mkdtempSync(join(tmpdir(), "pdpp-run-"));
  const ledgerPath = join(outDir, ".fence", "ledger.json");
  const ledger: Ledger = {
    format: "pdpp-run-ledger/1",
    runId,
    token,
    suitePid: process.pid,
    outDir,
    scratchRoot,
    prepared: false,
    released: false,
    instances: [],
    ...(launcher ? { launcher: { command: launcher.command, cwd: contract.launcherCwd, verbs } } : {}),
  };
  const manifest: RunManifest = {
    format: "pdpp-run/1",
    status: "running",
    runId,
    started,
    contract: parameters.contract,
    subject: parameters.subject,
    digests: { parameters: contract.parametersDigest, declaration: contract.declarationDigest },
    suite: { revision: revision.revision, dirty: revision.dirty },
    executor: options.executor.name,
    select: options.select,
    skip: options.skip,
    partial: options.select.length > 0 || options.skip.length > 0,
    ...(floored.length > 0 ? { flooredWaits: floored } : {}),
    steps: [] as unknown[],
    instances: [] as unknown[],
    notes: [] as string[],
  };
  const steps = manifest.steps as Record<string, unknown>[];
  const notes = manifest.notes as string[];
  const secrets = new Set<string>();
  writeLedger(ledgerPath, ledger);
  writeManifest(outDir, manifest);

  let watchdog: ChildProcess | undefined;
  let status: RunStatus = "failed";
  let exit: number = EXIT.refused;
  const peerSets = new Map<number, PeerSet>();
  let pendingPeers: PeerSet | undefined;
  let caught: NodeJS.Signals | undefined;
  const abort = new AbortController();
  const onSignal = (name: NodeJS.Signals) => {
    caught ??= name;
    abort.abort();
  };
  const signals = Object.keys(SIGNAL_EXIT) as NodeJS.Signals[];
  for (const name of signals) {
    process.on(name, onSignal);
  }
  const runTimer = options.runTimeoutMs
    ? setTimeout(() => {
        notes.push(`the run did not finish within ${options.runTimeoutMs} ms and was stopped`);
        abort.abort();
      }, options.runTimeoutMs)
    : undefined;

  let sequence = 0;
  const verb = async (name: string, env: NodeJS.ProcessEnv, timeoutMs: number, flags: string[] = [], instance?: number) => {
    if (!(launcher && verbs.includes(name))) {
      return undefined;
    }
    const result: VerbResult = await runVerb({
      command: launcher.command,
      cwd: contract.launcherCwd,
      env: { ...process.env, ...env, PDPP_RUN_ID: runId, [TOKEN_VARIABLE]: token },
      flags,
      signal: abort.signal,
      timeoutMs,
      verb: name,
    });
    sequence += 1;
    steps.push({ n: sequence, verb: name, ...(instance ? { instance } : {}), status: result.status, exit: result.exit, ms: result.ms });
    const stem = `${String(sequence).padStart(2, "0")}-${name}`;
    atomicWrite(join(outDir, "launcher", `${stem}.stderr`), mask(result.stderr, secrets));
    if (name !== "env") {
      atomicWrite(join(outDir, "launcher", `${stem}.stdout`), mask(result.stdout, secrets));
    }
    return result;
  };
  const refuseUnless = (result: VerbResult | undefined, name: string, waited: number) => {
    if (!result || result.status === "done" || result.status === "not-offered") {
      return;
    }
    const detail =
      result.status === "timeout"
        ? `did not finish within ${Math.round(waited / 1000)} s and was stopped`
        : result.status === "spawn-failed"
          ? `could not be started: ${mask(result.stderr.trim(), secrets)}`
          : result.status === "aborted"
            ? "was stopped because the run was told to stop"
            : `exited ${result.exit}: ${mask(result.stderr.trim().split("\n").slice(-6).join(" | "), secrets)}`;
    throw new Refusal(`The launcher's \`${name}\` ${detail}`);
  };

  const fixtures = options.fixtures ? ["--fixtures", resolve(options.fixtures)] : [];
  let counter = 0;
  let current: InstanceView | undefined;
  let currentLedger: LedgerInstance | undefined;
  let peerEnv: Record<string, string> = {};
  const closePeers = async (n: number) => {
    const set = peerSets.get(n);
    peerSets.delete(n);
    await set?.close().catch(() => undefined);
  };

  const ready = async (url: string, until: number): Promise<void> => {
    const interval = parameters.timings?.healthIntervalMs ?? 500;
    let last = "no answer yet";
    while (Date.now() < until) {
      if (abort.signal.aborted) {
        throw new Refusal("The run was told to stop while it waited for the product");
      }
      try {
        const answer = await fetch(url, { signal: AbortSignal.timeout(2000) });
        if (answer.ok) {
          return;
        }
        last = `answered ${answer.status}`;
      } catch (error) {
        last = (error as Error).message;
      }
      await new Promise((done) => setTimeout(done, interval));
    }
    throw new Refusal(`The product did not answer ${url} with a success status in time (last: ${last}). Its logs are under instances/.`);
  };

  const RESERVED = new Set(["as", "rs", "app"]);
  const allowedEnv = new Set(contract.envNames);

  /** Start an instance. With `again`, the same state folder and ports: a restart, not a new instance. */
  const bringUp = async (again?: LedgerInstance): Promise<InstanceView> => {
    let entry: LedgerInstance;
    if (again) {
      entry = again;
      entry.downDone = false;
    } else {
      counter += 1;
      const n = counter;
      const stateDir = join(scratchRoot, `i${n}`);
      mkdirSync(stateDir, { mode: 0o700 });
      const ports: Record<string, number> = {};
      for (const name of parameters.listeners ?? []) {
        ports[name] = await freePort();
      }
      pendingPeers ??= await options.executor.peers?.(parameters);
      if (pendingPeers) {
        peerSets.set(n, pendingPeers);
      }
      peerEnv = pendingPeers?.env ?? {};
      pendingPeers = undefined;
      const env: Record<string, string> = {
        PDPP_RUN_ID: runId,
        // Opaque: the launcher is never told which case runs.
        PDPP_CASE_NONCE: randomBytes(8).toString("hex"),
        PDPP_STATE_DIR: stateDir,
        ...Object.fromEntries(Object.entries(ports).map(([name, port]) => [`PDPP_PORT_${name}`, String(port)])),
        ...peerEnv,
      };
      entry = { n, stateDir, ports, env, downDone: false };
      // Written before `up`, so a kill at any later moment still names this instance.
      ledger.instances.push(entry);
    }
    writeLedger(ledgerPath, ledger);
    currentLedger = entry;
    const { n, stateDir, ports, env } = entry;

    const startMs = timings.startSeconds * 1000;
    const flags = [...fixtures];
    const lifetimes = parameters.timings?.lifetimes;
    if (lifetimes && verbs.includes("up")) {
      const file = join(stateDir, "lifetimes.json");
      writeFileSync(file, JSON.stringify(lifetimes));
      flags.push("--lifetimes", file);
    }
    const began = Date.now();
    const up = await verb("up", env, startMs, flags, n);
    refuseUnless(up, "up", startMs);
    if (up?.status === "not-offered") {
      throw new Refusal("The launcher says `up` is not offered (exit 3). A throwaway product cannot be run without it.");
    }
    // What the launcher prints may fill only the `${NAME}` placeholders the parameters use. Anything else is dropped:
    // it cannot move an address, a peer or a listener after intake.
    const output: Record<string, string> = {};
    const dropped: string[] = [];
    const printed = await verb("env", env, DEFAULT_VERB_MS, [], n);
    refuseUnless(printed, "env", DEFAULT_VERB_MS);
    if (printed?.status === "done") {
      let parsed: Record<string, unknown>;
      try {
        parsed = JSON.parse(printed.stdout) as Record<string, unknown>;
        if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
          throw new Error("not an object");
        }
      } catch (cause) {
        throw new Refusal("The launcher's `env` printed something that is not one JSON object on stdout.", { cause });
      }
      for (const [key, value] of Object.entries(parsed)) {
        secrets.add(String(value));
        if (allowedEnv.has(key) && !RESERVED.has(key)) {
          output[key] = String(value);
        } else {
          dropped.push(key);
        }
      }
    }
    const urls: Record<string, string> = {};
    const suiteValues: Values = {};
    for (const [name, port] of Object.entries(ports)) {
      suiteValues[`PDPP_PORT_${name}`] = port;
      urls[name.toLowerCase()] = `http://127.0.0.1:${port}`;
    }
    const sole = Object.values(urls).length === 1 ? Object.values(urls)[0] : undefined;
    for (const alias of RESERVED) {
      const url = urls[alias] ?? sole;
      if (url) {
        suiteValues[alias] = url;
      }
    }
    for (const [name, url] of Object.entries(urls)) {
      suiteValues[name] ??= url;
    }
    if (parameters.addresses.app) {
      suiteValues.app = fill(parameters.addresses.app, suiteValues);
    }
    // Health is read from the addresses the suite checked at intake, filled from the suite's own values only.
    const health = String(fill(parameters.addresses.health, suiteValues));
    const missing = unresolved(health);
    if (missing.length > 0) {
      throw new Refusal(`The health address ${parameters.addresses.health} still has ${missing.join(", ")}. Name those listeners in \`listeners\`.`);
    }
    const values: Values = { ...output, ...suiteValues };
    await ready(health, began + startMs);
    const contextFile = join(stateDir, "run-context.json");
    writeFileSync(contextFile, JSON.stringify({ runId, values, urls, env: output, peers: peerEnv }), { mode: 0o600 });
    (manifest.instances as unknown[]).push({
      n,
      ports,
      readyMs: Date.now() - began,
      envNames: Object.keys(output).sort(),
      ...(dropped.length > 0 ? { envNamesIgnored: dropped.sort() } : {}),
      ...(again ? { restart: true } : {}),
    });
    const view: InstanceView = { n, stateDir, values, env: output, contextFile, health };
    current = view;
    return view;
  };

  const takeDown = async (entry: LedgerInstance) => {
    const result = await verb("down", entry.env, DEFAULT_VERB_MS, [], entry.n);
    entry.downDone = true;
    writeLedger(ledgerPath, ledger);
    await closePeers(entry.n);
    if (result && result.status !== "done") {
      notes.push(`down of instance ${entry.n} was ${result.status}; the fence sweeps what is left`);
    }
  };

  const reset = async (): Promise<InstanceView> => {
    const entry = currentLedger;
    if (!(entry && current)) {
      throw new Error("no instance to reset");
    }
    // Peers keep state a reset verb cannot clear, so without a way to clear them the instance goes down and up.
    const peers = peerSets.get(entry.n);
    const keepsPeers = !peers || peers.reset !== undefined;
    const did = keepsPeers ? await verb("reset", entry.env, DEFAULT_VERB_MS, [], entry.n) : undefined;
    if (did?.status === "done") {
      await peers?.reset?.();
      await ready(current.health, Date.now() + timings.startSeconds * 1000);
      return current;
    }
    // Not offered: down then up, as the contract says.
    await takeDown(entry);
    return await bringUp();
  };

  let result: ExecResult | undefined;
  try {
    watchdog = await startWatchdog(ledgerPath, outDir);
    ledger.reaperPid = watchdog.pid;
    writeLedger(ledgerPath, ledger);
    manifest.watchdogPid = watchdog.pid;
    writeManifest(outDir, manifest);

    pendingPeers = await options.executor.peers?.(parameters);
    peerEnv = pendingPeers?.env ?? {};
    if (verbs.includes("prepare")) {
      ledger.prepared = true;
      writeLedger(ledgerPath, ledger);
      const wait = options.prepareTimeoutMs ?? DEFAULT_PREPARE_MS;
      refuseUnless(await verb("prepare", { PDPP_STATE_DIR: scratchRoot, ...peerEnv }, wait), "prepare", wait);
    }
    const first = await bringUp();
    const execDir = join(outDir, "executor");
    mkdirSync(execDir, { recursive: true });
    const live = () => {
      if (!(current && currentLedger)) {
        throw new Error("no instance is running");
      }
      return { view: current, entry: currentLedger };
    };
    result = await options.executor.run({
      caseTimeoutMs: options.caseTimeoutMs,
      crash: async () => {
        const killed = await crashProduct(ledgerPath);
        notes.push(`crash: the suite killed ${killed.length} process(es) of instance ${live().entry.n} by process id`);
        return killed.length;
      },
      execDir,
      restoreState: (from) => {
        const { entry } = live();
        rmSync(entry.stateDir, { recursive: true, force: true });
        cpSync(from, entry.stateDir, { recursive: true });
      },
      saveState: () => {
        const { entry } = live();
        const copy = join(scratchRoot, `backup-${entry.n}-${Date.now()}`);
        cpSync(entry.stateDir, copy, { recursive: true });
        return copy;
      },
      startAgain: async () => await bringUp(live().entry),
      instance: () => current ?? first,
      parameters,
      peerEnv,
      reset,
      runId,
      select: options.select,
      signal: abort.signal,
      skip: options.skip,
      token,
    });
    writeRecords(outDir, result.rows);
    notes.push(...result.notes);
    status = abort.signal.aborted ? "interrupted" : result.failed ? "failed" : "complete";
    exit = result.exit;
  } catch (error) {
    status = abort.signal.aborted ? "interrupted" : "failed";
    exit = EXIT.refused;
    const message = error instanceof Refusal || error instanceof Error ? error.message : String(error);
    notes.push(message);
    process.stderr.write(`${mask(message, secrets)}\n`);
  } finally {
    clearTimeout(runTimer);
    // Nothing the run started may outlive it. This runs on a result, a refusal, a signal and an unexpected error.
    await pendingPeers?.close().catch(() => undefined);
    for (const n of [...peerSets.keys()]) {
      await closePeers(n);
    }
  }

  const report = await cleanup(ledgerPath, { keepState: options.keepState ?? false, secrets: [...secrets] });
  for (const name of signals) {
    process.off(name, onSignal);
  }
  if (caught) {
    exit = SIGNAL_EXIT[caught] ?? 130;
    status = "interrupted";
  }
  if (!report.ok) {
    exit = EXIT.cleanupUnconfirmed;
    process.stderr.write(
      `Cleanup could not be confirmed: processes ${JSON.stringify(report.survivors.map((s) => s.pid))}, ports ${JSON.stringify(report.portsBound)}, folders ${JSON.stringify(report.foldersLeft)}.\n`
    );
  }
  manifest.status = status;
  manifest.finished = new Date().toISOString();
  manifest.exit = exit;
  manifest.counts = result ? countVerdicts(result.rows) : {};
  if (result && !result.failed) {
    const seen = coverage(result.rows);
    const offered = new Set(verbs);
    manifest.coverage = {
      ...seen,
      // An action is unoffered when the launcher does not list it, or ran it and exited 3.
      unofferedActions: {
        absent: ALL_VERBS.filter((name) => !offered.has(name)),
        exit3: [...new Set(steps.filter((step) => step.status === "not-offered").map((step) => step.verb))],
      },
    };
    if (options.acceptUnoffered && exit === 2 && seen.everyOfferedRecordRan) {
      exit = 0;
      notes.push("exit 0 because --accept-unoffered: every record that was not run needs an action the kit does not offer");
    }
  }
  manifest.cleanup = { by: "suite", ok: report.ok, killed: report.killed.length, survivors: report.survivors, portsBound: report.portsBound, foldersLeft: report.foldersLeft, sweep: report.sweep };
  writeManifest(outDir, manifest);
  if (report.ok && watchdog) {
    watchdog.stdin?.end("done\n");
  }
  return exit;
}

