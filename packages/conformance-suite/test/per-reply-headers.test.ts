// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { refusalHeaders } from "../src/tests/field-refusal.ts";
import { isPerReplyIdHeader } from "../src/tests/per-reply-headers.ts";

describe("per-reply id headers", () => {
  it("names the request-id forms by rule, in any case", () => {
    for (const name of ["Request-Id", "x-request-id", "X-Pdpp-Request-Id", "x-vendor-request-id"]) {
      assert.equal(isPerReplyIdHeader(name), true, name);
    }
    for (const name of ["x-pdpp-version", "retry-after", "x-request-identity", "cache-control"]) {
      assert.equal(isPerReplyIdHeader(name), false, name);
    }
  });

  it("does not let a per-reply id make two matching refusals differ, and still compares other headers", () => {
    const reply = (id: string, extra: Record<string, string> = {}) =>
      ({ headers: new Headers({ "x-pdpp-request-id": id, "x-pdpp-version": "1", ...extra }) }) as never;
    assert.deepEqual(refusalHeaders(reply("a")), refusalHeaders(reply("b")));
    assert.notDeepEqual(refusalHeaders(reply("a")), refusalHeaders(reply("a", { "x-leak": "1" })));
  });
});
