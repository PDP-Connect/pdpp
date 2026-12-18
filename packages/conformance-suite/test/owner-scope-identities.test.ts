// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A product that mints an owner credential for one instance gives the suite the credentials the owner-scope cases need:
// one limited to the first instance and one limited to the second. The suite proves each credential reads its own
// control record before any case relies on it.
//
// Protected risk: a case judging the product's scope handling with a credential that was never the scope it is named for
// (a token that cannot read its own record), so a product passes or fails on an arrangement that did not hold.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { AuthorizationJourney } from "../src/harness/journey/authorization-journey.ts";
import type { KitRun } from "../src/harness/kit/kit-config.ts";
import { seedResourceCast } from "../src/harness/seed/cast-seed.ts";
import { ownerScopes } from "../src/harness/seed/owner-scopes.ts";
import { parametersFor, runFor, SOURCE, standIn, type StandIn } from "./fixtures/kit-stand-in.ts";

function run(product: StandIn, mint = true): KitRun {
  const base = runFor(product.origin, true);
  const parameters = parametersFor();
  const routes = {
    ...parameters.routes,
    ...(mint && {
      ownerTokenMint: { method: "POST", url: "{as}/owner-token", as: "owner" as const, body: { source_id: "{sourceAlias}", instance_id: "{instanceId}" }, returns: { token: "$.access_token" } },
    }),
  };
  return { ...base, parameters: { ...parameters, routes } };
}

async function scopesOf(product: StandIn, kit: KitRun) {
  const journey = await AuthorizationJourney.open(kit);
  try {
    const session = await journey.ownerSession();
    const queryBase = `${product.origin}/v1`;
    const seeded = await seedResourceCast({ queryBase, run: kit, session });
    const scopes = ownerScopes({ cast: seeded.fixture.cast, queryBase, run: kit, session, sourceAlias: "fixture-source", sourceId: seeded.fixture.sourceId });
    await scopes?.refresh();
    return { scopes, seeded };
  } finally {
    await journey.close();
  }
}

describe("owner credentials limited to one instance", () => {
  it("supplies a first-instance and a second-instance credential, each proven to read its own record", async () => {
    const product = await standIn();
    product.flags.multi = true;
    try {
      const { scopes, seeded } = await scopesOf(product, run(product));
      const current = scopes?.current();
      assert.equal(current?.scope?.insideToken, `scoped:${seeded.fixture.cast.instances.first}`);
      assert.equal(current?.scope?.outside[0]?.token, `scoped:${seeded.fixture.cast.instances.second}`);
      assert.equal(current?.scope?.outside[0]?.boundary, "connection");
      // The narrower owner session the page-cursor and local-kind cases read: the first connection's credential, the second left out.
      assert.deepEqual(current?.sessionScope, { token: `scoped:${seeded.fixture.cast.instances.first}`, excludedInstance: seeded.fixture.cast.instances.second });
      assert.equal(current?.blobScope?.restrictions[0]?.control?.id, seeded.fixture.cast.records.secondOnly);
    } finally {
      await product.close();
    }
  });

  it("leaves the credentials out, so the cases stay not run, when the product gives a token that cannot read its own record", async () => {
    const product = await standIn();
    product.flags.multi = true;
    product.flags.unusableScopedToken = true;
    try {
      const { scopes } = await scopesOf(product, run(product));
      assert.deepEqual(scopes?.current(), {});
    } finally {
      await product.close();
    }
  });

  it("offers nothing when the kit declares no mint route, and when the product keeps one instance", async () => {
    const product = await standIn();
    product.flags.multi = true;
    try {
      assert.equal((await scopesOf(product, run(product, false))).scopes, undefined);
    } finally {
      await product.close();
    }
    const single = await standIn();
    try {
      const kit = { ...run(single), multiInstance: false };
      const journey = await AuthorizationJourney.open(kit);
      try {
        const seeded = await seedResourceCast({ queryBase: `${single.origin}/v1`, run: kit, session: await journey.ownerSession() });
        assert.equal(ownerScopes({ cast: seeded.fixture.cast, queryBase: `${single.origin}/v1`, run: kit, sourceAlias: "x", sourceId: SOURCE }), undefined);
      } finally {
        await journey.close();
      }
    } finally {
      await single.close();
    }
  });

  it("refreshes the credentials when asked", async () => {
    const product = await standIn();
    product.flags.multi = true;
    try {
      const { scopes } = await scopesOf(product, run(product));
      product.flags.unusableScopedToken = true;
      await scopes?.refresh();
      assert.deepEqual(scopes?.current(), {}, "a credential minted again that no longer reads is not kept");
    } finally {
      await product.close();
    }
  });

  it("leaves the credentials out, with the reason, when a credential the kit labelled narrow also reads the other instance", async () => {
    const product = await standIn();
    product.flags.multi = true;
    product.flags.scopedTokenIsFull = true;
    try {
      const { scopes } = await scopesOf(product, run(product));
      assert.deepEqual(scopes?.current(), {});
      assert.match(scopes?.reason() ?? "", /also reads the other instance/u);
    } finally {
      await product.close();
    }
  });

  it("does not mint again for a fault another mint would not change", async () => {
    const product = await standIn();
    product.flags.multi = true;
    product.flags.scopedTokenIsFull = true;
    try {
      const { scopes } = await scopesOf(product, run(product));
      product.flags.scopedTokenIsFull = false;
      await scopes?.refresh();
      assert.deepEqual(scopes?.current(), {});
    } finally {
      await product.close();
    }
  });

  it("leaves the credentials out, with the reason, when the product refuses to mint", async () => {
    const product = await standIn();
    product.flags.multi = true;
    product.flags.mintStatus = 403;
    try {
      const { scopes } = await scopesOf(product, run(product));
      assert.deepEqual(scopes?.current(), {});
      assert.match(scopes?.reason() ?? "", /did not mint/u);
    } finally {
      await product.close();
    }
  });

  it("affects only the cases that need the credentials when the mint route fails the connection, and mints again later", async () => {
    const product = await standIn();
    product.flags.multi = true;
    try {
      const { scopes } = await scopesOf(product, run(product));
      product.flags.mintDrops = true;
      await scopes?.refresh();
      assert.deepEqual(scopes?.current(), {});
      assert.match(scopes?.reason() ?? "", /failed/u);
      product.flags.mintDrops = false;
      await scopes?.refresh();
      assert.ok(scopes?.current().scope, "a credential that failed to mint is supplied again when the product answers");
    } finally {
      await product.close();
    }
  });

  it("does not take a 200 for the credential's record: a reply for another record is not proof of scope", async () => {
    const product = await standIn();
    product.flags.multi = true;
    product.flags.detailAnswersOther = true;
    try {
      const { scopes } = await scopesOf(product, run(product)).catch(() => ({ scopes: undefined }));
      assert.deepEqual(scopes?.current() ?? {}, {});
    } finally {
      await product.close();
    }
  });
});
