// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Which lifecycle operation a request, as the proxy would forward it, names. The answer is "write" or "query" only
// when the request has the canonical shape the product's route reads (personal-server-ts
// packages/core/src/pdpp-http/pdpp-auth.ts:2682 grantLifecycle; packages/core/src/pdpp/lifecycle.ts:291
// handleLifecycleRequest). Anything else is `undefined`: never held, never credited to a case waiting for a hold.

export type LifecycleOperation = "write" | "query";

const FORM = "application/x-www-form-urlencoded";
/** Fields only a report or retention write carries; a query or a delete write carries none of them (lifecycle.ts:346-376). */
const REPORT_FIELDS = ["report", "instruction_id", "reported_at", "retained_until", "retention_basis", "retention_scope"];

export function classifyLifecycleRequest(request: {
  readonly method: string;
  readonly path: string;
  /** The representation sent on to the product, as raw `[name, value, ...]`. */
  readonly forwardedHeaders: readonly string[];
  readonly requestBody: Buffer;
}): LifecycleOperation | undefined {
  if (request.method !== "POST") return undefined;
  const url = URL.parse(request.path, "http://proxy.invalid");
  if (!url) return undefined;
  // A query string could carry a second field the route never reads, so a request that has one is ambiguous.
  if (url.pathname !== "/pdpp/v1/grant-lifecycle" || url.search !== "") return undefined;
  // The route reads the form only when the content type contains the lowercase form type, compared case-sensitively
  // (pdpp-auth.ts grantLifecycle); a body coding or a repeated content type leaves what it reads unestablished.
  const named = (name: string) => request.forwardedHeaders.flatMap((value, i) =>
    i % 2 === 0 && value.toLowerCase() === name ? [request.forwardedHeaders[i + 1]!] : []);
  const types = named("content-type");
  if (types.length !== 1 || !types[0]!.includes(FORM) || named("content-encoding").length > 0) return undefined;
  const fields = new URLSearchParams(request.requestBody.toString("utf8"));
  // The route rejects a repeated single field, so a repeat is not an operation it decides.
  for (const name of new Set(fields.keys())) if (name !== "grant_id" && fields.getAll(name).length > 1) return undefined;
  const grantIds = fields.getAll("grant_id");
  const token = fields.getAll("token");
  if (grantIds.length !== 1 || grantIds[0] === "" || token.length !== 1 || token[0] === "") return undefined;
  if (REPORT_FIELDS.some((name) => fields.has(name))) return undefined;
  // The route rejects any hint other than these two, including an empty one, before it decides the operation.
  const hint = fields.get("token_type_hint");
  if (hint !== null && hint !== "access_token" && hint !== "refresh_token") return undefined;
  const disposition = fields.getAll("pdpp_disposition");
  // The lifecycle route takes only delete; keep belongs to the owner's route and is a 400 here.
  if (disposition.length === 1) return disposition[0] === "delete" ? "write" : undefined;
  return disposition.length === 0 ? "query" : undefined;
}
