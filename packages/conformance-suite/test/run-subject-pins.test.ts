// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A thin-kit run names the build and configuration it measured (subject-pins.json), and a signed statement is screened in
// a later run of the same build: the signed subject must carry those pins, the target records it, and the report's
// subject digest then equals the one the signer signed for.
//
// Protected risk: a thin-kit run records no subject digest, so no signed statement can ever be admitted, and a statement
// signed for one build must not be screened against another.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { subjectSha256 } from "../src/report/attestation.ts";
import { wrongRun } from "../src/report/publish.ts";
import { runSubjectPins, statementScreening } from "../src/run/subject-pins.ts";
import { HttpTargetAdapter } from "../src/targets/http-target.ts";

const A = "a".repeat(40);
const B = "b".repeat(40);
const C = "c".repeat(40);
const DECL = `sha256:${"d".repeat(64)}`;
const kit = (product: string, extra: Record<string, unknown> = {}) => ({
  contract: "pdpp-conformance-controls/3",
  subject: { id: "product-under-test", pins: { suite: C, product, components: { account: B } } },
  launcher: { command: ["./launch"] },
  ...extra,
});

const signedDir = (artifactSha256: readonly string[], configSha256: string) => {
  const dir = mkdtempSync(join(tmpdir(), "run-subject-pins-"));
  for (const name of ["statements.json", "trust-root.json"]) writeFileSync(join(dir, name), "{}");
  writeFileSync(join(dir, "subject.json"), JSON.stringify({ party: { id: `sha256:${"7".repeat(64)}` }, artifactSha256, configSha256 }));
  return dir;
};

describe("the pins a run computes from its kit", () => {
  it("name the product and each component, and move with the commit but not with the suite pin", () => {
    const one = runSubjectPins(kit(A), DECL);
    const same = runSubjectPins({ ...kit(A), subject: { id: "product-under-test", pins: { suite: A, product: A, components: { account: B } } } }, DECL);
    const other = runSubjectPins(kit(B), DECL);
    assert.ok(one && same && other);
    assert.equal(one.artifactSha256.length, 2);
    assert.deepEqual(same, one);
    assert.notEqual(other.artifactSha256[0], one.artifactSha256[0]);
    assert.equal(other.configSha256, one.configSha256, "a commit is an artifact, not configuration");
  });

  it("change the configuration digest when the kit's parameters or declaration change", () => {
    const base = runSubjectPins(kit(A), DECL);
    assert.notEqual(runSubjectPins(kit(A, { launcher: { command: ["./other"] } }), DECL)?.configSha256, base?.configSha256);
    assert.notEqual(runSubjectPins(kit(A), `sha256:${"e".repeat(64)}`)?.configSha256, base?.configSha256);
  });

  it("are absent for a kit that pins no product", () => {
    assert.equal(runSubjectPins({ contract: "x", subject: { id: "s" } }, DECL), undefined);
  });
});

describe("--statements-dir", () => {
  it("screens statements signed for this run's pins, and the report digest then equals the signed subject's", () => {
    const pins = runSubjectPins(kit(A), DECL);
    assert.ok(pins);
    const dir = signedDir(pins.artifactSha256, pins.configSha256);
    const screening = statementScreening(dir, pins);
    assert.deepEqual(screening.notes, []);
    assert.deepEqual(screening.args.filter((arg) => arg.startsWith("--")), ["--statements", "--trust-root", "--subject"]);
    assert.ok(screening.subject);
    // The target records the signed subject; the report's digest of it is what the screen compares.
    const target = new HttpTargetAdapter({ targetId: "t", targetVersion: "1", baseUrl: "http://127.0.0.1:9", roles: ["authorization-server"], streams: [], subject: screening.subject, capabilities: { incrementalSync: false, ownerTokens: false, selfExport: false, separatedDeployment: false, singleUseGrants: false, views: false } });
    assert.ok(target.subject);
    assert.equal(wrongRun({ subjectPinDigest: subjectSha256(target.subject) } as never, screening.subject), undefined);
  });

  it("screens nothing, and says why, when the statements were signed for another build or configuration", () => {
    const pins = runSubjectPins(kit(A), DECL);
    const later = runSubjectPins(kit(B), DECL);
    assert.ok(pins && later);
    const wrongBuild = statementScreening(signedDir(pins.artifactSha256, pins.configSha256), later);
    assert.deepEqual(wrongBuild.args, []);
    assert.match(wrongBuild.notes.join(), /another the product or component build than this run measured/u);
    const wrongConfig = statementScreening(signedDir(pins.artifactSha256, "9".repeat(64)), pins);
    assert.deepEqual(wrongConfig.args, []);
    assert.match(wrongConfig.notes.join(), /configuration/u);
  });

  it("screens nothing when the folder lacks what sign-statements writes", () => {
    const dir = join(mkdtempSync(join(tmpdir(), "run-subject-pins-")), "empty");
    mkdirSync(dir);
    const screening = statementScreening(dir, runSubjectPins(kit(A), DECL));
    assert.deepEqual(screening.args, []);
    assert.match(screening.notes.join(), /statements\.json, trust-root\.json, subject\.json/u);
  });
});

describe("the product pin a kit is measured under (scripts/product-pin.sh)", () => {
  const script = new URL("../scripts/product-pin.sh", import.meta.url).pathname;
  const git = (cwd: string, ...args: string[]) =>
    execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.invalid", "-c", "commit.gpgsign=false", ...args], { cwd, encoding: "utf8" }).trim();
  const pinAt = (repo: string, ref: string, list: string) => execFileSync("bash", [script, repo, ref, list], { encoding: "utf8" }).trim();
  const artifacts = (product: string) => runSubjectPins(kit(product), DECL)?.artifactSha256;

  it("keeps the build pin across kit-only commits, and changes it when a product file changes", () => {
    const root = mkdtempSync(join(tmpdir(), "product-pin-"));
    const repo = join(root, "repo");
    mkdirSync(join(repo, "packages"), { recursive: true });
    mkdirSync(join(repo, "conformance"));
    writeFileSync(join(repo, "packages", "core.js"), "one");
    writeFileSync(join(repo, "package.json"), "{}");
    writeFileSync(join(repo, "conformance", "kit.json"), "a");
    const list = join(root, "product-paths");
    writeFileSync(list, "# the product\npackages\npackage.json\n");
    git(repo, "init", "-q");
    git(repo, "add", "-A");
    git(repo, "commit", "-q", "-m", "one");
    const first = git(repo, "rev-parse", "HEAD");
    writeFileSync(join(repo, "conformance", "kit.json"), "b");
    git(repo, "commit", "-q", "-am", "kit only");
    const kitOnly = git(repo, "rev-parse", "HEAD");
    writeFileSync(join(repo, "packages", "core.js"), "two");
    git(repo, "commit", "-q", "-am", "product");
    const product = git(repo, "rev-parse", "HEAD");
    assert.notEqual(first, kitOnly);
    assert.equal(pinAt(repo, first, list), pinAt(repo, kitOnly, list));
    assert.deepEqual(artifacts(pinAt(repo, first, list)), artifacts(pinAt(repo, kitOnly, list)));
    assert.notDeepEqual(artifacts(pinAt(repo, product, list)), artifacts(pinAt(repo, first, list)));
  });
});
