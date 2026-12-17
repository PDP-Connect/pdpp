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

import { adapterStep, ProductAnswer } from "@pdpp/conformance-suite";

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

/**
 * The owner's token for one source, or the server's own answer: a refusal goes to the suite as a product answer
 * (member `ownerToken`), which decides what it means. This adapter never reads a refusal as a missing input.
 */
export async function requireOwnerToken(
  baseUrl: string,
  bootstrapToken: string,
  sourceId: string,
  http: Fetch = fetch
): Promise<string> {
  const url = `${baseUrl}/pdpp/v1/owner/token`;
  const response = await adapterStep(
    "ownerToken",
    () =>
      http(url, {
        method: "POST",
        headers: { authorization: `Bearer ${bootstrapToken}`, "content-type": "application/json" },
        body: JSON.stringify({ source_id: sourceId }),
      }),
    { request: { method: "POST", url } }
  );
  const body = (await response.json().catch(() => undefined)) as { access_token?: unknown } | undefined;
  if (typeof body?.access_token !== "string") {
    throw new ProductAnswer("ownerToken", { status: response.status, request: { method: "POST", url } });
  }
  return body.access_token;
}

/** The query a record or blob write carries: the source's method and the first binding generation. */
export function writeQuery(sourceId: string, extra: Readonly<Record<string, string>> = {}): string {
  return new URLSearchParams({ ...extra, method: connectorOf(sourceId), binding_generation: "1" }).toString();
}
