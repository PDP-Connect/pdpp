// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// `pdpp-conformance run | fetch | pin`: the run CLI of the thin kit (ADAPTER-MIGRATION.md block B1). It replaces a
// product kit's run.sh, measure.sh, measure-par.sh, scripts/suite.sh and scripts/move-pin.sh with one command.
//
//   run --launcher EXE --target target.json --out DIR [--cases FILE | --group FILE | --full --before DIR]
//       [--slots K] [--kit-dir DIR] [--statements-dir DIR] [--rerun-failed PACK] [--pics FILE] [--before DIR]
//       [--expect-commit SHA] [--lock FILE] [--stagger-ms N] [--dry-run] [--allow-missing-answers]
//   run --compare A B
//   fetch --pin suite.env [--cache DIR]
//   pin COMMIT [--pin suite.env]
//
// What `run` does for one part, in run.sh's order: check every kit file against its schema; `up` the launcher; run
// the suite's own CLI against the target with the launcher's environment; always `down` the launcher, also on a
// signal; write provenance. Exit codes: the suite's (0 complete, 1 a failure, 2 incomplete evidence), 64 usage or a
// malformed kit file, 65 void, 66 test hook in the source, 70 setup failure, 75 lock held.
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

import type { ChildProcess } from "node:child_process";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, openSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { CompareError, caseView, compareRuns } from "../kit/compare.ts";
import { LauncherError, runLauncher } from "../kit/launcher.ts";
import { acquireLock, LockBusyError } from "../kit/lock.ts";
import { fetchSuite, movePin, PinError } from "../kit/pin.ts";
import { KitFileError } from "../kit/schemas.ts";
import type { PriorResults } from "../kit/shard.ts";
import { fullGroupFrom, MAX_SLOTS, parseGroupText, splitGroup } from "../kit/shard.ts";
import { envNamesOf, loadKitTarget, readKitJson } from "../kit/target-config.ts";

const SUITE_CLI = fileURLToPath(new URL("../cli.ts", import.meta.url));
const CONTROL_HEADER = "x-pdpp-conformance-control";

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
        [--cases FILE | --group FILE | --full --before DIR] [--slots K (1-${MAX_SLOTS})] [--before DIR]
        [--kit-dir DIR] [--statements-dir DIR] [--rerun-failed PACK] [--pics FILE]
        [--expect-commit SHA] [--lock FILE] [--stagger-ms N] [--dry-run]
  pdpp-conformance run --compare A B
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
  readonly cases?: string;
  readonly env: NodeJS.ProcessEnv;
  readonly expectCommit?: string;
  readonly kitDir: string;
  readonly launcher: string;
  readonly lock?: string;
  readonly out: string;
  readonly pics?: string;
  readonly rerun?: string;
  readonly slot?: { readonly index: number; readonly count: number };
  readonly statementsDir?: string;
  readonly targetPath: string;
}

interface PartResult {
  readonly rc: number;
  readonly void: boolean;
  readonly wallSeconds: number;
}

const live = new Set<ChildProcess>();

