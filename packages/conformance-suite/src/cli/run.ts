// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// `pdpp-conformance run | fetch | pin`: the run CLI of the thin kit (ADAPTER-MIGRATION.md block B1). It replaces a
// product kit's run.sh, measure.sh, measure-par.sh, scripts/suite.sh and scripts/move-pin.sh with one command.
//
//   run --launcher EXE --target target.json --out DIR [--cases FILE | --group FILE | --full --before DIR]
//       [--slots K] [--kit-dir DIR] [--statements-dir DIR] [--rerun-failed PACK] [--pics FILE] [--before DIR]
//       [--expect-commit SHA] [--lock FILE] [--stagger-ms N] [--dry-run]
//       [--pixit FILE] [--allow-unused-kit-files] [--legacy-adapter-module]
//   run --compare A B
//   run --acknowledge-cleanup RECEIPT [--lock FILE]
//   fetch --pin suite.env [--cache DIR]
//   pin COMMIT [--pin suite.env]
//
// What `run` does for one part, in run.sh's order: check every kit file against its schema; `up` the launcher; run
// the suite's own CLI against the target with the launcher's environment; always `down` the launcher, also on a
// signal; write provenance. Exit codes: for one part the suite's (0 complete, 1 a failure, 2 incomplete evidence); with
// --slots measure-par.sh's join (0 every part measured, 65 void, 70 a part failed); 64 usage or a malformed kit file,
// 66 test hook in the source, 70 setup failure, failed down or incomplete cleanup, 74 cleanup receipt not written,
// 75 lock held, lost or blocked by pending cleanup, 129/130/143 a signal.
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

import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, openSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import {
  ALLOW_ADAPTER_MODULE_ENV,
  ANSWERS_FILE_ENV,
  CAPABILITY_ANSWER_KEYS,
  KIT_DIR_ENV,
  legacyAdapterPath,
} from "../kit/adapter.ts";
import { CompareError, caseView, compareRuns } from "../kit/compare.ts";
import { LauncherError, runLauncher } from "../kit/launcher.ts";
import type { Lock } from "../kit/lock.ts";
import {
  acknowledgeCleanup,
  acquireLock,
  CleanupAcknowledgementError,
  LockBusyError,
  LockCleanupPendingError,
  LockLostError,
} from "../kit/lock.ts";
import { fetchSuite, movePin, PinError } from "../kit/pin.ts";
import { IncompleteCleanupError, isProcessGroupEmpty, stopProcessGroup } from "../kit/process-group.ts";
import { KitFileError } from "../kit/schemas.ts";
import type { PriorResults } from "../kit/shard.ts";
import { fullGroupFrom, MAX_SLOTS, parseGroupText, splitGroup } from "../kit/shard.ts";
import type { KitTarget } from "../kit/target-config.ts";
import { envNamesOf, loadKitTarget, readKitJson } from "../kit/target-config.ts";

const SUITE_CLI = fileURLToPath(new URL("../cli.ts", import.meta.url));
const SUITE_ROOT = fileURLToPath(new URL("../../", import.meta.url));
const CONTROL_HEADER = "x-pdpp-conformance-control";
const CLEANUP_RECEIPT_WRITE_FAILED = 74;

class UsageError extends Error {}
class SetupError extends Error {
  readonly code: number;
  constructor(message: string, code = 70) {
    super(message);
    this.code = code;
  }
}

const RUN_USAGE = `Usage:
  pdpp-conformance run --launcher EXE --target target.json --out DIR
        [--cases FILE | --group FILE | --full] [--slots K (1-${MAX_SLOTS}) [--before DIR]]
        [--kit-dir DIR] [--statements-dir DIR] [--rerun-failed PACK (alone)] [--pics FILE] [--pixit FILE]
        [--expect-commit SHA] [--lock FILE] [--stagger-ms N] [--dry-run]
        [--allow-unused-kit-files] [--legacy-adapter-module]
  pdpp-conformance run --compare A B
  pdpp-conformance run --acknowledge-cleanup RECEIPT [--lock FILE]
  pdpp-conformance fetch --pin suite.env [--cache DIR]
  pdpp-conformance pin COMMIT [--pin suite.env]
`;

const abs = (path: string) => resolve(path);

function emptyDir(dir: string): string {
  const out = abs(dir);
  mkdirSync(out, { recursive: true });
  if (readdirSync(out).length > 0) {
    throw new UsageError(`The out directory ${out} is not empty.`);
  }
  return out;
}

function readResults(dir: string | undefined): { path: string; value: PriorResults } | undefined {
  if (!dir) {
    return;
  }
  for (const c of ["", "results.json", "evidence/private/results.json", "run/evidence/private/results.json"]) {
    const p = c === "" ? abs(dir) : join(abs(dir), c);
    if (p.endsWith(".json") && existsSync(p)) {
      return { path: p, value: JSON.parse(readFileSync(p, "utf8")) as PriorResults };
    }
  }
  throw new UsageError(`No results.json under --before ${dir}.`);
}

