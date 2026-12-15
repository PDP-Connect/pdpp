// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { fillSessionRoute, sessionCaseValues } from "../src/run/session-values.ts";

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
