// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A candidate source declaration offered to the product through the kit's own `declarationSubmit` route, and the
// product's answer to it (the `submitDeclaration` member). The suite fills the same descriptors the seed sends
// (selection-seed.ts): the source, each stream's name, properties, required fields, primary key and time fields, and the
// presets. The product's answer is its own: the status, its error code, and, where the kit maps it (`returns.
// declarationVersion`), the version the product's reply says it admitted.
//
// The route template decides what reaches the product. A member the case sets that the template does not carry would
// never reach the product, and the case would judge a document the product never saw: the member stops instead.

import type { DeclarationOutcome, SourceDeclarationSubmission } from "../adapter.ts";
import { stop } from "../case-stop.ts";
import { sentRequestOf } from "../journey/api-approval.ts";
import { baseValues, type KitRun, routeContext } from "../kit/kit-config.ts";
import { plainObject, text } from "../kit/reply-reading.ts";
import { callRoute, type RouteContext } from "../kit/route-template.ts";

/** The descriptor value each submission member travels in, as the seed's route templates name them (contract 4.4, 6.3). */
const CARRIED_BY: Readonly<Record<string, string>> = {
  cursorField: "stream.cursorField",
  consentTimeField: "stream.consentTimeField",
  primaryKey: "stream.primaryKey",
  schema: "stream.properties",
};

const carries = (template: string, name: string) => template.includes(`{${name}}`) || template.includes(`{${name}?}`);

/**
 * The members a submission sets that the route cannot carry. A template that sends the whole `{declaration}` carries
 * them all (the version and the presets travel only there); one that writes the streams by descriptor carries each
 * stream member its descriptor names, and neither the version nor the presets.
 */
export function uncarried(template: string, submission: SourceDeclarationSubmission): string[] {
  if (carries(template, "declaration")) return [];
  const set = new Set<string>(["stream.properties"]);
  // The version and the presets travel in the whole `{declaration}`, or each in its own member of it.
  if (!carries(template, "declaration.source.version")) set.add("declaration (the declaration version)");
  if (submission.selectionPresets !== undefined && !carries(template, "declaration.presets")) set.add("declaration (the presets)");
  for (const stream of submission.streams) {
    for (const member of ["cursorField", "consentTimeField", "primaryKey"] as const) {
      if (stream[member] !== undefined && !carries(template, CARRIED_BY[member] as string)) set.add(CARRIED_BY[member] as string);
    }
  }
  if (carries(template, "stream.properties")) set.delete("stream.properties");
  return [...set];
}

/** A preset in Core Section 6 shape: its id and label, each stream a member naming the stream and its fields. */
function presetOf(preset: { readonly name: string; readonly streams: readonly string[] }) {
  return { id: preset.name, name: preset.name, label: preset.name, streams: preset.streams.map((name) => ({ name, fields: ["*"] })) };
}

/** Core Section 4's blob reference: the object a record producer emits, before the resource server adds `fetch_url`. */
const BLOB_REF_SCHEMA = {
  type: "object",
  properties: { blob_id: { type: "string" }, mime_type: { type: "string" }, size_bytes: { type: "integer" }, sha256: { type: "string" } },
  required: ["blob_id", "mime_type", "size_bytes", "sha256"],
} as const;

/** The schema of a fixture field with no declared schema: `blob_ref` is Core's blob object, every other field a string. */
export function fixtureFieldSchema(field: string, format?: "date" | "date-time"): Record<string, unknown> {
  if (field === "blob_ref") return BLOB_REF_SCHEMA;
  return format === undefined ? { type: "string" } : { type: "string", format };
}

/** The stream descriptors the seed's templates take, from one submitted stream. Fields not in a schema use fixtureFieldSchema. */
function descriptorOf(stream: SourceDeclarationSubmission["streams"][number]) {
  const schema = plainObject(stream.schema);
  const properties = Object.keys(plainObject(schema.properties)).length > 0 ? plainObject(schema.properties) : Object.fromEntries(stream.fields.map((field) => [field, fixtureFieldSchema(field)]));
  return {
    name: stream.name,
    // The synthetic typed declaration uses the same ordinary default as the cast seed.
    semantics: "mutable_state" as const,
    properties,
    required: Array.isArray(schema.required) ? schema.required : [],
    // A case that names no key leaves it to the suite: `id` when the stream declares it, else its first field.
    primaryKey: stream.primaryKey ? [...stream.primaryKey] : stream.fields.includes("id") ? ["id"] : stream.fields.slice(0, 1),
    ...(stream.cursorField !== undefined && { cursorField: stream.cursorField }),
    ...(stream.consentTimeField !== undefined && { consentTimeField: stream.consentTimeField }),
  };
}

