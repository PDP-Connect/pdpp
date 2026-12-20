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
  isBlock,
  isCallExpression,
  isConditionalExpression,
  isFunctionLikeDeclaration,
  isIdentifier,
  isIfStatement,
  isNewExpression,
  isNumericLiteral,
  isObjectLiteralExpression,
  isParenthesizedExpression,
  isPrefixUnaryExpression,
  isPropertyAccessExpression,
  isPropertyAssignment,
  isReturnStatement,
  isStringLiteral,
  isThrowStatement,
  isVariableDeclaration,
  SyntaxKind,
  visitEachChild,
} from "typescript/unstable/ast";
import { API } from "typescript/unstable/sync";
import { tokenDecision } from "../src/tests/lifecycle-issuance.ts";
import { Observation, resourceDecision } from "../src/tests/resource-family-kit.ts";

const root = resolve(import.meta.dirname, "..");
const existing = new Set<string>();

// Pinned findings, not exceptions to the protocol. Keeping this distinct from the existing
// direct-status inventory lets independently landed case fixes remove hits without losing the gate.
const expandedBaseline = new Set<string>([
  // Core 288 case (3c79d2d046): the served branch judges the whole-grant read by the bare code `disclosure_unavailable`
  // (`againRefused`) where the refusal branch judges the full shape. Pinned for the case's owner to settle; it is a
  // known finding, not an exception to the protocol.
  "src/tests/record-disclosure-meaning.ts:run:bare-refusal-verdict:1",
]);

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      return sources(path);
    }
    return entry.name.endsWith(".ts") && entry.name !== "client-authentication.ts" ? [path] : [];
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

const BARE_REFUSAL_STATUSES = new Set(["400", "401", "403", "404"]);
const THROWING_ARRANGEMENTS = new Set(["arrange", "grantOf", "needed", "established"]);
const THROWING_ARRANGEMENT_PREFIX = /^(?:arrange|setup)[A-Z]/u;
const LIFETIME_NAMES = /expir|lifetime|deadline/iu;
const WEAK_BYTE_FIELDS = new Set(["matches", "decoded", "decodedDecision"]);

function hasNode(node: Node, predicate: (value: Node) => boolean): boolean {
  if (predicate(node)) {
    return true;
  }
  let found = false;
  visit(node, (child) => {
    found ||= hasNode(child, predicate);
  });
  return found;
}

function verdictCall(node: Node, names: readonly string[]) {
  return isCallExpression(node) && isIdentifier(node.expression) && names.includes(node.expression.text);
}

function bareRefusal(node: Node): boolean {
  if (isParenthesizedExpression(node)) {
    return bareRefusal(node.expression);
  }
  if (isBinaryExpression(node) && node.operatorToken.kind === SyntaxKind.BarBarToken) {
    return bareRefusal(node.left) && bareRefusal(node.right);
  }
  if (!isBinaryExpression(node) || node.operatorToken.kind !== SyntaxKind.EqualsEqualsEqualsToken) {
    return false;
  }
  return [
    [node.left, node.right],
    [node.right, node.left],
  ].some(
    ([status, value]) =>
      status &&
      value &&
      isPropertyAccessExpression(status) &&
      status.name.text === "status" &&
      isNumericLiteral(value) &&
      BARE_REFUSAL_STATUSES.has(value.text)
  );
}

function weakByteDecision(node: Node): boolean {
  return hasNode(
    node,
    (value) =>
      isPrefixUnaryExpression(value) &&
      value.operator === SyntaxKind.ExclamationToken &&
      isPropertyAccessExpression(value.operand) &&
      WEAK_BYTE_FIELDS.has(value.operand.name.text)
  );
}

function canDiscardByThrow(node: Node): boolean {
  if (isThrowStatement(node) && isNewExpression(node.expression) && isIdentifier(node.expression.expression)) {
    return node.expression.expression.text === "CaseStop";
  }
  // `throw stop.control(...)`, `stop.fixture(...)`, `stop.input(...)`, `stop.rerun(...)` and the rest of the typed stops.
  if (
    isThrowStatement(node) &&
    isCallExpression(node.expression) &&
    isPropertyAccessExpression(node.expression.expression) &&
    isIdentifier(node.expression.expression.expression)
  ) {
    return node.expression.expression.expression.text === "stop";
  }
  return (
    isCallExpression(node) &&
    isIdentifier(node.expression) &&
    (THROWING_ARRANGEMENTS.has(node.expression.text) || THROWING_ARRANGEMENT_PREFIX.test(node.expression.text))
  );
}

function branches(node: Node): [Node, Node[]] | undefined {
  if (isIfStatement(node)) {
    return [node.expression, [node.thenStatement]];
  }
  if (isConditionalExpression(node)) {
    return [node.condition, [node.whenTrue, node.whenFalse]];
  }
  return undefined;
}

