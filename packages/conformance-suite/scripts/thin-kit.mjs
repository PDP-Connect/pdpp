#!/usr/bin/env node
// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Move one block of a product's conformance kit to the suite (ADAPTER-MIGRATION.md section 6). The block's fragment,
// scripts/thin-kit.blocks/<block>.json, names what moves; the rules are in that directory's README. In short: a block
// is a set of symbols per kit file plus their non-exported closure (every top-level declaration they reach), each
// declaration pinned by the SHA-256 of its text. The script never edits by line number. A kit head where a pinned
// declaration changed prints the change and stops unless the person running it passes --accept-drift <block>. A state
// receipt in the move commit records each applied block, so a verified second run is a no-op.
//
//   node scripts/thin-kit.mjs --kit <kit repository> --block <id>[,<id>...] [--kit-head <ref>] [--suite <pdpp checkout>]
//                             [--suite-commit <sha>] [--accept-drift <id>] [--blocks-dir <dir>] [--no-commit]
//   node scripts/thin-kit.mjs --describe <kit file> <symbol>...    (in the kit directory) print a unit entry

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, lstatSync, readdirSync, readFileSync, readlinkSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, extname, join, relative, resolve, sep } from "node:path";
import { createRequire } from "node:module";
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

const sha256 = (value) => createHash("sha256").update(value).digest("hex");
const posix = (path) => path.split(sep).join("/");

const git = (cwd, args, input) =>
  execFileSync("git", ["-C", cwd, ...args], { encoding: "utf8", input, stdio: [input === undefined ? "ignore" : "pipe", "pipe", "pipe"] });

const parseTs = (text, file) => {
  try {
    return parse(text, { sourceType: "unambiguous", plugins: [
      ["typescript", { dts: /\.d\.[cm]?ts$/u.test(file) }],
      ...(/\.[jt]sx$/u.test(file) ? ["jsx"] : []),
    ], sourceFilename: file });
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

const SOURCE_EXTENSIONS = [".ts", ".mts", ".cts", ".tsx", ".js", ".mjs", ".cjs", ".jsx"];
const JS_SUBSTITUTIONS = { ".js": [".ts", ".tsx"], ".jsx": [".tsx"], ".mjs": [".mts"], ".cjs": [".cts"] };

function kitFiles(kitDir) {
  const out = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === "node_modules" || entry.name === ".git" || entry.isSymbolicLink()) continue;
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (entry.isFile() && SOURCE_EXTENSIONS.includes(extname(path))) out.push(posix(relative(kitDir, path)));
    }
  };
  walk(kitDir);
  return out.sort();
}

function nearestFile(dir, name, root) {
  for (;;) {
    const path = join(dir, name);
    if (existsSync(path)) return path;
    if (dir === root || dir === dirname(dir)) return undefined;
    dir = dirname(dir);
  }
}

function readModuleConfig(path, seen = new Set()) {
  if (seen.has(path)) stopWith(`Circular tsconfig inheritance at ${path}.`);
  const configText = `(${readFileSync(path, "utf8")}\n)`;
  const config = literalValue(parseExpression(configText), path, configText);
  const dir = dirname(path);
  const resolution = { aliases: {}, baseUrl: undefined };
  for (const parent of [config.extends].flat().filter(Boolean)) {
    const require = createRequire(path);
    const candidate = parent.startsWith(".") ? resolve(dir, parent) : require.resolve(parent);
    const inheritedPath = [candidate + ".json", join(candidate, "tsconfig.json"), candidate].find((file) => {
      return existsSync(file) && statSync(file).isFile();
    });
    if (!inheritedPath) stopWith(`Cannot resolve tsconfig ${parent} from ${path}.`);
    Object.assign(resolution, readModuleConfig(inheritedPath, new Set([...seen, path])));
  }
  const { baseUrl, paths } = config.compilerOptions ?? {};
  if (baseUrl) resolution.baseUrl = resolve(dir, baseUrl);
  if (paths) {
    resolution.aliases = Object.fromEntries(Object.entries(paths).map(([key, values]) => [
      key, values.map((value) => resolve(resolution.baseUrl ?? dir, value)),
    ]));
  }
  return resolution;
}

