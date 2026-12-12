// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The HTTP exchanges one case made with the product, kept per case.
//
// A verdict counts as observed only when the run kept at least one exchange the case made. The suite's own requests
// carry their exchange already, but a request an adapter makes for the case (an owner decision, a token exchange, an
// owner-review page request) does not reach the verdict unless the adapter hands it back. This recorder keeps every
// exchange made while a case runs, with the same redaction `request()` applies, so the report can show that the
// product was asked. It is a diagnostic: it never changes a case's outcome, runs after each response, reads a bounded
// body, and swallows its own failures.

import { AsyncLocalStorage } from "node:async_hooks";
import { createHash, randomUUID } from "node:crypto";
import type {
  AssertionEvidence,
  AssertionResult,
  Evidence,
  EvidenceOfCondition,
  RecordedWire,
} from "../report/result.ts";
import { WIRE_BODY_LIMIT } from "../report/result.ts";
import { withCaseSignal } from "./case-time-limit.ts";
import { captureGrantFacts } from "./grant-capture.ts";
import { capturedExchangeEvidence, keepingRequestUrl } from "./http.ts";
import type { CapturedExchange } from "./http-evidence-shape.ts";
import { provenanceEnforced } from "./provenance-mode.ts";
import { associateResponseCapture, responseCaptureOf } from "./response-captures.ts";
import { KEPT_CREDENTIAL_NAMES, wireBodyText, wireHeaderValue, wireTarget } from "./wire-redaction.ts";

/**
 * Per case, in the report. Rows a case's verdict rests on are never dropped by it; when the case made more, the oldest
 * context rows go first and the result says how many.
 */
const MAX_EXCHANGES_PER_CASE = 80;
/** While a case runs, how many rows a log holds before its oldest context rows are dropped. Bounds memory only. */
const MAX_ROWS_IN_FLIGHT = 1000;
const MAX_BODY_BYTES = 1024 * 1024;
const BODY_READ_MS = 5000;
const HTTP_OBSERVATION = /^HTTP \d{3}\b/u;

interface ExchangeLog {
  readonly items: Evidence[];
  readonly parent?: ExchangeLog | undefined;
  /** Rows a `decidingRun` made that the capped `items` could not take. They stay with the case, never dropped. */
  readonly pinned: Evidence[];
  /** Context rows dropped from `items` past the in-flight bound. */
  dropped: number;
}

const logs = new AsyncLocalStorage<ExchangeLog>();
/** Set inside `keepingCredentialValues`. */
const keptValues = new AsyncLocalStorage<{ readonly variant: string }>();

/** Context rows a returned row list lost before it was returned (rows past the in-flight bound). */
const droppedBefore = new WeakMap<readonly Evidence[], number>();

/** These context rows prove why a later grant use counts. Retain them, without making them verdict citations. */
function journeyContext({ wire }: Evidence): boolean {
  const grant = wire?.grant;
  return Boolean(
    (grant?.ownerRun?.source === "browser-observer" && (grant.ownerRun.start || grant.returnedCode)) ||
    grant?.accessToken || grant?.advertised || grant?.pushedRequest
  );
}

function push(log: ExchangeLog | undefined, exchange: Evidence): void {
  for (let at = log; at; at = at.parent) {
    at.items.push(exchange);
    if (at.items.length > MAX_ROWS_IN_FLIGHT) {
      const oldest = at.items.findIndex((row) =>
        !decidingRows.has(row) && !(provenanceEnforced() && journeyContext(row)) && !at.pinned.includes(row)
      );
      if (oldest >= 0) {
        at.items.splice(oldest, 1);
        at.dropped += 1;
      }
    }
  }
}

/** The rows a log holds: its own, then the deciding ones that did not fit under the bound. */
function rowsOf(log: ExchangeLog): Evidence[] {
  const rows =
    log.pinned.length === 0 ? [...log.items] : [...log.items, ...log.pinned.filter((row) => !log.items.includes(row))];
  if (log.dropped > 0) {
    droppedBefore.set(rows, log.dropped);
  }
  return rows;
}

