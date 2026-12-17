// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Protected risk: `--accept-all` signs something the signer was not asked about, or skips the signer details or the one final
// yes/no; `--run` given a top-level pair run dir signs for a mixed build, or reads one shard only. Tim reads the declaration
// document, then runs one command once. Every key here is made by the command under test in a temporary directory the test
// removes.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const SCRIPT = fileURLToPath(new URL("../scripts/sign-statements.mjs", import.meta.url));
const SUITE = path.join(realpathSync(fileURLToPath(new URL("../node_modules/@pdpp/conformance-suite", import.meta.url))));
const hex = (seed: string) => createHash("sha256").update(seed).digest("hex");
const IDENTITY = ["--party-id", "Vana Foundation", "--signer-name", "Jane Doe", "--signer-title", "Head of Engineering", "--signer-org", "Vana Foundation"];
const FEATURES = { freshness: ["legacy:RS-25/freshness-capability-is-discoverable", "family:RS-25b/uses-confirmed-successes-in-the-full-grant-scope"], "identifier-election": ["family:7.4-4/authorization-family-chosen-identifier-binding", "family:7.4-5/authorization-family-stable-identifier-election"], "blob-range": ["family:8.L2370a/captured-blob-range-advertisement"] };

let root: string;
let ids: string[];

const pinsFor = (version: string) => {
  const [ps, account, config] = [hex(`ps-${version}`), hex(`account-${version}`), hex(`config-${version}`)];
  return { version: 1, artifactSha256: [ps, account], configSha256: config, components: { personalServer: { sha256: ps }, account: { sha256: account }, config: { sha256: config } } };
};

/** A run dir holding subject-pins.json. */
function makeRun(parent: string, name: string, version: string) {
  const run = path.join(parent, name);
  mkdirSync(run, { recursive: true });
  writeFileSync(path.join(run, "subject-pins.json"), JSON.stringify(pinsFor(version)));
  return run;
}

/** A pair run the way the loop writes it: PAIR (not a directory) and siblings PAIR-s0/run, PAIR-s1/run, ... */
function makePair(versions: string[]) {
  const parent = mkdtempSync(path.join(root, "pair-"));
  const pair = path.join(parent, "pairwf-1");
  versions.forEach((version, index) => makeRun(path.join(parent, `pairwf-1-s${index}`), "run", version));
  return pair;
}

function makeStatementSlots() {
  const slots = mkdtempSync(path.join(root, "slots-"));
  for (const [index, id] of ids.entries()) {
    writeFileSync(path.join(slots, `${id}.json`), JSON.stringify({ _slot: { status: "ready", coreLine: 100 + index, coreText: `Core for ${id}.`, reviewState: "second read: AGREE" }, requirementIds: [id], statement: `We warrant ${id}.` }));
  }
  return slots;
}

function makeDeclarations() {
  const dir = mkdtempSync(path.join(root, "decl-"));
  for (const [feature, tests] of Object.entries(FEATURES)) {
    writeFileSync(path.join(dir, `${feature}.json`), JSON.stringify({
      feature, whatItIs: `What ${feature} is.`, answer: `Vana's Personal Server does not offer ${feature} on this deployment`,
      evidence: `\`packages/x/${feature}.ts:1-9\` shows it absent.`, core: `${feature} Core line 42: optional.`, tests, evidenceMethod: "declaration", status: "ready",
    }));
  }
  return dir;
}

const dirs = () => ({ cfg: mkdtempSync(path.join(root, "cfg-")), out: mkdtempSync(path.join(root, "out-")) });
const readOut = (out: string, name: string) => JSON.parse(readFileSync(path.join(out, name), "utf8"));

const run = (args: string[], input = "") =>
  spawnSync(process.execPath, [SCRIPT, "--suite", SUITE, ...args], { input, encoding: "utf8", env: { ...process.env, TMPDIR: root } });

const sign = (runDir: string, slots: string, decls: string, cfg: string, out: string, input: string, more: string[] = []) =>
  run(["--run", runDir, "--slots", slots, "--declarations", decls, "--config-dir", cfg, "--out", out, ...IDENTITY, ...more], input);

const verify = (out: string, runDir: string) => {
  const done = run(["--verify-declarations", out, "--run", runDir]);
  assert.equal(done.status, 0, done.stderr);
  return JSON.parse(done.stdout) as Record<string, string>;
};

