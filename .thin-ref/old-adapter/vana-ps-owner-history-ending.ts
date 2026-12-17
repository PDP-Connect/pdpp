// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The owner-ending members of the suite's `ownerHistory`, for the ones Vana's ordinary routes supply as served:
//
//   - `read`           the ordinary records read with the issued credential (GET /v1/streams/<stream>/records).
//   - `historyCurrency` the owner's history route (GET /pdpp/v1/owner/lifecycle/history, pdpp-auth.ts:2745), which
//                      answers `{ current: boolean, ... }`: the reply the suite reads is the server's own.
//   - `endingSurfaces` every product route through which the owner ends an app's access, each one driven as the owner
//                      would (ENDING_SURFACES below). Each sends the choices as given, so a missing, incomplete or
//                      invalid choice reaches the product and the product's own status decides.
//   - `captures.endingInventory` the list of those surfaces (`ending-interface inventory`), see below.
//
// The ending-interface inventory. Core 7.15-9b (AS-41a): "Any interface through which the owner ends a grant ...
// MUST require an explicit disposition for every grant in the action's scope." The suite judges that for every
// interface the deployment lists and for none it does not, so the list is what decides how much is judged. The
// Personal Server serves no list of its own. This module therefore states one, from the product's code, and says so:
// the reply comes from the kit (INVENTORY_URL is a reserved `.invalid` name, answered in-process, never the server)
// and a unit test (test/vana-ps-owner-history-ending.test.ts) reads packages/core/src/pdpp-http/pdpp-auth.ts and
// fails when a route that ends grants is in neither the list nor the classified-separately list below.
//
// What is listed, and what is not an owner's ending screen (each with its place in the product, at conf/final-1214):
//
//   listed (the owner is the actor; Core requires a choice for each grant the action ends):
//     ps-owner-grants-end         POST /pdpp/v1/owner/grants/end        pdpp-auth.ts:2679   one grant, or every grant of one client
//     ps-revoke                   POST /pdpp/v1/revoke                  pdpp-auth.ts:2478   one grant
//     ps-decommission-confirm     POST /pdpp/v1/owner/decommission/confirm   pdpp-auth.ts:2835   every active grant of the server
//     ps-owner-review (interactive) the owner's review and confirm that Account shows: GET /pdpp/v1/owner/grants/affected
//                                  (pdpp-auth.ts:2614) then POST /pdpp/v1/owner/grants/end. The id is applied by the
//                                  composition that adds vana-w5-hist.ts's surface (PS_OWNER_REVIEW_ID).
//     account-end-grants          POST <Account>/api/pdpp-grants/end (Account entry only): Account's own route, which
//                                  forwards the owner's choices to the server and adds no default.
//
//   not an owner's ending screen (listed in the inventory under `separate`, never driven here):
//     POST /pdpp/v1/owner/grants/erasure (pdpp-auth.ts:2766)   the owner's immediate erasure request is itself the
//                                  delete; Core: "An immediate erasure request for the same grant MUST end the grant".
//     POST /pdpp/v1/token/revoke (pdpp-auth.ts:2366)           the grant's own client revokes its token with no owner
//                                  present; Core: it "creates no erasure instruction", and the owner is then shown the
//                                  ending and offered the choice (the cases for an ending the owner did not ask for).
//     POST /pdpp/v1/owner/lifecycle/reestablish (pdpp-auth.ts:2997)   ends grants with the owner's choices, but only
//                                  while the history is not current; with a current history it ends nothing. A case
//                                  that must first lose the history cannot read the grants' state, so it is judged by
//                                  the history-loss cases (loseHistory, restoreAuthoritativeHistory), not here.
//     expiry, refresh-token reuse, POST /pdpp/v1/owner/lifecycle/disable-tokens: no owner present, or no grant ended.
//     gateway DELETE /v1/grants/:id (core/src/api/index.ts) and MCP connection revoke (core/src/mcp/connection-api.ts,
//       server/src/routes/mcp.ts): other grant systems that hold no keep/delete concept.
//     Account's older "App access" page (apps/account .../access/[clientId]): its revoke dialog records an Account-local
//       status and offers no keep/delete choice. Reported as a finding, not driven.
//
// Not supplied, each with the reason (a stop names it; nothing answers in the product's place):
//   - `view` (decommission, erasure, security) and the surface `review`: the owner routes answer in the product's own
//     field names (`grant_id`, `options`, `effect: end|record`, `stage`). The suite compares each reply with the bytes
//     on the wire (harness/http.ts matchesCapturedResponse) and reads `grantId`, `choices`, `keep` and `delete` terms,
//     so a reply rebuilt in the suite's names is never bound, and the raw reply has none of the fields the case reads.
//   - `instruction`: no route returns the stored instruction or report ledger.
//   - `securityEnd`: no owner route ends a grant for security.

