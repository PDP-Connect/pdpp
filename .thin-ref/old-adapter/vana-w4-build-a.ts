// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { requestCore, stop } from "@pdpp/conformance-suite";
import { type OwnerActionWhy, viaServerRoute, WHY } from "./vana-owner-action-path.ts";
import { freshVersion } from "./vana-ps-decl-ops.ts";
import { connectorOf, mintOwnerToken, writeQuery } from "./vana-ps-owner.ts";

type Json = Record<string, unknown>;

/**
 * The owner view the resources source publishes: `{ id, title }`, declared once at the source level of the operator's
 * declaration (the product's accepted `views` list, packages/core/src/pdpp/declaration.ts `parseDeclaration`). The
 * server's owner stream metadata reports it on every stream that declares those fields
 * (packages/core/src/pdpp-http/stream-declarations.ts), and an owner `view=` read resolves it
 * (packages/core/src/api/pdpp-records-list.ts `ownerViewFields`).
 */
export const W4_OWNER_VIEW = { name: "titles", fields: ["id", "title"] } as const;

export function w4OwnerViews(): Json[] {
  return [{ name: W4_OWNER_VIEW.name, fields: [...W4_OWNER_VIEW.fields] }];
}

export interface ViewRevisionConfig {
  readonly baseUrl: string;
  readonly http: typeof fetch;
  /** The operator credential for POST /pdpp/declarations. */
  readonly operatorToken: string;
}

const object = (value: unknown): Json | undefined =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Json) : undefined;

/**
 * Republish the resources source with a different field list for the published owner view, through the operator's own
 * admission route (POST /pdpp/declarations): the same route that admitted the boot declaration. `change` is the
 * control the owner-sync binding case uses; `restore` publishes the boot declaration again so later cases read the
 * boot view. The product answers every question; nothing here decides an outcome.
 */
export function vanaViewRevision(config: ViewRevisionConfig, boot: () => Json) {
  let revised = false;

  const post = async (document: Json, version: string): Promise<boolean> => {
    const response = await config.http(`${config.baseUrl}/pdpp/declarations`, {
      method: "POST",
      headers: { authorization: `Bearer ${config.operatorToken}`, "content-type": "application/json" },
      body: JSON.stringify(document),
      redirect: "error",
    });
    if (response.status !== 200) return false;
    const body = object(await response.json().catch(() => undefined));
    return body?.version === version && typeof body.digest === "string";
  };

  return {
    change: async (fields: readonly string[]): Promise<void> => {
      const version = freshVersion(`${String(boot().declaration_version)}-view`);
      const declared = boot();
      const others = (Array.isArray(declared.views) ? declared.views : []).filter(
        (view) => object(view)?.name !== W4_OWNER_VIEW.name
      );
      // Only the titles view changes; every other boot view stays published, so a case reading it is unaffected.
      const document: Json = {
        ...declared,
        declaration_version: version,
        views: [...others, { name: W4_OWNER_VIEW.name, fields: [...fields] }],
      };
      revised = true;
      if (!(await post(document, version))) {
        throw stop.control(
          "resources.ownerQuery.changeView",
          "An operator-token POST /pdpp/declarations that the product answers 200 with the new version and a digest"
        );
      }
    },
    restore: async (): Promise<void> => {
      if (!revised) return;
      const version = freshVersion(`${String(boot().declaration_version)}-view-restored`);
      if (!(await post({ ...boot(), declaration_version: version }, version))) {
        throw stop.control(
          "resources.ownerQuery.changeView",
          "An operator-token POST /pdpp/declarations that restores the boot declaration after the view case"
        );
      }
      revised = false;
    },
  };
}

/** The assessed deployment, as the lead's ruling states it: Vana is assessed as the production product, never as a test deployment. */
export function vanaW4Deployment(baseUrl: string) {
  return { deployment: { purpose: "production" as const, source: new URL(baseUrl).origin } };
}

