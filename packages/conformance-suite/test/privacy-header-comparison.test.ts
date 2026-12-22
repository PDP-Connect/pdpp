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

const at = (time: string) => Date.parse(`Tue, 22 Dec 2026 ${time} GMT`);
const expiring = (id: string, time: string) => `sid=${id}; Path=/; Expires=Tue, 22 Dec 2026 ${time} GMT; HttpOnly`;
/** Four replies, each with the time it was sent and the expiry it set: the pair, and then the control. */
const compareExpiry = (...replies: readonly (readonly [sent: string, expires: string])[]) => {
  const [a, b, first, second] = replies.map(([, expires], i) => ({ "set-cookie": expiring(`${"abcd"[i]}aaa1111`, expires) })) as readonly Record<string, string>[] as [Record<string, string>, Record<string, string>, Record<string, string>, Record<string, string>];
  const [sentA, sentB, sentFirst, sentSecond] = replies.map(([sent]) => at(sent)) as [number, number, number, number];
  return comparePrivacyHeaders(a, b, [first, second], { pair: [sentA, sentB], control: [sentFirst, sentSecond] });
};

test("a cookie that lives equally long, or ends at one fixed moment, is not a difference", () => {
  assert.equal(compareExpiry(["19:31:59", "20:31:59"], ["19:38:10", "20:38:10"], ["19:31:00", "20:31:00"], ["19:31:01", "20:31:01"]), "same");
  assert.equal(compareExpiry(["19:31:59", "23:59:59"], ["19:38:10", "23:59:59"], ["19:31:00", "23:59:59"], ["19:31:01", "23:59:59"]), "same");
});

test("a cookie that ends a few minutes sooner for one owner is a difference", () => {
  assert.equal(compareExpiry(["19:31:59", "20:31:59"], ["19:32:05", "20:27:05"], ["19:31:00", "20:31:00"], ["19:31:01", "20:31:01"]), "different");
});

test("an expiry that equal requests do not agree on, or that is rounded to the minute, is not decided", () => {
  assert.equal(compareExpiry(["19:31:59", "20:31:59"], ["19:32:05", "20:27:05"], ["19:31:00", "20:31:00"], ["19:31:01", "20:11:01"]), "undecided");
  assert.equal(compareExpiry(["19:31:59", "20:31:00"], ["19:32:05", "20:32:00"], ["19:31:00", "20:31:00"], ["19:31:01", "20:31:00"]), "undecided");
});

test("an expiry a second or two apart is not counted as equal, with or without the replies' clocks", () => {
  const steady = [["19:31:00", "20:31:00"], ["19:31:01", "20:31:01"]] as const;
  assert.equal(compareExpiry(["19:31:59", "20:31:59"], ["19:31:59", "20:31:58"], ...steady), "undecided");
  assert.equal(compareExpiry(["19:31:59", "20:31:59"], ["19:38:10", "20:38:08"], ...steady), "undecided");
  assert.equal(compare("set-cookie", expiring("aaaa1111", "20:31:59"), expiring("bbbb2222", "20:31:58"), expiring("cccc3333", "20:31:59"), expiring("dddd4444", "20:31:59")), "undecided");
});

test("without the replies' own clocks a small distance is not decided", () => {
  assert.equal(compare("set-cookie", expiring("aaaa1111", "20:31:59"), expiring("bbbb2222", "20:32:04"), expiring("cccc3333", "20:31:58"), expiring("dddd4444", "20:31:58")), "undecided");
});

test("a measured duration is the server's clock", () => {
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
