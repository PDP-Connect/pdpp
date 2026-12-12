// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// `fetch` and `pin`: the suite revision a kit asserts. The kit's suite.env names PDPP_SUITE_REPO and
// PDPP_SUITE_COMMIT; `fetch` makes a checkout of that commit once, in a cache, and `pin` moves the commit.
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

import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

const COMMIT = /^[0-9a-f]{40}$/u;

export class PinError extends Error {}

export function readPin(file: string): Record<string, string> {
  let text: string;
  try {
    text = readFileSync(file, "utf8");
  } catch {
    throw new PinError(`No pin file at ${file}.`);
  }
  const out: Record<string, string> = {};
  for (const line of text.split("\n")) {
    const m = /^([A-Z][A-Z0-9_]*)=(.*)$/u.exec(line.trim());
    if (m?.[1]) {
      out[m[1]] = (m[2] ?? "").replace(/^(["'])(.*)\1$/u, "$2");
    }
  }
  return out;
}

/** Set PDPP_SUITE_COMMIT to a full commit hash and change nothing else (move-pin.sh). */
export function movePin(commit: string, file: string): string {
  if (!COMMIT.test(commit)) {
    throw new PinError(`Not a full 40-character lowercase commit hash: ${commit}`);
  }
  const text = readFileSync(file, "utf8");
  if (!/^PDPP_SUITE_COMMIT=/mu.test(text)) {
    throw new PinError(`No PDPP_SUITE_COMMIT line in ${file}`);
  }
  const next = text.replace(/^PDPP_SUITE_COMMIT=.*$/mu, `PDPP_SUITE_COMMIT=${commit}`);
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, next);
  renameSync(tmp, file);
  return `PDPP_SUITE_COMMIT=${commit} in ${file}`;
}

function git(args: readonly string[], cwd?: string): string {
  const r = spawnSync("git", [...args], { cwd, encoding: "utf8" });
  if (r.status !== 0) {
    throw new PinError(`git ${args[0]} failed: ${(r.stderr || "").trim().slice(-400)}`);
  }
  return r.stdout.trim();
}

/** Check out the pinned suite commit once into `<cache>/<commit>`; returns the checkout path (scripts/suite.sh). */
export function fetchSuite(pinFile: string, cacheRoot: string): string {
  const pin = readPin(pinFile);
  const repo = pin.PDPP_SUITE_REPO;
  const commit = pin.PDPP_SUITE_COMMIT;
  if (!(repo && commit && COMMIT.test(commit))) {
    throw new PinError(`${pinFile} needs PDPP_SUITE_REPO and a 40-hex PDPP_SUITE_COMMIT.`);
  }
  const root = join(cacheRoot, commit);
  const ready = `${root}.ready`;
  if (!existsSync(ready)) {
    mkdirSync(dirname(root), { recursive: true });
    rmSync(root, { recursive: true, force: true });
    git(["init", "-q", root]);
    git(["fetch", "-q", "--depth", "1", repo, commit], root);
    git(["-c", "advice.detachedHead=false", "checkout", "-q", "FETCH_HEAD"], root);
    if (git(["rev-parse", "HEAD"], root) !== commit) {
      throw new PinError("Fetched the wrong commit.");
    }
    writeFileSync(ready, "");
  }
  return root;
}
