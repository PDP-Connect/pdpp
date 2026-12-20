// A signed item is accepted only for what actually ran: the launcher's `prepare` reports the commits it built, and they
// must equal the kit's pins. The item's subject also always covers the declaration file and every listed component.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { builtFromPrepare, builtProblem } from "../src/run/built-pins.ts";
import { checkStatementItems, subjectDigest3 } from "../src/run/flip-decl-statements.ts";

const A = "a".repeat(40);
const B = "b".repeat(40);
const C = "c".repeat(40);
const pins = { product: A, components: { store: B } };
const subject = { party: { id: "party-one" }, pins, declarationSha256: "d".repeat(64) };
const item = {
  kind: "declaration",
  feature: "views",
  answer: false,
  evidence: "none",
  core: "x",
  testIds: ["t1"],
  signer: "signer-one",
  issuedAt: "2026-01-01T00:00:00Z",
  expiresAt: "2999-01-01T00:00:00Z",
  subjectSha256: subjectDigest3(subject),
  signature: "AA==",
};
const check = (built: unknown, over: Record<string, unknown> = {}) =>
  checkStatementItems({ items: [item], now: new Date("2026-06-01T00:00:00Z"), subject: { ...subject, ...over } as never, testRecords: {} as never, trustRoot: {}, built: built as never });

describe("the commits a launcher built", () => {
  it("are read from the last line `prepare` printed", () => {
    assert.deepEqual(builtFromPrepare(`building\n${JSON.stringify({ built: { product: A, components: { store: B } } })}\n`), { built: { product: A, components: { store: B } } });
  });

  it("are a problem when prepare printed none (no input)", () => {
    assert.match(String(builtFromPrepare("done\n").problem), /did not report/u);
    assert.match(String(builtProblem(undefined, pins)), /did not report/u);
  });

  it("match the pins when product and every listed component agree", () => {
    assert.equal(builtProblem({ product: A, components: { store: B } }, pins), undefined);
  });

  it("are a problem when the product built is another commit (broken twin)", () => {
    assert.match(String(builtProblem({ product: C, components: { store: B } }, pins)), /built product .* not the pinned/u);
  });

  it("are a problem when a listed component is missing or another commit", () => {
    assert.match(String(builtProblem({ product: A }, pins)), /component store/u);
    assert.match(String(builtProblem({ product: A, components: { store: C } }, pins)), /component store/u);
  });
});

describe("a signed item against what ran", () => {
  it("is refused when the launcher built another product commit", () => {
    const { closed, refused } = check({ product: C, components: { store: B } });
    assert.deepEqual(closed, {});
    assert.match(refused[0]?.reason ?? "", /built product/u);
  });

  it("is refused when no built commit was reported (no input)", () => {
    assert.match(check(undefined).refused[0]?.reason ?? "", /did not report/u);
  });

  it("passes the built check when the commits match, and is then judged on its signer", () => {
    assert.match(check({ product: A, components: { store: B } }).refused[0]?.reason ?? "", /signer is not trusted/u);
  });

  it("is refused when the subject has no declaration digest", () => {
    assert.match(check({ product: A, components: { store: B } }, { declarationSha256: undefined }).refused[0]?.reason ?? "", /declaration digest/u);
  });
});
