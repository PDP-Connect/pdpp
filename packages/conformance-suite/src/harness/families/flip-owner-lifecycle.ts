// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The owner lifecycle fixture of the token family, for a kit: the run's lifecycle fixture (a disposable instance the run
// crashes, restarts and moves the clock of) plus the owner's history members the kit's routes serve. Each member is the
// product's own answer to a request the suite sent; the suite never rebuilds one reply from another. A member the kit's
// routes cannot serve stops the case that needs it, naming the member, so the case stays `not-run` with that reason.

import { randomBytes } from "node:crypto";
import { stop } from "../case-stop.ts";
import { type PdppResponse, request, requestCore } from "../http.ts";
import { baseValues, defaultOwnerSourceValues, type KitRun, ownerLifecycleViewsOf, routeContext } from "../kit/kit-config.ts";
import { callRoute, expandAddress, type RouteTemplate } from "../kit/route-template.ts";
import { requestUrlOnWire } from "../http.ts";
import type { LifecycleFixture, LifecycleOwnerView } from "../lifecycle-deployment.ts";
import { declarationFor, decodeOwnerView } from "../owner-view-decoder.ts";
import { DATABASE_ONLY_RESTORE, type DatabaseOnlyRestore, type DatabaseOnlyStep, type OwnerEndingSurface, type OwnerHistoryView, type OwnerLifecycleFixture, type OwnerLifecycleHistory } from "../owner-lifecycle.ts";
import { endingInventoryRunProblem, endingsEvidenceProblem } from "../kit/ending-evidence.ts";
import type { ReadRepoFile } from "../../run/citations-3.ts";
import { ownerEndingsFromKit } from "../seed/owner-ending-routes.ts";
import { DEFAULT_NAMES } from "../standins/resources-data.ts";
import { clientRevocation } from "./flip-life-members.ts";

export interface OwnerLifecycleParts {
  readonly metadataUrl: string;
  /** The product's own answer to a token question, as the exchange (the kit's `introspect` route), when the run can ask it. */
  readonly introspect?: (token: string) => Promise<PdppResponse>;
  /** The resource server's records base (`.../v1`), where an ordinary read goes. */
  readonly queryBase: string;
  /** A client's recovery with its token endpoint reply captured, when the token family can run one (flip-life-recovery.ts). */
  readonly recoverWithCapture?: OwnerLifecycleFixture["recoverWithCapture"];
  readonly run: KitRun;
  /** The product's files in the checkout the kit sits in: the inventory's evidence is read through it. */
  readonly readRepoFile?: ReadRepoFile;
  /** The ids of the run's two client apps, as the journey presents them (a client registered by metadata document has no id in the kit). */
  readonly clients?: readonly [string, string];
}

/** The kit's own name for its inventory. `.invalid` is reserved (RFC 6761): no server answers it, the suite does, in-process. */
export const ENDING_INVENTORY_URL = "http://ending-inventory.kit.invalid/ending-inventory";

const control = (member: string, text: string) => stop.control(`tokens.openOwnerLifecycle.ownerHistory.${member}`, text);

/** A route's address on the product's bases, with no query: the exact URL a capture of that route is bound to. */
function endpointOf(run: KitRun, route: RouteTemplate | undefined, values: Readonly<Record<string, string>> = {}): string | undefined {
  if (!route) {
    return undefined;
  }
  try {
    // Its query names the grant or client a read is about, which the address does not: the bound address is the path.
    const url = new URL(expandAddress(route.url.split("?")[0] as string, { ...baseValues(run), ...defaultOwnerSourceValues(run), ...values }, run.secrets));
    return `${url.origin}${url.pathname}`;
  } catch {
    return undefined;
  }
}

/**
 * The owner's history members that the kit's routes and the ordinary protocol can serve. What no route serves (the stored
 * instruction and report ledger, history currency, an introspection with the resource server's credential) is left to stop
 * the case that asks for it, naming the member.
 */
