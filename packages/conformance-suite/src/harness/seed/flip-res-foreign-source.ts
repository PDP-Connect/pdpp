// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The owner credential limited to another source (`identities.ownerForeign`), and the record of that other source the
// cross-source reference case points at (package res, plan row 10). The product serves a second source of its own; the
// kit names one stream of it and one record (`seed.foreign`) and maps the suite's name for that source to the product's
// (`sourceAliases`). The suite then, through the kit's routes only:
//   1. mints an owner credential limited to that source and one connection of it (`ownerTokenMint`), with the owner's
//      own credential, which names the cast's source and so cannot register a connection of another,
//   2. registers that connection with the minted credential (`instanceRegister`; the kit's handle, `connectionAliases`),
//   3. writes the record with that credential (`ingest`) and reads it back with it,
//   4. proves the credential does not read the seeded cast, so it is the scope its label says.
// A step the product refuses leaves the credential out with the reason recorded; only the cases that need it stay
// "not run". Nothing here answers for the product. Owner credentials expire, so `refresh` repeats the mint and the probes.

import type { OwnerQueryFixture, ResourceCast } from "../families/resources.ts";
import { request } from "../http.ts";
import { baseValues, connectionOf, type KitRun, ownerReadScopeOf, routeContext } from "../kit/kit-config.ts";
import { callRoute, type RouteContext } from "../kit/route-template.ts";
import type { OwnerScopes } from "./owner-scopes.ts";
import { sourceWitness, type OutsideWitness } from "./owner-scope-witnesses.ts";
import { sourceCredential } from "./source-connection.ts";

/** The suite's name for the second source; `sourceAliases` maps it to the product's own. */
export const FOREIGN_SOURCE = "https://fixture.invalid/owner-alternate-source";
/** The suite's handle for the connection it registers for it, when the kit gives no alias. */
const FOREIGN_INSTANCE = "suite-alternate-source-connection";
const EMITTED = "2026-03-01T00:00:00Z";

interface ForeignRecord {
  readonly data: Record<string, unknown>;
  readonly id: string;
  readonly stream: string;
}

type Current = Pick<OwnerQueryFixture, "blobScope" | "crossSourceReference" | "scope">;
export interface OwnerScopesWithForeign extends OwnerScopes {
  current(): Current;
}

const accepted = (status: number) => status >= 200 && status < 300;
const object = (value: unknown): Record<string, unknown> => (typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {});

/** A seeded witness needs the exact row and data read under the already confirmed source scope. */
export function confirmedForeignExpansionId(
  record: ForeignRecord,
  relatedStream: string,
  observedInstance: string,
  reply: { readonly status: number; readonly json: unknown }
): string | undefined {
  const rows = object(reply.json).data;
  if (record.stream !== relatedStream || reply.status !== 200 || !Array.isArray(rows)) return undefined;
  const held = rows.map(object).some((row) => {
    const data = object(row.data);
    return row.id === record.id && row.instance_id === observedInstance &&
      Object.entries(record.data).every(([field, value]) => data[field] === value);
  });
  return held ? record.id : undefined;
}

/**
 * The scopes the seed built, with the other-source restriction and the cross-source reference added when the kit gives
 * what they need. Unchanged (and the same object) when it does not.
 */