/**
 * Keep the verdict's rows when a case made more exchanges than the cap. A case that sets up a large fixture before the
 * request its verdict rests on would otherwise lose that request to the cap and read as never having asked the product.
 * Unmarked rows fill what the deciding ones leave, earliest first; the order of the rows is kept.
 */
function capKeepingDeciding(
  rows: readonly Evidence[],
  isDeciding: (row: Evidence) => boolean = (row) => decidingRows.has(row)
): Evidence[] {
  if (rows.length <= MAX_EXCHANGES_PER_CASE) {
    return [...rows];
  }
  const deciding = rows.filter((row) => isDeciding(row) || (provenanceEnforced() && journeyContext(row)));
  const keep = new Set<Evidence>(deciding);
  let room = MAX_EXCHANGES_PER_CASE - keep.size;
  // Context rows fill what the deciding ones leave, newest first: the oldest context goes first.
  for (let at = rows.length - 1; at >= 0 && room > 0; at -= 1) {
    const row = rows[at];
    if (row && !keep.has(row)) {
      keep.add(row);
      room -= 1;
    }
  }
  return rows.filter((row) => keep.has(row));
}

/** How many of `recorded` the cap left out, plus any dropped while the case ran; an observation saying so, or none. */
function droppedNote(recorded: readonly Evidence[], kept: readonly Evidence[]): AssertionEvidence[] {
  const dropped = recorded.length - kept.length + (droppedBefore.get(recorded) ?? 0);
  return dropped > 0
    ? [
        {
          appended: true,
          source: "Exchange recorder",
          observation: `${dropped} older context exchange${dropped === 1 ? "" : "s"} of this case were not kept (at most ${MAX_EXCHANGES_PER_CASE} are kept; every exchange the verdict rests on is kept).`,
        },
      ]
    : [];
}

/** Hand rows to every enclosing log, past the cap, so a case's deciding rows reach its result. */
function pin(log: ExchangeLog | undefined, rows: readonly Evidence[]): void {
  for (let at = log; at; at = at.parent) {
    for (const row of rows) {
      if (!(at.items.includes(row) || at.pinned.includes(row))) {
        at.pinned.push(row);
      }
    }
  }
}

interface ProductExchange {
  readonly body?: unknown;
  readonly headers?: Headers | Readonly<Record<string, string>>;
  readonly method: string;
  readonly requestBody?: string;
  readonly requestHeaderNames?: readonly string[];
  readonly requestHeaders?: Headers | Readonly<Record<string, string>>;
  readonly status: number;
  readonly url: string;
}

/** A header value with credentials removed. Only secrets go; every other header is kept as sent. */
function wireHeaders(
  headers: Headers | Readonly<Record<string, string>> | undefined,
  keep?: ReadonlySet<string>
): Record<string, string> {
  const entries = headers instanceof Headers ? [...headers.entries()] : Object.entries(headers ?? {});
  return Object.fromEntries(
    entries.map(([name, value]): [string, string] => [name.toLowerCase(), wireHeaderValue(name, String(value), keep)])
  );
}

/** Body text with credentials removed (see wire-redaction.ts), error codes, grants and declarations kept. */
function wireBody(
  text: string,
  contentType: string | undefined,
  keep?: ReadonlySet<string>
): { text: string; truncated?: true } {
  const clean = wireBodyText(text, contentType, keep);
  return clean.length > WIRE_BODY_LIMIT
    ? {
        text: `${clean.slice(0, WIRE_BODY_LIMIT)}<truncated ${clean.length - WIRE_BODY_LIMIT} more characters>`,
        truncated: true,
      }
    : { text: clean };
}

function wireOf(exchange: ProductExchange, variant?: string): RecordedWire {
  const keep = variant === undefined ? undefined : KEPT_CREDENTIAL_NAMES;
  const requestHeaders = wireHeaders(exchange.requestHeaders, keep);
  const responseHeaders = wireHeaders(exchange.headers, keep);
  const request =
    exchange.requestBody === undefined
      ? undefined
      : wireBody(exchange.requestBody, requestHeaders["content-type"], keep);
  const response = wireBody(
    typeof exchange.body === "string" ? exchange.body : "",
    responseHeaders["content-type"],
    keep
  );
  return {
    ...(variant !== undefined && { variant }),
    request: {
      target: wireTarget(exchange.url, keep),
      headers: requestHeaders,
      ...(request && { body: request.text }),
      ...(request?.truncated && { bodyTruncated: true as const }),
    },
    response: {
      headers: responseHeaders,
      body: response.text,
      ...(typeof exchange.body === "string" && { bodySha256: createHash("sha256").update(exchange.body).digest("hex") }),
      ...(response.truncated && { bodyTruncated: true as const }),
    },
  };
}

