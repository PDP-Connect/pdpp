// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The owner acts on the product's own pages where the kit names a page task for the action, and on the product's owner
// routes otherwise. `withOwnerPages` takes the lifecycle members a kit's routes give (issue, ownerEnd, ownerErase, the
// erasure evidence) and puts the page first:
//
//   - ownerEnd: the `end` task for an ending of one grant, with decision values grantId and disposition and the scope value {source}. An
//     ending of several grants in one owner action stays on the route: the page's task acts on one grant, so the page
//     would make it several actions, and a case that asks for one action would be judged on something else;
//   - ownerErase: the `erase` task with decision values grantId and timing ("now" or "at-end") and {source}. A task that does not name
//     {decision.timing} is the page's erase-now control, so an "at-end" erasure stays on the route;
//   - erasureEvidence.durabilityNotice: the `history` display task's `durability` region (and its `pending` region,
//     when the page shows one) as the owner reads them; a page without the region carries no statement.
//
// Whether an action took effect is the product's answer to the page's own request (the writes the page sent while the task
// ran), never the kit's word. A page that does not let the task run to its end stops the case as not run, naming the page:
// the kit's commands, not the product, are then what failed.

import type { DurabilityNotice, LifecycleErasureEvidence } from "../lifecycle-deployment.ts";
import type { ProductLifecycleMembers } from "../run-lifecycle-deployment.ts";
import { stop } from "../stop.ts";
import type { OwnerPages, OwnerTaskOutcome, PageWrite } from "../browser/flip-pages-owner-browser.ts";

/** The region names of the `history` task the suite reads, and what each holds. */
export const HISTORY_REGIONS = {
  /** The owner's statement of how durable the record of their grants and endings is (Core 1828). */
  durability: "durability",
  /** The statement the owner is shown while that record is not current (Core 1826). */
  pending: "pending",
} as const;

const named = (commands: readonly unknown[], value: string) => JSON.stringify(commands).includes(`{decision.${value}}`);

/** The product's answer to an owner action on the page: every write answered 2xx, and at least one write sent. */
export function pageAnswer(writes: readonly PageWrite[]): { readonly acknowledged: boolean; readonly status: number } {
  const last = writes.at(-1);
  return { acknowledged: writes.length > 0 && writes.every(({ status }) => status >= 200 && status < 300), status: last?.status ?? 0 };
}

function ranOrStop(where: string, outcome: OwnerTaskOutcome): Extract<OwnerTaskOutcome, { kind: "ran" }> | undefined {
  if (outcome.kind === "not-offered") return;
  if (outcome.kind === "stuck") {
    throw stop.control(`owner-page.${where}`, `The owner's "${where}" page task did not run to its end on ${outcome.url}: ${outcome.reason}`);
  }
  return outcome;
}

export interface OwnerPagesOptions {
  readonly pages: OwnerPages;
  /**
   * The scope values of section 6.3 the owner's pages list grants under: `source` (the suite's seeded source) and
   * `sourceAlias` (the product's name for it). Empty when the run has no seeded source.
   */
  readonly scope: () => Promise<Readonly<Record<string, string>>>;
}

/** The lifecycle members with the owner's actions on the product's pages where the kit names a task for them. */
export function withOwnerPages(product: ProductLifecycleMembers, options: OwnerPagesOptions): ProductLifecycleMembers {
  const { pages } = options;
  const source = async (): Promise<Readonly<Record<string, string>>> => await options.scope().catch(() => ({}));
  const end = pages.task("end");
  const erase = pages.task("erase");
  const history = pages.regions("history");
  const members: { -readonly [Name in keyof ProductLifecycleMembers]: ProductLifecycleMembers[Name] } = { ...product };

  if (end !== undefined) {
    const route = product.ownerEnd;
    members.ownerEnd = async (grants, dispositions) => {
      const grantId = grants[0];
      if (!(named(end.commands, "grantId") && grants.length === 1 && grantId !== undefined)) {
        if (route === undefined) throw stop.control("owner-page.end", "The owner's end page task acts on one grant ({decision.grantId}); this ending names another number of grants, and the kit gives no route for it.");
        return route(grants, dispositions);
      }
      const disposition = dispositions[grantId];
      const outcome = await pages.run("end", { "decision.grantId": grantId, ...(disposition !== undefined && { "decision.disposition": disposition }), ...(await source()) });
      const ran = ranOrStop("end", outcome);
      if (ran === undefined) {
        if (route === undefined) throw stop.control("owner-page.end", (outcome as { reason: string }).reason);
        return route(grants, dispositions);
      }
      return pageAnswer(ran.writes);
    };
  }

  if (erase !== undefined) {
    const route = product.ownerErase;
    members.ownerErase = async (grantId, timing) => {
      const onPage = timing === "now" || named(erase.commands, "timing");
      if (!onPage && route !== undefined) return route(grantId, timing);
      const ran = ranOrStop("erase", await pages.run("erase", { "decision.grantId": grantId, "decision.timing": timing, ...(await source()) }));
      if (ran === undefined) {
        if (route === undefined) throw stop.control("owner-page.erase", "The owner's erase page task needs a value the case did not give.");
        return route(grantId, timing);
      }
      const answer = pageAnswer(ran.writes);
      const last = ran.writes.at(-1);
      return { ...answer, ...(last && { reply: { status: last.status, retryAfter: null, body: last.body } }) };
    };
  }

  if (history?.includes(HISTORY_REGIONS.durability)) {
    // A kit gives no instruction record of its own; a case that needs one stops naming it, as it did with no evidence at all.
    const instruction: LifecycleErasureEvidence["instruction"] = async () => {
      throw stop.control("lifecycleDeployment.open.erasureEvidence", "The durable record of an erasure instruction, which the owner's page does not carry");
    };
    members.erasureEvidence = {
      instruction,
      ...product.erasureEvidence,
      durabilityNotice: async (): Promise<DurabilityNotice | null> => {
        const ran = ranOrStop("history", await pages.run("history", await source()));
        if (ran === undefined) return null;
        const ownerSurfacesRead = [ran.ran.address];
        const shown = ran.ran.captured?.[HISTORY_REGIONS.durability];
        const pending = ran.ran.captured?.[HISTORY_REGIONS.pending];
        if (shown?.found !== true || !shown.text) return { absent: true, ownerSurfacesRead };
        return { ownerSurfacesRead, prose: [shown.text], ...(pending?.found === true && pending.text && { pending: [pending.text] }) };
      },
    };
  }
  return members;
}
