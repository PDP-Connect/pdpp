// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The token family offers the kit's confidential client on demand.
// Protected risk: the confidential-client token cases stop at "no confidential client" for a product whose kit declares
// one, because the family only ever presents the public client.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { tokensFamilyFromKit } from "../src/harness/families/tokens-from-kit.ts";
import type { KitRun } from "../src/harness/kit/kit-config.ts";
import { runFor } from "./fixtures/kit-stand-in.ts";

const declared = (secret: boolean): KitRun => {
  const base = runFor("http://127.0.0.1:1");
  return {
    ...base,
    // biome-ignore lint/suspicious/noTemplateCurlyInString: the contract writes a credential reference as ${NAME}.
    parameters: { ...base.parameters, clients: [{ name: "client", registration: "route" }, { name: "confidential", type: "confidential", registration: "preregistered", clientId: "confidential_probe", secret: "${CONFIDENTIAL_CLIENT_SECRET}" }] },
    secrets: { ...base.secrets, ...(secret && { CONFIDENTIAL_CLIENT_SECRET: "s3cret" }) },
  } as KitRun;
};

const family = (run: KitRun, hold?: () => Promise<void>) =>
  tokensFamilyFromKit({
    journey: { client: () => ({ id: "client_1", redirectUri: "http://127.0.0.1/callback" }), otherClient: () => undefined } as never,
    metadataUrl: "http://127.0.0.1:1/.well-known/oauth-authorization-server",
    queryBase: "http://127.0.0.1:1/v1",
    fixture: { fields: ["id"], sourceId: "https://fixture.invalid/source", stream: "items" },
    run,
    ...(hold && { confidentialClient: hold }),
  });

describe("the token family's confidential client", () => {
  it("is offered after the product holds it, authenticating with the kit's secret", async () => {
    let held = 0;
    const offered = await family(declared(true), async () => { held += 1; }).confidentialClient?.();
    assert.equal(held, 1);
    assert.ok(offered);
    const { authenticate, misauthenticate, ...client } = offered;
    assert.deepEqual(client, { id: "confidential_probe", redirectUri: "http://127.0.0.1/callback", authentication: "confidential" });
    assert.deepEqual(authenticate?.(), { headers: { authorization: `Basic ${Buffer.from("confidential_probe:s3cret").toString("base64")}` } });
    assert.notDeepEqual(misauthenticate?.(), authenticate?.());
  });

  it("is not offered when the target cannot start the product with it, or the kit declares none", () => {
    assert.equal(family(declared(true)).confidentialClient, undefined);
    assert.equal(family(runFor("http://127.0.0.1:1"), async () => undefined).confidentialClient, undefined);
  });
});
