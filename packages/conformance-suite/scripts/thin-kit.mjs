#!/usr/bin/env node
// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Move one block of a product's conformance kit to the suite (ADAPTER-MIGRATION.md section 6). The block's fragment,
// scripts/thin-kit.blocks/<block>.json, names what moves; the rules are in that directory's README. In short: a block
// is a set of symbols per kit file plus their non-exported closure (every top-level declaration they reach), each
// declaration pinned by the SHA-256 of its text. The script never edits by line number. A kit head where a pinned
// declaration changed prints the change and stops unless the person running it passes --accept-drift <block>. A state
// file in the kit records each applied block, so a second run is a no-op.
//
//   node scripts/thin-kit.mjs --kit <kit repository> --block <id>[,<id>...] [--kit-head <ref>] [--suite <pdpp checkout>]
//                             [--suite-commit <sha>] [--accept-drift <id>] [--blocks-dir <dir>] [--no-commit]
//   node scripts/thin-kit.mjs --describe <kit file> <symbol>...    (in the kit directory) print a unit entry

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { parse, parseExpression } from "@babel/parser";

export const DEFAULT_BLOCKS_DIR = join(dirname(fileURLToPath(import.meta.url)), "thin-kit.blocks");
const CONFIG_BINDING = "kitTargetConfig";

export class ThinKitStop extends Error {
  name = "ThinKitStop";
}

const stopWith = (message) => {
  throw new ThinKitStop(message);
};

const sha256 = (text) => createHash("sha256").update(text, "utf8").digest("hex");
const posix = (path) => path.split(sep).join("/");

const git = (cwd, args) =>
  execFileSync("git", ["-C", cwd, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });

const parseTs = (text, file) => {
  try {
    return parse(text, { sourceType: "module", plugins: ["typescript"], sourceFilename: file });
  } catch (error) {
    return stopWith(`Cannot parse ${file}: ${error.message}`);
  }
};

// ---- Top-level declarations and their closure ----------------------------------------------------------------------

/** The names one top-level statement declares (none for an import or a bare statement). */
function declaredNames(statement) {
  const node =
    statement.type === "ExportNamedDeclaration" || statement.type === "ExportDefaultDeclaration"
      ? statement.declaration
      : statement;
  if (!node) {
    return [];
  }
  if (node.type === "VariableDeclaration") {
    return node.declarations.flatMap(({ id }) => (id.type === "Identifier" ? [id.name] : []));
  }
  if (statement.type === "ExportDefaultDeclaration" && !node.id) {
    return ["default"];
  }
  return node.id?.name ? [node.id.name] : [];
}

const KEYED = new Set([
  "ObjectProperty",
  "ObjectMethod",
  "ClassProperty",
  "ClassMethod",
  "TSPropertySignature",
  "TSMethodSignature",
]);
const SKIPPED = new Set(["loc", "start", "end", "extra", "leadingComments", "trailingComments", "innerComments"]);

/** The names a node refers to: identifiers, less property keys and member names, which name no binding. */
function referencedNames(node) {
  const names = new Set();
  const visit = (value, parent, key) => {
    if (Array.isArray(value)) {
      for (const item of value) {
        visit(item, parent, key);
      }
      return;
    }
    if (!value || typeof value.type !== "string") {
      return;
    }
    if (value.type === "Identifier") {
      const member =
        (parent?.type === "MemberExpression" || parent?.type === "OptionalMemberExpression") &&
        key === "property" &&
        !parent.computed;
      const propertyKey = key === "key" && KEYED.has(parent?.type) && !parent.computed && !parent.shorthand;
      const qualifiedRight = parent?.type === "TSQualifiedName" && key === "right";
      if (!(member || propertyKey || qualifiedRight)) {
        names.add(value.name);
      }
    }
    for (const [childKey, child] of Object.entries(value)) {
      if (!SKIPPED.has(childKey) && child && typeof child === "object") {
        visit(child, value, childKey);
      }
    }
  };
  visit(node, undefined, undefined);
  return names;
}

/** One kit file's top-level structure: declarations by name and the statements. */
export function moduleShape(text, file) {
  const statements = parseTs(text, file).program.body;
  const declarations = new Map();
  for (const statement of statements) {
    if (statement.type !== "ImportDeclaration") {
      for (const name of declaredNames(statement)) {
        declarations.set(name, statement);
      }
    }
  }
  return { statements, declarations };
}