/** Validate every kit file that is present; the target is required. Returns what the run needs. */
function checkKit(targetPath: string, kitDir: string) {
  const target = loadKitTarget(targetPath);
  const answersPath = join(kitDir, "answers.json");
  const answers = existsSync(answersPath)
    ? (readKitJson("answers", answersPath) as Record<string, unknown>)
    : undefined;
  const expectedPath = join(kitDir, "expected.json");
  if (existsSync(expectedPath)) {
    readKitJson("expected", expectedPath);
  }
  for (const script of ["owner-review.browser.json", "app.browser.json"]) {
    if (existsSync(join(kitDir, script))) {
      readKitJson("browser-script", join(kitDir, script));
    }
  }
  const statements = join(kitDir, "statements");
  if (existsSync(statements)) {
    for (const f of readdirSync(statements)
      .filter((n) => n.endsWith(".json"))
      .sort()) {
      readKitJson("statement", join(statements, f));
    }
  }
  return { target, answers };
}

function testHookGuard(kitDir: string): void {
  const inside = spawnSync("git", ["-C", kitDir, "rev-parse", "--is-inside-work-tree"], { encoding: "utf8" });
  if (inside.status !== 0) {
    return;
  }
  const g = spawnSync("git", ["-C", kitDir, "grep", "-n", "-i", "-I", "-F", "-e", CONTROL_HEADER], {
    encoding: "utf8",
  });
  if (g.status === 0) {
    process.stderr.write(
      `VOID: the source in ${kitDir} contains the suite's control header name (${CONTROL_HEADER}). A real product must not read it.\n${g.stdout.replace(/^/gmu, "  ")}`
    );
    throw new SetupError("test hook in the source", 66);
  }
  if (g.status !== 1) {
    throw new SetupError(`The test-hook guard could not search ${kitDir} (git grep exit ${g.status}).`);
  }
}

interface PartOptions {
  readonly allowUnused: boolean;
  readonly cases?: string;
  readonly env: NodeJS.ProcessEnv;
  readonly expectCommit?: string;
  readonly kitDir: string;
  readonly launcher: string;
  readonly legacyAdapterModule: boolean;
  readonly lock: string;
  readonly out: string;
  readonly pics?: string;
  readonly pixit?: string;
  readonly rerun?: string;
  readonly slot?: { readonly index: number; readonly count: number };
  readonly statementsDir?: string;
  readonly targetPath: string;
}

type CleanupStage = "up" | "suite" | "down";

interface PartResult {
  readonly incompleteCleanup?: boolean;
  readonly incompleteCleanupReason?: CleanupStage | "unknown" | undefined;
  readonly lockLost?: boolean;
  readonly rc: number;
  readonly void: boolean;
  readonly wallSeconds: number;
}

let abortCtl = new AbortController();
/** The exit code of the first signal received, once one has been. */
let interrupted: number | undefined;
const SIGNAL_CODES = { SIGINT: 130, SIGTERM: 143, SIGHUP: 129 } as const;
const KILL_GRACE_MS = 10_000;

const PARENT_CHILD_ENV = /^(PATH|HOME|TMPDIR|LANG|LANGUAGE|LC_[A-Z_]+)$/u;
/** Names a launcher may never set for the suite or teardown. */
const DENIED_LAUNCHER_ENV = /^(NODE_|LD_|DYLD_|PDPP_CONFORMANCE_|NPM_|BASH_|SHELL$|IFS$|PWD$|ENV$)/u;
const ENV_NAME = /^[A-Za-z_][A-Za-z_0-9]*$/u;

const sha256File = (path: string) => createHash("sha256").update(readFileSync(path)).digest("hex");

