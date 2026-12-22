// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// One product, two loopback ports. The suite may call it one deployment only from its own reading of the machine.
// Protected risk: two servers read as one, which would excuse the duties of a separated deployment.

import assert from "node:assert/strict";
import { type ChildProcess, spawn } from "node:child_process";
import { afterEach, describe, it } from "node:test";
import { observeBoundTopology } from "../src/harness/kit/topology-evidence.ts";
import { parseApplicabilityDeclarations, topologyDecision } from "../src/requirements/applicability.ts";
import { processListeningOnAll } from "../src/run/fence.ts";
import { LoopbackGrants } from "./fixtures/loopback-grant.ts";

const SERVER = `
const http = require("node:http");
const roles = process.argv[1].split(",");
const ports = {};
const send = (r, b) => r.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(b));
const at = (p) => "http://127.0.0.1:" + p;
let peer = process.argv[2];
const extra = process.argv[3];
const servers = roles.map((role) => http.createServer((q, r) => {
  if (role === "as") return send(r, { issuer: at(ports.as) });
  send(r, { resource: at(ports.rs), authorization_servers: [peer || at(ports.as), ...(extra ? [extra] : [])] });
}));
Promise.all(servers.map((s, i) => new Promise((ok) => s.listen(0, "127.0.0.1", () => { ports[roles[i]] = s.address().port; ok(); }))))
  .then(() => console.log(JSON.stringify(ports)));
`;

const children: ChildProcess[] = [];
const grants = new LoopbackGrants();
afterEach(() => {
  grants.revoke();
  for (const child of children.splice(0)) child.kill("SIGKILL");
});

async function serve(roles: string, peer = "", extra = ""): Promise<Record<string, number>> {
  const child = spawn(process.execPath, ["-e", SERVER, roles, peer, extra], { stdio: ["ignore", "pipe", "inherit"] });
  children.push(child);
  return await new Promise((resolve, reject) => {
    child.once("exit", () => reject(new Error("the fixture server ended")));
    child.stdout?.once("data", (data) => {
      const ports = JSON.parse(String(data)) as Record<string, number>;
      Object.values(ports).forEach(grants.allow);
      resolve(ports);
    });
  });
}

const at = (port: number | undefined) => `http://127.0.0.1:${port}`;
const observe = (as: number | undefined, rs: number | undefined) =>
  observeBoundTopology({
    authorizationServerIssuer: at(as),
    authorizationServerUrl: `${at(as)}/.well-known/oauth-authorization-server`,
    resourceServerUrl: `${at(rs)}/.well-known/oauth-protected-resource`,
  });

describe("a product on two ports", () => {
  it("is one deployment when one process holds both listeners", async () => {
    const { as, rs } = await serve("as,rs");
    const topology = await observe(as, rs);
    assert.equal(topology?.state, "co-located");
    assert.equal(topology?.evidence[0]?.kind, "observed-process");
    const decision = topologyDecision("separated-deployment", { capabilities: { separatedDeployment: false }, applicability: { topology } });
    assert.equal(decision.outcome, "not-applicable");
    const other = await serve("as,rs");
    assert.notEqual((await observe(other.as, other.rs))?.evidence[0]?.sha256, topology?.evidence[0]?.sha256);
  });

  it("stays two services when each listener has its own process", async () => {
    const { as } = await serve("as");
    const { rs } = await serve("rs", at(as));
    const topology = await observe(as, rs);
    assert.equal(topology?.state, "separated");
    assert.equal(topology?.evidence[0]?.kind, "verified-metadata");
    assert.equal(processListeningOnAll([as as number, rs as number]), undefined);
  });

  it("offers no one-deployment evidence when the resource server also names another issuer", async () => {
    const { as, rs } = await serve("as,rs", "", "https://other.example/as");
    assert.notEqual((await observe(as, rs))?.state, "co-located");
  });

  it("finds no process for a port nobody listens on", async () => {
    const { as } = await serve("as");
    for (const child of children.splice(0)) {
      const ended = new Promise((resolve) => child.once("exit", resolve));
      child.kill("SIGKILL");
      await ended;
    }
    assert.equal(processListeningOnAll([as as number]), undefined);
  });
});

it("a declaration file may not carry the suite's own observation", () => {
  const evidence = [{ kind: "observed-process", source: "the operator", observedState: "co-located", sha256: "a".repeat(64) }];
  assert.throws(() => parseApplicabilityDeclarations({ topology: { state: "co-located", evidence } }), /role manifest or verified metadata/u);
});
