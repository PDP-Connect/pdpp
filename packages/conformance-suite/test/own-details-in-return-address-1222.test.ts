// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Protected risk: a sign-in address that repeats the client's own request read as a reason the product gave the client, or
// a reason the product did add beside it set aside with the request.

import assert from "node:assert/strict";
import { it } from "node:test";
import { withoutOwnDetails } from "../src/tests/authorization-family-review.ts";

const detail = (stream: string) => ({ source: { id: "https://source.example/a b" }, streams: [{ name: stream }] });
const signIn = (stream: string, added = "") => {
  const request = `/authorize?${new URLSearchParams({ client_id: "c", authorization_details: JSON.stringify([detail(stream)]) })}`;
  return withoutOwnDetails({ headers: { location: `/login?return_to=${encodeURIComponent(request)}${added}` } }, [detail(stream)]).headers.location;
};

it("sets aside the client's own details in a return address, and nothing the product adds", () => {
  assert.equal(signIn("timed"), signIn("untimed"));
  assert.notEqual(signIn("timed"), signIn("untimed", "&reason=no_time_field"));
  assert.match(signIn("timed") ?? "", /client_id/u);
});

it("leaves another request's details in place", () => {
  const other = encodeURIComponent(JSON.stringify([detail("other")]));
  assert.equal(withoutOwnDetails({ headers: { location: `/login?r=${other}` } }, [detail("timed")]).headers.location, `/login?r=${other}`);
});
