// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Lifecycle safety of scripts/reference-target.sh, exercised by sourcing the
// script's functions (it only dispatches when executed) with stub processes and
// a synthetic checkout. No reference implementation is started.
//
// Protected risks:
//   - signalling a PID the kernel reused for an unrelated process after the
//     owned server exited early;
//   - labelling a stale build output with the new commit after a failed rebuild;
//   - two runs sharing one output directory.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { after, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { ReferenceAsAdapter } from "../src/targets/reference-as-adapter.ts";

const PATTERN_BYSTANDER_ALIVE = /BYSTANDER_ALIVE/u;
const PATTERN_BYSTANDER_KILLED = /BYSTANDER_KILLED/u;
const PATTERN_STOPPED = /STOPPED/u;
const PATTERN_RC_1 = /rc=1/u;
const PATTERN_START_D = /start=\d+/u;
const PATTERN_BUILD_FAILED = /build failed/u;
const PATTERN_NOT_INSTALLED = /NOT_INSTALLED/u;
const PATTERN_MISSING_OR_EMPTY = /missing or empty/u;
const PATTERN_SECOND_1 = /second=1/u;
const PATTERN_DIRTY = /DIRTY/u;
const PATTERN_CLEAN = /CLEAN/u;
const PATTERN_VENDORED_DIGEST = /^[0-9a-f]{64}$/u;
const PATTERN_PROBES_2 = /probes=2/u;
const PATTERN_READY = /ready after.*AS :10001, RS :10002/u;
const PATTERN_DIRTY_SUFFIX = /\+dirty/u;
const PATTERN_OFF_PIN = /not the pinned/u;
const PATTERN_UNCOMMITTED = /has uncommitted changes/u;

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), "..", "scripts", "reference-target.sh");
const SCRATCH_ROOT = join(process.env.TMPDIR ?? join(homedir(), ".tmp"), "conformance-lifecycle-tests");
mkdirSync(SCRATCH_ROOT, { recursive: true });
const scratch = mkdtempSync(join(SCRATCH_ROOT, "run-"));
after(() => rmSync(scratch, { recursive: true, force: true }));

/** Run a bash snippet with the script's functions loaded. */
function sh(snippet: string, env: Record<string, string> = {}) {
  return spawnSync("bash", ["-c", `set -euo pipefail; source "${SCRIPT}"; ${snippet}`], {
    encoding: "utf8",
    env: { ...process.env, PDPP_REF_STATE_DIR: join(scratch, "state"), ...env },
    timeout: 60_000,
  });
}

describe("readiness of the owned target", () => {
  it("retries a failed metadata probe and does not report ready until it succeeds", () => {
    const result = sh(`
      SERVER_PID=fixture
      SERVER_START=owned
      LOG_FILE=/dev/null
      AS_PORT=10001
      RS_PORT=10002
      READY_TIMEOUT_SECONDS=5
      probes=0
      owned_alive() { [ "$1:$2" = "fixture:owned" ]; }
      curl() { probes=$((probes + 1)); [ "$probes" -eq 2 ]; }
      sleep() { :; }
      wait_until_ready
      echo "probes=$probes"
    `);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, PATTERN_PROBES_2);
    assert.match(result.stderr, PATTERN_READY);
  });
});

