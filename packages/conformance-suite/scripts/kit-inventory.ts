// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

// Counts what a product's conformance kit is made of.
//
// A kit is the folder a product team keeps to run the suite against its product. The suite's design says a kit should
// hold only configuration, launch code and declarations; the tests belong to the suite. This script tags each block of
// the kit's non-test code as one of those, or as test logic (anything else), and prints counts per category and per file.
//
// A block is one top-level unit: a function, a class, a constant, an import (TypeScript and JavaScript); a function or a
// paragraph of top-level commands (shell); a def, a class or a paragraph of top-level statements (Python). Which
// category a block gets comes from an ordered list of rules in a rules file; the first rule that matches wins, and a
// block no rule matches is test logic. Nothing in this file names a product: every name and path pattern is in the
// rules file, so one rules file can serve every kit.
//
// Imports, re-exports and type or interface declarations carry no behaviour of their own: they take the category of
// the file's other code (the category with the most code lines; ties go to the category listed first below).
//
// Usage: node scripts/kit-inventory.ts <kit-dir> [--rules FILE] [--json] [--blocks]
//   --rules FILE  rules file (default: kit-inventory.rules.json next to this script)
//   --json        print the counts as JSON
//   --blocks      also list every block with its category and the rule that chose it
// The output is the same for the same folder and rules: files and blocks are in path and line order, and nothing in it
// is a time, a path outside the kit or a count of anything but lines and blocks.

import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const CATEGORIES = ["configuration", "launch", "declaration", "test-logic"] as const;
export type Category = (typeof CATEGORIES)[number];
type Language = "c" | "sh" | "py";

export interface Rule {
  readonly id: string;
  readonly category: Category;
  /** Regular expression on the file path, relative to the kit folder, with `/` separators. */
  readonly path?: string;
  /** Regular expression on the block's name (a function, class or constant name, or `(top-level)`). */
  readonly name?: string;
  /** Regular expression on the block's code, comments removed (TypeScript and JavaScript: string contents too). */
  readonly body?: string;
  /** How many times `body` must match (default 1). */
  readonly minMatches?: number;
  /** Matches of `body` per code line the block must reach (default 0): keeps a long block with a few hits from matching. */
  readonly minDensity?: number;
  /** When set, the block must (true) or must not (false) be data only: no function, call, branch or loop. */
  readonly dataOnly?: boolean;
}

export interface Rules {
  readonly version: 1;
  /** File extension without the dot -> how to split it into blocks. */
  readonly languages: Readonly<Record<string, Language>>;
  /** Paths matching any of these regular expressions are test code and are not classified. */
  readonly testPaths: readonly string[];
  /** Paths matching any of these are skipped without being counted. */
  readonly ignorePaths: readonly string[];
  readonly rules: readonly Rule[];
}

export interface Block {
  readonly file: string;
  readonly name: string;
  readonly startLine: number;
  readonly endLine: number;
  /** Lines that are neither blank nor comment only. */
  readonly codeLines: number;
  readonly followsFile: boolean;
  readonly category: Category;
  readonly rule: string;
}

export interface FileCount {
  readonly file: string;
  readonly rawLines: number;
  readonly codeLines: number;
  readonly byCategory: Readonly<Record<Category, number>>;
}

export interface Inventory {
  readonly files: readonly FileCount[];
  readonly blocks: readonly Block[];
  readonly totals: Readonly<Record<Category, number>>;
  readonly codeLines: number;
  readonly rawLines: number;
  readonly testFiles: number;
  readonly testRawLines: number;
  readonly skippedFiles: readonly string[];
  /** Files that are not code (by extension): count and lines per extension, `(none)` for no extension. Not classified. */
  readonly otherFiles: Readonly<Record<string, { readonly files: number; readonly lines: number }>>;
  readonly warnings: readonly string[];
}

// --------------------------------------------------------------------------------------------- splitting into blocks

interface RawBlock {
  readonly start: number; // 0-based index of the first line
  readonly end: number; // inclusive
}