export function ownerHistoryFromKit(parts: OwnerLifecycleParts, fixture: Pick<LifecycleFixture, "captureMain" | "detectedRestorePaths" | "disableToken" | "restoreMain">): OwnerLifecycleHistory {
  const { run } = parts;
  const endings = ownerEndingsFromKit(run);
  const routes = run.parameters.routes ?? {};
  const stream = DEFAULT_NAMES.streams.primary;
  const read: OwnerLifecycleHistory["read"] = (grant) =>
    requestCore(parts.queryBase, `${parts.queryBase}/streams/${encodeURIComponent(stream)}/records`, { token: grant.accessToken, query: { limit: "1" } });
  const listing = endpointOf(run, routes.ownerGrants);
  const endpoints: Partial<Record<keyof NonNullable<OwnerLifecycleHistory["captures"]>["endpoints"], string | undefined>> = {
    read: `${parts.queryBase}/streams/${encodeURIComponent(stream)}/records`,
    // The owner's grant list shows each grant's erasure stages, an ended grant, its ending and why.
    erasure: listing,
    security: listing,
    unrequested: listing,
    decommission: endpointOf(run, routes.ownerDecommission) ?? endpointOf(run, routes.decommission),
    offer: endpointOf(run, routes.ownerOffer),
    // The client redeems its code here: the capture that shows what the product issued.
    issuance: endpointOf(run, routes.tokenExchange),
    securityEnd: endpointOf(run, routes.securityEnd),
    historyCurrency: endpointOf(run, routes.lifecycleHistory),
    // The kit's introspect route: the capture of a token question is bound to the address it was asked at.
    introspection: endpointOf(run, routes.introspect),
    ...(run.parameters.ownerEndings && { inventory: ENDING_INVENTORY_URL }),
  };
  const reviewBinding = {
    reviewEndpointFor: (scope: Parameters<NonNullable<OwnerEndingSurface["review"]>>[0]) => {
      const byGrant = "grantId" in scope;
      const route = byGrant ? routes.ownerOffer : routes.ownerClientOffer;
      if (!route) return undefined;
      try {
        return new URL(expandAddress(route.url, {
          ...baseValues(run),
          ...defaultOwnerSourceValues(run),
          ...(byGrant ? { grantId: scope.grantId } : { client: { id: scope.clientId } }),
        }, run.secrets)).href;
      } catch {
        return undefined;
      }
    },
  };
  const submitUrl = endpointOf(run, routes.grantsEnd);
  const submitBinding = submitUrl === undefined ? {} : { submitEndpoint: submitUrl };
  const views = endings.ownerLifecycleView;
  const clients = registeredClients(run) ?? (parts.clients && parts.clients[0] !== parts.clients[1] ? parts.clients : undefined);
  const history = routes.lifecycleHistory;
  const restore = history && databaseOnlyRestoreFromKit(run, history, fixture);
  // Without a declared inventory the two built-in surfaces stand alone. With one, every declared interface is a surface of its own
  // identity, and the inventory the deployment is judged by is exactly that list.
  const declared = run.parameters.ownerEndings;
  const surfaceFor = (entry: NonNullable<typeof declared>["interfaces"][number]): OwnerEndingSurface | undefined => {
    // One grant per request: its id is in the address of some products, so that segment matches any one grant.
    const endpoint = endpointOf(run, entry.use === "revoke" ? routes.ownerRevoke : entry.use === "decommission" ? routes.decommissionConfirm : entry.use === "account" ? routes.accountEnd : undefined, entry.use === "revoke" ? { grantId: "*" } : {});
    // The built-in programmatic surface ends a whole client on the client-ending route (the case's scope), one grant on `grantEnd`.
    if (entry.use === "builtin-programmatic") {
      const ending = endpointOf(run, routes.ownerClientEnd) ?? endpointOf(run, routes.grantEnd);
      return endings.programmatic && { ...endings.programmatic, id: entry.id, ...(ending !== undefined && { endpoint: ending }) };
    }
    if (entry.use === "builtin-interactive") return endings.interactive && { ...endings.interactive, ...reviewBinding, ...submitBinding, id: entry.id };
    return endings.driven?.(entry.use, endpoint);
  };
  const listed = declared?.interfaces.map((entry) => ({ entry, surface: surfaceFor(entry) }));
  const endingSurfaces: readonly OwnerEndingSurface[] = listed
    ? listed.flatMap(({ surface }) => (surface ? [surface] : []))
    : [endings.programmatic, endings.interactive && { ...endings.interactive, ...reviewBinding, ...submitBinding }].filter((surface): surface is NonNullable<typeof surface> => surface !== undefined);
  // The inventory names every interface the kit declares, drivable or not (`endingSurfaces` leaves out the ones the kit cannot
  // drive), so the case finds the inventory does not match what it was given to exercise.
  const pinned = (run.parameters as { readonly subject?: { readonly pins?: { readonly product?: unknown; readonly components?: Record<string, unknown> } } }).subject?.pins;
  const evidenceProblem = declared && (endingsEvidenceProblem(declared, parts.readRepoFile, Object.keys(pinned?.components ?? {})) ??
    endingInventoryRunProblem(declared.evidence, pinned?.product, run.endingInventoryTest));
  const inventoryBody = declared && listed && !evidenceProblem ? JSON.stringify({
    served_by: "the conformance kit, from the product's routes at its pinned revision",
    evidence: declared.evidence,
    test_run: run.endingInventoryTest,
    interfaces: listed.map(({ entry }) => ({ id: entry.id, kind: entry.kind, route: entry.route, source: entry.source })),
    separate: declared.separate,
  }) : undefined;
  const inventoryFetch: typeof fetch = async () => new Response(inventoryBody, { status: 200, headers: { "content-type": "application/json" } });
  const queryLimitAbsent = run.parameters.absentCapabilities?.["lifecycle-query-limit"]?.source;
  return {
    ...(clients && { clients }),
    ...(queryLimitAbsent && { queryLimitAbsent }),
    // The owner's own read of whether the history is current (the kit's `lifecycleHistory` route): the product's answer, as it came.
    ...(history && { historyCurrency: async () => (await callRoute(history, baseValues(run), routeContext(run))).reply }),
    ...(parts.introspect && { introspect: parts.introspect }),
    ...(restore && { databaseOnlyRestore: restore }),
    captures: {
      ...(inventoryBody !== undefined && { endingInventory: () => request(ENDING_INVENTORY_URL, "", { fetch: inventoryFetch }) }),
      ...(evidenceProblem && {
        endingInventory: () => {
          throw control("inventory", `A kit inventory of the owner's ending interfaces pinned to the product's code: ${evidenceProblem}`);
        },
      }),
      endpoints: Object.fromEntries(Object.entries(endpoints).filter(([, url]) => url !== undefined)) as Record<string, string>,
      ...(views && { ownerLifecycleView: views }),
    },
    // The expected POST derives from the declared route, never from the returned capture.
    endingSurfaces,
    instruction: () => {
      throw control("instruction", "The stored instruction and report ledger as { grantId, instruction, firstReturnedAt, reports } from one configured route: the kit declares none");
    },
    read,
    securityEnd: (grantId, reason) => {
      if (!endings.securityEnd) {
        throw control("securityEnd", "A route by which the operator ends a grant for a security reason (parameters.routes.securityEnd)");
      }
      return endings.securityEnd(grantId, reason);
    },
    view: (view: Exclude<OwnerHistoryView, "ending">, grantId?: string) => {
      if (!endings.view) {
        throw control(`view.${view}`, `The owner's ${view} display, which the kit's routes do not serve (parameters.routes.ownerGrants)`);
      }
      return endings.view(view, grantId);
    },
    unknownToken: () => Promise.resolve(randomBytes(32).toString("base64url")),
    unrequestedEnd: (grant) => clientRevocation(run, parts.metadataUrl, grant.refreshToken ?? grant.accessToken, grant.refreshToken ? "refresh_token" : "access_token", grant.clientId),
    ...(fixture.disableToken && { disableLifecycle: fixture.disableToken }),
  };
}

