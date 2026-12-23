// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Intake's cross-checks for a version 3 kit (docs/adapter-contract.md sections 3.3 to 3.5, 6 and 7): what the schema
// cannot say. Each check reads the two files, the product's discovery documents and the world outside the kit (pin
// anchors, the kit's own files, fetched subjects), never a value the launcher prints. A refusal stops the run before a
// process starts; a gap makes the claim `incomplete`; a condition is printed on every result (section 3.5).
//
// The checks are the reference intake the contract's refusal set (examples/adapter-3/negative) was judged with, ported
// one for one. test/intake-3.test.ts runs the whole set through them.

import { CORE_QUERY_MEMBERS, REFERENCE_NAME } from "../harness/kit/kit-config.ts";
import { DECLARATION_COMPANIONS, declarationDocumentBodyError, machineIntrospectionRoute } from "../harness/kit/route-rules.ts";
import type { RouteTemplate } from "../harness/kit/route-template.ts";
import { DEFAULT_SOURCE } from "../harness/client-selection.ts";
import { SHARED_SOURCE_ID } from "../harness/client-issuer.ts";
import { FOREIGN_SOURCE } from "../harness/seed/flip-res-foreign-source.ts";
import { OPERATOR_SOURCE } from "../harness/seed/operator-fixture.ts";
import { SELECTION_FIXTURE } from "../harness/selection-fixture.ts";
import { notRunReason } from "./absence-3.ts";
import { UNHELD_SOURCE } from "./flip-decl-procedures.ts";
import { UNACCEPTED_SOURCE } from "../tests/consent-identity-evidence.ts";

type Json = Record<string, unknown>;

const SERVERS = new Set(["authorization-server", "resource-server"]);
const ALL_ROLES = [
  "authorization-server",
  "resource-server",
  "client",
  "source-declaration",
  "declaration-publisher",
  "profile-publisher",
  "registry-maintainer",
  "conformance-report-publisher",
  "collection-runtime",
  "specification-publisher",
];
const AS = ["authorization-server"];
const RS = ["resource-server"];
const CL = ["client"];
const BOTH = [...SERVERS];

/** Which roles each declaration item applies to (section 7.1). */
const ITEM_ROLES: Readonly<Record<string, readonly string[]>> = {
  "separated-topology": BOTH,
  "multi-instance": BOTH,
  views: AS,
  "localized-review": AS,
  "processing-permissions": ALL_ROLES,
  "representative-approval": AS,
  "confidential-clients": [...AS, ...CL],
  "refresh-tokens": AS,
  "token-revocation": AS,
  "extension-profiles": ALL_ROLES,
  "evidence-profiles": [...RS, ...CL],
  "provider-actions": RS,
  "live-passthrough": BOTH,
  "multiple-http-contracts": [...RS, ...CL],
  "non-expiring-tokens": BOTH,
  "multi-grant-credentials": BOTH,
  expansions: RS,
  "multi-resource": RS,
  "signed-blob-redirect": RS,
  "owner-narrowing": AS,
  "declaration-retrieval": AS,
  "freshness-metadata": RS,
};

/** The slot actions each role needs bound, or the claim is incomplete (section 3.3). */
const REQUIRED: Readonly<Record<string, readonly string[]>> = {
  "authorization-server": [
    "deployment.up",
    "identities.owner",
    "clients.client",
    "clients.client2",
    "declare.submit",
    "owner-review.show",
    "owner-review.approve",
    "owner-review.deny",
    "lifecycle.end",
  ],
  "resource-server": ["deployment.up", "identities.owner", "seed.ingest", "seed.delete"],
  client: ["deployment.up", "identities.appUser", "app-driver.authorize", "app-driver.read", "app-driver.show", "app-driver.disconnect"],
  "collection-runtime": ["collect.run", "collect.per-declaration"],
  "profile-publisher": ["procedures.verify"],
  "source-declaration": ["subject.source-declaration"],
  "declaration-publisher": ["subject.source-declaration"],
  "registry-maintainer": ["subject.registry-entry"],
  "conformance-report-publisher": ["subject.conformance-report"],
  "specification-publisher": ["subject.specification"],
};

