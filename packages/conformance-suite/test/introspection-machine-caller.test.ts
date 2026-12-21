// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { createServer } from "node:http";
import { test } from "node:test";
import type { KitRun } from "../src/harness/kit/kit-config.ts";
import { checkRouteRules } from "../src/harness/kit/route-rules.ts";
import { closeLoopback, listenLoopback } from "../src/harness/loopback.ts";
import { kitIntrospect } from "../src/harness/seed/token-introspect.ts";

const machine = { as: "none", body: "token={token}", method: "POST", url: "{as}/introspect" } as const;
// biome-ignore lint/suspicious/noTemplateCurlyInString: the contract writes a credential reference as ${NAME}.
const caller = { clientId: "${MACHINE_ID}", secret: "${MACHINE_SECRET}" } as const;

test("machine introspection sends its own Basic/form request; owner introspection is unchanged", async () => {
  const token = "fixture+token&x=1";
  const machineId = "fixture+machine";
  const machineSecret = "fixture/introspection:secret";
  const basic = `Basic ${Buffer.from(`${machineId}:${machineSecret}`, "utf8").toString("base64")}`;
  let machineCalls = 0;
  let ownerCalls = 0;
  let redirectedCalls = 0;
  let redirect = false;
  const server = createServer((req, res) => {
    if (req.url === "/deliberate-redirect") { redirectedCalls++; res.writeHead(500).end(); return; }
    if (req.url === "/introspect" && redirect) { res.writeHead(307, { location: "/deliberate-redirect" }).end(); return; }
    req.setEncoding("utf8");
    let body = "";
    req.on("data", (chunk: string) => { body += chunk; });
    req.on("end", () => {
      const isMachine = req.url === "/introspect";
      if (isMachine) machineCalls++; else ownerCalls++;
      const active = isMachine
        ? req.method === "POST" && req.headers.authorization === basic && !req.headers.cookie &&
          req.headers["content-type"] === "application/x-www-form-urlencoded" && new URLSearchParams(body).get("token") === token
        : req.headers.authorization === "Bearer fixture-owner" && body === JSON.stringify({ token });
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ active }));
    });
  });
  try {
    const { port } = await listenLoopback(server);
    const as = `http://127.0.0.1:${port}`;
    const run: KitRun = {
      bases: { as }, multiInstance: false,
      secrets: { MACHINE_ID: machineId, MACHINE_SECRET: machineSecret, OWNER: "fixture-owner" },
      parameters: {
        introspectionCaller: caller,
        // biome-ignore lint/suspicious/noTemplateCurlyInString: as above.
        identities: { owner: { credential: "${OWNER}" } },
        routes: { introspect: machine },
      },
    };
    checkRouteRules(run.parameters);
    const ask = kitIntrospect(run, async () => { throw new Error("Machine introspection must not mint an owner credential."); });
    assert.ok(ask);
    const answer = await ask(token, "unused-owner-override");
    assert.deepEqual(answer.body, { active: true });
    assert.ok(answer.response);
    const evidence = JSON.stringify(answer.response.evidence);
    assert.ok(!evidence.includes(basic) && !evidence.includes(machineSecret));
    assert.equal(machineCalls, 1);
    redirect = true;
    assert.equal((await ask(token)).status, 307);
    assert.equal(redirectedCalls, 0);
    redirect = false;
    const missing = kitIntrospect({ ...run, secrets: { OWNER: "fixture-owner" } });
    assert.ok(missing);
    await assert.rejects(missing(token), /launcher must provide/u);
    assert.equal(machineCalls, 1, "no request or owner fallback for an unavailable machine credential");
    const owner = kitIntrospect({ ...run, parameters: {
      // biome-ignore lint/suspicious/noTemplateCurlyInString: as above.
      identities: { owner: { credential: "${OWNER}" } },
      routes: { introspect: { as: "owner", method: "POST", url: "{as}/owner-introspect", body: { token: "{token}" } } },
    } });
    assert.ok(owner);
    assert.deepEqual((await owner(token)).body, { active: true });
    assert.equal(ownerCalls, 1);
  } finally {
    await closeLoopback(server);
  }
});

test("the kit cannot point machine introspection away from the AS or move its token out of the body", () => {
  for (const invalid of [{ ...machine, url: "{rs}/introspect" }, { ...machine, url: "{as}/introspect?token={token}" }, { ...machine, body: "other={token}" }, { ...machine, headers: { authorization: "invalid" } }]) {
    assert.throws(() => checkRouteRules({ introspectionCaller: caller, routes: { introspect: invalid } }), /Machine introspection/u);
  }
  assert.throws(() => checkRouteRules({ routes: { introspect: machine } }), /Machine introspection/u);
});