describe("process identity: a recycled PID is never signalled", () => {
  it("does not signal a bystander that holds the PID of a server that exited early", () => {
    // Let the fixture exit only after its identity is recorded. The short
    // delay then places the bystander in a later kernel clock tick.
    const result = sh(`
      coproc { read -r _ && sleep 0.2; }
      SERVER_PID=$COPROC_PID
      SERVER_START=$(proc_start_time "$SERVER_PID")
      echo exit >&"\${COPROC[1]}"
      wait "$SERVER_PID"
      sleep 30 & bystander=$!
      SERVER_PID=$bystander
      stop_all
      if kill -0 "$bystander" 2>/dev/null; then echo BYSTANDER_ALIVE; else echo BYSTANDER_KILLED; fi
      kill -KILL "$bystander" 2>/dev/null || true
      wait "$bystander" 2>/dev/null || true
    `);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, PATTERN_BYSTANDER_ALIVE);
    assert.doesNotMatch(result.stdout, PATTERN_BYSTANDER_KILLED);
  });

  it("stops the owned process whose identity still matches", () => {
    const result = sh(`
      sleep 30 & SERVER_PID=$!
      SERVER_START=$(proc_start_time "$SERVER_PID")
      pid=$SERVER_PID
      stop_all
      if kill -0 "$pid" 2>/dev/null; then echo STILL_ALIVE; else echo STOPPED; fi
    `);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, PATTERN_STOPPED);
  });

  it("wait_until_ready reports an early server exit instead of waiting on a reused PID", () => {
    const result = sh(`
      LOG_FILE=/dev/null
      true & SERVER_PID=$!
      SERVER_START=$(proc_start_time "$SERVER_PID" || echo 1)
      wait "$SERVER_PID" || true
      sleep 30 & other=$!
      SERVER_PID=$other
      rc=0
      READY_TIMEOUT_SECONDS=5
      wait_until_ready || rc=$?
      kill -KILL "$other" 2>/dev/null || true
      echo "rc=$rc"
    `);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, PATTERN_RC_1);
  });

  it("parses start time from a comm containing spaces and parentheses", () => {
    const result = sh(`
      mkdir -p "$PDPP_REF_STATE_DIR"
      cp "$(readlink -f "$(command -v python3)")" "$PDPP_REF_STATE_DIR/we ird) (name"
      PYTHONHOME="$(python3 -c 'import sys; print(sys.base_prefix)')" "$PDPP_REF_STATE_DIR/we ird) (name" -c 'import time; time.sleep(30)' & pid=$!
      sleep 0.2
      echo "start=$(proc_start_time "$pid")"
      kill -KILL "$pid"; wait "$pid" 2>/dev/null || true
    `);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, PATTERN_START_D);
  });
});

/** A git checkout whose four vendored packages build via small npm scripts. */
function fakeCheckout(name: string, builds: Record<string, string>) {
  const root = join(scratch, name);
  rmSync(root, { recursive: true, force: true });
  const packages: Record<string, string> = {
    "packages/connector-protocol": "dist/index.js",
    "reference-implementation/vendor/read-core": "dist/index.js",
    "reference-implementation/vendor/cli": "dist/src/index.js",
    "reference-implementation/vendor/mcp-server": "dist/src/server.js",
  };
  for (const [dir, output] of Object.entries(packages)) {
    mkdirSync(join(root, dir), { recursive: true });
    const build = builds[dir] ?? `mkdir -p ${dirname(output)} && echo built > ${output}`;
    writeFileSync(join(root, dir, "package.json"), JSON.stringify({ name: dir, version: "0.0.0", scripts: { build } }));
  }
  mkdirSync(join(root, "node_modules"), { recursive: true });
  writeFileSync(join(root, ".gitignore"), "node_modules\ndist\n");
  const git = (...args: string[]) =>
    spawnSync("git", ["-C", root, "-c", "user.email=t@e.invalid", "-c", "user.name=t", ...args], { encoding: "utf8" });
  git("init", "-q");
  git("add", ".");
  git("commit", "-q", "-m", "init");
  return { root, git };
}

const STAMP = "node_modules/.pdpp-conformance-built-sha";

