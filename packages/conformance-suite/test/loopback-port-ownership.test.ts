// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Whole runs of this suite run side by side on one machine. That is safe only while every server the suite starts
// takes a port the kernel gives it (port 0) and hands its real bound address to whoever needs it.
//
// Protected risk: a fixed port fails the second run that binds it, and a helper that binds port 0, closes the
// server and returns the number races every other process on the machine for that port until it is bound again.

import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";
import { test } from "node:test";
import type { CallExpression, Node, SourceFile } from "typescript/unstable/ast";
import {
  isCallExpression,
  isFunctionLikeDeclaration,
  isIdentifier,
  isNoSubstitutionTemplateLiteral,
  isNumericLiteral,
  isObjectLiteralExpression,
  isPropertyAccessExpression,
  isPropertyAssignment,
  isReturnStatement,
  isStringLiteral,
  visitEachChild,
} from "typescript/unstable/ast";
import { API } from "typescript/unstable/sync";

const root = resolve(import.meta.dirname, "..");
const DECIMAL = /^\d+$/u;
const PORT_NAME = /port/iu;

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      return entry.name === "node_modules" ? [] : sources(path);
    }
    return entry.name.endsWith(".ts") ? [path] : [];
  });
}

function children(node: Node): Node[] {
  const found: Node[] = [];
  visitEachChild(node, (child) => {
    found.push(child);
    return child;
  });
  return found;
}

/** Every node under `node`, not entering nested functions when `ownBodyOnly` is set. */
function descendants(node: Node, ownBodyOnly: boolean): Node[] {
  return children(node).flatMap((child) =>
    ownBodyOnly && isFunctionLikeDeclaration(child) ? [] : [child, ...descendants(child, ownBodyOnly)]
  );
}

function calleeName(call: CallExpression): string | undefined {
  if (isIdentifier(call.expression)) {
    return call.expression.text;
  }
  return isPropertyAccessExpression(call.expression) ? call.expression.name.text : undefined;
}

function receiver(call: CallExpression): string | undefined {
  const callee = call.expression;
  return isPropertyAccessExpression(callee) && isIdentifier(callee.expression) ? callee.expression.text : undefined;
}

function firstIdentifier(call: CallExpression): string | undefined {
  const [first] = call.arguments;
  return first && isIdentifier(first) ? first.text : undefined;
}

/** The server a call binds: `listenLoopback(server, …)` or `server.listen(…)`. */
function bound(call: CallExpression): string | undefined {
  const name = calleeName(call);
  if (name === "listenLoopback") {
    return firstIdentifier(call);
  }
  return name === "listen" ? receiver(call) : undefined;
}

/** The server a call closes: `closeLoopback(server)` or `server.close(…)`. */
function closed(call: CallExpression): string | undefined {
  const name = calleeName(call);
  if (name === "closeLoopback") {
    return firstIdentifier(call);
  }
  return name === "close" ? receiver(call) : undefined;
}

function portArgument(call: CallExpression): Node | undefined {
  const name = calleeName(call);
  if (name === "listenLoopback") {
    return call.arguments[1];
  }
  if (name !== "listen") {
    return undefined;
  }
  const [first] = call.arguments;
  if (first && isObjectLiteralExpression(first)) {
    const port = first.properties.find(
      (property) => isPropertyAssignment(property) && isIdentifier(property.name) && property.name.text === "port"
    );
    return port && isPropertyAssignment(port) ? port.initializer : undefined;
  }
  return first;
}

function fixedPort(node: Node | undefined): boolean {
  if (!node) {
    return false;
  }
  if (isNumericLiteral(node)) {
    return Number(node.text) !== 0;
  }
  if (isStringLiteral(node) || isNoSubstitutionTemplateLiteral(node)) {
    return DECIMAL.test(node.text) && Number(node.text) !== 0;
  }
  return false;
}

function mentionsPort(node: Node): boolean {
  return [node, ...descendants(node, false)].some(
    (child) =>
      (isIdentifier(child) && PORT_NAME.test(child.text)) ||
      (isPropertyAccessExpression(child) && child.name.text === "port")
  );
}