interface LineInfo {
  /** The line with comments removed (and, for TypeScript and JavaScript, string contents emptied). */
  readonly code: string;
  readonly depthAtStart: number;
  readonly openAtStart: boolean; // inside a template string or block comment at the start of the line
  readonly templateAtStart: boolean; // inside a template string at the start of the line: the whole line is code
  readonly lastSignificant: string; // last non-space character of `code`, "" when the line has no code
}

const REGEX_PRECEDERS = new Set(["", "(", ",", "=", ":", "[", "!", "&", "|", "?", "{", "}", ";", "+", "-", "*", "%", "<", ">", "~", "^"]);
const KEYWORD_BEFORE_REGEX = /(?:^|[^\w$])(?:return|typeof|case|void|delete|in|of|throw|else|do|yield|await)$/;

/** Walks TypeScript or JavaScript text and reports, per line, the bracket depth, whether a template or comment is open and the code. */
function scanC(lines: readonly string[]): { infos: LineInfo[]; endDepth: number; endOpen: boolean } {
  const infos: LineInfo[] = [];
  let depth = 0;
  let inBlockComment = false;
  const templateStack: number[] = []; // bracket depth at which each open `${` began
  let inTemplate = false;
  let prevSignificant = "";
  let recent = "";
  for (const line of lines) {
    const openAtStart = inBlockComment || inTemplate;
    const templateAtStart = inTemplate;
    const depthAtStart = depth;
    let code = "";
    let i = 0;
    while (i < line.length) {
      const ch = line[i] as string;
      const next = line[i + 1] ?? "";
      if (inBlockComment) {
        if (ch === "*" && next === "/") {
          inBlockComment = false;
          i += 2;
        } else i++;
        continue;
      }
      if (inTemplate) {
        if (ch === "\\") i += 2;
        else if (ch === "`") {
          inTemplate = false;
          code += "``";
          prevSignificant = "`";
          i++;
        } else if (ch === "$" && next === "{") {
          templateStack.push(depth);
          depth++;
          inTemplate = false;
          i += 2;
        } else i++;
        continue;
      }
      if (ch === "/" && next === "/") break;
      if (ch === "/" && next === "*") {
        inBlockComment = true;
        i += 2;
        continue;
      }
      if (ch === '"' || ch === "'") {
        let j = i + 1;
        while (j < line.length && line[j] !== ch) j += line[j] === "\\" ? 2 : 1;
        code += `${ch}${ch}`;
        prevSignificant = ch;
        recent = "";
        i = j + 1;
        continue;
      }
      if (ch === "`") {
        inTemplate = true;
        i++;
        continue;
      }
      if (ch === "/" && (REGEX_PRECEDERS.has(prevSignificant) || KEYWORD_BEFORE_REGEX.test(recent))) {
        let j = i + 1;
        let inClass = false;
        while (j < line.length) {
          const c = line[j] as string;
          if (c === "\\") j += 2;
          else {
            if (c === "[") inClass = true;
            else if (c === "]") inClass = false;
            else if (c === "/" && !inClass) break;
            j++;
          }
        }
        code += "/r/";
        prevSignificant = "/";
        recent = "";
        i = j + 1;
        continue;
      }
      if (ch === "{" || ch === "[" || ch === "(") depth++;
      else if (ch === "}" || ch === "]" || ch === ")") {
        if (ch === "}" && templateStack.length > 0 && templateStack[templateStack.length - 1] === depth - 1) {
          templateStack.pop();
          depth--;
          inTemplate = true;
          i++;
          continue;
        }
        depth--;
      }
      code += ch;
      if (ch.trim() !== "") {
        prevSignificant = ch;
        recent = /[\w$]/.test(ch) ? `${recent}${ch}`.slice(-12) : "";
      }
      i++;
    }
    const trimmed = code.trimEnd();
    infos.push({ code, depthAtStart, openAtStart, templateAtStart, lastSignificant: trimmed === "" ? "" : (trimmed[trimmed.length - 1] as string) });
  }
  return { infos, endDepth: depth, endOpen: inBlockComment || inTemplate };
}

