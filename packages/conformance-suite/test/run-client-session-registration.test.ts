// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { sessionRegistration } from "../src/run/session-values.ts";

const app = "http://127.0.0.1:41320";

test("session registration binds the declared public ID and exact application callback", () => {
  const result = sessionRegistration({ registrations: [
    { clientId: "prototype-client", tokenEndpointAuthMethod: "none", redirectUris: ["{app}/one", "{app}/two"] },
  ] }, { app });
  assert.deepEqual(result, {
    clientId: "prototype-client", redirectUris: [app + "/one", app + "/two"],
  });
});

test("session registration does not accept another listener, nonpublic auth, or an ambiguous client", () => {
  const normal = { clientId: "prototype-client", redirectUris: ["{app}/callback"], tokenEndpointAuthMethod: "none" };
  assert.throws(() => sessionRegistration({ registrations: [{ ...normal, redirectUris: ["http://127.0.0.1:41321/callback"] }] }, { app }), /redirectUris/u);
  assert.throws(() => sessionRegistration({ registrations: [{ ...normal, tokenEndpointAuthMethod: "private_key_jwt" }] }, { app }), /tokenEndpointAuthMethod/u);
  assert.throws(() => sessionRegistration({ registrations: [normal, { ...normal, clientId: "other" }] }, { app }), /one public registration/u);
  assert.equal(sessionRegistration(undefined, { app }), undefined);
});
