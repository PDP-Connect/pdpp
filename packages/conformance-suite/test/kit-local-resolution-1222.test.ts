// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

// A product states, with its source, that its resource server resolves tokens in process. The kit carries that statement
// to the target; a kit that says nothing gives the target nothing, so the suite never infers it from a route.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { kitTargetConfig } from "../src/targets/kit-target.ts";

const SOURCE = "repo:packages/core/src/records.ts#L10-L20";

function config(parameters: Record<string, unknown>) {
  const kit = {
    declaration: { roles: ["authorization-server", "resource-server"], product: { name: "p", version: "1" } },
    parameters,
    productRoot: fileURLToPath(new URL("..", import.meta.url)),
  };
  return kitTargetConfig(kit as never, { values: { as: "http://127.0.0.1:1", rs: "http://127.0.0.1:1" }, env: {} });
}

describe("localResourceResolution in the kit", () => {
  it("reaches the target with the product's source", () => {
    assert.deepEqual(config({ localResourceResolution: { source: SOURCE } }).localResourceResolution, { source: SOURCE });
  });

  it("is absent when the kit does not state it, or states it with no source", () => {
    assert.equal(config({}).localResourceResolution, undefined);
    assert.equal(config({ localResourceResolution: { source: "  " } }).localResourceResolution, undefined);
  });

  it("is a declared member of adapter-parameters-3 that requires a source", () => {
    const schema = JSON.parse(readFileSync(new URL("../schema/adapter-parameters-3.schema.json", import.meta.url), "utf8"));
    const member = schema.properties.localResourceResolution;
    assert.deepEqual(member.required, ["source"]);
    assert.equal(member.additionalProperties, false);
  });
});