describe("build provenance: a failed or empty rebuild never inherits a stamp or stale output", () => {
  it("builds, verifies every output, then stamps HEAD and the vendored content digest", () => {
    const { root, git } = fakeCheckout("ok", {});
    const head = git("rev-parse", "HEAD").stdout.trim();
    const result = sh("build_vendored_and_stamp", { PDPP_DC_REF: root });
    assert.equal(result.status, 0, result.stderr);
    const [stampedHead, digest] = readFileSync(join(root, STAMP), "utf8").trim().split(" ");
    assert.equal(stampedHead, head);
    assert.match(digest ?? "", PATTERN_VENDORED_DIGEST);
    assert.ok(existsSync(join(root, "reference-implementation/vendor/mcp-server/dist/src/server.js")));
  });

  it("does not reuse a stamped checkout after a tracked source change", () => {
    const { root, git } = fakeCheckout("dirty-after-build", {});
    const head = git("rev-parse", "HEAD").stdout.trim();
    const env = { PDPP_DC_REF: root, PDPP_DC_PIN: head };
    const built = sh("build_vendored_and_stamp", env);
    assert.equal(built.status, 0, built.stderr);
    const stamp = readFileSync(join(root, STAMP), "utf8");
    writeFileSync(join(root, ".gitignore"), "node_modules\ndist\n# local edit\n");
    const checked = sh("is_installed && echo INSTALLED || echo NOT_INSTALLED; actual_target_version", env);
    assert.equal(checked.status, 0, checked.stderr);
    assert.match(checked.stdout, PATTERN_NOT_INSTALLED);
    assert.match(checked.stdout, PATTERN_DIRTY_SUFFIX);
    assert.equal(readFileSync(join(root, STAMP), "utf8"), stamp);
  });

  it("removes stale output and refuses to stamp when a rebuild fails", () => {
    const failing = "reference-implementation/vendor/mcp-server";
    const { root, git } = fakeCheckout("stale", { [failing]: "echo boom >&2; exit 1" });
    // Output left by an earlier, successful build of an older commit.
    const stale = join(root, failing, "dist/src/server.js");
    mkdirSync(dirname(stale), { recursive: true });
    writeFileSync(stale, "OLD COMMIT OUTPUT");
    writeFileSync(join(root, STAMP), "0000000000000000000000000000000000000000");
    const result = sh("build_vendored_and_stamp", { PDPP_DC_REF: root });
    assert.notEqual(result.status, 0, "a failed build must fail the install");
    assert.match(result.stderr, PATTERN_BUILD_FAILED);
    assert.equal(existsSync(stale), false, "stale output must not survive a failed rebuild");
    assert.equal(existsSync(join(root, STAMP)), false, "no stamp may remain for the new HEAD");
    const isInstalled = sh("is_installed && echo INSTALLED || echo NOT_INSTALLED", { PDPP_DC_REF: root });
    assert.match(isInstalled.stdout, PATTERN_NOT_INSTALLED);
    assert.ok(git("rev-parse", "HEAD").stdout.trim().length > 0);
  });

  it("refuses to stamp when a build exits zero but emits no output", () => {
    const silent = "reference-implementation/vendor/cli";
    const { root } = fakeCheckout("silent", { [silent]: "true" });
    const result = sh("build_vendored_and_stamp", { PDPP_DC_REF: root });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, PATTERN_MISSING_OR_EMPTY);
    assert.equal(existsSync(join(root, STAMP)), false);
  });
});

