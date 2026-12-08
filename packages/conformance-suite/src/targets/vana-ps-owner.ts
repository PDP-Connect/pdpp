// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

// The owner credential and the write route of the Vana Personal Server.
//
// The server issues an owner token for one source (POST /pdpp/v1/owner/token takes {source_id}) and
// refuses it for any other: a review, a write or an ending of a grant under another source answers 403.
// A write also names the method the source is configured with and its binding generation. The launcher
// (scripts/vana-target.sh) configures one method per declared source, named for its connector, and the
// server registers the owner's one connection to each at boot, so generation 1 is the only one a fresh
// run has.

type Fetch = typeof fetch;

/** The connector of a source id (its last path segment), which is also its configured method id. */
export function connectorOf(sourceId: string): string {
  return sourceId.split("/").filter(Boolean).pop() ?? sourceId;
}

/** The owner's token for one source, minted from the server's boot credential; null when refused. */
export async function mintOwnerToken(
  baseUrl: string,
  bootstrapToken: string,
  sourceId: string,
  http: Fetch = fetch
): Promise<string | null> {
  const response = await http(`${baseUrl}/pdpp/v1/owner/token`, {
    method: "POST",
    headers: { authorization: `Bearer ${bootstrapToken}`, "content-type": "application/json" },
    body: JSON.stringify({ source_id: sourceId }),
  });
  if (!response.ok) {
    return null;
  }
  const body = (await response.json().catch(() => undefined)) as { access_token?: unknown } | undefined;
  return typeof body?.access_token === "string" ? body.access_token : null;
}

/** The query a record or blob write carries: the source's method and the first binding generation. */
export function writeQuery(sourceId: string, extra: Readonly<Record<string, string>> = {}): string {
  return new URLSearchParams({ ...extra, method: connectorOf(sourceId), binding_generation: "1" }).toString();
}
