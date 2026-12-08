// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const proposalsUrl = new URL("../spec/candidates/core-change-proposals-0.1.md", import.meta.url);
const coreUrl = new URL("../spec/spec-core.md", import.meta.url);

function verifyQuotes(markdown: string, source: string): void {
  const lines = source.split("\n");
  const sections = markdown.split(/^### /mu).slice(1);
  assert.ok(sections.length >= 5, "expected numbered editor proposals");
  assert.equal(
    [...markdown.matchAll(/^```core$/gmu)].length,
    [...markdown.matchAll(/^```core\n([\s\S]*?)\n```$/gmu)].length,
    "every Core quote opens and closes"
  );
  for (const [index, section] of sections.entries()) {
    assert.ok(section.startsWith(`${index + 1}. `), "proposal headings must be numbered in order");
    const declaration = /^\*\*Core lines ([0-9, ]+)\*\*$/mu.exec(section);
    assert.ok(declaration, "each proposal declares its quoted lines");
    const firstBlock = /^```core\n([\s\S]*?)\n```$/mu.exec(section);
    assert.ok(firstBlock, "each proposal has an exact Core quotation");
    const declared = declaration[1]!.split(", ").map(Number);
    const rows = firstBlock[1]!.split("\n").map((line) => /^L([1-9][0-9]*)\|/u.exec(line)?.[1]);
    assert.deepEqual(rows.map(Number), declared, "declared lines match their quotation");
    assert.ok(
      section.includes("**Problem.**") &&
        section.includes("**Proposed text:**") &&
        section.includes("**Suite records:**"),
      "proposal has problem, wording and suite mapping"
    );
  }
  for (const match of markdown.matchAll(/^```core\n([\s\S]*?)\n```$/gmu)) {
    for (const quote of match[1]!.split("\n")) {
      const line = /^L([1-9][0-9]*)\|(.*)$/u.exec(quote);
      assert.ok(line, "every quotation line needs a positive Core line number");
      const number = Number(line[1]);
      assert.ok(Number.isSafeInteger(number) && number <= lines.length, `Core line ${number} is out of bounds`);
      assert.equal(line[2], lines[number - 1], `quotation differs from Core line ${number}`);
    }
  }
}

test("each editor proposal quotes the exact pinned Core lines", () => {
  const markdown = readFileSync(proposalsUrl, "utf8");
  const source = readFileSync(coreUrl, "utf8");
  verifyQuotes(markdown, source);
  assert.match(markdown, /^## Appendix:/mu);
  assert.throws(
    () => verifyQuotes(markdown.replace(/^L868\|.*/mu, "L868|changed"), source),
    /quotation differs from Core line 868/u
  );
});