/** One part: up, the suite, down. Mirrors run.sh with measure.sh's lock and void check. */
async function runPart(o: PartOptions): Promise<PartResult> {
  const started = Date.now();
  mkdirSync(o.out, { recursive: true });
  const release = o.lock ? acquireLock(o.lock, o.cases ?? "full") : () => undefined;
  const state = join(o.out, "state");
  mkdirSync(state, { recursive: true });
  const { answers } = checkKit(o.targetPath, o.kitDir);
  const upFlags = ["--state", state];
  if (answers && "lifetimes" in answers) {
    const file = join(o.out, "lifetimes.json");
    writeFileSync(file, `${JSON.stringify(answers.lifetimes)}\n`);
    upFlags.push("--lifetimes", file);
  }
  const slotEnv: NodeJS.ProcessEnv = o.slot
    ? { PDPP_CONFORMANCE_SLOT: String(o.slot.index), PDPP_CONFORMANCE_SLOTS: String(o.slot.count) }
    : {};
  const launcherEnv = { ...o.env, ...slotEnv };
  let up: Record<string, unknown> | undefined;
  let rc = 0;
  let isVoid = false;
  let stopping = false;
  const stop = async () => {
    if (stopping) {
      return;
    }
    stopping = true;
    try {
      await runLauncher({ launcher: o.launcher, verb: "down", flags: ["--state", state], env: launcherEnv });
    } catch (error) {
      process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    }
    release();
  };
  try {
    try {
      up = await runLauncher({ launcher: o.launcher, verb: "up", flags: upFlags, env: launcherEnv });
    } catch (error) {
      // Not run, naming the missing operation: no case ran because the launch ended before the deployment was ready.
      const message = `Not run: no case could run because the launcher's \`up\` did not complete. ${error instanceof Error ? error.message : String(error)}`;
      writeFileSync(join(o.out, "launch-failed.txt"), `${message}\n`);
      throw new SetupError(message);
    }
    const upEnv = (up.env ?? {}) as Record<string, string>;
    const missing = envNamesOf(loadKitTarget(o.targetPath)).filter((n) => !{ ...process.env, ...upEnv }[n]);
    if (missing.length > 0) {
      throw new SetupError(
        `target.json needs ${missing.join(", ")}; neither the environment nor the launcher's \`up\` has them.`
      );
    }
    const env: NodeJS.ProcessEnv = { ...o.env, ...slotEnv, ...upEnv };
    const args = [
      ...process.execArgv,
      SUITE_CLI,
      "--target",
      o.targetPath,
      ...(o.pics ? ["--pics", o.pics] : []),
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
    rc = await new Promise<number>((done) => {
      const child = spawn(process.execPath, args, {
        env,
        stdio: ["ignore", openLog(join(o.out, "suite.stdout")), openLog(join(o.out, "suite.stderr"))],
      });
      live.add(child);
      child.on("close", (code, signal) => {
        live.delete(child);
        done(code ?? (signal ? 128 : 1));
      });
      child.on("error", () => done(70));
    });
    const serving = (up.servingInstance ?? null) as { commit?: unknown } | null;
    if (o.expectCommit && serving?.commit !== o.expectCommit) {
      isVoid = true;
      process.stderr.write(`VOID: built ${String(serving?.commit ?? "nothing")}, expected ${o.expectCommit}\n`);
    }
  } finally {
    await stop();
  }
  const suiteHead = spawnSync("git", ["-C", dirname(SUITE_CLI), "rev-parse", "HEAD"], { encoding: "utf8" });
  writeFileSync(
    join(o.out, "provenance.json"),
    `${JSON.stringify(
      {
        suite: { commit: suiteHead.status === 0 ? suiteHead.stdout.trim() : null },
        launcher: { path: o.launcher, servingInstance: up?.servingInstance ?? null },
        node: process.version,
        exitCode: rc,
      },
      null,
      2
    )}\n`
  );
  return { rc, void: isVoid, wallSeconds: Math.round((Date.now() - started) / 1000) };
}

const openLog = (path: string) => openSync(path, "w");

function parseRunArgs(argv: readonly string[]) {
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
      "expect-commit": { type: "string" },
      lock: { type: "string" },
      "stagger-ms": { type: "string" },
      "dry-run": { type: "boolean", default: false },
      compare: { type: "boolean", default: false },
      help: { type: "boolean", default: false },
    },
  });
}

function fileArg(label: string, path: string): string {
  if (!existsSync(path)) {
    throw new UsageError(`No ${label} at ${path}.`);
  }
  return abs(path);
}

