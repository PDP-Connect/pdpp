// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// One run, in the order of contract section 5: intake, prepare, up, env, ready, cases, down, release, one result folder.
// The cleanup fence (fence.ts) wraps all of it. A refusal (a launcher that fails, a product that never answers) is a clear
// message and exit 70, never a hang.

import { runSubjectPins } from "./subject-pins.ts";
import { type ChildProcess, spawn } from "node:child_process";
import { randomBytes, randomInt } from "node:crypto";
import { cpSync, existsSync, lstatSync, mkdirSync, openSync, readFileSync } from "node:fs";
import { createServer } from "node:net";
import { join, resolve, sep } from "node:path";
import { readSuiteRevision } from "../suite-revision.ts";
import { CATALOGUE_SIZE, catalogueProblem } from "./catalog-view.ts";
import type { Executor, ExecResult, InstanceView, PeerSet } from "./executor.ts";
import {
  cleanup,
  crashProduct,
  finishServingKill,
  killServing,
  foregroundLauncherStart,
  localLauncherListener,
  FENCE_PREFIX,
  HAS_PROC,
  keyFileOf,
  type Ledger,
  type LedgerInstance,
  newKey,
  publishLauncherLogs,
  rawLogDirOf,
  SCRATCH_PREFIX,
  secretsFileOf,
  servingProcesses,
  TOKEN_VARIABLE,
  uptimeMs,
  writeLedger,
} from "./fence.ts";
import { fill, unresolved, type Values } from "./fill.ts";
import { resolveAnchors } from "./flip-decl-anchors.ts";
import { type Contract, IntakeRefusal, intake } from "./intake.ts";
import { fetchSubjects } from "./subject-fetch.ts";
import { builtFromPrepare, builtProblem, pinsOf } from "./built-pins.ts";
import { type ForegroundVerb, launcherEnv, runVerb, startForeground, type VerbResult } from "./launcher.ts";
import { guardedFetch } from "./origin.ts";
import { inRequirementText, MIN_SECRET, Redactor, ResultFolder, writePrivate } from "./output.ts";
import {
  countVerdicts,
  coverage,
  failureSummary,
  isEmptyDirectory,
  type FailurePhase,
  type RecordRow,
  type RunManifest,
  type RunStatus,
  recordsDocument,
  rowsProblem,
} from "./result-folder.ts";
import { Root } from "./safe-remove.ts";
import { RunStartupError, type StartupFailureCode } from "../harness/startup-failure.ts";

export const EXIT = { usage: 64, refused: 70, cleanupUnconfirmed: 75 } as const;

/** Exit for a decided run: at least the rows' verdict, 1 for a failed control, 2 when incomplete. */
export function decidedExit(executorExit: number, derived: number, failedControl: boolean, incomplete: boolean): number {
  const base = failedControl && executorExit <= 2 ? 1 : executorExit;
  return Math.max(base, derived, incomplete ? 2 : 0);
}
const REAPER = new URL("./reaper.ts", import.meta.url).pathname;
const DEFAULT_START_S = 120;
const DEFAULT_VERB_MS = 120_000;
/** A stored-state fault stops the product, edits its files and starts it again, so it may take as long as a start. */
const FAULT_VERB_MS = 600_000;
/** Section 4.8: how far the product's Date header may be from the move the suite asked for. */
const CLOCK_TOLERANCE_MS = 2000;
const DEFAULT_PREPARE_MS = 30 * 60_000;
const ALL_VERBS = ["prepare", "up", "env", "reset", "down", "release", "restart", "crash", "backup", "restore", "clock", "fault"];
const DEFAULT_WAIT_FLOOR_S = 30;
const HEALTH_INTERVAL_MIN_MS = 100;
const HEALTH_INTERVAL_MAX_MS = 5000;
const NAME = /^[A-Za-z_][A-Za-z0-9_]*$/u;
const SIGNAL_EXIT: Record<string, number> = { SIGHUP: 129, SIGINT: 130, SIGTERM: 143 };
/** The verbs that bring a product up and down (section 4.1); one that fails makes the run `failed`. */
const LIFECYCLE_VERBS = new Set(["prepare", "up", "down", "release"]);
const FAILED_STEP = new Set(["error", "timeout", "spawn-failed"]);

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
  /** Called with each loopback port the run picks for a product listener, before the product starts. Lets a host that restricts outbound requests allow that one address. */
  readonly portChosen?: (port: number) => void;
  readonly parametersFile: string;
  /** Names of the runner's environment to pass on to the launcher and the executor's child (`--pass-env`). Default: none. */
  readonly passEnv?: readonly string[];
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

/** The launcher's `up` ended before it wrote the env file: the product did not come up. `said` is the tail of its stderr. */
class UpEnded extends RunStartupError {
  readonly said: string;
  constructor(code: StartupFailureCode, message: string, said: string) {
    super(code, message);
    this.said = said;
  }
}

/** The port, when nothing listens on it now; undefined when it is taken. */
const portIfFree = (port: number) =>
  new Promise<number | undefined>((done) => {
    const server = createServer();
    server.once("error", () => done(undefined));
    server.listen(port, "127.0.0.1", () => server.close(() => done(port)));
  });

/**
 * A free port below the range a system gives out by itself (from 32768 on Linux, 49152 elsewhere). The product binds it a
 * moment after it is chosen; a port from that range could go to any other connection in between.
 */
const freePort = async (): Promise<number> => {
  for (let tries = 0; tries < 100; tries += 1) {
    const port = await portIfFree(randomInt(20_000, 32_768));
    if (port !== undefined) return port;
  }
  throw new Error("No free port was found between 20000 and 32767");
};

/** A real folder, not a link to one, made by this user. */
function isPlainFolder(path: string): boolean {
  try {
    const info = lstatSync(path);
    return info.isDirectory() && !info.isSymbolicLink() && info.uid === process.getuid?.();
  } catch {
    return false;
  }
}