/** Case values the suite supplies (section 6.3). */
const CASE_VALUES = new Set([
  "as", "rs", "app", "request", "issuer", "client.name", "client.id", "client.redirectUri", "actor.login", "actor.secret",
  "source", "sourceAlias", "sourceName", "stream", "streams", "instance", "records", "declaration", "declaration.source.name", "document",
  "record.key", "record.data", "record.emittedAt", "record.op?", "stream.name", "stream.properties", "stream.required",
  "stream.primaryKey", "stream.cursorField?", "stream.consentTimeField?", "blob.path", "blob.contentType", "blob.text",
  "grantId", "grantIds", "connectionId", "cursor", "decision.streams", "decision.dropStream", "decision.expiresAt",
  "decision.language", "decision.identifier", "reason", "ownerToken", "token", "requestId",
  // flip:res — the product's method for a source, the declaration version the suite sends, and the stream descriptors'
  // declared capabilities.
  "sourceMethod", "version", "declaration.source.version", "stream.selection?", "stream.query?", "stream.relationships?",
  "stream.views?", "stream.semantics", "declaration.views?", "declaration.presets?",
  // flip:pages — the grant an owner ends or erases on a page, and the disposition and timing the case chose.
  "decision.grantId", "decision.disposition", "decision.timing",
  // flip:life — an erasure's timing in a grantErase body: the case's word (`now`, `at-end`) or the same choice as a boolean.
  "timing", "advance", "disposition", "dispositions", "disposition?", "dispositions?",
  // The owner app's own ending route: its action, an id of the suite's own, and the grants or the client the ending names.
  "action", "actionId", "grantIds?", "client.id?",
]);
// Round 5 (CONTRACT-ROUND5 sections 1.10, 2 and 3): the flow routes' and controls' values.
const ROUND5_VALUES = new Set([
  "clientId", "redirectUri", "state", "codeChallenge", "codeChallengeMethod", "responseType", "authorizationDetails",
  "authorizationDetailsJson", "sessionId", "decision", "reviewDigest?", "code", "codeVerifier", "instanceId", "instanceId?", "requestUri",
  "view", "fields", "version", "uiLocales", "uiLocales?",
  // The api-approval owner's choices and the grant version a case asks for (journey/api-approval-members.ts, -review.ts).
  // Both forms: the value check reads a name with its "?", the position check without it (so "reviewDigest" too).
  "ownerChoices?", "ownerChoicesJson?", "ownerNarrowing?", "ownerReviewQuery", "ownerExpiresAt?", "ownerLanguage?", "ownerCondition?", "ownerConditions?", "grantVersion", "grantVersion?",
  "ownerChoices", "ownerChoicesJson", "ownerNarrowing", "ownerExpiresAt", "ownerLanguage", "ownerCondition", "ownerConditions", "reviewDigest",
]);
const FLOW_ROUTES = new Set([
  "authorizeRequest", "pushedRequest", "reviewRead", "reviewDecision", "recoveryRequest", "recoveryReview", "recoveryApprove", "tokenExchange", "instanceRegister", "instanceCreate", "ownerTokenMint",
  "viewChange", "instanceDisconnect", "instanceDelete", "deviceAuthorization",
]);
const SERVER_ROUTES = new Set([
  "clientRegister", "clientTrust", "declarationSubmit", "declarationDocumentSubmit", "eligibility", "ingest", "ingestDelete", "blobUpload", "ownerGrants",
  "grantEnd", "grantsEnd", "grantNarrow", "grantErase", "streamWithdraw", "tokenDisable", "securityEnd", "clientEnd", "decommission",
  "grantConsent", "ownerClientEnd", "introspect", "ownerOffer", "ownerNarrowOffer", "ownerClientOffer", "ownerDecommission", "ownerRevoke", "ownerRevokeNoChoice", "decommissionConfirm", "accountEnd", "sourceAcceptance", "instanceList", "ownerSources", "lifecycleHistory", "lifecycleReestablish", "lookupTrace",
]);
const LIFECYCLE_GRANT = new Set(["ownerRevoke", "ownerRevokeNoChoice", "grantEnd", "grantsEnd", "grantErase", "tokenDisable", "grantNarrow", "streamWithdraw", "securityEnd", "clientEnd", "grantConsent", "ownerOffer", "ownerNarrowOffer"]);
// `{instanceId}` is round 5's name for the same source instance as `{instance}` (section 1.10); both are placed alike.
const SCOPE = new Set(["source", "sourceAlias", "sourceMethod", "stream", "streams", "instance", "instanceId"]);
/** The routes that send a whole declaration: its submission, its withdrawal and a view change are each that result. */
const DECLARATION_ROUTES = new Set(["declarationSubmit", "declarationWithdraw", "viewChange"]);
const LOOPS: Readonly<Record<string, readonly string[]>> = { records: ["ingest", "ingestDelete"], streams: [...DECLARATION_ROUTES], blobs: ["blobUpload"] };
const DECISION_TASKS = ["approve", "deny", "narrow", "set-expiry", "set-language", "elect-identifier", "approve-as-grantor"];
/** The decision values a task may put in a selector, for a product whose controls are per value (flip:pages). */
const SELECTOR_FOR: Readonly<Record<string, readonly string[]>> = {
  narrow: ["decision.streams", "decision.dropStream"],
  end: ["decision.grantId", "decision.disposition", "sourceName"],
  erase: ["decision.grantId", "decision.timing", "sourceName"],
  history: ["sourceName"],
  "set-expiry": ["decision.expiresAt"],
  "set-language": ["decision.language"],
  "elect-identifier": ["decision.identifier"],
};
/** The lists a decision task may repeat over (section 6.5): the owner's choices that name several controls. */
export const EACH_FOR: Readonly<Record<string, readonly string[]>> = {
  // A review of several details together: the owner leaves the declined ones out before approving the rest.
  approve: ["decision.declineDetails"],
  narrow: ["decision.dropStreams", "decision.keepFields", "decision.dropFields", "decision.timeBounds"],
  // A request that names no connected account of a stream: the owner picks which to share, then presses Continue once.
  "choose-accounts": ["decision.pickInstances", "decision.afterPicks"],
};
const TEXT_FOR: Readonly<Record<string, readonly string[]>> = {
  "sign-in": ["actor.login", "actor.secret"],
  "set-expiry": ["decision.expiresAt"],
  "set-language": ["decision.language"],
  "elect-identifier": ["decision.identifier"],
};
/** Declaration items whose `false` answer the suite checks with a probe (section 7.1). */
export const PROBE_ITEMS: readonly string[] = [
  "multi-instance", "views", "processing-permissions", "refresh-tokens", "evidence-profiles", "provider-actions",
  "live-passthrough", "multiple-http-contracts", "non-expiring-tokens", "multi-grant-credentials", "expansions",
  "signed-blob-redirect", "declaration-retrieval", "freshness-metadata", "separated-topology",
];