function aliasTargets(aliases, source) {
  if (Object.hasOwn(aliases, source)) return aliases[source];
  const patterns = Object.keys(aliases).filter((key) => key.includes("*")).sort((a, b) => b.indexOf("*") - a.indexOf("*"));
  for (const pattern of patterns) {
    const [prefix, suffix] = pattern.split("*");
    if (!source.startsWith(prefix) || !source.endsWith(suffix) || source.length < prefix.length + suffix.length) continue;
    const wildcard = source.slice(prefix.length, source.length - suffix.length);
    return aliases[pattern].map((target) => target.replace("*", () => wildcard));
  }
  return [];
}

function kitResolver(kitRepo, kitDir, files) {
  const configs = new Map();
  const known = new Set(files);
  return (file, source) => {
    const importer = resolve(kitDir, file);
    const dir = dirname(importer);
    let targets;
    if (source.startsWith(".") || source.startsWith("/") || source.startsWith("file:")) {
      targets = [source.startsWith("file:") ? fileURLToPath(source) : resolve(dir, source)];
    } else {
      const config = nearestFile(dir, "tsconfig.json", kitRepo);
      if (config && !configs.has(config)) configs.set(config, readModuleConfig(config));
      const { aliases = {}, baseUrl } = configs.get(config) ?? {};
      targets = aliasTargets(aliases, source);
      if (baseUrl) targets.push(resolve(baseUrl, source));
      // Node imports and package self-references can point to files within the kit.
      try {
        targets.push(createRequire(importer).resolve(source));
      } catch (error) {
        if (!["MODULE_NOT_FOUND", "ERR_PACKAGE_IMPORT_NOT_DEFINED", "ERR_PACKAGE_PATH_NOT_EXPORTED"].includes(error.code)) throw error;
      }
      if (source.startsWith("#")) {
        const pkg = nearestFile(dir, "package.json", kitRepo);
        if (pkg) {
          const { imports } = JSON.parse(readFileSync(pkg, "utf8"));
          // Check every declared condition for a local source, including ESM-only mappings.
          const local = (value) => typeof value === "string"
            ? (value.startsWith("./") ? [resolve(dirname(pkg), value)] : [])
            : (value && typeof value === "object" ? Object.values(value).flatMap(local) : []);
          targets.push(...aliasTargets(Object.fromEntries(Object.entries(imports ?? {}).map(([key, value]) => [key, local(value)])), source));
        }
      }
    }
    return [...new Set(targets.flatMap((target) => {
      const ext = extname(target);
      const stem = ext ? target.slice(0, -ext.length) : target;
      return [
        target,
        ...(JS_SUBSTITUTIONS[ext] ?? []).map((extension) => stem + extension),
        ...(!ext ? SOURCE_EXTENSIONS.flatMap((extension) => [target + extension, join(target, "index" + extension)]) : []),
      ].map((path) => posix(relative(kitDir, path))).filter((path) => known.has(path));
    }))];
  };
}

function requireRewritableImports(node, file, changedTarget, computedExceptions, text) {
  if (Array.isArray(node)) {
    for (const child of node) requireRewritableImports(child, file, changedTarget, computedExceptions, text);
    return;
  }
  if (!node || typeof node.type !== "string") return;
  const call = node.type === "CallExpression" &&
    (node.callee.type === "Import" || (node.callee.type === "Identifier" && node.callee.name === "require"));
  const source = call ? node.arguments[0]
    : node.type === "ImportExpression" ? node.source
    : node.type === "TSImportType" ? (node.argument ?? node.source)
    : node.type === "TSExternalModuleReference" ? node.expression
    : undefined;
  const argument = source?.type === "TSLiteralType" ? source.literal : source;
  const value = argument?.type === "TemplateLiteral" && argument.expressions.length === 0
    ? argument.quasis[0].value.cooked : argument?.value;
  if (typeof value === "string" && changedTarget(value)) {
    stopWith(`${file} has an import or require of ${value} that cannot be rewritten safely.`);
  }
  if (source && typeof value !== "string") {
    const expression = text.slice(source.start, source.end);
    if (!computedExceptions.includes(expression)) {
      stopWith(`${file} has a computed import or require that could use a changed file: ${expression}.`);
    }
  }
  for (const [key, child] of Object.entries(node)) {
    if (!SKIPPED.has(key) && child && typeof child === "object") requireRewritableImports(child, file, changedTarget, computedExceptions, text);
  }
}

