// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { randomBytes } from "node:crypto";
import type { ResourceStreamSelection, ResourceTimeRevision } from "@pdpp/conformance-suite";
import { DEFAULT_NAMES, stop } from "@pdpp/conformance-suite";

type Json = Record<string, unknown>;

export interface TimeRevisionConfig {
  readonly baseUrl: string;
  readonly http: typeof fetch;
  /** The operator credential for POST /pdpp/declarations. Without it no revision can be published. */
  readonly operatorToken: string;
}

/**
 * A declaration version no other publish in this server's life has used. The route answers 200 for a version it already
 * holds but keeps the current revision current (packages/server/src/pdpp/declaration-registry.ts), so two hooks that
 * both restored under `<boot>-restored-2` left the second restore inert, and the expansion stayed current for every
 * later case. Per-hook numbering cannot rule that out; a random part can.
 */
export function freshVersion(stem: string): string {
  return `${stem}-${randomBytes(4).toString("hex")}`;
}

const bootVersion = (boot: Json, kind: string) => freshVersion(`${String(boot.declaration_version)}-${kind}`);

const object = (value: unknown): Json | undefined =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Json) : undefined;

/**
 * Republish the resources family's source with a different consent time field on its primary stream, through the
 * operator's own admission route (POST /pdpp/declarations). The source id and its stored records are untouched; only
 * the declaration the Authorization Server stamps new grants with changes.
 *
 * The route cannot re-point to an earlier revision (only boot configuration does), so `restore` publishes the boot
 * declaration again under a fresh version. The family calls it before each later case so a case that follows the
 * revision case reads the same time field as one that precedes it.
 */
export function vanaTimeRevision(config: TimeRevisionConfig, boot: () => Json) {
  let revised = false;

  const post = async (document: Json, expectVersion: string): Promise<boolean> => {
    const response = await config.http(`${config.baseUrl}/pdpp/declarations`, {
      method: "POST",
      headers: { authorization: `Bearer ${config.operatorToken}`, "content-type": "application/json" },
      body: JSON.stringify(document),
      redirect: "error",
    });
    if (response.status !== 200) return false;
    const body = object(await response.json().catch(() => undefined));
    return body?.version === expectVersion && typeof body.digest === "string";
  };

  const withPrimary = (document: Json, change: (stream: Json) => Json): Json => ({
    ...document,
    streams: (Array.isArray(document.streams) ? document.streams : []).map((row) => {
      const stream = object(row);
      return stream?.name === DEFAULT_NAMES.streams.primary ? change(stream) : row;
    }),
  });

  return {
    publish: async (revision: ResourceTimeRevision): Promise<void> => {
      const declaration = withPrimary({ ...boot(), declaration_version: revision.version }, (stream) => {
        const schema = object(stream.schema) ?? {};
        const properties = object(schema.properties) ?? {};
        const format = object(properties[String(stream.consent_time_field)])?.format ?? "date-time";
        return {
          ...stream,
          consent_time_field: revision.field,
          schema: { ...schema, properties: { ...properties, [revision.field]: { type: ["string", "null"], format } } },
        };
      });
      if (!(await post(declaration, revision.version))) {
        throw stop.control(
          "resources.publishTimeRevision",
          "An operator-token POST /pdpp/declarations that the product answers 200 with the new version and a digest"
        );
      }
      revised = true;
    },
    publishPreset: async (name: string, streams: readonly ResourceStreamSelection[]): Promise<void> => {
      const original = boot();
      const version = bootVersion(original, "preset");
      const selection = streams.map(({ name, fields, instanceIds, resources, timeRange }) => ({
        name,
        fields: [...fields],
        instance_ids: [...instanceIds],
        ...(resources ? { resources: [...resources] } : {}),
        ...(timeRange ? { time_range: { ...timeRange } } : {}),
      }));
      const declaration = {
        ...original,
        declaration_version: version,
        selection_presets: [{ id: name, label: name, streams: selection }],
      };
      if (!(await post(declaration, version))) {
        throw stop.control(
          "resources.publishPreset",
          "An operator declaration publish acknowledged with the new version and a digest"
        );
      }
      revised = true;
    },
    /**
     * Republish the source so its primary stream declares one structural relationship to the related stream and lists it
     * under `query.expand` (Core 5 relationships and query capabilities). A test fixture only: the relation joins the
     * related stream's `id` to the primary key, since the cast holds no foreign key. Null when the product refuses it.
     */
    declareExpansion: async (): Promise<{ readonly relation: string } | null> => {
      const relation = DEFAULT_NAMES.streams.related;
      const version = bootVersion(boot(), "expansion");
      const declaration = withPrimary({ ...boot(), declaration_version: version }, (stream) => ({
        ...stream,
        query: { expand: [{ name: relation, default_limit: 10, max_limit: 50 }] },
        relationships: [{ name: relation, stream: relation, foreign_key: "id", cardinality: "has_many" }],
      }));
      if (!(await post(declaration, version))) {
        return null;
      }
      revised = true;
      return { relation };
    },
    restore: async (): Promise<void> => {
      if (!revised) return;
      const version = bootVersion(boot(), "restored");
      if (!(await post({ ...boot(), declaration_version: version }, version))) {
        throw stop.control(
          "resources.publishTimeRevision",
          "An operator-token POST /pdpp/declarations that restores the boot declaration after the revision case"
        );
      }
      revised = false;
    },
  };
}

