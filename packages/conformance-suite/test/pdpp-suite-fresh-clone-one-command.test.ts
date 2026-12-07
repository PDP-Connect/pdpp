// Guards the one documented command that assesses the bundled reference target from a clean clone.
// The command must install the workspace dependencies before it runs the suite, run the suite from
// its package directory against the bundled target, and write all five report files. Its exit code
// must be the suite's. The tests stub `pnpm` and `node` on PATH, so nothing touches the network.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const packageDir = join(dirname(fileURLToPath(import.meta.url)), "..");
const repoRoot = join(packageDir, "..", "..");
const script = join(packageDir, "scripts", "assess-bundled-reference.sh");
const launcherScript = join(packageDir, "scripts", "reference-target.sh");
const readme = join(packageDir, "README.md");
const REPORT_FILES = ["report.json", "report.md", "requirements.json", "assessment.json", "assessment.md"];
const REPORT_FLAGS = ["--json", "--markdown", "--requirements-json", "--assessment-json", "--assessment-markdown"];
const DOCUMENTED = "bash packages/conformance-suite/scripts/assess-bundled-reference.sh --out";
const INSTALL_CALL = /^pnpm install --frozen-lockfile \| cwd=.*$/u;
const SUITE_CALL = /^node --import tsx src\/cli\.ts --target reference /u;

interface Stubs {
  bin: string;
  log: string;
}

// Writes executable `pnpm` and `node` stubs that append each call and its working directory to one log.
// The node stub writes the five report files when asked, and exits with the given code.
function stubDir(root: string, nodeExit: number, writeReports: boolean, pnpmExit: number): Stubs {
  const bin = join(root, "bin");
  const log = join(root, "calls.log");
  mkdirSync(bin, { recursive: true });
  const pnpm = join(bin, "pnpm");
  const node = join(bin, "node");
  writeFileSync(pnpm, `#!/usr/bin/env bash\necho "pnpm $* | cwd=$PWD" >> "${log}"\nexit ${pnpmExit}\n`);
  const writer = [
    'prev=""',
    'for a in "$@"; do',
    '  case "$prev" in --json|--markdown|--requirements-json|--assessment-json|--assessment-markdown) printf "stub\\n" > "$a";; esac',
    '  prev="$a"',
    "done",
  ].join("\n");
  writeFileSync(
    node,
    [
      "#!/usr/bin/env bash",
      `echo "node $* | cwd=$PWD" >> "${log}"`,
      writeReports ? writer : "",
      `exit ${nodeExit}`,
      "",
    ].join("\n")
  );
  chmodSync(pnpm, 0o755);
  chmodSync(node, 0o755);
  return { bin, log };
}

function runScript(root: string, args: string[], stubs: Stubs) {
  return spawnSync("bash", [script, ...args], {
    encoding: "utf8",
    env: { PATH: `${stubs.bin}:/usr/bin:/bin`, HOME: root },
  });
}

function readCalls(log: string): string[] {
  return readFileSync(log, "utf8").trim().split("\n");
}

test("the README documents the one command, and the script it names exists", () => {
  assert.ok(existsSync(script), "the bundled-reference assessment script must exist");
  const text = readFileSync(readme, "utf8");
  assert.ok(text.includes(DOCUMENTED), `README must document: ${DOCUMENTED} <dir>`);
});