/**
 * What the recorder gives back for a kept exchange. An observer that watched the product for a case (a browser page)
 * knows which of its exchanges the verdict rests on; it says so with `decides()`, and the case's result then keeps that
 * exchange unmarked, like an exchange an observation cites by status. The suite learns nothing about the product's routes.
 */
export interface KeptExchange {
  decides(): void;
}

/** Exchanges an observer said the verdict rests on. */
const decidingRows = new WeakSet<Evidence>();

const citedResponses = new WeakMap<AssertionEvidence, readonly Evidence[]>();

/**
 * Bind a judgement to the responses it read. Every response must belong to the current case's recorder.
 * An adapter projection without the original response, or an incomplete set, leaves the row uncited.
 */
export function citeProductResponses(
  row: AssertionEvidence,
  responses: readonly (Response | Evidence | undefined)[]
): AssertionEvidence {
  const log = logs.getStore();
  if (!log || !provenanceEnforced() || responses.length === 0) {
    return row;
  }
  const captures = new Set<Evidence>();
  for (const response of responses) {
    const capture = response && responseCaptureOf(response);
    if (!capture || !(log.items.includes(capture) || log.pinned.includes(capture))) {
      return row;
    }
    captures.add(capture);
  }
  for (let at: ExchangeLog | undefined = log; at; at = at.parent) {
    for (const capture of captures) {
      if (!at.pinned.includes(capture)) {
        at.pinned.push(capture);
      }
    }
  }
  // A summary can be reused by records that judge different responses.
  const cited = { ...row };
  citedResponses.set(cited, [...captures]);
  return cited;
}

function recordInto(
  log: ExchangeLog | undefined,
  exchange: ProductExchange,
  variant: string | undefined = keptValues.getStore()?.variant,
  response?: Response,
  enforce = provenanceEnforced()
): KeptExchange | undefined {
  if (!log) {
    return;
  }
  try {
    const headers =
      exchange.headers instanceof Headers ? [...exchange.headers.entries()] : Object.entries(exchange.headers ?? {});
    const captured: CapturedExchange = {
      request: { method: exchange.method, url: exchange.url, headerNames: exchange.requestHeaderNames ?? [] },
      status: exchange.status,
      headers,
      body: exchange.body,
    };
    const evidence = capturedExchangeEvidence(captured);
    if (evidence) {
      const wire = wireOf(exchange, variant);
      const grant = response && enforce && !response.redirected ? captureGrantFacts(exchange) : undefined;
      const row: Evidence = {
        ...evidence,
        wire: !enforce ? wire : response
          ? { ...wire, captureId: randomUUID(), ...(grant && { grant }) }
          : { ...wire, origin: "kit-supplied" },
      };
      if (response && row.wire?.captureId) {
        associateResponseCapture(response, row);
      }
      push(log, row);
      return { decides: () => void decidingRows.add(row) };
    }
  } catch {
    // A recording fault never changes what a case decides.
  }
  return;
}

/** Keep one exchange for the case now running, if any. Redacts the URL, header values and body like `request()`. */
export function recordProductExchange(exchange: ProductExchange): KeptExchange | undefined {
  return recordInto(logs.getStore(), exchange);
}

/**
 * A recorder bound to the case now running, for an observer that is called back outside the case's async context
 * (a browser page's response events). Call it while the case runs; outside a case it records nothing.
 */
export function bindExchangeRecorder(): (exchange: ProductExchange) => KeptExchange | undefined {
  const log = logs.getStore();
  const variant = keptValues.getStore()?.variant;
  const enforce = provenanceEnforced();
  return (exchange) => recordInto(log, exchange, variant, undefined, enforce);
}

