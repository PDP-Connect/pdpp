// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const execute = promisify(execFile);
const packageDir = fileURLToPath(new URL("..", import.meta.url));
const lockedPath = join(packageDir, "spec", "spec-core.md");
const scriptPath = join(packageDir, "scripts", "spec-delta.ts");
const UNMAPPED_MUST = "The proposed AS MUST check the receipt log.";
const UNMAPPED_SHOULD = "The proposed client SHOULD display the original receipt time.";
const ENTRY_REMOVED = /^\| O10 .+\n/mu;
const UNCHANGED_DELTA = { added: [], changed: [], missing: [] };

interface UnitChange {
  readonly id: string;
  readonly line: number;
  readonly text: string;
}

interface DeltaResult {
  readonly frozenSha256: string;
  readonly kind: string;
  readonly missingCitations: readonly {
    readonly clauseId: string;
    readonly fragments: readonly { readonly frozenLine: number }[];
  }[];
  readonly proposedSha256: string;
  readonly section9: Readonly<
    Record<
      "items" | "scenarios" | "procedures",
      {
        readonly added: readonly UnitChange[];
        readonly changed: readonly { readonly frozen: UnitChange; readonly proposed: UnitChange }[];
        readonly missing: readonly UnitChange[];
      }
    >
  >;
  readonly sections: readonly {
    readonly section: string;
    readonly must: { readonly proposedUnquoted: readonly UnitChange[] };
    readonly should: { readonly proposedUnquoted: readonly UnitChange[] };
  }[];
}

async function runDelta(path: string): Promise<{ readonly report: DeltaResult; readonly stdout: string }> {
  const { stdout } = await execute(process.execPath, ["--import", "tsx", scriptPath, path], { cwd: packageDir });
  return { stdout, report: JSON.parse(stdout) as DeltaResult };
}

test("the locked file yields no proposed-spec delta", async () => {
  const { report } = await runDelta(lockedPath);
  assert.equal(report.kind, "proposed-core-spec-delta");
  assert.equal(report.frozenSha256, report.proposedSha256);
  assert.deepEqual(report.missingCitations, []);
  assert.ok(report.sections.every((row) => !(row.must.proposedUnquoted.length || row.should.proposedUnquoted.length)));
  for (const change of Object.values(report.section9)) {
    assert.deepEqual(change, UNCHANGED_DELTA);
  }
});

test("a proposed file reports section-scoped MUST and SHOULD, broken citations, and §9 changes deterministically", async () => {
  const frozen = await readFile(lockedPath, "utf8");
  const authority =
    "An AS that supports RFC 7009 revocation MUST accept the parameter and MUST reject any other value with `invalid_request`.";
  assert.ok(frozen.includes(authority));
  const altered = frozen
    .replace(authority, UNMAPPED_MUST)
    .replace("### Declaration retrieval hygiene\n", `### Declaration retrieval hygiene\n\n${UNMAPPED_SHOULD}\n`)
    .replace(
      "48. Retrieves declarations over HTTPS without ambient credentials.",
      "48. Retrieves selected declarations over HTTPS without ambient credentials."
    )
    .replace(
      "| O1 | An active ordinary grant has an analytics purpose.",
      "| O1 | An active ordinary grant has a different analytics purpose."
    )
    .replace(ENTRY_REMOVED, "| O99 | Proposed disclosure fixture. | Proposed observation. |\n")
    .replace(
      "Each case below is a conformance requirement on the roles it names",
      "Each revised case below is a conformance requirement on the roles it names"
    )
    .replace(
      "### Conformance test suite\n",
      "### Proposed review protocol\n\nCapture the projection used in the proposed fixture.\n\n### Conformance test suite\n"
    )
    .replace(
      "No test in this table proves the absence of undiscovered egress channels. A conformance report identifies its adapter coverage.\n\n",
      ""
    );
  const scratch = await mkdtemp(join(tmpdir(), "pdpp-spec-delta-"));
  try {
    const firstPath = join(scratch, "candidate.md");
    const copyPath = join(scratch, "same-candidate.md");
    await writeFile(firstPath, altered);
    await writeFile(copyPath, altered);
    const first = await runDelta(firstPath);
    const second = await runDelta(copyPath);
    assert.equal(first.stdout, second.stdout);
    const { report } = first;
    assert.notEqual(report.frozenSha256, report.proposedSha256);

    const ten = report.sections.find(({ section }) => section === "10");
    const must = ten?.must.proposedUnquoted.find(({ text }) => text === UNMAPPED_MUST);
    assert.ok(must && must.line > 0);
    const should = ten?.should.proposedUnquoted.find(({ text }) => text === UNMAPPED_SHOULD);
    assert.ok(should && should.line > 0);
    assert.ok(
      report.missingCitations.some(
        ({ clauseId, fragments }) => clauseId === "10.8-7" && fragments.some(({ frozenLine }) => frozenLine > 0)
      )
    );

    assert.ok(report.section9.items.changed.some(({ proposed }) => proposed.id === "AS-48"));
    assert.deepEqual(
      report.section9.scenarios.changed.map(({ proposed }) => proposed.id),
      ["O1"]
    );
    assert.deepEqual(
      report.section9.scenarios.added.map(({ id }) => id),
      ["O99"]
    );
    assert.deepEqual(
      report.section9.scenarios.missing.map(({ id }) => id),
      ["O10"]
    );
    assert.ok(report.section9.procedures.changed.some(({ proposed }) => proposed.text.startsWith("Each revised case")));
    assert.ok(report.section9.procedures.added.some(({ text }) => text.startsWith("Capture the projection")));
    assert.ok(report.section9.procedures.missing.some(({ text }) => text.startsWith("No test in this table")));
    assert.equal(await readFile(lockedPath, "utf8"), frozen);
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
});