describe("target provenance: reports describe what actually ran", () => {
  it("supplies the startup issuer only for clean pinned builds with audited loopback startup", () => {
    const older = "59a3fb480e7f3e2d68d46b1e4ee2cb23d505d113";
    const newer = "833207b332a36f3a81cee103a1f4b625a267c3ef";
    const unknown = "1".repeat(40);
    for (const [name, head, pin, installed, port, expected] of [
      ["older", older, older, "0", "10000", ["http://localhost:10000"]],
      ["newer", newer, newer, "0", "10002", ["http://localhost:10002"]],
      ["unknown", unknown, unknown, "0", "10000", undefined],
      ["off-pin", newer, older, "0", "10000", undefined],
      ["dirty-or-unstamped", older, older, "1", "10000", undefined],
    ] as const) {
      const output = join(scratch, `issuer-${name}`);
      mkdirSync(output);
      const result = sh(
        `
        checkout_head() { printf '%s' "$FIXTURE_HEAD"; }
        is_installed() { return "$FIXTURE_INSTALL_STATUS"; }
        git() { printf 'fixture-tree'; }
        OUT_DIR="$FIXTURE_OUT"; RUN_DIR="$FIXTURE_OUT"; AS_PORT="$FIXTURE_AS_PORT"; RS_PORT=10001
        write_target_config
        `,
        {
          PDPP_DC_REF: scratch,
          PDPP_DC_PIN: pin,
          FIXTURE_HEAD: head,
          FIXTURE_INSTALL_STATUS: installed,
          FIXTURE_OUT: output,
          FIXTURE_AS_PORT: port,
        }
      );
      assert.equal(result.status, 0, result.stderr);
      const adapter = new ReferenceAsAdapter(JSON.parse(readFileSync(join(output, "target.json"), "utf8")));
      assert.equal(adapter.authorizationServerUrl, `http://127.0.0.1:${port}`, name);
      assert.deepEqual(adapter.expectedAuthorizationServers, expected, name);
    }
  });

  it("gives the real adapter wildcard fields from the registered fixture only on the audited checkout", async (t) => {
    const auditedHead = "833207b332a36f3a81cee103a1f4b625a267c3ef";
    const fixture = join(scratch, "registered-github.json");
    // Include a declared field absent from the template and the record seed.
    writeFileSync(
      fixture,
      JSON.stringify({
        streams: [
          {
            name: "repositories",
            schema: {
              properties: { id: { type: "string" }, fixture_only: { type: "string" } },
              required: ["id"],
            },
          },
        ],
      })
    );
    t.mock.method(globalThis, "fetch", (url: string) => {
      assert.equal(url, "http://127.0.0.1:10000/oauth/register");
      return Response.json({ client_id: "fixture-client" });
    });

    for (const [name, head, installed, manifest] of [
      ["audited", auditedHead, "0", fixture],
      ["other-version", "1".repeat(40), "0", fixture],
      ["dirty-or-unstamped", auditedHead, "1", fixture],
      ["registration-failed", auditedHead, "0", ""],
    ] as const) {
      const output = join(scratch, `wildcard-${name}`);
      mkdirSync(output);
      const result = sh(
        `
        checkout_head() { printf '%s' "$FIXTURE_HEAD"; }
        is_installed() { return "$FIXTURE_INSTALL_STATUS"; }
        git() { printf 'fixture-tree'; }
        OUT_DIR="$FIXTURE_OUT"; RUN_DIR="$FIXTURE_OUT"; AS_PORT=10000; RS_PORT=10001
        REGISTERED_GITHUB_MANIFEST="$FIXTURE_MANIFEST"
        write_target_config
        `,
        {
          PDPP_DC_REF: scratch,
          PDPP_DC_PIN: head,
          FIXTURE_HEAD: head,
          FIXTURE_INSTALL_STATUS: installed,
          FIXTURE_OUT: output,
          FIXTURE_MANIFEST: manifest,
        }
      );
      assert.equal(result.status, 0, result.stderr);
      const adapter = new ReferenceAsAdapter(JSON.parse(readFileSync(join(output, "target.json"), "utf8")));
      // biome-ignore lint/performance/noAwaitInLoops: Each config is verified independently.
      const { streams } = await adapter.setup();
      assert.deepEqual(
        streams.find((stream) => stream.name === "repositories")?.expectedUnnarrowedWildcardFields,
        name === "audited" ? ["fixture_only", "id"] : undefined,
        name
      );
      assert.equal(streams.find((stream) => stream.name === "starred")?.expectedUnnarrowedWildcardFields, undefined);
    }
  });

  it("pins clean stamped deployments reproducibly and leaves dirty or off-pin runs unpinned", () => {
    const { root, git } = fakeCheckout("review-identity", {});
    const seedDirectory = join(root, "reference-implementation", "fixtures", "seed-manifests");
    mkdirSync(seedDirectory, { recursive: true });
    writeFileSync(join(seedDirectory, "github.json"), "{}\n");
    writeFileSync(join(root, "package-lock.json"), "{}\n");
    assert.equal(git("add", ".").status, 0);
    assert.equal(git("commit", "-q", "-m", "pin fixture inputs").status, 0);
    const head = git("rev-parse", "HEAD").stdout.trim();
    const env = { PDPP_DC_REF: root, PDPP_DC_PIN: head };
    const built = sh("build_vendored_and_stamp", env);
    assert.equal(built.status, 0, built.stderr);

    const deploymentFile = "deployment-manifest.json";
    const fixtureFile = "adapter-fixture-manifest.json";
    function writeConfig(name: string, port: string, overrides = {}) {
      const output = join(scratch, name);
      mkdirSync(output);
      const result = sh(
        'OUT_DIR="$REVIEW_OUT"; RUN_DIR="$REVIEW_OUT"; AS_PORT="$REVIEW_PORT"; RS_PORT=10001; write_target_config',
        { ...env, REVIEW_OUT: output, REVIEW_PORT: port, ...overrides }
      );
      assert.equal(result.status, 0, result.stderr);
      return { output, config: JSON.parse(readFileSync(join(output, "target.json"), "utf8")) };
    }
    const first = writeConfig("review-first", "10000");
    const second = writeConfig("review-second", "10002");
    assert.notEqual(first.config.asUrl, second.config.asUrl);
    assert.deepEqual(first.config.reviewIdentity, second.config.reviewIdentity);
    const deployment = readFileSync(join(first.output, deploymentFile), "utf8");
    const fixture = readFileSync(join(first.output, fixtureFile), "utf8");
    assert.deepEqual(first.config.reviewIdentity, {
      deploymentSha256: createHash("sha256").update(deployment).digest("hex"),
      adapterFixtureSha256: createHash("sha256").update(fixture).digest("hex"),
    });
    assert.equal(JSON.parse(deployment).gitCommit, head);
    assert.equal(JSON.parse(deployment).gitTree, git("rev-parse", "HEAD^{tree}").stdout.trim());
    assert.ok(!fixture.includes(first.config.dcrInitialAccessToken));
    assert.ok(!fixture.includes(first.config.introspectionCredentials.clientSecret));
    assert.ok(!fixture.includes(first.config.asUrl));

    const otherPin = head.startsWith("0") ? "1".repeat(40) : "0".repeat(40);
    const offPin = writeConfig("review-off-pin", "10000", { PDPP_DC_PIN: otherPin, PDPP_DC_ALLOW_UNPINNED: "1" });
    writeFileSync(join(root, "local-change.txt"), "uncommitted");
    const dirty = writeConfig("review-dirty", "10000");
    for (const run of [offPin, dirty]) {
      assert.equal(run.config.reviewIdentity, undefined);
      assert.equal(existsSync(join(run.output, deploymentFile)), false);
      assert.equal(existsSync(join(run.output, fixtureFile)), false);
    }
  });

  it("refuses a checkout off the pin without the explicit override", () => {
    const { root, git } = fakeCheckout("unapproved-head", {});
    const head = git("rev-parse", "HEAD").stdout.trim();
    const pin = head.startsWith("0") ? "1".repeat(40) : "0".repeat(40);
    const result = sh("check_pin", { PDPP_DC_REF: root, PDPP_DC_PIN: pin, PDPP_DC_ALLOW_UNPINNED: "" });
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stderr, PATTERN_OFF_PIN);
    assert.ok(result.stderr.includes(head));
  });

  it("labels the actual checkout and dirty state when an unpinned run is explicitly allowed", () => {
    const { root, git } = fakeCheckout("approved-unpinned", {});
    const head = git("rev-parse", "HEAD").stdout.trim();
    const pin = head.startsWith("0") ? "1".repeat(40) : "0".repeat(40);
    writeFileSync(join(root, "local-note.txt"), "uncommitted fixture");
    const result = sh("check_pin; actual_target_version", {
      PDPP_DC_REF: root,
      PDPP_DC_PIN: pin,
      PDPP_DC_ALLOW_UNPINNED: "1",
    });
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stderr, PATTERN_UNCOMMITTED);
    assert.equal(
      result.stdout,
      `data-connect@${head} reference-implementation (UNPINNED override; pin is ${pin.slice(0, 10)}) +dirty`
    );
  });
});

