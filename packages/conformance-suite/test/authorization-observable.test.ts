// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Two authorization responses are equivalent when a client cannot tell them apart once the parts that a conforming server
// draws afresh per request are set aside. Everything else is compared: status, headers, the redirect and its parameters,
// and the body members.

import assert from "node:assert/strict";
import { test } from "node:test";
import { describe, differences, NORMALIZED_FIELDS, observableOf } from "../src/tests/authorization-observable.ts";

const CALLBACK = "https://client.conformance.invalid/callback";

const push = (uri: string, lifetime: number, headers: Record<string, string> = {}) =>
  Response.json({ request_uri: uri, expires_in: lifetime }, { status: 201, headers });
const redirect = (query: string, headers: Record<string, string> = {}) =>
  new Response(null, { status: 302, headers: { Location: `${CALLBACK}?${query}`, ...headers } });
const between = async (left: Response, right: Response) =>
  differences(await observableOf(left), await observableOf(right));

test("the fields set aside as per-request are listed in one place", () => {
  assert.deepEqual(NORMALIZED_FIELDS.members, ["expires_in", "request_uri"]);
  assert.ok(NORMALIZED_FIELDS.headers.includes("date"));
  assert.ok(NORMALIZED_FIELDS.headers.includes("x-request-id"));
  assert.ok(NORMALIZED_FIELDS.parameters.includes("request"));
  assert.ok(NORMALIZED_FIELDS.headers.includes("x-ratelimit-remaining"));
  assert.deepEqual(NORMALIZED_FIELDS.cookies, ["value", "expires", "max-age"]);
});

test("a fresh request_uri, expires_in countdown, date and request id do not make two answers differ", async () => {
  const found = await between(
    push("urn:ietf:params:oauth:request_uri:aaa", 59, { Date: "Tue, 01 Dec 2026 00:00:00 GMT", "X-Request-Id": "1" }),
    push("urn:ietf:params:oauth:request_uri:bbb", 58, { Date: "Tue, 01 Dec 2026 00:00:01 GMT", "X-Request-Id": "2" })
  );
  assert.deepEqual(found, []);
});

test("a request id that is present on one answer and absent on the other still differs", async () => {
  const found = await between(push("a", 60, { "X-Request-Id": "1" }), push("b", 60));
  assert.deepEqual(found, ['header "x-request-id" is present here and absent in the other']);
});

test("a changed status, header, body member or member type differs", async () => {
  assert.deepEqual(await between(push("a", 60), Response.json({ request_uri: "a", expires_in: 60 }, { status: 200 })), [
    "status is 201 here and 200 in the other",
  ]);
  assert.deepEqual(await between(push("a", 60, { "X-Declaration-Check": "pending" }), push("a", 60)), [
    'header "x-declaration-check" is present here and absent in the other',
  ]);
  assert.deepEqual(
    await between(
      Response.json({ request_uri: "a", expires_in: 60, error_description: "x" }, { status: 201 }),
      push("a", 60)
    ),
    ['body member "error_description" is present here and absent in the other']
  );
  assert.deepEqual(
    await between(Response.json({ request_uri: "a", expires_in: "60" }, { status: 201 }), push("a", 60)),
    ['body member "expires_in" is <varies> string here and <varies> number in the other']
  );
});

test("a refusal differs from an owner decline in its error_description, an extra parameter or an extra header", async () => {
  const decline = redirect("error=access_denied&state=s");
  assert.deepEqual(await between(redirect("error=access_denied&state=s"), decline), []);
  assert.deepEqual(await between(redirect("error=access_denied&error_description=No&state=s"), decline), [
    'Location parameter "error_description" is present here and absent in the other',
  ]);
  assert.deepEqual(await between(redirect("error=access_denied&state=s&reason=x"), decline), [
    'Location parameter "reason" is present here and absent in the other',
  ]);
  assert.deepEqual(await between(redirect("error=access_denied&state=s", { "X-Check": "1" }), decline), [
    'header "x-check" is present here and absent in the other',
  ]);
  assert.deepEqual(await between(redirect("error=invalid_authorization_details&state=s"), decline), [
    'Location parameter "error" is invalid_authorization_details here and access_denied in the other',
  ]);
});

test("an interaction handle in a redirect, as a named parameter, an opaque value or a path segment, is per request", async () => {
  const to = (location: string) => new Response(null, { status: 302, headers: { Location: location } });
  assert.deepEqual(
    await between(to("https://as.example/owner/review?request=one"), to("https://as.example/owner/review?request=two")),
    []
  );
  assert.deepEqual(
    await between(
      to("https://as.example/owner/review?ticket=3f2b8c1e-aaaa-bbbb-cccc-0123456789ab"),
      to("https://as.example/owner/review?ticket=9d7e2a44-aaaa-bbbb-cccc-0123456789ab")
    ),
    []
  );
  assert.deepEqual(
    await between(
      to("https://as.example/interaction/abcDEF1234567890xyz/login"),
      to("https://as.example/interaction/zzzQQQ9876543210uvw/login")
    ),
    []
  );
  assert.deepEqual(
    await between(
      to("https://as.example/owner/review?request=one&error_description=declaration"),
      to("https://as.example/owner/review?request=two")
    ),
    ['Location parameter "error_description" is present here and absent in the other']
  );
});

test("a cookie's value and expiry are per request, its name and attributes are not", async () => {
  const cookie = (value: string) => ({
    "Set-Cookie": `sid=${value}; Path=/; HttpOnly; Expires=Wed, 09 Dec 2026 00:00:00 GMT`,
  });
  assert.deepEqual(await between(redirect("a=1", cookie("one")), redirect("a=1", cookie("two"))), []);
  const plain = redirect("a=1", { "Set-Cookie": "sid=one; Path=/" });
  assert.equal((await between(redirect("a=1", cookie("one")), plain)).length, 1);
});

test("a description reads as a line a person can compare", async () => {
  const text = describe(await observableOf(redirect("error=access_denied&state=s", { "X-Check": "1" })));
  assert.equal(
    text,
    "HTTP 302; x-check: 1; Location https://client.conformance.invalid/callback?error=access_denied&state=s; body none"
  );
});
