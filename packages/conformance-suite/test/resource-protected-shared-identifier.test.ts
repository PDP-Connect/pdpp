// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { startResourceStandIn } from "../src/harness/standins/resources.ts";
import { PROTECTED_SOURCES_CASE } from "../src/tests/resource-protected-sources.ts";
import { behind, json, parsed } from "./fixtures/resource-front.ts";
import { runLegacyFamilyAssertions } from "./legacy-outcome-kit.ts";

const CONNECTORS = ["urn:example:connector:a", "urn:example:connector:b"] as const;
const OTHER_RESOURCE = "https://other.example/records";

for (const [name, listed, sourceIds, outcome, requests] of [
  ["passes for one exact resource identifier", undefined, CONNECTORS, "pass", 1],
  ["fails when the document lists another identifier", OTHER_RESOURCE, CONNECTORS, "fail", 1],
  ["does not infer several sources from a repeated identifier", undefined, [CONNECTORS[0], CONNECTORS[0]], "not-verified", 0],
] as const) {
  test(name, async () => {
    let metadataReads = 0;
    await behind(
      (peer) => ({
        edit: ({ url }, answer) => {
          if (url.pathname !== "/.well-known/oauth-protected-resource") {
            return answer;
          }
          metadataReads += 1;
          return json(answer, {
            ...parsed(answer),
            // The document uses this URL as an issuer, not as a listed resource.
            authorization_servers: [OTHER_RESOURCE],
            ...(listed ? { resources: [peer.resource, listed] } : {}),
          });
        },
      }),
      async (family) => {
        const resources = { ...family, oneResourceConnectorSourceIds: sourceIds };
        const results = await runLegacyFamilyAssertions(PROTECTED_SOURCES_CASE, { families: { resources } });
        assert.equal(results.find(({ caseId }) => caseId.endsWith("@8.L2038b"))?.outcome, outcome);
        assert.equal(metadataReads, requests);
      }
    );
  });
}

test("distinct resource identifiers still use the independently authorized sources", async (t) => {
  const first = await startResourceStandIn(undefined, undefined, { sourceId: CONNECTORS[0] });
  t.after(() => first.close());
  const second = await startResourceStandIn(undefined, undefined, { sourceId: CONNECTORS[1] });
  t.after(() => second.close());
  let opened = 0;
  const resources = {
    ...first,
    openProtectedSources: async () => {
      opened += 1;
      return { sources: [first, second], close: async () => undefined };
    },
  };
  const results = await runLegacyFamilyAssertions(PROTECTED_SOURCES_CASE, { families: { resources } });
  assert.equal(opened, 1);
  assert.equal(results.find(({ caseId }) => caseId.endsWith("@8.L2038b"))?.outcome, "pass");
});