import type { OwnerEndingScope, OwnerEndingSurface, OwnerLifecycleHistory, PdppResponse } from "@pdpp/conformance-suite";
import { pdppRequest, requestCore, stop } from "@pdpp/conformance-suite";
import { affectedReader, answerObserved, endThroughAccount } from "./vana-account-end-on-screen.ts";
import { timedWindowOpen } from "./vana-timed-window.ts";
import { recordOwnerAction, viaAccountRoute, viaServerRoute, WHY } from "./vana-owner-action-path.ts";

const ENDING_PATH = "/pdpp/v1/owner/grants/end";
const REVOKE_PATH = "/pdpp/v1/revoke";
const AFFECTED_PATH = "/pdpp/v1/owner/grants/affected";
const DECOMMISSION_PATH = "/pdpp/v1/owner/decommission";
const DECOMMISSION_CONFIRM_PATH = "/pdpp/v1/owner/decommission/confirm";
const HISTORY_PATH = "/pdpp/v1/owner/lifecycle/history";
const ACCOUNT_END_PATH = "/api/pdpp-grants/end";

/** The owner's review and confirm as Account shows them (vana-w5-hist.ts's surface): the id that surface carries in the inventory. */
export const PS_OWNER_REVIEW_ID = "ps-owner-review";

/** The kit's own name for the inventory. `.invalid` is reserved (RFC 6761): no server answers it, the kit does, in-process. */
export const INVENTORY_URL = "http://ending-inventory.kit.invalid/ending-inventory";

/** Account's route and the owner's session, for the Account entry; absent in the default setup. */
export interface AccountEndingOptions {
  readonly origin: string;
  readonly sessionCookie: string;
  readonly personalServerOrigin: string;
}

export interface OwnerHistoryEndingOptions {
  readonly baseUrl: string;
  /** The owner's bearer, read at each use: a restart gives the server a new boot credential. */
  readonly ownerToken: () => Promise<string | null>;
  readonly stream: string;
  /**
   * The credential for the routes that act on the whole server (decommission confirm). The server puts those behind the
   * owner's own proof (a wallet signature), which the boot credential of the disposable server stands for; the owner token
   * minted from it is refused there (401 "Missing Web3Signed prefix"). Falls back to `ownerToken` when not given.
   */
  readonly wholeServerOwnerToken?: () => string | undefined;
  /** Account entry only: Account's own ending route is then one more interface of the deployment. */
  readonly account?: AccountEndingOptions | undefined;
}

