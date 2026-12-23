// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { fillSessionRoute, sessionCaseValues, sessionRegistrations } from "../src/run/session-values.ts";

test("the resource read uses its own issuer and source, not the other peer", () => {
  const values = sessionCaseValues(
    { PDPP_PEER_AUTHORIZATION_SERVER_URL: "http://127.0.0.1:43100", PDPP_PEER_RESOURCE_SERVER_URL: "http://127.0.0.1:43101" },
    { source: "https://fixture.invalid/source", sourceAlias: "notes", stream: "fixture_stream", instance: "instance-a" }
  );
  assert.deepEqual(fillSessionRoute("appAuthorize", {
    issuer: "{issuer}",
    otherPeer: "{peer.authorization-server}",
    source: "{source}",
    alias: "{sourceAlias}",
    stream: "{stream}",
    streams: "{streams}",
    instance: "{instance}",
    instanceId: "{instanceId}",
  }, values), {
    issuer: "http://127.0.0.1:43101",
    otherPeer: "http://127.0.0.1:43100",
    source: "https://fixture.invalid/source",
    alias: "notes",
    stream: "fixture_stream",
    streams: ["fixture_stream"],
    instance: "instance-a",
    instanceId: "instance-a",
  });
});

test("case values never go to the product as unresolved placeholders", () => {
  assert.throws(() => fillSessionRoute("appRead", { read: ["{connectionId}", "{cursor}"] }, {}),
    /appRead.*\{connectionId\}.*\{cursor\}/u);
  assert.equal(fillSessionRoute("signIn", "{actor.secret}", { "actor.secret": "literal{notAPlaceholder}" }),
    "literal{notAPlaceholder}");
});

// biome-ignore-start lint/suspicious/noTemplateCurlyInString: the literal ${...} placeholders are the kit syntax under test.
test("secret placeholders are refused in echoed registration fields, allowed only in secret", () => {
  const values = { app: "http://127.0.0.1:43102", APP_CLIENT_SECRET: "s3cr3t-value", "actor.secret": "s3cr3t-value" };
  const peers = (registration: Record<string, unknown>) => ({ registrations: [{ name: "app", clientId: "app-1", redirectUris: ["{app}/callback"], ...registration }] });
  for (const bad of [
    { redirectUris: ["{app}/${APP_CLIENT_SECRET}"] },
    { redirectUris: ["{app}/{actor.secret}"] },
    { name: "${APP_CLIENT_SECRET}" },
    { clientId: "{actor.secret}" },
  ]) {
    assert.throws(() => sessionRegistrations(peers(bad), values), /must not contain a secret placeholder/u, JSON.stringify(Object.keys(bad)));
  }
  const ok = sessionRegistrations(peers({ tokenEndpointAuthMethod: "client_secret_basic", secret: "${APP_CLIENT_SECRET}" }), values);
  assert.equal(ok.selected?.clientSecret, "s3cr3t-value");
  assert.deepEqual(ok.selected?.redirectUris, ["http://127.0.0.1:43102/callback"]);
});
// biome-ignore-end lint/suspicious/noTemplateCurlyInString: end of the placeholder test.

test("placeholders in object keys are filled, and missing key placeholders are refused", () => {
  assert.deepEqual(fillSessionRoute("r", { "{stream}": "{instance}", "x-{sourceAlias}": 1 }, { stream: "notes", instance: "i1", sourceAlias: "a" }), { notes: "i1", "x-a": 1 });
  assert.throws(() => fillSessionRoute("r", { "{nope}": 1 }, {}), /no case value for \{nope\}/u);
});

test("optional placeholders are refused in session routes, in keys and values", () => {
  assert.throws(() => fillSessionRoute("r", { digest: "{reviewDigest?}" }, { reviewDigest: "d" }), /must not use optional placeholder/u);
  assert.throws(() => fillSessionRoute("r", { "{reviewDigest?}": 1 }, {}), /must not use optional placeholder/u);
});
