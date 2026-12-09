// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

// Hash of one conformance test's own source, so a promotion can be tied to the test as reviewed.
//   node --import tsx scripts/test-source-hash.ts <suite dir> <caseId>...
// prints {caseId: {hash, scope}} as JSON. A case id may carry its "legacy:" or "family:" prefix.
//
// The hash covers the case definition: the smallest call or object literal in src/tests that holds the
// case id (as one string, or as the slug plus the requirement id) and also holds a function. An edit
// to another test in the same file leaves it unchanged. scope is "case" for that span. When no such span
// exists (the case is built by a helper, or the id is only listed), the hash covers every src/tests file
// that names the id and scope is "file". An id found nowhere gives {hash: null, scope: null}.
import { createHash } from "node:crypto";
import { join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import process from "node:process";
import { API } from "typescript/unstable/sync";
import { SyntaxKind } from "typescript/unstable/ast";
import { skipTrivia } from "typescript/unstable/ast/scanner";

export type SourceHash = { hash: string | null; scope: "case" | "file" | null };

type Node = {
  kind: number;
  pos: number;
  end: number;
  parent?: Node;
  text?: string;
  forEachChild(visit: (child: Node) => unknown): unknown;
};
type SourceFile = Node & { text: string; fileName: string };

const FUNCTIONS = new Set<number>([
  SyntaxKind.ArrowFunction,
  SyntaxKind.FunctionExpression,
  SyntaxKind.MethodDeclaration,
]);
const CONTAINERS = new Set<number>([SyntaxKind.CallExpression, SyntaxKind.ObjectLiteralExpression]);

export function bareCaseId(id: string): string {
  return id.replace(/^(legacy|family):/u, "");
}

function sha256(text: string): string {
  return createHash("sha256").update(text.replace(/\r\n/gu, "\n")).digest("hex");
}

function walk(node: Node, visit: (n: Node) => void): void {
  visit(node);
  node.forEachChild((child) => {
    walk(child, visit);
  });
}

function isStringLike(n: Node): boolean {
  return n.kind === SyntaxKind.StringLiteral || n.kind === SyntaxKind.NoSubstitutionTemplateLiteral;
}

function container(node: Node): Node | undefined {
  let at = node.parent;
  while (at !== undefined && !CONTAINERS.has(at.kind)) {
    at = at.parent;
  }
  return at;
}

function holds(unit: Node, predicate: (n: Node) => boolean): boolean {
  let found = false;
  walk(unit, (n) => {
    found = found || predicate(n);
  });
  return found;
}

type Found = { spans: string[]; files: Set<string> };

// A template such as `RS-20/${semantics}-delta-...` names every case whose id fits it.
function templateFits(node: Node, caseId: string): boolean {
  if (node.kind !== SyntaxKind.TemplateExpression) {
    return false;
  }
  const parts: string[] = [];
  walk(node, (n) => {
    if (n.kind === SyntaxKind.TemplateHead || n.kind === SyntaxKind.TemplateMiddle || n.kind === SyntaxKind.TemplateTail) {
      parts.push((n.text ?? "").replace(/[.*+?^${}()|[\]\\]/gu, "\\$&"));
    }
  });
  return parts.length > 1 && new RegExp(`^${parts.join(".+")}$`, "u").test(caseId);
}

function search(file: SourceFile, rel: string, caseId: string, found: Found): void {
  const slash = caseId.indexOf("/");
  const req = slash === -1 ? caseId : caseId.slice(0, slash);
  const slug = slash === -1 ? caseId : caseId.slice(slash + 1);
  const say = (n: Node, value: string) => isStringLike(n) && n.text === value;
  const seen = new Set<Node>();
  walk(file, (lit) => {
    // whole: the id in one piece. exact: the slug alone. suffix: a helper adds a prefix such as "authorization-family-".
    const whole = say(lit, caseId) || templateFits(lit, caseId);
    const exact = say(lit, slug);
    const suffix = isStringLike(lit) && lit.text !== undefined && lit.text.length > 4 && slug.endsWith(`-${lit.text}`);
    if (!(whole || exact || suffix)) {
      return;
    }
    const unit = container(lit);
    if (unit === undefined) {
      // A constant naming the id: the cases that use it cannot be told apart from here.
      found.files.add(rel);
      return;
    }
    if (seen.has(unit)) {
      return;
    }
    // A shortened slug proves nothing alone: the same call must also name the requirement.
    if (suffix && !(whole || exact) && !holds(unit, (n) => say(n, req) || say(n, caseId))) {
      return;
    }
    seen.add(unit);
    found.files.add(rel);
    if (holds(unit, (n) => FUNCTIONS.has(n.kind))) {
      found.spans.push(`${rel}@${file.text.slice(skipTrivia(file.text, unit.pos), unit.end)}`);
    }
  });
}

export function hashCases(suiteDir: string, ids: string[]): Record<string, SourceHash> {
  const root = resolve(suiteDir);
  const testsDir = `${join(root, "src", "tests")}/`;
  const api = new API({ cwd: root });
  try {
    const snapshot = api.updateSnapshot({ openProject: join(root, "tsconfig.json") });
    const project = snapshot.getProjects()[0];
    if (project === undefined) {
      throw new Error(`no TypeScript project opened from ${root}/tsconfig.json`);
    }
    const files = project.program
      .getSourceFileNames()
      .filter((f: string) => f.startsWith(testsDir))
      .sort()
      .map((f: string) => ({ rel: relative(root, f), file: project.program.getSourceFile(f) as unknown as SourceFile }));
    const out: Record<string, SourceHash> = {};
    for (const id of ids) {
      const found: Found = { spans: [], files: new Set() };
      for (const { rel, file } of files) {
        search(file, rel, bareCaseId(id), found);
      }
      if (found.spans.length > 0) {
        out[id] = { hash: sha256(found.spans.join("\n---\n")), scope: "case" };
      } else if (found.files.size > 0) {
        const text = files
          .filter(({ rel }) => found.files.has(rel))
          .map(({ rel, file }) => `${rel}@${file.text}`)
          .join("\n---\n");
        out[id] = { hash: sha256(text), scope: "file" };
      } else {
        out[id] = { hash: null, scope: null };
      }
    }
    return out;
  } finally {
    api.close();
  }
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [dir, ...ids] = process.argv.slice(2);
  if (dir === undefined || ids.length === 0) {
    process.stderr.write("usage: node --import tsx scripts/test-source-hash.ts <suite dir> <caseId>...\n");
    process.exitCode = 2;
  } else {
    console.log(JSON.stringify(hashCases(dir, ids), null, 2));
  }
}