/**
 * The block's closure in one file: the named symbols and every top-level declaration they reach, each with the
 * SHA-256 of its text. `whole` is true when only imports would be left behind. A declaration that stays but uses one
 * that moves stops the block: the fragment must name it, or both stay.
 */
export function closureOf(text, file, symbols) {
  const shape = moduleShape(text, file);
  const reached = new Set();
  const queue = [...symbols];
  while (queue.length > 0) {
    const name = queue.shift();
    if (reached.has(name)) {
      continue;
    }
    const statement = shape.declarations.get(name);
    if (!statement) {
      stopWith(`${file} declares no top-level ${name}.`);
    }
    for (const sibling of declaredNames(statement)) {
      reached.add(sibling);
    }
    for (const ref of referencedNames(statement)) {
      if (shape.declarations.has(ref) && !reached.has(ref)) {
        queue.push(ref);
      }
    }
  }
  const moving = new Set([...reached].map((name) => shape.declarations.get(name)));
  const staying = shape.statements.filter((s) => s.type !== "ImportDeclaration" && !moving.has(s));
  for (const statement of staying) {
    const shared = [...referencedNames(statement)].filter((ref) => reached.has(ref));
    if (shared.length > 0) {
      const holder = declaredNames(statement).join(", ") || `the statement at line ${statement.loc.start.line}`;
      stopWith(`${file}: ${holder} stays in the kit and uses ${shared.join(", ")}, which the block moves.`);
    }
  }
  const closure = Object.fromEntries(
    [...reached].sort().map((name) => {
      const statement = shape.declarations.get(name);
      return [name, sha256(text.slice(statement.start, statement.end))];
    })
  );
  return { closure, whole: staying.length === 0, shape, moving };
}

/** Remove the moving statements from a file that keeps others, then drop the imports nothing uses any more. */
export function removeStatements(text, file, symbols) {
  const { moving } = closureOf(text, file, symbols);
  let out = text;
  for (const statement of [...moving].sort((a, b) => b.start - a.start)) {
    const start = statement.leadingComments?.[0]?.start ?? statement.start;
    let end = statement.end;
    while (out[end] === "\n") {
      end += 1;
    }
    out = `${out.slice(0, start)}${out.slice(end)}`;
  }
  const { statements } = moduleShape(out, file);
  const used = new Set(
    statements.filter((s) => s.type !== "ImportDeclaration").flatMap((s) => [...referencedNames(s)])
  );
  for (const statement of statements.filter((s) => s.type === "ImportDeclaration").reverse()) {
    const kept = statement.specifiers.filter((spec) => used.has(spec.local.name));
    if (statement.specifiers.length === 0 || kept.length === statement.specifiers.length) {
      continue; // a side-effect import, or every name still used
    }
    let end = statement.end;
    let replacement = "";
    if (kept.length > 0) {
      const names = kept.map((spec) => out.slice(spec.start, spec.end)).join(", ");
      replacement = out.slice(statement.start, statement.end).replace(/\{[^}]*\}/u, `{ ${names} }`);
    } else if (out[end] === "\n") {
      end += 1;
    }
    out = `${out.slice(0, statement.start)}${replacement}${out.slice(end)}`;
  }
  return out;
}

// ---- Configuration values ------------------------------------------------------------------------------------------

/** The value of a literal initializer. Anything that needs evaluation stops the block and prints the expression. */
function literalValue(node, where, text) {
  switch (node.type) {
    case "TSAsExpression":
    case "TSSatisfiesExpression":
    case "TSNonNullExpression":
    case "ParenthesizedExpression":
      return literalValue(node.expression, where, text);
    case "StringLiteral":
    case "NumericLiteral":
    case "BooleanLiteral":
      return node.value;
    case "NullLiteral":
      return null;
    case "TemplateLiteral":
      if (node.expressions.length === 0) {
        return node.quasis[0].value.cooked;
      }
      break;
    case "UnaryExpression":
      if (node.operator === "-" && node.argument.type === "NumericLiteral") {
        return -node.argument.value;
      }
      break;
    case "ArrayExpression":
      if (node.elements.every(Boolean)) {
        return node.elements.map((element) => literalValue(element, where, text));
      }
      break;
    case "ObjectExpression":
      if (node.properties.every((p) => p.type === "ObjectProperty" && !p.computed && !p.shorthand)) {
        return Object.fromEntries(
          node.properties.map((p) => [
            p.key.type === "Identifier" ? p.key.name : p.key.value,
            literalValue(p.value, where, text),
          ])
        );
      }
      break;
    default:
      break;
  }
  return stopWith(
    `${where} is not a literal: \`${text.slice(node.start, node.end)}\` (line ${node.loc.start.line}). The script never evaluates code or guesses a value. Write the value into the configuration by hand and list that as one of the block's edits, or leave the constant in the kit.`
  );
}

