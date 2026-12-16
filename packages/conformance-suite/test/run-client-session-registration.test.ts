// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { sessionRegistration, sessionRegistrations } from "../src/run/session-values.ts";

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

test("session registers both client methods and selects named registration", () => {
  const common = { app, APP_CLIENT_SECRET: "synthetic-fixture-value" };
  const peers = { registrations: [
    // biome-ignore lint/suspicious/noTemplateCurlyInString: the kit's ${NAME} secret reference is the input under test, not a JS template.
    { name: "basic", clientId: "example-basic", tokenEndpointAuthMethod: "client_secret_basic", secret: "${APP_CLIENT_SECRET}", redirectUris: ["{app}/basic"] },
    { name: "public", clientId: "example-public", tokenEndpointAuthMethod: "none", redirectUris: ["{app}/public", "{app}/alternate"] },
  ] };
  const selected = sessionRegistrations(peers, common, "public");
  assert.equal(selected.selected?.clientId, "example-public");
  assert.deepEqual(selected.clients.map(({ clientId, redirectUris }) => [clientId, redirectUris]), [
    ["example-basic", [`${app}/basic`]],
    ["example-public", [`${app}/public`, `${app}/alternate`]],
  ]);
  assert.equal(selected.clients[0]?.clientSecret, common.APP_CLIENT_SECRET);
  assert.equal(selected.clients[1]?.clientSecret, undefined);
  assert.equal(sessionRegistrations(peers, common).selected?.clientId, "example-basic");
  assert.throws(() => sessionRegistrations(peers, { app }), /case value/u);
  assert.throws(() => sessionRegistrations(peers, common, "not-declared"), /not registered/u);
});
