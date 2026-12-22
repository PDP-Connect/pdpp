// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { comparePrivacyHeaders } from "../src/tests/privacy-header-comparison.ts";

const compare = (name: string, a: string, b: string, first: string, second: string) =>
  comparePrivacyHeaders({ [name]: a }, { [name]: b }, [{ [name]: first }, { [name]: second }]);

test("a random value is not a difference, whatever characters it happens to contain", () => {
  const nonce = (value: string) => `script-src 'nonce-${value}' 'strict-dynamic'`;
  assert.equal(compare("content-security-policy", nonce("ab/dEF+h1w=="), nonce("Qq1-x_z7Zw=="), nonce("zzzzYYYY11=="), nonce("a+b+c+d+22==")), "same");
  assert.equal(compare("x-request-id", "3f2a-11_c", "Zz9999999", "a-b-c-d-e", "123456789"), "same");
});

test("a redirect that carries the server's own counter is not a difference, and another destination is", () => {
  const login = (next: string, path = "/login") => `${path}?next=${encodeURIComponent(`?request_uri=${encodeURIComponent(next)}`)}`;
  assert.equal(compare("location", login("urn:request:7"), login("urn:request:10"), login("urn:request:8"), login("urn:request:9")), "same");
  assert.equal(compare("location", login("urn:request:7"), login("urn:request:10", "/none"), login("urn:request:8"), login("urn:request:9")), "different");
});

test("a cookie's expiry moment and a measured duration are the server's clock", () => {
  const cookie = (id: string, time: string) => `sid=${id}; Path=/; Expires=Tue, 22 Dec 2026 ${time} GMT; HttpOnly`;
  assert.equal(compare("set-cookie", cookie("aaaa1111", "20:31:59"), cookie("bbbb2222", "20:32:04"), cookie("cccc3333", "20:31:58"), cookie("dddd4444", "20:31:58")), "same");
  assert.equal(compare("server-timing", "db;dur=12.31", "db;dur=9.1", "db;dur=3", "db;dur=4.25"), "same");
});

test("a fixed part that changes, or an added part, is a difference", () => {
  const cookie = (id: string, rest: string) => `sid=${id}; ${rest}`;
  assert.equal(compare("set-cookie", cookie("aaaa1111", "Path=/"), cookie("bbbb2222", "Path=/none"), cookie("cccc3333", "Path=/"), cookie("dddd4444", "Path=/")), "different");
  assert.equal(compare("set-cookie", cookie("aaaa1111", "Path=/"), cookie("bbbb2222", "Path=/; Secure"), cookie("cccc3333", "Path=/"), cookie("dddd4444", "Path=/")), "different");
  assert.equal(compare("x-request-id", "ok_1111aaaa", "no_2222bbbb", "ok_3333cccc", "ok_4444dddd"), "different");
  assert.equal(compare("x-result", "eligible", "refused!", "eligible", "eligible"), "different");
});

test("a varying value of another length is not decided, and never a match", () => {
  assert.equal(compare("x-request-id", "aaaa1111", "bbbb2222ineligible", "cccc3333", "dddd4444"), "undecided");
});