/** Kit files and target members this suite version does not read yet. A kit that has them is refused, not silently run. */
function unusedKitParts(kitDir: string, target: KitTarget, answers: Record<string, unknown> | undefined): string[] {
  const unused: string[] = [];
  const read = new Set(["lifetimes", ...CAPABILITY_ANSWER_KEYS]);
  for (const key of Object.keys(answers ?? {}).filter((k) => !read.has(k))) {
    unused.push(`answers.json ${key}`);
  }
  if (existsSync(join(kitDir, "expected.json"))) {
    unused.push("expected.json");
  }
  for (const script of ["owner-review.browser.json", "app.browser.json"]) {
    if (existsSync(join(kitDir, script))) {
      unused.push(script);
    }
  }
  const statements = join(kitDir, "statements");
  if (existsSync(statements) && readdirSync(statements).some((n) => n.endsWith(".json"))) {
    unused.push("statements/*.json");
  }
  for (const member of ["clients", "routes", "entry"] as const) {
    if (target[member] !== undefined) {
      unused.push(`target.json ${member}`);
    }
  }
  for (const name of Object.keys(target.credentials ?? {}).filter((n) => n !== "ownerToken")) {
    unused.push(`target.json credentials.${name}`);
  }
  return unused;
}

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** One part: lock, up, the suite, down, provenance. Mirrors run.sh with measure.sh's lock and void check. */
async function runPart(o: PartOptions): Promise<PartResult> {
  const started = Date.now();
  mkdirSync(o.out, { recursive: true });
  const state = join(o.out, "state");
  const receipt = join(o.out, "provenance.json");
  const slotEnv: NodeJS.ProcessEnv = o.slot
    ? { PDPP_CONFORMANCE_SLOT: String(o.slot.index), PDPP_CONFORMANCE_SLOTS: String(o.slot.count) }
    : {};
  const parentEntries = Object.entries(o.env);
  const droppedParentEnv = parentEntries
    .map(([name]) => name)
    .filter((name) => !PARENT_CHILD_ENV.test(name))
    .sort();
  let childEnv: NodeJS.ProcessEnv = {
    ...Object.fromEntries(parentEntries.filter(([name]) => PARENT_CHILD_ENV.test(name))),
    ...slotEnv,
  };
  let lock: Lock | undefined;
  let cleanupMarker: ReturnType<Lock["markCleanupPending"]> | undefined;
  let up: Record<string, unknown> | undefined;
  let launchStarted = false;
  let rc = 0;
  let isVoid = false;
  let failure: unknown;
  let downError: string | undefined;
  const incompleteCleanup: { stage: CleanupStage; error: string }[] = [];
  const exitedGroups = new Map<CleanupStage, number>();
  let unused: string[] = [];
  let ignoredLauncherEnv: string[] = [];
  let adapterModule: { path: string; sha256: string } | undefined;
  try {
    lock = await acquireLock(o.lock, o.cases ?? "full");
    const signal = AbortSignal.any([abortCtl.signal, lock.signal]);
    mkdirSync(state, { recursive: true });
    const { answers, target } = checkKit(o.targetPath, o.kitDir);
    unused = unusedKitParts(o.kitDir, target, answers);
    if (unused.length > 0 && !o.allowUnused) {
      throw new UsageError(
        `The kit has parts this suite version does not read yet: ${unused.join(", ")}. Remove them, or pass --allow-unused-kit-files to run without them (the run records the list).`
      );
    }
    if (target.adapterModule) {
      if (!o.legacyAdapterModule) {
        throw new UsageError(
          "target.json names an adapterModule (kit code that would produce observations). Pass --legacy-adapter-module to allow it during migration."
        );
      }
      try {
        const modulePath = legacyAdapterPath(o.targetPath, target.adapterModule, o.kitDir);
        adapterModule = { path: modulePath, sha256: sha256File(modulePath) };
      } catch (error) {
        throw new UsageError(errorText(error));
      }
    }
    childEnv = {
      ...childEnv,
      ...(o.legacyAdapterModule ? { [ALLOW_ADAPTER_MODULE_ENV]: "1", [KIT_DIR_ENV]: o.kitDir } : {}),
      ...(answers ? { [ANSWERS_FILE_ENV]: join(o.kitDir, "answers.json") } : {}),
    };
    const upFlags = ["--state", state];
    if (answers && "lifetimes" in answers) {
      const file = join(o.out, "lifetimes.json");
      writeFileSync(file, `${JSON.stringify(answers.lifetimes)}\n`);
      upFlags.push("--lifetimes", file);
    }
    if (signal.aborted) {
      throw new SetupError("Interrupted before the launcher started.", interrupted ?? 130);
    }
    cleanupMarker = lock.markCleanupPending(
      `launcher=${o.launcher}\ntarget=${o.targetPath}\nstate=${state}\ncleanup receipt=${receipt}`
    );
    launchStarted = true;
    try {
      up = await runLauncher({
        launcher: o.launcher,
        verb: "up",
        flags: upFlags,
        env: { ...o.env, ...slotEnv },
        onExitGroup: (group) => exitedGroups.set("up", group),
        signal,
      });
    } catch (error) {
      if (error instanceof IncompleteCleanupError) {
        incompleteCleanup.push({ stage: "up", error: error.message });
      }
      // Not run, naming the missing operation: no case ran because the launch ended before the deployment was ready.
      const message = `Not run: no case could run because the launcher's \`up\` did not complete. ${errorText(error)}`;
      writeFileSync(join(o.out, "launch-failed.txt"), `${message}\n`);
      throw new SetupError(message, interrupted ?? 70);
    }
    const upEnv = (up.env ?? {}) as Record<string, string>;
    const denied = Object.keys(upEnv).filter(
      (name) =>
        !ENV_NAME.test(name) ||
        PARENT_CHILD_ENV.test(name) ||
        DENIED_LAUNCHER_ENV.test(name) ||
        upEnv[name]?.includes("\0")
    );
    if (denied.length > 0) {
      throw new SetupError(`The launcher's \`up\` set ${denied.join(", ")}, which a launcher may not set.`);
    }
    const referenced = new Set(envNamesOf(target));
    const passed = Object.entries(upEnv).filter(([name]) => referenced.has(name));
    ignoredLauncherEnv = Object.keys(upEnv).filter((name) => !referenced.has(name));
    childEnv = { ...childEnv, ...Object.fromEntries(passed) };
    const missing = [...referenced].filter((name) => !(Object.hasOwn(childEnv, name) && childEnv[name]));
    if (missing.length > 0) {
      throw new SetupError(
        `target.json needs ${missing.join(", ")} in the allowed environment or the launcher's \`up\` output.`
      );
    }
    const serving = (up.servingInstance ?? null) as { commit?: unknown } | null;
    if (o.expectCommit && serving?.commit !== o.expectCommit) {
      // The launcher's own statement of what it built: a guard against a stale build, never a result.
      isVoid = true;
      process.stderr.write(
        `VOID: launcher reports ${String(serving?.commit ?? "nothing")}, expected ${o.expectCommit}\n`
      );
    }
    const args = [
      ...process.execArgv,
      SUITE_CLI,
      "--target",
      o.targetPath,
      ...(o.pics ? ["--pics", o.pics] : []),
      ...(o.pixit ? ["--pixit", o.pixit] : []),
      "--json",
      join(o.out, "report.json"),
      "--markdown",
      join(o.out, "report.md"),
      "--assessment-json",
      join(o.out, "assessment.json"),
      "--assessment-markdown",
      join(o.out, "assessment.md"),
      "--evidence-pack",
      join(o.out, "evidence"),
      ...(o.rerun ? ["--rerun-failed", o.rerun] : []),
      ...(o.cases ? ["--cases", `@${o.cases}`] : []),
      ...(o.statementsDir
        ? [
            "--statements",
            join(o.statementsDir, "statements.json"),
            "--trust-root",
            join(o.statementsDir, "trust-root.json"),
            "--subject",
            join(o.statementsDir, "subject.json"),
          ]
        : []),
    ];
    if (signal.aborted) {
      rc = interrupted ?? 130;
    } else if (!isVoid) {
      rc = await runSuiteChild(args, childEnv, o.out, signal, (group) => exitedGroups.set("suite", group));
    }
  } catch (error) {
    failure = error;
    if (error instanceof IncompleteCleanupError) {
      incompleteCleanup.push({ stage: "suite", error: error.message });
    }
  } finally {
    if (launchStarted) {
      try {
        await runLauncher({
          launcher: o.launcher,
          verb: "down",
          flags: ["--state", state],
          env: childEnv,
          onExitGroup: (group) => exitedGroups.set("down", group),
        });
      } catch (error) {
        downError = errorText(error);
        incompleteCleanup.push({ stage: "down", error: downError });
        process.stderr.write(`${downError}\n`);
      }
    }
    if (!launchStarted) {
      await lock?.release();
    }
  }
  // An ordinary exit can leave descendants behind. Let down stop them before checking.
  for (const [stage, group] of exitedGroups) {
    if (!isProcessGroupEmpty(group)) {
      incompleteCleanup.push({
        stage,
        error: `Could not confirm cleanup: process group ${group} may still be populated after down.`,
      });
    }
  }
  if (lock?.signal.aborted) {
    failure = lock.signal.reason;
  }
  if (failure !== undefined) {
    rc = exitCodeFor(failure);
  }
  if (interrupted !== undefined) {
    rc = interrupted;
  }
  const cleanupFailed = incompleteCleanup.length > 0;
  if (cleanupFailed) {
    rc = 70;
  }
  let receiptWritten = false;
  try {
    const suiteHead = spawnSync("git", ["-C", dirname(SUITE_CLI), "rev-parse", "HEAD"], { encoding: "utf8" });
    writeFileSync(
      receipt,
      `${JSON.stringify(
        {
          suite: { commit: suiteHead.status === 0 ? suiteHead.stdout.trim() : null },
          launcher: {
            path: o.launcher,
            // What the launcher said about itself. Context, never evidence.
            servingInstance: { origin: "kit-supplied", value: up?.servingInstance ?? null },
            down: downError ? { ok: false, error: downError } : { ok: launchStarted ? true : null },
          },
          kit: {
            unusedParts: unused,
            ignoredLauncherEnv,
            droppedParentEnv,
            adapterModule: adapterModule ?? null,
            statementsSubjectSha256:
              o.statementsDir && existsSync(join(o.statementsDir, "subject.json"))
                ? sha256File(join(o.statementsDir, "subject.json"))
                : null,
          },
          interruptedBySignalCode: interrupted ?? null,
          failure: failure === undefined ? null : errorText(failure),
          ...(cleanupFailed ? { incompleteCleanup } : {}),
          node: process.version,
          exitCode: rc,
        },
        null,
        2
      )}\n`,
      { flush: true }
    );
    receiptWritten = true;
  } catch (error) {
    if (!launchStarted) {
      throw failure ?? error;
    }
    process.stderr.write(`Could not write cleanup receipt ${receipt}: ${errorText(error)}\n`);
    for (const cleanup of incompleteCleanup) {
      process.stderr.write(`${cleanup.stage}: ${cleanup.error}\n`);
    }
    return {
      incompleteCleanup: true,
      incompleteCleanupReason: incompleteCleanup[0]?.stage ?? "unknown",
      rc: CLEANUP_RECEIPT_WRITE_FAILED,
      void: isVoid,
      wallSeconds: Math.round((Date.now() - started) / 1000),
    };
  } finally {
    // Release only after recording the outcome or leaving the prewritten marker in place.
    try {
      if (cleanupMarker && !lock?.signal.aborted) {
        if (receiptWritten && !cleanupFailed) {
          cleanupMarker.clear();
        } else {
          const details = incompleteCleanup.map(({ stage, error }) => `${stage}: ${error}`).join("\n");
          try {
            cleanupMarker.recordIncomplete(details || "unknown: cleanup receipt could not be written.");
          } catch (error) {
            process.stderr.write(`Could not update the pending cleanup marker. ${errorText(error)}\n`);
          }
        }
      }
    } finally {
      await lock?.release();
    }
  }
  if (failure !== undefined) {
    if (!cleanupFailed) {
      throw failure;
    }
    process.stderr.write(`${errorText(failure)}\n`);
  }
  return {
    incompleteCleanup: cleanupFailed,
    incompleteCleanupReason: incompleteCleanup[0]?.stage,
    rc,
    void: isVoid,
    wallSeconds: Math.round((Date.now() - started) / 1000),
  };
}