describe("output directories: concurrent runs cannot share one", () => {
  it("reports a missing flock prerequisite before opening the output lock", () => {
    const out = join(scratch, "out-no-flock");
    const emptyPath = join(scratch, "no-flock-bin");
    mkdirSync(out, { recursive: true });
    mkdirSync(emptyPath, { recursive: true });
    const result = sh(`PATH="${emptyPath}"; claim_out_dir "${out}"`);
    assert.equal(result.status, 1, result.stderr);
    assert.ok(result.stderr.includes("missing prerequisite: flock"), result.stderr);
    assert.equal(existsSync(join(out, ".run.lock")), false);
  });
  it("refuses a second claim on a directory that is in use", () => {
    const out = join(scratch, "out-shared");
    mkdirSync(out, { recursive: true });
    const result = sh(
      `
      claim_out_dir "${out}"
      rc=0
      ( bash -c 'set -euo pipefail; source "${SCRIPT}"; claim_out_dir "${out}"' ) 2>/dev/null || rc=$?
      echo "second=$rc"
    `
    );
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, PATTERN_SECOND_1);
  });

  it("clears only the files a run owns, so a stale report cannot survive", () => {
    const out = join(scratch, "out-clear");
    mkdirSync(out, { recursive: true });
    writeFileSync(join(out, "report.json"), "STALE");
    writeFileSync(join(out, "deployment-manifest.json"), "STALE");
    writeFileSync(join(out, "adapter-fixture-manifest.json"), "STALE");
    writeFileSync(join(out, "server.log"), "STALE");
    writeFileSync(join(out, "notes.txt"), "mine");
    const result = sh(`claim_out_dir "${out}"`);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(existsSync(join(out, "report.json")), false);
    assert.equal(existsSync(join(out, "deployment-manifest.json")), false);
    assert.equal(existsSync(join(out, "adapter-fixture-manifest.json")), false);
    assert.equal(existsSync(join(out, "server.log")), false);
    assert.equal(readFileSync(join(out, "notes.txt"), "utf8"), "mine");
  });
});