/** Interfaces the owner does not choose on, with the reason each is not one (Core text or product behaviour). */
export const SEPARATE_FROM_OWNER_ENDING: readonly { readonly route: string; readonly source: string; readonly why: string }[] = [
  {
    route: "POST /pdpp/v1/owner/grants/erasure",
    source: "packages/core/src/pdpp-http/pdpp-auth.ts",
    why: "The owner's immediate erasure request is itself the delete instruction for the grant it ends.",
  },
  {
    route: "POST /pdpp/v1/token/revoke",
    source: "packages/core/src/pdpp-http/pdpp-auth.ts",
    why: "The grant's own client revokes its token with no owner present; no erasure instruction is created and the owner is offered the choice afterwards.",
  },
  {
    route: "POST /pdpp/security-endings",
    source: "packages/server/src/routes/pdpp-security-endings.ts",
    why: "The operator ends grants for a security reason with the operator credential and no owner present; no erasure instruction is created and the owner is shown the ending and its reason and offered the choice afterwards (Core 1572). Driven by the security-ending cases (vana-ps-security-ending.ts).",
  },
  {
    route: "POST /pdpp/v1/owner/lifecycle/reestablish",
    source: "packages/core/src/pdpp-http/pdpp-auth.ts",
    why: "Ends grants only while the history is not current; with a current history it ends nothing. Judged by the history-loss cases.",
  },
  {
    route: "POST /pdpp/v1/owner/lifecycle/disable-tokens",
    source: "packages/core/src/pdpp-http/pdpp-auth.ts",
    why: "Disables tokens; ends no grant and records no disposition.",
  },
];

const object = (value: unknown): Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
const list = (value: unknown): Record<string, unknown>[] => (Array.isArray(value) ? value.map(object) : []);
const isChoice = (value: unknown): value is "keep" | "delete" => value === "keep" || value === "delete";

interface EndingEntry {
  readonly id: string;
  readonly kind: OwnerEndingSurface["kind"];
  /** The product route the surface drives, and where the product serves it. */
  readonly route: string;
  readonly source: string;
  readonly surface: OwnerEndingSurface;
}

/**
 * An ending of a whole client names every grant of that client whose held data may remain, including ones that already
 * ended: the server lists them in the owner's review (effect "record") and asks for a choice on each again (affectedEntry
 * sets disposition_required for them). The case ends its own two grants on a client other surfaces' grants were already
 * ended on, so the submission carries "keep" for those earlier-ended grants, the choice the case already gave them. The
 * case's own grants (effect "end") are sent exactly as given, so a missing, partial or invalid choice for them still
 * reaches the product; choices the case names win over the added ones.
 */
export function keepEndedGrantsOf(
  endedInScope: (scope: OwnerEndingScope) => Promise<readonly string[]>
): (submit: OwnerEndingSurface["submit"]) => OwnerEndingSurface["submit"] {
  return (submit) => async (scope, choices) => {
    const ended = "clientId" in scope ? await endedInScope(scope) : [];
    return await submit(scope, { ...Object.fromEntries(ended.map((id) => [id, "keep" as const])), ...choices });
  };
}

/** The grants of a client scope that already ended, as the owner's review lists them (GET .../owner/grants/affected, effect "record"). */
export function endedGrantsInScope(
  baseUrl: string,
  ownerToken: () => Promise<string | null>
): (scope: OwnerEndingScope) => Promise<readonly string[]> {
  return async (scope) => {
    const token = await ownerToken();
    if (!token) {
      throw stop.fixture("disposable-lifecycle-owner", "An owner token for the synthetic source of the separate server");
    }
    if (!("clientId" in scope)) {
      return [];
    }
    const reply = await pdppRequest(baseUrl, AFFECTED_PATH, {
      token,
      query: { action: "disconnect_client", client_id: scope.clientId },
    });
    if (reply.status !== 200) {
      throw stop.fixture("owner-ending-scope", `The owner's own read of ${AFFECTED_PATH}: the grants the ending acts on`);
    }
    return list(object(reply.json).grants)
      .filter((grant) => grant.effect === "record")
      .map((grant) => String(grant.grant_id));
  };
}

