// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The owner-history member of the suite's owner-lifecycle fixture, for the launcher's disposable Personal Server.
//
// The suite binds each owner readback to the exact wire reply of one URL and decodes it in its own JSON projection
// (`{ grants: [{ grantId, stage, ... }] }` for a display, `{ grantId, instruction, firstReturnedAt, reports }` for a
// stored instruction). The server's owner routes answer in the product's own wire shape and the contract forbids
// rebuilding one reply from another, so this member supplies the one readback the server serves in a shape the suite
// reads directly (the ordinary records read) and names the exact missing route for each readback it cannot serve.
//
// What the owner is shown, and where (the owner's own routes, packages/core/src/pdpp-http/pdpp-auth.ts):
//   GET  /pdpp/v1/grants                    :2089  per grant `lifecycle` (ErasureOwnerView, packages/core/src/pdpp/lifecycle.ts:179)
//                                                  and `history`: stage, instruction id, requested/effective/stop-use-by,
//                                                  sent (first return), receipt, completion, exceptions, deletion_due_by
//   GET  /pdpp/v1/owner/grants/affected     :2242  the affected set with keep/delete statements and `preselected: null`
//   POST /pdpp/v1/owner/grants/end          :2307  owner ending; POST .../erasure :2394 erasure request
//   GET  /pdpp/v1/owner/decommission        :2439  decommission view
//   GET  /pdpp/v1/owner/lifecycle/history   :2591  history currency and pending/unapplied actions only
// None of them answers in the suite's projection, and none returns the stored report ledger (reports with their
// reported and recorded times).

import { randomBytes } from "node:crypto";
import type {
  LifecycleDisposition,
  OwnerEndingScope,
  OwnerLifecycleHistory,
  PdppResponse,
} from "@pdpp/conformance-suite";
import { requestCore, stop } from "@pdpp/conformance-suite";
import { viaServerRoute, WHY } from "./vana-owner-action-path.ts";
import { SECURITY_ENDING_PATH } from "./vana-ps-security-ending.ts";

const ROUTES =
  "The server shows the owner this at GET /pdpp/v1/grants (packages/core/src/pdpp-http/pdpp-auth.ts:2089, ErasureOwnerView in packages/core/src/pdpp/lifecycle.ts:179) in the product's own wire shape (snake_case grant_id, lifecycle.erasure.stages); the suite reads only its own projection from the exact reply of a configured route, and the kit may not rebuild one reply from another.";

export interface VanaOwnerHistoryConfig {
  readonly baseUrl: string;
  readonly stream: string;
  /** The server's one ordinary client, and a second registered one when the launcher names it. */
  readonly clientId: string;
  readonly otherClientId?: string;
  /**
   * The owner's route for disabling a grant's tokens for lifecycle use (POST /pdpp/v1/owner/lifecycle/disable-tokens,
   * packages/core/src/pdpp-http/pdpp-auth.ts:2540). The route names a client and grants, so it disables every token of
   * the grant the presented token belongs to.
   */
  readonly disableToken?: (token: string) => Promise<void>;
  /** The server's co-located introspection route (POST /pdpp/v1/introspect), as the suite recorded it. */
  readonly introspect: (token: string) => Promise<PdppResponse | null>;
  /**
   * The operator's security ending (POST /pdpp/security-endings, vana-ps-security-ending.ts). Absent when the server was
   * not given an operator credential: the route is then not mounted and the suite stops naming the control.
   */
  readonly securityEnd?: (grantId: string, reason: string) => Promise<PdppResponse>;
  /** Account entry: reads Account's screen for the security-ended grants of the list just read; a screen that differs stops the case. */
  readonly securityShown?: (listing: PdppResponse) => Promise<void>;
  /** The owner's own requests to the server, sent through the suite's recording request with the owner bearer. */
  readonly ownerGet: (path: string) => Promise<PdppResponse>;
  readonly ownerPost: (path: string, body: Readonly<Record<string, unknown>>) => Promise<PdppResponse>;
  /**
   * Account entry: the decommission review is what the owner reads on Account's screen, so it is read through Account
   * (vana-account-screens.ts). `url` is Account's route for it, which the suite binds the reply to; `read` returns
   * Account's own reply after the screen was read and found to show what the server holds.
   */
  readonly accountDecommission?: { readonly url: string; readonly read: () => Promise<PdppResponse> };
}

type OwnerViewDeclaration = NonNullable<
  NonNullable<NonNullable<OwnerLifecycleHistory["captures"]>["ownerLifecycleView"]>
>[number];

const GRANTS_PATH = "/pdpp/v1/grants";
const AFFECTED_PATH = "/pdpp/v1/owner/grants/affected";
const END_PATH = "/pdpp/v1/owner/grants/end";
const DECOMMISSION_PATH = "/pdpp/v1/owner/decommission";

/**
 * Where each fact the cases judge sits in the answers the server gives the owner (the suite's `ownerLifecycleView`
 * declarations). The paths come from the server's own types: ErasureOwnerView and OwnerGrantLifecycleView
 * (packages/core/src/pdpp/lifecycle.ts:179-229), AffectedGrant (:144) and OwnerActionResult (:166); the handlers are
 * GET /grants (pdpp-auth.ts:2089), GET /owner/grants/affected (:2242) and POST /owner/grants/end (:2307, replying
 * `{ result: OwnerActionResult }` through ownerActionResponse, :2776).
 */
