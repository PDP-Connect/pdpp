// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// One-off codemod for the legacy `unverified(` call sites (RESULT-MODEL-DESIGN section 4.4). It reads every source file
// under src/, finds each call to `unverified`, and decides which typed outcome the site becomes. The first rule that
// matches wins:
//
//   L1  an enclosing `if` tests isNonDecision / cannotDecideFromWire / nonDecision, or the text says the answer decided
//       nothing                                                     -> inconclusive(text)
//   L2  the first argument is a hook constant, or the nearest `if` tests a missing adapter member
//                                                                    -> notRun(reason.control(member, text))
//   L3  the text starts "Requires <name>" and <name> is a member of TargetAdapter, ClientUnderTest or a family adapter
//                                                                    -> notRun(reason.control(name, text))
//   L4  the nearest `if` tests a seeded-stream lookup, or the text says no stream was seeded
//                                                                    -> notRun(reason.fixture(name, text))
//   L5  the literal matches a text a real report showed (work/classified.json)
//                                                                    -> the code of that text's class
//   L6  anything else                                                -> suiteError(text)
//
// Dry run is the default and writes nothing. It prints the number of sites each rule takes, beside the number the
// design expected. `--apply` rewrites the files; it is not run in commit A1.
//
//   node --import tsx scripts/codemod-unverified.ts [--src src] [--classified <classified.json>] [--sites L2] [--json]

import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
// biome-ignore lint/correctness/noUndeclaredDependencies: a one-off script; @babel/parser is a root dependency and the script is deleted with the interim projection.
import { parse } from "@babel/parser";

export type RuleId = "L1" | "L2" | "L3" | "L4" | "L5" | "L6";
export const RULES: readonly RuleId[] = ["L1", "L2", "L3", "L4", "L5", "L6"];

/** The design's prototype counts (section 4.4). L2 is part of L3's 256 in the design's table. */
export const DESIGN_EXPECTED: Readonly<Record<RuleId, string>> = {
  L1: "~107",
  L2: "~60 (+ part of L3)",
  L3: "~256 incl. L2",
  L4: "~134",
  L5: "94",
  L6: "~1,000+",
};

interface Node {
  readonly end?: number | null;
  readonly start?: number | null;
  readonly type: string;
  readonly [key: string]: unknown;
}

interface Ancestor {
  readonly key: string;
  readonly node: Node;
}

export interface ClassifiedText {
  readonly key: unknown;
  readonly kind: string;
  readonly text: string;
}

export interface Context {
  readonly classified: readonly ClassifiedText[];
  /** Names of the adapter, client and family interface members. */
  readonly members: ReadonlySet<string>;
}

export interface Site {
  readonly class?: string;
  readonly end: number;
  readonly file: string;
  /** First argument: `literal` (string or template), `identifier`, or `other`. */
  readonly firstArgument: "literal" | "identifier" | "other" | "none";
  readonly line: number;
  /** Why a person must finish this site. */
  readonly manual?: string;
  /** Every rule whose test the site passes, in order. `rule` is the first. */
  readonly matched?: readonly RuleId[];
  /** What the rule rewrites the call to, or undefined when the site needs a person. */
  readonly rewrite: string | undefined;
  readonly rule: RuleId;
  readonly start: number;
  readonly text: string | undefined;
}

const isNode = (value: unknown): value is Node =>
  typeof value === "object" && value !== null && typeof (value as { type?: unknown }).type === "string";

function children(node: Node): readonly (readonly [string, Node])[] {
  const found: [string, Node][] = [];
  for (const [key, value] of Object.entries(node)) {
    if (key === "loc" || key.endsWith("Comments")) {
      continue;
    }
    if (Array.isArray(value)) {
      for (const member of value) {
        if (isNode(member)) {
          found.push([key, member]);
        }
      }
    } else if (isNode(value)) {
      found.push([key, value]);
    }
  }
  return found;
}

