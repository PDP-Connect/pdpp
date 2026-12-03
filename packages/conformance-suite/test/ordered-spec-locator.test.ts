// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { makeSpecLocator } from "../src/requirements/spec-scan.ts";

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