test("the command installs dependencies from the lockfile, then runs the bundled target from the package, writing all five reports", () => {
  const root = mkdtempSync(join(tmpdir(), "fresh-clone-one-command-"));
  try {
    const out = join(root, "out");
    const stubs = stubDir(root, 2, true, 0);
    const result = runScript(root, ["--out", out], stubs);
    const calls = readCalls(stubs.log);

    assert.equal(calls.length, 2, calls.join("\n"));
    assert.match(calls[0] ?? "", INSTALL_CALL, "install must come first");
    assert.ok(calls[0]?.endsWith(`cwd=${repoRoot}`), `install must run at the checkout root: ${calls[0]}`);
    assert.match(calls[1] ?? "", SUITE_CALL);
    assert.ok(calls[1]?.endsWith(`cwd=${packageDir}`), `suite must run from the package directory: ${calls[1]}`);
    for (const flag of REPORT_FLAGS) {
      assert.ok(calls[1]?.includes(` ${flag} `), `suite call must pass ${flag}: ${calls[1]}`);
    }
    for (const file of REPORT_FILES) {
      assert.ok(existsSync(join(out, file)), `${file} must be written to --out`);
    }
    assert.equal(result.status, 2, "the suite's exit code (2, incomplete evidence) must pass through");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a suite run that leaves a report file missing fails with setup exit 70, and a stale report is removed first", () => {
  const root = mkdtempSync(join(tmpdir(), "fresh-clone-one-command-"));
  try {
    const out = join(root, "out");
    mkdirSync(out, { recursive: true });
    writeFileSync(join(out, "assessment.md"), "stale from an earlier run\n");
    const stubs = stubDir(root, 0, false, 0);
    const result = runScript(root, ["--out", out], stubs);
    assert.equal(result.status, 70, result.stderr);
    assert.equal(existsSync(join(out, "assessment.md")), false, "a stale report must not survive into this run");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a failed dependency install stops the command before the suite runs", () => {
  const root = mkdtempSync(join(tmpdir(), "fresh-clone-one-command-"));
  try {
    const stubs = stubDir(root, 0, true, 1);
    const result = runScript(root, ["--out", join(root, "out")], stubs);
    const calls = readCalls(stubs.log);
    assert.equal(result.status, 70, result.stderr);
    assert.equal(calls.length, 1, "the suite must not run after a failed install");
    assert.match(calls[0] ?? "", INSTALL_CALL);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("the output directory must be outside the checkout, so a run cannot dirty it", () => {
  const root = mkdtempSync(join(tmpdir(), "fresh-clone-one-command-"));
  try {
    const stubs = stubDir(root, 0, true, 0);
    const result = runScript(root, ["--out", join(repoRoot, "reference-out")], stubs);
    assert.equal(result.status, 64, result.stderr);
    assert.equal(existsSync(stubs.log), false, "nothing may run when the output directory is inside the checkout");
    assert.equal(existsSync(join(repoRoot, "reference-out")), false, "no directory may be created inside the checkout");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// The DataConnect launcher runs the same suite inside a no-network sandbox, so this checkout's
// workspace must be installed by its install step, before the pinned DataConnect install.
function runLauncherInstall(root: string, pnpmExit: number) {
  const stubs = stubDir(root, 0, false, pnpmExit);
  const result = spawnSync(
    "bash",
    [
      "-c",
      `launcher="$1"; state="$2"; calls="$3"
source "$launcher"
STATE_ROOT="$state"
require_checkout() { :; }; check_pin() { :; }
install_locked() { echo "pinned-install" >> "$calls"; }
cmd_install`,
      "launcher",
      launcherScript,
      join(root, "state"),
      stubs.log,
    ],
    { encoding: "utf8", env: { PATH: `${stubs.bin}:/usr/bin:/bin`, HOME: root } }
  );
  return { result, stubs };
}

test("the DataConnect launcher installs this workspace before its pinned install and sandboxed suite run", () => {
  const root = mkdtempSync(join(tmpdir(), "fresh-clone-one-command-"));
  try {
    const { result, stubs } = runLauncherInstall(root, 0);
    const calls = readCalls(stubs.log);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(calls.length, 2, calls.join("\n"));
    assert.match(calls[0] ?? "", INSTALL_CALL, "the workspace install must come first");
    assert.ok(
      calls[0]?.endsWith(`cwd=${repoRoot}`),
      `the workspace install must run at the checkout root: ${calls[0]}`
    );
    assert.equal(calls[1], "pinned-install");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("the DataConnect launcher stops before any install when the workspace install fails", () => {
  const root = mkdtempSync(join(tmpdir(), "fresh-clone-one-command-"));
  try {
    const { result, stubs } = runLauncherInstall(root, 1);
    assert.notEqual(result.status, 0);
    assert.equal(readCalls(stubs.log).length, 1, "no DataConnect install may run after the workspace install fails");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