/** Keep adapter-reported script events for diagnosis. Only the suite's observer can certify a browser exchange. */
export async function recordOwnerScript<T>(
  _task: string,
  run: (record: ReturnType<typeof bindExchangeRecorder>) => Promise<T>
): Promise<T> {
  const record = bindExchangeRecorder();
  let active = true;
  try {
    return await run((exchange) => active ? record(exchange) : undefined);
  } finally {
    active = false;
  }
}

/** Capture a before or after restart read and preserve its exchanges as deciding evidence. */
export async function recordRestartRead<T>(run: () => Promise<T>) {
  const recorded = await withExchangeLogKept(run);
  for (const row of recorded.exchanges) decidingRows.add(row);
  return recorded;
}

/** A restart can only confirm a grant obtained earlier inside this case. */
export function currentCaseExchanges(): readonly Evidence[] {
  const log = logs.getStore();
  return log ? rowsOf(log) : [];
}

/**
 * Run `run` so that the exchanges made inside it keep, in the private copy, the authorization code, the PKCE code
 * verifier and the Account session id that `wireOf` otherwise hides by name, and carry `variant` as their label. For a
 * case whose load-only fault a later run must compare value by value. Credentials by any other name stay hidden.
 */
export function keepingCredentialValues<T>(variant: string, run: () => Promise<T>): Promise<T> {
  return keptValues.run({ variant }, run);
}

/** Run `run` and return its value with the exchanges made inside it. Exchanges also reach an enclosing log. */
export async function withExchangeLog<T>(run: () => Promise<T>): Promise<{ exchanges: Evidence[]; value: T }> {
  const log: ExchangeLog = { items: [], pinned: [], dropped: 0, parent: logs.getStore() };
  const value = await logs.run(log, run);
  return { value, exchanges: rowsOf(log) };
}

/**
 * Run `run` with no case log, so the exchanges it makes belong to no case. A target that arranges a disposable server
 * for one case uses it for the arrangement, so the case's own exchanges are not crowded out by the setup's.
 */
export function outsideCaseLog<T>(run: () => Promise<T>): Promise<T> {
  return logs.exit(run);
}

/**
 * Run `run` and mark every exchange made inside it as one the verdict rests on, like `decides()` does for an observed
 * exchange. For a case whose verdict rests on requests it sends itself (a declaration refused, a pushed request
 * accepted) and cites no `HTTP nnn` in its observations. It names no route: the suite learns nothing about the product's
 * paths. Outside a case it only runs `run`. The value and any error pass through unchanged.
 */
export async function decidingRun<T>(run: () => Promise<T>): Promise<T> {
  const { exchanges, value } = await withExchangeLogKept(run);
  for (const row of exchanges) {
    decidingRows.add(row);
  }
  return value;
}

async function withExchangeLogKept<T>(run: () => Promise<T>): Promise<{ exchanges: Evidence[]; value: T }> {
  const parent = logs.getStore();
  const log: ExchangeLog = { items: [], pinned: [], dropped: 0, parent };
  try {
    const value = await logs.run(log, run);
    pin(parent, log.items);
    return { value, exchanges: log.items };
  } catch (error) {
    // The rows made before a stop or throw still belong to the case; mark them before the error continues.
    for (const row of log.items) {
      decidingRows.add(row);
    }
    pin(parent, log.items);
    throw error;
  }
}

/** Add exchanges a shared observation made earlier to the case now running. */
export function replayExchanges(exchanges: readonly Evidence[]): void {
  const log = logs.getStore();
  for (const exchange of exchanges) {
    if (!log?.items.includes(exchange)) {
      push(log, exchange);
    }
  }
}

const TEXT_TYPE = /(?:json|text|xml|x-www-form-urlencoded|javascript)/iu;