// The names route templates fill (route-template.ts TOKEN), "_" included: a name intake cannot see would go unchecked.
const CASE_NAME = /(?<![{$])\{([A-Za-z][A-Za-z0-9_.]*\??)\}(?!\})/gu;
const REFERENCE = new RegExp(`\\$\\{(${REFERENCE_NAME})\\}`, "gu");
/** The suite sources a kit may key `connectionAliases` by: the authorization fixture source and the owner's other source. */
/** The sources the suite writes a connection for: the fixture source, the owner's other source and the selection fixture's. */
const CONNECTION_SOURCES = new Set(["https://fixture.invalid/source", FOREIGN_SOURCE, SELECTION_FIXTURE.source]);

const obj = (value: unknown): Json => (value && typeof value === "object" && !Array.isArray(value) ? (value as Json) : {});
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const str = (value: unknown): string => (typeof value === "string" ? value : "");

function* strings(value: unknown): Generator<string> {
  if (typeof value === "string") yield value;
  else if (Array.isArray(value)) for (const item of value) yield* strings(item);
  else if (value && typeof value === "object") for (const item of Object.values(value)) yield* strings(item);
}
const caseNames = (value: unknown): string[] => [...strings(value)].flatMap((text) => [...text.matchAll(CASE_NAME)].map((match) => match[1] as string));
const references = (value: unknown): string[] => [...strings(value)].flatMap((text) => [...text.matchAll(REFERENCE)].map((match) => match[1] as string));

function pointer(document: unknown, path: string): unknown {
  let current = document;
  for (const part of path.split("/").filter(Boolean)) {
    if (current && typeof current === "object" && part in (current as Json)) current = (current as Json)[part];
    else return undefined;
  }
  return current;
}

/** Where a case value may appear (section 6.3). */
function allowedAt(name: string, route: string, position: "url-start" | "url" | "body" | "header"): boolean {
  const app = route.startsWith("app");
  // The owner's credential the suite mints through `ownerTokenMint` travels only in a header, never on the mint route itself.
  if (name === "ownerToken") return position === "header" && route !== "ownerTokenMint";
  // The owner's choice as the review route's query: only the review route reads it, and only in its address.
  if (name === "ownerReviewQuery") return route === "reviewRead" && position === "url";
  if (FLOW_ROUTES.has(route) && ROUND5_VALUES.has(name)) return position !== "url-start";
  // One member of the authorization details by its path (`authorizationDetails.0.source.id`), where the whole goes.
  if (name.startsWith("authorizationDetails.")) return FLOW_ROUTES.has(route) && position !== "url-start";
  if (name === "timing" || name === "advance") return position === "body" && route === "grantErase";
  // The exact declaration document and its allowed companion values travel only in this route body.
  if (name === "document" || DECLARATION_COMPANIONS.some((companion) => companion.replace("?", "") === name)) {
    return position === "body" && route === "declarationDocumentSubmit";
  }
  // The declaration version the suite sends travels with the declaration it versions.
  if (name === "version" || name === "declaration.source.version") return position === "body" && (route === "declarationSubmit" || route === "declarationWithdraw");
  // Any other parameter of the client's own request, carried on the played entry route (journey/api-approval-entry.ts) or on the pushed request itself.
  if (name.startsWith("request.")) return (route === "authorizeRequest" || route === "pushedRequest") && position !== "url-start";
  // The resource a device authorization asks for (RFC 8707) is an address under the product's base, sent in the body.
  if (name === "rs" && route === "deviceAuthorization") return position !== "header";
  if (name === "as" || name === "rs" || name === "app") return position === "url-start";
  if (name === "issuer" || name.startsWith("peer.")) return position === "body" && (route === "clientRegister" || route === "declarationSubmit" || app);
  if (name.startsWith("client.")) {
    return (position === "url" || position === "body") && (route === "clientRegister" || route === "clientTrust" || ((route === "ownerClientEnd" || route === "ownerClientOffer" || route === "tokenDisable" || route === "accountEnd") && name === "client.id"));
  }
  // The operator's plain-text reason for a security ending (section 6.3).
  if (name === "reason") return position === "body" && route === "securityEnd";
  // The token a case asks the product about travels in the introspection request's body.
  if (name === "token") return position === "body" && route === "introspect";
  // The id of the request whose lookup trace is read travels in the URL of the trace route.
  if (name === "requestId") return position === "url" && route === "lookupTrace";
  if (name.startsWith("actor.")) return position === "body" && route === "signIn";
  if (SCOPE.has(name)) {
    return route !== "signIn" && route !== "revealKey" && (position === "url" || position === "body" || (position === "header" && name !== "stream" && name !== "streams"));
  }
  if (name === "records" || name.startsWith("record.")) {
    // A blob upload names the record the blob belongs to by its key, and carries none of the record's other values.
    return (position === "url" || position === "body") && (route === "ingest" || route === "ingestDelete" || (route === "blobUpload" && name === "record.key"));
  }
  if (name === "declaration" || name === "declaration.source.name" || name === "declaration.views" || name === "declaration.presets" || name.startsWith("stream.")) return position === "body" && DECLARATION_ROUTES.has(route);
  if (name.startsWith("blob.")) return (position === "url" || position === "body" || (position === "header" && name === "blob.contentType")) && route === "blobUpload";
  // The grants of one owner action that ends several (the whole list, as a JSON array in the body of `grantsEnd`).
  if (name === "grantIds") return position === "body" && (route === "grantsEnd" || route === "accountEnd");
  // The ending of the owner app's own route names its action and carries an id of its own.
  if (name === "action" || name === "actionId") return position === "body" && route === "accountEnd";
  // The owner's choice for those grants (`keep` or `delete`), sent with the same ending.
  if (name === "disposition") return position === "body" && (route === "grantsEnd" || route === "ownerRevoke");
  // The owner's per-grant choices (grant id to `keep` or `delete`) for an ending of every grant one client holds.
  if (name === "dispositions") return position === "body" && (route === "ownerClientEnd" || route === "grantsEnd" || route === "decommissionConfirm" || route === "accountEnd");
  if (name === "grantId") return (position === "url" || position === "body") && LIFECYCLE_GRANT.has(route);
  if (name === "connectionId" || name === "cursor") return (position === "url" || position === "body") && app;
  if (name === "decision.streams" || name === "decision.dropStream") return position === "body" && (route === "grantNarrow" || route === "streamWithdraw");
  return false;
}