/** The `submitDeclaration` member, or undefined when the kit declares no declaration route. */
export function declarationSubmitMember(input: {
  readonly run: KitRun;
  readonly session?: () => Promise<RouteContext["session"]>;
}): ((submission: SourceDeclarationSubmission) => Promise<DeclarationOutcome | null>) | undefined {
  const { run } = input;
  const route = run.parameters.routes?.declarationSubmit;
  if (route === undefined) return undefined;
  const template = JSON.stringify(route);
  return async (submission) => {
    const missing = uncarried(template, submission);
    if (missing.length > 0) {
      throw stop.control("declarationSubmit", `A declaration route that carries ${missing.join(", ")}, so the product receives the declaration the case built`);
    }
    const streams = submission.streams.map(descriptorOf);
    const sourceId = submission.source.id;
    const values = {
      ...baseValues(run),
      source: sourceId,
      sourceAlias: run.parameters.sourceAliases?.[sourceId] ?? sourceId,
      streams,
      declaration: {
        source: { id: sourceId, kind: submission.source.kind, name: sourceId, version: submission.declarationVersion },
        streams,
        ...(submission.selectionPresets && { presets: submission.selectionPresets.map(presetOf) }),
      },
    };
    const sent = await callRoute(route, values, routeContext(run, await input.session?.()));
    const { status, json } = sent.reply;
    const body = plainObject(json);
    const errorCode = text(body.error) ?? text(plainObject(body.error).code);
    // The product's reply names the version it admitted, where the kit says it does: that is its decoded decision.
    const decoded = status >= 200 && status < 300 && text(sent.returned.declarationVersion) === submission.declarationVersion;
    return {
      accepted: status >= 200 && status < 300,
      status,
      body: json,
      request: sentRequestOf(sent),
      ...(decoded && { decisionSource: "decoded-admission" as const }),
      ...(errorCode !== undefined && { errorCode }),
    };
  };
}

/**
 * A member the case left out of the document must not stop the document reaching the product: read each companion as
 * optional, so the body omits it.
 */
function optionalDeclarationCompanions(value: unknown): unknown {
  if (typeof value === "string" && (
    value === "{sourceAlias}" || /^\{document\.(declaration_version|source\.id|publisher\.id|display\.name)\}$/u.test(value)
  )) return value.slice(0, -1) + "?}";
  if (Array.isArray(value)) return value.map(optionalDeclarationCompanions);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([key, member]) => [key, optionalDeclarationCompanions(member)]));
  }
  return value;
}

/**
 * The `submitDeclarationDocument` member, or undefined when the kit declares no `declarationDocumentSubmit` route. The
 * route embeds `{document}` unchanged, so the product receives the exact document the case wrote, every
 * member included, the one under test among them. The answer is the product's own: its status and error code.
 */
export function declarationDocumentMember(input: {
  readonly run: KitRun;
  readonly session?: () => Promise<RouteContext["session"]>;
}): ((document: Readonly<Record<string, unknown>>) => Promise<DeclarationOutcome | null>) | undefined {
  const { run } = input;
  const route = run.parameters.routes?.declarationDocumentSubmit;
  if (route === undefined) return undefined;
  return async (document) => {
    const sourceId = text(plainObject(document.source).id);
    // As for every other route: the kit's name for the source, else the source's own id.
    const sourceAlias = sourceId === undefined ? undefined : (run.parameters.sourceAliases?.[sourceId] ?? sourceId);
    const bodyRoute = { ...route, body: optionalDeclarationCompanions(route.body) };
    const sent = await callRoute(bodyRoute, { ...baseValues(run), document, sourceAlias }, routeContext(run, await input.session?.()));
    const { status, json } = sent.reply;
    const body = plainObject(json);
    const errorCode = text(body.error) ?? text(plainObject(body.error).code);
    // Where the kit maps `returns.declarationVersion`, a reply that names the version the document carried is the
    // product's decoded admission, as for `declarationSubmit`.
    const admitted = text(sent.returned.declarationVersion);
    const retainedDigest = text(sent.returned.retainedDigest);
    const decoded = status >= 200 && status < 300 && admitted !== undefined && admitted === text(document.declaration_version);
    return {
      accepted: status >= 200 && status < 300,
      status,
      body: json,
      request: sentRequestOf(sent),
      ...(decoded && { decisionSource: "decoded-admission" as const }),
      // What the acknowledgment names as the retained revision, where the kit maps `returns.retainedDigest` (5.10-4 judges
      // equivocation from it when the product serves no readback).
      ...(retainedDigest !== undefined && /^[0-9a-f]{64}$/u.test(retainedDigest) && decoded && { retainedDigest }),
      ...(errorCode !== undefined && { errorCode }),
    };
  };
}

/**
 * The product's class of answer to one declaration document, for the cases that only need to know whether it was admitted:
 * `accepted` (2xx), `rejected` (a 4xx the product wrote as a refusal with its own error code), and `violation` for any
 * other answer, which says nothing about the document (no credential accepted, a 5xx, a throttle, no code). A credential
 * the product did not accept never reads as a refusal of the document.
 */
export function admissionClass(outcome: DeclarationOutcome | null): "accepted" | "rejected" | "violation" {
  if (outcome === null || outcome.status === undefined) return "violation";
  if (outcome.accepted) return outcome.status >= 200 && outcome.status < 300 ? "accepted" : "violation";
  const { status } = outcome;
  const refusal = status >= 400 && status < 500 && ![401, 403, 408, 429].includes(status) && typeof outcome.errorCode === "string" && /^[a-z][a-z0-9_:-]*$/u.test(outcome.errorCode);
  return refusal ? "rejected" : "violation";
}
