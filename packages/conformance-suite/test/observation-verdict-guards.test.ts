// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";
import { test } from "node:test";
import type { Node } from "typescript/unstable/ast";
import {
  isBinaryExpression,
  isCallExpression,
  isFunctionLikeDeclaration,
  isIdentifier,
  isNewExpression,
  isObjectLiteralExpression,
  isParenthesizedExpression,
  isPropertyAccessExpression,
  isPropertyAssignment,
  isReturnStatement,
  isStringLiteral,
  isVariableDeclaration,
  visitEachChild,
} from "typescript/unstable/ast";
import { API } from "typescript/unstable/sync";
import { Observation } from "../src/tests/resource-family-kit.ts";

const root = resolve(import.meta.dirname, "..");
// Existing direct status assertions. One owner DELETE legitimately has no response body;
// remaining flags need case-specific decoders. This list is not an exhaustive semantic audit.
const existing = new Set<string>([
  "src/tests/resource-family-access.ts:client-request-predicates-rejected:status-only-response:1",
  "src/tests/resource-family-access.ts:metadata-names-issuer-and-query-base:status-only-response:1",
  "src/tests/resource-family-access.ts:query-endpoints-and-owner-delete:status-only-response:2",
  "src/tests/resource-family-access.ts:unknown-parameters-and-shapes-rejected:status-only-response:1",
  "src/tests/resource-family-reads.ts:absent-or-invalid-time-excluded-everywhere:status-only-response:1",
  "src/tests/resource-family-reads.ts:instance-handles-on-records-and-reads:status-only-response:1",
  "src/tests/resource-family-sync.ts:session-order-expansion-and-opaque-tokens:status-only-response:1",
  "src/tests/resource-family-sync.ts:session-returns-only-changes-in-the-projection:status-only-response:1",
]);

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      return sources(path);
    }
    return entry.name.endsWith(".ts") && entry.name !== "client-credentials.ts" ? [path] : [];
  });
}

function visit(node: Node, inspect: (child: Node) => void) {
  visitEachChild(node, (child) => {
    inspect(child);
    return child;
  });
}

function statusOnly(node: Node, response: string): boolean {
  if (isParenthesizedExpression(node)) {
    return statusOnly(node.expression, response);
  }
  if (!isBinaryExpression(node)) {
    return false;
  }
  return [node.left, node.right].some(
    (side) =>
      isPropertyAccessExpression(side) &&
      isIdentifier(side.expression) &&
      side.expression.text === response &&
      side.name.text === "status"
  );
}

function discardsEvidence(node: Node) {
  if (!(isReturnStatement(node) && node.expression)) {
    return false;
  }
  const value = node.expression;
  return (
    (isCallExpression(value) && isIdentifier(value.expression) && value.expression.text === "unverified") ||
    (isObjectLiteralExpression(value) &&
      value.properties.some(
        (property) =>
          isPropertyAssignment(property) &&
          isIdentifier(property.name) &&
          property.name.text === "outcome" &&
          isStringLiteral(property.initializer) &&
          property.initializer.text === "not-verified"
      ))
  );
}

function observationReceiver(node: Node) {
  return isVariableDeclaration(node) &&
    isIdentifier(node.name) &&
    node.initializer &&
    isNewExpression(node.initializer) &&
    isIdentifier(node.initializer.expression) &&
    node.initializer.expression.text === "Observation"
    ? node.name.text
    : undefined;
}

