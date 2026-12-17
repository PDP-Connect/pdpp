// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The owner's own count of the records one fixture stream holds, for the case that needs a stream observed empty.
//
// The selection fixture declares `fixture_events` and seeds no record in it (vana-ps-selection.ts), so the owner has
// nothing there. This read is how the suite learns that from the product itself: it is the owner's ordinary list read,
// never a statement of the kit's.

import { adapterStep } from "@pdpp/conformance-suite";
import { requireOwnerToken } from "./vana-ps-owner.ts";

type Fetch = typeof fetch;

export function vanaCountRecords(config: {
  readonly baseUrl: string;
  readonly ownerBootstrapToken: string;
  readonly sourceId: string;
  readonly http: Fetch;
}): (stream: string) => Promise<number | null> {
  return async (stream) => {
    const owner = await requireOwnerToken(config.baseUrl, config.ownerBootstrapToken, config.sourceId, config.http);
    const url = `${config.baseUrl}/v1/streams/${encodeURIComponent(stream)}/records?limit=100`;
    const response = await adapterStep(
      "selection-fixture.countRecords",
      () => config.http(url, { headers: { authorization: `Bearer ${owner}` } }),
      { request: { method: "GET", url: `${config.baseUrl}/v1/streams/${stream}/records` } }
    );
    if (response.status !== 200) {
      return null;
    }
    const body = (await response.json().catch(() => undefined)) as { data?: unknown } | undefined;
    return Array.isArray(body?.data) ? body.data.length : null;
  };
}
