// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { needed } from "../harness/case-stop.ts";
import { RESOURCE_PROBE_HEADER } from "../harness/families/resources.ts";
import { reason } from "../report/verdict.ts";
import {
  clientInstanceQuery,
  dataOf,
  decodedListReply,
  defineCase,
  grantOf,
  Observation,
  object,
  resourceDecision,
} from "./resource-family-kit.ts";

const KEYS = ["Probe-Key", "probe-key", "probe-é", "probe-e\u0301"];

export const storedRecordKeys = defineCase("record-keys-used-exactly-as-stored", ["4.6-5b"], async (family) => {
  const { instances, streams } = family.fixture.cast;
  const write = needed(
    family.controls?.write,
    reason.control("resources.controls.write", "A control that seeds primary-key spellings independently of reads")
  );
  const path = `/streams/${encodeURIComponent(streams.primary)}/records`;
  const headers = { [RESOURCE_PROBE_HEADER]: "stored-keys" };
  const seen = new Observation("Case-distinct and Unicode-distinct stored record keys", true);
  const seeded: string[] = [];
  try {
    for (const id of KEYS) {
      // biome-ignore lint/performance/noAwaitInLoops: arrange the independent store writes in fixture order.
      await write({
        kind: "upsert",
        id,
        stream: streams.primary,
        instanceId: instances.first,
        data: { id, title: id },
      });
      seeded.push(id);
    }
    const grant = await grantOf(family, [
      { name: streams.primary, fields: ["id", "title"], instanceIds: [instances.first], resources: KEYS },
    ]);
    const { token } = grant;
    const list = await seen.get(family, path, { token, headers });
    const matchesStoredKey = (row: Record<string, unknown>, id: string) =>
      row.id === id && object(row.data).id === id && object(row.data).title === id;
    const rows = dataOf(list);
    seen.expectDecision(
      resourceDecision(
        list,
        () => KEYS.every((id) => rows.some((row) => matchesStoredKey(row, id))),
        "a decoded key list",
        decodedListReply(list)
      ),
      "The list preserved each case-distinct and Unicode-distinct seeded key.",
      "The list was missing a stored key or changed its spelling."
    );
    for (const id of KEYS) {
      // biome-ignore lint/performance/noAwaitInLoops: record the reads in fixture order.
      const reply = await seen.get(family, `${path}/${encodeURIComponent(id)}`, {
        token,
        headers,
        // Client queries name the grant's handle (Core 1429), which a pairwise server serves apart from the cast id.
        query: clientInstanceQuery(family, grant, instances.first),
      });
      const body = object(reply.json);
      seen.expectDecision(
        resourceDecision(
          reply,
          () => matchesStoredKey(body, id),
          "a decoded single-record reply",
          body.object === "record"
        ),
        "The single-record read preserved the requested seeded key.",
        "The single-record read omitted or changed the stored key."
      );
    }
    return seen.outcome();
  } finally {
    for (const id of seeded) {
      // biome-ignore lint/performance/noAwaitInLoops: remove the records that were seeded.
      await write({ kind: "remove", id, stream: streams.primary, instanceId: instances.first });
    }
  }
});
