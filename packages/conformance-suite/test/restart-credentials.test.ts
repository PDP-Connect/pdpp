// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A product that starts again prints a new owner token and drops the credentials it minted before. The run's route
// contexts and its minted credentials must follow, or every case after a restart is refused with 401.
//
// Protected risk: a case that restarts the product (the lost-history rule) leaves every later case reading with the first
// boot's owner token or a minted credential the product no longer honours, so it fails or stops for a kit credential fault.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { baseValues, type KitRun, routeContext } from "../src/harness/kit/kit-config.ts";
import { refreshRunSecrets } from "../src/harness/kit/run-secrets-refresh.ts";
import { mintedOwner, noteProductRestarted } from "../src/harness/seed/minted-owner.ts";
import { parametersFor, runFor, standIn } from "./fixtures/kit-stand-in.ts";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

describe("a route context after the product started again", () => {
  it("presents the owner token the product printed on its latest start", () => {
    const run: KitRun = {
      bases: {},
      multiInstance: false,
      // biome-ignore lint/suspicious/noTemplateCurlyInString: the contract writes a credential reference as ${NAME}.
      parameters: { ...parametersFor(), identities: { owner: { credential: "${OWNER_TOKEN}", presentation: { kind: "bearer" } } } },
      secrets: { OWNER_TOKEN: "first-boot-token" },
    };
    const context = routeContext(run);
    assert.equal(context.credentials.owner, "first-boot-token");
    const file = join(mkdtempSync(join(tmpdir(), "restart-")), "context.json");
    writeFileSync(file, JSON.stringify({ env: { OWNER_TOKEN: "second-boot-token" } }));
    refreshRunSecrets(run, file);
    assert.equal(context.credentials.owner, "second-boot-token");
    assert.equal(routeContext(run).credentials.owner, "second-boot-token");
  });
});

describe("a credential minted before the product started again", () => {
  it("is minted again, not served from the cache", async () => {
    const product = await standIn();
    try {
      const base = runFor(product.origin, false);
      const parameters = parametersFor();
      const run: KitRun = {
        ...base,
        parameters: {
          ...parameters,
          connectionSetup: "mint-first",
          routes: { ...parameters.routes, instanceRegister: { method: "PUT", url: "{as}/instances/{instanceId}", as: "owner" }, ownerTokenMint: { method: "POST", url: "{as}/owner-token", as: "owner", body: { instance_id: "{instanceId}" }, returns: { token: "$.access_token" } } },
        },
      };
      const minted = mintedOwner(run, routeContext(run), baseValues(run));
      assert.ok(minted);
      await minted.instanceReader("one");
      await minted.instanceReader("one");
      assert.equal(product.mints, 1, "a second read inside the cache window asks once");
      noteProductRestarted();
      await minted.instanceReader("one");
      assert.equal(product.mints, 2, "after a restart the credential is minted again");
    } finally {
      await product.close();
    }
  });
});
