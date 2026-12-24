// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A kit's `choose-accounts` page task may repeat over the accounts the owner picks, which a request by preset needs when the product
// holds several. Protected risk: the contract schema or the intake refuses such a kit, so a preset grant stops before it runs.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import Ajv2020 from "ajv/dist/2020.js";
import { EACH_FOR } from "../src/run/intake-3.ts";

const schema = JSON.parse(readFileSync(new URL("../schema/adapter-parameters-3.schema.json", import.meta.url), "utf8"));
const ajv = new Ajv2020({ allErrors: true, strict: false });
ajv.addSchema(schema);
const validator = ajv.getSchema(`${String(schema.$id)}#/$defs/eachCommand`) as (value: unknown) => boolean;

describe("choose-accounts repeats over the owner's account picks", () => {
  it("the schema takes a repeat over each pick list", () => {
    for (const list of ["decision.pickInstances", "decision.afterPicks"]) {
      assert.equal(validator(["each", list, "p", [["check", "css", '[data-testid="pdpp-instance-{p.stream}-{p.instance}"]']]]), true, list);
    }
  });

  it("intake allows both lists in a choose-accounts task only, and the choice lists in narrow", () => {
    assert.deepEqual(EACH_FOR["choose-accounts"], ["decision.pickInstances", "decision.afterPicks"]);
    assert.deepEqual(EACH_FOR.approve, ["decision.declineDetails"]);
    assert.equal(EACH_FOR.narrow?.includes("decision.pickInstances"), false);
  });
});
