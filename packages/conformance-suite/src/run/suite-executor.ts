// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The `suite` executor: the suite's own command line (src/cli.ts) against a target, in a child process of its own. The
// target receives the running product through PDPP_RUN_CONTEXT, a private JSON file with the addresses and the values the
// launcher gave. For a version 3 kit with no `--target`, the target is the suite's own (src/targets/kit-target.ts), built
// from the declaration and parameters intake checked, handed over in PDPP_RUN_KIT. `--target` still overrides it.

import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { closeSync, constants, existsSync, fstatSync, mkdirSync, openSync, readdirSync, readFileSync, lstatSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import type { Executor, ExecContext, ExecResult } from "./executor.ts";
import { readSuiteRevision } from "../suite-revision.ts";
import { checkAssessment } from "./assessment-check.ts";
import { launcherEnv } from "./launcher.ts";
import { RUN_DEADLINE_VARIABLE } from "../harness/case-time-limit.ts";
import { CASE_CHANNEL_VARIABLE, openCaseChannel } from "./case-channel.ts";
import { DOCUMENT_HOST_ENV } from "./flip-hosted-document-host.ts";
import { writePrivate } from "./output.ts";
import { executeEndingInventoryTest } from "./ending-inventory-test.ts";
import { statementScreening } from "./subject-pins.ts";
import type { SubjectPins } from "../report/subject.ts";
import type { FailureKind, RecordRow } from "./result-folder.ts";

const SUITE_DIR = new URL("../../", import.meta.url).pathname;
const V3 = "pdpp-conformance-controls/3";
/** The families the suite builds from a kit itself; the generic target has no other way to get them. */
const SUITE_BUILT = { PDPP_CONFORMANCE_SUITE_AUTHORIZATION: "suite", PDPP_CONFORMANCE_SUITE_RESOURCES: "suite", PDPP_CONFORMANCE_SUITE_TOKENS: "suite" };

/**
 * The checkout the kit folder sits in: the nearest folder upward with a `.git` entry, read without running anything in
 * the product's checkout. A kit outside any checkout is its own root.
 */
export function productRootOf(kitDir: string): string {
  for (let dir = kitDir; ; dir = dirname(dir)) {
    if (existsSync(join(dir, ".git"))) return dir;
    if (dirname(dir) === dir) return kitDir;
  }
}
const GRACE_MS = 5000;

export interface SuiteExecutorOptions {
  /** Extra arguments for the suite's command line, after the ones this executor sets. */
  readonly extraArgs: readonly string[];
  readonly suiteDir?: string;
  /** A folder `sign-statements` wrote (statements.json, trust-root.json, subject.json): screened when signed for this run's pins. */
  readonly statementsDir?: string;
  /** A module path or a JSON target config, as the suite's `--target` takes. Absent: the suite's own target for a /3 kit. */
  readonly target?: string;
}

/** Options the executor sets itself. An extra argument may not set them again: the last one would win. */
const OWN_OPTIONS = ["--target", "--assessment-json", "--assessment-markdown", "--evidence-pack", "--json", "--cases", "--quiet"];

/** The first extra argument that names an option the executor owns, or undefined. */
export function ownedOption(extraArgs: readonly string[]): string | undefined {
  return extraArgs.find((arg) => OWN_OPTIONS.some((name) => arg === name || arg.startsWith(`${name}=`)));
}

export function suiteExecutor(options: SuiteExecutorOptions): Executor {
  const owned = ownedOption(options.extraArgs);
  if (owned) {
    throw new Error(`--suite-arg ${owned} is refused: the run command sets that option itself, and the result folder is read from the files it names`);
  }
  return {
    name: "suite",
    async run(context: ExecContext): Promise<ExecResult> {
      if (context.skip.length > 0) {
        // The suite's command line has no --skip; running everything and calling it a partial run would be a false claim.
        const reason = "the suite executor cannot skip records: its command line has --cases but no --skip. Use --select.";
        return { exit: 2, rows: [], notes: [reason], failed: reason };
      }
      const suiteDir = options.suiteDir ?? SUITE_DIR;
      // The child writes where the product's own processes have no reason to look: a folder of the private fence, under
      // names made for this run only. What it wrote is read once, checked, and the checked content is what is published.
      const work = join(context.privateDir, `suite-${randomBytes(8).toString("hex")}`);
      mkdirSync(work, { mode: 0o700 });
      const assessment = join(work, `${randomBytes(8).toString("hex")}.json`);
      const markdown = join(work, `${randomBytes(8).toString("hex")}.md`);
      const evidence = join(work, `${randomBytes(8).toString("hex")}-evidence`);
      const notes: string[] = [];
      // Signed statements are screened only against the pins this run computed (subject-pins.ts), and only for the kit target,
      // which records the signed subject as the run's subject.
      const screening = options.statementsDir === undefined ? undefined : statementScreening(options.statementsDir, context.subjectPins);
      if (screening) notes.push(...screening.notes);
      if (screening && screening.args.length > 0 && options.target !== undefined) {
        notes.push("--statements-dir applies to the suite's own target built from a version 3 kit, not to --target: no signed statement was screened");
      }
      const screenArgs = options.target === undefined ? (screening?.args ?? []) : [];
      const own = options.target === undefined ? handOverKit(context, work, suiteDir, screening?.subject) : undefined;
      if (own && "failed" in own) {
        return { exit: 2, rows: [], notes: [own.failed], failed: own.failed };
      }
      const target = own?.target ?? (options.target as string);
      // The case-run budget starts when the child is ready to be spawned, not when creating its channel.
      const args = [
        "--import", "tsx", "--import", join(suiteDir, "scratch/fetchlog.mjs"), join(suiteDir, "src/cli.ts"),
        ...options.extraArgs,
        ...screenArgs,
        "--target", target,
        "--assessment-json", assessment,
        "--assessment-markdown", markdown,
        "--evidence-pack", evidence,
        "--quiet",
        ...(context.select.length > 0 ? ["--cases", context.select.join(",")] : []),
      ];
      // How a case asks the run to crash, restart, copy state, move the clock or start a second instance (case-channel.ts).
      const channel = await openCaseChannel(context, work);
      const stdout = openSync(join(work, "suite.stdout"), "w");
      const stderr = openSync(join(work, "suite.stderr"), "w");
      const startedAt = Date.now();
      const child = spawn(process.execPath, args, {
        cwd: suiteDir,
        detached: true,
        env: {
          // The runner's own credentials stay in the runner; the child gets the same short list a launcher gets.
          ...launcherEnv(process.env, context.passEnv),
          PDPP_RUN_CONTEXT: context.instance().contextFile,
          PDPP_RUN_ID: context.runId,
          PDPP_RUN_TOKEN: context.token,
          ...own?.env,
          [CASE_CHANNEL_VARIABLE]: channel.address,
          ...suiteChildSettings(process.env),
          ...runDeadlineSetting(context.caseTimeoutMs, startedAt),
        },
        stdio: ["ignore", stdout, stderr],
      });
      if (child.pid) {
        context.protect(child.pid);
      }
      const stop = (note: string) => {
        notes.push(note);
        killGroup("SIGTERM");
        setTimeout(() => killGroup("SIGKILL"), GRACE_MS).unref();
      };
      const killGroup = (signal: NodeJS.Signals) => {
        // Never a group of 0 or 1: those name the caller's own group or every process.
        if (!child.pid || child.pid <= 1) {
          return;
        }
        try {
          process.kill(-child.pid, signal);
        } catch {
          // Gone.
        }
      };
      const onAbort = () => stop("the suite's command line was stopped because the run was told to stop");
      context.signal.addEventListener("abort", onAbort, { once: true });
      let childFailure: FailureKind | undefined;
      const timer = context.caseTimeoutMs
        ? setTimeout(() => {
            childFailure = "run-deadline";
            stop(`the suite's command line did not finish within ${context.caseTimeoutMs} ms and was stopped`);
          }, Math.max(0, context.caseTimeoutMs - (Date.now() - startedAt)))
        : undefined;
      let code: number;
      try {
        const settled = new Promise<number>((resolve) => {
          child.once("error", (error) => {
            notes.push(`could not start the suite's command line: ${error.message}`);
            childFailure = "suite-spawn";
            resolve(70);
          });
          child.once("exit", (exit, signal) => {
            if (signal) childFailure ??= "suite-signalled";
            else if (exit === null || exit >= 64) childFailure ??= "suite-exit";
            resolve(exit ?? (signal ? 128 : 70));
          });
        });
        if (context.signal.aborted) onAbort();
        code = await settled;
      } finally {
        clearTimeout(timer);
        context.signal.removeEventListener("abort", onAbort);
        closeSync(stdout);
        closeSync(stderr);
        await channel.close();
      }
      // What the child printed and wrote is published through the run's own writer, which hides secrets as it writes.
      const published = publishChildFiles(context, work, evidence);
      notes.push(...published.notes);
      const refused = channel.refusal();
      if (refused) {
        // Section 4.8: a clock move the product did not make refuses the run, whichever side asked for it.
        const reason = `a case asked the run to move the product's clock, and the run refused it: ${refused}`;
        notes.push(reason);
        return { exit: 70, rows: [], notes, failed: reason, failure: { phase: "executor", kind: "clock-refused" } };
      }
      let parsed: unknown;
      try {
        const text = readOwnFile(assessment, startedAt);
        parsed = JSON.parse(text);
      } catch (error) {
        const reason = `the suite wrote no usable assessment (exit ${code}): ${(error as Error).message}; see executor/suite.stderr`;
        notes.push(reason);
        return { exit: 70, rows: [], notes, failed: reason, failure: childFailure ?
          { phase: "executor", kind: childFailure } : { phase: "assessment", kind: "assessment-unreadable" } };
      }
      // The file is a claim until it is checked against what the suite itself holds (see assessment-check.ts).
      const checked = await checkAssessment(parsed, { exit: code, revision: readSuiteRevision(), partial: context.select.length > 0 });
      if ("problems" in checked) {
        const reason = `the assessment was refused, so nothing in it is reported as measured: ${checked.problems.join("; ")}`;
        notes.push(reason);
        return { exit: 70, rows: [], notes, failed: reason, failure: childFailure ?
          { phase: "executor", kind: childFailure } : { phase: "assessment", kind: "assessment-refused" } };
      }
      // The published assessment is the one that was checked, not a file someone may have changed since.
      context.put("assessment.json", `${JSON.stringify(parsed, null, 2)}\n`);
      return { exit: code, rows: checked.rows, notes, verified: checked.checks };
    },
  };
}

/**
 * The operator's settings for the suite's own child: which browser to start and whether it may run without its sandbox,
 * where scratch folders go, and the state file of the machine's public document host (flip:hosted). They are the
 * suite's settings, not the product's, so they are passed whatever `--pass-env` says; no credential is among them.
 */
const SUITE_CHILD_SETTINGS = ["PDPP_CONFORMANCE_BROWSER", "PDPP_CONFORMANCE_BROWSER_NO_SANDBOX", "PDPP_CONFORMANCE_SCRATCH", DOCUMENT_HOST_ENV];

/**
 * The suite's own deadline for its cases: a margin before the executor would stop the whole command line, so the suite
 * records the cases it cannot reach as Error and writes its assessment instead of being killed with none.
 */
export function runDeadlineSetting(caseTimeoutMs: number | undefined, startedAt: number): Record<string, string> {
  if (!caseTimeoutMs || caseTimeoutMs <= 0) return {};
  const margin = Math.min(120_000, Math.round(caseTimeoutMs / 4));
  return { [RUN_DEADLINE_VARIABLE]: String(startedAt + caseTimeoutMs - margin) };
}

export function suiteChildSettings(env: NodeJS.ProcessEnv): Record<string, string> {
  return Object.fromEntries(SUITE_CHILD_SETTINGS.flatMap((name) => (env[name] ? [[name, env[name]]] : [])));
}

/**
 * Hand a version 3 kit to the suite's own target: the declaration and parameters as intake checked them (not the files
 * again, which the product could have changed since), and the product's checkout, written to a private file of the run.
 */
function handOverKit(context: ExecContext, work: string, suiteDir: string, subject?: SubjectPins): { target: string; env: Record<string, string> } | { failed: string } {
  if (context.parameters.contract !== V3 || !context.declaration || !context.kitDir) {
    return { failed: `the suite builds its own target only from a ${V3} kit; give --target for this one` };
  }
  const kit = join(work, `${randomBytes(8).toString("hex")}-kit.json`);
  const productRoot = productRootOf(context.kitDir);
  const endingInventoryTest = executeEndingInventoryTest(productRoot, context.parameters);
  writePrivate(kit, JSON.stringify({ declaration: context.declaration, parameters: context.parameters, productRoot, ...(subject && { subject }), ...(endingInventoryTest && { endingInventoryTest }) }));
  return { target: join(suiteDir, "src/targets/kit-target.ts"), env: { ...SUITE_BUILT, PDPP_RUN_KIT: kit } };
}

const MAX_FILE = 64 * 1024 * 1024;

/**
 * A file the child wrote, opened without following a link and read through the descriptor that was checked: a plain file,
 * owned by this user, with one name, written after the child started. Anything else is refused.
 */
function readOwnFile(path: string, startedAt: number): string {
  const fd = openSync(path, constants.O_RDONLY + constants.O_NOFOLLOW);
  try {
    const info = fstatSync(fd);
    if (!info.isFile() || info.nlink !== 1 || info.uid !== process.getuid?.() || info.size > MAX_FILE) {
      throw new Error("the file is not a plain, single-name file of this user within the size limit");
    }
    if (info.mtimeMs < startedAt - 1000) {
      throw new Error("the file is older than the child that was to write it");
    }
    return readFileSync(fd, "utf8");
  } finally {
    closeSync(fd);
  }
}

/** The child's stdout, stderr, markdown and evidence files, published through `put`. Links and special files are left behind. */
function publishChildFiles(context: ExecContext, work: string, evidence: string): { notes: string[] } {
  const notes: string[] = [];
  const copy = (from: string, name: string) => {
    try {
      context.put(name, readOwnFile(from, 0));
    } catch (error) {
      notes.push(`${name} was not published: ${(error as Error).message}`);
    }
  };
  copy(join(work, "suite.stdout"), "suite.stdout");
  copy(join(work, "suite.stderr"), "suite.stderr");
  const markdown = readdirSync(work).find((name) => name.endsWith(".md"));
  if (markdown) {
    copy(join(work, markdown), "assessment.md");
  }
  const walk = (directory: string) => {
    for (const name of readdirSync(directory)) {
      const path = join(directory, name);
      const info = lstatSync(path);
      if (info.isDirectory()) {
        walk(path);
      } else if (info.isFile()) {
        copy(path, join("evidence", relative(evidence, path)));
      }
    }
  };
  try {
    walk(evidence);
  } catch {
    // No evidence pack was written.
  }
  return { notes };
}