/**
 * Rewrite every import of a moved symbol in one remaining kit file: a suite symbol is imported from the suite under
 * the kit's local name; an extracted constant is read from the kit's configuration file. Names a partly moved file
 * keeps are left alone. A moved name the fragment does not map stops the block.
 */
function rewriteImports(text, file, block, movedSymbols, resolveSpecifier) {
  const ast = parseTs(text, file);
  const changedTarget = (source) => {
    const matches = resolveSpecifier(file, source);
    const moved = matches.filter((path) => movedSymbols.has(path));
    if (moved.length && matches.length > 1) stopWith(`${file}: ambiguous import ${source} resolves to ${matches.join(", ")}.`);
    return moved[0];
  };
  const computed = block.computedImports?.[file];
  const allowedComputed = computed?.sha256 === sha256(text) ? computed.arguments : [];
  requireRewritableImports(ast.program, file, changedTarget, allowedComputed, text);
  const replacements = [];
  const constants = [];
  let lastImportEnd = 0;
  for (const node of ast.program.body) {
    if (node.type === "ImportDeclaration") {
      lastImportEnd = node.end;
    }
    const source = node.source?.value;
    if (typeof source !== "string") {
      continue;
    }
    const from = changedTarget(source);
    const moved = movedSymbols.get(from);
    if (!moved) {
      continue;
    }
    if (node.type !== "ImportDeclaration") {
      stopWith(`${file} re-exports from ${from}, which the block changes; re-exports are not rewritten.`);
    }
    if (node.specifiers.length === 0) {
      if (moved.whole) stopWith(`${file} imports ${from} for side effects; the block removes that file.`);
      continue;
    }
    const keep = [];
    const byModule = new Map();
    for (const spec of node.specifiers) {
      const imported = spec.type === "ImportSpecifier" ? (spec.imported.name ?? spec.imported.value) : undefined;
      if (imported === undefined) {
        stopWith(`${file} imports ${from} as a default or namespace; only named imports are rewritten.`);
      }
      if (!(moved.whole || moved.names.has(imported))) {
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
    execFileSync("nice", ["-n", "19", "ionice", "-c3", program, ...args], {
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
  const checks = block.checks ?? {};
  if (!suiteRoot && (block.suitePin || checks.suiteTests || Object.values(checks).flat().some((arg) => arg.includes("{suite}")))) {
    stopWith("The suite pin and suite checks require --suite <pdpp checkout>.");
  }
  if (block.suitePin || suiteCommit !== undefined) {
    if (!suiteRoot || !/^[a-f0-9]{40}$|^[a-f0-9]{64}$/u.test(suiteCommit ?? "")) {
      stopWith("The suite pin requires --suite and a full --suite-commit object ID.");
    }
    const head = git(suiteRoot, ["rev-parse", "--verify", "HEAD^{commit}"]).trim();
    if (suiteCommit !== head) stopWith(`Suite commit ${suiteCommit} does not match the --suite checkout HEAD ${head}.`);
    if (git(suiteRoot, ["status", "--porcelain", "--untracked-files=all"]).trim()) {
      stopWith("The --suite checkout must be clean.");
    }
  }
  const dirty = git(kitRepo, ["status", "--porcelain", "--untracked-files=all", "--", kitPrefix]).trim();
  if (dirty) stopWith(`The kit has uncommitted changes; commit or remove them first:\n${dirty}`);

  const base = git(kitRepo, ["rev-parse", "HEAD"]).trim();
  const blockTag = `Thin-Kit-Block: ${block.block}`;
  const digestTag = `Thin-Kit-Fragment: ${block.fragmentSha256}`;
  const suiteTag = `Thin-Kit-Suite: ${suiteCommit ?? "none"}`;
  let applied = git(kitRepo, ["log", "-1", "--format=%H", "--fixed-strings", `--grep=${blockTag}`]).trim();
  const legacy = existsSync(at(stateFile)) ? JSON.parse(readFileSync(at(stateFile), "utf8")).blocks?.[block.block] : undefined;
  if (!applied && legacy) {
    applied = git(kitRepo, ["log", "-1", "--diff-filter=A", "--format=%H", "--", posix(join(kitPrefix, stateFile))]).trim();
    if (!applied || git(kitRepo, ["rev-parse", `${applied}^`]).trim() !== legacy.kitBase) {
      stopWith(`The applied block ${block.block} has no matching commit in this head.`);
    }
  }
  if (applied) {
    const body = git(kitRepo, ["show", "-s", "--format=%B", applied]).split("\n");
    const legacyReceipt = !body.includes(blockTag) && legacy;
    if (legacyReceipt ? legacyReceipt.fragmentSha256 !== block.fragmentSha256 : !body.includes(digestTag)) {
      stopWith(`Block ${block.block} was applied from another version of its fragment; revise by hand.`);
    }
    if (legacyReceipt ? legacyReceipt.suiteCommit !== suiteCommit : !body.includes(suiteTag)) {
      stopWith(`Block ${block.block} was applied with a different suite pin.`);
    }
    const baseTag = "Thin-Kit-Base: ";
    const moveBase = body.find((line) => line.startsWith(baseTag))?.slice(baseTag.length) ?? `${applied}^`;
    try {
      git(kitRepo, ["merge-base", "--is-ancestor", moveBase, applied]);
    } catch {
      stopWith(`The applied block ${block.block} names a kit base outside its recorded history.`);
    }
    const files = git(kitRepo, ["diff", "--name-only", "-z", moveBase, applied, "--", kitPrefix])
      .split("\0").filter(Boolean);
    if (!files.length || git(kitRepo, ["diff", "--name-only", applied, base, "--", ...files])) {
      stopWith(`The applied block ${block.block}'s files no longer match the tree at ${applied}.`);
    }
    log(`Block ${block.block} is already applied at ${applied}; nothing to do.`);
    return { changed: false };
  }

  const pending = new Map();
  const write = (path, before, after) => {
    if (after !== before) pending.set(path, after);
  };
  const read = (path) => pending.get(path) ?? readFileSync(at(path), "utf8");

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
    const before = read(edit.file);
    write(edit.file, before, applyEdit(before, edit));
  }

  // Plan deletions and import rewrites before touching the kit.
  for (const [file, moved] of movedSymbols) {
    pending.set(file, moved.whole ? null : removeStatements(read(file), file, moved.symbols));
  }
  for (const test of block.tests ?? []) pending.set(test.path, null);
  if (movedSymbols.size > 0) {
    const files = kitFiles(kitDir);
    const resolveSpecifier = kitResolver(kitRepo, kitDir, files);
    for (const file of files) {
      if (pending.get(file) === null) continue;
      const before = read(file);
      write(file, before, rewriteImports(before, file, block, movedSymbols, resolveSpecifier));
    }
  }
  if (block.suitePin) {
    const before = read(block.suitePin.file);
    const line = new RegExp(`^${block.suitePin.variable}=.*$`, "mu");
    if (!line.test(before)) stopWith(`${block.suitePin.file} has no ${block.suitePin.variable}= line.`);
    write(block.suitePin.file, before, before.replace(line, `${block.suitePin.variable}=${suiteCommit}`));
  }
  const kitPath = (path) => posix(join(kitPrefix, path));
  const plannedPaths = [...pending.keys()].map(kitPath);
  if (plannedPaths.length === 0) stopWith(`Block ${block.block} has no tree changes.`);
  try {
    const ignored = git(kitRepo, ["check-ignore", "--no-index", "-z", "--stdin"], plannedPaths.join("\0") + "\0");
    stopWith(`The block would change ignored files: ${ignored.split("\0").filter(Boolean).join(", ")}.`);
  } catch (error) {
    if (error.status !== 1) throw error;
  }
  function ignoredKitFiles() {
    const paths = git(kitRepo, ["ls-files", "--others", "--ignored", "--exclude-standard", "-z", "--",
      kitPrefix, `:(exclude)${kitPrefix}/node_modules`
    ]).split("\0").filter(Boolean);
    return new Map(paths.map((path) => {
      const local = join(kitRepo, path);
      const info = lstatSync(local);
      const bytes = info.isSymbolicLink() ? readlinkSync(local) : readFileSync(local);
      return [path, `${info.mode}:${sha256(bytes)}`];
    }));
  }
  const ignoredBefore = ignoredKitFiles();
  for (const [file, content] of pending) {
    if (content === null) rmSync(at(file));
    else writeFileSync(at(file), content);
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
        "-e", literal.literal,
        "--",
        ...(block.literalRoots ?? ["src", "scripts", "test"]),
      ])
        .split("\n")
        .filter(Boolean);
    } catch (error) {
      if (error.status !== 1) throw error;
      found = []; // git grep exits 1 when nothing matches
    }
    const unexpected = found.filter((path) => !(path in (literal.pendingIn ?? {})));
    if (unexpected.length > 0) {
      stopWith(`${literal.literal} remains in ${unexpected.join(", ")}, which no later block owns.`);
    }
  }

  // The move receipt lives in the commit itself, so a check or commit failure cannot publish state.
  if (checks.typecheck) runCheck("The kit typecheck", checks.typecheck, kitDir, suiteRoot);
  if (checks.suiteTests) runCheck("The moved tests", checks.suiteTests, join(suiteRoot, "packages/conformance-suite"), suiteRoot);
  if (checks.kitTests) runCheck("The kit tests of the touched files", checks.kitTests, kitDir, suiteRoot);

  const ignoredAfter = ignoredKitFiles();
  const changedIgnored = [...new Set([...ignoredBefore.keys(), ...ignoredAfter.keys()])]
    .filter((path) => ignoredBefore.get(path) !== ignoredAfter.get(path));
  if (changedIgnored.length) stopWith(`Checks changed ignored files: ${changedIgnored.join(", ")}.`);

  if (git(kitRepo, ["rev-parse", "HEAD"]).trim() !== base) stopWith("The kit HEAD changed while checks ran.");
  if (suiteCommit && (git(suiteRoot, ["rev-parse", "HEAD"]).trim() !== suiteCommit ||
    git(suiteRoot, ["status", "--porcelain", "--untracked-files=all"]).trim())) {
    stopWith("The suite checkout changed while checks ran.");
  }
  const tracked = git(kitRepo, ["diff", "HEAD", "--name-only", "-z", "--", kitPrefix]);
  const untracked = git(kitRepo, ["ls-files", "--others", "--exclude-standard", "-z", "--", kitPrefix]);
  const changed = [...new Set((tracked + untracked).split("\0").filter(Boolean))];
  const stray = changed.filter((path) => !plannedPaths.includes(path));
  if (stray.length) stopWith(`Changes the block did not make: ${stray.join(", ")}.`);
  for (const [file, content] of pending) {
    const onDisk = existsSync(at(file)) ? readFileSync(at(file), "utf8") : null;
    if (onDisk !== content) stopWith(`Checks changed the planned file ${file}.`);
  }

  if (!commit) return { changed: true, files: changed };
  // add -N lets a path-limited commit include new files without staging their contents.
  if (untracked) git(kitRepo, ["add", "-N", "--", ...untracked.split("\0").filter(Boolean)]);
  const body = [
    ...(block.commit.body ?? []),
    `Block: ${block.block} (moved by packages/conformance-suite/scripts/thin-kit.mjs; fragment sha256 ${block.fragmentSha256}).`,
    ...(suiteCommit ? [`Suite commit: ${suiteCommit}.`] : []),
    [blockTag, digestTag, suiteTag, `Thin-Kit-Base: ${base}`, "Assisted-by: AI"].join("\n"),
  ].join("\n\n");
  git(kitRepo, ["--literal-pathspecs", "commit", "-s", "-q", "-m", block.commit.subject, "-m", body, "--only", "--", ...changed]);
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
