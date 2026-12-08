// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { describeResourceExchange } from "../harness/families/resources.ts";
import { isNonDecision, requestCore } from "../harness/http.ts";
import { SELECTION_FIXTURE as FIXTURE } from "../harness/selection-fixture.ts";
import { issue } from "./authorization-family-grants.ts";
import { defineAuthorizationCase, selection } from "./authorization-family-support.ts";
import {
  dataOf,
  decodedListReply,
  input,
  matchesResourceError,
  Observation,
  object,
  rows,
} from "./resource-family-kit.ts";

export const CLIENT_VIEW_CASE = defineAuthorizationCase(
  ["AS-13c"],
  "client-read-refuses-current-view",
  async (family) => {
    const missing = "A companion Resource Server that trusts the assessed issuer and serves a published current view";
    const open = input(family.openClientView, missing);
    const peer = input(await open().catch(() => undefined), missing);
    try {
      const stream = `/streams/${encodeURIComponent(FIXTURE.stream)}`;
      const owner = await requestCore(peer.queryBase, `${peer.queryBase}${stream}`, { token: peer.ownerToken });
      const meta = object(owner.json);
      input(
        owner.status === 200 &&
          meta.name === FIXTURE.stream &&
          rows(meta.views)
            .map(object)
            .some(({ id, fields }) => id === peer.view && rows(fields).length > 0),
        "An ordinary owner metadata reply identifying the valid, current named view"
      );
      const issued = await issue(family, selection());
      const token = input(
        issued.issued && typeof issued.body.access_token === "string" && issued.body.access_token,
        "A usable client credential issued by the assessed authorization server"
      );
      const url = `${peer.queryBase}${stream}/records`;
      const baseline = await requestCore(peer.queryBase, url, { token });
      input(
        decodedListReply(baseline) && dataOf(baseline).length > 0,
        "A successful ordinary resource read using the assessed issuer's exact client token"
      );
      const reply = await requestCore(peer.queryBase, url, { token, query: { view: peer.view } });
      input(!isNonDecision(reply.status), "The companion resource server's observed decision on the query-time view");
      const seen = new Observation("Companion resource read under an ordinary OAuth client grant", true);
      for (const exchange of [owner, baseline, reply]) {
        seen.cite(describeResourceExchange(exchange));
      }
      seen.expect(
        matchesResourceError(reply, "invalid_request") && !Object.hasOwn(object(reply.json), "data"),
        "The same client grant that read records normally was refused when it requested the published current view.",
        "The companion resource server did not reject the client's query-time view under the issued grant."
      );
      return seen.sampledOutcome(
        "AS-13c/authorization-family-client-read-refuses-current-view",
        "The same issued credential made an ordinary record list and a record list requesting an owner-visible current view."
      );
    } finally {
      await peer.close();
    }
  }
);
