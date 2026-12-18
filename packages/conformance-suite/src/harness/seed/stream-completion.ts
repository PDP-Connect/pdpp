// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Collection-completeness of one stream of the fixture source, through the kit's `fault` verb (adapter contract section
// 4.12, names `stream-completeness` and `stream-complete`). The kit reads the product's own store read-only, from outside
// the product, because the product serves no route that reads a completion receipt back; and it records an empty stream
// complete through the product's owner route. Each read is named as an isolated control with the raw value it read. A kit
// that does not offer the verb, or a verb that fails, gives null and the case that needs it stays not-run.

import { CaseChannelError, type CaseChannelClient } from "../case-channel-client.ts";
import type { SelectionFixture } from "../selection-fixture.ts";

export const STREAM_COMPLETENESS_CONTROL = "isolated control: the stream's completion receipt read from the product's store by the kit (read-only; no product read route)";

type Members = Pick<SelectionFixture, "readStreamCompleteness" | "streamCompletenessReads" | "recordStreamComplete">;

const asObject = (value: string): Record<string, unknown> | null => {
  try {
    const parsed: unknown = JSON.parse(value);
    return parsed !== null && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
};

/** The three fixture members, or none when the kit's launcher does not offer the `fault` verb. */
export async function streamCompletionFromChannel(channel: CaseChannelClient | undefined, fixture: { readonly source: string; readonly instance: string }): Promise<Members> {
  if (channel === undefined || !(await channel.abilities().catch(() => undefined))?.fault) return {};
  const reads: string[] = [];
  const ask = async (name: string, stream: string): Promise<Record<string, unknown> | null> => {
    try {
      return asObject(await channel.fault(name, JSON.stringify({ ...fixture, stream })));
    } catch (error) {
      if (error instanceof CaseChannelError) return null;
      throw error;
    }
  };
  return {
    readStreamCompleteness: async (stream) => {
      const answer = await ask("stream-completeness", stream);
      const state = answer?.state;
      if (state !== "complete" && state !== "not-complete") return null;
      reads.push(`${STREAM_COMPLETENESS_CONTROL}: ${stream} read ${typeof answer?.read === "string" ? answer.read : state}`);
      return state;
    },
    streamCompletenessReads: () => [...reads],
    recordStreamComplete: async (stream) => {
      const liveCount = (await ask("stream-complete", stream))?.liveCount;
      return typeof liveCount === "number" ? { liveCount } : null;
    },
  };
}