/** The text of a request body the caller sent, when it is text; a note saying why not otherwise. */
async function bodyText(body: unknown, contentType: string | null): Promise<string | undefined> {
  if (body === undefined || body === null) {
    return;
  }
  if (typeof body === "string") {
    return body;
  }
  if (body instanceof URLSearchParams) {
    return body.toString();
  }
  if (body instanceof FormData) {
    return new URLSearchParams(
      [...body.entries()].map(([key, value]): [string, string] => [
        key,
        typeof value === "string" ? value : `<file ${value.name}>`,
      ])
    ).toString();
  }
  const binary = contentType !== null && !TEXT_TYPE.test(contentType);
  if (body instanceof Blob) {
    return binary || (body.type && !TEXT_TYPE.test(body.type))
      ? `<body not recorded: ${body.type || "binary"}>`
      : await body.text();
  }
  if (ArrayBuffer.isView(body) || body instanceof ArrayBuffer) {
    const bytes = ArrayBuffer.isView(body)
      ? new Uint8Array(body.buffer, body.byteOffset, body.byteLength)
      : new Uint8Array(body);
    return binary ? `<body not recorded: ${contentType}, ${bytes.length} bytes>` : new TextDecoder().decode(bytes);
  }
  return "<body not recorded: stream>";
}

/** A copy of a Request's body, taken before the request is sent, because sending consumes it. */
function requestBodyCopy(input: Parameters<typeof fetch>[0], init: Parameters<typeof fetch>[1]): Request | undefined {
  if (typeof Request === "undefined" || !(input instanceof Request)) {
    return;
  }
  if (init?.body !== undefined && init.body !== null) {
    return;
  }
  try {
    return input.body && !input.bodyUsed ? input.clone() : undefined;
  } catch {
    return undefined;
  }
}

async function requestParts(
  input: Parameters<typeof fetch>[0],
  init: Parameters<typeof fetch>[1],
  copy: Request | undefined
): Promise<{ body?: string; headers: Headers; method: string; names: string[]; url: string }> {
  const isRequest = typeof Request !== "undefined" && input instanceof Request;
  const target = input instanceof URL ? input.href : input;
  const url = typeof target === "string" ? target : target.url;
  // A Request's own headers, with any the call passed beside it laid over them.
  const headers = new Headers(isRequest ? input.headers : undefined);
  if (init?.headers) {
    for (const [name, value] of new Headers(init.headers).entries()) {
      headers.set(name, value);
    }
  }
  const contentType = headers.get("content-type");
  const text = copy
    ? await Promise.race([
        copy.text(),
        new Promise<undefined>((resolve) => setTimeout(resolve, BODY_READ_MS, undefined)),
      ])
    : await bodyText(init?.body, contentType);
  return {
    url,
    method: (init?.method ?? (isRequest ? input.method : "GET")).toUpperCase(),
    names: [...headers.keys()],
    headers,
    ...(text !== undefined && { body: text }),
  };
}

async function boundedBody(response: Response): Promise<unknown> {
  const length = Number(response.headers.get("content-length") ?? 0);
  if (length > MAX_BODY_BYTES) {
    return;
  }
  const text = await Promise.race([
    response.clone().text(),
    new Promise<undefined>((resolve) => setTimeout(resolve, BODY_READ_MS, undefined)),
  ]);
  if (text === undefined || text.length > MAX_BODY_BYTES) {
    return;
  }
  return text;
}

const INSTALLED = Symbol.for("pdpp.conformance.caseExchangeRecorder");

/**
 * Wrap the process's `fetch` once so every request made while a case runs is kept for that case: the suite's own
 * requests and the ones an adapter makes. Outside a case the wrapper passes straight through.
 */
export function installExchangeRecorder(): void {
  const holder = globalThis as unknown as Record<symbol, true | undefined>;
  if (holder[INSTALLED]) {
    return;
  }
  holder[INSTALLED] = true;
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
    const copy = logs.getStore() ? requestBodyCopy(input, init) : undefined;
    // A case over its time limit aborts every request it has open or makes later (see case-time-limit.ts).
    const response = await original(input, withCaseSignal(input, init));
    const log = logs.getStore();
    if (log) {
      try {
        const sent = await requestParts(input, init, copy);
        recordInto(
          log,
          {
            method: sent.method,
            url: sent.url,
            requestHeaderNames: sent.names,
            requestHeaders: sent.headers,
            ...(sent.body !== undefined && { requestBody: sent.body }),
            status: response.status,
            headers: response.headers,
            body: await boundedBody(response),
          },
          keptValues.getStore()?.variant,
          response
        );
      } catch {
        // See recordProductExchange.
      }
    }
    return response;
  }) as typeof fetch;
}

