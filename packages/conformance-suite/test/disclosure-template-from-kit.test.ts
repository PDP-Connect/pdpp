// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The product team's tested final-review wording (`parameters.disclosureTemplate`): the schema takes a well formed template
// and refuses a malformed one, and the selection fixture carries it to the held-data and onward-disclosure rules.
//
// Protected risk: rules 6.16-15, 6.16-16 and 6.16-17 stay "not run, bind disclosureTemplate" for a kit-described product
// that declared its wording; or a template with an unknown facet or a retention that is no ISO day count reaches a run.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import Ajv2020 from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import { selectionMembers } from "../src/harness/journey/selection-members.ts";
import type { KitRun } from "../src/harness/kit/kit-config.ts";
import type { DisclosureTemplate } from "../src/harness/selection-fixture.ts";

const schema = JSON.parse(readFileSync(new URL("../schema/adapter-parameters-3.schema.json", import.meta.url), "utf8"));
const ajv = new Ajv2020({ allErrors: true, strict: false });
addFormats.default(ajv);
const wholeSchema = ajv.compile(schema);

const TEMPLATE: DisclosureTemplate = {
  language: "en",
  accepted: { "deletion-any-time": ["You can ask for deletion at any time while the app may hold the data."] },
  contradicting: {},
  preventionClaims: [],
  nonPreventionClaims: ["This is a rule the app must follow."],
  retention: [{ terms: { max_duration: "P30D", on_expiry: "delete" }, wording: ["The app may keep each record for at most 30 days."] }],
};

describe("disclosureTemplate in the parameters schema", () => {
  it("accepts a template with facet wording, no prevention claims and a retention sentence", () => {
    wholeSchema({ disclosureTemplate: TEMPLATE });
    assert.deepEqual((wholeSchema.errors ?? []).filter((error) => error.instancePath.startsWith("/disclosureTemplate")), []);
  });

  it("refuses a facet the contract does not name", () => {
    const bad = { ...TEMPLATE, accepted: { "made-up-facet": ["x"] } };
    assert.equal(wholeSchema({ disclosureTemplate: bad }), false);
    assert.ok(wholeSchema.errors?.some((error) => error.instancePath.startsWith("/disclosureTemplate/accepted")));
  });

  it("refuses a retention that is not a day count, and a template with no language", () => {
    const badRetention = { ...TEMPLATE, retention: [{ terms: { max_duration: "30 days", on_expiry: "delete" }, wording: ["x"] }] };
    wholeSchema({ disclosureTemplate: badRetention });
    assert.ok(wholeSchema.errors?.some((error) => error.instancePath.includes("/retention/0/terms/max_duration")));
    const { language: _language, ...noLanguage } = TEMPLATE;
    wholeSchema({ disclosureTemplate: noLanguage });
    assert.ok(wholeSchema.errors?.some((error) => error.keyword === "required" && error.instancePath === "/disclosureTemplate"));
  });
});

describe("the selection fixture carries the kit's disclosure template", () => {
  const run = (disclosureTemplate?: DisclosureTemplate): KitRun => ({
    bases: { as: "http://127.0.0.1:9", rs: "http://127.0.0.1:9" },
    multiInstance: false,
    parameters: {
      authorizationEntry: { flow: "api-approval", pkce: true },
      routes: { authorizeRequest: { method: "POST", url: "{as}/x", as: "none", body: {} } },
      ...(disclosureTemplate && { disclosureTemplate }),
    } as KitRun["parameters"],
    secrets: {},
  });
  const fixtureOf = async (parameters: KitRun) =>
    selectionMembers({
      run: parameters,
      client: async () => ({ id: "c", redirectUri: "http://127.0.0.1:9/cb" }),
      session: async () => undefined,
      sourceId: async () => "s",
      selectionSource: async () => ({ instanceId: "i" }),
    })?.selectionFixture();

  it("hands the template to the cases that judge the review's wording", async () => {
    assert.deepEqual((await fixtureOf(run(TEMPLATE)))?.disclosureTemplate, TEMPLATE);
  });

  it("offers none when the kit declares none, so those cases keep their reason", async () => {
    assert.equal((await fixtureOf(run()))?.disclosureTemplate, undefined);
  });
});
