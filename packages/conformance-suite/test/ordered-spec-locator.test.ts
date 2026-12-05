// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { makeSpecLocator, makeVerbatimCitationCheck } from "../src/requirements/spec-scan.ts";

describe("makeSpecLocator with elided quotes", () => {
  it("refuses fragments that only match in reverse order within the section", () => {
    const locate = makeSpecLocator(
      ["## 2. Rules", "The server MUST record the outcome.", "The client MUST retain the receipt."].join("\n")
    );

    assert.equal(locate("The client MUST retain the receipt [...] The server MUST record the outcome", "2"), undefined);
  });

  it("refuses fragments that only match in reverse order on one line", () => {
    const locate = makeSpecLocator(["## 2. Rules", "Beta closing words come before alpha opening words."].join("\n"));

    assert.equal(locate("alpha opening words [...] Beta closing words", "2"), undefined);
  });

  it("does not let an earlier decoy first fragment win over a valid ordered citation", () => {
    const locate = makeSpecLocator(
      [
        "## 2. Rules",
        "A note says the connector MUST validate the manifest in passing.",
        "Unrelated guidance follows here.",
        "More unrelated guidance follows here.",
        "Still more unrelated guidance follows here.",
        "In the rule, the connector MUST validate the manifest",
        "before it records the run.",
      ].join("\n")
    );

    assert.equal(locate("the connector MUST validate the manifest [...] before it records the run", "2"), 6);
  });

  it("preserves valid multiline elided quotes", () => {
    const locate = makeSpecLocator(
      [
        "## 3. Sync",
        "The connector MUST validate",
        "the manifest before it",
        "records the run and reports",
        "the outcome to the app.",
      ].join("\n")
    );

    assert.equal(locate("The connector MUST validate the manifest [...] reports the outcome to the app", "3"), 2);
  });

  it("keeps fragments inside the requested section", () => {
    const locate = makeSpecLocator(
      ["## 2. Rules", "The connector MUST validate the manifest.", "## 3. Sync", "It records the run afterwards."].join(
        "\n"
      )
    );

    assert.equal(
      locate("The connector MUST validate the manifest [...] It records the run afterwards", "2"),
      undefined
    );
  });

  it("requires a distinct occurrence for each repeated fragment", () => {
    const locate = makeSpecLocator(["## 2. Rules", "The app retains the receipt."].join("\n"));
    assert.equal(locate("retains the receipt [...] retains the receipt", "2"), undefined);
  });

  it("keeps an elision within one section boundary when a section number is requested", () => {
    const locate = makeSpecLocator(
      ["## 2. Rules", "The app retains the receipt.", "## 2. Duplicate", "The grantor sees the result."].join("\n")
    );
    assert.equal(locate("The app retains the receipt [...] The grantor sees the result", "2"), undefined);
  });

  it("resolves equally narrow ordered citations to the earlier occurrence", () => {
    const locate = makeSpecLocator(
      [
        "## 2. Rules",
        "The connector MUST validate the manifest before it records the run.",
        "The connector MUST validate the manifest before it records the run.",
      ].join("\n")
    );

    assert.equal(locate("The connector MUST validate the manifest [...] before it records the run", "2"), 2);
  });
});

describe("citations scoped to a heading", () => {
  const statement = "The AS MUST keep the original.";
  const text = [
    "## 7. Section {#scope}",
    "### Requests",
    statement,
    "### Minima {#minima}",
    "#### Valid bounds",
    statement,
  ].join("\n");
  const locate = makeSpecLocator(text);
  const exact = makeVerbatimCitationCheck(text);

  it("locates the exact occurrence in the named heading or its child", () => {
    assert.equal(locate(statement, "7", "#requests"), 3);
    assert.equal(locate(statement, "7", "#minima"), 6);
    assert.equal(exact(statement, "7", "#minima"), true);
    assert.equal(locate(statement, "7", "#missing"), undefined);
    assert.equal(exact(statement, "7", "#missing"), false);
  });

  it("refuses an elision into a sibling and keeps citations scoped to the shared parent", () => {
    const repeated = `${statement} [...] ${statement}`;
    assert.equal(locate(repeated, "7", "#requests"), undefined);
    assert.equal(exact(repeated, "7", "#requests"), false);
    assert.equal(locate(repeated, "7", "#scope"), 3);
    assert.equal(exact(repeated, "7", "#scope"), true);
  });

  it("refuses ambiguous duplicate headings and a citation with two tied source lines", () => {
    const duplicate = ["## 7. Section", "### Requests", statement, "### Requests", statement].join("\n");
    assert.equal(makeSpecLocator(duplicate)(statement, "7", "#requests"), undefined);
    assert.equal(makeVerbatimCitationCheck(duplicate)(statement, "7", "#requests"), false);
    assert.equal(locate(statement, "7", "#scope"), undefined);
  });
});
