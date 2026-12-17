// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The disposable producer fixture the record cases write to and read back (`recordOperatorFixture`).
//
// Each call opens a fresh, empty instance of one stream: the owner registers a new connection of an operator source
// through the owner connection route, so the instance holds nothing a case did not write, and the owner reads it with
// an owner token scoped to that one instance. Writes go through the owner ingest route, the product's ordinary
// producer path. The source declares one stream per write semantics, each with the shape the contract names: a
// required string `id` (the key), a date-time sort field `event_at`, another required string `label`, and an
// optional `metadata` object of strings and numbers.

import { adapterStep, ProductAnswer } from "@pdpp/conformance-suite";
import type { FixtureRecordWrite, FixtureSemantics, RecordOperatorFixture } from "@pdpp/conformance-suite";
import { connectorOf, mintOwnerToken } from "./vana-ps-owner.ts";

type Fetch = typeof fetch;
type Json = Record<string, unknown>;

const SCHEMA_DIALECT = "https://json-schema.org/draft/2020-12/schema";

export const VANA_OPERATOR_SOURCE_ID = "https://pdpp-conformance.invalid/source/operator";
export const VANA_OPERATOR_CONNECTOR = connectorOf(VANA_OPERATOR_SOURCE_ID);
/** One declared stream per write semantics. */
export const VANA_OPERATOR_STREAMS: Readonly<Record<FixtureSemantics, string>> = {
  append_only: "operator_append",
  mutable_state: "operator_mutable",
};

/** The Core SourceDeclaration of the operator source. The boot script writes it beside the others. */
export function vanaOperatorDeclaration(): Json {
  return {
    protocol_version: "0.1.0",
    source: { kind: "connector", id: VANA_OPERATOR_SOURCE_ID },
    declaration_version: "operator-v1",
    publisher: { id: "https://pdpp.dev/conformance-suite" },
    display: { name: "Conformance operator fixture" },
    streams: Object.entries(VANA_OPERATOR_STREAMS).map(([semantics, name]) => ({
      name,
      description: name,
      display: { label: name },
      semantics,
      schema: {
        $schema: SCHEMA_DIALECT,
        type: "object",
        properties: {
          id: { type: "string" },
          event_at: { type: "string", format: "date-time" },
          label: { type: "string" },
          metadata: { type: "object", additionalProperties: { type: ["string", "number"] } },
        },
        required: ["id", "label"],
        additionalProperties: false,
      },
      primary_key: ["id"],
      cursor_field: "event_at",
      consent_time_field: "event_at",
      selection: { fields: true, resources: false },
    })),
    extensions: {},
  };
}

/** The scope rows the server needs to serve the operator source: one per stream, `<connector>.<stream>`. */
export function vanaOperatorScopes(): string[] {
  return Object.values(VANA_OPERATOR_STREAMS).map((name) => `${VANA_OPERATOR_CONNECTOR}.${name}`);
}

export interface VanaOperatorConfig {
  readonly baseUrl: string;
  readonly ownerBootstrapToken: string;
}

/** A connection id of the shape the server takes from the owner: `conn_` and a version 4 UUID. */
const connectionId = (): string => `conn_${crypto.randomUUID()}`;

/** The producer's decision, in the write profile's words: an unchanged re-delivery is a duplicate, a flagged one a conflict. */
function decisionOf(result: Json | undefined): "accepted" | "duplicate" | "conflict" | "rejected" {
  switch (result?.outcome) {
    case "accepted":
      return "accepted";
    case "unchanged":
      return result.flag === "append_only_conflict" ? "conflict" : "duplicate";
    default:
      return "rejected";
  }
}

/** Open a fresh disposable instance of the stream the semantics name. */
export function vanaRecordOperatorFixture(config: VanaOperatorConfig, http: Fetch = fetch) {
  const base = config.baseUrl.replace(/\/$/u, "");
  return async (semantics: FixtureSemantics): Promise<RecordOperatorFixture | null> => {
    const stream = VANA_OPERATOR_STREAMS[semantics];
    const sourceOwner = await mintOwnerToken(base, config.ownerBootstrapToken, VANA_OPERATOR_SOURCE_ID, http);
    if (!sourceOwner) {
      return null;
    }
    const instance = connectionId();
    const registered = `${base}/pdpp/connections/${instance}`;
    await adapterStep(
      "recordOperatorFixture.register",
      async () => {
        const response = await http(registered, {
          method: "PUT",
          headers: { authorization: `Bearer ${sourceOwner}`, "content-type": "application/json" },
          body: JSON.stringify({
            source_id: VANA_OPERATOR_SOURCE_ID,
            method_id: VANA_OPERATOR_CONNECTOR,
            label: `Disposable ${semantics} instance`,
          }),
        });
        if (!response.ok) {
          throw new ProductAnswer("recordOperatorFixture.register", {
            status: response.status,
            request: { method: "PUT", url: `${base}/pdpp/connections/{id}` },
          });
        }
        return response;
      },
      { request: { method: "PUT", url: `${base}/pdpp/connections/{id}` } }
    );
    // The owner reads this one instance only: its token is scoped to it.
    const scoped = await http(`${base}/pdpp/v1/owner/token`, {
      method: "POST",
      headers: { authorization: `Bearer ${config.ownerBootstrapToken}`, "content-type": "application/json" },
      body: JSON.stringify({ source_id: VANA_OPERATOR_SOURCE_ID, instance_id: instance }),
    });
    const ownerToken = ((await scoped.json().catch(() => undefined)) as { access_token?: unknown } | undefined)
      ?.access_token;
    if (typeof ownerToken !== "string") {
      return null;
    }
    const write = async (record: FixtureRecordWrite): Promise<"accepted" | "duplicate" | "conflict" | "rejected"> => {
      const envelope: Json = {
        instance,
        key: record.key,
        emitted_at: record.emitted_at,
        // A delete carries its key fields in `data`, as Core's RECORD envelope requires; the producer sends what the suite gives.
        ...(record.op === "delete" ? { op: "delete" } : {}),
        data: record.data,
      };
      const response = await http(
        `${base}/v1/streams/${encodeURIComponent(record.stream)}/records/ingest?${new URLSearchParams({
          method: VANA_OPERATOR_CONNECTOR,
          binding_generation: "1",
        })}`,
        {
          method: "POST",
          headers: { authorization: `Bearer ${sourceOwner}`, "content-type": "application/json" },
          body: JSON.stringify([envelope]),
        }
      );
      const body = (await response.json().catch(() => undefined)) as { results?: Json[] } | undefined;
      return response.ok ? decisionOf(body?.results?.[0]) : "rejected";
    };
    return { instanceId: instance, ownerToken, stream, write };
  };
}
