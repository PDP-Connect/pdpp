// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The token family's owner-side controls, built from the kit's routes: one owner action that ends several grants, the
// owner's disabling of a grant's tokens, the owner's own view of an erasure instruction, and the owner's connection list.
// Each is the product's own answer to a request the suite sent under the owner's credential; none of them decides a case.
// A route the kit does not declare leaves its control out, so the cases that need it stop naming it.

import { stop } from "../case-stop.ts";
import { requestUrlOnWire } from "../http.ts";
import { baseValues, type KitRun, ownerLifecycleViewsOf, routeContext } from "../kit/kit-config.ts";
import { callRoute, type RouteContext, type RouteTemplate, type TemplateValues } from "../kit/route-template.ts";
import { declarationFor, decodeOwnerView } from "../owner-view-decoder.ts";
import { mintSourceCredential } from "../seed/source-connection.ts";
import { routeRefusal } from "../seed/record-writes.ts";
import { UNPROVEN_DELETION } from "../unproven-deletion.ts";
import type { OwnerErasureConfirmation, OwnerReceiptView, TokenLifecycleFamily } from "./tokens.ts";

type Owned = Pick<
  TokenLifecycleFamily,
  "observeOwnerErasureConfirmation" | "observeOwnerReceiptView" | "ownerIntrospectionScope"
> & {
  readonly controls?: Pick<NonNullable<TokenLifecycleFamily["controls"]>, "disableLifecycleToken" | "endGrants"> | undefined;
  /** The identifiers of the grants the owner's list shows now, over all its pages; undefined when it cannot all be read. */
  readonly ownerGrantIds?: (() => Promise<readonly string[] | undefined>) | undefined;
};

const object = (value: unknown): Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};

const instant = (value: unknown): number | undefined => {
  const at = typeof value === "string" ? Date.parse(value) : Number.NaN;
  return Number.isFinite(at) ? at : undefined;
};

/**
 * `mintValues`: the seeded source's values (`source`, `sourceAlias`, `instance`) for the kit's `ownerTokenMint` route. A
 * product whose own owner credential is proof of the owner only is asked again under a credential minted for the source.
 * `introspect`: the product's answer to a token question, which names the grant and client of a token to disable.
 */
/** The owner's own routes as the owner sends them: `sendAsOwner` for any route, `grantRow` for one row of the owner's grant list. */
export function kitOwnerReads(run: KitRun, mintValues: () => Promise<TemplateValues>) {
  const routes = run.parameters.routes ?? {};
  const mint = routes.ownerTokenMint;
  const mintedContext = async (context: RouteContext): Promise<RouteContext | undefined> => {
    if (!mint) return undefined;
    const minted = await mintSourceCredential(mint, { ...baseValues(run), ...(await mintValues()) }, context);
    if (!("token" in minted)) return undefined;
    const { renew: _renew, ...unrenewed } = context;
    return { ...unrenewed, credentials: { ...context.credentials, owner: minted.token } };
  };
  /** Send an owner route; where the product refuses the owner's own credential with 401, send it once under a minted one. */
  const sendAsOwner = async (route: RouteTemplate, values: TemplateValues) => {
    const context = routeContext(run);
    if (context.credentials.owner === undefined) throw stop.control("identities.owner", "An owner credential, to send the product's own owner route");
    let sent = await callRoute(route, { ...baseValues(run), ...values }, context);
    if (sent.reply.status === 401) {
      const owned = await mintedContext(context);
      if (owned) sent = await callRoute(route, { ...baseValues(run), ...values }, owned);
    }
    return sent.reply;
  };
  const views = ownerLifecycleViewsOf(run);
  /**
   * The rows of the owner's grant list, decoded by the kit's own declaration of that view; undefined when a page does not
   * answer. Pages are followed as Core's lists name them (`has_more`, `next_cursor`, then `?cursor=`); `complete` is false
   * where the list says it holds more and names no new page.
   */
  const grantPages = async (): Promise<{ readonly rows: Record<string, unknown>[]; readonly complete: boolean } | undefined> => {
    const { ownerGrants } = routes;
    if (!ownerGrants) throw stop.control("ownerGrants", "The owner's grant list route (parameters.routes.ownerGrants)");
    const rows: Record<string, unknown>[] = [];
    const followed = new Set<string>();
    let route: RouteTemplate = ownerGrants;
    let declaration: ReturnType<typeof declarationFor>;
    for (;;) {
      const reply = await sendAsOwner(route, {});
      if (reply.status !== 200) return undefined;
      declaration ??= declarationFor(views, requestUrlOnWire(reply.evidence));
      if (!declaration) throw stop.control("ownerLifecycleView", "A declared decoder of the owner's grant list (parameters.ownerLifecycleView)");
      const grants = decodeOwnerView(declaration, reply.json).json.grants;
      rows.push(...(Array.isArray(grants) ? grants : []).map(object));
      const page = object(reply.json);
      if (page.has_more !== true) return { rows, complete: true };
      const cursor = page.next_cursor;
      if (typeof cursor !== "string" || followed.has(cursor) || followed.size >= 100) return { rows, complete: false };
      followed.add(cursor);
      route = { ...ownerGrants, url: `${ownerGrants.url}${ownerGrants.url.includes("?") ? "&" : "?"}cursor=${encodeURIComponent(cursor)}` };
    }
  };
  const grantRows = async (): Promise<Record<string, unknown>[] | undefined> => (await grantPages())?.rows;
  /** The row of the owner's grant list for one grant, or undefined. */
  const grantRow = async (grantId: string): Promise<Record<string, unknown> | undefined> =>
    (await grantRows())?.find((row) => row.grantId === grantId);
  return { sendAsOwner, grantRow, grantRows, grantPages, views, mint, mintedContext };
}

