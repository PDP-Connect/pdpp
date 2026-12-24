// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The suite reads the lines a declaration cites from the product's checkout, and only from it. A citation cannot
// point at a file outside the checkout, and a line that is missing or blank fails the declaration.
//
// Protected risk: a citation that resolves to nothing, or to a file that is not the product's, reads as a pass.

import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { checkCitations, parseRepoSource, repoFileReader } from "../src/run/citations-3.ts";

const root = mkdtempSync(join(process.env.PDPP_TEST_TMP ?? tmpdir(), "citations-3-"));
const outside = mkdtempSync(join(process.env.PDPP_TEST_TMP ?? tmpdir(), "citations-3-out-"));
mkdirSync(join(root, "src"));
writeFileSync(join(root, "src", "a.ts"), "one\ntwo\n\nfour\n");
writeFileSync(join(outside, "secret.ts"), "secret\n");
symlinkSync(join(outside, "secret.ts"), join(root, "src", "link.ts"));
after(() => {
  rmSync(root, { recursive: true, force: true });
  rmSync(outside, { recursive: true, force: true });
});

const declared = (source: string) => ({ items: { views: { answer: false, source } } });

describe("cited source lines", () => {
  it("parses a line and a range, and nothing else", () => {
    assert.deepEqual(parseRepoSource("repo:src/a.ts#L4"), { path: "src/a.ts", from: 4, to: 4 });
    assert.deepEqual(parseRepoSource("repo:src/a.ts#L2-L3"), { path: "src/a.ts", from: 2, to: 3 });
    assert.equal(parseRepoSource("discovery:authorization-server#/x"), undefined);
    assert.equal(parseRepoSource("https://example.test/x"), undefined);
  });

  it("resolves good lines and keeps their text", () => {
    const result = checkCitations(declared("repo:src/a.ts#L1-L2"), repoFileReader(root));
    assert.deepEqual(result.problems, []);
    assert.deepEqual(result.resolved.get("views")?.lines, ["one", "two"]);
  });

  it("resolves a line by words of it, wherever the line moves", () => {
    const cite = (text: string, file: string) => checkCitations(declared(`repo:src/a.ts#text=${text}`), () => file);
    for (const file of ["one\ntwo words\n", "new\n\none\n  two words;\r\nend\n"]) {
      const result = cite("two words", file);
      assert.deepEqual(result.problems, []);
      assert.match(result.resolved.get("views")?.lines.join("|") ?? "", /^\s*two words;?$/u);
    }
    assert.match(cite("two words", "one\n").problems[0] ?? "", /0 lines of src\/a\.ts hold these words, not one/u);
    assert.match(cite("two", "two\ntwo\n").problems[0] ?? "", /2 lines of src\/a\.ts hold these words, not one/u);
    assert.match(checkCitations(declared("repo:src/none.ts#text=two"), repoFileReader(root)).problems[0] ?? "", /not a file of the product/u);
  });

  it("fails a blank line, a line past the end and a missing file", () => {
    const read = repoFileReader(root);
    assert.match(checkCitations(declared("repo:src/a.ts#L3"), read).problems[0] ?? "", /line 3 is blank/u);
    assert.match(checkCitations(declared("repo:src/a.ts#L5"), read).problems[0] ?? "", /has 4 lines/u);
    assert.match(checkCitations(declared("repo:src/none.ts#L1"), read).problems[0] ?? "", /not a file of the product/u);
  });

  it("reads nothing outside the checkout: parent paths, absolute paths and links out", () => {
    const read = repoFileReader(root);
    assert.equal(read("../x"), undefined);
    assert.equal(read(join(outside, "secret.ts")), undefined);
    assert.equal(read("src/link.ts"), undefined);
    assert.equal(read("src"), undefined);
    assert.equal(read("src/a.ts"), "one\ntwo\n\nfour\n");
  });

  it("does not check an item answered true", () => {
    const result = checkCitations({ items: { views: { answer: true, source: "repo:src/a.ts#L3" } } }, repoFileReader(root));
    assert.deepEqual(result.problems, []);
    assert.equal(result.resolved.size, 0);
  });
});
