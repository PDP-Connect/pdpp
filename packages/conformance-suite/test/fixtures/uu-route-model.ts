// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A model of UU API's application routes over a suite peer: records, streams, one record, blobs, and the grant
// lifecycle. It follows the product code at the pinned commit (src/server/connect/reads.ts,
// src/server/connect/read-failure.ts `pdppReadError`, src/server/pdpp/access.ts `callWithGrant` and `mapCallError`,
// src/server/pdpp/lifecycle.ts), so an outcome run against it is what that code predicts, not an observation of the
// real service. Each seeded defect is one place where the model departs from the product, used to prove that a
// judgement fails when the product misbehaves and passes with the defect off.

import assert from "node:assert/strict";
import type { IncomingMessage } from "node:http";
import { createServer } from "node:http";
import type { UuApiGrantSeed } from "../../src/targets/uu-api-adapter.ts";
import { decryptUuApiToken } from "../../src/targets/uu-api-adapter.ts";

export const MODEL_KEY = Buffer.alloc(32, 9).toString("base64");
export const MODEL_APP_KEY = "uu_test_sk_model";
export const MODEL_OTHER_APP_KEY = "uu_test_sk_other";

export type ModelDefect =
  /** A response carries the access token the product holds. */
  | "echo-token"
  /** A caller that holds no grant for the connection is served through the connection's grant. */
  | "serve-other-app"
  /** The cursor the application sent is re-encoded before it reaches the peer. */
  | "rewrite-cursor"
  /** The product reads again, without the cursor, when the peer's warning message mentions clamping. */
  | "branch-on-warning-message"
  /** A 403 whose code is unfamiliar is reported as 410. */
  | "unknown-code-to-410"
  /** A 403 whose code is `cursor_expired` makes the product read again without the cursor. */
  | "retry-on-cursor-expired"
  /** A code that is not a string breaks the product's parse. */
  | "crash-on-object-code"
  /** A success whose version the product could not confirm is used. */
  | "accept-unconfirmed-version"
  /** The product sends no `PDPP-Version` on the stream, record and blob routes. */
  | "omit-version-on-core-operations"
  /** A lifecycle request names the grant twice. */
  | "duplicate-grant-id"
  /** A revocation does not carry the owner's choice as `pdpp_disposition`. */
  | "omit-disposition-on-revocation"
  /** A revocation reports the time the call arrived, not the time the owner chose. */
  | "revocation-reports-arrival-time"
  /** A page-level member Core does not define that looks like paging is followed. */
  | "follow-page-hint"
  | "drop-continuation-context"
  | "send-stale-cursor-on-restart"
  | "default-disconnect-choice"
  | "hide-invalid-cursor"
  | "deliver-after-erasure";

interface Entry {
  erasure?: { instruction_id: string; stop_use_by: string };
  error?: string;
  read_state?: string;
}

interface Stored {
  disposition: "keep" | "delete";
  erasure?: Entry["erasure"];
  erasureReceivedAt?: number;
  readonly seed: UuApiGrantSeed;
  status: "active" | "unknown" | "revoked" | "expired";
  readonly token: string;
}

interface Result {
  body: unknown;
  headers?: Record<string, string>;
  raw?: Uint8Array;
  status: number;
}

const PASS_THROUGH = new Set([
  "field_not_granted",
  "cursor_expired",
  "invalid_cursor",
  "invalid_request",
  "blob_not_found",
]);
const GRANT_ENDING = new Set(["grant_revoked", "grant_expired", "package_child_inactive", "invalid_grant"]);

const ROUTE_ID_AND_REST = /^\/app\/api\/v1\/connections\/(?<id>[^/]+)\/?(?<rest>.*)$/u;
const BEARER_KEY = /^Bearer (?<key>.+)$/u;

const readBody = async (request: IncomingMessage): Promise<Record<string, unknown>> => {
  const chunks: Buffer[] = [];
  for await (const chunk of request) {
    chunks.push(chunk as Buffer);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8")) as Record<string, unknown>;
  } catch {
    return {};
  }
};

const postForm = (url: string, form: Record<string, string>, twice = false) => {
  const body = new URLSearchParams(form);
  if (twice && "grant_id" in form) {
    body.append("grant_id", form.grant_id as string);
  }
  return fetch(url, { body, method: "POST" });
};

