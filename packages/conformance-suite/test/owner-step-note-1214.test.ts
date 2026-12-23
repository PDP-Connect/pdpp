// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

// A record that rests on an owner choice the owner's surface does not offer says, in the report evidence and in plain
// words, how that choice reached the product, whether the review answered or the product refused it.

import assert from "node:assert/strict";
import { test } from "node:test";
import { withOwnerStepNotes } from "../src/tests/authorization-family-grants.ts";

const NOTE = "The owner's choice was sent to the deployment's own endpoint because its page does not offer it.";

const family = (note: (location: string) => string | undefined, refuseSecond = false) => {
  let asked = 0;
  return {
    review: async (location: string) => {
      asked += 1;
      if (refuseSecond && asked === 2) throw new Error("the product refused the review");
      return { location } as never;
    },
    ownerStepNote: note,
  } as never;
};

const pass = { outcome: "pass", evidence: [{ source: "s", observation: "o" }] } as const;

test("each record with evidence carries the note when a review was made by the deployment's own endpoint", async () => {
  const run = withOwnerStepNotes(async (f) => {
    await f.review?.("loc-1");
    return { byRecord: { a: pass, b: { outcome: "not-run", reason: { code: "x", text: "y" } } } } as never;
  });
  const result = (await run(family((l) => (l === "loc-1" ? NOTE : undefined)), undefined as never)) as unknown as { byRecord: Record<string, { evidence?: { source: string; observation: string }[] }> };
  assert.deepEqual(result.byRecord.a?.evidence?.at(-1), { source: "How the owner's choice reached the product", observation: NOTE });
  assert.equal(result.byRecord.b?.evidence, undefined);
});

test("a review the product refused still counts, and a choice the page carried adds nothing", async () => {
  const refused = withOwnerStepNotes(async (f) => {
    await f.review?.("loc-1");
    await f.review?.("loc-2").catch(() => undefined);
    return pass as never;
  });
  const noted = (await refused(family((l) => (l === "loc-2" ? NOTE : undefined), true), undefined as never)) as unknown as { evidence: { observation: string }[] };
  assert.equal(noted.evidence.at(-1)?.observation, NOTE);
  const plain = (await refused(family(() => undefined), undefined as never)) as unknown as { evidence: unknown[] };
  assert.equal(plain.evidence.length, 1);
});

test("the wrapped review is given every argument, the expected callback included", async () => {
  const given: unknown[][] = [];
  const run = withOwnerStepNotes(async (f) => {
    await (f.review as unknown as (...args: unknown[]) => Promise<unknown>)("loc-1", undefined, { state: "s", redirectUri: "https://client.invalid/callback" });
    return pass as never;
  });
  await run({ review: async (...args: unknown[]) => void given.push(args) } as never, undefined as never);
  assert.deepEqual(given, [["loc-1", undefined, { state: "s", redirectUri: "https://client.invalid/callback" }]]);
});
