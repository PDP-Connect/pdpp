// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const script = new URL("../scripts/uu-api-target.sh", import.meta.url);
const git = (dir: string, args: string[]) =>
  spawnSync("git", ["-C", dir, "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", ...args], {
    encoding: "utf8",
  });
const setup = (dir: string) => {
  assert.equal(git(dir, ["init", "-q"]).status, 0);
  writeFileSync(join(dir, "tracked"), "known fixture");
  assert.equal(git(dir, ["add", "."]).status, 0);
  assert.equal(git(dir, ["commit", "-qm", "fixture"]).status, 0);
  return git(dir, ["rev-parse", "HEAD"]).stdout.trim();
};

test("UU wrapper records clean exact synthetic inputs and does not flatten setup failure", () => {
  const tmp = mkdtempSync(join(tmpdir(), "uu-script-contract-"));
  try {
    const suite = join(tmp, "suite"),
      target = join(tmp, "target"),
      bin = join(tmp, "test-bin");
    mkdirSync(join(suite, "scripts"), { recursive: true });
    mkdirSync(target);
    mkdirSync(bin);
    const command = join(suite, "scripts", "uu-api-target.sh");
    copyFileSync(script, command);
    const suiteId = setup(suite),
      targetId = setup(target);
    // This fixture stand-in exercises only the outer shell. It never executes the inner
    // server, impersonates the real sandbox, or establishes deployed UU API behavior.
    writeFileSync(
      join(bin, "test-sandbox"),
      `#!/bin/sh
read -r rc mode < "$(dirname "$0")/scenario"
if env | grep -Eq '^(SYNTHETIC_PRIVATE_VALUE|TEST_SANDBOX_OFF|DATABASE_URL)='; then exit 99; fi
test "$UU_NODE_BIN" = /synthetic/node || exit 99
test "$9" = --receipt || exit 99
shift 9
test "$1" = "$UU_DIAGNOSTICS/sandbox-receipt.json" || exit 99
printf 'private fixture receipt' > "$1"
if [ "$rc" = 2 ]; then
  printf "{}" > "$UU_OUT/uu-api.report.json"
  if [ "$mode" != partial ]; then printf "Report" > "$UU_OUT/uu-api.report.md"; fi
fi
exit "$rc"
`,
      { mode: 0o700 }
    );
    const run = (name: string, dir: string, inner: number, allow = true, mode = "complete") => {
      writeFileSync(join(bin, "scenario"), `${inner} ${mode}\n`);
      return spawnSync(
        "bash",
        [command, "run", "--uu-checkout", dir, "--out", join(tmp, name), ...(allow ? ["--allow-unpinned"] : [])],
        {
          encoding: "utf8",
          env: {
            PATH: `${bin}:${process.env.PATH}`,
            HOME: tmp,
            UU_NODE_BIN: "/synthetic/node",
            SYNTHETIC_PRIVATE_VALUE: "fixture value only",
            DATABASE_URL: "fixture DB, never use",
            TEST_SANDBOX_OFF: "1",
          },
        }
      ).status;
    };
    assert.equal(run("not-the-pin", target, 2, false), 64);
    assert.equal(run("incomplete", target, 2), 2);
    assert.deepEqual(readdirSync(join(tmp, "incomplete")).sort(), [
      "uu-api.provenance.json",
      "uu-api.report.json",
      "uu-api.report.md",
    ]);
    const privateDir = readdirSync(tmp).find((name) => name.startsWith(".uu-api-diagnostics."));
    assert.ok(privateDir);
    assert.equal(statSync(join(tmp, privateDir)).mode % 0o1000, 0o700);
    assert.equal(readFileSync(join(tmp, privateDir, "sandbox-receipt.json"), "utf8"), "private fixture receipt");
    const provenance = JSON.parse(readFileSync(join(tmp, "incomplete", "uu-api.provenance.json"), "utf8"));
    assert.equal(provenance.suite_commit, suiteId);
    assert.equal(provenance.target_commit, targetId);
    assert.equal(provenance.suite_dirty, false);
    assert.equal(provenance.target_dirty, false);
    assert.equal(provenance.command, "uu-api-target.sh run");
    assert.equal(run("missing", join(tmp, "missing-target"), 2), 64);
    assert.equal(run("sandbox-setup", target, 64), 64);
    assert.equal(run("no-report", target, 1), 70);
    assert.equal(run("partial", target, 2, true, "partial"), 70);
    assert.equal(provenance.assessment_exit_code, 2);
    for (const name of ["no-report", "partial", "sandbox-setup"]) {
      for (const file of ["uu-api.report.json", "uu-api.report.md", "uu-api.provenance.json"]) {
        assert.equal(existsSync(join(tmp, name, file)), false, `${name}: ${file}`);
      }
    }
    writeFileSync(join(target, "tracked"), "changed input");
    assert.equal(run("dirty-target", target, 2), 64);
    assert.equal(git(target, ["restore", "tracked"]).status, 0);
    writeFileSync(join(suite, "tracked"), "changed suite");
    assert.equal(run("dirty-suite", target, 2), 64);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});
