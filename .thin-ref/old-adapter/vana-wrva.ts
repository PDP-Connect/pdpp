// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Inputs the resources cases need that only the disposable server can give. Each is read from the server's own owner
// routes (an owner token narrowed to one connection, the owner's connection route); nothing here answers for the product.

import { requireOwnerToken } from "./vana-ps-owner.ts";

type Fetch = typeof fetch;

/** A view the disposable server's declaration gains in the arrangement: the same fields as the titles view, another name. */
export const WRVA_EQUIVALENT_VIEW = "titles_alias";

/** What a resources family on the disposable server offers beyond the measured one. */
export interface DisposableResources {
  /** The server's other source (the Spotify source the launcher seeds) and one record of it, for the cross-source reference case. */
  readonly foreign: { readonly sourceId: string; readonly instance: string; readonly stream: string; readonly recordId: string };
}

/** An owner token for `sourceId` limited to one connection (POST /pdpp/v1/owner/token with instance_id). */
export async function mintNarrowOwner(
  base: string,
  bootstrapToken: string,
  sourceId: string,
  instance: string,
  http: Fetch
): Promise<string> {
  const url = `${base}/pdpp/v1/owner/token`;
  const response = await http(url, {
    method: "POST",
    headers: { authorization: `Bearer ${bootstrapToken}`, "content-type": "application/json" },
    body: JSON.stringify({ source_id: sourceId, instance_id: instance }),
  });
  const body = (await response.json().catch(() => undefined)) as { access_token?: unknown } | undefined;
  if (typeof body?.access_token !== "string") {
    throw new Error(`The product answered ${response.status} to a connection-scoped owner token request`);
  }
  return body.access_token;
}

export { requireOwnerToken };
