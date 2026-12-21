// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A product's answer to an adapter call, passed through unchanged. The adapter never turns an answer into a missing
// input: it throws this (or goes through `adapterStep`) and the suite decides what the answer means, because only the
// suite knows whether Core required the product to accept the request (NORMS v3 Rule 5).

import type { Evidence } from "../report/result.ts";
import { parseReasonCode } from "../report/verdict.ts";
import type { SentRequest, Translation } from "./answer-attribution.ts";
import { capturedExchangeEvidence } from "./http.ts";
import { captureBodyShape } from "./http-evidence-shape.ts";

/** The parameters the product received, decoded, for a request an adapter translated from the suite's own. */
export type SentParameters = Readonly<Record<string, unknown>>;

/** An answer with no decision: no response, timeout, throttling or any 5xx. A redirect is a product answer. */
export const isProductAnswerNonDecision = (status: number): boolean =>
  status === 0 || status === 408 || status === 429 || (status >= 500 && status < 600);

export const validProductMember = (member: string): boolean =>
  typeof member === "string" && parseReasonCode(`product-answered:${member}`) !== undefined;

/** A registered error code has the shape of an OAuth or PDPP code. Anything else is prose and is never reported. */
const REGISTERED_ERROR_CODE = /^[a-z][a-z0-9_]{0,63}$/u;

export function registeredCode(body: unknown): string | undefined {
  if (typeof body !== "object" || body === null || !("error" in body)) {
    return;
  }
  const { error } = body as { readonly error: unknown };
  const code = typeof error === "string" ? error : (error as { readonly code?: unknown } | null)?.code;
  return typeof code === "string" && REGISTERED_ERROR_CODE.test(code) ? code : undefined;
}

/** What the product answered: the member that asked, the status, the registered code, the exchange. */
/** Suite-owned provenance; carries no response body or credential values. */
export interface AnswerAttributionReceipt {
  /** A separately decoded protocol error code, not response text. */
  readonly errorCode?: string;
  readonly hasLocation?: boolean;
  readonly interaction?: "before" | "after";
  readonly refusalForm?: "required" | "wrong" | "unverified";
  readonly request: Extract<SentRequest, { kind: "valid" | "owner-dependent" }>;
  readonly translation: Translation;
}

export interface ProductAnswerDetail extends ErrorOptions {
  readonly attribution?: AnswerAttributionReceipt;
  /** Decoded JSON body; only its shape and registered code survive. The product's prose never enters a report. */
  readonly body?: unknown;
  /** An exchange already captured for this answer, kept when the suite re-raises it with its own provenance. */
  readonly exchange?: Evidence;
  readonly headers?: Headers;
  readonly request?: { readonly method: string; readonly url: string };
  readonly sent?: SentParameters;
  /** Absent or 0 when no response arrived. */
  readonly status?: number;
}

/** A product answer an adapter passes through unchanged. The suite, not the adapter, decides what it means. */
export class ProductAnswer extends Error {
  /** The adapter member that made the call, for example "authorization.review". */
  readonly member: string;
  /** 0 when no response arrived. */
  readonly status: number;
  /** Only a registered-shape code, never prose. */
  readonly errorCode?: string;
  /** Request summary and response shape. Header values and raw body text are never kept. */
  readonly exchange: Evidence;
  /** Decoded parameters the product received, for a request an adapter translated. */
  readonly sent?: SentParameters;
  readonly attribution?: AnswerAttributionReceipt;

  constructor(member: string, detail: ProductAnswerDetail = {}) {
    const status = detail.status ?? 0;
    const errorCode = registeredCode(detail.body) ?? registeredCode({ error: detail.attribution?.errorCode });
    const label = validProductMember(member) ? member : "An unrecognized adapter member";
    super(
      `${label} answered ${status === 0 ? "with no response" : `HTTP ${status}`}${errorCode ? ` ${errorCode}` : ""}`,
      detail.cause === undefined ? undefined : { cause: detail.cause }
    );
    this.name = "ProductAnswer";
    this.member = member;
    this.status = status;
    if (errorCode) {
      this.errorCode = errorCode;
    }
    if (detail.sent) {
      this.sent = detail.sent;
    }
    this.exchange = detail.exchange ?? exchangeOf(detail, status);
    if (detail.attribution) {
      this.attribution = detail.attribution;
    }
  }
}

function exchangeOf(detail: ProductAnswerDetail, status: number): Evidence {
  const recorded =
    status > 0 && detail.request
      ? capturedExchangeEvidence({
          request: detail.request,
          status,
          headers: [...(detail.headers?.entries() ?? [])],
          body: detail.body === undefined ? "" : JSON.stringify(detail.body),
        })
      : undefined;
  return (
    recorded ?? {
      request: { method: detail.request?.method.toUpperCase() ?? "(not recorded)", url: "<redacted>", headers: {} },
      response: {
        status,
        headers: {},
        body: status > 0 ? captureBodyShape(detail.body, detail.body !== undefined) : "",
      },
    }
  );
}