interface NarrowDeps<Grant> {
  /** The fixture stream's declared field names, in the server's order. */
  readonly fields: readonly string[];
  /** The owner-authenticated JSON POST of the lifecycle fixture (vana-ps-lifecycle.ts `ownerPost`). */
  readonly ownerPost: (path: string, body: Readonly<Record<string, unknown>>) => Promise<{ readonly status: number; readonly json?: unknown }>;
  /** The owner's narrowing pressed on Account's screen; a route name instead when it stays on the server's route. */
  readonly onScreen?: (grantId: string, disposition: string) => Promise<{ readonly screen: { readonly acknowledged: boolean } } | { readonly route: OwnerActionWhy }>;
  /** The fixture's ordinary issuance: authorize, owner review and approval, token exchange. */
  readonly issue: (options: { readonly fields: readonly string[] }) => Promise<Grant | null>;
}

/**
 * The owner's narrowing as the owner's app does it: end the wider grant with action "narrowing"
 * (POST /pdpp/v1/owner/grants/end, packages/core/src/pdpp-http/pdpp-auth.ts:2307, action values at :2325), then
 * approve a new request for the narrower fields through the same ordinary issuance every other grant uses. The
 * product's answers decide whether the old grant reads as erased and the new one as bound to the narrower fields.
 * An ending the server does not acknowledge returns null (the case reports it as the product's refusal).
 */
export function vanaOwnerNarrowing<Grant>(deps: NarrowDeps<Grant>) {
  const wider = [...deps.fields];
  const narrower = wider.slice(0, -1);
  return {
    ...(wider.length >= 2 && narrower.length >= 1 ? { narrowingFixture: { wider, narrower } } : {}),
    ownerNarrow: async (
      grantId: string,
      fields: readonly string[],
      disposition: "keep" | "delete"
    ): Promise<Grant | null> => {
      const pressed = await deps.onScreen?.(grantId, disposition);
      if (pressed && "screen" in pressed) return pressed.screen.acknowledged ? await deps.issue({ fields }) : null;
      const ended = await viaServerRoute(
        { action: "narrow", route: "POST /pdpp/v1/owner/grants/end (narrowing)", site: "vana-w4-build-a.ownerNarrow", grants: 1, why: pressed?.route ?? WHY.noPage },
        () =>
          deps.ownerPost("/pdpp/v1/owner/grants/end", {
            action: "narrowing",
            grant_ids: [grantId],
            dispositions: { [grantId]: disposition },
          })
      );
      if (ended.status !== 200 || object(object(ended.json)?.result)?.complete !== true) return null;
      return await deps.issue({ fields });
    },
  };
}

/**
 * A distinctive source value for the erasure checks: one more record, ingested through the owner's ordinary ingest route
 * into the connection the server already holds for the owner (the same route and connection as `vanaLifecycleSeed`), and
 * read back through the grant's own ordinary records read. `read` returns the record's `name` as the grant disclosed it,
 * or null when the product refused the ingest or the grant cannot read it. Nothing here is written behind the product.
 */
export function vanaSourceSentinel(config: LifecycleSeedConfig): (accessToken: string) => Promise<string | null> {
  const sentinel = `Lifecycle sentinel ${crypto.randomUUID()}`;
  let ingested: Promise<boolean> | undefined;
  const ingest = async (): Promise<boolean> => {
    const base = config.baseUrl().replace(/\/$/u, "");
    const owner = await mintOwnerToken(base, config.ownerBootstrapToken(), config.sourceId, config.http);
    if (!owner) return false;
    const listed = await config.http(`${base}/pdpp/connections?source_id=${encodeURIComponent(config.sourceId)}`, {
      headers: { authorization: `Bearer ${owner}` },
    });
    const rows = listed.ok ? object(await listed.json().catch(() => undefined))?.connections : undefined;
    const instance = (Array.isArray(rows) ? rows : [])
      .map((row) => object(row)?.connection_id)
      .find((id): id is string => typeof id === "string");
    if (instance === undefined) return false;
    const written = await config.http(`${base}/v1/streams/${encodeURIComponent(config.stream)}/records/ingest?${writeQuery(config.sourceId)}`, {
      method: "POST",
      headers: { authorization: `Bearer ${owner}`, "content-type": "application/json" },
      body: JSON.stringify([
        {
          instance,
          key: "art_sentinel",
          emitted_at: new Date().toISOString(),
          data: { id: "art_sentinel", name: sentinel, genres: ["indie"], source_updated_at: "2026-01-01T00:00:00Z" },
        },
      ]),
    });
    return written.ok;
  };
  return async (accessToken) => {
    ingested ??= ingest().catch(() => false);
    if (!(await ingested)) return null;
    const read = await requestCore(config.baseUrl().replace(/\/$/u, ""), `/v1/streams/${encodeURIComponent(config.stream)}/records`, {
      token: accessToken,
      query: { limit: "100" },
    });
    // The record carries the value as the grant's own read disclosed it; the read is the only place it is taken from.
    return read.status === 200 && JSON.stringify(read.json).includes(sentinel) ? sentinel : null;
  };
}