function* loopsOf(value: unknown): Generator<string> {
  if (Array.isArray(value)) for (const item of value) yield* loopsOf(item);
  else if (value && typeof value === "object") {
    for (const key of ["$each", "$lines"]) if (key in (value as Json)) yield str((value as Json)[key]);
    for (const item of Object.values(value)) yield* loopsOf(item);
  }
}

function contextRefusals(parameters: Json): string[] {
  const bad: string[] = [];
  for (const [name, routeValue] of Object.entries(obj(parameters.routes))) {
    const route = obj(routeValue);
    if (name === "declarationDocumentSubmit") {
      const error = declarationDocumentBodyError(route.body);
      if (error) bad.push(`route ${name} ${error}`);
    }
    const url = str(route.url);
    [...url.matchAll(CASE_NAME)].forEach((match, index) => {
      const value = match[1] as string;
      const position = index === 0 && url.startsWith(`{${value}}`) ? "url-start" : "url";
      if (!allowedAt(value.replace(/\?$/u, ""), name, position)) bad.push(`case value {${value}} not allowed in the URL of route ${name} (section 6.3)`);
    });
    for (const value of caseNames(route.body)) {
      if (!allowedAt(value.replace(/\?$/u, ""), name, "body")) bad.push(`case value {${value}} not allowed in the body of route ${name} (section 6.3)`);
    }
    for (const value of caseNames(route.headers)) {
      if (!allowedAt(value.replace(/\?$/u, ""), name, "header")) bad.push(`case value {${value}} not allowed in a header of route ${name} (section 6.3)`);
    }
    for (const loop of loopsOf(route.body)) {
      if (!(LOOPS[loop] ?? []).includes(name)) bad.push(`a loop over ${loop} not allowed in route ${name} (section 6.3)`);
    }
    // flip:res — raw bytes are a blob upload's body and nothing else's, and replace a JSON body rather than join it.
    if ("bodyBytes" in route && name !== "blobUpload") bad.push(`route ${name} sends bodyBytes, which only blobUpload may (section 6.3)`);
    if ("bodyBytes" in route && "body" in route) bad.push(`route ${name} has both body and bodyBytes`);
  }
  const pages = list(parameters.pages).map(obj);
  for (const page of pages) {
    const task = str(page.task);
    // A repeat's commands are read as the commands they will be, with the repeat's own `{name.key}` values allowed.
    const flat: { command: unknown[]; own?: string }[] = [];
    for (const command of list(page.commands).map(list)) {
      if (command[0] === "each") {
        const [, listName, name, inner] = command;
        if (!(EACH_FOR[task] ?? []).includes(str(listName))) bad.push(`a repeat over ${str(listName)} not allowed in task ${task} (section 6.5)`);
        if (str(name) === "record") bad.push(`a repeat in task ${task} is named record, which a route's loop owns (section 6.5)`);
        for (const one of list(inner).map(list)) {
          if (one[0] === "each") bad.push(`a repeat in task ${task} holds a repeat (section 6.5)`);
          else flat.push({ command: one, own: str(name) });
        }
      } else flat.push({ command });
    }
    for (const { command, own } of flat) {
      const names = (value: unknown) => caseNames(value).filter((name) => own === undefined || !name.startsWith(`${own}.`));
      if (command[0] === "text") {
        for (const value of names(command[3])) {
          if (!(TEXT_FOR[task] ?? []).includes(value)) bad.push(`text value {${value}} not allowed in task ${task} (section 6.3)`);
        }
        if (own !== undefined && !DECISION_TASKS.includes(task)) bad.push(`task ${task} types a repeat's value, which only a decision task may (section 6.5)`);
      }
      for (const value of names(command[2])) {
        if (!(SCOPE.has(value) || (SELECTOR_FOR[task] ?? []).includes(value))) {
          bad.push(`selector value {${value}} not allowed in task ${task} (section 6.3)`);
        }
      }
    }
  }
  const tasks = new Map(pages.map((page) => [str(page.task), page]));
  // flip:auth — the statements of the final review are read from regions the `show` task captures, by patterns that compile.
  const disclosure = obj(parameters.disclosure);
  if (Object.keys(disclosure).length > 0) {
    const captured = new Set(list(tasks.get("show")?.commands).map(list).flatMap((command) => (command[0] === "capture" ? [str(command[1])] : [])));
    for (const region of list(disclosure.regions).map(str)) {
      if (!captured.has(region)) bad.push(`disclosure region ${region} is not captured by the show task`);
    }
    if (typeof disclosure.explanation === "string" && !captured.has(disclosure.explanation)) bad.push(`disclosure explanation region ${disclosure.explanation} is not captured by the show task`);
    for (const [facet, sources] of Object.entries(obj(disclosure.facets))) {
      for (const source of list(sources).map(str)) {
        try {
          new RegExp(source, "iu").test("");
        } catch {
          bad.push(`disclosure facet ${facet} has a pattern that is not a regular expression: ${source}`);
        }
      }
    }
  }
  const lastCommand = (task: string) => list(tasks.get(task)?.commands).map(list).at(-1);
  for (const task of DECISION_TASKS) {
    if (tasks.has(task) && lastCommand(task)?.[0] !== "click") bad.push(`decision task ${task} does not end with its decision click (R10)`);
  }
  if (tasks.has("approve") && tasks.has("deny") && JSON.stringify(lastCommand("approve")) === JSON.stringify(lastCommand("deny"))) {
    bad.push("approve and deny click the same control (R10)");
  }
  const aliases = Object.entries(obj(parameters.sourceAliases)).map(([from, to]) => [from, str(to)] as const);
  const targets = aliases.map(([, to]) => to);
  if (targets.length !== new Set(targets).size) bad.push("two suite sources share one product source (section 6.3)");
  // A source the kit does not alias keeps the suite's own id, so an alias that names another suite source's id would also
  // give two suite sources one identity, and a review naming it could stand for either.
  // The sources a case names to show the product holds or accepts nothing of them are reserved too: an alias onto one would
  // make that absence a source the run holds.
  const suiteSources = new Set([DEFAULT_SOURCE, FOREIGN_SOURCE, SELECTION_FIXTURE.source, SHARED_SOURCE_ID, OPERATOR_SOURCE.id, UNHELD_SOURCE, UNACCEPTED_SOURCE, ...aliases.map(([from]) => from)]);
  for (const [from, to] of aliases) {
    if (to !== from && suiteSources.has(to)) bad.push(`source alias ${from}->${to} names another suite source, so two suite sources would share one identity (section 6.3)`);
  }
  return bad;
}

