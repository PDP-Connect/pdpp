// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

// Owner credentials that differ from the resources owner in one place each, for the owner blob scope case (Core 2362).
//
// The server mints an owner token for one source (POST /pdpp/v1/owner/token {source_id}) and, with `instance_id`, for
// one connection of it. So the scope can vary in two places: the connection (the source's second connection) and the
// source (the seed source, with a record of its own as the readable control). The server mints one owner subject and
// offers no operation restriction on the token route, so those two dimensions are not supplied.

import type { ResourcesFamily } from "@pdpp/conformance-suite";
import { VANA_SEED_SOURCE_ID, type VanaSeedConfig, vanaSeedFixtures } from "./vana-ps-seed-fixtures.ts";

type Fetch = typeof fetch;
type OwnerQueryFixture = NonNullable<ResourcesFamily["fixture"]["ownerQuery"]>;
export type OwnerBlobScope = NonNullable<OwnerQueryFixture["blobScope"]>;

/** Owner tokens live 15 minutes (packages/core/src/pdpp-http/pdpp-auth.ts); mint again well before that. */
const REFRESH_MS = 5 * 60 * 1000;
const OPERATIONS = ["record", "blob"] as const;

export interface BlobScopeInput {
  /** The stored handle of the connection that holds the blob's referencing record. */
  readonly first: string;
  /** The source's second connection, and a record it holds in the primary stream. */
  readonly second: string;
  readonly secondRecord: { readonly stream: string; readonly id: string };
  readonly sourceId: string;
  readonly subject: string;
}

/** Builds the restricted owner credentials on demand and mints them again when they near expiry. */
export function vanaOwnerBlobScope(config: VanaSeedConfig, http: Fetch = fetch) {
  const base = config.baseUrl.replace(/\/$/u, "");
  const seed = vanaSeedFixtures(config, http);
  let mintedAt = 0;
  let cached: OwnerBlobScope | undefined;
  let key = "";

  async function build(input: BlobScopeInput): Promise<OwnerBlobScope | undefined> {
    const connectionToken = await mintScoped(input.sourceId, input.second);
    // The seed source's own connection and record: a credential for another source that can read something.
    const other = await seed.singleInstanceOwnerReadFixture();
    if (!connectionToken) {
      return undefined;
    }
    const identity = { subject: input.subject, source: input.sourceId, connection: input.first };
    return {
      authorized: { identity, operations: [...OPERATIONS] },
      restrictions: [
        {
          dimension: "connection",
          token: connectionToken,
          identity: { ...identity, connection: input.second },
          operations: [...OPERATIONS],
          control: { stream: input.secondRecord.stream, id: input.secondRecord.id, instanceId: input.second },
        },
        ...(other
          ? [
              {
                dimension: "source" as const,
                token: other.token,
                identity: { subject: input.subject, source: VANA_SEED_SOURCE_ID, connection: other.instanceId },
                operations: [...OPERATIONS],
                control: { stream: other.stream, id: other.id, instanceId: other.instanceId },
              },
            ]
          : []),
      ],
    };
  }

  async function mintScoped(sourceId: string, instanceId: string): Promise<string | null> {
    const response = await http(`${base}/pdpp/v1/owner/token`, {
      method: "POST",
      headers: { authorization: `Bearer ${config.ownerBootstrapToken}`, "content-type": "application/json" },
      body: JSON.stringify({ source_id: sourceId, instance_id: instanceId }),
    });
    const body = (await response.json().catch(() => undefined)) as { access_token?: unknown } | undefined;
    return typeof body?.access_token === "string" ? body.access_token : null;
  }

  return {
    /** The fixture for these connections; undefined when the server will not mint the connection-scoped token. */
    async fixture(input: BlobScopeInput): Promise<OwnerBlobScope | undefined> {
      const wanted = JSON.stringify(input);
      if (cached && key === wanted && Date.now() - mintedAt < REFRESH_MS) {
        return cached;
      }
      cached = await build(input);
      key = wanted;
      mintedAt = Date.now();
      return cached;
    },
  };
}