export interface LifecycleSeedConfig {
  /** The disposable server (the clocked one the lifecycle fixture owns). Read at each use: a restart gives a new credential. */
  readonly baseUrl: () => string;
  readonly ownerBootstrapToken: () => string;
  readonly http: typeof fetch;
  readonly sourceId: string;
  readonly stream: string;
}

/**
 * Give the disposable lifecycle server one record to read, through the owner's ordinary routes: ingest through the
 * owner ingest route (POST /v1/streams/{stream}/records/ingest) into the connection the server registered for the
 * owner at boot (GET /pdpp/connections lists it), as the launcher does for the main server (scripts/vana-target.sh
 * `ingest_stream`, shape "artists"). The disposable server boots with no records, so a recipient read there has
 * nothing to disclose and the first-recipient read case cannot observe a grant's own read.
 *
 * The record goes into that one connection and no second connection is registered: a source that holds two
 * connections answers an ordinary grant request that names no instance with a fan-in refusal, so a second
 * connection would stop every grant the lifecycle fixture issues afterwards. A connection is registered only when
 * the source lists none.
 *
 * Idempotent: it runs once per fixture. A refusal by the product leaves the server unseeded (the case then stops
 * where it did before); nothing here decides an outcome and nothing is written behind the product.
 */
export function vanaLifecycleSeed(config: LifecycleSeedConfig): () => Promise<void> {
  let done: Promise<void> | undefined;
  const run = async (): Promise<void> => {
    const base = config.baseUrl().replace(/\/$/u, "");
    const owner = await mintOwnerToken(base, config.ownerBootstrapToken(), config.sourceId, config.http);
    if (!owner) return;
    const listed = await config.http(`${base}/pdpp/connections?source_id=${encodeURIComponent(config.sourceId)}`, {
      headers: { authorization: `Bearer ${owner}` },
    });
    const rows = listed.ok ? object(await listed.json().catch(() => undefined))?.connections : undefined;
    const existing = (Array.isArray(rows) ? rows : [])
      .map((row) => object(row)?.connection_id)
      .find((id): id is string => typeof id === "string");
    let instance = existing;
    if (instance === undefined) {
      instance = `conn_${crypto.randomUUID()}`;
      const registered = await config.http(`${base}/pdpp/connections/${instance}`, {
        method: "PUT",
        headers: { authorization: `Bearer ${owner}`, "content-type": "application/json" },
        body: JSON.stringify({ source_id: config.sourceId, method_id: connectorOf(config.sourceId), label: "Lifecycle fixture" }),
      });
      if (!registered.ok) return;
    }
    await config.http(`${base}/v1/streams/${encodeURIComponent(config.stream)}/records/ingest?${writeQuery(config.sourceId)}`, {
      method: "POST",
      headers: { authorization: `Bearer ${owner}`, "content-type": "application/json" },
      body: JSON.stringify([
        {
          instance,
          key: "art_1",
          emitted_at: new Date().toISOString(),
          data: { id: "art_1", name: "Artist 1", genres: ["indie", "rock"], source_updated_at: "2026-01-01T00:00:00Z" },
        },
      ]),
    });
  };
  return () => {
    done ??= run().catch(() => undefined);
    return done;
  };
}
