import assert from "node:assert/strict";
import { test } from "node:test";
import { sessionOfPage, type PushedOwner } from "../src/harness/families/flip-auth-pushed-approval.ts";
import type { KitRun } from "../src/harness/kit/kit-config.ts";

const run = { bases: { as: "http://as.test", rs: "http://as.test" }, parameters: { addresses: { reviewEntry: "http://as.test/review/{sessionId}/x" } } } as unknown as KitRun;
const ownerOf = (answers: readonly (readonly string[])[]): { owner: PushedOwner; calls: () => number } => {
  let n = 0;
  const owner = { pageAddresses: async () => answers[Math.min(n++, answers.length - 1)] } as unknown as PushedOwner;
  return { owner, calls: () => n };
};

test("a page that reads its review a moment later is found when the caller is patient", async () => {
  const { owner } = ownerOf([[], [], ["http://as.test/review/s9/x"]]);
  assert.equal(await sessionOfPage(run, owner, "http://as.test/pdpp/authorize", 5000), "s9");
});

test("without patience the first look is the only look", async () => {
  const { owner, calls } = ownerOf([[], ["http://as.test/review/s9/x"]]);
  assert.equal(await sessionOfPage(run, owner, "http://as.test/pdpp/authorize"), undefined);
  assert.equal(calls(), 1);
});