/** The ids of the kit's two preregistered public clients (`client`, `client2`): the two separate clients one issuer holds. */
function registeredClients(run: KitRun): readonly [string, string] | undefined {
  const idOf = (name: string) => run.parameters.clients?.find((client) => client.name === name && client.registration === "preregistered")?.clientId;
  const [first, second] = [idOf("client"), idOf("client2")];
  return first !== undefined && second !== undefined && first !== second ? [first, second] : undefined;
}

type ReviewRow = LifecycleOwnerView["grants"][number];

export const textOf = (value: unknown): string | undefined => (typeof value === "string" && value !== "" ? value : undefined);
export const instantOf = (value: unknown): number | undefined => {
  const parsed = typeof value === "string" ? Date.parse(value) : Number.NaN;
  return Number.isNaN(parsed) ? undefined : parsed;
};

/** Core names the stages, not their spelling: the same words joined by "_" or "-". Any other word is no stage. */
export function stageOf(value: unknown): ReviewRow["stage"] | undefined {
  switch (typeof value === "string" ? value.replaceAll("_", "-") : value) {
    case "requested":
    case "recorded":
      return "recorded";
    case "receipt reported":
    case "receipt-reported":
      return "receipt-reported";
    case "completion reported":
    case "completion-reported":
    case "completed":
      return "completed";
    case "exception reported":
    case "exception-reported":
    case "retained":
      return "retained";
    case "offered":
    case "sent":
    case "pending":
      return value as ReviewRow["stage"];
    default:
      return undefined;
  }
}