/** The suite's own CLI as a child, in the suite's directory so no stray pics.yaml or pixit.yaml in the caller's is read. */
function runSuiteChild(
  args: readonly string[],
  env: NodeJS.ProcessEnv,
  out: string,
  abortSignal: AbortSignal,
  onExitGroup: (group: number) => void
): Promise<number> {
  return new Promise<number>((done, reject) => {
    const child = spawn(process.execPath, [...args], {
      cwd: SUITE_ROOT,
      detached: true,
      env,
      stdio: ["ignore", openLog(join(out, "suite.stdout")), openLog(join(out, "suite.stderr"))],
    });
    let stopping = false;
    const stopChild = () => {
      stopping = true;
      stopProcessGroup(child.pid, KILL_GRACE_MS).then(
        () => done(128),
        (error: unknown) => {
          child.unref();
          reject(error);
        }
      );
    };
    if (abortSignal.aborted) {
      stopChild();
    } else {
      abortSignal.addEventListener("abort", stopChild, { once: true });
    }
    child.on("close", (code, signal) => {
      abortSignal.removeEventListener("abort", stopChild);
      if (!stopping) {
        if (child.pid !== undefined) {
          onExitGroup(child.pid);
        }
        done(code ?? (signal ? 128 : 1));
      }
    });
    child.on("error", () => {
      if (!stopping) {
        done(70);
      }
    });
  });
}

