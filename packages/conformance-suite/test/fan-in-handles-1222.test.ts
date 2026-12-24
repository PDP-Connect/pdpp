import assert from "node:assert/strict";
import test from "node:test";
import { fanInHandles } from "../src/harness/journey/authorization-journey.ts";

const stream = (name: string, instanceIds: string[]) => ({ name, fields: ["id"], instanceIds });
const granted = (...rows: [string, string[]][]) => ({ issuedGrant: { streams: rows.map(([name, instance_ids]) => ({ name, instance_ids })) } });
const ONE = { "owner-1": "app-1", "owner-2": "app-2", "owner-3": "app-3" } as Record<string, string>;
const learner = (answers: Record<string, string | undefined> = ONE) => {
  const asked: string[] = [];
  const learn = (_: unknown, instance: string) => {
    asked.push(instance);
    return Promise.resolve(answers[instance]);
  };
  return { asked, learn };
};

test("a grant of two instances in the product's own order is read by handle, not by position", async () => {
  const { asked, learn } = learner();
  const got = await fanInHandles([stream("notes", ["owner-1", "owner-2"])], granted(["notes", ["app-2", "app-1"]]), learn);
  assert.deepEqual(got, { "owner-1": "app-1", "owner-2": "app-2" });
  assert.deepEqual(asked, ["owner-1"], "the last handle needs no grant of its own");
});

test("a second stream of the same instances asks for nothing more", async () => {
  const { asked, learn } = learner();
  await fanInHandles([stream("notes", ["owner-1", "owner-2"]), stream("tags", ["owner-2", "owner-1"])], granted(["notes", ["app-2", "app-1"]], ["tags", ["app-1", "app-2"]]), learn);
  assert.deepEqual(asked, ["owner-1"]);
});

test("a product that grants the requested handles is not asked for another grant", async () => {
  const { asked, learn } = learner();
  assert.deepEqual(await fanInHandles([stream("notes", ["owner-1", "owner-2"])], granted(["notes", ["owner-2", "owner-1"]]), learn), {});
  assert.deepEqual(asked, []);
});

test("a handle the grant does not list, an unanswered one, or a different number of handles names nothing", async () => {
  const selection = [stream("notes", ["owner-1", "owner-2"])];
  assert.deepEqual(await fanInHandles(selection, granted(["notes", ["app-8", "app-9"]]), learner().learn), {});
  assert.deepEqual(await fanInHandles(selection, granted(["notes", ["app-1", "app-2"]]), learner({}).learn), {});
  assert.deepEqual(await fanInHandles(selection, granted(["notes", ["app-1"]]), learner().learn), {});
});