const exchangeKey = (evidence: Evidence) =>
  `${evidence.request.method} ${evidence.request.url} ${evidence.response.status}`;

/**
 * Evidence the verdict already holds, each row that matches a recorded exchange now carrying that exchange's full
 * content, then the recorded exchanges it lacks. Rows the verdict cites stay unmarked; the added ones are marked.
 */
export function withRecordedExchanges(
  evidence: readonly Evidence[] | undefined,
  recorded: readonly Evidence[]
): readonly Evidence[] | undefined {
  if (recorded.length === 0) {
    return evidence;
  }
  const enforce = provenanceEnforced();
  const unused = [...recorded];
  const own = (evidence ?? []).map((row) => {
    const at = enforce
      ? unused.indexOf(responseCaptureOf(row) ?? row)
      : unused.findIndex((exchange) => exchangeKey(exchange) === exchangeKey(row));
    if (enforce && at < 0) {
      const { wire: _unconfirmed, ...context } = row;
      return keepingRequestUrl(row, { ...context, appended: true });
    }
    if (at < 0) {
      return row;
    }
    const [match] = unused.splice(at, 1);
    return (!enforce && row.wire) || !match?.wire ? row : keepingRequestUrl(row, { ...row, wire: match.wire });
  });
  return capKeepingDeciding([
    ...own,
    ...unused.map(
      (exchange): Evidence =>
        decidingRows.has(exchange) ? exchange : keepingRequestUrl(exchange, { appended: true, ...exchange })
    ),
  ]);
}

const CITED_STATUS = /\bHTTP (?<status>\d{3})\b/u;

/** The recorded exchanges the verdict's observations cite by status (the last one with that status), else none. */
function decidingExchanges(
  observations: readonly AssertionEvidence[],
  recorded: readonly Evidence[]
): ReadonlySet<Evidence> {
  const deciding = new Set<Evidence>();
  for (const { observation } of observations) {
    const status = Number(CITED_STATUS.exec(observation)?.groups?.status);
    if (!status) {
      continue;
    }
    const withStatus = recorded.filter((exchange) => exchange.response.status === status);
    const named = withStatus.filter(
      ({ request }) => observation.includes(request.method) && observation.includes(requestPath(request.url))
    );
    const pick = named.at(-1) ?? withStatus.at(-1);
    if (pick) {
      deciding.add(pick);
    }
  }
  return deciding;
}

function requestPath(url: string): string {
  return url.replace(/^[^/]*(?=\/)/u, "").split("?", 1)[0] ?? url;
}

/** The flag-on family writer gives every deciding row explicit references, possibly an empty list. */
export function familyResultWithCitations(result: AssertionResult, recorded: readonly Evidence[]): AssertionResult {
  if (!provenanceEnforced()) {
    return familyResultWithExchanges(result, recorded);
  }
  if (
    result.outcome !== "pass" &&
    result.outcome !== "fail" &&
    result.outcome !== "not-applicable" &&
    !(result.outcome === "not-run" && "observedPass" in result && result.observedPass)
  ) {
    return familyResultWithExchanges(result, recorded);
  }
  // Use the existing retention rule for not-applicable. The citation writer cannot recover a discarded reply.
  const retained = result.outcome === "not-applicable" ? familyResultWithExchanges(result, recorded) : result;
  const eligible = result.outcome === "not-applicable" && "exchanges" in retained
    ? recorded.filter((row) => retained.exchanges?.includes(row))
    : result.outcome === "not-applicable" ? [] : recorded;
  const deciding = new Set<Evidence>();
  const cite = (row: AssertionEvidence): AssertionEvidence => {
    const { captureIds: _claimed, ...rest } = row;
    if (row.appended || row.origin === "kit-supplied") {
      return rest;
    }
    const captureIds: string[] = [];
    let observation = row.observation;
    for (const capture of citedResponses.get(row) ?? []) {
      const id = capture.wire?.captureId;
      if (id && eligible.includes(capture)) {
        deciding.add(capture);
        captureIds.push(id);
        observation += `; capture ${id}: ${capture.request.method} ${capture.request.url}, HTTP ${capture.response.status}`;
      }
    }
    return { ...rest, captureIds, observation };
  };
  const evidence = result.evidence?.map(cite);
  const absentPath =
    result.outcome === "not-applicable" && result.absentPath
      ? { ...result.absentPath, discovery: cite(result.absentPath.discovery), refusal: cite(result.absentPath.refusal) }
      : undefined;
  const marked = eligible.map(
    (capture): Evidence => deciding.has(capture) ? capture : { ...capture, appended: true }
  );
  const kept = capKeepingDeciding(marked, (row) => deciding.has(row));
  const own = result.outcome === "fail"
    ? (result.exchanges ?? []).filter((row) => !kept.some((capture) => exchangeKey(capture) === exchangeKey(row)))
    : [];
  const exchanges = [...kept, ...own.map((row): Evidence => ({ ...row, appended: true }))];
  const note = droppedNote(eligible, kept);
  return {
    ...retained,
    ...(evidence && { evidence: [...evidence, ...note] }),
    ...(absentPath && { absentPath }),
    ...(result.outcome !== "not-applicable" || exchanges.length > 0 ? { exchanges } : {}),
  } as AssertionResult;
}