function functionName(node: Node, file: SourceFile): string {
  const named = node as { name?: Node };
  if (named.name && isIdentifier(named.name)) {
    return named.name.text;
  }
  return `line ${lineOf(file, node.end)}`;
}

function lineOf(file: SourceFile, position: number): number {
  return file.text.slice(0, position).split("\n").length;
}

/**
 * A fixed port: a nonzero literal port passed to `listen` or `listenLoopback`.
 * Probe-then-bind: one function binds a server, closes it in its own body, and then returns a port.
 */
function inspection(file: SourceFile, label: string): string[] {
  const hits: string[] = [];
  for (const node of descendants(file, false)) {
    if (isCallExpression(node) && fixedPort(portArgument(node))) {
      hits.push(`${label}:${lineOf(file, node.end)}:fixed-port`);
    }
    if (!isFunctionLikeDeclaration(node)) {
      continue;
    }
    const own = descendants(node, true);
    const calls = own.filter(isCallExpression);
    const binds = new Set(calls.map(bound).filter((name) => name !== undefined));
    const closes = calls.filter((call) => {
      const name = closed(call);
      return name !== undefined && binds.has(name);
    });
    const lastClose = Math.max(-1, ...closes.map((call) => call.end));
    const returnsPortAfterClose = own.some(
      (child) =>
        isReturnStatement(child) && child.pos >= lastClose && child.expression && mentionsPort(child.expression)
    );
    if (closes.length > 0 && returnsPortAfterClose) {
      hits.push(`${label}:${functionName(node, file)}:probe-then-bind`);
    }
  }
  return hits;
}

test("no suite file binds a fixed port or hands out a port it has already released", () => {
  const dir = mkdtempSync(join(tmpdir(), "pdpp-port-ast-"));
  const api = new API({ cwd: root });
  try {
    const probe = join(dir, "probe.ts");
    writeFileSync(
      probe,
      `const literal = () => server.listen(8080);
      const text = () => server.listen("4401", "127.0.0.1");
      const helper = () => listenLoopback(server, 4402);
      const options = () => server.listen({ port: 3000, host: "127.0.0.1" });
      const kernel = () => server.listen(0, "127.0.0.1");
      const helperKernel = () => listenLoopback(server);
      const known = (port: number) => listenLoopback(thief, port);
      async function released() {
        const server = createServer();
        await listenLoopback(server);
        const address = server.address();
        await closeLoopback(server);
        return address.port;
      }
      async function held(t) {
        const server = createServer();
        const { port } = await listenLoopback(server);
        t.after(() => closeLoopback(server));
        return \`http://127.0.0.1:\${port}\`;
      }
      async function used() {
        const server = createServer();
        const { port } = await listenLoopback(server);
        const status = await reach(port);
        await closeLoopback(server);
        return status;
      }`
    );
    const config = join(dir, "tsconfig.json");
    const paths = [probe, ...["src", "test", "scripts"].flatMap((part) => sources(join(root, part)))];
    writeFileSync(config, JSON.stringify({ compilerOptions: { noResolve: true, noLib: true }, files: paths }));
    const project = api.updateSnapshot({ openProject: config }).getProject(config);
    assert.ok(project);
    const findings = paths.flatMap((path) => {
      const tree = project.program.getSourceFile(path);
      assert.ok(tree, path);
      return inspection(tree, path === probe ? "probe" : relative(root, path));
    });

    assert.deepEqual(
      findings.filter((hit) => hit.startsWith("probe:")),
      [
        "probe:1:fixed-port",
        "probe:2:fixed-port",
        "probe:3:fixed-port",
        "probe:4:fixed-port",
        "probe:released:probe-then-bind",
      ],
      "the inspection must still recognise each fixed-port and probe-then-bind shape"
    );
    assert.deepEqual(
      findings.filter((hit) => !hit.startsWith("probe:")),
      [],
      "bind port 0 and pass the bound address on; never bind a fixed port or release a port for someone else to bind"
    );
  } finally {
    api.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
