import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import test from "node:test";
import { lifecycleOperationOf, startHoldingProxy } from "../src/harness/holding-proxy.ts";

async function product() {
  const seen: string[] = [];
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      seen.push(`${req.method} ${req.url} ${Buffer.concat(chunks)}`);
      res.writeHead(201, { "x-from": "product" });
      res.end("answer");
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  return { origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, seen, close: () => server.close() };
}

test("a held request reaches the product only after release, unchanged", async () => {
  const upstream = await product();
  const proxy = await startHoldingProxy(upstream.origin);
  try {
    const pause = proxy.hold((r) => r.method === "POST");
    const sent = fetch(proxy.via(`${upstream.origin}/x/y?z=1`), { method: "POST", body: "a=b" });
    assert.equal(await pause.started, true);
    await new Promise((r) => setTimeout(r, 100));
    assert.deepEqual(upstream.seen, []);
    await pause.release();
    const answer = await sent;
    assert.equal(answer.status, 201);
    assert.equal(answer.headers.get("x-from"), "product");
    assert.equal(await answer.text(), "answer");
    assert.deepEqual(upstream.seen, ["POST /x/y?z=1 a=b"]);
    // Unmatched requests pass straight through.
    assert.equal((await fetch(proxy.via(`${upstream.origin}/p`))).status, 201);
  } finally {
    await proxy.close();
    upstream.close();
  }
});

test("a pause with no matching request reports it did not start", async () => {
  const upstream = await product();
  const proxy = await startHoldingProxy(upstream.origin);
  try {
    assert.equal(await proxy.hold(() => true, 50).started, false);
  } finally {
    await proxy.close();
    upstream.close();
  }
});

test("lifecycle operation is read from the form shape", () => {
  const post = (body: string) => ({ method: "POST", path: "/l", body: Buffer.from(body), headers: { "content-type": "application/x-www-form-urlencoded" } });
  assert.equal(lifecycleOperationOf(post("grant_id=g&token=t")), "query");
  assert.equal(lifecycleOperationOf(post("grant_id=g&token=t&pdpp_disposition=delete")), "write");
  assert.equal(lifecycleOperationOf(post("grant_id=g&token=t&pdpp_disposition=keep")), undefined);
  assert.equal(lifecycleOperationOf(post("token=t")), undefined);
  assert.equal(lifecycleOperationOf(post("grant_id=g&token=t&report=1")), undefined);
});
