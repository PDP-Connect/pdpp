import assert from "node:assert/strict";
import { test } from "node:test";
import { otherClientOf } from "../src/harness/families/tokens-from-kit.ts";
import { clientViewIdOf } from "../src/harness/families/authorization-from-kit.ts";
import { recoveryFromFamily } from "../src/harness/families/flip-life-recovery.ts";

const hostedId = "https://documents.example/client2.json";

test("otherClientOf holds client2 by its hosted document URL and listed redirect", () => {
  const journey = { otherClient: () => ({ id: hostedId, redirectUri: "http://localhost:1234/callback" }) };
  assert.deepEqual(otherClientOf(journey), { id: hostedId, redirectUri: "http://localhost:1234/callback", authentication: "public" });
  assert.equal(otherClientOf({ otherClient: () => undefined }), undefined);
});

test("recovery accepts the family's other client and still stops for an unknown client", async () => {
  const family = {
    client: { id: "client", redirectUri: "http://127.0.0.1:1234/callback", authentication: "public" },
    otherClient: { id: hostedId, redirectUri: "http://localhost:1234/callback", authentication: "public" },
    ordinaryDetail: {},
    metadataUrl: "https://as.example/.well-known/oauth-authorization-server",
  } as never;
  const recovery = recoveryFromFamily(family);
  // An unknown holder stops before any request is sent.
  await assert.rejects(() => recovery.recover("someone-else", ["grant-1"]), /second separately provisioned.*asked as someone-else, the family's client is client, its second client is /);
});

test("recovery holds the grants of the kit's expiry client under that client, not as an unknown holder", async () => {
  const family = {
    client: { id: "client", redirectUri: "http://127.0.0.1:1234/callback", authentication: "public" },
    expiryClient: { id: "lifecycle_expiry", redirectUri: "http://127.0.0.1:1234/callback", authentication: "public" },
    ordinaryDetail: {},
    metadataUrl: "http://127.0.0.1:1/unreachable",
  } as never;
  const recovery = recoveryFromFamily(family);
  // It goes on to ask the product (unreachable here) instead of stopping for an unknown holder.
  await assert.rejects(() => recovery.recover("lifecycle_expiry", ["grant-1"]), (error: Error) => !/second separately provisioned/.test(error.message));
});

test("the client view is the metadata's first view with fields, and the kit's declared id only when the metadata names none", () => {
  assert.equal(clientViewIdOf([{ id: "empty", fields: [] }, { id: "full", fields: ["a"] }], "summary"), "full");
  assert.equal(clientViewIdOf([], "summary"), "summary");
  assert.equal(clientViewIdOf([{ id: "empty", fields: [] }], undefined), undefined);
});