/** Core's own member names for one exception report: retained_until is a date, `{kind, value}` or "unknown". */
function retainedUntilText(value: unknown): string | undefined {
  if (typeof value === "string" && value !== "") return value;
  const { kind, value: at } = (typeof value === "object" && value !== null ? value : {}) as { kind?: unknown; value?: unknown };
  if (kind === "unknown") return "unknown";
  if (kind === "event" && typeof at === "string") return `event:${at}`;
  return kind === "date" && typeof at === "string" ? at : undefined;
}

/**
 * The retained-report history a decoded `exceptions` fact carries, in the fixture's own words. A kit cannot declare
 * `retainedUntil`/`retainedHistory` as decoder facts beside `exceptions`: their paths would overlap the `exceptions`
 * path, which the decoder refuses, and neither the latest entry nor the `{kind, value}` form is a path. The suite
 * derives both from the one fact the kit declared, as it already does for `erasureEvidence.instruction`.
 */
export function retainedHistoryOf(value: unknown): NonNullable<ReviewRow["retainedHistory"]> {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry) => {
    const raw = (typeof entry === "object" && entry !== null ? entry : {}) as Record<string, unknown>;
    const retainedUntil = retainedUntilText(raw.retained_until ?? raw.retainedUntil);
    const reportedAt = instantOf(raw.reported_at ?? raw.reportedAt);
    const basis = textOf(raw.retention_basis ?? raw.basis);
    const scope = textOf(raw.retention_scope ?? raw.scope);
    return retainedUntil === undefined || reportedAt === undefined ? [] : [{ retainedUntil, reportedAt, ...(basis && { basis }), ...(scope && { scope }) }];
  });
}

