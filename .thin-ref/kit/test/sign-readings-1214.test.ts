// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Protected risk: a reading of the product's own words, which only a person can judge, is signed for words the signer did not
// read, survives a change of the words, or is closed by one statement when the run waited for two texts. The signer builds
// its statements from the exact text the run captured and binds each to that text's digest. Keys here are made by the command
// under test inside a temporary directory the test removes; nothing real is signed.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { readingSha256, readingSlots } from "../scripts/reading-slots.mjs";

const SCRIPT = fileURLToPath(new URL("../scripts/sign-statements.mjs", import.meta.url));
const SUITE = path.join(realpathSync(fileURLToPath(new URL("../node_modules/@pdpp/conformance-suite", import.meta.url))));
const suiteModule = (rel: string) => import(pathToFileURL(path.join(SUITE, rel)).href);
const hex = (seed: string) => createHash("sha256").update(seed).digest("hex");
const SUBJECT_ID = `sha256:${hex("vana-personal-server")}`;
const IDENTITY = ["--party-id", "Vana Foundation", "--signer-name", "Jane Doe", "--signer-title", "Head of Engineering", "--signer-org", "Vana Foundation"];
const pins = { version: 1, artifactSha256: [hex("ps"), hex("account")], configSha256: hex("config") };

// Two records read the same claims text; the second also reads a policy text.
const CLAIMS = "categories: requester,client-claims\nclient-claims: {requester} says: A promise. Not enforced.";
const POLICY = "categories: requester,policy\npolicy: Policy Purpose: personalization";
const reading = (kind: string, text: string, asks: string) => ({ kind, text, asks, sha256: readingSha256(kind, text) });
const CLAIMS_READING = reading("final owner review, claim-register", CLAIMS, "whether the claims are apart from the enforced terms");
const POLICY_READING = reading("final owner review, policy-register", POLICY, "whether the policy is apart from the enforced terms");
const ONE = "6.R1051-2";
const TWO = "6.R1069-1";

let root: string;
let noDeclarations: string;
let noSlots: string;
let run: string;
let reportFile: string;

async function reportWith(claims: typeof CLAIMS_READING) {
  const { buildAssessmentReport } = await suiteModule("src/report/result.ts");
  const { reason } = await suiteModule("src/report/verdict.ts");
  const { CORE_RECORDS } = await suiteModule("src/requirements/records/index.ts");
  const record = (id: string) => CORE_RECORDS.find((r: { id: string }) => r.id === id);
  const waiting = (caseId: string, readings: unknown[]) => ({
    caseId,
    outcome: "not-run",
    reason: reason.input("statement-list", "A person's reading of the captured text."),
    evidence: [{ source: "capture", observation: "The final review was captured." }],
    observedPass: true,
    readings,
  });
  return buildAssessmentReport({
    subject: { id: SUBJECT_ID, version: "1", limits: [] },
    plan: [
      { caseId: "one", requirement: record(ONE) },
      { caseId: "two", requirement: record(TWO) },
    ],
    results: [waiting("one", [claims]), waiting("two", [claims, POLICY_READING])],
  });
}

before(async () => {
  root = mkdtempSync(path.join(tmpdir(), "sign-readings-test-"));
  noDeclarations = mkdtempSync(path.join(root, "no-declarations-"));
  noSlots = mkdtempSync(path.join(root, "no-slots-"));
  const report = await reportWith(CLAIMS_READING);
  run = mkdtempSync(path.join(root, "run-"));
  writeFileSync(path.join(run, "subject-pins.json"), JSON.stringify(pins));
  writeFileSync(path.join(run, "assessment.json"), JSON.stringify(report));
  reportFile = path.join(root, "joined.page.json.private.json");
  writeFileSync(reportFile, JSON.stringify(report));
});
after(() => rmSync(root, { recursive: true, force: true }));

