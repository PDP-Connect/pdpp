// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

// The owner-query scope witness (Core 2236: owner subject, source and connection scope are enforced independently).
//
// It reuses the credentials the owner blob scope case already mints (vana-s-rsread.ts): one owner token for the second
// connection and one for another source, both through the product's own owner token route. A third token, for the first
// connection alone, is the in-scope owner. The server mints one owner subject, so there is no subject credential; the
// suite cites the recorded owner-credential exchange for that leg.

import type { ResourcesFamily } from "@pdpp/conformance-suite";
import type { OwnerBlobScope } from "./vana-s-rsread.ts";
import type { VanaSeedConfig } from "./vana-ps-seed-fixtures.ts";

type OwnerQueryFixture = NonNullable<ResourcesFamily["fixture"]["ownerQuery"]>;
export type OwnerQueryScope = NonNullable<OwnerQueryFixture["scope"]>;

export interface OwnerScopeInput {
  readonly blob: OwnerBlobScope | undefined;
  readonly sourceId: string;
  readonly stream: string;
  /** The connection the in-scope owner holds, and a record id only that connection holds in `stream`. */
  readonly first: string;
  readonly inside: string;
  /** A record id only the second connection holds in `stream`. */
  readonly connectionOnly: string;
  readonly subject: string;
  /** A related row of the expansion fixture held only by the second connection, and one held only by the other source. */
  readonly expansion?: { readonly connection: string; readonly source: string };
}

export function vanaOwnerQueryScope(config: VanaSeedConfig, http: typeof fetch = fetch) {
  const base = config.baseUrl.replace(/\/$/u, "");
  return async (input: OwnerScopeInput): Promise<OwnerQueryScope | undefined> => {
    const connection = input.blob?.restrictions.find(({ dimension }) => dimension === "connection");
    const source = input.blob?.restrictions.find(({ dimension }) => dimension === "source");
    if (!(connection && source?.control)) return undefined;
    const response = await http(`${base}/pdpp/v1/owner/token`, {
      method: "POST",
      headers: { authorization: `Bearer ${config.ownerBootstrapToken}`, "content-type": "application/json" },
      body: JSON.stringify({ source_id: input.sourceId, instance_id: input.first }),
    });
    const body = (await response.json().catch(() => undefined)) as { access_token?: unknown } | undefined;
    if (typeof body?.access_token !== "string") return undefined;
    return {
      stream: input.stream,
      inside: input.inside,
      insideIdentity: { subject: input.subject, source: input.sourceId, connection: input.first },
      insideToken: body.access_token,
      outside: [
        {
          boundary: "connection",
          id: input.connectionOnly,
          token: connection.token,
          identity: connection.identity,
          ...(input.expansion ? { expansionId: input.expansion.connection } : {}),
        },
        {
          boundary: "source",
          id: source.control.id,
          token: source.token,
          stream: source.control.stream,
          identity: source.identity,
          ...(input.expansion ? { expansionId: input.expansion.source } : {}),
        },
      ],
    };
  };
}