/** One decoded owner row in the lifecycle fixture's own words. Only what the product's answer carried is set. */
function reviewRowOf(raw: Readonly<Record<string, unknown>>): ReviewRow | undefined {
  const grantId = textOf(raw.grantId);
  if (grantId === undefined) {
    return undefined;
  }
  // The stage as the owner's grant list states it: an action the product calls pending, else the latest erasure stage, else the
  // disposition the owner chose (keep is recorded) or is offered. The signed adapter read the same members the same way.
  const stage = raw.evidence === "pending" ? "pending" : stageOf(raw.stage) ?? (raw.disposition === "keep" ? "recorded" : raw.disposition === "offered" ? "offered" : undefined);
  const effect = raw.effect === "end-grant" ? "end" : raw.effect === "record-disposition" ? "record" : undefined;
  const receipt = instantOf(raw.receipt);
  const deletionDate = instantOf(raw.deletionDate);
  const selected = textOf(raw.selected);
  const reason = textOf(raw.reason);
  const retainedHistory = retainedHistoryOf(raw.exceptions);
  const retainedUntil = textOf(raw.retainedUntil) ?? retainedHistory.at(-1)?.retainedUntil;
  const deliveryWarning = textOf(raw.deliveryWarning);
  return {
    grantId,
    // The choices on offer: a list of names, or an object keyed by them.
    choices: Array.isArray(raw.choices)
      ? raw.choices.filter((choice): choice is string => typeof choice === "string")
      : typeof raw.choices === "object" && raw.choices !== null ? Object.keys(raw.choices) : [],
    ...(selected !== undefined && { selected }),
    ...(reason !== undefined && { reason }),
    ...(effect && { effect }),
    ...(stage && { stage }),
    ...(receipt !== undefined && { receipt }),
    ...(retainedUntil !== undefined && { retainedUntil }),
    ...(retainedHistory.length > 0 && { retainedHistory }),
    ...(deletionDate !== undefined && { deletionDate }),
    ...(deliveryWarning !== undefined && { deliveryWarning }),
  };
}

/**
 * The owner's review of grants as the product's grant list shows it, read through the kit's `ownerGrants` route and the
 * kit's own decoder for that answer (data, never code). An answer with no declared decoder and not the built-in shape, or
 * with a declared fact missing, stops the case naming the decoder: the suite reads no fact the kit did not say where to find.
 * The review a person reaches on a page (a disconnect or narrowing choice) has no route form and is not built here.
 */
export function ownerReviewFromKit(parts: Pick<OwnerLifecycleParts, "run">): NonNullable<LifecycleFixture["ownerReview"]> | undefined {
  const { run } = parts;
  const read = ownerRowsFromKit(run);
  if (!read) {
    return undefined;
  }
  return async (action, grantIds) => {
    // The owner's disconnect or narrowing review shows the same grants as the erasure view does: the grant list's row and the
    // choices the affected set offers for it (the signed adapter read both for these two actions the same way).
    const listed = (await read(action === "security" ? "security" : action === "decommission" ? "decommission" : "erasure"))
      .map((row) => reviewRowOf(row))
      .filter((row): row is ReviewRow => row !== undefined && grantIds.includes(row.grantId));
    // An ending the owner did not ask for is shown with the choice on offer: the grant list's row, and the offer the product
    // makes for that grant (its choices, any choice already made, and the stage when the list states none), as the signed adapter read the two together.
    // A disconnect is offered the same way: the affected set for ending the grant carries its choices (the signed adapter read it so).
    if (!(action === "ending" || action === "disconnect") || !run.parameters.routes?.ownerOffer) return { grants: listed };
    const grants: ReviewRow[] = [];
    for (const row of listed) {
      const offered = (await read("offer", row.grantId)).map((raw) => reviewRowOf(raw)).find((offer) => offer?.grantId === row.grantId);
      grants.push(offered ? { ...row, choices: offered.choices.length > 0 ? offered.choices : row.choices, ...(offered.selected !== undefined && { selected: offered.selected }), ...(offered.effect && { effect: offered.effect }), ...(row.stage === undefined && offered.stage && { stage: offered.stage }) } : row);
    }
    return { grants };
  };
}

/**
 * The owner's grant rows as the kit's own decoder reads them, every declared fact kept under its own name. The decoder is
 * data the kit declares; a fact it does not name is not read. Undefined when the kit has no route for the owner's grant list.
 */