const CONTINUES = /^\s*(?:else\b|catch\b|finally\b|[).\]?:,]|&&|\|\||\?\?)/;
const INTRODUCER = /^\s*(?:export|import|const|let|var|function|async|class|interface|type|enum|declare|abstract|@)\b/;
const OPERATOR_END = new Set(["=", ",", "(", "+", "-", "*", "/", "&", "|", "?", ":", "<", ">", "[", "{", ".", "!"]);

function splitC(lines: readonly string[]): { blocks: RawBlock[]; balanced: boolean } {
  const { infos, endDepth, endOpen } = scanC(lines);
  const blocks: RawBlock[] = [];
  let cur: { start: number; end: number } | undefined;
  for (let i = 0; i < infos.length; i++) {
    const info = infos[i] as LineInfo;
    const isCode = info.code.trim() !== "";
    if (cur) {
      const closedBefore = info.depthAtStart === 0 && !info.openAtStart;
      const last = infos[cur.end]?.lastSignificant ?? "";
      const ended = closedBefore && (last === ";" || last === "}" || (!OPERATOR_END.has(last) && (!isCode || INTRODUCER.test(info.code))));
      if (ended && isCode && CONTINUES.test(info.code)) {
        cur.end = i;
        continue;
      }
      if (!ended) {
        if (isCode || info.openAtStart || info.depthAtStart > 0) cur.end = i;
        continue;
      }
      blocks.push(cur);
      cur = undefined;
    }
    if (isCode) cur = { start: i, end: i };
  }
  if (cur) blocks.push(cur);
  return { blocks, balanced: endDepth === 0 && !endOpen };
}

/** Shell and Python: statements are grouped by blank lines, functions, classes and compound commands stay whole. */
function splitShell(lines: readonly string[]): { blocks: RawBlock[]; balanced: boolean } {
  const blocks: RawBlock[] = [];
  let depth = 0;
  let heredoc = "";
  let quote = "";
  let paren = 0;
  let cur: { start: number; end: number; isFunction: boolean } | undefined;
  let continued = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] as string;
    const text = line.trim();
    const startsInside = depth > 0 || heredoc !== "" || quote !== "" || paren > 0 || continued;
    if (heredoc !== "") {
      if (text === heredoc) heredoc = "";
      if (cur) cur.end = i;
      continue;
    }
    const isBlank = text === "" && !startsInside;
    const isComment = text.startsWith("#") && !startsInside;
    if (!startsInside && (isBlank || isComment)) {
      if (isBlank && cur) {
        blocks.push({ start: cur.start, end: cur.end });
        cur = undefined;
      }
      continue;
    }
    const isFunctionStart = !startsInside && /^(?:function\s+[\w:.-]+|[\w:.-]+\s*\(\s*\))\s*(?:\{|$)/.test(text);
    if (cur && !startsInside && (isFunctionStart || cur.isFunction)) {
      blocks.push({ start: cur.start, end: cur.end });
      cur = undefined;
    }
    cur ??= { start: i, end: i, isFunction: isFunctionStart };
    cur.end = i;
    // Track compound commands, quotes and heredocs on this line. `stripped` is the line without quoted text and comments.
    let stripped = "";
    let j = 0;
    while (j < line.length) {
      const c = line[j] as string;
      if (quote !== "") {
        if (c === "\\" && quote === '"') j++;
        else if (c === quote) quote = "";
      } else if (c === "'" || c === '"') quote = c;
      else if (c === "#" && (j === 0 || /\s/.test(line[j - 1] as string))) break;
      else if (c === "\\") j++;
      else {
        if (c === "$" && line[j + 1] === "(") paren++;
        else if (c === ")" && paren > 0) paren--;
        stripped += c;
      }
      j++;
    }
    const position = "(?:^|;|&&|\\|\\||\\bthen\\b|\\bdo\\b|\\belse\\b)\\s*";
    const opens = stripped.match(new RegExp(`${position}(?:if|case|while|until|for|select)\\b`, "g"))?.length ?? 0;
    const closes = stripped.match(new RegExp(`${position}(?:fi|esac|done)\\b`, "g"))?.length ?? 0;
    depth = Math.max(0, depth + opens - closes);
    if (/^\s*\}/.test(stripped)) depth = Math.max(0, depth - 1);
    if (/\{\s*$/.test(stripped) && !/\$\{[^}]*$/.test(stripped)) depth++;
    const here = text.match(/<<-?\s*(?:'([\w-]+)'|"([\w-]+)"|([\w-]+))/);
    if (here && quote === "") heredoc = (here[1] ?? here[2] ?? here[3]) as string;
    continued = quote === "" && /\\$/.test(line);
  }
  if (cur) blocks.push({ start: cur.start, end: cur.end });
  return { blocks, balanced: depth === 0 && quote === "" && heredoc === "" };
}

