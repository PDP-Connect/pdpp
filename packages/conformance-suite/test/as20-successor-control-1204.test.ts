// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// AS-20's positive control: the successor token must read a decoded record list
// before the replay. A blank 200 is not a read, so a later refusal would not
// isolate family revocation. The bundled resource server stays behind a proxy
// that blanks the first successful records read.

import assert from "node:assert/strict";
import { createServer, request } from "node:http";
import { describe, it } from "node:test";
import { closeLoopback, listenLoopback } from "../src/harness/loopback.ts";
import { makeContext, runCase } from "../src/harness/runner.ts";
import { ALL_CASES } from "../src/suite.ts";
import { SelfTestAdapter } from "../src/targets/self-test-adapter.ts";
import { legacyDetail, legacyOutcomeName } from "./legacy-outcome-kit.ts";

const AS20 =
  ALL_CASES.find((c) => c.caseId === "AS-20/refresh-reuse-revokes-the-family") ??
  assert.fail("AS-20/refresh-reuse-revokes-the-family must exist");

class BlankControlAdapter extends SelfTestAdapter {
  override readonly capabilities = { ...new SelfTestAdapter().capabilities, refreshTokens: true };
  private proxyUrl: string | undefined;
  private readonly blanked = new Set<string>();
  private readonly blankFirstRead: boolean;

  constructor(blankFirstRead: boolean) {
    super();
    this.blankFirstRead = blankFirstRead;
  }

  override get baseUrl(): string {
    return this.proxyUrl ?? super.baseUrl;
  }

  async startProxy(): Promise<() => void> {
    const upstream = new URL(super.baseUrl);
    const server = createServer((req, res) => {
      const out = request(
        { host: upstream.hostname, port: upstream.port, path: req.url, method: req.method, headers: req.headers },
        (up) => {
          const token = req.headers.authorization ?? "";
          const isRead = req.method === "GET" && (req.url ?? "").includes("/records");
          if (this.blankFirstRead && isRead && up.statusCode === 200 && !this.blanked.has(token)) {
            this.blanked.add(token);
            up.resume();
            res.writeHead(200, { "content-type": "application/json", "pdpp-version": "0.1" });
            res.end("");
            return;
          }
          res.writeHead(up.statusCode ?? 502, up.headers);
          up.pipe(res);
        }
      );
      req.pipe(out);
    });
    await listenLoopback(server);
    this.proxyUrl = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    return () => closeLoopback(server);
  }
}

async function run(blankFirstRead: boolean) {
  const adapter = new BlankControlAdapter(blankFirstRead);
  const { streams } = await adapter.setup();
  const stop = await adapter.startProxy();
  try {
    return await runCase(AS20, makeContext(adapter, streams));
  } finally {
    await stop();
    await adapter.teardown();
  }
}

describe("AS-20 successor control is a decoded record list", () => {
  // The family verdict needs the successor refresh token refused too, not only the access credentials (Core 2536);
  // adapter-hook-proofs fails a stand-in that still redeems it (refresh-reuse-spares-successor-refresh-token).
  it("passes once the access credentials and the successor refresh token are all refused after reuse", async () => {
    const result = await run(false);
    assert.equal(legacyOutcomeName(result.outcome), "pass", legacyDetail(result));
  });

  it("is not verified when the successor's pre-replay read is a blank 200", async () => {
    const result = await run(true);
    assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
  });
});
