// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Rule K-b: a route carries a value the suite must send only when the value is in what the route sends (its URL, body or
// headers). A placeholder written only where the suite reads the reply (`returns`) never reaches the product.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { KitParameters } from "../src/harness/kit/kit-config.ts";
import { checkRouteRules } from "../src/harness/kit/route-rules.ts";

const withRoute = (instanceRegister: unknown): KitParameters => ({ routes: { instanceRegister } }) as unknown as KitParameters;

describe("rule K-b: where a required value is carried", () => {
  it("accepts the value in the URL", () => {
    assert.doesNotThrow(() => checkRouteRules(withRoute({ method: "POST", url: "{as}/instances/{instanceId}", as: "owner" })));
  });

  it("accepts the name the kit writes the connection under", () => {
    assert.doesNotThrow(() => checkRouteRules(withRoute({ method: "POST", url: "{as}/instances/{instance}", as: "owner" })));
  });

  it("accepts the value in a header", () => {
    assert.doesNotThrow(() => checkRouteRules(withRoute({ method: "POST", url: "{as}/instances", as: "owner", headers: { "x-instance": "{instanceId}" } })));
  });

  it("refuses a value written only in `returns`, which the product never receives (broken twin)", () => {
    assert.throws(
      () => checkRouteRules(withRoute({ method: "POST", url: "{as}/instances", as: "owner", returns: { "{instanceId}": "$.id" } })),
      /does not carry \{instanceId\} or \{instance\}/u
    );
  });

  it("refuses a route that carries the value nowhere (no input)", () => {
    assert.throws(() => checkRouteRules(withRoute({ method: "POST", url: "{as}/instances", as: "owner" })), /does not carry \{instanceId\} or \{instance\}/u);
  });
});
