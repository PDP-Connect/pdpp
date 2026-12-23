import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { realpathSync, statSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import type { EndingInventoryTestRun } from "../harness/kit/ending-evidence.ts";
import { launcherEnv } from "./launcher.ts";
import { Root } from "./safe-remove.ts";

export function executeEndingInventoryTest(root: string, input: unknown): EndingInventoryTestRun | undefined {
  const params = input as { ownerEndings?: { evidence?: { test?: unknown; name?: unknown } }; subject?: { pins?: { product?: unknown } } };
  const test = params.ownerEndings?.evidence?.test;
  const name = params.ownerEndings?.evidence?.name;
  const product = params.subject?.pins?.product;
  if (typeof test !== "string" || !/^[\w.-]+(?:\/[\w.-]+)*\.test\.(?:ts|mts|js|mjs)$/u.test(test) ||
      test.split("/").some(part => part === "." || part === "..") || typeof name !== "string" || !name || name.length > 512 ||
      typeof product !== "string" || !/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/u.test(product)) return undefined;
  const run = (cwd: string, exe: string, args: string[], timeout: number) =>
    spawnSync(exe, args, { cwd, env: launcherEnv(process.env), timeout, maxBuffer: 1024 * 1024, encoding: "utf8" });
  const recordedIn = (tree: string): EndingInventoryTestRun | undefined => {
    const real = realpathSync(tree);
    const file = resolve(real, test);
    if (!file.startsWith(real + sep) || realpathSync(file) !== file || !statSync(file).isFile()) return undefined;
    const pinned = () => {
      const rev = run(real, "git", ["rev-parse", "HEAD"], 5000);
      const status = run(real, "git", ["status", "--porcelain", "--untracked-files=no"], 5000);
      const tracked = run(real, "git", ["ls-files", "--error-unmatch", "--", test], 5000);
      return rev.status === 0 && rev.stdout.trim() === product && status.status === 0 && status.stdout === "" && tracked.status === 0;
    };
    if (!pinned()) return undefined;
    const exact = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const result = run(real, process.execPath, ["--test", "--test-reporter=tap", "--test-name-pattern", "^" + exact + "$", file], 60_000);
    const output = (result.stdout ?? "") + "\n" + (result.stderr ?? "");
    return { test, name, product, status: result.status === 0 && /^# pass [1-9]\d*$/mu.test(result.stdout ?? "") && pinned() ? "pass" : "fail",
      outputSha256: createHash("sha256").update(output).digest("hex") };
  };
  try {
    const here = recordedIn(root);
    if (here) return here;
  } catch {
    // The kit's own checkout does not hold the test; the product's commit may.
  }
  // The kit's checkout is not always the product's commit. The test then runs in a tree of its own at that commit, made
  // from the objects the checkout already holds. Without the commit, nothing is recorded.
  let folder: Root | undefined;
  let tree: string | undefined;
  try {
    folder = Root.make("pdpp-ending-inventory-");
    tree = join(folder.check(), "product");
    if (run(root, "git", ["-c", "core.hooksPath=/dev/null", "worktree", "add", "--detach", tree, product], 60_000).status !== 0) return undefined;
    return recordedIn(tree);
  } catch {
    return undefined;
  } finally {
    if (tree) run(root, "git", ["worktree", "remove", "--force", tree], 30_000);
    folder?.dispose();
  }
}
