// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Put the suite's authorization fixture source into a product through the product's own declared routes: the source
// the authorization cases ask a grant for, with its streams, views and presets, and one record per stream so the owner
// holds the one eligible instance (adapter contract: slots `declare` and `seed`). The suite writes the declaration and
// the records and reads them back through the owner read before a case trusts them. A refusal of a well-formed
// declaration or record is the product's answer, handed to the case unchanged. The kit only says where to send them.

import { stop } from "../case-stop.ts";
import { SELECTION_FIXTURE } from "../selection-fixture.ts";
import { source as SELECTION_SOURCE } from "../standins/authorization.ts";
import { request } from "../http.ts";
import { baseValues, type KitRun, routeContext } from "../kit/kit-config.ts";
import { callRoute, expandTemplate, type RouteContext } from "../kit/route-template.ts";
import { ProductAnswer } from "../product-answer.ts";
import { declarationDocumentMember } from "./declaration-submit.ts";

const accepted = (status: number) => status >= 200 && status < 300;
const DATE = "2026-01-15";
const DATE_TIME = "2026-01-15T12:00:00Z";

function object(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

export interface SeededSelection {
  /** The product's own handle for the owner's one instance of the source. */
  readonly instanceId: string;
  /** The Core declaration document the suite built: its own copy, the input for the requests it builds, never the product's answer. */
  readonly declaration: Readonly<Record<string, unknown>>;
  readonly sourceId: string;
}

interface Stream {
  readonly cursorField?: string;
  readonly consentTimeField?: string;
  readonly name: string;
  readonly primaryKey: readonly string[];
  readonly properties: Readonly<Record<string, unknown>>;
  readonly required: readonly string[];
  readonly views: readonly { readonly fields: readonly string[]; readonly id: string; readonly label: string }[];
}

/** The suite's fixture source as descriptors a route template can use, and as the Core document the cases read. */
export function selectionDescriptors(): { readonly document: Record<string, unknown>; readonly presets: readonly unknown[]; readonly streams: readonly Stream[] } {
  const streams: Stream[] = SELECTION_SOURCE.streams.map((stream) => {
    const timed = new Map<string, "date" | "date-time">();
    if (stream.consentTime) timed.set(stream.consentTime.field, stream.consentTime.type);
    if (stream.cursorField && !timed.has(stream.cursorField)) timed.set(stream.cursorField, stream.consentTime?.type ?? "date-time");
    return {
      name: stream.name,
      primaryKey: stream.primaryKey ?? ["id"],
      required: [...stream.requiredFields],
      properties: Object.fromEntries(
        stream.fields.map((field) => [field, timed.has(field) ? { type: "string", format: timed.get(field) } : { type: "string" }])
      ),
      ...(stream.cursorField && { cursorField: stream.cursorField }),
      ...(stream.consentTime && { consentTimeField: stream.consentTime.field }),
      views: Object.entries(stream.views ?? {}).map(([id, fields]) => ({ id, label: `Fixture view ${id}`, fields: [...fields] })),
    };
  });
  const presets = Object.entries(SELECTION_SOURCE.presets ?? {}).map(([id, members]) => ({ id, streams: members }));
  const document = {
    protocol_version: "0.1.0",
    source: { kind: SELECTION_SOURCE.kind, id: SELECTION_SOURCE.id },
    declaration_version: SELECTION_FIXTURE.revision,
    display: { name: "Conformance selection fixture" },
    streams: streams.map((stream) => ({
      name: stream.name,
      semantics: "mutable_state",
      selection: { fields: true, resources: SELECTION_SOURCE.streams.find(({ name }) => name === stream.name)?.resourceSelection !== false },
      primary_key: stream.primaryKey,
      schema: { type: "object", properties: stream.properties, required: stream.required },
      ...(stream.cursorField && { cursor_field: stream.cursorField }),
      ...(stream.consentTimeField && { consent_time_field: stream.consentTimeField }),
      ...(stream.views.length > 0 && { views: stream.views }),
    })),
    ...(presets.length > 0 && { selection_presets: presets }),
  };
  return { document, presets, streams };
}

/** One record per stream, with every declared field filled: the owner then holds the source's one instance. */
function recordFor(stream: Stream): { readonly data: Record<string, unknown>; readonly id: string } {
  const data = Object.fromEntries(
    Object.entries(stream.properties).map(([field, schema]) => {
      const format = object(schema).format;
      if (stream.primaryKey.length > 1 && stream.primaryKey.includes(field)) {
        return [field, field === stream.primaryKey[0] ? "Catalogue A" : "Second"];
      }
      return [field, format === "date" ? DATE : format === "date-time" ? DATE_TIME : `synthetic ${field}`];
    })
  );
  const id = stream.primaryKey.length > 1 ? stream.primaryKey.map((field) => String(data[field])).join("/") : String(data.id ?? "fixture-1");
  return { id, data };
}

export async function seedSelectionSource(options: {
  readonly queryBase: string;
  readonly run: KitRun;
  readonly session?: RouteContext["session"];
}): Promise<SeededSelection> {
  const { queryBase, run, session } = options;
  const { routes = {}, sourceAliases = {}, ownerReadScope = {} } = run.parameters;
  const { declarationSubmit: declare, ingest } = routes;
  const declareDocument = declarationDocumentMember({ run, session: async () => session });
  const context = routeContext(run, session);
  const ownerToken = context.credentials.owner;
  if (!(ingest && (declareDocument || declare))) {
    throw stop.control("seed", "The declaration and ingest routes, to load the suite's authorization fixture source");
  }
  if (ownerToken === undefined) {
    throw stop.control("identities.owner", "An owner credential, to read the seeded records back");
  }
  const sourceId = SELECTION_SOURCE.id;
  const alias = sourceAliases[sourceId];
  if (alias === undefined) {
    throw stop.control("seed", "A source alias for the suite's authorization fixture source (parameters.sourceAliases)");
  }
  const { document, presets, streams } = selectionDescriptors();
  const values = {
    ...baseValues(run),
    source: sourceId,
    sourceAlias: alias,
    streams: streams.map((stream) => ({ ...stream, views: stream.views.length > 0 ? stream.views : undefined })),
    presets,
    declaration: { source: { id: sourceId, name: "Conformance selection fixture", version: SELECTION_FIXTURE.revision }, streams },
  };
  if (declareDocument !== undefined) {
    const declared = await declareDocument(document);
    if (declared === null) {
      throw stop.control("seed", "The declaration document route did not produce an admission answer");
    }
    if (!declared.accepted) {
      throw new ProductAnswer("authorization.declare", {
        status: declared.status ?? 0,
        body: declared.body,
        ...(declared.request === undefined ? {} : { request: declared.request }),
      });
    }
  } else if (declare !== undefined) {
    const declared = await callRoute(declare, values, context);
    if (!accepted(declared.reply.status)) {
      throw new ProductAnswer("authorization.declare", {
        status: declared.reply.status,
        body: declared.reply.json,
        request: { method: declare.method, url: `${run.bases.as ?? ""}` },
      });
    }
  }
  for (const stream of streams) {
    const { id, data } = recordFor(stream);
    const row = { id, key: id, emittedAt: DATE_TIME, data };
    const sent = await callRoute(ingest, { ...values, stream: stream.name, records: [row] }, context);
    if (!accepted(sent.reply.status)) {
      throw new ProductAnswer("authorization.seed", {
        status: sent.reply.status,
        body: sent.reply.json,
        request: { method: ingest.method, url: `${run.bases.rs ?? ""}` },
      });
    }
  }
  const scope = Object.fromEntries(
    Object.entries(ownerReadScope).map(([name, value]) => [name, String(expandTemplate(value, values, run.secrets))])
  );
  const main = SELECTION_FIXTURE.stream;
  const read = await request(queryBase, `${queryBase}/streams/${encodeURIComponent(main)}/records`, {
    token: ownerToken,
    query: { ...scope, limit: "10" },
  });
  const rows = Array.isArray(object(read.json).data) ? (object(read.json).data as unknown[]).map(object) : [];
  const handles = new Set(rows.map((row) => row.instance_id).filter((id): id is string => typeof id === "string"));
  const [instanceId] = [...handles];
  if (read.status !== 200 || instanceId === undefined || handles.size !== 1) {
    throw stop.fixture(
      "seed-not-present",
      instanceId === undefined
        ? "The suite's authorization fixture records cannot be read back through the owner read"
        : "The suite's authorization fixture records are stored under more than one instance"
    );
  }
  return { instanceId, declaration: document, sourceId };
}