function splitPython(lines: readonly string[]): { blocks: RawBlock[]; balanced: boolean } {
  const blocks: RawBlock[] = [];
  let bracket = 0;
  let triple = "";
  let cur: { start: number; end: number; compound: boolean } | undefined;
  let continued = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] as string;
    const text = line.trim();
    const inside = bracket > 0 || triple !== "" || continued;
    if (!inside && text === "") {
      if (cur && !cur.compound) {
        blocks.push({ start: cur.start, end: cur.end });
        cur = undefined;
      }
      continue;
    }
    const atColumnZero = !inside && !/^\s/.test(line);
    if (!inside && text.startsWith("#")) continue;
    if (atColumnZero) {
      const compoundStart = /^(?:async\s+def|def|class|@)\b|^@/.test(text);
      const continuation = /^(?:else|elif|except|finally)\b/.test(text);
      if (cur && !continuation && (cur.compound || compoundStart)) {
        blocks.push({ start: cur.start, end: cur.end });
        cur = undefined;
      }
      if (!cur) cur = { start: i, end: i, compound: compoundStart || /:\s*$/.test(text) };
      else if (/:\s*$/.test(text)) cur.compound = true;
    } else cur ??= { start: i, end: i, compound: false };
    cur.end = i;
    let j = 0;
    while (j < line.length) {
      const c = line[j] as string;
      if (triple !== "") {
        if (line.startsWith(triple, j)) {
          triple = "";
          j += 2;
        }
      } else if (line.startsWith('"""', j) || line.startsWith("'''", j)) {
        triple = line.slice(j, j + 3);
        j += 2;
      } else if (c === '"' || c === "'") {
        j++;
        while (j < line.length && line[j] !== c) j += line[j] === "\\" ? 2 : 1;
      } else if (c === "#") break;
      else if ("([{".includes(c)) bracket++;
      else if (")]}".includes(c)) bracket = Math.max(0, bracket - 1);
      j++;
    }
    continued = triple === "" && bracket === 0 && /\\$/.test(line);
  }
  if (cur) blocks.push({ start: cur.start, end: cur.end });
  return { blocks, balanced: bracket === 0 && triple === "" };
}

// ------------------------------------------------------------------------------------- facts about a block

/** Lines of `lines[start..end]` that are not blank and not comment only. */
function countCode(lines: readonly string[], start: number, end: number, language: Language, infos?: readonly LineInfo[]): number {
  let n = 0;
  for (let i = start; i <= end; i++) {
    const raw = (lines[i] as string).trim();
    if (raw === "") continue;
    if (language === "c") {
      if ((infos?.[i]?.code.trim() ?? raw) !== "" || infos?.[i]?.templateAtStart) n++;
    } else if (!raw.startsWith("#")) n++;
  }
  return n;
}

const NAME_PATTERNS: readonly RegExp[] = [
  /^(?:export\s+)?(?:default\s+)?(?:declare\s+)?(?:async\s+)?function\s*\*?\s*([\w$]+)/,
  /^(?:export\s+)?(?:default\s+)?(?:declare\s+)?(?:abstract\s+)?class\s+([\w$]+)/,
  /^(?:export\s+)?(?:declare\s+)?(?:const\s+)?(?:enum|interface|type|namespace)\s+([\w$]+)/,
  /^(?:export\s+)?(?:declare\s+)?(?:const|let|var)\s+([\w$]+)/,
  /^(?:async\s+)?def\s+(\w+)/,
  /^class\s+(\w+)/,
  /^function\s+([\w:.-]+)/,
  /^([\w:.-]+)\s*\(\s*\)/,
  /^([A-Za-z_][\w]*)\s*[:+]?=/,
  /^export\s+([A-Za-z_][\w]*)=/,
  /^(?:readonly\s+|declare\s+-\w+\s+)([A-Za-z_][\w]*)=/,
];

