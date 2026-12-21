// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { BrowserPage } from "../src/harness/browser/cdp-browser.ts";
import { playOwner } from "../src/harness/browser/owner-pages.ts";
import { installExchangeRecorder, withExchangeLog } from "../src/harness/case-exchanges.ts";
import { request } from "../src/harness/http.ts";
import { judgeObservedBlobRange, observeBlobRange } from "../src/harness/observers/blob-range.ts";
import { resourceData } from "../src/harness/standins/resources-data.ts";
import { writeEvidencePack } from "../src/report/evidence-pack.ts";
import { refusalNote } from "../src/tests/owner-lifecycle-ending.ts";

const MARKERS = [
  "marker phrase from the owner page",
  "marker phrase from the refusal",
  "marker phrase from the blob header",
] as const;

test("page, refusal and blob diagnostics withhold product markers from all four public evidence-pack views", async (t) => {
  const directory = mkdtempSync(join(tmpdir(), "pdpp-publication-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const bytes = Buffer.from("0123456789");
  const server = createServer((incoming, outgoing) => {
    if (incoming.url === "/refusal") {
      outgoing.writeHead(400, { "Content-Type": "application/json" });
      outgoing.end(JSON.stringify({ error: "invalid_request", error_description: MARKERS[1] }));
    } else if (incoming.headers.range !== undefined) {
      outgoing.writeHead(206, { "Content-Range": '"' + MARKERS[2] + '"' });
      outgoing.end(bytes.subarray(2, 9));
    } else {
      outgoing.writeHead(200);
      outgoing.end(bytes);
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(async () => {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const page = {
    cookieHeader: async () => "",
    evaluate: async () => MARKERS[0],
    onEvent: () => () => undefined,
    url: async () => `${origin}/owner-review`,
  } as unknown as BrowserPage;

  installExchangeRecorder();
  const { value, exchanges } = await withExchangeLog(async () => {
    const owner = await playOwner({
      decision: "none", origins: new Set([origin]), page, returned: () => false, script: [], secrets: {}, values: {},
    });
    if (owner.kind !== "stuck") assert.fail("Expected a stuck owner review");
    const refusal = refusalNote(await request(origin, "/refusal"));
    const { blob, cast } = resourceData();
    const observed = await observeBlobRange(
      { queryBase: origin, fixture: { blobs: [{ ...blob, recordId: "n2", bytes }], cast }, ownerToken: "test-owner" },
      "publication-boundary"
    );
    const range = judgeObservedBlobRange(observed);
    if (range.outcome !== "fail") assert.fail("Expected the nonmatching Content-Range to fail");
    return { owner: owner.reason, refusal, range: range.detail };
  });
  const destination = join(directory, "pack");
  const now = new Date().toISOString();
  const sha256 = "0".repeat(64);
  writeEvidencePack(destination, {
    configurationSha256: sha256,
    mode: "full-suite",
    run: { startedAt: now, finishedAt: now },
    spec: { sha256, version: "0.1" },
    suite: { name: "conformance", sha256, version: "0.1" },
    target: { id: "disposable", version: "0.1", roles: ["authorization-server"] },
  }, { assessment: value, markdown: Object.values(value).join("\n"), report: value, requirements: value }, {
    assessment: value, exchanges, results: value,
  });
  const files = readdirSync(join(destination, "public")).sort();
  assert.deepEqual(files, ["assessment.json", "report.json", "report.md", "requirements.json"]);
  for (const file of files) {
    const published = readFileSync(join(destination, "public", file), "utf8");
    for (const marker of MARKERS) assert.ok(!published.includes(marker), `${file} exposed a product marker`);
  }
  assert.match(value.owner, /page text/u);
  assert.match(value.refusal, /HTTP 400 invalid_request/u);
  assert.match(value.range, /Content-Range/u);
  assert.ok(readFileSync(join(destination, "private", "exchanges.json"), "utf8").includes(MARKERS[1]));
});