const openLog = (path: string) => openSync(path, "w");

function parseRunArgs(argv: readonly string[]) {
  try {
    return parseArgs({
      args: [...argv],
      allowPositionals: true,
      options: {
        launcher: { type: "string" },
        target: { type: "string" },
        out: { type: "string" },
        cases: { type: "string" },
        group: { type: "string" },
        full: { type: "boolean", default: false },
        before: { type: "string" },
        slots: { type: "string" },
        "kit-dir": { type: "string" },
        "statements-dir": { type: "string" },
        "rerun-failed": { type: "string" },
        pics: { type: "string" },
        pixit: { type: "string" },
        "expect-commit": { type: "string" },
        lock: { type: "string" },
        "stagger-ms": { type: "string" },
        "dry-run": { type: "boolean", default: false },
        "allow-unused-kit-files": { type: "boolean", default: false },
        "legacy-adapter-module": { type: "boolean", default: false },
        compare: { type: "boolean", default: false },
        "acknowledge-cleanup": { type: "string" },
        help: { type: "boolean", default: false },
      },
    });
  } catch (error) {
    throw new UsageError(errorText(error));
  }
}

function fileArg(label: string, path: string): string {
  if (!existsSync(path)) {
    throw new UsageError(`No ${label} at ${path}.`);
  }
  return abs(path);
}

const DEFAULT_LOCK = join(
  process.env.XDG_STATE_HOME ?? join(process.env.HOME ?? ".", ".local", "state"),
  "pdpp-conformance",
  "measure.lock"
);

/** Everything that can be refused from the flags alone, refused before any file is made or process started. */
function checkRunFlags(
  v: ReturnType<typeof parseRunArgs>["values"],
  groupFile: string | undefined
): number | undefined {
  if (v.cases && v.group) {
    throw new UsageError("Pass one of --cases and --group.");
  }
  if (v.full && groupFile) {
    throw new UsageError("Pass exactly one of --group FILE and --full.");
  }
  const slots = v.slots === undefined ? undefined : Number(v.slots);
  if (slots !== undefined && !(Number.isInteger(slots) && slots >= 1 && slots <= MAX_SLOTS)) {
    throw new UsageError("--slots must be 1, 2, 3 or 4.");
  }
  if (v["rerun-failed"] && (groupFile || v.full || slots !== undefined)) {
    throw new UsageError(
      "Use --rerun-failed on its own: the suite refuses it with --cases, and a rerun selects its own cases."
    );
  }
  if (v.before && slots === undefined) {
    throw new UsageError("--before gives case ids and durations to --slots; it needs --slots.");
  }
  if (slots !== undefined && !(v.full || groupFile)) {
    throw new UsageError("--slots needs --group FILE or --full.");
  }
  if (slots !== undefined && v.full && !v.before) {
    throw new UsageError("--full --slots needs --before: the case ids come from its run.");
  }
  if (v["stagger-ms"] !== undefined && slots === undefined) {
    throw new UsageError("--stagger-ms needs --slots.");
  }
  if (v["stagger-ms"] !== undefined && !(Number.isInteger(Number(v["stagger-ms"])) && Number(v["stagger-ms"]) >= 0)) {
    throw new UsageError("--stagger-ms must be a whole number of milliseconds, 0 or more.");
  }
  return slots;
}