export function ownerRowsFromKit(run: KitRun): ((view: "erasure" | "security" | "decommission" | "offer", grantId?: string) => Promise<readonly Readonly<Record<string, unknown>>[]>) | undefined {
  const view = ownerEndingsFromKit(run).view;
  if (!view) {
    return undefined;
  }
  return async (which, grantId) => {
    const reply = await view(which, grantId);
    if (reply.status !== 200) {
      throw stop.control("lifecycleDeployment.open.ownerReview", `The owner's grant list answered ${reply.status}, so there is nothing to read the review from`);
    }
    const declaration = declarationFor(ownerLifecycleViewsOf(run), requestUrlOnWire(reply.evidence));
    const decoded = declaration ? decodeOwnerView(declaration, reply.json) : undefined;
    if (decoded && (decoded.invalidBinding || decoded.missing.length > 0)) {
      throw stop.control("ownerLifecycleView", `The kit's decoder for the owner's grant list found no ${decoded.invalidBinding ? "usable binding" : decoded.missing.join(", ")} in the answer`);
    }
    const body = decoded?.json ?? (typeof reply.json === "object" && reply.json !== null ? (reply.json as Record<string, unknown>) : {});
    if (!decoded && !Array.isArray(body.grants)) {
      throw stop.control("ownerLifecycleView", "A declared decoder (parameters.ownerLifecycleView) for the owner's grant list, whose answer is not the built-in { grants: [{ grantId, … }] } shape");
    }
    return (body.grants as readonly unknown[]).map((row) => (typeof row === "object" && row !== null ? (row as Record<string, unknown>) : {}));
  };
}

/** The run's lifecycle fixture with the owner's history the kit's routes serve. */
export function ownerLifecycleFromKit(fixture: LifecycleFixture & { readonly now: () => number }, parts: OwnerLifecycleParts): OwnerLifecycleFixture {
  const ownerReview = fixture.ownerReview ?? ownerReviewFromKit(parts);
  // The discovery address the journey observed (RFC 8414 inserted path), not the run fixture's appended guess:
  // a case that holds the metadata against its issuer must fetch the document the rest of the kit read.
  return { ...fixture, metadataUrl: parts.metadataUrl, ...(ownerReview && { ownerReview }), ...(parts.recoverWithCapture && { recoverWithCapture: parts.recoverWithCapture }), ownerHistory: ownerHistoryFromKit(parts, fixture) };
}

/**
 * The plain database-only restore, from the run's own copy and restore of the authorization database (launcher faults
 * `database-copy` and `database-restore`, which stop the instance and start it again) and the owner's history read. The
 * step's boot answer is that read, asked as soon as the instance answers. The suite reads no file of the product, so no
 * file digest is recorded. Undefined unless the kit declares `database-only` among the paths its mechanism detects.
 */
function databaseOnlyRestoreFromKit(
  run: KitRun,
  history: RouteTemplate,
  fixture: Pick<LifecycleFixture, "captureMain" | "detectedRestorePaths" | "restoreMain">
): DatabaseOnlyRestore | undefined {
  const { captureMain, restoreMain } = fixture;
  if (!(captureMain && restoreMain && fixture.detectedRestorePaths?.includes("database-only"))) return undefined;
  const read = async () => (await callRoute(history, baseValues(run), routeContext(run))).reply;
  let latest: string | undefined;
  const step = async (action: DatabaseOnlyStep["action"], act: () => Promise<string>): Promise<DatabaseOnlyStep> => {
    const stoppedAt = Date.now();
    const backup = await act();
    const startedAt = Date.now();
    latest = backup;
    return { action, backup, bootAnswer: await read(), digests: {}, startedAt, stoppedAt };
  };
  return {
    name: DATABASE_ONLY_RESTORE,
    declaredBy: "parameters.detectedRestorePaths",
    history: read,
    snapshot: () => step("snapshot", () => captureMain()),
    restore: (backup) => {
      const handle = backup ?? latest;
      if (handle === undefined) throw stop.suiteError("A restore of the authorization database was asked before any copy of it was taken.");
      return step("restore", async () => {
        await restoreMain(handle);
        return handle;
      });
    },
  };
}
