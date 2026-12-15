// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { formatInventory, inventory, loadRules, type Rules } from "../scripts/kit-inventory.ts";

const RULES: Rules = {
  version: 1,
  languages: { ts: "c", mjs: "c", sh: "sh", py: "py" },
  testPaths: ["\\.test\\.", "(^|/)tests?/"],
  ignorePaths: ["(^|/)node_modules/"],
  rules: [
    { id: "declaration-path", category: "declaration", path: "(^|/)answers/" },
    { id: "launch-name", category: "launch", name: "^(start|stop)" },
    { id: "declaration-name", category: "declaration", name: "declar" },
    { id: "config-data", category: "configuration", dataOnly: true },
    { id: "shell-default", category: "launch", path: "\\.sh$" },
  ],
};

const FILES: Record<string, string> = {
  // Imports follow the file; a constant with only data is configuration; a function that spawns is launch by name;
  // a template string with braces and a regex with a slash must not confuse the splitter.
  "src/mixed.ts": [
    'import { join } from "node:path";',
    "",
    "// where the product listens",
    'export const BASE_URL = "http://localhost:1";',
    "",
    "export const declaredRoles = [",
    '  "a",',
    '  "b",',
    "];",
    "",
    "export async function startServer(port: number): Promise<void> {",
    "  const text = `listening on ${join('x', String(port))} {not a block}`;",
    "  console.log(text);",
    "}",
    "",
    "export function judge(body: string): boolean {",
    "  const re = /a\\/b[/]{2}/;",
    "  if (re.test(body)) {",
    "    return true;",
    "  }",
    "  /* a block comment",
    "     with a } brace */",
    "  return false;",
    "}",
    "",
  ].join("\n"),
  "answers/roles.mjs": 'export const x = () => 1;\nexport const y = 2;\n',
  "run.sh": [
    "#!/usr/bin/env bash",
    "set -euo pipefail",
    "",
    "usage() {",
    "  echo usage",
    "}",
    "",
    "if [ -z \"${1:-}\" ]; then",
    "  usage",
    "fi",
    "cat <<'EOF'",
    "} not a block end",
    "EOF",
    "",
  ].join("\n"),
  "tools/check.py": ["import sys", "", "LIMIT = 3", "", "def check(x):", "    if x > LIMIT:", '        return """a', 'triple"""', "    return x", "", ""].join("\n"),
  "src/mixed.test.ts": "export const ignoredBecauseItIsATest = 1;\n",
  "test/helper.ts": "export const alsoATest = 1;\n",
  "node_modules/dep/index.ts": "export const skipped = 1;\n",
  "notes.md": "# not code\n",
  "src/broken.ts": "export function broken() {\n  return 1;\n",
};

describe("kit inventory", () => {
  let dir = "";
  before(() => {
    dir = mkdtempSync(join(tmpdir(), "kit-inventory-"));
    for (const [rel, text] of Object.entries(FILES)) {
      mkdirSync(dirname(join(dir, rel)), { recursive: true });
      writeFileSync(join(dir, rel), text);
    }
  });
  after(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it("tags each block of non-test code and leaves out tests, ignored paths and other file types", () => {
    const inv = inventory(dir, RULES);
    assert.deepEqual(
      inv.files.map((f) => f.file),
      ["answers/roles.mjs", "run.sh", "src/broken.ts", "src/mixed.ts", "tools/check.py"],
    );
    assert.equal(inv.testFiles, 2);
    assert.deepEqual(inv.skippedFiles, ["notes.md"]);
    const categories = Object.fromEntries(inv.blocks.filter((b) => b.file === "src/mixed.ts").map((b) => [b.name, b.category]));
    assert.deepEqual(categories, {
      "(top-level)": "test-logic", // the import follows the file's largest category (judge, 7 lines)
      BASE_URL: "configuration",
      declaredRoles: "declaration",
      startServer: "launch",
      judge: "test-logic",
    });
    const judge = inv.blocks.find((b) => b.name === "judge");
    assert.equal(judge?.startLine, 16);
    assert.equal(judge?.endLine, 24);
    assert.equal(judge?.codeLines, 7); // the two comment lines are not counted
  });

  it("splits shell by function and by paragraph, and Python by definition", () => {
    const inv = inventory(dir, RULES);
    const shell = inv.blocks.filter((b) => b.file === "run.sh").map((b) => [b.name, b.startLine, b.endLine]);
    assert.deepEqual(shell, [
      ["(top-level)", 2, 2],
      ["usage", 4, 6],
      ["(top-level)", 8, 13],
    ]);
    const python = inv.blocks.filter((b) => b.file === "tools/check.py").map((b) => [b.name, b.category]);
    assert.deepEqual(python, [
      ["(top-level)", "test-logic"],
      ["LIMIT", "configuration"],
      ["check", "test-logic"],
    ]);
  });

  it("counts a path rule over every block of the file and warns when a file does not balance", () => {
    const inv = inventory(dir, RULES);
    const answers = inv.files.find((f) => f.file === "answers/roles.mjs");
    assert.equal(answers?.byCategory.declaration, 2);
    assert.equal(inv.warnings.length, 1);
    assert.match(inv.warnings[0] ?? "", /^src\/broken\.ts: /);
    const broken = inv.files.find((f) => f.file === "src/broken.ts");
    assert.equal(broken?.codeLines, 2);
  });

  it("gives the same output on two runs and totals that add up", () => {
    const a = formatInventory(inventory(dir, RULES), true);
    const b = formatInventory(inventory(dir, RULES), true);
    assert.equal(a, b);
    const inv = inventory(dir, RULES);
    assert.equal(
      inv.codeLines,
      Object.values(inv.totals).reduce((s, n) => s + n, 0),
    );
    assert.equal(
      inv.codeLines,
      inv.files.reduce((s, f) => s + f.codeLines, 0),
    );
  });

  it("loads the shipped rules file", () => {
    const rules = loadRules(join(dirname(fileURLToPath(import.meta.url)), "..", "scripts", "kit-inventory.rules.json"));
    assert.ok(rules.rules.length > 0);
  });
});