/** What the product's discovery documents say, by role, with `{as}` and `{rs}` for the product's own bases. */
export type Discovery = Readonly<Partial<Record<"authorization-server" | "resource-server", Json>>>;

/** What intake reads outside the two files. Each member is the suite's own observation, never the launcher's output. */
export interface IntakeWorld {
  /** The running suite's commit; `subject.pins.suite` must name it. */
  readonly suitePin: string;
  readonly discovery?: Discovery;
  /** The commit or digest an anchor resolves to, when the run may reach the network; undefined: not resolved (C2). */
  readonly resolveAnchor?: (key: string) => string | undefined;
  /** Whether a path is a regular file inside the kit directory. */
  readonly isKitFile: (path: string) => boolean;
  /** Subjects already fetched and digest-checked, by subject name. */
  readonly fetched?: Readonly<Record<string, unknown>>;
  /** Validates a fetched conformance report as `adapter-io-3#/$defs/resultSummary`; returns the first error, if any. */
  readonly resultSummaryError?: (document: unknown) => string | undefined;
  /** Records the suite's statement list names (section 8.1). */
  readonly statementList: ReadonlySet<string>;
  /** Statements the run was handed. */
  readonly statements?: readonly string[];
  /** Declaration items whose `false` answer has a written probe. */
  readonly probesWritten: ReadonlySet<string>;
}

export interface Intake3Review {
  readonly refusals: readonly string[];
  readonly readiness: "ready-for-review" | "incomplete";
  readonly gaps: readonly string[];
  /** The conditions every result prints for this kit (section 3.5); C8 and C9 depend on the run. */
  readonly conditions: readonly string[];
}

