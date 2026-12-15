// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Protected risk: a normal suite run that writes only the legacy report, so a target run cannot
// show Pass, Fail, Not applicable and Not verified without a second command; or a run whose
// assessment disagrees with the assessment built from the same results, or whose exit code
// ignores a failed duty. Statements go through the real CLI entry point, with keys made here.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import Ajv2020 from "ajv/dist/2020.js";
import type { AttestedStatement } from "../src/report/attestation.ts";
import { statementPayload, subjectSha256 } from "../src/report/attestation.ts";
import type { AssessmentReport } from "../src/report/result.ts";
import type { SubjectPins } from "../src/report/subject.ts";
import { ALL_CASES, runAssessedSuite } from "../src/suite.ts";
import startStandIn, { SUBJECT_PINS } from "./fixtures/run-report-target.ts";
// Side effect: the expiry case (AS-44c) in each run below waits for a 4 s grant, not a 30 s one. The CLI children inherit it.
import "./real-time-case.ts";
import { legacyCounts, legacyRecord } from "./legacy-record-kit.ts";

const NOT_VERIFIED = /\b\d+ not run\b/u;
const NO_ASSESSMENT = /one-case run has no assessment/u;
const TRUST_ROOT_FLAG = /--trust-root/u;
const DIGEST = /^sha256:[a-f0-9]{64}$/u;
const cli = fileURLToPath(new URL("../src/cli.ts", import.meta.url));
const target = fileURLToPath(new URL("./fixtures/run-report-target.ts", import.meta.url));
const scratch = mkdtempSync(join(tmpdir(), "pdpp-run-assessment-"));
after(() => rmSync(scratch, { recursive: true, force: true }));

function runCli(args: readonly string[], env: Record<string, string> = {}) {
  const run = spawnSync(process.execPath, ["--import", "tsx", cli, "--target", target, ...args], {
    encoding: "utf8",
    env: { ...process.env, ...env },
  });
  return { status: run.status, stdout: run.stdout, stderr: run.stderr };
}

const read = <T>(path: string) => JSON.parse(readFileSync(path, "utf8")) as T;

/** The assessment built directly from the same stand-in, with no CLI in between. */
async function direct(fault?: string): Promise<AssessmentReport> {
  const previous = process.env.PDPP_TEST_FAULT;
  if (fault) {
    process.env.PDPP_TEST_FAULT = fault;
  }
  try {
    // The same run the CLI makes: its legacy cases decide the server records the matrix links to them.
    const { assessment } = await runAssessedSuite(startStandIn(), ALL_CASES, {}, true);
    assert.ok(assessment);
    return assessment;
  } finally {
    if (previous === undefined) {
      Reflect.deleteProperty(process.env, "PDPP_TEST_FAULT");
    } else {
      process.env.PDPP_TEST_FAULT = previous;
    }
  }
}

describe("a normal run writes the four-outcome assessment next to the legacy report", () => {
  it("counts match the assessment built from the same results, and an incomplete run exits 2", async () => {
    const json = join(scratch, "a.json");
    const md = join(scratch, "a.md");
    const legacy = join(scratch, "legacy.json");
    const run = runCli(["--json", legacy, "--assessment-json", json, "--assessment-markdown", md]);
    const expected = await direct();
    const written = read<AssessmentReport>(json);
    assert.deepEqual(written.counts, expected.counts);
    assert.equal((written as { assessmentVersion?: string }).assessmentVersion, "3");
    const validate = new Ajv2020({ allErrors: true, strict: true }).compile(
      JSON.parse(readFileSync(new URL("../schema/assessment-3.schema.json", import.meta.url), "utf8"))
    );
    assert.equal(validate(written), true, JSON.stringify(validate.errors?.slice(0, 3)));
    assert.match(written.subject.id, DIGEST);
    assert.equal(written.exitCode, 2);
    assert.equal(run.status, 2, run.stderr);
    assert.ok(
      legacyCounts(written).pass > 0 &&
        legacyCounts(written).notVerified.suite + legacyCounts(written).notVerified.target > 0
    );
    assert.equal(read<{ summary: unknown }>(legacy).summary !== undefined, true, "legacy report is still written");
    assert.match(readFileSync(md, "utf8"), NOT_VERIFIED);
    assert.match(run.stdout, NOT_VERIFIED, "the run prints the assessment");
  });

  it("a failed duty exits 1 and is counted as a failure", async () => {
    const json = join(scratch, "fail.json");
    const run = runCli(["--assessment-json", json, "--quiet"], { PDPP_TEST_FAULT: "AS-8" });
    const expected = await direct("AS-8");
    const written = read<AssessmentReport>(json);
    assert.deepEqual(written.counts, expected.counts);
    assert.ok(legacyCounts(written).fail > 0);
    assert.equal(written.exitCode, 1);
    assert.equal(run.status, 1, run.stderr);
  });

  it("a one-case run has no assessment and refuses assessment flags", () => {
    const run = runCli(["--case", "AS-36/processing-approval", "--assessment-json", join(scratch, "x.json")]);
    assert.equal(run.status, 1);
    assert.match(run.stderr, NO_ASSESSMENT);
  });
});

