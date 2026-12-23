// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The query base the suite reads from the resource server's discovery document. When it cannot use one, it says why,
// so the resource and token cases that end not run for want of it can be traced to the advertised value.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { queryBaseFromDiscovery } from "../src/targets/http-target.ts";

const BASE = "http://127.0.0.1:8080";

describe("the query base from discovery", () => {
  it("is the advertised path on the resource server's origin", () => {
    assert.deepEqual(queryBaseFromDiscovery(200, { pdpp_core_query_base: "/v1" }, BASE, true), { queryBase: "/v1" });
  });

  it("names the problem when discovery advertises none (no input)", () => {
    assert.match(String(queryBaseFromDiscovery(200, {}, BASE, true).note), /advertises no pdpp_core_query_base/u);
  });

  it("names the problem when the advertised value is not a string (broken twin)", () => {
    assert.match(String(queryBaseFromDiscovery(200, { pdpp_core_query_base: 7 }, BASE, true).note), /not a string/u);
  });

  it("names the problem when discovery did not answer 200", () => {
    assert.match(String(queryBaseFromDiscovery(404, undefined, BASE, true).note), /answered 404/u);
  });

  it("names the problem for a base on another origin", () => {
    const read = queryBaseFromDiscovery(200, { pdpp_core_query_base: "https://elsewhere.invalid/v1" }, BASE, true);
    assert.equal(read.queryBase, undefined);
    assert.match(String(read.note), /not a query base path on the resource server's origin/u);
  });

  it("says nothing when the run builds no resource family", () => {
    assert.deepEqual(queryBaseFromDiscovery(200, {}, BASE, false), {});
  });
});
