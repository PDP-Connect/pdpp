// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// flip:runtool. Run one group of tests in K product instances at once, and join the result folders.
//
// Each instance is a whole `run` of its own, in a child process: its own intake, its own fence and watchdog, its own
// launcher `up` (with `PDPP_INSTANCE=1`, its own `PDPP_STATE_DIR` and the ports the suite allocated for it), its own
// peers, its own result folder `<out>/slot-<n>`. Nothing is shared between the instances but the contract files, so the
// product must hold only what its state folder and its allocated ports name (contract section 4.1: "keep all durable
// state in $PDPP_STATE_DIR; listen only on the allocated ports"). The join is `joinFolders` (flip-runtool-measure.ts).

import { spawn } from "node:child_process";
import { closeSync, mkdirSync, openSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { splitGroup, type SplitHints } from "./flip-runtool-group.ts";
import { joinFolders, writeMeasure } from "./flip-runtool-measure.ts";
import { isEmptyDirectory } from "./result-folder.ts";
import { printErr, printOut } from "./output.ts";

const MAIN = new URL("./main.ts", import.meta.url).pathname;
/** Starts are spread: each instance picks its free ports just before its launcher binds them. */
const STAGGER_MS = 3000;
/** More than this is a machine with no room left for the product's own processes. */
export const MAX_INSTANCES = 8;

/** The arguments of a `run` without the named options (each takes one value, as `--name value` or `--name=value`). */
export function withoutOptions(argv: readonly string[], names: readonly string[]): string[] {
  const kept: string[] = [];
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i] as string;
    const name = arg.split("=")[0] as string;
    if (names.includes(name)) {
      if (!arg.includes("=")) {
        i += 1;
      }
      continue;
    }
    kept.push(arg);
  }
  return kept;
}

/** Every test the suite has, named as `--cases` names it. Loaded only for a shared run of the whole suite. */
export async function everyTestId(): Promise<readonly string[]> {
  const [{ ALL_CASES }, { registeredFamilyCaseList }] = await Promise.all([import("../suite.ts"), import("../tests/family-registry.ts")]);
  return [...ALL_CASES.map((testCase) => `legacy:${testCase.caseId}`), ...registeredFamilyCaseList().map((testCase) => `family:${testCase.caseId}`)];
}

export interface InstancesOptions {
  /** The arguments of the `run` as the person gave them (after `run`). */
  readonly argv: readonly string[];
  readonly before?: string | undefined;
  readonly hints: SplitHints;
  /** The group: absent or empty means every test. */
  readonly ids: readonly string[];
  readonly instances: number;
  readonly out: string;
}

export async function runInstances(options: InstancesOptions): Promise<number> {
  const { instances, out } = options;
  if (!(Number.isInteger(instances) && instances >= 2 && instances <= MAX_INSTANCES)) {
    throw new Error(`--instances is a whole number from 2 to ${MAX_INSTANCES}`);
  }
  if (!isEmptyDirectory(out)) {
    throw new Error(`the result folder ${out} is not new or empty`);
  }
  mkdirSync(out, { recursive: true });
  mkdirSync(join(out, "logs"));
  mkdirSync(join(out, "groups"));
  const ids = options.ids.length > 0 ? options.ids : await everyTestId();
  const { slots, seconds } = splitGroup(ids, instances, options.hints);
  // Folders are numbered in order, with no gap: an instance with nothing to run is not started.
  const used = slots.map((slot, at) => ({ slot, seconds: seconds[at] as number })).filter((entry) => entry.slot.length > 0).map((entry, n) => ({ ...entry, n }));
  for (const { slot, n, seconds: expectedSeconds } of used) {
    writeFileSync(join(out, "groups", `slot-${n}.txt`), `${slot.join("\n")}\n`);
    printOut(`slot-${n}: ${slot.length} tests, expected ${Math.round(expectedSeconds)} s\n`);
  }
  const common = withoutOptions(options.argv, ["--out", "--group", "--select", "--instances", "--before"]);
  const children = new Map<number, ReturnType<typeof spawn>>();
  const codes = new Map<number, number>();
  let told: NodeJS.Signals | undefined;
  const forward = (signal: NodeJS.Signals) => {
    told = signal;
    // Each child is a run that stops what it started on SIGTERM and confirms the cleanup.
    for (const child of children.values()) {
      child.kill("SIGTERM");
    }
  };
  const onTerm = () => forward("SIGTERM");
  const onInt = () => forward("SIGINT");
  process.on("SIGTERM", onTerm);
  process.on("SIGHUP", onTerm);
  process.on("SIGINT", onInt);
  const began = Date.now();
  const exits: Promise<void>[] = [];
  for (const { slot, n } of used) {
    if (told) {
      break;
    }
    const log = openSync(join(out, "logs", `slot-${n}.log`), "w");
    const child = spawn(process.execPath, [...process.execArgv, MAIN, "run", ...common, "--select", slot.join(","), "--out", join(out, `slot-${n}`)], {
      stdio: ["ignore", log, log],
      env: process.env,
    });
    children.set(n, child);
    closeSync(log);
    exits.push(
      new Promise<void>((done) => {
        child.on("error", () => {
          codes.set(n, 70);
          done();
        });
        child.on("exit", (code, signal) => {
          codes.set(n, code ?? (signal ? 128 : 70));
          done();
        });
      })
    );
    printOut(`slot-${n} started (pid ${child.pid}), log ${join(out, "logs", `slot-${n}.log`)}\n`);
    if (n !== (used.at(-1) as { n: number }).n) {
      await new Promise((resolve) => setTimeout(resolve, STAGGER_MS));
    }
  }
  await Promise.all(exits);
  process.off("SIGTERM", onTerm);
  process.off("SIGHUP", onTerm);
  process.off("SIGINT", onInt);
  for (const { n } of used) {
    printOut(`slot-${n} exit ${codes.get(n)}\n`);
  }
  const folders = used.map(({ n }) => join(out, `slot-${n}`));
  const joined = await joinFolders(out, folders, ids);
  const wallSeconds = Math.round((Date.now() - began) / 1000);
  writeMeasure({ folders, ids: options.ids, ...(options.before ? { before: options.before } : {}), out, planned: used.map(({ slot }) => slot), exit: joined.exit, wallSeconds });
  printOut(`wall ${wallSeconds} s with ${used.length} instances\n`);
  if (told) {
    printErr(`stopped by ${told}\n`);
    return told === "SIGINT" ? 130 : 143;
  }
  return joined.exit;
}