export function vanaOwnerHistory(options: OwnerHistoryEndingOptions): OwnerLifecycleHistory {
  const { baseUrl, stream } = options;
  const recordsPath = `/v1/streams/${encodeURIComponent(stream)}/records`;
  const missing = (member: string, text: string) => (): Promise<never> =>
    Promise.reject(stop.control(`tokens.openOwnerLifecycle.ownerHistory.${member}`, text));
  const owner = async (): Promise<string> => {
    const token = await options.ownerToken();
    if (!token) {
      throw stop.fixture("disposable-lifecycle-owner", "An owner token for the synthetic source of the separate server");
    }
    return token;
  };
  const ownerJson = async (path: string, query?: Record<string, string>): Promise<PdppResponse> => {
    const reply = await pdppRequest(baseUrl, path, { token: await owner(), ...(query && { query }) });
    if (reply.status !== 200) {
      throw stop.fixture("owner-ending-scope", `The owner's own read of ${path}: the grants the ending acts on`);
    }
    return reply;
  };
  /** The grants an ending of this scope acts on, as the owner's own review lists them (`effect`: end, or record for one that already ended). */
  const grantsOf = async (scope: OwnerEndingScope): Promise<{ id: string; effect: unknown }[]> =>
    "grantId" in scope
      ? [{ id: scope.grantId, effect: "end" }]
      : list(object((await ownerJson(AFFECTED_PATH, { action: "disconnect_client", client_id: scope.clientId })).json).grants).map(
          (grant) => ({ id: String(grant.grant_id), effect: grant.effect })
        );
  const keepEnded = keepEndedGrantsOf(endedGrantsInScope(baseUrl, options.ownerToken));

  /** POST /pdpp/v1/owner/grants/end: one grant, or every grant of one client; the choices are sent exactly as given. */
  const ownerGrantsEnd: OwnerEndingSurface = {
    kind: "programmatic",
    id: "ps-owner-grants-end",
    endpoint: `${baseUrl}${ENDING_PATH}`,
    submit: keepEnded(async (scope, choices): Promise<PdppResponse> => {
      const token = await owner();
      const body =
        "grantId" in scope
          ? { action: "revoke", grant_ids: [scope.grantId], dispositions: choices }
          : { action: "disconnect_client", client_id: scope.clientId, dispositions: choices };
      return await viaServerRoute(
        { action: "grantId" in scope ? "end-grant" : "end-app", route: `POST ${ENDING_PATH}`, site: "vana-ps-owner-history-ending.ownerGrantsEnd", why: WHY.interfaceUnderTest },
        () =>
          pdppRequest(baseUrl, ENDING_PATH, {
            method: "POST",
            token,
            headers: { "content-type": "application/json" },
            body: JSON.stringify(body),
          })
      );
    }),
  };

  /**
   * POST /pdpp/v1/revoke: one grant per request, with its own `disposition` (form body). The route has no all-or-nothing
   * scope, so a scope of several grants is sent grant by grant. When any grant of the scope has no valid choice, only the
   * request for each such grant is sent (with the missing or invalid value as given) and the grants that do have a valid
   * choice are held back: sending them would end them, and the case is asking whether a missing choice is refused. The
   * reply handed back is the first that is not a 200, else the last.
   */
  const revoke: OwnerEndingSurface = {
    kind: "programmatic",
    id: "ps-revoke",
    endpoint: `${baseUrl}${REVOKE_PATH}`,
    submit: async (scope, choices): Promise<PdppResponse> => {
      const token = await owner();
      // A grant that already ended (effect record) is not ended again by this route; only the grants it would end are in scope.
      const grantIds = (await grantsOf(scope)).filter(({ effect }) => effect !== "record").map(({ id }) => id);
      if (grantIds.length === 0) {
        throw stop.fixture("owner-ending-scope", "At least one grant the owner's review lists for the ending's scope");
      }
      const lacking = grantIds.filter((id) => !isChoice(choices[id]));
      const sendFor = lacking.length > 0 ? lacking : grantIds;
      recordOwnerAction({ action: "grantId" in scope ? "end-grant" : "end-app", path: "server-route", route: `POST ${REVOKE_PATH}`, site: "vana-ps-owner-history-ending.revoke", grants: sendFor.length, why: WHY.interfaceUnderTest });
      const replies: PdppResponse[] = [];
      for (const grantId of sendFor) {
        const form = new URLSearchParams({ grant_id: grantId });
        if (choices[grantId] !== undefined) {
          form.set("disposition", String(choices[grantId]));
        }
        // biome-ignore lint/performance/noAwaitInLoops: one grant's request at a time, in the scope's order.
        replies.push(
          await pdppRequest(baseUrl, REVOKE_PATH, {
            method: "POST",
            token,
            headers: { "content-type": "application/x-www-form-urlencoded" },
            body: form.toString(),
          })
        );
      }
      return replies.find(({ status }) => status !== 200) ?? replies[replies.length - 1]!;
    },
  };

  /**
   * POST /pdpp/v1/owner/decommission/confirm: ends every active grant of the server, so the owner must decide each one.
   * The case's scope is one client; the owner also decides the grants of every other client (kept), so what is judged is
   * whether the scope's grants without a choice are refused. The scope's own choices are sent exactly as given.
   */
  const decommission: OwnerEndingSurface = {
    kind: "programmatic",
    id: "ps-decommission-confirm",
    endpoint: `${baseUrl}${DECOMMISSION_CONFIRM_PATH}`,
    submit: async (scope, choices): Promise<PdppResponse> => {
      const token = options.wholeServerOwnerToken?.() ?? (await owner());
      const view = await ownerJson(DECOMMISSION_PATH);
      const inScope = (grant: Record<string, unknown>) =>
        "grantId" in scope ? grant.grant_id === scope.grantId : grant.client_id === scope.clientId;
      const others = Object.fromEntries(
        list(object(view.json).grants)
          .filter((grant) => !(inScope(grant) || grant.disposition))
          .map((grant) => [String(grant.grant_id), "keep"])
      );
      return await viaServerRoute(
        { action: "decommission", route: `POST ${DECOMMISSION_CONFIRM_PATH}`, site: "vana-ps-owner-history-ending.decommission", why: WHY.noControl },
        () =>
          pdppRequest(baseUrl, DECOMMISSION_CONFIRM_PATH, {
            method: "POST",
            token,
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ dispositions: { ...others, ...choices } }),
          })
      );
    },
  };

  /** Account's own ending route (Account entry): the choices go to the server unchanged; Account refuses what it cannot forward. */
  const account = options.account;
  const accountEnd: OwnerEndingSurface | undefined = account && {
    kind: "programmatic",
    id: "account-end-grants",
    endpoint: `${account.origin}${ACCOUNT_END_PATH}`,
    submit: keepEnded(async (scope, choices): Promise<PdppResponse> => {
      const token = await owner();
      // A person reaches this route by pressing confirm on Account's end-access choice: when the screen has the control for
      // exactly this ending, it is pressed there, and the answer is the page's own request to this route and its reply.
      const pressed = await endThroughAccount(
        { baseUrl, sourceId: "", affected: affectedReader(async (path) => {
          const reply = await pdppRequest(baseUrl, path, { token });
          return { status: reply.status, json: reply.json };
        }), timed: () => timedWindowOpen(baseUrl) },
        "grantId" in scope ? { grantIds: [scope.grantId] } : { clientId: scope.clientId },
        choices,
        "vana-ps-owner-history-ending.accountEnd"
      );
      if ("screen" in pressed) {
        if (!pressed.screen.sent) throw stop.control("account-screen.end-access", "The page's own request to Account's ending route could not be observed after confirm was pressed");
        return await answerObserved(account.origin, ACCOUNT_END_PATH, pressed.screen.sent);
      }
      // The route is the interface under test for a choice a screen cannot send; otherwise the reason the screen was not used.
      const why = "route" in pressed && pressed.route !== WHY.choiceProbe ? pressed.route : WHY.interfaceUnderTest;
      const body =
        "grantId" in scope
          ? { action: "revoke", grant_ids: [scope.grantId], action_id: `act_${crypto.randomUUID()}`, dispositions: choices }
          : { action: "disconnect_client", client_id: scope.clientId, action_id: `act_${crypto.randomUUID()}`, dispositions: choices };
      return await viaAccountRoute(
        { action: "grantId" in scope ? "end-grant" : "end-app", route: `POST ${ACCOUNT_END_PATH}`, site: "vana-ps-owner-history-ending.accountEnd", why },
        () =>
          pdppRequest(account.origin, ACCOUNT_END_PATH, {
            method: "POST",
            headers: {
              "content-type": "application/json",
              cookie: `vana_account_session=${account.sessionCookie}`,
              "x-pdpp-owner-token": token,
              "x-personal-server-origin": account.personalServerOrigin,
            },
            body: JSON.stringify(body),
          })
      );
    }),
  };

  const entries: readonly EndingEntry[] = [
    { id: "ps-owner-grants-end", kind: "programmatic", route: `POST ${ENDING_PATH}`, source: "pdpp-auth.ts:2679", surface: ownerGrantsEnd },
    { id: "ps-revoke", kind: "programmatic", route: `POST ${REVOKE_PATH}`, source: "pdpp-auth.ts:2478", surface: revoke },
    {
      id: "ps-decommission-confirm",
      kind: "programmatic",
      route: `POST ${DECOMMISSION_CONFIRM_PATH}`,
      source: "pdpp-auth.ts:2835",
      surface: decommission,
    },
    ...(accountEnd
      ? [{ id: "account-end-grants", kind: "programmatic" as const, route: `POST ${ACCOUNT_END_PATH}`, source: "apps/account/src/app/api/pdpp-grants/end/route.ts", surface: accountEnd }]
      : []),
  ];
  // The interactive owner review and confirm (vana-w5-hist.ts) is composed in by the caller; it is listed here.
  const interfaces = [
    ...entries.map(({ id, kind, route, source }) => ({ id, kind, route, source })),
    {
      id: PS_OWNER_REVIEW_ID,
      kind: "interactive" as const,
      route: `GET ${AFFECTED_PATH} then POST ${ENDING_PATH}`,
      source: "pdpp-auth.ts:2614 and pdpp-auth.ts:2679",
    },
  ];
  const inventoryBody = JSON.stringify({
    served_by: "the conformance kit, from the product's routes at its pinned revision; the Personal Server serves no inventory",
    interfaces,
    separate: SEPARATE_FROM_OWNER_ENDING,
  });
  const inventoryFetch: typeof fetch = async () =>
    new Response(inventoryBody, { status: 200, headers: { "content-type": "application/json" } });

  return {
    captures: {
      endpoints: { read: `${baseUrl}${recordsPath}`, historyCurrency: `${baseUrl}${HISTORY_PATH}`, inventory: INVENTORY_URL },
      endingInventory: () => pdppRequest(INVENTORY_URL, "", { fetch: inventoryFetch }),
      // Where the facts sit in the answers of the ending routes the suite is not given a decoder for elsewhere: the
      // revoke route answers like the owner ending route (applyOwnerEnding, pdpp-auth.ts:2478-2524), Account's answers
      // its own outcome. The ending route's own declaration (END_PATH) is vana-w5-hist.ts's.
      ownerLifecycleView: [
        {
          url: `${baseUrl}${REVOKE_PATH}`,
          top: { complete: "result.complete" },
          grants: { path: "result.grants", facts: { grantId: "grant_id", stage: "state" } },
        },
        ...(account ? [{ url: `${account.origin}${ACCOUNT_END_PATH}`, top: { outcome: "outcome" } }] : []),
      ],
    },
    // The owner's own read of whether the history is current. Sent as the owner; the answer is returned as served.
    historyCurrency: async (): Promise<PdppResponse> => await pdppRequest(baseUrl, HISTORY_PATH, { token: await owner() }),
    endingSurfaces: entries.map(({ surface }) => surface),
    read: (grant) => requestCore(baseUrl, recordsPath, { token: grant.accessToken, query: { limit: "1" } }),
    instruction: missing(
      "instruction",
      "A route that returns the stored erasure instruction and report ledger for a grant. The server serves none."
    ),
    securityEnd: missing("securityEnd", "An owner route that ends a grant for security. The server serves none."),
    view: (view) =>
      missing(
        `view.${view}`,
        `The owner ${view} display in the suite's fixed fields. The server's owner route answers in its own field names.`
      )(),
  };
}
