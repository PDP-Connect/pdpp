import assert from "node:assert/strict";
import { test } from "node:test";
import { clientBindingEntries } from "../src/tests/token-family.ts";

test("server binding evidence is tied to the exact source and one server instance per handle", () => {
  const grant = { source: { id: "fixture-source" }, streams: [
    { name: "one", instance_ids: ["fixture-handle"] }, { name: "two", instance_ids: ["fixture-handle"] },
  ] };
  const row = { source_id: "fixture-source", instance_id: "fixture-handle", rs_instance: "fixture-server" };
  const assess = (variants: readonly object[]) => clientBindingEntries("fixture", true, { pdpp_instance_bindings: variants }, grant).outcome;
  assert.equal(assess([{ ...row, stream: "one" }, { ...row, stream: "two" }]), "pass");
  assert.equal(assess([{ ...row, stream: "one", source_id: "foreign" }, { ...row, stream: "two" }]), "fail");
  assert.equal(assess([{ ...row, stream: "one" }, { ...row, stream: "two", rs_instance: "different" }]), "fail");
});
