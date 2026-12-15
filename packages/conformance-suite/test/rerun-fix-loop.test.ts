// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

// biome-ignore-all lint/performance/useTopLevelRegex: Each literal sits beside its assertion and runs once.

// Protected risk: a product developer fixes the top worklist item and runs `--rerun-failed`, and the suite reruns the
// wrong cases, touches cases that were fine, mixes runs from different products or configurations, or leaks a
// request or response into the part of the pack that is published. This goes through the real CLI on the bundled
// self-test target: a first run with a defect, a fix, and a rerun from the pack.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { readEvidencePack, writeEvidencePack } from "../src/report/evidence-pack.ts";
import type { PackResults } from "../src/report/rerun-pack.ts";
import { readPackResults, unitKey } from "../src/report/rerun-pack.ts";
import { selectCasesForRerun } from "../src/report/rerun-plan.ts";
import { ALL_CASES, runAssessedSuite } from "../src/suite.ts";
import { SelfTestAdapter } from "../src/targets/self-test-adapter.ts";
import { registeredFamilyCaseList } from "../src/tests/family-registry.ts";

const cli = fileURLToPath(new URL("../src/cli.ts", import.meta.url));
const adapterSource = fileURLToPath(new URL("../src/targets/self-test-adapter.ts", import.meta.url));
const tsx = import.meta.resolve("tsx");
const DEFECTIVE_CASE = "RS-10/unsupported-bracketed-shape-rejected";
const DEFECTIVE_KEY = unitKey("legacy", DEFECTIVE_CASE);
const REDACTED_RECORDS_URL = /<target-origin>\/[^"\s?]*\/records\?/gu;
const OPEN_OUTCOMES = new Set(["fail", "inconclusive", "error"]);

// The bundled self-test with its product name fixed, and a defect while PDPP_FIXTURE_DEFECT is set. Fixing the
// product between two runs is then an environment change, not a change to the target configuration.
const TARGET = `
import { SelfTestAdapter } from ${JSON.stringify(adapterSource)};
export default () => {
  const defects = process.env.PDPP_FIXTURE_DEFECT ? new Set(["ignore-unknown-params"]) : new Set();
  const adapter = new SelfTestAdapter(undefined, defects, { families: true, shortWaits: true });
  Object.defineProperty(adapter, "targetId", { value: "pdpp-self-test" });
  return adapter;
};
`;

const sha256 = (bytes: Buffer | string) => createHash("sha256").update(bytes).digest("hex");

function cliRun(cwd: string, args: readonly string[], env: Record<string, string> = {}) {
  return spawnSync(process.execPath, ["--import", tsx, cli, "--quiet", ...args], {
    cwd,
    encoding: "utf8",
    // The target below asks the self-test for its short waits, so a full run takes about two minutes, not ten.
    timeout: 600_000,
    env: { ...process.env, PDPP_FIXTURE_DEFECT: "", ...env },
  });
}

const read = (path: string) => JSON.parse(readFileSync(path, "utf8")) as unknown;
const results = (pack: string): PackResults => readPackResults(readEvidencePack(pack).results);

/** Every object key anywhere under `value`. */
function keysOf(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value.flatMap(keysOf);
  }
  if (value !== null && typeof value === "object") {
    return Object.entries(value).flatMap(([key, member]) => [key, ...keysOf(member)]);
  }
  return [];
}

