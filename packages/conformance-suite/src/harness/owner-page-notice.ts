// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// An observation of one owner-page element, not a response from an OAuth endpoint.

import { reason } from "../report/verdict.ts";
import { CaseStop } from "./stop.ts";
import { publishedCode, protocolValue } from "./published-failure.ts";
import { validProductMember } from "./product-answer.ts";

export interface OwnerPageNotice {
  readonly via: "owner-page";
  readonly code?: string;
  readonly stage?: string;
  readonly kind?: string;
  /** Reported by the page, not an observed exchange status. */
  readonly status?: number;
}

export interface OwnerNoticeAttributes {
  readonly refusalCodeAttribute?: string;
  readonly refusalStageAttribute?: string;
  readonly refusalKindAttribute?: string;
  readonly refusalStatusAttribute?: string;
}

const OWNER_PAGE_STAGES = new Set(["authorize", "owner-token", "review"]);
const OWNER_PAGE_KINDS = new Set(["http"]);

function shortToken(value: unknown): string | undefined {
  return typeof value === "string" && /^[A-Za-z][A-Za-z0-9_-]{0,63}$/u.test(value) && protocolValue(value) === value
    ? value : undefined;
}

/** Rebuild an allowlisted observation; old code-only fakes can still supply `error`. */
export function ownerPageNotice(value: Readonly<Record<string, unknown>> | OwnerPageNotice): OwnerPageNotice {
  const code = shortToken(value.code) ?? ("error" in value ? shortToken(value.error) : undefined);
  const stage = typeof value.stage === "string" && OWNER_PAGE_STAGES.has(value.stage) ? value.stage : undefined;
  const kind = typeof value.kind === "string" && OWNER_PAGE_KINDS.has(value.kind) ? value.kind : undefined;
  const raw = value.status;
  const n = typeof raw === "string" && /^[0-9]{3}$/u.test(raw) ? Number(raw) : raw;
  const status = typeof n === "number" && Number.isInteger(n) && n >= 100 && n <= 599 ? n : undefined;
  return {
    via: "owner-page", ...(code !== undefined && { code }), ...(stage !== undefined && { stage }),
    ...(kind !== undefined && { kind }), ...(status !== undefined && { status }),
  };
}

/** Optional browser data comes from one matched element, never by combining different elements or reading page text. */
export async function readOwnerPageNotice(
  evaluate: (expression: string) => Promise<unknown>,
  selector: string,
  attributes: OwnerNoticeAttributes
): Promise<OwnerPageNotice | undefined> {
  const names = {
    code: attributes.refusalCodeAttribute ?? null, stage: attributes.refusalStageAttribute ?? null,
    kind: attributes.refusalKindAttribute ?? null, status: attributes.refusalStatusAttribute ?? null,
  };
  const raw = await evaluate(`(() => {
    const attrs = ${JSON.stringify(names)};
    const matched = Array.from(document.querySelectorAll(${JSON.stringify(selector)})).filter(node =>
      node.getClientRects().length > 0 && getComputedStyle(node).visibility === "visible" &&
      (typeof node.checkVisibility !== "function" || node.checkVisibility({ opacityProperty: true, visibilityProperty: true })));
    const element = matched.find(node => attrs.code !== null && node.hasAttribute(attrs.code)) ??
      matched.find(node => Object.values(attrs).some(name => name !== null && node.hasAttribute(name))) ?? matched[0];
    if (!element) return null;
    return Object.fromEntries(Object.entries(attrs).map(([field, name]) =>
      [field, name === null ? null : element.getAttribute(name)]));
  })()`).catch(() => null);
  return raw !== null && typeof raw === "object" && !Array.isArray(raw)
    ? ownerPageNotice(raw as Readonly<Record<string, unknown>>)
    : undefined;
}

export function ownerPageNoticeText(value: OwnerPageNotice): string {
  const { code, stage, kind, status } = ownerPageNotice(value);
  const parts = [
    stage === undefined ? "" : `stage ${stage}`,
    kind === undefined ? "" : `kind ${kind}`,
    status === undefined ? "" : `reported upstream status ${status}`,
    code === undefined ? "" : `code ${publishedCode(code)}`,
  ].filter(Boolean);
  return `Refusal shown on the owner's page${parts.length ? ` (${parts.join("; ")})` : ""}`;
}

/** The owner's page offers several accounts and takes one for a request, so no owner can approve two in one grant. */
export class OneAccountPerRequest extends CaseStop {
  static readonly said = "the owner's page takes one account for one request";
  constructor() {
    super({
      outcome: "not-run",
      reason: reason.control("owner-review.pick-several-accounts", "A page on which the owner can pick two accounts for one request"),
      evidence: [{ source: "Owner's page (UI only)", observation: `Observed: ${OneAccountPerRequest.said}.` }],
    });
    this.name = "OneAccountPerRequest";
  }
}

/** A typed stop on the product's page; deliberately not ProductAnswer and no synthetic exchange. */
export class OwnerPageRefusal extends CaseStop {
  readonly notice: OwnerPageNotice;
  readonly member: string;
  /** The page named some, but not all, of the identifiers the refused request carried. The identifiers are never kept. */
  readonly singlesOut: boolean;
  /** Only the opt-in entry observation can attest the shown document's navigation status. */
  readonly documentStatusObserved: boolean;
  constructor(member: string, raw: Readonly<Record<string, unknown>> | OwnerPageNotice, options: { readonly singlesOut?: boolean; readonly documentStatusObserved?: boolean } = {}) {
    const notice = ownerPageNotice(raw);
    const label = validProductMember(member) ? member : "request";
    const text = ownerPageNoticeText(notice);
    super({
      outcome: "not-run",
      reason: reason.productAnswered(label, `${text} during the ${label} step. No deciding response was captured.`),
      evidence: [{ source: "Owner's page (UI only)", observation: text }],
    });
    this.name = "OwnerPageRefusal";
    this.notice = notice;
    this.member = label;
    this.singlesOut = options.singlesOut ?? false;
    this.documentStatusObserved = options.documentStatusObserved ?? false;
  }
}
