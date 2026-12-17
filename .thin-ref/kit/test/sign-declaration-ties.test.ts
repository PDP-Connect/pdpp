// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// What a signed declaration may close: only a test the pinned suite ties to its feature, and never a test the run recorded a pass or
// fail for. Runs on the suite's own feature-condition map (the tool reads it from the suite), and runs the real signing command in a
// dry run.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const SCRIPT = fileURLToPath(new URL("../scripts/sign-statements.mjs", import.meta.url));
const SUITE = realpathSync(fileURLToPath(new URL("../node_modules/@pdpp/conformance-suite", import.meta.url)));
const hex = (seed: string) => createHash("sha256").update(seed).digest("hex");

const BLOB_RANGE = "family:8.L2370a/captured-blob-range-advertisement";
const ELECTION = ["family:7.4-4/authorization-family-chosen-identifier-binding", "family:7.4-5/authorization-family-stable-identifier-election"];
const RETRIEVAL = "family:AS-48a/authorization-family-retrieval-policy-audit";
const UNCONDITIONAL = "family:8.L2430a/expired-checkpoint-error-envelope";

let root: string;
// The scripts are plain modules with no declaration files.
let ties: any;
let screen: any;
let records: Map<string, { id: string; item: string; condition?: string }[]>;

before(async () => {
  root = mkdtempSync(path.join(tmpdir(), "sign-ties-test-"));
  // The tie table and its check are the pinned suite's own (src/run/flip-decl-statements.ts); the kit keeps no copy.
  ties = await import(pathToFileURL(path.join(SUITE, "src/run/flip-decl-statements.ts")).href);
  screen = await import(pathToFileURL(SCRIPT).href);
  records = ties.loadTestRecords();
});
after(() => rmSync(root, { recursive: true, force: true }));

const handle = () => ({ records, suite: ties, refusals: (input: { feature: string; testIds: string[] }) => ties.tieRefusals(input, records) });
const refusals = (feature: string, testIds: string[], aliases?: Record<string, string[]>) => ties.tieRefusals({ feature, testIds }, records, aliases);

describe("the alias table", () => {
  it("names, for every feature, only triggers that exist in the pinned suite", async () => {
    const suite = (rel: string) => import(pathToFileURL(path.join(SUITE, rel)).href);
    const { CORE_RECORDS } = await suite("src/requirements/records/index.ts");
    const { capabilityItemOf } = await suite("src/report/result.ts");
    const triggers: { item: string; condition?: string }[] = CORE_RECORDS.filter((record: { trigger: { kind: string } }) => record.trigger.kind !== "unconditional").map(
      (record: { trigger: { condition: string } }) => ({ item: capabilityItemOf(record), condition: record.trigger.condition }),
    );
    for (const [feature, entries] of Object.entries(ties.FEATURE_TIES as Record<string, string[]>)) {
      for (const entry of entries) {
        const split = entry.indexOf(": ");
        const [item, condition] = split < 0 ? [entry, undefined] : [entry.slice(0, split), entry.slice(split + 2)];
        const matches = triggers.some((record) => record.item === item && (condition === undefined || record.condition === condition));
        assert.ok(matches, `${feature}: no record in the pinned suite has the trigger "${entry}"`);
      }
    }
  });

  it("makes a prose condition (core-<line>) carry its condition text", () => {
    assert.throws(() => refusals("any", ["legacy:X/y"], { any: ["core-1433"] }), /core-<line>: <condition>/u);
    assert.throws(() => refusals("any", ["legacy:X/y"], { any: ["freshness: extra"] }), /core-<line>: <condition>/u);
  });
});

describe("a test tied to the feature", () => {
  it("is not refused", () => {
    assert.deepEqual(refusals("blob-range", [BLOB_RANGE]), []);
    assert.deepEqual(refusals("identifier-election", ELECTION), []);
    // The one case that cites AS-48a..d, 5.R942-1..3b and 5.R944-1..2 cites no other record, so the declaration closes all ten.
    assert.deepEqual(refusals("declaration-retrieval", [RETRIEVAL]), []);
    assert.equal(records.get(RETRIEVAL)?.length, 10);
    assert.deepEqual(refusals("declaration-retrieval", [ELECTION[0] as string]).map(({ test }: { test: string }) => test), [ELECTION[0]]);
    assert.deepEqual(refusals("declaration-retrieval", [UNCONDITIONAL]).map(({ test }: { test: string }) => test), [UNCONDITIONAL]);
    assert.deepEqual(refusals("freshness", ["family:RS-25c/client-freshness-opens-only-at-the-declared-boundary"]), []);
  });
});