export function withForeignSource(
  inner: OwnerScopes | undefined,
  options: {
    readonly cast: ResourceCast;
    readonly queryBase: string;
    readonly run: KitRun;
    readonly session?: RouteContext["session"];
  }
): OwnerScopesWithForeign | OwnerScopes | undefined {
  const { cast, queryBase, run, session } = options;
  const { ingest, instanceRegister, ownerTokenMint } = run.parameters.routes ?? {};
  const seed = run.parameters.seed as { readonly foreign?: ForeignRecord; readonly foreignExpansion?: ForeignRecord } | undefined;
  const record = seed?.foreign;
  const alias = run.parameters.sourceAliases?.[FOREIGN_SOURCE];
  if (!(inner && record && alias && ingest && instanceRegister && ownerTokenMint)) return inner;
  const context = routeContext(run, session);
  const scope = ownerReadScopeOf(run, FOREIGN_SOURCE, alias);
  const handle = connectionOf(run, FOREIGN_SOURCE, FOREIGN_INSTANCE);
  const values = { ...baseValues(run), source: FOREIGN_SOURCE, sourceAlias: alias, instance: handle, instanceId: handle };
  let foreign: { readonly witness: OutsideWitness; readonly restriction: NonNullable<NonNullable<Current["blobScope"]>["restrictions"]>[number]; readonly reference: NonNullable<Current["crossSourceReference"]> } | undefined;
  let why: string | undefined;

  const attempt = async (): Promise<void> => {
    if (handle === undefined) {
      why = "the kit's connection handle for the other source names a launcher value the launcher did not give";
      return;
    }
    // A connection already there from an earlier refresh is answered 409 and accepted.
    const credential = await sourceCredential({ instanceRegister, ownerTokenMint }, values, context, run.parameters.connectionSetup);
    if ("refused" in credential) {
      why =
        credential.refused.step === "mint"
          ? "the product's owner token route did not mint a credential limited to the other source"
          : "the product's instance registration route did not take the connection of the other source";
      return;
    }
    const { token } = credential;
    // The record goes in under the credential limited to that source: the owner's own credential names the cast's source.
    // No renew: a 401 on the minted token must not re-sign the owner and retry with the same minted token.
    const { renew: _renew, ...unrenewed } = context;
    const writer: RouteContext = { ...unrenewed, credentials: { ...context.credentials, owner: token } };
    const sent = await callRoute(
      ingest,
      { ...values, stream: record.stream, records: [{ id: record.id, key: record.id, emittedAt: EMITTED, data: record.data }] },
      writer
    );
    if (!accepted(sent.reply.status)) {
      why = "the product's ingest route did not take the record of the other source";
      return;
    }
    const read = async (stream: string, id: string, instanceId: string) => {
      const reply = await request(queryBase, `${queryBase}/streams/${encodeURIComponent(stream)}/records/${encodeURIComponent(id)}`, {
        token,
        query: { ...scope, instance_id: instanceId },
      });
      return reply.status === 200 && object(reply.json).id === id;
    };
    // Read back the way selection-seed does: no instance_id in the query, the instance id comes from the rows.
    const listed = await request(queryBase, `${queryBase}/streams/${encodeURIComponent(record.stream)}/records`, {
      token,
      query: { ...scope, limit: "10" },
    });
    const listedRows = Array.isArray(object(listed.json).data) ? (object(listed.json).data as unknown[]).map(object) : [];
    const listedRow = listedRows.find((row) => row.id === record.id);
    const listedInstance = typeof listedRow?.instance_id === "string" ? listedRow.instance_id : undefined;
    if (listed.status !== 200 || listedInstance === undefined) {
      why = "the credential limited to the other source cannot read the record written there";
      return;
    }
    // The label says "another source": a credential that also reads the cast is not that scope.
    if (await read(cast.streams.primary, cast.records.shared, cast.instances.first)) {
      why = "a credential the kit minted for the other source also reads the suite's own source, so it is not the scope the case needs; the product's scope handling is not judged with it";
      return;
    }
    const identity = { subject: "owner", source: FOREIGN_SOURCE, connection: handle };
    const expansion = seed?.foreignExpansion;
    let expansionId: string | undefined;
    if (expansion?.stream === cast.streams.related) {
      try {
        const written = await callRoute(
          ingest,
          { ...values, stream: expansion.stream, records: [{ id: expansion.id, key: expansion.id, emittedAt: EMITTED, data: expansion.data }] },
          writer
        );
        if (accepted(written.reply.status)) {
          const actual = await request(queryBase, `${queryBase}/streams/${encodeURIComponent(expansion.stream)}/records`, {
            token,
            query: { ...scope, limit: "10" },
          });
          expansionId = confirmedForeignExpansionId(expansion, cast.streams.related, listedInstance, actual);
        }
      } catch {
        // The optional expansion witness does not invalidate the existing reference and blob witnesses.
      }
    }
    foreign = {
      witness: {
        ...sourceWitness({ id: record.id, stream: record.stream, relatedStream: cast.streams.related, token, identity }),
        ...(expansionId === undefined ? {} : { expansionId }),
      },
      restriction: {
        dimension: "source",
        token,
        identity,
        operations: ["record", "blob"],
        control: { stream: record.stream, id: record.id, instanceId: handle },
      },
      reference: {
        ownerToken: token,
        source: FOREIGN_SOURCE,
        stream: record.stream,
        id: record.id,
        instanceId: handle,
        // The suite's own record the reference is compared with: a related-stream record of the first instance.
        localTarget: { stream: cast.streams.related, id: "f1" },
      },
    };
  };

  return {
    reason: () => inner.reason() ?? why,
    refresh: async () => {
      await inner.refresh();
      foreign = undefined;
      why = undefined;
      // Nothing is added to scopes the seed could not build: the other-source credential is one more of the same set.
      if (inner.reason() !== undefined) return;
      try {
        await attempt();
      } catch (error) {
        foreign = undefined;
        why = `minting or probing the other-source credential failed (${error instanceof Error ? error.constructor.name : "error"}); only the cases that need it are not run`;
      }
    },
    current: (): Current => {
      const base = inner.current();
      if (!foreign) return base;
      return {
        ...base,
        ...(base.blobScope && { blobScope: { ...base.blobScope, restrictions: [...base.blobScope.restrictions, foreign.restriction] } }),
        // The other source is a scope the owner's reads must not cross, beside the other connection the seed added.
        ...(base.scope && { scope: { ...base.scope, outside: [...base.scope.outside, foreign.witness] } }),
        crossSourceReference: foreign.reference,
      };
    },
  };
}
