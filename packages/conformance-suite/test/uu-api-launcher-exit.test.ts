// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { test } from "node:test";

const launcher = new URL("../scripts/uu-api-target.sh", import.meta.url).pathname;

test("clean explicitly unpinned target is recorded and assessment status propagates", () => {
  const dir = mkdtempSync(join(tmpdir(), "pdpp-uu-launch-"));
  try {
    const target = join(dir, "target"),
      bin = join(dir, "bin");
    mkdirSync(target);
    mkdirSync(bin);
    const git = (...args: string[]) => {
      const result = spawnSync("git", ["-C", target, ...args], { encoding: "utf8" });
      assert.equal(result.status, 0, result.stderr);
      return result.stdout.trim();
    };
    git("init", "-q");
    git(
      "-c",
      "user.name=Fixture",
      "-c",
      "user.email=fixture@example.invalid",
      "commit",
      "-q",
      "--allow-empty",
      "-m",
      "test"
    );
    const commit = git("rev-parse", "HEAD");
    writeFileSync(
      join(bin, "test-sandbox"),
      '#!/bin/sh\nprintf "{}\\n" > "$UU_OUT/uu-api.report.json"\nprintf "# Synthetic fixture\\n" > "$UU_OUT/uu-api.report.md"\nexit "$(cat "$(dirname "$0")/status")"\n',
      { mode: 0o700 }
    );
    const run = (suffix: string, rc: number, allow: boolean) => {
      writeFileSync(join(bin, "status"), String(rc));
      return spawnSync(
        "bash",
        [launcher, "run", "--uu-checkout", target, "--out", join(dir, suffix), ...(allow ? ["--allow-unpinned"] : [])],
        { encoding: "utf8", env: { ...process.env, PATH: bin + delimiter + process.env.PATH } }
      );
    };
    assert.equal(run("pin-refused", 0, false).status, 64);
    for (const status of [0, 1, 2]) {
      const output = run(`rc-${status}`, status, true);
      assert.equal(output.status, status, output.stderr);
      const provenance = JSON.parse(readFileSync(join(dir, `rc-${status}`, "uu-api.provenance.json"), "utf8"));
      assert.equal(provenance.target_commit, commit);
      assert.equal(provenance.reference_pin, false);
      assert.equal(provenance.target_role, "client");
    }
    writeFileSync(join(target, "dirty"), "local changes");
    assert.equal(run("dirty-refused", 0, true).status, 64);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
