// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The container path's shell contract. A stand-in `docker` records what the host wrapper asks of it; a stand-in
// confine script stands in for the container's sandbox. Neither establishes UU API behavior: they pin which
// protections the wrapper requests and that the provenance and exit status flow through unchanged.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const READ_ONLY_CLONE_MOUNT = /:\/uu-src:ro/u;
const WORK_VOLUME_REMOVED = /volume rm -f pdpp-uu-work-/u;
const scripts = new URL("../scripts/", import.meta.url).pathname;
const git = (dir: string, ...args: string[]) =>
  spawnSync("git", ["-C", dir, "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", ...args], {
    encoding: "utf8",
  });
const commitFixture = (dir: string) => {
  assert.equal(git(dir, "init", "-q").status, 0);
  writeFileSync(join(dir, "tracked"), "known fixture");
  assert.equal(git(dir, "add", ".").status, 0);
  assert.equal(git(dir, "commit", "-qm", "fixture").status, 0);
  return git(dir, "rev-parse", "HEAD").stdout.trim();
};
const scratch = () => {
  mkdirSync(join(homedir(), ".tmp"), { recursive: true });
  return mkdtempSync(join(homedir(), ".tmp", "uu-container-"));
};

/** A stand-in `docker`: logs every call; the assess run writes a report into the mounted /out. */
const FAKE_DOCKER = `#!/bin/bash
echo "$*" >> "$FAKE_DOCKER_LOG"
case "$1" in
  info|volume) exit 0 ;;
  build) cat > /dev/null; echo sha256:fake; exit 0 ;;
  run)
    for arg in "$@"; do
      case "$arg" in *:/out) out="\${arg%:/out}" ;; esac
    done
    if [[ " $* " == *" assess "* ]]; then
      printf '{}' > "$out/uu-api.report.json"; printf 'Verdict: fake\\n' > "$out/uu-api.report.md"
      exit "\${FAKE_ASSESS_RC:-2}"
    fi
    exit 0 ;;
esac
exit 0
`;

test("the container wrapper asks for the network off for the assessment only, and passes the exit code through", () => {
  const tmp = scratch();
  try {
    const suite = join(tmp, "suite");
    const target = join(tmp, "target");
    const bin = join(tmp, "bin");
    const suiteScripts = join(suite, "packages", "conformance-suite", "scripts");
    mkdirSync(suiteScripts, { recursive: true });
    mkdirSync(target);
    mkdirSync(bin);
    copyFileSync(join(scripts, "uu-api-container.sh"), join(suiteScripts, "uu-api-container.sh"));
    commitFixture(suite);
    commitFixture(target);
    writeFileSync(join(bin, "docker"), FAKE_DOCKER);
    chmodSync(join(bin, "docker"), 0o755);
    const log = join(tmp, "docker.log");
    const wrapper = join(suiteScripts, "uu-api-container.sh");
    const run = (name: string, rc = "2", extra: string[] = []) =>
      spawnSync("bash", [wrapper, "--uu-checkout", target, "--out", join(tmp, name), ...extra], {
        encoding: "utf8",
        env: {
          PATH: `${bin}:${process.env.PATH}`,
          HOME: tmp,
          FAKE_DOCKER_LOG: log,
          FAKE_ASSESS_RC: rc,
          SECRET_FIXTURE: "must not reach docker",
        },
      });

    const first = run("out-a");
    assert.equal(first.status, 2, first.stderr);
    const calls = readFileSync(log, "utf8").trim().split("\n");
    const prepare = calls.find((call) => call.endsWith(" prepare"));
    const assess = calls.find((call) => call.endsWith(" assess"));
    assert.ok(prepare && assess, calls.join("\n"));
    assert.equal(
      prepare.includes("--network"),
      false,
      "the prepare step installs dependencies with the default network"
    );
    assert.match(prepare, READ_ONLY_CLONE_MOUNT);
    for (const flag of [
      "--network none",
      "--read-only",
      "--cap-drop ALL",
      "--security-opt no-new-privileges",
      "--memory 16g",
      "--memory-swap 16g",
      "--pids-limit 4096",
      "--cpus 4",
      "--init",
      "--rm",
    ]) {
      assert.ok(assess.includes(flag), `assess lacks ${flag}: ${assess}`);
    }
    assert.ok(prepare.includes("--read-only") && prepare.includes("--cap-drop ALL"));
    assert.equal(assess.includes("SECRET_FIXTURE"), false);
    assert.equal(
      assess.includes(`${target}:`),
      false,
      "the checkout itself is never mounted; a clone of the commit is"
    );
    assert.equal(existsSync(join(tmp, "out-a", "uu-api.report.md")), true);
    assert.match(readFileSync(log, "utf8"), WORK_VOLUME_REMOVED, "the work volume is removed");

    assert.equal(run("out-b", "1").status, 1);
    assert.equal(run("out-c", "70").status, 70);
    assert.equal(run("out-a").status, 64, "a used output folder is refused");
    writeFileSync(join(target, "tracked"), "changed");
    assert.equal(run("out-d").status, 64, "a dirty UU checkout is refused");
    assert.equal(git(target, "restore", "tracked").status, 0);
    assert.equal(run("out-e", "2", ["--timeout", "abc"]).status, 64);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("container mode of the launcher records the image's suite commit and refuses a missing one", () => {
  const tmp = scratch();
  try {
    const suite = join(tmp, "suite");
    const target = join(tmp, "target");
    mkdirSync(join(suite, "scripts"), { recursive: true });
    mkdirSync(target);
    copyFileSync(join(scripts, "uu-api-target.sh"), join(suite, "scripts", "uu-api-target.sh"));
    // A stand-in confine script: writes a report like the real one would after the inner run, and exits 2.
    writeFileSync(
      join(suite, "scripts", "uu-api-container-confine.sh"),
      '#!/bin/bash\nprintf "{}" > "$UU_OUT/uu-api.report.json"; printf "# fixture\\n" > "$UU_OUT/uu-api.report.md"; exit 2\n'
    );
    const targetId = commitFixture(target);
    const diag = join(tmp, "diag");
    mkdirSync(diag);
    const suiteId = "a".repeat(40);
    const run = (name: string, env: Record<string, string>) =>
      spawnSync(
        "bash",
        [
          join(suite, "scripts", "uu-api-target.sh"),
          "run",
          "--uu-checkout",
          target,
          "--out",
          join(tmp, name),
          "--allow-unpinned",
        ],
        {
          encoding: "utf8",
          env: {
            PATH: process.env.PATH ?? "",
            HOME: tmp,
            UU_SANDBOX_MODE: "container",
            UU_DIAGNOSTICS_ROOT: diag,
            ...env,
          },
        }
      );
    assert.equal(run("no-commit", {}).status, 64);
    assert.equal(run("bad-commit", { UU_SUITE_COMMIT: "abc" }).status, 64);
    const ok = run("ok", { UU_SUITE_COMMIT: suiteId });
    assert.equal(ok.status, 2, ok.stderr);
    const provenance = JSON.parse(readFileSync(join(tmp, "ok", "uu-api.provenance.json"), "utf8"));
    assert.equal(provenance.suite_commit, suiteId);
    assert.equal(provenance.target_commit, targetId);
    assert.equal(provenance.suite_dirty, false);
    assert.equal(provenance.assessment_exit_code, 2);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});
