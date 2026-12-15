// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The `suite` executor: the suite's own command line (src/cli.ts) against a target module, in a child process of its own.
// The target module receives the running product through PDPP_RUN_CONTEXT, a private JSON file with the addresses and the
// launcher's `env` output. Until the suite builds a target from the contract's files itself, the product's team supplies
// the module; the run command and the result folder do not change when it does.

import { spawn } from "node:child_process";
import { closeSync, openSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Executor, ExecContext, ExecResult } from "./executor.ts";
import { readSuiteRevision } from "../suite-revision.ts";
import { checkAssessment } from "./assessment-check.ts";
import { launcherEnv } from "./launcher.ts";
import type { RecordRow } from "./result-folder.ts";

const SUITE_DIR = new URL("../../", import.meta.url).pathname;
const GRACE_MS = 5000;

export interface SuiteExecutorOptions {
  /** Extra arguments for the suite's command line, after the ones this executor sets. */
  readonly extraArgs: readonly string[];
  readonly suiteDir?: string;
  /** A module path or a JSON target config, as the suite's `--target` takes. */
  readonly target: string;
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
      const assessment = join(context.execDir, "assessment.json");
      const args = [
        "--import", "tsx", join(suiteDir, "src/cli.ts"),
        ...options.extraArgs,
        "--target", options.target,
        "--assessment-json", assessment,
        "--assessment-markdown", join(context.execDir, "assessment.md"),
        "--evidence-pack", join(context.execDir, "evidence"),
        "--quiet",
        ...(context.select.length > 0 ? ["--cases", context.select.join(",")] : []),
      ];
      const stdout = openSync(join(context.execDir, "suite.stdout"), "w");
      const stderr = openSync(join(context.execDir, "suite.stderr"), "w");
      const child = spawn(process.execPath, args, {
        cwd: suiteDir,
        detached: true,
        env: {
          // The runner's own credentials stay in the runner; the child gets the same short list a launcher gets.
          ...launcherEnv(process.env, context.passEnv),
          PDPP_RUN_CONTEXT: context.instance().contextFile,
          PDPP_RUN_ID: context.runId,
          PDPP_RUN_TOKEN: context.token,
        },
        stdio: ["ignore", stdout, stderr],
      });
      if (child.pid) {
        context.protect(child.pid);
      }
      const notes: string[] = [];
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
      const timer = context.caseTimeoutMs
        ? setTimeout(() => stop(`the suite's command line did not finish within ${context.caseTimeoutMs} ms and was stopped`), context.caseTimeoutMs)
        : undefined;
      const code = await new Promise<number>((resolve) => {
        child.on("error", (error) => {
          notes.push(`could not start the suite's command line: ${error.message}`);
          resolve(70);
        });
        child.on("exit", (exit, signal) => resolve(exit ?? (signal ? 128 : 70)));
      });
      clearTimeout(timer);
      context.signal.removeEventListener("abort", onAbort);
      closeSync(stdout);
      closeSync(stderr);
      let parsed: unknown;
      try {
        parsed = JSON.parse(readFileSync(assessment, "utf8"));
      } catch (error) {
        const reason = `the suite wrote no usable assessment (exit ${code}): ${(error as Error).message}; see executor/suite.stderr`;
        notes.push(reason);
        return { exit: 2, rows: [], notes, failed: reason };
      }
      // The file is a claim until it is checked against what the suite itself holds (see assessment-check.ts).
      const checked = await checkAssessment(parsed, { exit: code, revision: readSuiteRevision() });
      if ("problems" in checked) {
        const reason = `the assessment was refused, so nothing in it is reported as measured: ${checked.problems.join("; ")}`;
        notes.push(reason);
        return { exit: 70, rows: [], notes, failed: reason };
      }
      return { exit: code, rows: checked.rows, notes, verified: checked.checks };
    },
  };
}