function blockName(firstCode: string): string {
  const t = firstCode.trim();
  for (const p of NAME_PATTERNS) {
    const m = t.match(p);
    if (m?.[1]) return m[1];
  }
  return "(top-level)";
}

const FOLLOWS_FILE = /^(?:import\b|export\s+(?:type\s+)?(?:\*|\{)|export\s+(?:type|interface)\b|(?:declare\s+)?(?:interface|type)\s|from\s+\S+\s+import\b)/;

function followsFile(firstCode: string, name: string, language: Language): boolean {
  const t = firstCode.trim();
  if (language === "c") return FOLLOWS_FILE.test(t) && !/^export\s+type\s+[\w$]+\s*=\s*(?:async\s*)?\(/.test(t) ? true : false;
  void name;
  return /^(?:import\s|from\s+\S+\s+import\b)/.test(t);
}

const LOGIC_TOKENS = /=>|\bfunction\b|\breturn\b|\bawait\b|\bif\s*\(|\bfor\s*\(|\bwhile\s*\(|\bswitch\s*\(|\bthrow\b|\bnew\b|\btry\b/;

function isDataOnly(code: string, language: Language): boolean {
  if (language === "c") {
    if (LOGIC_TOKENS.test(code)) return false;
    const withoutAllowed = code.replace(/\bObject\.freeze\s*\(/g, "(");
    return !/[A-Za-z_$][\w$]*\s*\(/.test(withoutAllowed);
  }
  const lines = code.split("\n").map((l) => l.trim()).filter((l) => l !== "" && !l.startsWith("#"));
  if (language === "sh") return lines.length > 0 && lines.every((l) => /^(?:export\s+|readonly\s+|declare\s+-\w+\s+)?[A-Za-z_]\w*=/.test(l) || /^[\s'"\w$:/.@,-]*$/.test(l));
  return lines.length > 0 && !/\b(?:def|class|if|for|while|return|import|lambda)\b|\w\s*\(/.test(lines.join("\n"));
}

// ------------------------------------------------------------------------------------------------- classification

interface CompiledRule {
  readonly rule: Rule;
  readonly path?: RegExp | undefined;
  readonly name?: RegExp | undefined;
  readonly body?: RegExp | undefined;
}

function compile(rules: Rules): { compiled: CompiledRule[]; tests: RegExp[]; ignores: RegExp[] } {
  const rx = (s: string | undefined, flags = "") => (s === undefined ? undefined : new RegExp(s, flags));
  return {
    compiled: rules.rules.map((rule) => ({
      rule,
      path: rx(rule.path),
      name: rx(rule.name, "i"),
      body: rx(rule.body, "g"),
    })),
    tests: rules.testPaths.map((p) => new RegExp(p)),
    ignores: rules.ignorePaths.map((p) => new RegExp(p)),
  };
}

function matchRule(compiled: readonly CompiledRule[], file: string, name: string, code: string, dataOnly: boolean, codeLines: number): CompiledRule | undefined {
  for (const c of compiled) {
    const { rule } = c;
    if (c.path && !c.path.test(file)) continue;
    if (c.name && !c.name.test(name)) continue;
    if (rule.dataOnly !== undefined && rule.dataOnly !== dataOnly) continue;
    if (c.body) {
      c.body.lastIndex = 0;
      const hits = code.match(c.body)?.length ?? 0;
      if (hits < (rule.minMatches ?? 1)) continue;
      if (hits < (rule.minDensity ?? 0) * codeLines) continue;
    }
    return c;
  }
  return undefined;
}

function walk(root: string, dir: string, out: string[]): void {
  const names = readdirSync(join(root, dir)).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  for (const n of names) {
    const rel = dir === "" ? n : `${dir}/${n}`;
    const st = statSync(join(root, rel));
    if (st.isDirectory()) walk(root, rel, out);
    else if (st.isFile()) out.push(rel);
  }
}

const emptyCounts = (): Record<Category, number> => ({ configuration: 0, launch: 0, declaration: 0, "test-logic": 0 });

export function loadRules(path: string): Rules {
  const rules = JSON.parse(readFileSync(path, "utf8")) as Rules;
  if (rules.version !== 1) throw new Error(`rules file ${path}: version must be 1`);
  for (const r of rules.rules) {
    if (!(CATEGORIES as readonly string[]).includes(r.category)) throw new Error(`rule ${r.id}: unknown category ${r.category}`);
  }
  return rules;
}

export function inventory(kitDir: string, rules: Rules): Inventory {
  const { compiled, tests, ignores } = compile(rules);
  const all: string[] = [];
  walk(kitDir, "", all);
  const files: FileCount[] = [];
  const blocks: Block[] = [];
  const skipped: string[] = [];
  const warnings: string[] = [];
  const other: Record<string, { files: number; lines: number }> = {};
  let testFiles = 0;
  let testRawLines = 0;
  for (const file of all) {
    if (ignores.some((r) => r.test(file))) continue;
    const ext = file.includes(".") ? (file.split(".").pop() as string) : "";
    const language = rules.languages[ext];
    if (!language) {
      skipped.push(file);
      const kind = ext === "" ? "(none)" : ext;
      const entry = (other[kind] ??= { files: 0, lines: 0 });
      entry.files++;
      entry.lines += readFileSync(join(kitDir, file), "utf8").split("\n").length - 1;
      continue;
    }
    const text = readFileSync(join(kitDir, file), "utf8");
    const lines = text.replace(/\n$/, "").split("\n");
    if (tests.some((r) => r.test(file))) {
      testFiles++;
      testRawLines += lines.length;
      continue;
    }
    const split = language === "c" ? splitC(lines) : language === "sh" ? splitShell(lines) : splitPython(lines);
    let raw = split.blocks;
    if (!split.balanced) {
      warnings.push(`${file}: brackets or quotes do not balance at the end; the file is counted as one block`);
      raw = [{ start: 0, end: lines.length - 1 }];
    }
    const infos = language === "c" ? scanC(lines).infos : undefined;
    const fileBlocks: { b: Omit<Block, "category" | "rule">; code: string; dataOnly: boolean; first: string }[] = [];
    for (const r of raw) {
      const slice = lines.slice(r.start, r.end + 1);
      const code = language === "c" ? (infos as LineInfo[]).slice(r.start, r.end + 1).map((i) => i.code).join("\n") : slice.filter((l) => !l.trim().startsWith("#")).join("\n");
      const first = (slice.find((l, k) => (language === "c" ? (infos as LineInfo[])[r.start + k]?.code.trim() !== "" : l.trim() !== "" && !l.trim().startsWith("#"))) ?? "").trim();
      const name = blockName(first);
      const codeLines = countCode(lines, r.start, r.end, language, infos);
      if (codeLines === 0) continue;
      fileBlocks.push({
        b: { file, name, startLine: r.start + 1, endLine: r.end + 1, codeLines, followsFile: followsFile(first, name, language) },
        code,
        dataOnly: isDataOnly(code, language),
        first,
      });
    }
    const own = emptyCounts();
    const decided: Block[] = [];
    for (const fb of fileBlocks) {
      if (fb.b.followsFile) continue;
      const hit = matchRule(compiled, file, fb.b.name, fb.code, fb.dataOnly, fb.b.codeLines);
      const category: Category = hit?.rule.category ?? "test-logic";
      own[category] += fb.b.codeLines;
      decided.push({ ...fb.b, category, rule: hit?.rule.id ?? "default" });
    }
    let dominant: Category = "test-logic";
    let best = -1;
    for (const c of CATEGORIES) {
      if (own[c] > best) {
        best = own[c];
        dominant = c;
      }
    }
    const merged: Block[] = [];
    let di = 0;
    for (const fb of fileBlocks) {
      if (fb.b.followsFile) merged.push({ ...fb.b, category: dominant, rule: "follows-file" });
      else merged.push(decided[di++] as Block);
    }
    const byCategory = emptyCounts();
    for (const b of merged) byCategory[b.category] += b.codeLines;
    blocks.push(...merged);
    files.push({ file, rawLines: lines.length, codeLines: merged.reduce((s, b) => s + b.codeLines, 0), byCategory });
  }
  const totals = emptyCounts();
  for (const f of files) for (const c of CATEGORIES) totals[c] += f.byCategory[c];
  return {
    files,
    blocks,
    totals,
    codeLines: files.reduce((s, f) => s + f.codeLines, 0),
    rawLines: files.reduce((s, f) => s + f.rawLines, 0),
    testFiles,
    testRawLines,
    skippedFiles: skipped,
    otherFiles: Object.fromEntries(Object.entries(other).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))),
    warnings,
  };
}

// ------------------------------------------------------------------------------------------------------ printing

const pad = (s: string | number, n: number): string => String(s).padStart(n);

export function formatInventory(inv: Inventory, withBlocks: boolean): string {
  const out: string[] = [];
  out.push("Non-test code lines by category");
  out.push(`${"category".padEnd(14)}${pad("lines", 8)}${pad("share", 8)}`);
  for (const c of CATEGORIES) {
    const share = inv.codeLines === 0 ? 0 : (inv.totals[c] / inv.codeLines) * 100;
    out.push(`${c.padEnd(14)}${pad(inv.totals[c], 8)}${pad(`${share.toFixed(1)}%`, 8)}`);
  }
  out.push(`${"total".padEnd(14)}${pad(inv.codeLines, 8)}`);
  out.push("");
  out.push(`Non-test files ${inv.files.length}, raw lines ${inv.rawLines} (blank and comment lines included), test files ${inv.testFiles} (${inv.testRawLines} raw lines, not classified)`);
  const kinds = Object.entries(inv.otherFiles);
  if (kinds.length > 0) {
    out.push(`Not code, not classified: ${kinds.map(([k, v]) => `${k} ${v.files} files ${v.lines} lines`).join(", ")}`);
  }
  out.push("");
  out.push("Per file (code lines)");
  out.push(`${"file".padEnd(60)}${pad("code", 7)}${pad("config", 8)}${pad("launch", 8)}${pad("declare", 8)}${pad("test", 8)}`);
  for (const f of inv.files) {
    out.push(
      `${f.file.padEnd(60)}${pad(f.codeLines, 7)}${pad(f.byCategory.configuration, 8)}${pad(f.byCategory.launch, 8)}${pad(f.byCategory.declaration, 8)}${pad(f.byCategory["test-logic"], 8)}`,
    );
  }
  if (withBlocks) {
    out.push("");
    out.push("Blocks (file:first-last  category  rule  name  code lines)");
    for (const b of inv.blocks) {
      out.push(`${b.file}:${b.startLine}-${b.endLine}  ${b.category}  ${b.rule}  ${b.name}  ${b.codeLines}`);
    }
  }
  if (inv.warnings.length > 0) {
    out.push("");
    out.push("Warnings");
    for (const w of inv.warnings) out.push(w);
  }
  return `${out.join("\n")}\n`;
}

function main(argv: readonly string[]): number {
  const args = argv.slice(2);
  let kit = "";
  let rulesPath = join(dirname(fileURLToPath(import.meta.url)), "kit-inventory.rules.json");
  let json = false;
  let blocks = false;
  for (let i = 0; i < args.length; i++) {
    const a = args[i] as string;
    if (a === "--rules") rulesPath = args[++i] ?? "";
    else if (a === "--json") json = true;
    else if (a === "--blocks") blocks = true;
    else if (kit === "") kit = a;
    else {
      process.stderr.write(`unexpected argument ${a}\n`);
      return 64;
    }
  }
  if (kit === "") {
    process.stderr.write("Usage: kit-inventory.ts <kit-dir> [--rules FILE] [--json] [--blocks]\n");
    return 64;
  }
  const inv = inventory(kit, loadRules(rulesPath));
  process.stdout.write(json ? `${JSON.stringify(inv, null, 2)}\n` : formatInventory(inv, blocks));
  return 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) process.exitCode = main(process.argv);
