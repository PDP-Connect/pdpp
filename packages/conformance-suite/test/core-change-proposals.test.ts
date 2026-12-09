// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const proposalsUrl = new URL("../spec/candidates/core-change-proposals-0.1.md", import.meta.url);
const coreUrl = new URL("../spec/spec-core.md", import.meta.url);

const SECTION_SPLIT = /^### /mu;
const OPEN_FENCE = /^```core$/gmu;
const CORE_BLOCK_ALL = /^```core\n(?<body>[\s\S]*?)\n```$/gmu;
const CORE_BLOCK = /^```core\n(?<body>[\s\S]*?)\n```$/mu;
const CORE_LINES_DECLARATION = /^\*\*Core lines (?<lines>[0-9, ]+)\*\*$/mu;
const QUOTE_ROW_NUMBER = /^L(?<number>[1-9][0-9]*)\|/u;
const QUOTE_ROW = /^L(?<number>[1-9][0-9]*)\|(?<text>.*)$/u;
const APPENDIX_HEADING = /^## Appendix:/mu;
const L868_ROW = /^L868\|.*/mu;
const L868_DIFFERS = /quotation differs from Core line 868/u;

function verifyQuotes(markdown: string, source: string): void {
  const lines = source.split("\n");
  const sections = markdown.split(SECTION_SPLIT).slice(1);
  assert.ok(sections.length >= 5, "expected numbered editor proposals");
  assert.equal(
    [...markdown.matchAll(OPEN_FENCE)].length,
    [...markdown.matchAll(CORE_BLOCK_ALL)].length,
    "every Core quote opens and closes"
  );
  for (const [index, section] of sections.entries()) {
    assert.ok(section.startsWith(`${index + 1}. `), "proposal headings must be numbered in order");
    const declaredLines = CORE_LINES_DECLARATION.exec(section)?.groups?.lines;
    assert.ok(declaredLines !== undefined, "each proposal declares its quoted lines");
    const firstBlockBody = CORE_BLOCK.exec(section)?.groups?.body;
    assert.ok(firstBlockBody !== undefined, "each proposal has an exact Core quotation");
    const declared = declaredLines.split(", ").map(Number);
    const rows = firstBlockBody.split("\n").map((line) => QUOTE_ROW_NUMBER.exec(line)?.groups?.number);
    assert.deepEqual(rows.map(Number), declared, "declared lines match their quotation");
    assert.ok(
      section.includes("**Problem.**") &&
        section.includes("**Proposed text:**") &&
        section.includes("**Suite records:**"),
      "proposal has problem, wording and suite mapping"
    );
  }
  for (const match of markdown.matchAll(CORE_BLOCK_ALL)) {
    for (const quote of (match.groups?.body ?? "").split("\n")) {
      const line = QUOTE_ROW.exec(quote)?.groups;
      assert.ok(line, "every quotation line needs a positive Core line number");
      const number = Number(line.number);
      assert.ok(Number.isSafeInteger(number) && number <= lines.length, `Core line ${number} is out of bounds`);
      assert.equal(line.text, lines[number - 1], `quotation differs from Core line ${number}`);
    }
  }
}

test("each editor proposal quotes the exact pinned Core lines", () => {
  const markdown = readFileSync(proposalsUrl, "utf8");
  const source = readFileSync(coreUrl, "utf8");
  verifyQuotes(markdown, source);
  assert.match(markdown, APPENDIX_HEADING);
  assert.throws(() => verifyQuotes(markdown.replace(L868_ROW, "L868|changed"), source), L868_DIFFERS);
});