/** The literal a top-level `const <symbol> = ...` holds. */
export function constantValue(text, file, symbol) {
  for (const node of parseTs(text, file).program.body) {
    const declaration = node.type === "ExportNamedDeclaration" ? node.declaration : node;
    if (declaration?.type !== "VariableDeclaration" || declaration.kind !== "const") {
      continue;
    }
    for (const declarator of declaration.declarations) {
      if (declarator.id.type === "Identifier" && declarator.id.name === symbol && declarator.init) {
        return literalValue(declarator.init, `${file}: ${symbol}`, text);
      }
    }
  }
  return stopWith(`${file} has no top-level const ${symbol}.`);
}

const keyPath = (key) => key.split(".");
const getAt = (value, path) =>
  path.reduce((at, key) => (at !== null && typeof at === "object" ? at[key] : undefined), value);
function setAt(value, path, next) {
  const [head, ...rest] = path;
  const base = value !== null && typeof value === "object" && !Array.isArray(value) ? value : {};
  return { ...base, [head]: rest.length === 0 ? next : setAt(base[head], rest, next) };
}
const sameJson = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/**
 * Write `value` at `key` in a JSON file's text, rewriting only the top-level property the key lives under, so the rest
 * keeps its formatting. Equal: unchanged. A different value already there stops the block.
 */
export function writeJsonKey(text, key, value, where) {
  const path = keyPath(key);
  const document = JSON.parse(text);
  const current = getAt(document, path);
  if (current !== undefined) {
    return sameJson(current, value)
      ? text
      : stopWith(`${where}: ${key} already holds ${JSON.stringify(current)}, not ${JSON.stringify(value)}.`);
  }
  const [top] = path;
  const rendered = JSON.stringify(setAt(document, path, value)[top], null, 2).replaceAll("\n", "\n  ");
  const tree = parseExpression(`(${text})`);
  const property = tree.properties.find((item) => (item.key.value ?? item.key.name) === top);
  if (property) {
    return `${text.slice(0, property.value.start - 1)}${rendered}${text.slice(property.value.end - 1)}`;
  }
  const close = tree.end - 2; // the closing brace, in the text without the added parenthesis
  const before = text.slice(0, close).replace(/\s*$/u, "");
  return `${before}${tree.properties.length > 0 ? "," : ""}\n  ${JSON.stringify(top)}: ${rendered}\n${text.slice(close)}`;
}

// ---- Imports and edits ---------------------------------------------------------------------------------------------

function kitFiles(kitDir, roots) {
  const out = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir)) {
      const path = join(dir, entry);
      if (entry === "node_modules") {
        continue;
      }
      if (statSync(path).isDirectory()) {
        walk(path);
      } else if (/\.m?ts$/u.test(path)) {
        out.push(posix(relative(kitDir, path)));
      }
    }
  };
  for (const root of roots) {
    if (existsSync(join(kitDir, root))) {
      walk(join(kitDir, root));
    }
  }
  return out.sort();
}

const specifierPath = (file, source) => posix(join(dirname(file), source));

/**
 * Rewrite every import of a moved symbol in one remaining kit file: a suite symbol is imported from the suite under
 * the kit's local name; an extracted constant is read from the kit's configuration file. Names a partly moved file
 * keeps are left alone. A moved name the fragment does not map stops the block.
 */