async function runCommand(argv: readonly string[]): Promise<number> {
  const { values: v, positionals } = parseRunArgs(argv);
  if (v.help) {
    process.stdout.write(RUN_USAGE);
    return 0;
  }
  if (v.compare) {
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
  if (positionals.length > 0) {
    throw new UsageError(`Unexpected argument ${positionals[0]}.`);
  }
  if (!(v.launcher && v.target && v.out)) {
    throw new UsageError("run needs --launcher, --target and --out.");
  }
  const groupFile = v.cases ?? v.group;
  if (v.cases && v.group) {
    throw new UsageError("Pass one of --cases and --group.");
  }
  if (v.full && groupFile) {
    throw new UsageError("Pass exactly one of --group FILE and --full.");
  }
  const launcher = fileArg("launcher", v.launcher);
  const targetPath = fileArg("target.json", v.target);
  const kitDir = abs(v["kit-dir"] ?? dirname(targetPath));
  const statementsDir = v["statements-dir"] ? abs(v["statements-dir"]) : undefined;
  for (const f of statementsDir ? ["statements.json", "trust-root.json", "subject.json"] : []) {
    if (!existsSync(join(statementsDir as string, f))) {
      throw new UsageError(`No ${f} in ${statementsDir}.`);
    }
  }
  const slots = v.slots === undefined ? undefined : Number(v.slots);
  if (slots !== undefined && !(Number.isInteger(slots) && slots >= 1 && slots <= MAX_SLOTS)) {
    throw new UsageError("--slots must be 1, 2, 3 or 4.");
  }
  const before = readResults(v.before);
  if (v.full && !before) {
    throw new UsageError("--full needs --before: the case ids come from its run.");
  }
  if (slots !== undefined && !v.full && !groupFile) {
    throw new UsageError("--slots needs --group FILE or --full.");
  }
  checkKit(targetPath, kitDir);
  testHookGuard(kitDir);
  const out = emptyDir(v.out);
  const common = {
    env: process.env,
    kitDir,
    launcher,
    targetPath,
    ...(v["expect-commit"] ? { expectCommit: v["expect-commit"] } : {}),
    ...(v.pics ? { pics: abs(v.pics) } : {}),
    ...(v["rerun-failed"] ? { rerun: abs(v["rerun-failed"]) } : {}),
    ...(statementsDir ? { statementsDir } : {}),
  } as const;

  if (slots === undefined) {
    const result = await runPart({
      ...common,
      out,
      ...(groupFile ? { cases: fileArg("group file", groupFile) } : {}),
      ...(v.lock ? { lock: abs(v.lock) } : {}),
    });
    process.stderr.write(`Reports in ${out} (exit ${result.rc})\n`);
    return result.void ? 65 : result.rc;
  }

  const ids = v.full
    ? fullGroupFrom(before?.value)
    : parseGroupText(readFileSync(fileArg("group file", groupFile as string), "utf8"));
  const { parts, loadMs } = splitGroup(ids, slots, before?.value);
  mkdirSync(join(out, "groups"), { recursive: true });
  mkdirSync(join(out, "logs"), { recursive: true });
  parts.forEach((part, j) => {
    writeFileSync(join(out, "groups", `slot-${j}.txt`), `${part.join("\n")}\n`);
    process.stdout.write(`slot-${j}: ${part.length} cases, expected ${Math.round((loadMs[j] ?? 0) / 1000)} s\n`);
  });
  if (v["dry-run"]) {
    process.stdout.write(`Dry run: nothing started; split in ${out}/groups.\n`);
    return 0;
  }
  const stagger = v["stagger-ms"] === undefined ? 3000 : Number(v["stagger-ms"]);
  const started = Date.now();
  const running: Promise<PartResult>[] = [];
  for (let j = 0; j < slots; j++) {
    running.push(
      runPart({
        ...common,
        out: join(out, `slot-${j}`),
        cases: join(out, "groups", `slot-${j}.txt`),
        lock: join(out, "state", `slot-${j}.lock`),
        slot: { index: j, count: slots },
      }).catch((error: unknown): PartResult => {
        writeFileSync(
          join(out, "logs", `slot-${j}.log`),
          `${error instanceof Error ? error.message : String(error)}\n`
        );
        return { rc: error instanceof SetupError ? error.code : 70, void: false, wallSeconds: 0 };
      })
    );
    // Spread the starts: the parts share the launcher's checkouts and caches.
    if (j + 1 < slots && stagger > 0) {
      await new Promise((r) => setTimeout(r, stagger));
    }
  }
  const results = await Promise.all(running);
  const wall = Math.round((Date.now() - started) / 1000);
  return joinSlots(out, parts, results, wall, before?.value);
}

const FINISHED = new Set(["pass", "fail", "warning", "not-applicable"]);
const UNFINISHED = new Set(["not-run", "inconclusive", "error"]);

/** measure-par.sh's join: every slot's tests in one summary, a failed slot recorded and never hidden. */
function joinSlots(
  out: string,
  parts: readonly (readonly string[])[],
  results: readonly PartResult[],
  wall: number,
  before?: PriorResults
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
      const b = beforeView?.get(id)?.split(" ")[0] ?? null;
      const afterRaw = view?.get(id);
      const a = afterRaw?.split(" ")[0] ?? null;
      const reason = afterRaw?.split(" ")[1] ?? (view ? null : `slot-${j} failed (exit ${r.rc})`);
      tests.push({ id, before: b, after: a, reason });
      if (b && a && UNFINISHED.has(b) && FINISHED.has(a)) {
        toFinished++;
      }
      if (b && a && FINISHED.has(b) && UNFINISHED.has(a)) {
        toUnfinished++;
      }
    }
    return { slot: j, exitCode: r.rc, void: r.void, failed, cases: parts[j]?.length ?? 0, wallSeconds: r.wallSeconds };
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
  process.stdout.write(`wall ${wall} s with ${results.length} slots${anyVoid ? "; VOID" : ""}\n`);
  writeFileSync(
    join(out, "measure.json"),
    `${JSON.stringify({ void: anyVoid, failed: anyFailed, slots: slotInfo, wallSeconds: wall, movedToFinished: before ? toFinished : null, movedToUnfinished: before ? toUnfinished : null, tests }, null, 2)}\n`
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
  const onSignal = (code: number) => () => {
    for (const child of live) {
      child.kill("SIGTERM");
    }
    // The launcher's `down` runs in each part's `finally` as the child ends.
    setTimeout(() => process.exit(code), 60_000).unref();
  };
  process.once("SIGINT", onSignal(130));
  process.once("SIGTERM", onSignal(143));
  try {
    if (name === "fetch") {
      return fetchCommand(rest);
    }
    if (name === "pin") {
      return pinCommand(rest);
    }
    return await runCommand(rest);
  } catch (error) {
    if (error instanceof SetupError) {
      process.stderr.write(`${error.message}\n`);
      return error.code;
    }
    if (error instanceof LockBusyError) {
      process.stderr.write(`${error.message}\n`);
      return 75;
    }
    if (
      error instanceof UsageError ||
      error instanceof KitFileError ||
      error instanceof PinError ||
      error instanceof CompareError ||
      error instanceof RangeError ||
      error instanceof LauncherError
    ) {
      process.stderr.write(`${error.message}\n${error instanceof UsageError ? RUN_USAGE : ""}`);
      return error instanceof LauncherError ? 70 : 64;
    }
    throw error;
  }
}