before(async () => {
  root = mkdtempSync(path.join(tmpdir(), "sign-accept-all-test-"));
  const { CORE_RECORDS } = await import(pathToFileURL(path.join(SUITE, "src/requirements/records/index.ts")).href);
  ids = CORE_RECORDS.filter((r: { evidenceMethod: string }) => r.evidenceMethod === "signed-statement").slice(0, 2).map((r: { id: string }) => r.id).sort();
});
after(() => rmSync(root, { recursive: true, force: true }));

const ALL_TESTS = Object.values(FEATURES).flat().sort();

describe("--accept-all", () => {
  it("signs every statement and declaration item with no per-item prompt, and keeps the one final yes/no", async () => {
    const { cfg, out } = dirs();
    const runDir = makeRun(root, "run-a", "v1");
    const done = sign(runDir, makeStatementSlots(), makeDeclarations(), cfg, out, "y", ["--accept-all"]);
    assert.equal(done.status, 0, done.stdout + done.stderr);
    assert.ok(!/\[a\] accept/u.test(done.stdout), "no per-item prompt is shown");
    assert.ok(!/\[declaration \d/u.test(done.stdout) && !/\[1\/2\]/u.test(done.stdout), "no item is shown one at a time");
    assert.match(done.stdout, /--accept-all: 2 statement\(s\) and 3 declaration item\(s\)/u);
    assert.match(done.stdout, /Sign them\? \[y\] yes/u);
    assert.equal(readOut(out, "statements.json").length, 2);
    assert.deepEqual(readOut(out, "declarations.json").map((i: { feature: string }) => i.feature), ["blob-range", "freshness", "identifier-election"]);
    assert.deepEqual(Object.keys(verify(out, runDir)).sort(), ALL_TESTS);
  });

  it("signs nothing when the final answer is no, or input ends", async () => {
    const runDir = makeRun(root, "run-b", "v1");
    for (const input of ["n", ""]) {
      const { cfg, out } = dirs();
      const done = sign(runDir, makeStatementSlots(), makeDeclarations(), cfg, out, input, ["--accept-all"]);
      assert.equal(done.status, 0, done.stdout + done.stderr);
      assert.deepEqual(readdirSync(out), []);
      assert.deepEqual(readdirSync(cfg), [], "no key is made either");
    }
  });

  it("still asks for the signer details when none are given", async () => {
    const { cfg, out } = dirs();
    const runDir = makeRun(root, "run-c", "v1");
    const done = run(["--run", runDir, "--slots", makeStatementSlots(), "--declarations", makeDeclarations(), "--config-dir", cfg, "--out", out, "--accept-all"], "");
    assert.match(done.stdout, /Responsible person who signs for it: name:/u, "the signer prompts are shown");
    assert.notEqual(done.status, 0, "an empty signer name is refused");
    assert.deepEqual(readdirSync(out), [], "nothing is signed without a signer");
    assert.deepEqual(readdirSync(cfg), []);
  });

  it("running the same command again is the re-sign, for the same pins and for new pins", async () => {
    const { cfg, out } = dirs();
    const slots = makeStatementSlots();
    const decls = makeDeclarations();
    const first = makeRun(root, "run-d1", "v1");
    assert.equal(sign(first, slots, decls, cfg, out, "y", ["--accept-all"]).status, 0);
    const again = sign(first, slots, decls, cfg, out, "y", ["--accept-all"]);
    assert.equal(again.status, 0, again.stdout + again.stderr);
    assert.ok(!/void/iu.test(again.stdout), "same pins are not void");
    assert.deepEqual(Object.keys(verify(out, first)).sort(), ALL_TESTS);
    // New pins: the earlier signatures are void and the same command signs the full set again with no prompt but the last.
    const second = makeRun(root, "run-d2", "v2");
    assert.deepEqual(verify(out, second), {}, "signatures for the old pins close nothing for the new build");
    const resigned = sign(second, slots, decls, cfg, out, "y", ["--accept-all"]);
    assert.equal(resigned.status, 0, resigned.stdout + resigned.stderr);
    assert.match(resigned.stdout, /VOID:/u);
    assert.ok(!/\[a\] re-sign all|\[a\] accept/u.test(resigned.stdout));
    assert.deepEqual(Object.keys(verify(out, second)).sort(), ALL_TESTS);
    assert.deepEqual(verify(out, first), {});
  });

  it("is a no-op next to --dry-run, which already accepts everything", async () => {
    const { cfg, out } = dirs();
    const pair = makePair(["v1", "v1"]);
    const done = sign(pair, makeStatementSlots(), makeDeclarations(), cfg, out, "", ["--dry-run", "--accept-all"]);
    assert.equal(done.status, 0, done.stdout + done.stderr);
    assert.deepEqual(readdirSync(cfg), []);
  });
});

describe("--run with a top-level pair run dir", () => {
  it("reads every shard run (siblings PAIR-sN/run) and signs for their common pins", async () => {
    const { cfg, out } = dirs();
    const pair = makePair(["v1", "v1", "v1"]);
    assert.ok(!existsSync(pair), "the pair path is not itself a directory");
    const done = sign(pair, makeStatementSlots(), makeDeclarations(), cfg, out, "y", ["--accept-all"]);
    assert.equal(done.status, 0, done.stdout + done.stderr);
    assert.match(done.stdout, /pairwf-1-s0\/run, [^\n]*pairwf-1-s1\/run, [^\n]*pairwf-1-s2\/run/u);
    assert.deepEqual(readOut(out, "subject-pins.json"), pinsFor("v1"));
    assert.deepEqual(Object.keys(verify(out, pair)).sort(), ALL_TESTS);
    assert.deepEqual(Object.keys(verify(out, `${pair}-s1/run`)).sort(), ALL_TESTS, "a single shard run dir still works");
  });

  it("orders shards numerically (s2 before s10)", async () => {
    const parent = mkdtempSync(path.join(root, "pair-"));
    for (const index of [10, 2, 0]) makeRun(path.join(parent, `pairwf-1-s${index}`), "run", "v1");
    const { cfg, out } = dirs();
    const done = sign(path.join(parent, "pairwf-1"), makeStatementSlots(), makeDeclarations(), cfg, out, "n", ["--accept-all"]);
    assert.match(done.stdout, /s0\/run, [^\n]*s2\/run, [^\n]*s10\/run/u);
  });

  it("refuses when the shards ran different builds, and signs nothing", async () => {
    const { cfg, out } = dirs();
    const pair = makePair(["v1", "v1", "v2"]);
    const done = sign(pair, makeStatementSlots(), makeDeclarations(), cfg, out, "y", ["--accept-all"]);
    assert.notEqual(done.status, 0);
    assert.match(done.stderr, /different build or configuration/u);
    assert.deepEqual(readdirSync(out), []);
    assert.deepEqual(readdirSync(cfg), []);
    const checked = run(["--verify-declarations", out, "--run", pair]);
    assert.notEqual(checked.status, 0, "the verifier refuses mixed shards too");
  });

  it("says what is missing for a pair with no shard runs, and for a shard run without pins", async () => {
    const { cfg, out } = dirs();
    const none = sign(path.join(mkdtempSync(path.join(root, "pair-")), "pairwf-9"), makeStatementSlots(), makeDeclarations(), cfg, out, "y", ["--accept-all"]);
    assert.notEqual(none.status, 0);
    assert.match(none.stderr, /no subject-pins\.json/u);
    const parent = mkdtempSync(path.join(root, "pair-"));
    makeRun(path.join(parent, "pairwf-1-s0"), "run", "v1");
    mkdirSync(path.join(parent, "pairwf-1-s1", "run"), { recursive: true });
    const partial = sign(path.join(parent, "pairwf-1"), makeStatementSlots(), makeDeclarations(), cfg, out, "y", ["--accept-all"]);
    assert.notEqual(partial.status, 0);
    assert.match(partial.stderr, /pairwf-1-s1\/run has no subject-pins\.json/u);
  });

  it("accepts RUNDIR/run, and a run dir itself", async () => {
    const parent = mkdtempSync(path.join(root, "one-"));
    const inner = makeRun(path.join(parent, "pairwf-1-s0"), "run", "v1");
    const { cfg, out } = dirs();
    assert.equal(sign(path.join(parent, "pairwf-1-s0"), makeStatementSlots(), makeDeclarations(), cfg, out, "y", ["--accept-all"]).status, 0);
    assert.deepEqual(Object.keys(verify(out, inner)).sort(), ALL_TESTS);
  });
});
