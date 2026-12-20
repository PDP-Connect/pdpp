// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The reference client as a product: a launcher and an HTTP interface, written to the adapter contract
// (pdpp-conformance-controls/2) and driven only through targets/self-test-client.parameters.json. The suite's own peers
// stand where the contract puts them (`PDPP_PEER_<KIND>_URL`); every verdict below is read from what those peers received.

import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import Ajv from "ajv/dist/2020.js";
import { startClientFixture } from "../src/harness/client-adapter.ts";
import { startIssuerFixture } from "../src/harness/client-issuer.ts";
import { lifecycleTraceOf } from "../src/targets/self-test-client-observations.ts";
import { details, grant, ROW } from "../src/tests/client-records.ts";
import { notRunForUnboundRoutes, withProduct } from "./fixtures/contract-product-driver.ts";

const target = (name: string) => new URL(`../targets/${name}`, import.meta.url).pathname;
const CLEAN = target("self-test-client.parameters.json");
const FAULTY = target("self-test-client-faulty.parameters.json");

test("the kit's files validate against the contract schemas they were written to", () => {
  // Contract version 3 (port plan step 5): the reference client's kit is on the one contract version the suite runs.
  const schemas = [
    ["adapter-declaration-3", ["self-test-client.declaration.json"]],
    ["adapter-parameters-3", ["self-test-client.parameters.json", "self-test-client-faulty.parameters.json", "self-test-client-ungranted.parameters.json"]],
  ] as const;
  for (const [schema, files] of schemas) {
    const schemaFile = new URL(`../schema/${schema}.schema.json`, import.meta.url);
    // An absent schema fails the test: readFileSync throws.
    const validate = new Ajv({ strict: false, allErrors: true }).compile(JSON.parse(readFileSync(schemaFile, "utf8")));
    for (const file of files) {
      const parsed = JSON.parse(readFileSync(target(file), "utf8")) as { contract: string };
      assert.equal(parsed.contract, "pdpp-conformance-controls/3", file);
      assert.ok(validate(parsed), `${file}: ${JSON.stringify(validate.errors)}`);
    }
  }
});

test("a file that breaks the schema is refused", () => {
  const schemaFile = new URL("./fixtures/contract-schemas/adapter-parameters-2.schema.json", import.meta.url);
  const validate = new Ajv({ strict: false, allErrors: true }).compile(JSON.parse(readFileSync(schemaFile, "utf8")));
  assert.equal(validate({ contract: "pdpp-conformance-controls/2" }), false);
});

/** One confidential session through the contract's routes, against the suite's own issuer. */
async function lifecycleSession(parametersFile: string) {
  const issuer = await startIssuerFixture("product", { erasureReportTrial: true });
  try {
    await withProduct(parametersFile, { authorizationServer: issuer.url }, async (product) => {
      assert.equal((await product.call("signIn")).status, 200);
      const authorized = await product.call("appAuthorize", {
        sourceAlias: "fixture-source",
        streams: ["fixture_stream"],
      });
      assert.equal(authorized.status, 200);
      assert.ok(product.values.connectionId);
      const report = await product.call("appLifecycleReport");
      assert.equal(report.status, 200);
    });
    return { issuer, trace: lifecycleTraceOf(issuer, "product") };
  } finally {
    await issuer.close();
  }
}

const reportBody = (log: readonly { readonly method: string; readonly path: string; readonly body?: unknown }[], path: string) =>
  log.filter(({ method, path: at }) => method === "POST" && at === path).map(({ body }) => body as Record<string, string>);

test("the conforming product reports one grant, authenticated, to the issuer that delivered it", async () => {
  const { issuer, trace } = await lifecycleSession(CLEAN);
  assert.equal(issuer.acceptedLifecycleReports(), 1);
  const writes = reportBody(issuer.requestLog(), issuer.lifecyclePath).filter((form) => form.report);
  assert.equal(writes.length, 1);
  assert.equal(writes[0]?.report, "received");
  assert.equal(trace?.provenance.origin, "suite-peer-observed");
  // One grant per write, authenticated as the registered confidential client: read from the peer's own log.
  assert.equal(writes[0]?.grant_id?.includes(","), false);
  const request = issuer.requestLog().find(({ method, path }) => method === "POST" && path === issuer.lifecyclePath);
  assert.match(request?.headers.authorization ?? "", /^Basic /u);
  // The case that judges a client's public registration needs a public session, which a product that registers as one
  // confidential client cannot give; the contract's `peers.registrations` (client, client2) is where a second one goes.
});

test("the broken twin of the same product sends the wrong report, and the suite's own record shows it", async () => {
  const { issuer } = await lifecycleSession(FAULTY);
  const writes = reportBody(issuer.requestLog(), issuer.lifecyclePath).filter((form) => form.report);
  assert.equal(writes[0]?.report, "completed");
});

