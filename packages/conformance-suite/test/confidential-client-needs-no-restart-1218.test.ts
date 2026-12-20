// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A product that registers the confidential client on every start is not started again for it.
// Protected risk: the extra start dropping the configuration a case set (a short access-token lifetime), so the case
// runs on the product's default and stops as "needs a settable lifetime".

import assert from "node:assert/strict";
import { it } from "node:test";
import { needsConfidentialRestart } from "../src/targets/http-target.ts";

it("restarts only for a kit that lists the confidentialClient build or declares no builds", () => {
  assert.equal(needsConfidentialRestart({ configurations: { builds: ["durable", "confidentialClient"] } }), true);
  assert.equal(needsConfidentialRestart({}), true);
  assert.equal(needsConfidentialRestart({ configurations: { builds: ["durable", "lifetimes"] } }), false);
});