const directReturn = (node: Node) => {
  const statement = isBlock(node) && node.statements.length === 1 ? node.statements[0] : node;
  return statement && isReturnStatement(statement) ? statement : undefined;
};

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
        // `expect(true, ...)` records a not-applicable leg as a pass: a later stop can discard no failure from it.
        const passOnly = name.text === "expect" && node.arguments[0]?.kind === SyntaxKind.TrueKeyword;
        if (["expect", "expectResponse", "expectDecision"].includes(name.text) && !passOnly) {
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
    const branch = branches(node);
    if (branch) {
      const [condition, alternatives] = branch;
      if (
        bareRefusal(condition) &&
        alternatives.some((part) => hasNode(part, (child) => verdictCall(child, ["pass", "fail"])))
      ) {
        flag("bare-refusal-verdict");
      }
      if (
        LIFETIME_NAMES.test(functionName) &&
        alternatives.some((part) => hasNode(part, (child) => verdictCall(child, ["fail"])))
      ) {
        const refusedBytes =
          weakByteDecision(condition) ||
          (isBinaryExpression(condition) &&
            hasNode(condition, (item) => isPropertyAccessExpression(item) && WEAK_BYTE_FIELDS.has(item.name.text)));
        if (refusedBytes) {
          flag("ambiguous-lifetime-failure");
        }
      }
      if (isIfStatement(node)) {
        const returned = directReturn(node.thenStatement)?.expression;
        const guardedReceiver =
          isPropertyAccessExpression(condition) &&
          condition.name.text === "failed" &&
          isIdentifier(condition.expression) &&
          receivers.has(condition.expression.text) &&
          returned &&
          isCallExpression(returned) &&
          isPropertyAccessExpression(returned.expression) &&
          returned.expression.name.text === "outcome" &&
          isIdentifier(returned.expression.expression) &&
          returned.expression.expression.text === condition.expression.text
            ? condition.expression.text
            : undefined;
        scan(condition, functionName, receivers, judged);
        const thenJudged = new Set(judged);
        const elseJudged = new Set(judged);
        scan(node.thenStatement, functionName, new Set(receivers), thenJudged);
        if (guardedReceiver) {
          elseJudged.delete(guardedReceiver);
        }
        if (node.elseStatement) {
          scan(node.elseStatement, functionName, new Set(receivers), elseJudged);
        }
        judged.clear();
        for (const item of elseJudged) {
          judged.add(item);
        }
        if (!returned) {
          for (const item of thenJudged) {
            judged.add(item);
          }
        }
        return;
      }
    }
    if (judged.size && canDiscardByThrow(node)) {
      flag("throw-bypasses-observation");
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
            : { decision: kind, undecided: "fixture protocol body" },
          "verified",
          "specific failure"
        );
      }
      const outcome = observed.outcome();
      let expected = "pass";
      if (input.includes("failure")) {
        expected = "fail";
      } else if (input.includes("missing") || input.includes("non-decision")) {
        expected = "inconclusive";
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
    };
    const refusal = () => reply.status === 401 ? pass() : unverified("no response");
    const bareAny = () => reply.status === 401 || reply.status === 403 ? pass() : unverified("no response");
    const keepsDecision = () => reply.status === 401 && decoded(reply) ? pass() : unverified("no response");
    const withRead = () => {
      const seen = new Observation("fixture");
      seen.expect(false, "ok", "bad");
      if (missing) throw stop.input("named", "named input");
      const grant = grantOf(family, []);
      return seen.outcome();
    };
    const protectedPath = () => {
      const seen = new Observation("fixture");
      seen.expect(false, "ok", "bad");
      if (seen.failed) return seen.outcome();
      const grant = grantOf(family, []);
      return seen.outcome();
    };
    const conditionallyProtected = () => {
      const seen = new Observation("fixture");
      seen.expect(false, "ok", "bad");
      if (x) { if (seen.failed) return seen.outcome(); }
      const grant = setupResourceFixture();
      return seen.outcome();
    };
    const expiry = () => {
      if (reply.status === 200 && !reply.matches) return fail("unexpected lifetime");
      return unverified("no decoded bytes");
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
      [
        "probe:bareAny:bare-refusal-verdict:1",
        "probe:conditionallyProtected:throw-bypasses-observation:1",
        "probe:expiry:ambiguous-lifetime-failure:1",
        "probe:refusal:bare-refusal-verdict:1",
        "probe:sample:status-only-response:1",
        "probe:sample:unverified-bypasses-observation:1",
        "probe:withRead:throw-bypasses-observation:2",
      ]
    );
    for (const recorded of expandedBaseline) {
      assert.ok(results.includes(recorded), `Remove resolved baseline finding: ${recorded}`);
    }
    const unknown = results.filter(
      (hit) => !(hit.startsWith("probe:") || existing.has(hit) || expandedBaseline.has(hit))
    );
    assert.deepEqual(unknown, [], "new verdict risks need an attributable protocol decision or a reviewed exception");
  } finally {
    api.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("resource decoder never credits a purported control outside its protocol decision class", () => {
  for (const status of [0, 101, 302, 408, 429, 500, 503, 601]) {
    let matched = false;
    assert.deepEqual(
      resourceDecision(
        { status, json: {} },
        () => {
          matched = true;
          return true;
        },
        "resource control",
        true
      ),
      { decision: "non-decision", undecided: "resource control" }
    );
    assert.equal(matched, false);
  }
  const unsupported = { status: 404, json: { error: { code: "", type: "not_found_error" } } };
  const ordinary = { status: 404, json: { error: { code: "not_found", type: "not_found_error" } } };
  assert.deepEqual(
    resourceDecision(unsupported, () => false, "resource refusal"),
    {
      decision: "missing",
      undecided: "resource refusal",
    }
  );
  assert.deepEqual(
    resourceDecision({ status: 403, json: undefined }, () => true, "resource refusal", true),
    {
      decision: "missing",
      undecided: "resource refusal",
    }
  );
  assert.deepEqual(
    resourceDecision(ordinary, () => false, "resource refusal"),
    { decision: "decoded", matches: false }
  );
  assert.deepEqual(
    resourceDecision({ status: 204, json: undefined }, () => true, "explicit delete decision", true),
    {
      decision: "decoded",
      matches: true,
    }
  );
});

test("token evidence does not treat temporary unavailability or framing as refusal", () => {
  assert.equal(tokenDecision(503, { error: "temporarily_unavailable" }), "undecided");
  assert.equal(tokenDecision(400, {}), "undecided");
  assert.equal(tokenDecision(400, { error: "invalid_grant" }), "refused");
});
