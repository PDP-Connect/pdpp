// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The suite names no product, company or product screen word (its files are vendor-neutral). This check scans every
// tracked file of the package, except the frozen Core text, whose quotes stay verbatim. It cannot spell out what it
// forbids without breaking the rule itself, so each forbidden word is kept as the first 16 hex digits of its SHA-256:
// a word, or two words joined by a hyphen or a space, matches when its hash is on a list. Words are runs of letters and
// digits, so a longer word that contains a forbidden one does not match.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const PACKAGE = new URL("..", import.meta.url).pathname;
const CORE_TEXT = "spec/spec-core.md";

/** Matched in any letter case: four single words and two hyphenated pairs. */
const ANY_CASE = new Set(["6f627e03c399cfad", "79446cfe43146dba", "73caa293217777b6", "a5790b06f63b7c16", "7474e9be66d8c93f", "7243d73c6c564f73"]);
/** Matched only as written: one capitalised word and one capitalised pair. */
const AS_WRITTEN = new Set(["7e1b0d5641f2640c", "730ab5a84c14baaa"]);

const hash = (text: string): string => createHash("sha256").update(text).digest("hex").slice(0, 16);

/** The forbidden words in one text, as line numbers; empty when the text is neutral. */
export function forbiddenLines(text: string, anyCase: ReadonlySet<string>, asWritten: ReadonlySet<string>): number[] {
  const lines = new Set<number>();
  text.split("\n").forEach((line, index) => {
    const words = [...line.matchAll(/[A-Za-z0-9]+/gu)];
    const hit = (candidate: string) => anyCase.has(hash(candidate.toLowerCase())) || asWritten.has(hash(candidate));
    words.forEach((word, at) => {
      const next = words[at + 1];
      const between = next ? line.slice((word.index ?? 0) + word[0].length, next.index) : "";
      if (hit(word[0]) || (next && (between === "-" || between === " ") && hit(`${word[0]}${between}${next[0]}`))) {
        lines.add(index + 1);
      }
    });
  });
  return [...lines];
}

test("no tracked file of the suite names a product, a company or a product screen word (the Core text excepted)", () => {
  const files = execFileSync("git", ["ls-files", "-z", "."], { cwd: PACKAGE, encoding: "utf8" }).split("\0").filter(Boolean);
  const found: string[] = [];
  for (const file of files) {
    if (file === CORE_TEXT) continue;
    const bytes = readFileSync(new URL(file, new URL(".", `file://${PACKAGE}`)));
    if (bytes.includes(0)) continue;
    for (const line of forbiddenLines(bytes.toString("utf8"), ANY_CASE, AS_WRITTEN)) found.push(`${file}:${line}`);
  }
  assert.deepEqual(found, [], "rename these to the role or an invented name; see docs/flip-needs/neutral.md");
});

test("broken twin: an invented forbidden word is found alone, in any case, and as a hyphenated or spaced pair", () => {
  const anyCase = new Set([hash("zorblax"), hash("quib-norr")]);
  const asWritten = new Set([hash("Flent Morv")]);
  assert.deepEqual(forbiddenLines("ok\nthe ZorBlax runner\nquib-norr here\nFlent Morv\nflent morv\nzorblaxes", anyCase, asWritten), [2, 3, 4]);
});

test("no input: an empty text names nothing", () => {
  assert.deepEqual(forbiddenLines("", ANY_CASE, AS_WRITTEN), []);
});