describe("a test the suite does not tie to the feature", () => {
  it("is refused when its record is unconditional, naming the test, the record and the feature", () => {
    const [refused] = refusals("identifier-election", [UNCONDITIONAL]);
    assert.equal(refused?.test, UNCONDITIONAL);
    assert.match(refused?.reason ?? "", /not conditioned on identifier-election: it cites 8\.L2430a \(unconditional\)/u);
  });

  it("is refused when it is tied to another feature", () => {
    const [refused] = refusals("freshness", [BLOB_RANGE]);
    assert.equal(refused?.test, BLOB_RANGE);
    assert.match(refused?.reason ?? "", /not conditioned on freshness: it cites 8\.L2370a \(core-2370: if range requests are supported\)/u);
  });

  it("is refused when one of several cited records is not conditioned on the feature, even if another is", () => {
    const mixed = "legacy:RS-11/continuation-is-bound-to-the-selected-contract";
    const cited = records.get(mixed) ?? [];
    assert.ok(cited.some(({ item }) => item === "multiple-http-contracts") && cited.some(({ item }) => item === "unconditional"), "the fixture cites both");
    assert.equal(refusals("multiple-http-contracts", [mixed]).length, 1);
  });

  it("is refused when the suite links no record to it, or does not have it", () => {
    assert.match(refusals("freshness", ["legacy:RS-25/freshness-advances-after-committed-collection"])[0]?.reason ?? "", /links no Core record/u);
    assert.match(refusals("freshness", ["legacy:Nope-1/not-a-test"])[0]?.reason ?? "", /links no Core record/u);
  });

  it("is never tied by its id: a feature the table does not list refuses every test, whatever the ids say", () => {
    assert.equal(refusals("owner-proposed-terms", [UNCONDITIONAL]).length, 1);
    assert.match(refusals("owner-proposed-terms", [UNCONDITIONAL])[0]?.reason ?? "", /names no trigger for feature owner-proposed-terms/u);
    assert.equal(refusals("blob-ranges", [BLOB_RANGE]).length, 1, "a misspelt feature has no alias");
    assert.equal(refusals("toString", [BLOB_RANGE]).length, 1, "nor does an inherited object key");
  });
});

describe("the committed declarations that name a Core condition", () => {
  const declared = (feature: string) =>
    JSON.parse(readFileSync(fileURLToPath(new URL(`../statements/declarations/${feature}.json`, import.meta.url)), "utf8")).tests as string[];

  it("tie the rate-limit tests through Core 2431's own condition, and the provider-actions tests through 1975-1985", () => {
    assert.deepEqual(refusals("rate-limit", declared("rate-limit")), []);
    assert.deepEqual(refusals("provider-actions", declared("provider-actions")), []);
  });

  it("cite every record the worksheet holds for them: 8.2-1 to 8.2-3 and 8.L2431a and b", () => {
    const cited = (feature: string) => new Set(declared(feature).flatMap((test) => (records.get(test) ?? []).map(({ id }) => id)));
    for (const id of ["8.2-1", "8.2-2", "8.2-3"]) assert.ok(cited("provider-actions").has(id), id);
    for (const id of ["8.L2431a", "8.L2431b"]) assert.ok(cited("rate-limit").has(id), id);
    // The suite links a Core record to family:7-1390-10 (conditioned on representative approval), so the declaration keeps it.
    assert.ok(cited("representative-approval").has("7-1390-10"));
    assert.deepEqual(refusals("representative-approval", declared("representative-approval")), []);
  });

  const slots = () =>
    readdirSync(fileURLToPath(new URL("../statements/declarations", import.meta.url)))
      .filter((name) => name.endsWith(".json"))
      .map((name) => JSON.parse(readFileSync(fileURLToPath(new URL(`../statements/declarations/${name}`, import.meta.url)), "utf8")) as { feature: string; status: string; tests: string[] });

  it("leave no ready declaration with a test the suite does not tie to its feature (no unconditional or unlinked record)", () => {
    for (const slot of slots().filter(({ status }) => status === "ready")) assert.deepEqual(refusals(slot.feature, slot.tests), [], slot.feature);
  });

  it("hold no declaration for security-ending: the operator's security ending is offered and its cases are measured", () => {
    assert.equal(slots().some(({ feature }) => feature === "security-ending"), false);
    assert.equal(slots().some(({ feature }) => feature === "owner-filter"), false, "the exact-filter test is measured, not declared");
  });

  it("do not list a test the run measures or the suite makes unconditional", () => {
    const listed = declared("provider-actions");
    assert.ok(!listed.some((test) => test.startsWith("family:RS-27a/") || test.startsWith("family:RS-27b/")));
  });
});

