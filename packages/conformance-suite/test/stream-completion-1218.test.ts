// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
import assert from "node:assert/strict";
import { test } from "node:test";
import { CaseChannelError, type CaseChannelClient } from "../src/harness/case-channel-client.ts";
import { streamCompletionFromChannel } from "../src/harness/seed/stream-completion.ts";

const channel = (fault: boolean, answer: (name: string, arg?: string) => string): CaseChannelClient =>
  ({ abilities: async () => ({ fault }), fault: async (name: string, arg?: string) => answer(name, arg) }) as unknown as CaseChannelClient;
const fixture = { source: "s", instance: "i" };

test("a launcher without the fault verb gives no members", async () => {
  assert.deepEqual(await streamCompletionFromChannel(channel(false, () => ""), fixture), {});
  assert.deepEqual(await streamCompletionFromChannel(undefined, fixture), {});
});

test("reads and records go through the closed fault names and each read is named", async () => {
  const seen: string[] = [];
  const members = await streamCompletionFromChannel(
    channel(true, (name, arg) => {
      seen.push(`${name} ${arg}`);
      return name === "stream-complete" ? '{"liveCount":0}' : '{"state":"complete","read":"row"}';
    }),
    fixture,
  );
  assert.equal(await members.readStreamCompleteness?.("empty"), "complete");
  assert.deepEqual(await members.recordStreamComplete?.("empty"), { liveCount: 0 });
  assert.equal(members.streamCompletenessReads?.().length, 1);
  assert.match(members.streamCompletenessReads?.()[0] ?? "", /isolated control.*empty read row/u);
  assert.deepEqual(seen, ['stream-completeness {"source":"s","instance":"i","stream":"empty"}', 'stream-complete {"source":"s","instance":"i","stream":"empty"}']);
});

test("a refused or unreadable answer is null, never a guess", async () => {
  const refuse = await streamCompletionFromChannel(channel(true, () => { throw new CaseChannelError("fault", 409, "not offered"); }), fixture);
  assert.equal(await refuse.readStreamCompleteness?.("empty"), null);
  assert.equal(await refuse.recordStreamComplete?.("empty"), null);
  const odd = await streamCompletionFromChannel(channel(true, () => '{"state":"maybe"}'), fixture);
  assert.equal(await odd.readStreamCompleteness?.("empty"), null);
});
