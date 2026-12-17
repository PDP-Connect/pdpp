// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readlinkSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const suite = fileURLToPath(new URL("../", import.meta.url)).replace(/\/$/, "");
const scripts = join(suite, "scripts");
const entries = ["fetch.sh", "kit-test.sh", "measure-kit.sh"];
const shell = (name: string, args: string[], env = process.env) =>
  spawnSync("bash", [join(scripts, name), ...args], { encoding: "utf8", env });
const checked = (bin: string, args: string[]) => {
  const r = spawnSync(bin, args, { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim();
};

test("entry points reject missing and unknown arguments", () => {
  for (const entry of entries) {
    assert.equal(shell(entry, []).status, 64, entry);
    assert.equal(shell(entry, ["--unknown"]).status, 64, entry);
    checked("bash", ["-n", join(scripts, entry)]);
  }
});

test("kit-test links the suite and runs the requested test from the suite directory", () => {
  const root = mkdtempSync(join(tmpdir(), "kit-entry-test-"));
  try {
    const bin = join(root, "bin");
    const file = join(root, "selected.test.ts");
    const calls = join(root, "calls");
    mkdirSync(bin);
    writeFileSync(file, "");
    writeFileSync(join(bin, "node"), "#!/bin/sh\nprintf '%s\\n' \"$PWD\" \"$@\" > \"$TEST_CALLS\"\n", { mode: 0o755 });
    const run = shell("kit-test.sh", [root, file], {
      ...process.env, PATH: bin + ":" + process.env.PATH, TEST_CALLS: calls,
    });
    assert.equal(run.status, 0, run.stderr);
    assert.equal(readlinkSync(join(root, "node_modules/@pdpp/conformance-suite")), suite);
    assert.equal(readFileSync(calls, "utf8").trim().split("\n").at(-1), file);
    assert.equal(shell("kit-test.sh", [root, "--unknown"]).status, 64);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("fetch uses a local bare repository and installs once at the exact pin", () => {
  const root = mkdtempSync(join(tmpdir(), "kit-entry-fetch-"));
  try {
    const bin = join(root, "bin");
    const cache = join(root, "cache");
    const upstream = join(root, "upstream");
    const bare = join(root, "suite.git");
    const pinFile = join(root, "suite.env");
    const calls = join(root, "calls");
    mkdirSync(bin);
    checked("git", ["init", "-q", upstream]);
    checked("git", ["-C", upstream, "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid",
      "-c", "commit.gpgsign=false", "commit", "--allow-empty", "-qm", "fixture"]);
    const pin = checked("git", ["-C", upstream, "rev-parse", "HEAD"]);
    checked("git", ["clone", "-q", "--bare", upstream, bare]);
    writeFileSync(pinFile, "PDPP_SUITE_REPO=" + bare + "\nPDPP_SUITE_COMMIT=" + pin + "\n");
    writeFileSync(join(bin, "corepack"), "#!/bin/sh\nprintf '%s\\n' \"$*\" >> \"$TEST_CALLS\"\n", { mode: 0o755 });
    const env = { ...process.env, PATH: bin + ":" + process.env.PATH, PDPP_SUITE_CACHE: cache, TEST_CALLS: calls };
    for (let i = 0; i < 2; i += 1) {
      const run = shell("fetch.sh", [pinFile], env);
      assert.equal(run.status, 0, run.stderr);
      assert.equal(run.stdout.trim(), join(cache, pin, "packages/conformance-suite"));
    }
    assert.equal(readFileSync(calls, "utf8").trim().split("\n").length, 1);
    assert.equal(checked("git", ["-C", join(cache, pin), "rev-parse", "HEAD"]), pin);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