export function rewriteImports(text, file, block, movedSymbols) {
  const ast = parseTs(text, file);
  const replacements = [];
  const constants = [];
  let lastImportEnd = 0;
  for (const node of ast.program.body) {
    if (node.type === "ImportDeclaration") {
      lastImportEnd = node.end;
    }
    const source = node.source?.value;
    if (typeof source !== "string" || !source.startsWith(".")) {
      continue;
    }
    const from = specifierPath(file, source);
    const moved = movedSymbols.get(from);
    if (!moved) {
      continue;
    }
    if (node.type !== "ImportDeclaration") {
      stopWith(`${file} re-exports from ${from}, which the block changes; re-exports are not rewritten.`);
    }
    const keep = [];
    const byModule = new Map();
    for (const spec of node.specifiers) {
      const imported = spec.type === "ImportSpecifier" ? (spec.imported.name ?? spec.imported.value) : undefined;
      if (imported === undefined && moved.whole) {
        stopWith(`${file} imports ${from} as a default or namespace; only named imports are rewritten.`);
      }
      if (imported === undefined || !(moved.whole || moved.names.has(imported))) {
        keep.push(text.slice(spec.start, spec.end));
        continue;
      }
      const mapping = block.imports.find((item) => item.from === from && item.symbol === imported);
      if (!mapping) {
        stopWith(`${file} imports ${imported} from ${from}, and the block names no destination for it.`);
      }
      const typeOnly = node.importKind === "type" || spec.importKind === "type";
      if (mapping.to.config !== undefined) {
        if (typeOnly) {
          stopWith(`${file}: ${imported} is a type, not a configuration value.`);
        }
        constants.push(`const ${spec.local.name} = ${CONFIG_BINDING}.${mapping.to.config};`);
        continue;
      }
      const names = byModule.get(mapping.to.module) ?? [];
      const alias =
        mapping.to.symbol === spec.local.name ? spec.local.name : `${mapping.to.symbol} as ${spec.local.name}`;
      names.push(`${spec.importKind === "type" ? "type " : ""}${alias}`);
      byModule.set(mapping.to.module, names);
    }
    const keyword = node.importKind === "type" ? "import type" : "import";
    const lines = [...byModule].map(([module, names]) => `${keyword} { ${names.join(", ")} } from "${module}";`);
    if (keep.length > 0) {
      lines.unshift(`${keyword} { ${keep.join(", ")} } from "${source}";`);
    }
    // An import left with nothing to name goes, with its line.
    const end = lines.length === 0 && text[node.end] === "\n" ? node.end + 1 : node.end;
    replacements.push({ start: node.start, end, text: lines.join("\n") });
  }
  if (replacements.length === 0) {
    return text;
  }
  if (constants.length > 0) {
    const configPath = posix(relative(dirname(file), block.configFile));
    const specifier = configPath.startsWith(".") ? configPath : `./${configPath}`;
    const binding = `import ${CONFIG_BINDING} from "${specifier}" with { type: "json" };`;
    // Applied from the end backwards, this insertion after the last import lands before that import is replaced.
    replacements.push({ start: lastImportEnd, end: lastImportEnd, text: `\n${binding}\n${constants.join("\n")}` });
  }
  let out = text;
  for (const { start, end, text: replacement } of replacements.sort((a, b) => b.start - a.start)) {
    out = `${out.slice(0, start)}${replacement}${out.slice(end)}`;
  }
  return out;
}

function occurrences(text, needle) {
  let count = 0;
  for (let at = text.indexOf(needle); at !== -1; at = text.indexOf(needle, at + needle.length)) {
    count += 1;
  }
  return count;
}

/** Apply one exact-text edit. Any count but the expected one stops the block. */
export function applyEdit(text, edit) {
  const want = edit.count ?? 1;
  const found = occurrences(text, edit.find);
  return found === want
    ? text.replaceAll(edit.find, edit.replace)
    : stopWith(`${edit.file}: expected ${want} occurrence(s) of the edit's text, found ${found}. ${edit.why ?? ""}`);
}

// ---- The block -----------------------------------------------------------------------------------------------------

export function loadBlock(blocksDir, id) {
  const path = join(blocksDir, `${id}.json`);
  if (!existsSync(path)) {
    stopWith(`No block fragment ${path}.`);
  }
  const text = readFileSync(path, "utf8");
  const block = JSON.parse(text);
  if (block.block !== id) {
    stopWith(`${path} names block ${block.block}, not ${id}.`);
  }
  return { ...block, fragmentSha256: sha256(text) };
}

