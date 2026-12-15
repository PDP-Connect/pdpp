// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The parameters schema takes what the suite drives: the `api-approval` flow (section 6.8), and as extra authorization
// request parameters only the names the suite lets a kit set (`ALLOWED_AUTHORIZATION_ENTRY_PARAMETERS`).

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import Ajv2020 from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import { ALLOWED_AUTHORIZATION_ENTRY_PARAMETERS } from "../src/harness/kit/kit-config.ts";

type Json = Record<string, unknown>;
const read = (path: string) => JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8")) as Json;
const ajv = new Ajv2020({ allErrors: true, strict: false });
addFormats.default(ajv);
const valid = ajv.compile(read("../schema/adapter-parameters-3.schema.json"));
const example = read("../examples/adapter-3/server/parameters.json");
const withEntry = (authorizationEntry: Json) => valid({ ...example, authorizationEntry });

describe("authorizationEntry in the parameters schema", () => {
  it("takes the api-approval flow the suite drives", () => {
    assert.ok(withEntry({ flow: "api-approval", pkce: true }), JSON.stringify(valid.errors));
  });

  it("takes every extra parameter the suite lets a kit set", () => {
    for (const name of ALLOWED_AUTHORIZATION_ENTRY_PARAMETERS) {
      assert.ok(withEntry({ flow: "authorization-code", parameters: { [name]: "x" } }), `${name}: ${JSON.stringify(valid.errors)}`);
    }
  });

  it("refuses a parameter the suite would refuse before sending (broken twin)", () => {
    assert.equal(withEntry({ flow: "authorization-code", parameters: { tenant_hint: "x" } }), false);
    assert.equal(withEntry({ flow: "authorization-code", parameters: { client_id: "x" } }), false);
  });

  it("takes an entry with no extra parameters (no input)", () => {
    assert.ok(withEntry({ flow: "authorization-code" }), JSON.stringify(valid.errors));
  });
});