function inspection(rootNode: Node, file: string) {
  const hits = new Map<string, number>();
  const scan = (node: Node, functionName: string, receivers = new Set<string>(), judged = new Set<string>()) => {
    if (isFunctionLikeDeclaration(node)) {
      const { parent } = node;
      const declared = "name" in node ? node.name : undefined;
      let name = functionName;
      if (parent && isVariableDeclaration(parent) && isIdentifier(parent.name)) {
        name = parent.name.text;
      } else if (declared && isIdentifier(declared)) {
        name = declared.text;
      }
      const scopedReceivers = new Set<string>();
      const scopedJudged = new Set<string>();
      visit(node, (child) => scan(child, name, scopedReceivers, scopedJudged));
      return;
    }
    if (isCallExpression(node) && isIdentifier(node.expression) && node.expression.text === "defineCase") {
      const [slug] = node.arguments;
      if (slug && isStringLiteral(slug)) {
        visit(node, (child) => scan(child, slug.text, receivers, judged));
        return;
      }
    }
    const receiver = observationReceiver(node);
    if (receiver) {
      receivers.add(receiver);
    }
    const flag = (reason: string) => {
      const key = `${file}:${functionName}:${reason}`;
      hits.set(key, (hits.get(key) ?? 0) + 1);
    };
    if (isCallExpression(node) && isPropertyAccessExpression(node.expression)) {
      const { expression, name } = node.expression;
      if (isIdentifier(expression) && receivers.has(expression.text)) {
        if (["expect", "expectResponse", "expectDecision"].includes(name.text)) {
          judged.add(expression.text);
        }
        const [reply, matches] = node.arguments;
        if (
          name.text === "expectResponse" &&
          reply &&
          isIdentifier(reply) &&
          matches &&
          statusOnly(matches, reply.text)
        ) {
          flag("status-only-response");
        }
      }
    }
    if (judged.size && discardsEvidence(node)) {
      flag("unverified-bypasses-observation");
    }
    visit(node, (child) => scan(child, functionName, receivers, judged));
  };
  scan(rootNode, "<module>");
  return [...hits.entries()].map(([id, count]) => `${id}:${count}`);
}

test("Observation keeps failure and never promotes ambiguous input in any order", () => {
  const states = ["failure", "pass", "non-decision", "missing"] as const;
  function sequences(prefix: readonly (typeof states)[number][] = []) {
    const todo = states.filter((state) => !prefix.includes(state));
    const judge = (input: typeof prefix) => {
      const observed = new Observation("verdict fixture");
      for (const kind of input) {
        observed.expectDecision(
          kind === "failure" || kind === "pass"
            ? { decision: "decoded", matches: kind === "pass" }
            : { decision: kind, missingInput: "fixture protocol body" },
          "verified",
          "specific failure"
        );
      }
      const outcome = observed.outcome();
      let expected = "pass";
      if (input.includes("failure")) {
        expected = "fail";
      } else if (input.includes("missing") || input.includes("non-decision")) {
        expected = "not-verified";
      }
      assert.equal(outcome.outcome, expected);
    };
    if (prefix.length) {
      judge(prefix);
    }
    for (const next of todo) {
      sequences([...prefix, next]);
    }
  }
  sequences();
});

test("new direct verdict bypasses and status-only controls cannot enter the source baseline", () => {
  const dir = mkdtempSync(join(tmpdir(), "pdpp-verdict-ast-"));
  const api = new API({ cwd: root });
  try {
    const fixture = join(dir, "fixture.ts");
    writeFileSync(
      fixture,
      `const sample = () => {
      const seen = new Observation("fixture");
      const response = getReply();
      seen.expectResponse(response, response.status === 401, "ok", "bad", "decision");
      if (missing) { return unverified("not observed"); }
      return seen.outcome();
    };`
    );
    const config = join(dir, "tsconfig.json");
    const paths = [fixture, ...sources(join(root, "src/tests")), ...sources(join(root, "src/harness"))];
    writeFileSync(config, JSON.stringify({ compilerOptions: { noResolve: true, noLib: true }, files: paths }));
    const snapshot = api.updateSnapshot({ openProject: config });
    const project = snapshot.getProject(config);
    assert.ok(project);
    const results: string[] = [];
    for (const path of paths) {
      const tree = project.program.getSourceFile(path);
      assert.ok(tree, path);
      const label = path === fixture ? "probe" : relative(root, path);
      results.push(...inspection(tree, label));
    }
    assert.deepEqual(
      results.filter((hit) => hit.startsWith("probe:")).sort((a, b) => a.localeCompare(b, "en")),
      ["probe:sample:status-only-response:1", "probe:sample:unverified-bypasses-observation:1"]
    );
    assert.deepEqual(new Set(results.filter((hit) => !hit.startsWith("probe:"))), existing);
  } finally {
    api.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
