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
  servedHandle,
} from "./resource-family-kit.ts";

export const LONG_RECORD_KEY = `long-probe-${"a".repeat(110)}`;
export const ENCODED_RECORD_KEY = "probe key é";
/** Holds the three characters "%20" as text: a server that decodes a path twice looks for another key. */
export const PERCENT_RECORD_KEY = "probe%20key";
const EXTENDED_KEYS = [LONG_RECORD_KEY, ENCODED_RECORD_KEY, PERCENT_RECORD_KEY];
const KEYS = ["Probe-Key", "probe-key", "probe-é", "probe-e\u0301", ...EXTENDED_KEYS];
const keyForm = (id: string) => {
  if (id === LONG_RECORD_KEY) return "long record key";
  if (id === ENCODED_RECORD_KEY) return "percent-encoded record key";
  if (id === PERCENT_RECORD_KEY) return "record key with a percent sign";
  return "stored key spelling";
};

export const storedRecordKeys = defineCase("record-keys-used-exactly-as-stored", ["4.6-5b"], async (family) => {
  const { instances, streams } = family.fixture.cast;
  const write = needed(
    family.controls?.write,
    reason.control("resources.controls.write", "A control that seeds primary-key spellings independently of reads")
  );
  const path = `/streams/${encodeURIComponent(streams.primary)}/records`;
  const headers = { [RESOURCE_PROBE_HEADER]: "stored-keys" };
  const seen = new Observation("Exact stored record keys, including long and percent-encoded forms", true);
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
    for (const id of KEYS) {
      seen.expectDecision(
        resourceDecision(
          list,
          () => rows.some((row) => matchesStoredKey(row, id)),
          "a decoded key list",
          decodedListReply(list)
        ),
        `The list preserved the ${keyForm(id)}.`,
        `The list omitted or changed the ${keyForm(id)}.`
      );
    }
    for (const id of KEYS) {
      // biome-ignore lint/performance/noAwaitInLoops: record the reads in fixture order.
      const reply = await seen.get(family, `${path}/${encodeURIComponent(id)}`, {
        token,
        headers,
        // Client queries name the grant's handle (Core 1429), which a pairwise server serves apart from the cast id.
        query: clientInstanceQuery(family, grant, instances.first),
      });
      const body = object(reply.json);
      const listed = rows.some((row) => matchesStoredKey(row, id));
      seen.expectDecision(
        // 414 is the server's own limit on the path. For a key that its list serves, the record cannot be read by its key.
        reply.status === 414 && listed
          ? { decision: "decoded", matches: false, reply }
          : resourceDecision(
              reply,
              () => matchesStoredKey(body, id),
              "a decoded single-record reply",
              body.object === "record"
            ),
        `The single-record read preserved the ${keyForm(id)}.`,
        `The single-record read omitted or changed the ${keyForm(id)}.`
      );
    }
    // The same canonical identifier also names its tombstone (Core, Tombstones and Response records).
    // Establish the initial checkpoint before arranging removal of the two disposable fixture records.
    const opening = await seen.get(family, path, {
      token,
      headers,
      query: { changes_since: "beginning", limit: "100" },
    });
    const checkpoint = object(opening.json).next_changes_since;
    const handle = servedHandle(grant, instances.first);
    if (
      !decodedListReply(opening) ||
      typeof checkpoint !== "string" ||
      checkpoint.length === 0 ||
      object(opening.json).has_more !== false ||
      !EXTENDED_KEYS.every((id) =>
        dataOf(opening).some((row) => matchesStoredKey(row, id) && row.instance_id === handle && row.deleted !== true)
      )
    ) {
      seen.unresolved("A complete opening sync containing the long and percent-encoded fixture keys");
      return seen.outcome();
    }
    for (const id of EXTENDED_KEYS) {
      // biome-ignore lint/performance/noAwaitInLoops: arrange each disposable removal in fixture order.
      await write({ kind: "remove", id, stream: streams.primary, instanceId: instances.first });
      seeded.splice(seeded.indexOf(id), 1);
    }
    const resumed = await seen.get(family, path, {
      token,
      headers,
      query: { changes_since: checkpoint, limit: "100" },
    });
    const changes = dataOf(resumed);
    for (const id of EXTENDED_KEYS) {
      seen.expectDecision(
        resourceDecision(
          resumed,
          () =>
            changes.filter((row) => row.id === id && row.instance_id === handle).length === 1 &&
            changes.some((row) => row.id === id && row.instance_id === handle && row.deleted === true),
          "a decoded resumed sync list",
          decodedListReply(resumed) && object(resumed.json).has_more === false
        ),
        `The tombstone preserved the ${keyForm(id)}.`,
        `The tombstone omitted or changed the ${keyForm(id)}.`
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
