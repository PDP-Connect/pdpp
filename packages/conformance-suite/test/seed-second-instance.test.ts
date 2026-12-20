// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A product that keeps two instances of the suite's source, and has to be told about the second before it takes records
// for it, gets that registration from the suite before the records go in, and both instances are read back.
//
// Protected risk: a second instance the product folded into the first, or never registered, read as held, so a case that
// needs a grant naming the second instance ran against records that are not there.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { CaseStop } from "../src/harness/case-stop.ts";
import { AuthorizationJourney } from "../src/harness/journey/authorization-journey.ts";
import type { KitRouteName, KitRun } from "../src/harness/kit/kit-config.ts";
import { ProductAnswer } from "../src/harness/product-answer.ts";
import { seedResourceCast } from "../src/harness/seed/cast-seed.ts";
import { parametersFor, runFor, standIn, type StandIn } from "./fixtures/kit-stand-in.ts";

function twoInstanceRun(product: StandIn, register = true): KitRun {
  const base = runFor(product.origin, true);
  const parameters = parametersFor();
  const routes = {
    ...parameters.routes,
    ...(register && { instanceRegister: { method: "PUT", url: "{as}/instances/{instanceId}", as: "owner" as const } }),
  };
  return { ...base, parameters: { ...parameters, routes } };
}

async function seed(product: StandIn, run: KitRun) {
  const journey = await AuthorizationJourney.open(run);
  try {
    return await seedResourceCast({ queryBase: `${product.origin}/v1`, run, session: await journey.ownerSession() });
  } finally {
    await journey.close();
  }
}

describe("seeding a second stored instance", () => {
  it("registers the second instance before its records and reads both instances back", async () => {
    const product = await standIn();
    product.flags.multi = true;
    product.flags.registerRequired = true;
    try {
      const seeded = await seed(product, twoInstanceRun(product));
      assert.deepEqual(product.registered, ["inst-b"]);
      assert.equal(seeded.readback.missing.size, 0);
      assert.equal(seeded.readback.altered.size, 0);
      assert.ok(seeded.readback.present.has("second/notes/n1"));
      assert.equal(seeded.fixture.cast.instances.second, "cin_b");
      // The seed names both instances it read back as held; a guard never has to assume which ones the product keeps.
      assert.deepEqual(seeded.fixture.storedInstances, [seeded.fixture.cast.instances.first, "cin_b"]);
    } finally {
      await product.close();
    }
  });

  it("stops, never reads the second instance as held, when the product was not told about it", async () => {
    const product = await standIn();
    product.flags.multi = true;
    product.flags.registerRequired = true;
    try {
      await assert.rejects(seed(product, twoInstanceRun(product, false)), (error: unknown) => error instanceof CaseStop && /one handle only/u.test(error.message));
    } finally {
      await product.close();
    }
  });

  it("stops, never reads a folded second instance as held, when the product keeps both under one handle", async () => {
    const product = await standIn();
    product.flags.multi = true;
    product.flags.foldsInstances = true;
    try {
      await assert.rejects(seed(product, twoInstanceRun(product)), (error: unknown) => error instanceof CaseStop);
    } finally {
      await product.close();
    }
  });

  it("reports the product's refusal to register as its answer", async () => {
    const product = await standIn();
    product.flags.multi = true;
    product.flags.registerStatus = 500;
    try {
      await assert.rejects(seed(product, twoInstanceRun(product)), (error: unknown) => error instanceof ProductAnswer && error.status === 500);
    } finally {
      await product.close();
    }
  });

  it("seeds again against a product that already holds the instance: a conflict is the instance being there, not a refusal", async () => {
    const product = await standIn();
    product.flags.multi = true;
    product.flags.registerRequired = true;
    product.flags.registerConflictsWhenKnown = true;
    try {
      await seed(product, twoInstanceRun(product));
      const again = await seed(product, twoInstanceRun(product));
      assert.equal(again.readback.missing.size, 0);
      assert.deepEqual(product.registered, ["inst-b"]);
    } finally {
      await product.close();
    }
  });

  it("refuses a kit that registers the instance as anyone but the owner", async () => {
    const product = await standIn();
    try {
      const run = twoInstanceRun(product);
      const bad = { ...run, parameters: { ...run.parameters, routes: { ...run.parameters.routes, instanceRegister: { ...(run.parameters.routes?.instanceRegister as NonNullable<NonNullable<typeof run.parameters.routes>[KitRouteName]>), as: "none" as const } } } };
      await assert.rejects(seed(product, bad), (error: unknown) => error instanceof CaseStop && /instanceRegister/u.test(error.message));
      assert.deepEqual(product.registered, []);
    } finally {
      await product.close();
    }
  });
});