const FUNCTIONS = new Set([
  "FunctionDeclaration",
  "FunctionExpression",
  "ArrowFunctionExpression",
  "ClassMethod",
  "ObjectMethod",
]);

function walk(node: Node, ancestors: readonly Ancestor[], visit: (node: Node, ancestors: readonly Ancestor[]) => void) {
  visit(node, ancestors);
  for (const [key, child] of children(node)) {
    walk(child, [...ancestors, { node, key }], visit);
  }
}

const slice = (code: string, node: Node | undefined) => (node ? code.slice(node.start ?? 0, node.end ?? 0) : "");

/** The tests of the `if` statements and conditional expressions the call sits in, nearest first, up to its function. */
function guardTests(code: string, ancestors: readonly Ancestor[]): readonly string[] {
  const tests: string[] = [];
  for (let at = ancestors.length - 1; at >= 0; at -= 1) {
    const ancestor = ancestors[at];
    if (!ancestor) {
      continue;
    }
    if (FUNCTIONS.has(ancestor.node.type)) {
      break;
    }
    const guarded = ancestor.key === "consequent" || ancestor.key === "alternate";
    if ((ancestor.node.type === "IfStatement" || ancestor.node.type === "ConditionalExpression") && guarded) {
      tests.push(slice(code, ancestor.node.test as Node));
    }
    if (ancestor.node.type === "LogicalExpression" && ancestor.key === "right") {
      tests.push(slice(code, ancestor.node.left as Node));
    }
  }
  return tests;
}

/** The literal text of a string or template first argument. `${...}` becomes a placeholder. */
function literalOf(node: Node | undefined): string | undefined {
  if (node?.type === "StringLiteral") {
    return node.value as string;
  }
  if (node?.type === "TemplateLiteral") {
    const quasis = node.quasis as readonly { readonly value: { readonly cooked?: string | null } }[];
    return quasis.map((quasi) => quasi.value.cooked ?? "").join(PLACEHOLDER);
  }
  return undefined;
}