function crossChecks(declaration: Json, parameters: Json, world: IntakeWorld): { bad: string[]; gaps: string[] } {
  const bad: string[] = [];
  const roles = new Set(list(declaration.roles).map(str));
  const machine = obj(obj(parameters.routes).introspect);
  if (machine.as === "none" && (!parameters.introspectionCaller || !machineIntrospectionRoute(machine as unknown as RouteTemplate))) {
    bad.push("Machine introspection needs runtime credential references and a static {as} POST with only token in the form body.");
  }
  if (parameters.introspectionCaller && machine.as !== "none") {
    bad.push("introspectionCaller requires machine introspection.");
  }
  const kind = str(obj(parameters.instance).kind);
  const pins = obj(obj(parameters.subject).pins);
  if (Object.keys(pins).length > 0 && pins.suite !== world.suitePin) bad.push("pins.suite is not the running suite (section 3.4)");
  const envNames = new Set([...list(obj(parameters.launcher).envNames), ...list(obj(parameters.hosted).envNames)].map(str));
  for (const name of references(parameters)) {
    if (!envNames.has(name)) bad.push(`reference \${${name}} is not in envNames (section 6.4)`);
  }
  // A page repeat's own values (`{name.key}` inside `["each", list, name, commands]`) belong to the repeat, not the case;
  // contextRefusals checks them against the repeat.
  const repeatNames = new Set(
    list(parameters.pages)
      .flatMap((page) => list(obj(page).commands).map(list))
      .filter((command) => command[0] === "each")
      .map((command) => str(command[2]))
  );
  for (const part of ["routes", "pages", "authorizationEntry", "addresses"]) {
    for (const value of caseNames(parameters[part] ?? {})) {
      if (part === "pages" && repeatNames.has(value.split(".")[0] ?? "")) continue;
      if (!(CASE_VALUES.has(value) || DECLARATION_COMPANIONS.includes(value) || ROUND5_VALUES.has(value) || value.startsWith("listener.") || value.startsWith("peer.") || value.startsWith("request.") || /^authorizationDetails\.\d+(\.[A-Za-z_][A-Za-z0-9_]*)+$/u.test(value))) {
        bad.push(`unknown case value {${value}} (section 6.3)`);
      }
    }
  }
  const listeners = new Set(list(parameters.listeners).map(str));
  for (const value of caseNames({ addresses: parameters.addresses, subjects: parameters.subjects })) {
    if (value.startsWith("listener.") && !listeners.has(value.slice("listener.".length))) bad.push(`{${value}} is not a declared listener`);
  }
  for (const key of Object.keys(obj(parameters.connectionAliases))) {
    if (!CONNECTION_SOURCES.has(key)) bad.push(`connectionAliases key ${key} is not a suite source (section 6.3)`);
  }
  for (const name of Object.keys(obj(parameters.ownerReadScope))) {
    if (CORE_QUERY_MEMBERS.has(name)) bad.push(`ownerReadScope name ${name} is a Core query name (section 6.3)`);
  }
  const items = obj(declaration.items);
  for (const [item, itemRoles] of Object.entries(ITEM_ROLES)) {
    const applies = itemRoles.some((role) => roles.has(role));
    if (applies && !(item in items)) bad.push(`item ${item} applies to a claimed role and is not answered (section 7.1)`);
    if (item in items && !applies) bad.push(`item ${item} applies to no claimed role (section 7.1)`);
  }
  const product = obj(declaration.product);
  const subjects = new Map<string, Json>();
  for (const subject of list(parameters.subjects).map(obj)) {
    const name = str(subject.name);
    if (subjects.has(name)) bad.push(`subject name ${name} twice`);
    subjects.set(name, subject);
    const about = obj(subject.about);
    if (!(about.name === product.name && about.version === product.version && Object.keys(about).length === 2)) {
      bad.push(`subject ${name} is about another product, not the declared product (section 8.2)`);
    }
  }
  const kinds = new Set([...subjects.values()].map((subject) => str(subject.kind)));
  const runs = list(obj(parameters.collect).runs).map(obj);
  for (const run of runs) {
    if (subjects.get(str(run.declaration))?.kind !== "source-declaration") bad.push(`collect run ${str(run.name)} names no source-declaration subject`);
  }
  if (new Set(runs.map((run) => run.name)).size !== runs.length) bad.push("two collect runs share a name");
  for (const procedure of list(parameters.procedures).map(obj)) {
    const subject = subjects.get(str(procedure.subject));
    if (!(subject?.kind === "evidence-profile" || subject?.kind === "processing-profile")) {
      bad.push(`procedure ${str(procedure.subject)} names no profile subject`);
    } else if (subject.digest !== pins.product && subject.digest !== obj(pins.components)[str(procedure.subject)]) {
      bad.push(`procedure ${str(procedure.subject)}: subject digest is not pinned (section 4.11)`);
    }
  }
  if (roles.has("collection-runtime") && !("collect" in parameters)) bad.push("role collection-runtime claimed with no collect runs (section 4.10)");
  bad.push(...contextRefusals(parameters));
  const verbs = list(obj(parameters.launcher).verbs).map(str);
  const builds = list(obj(parameters.configurations).builds).map(str);
  // No lifetime control: every expiry record goes not-run together at run time, so the claim cannot be complete
  // (section 4.1; departure from the earlier refusal, after OpenID's skipped test-plan variants).
  // A hosted kit has no launcher (H3): it builds no configuration and binds no clock, so it never has lifetime control.
  const hosted = kind === "staging" || kind === "production-test-tenant";
  const noLifetimeControl =
    (kind === "throwaway" || hosted) && [...roles].some((role) => SERVERS.has(role)) && !builds.includes("lifetimes") && !verbs.includes("clock");
  const routes = new Set(Object.keys(obj(parameters.routes)));
  const addresses = obj(parameters.addresses);
  if (kind !== "none") {
    if (roles.has("authorization-server") && !("authorizationServer" in addresses)) bad.push("authorization-server claimed with no authorizationServer address");
    if (roles.has("resource-server") && !("resourceServer" in addresses)) bad.push("resource-server claimed with no resourceServer address");
  }
  if (roles.has("client")) {
    const serverRoutes = [...routes].filter((route) => SERVER_ROUTES.has(route)).sort();
    if (serverRoutes.length > 0) bad.push(`a client binds server routes ${serverRoutes.join(", ")}`);
    if (!("registrations" in obj(parameters.peers))) bad.push("a client with no peers.registrations");
  }
  if ([...roles].some((role) => SERVERS.has(role)) && [...routes].some((route) => route.startsWith("app"))) bad.push("a server binds app* routes");
  const identities = Object.values(obj(parameters.identities)).map(obj);
  const ids = [...identities.map((identity) => identity.login), ...identities.map((identity) => identity.credential)].filter(
    (value): value is string => typeof value === "string" && value !== "" && value !== "mint"
  );
  if (ids.length !== new Set(ids).size) bad.push("two actors share one login or credential (section 4.2)");
  if (identities.some((identity) => identity.signIn === "page") && !("signIn" in addresses)) bad.push("a page sign-in with no addresses.signIn (section 4.2)");
  const discovery = world.discovery;
  if (discovery !== undefined) {
    for (const [item, answerValue] of Object.entries(items)) {
      const answer = obj(answerValue);
      const source = str(answer.source);
      if (source.startsWith("discovery:")) {
        const [role = "", path = ""] = source.slice("discovery:".length).split("#", 2);
        const value = pointer(discovery[role as keyof Discovery] ?? {}, path);
        const present = Array.isArray(value) ? value.length > 0 : Boolean(value);
        if (present !== answer.answer) bad.push(`item ${item}: answer ${String(answer.answer)} contradicts discovery (${source})`);
      }
    }
    for (const [role, documentValue] of Object.entries(discovery)) {
      for (const [key, value] of Object.entries(obj(documentValue))) {
        if (key.endsWith("_endpoint") && !(typeof value === "string" && (value.startsWith("{as}/") || value.startsWith("{rs}/")))) {
          bad.push(`discovery ${role} ${key} is off the checked origins (R6)`);
        }
      }
    }
    const rs = obj(discovery["resource-server"]);
    const as = obj(discovery["authorization-server"]);
    const authorizationServers = list(rs.authorization_servers);
    if (declaration.topology === "co-located" && authorizationServers.length > 0 && !authorizationServers.includes(as.issuer)) {
      bad.push("topology co-located contradicts the resource server's authorization_servers");
    }
    const declared = new Set(list(declaration.profiles).map(str));
    const discovered = new Set([...list(rs.profiles), ...list(as.profiles)].map(str));
    if (declared.size !== discovered.size || [...declared].some((profile) => !discovered.has(profile))) bad.push("profiles differ from discovery (section 7.2)");
    const sources = new Set(list(rs.sources).map(str));
    for (const [alias, target] of Object.entries(obj(parameters.sourceAliases))) {
      if (!sources.has(str(target))) bad.push(`source alias ${alias}->${str(target)} is not in the product's discovery (section 6.3)`);
    }
  }
  const tasks = new Set(list(parameters.pages).map((page) => str(obj(page).task)));
  const commands = new Set(list(obj(parameters.commands).actions).map(str));
  const clients = list(parameters.clients).map(obj);
  const declarationSubjects = [...subjects.entries()].filter(([, subject]) => subject.kind === "source-declaration").map(([name]) => name);
  const collected = new Set(runs.map((run) => str(run.declaration)));
  const named = obj(parameters.identities);
  const bound: Record<string, boolean> = {
    "deployment.up": kind !== "throwaway" || verbs.includes("up"),
    "identities.owner": "owner" in named,
    "identities.appUser": "appUser" in named,
    "clients.client": clients.some((client) => client.name === "client"),
    "clients.client2": clients.some((client) => client.name === "client2"),
    "declare.submit": routes.has("declarationSubmit"),
    "owner-review.show": tasks.has("show"),
    "owner-review.approve": tasks.has("approve"),
    "owner-review.deny": tasks.has("deny"),
    "lifecycle.end": routes.has("grantEnd") || tasks.has("end"),
    "identities.grantor": "grantor" in named,
    "owner-review.approve-as-grantor": tasks.has("approve-as-grantor"),
    "lifecycle.disable-token": routes.has("tokenDisable"),
    "seed.ingest": routes.has("ingest"),
    "seed.delete": routes.has("ingestDelete"),
    "app-driver.authorize": routes.has("appAuthorize") || commands.has("appAuthorize"),
    "app-driver.read": routes.has("appRead") || commands.has("appRead"),
    "app-driver.show": tasks.has("app-show"),
    "app-driver.disconnect": routes.has("appDisconnect") || commands.has("appDisconnect") || tasks.has("app-disconnect"),
    "collect.run": runs.length > 0,
    "collect.per-declaration": declarationSubjects.every((name) => collected.has(name)),
    "procedures.verify": list(parameters.procedures).some((procedure) => list(obj(procedure).operations).includes("verify")),
  };
  for (const subjectKind of ["source-declaration", "registry-entry", "conformance-report", "specification"]) {
    bound[`subject.${subjectKind}`] = kinds.has(subjectKind);
  }
  const notOffered = list(declaration.notOffered).map((entry) => str(obj(entry).action));
  if (notOffered.length !== new Set(notOffered).size) bad.push("an action listed twice in notOffered");
  for (const action of notOffered) {
    if (bound[action]) bad.push(`${action} is both bound and not offered (section 3.2)`);
  }
  const eraseBody = JSON.stringify(obj(obj(parameters.routes).grantErase).body ?? null);
  if (obj(parameters.absentCapabilities)["advance-erasure"] && /\{(?:timing|advance)\}/u.test(eraseBody)) {
    bad.push("absentCapabilities advance-erasure contradicts routes.grantErase, which carries the time of the deletion");
  }
  if (obj(parameters.absentCapabilities)["advance-erasure"] && JSON.stringify(parameters.pages ?? null).includes("{decision.timing}")) {
    bad.push("absentCapabilities advance-erasure contradicts a page task, which chooses the time of the deletion");
  }
  const gaps = new Set<string>();
  if (noLifetimeControl) {
    gaps.add(
      hosted
        ? "no lifetime control: a hosted kit has no launcher, so it builds no lifetimes configuration and binds no clock (H3); every expiry record is not-run (section 4.1)"
        : "no lifetime control: the kit builds no lifetimes configuration and binds no clock; every expiry record is not-run (section 4.1)"
    );
  }
  for (const role of roles) {
    for (const action of REQUIRED[role] ?? []) {
      if (notOffered.includes(action) || !bound[action]) gaps.add(`${role}: ${action}`);
    }
  }
  return { bad, gaps: [...gaps].sort() };
}

