// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Protected risk: a callback's signed `handoff` value is JWT-shaped, so the shape rule hid it in every copy and a verdict
// that judges the value by value had nothing recorded to read. Inside the credential-keeping scope a kept name now keeps
// its value in the private copy; the public report still hides it, and outside the scope nothing is kept.

import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { keepingCredentialValues, recordProductExchange, withExchangeLog } from "../src/harness/case-exchanges.ts";
import type { EvidencePackIdentity } from "../src/report/evidence-pack.ts";
import { writeEvidencePack } from "../src/report/evidence-pack.ts";

const JWT = ["eyJhbGciOiJFUzI1NiJ9", "eyJzdWIiOiJ4In0", "c2lnbmF0dXJlc2lnbmF0dXJl"].join(".");
const callback = () => ({
  method: "GET",
  url: `https://app.example/callback?code=CODE123&state=s&iss=https%3A%2F%2Fi.example&handoff=${JWT}&other=${JWT}`,
  status: 200,
  headers: { "content-type": "text/html", location: `https://app.example/callback?handoff=${JWT}&x=${JWT}` },
  body: "",
});

describe("a kept name is exempt from the shape rule in the private copy", () => {
  it("keeps a JWT-shaped handoff in the target and a header, and hides a JWT under any other name", async () => {
    const { exchanges } = await withExchangeLog(async () => {
      await keepingCredentialValues("AS-3a:with-proof", async () => recordProductExchange(callback()));
    });
    const wire = exchanges[0]?.wire;
    const query = new URLSearchParams(wire?.request.target.split("?")[1]);
    assert.equal(query.get("handoff"), JWT);
    assert.equal(query.get("code"), "CODE123");
    assert.equal(query.get("other"), "[redacted]");
    const location = wire?.response.headers.location ?? "";
    assert.ok(location.includes(`handoff=${JWT}`), location);
    assert.ok(location.includes("x=[redacted]"), location);
  });

  it("keeps a handoff member of a JSON body", async () => {
    const { exchanges } = await withExchangeLog(async () => {
      await keepingCredentialValues("AS-3a:with-proof", async () =>
        recordProductExchange({
          ...callback(),
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ handoff: JWT, other: JWT }),
        })
      );
    });
    assert.deepEqual(JSON.parse(exchanges[0]?.wire?.response.body ?? ""), { handoff: JWT, other: "[redacted]" });
  });

  it("hides it again outside the scope", async () => {
    const { exchanges } = await withExchangeLog(async () => {
      recordProductExchange(callback());
    });
    assert.ok(!(exchanges[0]?.wire?.request.target ?? "").includes(JWT));
  });

  it("stays redacted in the public report", () => {
    const root = mkdtempSync(join(tmpdir(), "pdpp-kept-shapes-"));
    try {
      const pack = join(root, "pack");
      const identity: EvidencePackIdentity = {
        configurationSha256: "c",
        mode: "full-suite",
        run: { startedAt: "s", finishedAt: "f" },
        spec: { sha256: "s", version: "1" },
        suite: { name: "s", sha256: "s", version: "1" },
        target: { id: "t", version: "1", roles: [] },
      };
      const row = {
        wire: { request: { target: `/callback?handoff=${JWT}`, headers: {} }, response: { headers: {}, body: "" } },
      };
      writeEvidencePack(
        pack,
        identity,
        { report: { rows: [row] }, assessment: {}, requirements: {}, markdown: "" },
        { assessment: {}, exchanges: {}, results: { rows: [row] } }
      );
      assert.ok(readFileSync(join(pack, "private/results.json"), "utf8").includes(JWT));
      assert.ok(!readFileSync(join(pack, "public/report.json"), "utf8").includes(JWT));
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