describe("reference launcher exact case and saved-result options", () => {
  const caseId = "AS-19/authorization-code-redemption-is-not-replayable";
  it("requires the original loopback ports before starting a saved-run replay", () => {
    const out = join(scratch, "missing-ports");
    const saved = join(scratch, "old-report.json");
    writeFileSync(saved, "original");
    const result = sh(
      `
      require_checkout() { echo "checkout should not run"; exit 88; }
      unset PDPP_REF_AS_PORT PDPP_REF_RS_PORT
      cmd_run --out "$FIXTURE_OUT" --match-report "$FIXTURE_SAVED"
    `,
      { FIXTURE_OUT: out, FIXTURE_SAVED: saved }
    );
    assert.equal(result.status, 1, result.stderr);
    assert.ok(result.stderr.includes("original PDPP_REF_AS_PORT and PDPP_REF_RS_PORT"));
    assert.equal(readFileSync(saved, "utf8"), "original");
    assert.equal(existsSync(out), false);
  });

  it("passes exact selectors through sandbox as arguments and keeps the runner exit code", () => {
    const out = join(scratch, "out exact case");
    const saved = join(scratch, "original report [one].json");
    writeFileSync(saved, "original");
    const result = sh(
      `
      require_checkout() { :; }; check_pin() { :; }; cmd_install() { :; }
      test-sandbox() { printf '<%s>\\n' "$@"; return 2; }
      PDPP_REF_AS_PORT=4401 PDPP_REF_RS_PORT=4402 cmd_run --out "$FIXTURE_OUT" --case "$FIXTURE_CASE" --match-report "$FIXTURE_SAVED"
    `,
      { FIXTURE_OUT: out, FIXTURE_CASE: caseId, FIXTURE_SAVED: saved }
    );
    assert.equal(result.status, 2, result.stderr);
    assert.deepEqual(result.stdout.trim().split("\n").slice(-4), [
      "<--case>",
      `<${caseId}>`,
      "<--match-report>",
      `<${saved}>`,
    ]);
    assert.equal(readFileSync(saved, "utf8"), "original");
  });

  it("refuses direct, symlink and hard-link aliases of an owned report before clearing output", () => {
    const out = join(scratch, "out protection");
    mkdirSync(out, { recursive: true });
    const original = join(out, "report.json");
    const symlink = join(scratch, "alias to report.json");
    const hardlink = join(scratch, "hard link to report.json");
    writeFileSync(original, "original");
    symlinkSync(original, symlink);
    linkSync(original, hardlink);
    for (const input of [original, symlink, hardlink]) {
      const result = sh(
        `
        require_checkout() { :; }; check_pin() { :; }
        cmd_install() { echo "install should not run"; exit 88; }
        PDPP_REF_AS_PORT=4401 PDPP_REF_RS_PORT=4402 cmd_run --out "$FIXTURE_OUT" --match-report "$FIXTURE_SAVED"
      `,
        { FIXTURE_OUT: out, FIXTURE_SAVED: input }
      );
      assert.equal(result.status, 1, result.stderr);
      assert.ok(
        result.stderr.includes("--match-report must be outside and distinct from the run output"),
        result.stderr
      );
      assert.equal(readFileSync(original, "utf8"), "original");
    }
  });
});