function worldChecks(declaration: Json, parameters: Json, world: IntakeWorld): { bad: string[]; gaps: string[] } {
  const bad: string[] = [];
  const gaps: string[] = [];
  const pins = obj(obj(parameters.subject).pins);
  if (world.resolveAnchor) {
    for (const anchor of list(pins.anchors).map(obj)) {
      const key = anchor.kind === "git-tag" ? `git-tag ${str(anchor.repository)} ${str(anchor.tag)}` : `oci ${str(anchor.reference)}`;
      const want = anchor.kind === "git-tag" ? pins.product : obj(pins.components)[str(anchor.component)];
      if (world.resolveAnchor(key) !== want) bad.push(`anchor ${key} does not resolve to the pin it names (section 6.7)`);
    }
  }
  for (const argv of [obj(parameters.launcher).command, obj(parameters.commands).driver]) {
    const first = list(argv)[0];
    if (typeof first === "string" && !world.isKitFile(first.replace(/^\.\//u, ""))) bad.push(`${first} is not a regular file inside the kit (section 6.7)`);
  }
  const subjects = new Map(list(parameters.subjects).map((subject) => [str(obj(subject).name), obj(subject)]));
  for (const [name, document] of Object.entries(world.fetched ?? {})) {
    if (subjects.get(name)?.kind !== "conformance-report") continue;
    const error = world.resultSummaryError?.(document);
    if (error !== undefined) {
      bad.push(`conformance-report ${name} is not a resultSummary: ${error.slice(0, 60)} (section 3.5)`);
      continue;
    }
    for (const claim of list(obj(document).claims).map(obj)) {
      for (const row of [claim.must, claim.should, claim.may].filter((value) => value !== undefined).map(obj)) {
        const sum = Object.values(obj(row.counts)).reduce((total: number, count) => total + Number(count), 0);
        if (sum !== row.denominator) bad.push(`conformance-report ${name}: buckets do not sum to the denominator (section 3.5)`);
      }
    }
  }
  for (const statement of world.statements ?? []) {
    if (!world.statementList.has(statement)) gaps.push(`statement for ${statement} ignored: not on the statement list; the record is not-run (section 8.1)`);
  }
  for (const [item, answerValue] of Object.entries(obj(declaration.items))) {
    if (obj(answerValue).answer === false && PROBE_ITEMS.includes(item) && !world.probesWritten.has(item)) {
      gaps.push(notRunReason(item));
    }
  }
  return { bad, gaps };
}

function conditionsOf(parameters: Json, anchorsResolved: boolean): string[] {
  const conditions = ["C1"];
  const anchors = list(obj(obj(parameters.subject).pins).anchors);
  if (anchors.length === 0 || !anchorsResolved) conditions.push("C2");
  if (parameters.launcher || parameters.commands) conditions.push("C3");
  if (parameters.hosted) conditions.push("C4");
  if (parameters.identities) conditions.push("C5");
  if (parameters.collect) conditions.push("C6");
  if (list(obj(parameters.browser).extraOrigins).length > 0) conditions.push("C7");
  return conditions;
}

/** Review a schema-valid version 3 declaration and parameters pair against everything outside the schema. */
export function reviewContract3(declaration: Json, parameters: Json, world: IntakeWorld): Intake3Review {
  const cross = crossChecks(declaration, parameters, world);
  const outside = worldChecks(declaration, parameters, world);
  const gaps = [...cross.gaps, ...outside.gaps];
  return {
    refusals: [...cross.bad, ...outside.bad],
    readiness: gaps.length > 0 ? "incomplete" : "ready-for-review",
    gaps,
    conditions: conditionsOf(parameters, world.resolveAnchor !== undefined),
  };
}
