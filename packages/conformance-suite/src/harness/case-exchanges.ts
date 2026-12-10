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
import type { AssertionEvidence, AssertionResult, Evidence, EvidenceOfCondition } from "../report/result.ts";
import { capturedExchangeEvidence } from "./http.ts";
import type { CapturedExchange } from "./http-evidence-shape.ts";

/** Per case. Keeps the report reviewable; the first exchanges of a case are the ones that set it up. */
const MAX_EXCHANGES_PER_CASE = 25;
const MAX_BODY_BYTES = 1024 * 1024;
const BODY_READ_MS = 5000;
const HTTP_OBSERVATION = /^HTTP \d{3}\b/u;

interface ExchangeLog {
  readonly items: Evidence[];
  readonly parent?: ExchangeLog | undefined;
}

const logs = new AsyncLocalStorage<ExchangeLog>();

function push(log: ExchangeLog | undefined, exchange: Evidence): void {
  for (let at = log; at; at = at.parent) {
    if (at.items.length < MAX_EXCHANGES_PER_CASE) {
      at.items.push(exchange);
    }
  }
}

interface ProductExchange {
  readonly body?: unknown;
  readonly headers?: Headers | Readonly<Record<string, string>>;
  readonly method: string;
  readonly requestHeaderNames?: readonly string[];
  readonly status: number;
  readonly url: string;
}

function recordInto(log: ExchangeLog | undefined, exchange: ProductExchange): void {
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
      push(log, evidence);
    }
  } catch {
    // A recording fault never changes what a case decides.
  }
}

/** Keep one exchange for the case now running, if any. Redacts the URL, header values and body like `request()`. */
export function recordProductExchange(exchange: ProductExchange): void {
  recordInto(logs.getStore(), exchange);
}

/**
 * A recorder bound to the case now running, for an observer that is called back outside the case's async context
 * (a browser page's response events). Call it while the case runs; outside a case it records nothing.
 */
export function bindExchangeRecorder(): (exchange: ProductExchange) => void {
  const log = logs.getStore();
  return (exchange) => recordInto(log, exchange);
}

/** Run `run` and return its value with the exchanges made inside it. Exchanges also reach an enclosing log. */
export async function withExchangeLog<T>(run: () => Promise<T>): Promise<{ exchanges: Evidence[]; value: T }> {
  const log: ExchangeLog = { items: [], parent: logs.getStore() };
  const value = await logs.run(log, run);
  return { value, exchanges: log.items };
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

function requestParts(
  input: Parameters<typeof fetch>[0],
  init: Parameters<typeof fetch>[1]
): { method: string; names: string[]; url: string } {
  const isRequest = typeof Request !== "undefined" && input instanceof Request;
  const target = input instanceof URL ? input.href : input;
  const url = typeof target === "string" ? target : target.url;
  const inherited = isRequest ? input.headers : undefined;
  const headers = new Headers(init?.headers ?? inherited);
  return {
    url,
    method: (init?.method ?? (isRequest ? input.method : "GET")).toUpperCase(),
    names: [...headers.keys()],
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
    const response = await original(input, init);
    if (logs.getStore()) {
      try {
        const sent = requestParts(input, init);
        recordProductExchange({
          method: sent.method,
          url: sent.url,
          requestHeaderNames: sent.names,
          status: response.status,
          headers: response.headers,
          body: await boundedBody(response),
        });
      } catch {
        // See recordProductExchange.
      }
    }
    return response;
  }) as typeof fetch;
}

const exchangeKey = (evidence: Evidence) =>
  `${evidence.request.method} ${evidence.request.url} ${evidence.response.status}`;

/** Evidence the verdict already holds, then the recorded exchanges it lacks. */
export function withRecordedExchanges(
  evidence: readonly Evidence[] | undefined,
  recorded: readonly Evidence[]
): readonly Evidence[] | undefined {
  if (recorded.length === 0) {
    return evidence;
  }
  const seen = new Set((evidence ?? []).map(exchangeKey));
  const added = recorded.filter((exchange) => !seen.has(exchangeKey(exchange)) && seen.add(exchangeKey(exchange)));
  return [...(evidence ?? []), ...added.map((exchange): Evidence => ({ appended: true, ...exchange }))].slice(
    0,
    MAX_EXCHANGES_PER_CASE
  );
}

/**
 * A family result with the case's recorded exchanges: a failure keeps them as its private exchanges, and a pass or
 * failure that cites no HTTP answer in its observations gains one observation per exchange. Other outcomes are
 * unchanged: a stop decides nothing about the product.
 */
export function familyResultWithExchanges(result: AssertionResult, recorded: readonly Evidence[]): AssertionResult {
  if (recorded.length === 0 || (result.outcome !== "pass" && result.outcome !== "fail")) {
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
  const evidence: EvidenceOfCondition = [...result.evidence, ...extra];
  if (result.outcome === "pass") {
    return { ...result, evidence };
  }
  return { ...result, evidence, exchanges: withRecordedExchanges(result.exchanges, recorded) ?? [] };
}