/**
 * The declaration without one stream. The product refuses a source-level view that names a field no stream declares
 * (packages/core/src/pdpp/declaration.ts, source views check), so each view keeps only the fields the remaining streams
 * declare and a view left with none is dropped. The other streams are untouched.
 */
export function withoutStream(document: Json, stream: string): Json {
  const streams = (Array.isArray(document.streams) ? document.streams : []).filter((row) => object(row)?.name !== stream);
  const declared = new Set(
    streams.flatMap((row) => Object.keys(object(object(object(row)?.schema)?.properties) ?? {}))
  );
  const views = (Array.isArray(document.views) ? document.views : []).flatMap((row) => {
    const view = object(row);
    const fields = Array.isArray(view?.fields) ? view.fields.filter((f): f is string => typeof f === "string" && declared.has(f)) : [];
    return view && fields.length > 0 ? [{ ...view, fields }] : [];
  });
  return { ...document, streams, ...(Array.isArray(document.views) ? { views } : {}) };
}

/**
 * Republish the resources family's source without one stream, through the operator's own admission route
 * (POST /pdpp/declarations), and read back the stream names the route says the product now retains. The stored records
 * and the issued grants are untouched. `restore` publishes the boot declaration again under a fresh version; the family
 * calls it before each case, as it does for the time revision.
 */
export function vanaStreamWithdrawal(config: TimeRevisionConfig, boot: () => Json) {
  let withdrawn = false;

  const publish = async (document: Json, version: string): Promise<readonly string[] | null> => {
    const response = await config.http(`${config.baseUrl}/pdpp/declarations`, {
      method: "POST",
      headers: { authorization: `Bearer ${config.operatorToken}`, "content-type": "application/json" },
      body: JSON.stringify({ ...document, declaration_version: version }),
      redirect: "error",
    });
    if (response.status !== 200) return null;
    const body = object(await response.json().catch(() => undefined));
    return body?.version === version && Array.isArray(body.streams)
      ? body.streams.filter((name): name is string => typeof name === "string")
      : null;
  };

  const next = (kind: string) => bootVersion(boot(), kind);

  return {
    withdraw: async (stream: string, gone: boolean): Promise<readonly string[] | null> => {
      const document = boot();
      const retained = await publish(gone ? withoutStream(document, stream) : document, next(gone ? "withdrawn" : "restored"));
      withdrawn = gone && retained !== null;
      return retained;
    },
    restore: async (): Promise<void> => {
      if (!withdrawn) return;
      if (!(await publish(boot(), next("restored")))) {
        throw stop.control(
          "resources.openFailureProbe",
          "An operator-token POST /pdpp/declarations that restores the boot declaration after a stream withdrawal"
        );
      }
      withdrawn = false;
    },
  };
}
