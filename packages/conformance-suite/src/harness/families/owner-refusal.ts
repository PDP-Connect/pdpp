// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// An approval can end in two answers: the product refuses it in the owner's own review, and the owner then goes back to
// the app. The journey returns the second, which is what the app received. The first is kept here beside it, for a case
// that asks where the refusal was given.

export interface OwnerRefusal {
  readonly status: number;
  readonly json?: unknown;
}

const refusals = new WeakMap<Response, OwnerRefusal>();

/** Returns `response` and keeps the refusal the owner was given before it. */
export function afterOwnerRefusal(response: Response, refusal: OwnerRefusal): Response {
  refusals.set(response, refusal);
  return response;
}

/** The refusal the product gave the owner before the owner went back to the app, when the journey saw one. */
export const ownerRefusalBefore = (response: Response): OwnerRefusal | undefined => refusals.get(response);
