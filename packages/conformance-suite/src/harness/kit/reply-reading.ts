// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// How the suite reads a product's answer to a route a kit declared. The suite checks the shape of every reply itself:
// a reply that is not a success with a JSON object is the product's answer; a well-formed reply in which the kit's
// `returns` mapping finds nothing is a fault in the kit, never the product's refusal and never a pass. A value a step
// needs is read from that step's own reply; nothing falls back to another step's.

import type { PdppResponse } from "../http.ts";
import { ProductAnswer } from "../product-answer.ts";
import { kitFault } from "./route-template.ts";

export function plainObject(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

export function text(value: unknown): string | undefined {
  return typeof value === "string" && value !== "" ? value : undefined;
}

/** The reply's JSON object. A non-success, a redirect or a body that is not a JSON object is the product's answer. */
export function jsonObjectOf(reply: PdppResponse, member: string): Record<string, unknown> {
  const body = reply.json;
  if (reply.status < 200 || reply.status >= 300 || typeof body !== "object" || body === null || Array.isArray(body)) {
    throw new ProductAnswer(member, { status: reply.status, body });
  }
  const object = body as Record<string, unknown>;
  // A product that answers a success status with its own error is refusing.
  if (typeof object.error === "string") {
    throw new ProductAnswer(member, { status: reply.status, body });
  }
  return object;
}

/** A value the kit's `returns` mapping took out of a well-formed reply; a miss is the kit's fault. */
export function mappedText(returned: Readonly<Record<string, unknown>>, name: string, route: string): string {
  const value = text(returned[name]);
  if (value === undefined) {
    throw kitFault("returns", `mapping "${name}" for route ${route} found nothing in the product's well-formed reply. Fix the JSON path; the suite does not treat this as the product's answer.`);
  }
  return value;
}