/**
 * A family result with the case's recorded exchanges, for a pass and a failure alike, kept as its private exchanges.
 * An exchange an observation cites by status is the one the verdict rests on and stays unmarked; the others are marked
 * as added. A pass or failure that cites no HTTP answer in its observations gains one observation per exchange. A
 * not-run result keeps every exchange it made (none marked deciding unless a `decidingRun` made it) and no new
 * observation; other outcomes are unchanged: a stop decides nothing about the product.
 */
export function familyResultWithExchanges(result: AssertionResult, recorded: readonly Evidence[]): AssertionResult {
  if (recorded.length === 0) {
    return result;
  }
  if (result.outcome === "not-run") {
    // A stop decides nothing about the product, but the exchanges it made stay so its reason can be audited.
    // Nothing the stop cited is marked deciding here; only rows a `decidingRun` marked stay unmarked.
    return {
      ...result,
      exchanges: capKeepingDeciding(
        recorded.map((exchange): Evidence => (decidingRows.has(exchange) ? exchange : { appended: true, ...exchange }))
      ),
    };
  }
  if (result.outcome === "not-applicable") {
    // The exchanges a `decidingRun` marked are the ones the condition's absence rests on; others are not kept.
    const deciding = recorded.filter((exchange) => decidingRows.has(exchange));
    return deciding.length > 0 ? { ...result, exchanges: deciding } : result;
  }
  if (result.outcome !== "pass" && result.outcome !== "fail") {
    return result;
  }
  const cited = result.evidence.some(({ observation }) => HTTP_OBSERVATION.test(observation));
  const extra: AssertionEvidence[] = cited
    ? []
    : recorded.slice(0, 5).map(({ request, response }) => ({
        appended: true,
        source: "Exchange recorded with the product while this case ran",
        observation: `HTTP ${response.status}; ${request.method} ${request.url}`,
      }));
  const deciding = decidingExchanges(result.evidence, recorded);
  const rests = (exchange: Evidence) => deciding.has(exchange) || decidingRows.has(exchange);
  const marked = recorded.map((exchange): Evidence => (rests(exchange) ? exchange : { appended: true, ...exchange }));
  // The rows that decide are the originals; a context row was copied with its mark, so match by position.
  const restsMarked = new Set(marked.filter((_, at) => rests(recorded[at] as Evidence)));
  const kept = capKeepingDeciding(marked, (row) => restsMarked.has(row));
  const note = droppedNote(recorded, kept);
  const evidence: EvidenceOfCondition = [...result.evidence, ...extra, ...note];
  if (result.outcome === "pass") {
    return { ...result, evidence, exchanges: kept };
  }
  const own = result.exchanges ?? [];
  const added = kept.filter((exchange) => !own.some((row) => exchangeKey(row) === exchangeKey(exchange)));
  return {
    ...result,
    evidence,
    exchanges: capKeepingDeciding([...own, ...added], (row) => own.includes(row) || restsMarked.has(row)),
  };
}

// A target adapter reads the global `fetch` when it is built, which is before the first case runs. Installing here, as
// this module loads, makes every `fetch` an adapter holds the recording one. Outside a case it passes straight through.
installExchangeRecorder();
