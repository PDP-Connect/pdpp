// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The smallest runner for a product kit written to the adapter contract (pdpp-conformance-controls/2): it reads
// parameters.json, allocates the product's port, gives it the suite peers' addresses, calls the launcher's verbs, and
// sends the routes the file binds. It is the part of the suite that will own this work; here it proves a kit that is
// a product (a launcher and an HTTP interface) can be driven with nothing else.

import { type ChildProcess, execFile, spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createInterface } from "node:readline";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { guardedChildEnvironment, LoopbackGrants } from "./loopback-grant.ts";

const run = promisify(execFile);

/** The launcher prints one fixed line after committing the env file, never a secret or file path. */
export function waitForReferenceClientReady(up: ChildProcess, timeoutMs: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const { stdout, stderr } = up;
    if (!stdout || !stderr) {
      reject(new Error("Reference launcher readiness pipes are unavailable."));
      return;
    }
    const lines = createInterface({ input: stdout });
    let tail = "";
    let settled = false;
    const diagnostics = () => ["EADDRINUSE", "ERR_MODULE_NOT_FOUND", "ENOENT", "EACCES", "The app did not say it was ready."]
      .filter((detail) => tail.includes(detail)).join("; ") || "no recognized startup diagnostic";
    const finish = (error?: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      lines.close();
      stdout.resume();
      if (error) reject(error);
      else resolve();
    };
    const timer = setTimeout(() => finish(new Error(`Reference launcher timed out waiting for its env-ready receipt (${diagnostics()}).`)), timeoutMs);
    stderr.setEncoding("utf8").on("data", (chunk: string) => { if (!settled) tail = (tail + chunk).slice(-4096); });
    up.once("error", () => finish(new Error("Reference launcher could not be spawned.")));
    up.once("close", (code, signal) => finish(new Error(`Reference launcher closed before its env-ready receipt (exit ${code ?? "none"}, signal ${signal ?? "none"}; stderr: ${diagnostics()}).`)));
    lines.on("line", (line) => { if (line === "PDPP_REFERENCE_CLIENT_READY") finish(); });
  });
}
const KIT_DIR = new URL("../../src/targets/reference-client/", import.meta.url).pathname;

interface Route {
  readonly body?: unknown;
  readonly method: string;
  readonly returns?: Record<string, string>;
  readonly url: string;
}
interface Parameters {
  readonly addresses: { readonly app: string; readonly health: string };
  readonly identities: { readonly appUser: { readonly login: string; readonly secret: string } };
  readonly launcher: { readonly command: readonly string[]; readonly verbs: readonly string[] };
  readonly routes: Readonly<Record<string, Route>>;
  readonly sourceAliases: Readonly<Record<string, string>>;
}

export type Values = Record<string, unknown>;

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      server.close(() => (typeof address === "object" && address ? resolve(address.port) : reject(new Error("no port"))));
    });
  });
}

/** Fill `{name}` and `${NAME}` placeholders. A leaf that is one placeholder keeps the value's own type. */
function fill(template: unknown, values: Values): unknown {
  if (typeof template === "string") {
    const whole = /^\{([\w.]+)\}$/u.exec(template);
    if (whole?.[1] !== undefined && whole[1] in values) {
      return values[whole[1]];
    }
    return template
      .replace(/\$\{(\w+)\}/gu, (_, name: string) => String(values[name] ?? ""))
      .replace(/\{([\w.]+)\}/gu, (match, name: string) => (name in values ? String(values[name]) : match));
  }
  if (Array.isArray(template)) {
    return template.map((item) => fill(item, values));
  }
  if (template && typeof template === "object") {
    return Object.fromEntries(Object.entries(template).map(([key, item]) => [key, fill(item, values)]));
  }
  return template;
}

function jsonPath(value: unknown, path: string): unknown {
  return path
    .replace(/^\$\.?/u, "")
    .split(".")
    .filter(Boolean)
    .reduce<unknown>((at, key) => (at && typeof at === "object" ? (at as Values)[key] : undefined), value);
}

/** A route the product does not bind is not an error of the product and not a pass: the rules that need it are not run. */
export interface ProductReply {
  readonly body: unknown;
  /** Set when the parameters file binds no such route: why nothing was sent. `status` is then 0. */
  readonly notRun?: string;
  readonly status: number;
}

export interface ProductSession {
  /**
   * Send a route the parameters file binds. Returned values it names join the case values. A route the file does not
   * bind sends nothing and answers `notRun` with the reason; it never throws and is never dropped.
   */
  readonly call: (route: string, extra?: Values) => Promise<ProductReply>;
  /** Send a request to a path the kit exposes but the contract has no route name for. */
  readonly callPath: (method: string, path: string) => Promise<{ readonly status: number; readonly body: unknown }>;
  readonly values: Values;
  readonly verb: (name: string) => Promise<number>;
}

