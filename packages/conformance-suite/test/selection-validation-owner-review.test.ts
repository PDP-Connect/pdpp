// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

/** biome-ignore-all lint/suspicious/useAwait: The scripted fixture implements async fixture contracts. */

// A target that keeps declaration checks private (no public capability claim) has these AS-2 cases decided on the
// owner-review path: the request is followed through the selection fixture into review, and the product's own review
// or refusal answers. A route into review that is absent stays Not run.

import assert from "node:assert/strict";
import { it } from "node:test";
import type { SelectionOutcome, TargetAdapter } from "../src/harness/adapter.ts";
import { makeContext, runCase } from "../src/harness/runner.ts";
import type {
  OwnerSelection,
  OwnerSelectionResult,
  SelectionDecision,
  SelectionFixture,
} from "../src/harness/selection-fixture.ts";
import { SELECTION_FIXTURE as FIXTURE } from "../src/harness/selection-fixture.ts";
import { SelfTestAdapter } from "../src/targets/self-test-adapter.ts";
import { SELECTION_VALIDATION_CASES } from "../src/tests/selection-validation.ts";
import { legacyDetail } from "./legacy-outcome-kit.ts";

const PAR: SelectionOutcome = { status: 201, body: { request_uri: "urn:synthetic:review" } };
const REFUSED = (errorCode: string): SelectionOutcome => ({ status: 400, errorCode });
const GRANTED: SelectionDecision = {
  outcome: { status: 200 },
  issuance: [{ phase: "approved", grant: { grant_id: "grant-1" } }],
};
const NO_GRANT: SelectionDecision = { outcome: { status: 400, errorCode: "access_denied" } };

type Details = readonly unknown[];
interface Streamed {
  readonly fields: readonly string[];
  readonly name: string;
  readonly time_range?: unknown;
}
const streamsOf = (details: Details): readonly Streamed[] =>
  (details as readonly { streams: readonly Streamed[] }[]).flatMap((entry) => entry.streams);

/** What the scripted target does with one request, by its first stream. */
type Behaviour =
  | { readonly entry: SelectionOutcome }
  | { readonly review: SelectionDecision | null }
  | { readonly refusalInReview: SelectionDecision }
  | { readonly noChoose: true }
  | { readonly chooseReturnsNull: true };

function stubFixture(behave: (stream: Streamed) => Behaviour): { fixture: SelectionFixture; seen: Streamed[] } {
  const seen: Streamed[] = [];
  const fixture = {
    clientId: "client",
    instanceId: "instance",
    submit: async (details: Details) => {
      const [stream] = streamsOf(details);
      assert.ok(stream);
      seen.push(stream);
      const how = behave(stream);
      if ("entry" in how) {
        return { outcome: how.entry };
      }
      if ("noChoose" in how) {
        return { outcome: PAR };
      }
      return {
        outcome: PAR,
        choose: async (_choice: OwnerSelection): Promise<OwnerSelectionResult | null> => {
          if ("chooseReturnsNull" in how) {
            return null;
          }
          if ("refusalInReview" in how) {
            return { refusal: how.refusalInReview };
          }
          return { review: { approve: async () => how.review } } as unknown as OwnerSelectionResult;
        },
      };
    },
  } as unknown as SelectionFixture;
  return { fixture, seen };
}

async function run(caseId: string, fixture: SelectionFixture | null) {
  const found = SELECTION_VALIDATION_CASES.find((candidate) => candidate.caseId === caseId);
  assert.ok(found, caseId);
  const adapter: TargetAdapter = new SelfTestAdapter();
  Object.assign(adapter, { selectionCapabilitiesArePublic: undefined });
  adapter.selectionFixture = async () => fixture;
  return runCase(found, makeContext(adapter, []));
}

const DECLARED = "AS-2/declared-field-accepted";
const NO_TIME = "AS-2/time-range-without-consent-time-field-refused";
const CURSOR_ONLY = "AS-2/time-range-refused-where-only-a-cursor-field-is-declared";
const reaches = { review: NO_GRANT } as const;

// ---- declared-field-accepted

