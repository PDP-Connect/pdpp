// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { it } from "node:test";
import { clientCredentials } from "../src/harness/client-authentication.ts";
import { createFixtureGrants } from "../src/harness/client-grants.ts";
import type { FixtureGrant } from "../src/harness/client-selection.ts";

const NOW = Date.parse("2026-01-01T00:00:00Z");

const grant = (
  expiresAt: string | undefined,
  accessMode: FixtureGrant["access_mode"] = "continuous"
): FixtureGrant => ({
  access_mode: accessMode,
  client: { client_id: "fixture-client" },
  ...(expiresAt && { expires_at: expiresAt }),
  grant_id: "grant-1",
  issued_at: new Date(NOW).toISOString(),
  purpose_code: "https://pdpp.dev/purposes/test",
  source: { id: "source", kind: "connector" },
  source_declaration: { version: "1" },
  streams: [],
  subject: { id: "owner" },
  version: "0.1.0",
});

const grants = () => createFixtureGrants(() => NOW, clientCredentials({ clientId: "fixture-client" }));

// A token response with a past or zero deadline gives a client nothing to rely on.
for (const expiresAt of ["2025-12-31T23:59:00Z", "2026-01-01T00:00:00Z", "2026-01-01T00:00:00.500Z"]) {
  it(`does not issue a token for a window that has closed or closes within the second (${expiresAt})`, () => {
    const result = grants().issue(grant(expiresAt));
    assert.equal(result, undefined, JSON.stringify(result));
  });
}

it("issues a token with a positive expires_in for an open window", () => {
  const result = grants().issue(grant("2026-01-02T00:00:00Z"));
  assert.ok(result && (result.expires_in ?? 0) > 0);
});

it("records delete and ends every grant covered by a revoked recovery credential", () => {
  const fixture = grants();
  assert.ok(fixture.issue(grant(undefined)));
  const recovery = fixture.issueRecovery(["grant-1"]);
  assert.ok(recovery);
  let revokedBody = "";
  const response = {
    writeHead: () => response,
    end: (body = "") => {
      revokedBody = body;
      return response;
    },
    setHeader: () => response,
  } as never;
  fixture.revoke(
    new URLSearchParams({ token: recovery.access_token, client_id: "fixture-client", pdpp_disposition: "delete" }),
    response
  );
  assert.equal(revokedBody, "");
  const queryCredential = fixture.issueRecovery(["grant-1"]);
  assert.ok(queryCredential);
  let lifecycleBody = "";
  fixture.lifecycle(new URLSearchParams({ token: queryCredential.access_token, grant_id: "grant-1" }), {
    writeHead: () => response,
    end: (body: string) => {
      lifecycleBody = body;
      return response;
    },
    setHeader: () => response,
  } as never);
  const [answer] = JSON.parse(lifecycleBody).grants;
  assert.equal(answer.read_state, "revoked");
  assert.equal(answer.held_data, "erase");
});

it("does not let an expired grant's refresh token write lifecycle state", () => {
  let now = NOW;
  const fixture = createFixtureGrants(() => now, clientCredentials({ clientId: "fixture-client" }));
  const issued = fixture.issue(grant("2026-01-01T00:00:01Z"));
  assert.ok(issued?.refresh_token);
  now += 2000;
  let responseBody = "";
  const response = {
    writeHead: () => response,
    end: (body: string) => {
      responseBody = body;
      return response;
    },
    setHeader: () => response,
  } as never;
  fixture.lifecycle(
    new URLSearchParams({ token: issued.refresh_token, grant_id: "grant-1", pdpp_disposition: "delete" }),
    response
  );
  assert.equal(JSON.parse(responseBody).grants[0].error, "current_authentication_required");
});

it("checks the event chronology of deletion reports (Core 1612, 1743–1748)", () => {
  let time = NOW;
  const fixture = createFixtureGrants(() => time, clientCredentials({ clientId: "fixture-client" }));
  assert.ok(fixture.issue(grant(undefined)));
  fixture.endGrant("grant-1", "delete");
  const access = fixture.issueRecovery(["grant-1"]);
  assert.ok(access);
  const token = access.access_token;
  function invoke(fields: Record<string, string>) {
    let status = 0;
    let body = "";
    const response = {
      writeHead: (value: number) => {
        status = value;
        return response;
      },
      end: (value: string) => {
        body = value;
        return response;
      },
    } as never;
    fixture.lifecycle(new URLSearchParams({ token, grant_id: "grant-1", ...fields }), response);
    return { status, body: JSON.parse(body) };
  }
  const { instruction_id } = invoke({}).body.grants[0].erasure;
  const write = (report: string, offset: number) =>
    invoke({ report, instruction_id, reported_at: new Date(NOW + offset).toISOString() });
  time += 4000;
  assert.equal(write("completed", -1000).status, 400);
  assert.equal(write("received", 2000).status, 200);
  assert.equal(write("completed", 1000).status, 400);
  assert.equal(write("completed", 3000).status, 200);
  assert.deepEqual(
    fixture.reports().map(({ report }) => report),
    ["received", "completed"]
  );
});

it("allows a tokenless authenticated fixture client to end its own issued grant (Core 1713)", () => {
  const client = {
    id: "fixture-client",
    confidential: true,
    method: "fixture",
    authenticate: () => true,
  } as Parameters<typeof createFixtureGrants>[1];
  const fixture = createFixtureGrants(() => NOW, client);
  assert.ok(fixture.issue(grant(undefined)));
  let result = "";
  const response = {
    writeHead: () => response,
    end: (body: string) => {
      result = body;
      return response;
    },
  } as never;
  fixture.lifecycle(new URLSearchParams({ grant_id: "grant-1", pdpp_disposition: "delete" }), response);
  assert.equal(JSON.parse(result).grants[0].held_data, "erase");
});