export async function withProduct<T>(
  parametersFile: string,
  peers: { readonly authorizationServer: string; readonly resourceServer?: string },
  body: (session: ProductSession) => Promise<T>
): Promise<T> {
  const parameters = JSON.parse(readFileSync(parametersFile, "utf8")) as Parameters;
  const stateDir = mkdtempSync(join(tmpdir(), "ref-client-"));
  const port = await freePort();
  const grants = new LoopbackGrants();
  grants.allow(port);
  const environment = {
    ...guardedChildEnvironment(process.env, [peers.authorizationServer, peers.resourceServer ?? peers.authorizationServer].map((url) => new URL(url).origin)),
    PDPP_CASE_ID: "driver",
    PDPP_PEER_AUTHORIZATION_SERVER_URL: peers.authorizationServer,
    PDPP_PEER_RESOURCE_SERVER_URL: peers.resourceServer ?? peers.authorizationServer,
    PDPP_ENV_FILE: join(stateDir, "env.json"),
    PDPP_LISTEN_APP: String(port),
    PDPP_RUN_ID: "driver",
    PDPP_STATE_DIR: stateDir,
  };
  const verb = async (name: string): Promise<number> => {
    const [command = "", ...args] = parameters.launcher.command;
    try {
      await run(command, [...args, name], { cwd: KIT_DIR, env: environment });
      return 0;
    } catch (error) {
      return (error as { code?: number }).code ?? 1;
    }
  };
  const values: Values = { "listener.APP": `http://127.0.0.1:${port}` };
  values.app = fill(parameters.addresses.app, values);
  values["actor.login"] = parameters.identities.appUser.login;
  let cookie = "";
  const send = async (method: string, url: string, requestBody?: unknown) => {
    const response = await fetch(url, {
      method,
      headers: { ...(cookie ? { cookie } : {}), ...(requestBody ? { "content-type": "application/json" } : {}) },
      ...(requestBody ? { body: JSON.stringify(requestBody) } : {}),
    });
    cookie = response.headers.get("set-cookie")?.split(";")[0] ?? cookie;
    const text = await response.text();
    return { status: response.status, body: text ? (JSON.parse(text) as unknown) : null };
  };
  let stopUp = () => {};
  try {
    assertExit(await verb("prepare"), "prepare");
    // `up` runs in the foreground in its own process group; the suite stops it by sending SIGTERM to the group.
    const [command = "", ...args] = parameters.launcher.command;
    const up = spawn(command, [...args, "up"], { cwd: KIT_DIR, env: environment, detached: true, stdio: ["ignore", "pipe", "pipe"] });
    stopUp = () => {
      if (up.pid !== undefined) {
        try {
          process.kill(-up.pid, "SIGTERM");
        } catch {
          // Already gone.
        }
      }
    };
    const deadline = Date.now() + 75_000;
    await waitForReferenceClientReady(up, Math.max(1, deadline - Date.now()));
    Object.assign(values, JSON.parse(readFileSync(environment.PDPP_ENV_FILE, "utf8")) as Values);
    values["actor.secret"] = fill(parameters.identities.appUser.secret, values);
    const health = await fetch(String(fill(parameters.addresses.health, values)), {
      signal: AbortSignal.timeout(Math.max(1, deadline - Date.now())),
    }).catch(() => undefined);
    if (!health?.ok) throw new Error("Reference launcher reported ready; the product health check did not succeed.");
    return await body({
      values,
      verb,
      callPath: (method, path) => send(method, `${String(values.app)}${path}`),
      async call(name, extra = {}) {
        const route = parameters.routes[name];
        if (!route) {
          return { body: null, notRun: `The parameters file binds no route ${name}, so nothing was sent.`, status: 0 };
        }
        Object.assign(values, extra);
        const result = await send(
          route.method,
          String(fill(route.url, values)),
          route.body ? fill(route.body, values) : undefined
        );
        for (const [key, path] of Object.entries(route.returns ?? {})) {
          values[key] = jsonPath(result.body, path);
        }
        return result;
      },
    });
  } finally {
    stopUp();
    grants.revoke();
    await verb("down");
    await verb("release");
    rmSync(stateDir, { recursive: true });
  }
}

function assertExit(code: number, verbName: string) {
  if (code !== 0) {
    throw new Error(`Launcher verb ${verbName} exited ${code}.`);
  }
}

/**
 * For each rule, why it is not run when a route it needs is unbound; a rule whose routes are all bound is left out. `needs`
 * names, per rule, the routes it cannot be decided without.
 */
export function notRunForUnboundRoutes(
  parametersFile: string,
  needs: Readonly<Record<string, readonly string[]>>
): Record<string, string> {
  const { routes } = JSON.parse(readFileSync(parametersFile, "utf8")) as Parameters;
  const reasons: Record<string, string> = {};
  for (const [rule, names] of Object.entries(needs)) {
    const missing = names.filter((name) => !(name in routes));
    if (missing.length > 0) {
      reasons[rule] = `Not run: the parameters file binds no route ${missing.join(", ")}, which this rule needs.`;
    }
  }
  return reasons;
}