it("declared field: a request naming it reaches review beside a matched control, so it passes", async () => {
  const { fixture, seen } = stubFixture(() => reaches);
  const result = await run(DECLARED, fixture);
  assert.equal(result.outcome, "pass", legacyDetail(result));
  assert.deepEqual(
    seen.map((s) => s.fields),
    [[FIXTURE.floor], [FIXTURE.floor, FIXTURE.minimum]]
  );
});

it("declared field: a refusal attributable to the field (the control reached review) fails", async () => {
  const { fixture } = stubFixture((s) =>
    s.fields.includes(FIXTURE.minimum) ? { entry: REFUSED("invalid_authorization_details") } : reaches
  );
  const result = await run(DECLARED, fixture);
  assert.equal(result.outcome, "fail", legacyDetail(result));
});

it("declared field: a refusal in review also fails when the control reached review", async () => {
  const { fixture } = stubFixture((s) =>
    s.fields.includes(FIXTURE.minimum) ? { refusalInReview: NO_GRANT } : reaches
  );
  const result = await run(DECLARED, fixture);
  assert.equal(result.outcome, "fail", legacyDetail(result));
});

it("declared field: a refused control decides nothing, so the case is Not run", async () => {
  const { fixture } = stubFixture(() => ({ entry: REFUSED("invalid_authorization_details") }));
  const result = await run(DECLARED, fixture);
  assert.equal(result.outcome, "not-run", legacyDetail(result));
});

it("declared field: a choose step that returns nothing stays Not run, not inconclusive", async () => {
  const { fixture } = stubFixture(() => ({ chooseReturnsNull: true }));
  assert.equal((await run(DECLARED, fixture)).outcome, "not-run");
});

// ---- time-range cases

it("time range: refused in review before any grant passes, beside controls that reached review", async () => {
  const { fixture, seen } = stubFixture((s) =>
    s.time_range && s.name === FIXTURE.optional ? { review: NO_GRANT } : reaches
  );
  const result = await run(NO_TIME, fixture);
  assert.equal(result.outcome, "pass", legacyDetail(result));
  assert.equal(seen.length, 3);
  const [, , tested] = seen;
  assert.equal(tested?.name, FIXTURE.optional);
  assert.ok(tested?.time_range);
});

it("time range: a refusal at entry as invalid_authorization_details passes", async () => {
  const { fixture } = stubFixture((s) =>
    s.name === FIXTURE.optional && s.time_range ? { entry: REFUSED("invalid_authorization_details") } : reaches
  );
  assert.equal((await run(NO_TIME, fixture)).outcome, "pass");
});

it("time range: approval in review that issues a grant fails", async () => {
  const { fixture } = stubFixture((s) => (s.name === FIXTURE.optional && s.time_range ? { review: GRANTED } : reaches));
  const result = await run(NO_TIME, fixture);
  assert.equal(result.outcome, "fail", legacyDetail(result));
});

it("time range: a refusal with another error code fails as misclassified", async () => {
  const { fixture } = stubFixture((s) =>
    s.name === FIXTURE.optional && s.time_range ? { entry: REFUSED("invalid_request") } : reaches
  );
  assert.equal((await run(NO_TIME, fixture)).outcome, "fail");
});

it("time range: a valid time_range control that is refused leaves the case Not run", async () => {
  const { fixture } = stubFixture((s) =>
    s.name === FIXTURE.stream ? { entry: REFUSED("invalid_authorization_details") } : reaches
  );
  assert.equal((await run(NO_TIME, fixture)).outcome, "not-run");
});

it("time range: no route into owner review stays Not run", async () => {
  const { fixture } = stubFixture(() => ({ noChoose: true }));
  assert.equal((await run(NO_TIME, fixture)).outcome, "not-run");
});

it("time range: no selection fixture stays Not run", async () => {
  assert.equal((await run(NO_TIME, null)).outcome, "not-run");
});

it("cursor-only time range: no cursor-only stream in the selection fixture stays Not run", async () => {
  const { fixture, seen } = stubFixture(() => reaches);
  const result = await run(CURSOR_ONLY, fixture);
  assert.equal(result.outcome, "not-run", legacyDetail(result));
  assert.equal(seen.length, 0);
});