describe("a recorded pass or fail", () => {
  it("is read from both report formats, per record too, and never from not-run", () => {
    const report = { clauseCases: [{ caseId: "RS-1/one", outcome: "fail" }], requirements: [{ cases: [
      { caseId: "RS-1/two", outcome: "pass" },
      { caseId: "RS-1/pending", outcome: "not-run" },
      { caseId: "RS-1/partial", outcome: "inconclusive", byRecord: { x: { outcome: "fail" } } },
    ] }] };
    const assessment = {
      required: [{ caseId: "RS-2/three@7.1-1", requirement: { id: "7.1-1" }, outcome: "pass" }],
      should: [{ caseId: "RS-3/four", outcome: "fail" }],
      may: [{ caseId: "RS-4/five@8.1-1", legacy: { caseId: "RS-4/five" }, outcome: "pass" }, { caseId: "RS-5/unobserved", outcome: "not-run" }],
    };
    assert.deepEqual([...screen.observedDeclarationCaseIds(report, assessment)].sort(), [
      "family:RS-2/three", "family:RS-3/four", "legacy:RS-1/one", "legacy:RS-1/partial", "legacy:RS-1/two", "legacy:RS-4/five",
    ]);
  });

  it("refuses a declaration that lists a test with a recorded pass or fail, tied or not", () => {
    const item = { feature: "identifier-election", testIds: ELECTION };
    assert.deepEqual(screen.declarationRefusals(item, { observedCaseIds: new Set(), testRecords: handle() }), []);
    const refused = screen.declarationRefusals(item, { observedCaseIds: new Set([ELECTION[1]]), testRecords: handle() });
    assert.deepEqual(refused.map(({ test }: { test: string }) => test), [ELECTION[1]]);
    assert.match(refused[0].reason, /recorded a pass or fail/u);
  });
});

