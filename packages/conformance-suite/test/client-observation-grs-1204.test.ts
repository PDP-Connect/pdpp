// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { ClientRequest, ClientUnderTest } from "../src/harness/client-adapter.ts";
import { FIXTURE_SELECTION } from "../src/harness/client-oauth.ts";
import { selectionAttempts } from "../src/tests/client-observation.ts";

const clientLogging = (...requests: ClientRequest[]) =>
  ({ fixture: { requestLog: () => requests } }) as unknown as ClientUnderTest;

const details = JSON.stringify([FIXTURE_SELECTION]);
const request = (overrides: Partial<ClientRequest>): ClientRequest => ({
  headers: {},
  method: "POST",
  path: "/par",
  query: {},
  ...overrides,
});

describe("selection attempts are read from every body form the fixture records", () => {
  it("counts a form-encoded body (control)", () => {
    const client = clientLogging(request({ body: new URLSearchParams({ authorization_details: details }).toString() }));
    assert.equal(selectionAttempts(client, 0).length, 1);
  });

  it("counts a JSON object body whose authorization_details is a string", () => {
    const client = clientLogging(request({ body: { authorization_details: details } }));
    assert.equal(selectionAttempts(client, 0).length, 1);
  });

  it("counts a JSON object body whose authorization_details is the detail array itself", () => {
    const client = clientLogging(request({ body: { authorization_details: [FIXTURE_SELECTION] } }));
    assert.equal(selectionAttempts(client, 0).length, 1);
  });

  it("counts a POST whose selection travels in the query string", () => {
    const query = new URLSearchParams({ authorization_details: details });
    const client = clientLogging(
      request({ path: "/authorize", queryString: `?${query}`, query: { authorization_details: details } })
    );
    assert.equal(selectionAttempts(client, 0).length, 1);
  });

  it("does not count a body that carries no selection, or another path", () => {
    const client = clientLogging(
      request({ body: { unrelated: true } }),
      request({ path: "/token", body: { authorization_details: details } })
    );
    assert.equal(selectionAttempts(client, 0).length, 0);
  });
});