async function startWatchdog(ledgerPath: string, fenceDir: string, passEnv: readonly string[]): Promise<ChildProcess> {
  const log = openSync(join(fenceDir, "watchdog.log"), "a", 0o600);
  const child = spawn(process.execPath, [...(process.execArgv.length > 0 ? process.execArgv : ["--import", "tsx"]), REAPER, ledgerPath], {
    detached: true,
    env: launcherEnv(process.env, passEnv),
    stdio: ["pipe", "pipe", log],
  });
  child.unref();
  child.stdin?.on("error", () => undefined);
  await new Promise<void>((done, fail) => {
    const timer = setTimeout(() => fail(new Refusal("the cleanup watchdog did not start within 20 s")), 20_000);
    child.stdout?.once("data", () => {
      clearTimeout(timer);
      done();
    });
    child.once("exit", (code) => {
      clearTimeout(timer);
      fail(new Refusal(`the cleanup watchdog exited ${code} before it was ready (see watchdog.log in the fence folder)`));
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

/**
 * Run the contract against a product and write the result folder. An error that leaves this function reaches the command
 * line, so its text passes through the run's redactor first: no secret the run knew leaves in an error message.
 */
/** The parameters file as JSON, or undefined when it cannot be read (intake then refuses it with its own reason). */
function parametersJson(file: string | undefined): unknown {
  if (file === undefined) return undefined;
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return undefined;
  }
}

export async function run(options: RunOptions, platform = { hasProc: HAS_PROC }): Promise<number> {
  const redact = new Redactor();
  try {
    return await runWith(options, redact, HAS_PROC && platform.hasProc);
  } catch (error) {
    const cause = error instanceof Error ? error : new Error(String(error));
    const masked = new Error(redact.text(cause.message));
    masked.name = cause.name;
    throw masked;
  }
}

async function runWith(options: RunOptions, redact: Redactor, hasProc: boolean): Promise<number> {
  const outDir = resolve(options.outDir);
  const passEnv = [...new Set(options.passEnv ?? [])];
  // Everything this command writes into the result folder, and everything it prints, goes through these.
  // The values the operator passes on are secrets from the first line on: an error before intake must not print them.
  for (const name of passEnv) {
    redact.learn(process.env[name] ?? "");
  }
  const say = (text: string) => redact.say(process.stderr, text);
  const badName = passEnv.find((name) => !NAME.test(name) || name.startsWith("PDPP_"));
  if (badName) {
    // Only what comes before an "=" is shown: a value typed after the name must not be echoed.
    say(`--pass-env ${JSON.stringify(badName.split("=")[0])} is refused: give an environment variable name that does not start with PDPP_.\n`);
    return EXIT.usage;
  }
  // A value too short to hide in a log is refused where a credential is expected.
  const tooShort = passEnv.find((name) => (process.env[name] ?? "").length > 0 && (process.env[name] ?? "").length < MIN_SECRET);
  if (tooShort) {
    say(`--pass-env ${tooShort} is refused: its value is shorter than ${MIN_SECRET} characters, which cannot be hidden in a log. Pass a longer value.\n`);
    return EXIT.usage;
  }
  const ownWord = passEnv.find((name) => (process.env[name] ?? "") !== "" && inRequirementText(process.env[name] ?? ""));
  if (ownWord) {
    say(`--pass-env ${ownWord} is refused: its value is also part of the suite's own requirement text, so hiding it would change that text. Pass a value that is not an ordinary word.\n`);
    return EXIT.usage;
  }
  if (!isEmptyDirectory(outDir)) {
    say(`The result folder ${outDir} is not empty. Give a new or empty folder.\n`);
    return EXIT.usage;
  }
  mkdirSync(outDir, { recursive: true });
  const folder = new ResultFolder(outDir, redact);
  const started = new Date().toISOString();
  if (!hasProc) {
    const reason = "This platform has no /proc, so the suite could not find and stop what a product leaves behind, and could not prove cleanup. The run command runs on Linux only.";
    const failure = { phase: "platform", kind: "unsupported-platform" } as const;
    folder.putJson("run.json", { format: "pdpp-run/1", status: "refused", started, finished: new Date().toISOString(),
      failure, reasons: [reason] });
    say(`${reason} (exit ${EXIT.refused}${failureSummary(failure)}).\n`);
    return EXIT.refused;
  }
  const revision = readSuiteRevision();
  // flip:decl — the kit's release anchors, read before intake; a kit with no anchor leaves intake's C2 condition.
  const resolveAnchor = await resolveAnchors(parametersJson(options.parametersFile));
  // The published documents the suite reads, fetched once here; intake and the executor read these bytes, never their own.
  const subjects = await fetchSubjects(parametersJson(options.parametersFile));
  let contract: Contract;
  try {
    contract = intake({
      ...(resolveAnchor && { resolveAnchor }),
      subjects,
      declarationFile: options.declarationFile,
      parametersFile: options.parametersFile,
      ...(options.launcherCwd ? { launcherCwd: options.launcherCwd } : {}),
      ...(revision.revision ? { suitePin: revision.revision } : {}),
    });
  } catch (error) {
    if (!(error instanceof IntakeRefusal)) {
      throw error;
    }
    folder.putJson("run.json", {
      format: "pdpp-run/1",
      status: "refused",
      started,
      finished: new Date().toISOString(),
      reasons: error.reasons,
    });
    say(`${error.message}\n`);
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
  const launcherCommand = contract.launcherCommand;
  const verbs = launcher?.verbs ?? [];
  const runId = randomBytes(6).toString("hex");
  const token = randomBytes(16).toString("hex");
  // Everything private to the run (the ledger and its key, the context files the executor reads, the watchdog's log) lives
  // in a folder only this user can open, outside the result folder and outside the product's state folders.
  // Both folders carry a marker only this run knows; a delete is refused unless the folder shows it (safe-remove.ts).
  const fence = Root.make(FENCE_PREFIX, runId);
  const scratch = Root.make(SCRATCH_PREFIX, runId);
  const fenceDir = fence.path;
  const scratchRoot = scratch.path;
  const ledgerPath = join(fenceDir, "ledger.json");
  const privateDir = join(fenceDir, "exec");
  mkdirSync(privateDir, { mode: 0o700 });
  const key = newKey();
  writePrivate(keyFileOf(ledgerPath), `${key}\n`);
  redact.bind((all) => writePrivate(secretsFileOf(ledgerPath), JSON.stringify(all)));
  redact.learn(token);
  const ledger: Ledger = {
    format: "pdpp-run-ledger/2",
    runId,
    token,
    suitePid: process.pid,
    outDir,
    scratchRoot,
    passEnv,
    prepared: false,
    released: false,
    instances: [],
    windows: [],
    protectedPids: [],
    ...(launcher ? { launcher: { command: launcherCommand, cwd: contract.launcherCwd, verbs } } : {}),
  };
  const persist = () => writeLedger(ledgerPath, ledger, key);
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
    passEnv,
    // The path of the private folder is not published while the run lives: it holds the key beside the ledger.
    fence: { state: "private folder, removed after a confirmed cleanup" },
    ...(floored.length > 0 ? { flooredWaits: floored } : {}),
    steps: [] as unknown[],
    instances: [] as unknown[],
    notes: [] as string[],
  };
  const steps = manifest.steps as Record<string, unknown>[];
  const notes = manifest.notes as string[];
  // What the run must never write down is `redact`'s business (output.ts): the run token, the values passed with
  // --pass-env, and every string the launcher's `env` prints. It writes them to the private folder for the watchdog.
  persist();
  folder.putJson("run.json", manifest);
  // What the run measured, for signing statements: written before anything starts, so a run that fails still names its build.
  const subjectPins = runSubjectPins(parameters as unknown as Record<string, unknown>, contract.declarationDigest);
  if (subjectPins) folder.putJson("subject-pins.json", subjectPins);

  let watchdog: ChildProcess | undefined;
  const learn = (value: string) => redact.learn(value);
  for (const name of passEnv) {
    learn(process.env[name] ?? "");
  }
  let status: RunStatus = "failed";
  let exit: number = EXIT.refused;
  let phase: FailurePhase = "watchdog";
  let deadlineExpired = false;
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
        deadlineExpired = true;
        notes.push(`the run did not finish within ${options.runTimeoutMs} ms and was stopped`);
        abort.abort();
      }, options.runTimeoutMs)
    : undefined;

  let sequence = 0;
  // Launcher output waits in the private folder, raw, until the run ends and every secret is known; it is copied to the
  // result folder then, hidden (publishLauncherLogs). What `env` prints is the credentials themselves: it is kept nowhere.
  const rawLogs = rawLogDirOf(ledgerPath);
  const keepRaw = (stem: string, name: string, result: VerbResult) => {
    if (name === "env") {
      return;
    }
    writePrivate(join(rawLogs, `${stem}.stderr`), result.stderr);
    writePrivate(join(rawLogs, `${stem}.stdout`), result.stdout);
  };
  const verb = async (name: string, env: NodeJS.ProcessEnv, timeoutMs: number, flags: readonly string[] = [], instance?: number, stdoutFile?: string) => {
    if (!(launcher && verbs.includes(name))) {
      return undefined;
    }
    // The span in which this verb may start processes. The sweep ties a process to the run by the time it started in.
    const window: { from: number; to?: number } = { from: uptimeMs() };
    ledger.windows.push(window);
    persist();
    const result: VerbResult = await runVerb({
      command: launcherCommand,
      cwd: contract.launcherCwd,
      env: { ...launcherEnv(process.env, passEnv), ...env, PDPP_RUN_ID: runId, [TOKEN_VARIABLE]: token },
      flags,
      signal: abort.signal,
      ...(stdoutFile !== undefined && { stdoutFile }),
      timeoutMs,
      verb: name,
    });
    window.to = uptimeMs();
    persist();
    sequence += 1;
    steps.push({ n: sequence, verb: name, ...(instance ? { instance } : {}), status: result.status, exit: result.exit, ms: result.ms });
    keepRaw(`${String(sequence).padStart(2, "0")}-${name}`, name, result);
    return result;
  };
  const refuseUnless = (result: VerbResult | undefined, name: string, waited: number) => {
    if (!result || result.status === "done" || result.status === "not-offered") {
      return;
    }
    // `env` prints credentials; even its failure text could hold one.
    const said = name === "env" ? "(output withheld: it may hold credentials)" : result.stderr.trim().split("\n").slice(-6).join(" | ");
    const detail =
      result.status === "timeout"
        ? `did not finish within ${Math.round(waited / 1000)} s and was stopped`
        : result.status === "spawn-failed"
          ? `could not be started: ${said}`
          : result.status === "aborted"
            ? "was stopped because the run was told to stop"
            : `exited ${result.exit}: ${said}`;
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

  const views = new Map<number, InstanceView>();
  /** A copy this run made with saveState, put in place of a state folder. Links the product planted are copied as links. */
  const restoreInto = (from: string, stateDir: string) => {
    const source = resolve(from);
    if (!(source.startsWith(`${scratchRoot}${sep}`) && isPlainFolder(source) && isPlainFolder(stateDir))) {
      throw new Error("a restore takes a copy this run made with saveState, and a state folder that is a real folder");
    }
    scratch.remove(stateDir);
    cpSync(source, stateDir, { recursive: true, verbatimSymlinks: true });
  };

  /** The product's clock as its `Date` header says, with the local time the answer came back. */
  // The product's clock less the host's at its last answer: the baseline of a move made while the product is down.
  let lastClockOffset = 0;
  const productClock = async (view: InstanceView): Promise<{ readonly product: number; readonly local: number }> => {
    const allowed = Object.values(ledger.instances.find((entry) => entry.n === view.n)?.ports ?? {}).map((port) => `http://127.0.0.1:${port}`);
    const answer = await guardedFetch(view.health, {}, allowed, 5000).catch((error: unknown) => {
      const cause = error instanceof Error && error.cause instanceof Error ? `: ${error.cause.message}` : "";
      throw new Refusal(`The product's health address ${view.health} (allowed ${allowed.join(", ") || "none"}) gave no answer to the clock read: ${error instanceof Error ? error.message : String(error)}${cause}`);
    });
    await answer.body?.cancel().catch(() => undefined);
    const product = Date.parse(answer.headers.get("date") ?? "");
    if (!Number.isFinite(product)) {
      throw new Refusal("The product's answer carries no HTTP Date header, so a clock move cannot be checked (section 4.8)");
    }
    const local = Date.now();
    lastClockOffset = product - local;
    return { product, local };
  };

  const ready = async (url: string, allowed: readonly string[], until: number): Promise<void> => {
    const asked = Number(parameters.timings?.healthIntervalMs);
    // A wait the kit can set to zero is a busy loop against the product; one it can set huge is a way to miss readiness.
    const interval = Number.isFinite(asked) ? Math.min(Math.max(asked, HEALTH_INTERVAL_MIN_MS), HEALTH_INTERVAL_MAX_MS) : 500;
    let last = "no answer yet";
    while (Date.now() < until) {
      if (abort.signal.aborted) {
        throw new Refusal("The run was told to stop while it waited for the product");
      }
      try {
        // A redirect is an answer, not a success: it is read, never followed.
        const answer = await guardedFetch(url, {}, allowed, 2000);
        // The body is never read: the answer is its status.
        await answer.body?.cancel().catch(() => undefined);
        if (answer.ok) {
          return;
        }
        last = `answered ${answer.status}`;
      } catch (error) {
        last = (error as Error).message;
      }
      await new Promise((done) => setTimeout(done, interval));
    }
    throw new RunStartupError("restart-not-ready", `The product did not answer ${url} with a success status in time (last: ${last}). Its logs are under instances/.`);
  };

  const RESERVED = new Set(["as", "rs", "app"]);
  const allowedEnv = new Set(contract.envNames);
  // Version 3 (contract section 4.1): `up` stays in the foreground in its own group and writes $PDPP_ENV_FILE once when
  // ready. The suite stops, crashes, backs up and restores the instance itself; there is no env, reset or restart verb.
  const foreground = contract.contractVersion === 3;
  const running = new Map<number, { readonly up: ForegroundVerb; readonly launcherStart: number | undefined; readonly window: { from: number; to?: number } }>();
  /** Version 3: the instances started as the disposable second instance (PDPP_INSTANCE=2, section 4.1); every other is 1. */
  const seconds = new Set<number>();
  const stopClean = new Map<number, boolean>();
  /** The env file `up` writes: read only once it is a whole JSON object, or refused when `up` ends or the deadline passes. */
  const awaitEnvFile = async (file: string, up: ForegroundVerb, until: number): Promise<Record<string, unknown>> => {
    let ended: VerbResult | undefined;
    void up.exited.then((result) => {
      ended = result;
    });
    while (Date.now() < until) {
      if (abort.signal.aborted) {
        throw new Refusal("The run was told to stop while it waited for the product");
      }
      const text = existsSync(file) ? readFileSync(file, "utf8") : "";
      if (text.trim() !== "") {
        try {
          const parsed = JSON.parse(text) as unknown;
          if (parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)) {
            return parsed as Record<string, unknown>;
          }
        } catch {
          // Still being written; read again.
        }
      }
      if (ended) {
        const said = ended.stderr.trim().split("\n").slice(-6).join(" | ");
        const code = ended.status === "not-offered" ? "restart-configuration-refused"
          : ended.status === "spawn-failed" ? "restart-launcher-unavailable" : "restart-exited-before-ready";
        throw new UpEnded(code, `The launcher's \`up\` ended (${ended.status}, exit ${ended.exit}) before it wrote $PDPP_ENV_FILE: ${said}`, ended.stderr);
      }
      await new Promise((done) => setTimeout(done, 100));
    }
    throw new RunStartupError("restart-env-not-ready", `The launcher's \`up\` did not write $PDPP_ENV_FILE within ${timings.startSeconds} s`);
  };

  // Executors and the case channel can hold references to a view across restarts.
  // Publish the authoritative child snapshot before advancing those existing maps.
  const bootRevisions = new Map<number, number>();
  const publishInstanceCredentials = (
    view: InstanceView, env: Record<string, string>, values: Values, context: Record<string, unknown>,
  ): void => {
    const revision = (bootRevisions.get(view.n) ?? 0) + 1;
    writePrivate(view.contextFile, JSON.stringify({ ...context, values, env, bootRevision: revision }));
    const heldEnv = view.env as Record<string, string>;
    const heldValues = view.values as Record<string, Values[string]>;
    for (const name of Object.keys(heldEnv)) if (!Object.hasOwn(env, name)) delete heldEnv[name];
    for (const name of Object.keys(heldValues)) if (!Object.hasOwn(values, name)) delete heldValues[name];
    Object.assign(heldEnv, env);
    Object.assign(heldValues, values);
    bootRevisions.set(view.n, revision);
  };

  /** Start an instance. With `again`, the same state folder and ports: a restart, not a new instance. */
  const bringUp = async (
    again?: LedgerInstance,
    configuration: Readonly<Record<string, unknown>> = {},
    second?: { readonly restoreFrom?: string }
  ): Promise<InstanceView> => {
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
        options.portChosen?.(ports[name]);
      }
      pendingPeers ??= await options.executor.peers?.(parameters);
      if (pendingPeers) {
        peerSets.set(n, pendingPeers);
      }
      peerEnv = pendingPeers?.env ?? {};
      pendingPeers = undefined;
      const env: Record<string, string> = {
        PDPP_RUN_ID: runId,
        // Opaque: the launcher is never told which case runs. One value per instance (a limit stated in docs/run-command.md).
        PDPP_CASE_NONCE: randomBytes(8).toString("hex"),
        PDPP_STATE_DIR: stateDir,
        // Each allocated port: PDPP_LISTEN_<NAME> for a version 3 kit (section 6.4), PDPP_PORT_<NAME> for a version 2 one.
        ...Object.fromEntries(Object.entries(ports).map(([name, port]) => [`${foreground ? "PDPP_LISTEN_" : "PDPP_PORT_"}${name}`, String(port)])),
        ...peerEnv,
      };
      entry = { n, stateDir, ports, env, downDone: false };
      // Written before `up`, so a kill at any later moment still names this instance.
      ledger.instances.push(entry);
      if (second) {
        seconds.add(n);
        if (second.restoreFrom) {
          restoreInto(second.restoreFrom, stateDir);
        }
      }
    }
    persist();
    if (!seconds.has(entry.n)) {
      currentLedger = entry;
    }
    const { n, stateDir, ports, env } = entry;

    const startMs = timings.startSeconds * 1000;
    const flags = [...fixtures];
    const lifetimes = parameters.timings?.lifetimes;
    if (lifetimes && verbs.includes("up") && !foreground) {
      const file = join(fenceDir, `lifetimes-${n}.json`);
      writePrivate(file, JSON.stringify(lifetimes));
      flags.push("--lifetimes", file);
    }
    const began = Date.now();
    // What the launcher gives may fill only the `${NAME}` placeholders the parameters use. Anything else is dropped:
    // it cannot move an address, a peer or a listener after intake.
    const output: Record<string, string> = {};
    const dropped: string[] = [];
    let given: Record<string, unknown> | undefined;
    let given3 = false;
    if (foreground) {
      if (!(launcher && verbs.includes("up"))) {
        throw new Refusal("A version 3 kit runs a throwaway product only through its launcher's `up` (contract section 4.1).");
      }
      const envFile = join(fenceDir, `env-${n}.json`);
      const eventsFile = join(fenceDir, `operator-events-${n}.jsonl`);
      // The suite creates both files; the product writes into them. A restart starts from an empty env file.
      writePrivate(envFile, "");
      if (!existsSync(eventsFile)) {
        writePrivate(eventsFile, "");
      }
      entry.envFile = envFile;
      entry.operatorEvents = eventsFile;
      const window: { from: number; to?: number } = { from: uptimeMs() };
      ledger.windows.push(window);
      persist();
      const up = startForeground({
        command: launcherCommand,
        cwd: contract.launcherCwd,
        env: { ...launcherEnv(process.env, passEnv), ...env, PDPP_ENV_FILE: envFile, PDPP_OPERATOR_EVENTS: eventsFile, PDPP_INSTANCE: seconds.has(n) ? "2" : "1", PDPP_RUN_ID: runId, [TOKEN_VARIABLE]: token },
        // Section 4.1: the cases sharing this instance say what it needs (lifetimes among them); the parameters carry none.
        flags: ["--config", JSON.stringify(configuration)],
        signal: abort.signal,
        verb: "up",
      });
      running.set(n, { up, window, launcherStart: foregroundLauncherStart(up.pid) });
      sequence += 1;
      const step = sequence;
      void up.exited.then((ended) => {
        window.to = uptimeMs();
        persist();
        steps.push({ n: step, verb: "up", instance: n, status: ended.status, exit: ended.exit, ms: ended.ms, ...(ended.endedBy && { endedBy: ended.endedBy }) });
        keepRaw(`${String(step).padStart(2, "0")}-up`, "up", ended);
      });
      given = await awaitEnvFile(envFile, up, began + startMs);
      given3 = true;
    } else {
      const up = await verb("up", env, startMs, flags, n);
      refuseUnless(up, "up", startMs);
      if (up?.status === "not-offered") {
        throw new Refusal("The launcher says `up` is not offered (exit 3). A throwaway product cannot be run without it.");
      }
      const printed = await verb("env", env, DEFAULT_VERB_MS, [], n);
      refuseUnless(printed, "env", DEFAULT_VERB_MS);
      if (printed?.status === "done") {
        try {
          given = JSON.parse(printed.stdout) as Record<string, unknown>;
          if (given === null || typeof given !== "object" || Array.isArray(given)) {
            throw new Error("not an object");
          }
        } catch (cause) {
          throw new Refusal("The launcher's `env` printed something that is not one JSON object on stdout.", { cause });
        }
      }
    }
    const source = given3 ? "$PDPP_ENV_FILE" : "`env`";
    for (const [name, value] of Object.entries(given ?? {})) {
      if (typeof value === "string") {
        learn(value);
      }
      if (allowedEnv.has(name) && !RESERVED.has(name)) {
        if (typeof value !== "string" || value.length < MIN_SECRET) {
          throw new Refusal(`The launcher's ${source} gave ${name} as ${typeof value === "string" ? `a string of ${value.length} characters` : "something that is not a string"}. Each value is a string of at least ${MIN_SECRET} characters, because a shorter one cannot be hidden in logs.`);
        }
        if (inRequirementText(value)) {
          throw new Refusal(`The launcher's ${source} gave ${name} a value that is also part of the suite's own requirement text, so hiding it would change that text. Give a value that is not an ordinary word.`);
        }
        output[name] = value;
      } else {
        dropped.push(name);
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
    for (const [name, port] of Object.entries(ports)) {
      suiteValues[`listener.${name}`] = `http://127.0.0.1:${port}`;
    }
    if (foreground) {
      // Version 3 bases are `{listener.NAME}` (section 1.6): {as}, {rs} and {app} are the listeners the kit named.
      for (const [alias, address] of [["as", parameters.addresses.authorizationServer], ["rs", parameters.addresses.resourceServer], ["app", parameters.addresses.app]] as const) {
        if (address) {
          suiteValues[alias] = fill(address, suiteValues);
        }
      }
    } else if (parameters.addresses.app) {
      suiteValues.app = fill(parameters.addresses.app, suiteValues);
    }
    // Health is read from the addresses the suite checked at intake, filled from the suite's own values only.
    const health = String(fill(parameters.addresses.health, suiteValues));
    const missing = unresolved(health);
    if (missing.length > 0) {
      throw new Refusal(`The health address ${parameters.addresses.health} still has ${missing.join(", ")}. Name those listeners in \`listeners\`.`);
    }
    const values: Values = { ...output, ...suiteValues };
    await ready(health, Object.values(urls), began + startMs);
    // Read by the executor's child only. It is in the private folder, not in the state folder the product can write.
    const view: InstanceView = views.get(n) ?? {
      n, stateDir, values: {}, env: {}, contextFile: join(fenceDir, `context-${n}.json`), health,
      get bootRevision() { return bootRevisions.get(n) ?? 0; },
      ...(entry.operatorEvents && { operatorEvents: entry.operatorEvents }),
    };
    publishInstanceCredentials(view, output, values, { runId, urls, peers: peerEnv });
    (manifest.instances as unknown[]).push({
      n,
      ports,
      readyMs: Date.now() - began,
      envNames: Object.keys(output).sort(),
      ...(dropped.length > 0 ? { envNamesIgnored: dropped.sort() } : {}),
      ...(again ? { restart: true } : {}),
    });
    if (!seconds.has(n)) {
      current = view;
    }
    views.set(n, view);
    return view;
  };

  /**
   * A product that comes back from a `fault` with new credentials (a boot credential is made again at each boot) says so by
   * writing $PDPP_ENV_FILE again before the verb exits. The names the kit declared are read again into the instance's `env`
   * and its context file, so the credentials the cases use are the ones the product now holds (contract section 4.1).
   */
  const takeCredentialsGivenAgain = (view: InstanceView, envFile: string | undefined): void => {
    if (envFile === undefined) return;
    let again: unknown;
    try {
      again = JSON.parse(readFileSync(envFile, "utf8"));
    } catch {
      return;
    }
    if (again === null || typeof again !== "object" || Array.isArray(again)) return;
    const env = { ...view.env };
    const values = { ...view.values };
    let changed = false;
    // The rewritten env file is the new boot's snapshot: an allowed name it no longer gives (or gives unusably)
    // is a removal, published like a change, so held views, the context file and credentialsChanged all move.
    for (const name of Object.keys(env)) {
      if (!allowedEnv.has(name) || RESERVED.has(name)) continue;
      const value = (again as Record<string, unknown>)[name];
      if (typeof value === "string" && value.length >= MIN_SECRET) continue;
      delete env[name];
      delete values[name];
      changed = true;
    }
    for (const [name, value] of Object.entries(again)) {
      if (typeof value !== "string" || value.length < MIN_SECRET || !allowedEnv.has(name) || RESERVED.has(name) || env[name] === value) continue;
      learn(value);
      env[name] = value;
      values[name] = value;
      changed = true;
    }
    if (!changed) return;
    const held = JSON.parse(readFileSync(view.contextFile, "utf8")) as Record<string, unknown>;
    publishInstanceCredentials(view, env, values, held);
  };

  /** Version 3: SIGTERM to the instance's group, then SIGKILL; whether it ended on SIGTERM alone is kept per instance. */
  const stopForeground = async (n: number): Promise<{ readonly clean: boolean }> => {
    const live = running.get(n);
    if (!live) {
      return { clean: stopClean.get(n) ?? true };
    }
    running.delete(n);
    const stopped = await live.up.stop();
    await live.up.exited;
    stopClean.set(n, stopped.clean);
    if (!stopped.clean) {
      notes.push(`instance ${n} did not end on SIGTERM; the suite killed its group`);
    }
    return stopped;
  };

  const takeDown = async (entry: LedgerInstance) => {
    const result = await verb("down", entry.env, DEFAULT_VERB_MS, [], entry.n);
    if (foreground) {
      await stopForeground(entry.n);
      entry.downDone = true;
      persist();
      await closePeers(entry.n);
      return;
    }
    if (!result) {
      notes.push(`the launcher offers no down: the fence stops instance ${entry.n} by process id`);
    }
    if (result && result.status !== "done" && result.status !== "not-offered") {
      // Not marked done: the cleanup runs the launcher's down again, and does not confirm until it works.
      notes.push(`down of instance ${entry.n} was ${result.status}; cleanup will try it again`);
    } else {
      entry.downDone = true;
    }
    persist();
    await closePeers(entry.n);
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
    // A reset that failed is a failure, not a hint to try something else: the product may be half reset.
    refuseUnless(did, "reset", DEFAULT_VERB_MS);
    if (did?.status === "done") {
      await peers?.reset?.();
      await ready(current.health, Object.values(entry.ports).map((port) => `http://127.0.0.1:${port}`), Date.now() + timings.startSeconds * 1000);
      return current;
    }
    // Absent or not offered: down then up, as the contract says.
    await takeDown(entry);
    return await bringUp();
  };

  const protectPid = (pid: number) => {
    if (!ledger.protectedPids.includes(pid)) {
      ledger.protectedPids.push(pid);
      persist();
    }
  };

  let result: ExecResult | undefined;
  try {
    watchdog = await startWatchdog(ledgerPath, fenceDir, passEnv);
    ledger.reaperPid = watchdog.pid;
    persist();
    manifest.watchdogPid = watchdog.pid;
    folder.putJson("run.json", manifest);

    phase = "peer-setup";
    pendingPeers = await options.executor.peers?.(parameters);
    peerEnv = pendingPeers?.env ?? {};
    phase = "prepare";
    let preparedOut = "";
    let preparedSuccessfully = false;
    let preparedBuildVerified = false;
    if (verbs.includes("prepare")) {
      ledger.prepared = true;
      persist();
      const wait = options.prepareTimeoutMs ?? DEFAULT_PREPARE_MS;
      const prepared = await verb("prepare", { PDPP_STATE_DIR: scratchRoot, ...peerEnv }, wait);
      refuseUnless(prepared, "prepare", wait);
      preparedOut = prepared?.stdout ?? "";
      preparedSuccessfully = prepared?.status === "done";
    }
    // What ran against what was pinned (section 6.4): a signed item is accepted only when the two agree.
    const pins = pinsOf(parameters.subject.pins);
    if (pins) {
      const read = builtFromPrepare(preparedOut);
      const problem = read.problem ?? builtProblem(read.built, pins);
      manifest.built = { ...(read.built && { reported: read.built }), ...(problem && { problem }) };
      preparedBuildVerified = preparedSuccessfully && read.built !== undefined && problem === undefined;
      if (problem) notes.push(`${problem}: no signed item is accepted for this run`);
    }
    // A collection runtime has no product instance to start (section 4.10): its executor calls `collect` itself.
    phase = "product-start";
    const first = options.executor.needsProduct === false ? undefined : await bringUp();
    const execDir = folder.dir("executor");
    let servingFound: { readonly n: number; readonly serving: ReturnType<typeof servingProcesses> } | undefined;
    const healthPort = (health: string) => {
      const { port, protocol } = new URL(health);
      return port === "" ? (protocol === "https:" ? 443 : 80) : Number(port);
    };
    const live = () => {
      if (!(current && currentLedger)) {
        throw new Error("no instance is running");
      }
      return { view: current, entry: currentLedger };
    };
    phase = "executor";
    result = await options.executor.run({
      caseTimeoutMs: options.caseTimeoutMs,
      localAuthorizationListener: (origin) => {
        if (!foreground || !current || !currentLedger) return undefined;
        const launcher = running.get(currentLedger.n);
        const launcherPid = launcher?.up.pid;
        const as = current.values.as;
        const endpoint = typeof as === "string" ? URL.parse(as) : null;
        if (!endpoint || endpoint.origin !== origin || launcherPid === undefined ||
            !["127.0.0.1", "localhost", "[::1]"].includes(endpoint.hostname)) return undefined;
        return launcher?.launcherStart === undefined
          ? undefined
          : localLauncherListener(healthPort(endpoint.href), launcherPid, launcher.launcherStart);
      },
      prepareServingCrash: () => {
        persist();
        servingFound = { n: live().entry.n, serving: servingProcesses(ledgerPath, key, healthPort(live().view.health)) };
      },
      crash: async (scope) => {
        const prepared = servingFound;
        servingFound = undefined;
        if (scope === "serving" && foreground) {
          const { entry, view } = live();
          const serving = prepared?.n === entry.n ? prepared.serving : servingProcesses(ledgerPath, key, healthPort(view.health));
          const gone = killServing(serving);
          if (gone.length > 0) {
            const up = running.get(entry.n)?.up;
            running.delete(entry.n);
            await up?.kill();
            await up?.exited;
            await finishServingKill(ledgerPath, key, serving.sessions);
            notes.push(`crash: the suite killed ${gone.length} process(es) of the serving process of instance ${entry.n} by process id`);
            return gone.length;
          }
        }
        persist();
        const crashed = foreground ? running.get(live().entry.n) : undefined;
        if (crashed) {
          running.delete(live().entry.n);
        }
        // The sweep kills and counts every process the run started; then the foreground group, if anything of it is left.
        const killed = await crashProduct(ledgerPath, key);
        if (crashed) {
          await crashed.up.kill();
          await crashed.up.exited;
        }
        notes.push(`crash: the suite killed ${killed.length} process(es) of instance ${live().entry.n} by process id`);
        return killed.length;
      },
      execDir,
      privateDir,
      passEnv,
      ...(subjectPins && { subjectPins }),
      preparedBuildVerified,
      protect: protectPid,
      restoreState: (from) => restoreInto(from, live().entry.stateDir),
      saveState: () => {
        const { entry } = live();
        if (!isPlainFolder(entry.stateDir)) {
          throw new Error("the state folder is not a real folder any more; the product replaced it");
        }
        const copy = join(scratchRoot, `backup-${entry.n}-${Date.now()}`);
        cpSync(entry.stateDir, copy, { recursive: true, verbatimSymlinks: true });
        return copy;
      },
      startAgain: async (configuration) => await bringUp(live().entry, configuration),
      startAgainMayRefuse: async (configuration) => {
        try {
          await bringUp(live().entry, configuration);
          return { started: true as const };
        } catch (error) {
          // Only a launcher that ended before the product was up is a refusal; any other failure is the run's own.
          if (!(error instanceof UpEnded)) throw error;
          return { started: false as const, diagnostic: error.said.trim().split("\n").slice(-12).join("\n") };
        }
      },
      clock: async (move, seconds) => {
        if (!(foreground && verbs.includes("clock"))) {
          return "not-offered";
        }
        if (!(Number.isInteger(seconds) && seconds > 0 && seconds <= 10 * 365 * 86_400)) {
          throw new Error("a clock move is a whole number of seconds, at least 1");
        }
        const { view, entry } = live();
        // A product that is down cannot be read first (a case that stopped it asks for the move): the baseline is its clock at the last answer.
        const before = await productClock(view).catch((error: unknown) => {
          if (error instanceof Refusal && /gave no answer/u.test(error.message)) {
            const local = Date.now();
            return { product: local + lastClockOffset, local };
          }
          throw error;
        });
        const moved = await verb("clock", { ...entry.env, PDPP_INSTANCE: "1", ...(entry.envFile && { PDPP_ENV_FILE: entry.envFile }) }, DEFAULT_VERB_MS, [`--${move}`, String(seconds)], entry.n);
        refuseUnless(moved, "clock", DEFAULT_VERB_MS);
        if (moved?.status === "not-offered") {
          return "not-offered";
        }
        // The clock move boots the product again: the credentials it made at that boot replace the earlier ones (section 4.1).
        takeCredentialsGivenAgain(view, entry.envFile);
        // The launcher's move boots the product again: its answer is read once it is up, not while it starts.
        await ready(view.health, Object.values(entry.ports).map((port) => `http://127.0.0.1:${port}`), Date.now() + timings.startSeconds * 1000);
        // Section 4.8: the move is read back from the product, not taken from the launcher; 2 s of tolerance.
        const after = await productClock(view);
        const expected = before.product + (after.local - before.local) + (move === "advance" ? 1 : -1) * seconds * 1000;
        if (Math.abs(after.product - expected) > CLOCK_TOLERANCE_MS) {
          throw new Refusal(`The launcher's \`clock --${move} ${seconds}\` moved the product's Date header by ${Math.round((after.product - before.product - (after.local - before.local)) / 1000)} s, not ${move === "advance" ? "" : "-"}${seconds} s (section 4.8)`);
        }
        return "moved";
      },
      fault: async (flags) => {
        if (!(foreground && verbs.includes("fault"))) {
          return { outcome: "not-offered", stdout: "" };
        }
        const { view, entry } = live();
        const done = await verb("fault", { ...entry.env, PDPP_INSTANCE: "1", ...(entry.envFile && { PDPP_ENV_FILE: entry.envFile }) }, FAULT_VERB_MS, flags, entry.n);
        if (done === undefined || done.status === "not-offered") {
          return { outcome: "not-offered", stdout: "" };
        }
        if (done.status === "done") {
          takeCredentialsGivenAgain(view, entry.envFile);
        }
        // A fault the launcher could not make is the case's input missing, not a refusal of the run: the case stops on it.
        return done.status === "done"
          ? { outcome: "done", stdout: done.stdout }
          : { outcome: "failed", stdout: "", message: `the launcher's \`fault\` ${done.status === "timeout" ? "did not finish in time" : `exited ${done.exit}`}: ${done.stderr.trim().split("\n").slice(-4).join(" | ")}` };
      },
      startSecond: async ({ configuration, restoreFrom } = {}) => {
        if (!foreground) {
          throw new Error("startSecond needs a version 3 kit (section 4.1: PDPP_INSTANCE=2)");
        }
        if ([...seconds].some((n) => running.has(n))) {
          throw new Error("a second instance is already running; end it first");
        }
        return await bringUp(undefined, configuration, { ...(restoreFrom && { restoreFrom }) });
      },
      endSecond: async (view) => {
        if (!seconds.has(view.n)) {
          throw new Error("endSecond takes the view startSecond returned");
        }
        const entry = ledger.instances.find((one) => one.n === view.n);
        const stopped = await stopForeground(view.n);
        if (entry) {
          // SIGTERM is a stop the product may treat as a pause (it keeps what a later start reuses); ending the instance is
          // `down`, as for any other instance, so nothing it started outlives it until the cleanup has to sweep it.
          const result = await verb("down", entry.env, DEFAULT_VERB_MS, [], entry.n);
          if (result && result.status !== "done" && result.status !== "not-offered") {
            notes.push(`down of instance ${entry.n} was ${result.status}; cleanup will try it again`);
          } else {
            entry.downDone = true;
          }
          persist();
          await closePeers(entry.n);
        }
        return stopped;
      },
      stopProduct: async () => {
        if (!foreground) {
          throw new Error("stopProduct needs a version 3 kit: a version 2 launcher stops its product with `down`, which reports nothing");
        }
        return await stopForeground(live().entry.n);
      },
      instance: () => {
        const view = current ?? first;
        if (!view) throw new Error("this run started no product instance: its executor needs none");
        return view;
      },
      parameters,
      declaration: contract.declaration,
      kitDir: contract.launcherCwd,
      subjects,
      verb: (name, options) => verb(name, options.env, options.timeoutMs, options.flags ?? [], undefined, options.stdoutFile),
      peerEnv,
      put: (name, text) => folder.put(join("executor", name), text),
      reset,
      runId,
      select: options.select,
      signal: abort.signal,
      skip: options.skip,
      token,
    });
    status = abort.signal.aborted ? "interrupted" : "complete";
    exit = result.exit;
  } catch (error) {
    status = abort.signal.aborted ? "interrupted" : "failed";
    exit = EXIT.refused;
    manifest.failure = { phase, kind: deadlineExpired ? "run-deadline" : "runner-exception" };
    const message = error instanceof Refusal || error instanceof Error ? error.message : String(error);
    notes.push(message);
    say(`${message}\n`);
  } finally {
    clearTimeout(runTimer);
    // Nothing the run started may outlive it. This runs on a result, a refusal, a signal and an unexpected error.
    for (const n of [...running.keys()]) {
      await stopForeground(n).catch(() => undefined);
    }
    await pendingPeers?.close().catch(() => undefined);
    for (const n of [...peerSets.keys()]) {
      await closePeers(n);
    }
  }

  // What the executor handed back is checked, not believed: rows must be whole, unique and records of the suite's own
  // catalogue; a run that decided nothing is not a pass; and the exit is at least what the rows themselves say. A refusal
  // here is a failed run. It is never turned into "not run" rows.
  let rows: readonly RecordRow[] = [];
  let unmatched: string[] = [];
  // A failure the child reported or a row records: --accept-unoffered never turns such a run into a pass.
  let failureSeen = false;
  // Why the run failed, printed on the summary line so a team sees the cause without opening the result folder.
  let failedReason: string | undefined;
  if (result) {
    const empty = result.rows.length === 0 && !result.controls?.length;
    const rowProblem = empty ? undefined : (rowsProblem(result.rows) ?? catalogueProblem(result.rows));
    const problem = result.failed ?? (empty ? "the executor decided no record, so there is nothing to report as a pass" : rowProblem);
    if (problem) {
      failedReason = problem;
      status = abort.signal.aborted ? "interrupted" : "failed";
      exit = rowProblem ? EXIT.refused : Math.max(result.exit, 2);
      if (exit === EXIT.refused) {
        manifest.failure = rowProblem ? { phase: "assessment", kind: "invalid-records" } :
          (result.failure ?? { phase: "executor", kind: "suite-exit" });
      }
      notes.push(problem);
    } else {
      rows = result.rows;
      const decided = new Set([...(result.decided ?? []), ...rows.flatMap((row) => [row.id, ...(row.cases ?? [])])]);
      // An id given as `--cases` takes it (`legacy:<case>`, `family:<case>`) matches the case it names (flip:runtool).
      unmatched = options.select.filter((id) => !(decided.has(id) || decided.has(id.replace(/^(legacy|family):/u, ""))));
      const derived = rows.some((row) => row.verdict === "fail") ? 1 : rows.some((row) => row.verdict !== "pass") ? 2 : 0;
      const failedControl = result.controls?.some((control) => control.outcome === "fail");
      // A failed control is a failure (1), but it must not mask incompleteness: an unmatched --select
      // or no decided rows still makes the run incomplete (2), and a worse executor exit still stands.
      exit = decidedExit(result.exit, derived, failedControl ?? false, unmatched.length > 0 || rows.length === 0);
      failureSeen = result.exit === 1 || derived === 1;
      if (unmatched.length > 0) {
        notes.push(`--select named ${unmatched.join(", ")}, which no record or case matched: the run is incomplete`);
      }
      if (result.verified) {
        manifest.verified = result.verified;
      }
    }
    folder.putJson("records.json", recordsDocument(rows, result.controls));
    notes.push(...result.notes);
  }

  persist();
  const report = await cleanup(ledgerPath, { key, keepState: options.keepState ?? false, redact });
  for (const name of signals) {
    process.off(name, onSignal);
  }
  if (caught) {
    exit = SIGNAL_EXIT[caught] ?? 130;
    status = "interrupted";
  }
  // A lifecycle verb that failed leaves the run's evidence about a product that did not start or stop as the contract says
  // (section 4.1): such a run is never complete, whatever its records say.
  // A foreground `up` counts only for how it answered the suite's stop: one that ended on its own is the product's
  // behaviour, which the case that started it observes (a restart that fails, for one).
  const brokenSteps = steps.filter(
    (step) => LIFECYCLE_VERBS.has(String(step.verb)) && FAILED_STEP.has(String(step.status)) && (!foreground || step.verb !== "up" || step.endedBy === "stop")
  );
  if (status === "complete" && brokenSteps.length > 0) {
    status = "failed";
    exit = EXIT.refused;
    manifest.failure = { phase: "lifecycle-finalization", kind: "failed-lifecycle-verb" };
    for (const step of brokenSteps) {
      notes.push(`the launcher's \`${String(step.verb)}\` (step ${String(step.n)}) ended ${String(step.status)} with exit ${String(step.exit)}: a run with a failed lifecycle verb is not complete`);
    }
  }
  if (!report.ok) {
    exit = EXIT.cleanupUnconfirmed;
    say(
      `Cleanup could not be confirmed: ${report.problems.join("; ") || "see cleanup.json"}. Processes ${JSON.stringify(report.survivors.map((s) => s.pid))}, ports ${JSON.stringify(report.portsBound)}, folders ${JSON.stringify(report.foldersLeft)}. Run \`pdpp-conformance run cleanup --ledger ${ledgerPath}\` to try again.\n`
    );
  }
  manifest.status = status;
  manifest.finished = new Date().toISOString();
  manifest.exit = exit;
  if (exit === EXIT.refused) manifest.failure ??= { phase, kind: deadlineExpired ? "run-deadline" : "suite-exit" };
  else delete manifest.failure;
  manifest.counts = countVerdicts(rows);
  if (result && status !== "failed") {
    const offered = new Set(verbs);
    const unofferedActions = {
      absent: ALL_VERBS.filter((name) => !offered.has(name)),
      exit3: [...new Set(steps.filter((step) => step.status === "not-offered").map((step) => String(step.verb)))],
      declared: [...contract.notOffered],
    };
    // An action counts as not offered only when this run can show it.
    const seen = coverage(rows, new Set([...unofferedActions.absent, ...unofferedActions.exit3, ...unofferedActions.declared]), unmatched, CATALOGUE_SIZE);
    // Preserve the manifest's historical count of assessed rows. The human summary still counts only verdicts.
    manifest.coverage = { ...seen, decidedRecords: rows.length, unofferedActions };
    if (seen.decidedRecords < CATALOGUE_SIZE) {
      notes.push(`this run decided ${seen.decidedRecords} of the ${CATALOGUE_SIZE} records of the suite's catalogue: it is a slice, and says nothing about the rest`);
    }
    if (options.acceptUnoffered && exit === 2 && !failureSeen && seen.everyOfferedRecordRan && status === "complete" && !result.controls?.some((control) => control.outcome !== "pass")) {
      exit = 0;
      manifest.exit = 0;
      notes.push("exit 0 because --accept-unoffered: every record that was not run needs an action the kit does not offer");
    }
  }
  manifest.cleanup = {
    by: "suite",
    ok: report.ok,
    killed: report.killed.length,
    survivors: report.survivors,
    unclaimed: report.unclaimed,
    portsBound: report.portsBound,
    foldersLeft: report.foldersLeft,
    problems: report.problems,
    sweep: report.sweep,
  };
  manifest.fence = report.ok ? { removed: true } : { kept: fenceDir, ledger: ledgerPath };
  // The launcher's output is copied now: every secret the run was told of is known, and the raw text is still here.
  publishLauncherLogs(ledgerPath, folder);
  folder.putJson("run.json", manifest);
  // The executor's child wrote its own files. One read of the whole folder hides any secret in them, and in any name.
  const sealed = folder.seal();
  if (!report.ok) {
    (manifest.notes as string[]).push("cleanup was not confirmed: a process the run could not stop may still write into this folder after it was read, so the folder is not known to be free of secrets");
  }
  if (sealed.changed > 0 || sealed.problems.length > 0 || !report.ok) {
    if (sealed.changed > 0) {
      (manifest.notes as string[]).push(`${sealed.changed} file(s), link(s) or name(s) written by the executor's own process held a secret or were not plain files, and were hidden or removed`);
    }
    if (sealed.problems.length > 0) {
      // The folder is not known to be free of secrets: that is a failed run, whatever the product did.
      (manifest.notes as string[]).push(...sealed.problems.map((problem) => `final read of the result folder: ${problem}`));
      manifest.status = "failed";
      if (exit !== EXIT.cleanupUnconfirmed) {
        exit = EXIT.refused;
        manifest.failure = { phase: "result-seal", kind: "unsealed-results" };
      }
      manifest.exit = exit;
    }
    folder.putJson("run.json", manifest);
  }
  // The suite has made its own attempt, and says so. The watchdog is for a suite that died; it does not repeat this one.
  watchdog?.stdin?.end("done\n");
  if (report.ok) {
    // The ledger, its key, the secrets, the raw launcher logs and the context files are removed with the run. A failed
    // cleanup keeps them so `run cleanup` can try again.
    fence.dispose();
  }
  // One line for the person who ran it: the outcome, without opening the folder.
  const counts = countVerdicts(rows);
  const others = Object.entries(counts).filter(([verdict]) => !["pass", "fail", "not-run"].includes(verdict)).map(([verdict, n]) => `, ${verdict} ${n}`);
  const decidedRecords = (counts.pass ?? 0) + (counts.fail ?? 0);
  const controls = result?.controls?.filter((control) => control.outcome !== "pass") ?? [];
  const controlSummary = controls.length ? `; nonpassing controls: ${controls.map((control) => `${control.id}=${control.outcome}`).join(", ")}` : "";
  const clientRows = rows.filter((row) => row.role === "client");
  const clientKitHint = contract.contractVersion === 3 && options.executor.name === "suite" && clientRows.length > 0 && clientRows.every((row) => row.verdict === "not-run")
    ? "; for a route-only /3 client kit use --executor session for the supported smoke cases (see the client-kit quickstart)"
    : "";
  say(
    `run ${String(manifest.status)}: decided ${decidedRecords} of ${CATALOGUE_SIZE} records (pass ${counts.pass ?? 0}, fail ${counts.fail ?? 0}, not-run ${counts["not-run"] ?? 0}${others.join("")})${controlSummary}${clientKitHint}; exit ${exit}${failureSummary(manifest.failure)}${failedReason ? `; reason: ${failedReason}` : ""}; result folder ${outDir}\n`
  );
  return exit;
}