describe("signed statements through the CLI entry point", () => {
  const hex = (seed: string) => createHash("sha256").update(seed).digest("hex");
  const pins: SubjectPins = SUBJECT_PINS;
  const otherPins: SubjectPins = { ...pins, artifactSha256: [hex("other")] };
  const signer = generateKeyPairSync("ed25519");
  const stranger = generateKeyPairSync("ed25519");
  const pem = (key: typeof signer.publicKey) => key.export({ type: "spki", format: "pem" }).toString();
  const NOW = "2026-12-01T00:00:00Z";

  function statement(
    slot: string,
    overrides: Partial<AttestedStatement> = {},
    key = signer.privateKey
  ): AttestedStatement {
    const body = {
      signer: "Operator Inc",
      kind: "self-signed" as const,
      requirementIds: [slot],
      statement: `We warrant ${slot}.`,
      subjectSha256: subjectSha256(pins),
      issuedAt: "2026-11-01T00:00:00Z",
      expiresAt: "2027-11-01T00:00:00Z",
      ...overrides,
    };
    return {
      ...body,
      signature: sign(null, Buffer.from(statementPayload(body)), key).toString("base64"),
    } as AttestedStatement;
  }

  it("closes its slot when valid; unsigned, revoked, wrong-subject and stale ones are refused with reasons", async () => {
    const plain = await direct();
    const slots = plain.records.filter(
      (row) => row.record.evidenceMethod === "signed-statement" && legacyRecord(row).outcome === "not-verified"
    );
    assert.ok(slots.length >= 5, "the stand-in leaves several statement slots open");
    const ids = slots.map(({ record }) => record.id);
    const [good, unsigned, revoked, wrongSubject, stale] = ids as [string, string, string, string, string];
    const revokedStatement = statement(revoked);
    const { signature: _drop, ...noSignature } = statement(unsigned);
    const statements = [
      statement(good),
      noSignature,
      revokedStatement,
      statement(wrongSubject, { subjectSha256: subjectSha256(otherPins) }),
      statement(stale, { issuedAt: "2025-01-01T00:00:00Z", expiresAt: "2025-06-01T00:00:00Z" }),
    ];
    const file = (name: string, value: unknown) => {
      const path = join(scratch, name);
      writeFileSync(path, JSON.stringify(value));
      return path;
    };
    const { statementSha256 } = await import("../src/report/attestation.ts");
    const json = join(scratch, "s.json");
    const md = join(scratch, "s.md");
    const run = runCli([
      "--statements",
      file("statements.json", statements),
      "--trust-root",
      file("root.json", {
        signers: { "Operator Inc": pem(signer.publicKey) },
        principals: { "Operator Inc": pins.party.id },
      }),
      "--subject",
      file("pins.json", pins),
      "--revocations",
      file("revoked.json", [statementSha256(revokedStatement)]),
      "--now",
      NOW,
      "--assessment-json",
      json,
      "--assessment-markdown",
      md,
      "--quiet",
    ]);
    assert.equal(run.status, 2, run.stderr);
    const written = read<AssessmentReport>(json);
    assert.deepEqual(
      written.slots?.map(({ requirementId }) => requirementId),
      [good]
    );
    assert.equal(written.slots?.length ?? 0, 1);
    assert.equal(written.exitCode, 2, "a statement never changes the exit code");
    const reasons = (written.refused ?? []).flatMap(({ refusals }) => refusals.map(({ reason }) => reason)).sort();
    assert.deepEqual(reasons, ["revoked", "stale", "unsigned", "wrong-subject"]);
    const markdown = readFileSync(md, "utf8");
    for (const reason of ["unsigned", "revoked", "wrong-subject", "stale"]) {
      assert.ok(markdown.includes(reason), `${reason} is shown in the Markdown`);
    }
    assert.ok(markdown.includes("Attested, not reviewed"));
    void stranger;
  });

  it("refuses signed-statement flags that are incomplete", () => {
    // Trust options select the signed-statement screen, which needs the statements, the root and the subject together.
    for (const flags of [
      ["--statements", join(scratch, "nothing.json"), "--trust-root", join(scratch, "root.json")],
      ["--trust-root", join(scratch, "root.json")],
      ["--subject", join(scratch, "pins.json")],
    ]) {
      const run = runCli(flags);
      assert.equal(run.status, 1, flags.join(" "));
      assert.match(run.stderr, TRUST_ROOT_FLAG, flags.join(" "));
    }
  });

  it("refuses unsigned statement answers that cannot be read", () => {
    const run = runCli(["--statements", join(scratch, "nothing.json")]);
    assert.equal(run.status, 1);
    assert.match(run.stderr, /statement answers/iu);
  });
});