describe("the signing step", () => {
  const IDENTITY = ["--party-id", "Vana Foundation", "--signer-name", "Jane Doe", "--signer-title", "Head of Engineering", "--signer-org", "Vana Foundation"];

  function makeRun(recorded?: unknown) {
    const run = mkdtempSync(path.join(root, "run-"));
    const [ps, account, config] = [hex("ps"), hex("account"), hex("config")];
    writeFileSync(path.join(run, "subject-pins.json"), JSON.stringify({ version: 1, artifactSha256: [ps, account], configSha256: config, components: { personalServer: { sha256: ps }, account: { sha256: account }, config: { sha256: config } } }));
    if (recorded) writeFileSync(path.join(run, "assessment.json"), JSON.stringify(recorded));
    return run;
  }
  function makeDeclarations(rows: Record<string, string[]>) {
    const dir = mkdtempSync(path.join(root, "decl-"));
    for (const [feature, tests] of Object.entries(rows)) {
      writeFileSync(path.join(dir, `${feature}.json`), JSON.stringify({ feature, whatItIs: "x", answer: `Vana's Personal Server does not offer ${feature} on this deployment`, evidence: "e", core: "c", tests, evidenceMethod: "declaration", status: "ready" }));
    }
    return dir;
  }
  const dryRun = (run: string, decls: string, out: string) =>
    spawnSync(process.execPath, [SCRIPT, "--run", run, "--suite", SUITE, "--slots", mkdtempSync(path.join(root, "noslots-")), "--declarations", decls, "--config-dir", mkdtempSync(path.join(root, "cfg-")), "--out", out, "--dry-run", ...IDENTITY], { encoding: "utf8", env: { ...process.env, TMPDIR: root } });

  it("signs rows whose tests are all tied, and verifies them", () => {
    const out = mkdtempSync(path.join(root, "out-"));
    const run = makeRun();
    const done = dryRun(run, makeDeclarations({ "blob-range": [BLOB_RANGE], "identifier-election": ELECTION }), out);
    assert.equal(done.status, 0, done.stdout + done.stderr);
    const checked = spawnSync(process.execPath, [SCRIPT, "--verify-declarations", out, "--run", run, "--suite", SUITE], { encoding: "utf8" });
    assert.deepEqual(Object.keys(JSON.parse(checked.stdout)).sort(), [BLOB_RANGE, ...ELECTION].sort());
  });

  it("refuses the whole step, writes nothing, and names the test and feature, when a row lists an untied test", () => {
    const out = mkdtempSync(path.join(root, "out-"));
    const done = dryRun(makeRun(), makeDeclarations({ "blob-range": [BLOB_RANGE], "identifier-election": [...ELECTION, UNCONDITIONAL] }), out);
    assert.equal(done.status, 1, done.stdout + done.stderr);
    assert.match(done.stdout, /NOT SIGNED declaration identifier-election: 1 of 3 test\(s\) refused\n {2}family:8\.L2430a\/expired-checkpoint-error-envelope: not conditioned on identifier-election/u);
    assert.ok(!/NOT SIGNED declaration blob-range/u.test(done.stdout));
    assert.deepEqual(readdirSync(out), []);
  });

  it("refuses the step for a feature with no alias", () => {
    const out = mkdtempSync(path.join(root, "out-"));
    const done = dryRun(makeRun(), makeDeclarations({ "owner-proposed-terms": [UNCONDITIONAL] }), out);
    assert.equal(done.status, 1);
    assert.match(done.stdout, /NOT SIGNED declaration owner-proposed-terms[^]*names no trigger for feature owner-proposed-terms/u);
  });

  it("refuses the step when the run recorded a pass for a listed test, and verification closes nothing for it", () => {
    const recorded = { required: [{ caseId: "8.L2370a/captured-blob-range-advertisement@8.L2370a", requirement: { id: "8.L2370a" }, outcome: "pass" }] };
    const out = mkdtempSync(path.join(root, "out-"));
    const done = dryRun(makeRun(recorded), makeDeclarations({ "blob-range": [BLOB_RANGE] }), out);
    assert.equal(done.status, 1, done.stdout + done.stderr);
    assert.match(done.stdout, new RegExp(`NOT SIGNED declaration blob-range: 1 of 1 test\\(s\\) refused\\n {2}${BLOB_RANGE}: the run recorded a pass or fail`, "u"));
    assert.deepEqual(readdirSync(out), []);

    // The same row signed for a run that recorded nothing is not honoured against a run that records a fail.
    const clean = makeRun();
    const signedOut = mkdtempSync(path.join(root, "out-"));
    assert.equal(dryRun(clean, makeDeclarations({ "blob-range": [BLOB_RANGE] }), signedOut).status, 0);
    const failed = makeRun({ required: [{ caseId: "8.L2370a/captured-blob-range-advertisement@8.L2370a", requirement: { id: "8.L2370a" }, outcome: "fail" }] });
    writeFileSync(path.join(failed, "subject-pins.json"), JSON.stringify(JSON.parse(spawnSync("cat", [path.join(clean, "subject-pins.json")], { encoding: "utf8" }).stdout)));
    const checked = spawnSync(process.execPath, [SCRIPT, "--verify-declarations", signedOut, "--run", failed, "--suite", SUITE], { encoding: "utf8" });
    assert.deepEqual(JSON.parse(checked.stdout), {});
    assert.match(checked.stderr, /declaration blob-range closes nothing: the row is refused because 1 of its 1 test\(s\) cannot be closed by it: family:8\.L2370a\/captured-blob-range-advertisement \(the run recorded a pass or fail/u);
  });
});
