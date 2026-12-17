// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The seed hands the cases two things it arranged and confirmed itself: which instances the owner may read in each
// stream (read back per instance with the suite's own credential), and the extra streams and rows a product's own
// target asked it to seed beside the suite's cast.
//
// Protected risk: an instance list taken from a product that answers every instance's read with every record, so two
// "authorized" instances are one store; or an extra row the product dropped or changed read as held.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { AuthorizationJourney } from "../src/harness/journey/authorization-journey.ts";
import { type SeedExtra, seedResourceCast } from "../src/harness/seed/cast-seed.ts";
import { DEFAULT_SOURCE } from "../src/harness/client-selection.ts";
import type { KitRun } from "../src/harness/kit/kit-config.ts";
import { parametersFor, runFor, standIn, type StandIn } from "./fixtures/kit-stand-in.ts";

function twoInstanceRun(product: StandIn): KitRun {
  const base = runFor(product.origin, true);
  const parameters = parametersFor();
  const routes = { ...parameters.routes, instanceRegister: { method: "PUT", url: "{as}/instances/{instanceId}", as: "owner" as const } };
  return { ...base, parameters: { ...parameters, routes } };
}

/** The same product where the owner's credential is minted per connection, which reads that connection only. */
function mintingTwoInstanceRun(product: StandIn): KitRun {
  const base = twoInstanceRun(product);
  const ownerTokenMint = { method: "POST", url: "{as}/owner-token", as: "owner" as const, body: { instance_id: "{instanceId}" }, returns: { token: "$.access_token" } };
  // The product names its two connections by its own handles, which its mint takes.
  const connectionAliases = { [DEFAULT_SOURCE]: { first: "cin_a", second: "cin_b" } };
  return { ...base, parameters: { ...base.parameters, connectionSetup: "mint-first", connectionAliases, routes: { ...base.parameters.routes, ownerTokenMint } } };
}

async function seed(product: StandIn, run: KitRun, extra?: SeedExtra) {
  const journey = await AuthorizationJourney.open(run);
  try {
    return await seedResourceCast({ queryBase: `${product.origin}/v1`, run, session: await journey.ownerSession(), ...(extra && { extra }) });
  } finally {
    await journey.close();
  }
}

const EXTRA: SeedExtra = {
  streams: [{ name: "extras", fields: ["id", "title"], requiredFields: ["id"] }],
  rows: [
    { stream: "extras", instance: "first", id: "x1", data: { id: "x1", title: "first extra" } },
    { stream: "extras", instance: "second", id: "x2", data: { id: "x2", title: "second extra" } },
  ],
};

describe("the instances the owner may read, confirmed by the seed", () => {
  it("names each instance the owner's own per-instance read shows, for the stream it read", async () => {
    const product = await standIn();
    product.flags.multi = true;
    try {
      const seeded = await seed(product, twoInstanceRun(product));
      assert.deepEqual(seeded.fixture.ownerAuthorizedInstances?.notes, ["cin_a", "cin_b"]);
    } finally {
      await product.close();
    }
  });

  it("names each instance its own minted credential reads, where the product mints one per connection", async () => {
    const product = await standIn();
    product.flags.multi = true;
    try {
      const seeded = await seed(product, mintingTwoInstanceRun(product));
      assert.deepEqual(seeded.fixture.ownerAuthorizedInstances?.notes, ["cin_a", "cin_b"]);
    } finally {
      await product.close();
    }
  });

  it("broken twin: a product whose credential for one connection reads every connection's records confirms no instance", async () => {
    const product = await standIn();
    product.flags.multi = true;
    product.flags.listIgnoresInstance = true;
    try {
      const seeded = await seed(product, mintingTwoInstanceRun(product));
      assert.equal(seeded.fixture.ownerAuthorizedInstances?.notes, undefined, "no input stays no input, so a case that needs two instances reads Not run");
    } finally {
      await product.close();
    }
  });

  it("a product with one instance names one, which no case that needs two will take", async () => {
    const product = await standIn();
    try {
      const seeded = await seed(product, runFor(product.origin));
      assert.deepEqual(seeded.fixture.ownerAuthorizedInstances?.notes, ["cin_1"]);
    } finally {
      await product.close();
    }
  });
});

describe("extra streams and rows beside the suite's cast", () => {
  it("seeds them under each instance and reads them back as held", async () => {
    const product = await standIn();
    product.flags.multi = true;
    try {
      const seeded = await seed(product, twoInstanceRun(product), EXTRA);
      assert.ok(seeded.readback.present.has("first/extras/x1"));
      assert.ok(seeded.readback.present.has("second/extras/x2"));
      assert.equal(seeded.readback.missing.size + seeded.readback.altered.size, 0);
    } finally {
      await product.close();
    }
  });

  it("broken twin: an extra row the product drops is missing, one it changes is altered, and the cast is unaffected", async () => {
    const product = await standIn();
    product.flags.multi = true;
    product.dropped.add("x1");
    product.changed.add("x2");
    try {
      const seeded = await seed(product, twoInstanceRun(product), EXTRA);
      assert.ok(seeded.readback.missing.has("first/extras/x1"));
      assert.ok(seeded.readback.altered.has("second/extras/x2"));
      assert.ok(seeded.readback.present.has("first/notes/n1") || seeded.readback.altered.has("first/notes/n1"));
      assert.ok(!seeded.readback.missing.has("first/notes/n1"));
    } finally {
      await product.close();
    }
  });

  it("a single-instance product is sent only the first instance's extra rows", async () => {
    const product = await standIn();
    try {
      const seeded = await seed(product, runFor(product.origin), EXTRA);
      assert.ok(seeded.readback.present.has("first/extras/x1"));
      assert.ok(!seeded.readback.present.has("second/extras/x2") && !seeded.readback.missing.has("second/extras/x2"));
    } finally {
      await product.close();
    }
  });
});
