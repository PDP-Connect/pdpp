// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Kit-path readbacks the consent-review and selection cases stop at: the owner's grant listing before and after a
// transaction (`issuanceReads`), the display values retained consent evidence recorded (`retainedDisplay`), the
// declaration text an earlier consent step showed (`earlierSteps`), and the conditions a final review or a refusal
// represents as Core-enforced. Every value is the product's own answer or page capture; a route or region the kit does
// not declare gives undefined, so the case keeps its not-run reason instead of a verdict.

import type { CapturedRegion, RanTask } from "../browser/owner-pages.ts";
import { requestUrlOnWire } from "../http.ts";
import { baseValues, type KitRun, routeContext } from "../kit/kit-config.ts";
import { plainObject, text } from "../kit/reply-reading.ts";
import { callRoute, type RouteContext } from "../kit/route-template.ts";
import type { DeclarationLabel } from "../selection-fixture.ts";

const strings = (value: unknown): string[] | undefined =>
  Array.isArray(value) && value.every((item) => typeof item === "string") ? (value as string[]) : undefined;

/** Display values as a product answer states them (`{id, value, language}` rows, or `{member, text, language}`). */
export function displayValuesOf(value: unknown): DeclarationLabel[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const rows = value.flatMap((entry) => {
    const row = plainObject(entry);
    const member = text(row.id) ?? text(row.member);
    const shown = typeof row.value === "string" ? row.value : typeof row.text === "string" ? row.text : undefined;
    return member !== undefined && shown !== undefined
      ? [{ member, language: typeof row.language === "string" ? row.language : null, text: shown }]
      : [];
  });
  return rows.length === value.length ? rows : undefined;
}

/** The wording of earlier steps that a record keeps in a list of its own, beside the display values of the final review. */
export function earlierDisplayOf(record: Readonly<Record<string, unknown>>): DeclarationLabel[] {
  return displayValuesOf(record.earlier_display_values) ?? displayValuesOf(record.earlierDisplayValues) ?? [];
}

/** The display values a retained consent record (`grantConsent` reply body) recorded, wherever it states them. */
export function retainedDisplayOf(body: unknown): DeclarationLabel[] | undefined {
  const record = plainObject(body);
  for (const holder of [record, plainObject(record.evidence)]) {
    const shown = displayValuesOf(holder.display_values) ?? displayValuesOf(holder.displayValues);
    if (shown) return [...shown, ...earlierDisplayOf(holder)];
  }
  return undefined;
}

/** Conditions an answer represents as Core-enforced (`core_conditions` and its camelCase spellings), if it states any. */
export function coreConditionsOf(body: unknown): string[] | undefined {
  const record = plainObject(body);
  return strings(record.core_conditions) ?? strings(record.coreConditions) ?? strings(record.coreEnforcedConditions);
}

/**
 * The Core-enforced conditions the final review page showed: the `coreConditions` capture region's items, or its lines.
 * A region the kit named but the settled page did not draw is an observed absence (empty list); a region the kit never
 * named, or a page that never settled, is unread (undefined).
 */
export function coreConditionsFromRegion(region: CapturedRegion | undefined, settled: boolean): string[] | undefined {
  if (region === undefined) return undefined;
  if (!region.found) return settled ? [] : undefined;
  if (region.items !== undefined) return region.items.filter((item) => item !== "");
  const lines = (region.text ?? "").split("\n").map((line) => line.trim()).filter(Boolean);
  return lines;
}

/**
 * Declaration text shown on consent steps before the final review: every task but `show` whose captures hold a
 * `declarationLabel` region. A step the owner acted on (its commands click or type a choice) affected the choice.
 */
export function earlierStepsOf(
  ran: readonly RanTask[]
): { readonly affectedChoice: boolean; readonly label: DeclarationLabel; readonly page?: string }[] {
  return ran.flatMap((task) => {
    if (task.task === "show") return [];
    const region = task.captured?.declarationLabel;
    if (region?.found !== true || !region.text) return [];
    const acted = task.commands.some((command) => command[0] === "click" || command[0] === "text" || command[0] === "each");
    return [
      {
        affectedChoice: acted,
        label: { member: "display.name", language: region.lang ?? region.pageLang ?? null, text: region.text },
        page: task.address,
      },
    ];
  });
}

/**
 * The owner's grant listing as the product answered it now: the GET and the whole body, which the suite finds again
 * among the exchanges it recorded. Read before the client's request and after the outcome, it shows what the
 * transaction issued. Undefined when the kit declares no `ownerGrants` route or the read is not a 200.
 */
export async function ownerGrantsListing(
  run: KitRun,
  session?: RouteContext["session"],
  sourceAlias?: string
): Promise<{ readonly url: string; readonly body: string } | undefined> {
  const route = run.parameters.routes?.ownerGrants;
  if (route === undefined) return undefined;
  // The owner's credential is minted for one source: the listing shows the grants of the source the owner is read for.
  const { reply } = await callRoute(route, { ...baseValues(run), ...(sourceAlias !== undefined && { sourceAlias }) }, routeContext(run, session));
  const url = requestUrlOnWire(reply.evidence);
  return reply.status === 200 && url !== undefined ? { url, body: reply.text } : undefined;
}

/** The display values retained consent evidence recorded for one grant, through the kit's `grantConsent` route. */
export async function retainedDisplayFromKit(
  run: KitRun,
  grantId: string | undefined,
  sourceAlias?: string,
  session?: RouteContext["session"]
): Promise<DeclarationLabel[] | undefined> {
  const route = run.parameters.routes?.grantConsent;
  if (route === undefined || grantId === undefined) return undefined;
  const { reply } = await callRoute(
    route,
    { ...baseValues(run), grantId, ...(sourceAlias !== undefined && { sourceAlias }) },
    routeContext(run, session)
  );
  return reply.status === 200 ? retainedDisplayOf(reply.json) : undefined;
}

/**
 * Whether a retained display member is the label the fixture names. The record names a stream's label by the stream's own
 * name (`streams[name].display.label`); the fixture's label names the stream by its alias (`streams.alias.display.label`).
 */
export function labelMemberMatches(retained: string, wanted: string, stream: string): boolean {
  // A stream's label is named in the record by the stream's own name; a retained alias form is not that form.
  return /^streams\.[^.]+\./u.test(wanted) ? retained === wanted.replace(/^streams\.[^.]+\./u, `streams[${stream}].`) : retained === wanted;
}
