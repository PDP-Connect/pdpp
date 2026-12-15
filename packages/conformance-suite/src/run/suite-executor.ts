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
import { type RecordRow, rowsFromAssessment } from "./result-folder.ts";

const SUITE_DIR = new URL("../../", import.meta.url).pathname;
const GRACE_MS = 5000;

export interface SuiteExecutorOptions {
  /** Extra arguments for the suite's command line, after the ones this executor sets. */
  readonly extraArgs: readonly string[];
  readonly suiteDir?: string;
  /** A module path or a JSON target config, as the suite's `--target` takes. */
  readonly target: string;
}

export function suiteExecutor(options: SuiteExecutorOptions): Executor {
  return {
    name: "suite",
    async run(context: ExecContext): Promise<ExecResult> {
      const suiteDir = options.suiteDir ?? SUITE_DIR;
      const assessment = join(context.execDir, "assessment.json");
      const args = [
        "--import", "tsx", join(suiteDir, "src/cli.ts"),
        "--target", options.target,
        "--assessment-json", assessment,
        "--assessment-markdown", join(context.execDir, "assessment.md"),
        "--evidence-pack", join(context.execDir, "evidence"),
        "--quiet",
        ...(context.select.length > 0 ? ["--cases", context.select.join(",")] : []),
        ...options.extraArgs,
      ];
      const stdout = openSync(join(context.execDir, "suite.stdout"), "w");
      const stderr = openSync(join(context.execDir, "suite.stderr"), "w");
      const child = spawn(process.execPath, args, {
        cwd: suiteDir,
        detached: true,
        env: {
          ...process.env,
          PDPP_RUN_CONTEXT: context.instance().contextFile,
          PDPP_RUN_ID: context.runId,
          PDPP_RUN_TOKEN: context.token,
        },
        stdio: ["ignore", stdout, stderr],
      });
      const notes: string[] = [];
      const stop = (note: string) => {
        notes.push(note);
        killGroup("SIGTERM");
        setTimeout(() => killGroup("SIGKILL"), GRACE_MS).unref();
      };
      const killGroup = (signal: NodeJS.Signals) => {
        try {
          process.kill(-(child.pid ?? 0), signal);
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
      let rows: RecordRow[] = [];
      try {
        rows = rowsFromAssessment(JSON.parse(readFileSync(assessment, "utf8")) as { records: never[] });
      } catch {
        const reason = `the suite wrote no assessment (exit ${code}); see executor/suite.stderr`;
        notes.push(reason);
        return { exit: 2, rows, notes, failed: reason };
      }
      return { exit: code, rows, notes };
    },
  };
}
