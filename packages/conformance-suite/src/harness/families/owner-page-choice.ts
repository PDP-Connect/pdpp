// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The owner's choice on a review, as the product's page tasks take it (adapter contract R10 and section 6.3). A case that
// narrows, sets an expiry or sets a language asks the family for a review with that choice. The family answers it on the
// product's own page: the decision task named for the choice (`narrow`, `set-expiry`, `set-language`) runs with the
// values and lists below, and its last click is the approval. The suite writes no selector and no step of its own; the
// kit says which control carries each value, and the suite says which values the case chose.
//
//   decision.dropStream     the first stream the owner declines (a single-stream control)
//   decision.dropStreams    one item per declined stream: { stream }
//   decision.keepFields     one item per field the owner keeps on a kept stream: { stream, field }
//   decision.dropFields     one item per field the owner clears on a kept stream: { stream, field }; the fields the
//                           stream declares and the owner did not keep
//   decision.timeBounds     one item per time bound the owner sets: { stream, bound: "since" | "until", value }
//   decision.expiresAt      the expiry the owner sets
//   decision.language       the language the owner sets
//   decision.pickInstances  one item per account the owner picks before the review: { stream, instance }; the
//   decision.afterPicks     "choose-accounts" task, which the journey runs ahead of the decision

import { instancePickLists, type InstancePick, type OwnerPageChoice } from "../journey/authorization-journey.ts";
import type { PageDecision } from "../browser/owner-pages.ts";
import type { AuthorizationOwnerChoice } from "./authorization.ts";

type Item = Record<string, string>;

/** What a page task cannot carry, as the control the case stops on. */
export interface Unplayable {
  readonly control: string;
  readonly needs: string;
}

export interface PageChoicePlan {
  readonly choice: OwnerPageChoice;
  readonly decision: PageDecision;
}

const NEEDS_TASK = "A page task for this owner choice, which the product's page tasks do not offer";

/**
 * The page decision and the values for an owner's choice, or what the page tasks cannot carry. `declaredFields` names the
 * fields a stream declares, so the fields the owner did not keep can be cleared; `offered` is the set of task names the
 * kit's `pages` list carries. Undefined: the choice asks for nothing the page must be told.
 */
export function planOwnerPageChoice(
  choice: AuthorizationOwnerChoice,
  offered: ReadonlySet<string>,
  declaredFields: (stream: string) => readonly string[] | undefined
): PageChoicePlan | Unplayable | undefined {
  const kinds: { readonly control: string; readonly task: PageDecision }[] = [];
  // A pick of accounts alone narrows nothing on the review: the page asks for the accounts, then shows the review as it is.
  const picksOnly = (kept: AuthorizationOwnerChoice["streams"] extends infer S ? S extends Record<string, infer K> ? K : never : never) =>
    kept !== null && kept !== undefined && kept.instanceIds !== undefined && kept.instanceIds.length > 0 && kept.fields === undefined && kept.timeRange === undefined && kept.resources === undefined;
  const picks: InstancePick[] = [];
  for (const [stream, kept] of Object.entries(choice.streams ?? {})) {
    if (picksOnly(kept)) for (const instance of kept?.instanceIds ?? []) picks.push({ stream, instance });
  }
  const narrows = Object.values(choice.streams ?? {}).some((kept) => !picksOnly(kept));
  if (narrows) kinds.push({ control: "owner-review.narrow", task: "narrow" });
  if (choice.expiresAt !== undefined) kinds.push({ control: "owner-review.set-expiry", task: "set-expiry" });
  if (choice.language !== undefined) kinds.push({ control: "owner-review.set-language", task: "set-language" });
  if (choice.representativeSessions !== undefined && choice.representativeSessions.length > 0) {
    return { control: "owner-review.approve-as-grantor", needs: NEEDS_TASK };
  }
  const [first, second] = kinds;
  // An empty choice changes nothing the review shows or approves: it is the plain approval.
  if (first === undefined) return picks.length === 0 ? undefined : { decision: "approve", choice: { values: {}, lists: instancePickLists(picks) } };
  // A page takes one decision task for a review: a choice of two kinds needs two, which no page task is.
  if (second !== undefined) return { control: second.control, needs: "One page task that carries this owner choice together with another" };
  if (!offered.has(first.task)) return { control: first.control, needs: NEEDS_TASK };

  const values: Record<string, string> = {};
  const lists: Record<string, Item[]> = { "decision.dropStreams": [], "decision.keepFields": [], "decision.dropFields": [], "decision.timeBounds": [] };
  if (choice.expiresAt !== undefined) values["decision.expiresAt"] = choice.expiresAt;
  if (choice.language !== undefined) values["decision.language"] = choice.language;
  for (const [stream, kept] of Object.entries(choice.streams ?? {})) {
    if (kept === null) {
      lists["decision.dropStreams"]?.push({ stream });
      values["decision.dropStream"] ??= stream;
      continue;
    }
    if (kept === undefined || picksOnly(kept)) continue;
    // A page that picks among instances or resources before the review is a step of its own; the review's controls take neither.
    if (kept.instanceIds !== undefined || kept.resources !== undefined) {
      return { control: "owner-review.narrow", needs: `An owner control that picks instances or resources of ${stream}` };
    }
    if (kept.fields !== undefined) {
      const declared = declaredFields(stream) ?? [];
      for (const field of kept.fields) lists["decision.keepFields"]?.push({ stream, field });
      for (const field of declared.filter((name) => !(kept.fields ?? []).includes(name))) lists["decision.dropFields"]?.push({ stream, field });
    }
    for (const bound of ["since", "until"] as const) {
      const value = kept.timeRange?.[bound];
      if (value !== undefined) lists["decision.timeBounds"]?.push({ stream, bound, value });
    }
  }
  return { decision: first.task, choice: { values, lists: { ...lists, ...instancePickLists(picks) } } };
}

/** The fields each stream of a source declaration declares (its schema's properties): what an owner who keeps some may clear. */
export function declaredFieldsOfDeclaration(declaration: { readonly streams?: unknown } | undefined): (stream: string) => readonly string[] | undefined {
  const streams = declaration?.streams;
  return (name) => {
    const row = Array.isArray(streams) ? (streams as readonly Record<string, unknown>[]).find((entry) => entry.name === name) : undefined;
    const properties = (row?.schema as { properties?: Record<string, unknown> } | undefined)?.properties;
    return properties === undefined ? undefined : Object.keys(properties);
  };
}

export const isUnplayable = (plan: PageChoicePlan | Unplayable): plan is Unplayable => "control" in plan;
