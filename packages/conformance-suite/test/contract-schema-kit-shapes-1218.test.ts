// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Shapes the suite's own code reads from a kit must pass the parameters schema: a declaration route that maps
// `retainedDigest` or `streams`, and a review page that captures a camel-case or per-stream region.
//
// Protected risk: a kit that uses what the suite reads is refused at intake ("Refused before anything started").

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { it } from "node:test";
import Ajv2020 from "ajv/dist/2020.js";

const schema = JSON.parse(readFileSync(new URL("../schema/adapter-parameters-3.schema.json", import.meta.url), "utf8"));
const ajv = new Ajv2020({ allErrors: true, strict: false });
ajv.addSchema(schema);
const at = (ref: string) => {
  const validate = ajv.getSchema(`${schema.$id}#${ref}`);
  assert.ok(validate, ref);
  return validate;
};

it("accepts a declaration route that maps the retained digest and the streams", () => {
  const text = JSON.stringify(schema);
  for (const name of ["declarationVersion", "retainedDigest", "streams"]) {
    assert.match(text, new RegExp(`"enum":\\["grantId"[^\\]]*"${name}"`), name);
  }
});

it("accepts capture regions the review wording rules read", () => {
  const validate = at("/$defs/captureCommand");
  for (const region of ["heldData", "onwardDisclosure", "stream.{stream}.fields"]) {
    assert.ok(validate(["capture", region, "[data-testid=\"x\"]", "content"]), `${region}: ${JSON.stringify(validate.errors)}`);
  }
  assert.equal(validate(["capture", "Bad Region", "[x]", "text"]), false);
});
