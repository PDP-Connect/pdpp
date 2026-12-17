// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The owner records, through the server's own route, that one fixture stream holds its complete collection.
//
// The Personal Server's collection-completeness state for a stream is its completion receipt: POST
// /v1/records/completions says "this stream's live set is exactly what the host's full-stream collection saw"
// (packages/core/src/pdpp-http/pdpp-records.ts, the completion route; the store checks the live count and the snapshot
// digest against its own rows). The suite approves the same minimum before and after it, so a decision that read the
// receipt would show. This supports the empty stream only: the snapshot digest of an empty live set is the SHA-256 of the
// canonical JSON `[source_id, instance, method, generation, stream, []]` (packages/core/src/storage/pdpp-records/
// completion.ts), and a populated stream would need its stored bodies. A refusal is the server's answer: the hook
// returns null and the case reads Not run.

import { createHash } from "node:crypto";
import { adapterStep } from "@pdpp/conformance-suite";
import { connectorOf, requireOwnerToken, writeQuery } from "./vana-ps-owner.ts";

type Fetch = typeof fetch;

export function vanaRecordStreamComplete(config: {
  readonly baseUrl: string;
  readonly ownerBootstrapToken: string;
  readonly sourceId: string;
  /** The owner's handle for the fixture connection, the one its records were ingested under. */
  readonly instance: string;
  readonly countRecords: (stream: string) => Promise<number | null>;
  readonly http: Fetch;
}): (stream: string) => Promise<{ readonly liveCount: number } | null> {
  return async (stream) => {
    if ((await config.countRecords(stream)) !== 0) {
      return null;
    }
    const owner = await requireOwnerToken(config.baseUrl, config.ownerBootstrapToken, config.sourceId, config.http);
    const generation = 1;
    const snapshot = createHash("sha256")
      .update(JSON.stringify([config.sourceId, config.instance, connectorOf(config.sourceId), generation, stream, []]))
      .digest("hex");
    const url = `${config.baseUrl}/v1/records/completions?${writeQuery(config.sourceId)}`;
    const response = await adapterStep(
      "selection-fixture.recordStreamComplete",
      () =>
        config.http(url, {
          method: "POST",
          headers: { authorization: `Bearer ${owner}`, "content-type": "application/json" },
          body: JSON.stringify({
            source_id: config.sourceId,
            instance: config.instance,
            source_collected_at: new Date().toISOString(),
            collection_time_basis: "host_run_finished",
            streams: [{ stream, coverage: "full_stream", live_count: 0, snapshot_sha256: snapshot }],
          }),
        }),
      { request: { method: "POST", url: `${config.baseUrl}/v1/records/completions` } }
    );
    if (response.status !== 200) {
      return null;
    }
    const body = (await response.json().catch(() => undefined)) as { receipts?: unknown } | undefined;
    const receipt = (Array.isArray(body?.receipts) ? body.receipts : []).find(
      (entry): entry is { stream: string; live_count: number } =>
        typeof entry === "object" && entry !== null && (entry as { stream?: unknown }).stream === stream
    );
    return typeof receipt?.live_count === "number" ? { liveCount: receipt.live_count } : null;
  };
}