export function vanaOwnerViewDeclarations(
  baseUrl: string,
  decommissionUrl: string = `${baseUrl}${DECOMMISSION_PATH}`
): readonly OwnerViewDeclaration[] {
  return [
    {
      url: `${baseUrl}${GRANTS_PATH}`,
      grants: {
        path: "grants",
        facts: {
          grantId: "grant_id",
          readState: "lifecycle.read_state",
          // Why a grant ended: OwnerGrantLifecycleView.ending (lifecycle.ts:1525-1565), present when read_state is revoked.
          reason: { path: "lifecycle.ending.reason", optional: true },
          // The text the operator gave for a security ending (OwnerGrantLifecycleView.ending.detail, lifecycle.ts): the
          // owner is shown it beside the ending. Other endings carry no such text (an owner's own ending names its action).
          reasonDetail: { path: "lifecycle.ending.detail", optional: true },
          stage: { path: "lifecycle.erasure.latest_stage", optional: true },
          // The instruction's identity and recorded times as the owner sees them (ErasureOwnerView, lifecycle.ts:179-215):
          // acceptance, first return in a lifecycle answer, and each client report's own and recording times (Core 1652).
          instructionId: { path: "lifecycle.erasure.instruction_id", optional: true },
          acceptedAt: { path: "lifecycle.erasure.stages.requested_at", optional: true },
          effectiveAt: { path: "lifecycle.erasure.effective_at", optional: true },
          firstReturnedAt: { path: "lifecycle.erasure.stages.sent_at", optional: true },
          receiptRecordedAt: { path: "lifecycle.erasure.stages.receipt_reported.recorded_at", optional: true },
          completionReportedAt: { path: "lifecycle.erasure.stages.completion_reported.reported_at", optional: true },
          completionRecordedAt: { path: "lifecycle.erasure.stages.completion_reported.recorded_at", optional: true },
          receipt: { path: "lifecycle.erasure.stages.receipt_reported.reported_at", optional: true },
          // Core 1661: from a reported receipt time only, so absent until one is reported.
          deletionDate: { path: "lifecycle.erasure.deletion_due_by", optional: true },
          processingStopsBy: { path: "lifecycle.erasure.stop_use_by", optional: true },
          // Every retained report, in the order the server received them (ErasureOwnerView.stages.exceptions). Each
          // report carries its own retained_until ({ kind, value }, not a string) and basis and scope. A separate fact
          // for the first report's retained_until would read the same captured subtree twice, and the decoder refuses
          // a declaration whose facts share a source (owner-view-decoder.ts uniqueBindings), so it is not declared.
          exceptions: { path: "lifecycle.erasure.stages.exceptions", optional: true },
        },
      },
    },
    {
      url: `${baseUrl}${AFFECTED_PATH}`,
      grants: {
        path: "grants",
        facts: {
          grantId: "grant_id",
          choices: "options",
          selected: "preselected",
          readState: "read_state",
          effect: { path: "effect", map: { end: "end-grant", record: "record-disposition" } },
          delete: "options.delete",
          "keep.purpose": "purpose_code",
          "keep.ordinarySurvivingUse": "options.keep.surviving_use",
          "keep.retention": "options.keep.retention_limit",
        },
      },
    },
    {
      // GET /owner/decommission (pdpp-auth.ts:2440): every grant whose held data may remain, with its disposition stage
      // (offered, recorded, sent, receipt_reported; GrantLifecycleService.decommissionView, lifecycle.ts:1451).
      url: decommissionUrl,
      grants: {
        path: "grants",
        facts: {
          grantId: "grant_id",
          readState: "read_state",
          stage: "stage",
          choices: "options",
          selected: "preselected",
          deliveryWarning: { path: "warning", optional: true },
        },
      },
    },
    {
      url: `${baseUrl}${END_PATH}`,
      top: { complete: "result.complete" },
      grants: { path: "result.grants", facts: { grantId: "grant_id", stage: "state" } },
    },
  ];
}

/** The owner's review and ending as the server's own owner routes serve them. */
function ownerEndingSurface(config: VanaOwnerHistoryConfig) {
  const review = (scope: OwnerEndingScope) => {
    const query = new URLSearchParams(
      "clientId" in scope
        ? { action: "disconnect_client", client_id: scope.clientId }
        : { action: "revoke", grant_id: scope.grantId }
    );
    return config.ownerGet(`${AFFECTED_PATH}?${query.toString()}`);
  };
  const submit = (scope: OwnerEndingScope, choices: Readonly<Record<string, LifecycleDisposition>>) =>
    viaServerRoute(
      { action: "clientId" in scope ? "end-app" : "end-grant", route: `POST ${END_PATH}`, site: "vana-w5-hist.ownerEndingSurface.submit", why: WHY.reply },
      () =>
        config.ownerPost(
          END_PATH,
          "clientId" in scope
            ? { action: "disconnect_client", client_id: scope.clientId, dispositions: choices }
            : { action: "revoke", grant_ids: [scope.grantId], dispositions: choices }
        )
    );
  return {
    endpoint: `${config.baseUrl}${AFFECTED_PATH}`,
    // The review is read at one route and the choices are submitted at another.
    submitEndpoint: `${config.baseUrl}${END_PATH}`,
    kind: "interactive",
    review,
    submit,
  } as const;
}