describe("the fix loop: run with a pack, fix, --rerun-failed", () => {
  let dir = "";
  const first = () => join(dir, "run-1");
  const second = () => join(dir, "run-2");

  before(() => {
    dir = mkdtempSync(join(tmpdir(), "pdpp-fix-loop-"));
    writeFileSync(join(dir, "target.mjs"), TARGET);
    const run = cliRun(dir, ["--target", "target.mjs", "--evidence-pack", first()], { PDPP_FIXTURE_DEFECT: "1" });
    assert.equal(run.status, 1, run.stderr);
  });
  after(() => rmSync(dir, { recursive: true, force: true }));

  it("keeps the request and answer behind a Fail only in private/, and links to it from the worklist", () => {
    const exchanges = read(join(first(), "private/exchanges.json")) as Record<
      string,
      { exchanges: { response: { body: string } }[] }
    >;
    const defective = exchanges[DEFECTIVE_KEY];
    assert.ok(defective, "the defective case has a private exchange");
    assert.ok(defective.exchanges.length > 0);
    const body = defective.exchanges[0]?.response.body ?? "";
    assert.ok(body.length > 8);

    assert.deepEqual(readdirSync(join(first(), "public")).sort(), [
      "assessment.json",
      "report.json",
      "report.md",
      "requirements.json",
    ]);
    for (const name of readdirSync(join(first(), "public"))) {
      const text = readFileSync(join(first(), "public", name), "utf8");
      assert.ok(!text.includes(body), `public/${name} must not hold an answer body`);
      // A public observation names the request only in its redacted form (placeholder origin, stream and values), so
      // a request URL is a real one only if it is left once the redacted ones are removed.
      assert.ok(!text.replace(REDACTED_RECORDS_URL, "").includes("/records?"), `public/${name} must not hold a request URL`);
    }
    for (const name of ["report.json", "assessment.json", "requirements.json"]) {
      const keys = keysOf(read(join(first(), "public", name)));
      assert.ok(!(keys.includes("request") || keys.includes("response")), `public/${name} has an exchange`);
    }
    const markdown = readFileSync(join(first(), "public/report.md"), "utf8");
    assert.ok(markdown.startsWith("## Worklist"));
    assert.ok(markdown.includes(`private/exchanges.json, key \`${DEFECTIVE_KEY}\``));
  });

  it("reruns exactly the open cases, keeps every other result and timestamp, and links the parent", () => {
    const earlierResults = results(first());
    const open = selectCasesForRerun(earlierResults.receipts).sort((a, b) => a.localeCompare(b));
    assert.ok(open.includes(DEFECTIVE_KEY));
    assert.ok(open.length < earlierResults.receipts.length / 4, "most cases are not open");
    assert.deepEqual(
      open,
      earlierResults.receipts
        .filter(({ outcome, blocked }) => OPEN_OUTCOMES.has(outcome) || blocked)
        .map(({ caseId }) => caseId)
        .sort((a, b) => a.localeCompare(b))
    );

    // The defect is fixed: the same target, the same configuration.
    const run = cliRun(dir, ["--target", "target.mjs", "--rerun-failed", first(), "--evidence-pack", second()]);
    assert.match(run.stderr, new RegExp(`Rerunning ${open.length} open cases`, "u"));
    const laterResults = results(second());

    assert.equal(laterResults.runs.length, 2);
    const [oldRun, newRun] = laterResults.runs;
    assert.equal(oldRun?.runId, earlierResults.runs[0]?.runId);
    const byId = new Map(earlierResults.receipts.map((receipt) => [receipt.caseId, receipt]));
    assert.equal(laterResults.receipts.length, earlierResults.receipts.length);
    for (const receipt of laterResults.receipts) {
      const earlier = byId.get(receipt.caseId);
      assert.ok(earlier);
      if (open.includes(receipt.caseId)) {
        assert.equal(receipt.runId, newRun?.runId, `${receipt.caseId} was rerun`);
        assert.ok(receipt.finishedAt >= earlier.finishedAt);
      } else {
        assert.deepEqual(receipt, earlier, `${receipt.caseId} keeps its result, run and time`);
      }
    }
    const fixed = laterResults.receipts.find(({ caseId }) => caseId === DEFECTIVE_KEY);
    assert.equal(fixed?.outcome, "pass");

    // The results themselves, not only the receipts: an unselected case is not run or rewritten.
    const legacyBefore = new Map(earlierResults.legacy.map((row) => [row.caseId, row]));
    for (const row of laterResults.legacy.filter(({ caseId }) => !open.includes(unitKey("legacy", caseId)))) {
      assert.deepEqual(row, legacyBefore.get(row.caseId));
    }
    const familyBefore = new Map(earlierResults.family.map((unit) => [unit.caseId, unit]));
    for (const unit of laterResults.family.filter(({ caseId }) => !open.includes(unitKey("family", caseId)))) {
      assert.deepEqual(unit, familyBefore.get(unit.caseId));
    }

    const { manifest } = readEvidencePack(second());
    assert.equal(manifest.commandMode, "rerun-failed");
    assert.equal(manifest.parent?.manifestSha256, sha256(readFileSync(join(first(), "manifest.json"))));
    assert.equal(manifest.configurationSha256, readEvidencePack(first()).manifest.configurationSha256);
    assert.equal(manifest.parent?.manifestSha256, readEvidencePack(first()).manifestSha256);
    assert.equal(readEvidencePack(first()).manifest.parent, undefined);

    // The defective case now passes, so its Fail left the worklist and the public views.
    const exchanges = read(join(second(), "private/exchanges.json")) as Record<string, unknown>;
    assert.equal(Object.hasOwn(exchanges, DEFECTIVE_KEY), false);
  });

  it("refuses a changed configuration, naming it, before any case runs", () => {
    writeFileSync(join(dir, "changed.mjs"), `${TARGET}\n// a different configuration\n`);
    const run = cliRun(dir, [
      "--target",
      "changed.mjs",
      "--rerun-failed",
      first(),
      "--evidence-pack",
      join(dir, "refused-1"),
    ]);
    assert.equal(run.status, 1);
    assert.match(run.stderr, /does not match the pack: recorded configuration\./u);
    assert.doesNotMatch(run.stderr, /Reran/u);
    assert.throws(() => readdirSync(join(dir, "refused-1")));
  });

  it("refuses a changed pics.yaml, a different suite release and a changed pack, each by name", () => {
    // A worksheet answer changes the configuration and the capability answers the pack recorded.
    writeFileSync(
      join(dir, "pics.yaml"),
      "schemaVersion: 1\nroles:\n  - resource-server\n  - authorization-server\nitems: []\n"
    );
    const pics = cliRun(dir, [
      "--target",
      "target.mjs",
      "--rerun-failed",
      first(),
      "--evidence-pack",
      join(dir, "refused-2"),
    ]);
    rmSync(join(dir, "pics.yaml"));
    assert.equal(pics.status, 1, pics.stderr);
    assert.match(pics.stderr, /does not match the pack: .*recorded configuration/u);

    // A pack that names another suite release (rewritten with valid hashes, as another suite version would have).
    const other = join(dir, "other-suite");
    const original = results(first());
    const view = (name: string) => read(join(first(), "public", name)) as object;
    const { files: _files, format: _format, commandMode: _mode, ...identity } = readEvidencePack(first()).manifest;
    writeEvidencePack(
      other,
      { ...identity, mode: "full-suite" },
      {
        report: view("report.json"),
        markdown: readFileSync(join(first(), "public/report.md"), "utf8"),
        assessment: view("assessment.json"),
        requirements: view("requirements.json"),
      },
      {
        results: { ...original, identity: { ...original.identity, suiteSha256: "f".repeat(64) } },
        assessment: read(join(first(), "private/assessment.json")) as object,
        exchanges: read(join(first(), "private/exchanges.json")) as object,
      }
    );
    const suite = cliRun(dir, [
      "--target",
      "target.mjs",
      "--rerun-failed",
      other,
      "--evidence-pack",
      join(dir, "refused-3"),
    ]);
    assert.equal(suite.status, 1);
    assert.match(suite.stderr, /does not match the pack: suite release\./u);

    // A file edited after the run no longer matches the manifest.
    const edited = join(dir, "edited");
    cpSync(first(), edited, { recursive: true });
    writeFileSync(join(edited, "private/results.json"), "{}\n");
    const tampered = cliRun(dir, [
      "--target",
      "target.mjs",
      "--rerun-failed",
      edited,
      "--evidence-pack",
      join(dir, "refused-4"),
    ]);
    assert.equal(tampered.status, 1);
    assert.match(tampered.stderr, /private\/results\.json does not match its manifest hash/u);
  });

  it("asks for a new pack directory and refuses an existing one before running", () => {
    const missing = cliRun(dir, ["--target", "target.mjs", "--rerun-failed", first()]);
    assert.equal(missing.status, 1);
    assert.match(missing.stderr, /--evidence-pack <new directory>/u);
    const existing = cliRun(dir, ["--target", "target.mjs", "--rerun-failed", first(), "--evidence-pack", second()]);
    assert.equal(existing.status, 1);
    assert.match(existing.stderr, /new evidence-pack directory/u);
    assert.doesNotMatch(existing.stderr, /Reran/u);
    const withCase = cliRun(dir, [
      "--target",
      "target.mjs",
      "--rerun-failed",
      first(),
      "--case",
      DEFECTIVE_CASE,
      "--evidence-pack",
      join(dir, "refused-5"),
    ]);
    assert.equal(withCase.status, 1);
    assert.match(withCase.stderr, /not with --case/u);
  });

  it("reassessing the stored results without rerunning anything reproduces every record", async () => {
    const stored = results(first());
    const adapter = new SelfTestAdapter(undefined, new Set(["ignore-unknown-params"]), { families: true });
    const { assessment } = await runAssessedSuite(
      adapter,
      ALL_CASES,
      {
        rerun: {
          caseIds: { family: new Set(), legacy: new Set() },
          previous: { legacy: stored.legacy, family: stored.family },
          startedAt: stored.runs[0]?.startedAt ?? "",
        },
      },
      true
    );
    const original = read(join(first(), "private/assessment.json")) as {
      records: unknown;
      counts: unknown;
      exitCode: number;
    };
    // Compared as verdicts and typed reasons: the pack's redaction may rewrite suite-authored prose, never a verdict.
    const verdicts = (records: readonly unknown[]) =>
      (records as { record: { id: string }; state: string; verdict?: string; reasons?: { code: string }[] }[]).map(
        (row) => [row.record.id, row.state, row.verdict, row.reasons?.map(({ code }) => code)]
      );
    assert.deepEqual(verdicts(assessment?.records ?? []), verdicts(original.records as unknown[]));
    assert.deepEqual(JSON.parse(JSON.stringify(assessment?.counts)), original.counts);
    assert.equal(assessment?.exitCode, original.exitCode);
  });
});

describe("case identity", () => {
  it("keys a legacy case and a family case of the same id apart, so a rerun selects each on its own", () => {
    const legacy = new Set(ALL_CASES.map(({ caseId }) => caseId));
    assert.equal(legacy.size, ALL_CASES.length);
    const shared = registeredFamilyCaseList().filter(({ caseId }) => legacy.has(caseId));
    assert.ok(shared.length > 0, "client cases exist as both a legacy and a family case");
    for (const { caseId } of shared) {
      assert.notEqual(unitKey("legacy", caseId), unitKey("family", caseId));
    }
  });
});