test("the product shows its user the data its peer served, and stops after disconnect", async () => {
  // The resource-server peer serves one granted record, as the suite's own client cases arrange it.
  const peer = await startClientFixture({
    access_token: "peer-token",
    token_type: "Bearer",
    authorization_details: details(grant()),
  });
  peer.configure({ kind: "page", records: [ROW] });
  const issuer = await startIssuerFixture("product-read");
  try {
    await withProduct(CLEAN, { authorizationServer: issuer.url, resourceServer: peer.url }, async (product) => {
      await product.call("signIn");
      await product.call("appAuthorize", { sourceAlias: "fixture-source", streams: ["fixture_stream"] });
      const read = await product.call("appRead", { stream: "fixture_stream" });
      assert.equal(read.status, 200);
      assert.equal((read.body as { ok?: boolean }).ok, true);
      const [shown] = (read.body as { records?: (typeof ROW)[] }).records ?? [];
      assert.deepEqual([shown?.id, shown?.instance_id, shown?.data], [ROW.id, ROW.instance_id, ROW.data]);
      // A stream the grant does not name is refused by the product itself.
      const other = await product.call("appRead", { stream: "other_stream" });
      assert.equal((other.body as { ok?: boolean }).ok, false);
      assert.equal((await product.call("appDisconnect")).status, 200);
      assert.equal((await product.call("appRead", { stream: "fixture_stream" })).status, 404);
      // A launcher verb the product does not offer exits 3, which the contract reads as absent.
      assert.equal(await product.verb("reset"), 3);
    });
  } finally {
    await issuer.close();
    await peer.close();
  }
});

test("a request without a sign-in is refused", async () => {
  const peer = await startClientFixture();
  try {
    await withProduct(CLEAN, { authorizationServer: peer.url }, async (product) => {
      assert.equal((await product.callPath("POST", "/api/v1/connect/sessions")).status, 401);
    });
  } finally {
    await peer.close();
  }
});

/** The parameters file with `change` applied to its routes, in a file of its own. */
function withRoutes(change: (routes: Record<string, unknown>) => void): string {
  const parameters = JSON.parse(readFileSync(CLEAN, "utf8")) as { routes: Record<string, unknown> };
  change(parameters.routes);
  const file = join(mkdtempSync(join(tmpdir(), "ref-client-params-")), "parameters.json");
  writeFileSync(file, JSON.stringify(parameters));
  return file;
}

test("a route the product does not bind is a rule not run, with its reason, and the driver does not throw", async () => {
  const unbound = withRoutes((routes) => {
    delete routes.appRead;
  });
  const needs = { "S10-revocation-22": ["appRead"], "7.3-6": ["appRead", "signIn"], "7.22-2": ["appLifecycleReport"] };
  const reasons = notRunForUnboundRoutes(unbound, needs);
  assert.deepEqual(Object.keys(reasons).toSorted(), ["7.3-6", "S10-revocation-22"]);
  assert.match(reasons["S10-revocation-22"] ?? "", /binds no route appRead/u);
  assert.deepEqual(notRunForUnboundRoutes(CLEAN, needs), {});
  const peer = await startClientFixture();
  try {
    await withProduct(unbound, { authorizationServer: peer.url }, async (product) => {
      const reply = await product.call("appRead", { stream: "fixture_stream" });
      assert.equal(reply.status, 0);
      assert.match(reply.notRun ?? "", /binds no route appRead/u);
      assert.equal(peer.requestLog().length, 0, "nothing was sent");
    });
  } finally {
    await peer.close();
  }
});

test("a lifecycle route that always answers yes earns nothing: the issuer's own log decides", async () => {
  // The report route is rebound to the product's health address, which answers 200 whatever is asked.
  const yes = withRoutes((routes) => {
    routes.appLifecycleReport = { method: "GET", url: "{app}/api/health" };
  });
  const issuer = await startIssuerFixture("product-yes", { erasureReportTrial: true });
  try {
    await withProduct(yes, { authorizationServer: issuer.url }, async (product) => {
      await product.call("signIn");
      await product.call("appAuthorize", { sourceAlias: "fixture-source", streams: ["fixture_stream"] });
      assert.equal((await product.call("appLifecycleReport")).status, 200);
    });
    // What the suite checks: an authenticated write to the issuer's lifecycle path, read from the issuer's request log.
    // The route's own answer is not an input.
    const writes = reportBody(issuer.requestLog(), issuer.lifecyclePath).filter((form) => form.report);
    assert.equal(issuer.acceptedLifecycleReports(), 0);
    assert.equal(writes.length, 0);
  } finally {
    await issuer.close();
  }
});