function compareCommand(positionals: readonly string[]): number {
  const [a, b] = positionals;
  if (!(a && b) || positionals.length !== 2) {
    throw new UsageError("--compare needs two run directories.");
  }
  const { differences, compared } = compareRuns(a, b);
  for (const d of differences) {
    process.stdout.write(`${d.view} ${d.id}: ${d.before} -> ${d.after}\n`);
  }
  process.stdout.write(`${differences.length} difference(s) across ${compared.join(" and ")}.\n`);
  return differences.length === 0 ? 0 : 1;
}

async function runCommand(argv: readonly string[]): Promise<number> {
  const { values: v, positionals } = parseRunArgs(argv);
  if (v.help) {
    process.stdout.write(RUN_USAGE);
    return 0;
  }
  const lockPath = abs(v.lock ?? process.env.PDPP_MEASURE_LOCK ?? DEFAULT_LOCK);
  if (v["acknowledge-cleanup"] !== undefined) {
    const mixed = Object.entries(v).some(
      ([name, value]) => name !== "acknowledge-cleanup" && name !== "lock" && value !== undefined && value !== false
    );
    if (mixed || positionals.length > 0 || !v["acknowledge-cleanup"]) {
      throw new UsageError("--acknowledge-cleanup needs a receipt path and accepts only --lock.");
    }
    const receipt = abs(v["acknowledge-cleanup"]);
    await acknowledgeCleanup(lockPath, receipt);
    process.stdout.write(`Acknowledged cleanup for ${receipt} at ${lockPath}.\n`);
    return 0;
  }
  if (v.compare) {
    const mixed = Object.entries(v)
      .filter(([name, value]) => name !== "compare" && value !== undefined && value !== false)
      .map(([name]) => `--${name}`);
    if (mixed.length) {
      throw new UsageError(`--compare cannot be used with ${mixed.join(", ")}.`);
    }
    return compareCommand(positionals);
  }
  if (positionals.length > 0) {
    throw new UsageError(`Unexpected argument ${positionals[0]}.`);
  }
  if (!(v.launcher && v.target && v.out)) {
    throw new UsageError("run needs --launcher, --target and --out.");
  }
  const groupFile = v.cases ?? v.group;
  const slots = checkRunFlags(v, groupFile);
  const launcher = fileArg("launcher", v.launcher);
  const targetPath = fileArg("target.json", v.target);
  const kitDir = abs(v["kit-dir"] ?? dirname(targetPath));
  const statementsDir = v["statements-dir"] ? abs(v["statements-dir"]) : undefined;
  for (const f of statementsDir ? ["statements.json", "trust-root.json", "subject.json"] : []) {
    fileArg(f, join(statementsDir as string, f));
  }
  const pics = v.pics ? fileArg("pics file", v.pics) : undefined;
  const pixit = v.pixit ? fileArg("pixit file", v.pixit) : undefined;
  const rerun = v["rerun-failed"] ? fileArg("rerun pack", v["rerun-failed"]) : undefined;
  const group = groupFile ? fileArg("group file", groupFile) : undefined;
  const before = readResults(v.before);
  checkKit(targetPath, kitDir);
  testHookGuard(kitDir);
  const common = {
    allowUnused: v["allow-unused-kit-files"],
    env: process.env,
    kitDir,
    launcher,
    legacyAdapterModule: v["legacy-adapter-module"],
    targetPath,
    ...(v["expect-commit"] ? { expectCommit: v["expect-commit"] } : {}),
    ...(pics ? { pics } : {}),
    ...(pixit ? { pixit } : {}),
    ...(rerun ? { rerun } : {}),
    ...(statementsDir ? { statementsDir } : {}),
  } as const;

  if (slots === undefined) {
    if (v["dry-run"]) {
      process.stdout.write(
        `Dry run: nothing started; would run ${group ?? (v.full ? "the whole suite" : "the whole suite")} through ${launcher}.\n`
      );
      return 0;
    }
    const out = emptyDir(v.out);
    const result = await runPart({
      ...common,
      out,
      lock: lockPath,
      ...(group ? { cases: group } : {}),
    });
    process.stderr.write(`Reports in ${out} (exit ${result.rc})\n`);
    if (result.rc === CLEANUP_RECEIPT_WRITE_FAILED || result.incompleteCleanup) {
      return result.rc;
    }
    return interrupted ?? (result.void ? 65 : result.rc);
  }

  const ids = v.full ? fullGroupFrom(before?.value) : parseGroupText(readFileSync(group as string, "utf8"));
  const { parts, loadMs } = splitGroup(ids, slots, before?.value);
  parts.forEach((part, j) => {
    process.stdout.write(`slot-${j}: ${part.length} cases, expected ${Math.round((loadMs[j] ?? 0) / 1000)} s\n`);
    if (v["dry-run"] && part.length > 0) {
      process.stdout.write(`${part.join("\n")}\n`);
    }
  });
  if (v["dry-run"]) {
    process.stdout.write("Dry run: nothing started.\n");
    return 0;
  }
  const out = emptyDir(v.out);
  mkdirSync(join(out, "groups"), { recursive: true });
  mkdirSync(join(out, "logs"), { recursive: true });
  parts.forEach((part, j) => {
    writeFileSync(join(out, "groups", `slot-${j}.txt`), `${part.join("\n")}\n`);
  });
  const stagger = v["stagger-ms"] === undefined ? 3000 : Number(v["stagger-ms"]);
  const started = Date.now();
  const running: Promise<PartResult>[] = [];
  for (let j = 0; j < slots; j++) {
    if (abortCtl.signal.aborted) {
      break;
    }
    running.push(
      runPart({
        ...common,
        out: join(out, `slot-${j}`),
        cases: join(out, "groups", `slot-${j}.txt`),
        // Keep slot locks outside --out so a retry in a fresh directory still sees pending cleanup.
        lock: `${lockPath}.slot-${j}`,
        slot: { index: j, count: slots },
      }).catch((error: unknown): PartResult => {
        try {
          writeFileSync(join(out, "logs", `slot-${j}.log`), `${errorText(error)}\n`);
        } catch (logError) {
          process.stderr.write(`Could not write slot-${j} log: ${errorText(logError)}\n${errorText(error)}\n`);
        }
        if (error instanceof LockLostError) {
          process.stderr.write(`${error.message}\n`);
          return { rc: 75, void: false, wallSeconds: 0, lockLost: true };
        }
        return { rc: exitCodeFor(error), void: false, wallSeconds: 0 };
      })
    );
    // Spread the starts: the parts share the launcher's checkouts and caches.
    if (j + 1 < slots && stagger > 0) {
      await sleepUnlessAborted(stagger);
    }
  }
  const results = await Promise.all(running);
  const wall = Math.round((Date.now() - started) / 1000);
  const cleanupExit = results.some((result) => result.rc === CLEANUP_RECEIPT_WRITE_FAILED)
    ? CLEANUP_RECEIPT_WRITE_FAILED
    : results.some((result) => result.incompleteCleanup)
      ? 70
      : undefined;
  try {
    const joined = joinSlots(out, parts, results, wall, before?.value, slots);
    return cleanupExit ?? interrupted ?? (results.some((result) => result.lockLost) ? 75 : joined);
  } catch (error) {
    if (cleanupExit === undefined) {
      throw error;
    }
    process.stderr.write(`Could not write measurement summary: ${errorText(error)}\n`);
    return cleanupExit;
  }
}

