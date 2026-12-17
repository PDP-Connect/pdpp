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
import { ProductAnswer } from "../product-answer.ts";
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
  const set = new Set<string>(["declaration (the declaration version)", "stream.properties"]);
  if (submission.selectionPresets !== undefined) set.add("declaration (the presets)");
  for (const stream of submission.streams) {
    for (const member of ["cursorField", "consentTimeField", "primaryKey"] as const) {
      if (stream[member] !== undefined && !carries(template, CARRIED_BY[member] as string)) set.add(CARRIED_BY[member] as string);
    }
  }
  if (carries(template, "stream.properties")) set.delete("stream.properties");
  return [...set];
}

/** The stream descriptors the seed's templates take, from one submitted stream. Fields not in a schema are plain strings. */
function descriptorOf(stream: SourceDeclarationSubmission["streams"][number]) {
  const schema = plainObject(stream.schema);
  const properties = Object.keys(plainObject(schema.properties)).length > 0 ? plainObject(schema.properties) : Object.fromEntries(stream.fields.map((field) => [field, { type: "string" }]));
  return {
    name: stream.name,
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
        ...(submission.selectionPresets && { presets: submission.selectionPresets.map((preset) => ({ id: preset.name, streams: [...preset.streams] })) }),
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
 * The `submitDeclarationDocument` member, or undefined when the kit declares no `declarationDocumentSubmit` route. The
 * route's whole body is `{document}` (route-rules.ts), so the product receives the exact document the case wrote, every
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
    const session = route.as === "owner" ? await input.session?.() : undefined;
    const sent = await callRoute(route, { ...baseValues(run), document }, routeContext(run, session));
    const { status, json } = sent.reply;
    const body = plainObject(json);
    const errorCode = text(body.error) ?? text(plainObject(body.error).code);
    const accepted = status >= 200 && status < 300;
    const version = text(sent.returned.declarationVersion);
    const source = text(sent.returned.declarationSource);
    const digest = text(sent.returned.declarationDigest);
    const decoded = accepted && errorCode === undefined &&
      version !== undefined && version === document.declaration_version &&
      source !== undefined && source === plainObject(document.source).id &&
      digest !== undefined && /^[0-9a-f]{64}$/u.test(digest);
    return {
      accepted,
      ...(decoded && { decisionSource: "decoded-admission" as const, retainedDigest: digest }),
      status,
      body: json,
      request: sentRequestOf(sent),
      ...(errorCode !== undefined && { errorCode }),
    };
  };
}


/** Only a decoded acceptance or a declaration-specific refusal classifies a document. */
export async function admitDeclarationDocument(
  submit: NonNullable<ReturnType<typeof declarationDocumentMember>>,
  document: unknown,
  protectedResource?: string
): Promise<"accepted" | "rejected" | "violation"> {
  if (protectedResource !== undefined) {
    throw stop.control("declarations.protected-resource", "A protected-resource binding input on declaration admission");
  }
  const outcome = await submit(plainObject(document));
  if (outcome?.decisionSource === "decoded-admission") return "accepted";
  const refusal = plainObject(outcome?.body);
  if (outcome?.status === 400 && outcome.errorCode !== undefined && DECLARATION_REFUSALS.has(outcome.errorCode) &&
      text(refusal.error_description) !== undefined) return "rejected";
  throw new ProductAnswer("declarations.admit", {
    status: outcome?.status ?? 0,
    body: outcome?.body,
    ...(outcome?.request && { request: outcome.request }),
  });
}

const DECLARATION_REFUSALS = new Set([
  "insecure_scheme", "private_address", "too_many_redirects", "too_large", "fetch_failed", "invalid_document",
  "digest_mismatch", "source_id_mismatch", "untrusted_source", "declaration_equivocation", "unsupported_version",
]);