function runCheck(name, command, cwd, suiteRoot) {
  const [program, ...args] = command.map((part) => part.replaceAll("{suite}", suiteRoot ?? ""));
  try {
    execFileSync(program, args, {
      cwd,
      stdio: ["ignore", "pipe", "pipe"],
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
    });
  } catch (error) {
    stopWith(
      `${name} failed; the kit is left as moved, uncommitted, for inspection.\n${error.stdout ?? ""}${error.stderr ?? ""}`
    );
  }
}

/**
 * Apply one block to the kit checkout at `kitRepo`. Returns what changed and the commit made, if any. Throws
 * ThinKitStop, with the reason, before any commit when a check fails.
 */
export function applyBlock({ kitRepo, block, suiteRoot, suiteCommit, acceptDrift, commit = true, log = () => {} }) {
  const kitDir = join(kitRepo, block.kitDir ?? ".");
  const kitPrefix = posix(relative(kitRepo, kitDir)) || ".";
  const at = (path) => join(kitDir, path);
  const stateFile = block.stateFile ?? "thin-kit.state.json";
  const state = existsSync(at(stateFile)) ? JSON.parse(readFileSync(at(stateFile), "utf8")) : { blocks: {} };
  const recorded = state.blocks?.[block.block];
  if (recorded) {
    if (recorded.fragmentSha256 === block.fragmentSha256) {
      log(`Block ${block.block} is already applied (${stateFile}); nothing to do.`);
      return { changed: false };
    }
    stopWith(
      `Block ${block.block} was applied from another version of its fragment (${recorded.fragmentSha256}); revise by hand.`
    );
  }
  const dirty = git(kitRepo, ["status", "--porcelain", "--untracked-files=all", "--", kitPrefix]).trim();
  if (dirty) {
    stopWith(`The kit has uncommitted changes; commit or remove them first:\n${dirty}`);
  }
  const base = git(kitRepo, ["rev-parse", "HEAD"]).trim();
  const touched = new Set();
  const write = (path, before, after) => {
    if (after !== before) {
      writeFileSync(at(path), after);
      touched.add(path);
    }
  };

  // 1. Units: each file's symbols and closure, checked against the fragment's declaration hashes. Tests by blob.
  const movedSymbols = new Map();
  for (const unit of block.units) {
    if (!existsSync(at(unit.file))) {
      stopWith(`${unit.file} is missing on this kit head.`);
    }
    const text = readFileSync(at(unit.file), "utf8");
    const now = closureOf(text, unit.file, unit.symbols);
    const names = new Set([...Object.keys(now.closure), ...Object.keys(unit.closure)]);
    const changed = [...names].filter((name) => now.closure[name] !== unit.closure[name]).sort();
    if (changed.length > 0 || now.whole !== unit.whole) {
      for (const name of changed) {
        const statement = now.shape.declarations.get(name);
        const what =
          name in unit.closure ? (name in now.closure ? "changed" : "is no longer reached") : "is newly reached";
        log(
          `Drift in ${unit.file}: ${name} ${what}.${statement ? `\n${text.slice(statement.start, statement.end)}` : ""}`
        );
      }
      if (now.whole !== unit.whole) {
        log(`Drift in ${unit.file}: the block now moves ${now.whole ? "the whole file" : "part of the file"}.`);
      }
      if (acceptDrift !== block.block) {
        stopWith(
          `${unit.file} changed inside block ${block.block}'s symbols. Read the change above; rerun with --accept-drift ${block.block} to move it anyway.`
        );
      }
    }
    movedSymbols.set(unit.file, { whole: now.whole, names: new Set(Object.keys(now.closure)), symbols: unit.symbols });
  }
  for (const test of block.tests ?? []) {
    if (!existsSync(at(test.path))) {
      stopWith(`${test.path} is missing on this kit head.`);
    }
    const blob = git(kitDir, ["hash-object", "--", test.path]).trim();
    if (blob !== test.blob && acceptDrift !== block.block) {
      stopWith(
        `${test.path} changed since the fragment (blob ${test.blob}, now ${blob}); it moves with the block. Read it, then rerun with --accept-drift ${block.block}.`
      );
    }
  }

  // 2. Configuration constants, from their literal, into the kit's configuration file. 3. Routes into routes{}.
  const configBefore = readFileSync(at(block.configFile), "utf8");
  let config = configBefore;
  for (const item of block.config ?? []) {
    const value = constantValue(readFileSync(at(item.file), "utf8"), item.file, item.symbol);
    config = writeJsonKey(config, item.key, value, `${item.file}: ${item.symbol}`);
  }
  for (const literal of block.literals ?? []) {
    if (literal.becomes.route) {
      config = writeJsonKey(config, `routes.${literal.becomes.route}`, literal.becomes.template, literal.literal);
    }
  }
  write(block.configFile, configBefore, config);

  // 4. Exact-text edits at the call sites the move changes.
  for (const edit of block.edits ?? []) {
    const before = readFileSync(at(edit.file), "utf8");
    write(edit.file, before, applyEdit(before, edit));
  }

  // 5. Remove the moved code: a whole file is deleted, a partial one loses the closure's declarations. Tests go too.
  for (const [file, moved] of movedSymbols) {
    if (moved.whole) {
      rmSync(at(file));
    } else {
      writeFileSync(at(file), removeStatements(readFileSync(at(file), "utf8"), file, moved.symbols));
    }
    touched.add(file);
  }
  for (const test of block.tests ?? []) {
    rmSync(at(test.path));
    touched.add(test.path);
  }

  // 6. Rewrite imports of moved symbols in what remains.
  for (const file of kitFiles(kitDir, block.importRoots ?? ["src", "test"])) {
    const before = readFileSync(at(file), "utf8");
    write(file, before, rewriteImports(before, file, block, movedSymbols));
  }

  // 7. No hard-coded literal outside the files that still wait for their own block.
  for (const literal of block.literals ?? []) {
    let found = [];
    try {
      found = git(kitDir, [
        "grep",
        "-l",
        "-F",
        "--untracked",
        literal.literal,
        "--",
        ...(block.literalRoots ?? ["src", "scripts", "test"]),
      ])
        .split("\n")
        .filter(Boolean);
    } catch {
      found = []; // git grep exits 1 when nothing matches
    }
    const unexpected = found.filter((path) => !(path in (literal.pendingIn ?? {})));
    if (unexpected.length > 0) {
      stopWith(`${literal.literal} remains in ${unexpected.join(", ")}, which no later block owns.`);
    }
  }

  // 8. The suite commit the kit now needs, and the state record that makes a second run a no-op.
  if (suiteCommit && block.suitePin) {
    const before = readFileSync(at(block.suitePin.file), "utf8");
    const line = new RegExp(`^${block.suitePin.variable}=.*$`, "mu");
    if (!line.test(before)) {
      stopWith(`${block.suitePin.file} has no ${block.suitePin.variable}= line.`);
    }
    write(block.suitePin.file, before, before.replace(line, `${block.suitePin.variable}=${suiteCommit}`));
  }
  const stateBefore = existsSync(at(stateFile)) ? readFileSync(at(stateFile), "utf8") : "";
  const record = { fragmentSha256: block.fragmentSha256, kitBase: base, ...(suiteCommit && { suiteCommit }) };
  write(
    stateFile,
    stateBefore,
    `${JSON.stringify({ ...state, blocks: { ...state.blocks, [block.block]: record } }, null, 2)}\n`
  );

  const status = git(kitRepo, ["status", "--porcelain=v1", "--untracked-files=all", "--", kitPrefix])
    .split("\n")
    .filter(Boolean);
  // Porcelain paths are relative to the repository root when git runs there.
  const changed = status.map((line) => posix(relative(kitDir, join(kitRepo, line.slice(3)))));
  const stray = changed.filter((path) => !touched.has(path));
  if (stray.length > 0) {
    stopWith(`Changes the block did not make: ${stray.join(", ")}.`);
  }

  // 9. Checks: the kit typecheck, the moved tests in the suite, and the kit tests of the files the move touched.
  const checks = block.checks ?? {};
  if (checks.typecheck) {
    runCheck("The kit typecheck", checks.typecheck, kitDir, suiteRoot);
  }
  if (checks.suiteTests) {
    if (!suiteRoot) {
      stopWith("The block's moved tests run in the suite; pass --suite <pdpp checkout>.");
    }
    runCheck("The moved tests", checks.suiteTests, join(suiteRoot, "packages/conformance-suite"), suiteRoot);
  }
  if (checks.kitTests) {
    runCheck("The kit tests of the touched files", checks.kitTests, kitDir, suiteRoot);
  }

  if (!commit) {
    return { changed: true, files: changed };
  }
  // 10. One signed-off commit, staging only the files the block touched.
  git(kitRepo, ["add", "--", ...changed.map((path) => posix(join(kitPrefix, path)))]);
  const body = [
    ...(block.commit.body ?? []),
    `Block: ${block.block} (moved by packages/conformance-suite/scripts/thin-kit.mjs; fragment sha256 ${block.fragmentSha256}).`,
    ...(suiteCommit ? [`Suite commit: ${suiteCommit}.`] : []),
  ].join("\n\n");
  git(kitRepo, ["commit", "-s", "-q", "-m", block.commit.subject, "-m", body, "-m", "Assisted-by: AI"]);
  const head = git(kitRepo, ["rev-parse", "HEAD"]).trim();
  log(`Block ${block.block}: committed ${head}.`);
  return { changed: true, files: changed, commit: head };
}

