// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The lines a version 3 declaration cites. An item answered `false` names where in the product's source the answer
// comes from: by number (`repo:<path>#L<n>` or `#L<n>-L<m>`) or by words of one line (`repo:<path>#text=<words>`), at
// the product pin. The suite reads those lines itself and checks that each one exists and says something. A citation
// that does not resolve is a failure of the declaration: it is never read as a pass, and never skipped.

import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { isAbsolute, relative, resolve, sep } from "node:path";

type Json = Record<string, unknown>;

const obj = (value: unknown): Json => (value && typeof value === "object" && !Array.isArray(value) ? (value as Json) : {});
const REPO_SOURCE = /^repo:([^#]+)#L([1-9][0-9]*)(?:-L([1-9][0-9]*))?$/u;
const REPO_TEXT = /^repo:([^#]+)#text=(.*\S.*)$/u;

export interface CitedLines {
  readonly from: number;
  readonly path: string;
  readonly to: number;
}

/** The path and line range a `repo:` source names, or undefined for any other form of source. */
export function parseRepoSource(source: string): CitedLines | undefined {
  const match = REPO_SOURCE.exec(source);
  if (!match) {
    return undefined;
  }
  const from = Number(match[2]);
  return { path: match[1] as string, from, to: match[3] === undefined ? from : Number(match[3]) };
}

/** A line cited by words it contains, which stays right when lines above it are added or removed. */
export interface CitedText {
  readonly path: string;
  readonly text: string;
}

/** The path and words a `repo:<path>#text=` source names, or undefined for any other form of source. */
export function parseRepoText(source: string): CitedText | undefined {
  const match = REPO_TEXT.exec(source);
  return match ? { path: match[1] as string, text: match[2] as string } : undefined;
}

/** The text of a file of the product at its pin, or undefined when the file is not there. */
export type ReadRepoFile = (path: string) => string | undefined;

/**
 * Reads files of a product checkout at `root`. A path that leaves the checkout, by `..`, by an absolute name or by a
 * link, reads nothing: a citation cannot point the suite at a file that is not the product's.
 */
export function repoFileReader(root: string): ReadRepoFile {
  const realRoot = realpathSync(root);
  return (path) => {
    if (isAbsolute(path) || path.split(/[\\/]/u).includes("..")) {
      return undefined;
    }
    const target = resolve(realRoot, path);
    if (!existsSync(target)) {
      return undefined;
    }
    const real = realpathSync(target);
    const inside = relative(realRoot, real);
    if (inside === "" || inside.startsWith(`..${sep}`) || inside === ".." || isAbsolute(inside) || !statSync(real).isFile()) {
      return undefined;
    }
    return readFileSync(real, "utf8");
  };
}

/** A cited line the suite read, with the text it found. */
export interface ResolvedCitation {
  readonly lines: readonly string[];
  readonly source: string;
}

export interface CitationCheck {
  /** Each answered-false item whose citation resolved, by item name. */
  readonly resolved: ReadonlyMap<string, ResolvedCitation>;
  /** Why a declaration fails, one per citation that does not resolve. */
  readonly problems: readonly string[];
}

function problemOf(
  item: string,
  source: string,
  cited: CitedLines | CitedText,
  read: ReadRepoFile
): { problem?: string; lines?: readonly string[] } {
  if ("from" in cited && cited.to < cited.from) {
    return { problem: `item ${item} cites ${source}: the range runs backwards` };
  }
  const text = read(cited.path);
  if (text === undefined) {
    return { problem: `item ${item} cites ${source}: ${cited.path} is not a file of the product at its pin` };
  }
  const all = text.split("\n");
  if (all.at(-1) === "") {
    all.pop();
  }
  if ("text" in cited) {
    const found = all.filter((line) => line.includes(cited.text));
    return found.length === 1
      ? { lines: [(found[0] as string).replace(/\r$/u, "")] }
      : { problem: `item ${item} cites ${source}: ${found.length} lines of ${cited.path} hold these words, not one` };
  }
  const lines = all.slice(cited.from - 1, cited.to).map((line) => line.replace(/\r$/u, ""));
  if (cited.to > all.length) {
    return { problem: `item ${item} cites ${source}: ${cited.path} has ${all.length} lines` };
  }
  const blank = lines.findIndex((line) => line.trim().length === 0);
  if (blank !== -1) {
    return { problem: `item ${item} cites ${source}: line ${cited.from + blank} is blank` };
  }
  return { lines };
}

/**
 * Check the lines every answered-false item cites. An item answered `true` is not checked here: its answer is
 * never what narrows a claim. A source that names no `repo:` line (a discovery pointer, a document address) is not a
 * citation of lines and is left to the check that reads it.
 */
export function checkCitations(declaration: Json, read: ReadRepoFile): CitationCheck {
  const resolved = new Map<string, ResolvedCitation>();
  const problems: string[] = [];
  for (const [item, value] of Object.entries(obj(declaration.items))) {
    const answer = obj(value);
    if (answer.answer !== false || typeof answer.source !== "string") {
      continue;
    }
    const cited = parseRepoSource(answer.source) ?? parseRepoText(answer.source);
    if (!cited) {
      continue;
    }
    const { problem, lines } = problemOf(item, answer.source, cited, read);
    if (problem) {
      problems.push(problem);
    } else if (lines) {
      resolved.set(item, { source: answer.source, lines });
    }
  }
  return { resolved, problems };
}
