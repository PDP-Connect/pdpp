// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
import assert from "node:assert/strict";
import { test } from "node:test";
import type { AuthorizationFamily } from "../src/harness/families/authorization.ts";
import { shapeCase } from "../src/tests/authorization-family-support.ts";

const accepted = () => Response.json({ request_uri: "fixture", expires_in: 20 }, { status: 201 });
const rejected = () => Response.json({ error: "invalid_authorization_details" }, { status: 400 });

function judge(controls: readonly (Response | undefined)[], invalid: readonly (Response | undefined)[]) {
  const replies = [...controls, ...invalid];
  const metadataUrl = "https://fixture.invalid/.well-known/oauth-authorization-server";
  const family = {
    metadataUrl,
    client: { id: "synthetic", redirectUri: "https://fixture.invalid/cb", authentication: "public" },
    request: (request: Request) => {
      if (request.url === metadataUrl) {
        return Promise.resolve(Response.json({ pushed_authorization_request_endpoint: "https://fixture.invalid/par" }));
      }
      const reply = replies.shift();
      return reply ? Promise.resolve(reply) : Promise.reject(new Error("fixture unavailable"));
    },
  } as unknown as AuthorizationFamily;
  return shapeCase(
    ["AS-1"],
    "fixture",
    controls.map(() => []),
    invalid.map(() => [])
  ).run(family);
}

const outcome = (result: Awaited<ReturnType<typeof judge>>) => ("outcome" in result ? result.outcome : undefined);

test("only defined positive and negative decisions settle the shape check", async () => {
  assert.deepEqual(outcome(await judge([accepted()], [rejected()])), "pass");
  assert.deepEqual(outcome(await judge([accepted()], [new Response("not JSON", { status: 400 })])), "not-verified");
  assert.deepEqual(outcome(await judge([undefined], [rejected()])), "not-verified");
});

test("a decoded wrong decision survives unavailable adjacent probes", async () => {
  assert.deepEqual(outcome(await judge([undefined], [undefined, accepted()])), "fail");
  assert.deepEqual(outcome(await judge([rejected(), undefined], [undefined])), "fail");
});
