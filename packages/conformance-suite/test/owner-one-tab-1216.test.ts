// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The owner has one browser tab. A case that opens several requests' reviews before deciding any of them gets each
// decision taken on its own request's review page, and the redirect that answers it.
//
// Protected risk: a second review opened on the same tab replaces the first, so deciding the first approves the second.
// Its code is then redeemed with the first request's verifier, and the grants a case judges are not the ones it asked for.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { AuthorizationJourney } from "../src/harness/journey/authorization-journey.ts";
import { browserInstalled, runFor, SOURCE, standIn } from "./fixtures/kit-stand-in.ts";

describe("decisions the owner takes on reviews opened together", () => {
  it("each go to their own request, and each gets its own redirect", { skip: !browserInstalled }, async () => {
    const product = await standIn();
    const journey = await AuthorizationJourney.open(runFor(product.origin));
    try {
      const { id, redirectUri } = journey.client();
      const location = (state: string) =>
        `${product.origin}/authorize?${new URLSearchParams({
          client_id: id,
          redirect_uri: redirectUri,
          response_type: "code",
          state,
          authorization_details: JSON.stringify([{ type: "https://pdpp.dev/data-access", source: { id: SOURCE }, streams: [{ name: "notes", fields: ["id"] }] }]),
        })}`;
      const open = (state: string) => journey.openReview(location(state), undefined, { state, redirectUri });
      const first = await open("first");
      const second = await open("second");
      assert.equal(first.outcome.kind, "awaiting-decision");
      assert.equal(second.outcome.kind, "awaiting-decision");
      const decidedFirst = await journey.decideOpenReview("approve", first);
      const decidedSecond = await journey.decideOpenReview("deny", second);
      assert.equal(decidedFirst.arrival?.get("state"), "first");
      assert.equal(decidedFirst.arrival?.get("code"), "code-1");
      assert.equal(decidedSecond.arrival?.get("state"), "second");
      assert.equal(decidedSecond.arrival?.get("error"), "access_denied");
      for (const [receipt, state] of [[decidedFirst, "first"], [decidedSecond, "second"]] as const) {
        assert.ok(receipt.arrivalUrl);
        const actual = new URL(receipt.arrivalUrl);
        assert.equal(`${actual.origin}${actual.pathname}`, redirectUri);
        assert.deepEqual(actual.searchParams.getAll("state"), [state]);
      }
    } finally {
      await journey.close();
      await product.close();
    }
  });
});
