// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Protected risk: the signing command signs for a party the real report does not name, so the suite's admissions check covers
// no slot, or screens the statements against an invented plan instead of the run's own report, so a slot whose real evidence is
// an observed pass plus a statement residue is shown as refused. Every key is made by the command under test inside a temporary
// directory the test removes.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const SCRIPT = fileURLToPath(new URL("../scripts/sign-statements.mjs", import.meta.url));
const SUITE = path.join(realpathSync(fileURLToPath(new URL("../node_modules/@pdpp/conformance-suite", import.meta.url))));
const suiteModule = (rel: string) => import(pathToFileURL(path.join(SUITE, rel)).href);
const hex = (seed: string) => createHash("sha256").update(seed).digest("hex");
// What a real run records: a digest of the target label, not the organisation's name.
const SUBJECT_ID = `sha256:${hex("vana-personal-server")}`;
const IDENTITY = ["--party-id", "Vana Foundation", "--signer-name", "Jane Doe", "--signer-title", "Head of Engineering", "--signer-org", "Vana Foundation"];
const SIGNER = "Jane Doe, Head of Engineering, Vana Foundation";
// A record decided by an exchange (not a signed-statement record) whose cases observed and passed what they can see.
const RESIDUE_RECORD = "4.11-2";

let root: string;
let noDeclarations: string;
let slots: string;
let run: string;
let reportFile: string;

const pins = { version: 1, artifactSha256: [hex("ps"), hex("account")], configSha256: hex("config") };

before(async () => {
  root = mkdtempSync(path.join(tmpdir(), "sign-real-report-test-"));
  noDeclarations = mkdtempSync(path.join(root, "no-declarations-"));
  slots = mkdtempSync(path.join(root, "slots-"));
  writeFileSync(
    path.join(slots, `${RESIDUE_RECORD}.json`),
    JSON.stringify({
      _slot: { status: "ready", coreLine: 100, coreText: "Core sentence.", reviewState: "second read: AGREE; src/file.ts:1-9" },
      requirementIds: [RESIDUE_RECORD],
      statement: "We warrant the statement part.",
    }),
  );
  const { buildAssessmentReport } = await suiteModule("src/report/result.ts");
  const { reason } = await suiteModule("src/report/verdict.ts");
  const { CORE_RECORDS } = await suiteModule("src/requirements/records/index.ts");
  const record = CORE_RECORDS.find((r: { id: string }) => r.id === RESIDUE_RECORD);
  assert.notEqual(record.evidenceMethod, "signed-statement");
  const report = buildAssessmentReport({
    subject: { id: SUBJECT_ID, version: "1", limits: [] },
    plan: [{ caseId: "a", requirement: record }],
    results: [
      {
        caseId: "a",
        outcome: "not-run",
        reason: reason.input("statement-list", "The cases exercise only part of this clause."),
        evidence: [{ source: "case/a", observation: "The server answered as the clause requires." }],
        observedPass: true,
      },
    ],
  });
  // The run's own shard report records this subject but no pin digest (it was made without --statements-dir).
  run = mkdtempSync(path.join(root, "run-"));
  writeFileSync(path.join(run, "subject-pins.json"), JSON.stringify(pins));
  writeFileSync(path.join(run, "assessment.json"), JSON.stringify(report));
  reportFile = path.join(root, "joined.page.json.private.json");
  writeFileSync(reportFile, JSON.stringify(report));
});
after(() => rmSync(root, { recursive: true, force: true }));

function sign(more: string[]) {
  const cfg = mkdtempSync(path.join(root, "cfg-"));
  const out = mkdtempSync(path.join(root, "out-"));
  const done = spawnSync(
    process.execPath,
    [SCRIPT, "--run", run, "--suite", SUITE, "--slots", slots, "--declarations", noDeclarations, "--config-dir", cfg, "--out", out, ...IDENTITY, ...more],
    { input: "ay", encoding: "utf8", env: { ...process.env, TMPDIR: root } },
  );
  return { done, out };
}

describe("the signed subject comes from the run's report", () => {
  it("signs for the report's subject id, and the trust root maps the signer to it", () => {
    const { done, out } = sign(["--report", reportFile]);
    const read = (name: string) => JSON.parse(readFileSync(path.join(out, name), "utf8"));
    assert.equal(read("subject.json").party.id, SUBJECT_ID);
    assert.deepEqual(read("trust-root.json").principals, { [SIGNER]: SUBJECT_ID });
    assert.match(done.stdout, /1 of 1 slot\(s\) closed/u);
  });

  it("falls back to the shards' assessment.json subject when no report is given", () => {
    const { out } = sign([]);
    assert.equal(JSON.parse(readFileSync(path.join(out, "subject.json"), "utf8")).party.id, SUBJECT_ID);
  });

  it("makes the suite's own admissions guard pass: party id equals the report's subject id", async () => {
    const { out } = sign(["--report", reportFile]);
    const { buildAttestationContext, readStatements } = await suiteModule("src/report/publish.ts");
    const { screenAttestations } = await suiteModule("src/report/attestation.ts");
    const read = (name: string) => JSON.parse(readFileSync(path.join(out, name), "utf8"));
    const context = buildAttestationContext({ now: new Date(), subject: read("subject.json"), trustRoot: read("trust-root.json") });
    const report = { ...JSON.parse(readFileSync(reportFile, "utf8")), subjectPinDigest: (await suiteModule("src/report/attestation.ts")).subjectSha256(context.subject) };
    assert.equal(context.subject.party.id, report.subject.id);
    const screened = screenAttestations(report, readStatements(read("statements.json")), context);
    assert.equal(screened.accepted.length, 1);
    assert.equal(screened.refused.length, 0);
  });
});

describe("the statements are screened against the real report", () => {
  it("accepts a slot whose evidence is an observed pass plus a statement residue", () => {
    const { done } = sign(["--report", reportFile]);
    assert.doesNotMatch(done.stdout, /NOT CLOSED/u);
    assert.match(done.stdout, /joined report/u);
  });

  it("refuses an unknown report file", () => {
    const { done } = sign(["--report", path.join(root, "missing.json")]);
    assert.equal(done.status, 64);
  });
});
