// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { subjectSha256 } from "../src/report/attestation.ts";
import { buildAttestationContext, readableStatement, readStatements, screenAssessment } from "../src/report/publish.ts";
import { buildAssessmentReport } from "../src/report/result.ts";
import { reason } from "../src/report/verdict.ts";
import { requirementRecord } from "../src/requirements/records/index.ts";

const suite = fileURLToPath(new URL("..", import.meta.url));
const cli = fileURLToPath(new URL("../src/cli.ts", import.meta.url));
const now = "2026-12-01T00:00:00Z";
const subject = { party: { id: "example-connector" }, artifactSha256: ["a".repeat(64)], configSha256: "b".repeat(64) };
const ready = requirementRecord("8.17-2");
const pending = requirementRecord("5.3-10");
const write = (path: string, value: unknown) => writeFileSync(path, JSON.stringify(value));
const read = (path: string): unknown => JSON.parse(readFileSync(path, "utf8"));
const fakeEvidence = "Fixture-only recorded maker observation.";

function fixture(t: TestContext, includeReady: boolean) {
  const root = mkdtempSync(join(tmpdir(), "pdpp-signer-test-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const run = join(root, "run");
  const slots = join(root, "slots");
  const config = join(root, "config");
  const out = join(root, "signed");
  const testTmp = join(root, "tmp");
  for (const dir of [run, slots, testTmp]) mkdirSync(dir);
  write(join(run, "subject-pins.json"), {
    artifactSha256: subject.artifactSha256, configSha256: subject.configSha256,
    components: { product: { sha256: subject.artifactSha256[0] }, config: { sha256: subject.configSha256 } },
  });
  write(join(run, "run.json"), { format: "pdpp-run/1", status: "complete", exit: 2 });
  const plan = [ready, pending].map((requirement) => ({ caseId: `fixture/${requirement.id}`, requirement }));
  const report = {
    ...buildAssessmentReport({
      subject: { id: subject.party.id, version: "1", limits: [] },
      plan,
      results: plan.map(({ caseId }) => ({ caseId, outcome: "not-run" as const, reason: reason.fixture("signed-statement", "Signed statement") })),
    }),
    subjectPinDigest: subjectSha256(subject),
  };
  write(join(run, "assessment.json"), report);
  for (const requirement of includeReady ? [ready, pending] : [pending]) {
    write(join(slots, `${requirement.id}.json`), {
      _slot: { status: requirement === ready ? "ready" : "not-ready", coreLine: requirement.coreLine,
        coreText: requirement.text, reviewState: fakeEvidence },
      requirementIds: [requirement.id],
      statement: fakeEvidence,
    });
  }
  function sign(args: string[], input = "") {
    return spawnSync(process.execPath, [
      "--import", "tsx", cli, "sign-statements", "--run", run, "--slots", slots,
      "--party-id", subject.party.id, "--party-name", "Example Makers",
      "--config-dir", config, "--out", out, "--now", now, ...args,
    ], {
      cwd: suite,
      env: {
        ...process.env,
        HOME: root, XDG_CONFIG_HOME: root, XDG_CACHE_HOME: root, TMPDIR: testTmp,
        PDPP_SUITE_DIR: join(root, "not-the-suite"),
      },
      input, encoding: "utf8", timeout: 60_000,
    });
  }
  return { config, out, report, run, sign, slots, testTmp };
}

test("dry run screens the ready item with a throwaway key and creates no persistent identity", (t) => {
  const f = fixture(t, true);
  const done = f.sign(["--dry-run"]);
  assert.equal(done.status, 0, done.stderr + done.stdout);
  assert.match(done.stdout, /1 statement\(s\) ready to review/u);
  assert.match(done.stdout, /nothing real signed/u);
  assert.deepEqual(readdirSync(f.testTmp).filter((name) => name.startsWith("pdpp-sign-dry-")), []);
  assert.equal(existsSync(f.config), false);
  const [statement] = readStatements(read(join(f.out, "statements.json"))).map(readableStatement);
  assert.deepEqual(statement?.requirementIds, [ready.id]);
  assert.match(statement?.signer ?? "", /^DRY RUN/u);
});

test("accept-all uses the explicit temp config, confirms once and writes a screenable maker bundle", (t) => {
  const f = fixture(t, true);
  // --party-id does not supply the accountable person's name and title. Enter
  // both, keep the display-name default, then confirm the accepted items.
  const done = f.sign(["--accept-all"], "Fixture Reviewer\nMaintainer\n\ny");
  assert.equal(done.status, 0, done.stderr + done.stdout);
  assert.match(done.stdout, /Their organisation \[Example Makers\]/u);
  assert.equal((done.stdout.match(/Sign them\?/gu) ?? []).length, 1);
  assert.doesNotMatch(done.stdout + done.stderr, /BEGIN PRIVATE KEY/u);
  assert.equal(statSync(join(f.config, "signing-key.pem")).mode % 0o1000, 0o600);
  const bundle = readStatements(read(join(f.out, "statements.json")));
  assert.deepEqual(bundle.map((entry) => readableStatement(entry)?.requirementIds), [[ready.id]]);
  const context = buildAttestationContext({
    now: new Date(now), subject: read(join(f.out, "subject.json")), trustRoot: read(join(f.out, "trust-root.json")),
  });
  const screened = screenAssessment(f.report, bundle, context);
  assert.deepEqual(screened.slots?.map(({ requirementId }) => requirementId), [ready.id]);
  assert.equal(screened.refused?.length ?? 0, 0);
  assert.deepEqual(screened.records, f.report.records);
  assert.equal(screened.counts.selected.pass, 0);
});

test("a not-ready draft never creates a key or bundle, even with accept-all", (t) => {
  const f = fixture(t, false);
  const done = f.sign(["--accept-all"]);
  assert.equal(done.status, 0, done.stderr);
  assert.match(done.stdout, /1 not-ready/u);
  assert.match(done.stdout, /Nothing to sign/u);
  assert.equal(existsSync(f.config), false);
  assert.equal(existsSync(f.out), false);
});

for (const [executor, layout] of [
  ["declaration", []],
  ["collection-and-declarations", ["declarations"]],
] as const) {
  test(`${executor}: a connector slot from another source is refused before review or any key`, (t) => {
    const f = fixture(t, true);
    const wanted = { connectorKey: subject.party.id, version: "1", declarationDigest: `sha256:${"c".repeat(64)}` };
    const dir = join(f.run, "executor", ...layout);
    mkdirSync(dir, { recursive: true });
    write(join(f.run, "run.json"), { format: "pdpp-run/1", executor, status: "complete", exit: 2 });
    write(join(dir, "declaration-subject.json"), wanted);
    rmSync(join(f.run, "assessment.json"));
    rmSync(join(f.slots, `${ready.id}.json`));
    const requirement = requirementRecord("5.5-4");
    const slot = (source: typeof wanted) => write(join(f.slots, "connector.json"), {
      _slot: { status: "ready", source, coreLine: requirement.coreLine, coreText: requirement.text },
      requirementIds: [requirement.id], statement: fakeEvidence,
    });
    for (const wrong of [
      { ...wanted, connectorKey: "different-connector" },
      { ...wanted, version: "2" },
      { ...wanted, declarationDigest: `sha256:${"d".repeat(64)}` },
    ]) {
      slot(wrong);
      const refused = f.sign(["--accept-all"]);
      assert.equal(refused.status, 64, refused.stderr + refused.stdout);
      assert.match(refused.stderr, /fetched connector key, version and declaration digest/u);
      assert.doesNotMatch(refused.stdout, /Sign them\?/u);
      assert.equal(existsSync(f.config), false);
      assert.equal(existsSync(f.out), false);
    }
    slot(wanted);
    const accepted = f.sign(["--dry-run"]);
    assert.equal(accepted.status, 0, accepted.stderr + accepted.stdout);
    assert.match(accepted.stdout, /1 statement\(s\) ready to review/u);
    assert.equal(existsSync(f.config), false);
  });
}