export function kitTokenOwnerControls(
  run: KitRun,
  mintValues: () => Promise<TemplateValues>,
  introspect?: (token: string) => Promise<{ readonly status: number; readonly body: unknown }>
): Owned {
  const routes = run.parameters.routes ?? {};
  const { sendAsOwner, grantRow, grantRows, grantPages, views, mint, mintedContext } = kitOwnerReads(run, mintValues);
  const ownerGrantIds: Owned["ownerGrantIds"] =
    routes.ownerGrants && views.length > 0
      ? async () => {
          const list = await grantPages();
          return list?.complete ? list.rows.flatMap(({ grantId }) => (typeof grantId === "string" ? [grantId] : [])) : undefined;
        }
      : undefined;
  const endGrants: NonNullable<Owned["controls"]>["endGrants"] = routes.grantsEnd
    ? async (grantIds, disposition) => {
        if (disposition !== "keep") {
          throw stop.control("grantEnd.many.delete", "One owner action that ends several grants and erases what the client holds");
        }
        const reply = await sendAsOwner(routes.grantsEnd as RouteTemplate, {
          grantId: grantIds[0],
          grantIds,
          disposition: "keep",
          dispositions: Object.fromEntries(grantIds.map((grantId) => [grantId, "keep"])),
        });
        return { status: reply.status, body: reply.json };
      }
    : undefined;
  const disableLifecycleToken: NonNullable<Owned["controls"]>["disableLifecycleToken"] | undefined =
    routes.tokenDisable && introspect
      ? async (token) => {
          const asked = await introspect(token);
          const found = object(asked.body);
          const { grant_id: grantId, client_id: clientId } = found;
          if (!(found.active === true && typeof grantId === "string" && typeof clientId === "string")) {
            throw stop.control("tokenDisable.token", "A live token whose grant and client the product's own introspection names, to disable it");
          }
          const reply = await sendAsOwner(routes.tokenDisable as RouteTemplate, { grantId, clientId, client: { id: clientId } });
          if (reply.status < 200 || reply.status >= 300) throw routeRefusal("tokenDisable", "token disable route", reply);
        }
      : undefined;
  const observeOwnerReceiptView: Owned["observeOwnerReceiptView"] =
    routes.ownerGrants && views.length > 0
      ? async (grantId): Promise<OwnerReceiptView | null> => {
          const row = await grantRow(grantId);
          const stage = typeof row?.stage === "string" ? row.stage.replaceAll("_", "-") : undefined;
          if (stage === undefined) return null;
          const receiptAt = instant(row?.receipt);
          const deletionDate = instant(row?.deletionDate);
          return { stage, ...(receiptAt !== undefined && { receiptAt }), ...(deletionDate !== undefined && { deletionDate }) };
        }
      : undefined;
  const observeOwnerErasureConfirmation: Owned["observeOwnerErasureConfirmation"] =
    routes.ownerGrants && views.length > 0
      ? async (grantId): Promise<OwnerErasureConfirmation | null> => {
          const row = await grantRow(grantId);
          const lines = Array.isArray(row?.statements) ? row.statements.filter((line): line is string => typeof line === "string") : [];
          if (lines.length === 0) return null;
          return {
            clientDutiesShown: lines.some((line) => /\b(?:the app|it) must (?:stop using|delete)\b/iu.test(line)),
            remoteDeletionUnproven: lines.some((line) => UNPROVEN_DELETION.test(line)),
          };
        }
      : undefined;
  const ownerIntrospectionScope: Owned["ownerIntrospectionScope"] =
    mint && run.bases.rs !== undefined
      ? async () => {
          const owned = await mintedContext(routeContext(run));
          const values = await mintValues();
          const token = owned?.credentials.owner;
          const sourceId = values.sourceAlias ?? values.source;
          return token !== undefined && typeof sourceId === "string" ? { token, sourceId, baseUrl: (run.bases.rs as string).replace(/\/$/u, "") } : null;
        }
      : undefined;

  const controls = { ...(endGrants && { endGrants }), ...(disableLifecycleToken && { disableLifecycleToken }) };
  return {
    ...(Object.keys(controls).length > 0 && { controls }),
    ...(observeOwnerReceiptView && { observeOwnerReceiptView }),
    ...(observeOwnerErasureConfirmation && { observeOwnerErasureConfirmation }),
    ...(ownerIntrospectionScope && { ownerIntrospectionScope }),
    ...(ownerGrantIds && { ownerGrantIds }),
  };
}