const NON_DECISION_TEST = /\b(?:isNonDecision|cannotDecideFromWire|nonDecision)\s*\(/u;
const NON_DECISION_TEXT = /did not decide|non-decision status/u;
const HOOK_CONSTANT = /^NO_(?:\w+_)?HOOK\w*$/u;
const MISSING_MEMBER_TEST = [
  /^\s*!\s*(?:[\w.]*\.)?adapter\.(?<member>\w+)\s*$/u,
  /^\s*!\s*(?:[\w.]*\.)?(?:context|ctx)\.(?<member>client)\s*$/u,
  /typeof\s+(?:[\w.]*\.)?adapter\.(?<member>\w+)\s*!==\s*["']function["']/u,
];
const STREAM_TEST = /streamWith\s*\(|\bstreams\.(?:length|find|filter|some)\b|\bseeded/u;
const STREAM_TEXT = /^(?:The adapter seeded no streams|No seeded stream)/u;
/** The whole text names one member ("Requires ownerToken."). Prose that starts with a word that is also a member name does not. */
const REQUIRES = /^Requires (?:an? |the )?(?<name>[A-Za-z]\w*(?:\.\w+)*)(?: (?:hook|control|operation|member))?\.?$/u;
const PREFIX = /^(?:UNVERIFIED: |Missing input: |Precondition not arranged: )/u;

const CAMEL_BOUNDARY = /(?<lower>[a-z0-9])(?<upper>[A-Z])/gu;
const UNDERSCORE = /_/gu;
const REGEX_SPECIALS = /[$()*+.?[\\\]^{|}]/gu;
const HOOK_PREFIX = /^NO_/u;
const HOOK_SUFFIX = /_HOOK\w*$/u;
const STREAM_SEMANTICS = /streamWith\s*\(\s*["'](?<name>[\w-]+)["']/u;
const CALL_NAME = /^(?<name>\w+)\(/u;
const RUNNER_IMPORT =
  /import\s*\{(?<names>[^}]*)\}\s*from\s*"[^"]*harness\/runner\.ts";|import\s*\{(?<local>[^}]*)\}\s*from\s*"\.\/runner\.ts";/u;
const IMPORT_BRACES = /\{[^}]*\}/u;
const REASON_IMPORTED = /\bimport\b[^;]*\breason\b[^;]*from/u;
const FIRST_IMPORT = /^(?<line>import [^\n]*\n)/mu;
/** Stands for a template placeholder in a literal. A private-use character never occurs in source text. */
const PLACEHOLDER = "\uE000";

const kebab = (name: string) =>
  name.replace(CAMEL_BOUNDARY, "$<lower>-$<upper>").replace(UNDERSCORE, "-").toLowerCase();
const alphabetical = (values: Iterable<string>) => [...values].sort((a, b) => a.localeCompare(b));

function textMatcher(literal: string): RegExp {
  const parts = literal.split(PLACEHOLDER);
  return new RegExp(`^${parts.map((part) => part.replace(REGEX_SPECIALS, "\\$&")).join(".*")}`, "su");
}

function classOf(literal: string, classified: readonly ClassifiedText[]): ClassifiedText | undefined {
  const rx = textMatcher(literal);
  return classified.find(({ text }) => rx.test(text.replace(PREFIX, "")) || rx.test(text));
}

interface RewriteFacts {
  readonly classKind?: string;
  readonly control?: string;
  readonly fixture?: string;
  readonly input?: string;
}

/** What an L5 site becomes, from the class its text had in a report. */
function classRewrite(call: { text: string; tail: string }, facts: RewriteFacts): string | undefined {
  const { text, tail } = call;
  if (facts.input) {
    return `notRun(reason.input(${JSON.stringify(facts.input)}, ${text})${tail})`;
  }
  if (facts.classKind === "rerun") {
    return `inconclusive(${text}${tail})`;
  }
  if (facts.control) {
    return `notRun(reason.control(${JSON.stringify(facts.control)}, ${text})${tail})`;
  }
  return facts.classKind === "suite" || facts.classKind === "judge" ? `suiteError(${text}${tail})` : undefined;
}

function typedRewrite(
  rule: RuleId,
  argument: { text: string; evidence: string | undefined },
  facts: RewriteFacts
): string | undefined {
  const tail = argument.evidence ? `, ${argument.evidence}` : "";
  const { text } = argument;
  switch (rule) {
    case "L1":
      return `inconclusive(${text}${tail})`;
    case "L2":
    case "L3":
      return facts.control ? `notRun(reason.control(${JSON.stringify(facts.control)}, ${text})${tail})` : undefined;
    case "L4":
      return `notRun(reason.fixture(${JSON.stringify(facts.fixture ?? "seeded-streams")}, ${text})${tail})`;
    case "L5":
      return classRewrite({ text, tail }, facts);
    default:
      return `suiteError(${text}${tail})`;
  }
}

/** The input name a classified kind becomes, for the kinds that are an input rather than a control. */
function inputOf({ kind, key }: ClassifiedText): string | undefined {
  switch (kind) {
    case "pics":
      return `capability:${String(key)}`;
    case "optional-op":
      return `capability:${String(key)}`;
    case "statement":
      return "statement-list";
    case "review":
      return `review:${String(key)}`;
    default:
      return;
  }
}

function controlOf({ kind, key }: ClassifiedText): string | undefined {
  if (kind !== "control") {
    return;
  }
  const [group] = Array.isArray(key) ? (key as unknown[]) : [key];
  return typeof group === "string" ? group : undefined;
}

interface RuleMatch {
  readonly facts: RewriteFacts;
  readonly klass?: string;
  readonly rule: RuleId;
}

interface SiteFacts {
  readonly code: string;
  readonly context: Context;
  readonly first: Node | undefined;
  readonly guards: readonly string[];
  readonly literal: string | undefined;
}

/** The control a site that guards on a missing member, or passes a hook constant, names. */
function hookControl({ first, guards }: SiteFacts): { readonly matched: boolean; readonly control?: string } {
  const nearest = guards[0] ?? "";
  const hookConstant =
    first?.type === "Identifier" && HOOK_CONSTANT.test(first.name as string) ? (first.name as string) : undefined;
  const unavailable =
    first?.type === "CallExpression" && (first.callee as Node).name === "unavailableHook" ? first : undefined;
  const missingMember = MISSING_MEMBER_TEST.map((rx) => rx.exec(nearest)?.groups?.member).find(Boolean);
  if (!(hookConstant || unavailable || missingMember)) {
    return { matched: false };
  }
  const named = unavailable ? literalOf((unavailable.arguments as Node[])[1]) : undefined;
  const fromConstant = hookConstant ? kebab(hookConstant.replace(HOOK_PREFIX, "").replace(HOOK_SUFFIX, "")) : undefined;
  const control = missingMember ?? named ?? fromConstant;
  return control ? { matched: true, control } : { matched: true };
}

/** Every rule is tested on every site, so the report can show how far the rules overlap. The first match is the rule. */
function ruleMatches(facts: SiteFacts): readonly RuleMatch[] {
  const { context, guards, literal } = facts;
  const nearest = guards[0] ?? "";
  const matches: RuleMatch[] = [];
  const nonDecisionText = literal !== undefined && NON_DECISION_TEXT.test(literal);
  if (guards.some((test) => NON_DECISION_TEST.test(test)) || nonDecisionText) {
    matches.push({ rule: "L1", facts: {} });
  }
  const hook = hookControl(facts);
  if (hook.matched) {
    matches.push({ rule: "L2", facts: hook.control ? { control: hook.control } : {} });
  }
  const requires = literal === undefined ? undefined : REQUIRES.exec(literal)?.groups?.name;
  if (requires && context.members.has(requires)) {
    matches.push({ rule: "L3", facts: { control: requires } });
  }
  if (STREAM_TEST.test(nearest) || (literal !== undefined && STREAM_TEXT.test(literal))) {
    const semantics = STREAM_SEMANTICS.exec(nearest)?.groups?.name;
    matches.push({ rule: "L4", facts: { fixture: semantics ? `seeded-stream:${semantics}` : "seeded-streams" } });
  }
  const known = literal === undefined ? undefined : classOf(literal, context.classified);
  if (known) {
    const input = inputOf(known);
    const control = controlOf(known);
    matches.push({
      rule: "L5",
      facts: { ...(input && { input }), ...(control && { control }), classKind: known.kind },
      klass: known.kind,
    });
  }
  return matches;
}

function needsAPerson(blockedByOption: boolean | undefined, rewrite: string | undefined): string | undefined {
  if (blockedByOption) {
    return "options name a blockedBy case id; give it a record id and its violation";
  }
  return rewrite === undefined ? "the rule gives no member or name for this site" : undefined;
}

function firstArgumentKind(first: Node | undefined, literal: string | undefined): Site["firstArgument"] {
  if (!first) {
    return "none";
  }
  if (literal !== undefined) {
    return "literal";
  }
  return first.type === "Identifier" ? "identifier" : "other";
}

/** Every `unverified(` call in one file, with the rule that takes it. */
export function analyze(code: string, file: string, context: Context): readonly Site[] {
  const ast = parse(code, { sourceType: "module", plugins: ["typescript"], errorRecovery: true }) as unknown as Node;
  const sites: Site[] = [];
  walk(ast, [], (node, ancestors) => {
    const callee = node.callee as Node | undefined;
    if (!(node.type === "CallExpression" && callee?.type === "Identifier" && callee.name === "unverified")) {
      return;
    }
    const [first, second, third] = node.arguments as Node[];
    const literal = literalOf(first);
    const { line } = (node.loc as { start: { line: number } }).start;
    const argument = { text: first ? slice(code, first) : "", evidence: second ? slice(code, second) : undefined };
    const base = {
      file,
      line,
      start: node.start ?? 0,
      end: node.end ?? 0,
      text: literal?.replaceAll(PLACEHOLDER, "{…}"),
      firstArgument: firstArgumentKind(first, literal),
    };
    const blockedByOption = third && slice(code, third).includes("blockedBy");
    const done = (rule: RuleId, facts: RewriteFacts = {}, klass?: string): Site => {
      const rewrite = typedRewrite(rule, argument, facts);
      const manual = needsAPerson(blockedByOption, rewrite);
      return {
        ...base,
        rule,
        rewrite: manual ? undefined : rewrite,
        ...(manual && { manual }),
        ...(klass && { class: klass }),
      };
    };
    const matches = ruleMatches({ code, context, first, guards: guardTests(code, ancestors), literal });
    const [taken] = matches;
    const matched = matches.map(({ rule }) => rule);
    sites.push(taken ? { ...done(taken.rule, taken.facts, taken.klass), matched } : { ...done("L6"), matched: ["L6"] });
  });
  return sites;
}

/** The members of the adapter, client and family interfaces, read from their declarations. */
export function adapterMembers(srcRoot: string): ReadonlySet<string> {
  const files = [
    "harness/adapter.ts",
    "harness/client-adapter.ts",
    "harness/family.ts",
    ...readdirSync(join(srcRoot, "harness/families")).map((name) => `harness/families/${name}`),
  ];
  const members = new Set<string>();
  for (const file of files.filter((name) => name.endsWith(".ts"))) {
    const code = readFileSync(join(srcRoot, file), "utf8");
    const ast = parse(code, { sourceType: "module", plugins: ["typescript"], errorRecovery: true }) as unknown as Node;
    walk(ast, [], (node) => {
      if (
        (node.type === "TSPropertySignature" || node.type === "TSMethodSignature") &&
        (node.key as Node | undefined)?.type === "Identifier"
      ) {
        members.add((node.key as Node).name as string);
      }
    });
  }
  return members;
}

function sourceFiles(root: string): readonly string[] {
  return alphabetical(
    readdirSync(root, { withFileTypes: true, recursive: true })
      .filter((entry) => entry.isFile() && entry.name.endsWith(".ts"))
      .map((entry) => join(entry.parentPath, entry.name))
  );
}

export function loadClassified(path: string | undefined): readonly ClassifiedText[] {
  if (!path) {
    return [];
  }
  const parsed = JSON.parse(readFileSync(path, "utf8")) as { items: readonly ClassifiedText[] };
  return parsed.items;
}

/** The names a rewritten file needs imported. */
function helpersIn(rewrites: readonly string[]) {
  const wanted = new Set<string>();
  for (const call of rewrites) {
    const name = CALL_NAME.exec(call)?.groups?.name;
    if (name) {
      wanted.add(name);
    }
  }
  return { reason: rewrites.some((call) => call.includes("reason.")), runner: alphabetical(wanted) };
}

/** Apply the rewrites of one file. Right to left, so earlier offsets stay valid. Adds the imports the rewrites need. */
export function rewriteSource(code: string, sites: readonly Site[], relativeToSrc: string): string {
  const todo = sites.filter((site): site is Site & { rewrite: string } => site.rewrite !== undefined);
  let out = code;
  for (const site of [...todo].sort((a, b) => b.start - a.start)) {
    out = out.slice(0, site.start) + site.rewrite + out.slice(site.end);
  }
  const { reason, runner } = helpersIn(todo.map((site) => site.rewrite));
  const depth = relativeToSrc.split("/").length - 1;
  const up = depth === 0 ? "./" : "../".repeat(depth);
  const found = RUNNER_IMPORT.exec(out);
  if (found && runner.length > 0) {
    const names = (found.groups?.names ?? found.groups?.local ?? "")
      .split(",")
      .map((name) => name.trim())
      .filter(Boolean);
    const merged = [...new Set([...names, ...runner])];
    out = out.replace(found[0], found[0].replace(IMPORT_BRACES, `{ ${merged.join(", ")} }`));
  }
  if (reason && !REASON_IMPORTED.test(out)) {
    out = out.replace(FIRST_IMPORT, `import { reason } from "${up}report/verdict.ts";\n$<line>`);
  }
  return out;
}

interface Totals {
  readonly byFirstArgument: Record<Site["firstArgument"], number>;
  readonly byRule: Record<RuleId, number>;
  readonly files: number;
  /** Sites each rule's test passes, whatever rule took them first. */
  readonly independent: Record<RuleId, number>;
  readonly l5ByClass: Record<string, number>;
  readonly manual: number;
  readonly total: number;
}

export function totals(sites: readonly Site[]): Totals {
  const byRule = Object.fromEntries(RULES.map((rule) => [rule, 0])) as Record<RuleId, number>;
  const byFirstArgument: Record<Site["firstArgument"], number> = { literal: 0, identifier: 0, other: 0, none: 0 };
  const independent = Object.fromEntries(RULES.map((rule) => [rule, 0])) as Record<RuleId, number>;
  const l5ByClass: Record<string, number> = {};
  for (const site of sites) {
    byRule[site.rule] += 1;
    for (const rule of site.matched ?? []) {
      independent[rule] += 1;
    }
    byFirstArgument[site.firstArgument] += 1;
    if (site.class) {
      l5ByClass[site.class] = (l5ByClass[site.class] ?? 0) + 1;
    }
  }
  return {
    byRule,
    independent,
    byFirstArgument,
    l5ByClass,
    manual: sites.filter((site) => site.manual).length,
    files: new Set(sites.map((site) => site.file)).size,
    total: sites.length,
  };
}

function main() {
  const argv = process.argv.slice(2);
  const option = (name: string) => {
    const at = argv.indexOf(name);
    return at === -1 ? undefined : argv[at + 1];
  };
  const srcRoot = resolve(option("--src") ?? "src");
  const classifiedPath = option("--classified");
  const apply = argv.includes("--apply");
  const context: Context = { members: adapterMembers(srcRoot), classified: loadClassified(classifiedPath) };
  const sites: Site[] = [];
  for (const path of sourceFiles(srcRoot)) {
    const file = relative(srcRoot, path);
    const code = readFileSync(path, "utf8");
    if (!code.includes("unverified(")) {
      continue;
    }
    const found = analyze(code, file, context);
    sites.push(...found);
    if (apply && found.length > 0) {
      writeFileSync(path, rewriteSource(code, found, file));
    }
  }
  const summary = totals(sites);
  if (argv.includes("--json")) {
    console.log(JSON.stringify(summary, null, 2));
    return;
  }
  const wanted = option("--sites");
  if (wanted) {
    for (const site of sites.filter(({ rule }) => rule === wanted)) {
      console.log(
        `${site.file}:${site.line}\t${site.rule}\t${site.class ?? ""}\t${site.text ?? "(non-literal)"}\t=> ${site.rewrite ?? `MANUAL: ${site.manual}`}`
      );
    }
    return;
  }
  console.log(
    `${apply ? "APPLIED" : "DRY RUN (nothing written)"}: ${summary.total} unverified( call sites in ${summary.files} files`
  );
  if (!classifiedPath) {
    console.log("No --classified file: rule L5 cannot match, so its sites fall to L6.");
  }
  console.log("rule  taken  tested-alone  design expected");
  for (const rule of RULES) {
    console.log(
      `${rule}    ${String(summary.byRule[rule]).padStart(5)}  ${String(summary.independent[rule]).padStart(12)}  ${DESIGN_EXPECTED[rule]}`
    );
  }
  console.log(`first argument: ${JSON.stringify(summary.byFirstArgument)}`);
  console.log(`L5 by class: ${JSON.stringify(summary.l5ByClass)}`);
  console.log(`sites a person must finish (no member or name, or a blockedBy option): ${summary.manual}`);
}

if (process.argv[1] && resolve(process.argv[1]) === new URL(import.meta.url).pathname) {
  main();
}