function sign(input: string) {
  const cfg = mkdtempSync(path.join(root, "cfg-"));
  const out = mkdtempSync(path.join(root, "out-"));
  const done = spawnSync(
    process.execPath,
    [SCRIPT, "--run", run, "--suite", SUITE, "--slots", noSlots, "--declarations", noDeclarations, "--config-dir", cfg, "--out", out, "--report", reportFile, ...IDENTITY],
    { input, encoding: "utf8", env: { ...process.env, TMPDIR: root } },
  );
  return { done, out };
}

describe("the slots come from the words the run captured", () => {
  it("makes one slot per text and question, naming every record that reads it", async () => {
    const { slots, refused } = readingSlots(await reportWith(CLAIMS_READING));
    assert.deepEqual(refused, []);
    assert.equal(slots.length, 2);
    const claims = slots.find((slot) => slot.readings[0] === CLAIMS_READING.sha256);
    const policy = slots.find((slot) => slot.readings[0] === POLICY_READING.sha256);
    assert.deepEqual(claims?.requirementIds, [ONE, TWO]);
    assert.equal(claims?.text, CLAIMS);
    assert.deepEqual(policy?.requirementIds, [TWO]);
  });

  it("offers no slot for text that does not hash to its digest", async () => {
    const report = await reportWith({ ...CLAIMS_READING, text: `${CLAIMS} (edited)` });
    const { slots, refused } = readingSlots(report);
    assert.equal(slots.some((slot: { readings: readonly string[] }) => slot.readings[0] === CLAIMS_READING.sha256), false);
    assert.deepEqual(refused.map(({ requirementId }: { requirementId: string }) => requirementId), [ONE, TWO]);
  });
});

describe("a signed reading closes the record for those words only", () => {
  it("signs a statement for each text it is shown, naming its digest, and the suite attests both records", async () => {
    const { done, out } = sign("aay");
    const statements = JSON.parse(readFileSync(path.join(out, "statements.json"), "utf8"));
    assert.equal(statements.length, 2);
    assert.deepEqual(statements.map(({ readings }: { readings: string[] }) => readings[0]).sort(), [CLAIMS_READING.sha256, POLICY_READING.sha256].sort());
    assert.match(done.stdout, /2 statement\(s\) ready to review \(2 about the product's own words\)/u);
    assert.match(done.stdout, /\| client-claims: \{requester\} says: A promise\. Not enforced\./u);
    assert.match(done.stdout, /2 of 2 slot\(s\) closed/u);
    assert.doesNotMatch(done.stdout, /NOT CLOSED/u);
  });

  it("closes nothing when the product shows other words later", async () => {
    const { out } = sign("aay");
    const read = (name: string) => JSON.parse(readFileSync(path.join(out, name), "utf8"));
    const { buildAttestationContext, readStatements } = await suiteModule("src/report/publish.ts");
    const { screenAttestations, subjectSha256 } = await suiteModule("src/report/attestation.ts");
    const context = buildAttestationContext({ now: new Date(), subject: read("subject.json"), trustRoot: read("trust-root.json") });
    const later = await reportWith({ ...CLAIMS_READING, text: `${CLAIMS} Changed.`, sha256: readingSha256(CLAIMS_READING.kind, `${CLAIMS} Changed.`) });
    const screened = screenAttestations({ ...later, subjectPinDigest: subjectSha256(context.subject) }, readStatements(read("statements.json")), context);
    assert.deepEqual(screened.slots, []);
    assert.ok(screened.refused.flatMap(({ refusals }: { refusals: { reason: string }[] }) => refusals.map(({ reason }) => reason)).includes("text-changed"));
  });

  it("signs nothing for a text the signer skips, and the record waits for it", () => {
    const { done, out } = sign("ss");
    assert.match(done.stdout, /Nothing accepted\. Nothing was signed\./u);
    assert.throws(() => readFileSync(path.join(out, "statements.json"), "utf8"));
  });
});
