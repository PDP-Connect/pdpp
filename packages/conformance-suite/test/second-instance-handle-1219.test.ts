import assert from "node:assert/strict";
import { test } from "node:test";
import type { AuthorizationFamily } from "../src/harness/families/authorization.ts";
import { secondInstanceHandle } from "../src/tests/authorization-family-grants.ts";

const bare = { client: { id: "c" }, controls: {} } as unknown as AuthorizationFamily;

test("without a second-instance control no handle is named", async () => {
  assert.equal(await secondInstanceHandle(bare, "s", ["id"], "own"), undefined);
});

test("without the ordinary grant's own handle no handle is named", async () => {
  const family = { ...bare, controls: { setSecondInstance: async () => ["a", "b"] } } as unknown as AuthorizationFamily;
  assert.equal(await secondInstanceHandle(family, "s", ["id"], undefined), undefined);
});

test("a control that fails names no handle, and the case keeps its not-run reason", async () => {
  const family = {
    ...bare,
    controls: {
      setSecondInstance: async () => {
        throw new Error("no route");
      },
    },
  } as unknown as AuthorizationFamily;
  assert.equal(await secondInstanceHandle(family, "s", ["id"], "own"), undefined);
});