/**
 * Start from a named kit head: a clean checkout already there stays as it is; otherwise it is detached at that commit,
 * and the block commits land on the detached head for the person to name.
 */
export function checkoutKitHead(kitRepo, ref, log = () => {}) {
  const wanted = git(kitRepo, ["rev-parse", "--verify", `${ref}^{commit}`]).trim();
  if (git(kitRepo, ["rev-parse", "HEAD"]).trim() === wanted) {
    return wanted;
  }
  if (git(kitRepo, ["status", "--porcelain", "--untracked-files=all"]).trim()) {
    stopWith(`The kit checkout has uncommitted changes; it cannot move to ${ref}.`);
  }
  git(kitRepo, ["switch", "--detach", "-q", wanted]);
  log(`Kit checkout detached at ${wanted}.`);
  return wanted;
}

/** A unit entry for a fragment: the symbols, their closure with declaration hashes, and whether the file moves whole. */
export function describeUnit(kitDir, file, symbols) {
  const { closure, whole } = closureOf(readFileSync(join(kitDir, file), "utf8"), file, symbols);
  return { file, symbols, closure, whole };
}

function cli(argv) {
  if (argv[0] === "--describe") {
    const [, file, ...symbols] = argv;
    process.stdout.write(`${JSON.stringify(describeUnit(process.cwd(), file, symbols), null, 2)}\n`);
    return 0;
  }
  const options = {};
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i];
    if (flag === "--no-commit") {
      options.noCommit = true;
    } else if (flag.startsWith("--")) {
      options[flag.slice(2).replace(/-(.)/gu, (_, c) => c.toUpperCase())] = argv[++i];
    }
  }
  if (!(options.kit && options.block)) {
    process.stderr.write(
      "usage: thin-kit.mjs --kit <kit repository> --block <id>[,<id>...] [--kit-head <ref>] [--suite <pdpp checkout>] [--suite-commit <sha>] [--accept-drift <id>] [--blocks-dir <dir>] [--no-commit]\n       thin-kit.mjs --describe <kit file> <symbol>...   (in the kit directory)\n"
    );
    return 64;
  }
  const log = (line) => process.stderr.write(`${line}\n`);
  try {
    const kitRepo = resolve(options.kit);
    if (options.kitHead) {
      checkoutKitHead(kitRepo, options.kitHead, log);
    }
    const blocksDir = options.blocksDir ? resolve(options.blocksDir) : DEFAULT_BLOCKS_DIR;
    for (const id of options.block.split(",").filter(Boolean)) {
      applyBlock({
        kitRepo,
        block: loadBlock(blocksDir, id),
        suiteRoot: options.suite ? resolve(options.suite) : undefined,
        suiteCommit: options.suiteCommit,
        acceptDrift: options.acceptDrift,
        commit: !options.noCommit,
        log,
      });
    }
    return 0;
  } catch (error) {
    if (error instanceof ThinKitStop) {
      process.stderr.write(`thin-kit: stopped. ${error.message}\n`);
      return 2;
    }
    throw error;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = cli(process.argv.slice(2));
}