describe("checkout state: a failed git status is never read as clean", () => {
  it("reports a clean checkout as clean", () => {
    const { root } = fakeCheckout("dirty-clean", {});
    const result = sh("checkout_dirty && echo DIRTY || echo CLEAN", { PDPP_DC_REF: root });
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, PATTERN_CLEAN);
    assert.doesNotMatch(result.stdout, PATTERN_DIRTY);
  });

  it("reports a modified checkout as dirty", () => {
    const { root } = fakeCheckout("dirty-modified", {});
    writeFileSync(join(root, "packages/connector-protocol/package.json"), "{}\n");
    const result = sh("checkout_dirty && echo DIRTY || echo CLEAN", { PDPP_DC_REF: root });
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, PATTERN_DIRTY);
  });

  it("treats a failed git status as dirty, not clean", () => {
    // `git status` fails with empty stdout when the checkout is not a git
    // repository, and when its .git metadata is gone; either way the checkout
    // must not be reported clean.
    const notARepo = join(scratch, "not-a-repo");
    mkdirSync(notARepo, { recursive: true });
    const missing = sh("checkout_dirty && echo DIRTY || echo CLEAN", { PDPP_DC_REF: notARepo });
    assert.equal(missing.status, 0, missing.stderr);
    assert.match(missing.stdout, PATTERN_DIRTY);

    const { root } = fakeCheckout("dirty-nogit", {});
    rmSync(join(root, ".git"), { recursive: true, force: true });
    const broken = sh("checkout_dirty && echo DIRTY || echo CLEAN", { PDPP_DC_REF: root });
    assert.equal(broken.status, 0, broken.stderr);
    assert.match(broken.stdout, PATTERN_DIRTY);
  });
});