/**
 * A token the server never issued, in the syntax of its own access tokens: the `pdpp_at` prefix and 32 random bytes
 * in hex (packages/core/src/pdpp/auth-state.ts:275 newOpaqueToken).
 */
export function unissuedToken(): string {
  return `pdpp_at_${randomBytes(32).toString("hex")}`;
}

/** The owner-history readback the launcher's server can serve in the suite's own reading. */
export function vanaOwnerHistory(config: VanaOwnerHistoryConfig): OwnerLifecycleHistory {
  const recordsPath = `/v1/streams/${encodeURIComponent(config.stream)}/records`;
  return {
    captures: {
      // Timestamps are ISO strings to the millisecond, and the server and the suite read one launcher-driven clock.
      clockUncertaintyMs: 1,
      endpoints: {
        read: `${config.baseUrl}${recordsPath}`,
        // The token endpoint's reply to a code exchange (ordinary issue and lifecycle recovery).
        issuance: `${config.baseUrl}/pdpp/v1/token`,
        introspection: `${config.baseUrl}/pdpp/v1/introspect`,
        // The owner's grant list, which carries each grant's erasure stages (the erasure display).
        erasure: `${config.baseUrl}${GRANTS_PATH}`,
        // The owner's decommission display: each grant's disposition and its progress.
        decommission: config.accountDecommission?.url ?? `${config.baseUrl}${DECOMMISSION_PATH}`,
        // The grant's own client revoking its credential, then the owner's list and the affected set that offers the disposition.
        unrequestedEnd: `${config.baseUrl}/pdpp/v1/token/revoke`,
        unrequested: `${config.baseUrl}${GRANTS_PATH}`,
        // The operator ends the grant, then the owner's list shows the ending and why; the review offers the choice.
        securityEnd: `${config.baseUrl}${SECURITY_ENDING_PATH}`,
        security: `${config.baseUrl}${GRANTS_PATH}`,
        offer: `${config.baseUrl}${AFFECTED_PATH}`,
      },
      ownerLifecycleView: vanaOwnerViewDeclarations(config.baseUrl, config.accountDecommission?.url),
    },
    // Two registered clients, only when the launcher registered a second one on this server.
    ...(config.otherClientId !== undefined && config.otherClientId !== config.clientId && {
      clients: [config.clientId, config.otherClientId] as const,
    }),
    ...(config.disableToken && { disableLifecycle: config.disableToken }),
    introspect: async (token) => {
      const reply = await config.introspect(token);
      if (!reply) throw stop.fixture("disposable-lifecycle-owner", "An owner token for the synthetic source of the separate server");
      return reply;
    },
    unknownToken: async () => unissuedToken(),
    // The owner's review and ending (GET .../affected, POST .../end), read through the declarations above.
    endingSurfaces: [ownerEndingSurface(config)],
    instruction: () => {
      throw stop.control(
        "tokens.openOwnerLifecycle.ownerHistory.instruction",
        `The stored instruction and report ledger as { grantId, instruction, firstReturnedAt, reports } from one configured route. ${ROUTES} No route returns the report ledger.`
      );
    },
    // The ordinary records read, as the suite's own reading of the exact wire reply.
    read: (grant) => requestCore(config.baseUrl, recordsPath, { token: grant.accessToken, query: { limit: "1" } }),
    securityEnd: (grantId, reason) => {
      if (config.securityEnd) return config.securityEnd(grantId, reason);
      throw stop.control(
        "tokens.openOwnerLifecycle.ownerHistory.securityEnd",
        "The operator's route that ends a grant for a security reason (POST /pdpp/security-endings), which is mounted only when the server holds an operator credential. This launch gave the server none."
      );
    },
    view: async (view, grantId) => {
      // The erasure display is the owner's grant list, whose rows carry each grant's erasure stages and times. The same
      // list shows an ended grant, its ending and why (`unrequested`); the affected set shows what a disposition would record.
      if (view === "security") {
        const listing = await config.ownerGet(GRANTS_PATH);
        await config.securityShown?.(listing);
        return listing;
      }
      if (view === "erasure" || view === "unrequested") return await config.ownerGet(GRANTS_PATH);
      if (view === "offer" && grantId !== undefined)
        return await config.ownerGet(`${AFFECTED_PATH}?${new URLSearchParams({ action: "revoke", grant_id: grantId }).toString()}`);
      if (view === "decommission") {
        return config.accountDecommission ? await config.accountDecommission.read() : await config.ownerGet(DECOMMISSION_PATH);
      }
      throw stop.control(
        `tokens.openOwnerLifecycle.ownerHistory.view.${view}`,
        `The owner's ${view} display from one configured route with a declared decoder. ${ROUTES}`
      );
    },
  };
}
