// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// `pdpp-conformance run --kit-ref SHA [--kit-repo DIR] [--kit-dir PATH] ...`: run a kit as it stands at one commit of
// its product repository, so a kit needs no measure script of its own. The run gets a detached scratch worktree of the
// repository at that commit, refuses the run (exit 66, VOID) when the product source at that commit names the suite's
// control header, sets the commit as the product pin of the parameters the run reads (never in the operator's
// checkout), runs as `run --product <scratch>/<kit-dir>` would, and removes the scratch worktree at exit, also on a
// failure or a stop signal.

import { spawnSync } from "node:child_process";
import { lstatSync, readFileSync } from "node:fs";
import { constants } from "node:os";
import { isAbsolute, join, normalize, resolve, sep } from "node:path";
import { printErr } from "./output.ts";
import { Root } from "./safe-remove.ts";

/** The header the suite's controls travel in. Product source that names it could answer the suite's controls itself. */
export const CONTROL_HEADER = "x-pdpp-conformance-control";
/** The exit of a run refused before it started because the product source names the control header. */
export const EXIT_VOID = 66;
const EXIT_USAGE = 64;
export const DEFAULT_KIT_DIR = "conformance/v3";

/** The options `--kit-ref` owns; the rest of the command line goes to the run unchanged. */
const KIT_OPTIONS = ["--kit-ref", "--kit-repo", "--kit-dir"] as const;
/** Options that name the product folder or its files, which `--kit-ref` sets itself. */
const PRODUCT_OPTIONS = ["--product", "--declaration", "--parameters", "--launcher-cwd"] as const;

const TRAILING_SLASHES = /[/\\]+$/u;
const PRODUCT_PIN = /^product=/u;

export type RunCommand = (argv: string[]) => Promise<number>;

export class KitRefError extends Error {}

function git(cwd: string, args: readonly string[]): string {
  const result = spawnSync("git", ["-C", cwd, ...args], { encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
  if (result.error || result.status !== 0) {
    const said = (result.stderr || result.error?.message || "").trim().split("\n")[0] ?? "";
    throw new KitRefError(`git ${args[0]} failed in ${cwd}${said ? `: ${said}` : ""}`);
  }
  return result.stdout;
}

/** True when the command line asks for a run at a kit commit. */
export function wantsKitRef(argv: readonly string[]): boolean {
  return argv.some((arg) => arg === "--kit-ref" || arg.startsWith("--kit-ref="));
}

interface SplitArgs {
  readonly kit: Partial<Record<(typeof KIT_OPTIONS)[number], string>>;
  readonly rest: string[];
}

/** Take the `--kit-*` options (`--name value` or `--name=value`) out of the command line. */
export function splitKitArgs(argv: readonly string[]): SplitArgs {
  const kit: Partial<Record<(typeof KIT_OPTIONS)[number], string>> = {};
  const rest: string[] = [];
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i] as string;
    const name = KIT_OPTIONS.find((option) => arg === option || arg.startsWith(`${option}=`));
    if (name === undefined) {
      rest.push(arg);
      continue;
    }
    let value: string | undefined;
    if (arg === name) {
      value = argv[i + 1];
      i += 1;
    } else {
      value = arg.slice(name.length + 1);
    }
    if (value === undefined || value === "" || value.startsWith("--")) {
      throw new KitRefError(`${name} needs a value`);
    }
    if (kit[name] !== undefined) {
      throw new KitRefError(`${name} is given twice`);
    }
    kit[name] = value;
  }
  return { kit, rest };
}

/** The kit folder inside the repository: a relative path that stays inside it. */
function kitFolder(given: string | undefined): string {
  const dir = normalize(given ?? DEFAULT_KIT_DIR).replace(TRAILING_SLASHES, "");
  if (dir === "" || dir === "." || isAbsolute(dir) || dir === ".." || dir.startsWith(`..${sep}`)) {
    throw new KitRefError(`--kit-dir ${given}: give a folder inside the kit repository, such as ${DEFAULT_KIT_DIR}`);
  }
  return dir.split(sep).join("/");
}

/** The tracked files of the commit's checkout, outside the kit folder, whose text names the control header. */
export function headerHits(root: string, kitDir: string): string[] {
  const prefix = `${kitDir}/`;
  const hits: string[] = [];
  for (const path of git(root, ["ls-files", "-z"]).split("\0")) {
    if (path === "" || path === kitDir || path.startsWith(prefix)) {
      continue;
    }
    const file = join(root, path);
    // A link or a submodule is not a file of this commit's source; its target is read, if at all, where it lives.
    if (!lstatSync(file, { throwIfNoEntry: false })?.isFile()) {
      continue;
    }
    if (readFileSync(file).toString("latin1").toLowerCase().includes(CONTROL_HEADER)) {
      hits.push(path);
    }
  }
  return hits;
}

/** A detached worktree of the repository at one commit, in a scratch folder of its own; `dispose` removes it. */
export interface KitCheckout {
  readonly root: string;
  readonly sha: string;
  dispose(): void;
}

