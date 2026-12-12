// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Read cases of the resources family: an observed failure survives a missing write control, and a control passes only on the record it should carry.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { ResourcesFamily } from "../src/harness/families/resources.ts";
import { runFamilyAssertions } from "../src/harness/runner.ts";
import { collapsedFamilyCase } from "./family-collapse.ts";
import type { Answer } from "./fixtures/edit-proxy.ts";
import { beginsSync, behind, byId, json, parsed, rowsOf, sinceOf } from "./fixtures/resource-front.ts";
import { legacyOutcomeName } from "./legacy-outcome-kit.ts";

const RECORD_READ = /\/records\/[^/]+$/u;
const VALID_RECORDS = ["m1", "d1"];
const GRANT_HANDLES = /not one of the grant's handles/u;
const withoutWrite = ({ controls: _controls, ...rest }: ResourcesFamily): ResourcesFamily => rest;

// ---- RS-23a

const WRONG_HANDLE = (answer: Answer): Answer => {
  const body = parsed(answer);
  return Array.isArray(body.data)
    ? json(answer, {
        ...body,
        data: rowsOf(body).map((row) => (row.deleted === true ? row : { ...row, instance_id: "someone-elses-handle" })),
      })
    : answer;
};

test("RS-23a keeps the failure it saw on the list when the store offers no write control", async () => {
  await behind(
    { edit: (exchange, answer) => (sinceOf(exchange) === null ? WRONG_HANDLE(answer) : answer) },
    async (family) => {
      const result = await collapsedFamilyCase(byId("RS-23a"), { families: { resources: withoutWrite(family) } });
      assert.equal(result.outcome, "fail", JSON.stringify(result));
    }
  );
});

test("RS-23a without a write control and without a failure is still not verified", async () => {
  await behind({}, async (family) => {
    const result = await collapsedFamilyCase(byId("RS-23a"), { families: { resources: withoutWrite(family) } });
    assert.equal(legacyOutcomeName(result.outcome), "not-verified", JSON.stringify(result));
  });
});

test("RS-23a judges the handles on the first sync page even when it carries no resume token", async () => {
  await behind(
    {
      edit: (exchange, answer) => {
        if (!beginsSync(exchange)) {
          return answer;
        }
        const { next_changes_since: _token, ...rest } = parsed(WRONG_HANDLE(answer));
        return json(answer, rest);
      },
    },
    async (family) => {
      const result = await collapsedFamilyCase(byId("RS-23a"), { families: { resources: family } });
      assert.equal(result.outcome, "fail", JSON.stringify(result));
      assert.match(JSON.stringify(result), GRANT_HANDLES);
    }
  );
});

test("RS-22c does not take an inert 200 for the control that a valid record is readable", async () => {
  await behind(
    {
      answer: (exchange) =>
        RECORD_READ.test(exchange.url.pathname) && VALID_RECORDS.some((id) => exchange.url.pathname.endsWith(`/${id}`))
          ? { status: 200, headers: { "content-type": "text/html" }, body: "<html>ok</html>" }
          : undefined,
    },
    async (family) => {
      const results = await runFamilyAssertions(byId("RS-22c"), { families: { resources: family } });
      const outcomeOf = (id: string) => results.find(({ caseId }) => caseId.endsWith(`@${id}`))?.outcome;
      // The valid record that was not served fails the comparison record; the exclusions it could not be set beside
      // are left Not verified, never passed on a refusal alone.
      assert.equal(outcomeOf("RS-22a"), "fail", JSON.stringify(results));
      assert.equal(legacyOutcomeName(outcomeOf("RS-22c")), "not-verified", JSON.stringify(results));
      assert.equal(legacyOutcomeName(outcomeOf("RS-22b")), "not-verified", JSON.stringify(results));
    }
  );
});

test("RS-2a fails an unstructured excluded-record 404 after a valid narrow grant", async () => {
  await behind(
    {
      edit: (exchange, answer) =>
        RECORD_READ.test(exchange.url.pathname) && answer.status === 404 ? { ...answer, body: "" } : answer,
    },
    async (family) => {
      const result = await collapsedFamilyCase(byId("RS-2a"), { families: { resources: family } });
      assert.equal(result.outcome, "fail", JSON.stringify(result));
    }
  );
});

test("RS-2a keeps a decoded failure even if the subsequent independent control cannot be granted", async () => {
  await behind(
    {
      edit: (exchange, answer) =>
        exchange.url.pathname.includes("/records") && answer.status === 403
          ? json({ ...answer, status: 200 }, { object: "list", data: [], has_more: false })
          : answer,
    },
    async (family) => {
      let grants = 0;
      const guarded: ResourcesFamily = {
        ...family,
        grant: (selection) => {
          grants += 1;
          if (grants > 1) {
            throw new Error("fixture independently lacks the second approved grant");
          }
          return family.grant(selection);
        },
      };
      const result = await collapsedFamilyCase(byId("RS-2a"), { families: { resources: guarded } });
      assert.equal(result.outcome, "fail", JSON.stringify(result));
    }
  );
});