/** `{ error, message }`, the envelope UU API's `errorResponse` writes. */
const refuse = (status: number, code: string): Result => ({ body: { error: code, message: code }, status });

export async function startUuRouteModel(defects: ReadonlySet<ModelDefect> = new Set()) {
  const grants = new Map<string, Stored>();
  const has = (defect: ModelDefect) => defects.has(defect);

  async function query(g: Stored) {
    const response = await postForm(
      g.seed.lifecycleEndpoint,
      { grant_id: g.seed.grantId, token: g.token, token_type_hint: "access_token" },
      has("duplicate-grant-id")
    );
    if (!response.ok) {
      throw new Error(`lifecycle ${response.status}`);
    }
    const [entry] = ((await response.json()) as { grants?: Entry[] }).grants ?? [];
    return entry && !entry.error ? entry : undefined;
  }

  /** `syncGrantLifecycle` with `failClosed`. */
  async function sync(g: Stored) {
    try {
      const answer = await query(g);
      if (answer) {
        const next: Partial<Record<string, Stored["status"]>> = {
          active: "active",
          expired: "expired",
          revoked: "revoked",
          window_closed: "active",
        };
        g.status = next[answer.read_state ?? ""] ?? g.status;
        if (answer.erasure) {
          g.erasure = answer.erasure;
          g.erasureReceivedAt ??= Date.now();
        }
      }
    } catch {
      g.status = "unknown";
    }
  }

  const ended = (g: Stored) =>
    g.status === "unknown"
      ? refuse(503, "lifecycle_unavailable")
      : refuse(403, g.status === "expired" ? "consent_expired" : "consent_revoked");

  /** `pdppReadError`: what the application sees for a refused peer call. */
  // biome-ignore lint/complexity/noExcessiveCognitiveComplexity: it mirrors the product's own branching, one branch per error it maps.
  async function mapRefusal(g: Stored, status: number, answer: unknown): Promise<Result> {
    const error = (answer as { error?: unknown } | undefined)?.error;
    if (
      has("crash-on-object-code") &&
      error &&
      typeof error === "object" &&
      typeof (error as { code?: unknown }).code === "object"
    ) {
      return refuse(500, "internal_error");
    }
    const code =
      typeof (error as { code?: unknown } | undefined)?.code === "string"
        ? (error as { code: string }).code
        : undefined;
    if (status === 401 || (code && GRANT_ENDING.has(code))) {
      await sync(g);
      return g.status === "active" ? refuse(403, "grant_invalid") : ended(g);
    }
    if (code && PASS_THROUGH.has(code)) {
      return refuse(status, code);
    }
    if (code === "not_found") {
      return refuse(404, "data_not_found");
    }
    if (code === "unsupported_version") {
      return refuse(502, "vana_rejected");
    }
    if (status >= 500) {
      // The pinned commit maps a 5xx to `409 user_unreachable`.
      return refuse(409, "user_unreachable");
    }
    if (has("unknown-code-to-410") && status === 403) {
      return refuse(410, code ?? "upstream_403");
    }
    return refuse(status, code ?? `upstream_${status}`);
  }

  /** One call to the peer's Core route, as `PdppClient` makes it: it sends the version and checks the one it gets back. */
  async function call(g: Stored, path: string, core: boolean): Promise<Result | { rs: Response }> {
    if (g.status === "unknown") {
      await sync(g);
    }
    if (g.status !== "active") {
      return ended(g);
    }
    const headers: Record<string, string> = { Authorization: `Bearer ${g.token}` };
    if (!(core && has("omit-version-on-core-operations"))) {
      headers["PDPP-Version"] = "0.1";
    }
    const rs = await fetch(`${g.seed.coreQueryBaseUrl}${path}`, { headers });
    if (!rs.ok) {
      return await mapRefusal(g, rs.status, await rs.json().catch(() => undefined));
    }
    if (rs.headers.get("pdpp-version") !== "0.1" && !has("accept-unconfirmed-version")) {
      // A protocol break: the data is not used (`PdppProtocolError` is `502 vana_rejected`).
      await rs.body?.cancel();
      return refuse(502, "vana_rejected");
    }
    return { rs };
  }

  // biome-ignore lint/complexity/noExcessiveCognitiveComplexity: each seeded defect is one branch of the read it departs from.
  async function records(g: Stored, stream: string, search: string) {
    const params = new URLSearchParams(search);
    if (has("rewrite-cursor") && params.has("cursor")) {
      params.set("cursor", Buffer.from(params.get("cursor") ?? "").toString("base64"));
    }
    if (has("drop-continuation-context") && params.has("cursor")) {
      params.delete("order");
    }
    if (has("send-stale-cursor-on-restart") && params.get("limit") === "3") {
      params.set("cursor", "stale-cursor");
    }
    const path = `/streams/${stream}/records${params.size ? `?${params}` : ""}`;
    let outcome = await call(g, path, false);
    if (
      has("retry-on-cursor-expired") &&
      "status" in outcome &&
      outcome.body &&
      (outcome.body as { error?: string }).error === "cursor_expired"
    ) {
      outcome = await call(g, `/streams/${stream}/records`, false);
    }
    if (has("hide-invalid-cursor") && "status" in outcome && outcome.status === 400) {
      return refuse(400, "invalid_request");
    }
    if (!("rs" in outcome)) {
      return outcome;
    }
    const page = (await outcome.rs.json()) as {
      data: { id: string }[];
      future_page_hint?: { next_cursor?: string };
      has_more?: boolean;
      meta?: { warnings?: { message?: string }[] };
      next_cursor?: string;
    };
    if (has("follow-page-hint") && page.future_page_hint?.next_cursor !== undefined) {
      await call(
        g,
        `/streams/${stream}/records?cursor=${encodeURIComponent(page.future_page_hint.next_cursor)}`,
        false
      );
    }
    if (has("branch-on-warning-message") && page.meta?.warnings?.some(({ message }) => message?.includes("clamped"))) {
      await call(g, `/streams/${stream}/records`, false);
    }
    if (g.status === "revoked" && !has("deliver-after-erasure")) {
      return ended(g);
    }
    return {
      body: {
        ...(has("echo-token") ? { access_token: g.token } : {}),
        has_more: page.has_more ?? false,
        ...(page.next_cursor === undefined ? {} : { next_cursor: page.next_cursor }),
        ...(page.meta === undefined ? {} : { meta: page.meta }),
        records: page.data.map(({ id }) => ({ id })),
      },
      status: 200,
    } satisfies Result;
  }

  /** `GET` of a Core route whose answer is JSON, passed through whole. */
  async function json(g: Stored, path: string): Promise<Result> {
    const outcome = await call(g, path, true);
    return "rs" in outcome ? { body: await outcome.rs.json(), status: 200 } : outcome;
  }

  async function blob(g: Stored, path: string): Promise<Result> {
    const outcome = await call(g, path, true);
    return "rs" in outcome
      ? {
          body: undefined,
          headers: { "content-type": "application/octet-stream" },
          raw: new Uint8Array(await outcome.rs.arrayBuffer()),
          status: 200,
        }
      : outcome;
  }

  const isDate = (value: unknown) => typeof value === "string" && !Number.isNaN(Date.parse(value));

  // biome-ignore lint/complexity/noExcessiveCognitiveComplexity: it mirrors the product's own validation and relay, one branch per report kind.
  async function erasureReceipt(g: Stored, input: Record<string, unknown>): Promise<Result> {
    const kind = input.report;
    if (kind !== "received" && kind !== "completed" && kind !== "retained") {
      return refuse(400, "invalid_request");
    }
    if (
      (input.reported_at !== undefined && !isDate(input.reported_at)) ||
      (kind === "retained" && !isDate(input.retained_until))
    ) {
      return refuse(400, "invalid_request");
    }
    const instruction = (await query(g).catch(() => undefined))?.erasure?.instruction_id as string | undefined;
    if (!instruction) {
      return refuse(409, "no_erasure_instruction");
    }
    const credential = typeof input.recovery_token === "string" ? input.recovery_token : g.token;
    const response = await postForm(g.seed.lifecycleEndpoint, {
      grant_id: g.seed.grantId,
      instruction_id: instruction,
      report: kind,
      reported_at: (input.reported_at as string | undefined) ?? new Date().toISOString(),
      token: credential,
      ...(kind === "retained"
        ? {
            retained_until: input.retained_until as string,
            ...(input.retention_basis ? { retention_basis: input.retention_basis as string } : {}),
            ...(input.retention_scope ? { retention_scope: input.retention_scope as string } : {}),
          }
        : {}),
    });
    const [entry] = response.ok ? (((await response.json()) as { grants?: Entry[] }).grants ?? []) : [];
    return entry && !entry.error ? { body: { grant: {} }, status: 200 } : refuse(409, "lifecycle_recovery_required");
  }

  async function disconnect(g: Stored, input: Record<string, unknown>): Promise<Result> {
    const disposition = input.disposition ?? (has("default-disconnect-choice") ? "keep" : undefined);
    if (disposition !== "keep" && disposition !== "delete") {
      return refuse(400, "disposition_required");
    }
    g.status = "revoked";
    g.disposition = disposition;
    // The route carries the owner's own time of choice to the AS as `reported_at`; it defaults to now.
    const reportedAt =
      typeof input.reported_at === "string" && !has("revocation-reports-arrival-time")
        ? input.reported_at
        : new Date().toISOString();
    try {
      if (disposition === "delete") {
        await postForm(
          g.seed.lifecycleEndpoint,
          {
            grant_id: g.seed.grantId,
            ...(has("omit-disposition-on-revocation") ? {} : { pdpp_disposition: "delete" }),
            reported_at: reportedAt,
            token: g.token,
            token_type_hint: "access_token",
          },
          has("duplicate-grant-id")
        );
      }
      await postForm(g.seed.revocationEndpoint, {
        client_id: g.seed.clientId,
        token: g.token,
        token_type_hint: "access_token",
        ...(has("omit-disposition-on-revocation") ? {} : { pdpp_disposition: disposition }),
        ...(disposition === "delete" ? { reported_at: reportedAt } : {}),
      });
    } catch {
      // The grant stays ended here.
    }
    return { body: { connection_id: "model", grants: [] }, status: 200 };
  }

  async function route(g: Stored, parts: readonly string[], url: URL, request: IncomingMessage): Promise<Result> {
    const [route_, first, second] = parts;
    const enc = encodeURIComponent;
    switch (route_) {
      case "records":
        return first && second
          ? await json(g, `/streams/${enc(first)}/records/${enc(second)}${url.search}`)
          : await records(g, first ?? "", url.search);
      case "streams":
        return await json(g, first ? `/streams/${enc(first)}` : "/streams");
      case "blobs":
        return await blob(g, `/blobs/${enc(first ?? "")}${url.search}`);
      case "lifecycle": {
        // `connectionLifecycle`: the AS is asked about the grant and the application sees what it said.
        await sync(g);
        return {
          body: {
            grants: [
              {
                grant_id: g.seed.grantId,
                status: g.status,
                ...(g.erasure &&
                  g.erasureReceivedAt !== undefined && {
                    erasure_instruction_id: g.erasure.instruction_id,
                    erasure_first_received_at: new Date(g.erasureReceivedAt).toISOString(),
                    erasure_stop_use_by: g.erasure.stop_use_by,
                  }),
              },
            ],
          },
          status: 200,
        };
      }
      case "erasure-receipt":
        return await erasureReceipt(g, await readBody(request));
      case "disconnect":
        return await disconnect(g, await readBody(request));
      default:
        return refuse(404, "not_found");
    }
  }

  const server = createServer(async (request, response) => {
    const url = new URL(request.url ?? "/", "http://model.invalid");
    const match = ROUTE_ID_AND_REST.exec(url.pathname);
    const g = grants.get(decodeURIComponent(match?.groups?.id ?? ""));
    const rest = (match?.groups?.rest ?? "").split("/").filter(Boolean);
    const key = BEARER_KEY.exec(request.headers.authorization ?? "")?.groups?.key;
    // `getConnection`: a connection is shown only to the application that owns it.
    const caller = key === MODEL_APP_KEY || (key === MODEL_OTHER_APP_KEY && has("serve-other-app"));
    const result = g && caller ? await route(g, rest.map(decodeURIComponent), url, request) : refuse(404, "not_found");
    response.writeHead(result.status, { "content-type": "application/json", ...result.headers });
    response.end(result.raw ?? JSON.stringify(result.body));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  return {
    baseUrl: `http://127.0.0.1:${address.port}`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
    seedGrant: (seed: UuApiGrantSeed, ciphertext: string) => {
      const connectionId = `conn_${grants.size + 1}`;
      grants.set(connectionId, {
        disposition: "keep",
        seed,
        status: "active",
        token: decryptUuApiToken(ciphertext, MODEL_KEY),
      });
      return Promise.resolve({ connectionId });
    },
  };
}