export function checkoutAt(repo: string, ref: string): KitCheckout {
  let sha: string;
  try {
    sha = git(repo, ["rev-parse", "--verify", "--quiet", "--end-of-options", `${ref}^{commit}`]).trim();
  } catch (error) {
    throw new KitRefError(`--kit-ref ${ref}: no commit of that name in ${repo}`, { cause: error });
  }
  // The scratch folder is a Root, so its removal is Root's own delete (safe-remove.ts), as in the other run commands.
  const scratch = Root.make("pdpp-kit-ref-");
  const root = join(scratch.path, "checkout");
  let disposed = false;
  const dispose = () => {
    if (disposed) {
      return;
    }
    disposed = true;
    // Remove the worktree's entry in the repository first, then whatever is left of the folder.
    spawnSync("git", ["-C", repo, "worktree", "remove", "--force", root], { stdio: "ignore" });
    scratch.dispose();
    spawnSync("git", ["-C", repo, "worktree", "prune"], { stdio: "ignore" });
  };
  try {
    git(repo, ["worktree", "add", "--detach", "--quiet", root, sha]);
  } catch (error) {
    dispose();
    throw error;
  }
  return { root, sha, dispose };
}

/** The signals that end the run early, and the exit each gives. */
const STOP_SIGNALS = ["SIGINT", "SIGTERM", "SIGHUP"] as const;

interface KitRefRun {
  readonly kitDir: string;
  readonly ref: string;
  readonly repo: string;
  readonly rest: string[];
}

const namesOption = (arg: string, option: string) => arg === option || arg.startsWith(`${option}=`);

/** Read the `--kit-*` options and refuse the options `--kit-ref` sets itself. Throws a KitRefError on a usage error. */
export function parseKitRef(argv: readonly string[], cwd: string): KitRefRun {
  const { kit, rest } = splitKitArgs(argv);
  const clash = rest.find((arg) => PRODUCT_OPTIONS.some((option) => namesOption(arg, option)));
  if (clash !== undefined) {
    throw new KitRefError(`--kit-ref sets the product folder itself, so ${clash.split("=")[0]} is refused with it`);
  }
  const pinsProduct = rest.some(
    (arg, n) => (arg === "--pin" && PRODUCT_PIN.test(rest[n + 1] ?? "")) || arg.startsWith("--pin=product=")
  );
  if (pinsProduct) {
    throw new KitRefError("--kit-ref sets the product pin to the kit commit, so --pin product=... is refused with it");
  }
  const given = kit["--kit-repo"];
  return {
    kitDir: kitFolder(kit["--kit-dir"]),
    ref: kit["--kit-ref"] as string,
    repo: given ? resolve(cwd, given) : git(cwd, ["rev-parse", "--show-toplevel"]).trim(),
    rest,
  };
}

/** The VOID message: which files name the header, at most twenty of them. */
function voidMessage(sha: string, hits: readonly string[]): string {
  const shown = hits.slice(0, 20).join(", ");
  const more = hits.length > 20 ? ` and ${hits.length - 20} more` : "";
  return (
    `VOID: the product source at ${sha} names the suite's control header ${CONTROL_HEADER} in ${shown}${more}; ` +
    "a product that reads the suite's controls cannot be measured, so the run did not start.\n"
  );
}

/** Remove the checkout when the process ends or is stopped; the returned function takes the handlers off again. */
function disposeOnStop(checkout: KitCheckout): () => void {
  const onExit = () => checkout.dispose();
  const onSignal = (signal: NodeJS.Signals) => {
    checkout.dispose();
    // When nothing else handles the signal (the run's own handlers stop what it started and return), end as it would.
    if (process.listenerCount(signal) <= 1) {
      process.exit(128 + (constants.signals[signal] ?? 0));
    }
  };
  process.once("exit", onExit);
  for (const signal of STOP_SIGNALS) {
    process.on(signal, onSignal);
  }
  return () => {
    for (const signal of STOP_SIGNALS) {
      process.off(signal, onSignal);
    }
    process.off("exit", onExit);
  };
}

/** Check the checkout and run the kit in it: 66 on a header hit, 64 when the commit has no kit folder. */
async function runInCheckout(checkout: KitCheckout, run: KitRefRun, runner: RunCommand): Promise<number> {
  const product = join(checkout.root, run.kitDir);
  if (!lstatSync(product, { throwIfNoEntry: false })?.isDirectory()) {
    printErr(`--kit-ref ${run.ref}: the commit has no kit folder ${run.kitDir}\n`);
    return EXIT_USAGE;
  }
  const hits = headerHits(checkout.root, run.kitDir);
  if (hits.length > 0) {
    printErr(voidMessage(checkout.sha, hits));
    return EXIT_VOID;
  }
  return await runner([...run.rest, "--product", product, "--pin", `product=${checkout.sha}`]);
}

/**
 * Run `runner` (the run command) against the kit at `--kit-ref`. Returns the run's exit, 66 when the product source
 * names the control header (the run does not start), or 64 for a usage error.
 */
export async function runAtKitRef(argv: readonly string[], runner: RunCommand, cwd = process.cwd()): Promise<number> {
  let run: KitRefRun;
  let checkout: KitCheckout;
  try {
    run = parseKitRef(argv, cwd);
    checkout = checkoutAt(run.repo, run.ref);
  } catch (error) {
    printErr(`${(error as Error).message}\n`);
    return EXIT_USAGE;
  }
  const release = disposeOnStop(checkout);
  try {
    return await runInCheckout(checkout, run, runner);
  } finally {
    release();
    checkout.dispose();
  }
}
