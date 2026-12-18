// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Protected risk: the private record of an exchange showed shapes where the product answered with values (a grant's terms, a
// declaration version, an error word), and kept no body for a request sent as a Request object. Only credentials go.

import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, describe, it } from "node:test";
import type { TargetAdapter } from "../src/harness/adapter.ts";
import type { ConformanceCase } from "../src/harness/runner.ts";
import { makeContext, pass, runCase } from "../src/harness/runner.ts";
import { wireBodyText, wireCredentialName, wireTarget } from "../src/harness/wire-redaction.ts";
import { writeEvidencePack } from "../src/report/evidence-pack.ts";
import type { Evidence } from "../src/report/result.ts";

const GRANT = [{ type: "https://pdpp.org/data-access", source_declaration: { id: "s1", version: "selection-v1" } }];
const server = createServer((request, response) => {
  response.setHeader("content-type", "application/json");
  response.setHeader("set-cookie", "sid=cookie-secret; HttpOnly");
  if (request.url?.startsWith("/token")) {
    response.end(
      JSON.stringify({
        access_token: "at-secret",
        token_type: "Bearer",
        expires_in: 3600,
        refresh_token: "rt-secret",
        grant_id: "grt_1",
        authorization_details: GRANT,
      })
    );
    return;
  }
  response.statusCode = 400;
  response.end(JSON.stringify({ error: { code: "invalid_grant", errorCode: "invalid_grant", message: "Not found" } }));
});
let baseUrl = "";
before(async () => {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(() => {
  server.closeAllConnections();
  server.close();
});

const adapter = () =>
  ({ targetId: "fake", targetVersion: "0", baseUrl, roles: ["resource-server"] }) as unknown as TargetAdapter;
const run = async (body: ConformanceCase["run"]) =>
  ((
    await runCase(
      { caseId: "RS-1/wire-values", requirementId: "RS-1", assertion: "t", run: body },
      makeContext(adapter(), [])
    )
  ).evidence ?? []) as readonly Evidence[];

describe("the private wire copy keeps values and hides credentials", () => {
  it("keeps the grant, token type and error words; hides tokens and the cookie", async () => {
    const [token, refused] = await run(async () => {
      await fetch(`${baseUrl}/token`, { method: "POST", body: "{}" });
      await fetch(`${baseUrl}/nope`);
      return pass();
    });
    const answer = JSON.parse(token?.wire?.response.body ?? "{}");
    assert.deepEqual(answer.authorization_details, GRANT);
    assert.equal(answer.token_type, "Bearer");
    assert.equal(answer.grant_id, "grt_1");
    assert.equal(answer.access_token, "[redacted]");
    assert.equal(answer.refresh_token, "[redacted]");
    assert.equal(token?.wire?.response.headers["set-cookie"], "<redacted>");
    const { error } = JSON.parse(refused?.wire?.response.body ?? "{}");
    assert.equal(error.code, "invalid_grant");
    assert.equal(error.errorCode, "invalid_grant");
    assert.ok(!JSON.stringify(token).includes("at-secret"));
    assert.ok(!JSON.stringify(token).includes("cookie-secret"));
  });

  it("keeps the body of a request sent as a Request object, and hides its secrets", async () => {
    const [row] = await run(async () => {
      await fetch(
        new Request(`${baseUrl}/token`, {
          method: "POST",
          headers: { "content-type": "application/x-www-form-urlencoded", authorization: "Bearer ey.secret.value" },
          body: new URLSearchParams({
            grant_type: "authorization_code",
            code: "c0de",
            code_verifier: "ver1fier",
            client_id: "app",
          }),
        })
      );
      return pass();
    });
    const body = row?.wire?.request.body ?? "";
    assert.ok(body.includes("grant_type=authorization_code") && body.includes("client_id=app"), body);
    assert.ok(!(body.includes("c0de") || body.includes("ver1fier")), body);
    assert.equal(row?.wire?.request.headers.authorization, "<redacted>");
    assert.equal(row?.wire?.request.headers["content-type"], "application/x-www-form-urlencoded");
  });

  it("keeps the body of a Blob and an ArrayBuffer request", async () => {
    const rows = await run(async () => {
      await fetch(`${baseUrl}/a`, {
        method: "POST",
        body: new Blob(['{"declaration_version":"v7"}'], { type: "application/json" }),
      });
      await fetch(`${baseUrl}/b`, {
        method: "POST",
        body: new TextEncoder().encode('{"declaration_version":"v8"}').buffer,
      });
      return pass();
    });
    assert.ok(rows[0]?.wire?.request.body?.includes("v7"));
    assert.ok(rows[1]?.wire?.request.body?.includes("v8"));
  });

  it("hides every kind of credential, in bodies, targets and callback URLs", () => {
    const secrets = {
      access_token: "a1",
      refresh_token: "r1",
      recovery_token: "rc1",
      id_token: "i1",
      client_secret: "cs1",
      password: "pw1",
      code: "ac1",
      code_verifier: "cv1",
      dpop: "dp1",
      cookie: "ck1",
      authorization: "Bearer bt1",
      "x-pdpp-owner-token": "ot1",
    };
    for (const [name, value] of Object.entries(secrets)) {
      assert.ok(wireCredentialName(name), name);
      const clean = wireBodyText(JSON.stringify({ [name]: value, keep: "visible" }), undefined);
      assert.ok(!clean.includes(value), `${name}: ${clean}`);
      assert.ok(clean.includes("visible"));
    }
    const callback = wireBodyText(
      JSON.stringify({ redirect_uri: "https://app.example/cb?code=abc123&state=s1" }),
      undefined
    );
    assert.ok(!callback.includes("abc123") && callback.includes("state=s1"), callback);
    const target = wireTarget("http://x/pdpp/v1/authorize?client_id=app&code_challenge=ch&code=abc&state=s");
    assert.ok(
      target.includes("client_id=app") && target.includes("code_challenge=ch") && !target.includes("abc"),
      target
    );
    assert.ok(!wireBodyText('{"note":"Bearer eyJhbGciOi.abcdefghij.klmnopqrst"}', undefined).includes("abcdefghij"));
    for (const name of [
      "token_type",
      "token_endpoint",
      "authorization_details",
      "authorization_endpoint",
      "code_challenge",
      "grant_id",
    ]) {
      assert.equal(wireCredentialName(name), false, name);
    }
  });

  it("leaves the public row without tokens", async () => {
    const [row] = await run(async () => {
      await fetch(`${baseUrl}/token`, { method: "POST", body: "{}" });
      return pass();
    });
    assert.ok(!(row?.response.body ?? "").includes("at-secret"));
  });
});

describe("the private evidence pack keeps the recorded wire copy as recorded", () => {
  const body = JSON.stringify({
    access_token: "[redacted]",
    authorization_details: [{ type: "data-access", grant: { source_declaration: { version: "selection-v1" } } }],
    purpose_code: "recommendation",
  });
  const row = {
    request: { method: "POST", url: "<target-origin>/x", headers: {} },
    response: { status: 200, headers: {}, body: "{}" },
    wire: {
      request: { target: "/pdpp/v1/token?code_challenge=ch", headers: {}, body: "grant_type=authorization_code" },
      response: { headers: { "content-type": "application/json" }, body },
    },
  };
  it("writes the grant terms into private results and leaves them out of the public views", () => {
    const parent = mkdtempSync(join(tmpdir(), "pdpp-wire-pack-"));
    try {
      const dir = join(parent, "pack");
      writeEvidencePack(
        dir,
        {
          mode: "full-suite",
          configurationSha256: "c".repeat(64),
          suite: { name: "PDPP", version: "t", sha256: "a".repeat(64) },
          spec: { sha256: "b".repeat(64), version: "t" },
          run: { startedAt: "2026-01-01T12:00:00Z", finishedAt: "2026-01-01T12:01:00Z" },
          target: { id: "t", version: "1", roles: ["resource-server"] },
        },
        { report: {}, markdown: "# r\n", assessment: {}, requirements: {} },
        { results: { rows: [row] }, assessment: {}, exchanges: {} }
      );
      const kept = readFileSync(join(dir, "private", "results.json"), "utf8");
      const { rows } = JSON.parse(kept) as { rows: { wire: { response: { body: string } } }[] };
      const answer = JSON.parse(rows[0]?.wire.response.body ?? "") as Record<string, unknown>;
      assert.equal(JSON.stringify(answer.authorization_details).includes("selection-v1"), true);
      assert.equal(answer.purpose_code, "recommendation");
      for (const file of ["report.json", "report.md", "assessment.json", "requirements.json"]) {
        assert.ok(!readFileSync(join(dir, "public", file), "utf8").includes("selection-v1"));
      }
    } finally {
      rmSync(parent, { recursive: true, force: true });
    }
  });
});