function sleepUnlessAborted(ms: number): Promise<void> {
  return new Promise((resolveSleep) => {
    const timer = setTimeout(resolveSleep, ms);
    abortCtl.signal.addEventListener(
      "abort",
      () => {
        clearTimeout(timer);
        resolveSleep();
      },
      { once: true }
    );
  });
}

/** The exit code a failure of a part or of the command ends in. */
function exitCodeFor(error: unknown): number {
  if (error instanceof SetupError) {
    return error.code;
  }
  if (
    error instanceof LockBusyError ||
    error instanceof LockCleanupPendingError ||
    error instanceof LockLostError ||
    error instanceof CleanupAcknowledgementError
  ) {
    return 75;
  }
  if (error instanceof LauncherError) {
    return 70;
  }
  if (
    error instanceof UsageError ||
    error instanceof KitFileError ||
    error instanceof PinError ||
    error instanceof CompareError ||
    error instanceof RangeError
  ) {
    return 64;
  }
  return 70;
}

const FINISHED = new Set(["pass", "fail", "warning", "not-applicable"]);
const UNFINISHED = new Set(["not-run", "inconclusive", "error"]);
const outcomeOf = (view: string | undefined) => view?.split(/[ |[]/u)[0] ?? null;
const reasonOf = (view: string | undefined) => /\[([^,\]]*)/u.exec(view ?? "")?.[1] ?? null;

/** measure-par.sh's join: every slot's tests in one summary, a failed slot recorded and never hidden. */
function joinSlots(
  out: string,
  parts: readonly (readonly string[])[],
  results: readonly PartResult[],
  wall: number,
  before?: PriorResults,
  slotCount = results.length
): number {
  const beforeView = before ? caseView(before) : undefined;
  const tests: { id: string; before: string | null; after: string | null; reason: string | null }[] = [];
  let anyVoid = false;
  let anyFailed = false;
  let toFinished = 0;
  let toUnfinished = 0;
  const slotInfo = results.map((r, j) => {
    const resultsPath = join(out, `slot-${j}`, "evidence", "private", "results.json");
    const view = existsSync(resultsPath) ? caseView(JSON.parse(readFileSync(resultsPath, "utf8"))) : undefined;
    anyVoid ||= r.void;
    const failed = view === undefined || ![0, 1, 2].includes(r.rc);
    anyFailed ||= failed;
    for (const id of parts[j] ?? []) {
      const b = outcomeOf(beforeView?.get(id));
      const afterRaw = view?.get(id);
      const a = outcomeOf(afterRaw);
      const reason = reasonOf(afterRaw) ?? (view ? null : `slot-${j} failed (exit ${r.rc})`);
      tests.push({ id, before: b, after: a, reason });
      if (b && a && UNFINISHED.has(b) && FINISHED.has(a)) {
        toFinished++;
      }
      if (b && a && FINISHED.has(b) && UNFINISHED.has(a)) {
        toUnfinished++;
      }
    }
    return {
      slot: j,
      exitCode: r.rc,
      void: r.void,
      failed,
      incompleteCleanup: r.incompleteCleanup ?? false,
      incompleteCleanupReason: r.incompleteCleanupReason,
      cases: parts[j]?.length ?? 0,
      wallSeconds: r.wallSeconds,
    };
  });
  for (const t of tests) {
    process.stdout.write(`${t.id}  ${t.before ?? "-"} -> ${t.after ?? "missing"}  ${t.reason ?? "-"}\n`);
  }
  if (before) {
    process.stdout.write(`unfinished -> finished: ${toFinished}\nfinished -> unfinished: ${toUnfinished}\n`);
  }
  slotInfo.forEach((s) =>
    process.stdout.write(
      `slot-${s.slot}: exit ${s.exitCode}, ${s.wallSeconds} s${s.void ? " VOID" : ""}${s.failed ? " FAILED" : ""}\n`
    )
  );
  process.stdout.write(`wall ${wall} s with ${slotCount} slots${anyVoid ? "; VOID" : ""}\n`);
  writeFileSync(
    join(out, "measure.json"),
    `${JSON.stringify({ void: anyVoid, failed: anyFailed, incompleteCleanup: slotInfo.some((slot) => slot.incompleteCleanup), slots: slotInfo, wallSeconds: wall, movedToFinished: before ? toFinished : null, movedToUnfinished: before ? toUnfinished : null, tests }, null, 2)}\n`
  );
  return anyVoid ? 65 : anyFailed ? 70 : 0;
}

function fetchCommand(argv: readonly string[]): number {
  const { values } = parseArgs({ args: [...argv], options: { pin: { type: "string" }, cache: { type: "string" } } });
  if (!values.pin) {
    throw new UsageError("fetch needs --pin suite.env.");
  }
  const cache =
    values.cache ??
    process.env.PDPP_SUITE_CACHE ??
    join(process.env.XDG_CACHE_HOME ?? join(process.env.HOME ?? ".", ".cache"), "pdpp-conformance");
  process.stdout.write(`${fetchSuite(abs(values.pin), abs(cache))}\n`);
  return 0;
}

function pinCommand(argv: readonly string[]): number {
  const { values, positionals } = parseArgs({
    args: [...argv],
    allowPositionals: true,
    options: { pin: { type: "string" } },
  });
  const commit = positionals[0];
  if (!commit || positionals.length !== 1) {
    throw new UsageError("pin needs one 40-hex commit.");
  }
  process.stdout.write(`${movePin(commit, abs(values.pin ?? "suite.env"))}\n`);
  return 0;
}

const SUBCOMMANDS = new Set(["run", "fetch", "pin"]);
export const isKitCommand = (name: string | undefined): boolean => name !== undefined && SUBCOMMANDS.has(name);

export async function runKitCommand(argv: readonly string[]): Promise<number> {
  const [name, ...rest] = argv;
  abortCtl = new AbortController();
  interrupted = undefined;
  // A signal stops new work and ends the running child; each part's `finally` then runs the launcher's `down`.
  const handlers = (Object.keys(SIGNAL_CODES) as (keyof typeof SIGNAL_CODES)[]).map((signal) => {
    const handler = () => {
      if (interrupted === undefined) {
        interrupted = SIGNAL_CODES[signal];
        abortCtl.abort();
      }
    };
    process.on(signal, handler);
    return [signal, handler] as const;
  });
  try {
    if (name === "fetch") {
      return fetchCommand(rest);
    }
    if (name === "pin") {
      return pinCommand(rest);
    }
    return await runCommand(rest);
  } catch (error) {
    if (interrupted !== undefined && !(error instanceof UsageError)) {
      process.stderr.write(`${errorText(error)}\n`);
      return interrupted;
    }
    const code = exitCodeFor(error);
    if (error instanceof Error && code !== 70) {
      process.stderr.write(`${error.message}\n${error instanceof UsageError ? RUN_USAGE : ""}`);
      return code;
    }
    if (error instanceof SetupError || error instanceof LauncherError) {
      process.stderr.write(`${error.message}\n`);
      return code;
    }
    throw error;
  } finally {
    for (const [signal, handler] of handlers) {
      process.off(signal, handler);
    }
  }
}
