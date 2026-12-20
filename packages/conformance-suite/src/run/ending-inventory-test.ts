import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { realpathSync, statSync } from "node:fs";
import { resolve, sep } from "node:path";
import type { EndingInventoryTestRun } from "../harness/kit/ending-evidence.ts";
import { launcherEnv } from "./launcher.ts";

export function executeEndingInventoryTest(root: string, input: unknown): EndingInventoryTestRun | undefined {
  const params = input as { ownerEndings?: { evidence?: { test?: unknown; name?: unknown } }; subject?: { pins?: { product?: unknown } } };
  const test = params.ownerEndings?.evidence?.test;
  const name = params.ownerEndings?.evidence?.name;
  const product = params.subject?.pins?.product;
  if (typeof test !== "string" || !/^[\w.-]+(?:\/[\w.-]+)*\.test\.(?:ts|mts|js|mjs)$/u.test(test) ||
      test.split("/").some(part => part === "." || part === "..") || typeof name !== "string" || !name || name.length > 512 ||
      typeof product !== "string" || !/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/u.test(product)) return undefined;
  const run = (exe: string, args: string[], timeout: number) =>
    spawnSync(exe, args, { cwd: root, env: launcherEnv(process.env), timeout, maxBuffer: 1024 * 1024, encoding: "utf8" });
  try {
    const real = realpathSync(root);
    const file = resolve(real, test);
    if (!file.startsWith(real + sep) || realpathSync(file) !== file || !statSync(file).isFile()) return undefined;
    const pinned = () => {
      const rev = run("git", ["rev-parse", "HEAD"], 5000);
      const status = run("git", ["status", "--porcelain", "--untracked-files=no"], 5000);
      const tracked = run("git", ["ls-files", "--error-unmatch", "--", test], 5000);
      return rev.status === 0 && rev.stdout.trim() === product && status.status === 0 && status.stdout === "" && tracked.status === 0;
    };
    if (!pinned()) return undefined;
    const exact = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const result = run(process.execPath, ["--test", "--test-reporter=tap", "--test-name-pattern", "^" + exact + "$", file], 60_000);
    const output = (result.stdout ?? "") + "\n" + (result.stderr ?? "");
    return { test, name, product, status: result.status === 0 && /^# pass [1-9]\d*$/mu.test(result.stdout ?? "") && pinned() ? "pass" : "fail",
      outputSha256: createHash("sha256").update(output).digest("hex") };
  } catch {
    return undefined;
  }
}
