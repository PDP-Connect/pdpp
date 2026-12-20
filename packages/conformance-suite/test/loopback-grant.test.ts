// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A child process a test starts keeps the network guard and reaches only the origins it was granted. A child that dials
// another local service, the case the guard exists for, is refused and not answered.

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { guardedChildEnvironment, LoopbackGrants } from "./fixtures/loopback-grant.ts";

async function serve(): Promise<{ origin: string; close: () => void }> {
  const server = createServer((_request, response) => response.end("answered"));
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  return { origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, close: () => server.close() };
}

const PROBE = `
const result = {};
for (const [name, url] of Object.entries(JSON.parse(process.env.PROBE_URLS))) {
  result[name] = await fetch(url).then(async (reply) => await reply.text(), (error) => String(error.message ?? error));
}
console.log(JSON.stringify(result));
`;

/** Run a script as a child and collect what it prints; the parent's servers keep answering meanwhile. */
function child(environment: NodeJS.ProcessEnv, script: string): Promise<string> {
  return new Promise((done, fail) => {
    const run = spawn(process.execPath, ["--input-type=module", "-e", script], { env: environment, stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    let err = "";
    run.stdout.on("data", (chunk) => (out += chunk));
    run.stderr.on("data", (chunk) => (err += chunk));
    run.on("close", (code) => (code === 0 ? done(out) : fail(new Error(err))));
  });
}

async function probe(environment: NodeJS.ProcessEnv, urls: Record<string, string>): Promise<Record<string, string>> {
  return JSON.parse(await child({ ...environment, PROBE_URLS: JSON.stringify(urls) }, PROBE)) as Record<string, string>;
}

test("a child keeps the guard: it reaches the origin it was given and is refused another local service", async () => {
  const granted = await serve();
  const ambient = await serve();
  try {
    const seen = await probe(guardedChildEnvironment(process.env, [granted.origin]), { granted: granted.origin, ambient: ambient.origin });
    assert.equal(seen.granted, "answered");
    assert.match(seen.ambient ?? "", /hermetic test guard/u);
  } finally {
    granted.close();
    ambient.close();
  }
});

test("without the guard the same probe reaches the other service, so the refusal above is the guard's", async (t) => {
  if (process.env.PDPP_HERMETIC_GUARD !== "1") {
    t.skip("the guard is not on in this process");
    return;
  }
  const ambient = await serve();
  try {
    const { PDPP_HERMETIC_GUARD: _off, NODE_OPTIONS: _options, ...bare } = process.env;
    assert.equal((await probe(bare, { ambient: ambient.origin })).ambient, "answered");
  } finally {
    ambient.close();
  }
});

test("a loopback grant is taken back: a product's port is refused before the grant and after it", async (t) => {
  if (process.env.PDPP_HERMETIC_GUARD !== "1") {
    t.skip("the guard is not on in this process");
    return;
  }
  // A server in another process, as a product is: this process never saw it bind.
  const apart = spawn(
    process.execPath,
    ["--input-type=module", "-e", `import { createServer } from "node:http"; const s = createServer((_q, r) => r.end("apart")).listen(0, "127.0.0.1", () => console.log(s.address().port));`],
    { stdio: ["ignore", "pipe", "inherit"] }
  );
  const port = await new Promise<number>((done) => apart.stdout.once("data", (chunk) => done(Number(String(chunk).trim()))));
  const grants = new LoopbackGrants();
  const read = () => fetch(`http://127.0.0.1:${port}`).then((reply) => reply.text(), (error: Error) => error.message);
  try {
    assert.match(await read(), /hermetic test guard/u);
    grants.allow(port);
    assert.equal(await read(), "apart");
    grants.revoke();
    assert.match(await read(), /hermetic test guard/u);
  } finally {
    apart.kill();
  }
});
