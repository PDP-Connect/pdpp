// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { ConformanceCase, FamilyCase } from "../src/harness/runner.ts";
import { stop } from "../src/harness/case-stop.ts";
import { runCase, runFamilyAssertions, thrownException } from "../src/harness/runner.ts";
import { writeEvidencePack } from "../src/report/evidence-pack.ts";
import { renderMarkdown } from "../src/report/markdown.ts";
import { publicAssessmentReport } from "../src/report/publish.ts";
import { buildRequirementsReport, readSpecText } from "../src/report/requirements.ts";
import { privateFamilyResults } from "../src/report/rerun-pack.ts";
import type { AssertionResult } from "../src/report/result.ts";
import { buildAssessmentReport, buildReport, withAssessedRecords } from "../src/report/result.ts";
import { shareableReport } from "../src/report/shareable.ts";
import { CORE_RECORDS, requirementRecords } from "../src/requirements/records/index.ts";

const MARKER = "thrown-probe-marker";
const run = { startedAt: "2026-01-01T00:00:00.000Z", finishedAt: "2026-01-01T00:00:00.000Z", timestampsFixed: true };

/** The private results file and every public file of a pack written for one result, as a real run writes them. */
function throughPack(result: AssertionResult, caseId: string) {
  const requirement = CORE_RECORDS.find(({ id }) => id === "AS-1");
  assert.ok(requirement);
  const subject = { id: "fixture", version: "0.0.0", limits: [] };
  const assessment = buildAssessmentReport({
    subject,
    plan: [{ caseId: result.caseId, requirement }],
    results: [result],
  });
  const family = [{ caseId, results: [result] }];
  const diagnostics = buildReport({
    suite: { name: "fixture", version: "0.0.0", revision: "fixture-revision", dirty: false },
    target: {
      id: subject.id,
      version: subject.version,
      roles: ["authorization-server"],
      baseUrl: "https://fixture.invalid",
    },
    cases: [],
    run,
  });
  const report = shareableReport(withAssessedRecords(diagnostics, assessment));
  const dir = mkdtempSync(join(tmpdir(), "pdpp-thrown-exception-"));
  try {
    const pack = join(dir, "pack");
    writeEvidencePack(
      pack,
      {
        configurationSha256: "0".repeat(64),
        mode: "full-suite",
        run,
        spec: { sha256: report.spec.sha256, version: report.specVersion },
        suite: report.suite,
        target: report.target,
      },
      {
        report,
        markdown: renderMarkdown(report),
        assessment: publicAssessmentReport(assessment),
        requirements: buildRequirementsReport(report, readSpecText(), undefined, assessment.records),
      },
      { results: { family: privateFamilyResults(family) }, assessment, exchanges: {} }
    );
    const publicFiles = readdirSync(join(pack, "public")).map((name) =>
      readFileSync(join(pack, "public", name), "utf8")
    );
    return { privateResults: readFileSync(join(pack, "private", "results.json"), "utf8"), publicFiles };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("a case that throws keeps the exception in the private results only; the verdict and its text are unchanged", async () => {
  const caseId = "AS-1/fixture-thrown";
  const throwing: FamilyCase<"authorization"> = {
    caseId,
    family: "authorization",
    requirements: requirementRecords(["AS-1"]),
    run: () => {
      throw new TypeError(`Cannot read properties of undefined (${MARKER})`);
    },
  };
  const [result] = await runFamilyAssertions(throwing, {
    families: { authorization: { kind: "authorization", limits: [] } as never },
  });
  assert.equal(result?.outcome, "error");
  assert.ok(result.outcome === "error");
  assert.equal(result.reason.code, "suite-error");
  assert.equal(
    result.reason.text,
    `Completed observation for ${caseId}: the harness could not decode or complete this probe.`
  );
  assert.equal(result.thrown?.name, "TypeError");
  assert.equal(result.thrown?.message, `Cannot read properties of undefined (${MARKER})`);
  assert.ok((result.thrown?.frames.length ?? 0) > 0 && result.thrown?.frames.every((frame) => frame.startsWith("at ")));

  const { privateResults, publicFiles } = throughPack(result, caseId);
  assert.ok(privateResults.includes(MARKER));
  assert.ok(publicFiles.every((text) => !(text.includes(MARKER) || text.includes('"thrown"'))));
});

test("a legacy case that throws keeps the exception privately; a stop it throws does not", async () => {
  const context = { adapter: { baseUrl: "https://fixture.invalid" }, streams: [], path: (p: string) => p } as never;
  const legacy = (run: () => never): ConformanceCase => ({
    caseId: "AS-1/fixture-legacy-thrown",
    requirementId: "AS-1",
    assertion: "A fixture legacy case.",
    run,
  });
  const result = await runCase(
    legacy(() => {
      throw new RangeError(`Invalid array length (${MARKER})`);
    }),
    context
  );
  assert.equal(result.outcome, "error");
  assert.equal(result.thrown?.name, "RangeError");
  assert.equal(result.thrown?.message, `Invalid array length (${MARKER})`);
  const shared = shareableReport(
    buildReport({
      suite: { name: "fixture", version: "0.0.0", revision: "fixture-revision", dirty: false },
      target: { id: "fixture", version: "0.0.0", roles: ["authorization-server"], baseUrl: "https://fixture.invalid" },
      cases: [result],
      run,
    })
  );
  assert.ok(!JSON.stringify(shared).includes(MARKER));

  const stopped = await runCase(
    legacy(() => {
      throw stop.suiteError("A typed stop the case chose.");
    }),
    context
  );
  assert.equal(stopped.outcome, "error");
  assert.equal(stopped.thrown, undefined);
});

test("an exception that cannot be read or converted is summarised without throwing, and its name is redacted", () => {
  const hostile = {
    toString() {
      throw new Error("toString refuses");
    },
  };
  assert.deepEqual(thrownException(hostile), { name: "object", message: "(unreadable)", frames: [] });
  const named = new Error("plain");
  named.name = "Bearer abcdefghijklmnopqrstuvwxyz0123456789";
  assert.ok(!thrownException(named).name.includes("abcdefghijklmnopqrstuvwxyz0123456789"));
  const getter = new Error("plain");
  Object.defineProperty(getter, "message", {
    get() {
      throw new Error("getter refuses");
    },
  });
  assert.equal(thrownException(getter).message, "(unreadable)");
});

const UNCLASSIFIABLE = "The thrown value could not be classified: its class is decided by a Proxy.";

/** Thrown values whose class answers come from a Proxy trap: one that always throws, one that answers differently on each
 * call (an Error the first time, then a throw), and an ordinary object with such a Proxy further down its chain. */
const unclassifiables = (): readonly [string, () => object][] => {
  const flipping = () => {
    let calls = 0;
    return new Proxy(new Error(`flipping (${MARKER})`), {
      getPrototypeOf(target) {
        calls += 1;
        if (calls > 1) {
          throw new Error(`prototype refuses on a later call (${MARKER})`);
        }
        return Object.getPrototypeOf(target);
      },
    });
  };
  const throwing = () =>
    new Proxy(
      {},
      {
        getPrototypeOf() {
          throw new Error(`prototype refuses (${MARKER})`);
        },
      }
    );
  return [
    ["always throws", throwing],
    ["answers differently on each call", flipping],
    ["deeper in the chain", () => Object.create(Object.create(flipping()))],
  ];
};

for (const [label, unclassifiable] of unclassifiables()) {
  test(`a thrown value whose class a Proxy decides (${label}) ends as a private suite Error, through both runners`, async () => {
    const caseId = "AS-1/fixture-unclassifiable";
    const [family] = await runFamilyAssertions(
      {
        caseId,
        family: "authorization",
        requirements: requirementRecords(["AS-1"]),
        run: () => {
          throw unclassifiable();
        },
      },
      { families: { authorization: { kind: "authorization", limits: [] } as never } }
    );
    assert.equal(family?.outcome, "error");
    assert.ok(family.outcome === "error");
    assert.equal(family.reason.code, "suite-error");
    assert.equal(family.thrown?.name, "Error");
    assert.equal(family.thrown?.message, UNCLASSIFIABLE);
    const { privateResults, publicFiles } = throughPack(family, caseId);
    assert.ok(privateResults.includes(UNCLASSIFIABLE));
    assert.ok(publicFiles.every((text) => !(text.includes(MARKER) || text.includes('"thrown"'))));

    const context = { adapter: { baseUrl: "https://fixture.invalid" }, streams: [], path: (p: string) => p } as never;
    const legacy = await runCase(
      {
        caseId: "AS-1/fixture-legacy-unclassifiable",
        requirementId: "AS-1",
        assertion: "A fixture legacy case.",
        run: () => {
          throw unclassifiable();
        },
      },
      context
    );
    assert.equal(legacy.outcome, "error");
    assert.equal(legacy.thrown?.message, UNCLASSIFIABLE);
  });
}

for (const [label, unclassifiable] of unclassifiables()) {
  test(`a family adapter that rejects with a value whose class a Proxy decides (${label}) is the adapter's error`, async () => {
    const [result] = await runFamilyAssertions(
      {
        caseId: "AS-1/fixture-adapter-rejects-unclassifiable",
        family: "authorization",
        requirements: requirementRecords(["AS-1"]),
        run: async (family) => await (family as unknown as { readonly probe: () => Promise<never> }).probe(),
      },
      {
        families: {
          authorization: {
            kind: "authorization",
            limits: [],
            probe: () => Promise.reject(unclassifiable()),
          } as never,
        },
      }
    );
    assert.equal(result?.outcome, "error");
    assert.ok(result.outcome === "error");
    assert.equal(result.reason.code, "adapter-error", JSON.stringify(result.reason));
    assert.ok(!JSON.stringify(result.reason).includes(MARKER));
  });
}
