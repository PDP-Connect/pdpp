// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The resource family's controls that change a product's declaration or an owner's view, built by the suite from the
// product's declared routes: `declarationSubmit` (a revision, or the restore), `declarationWithdraw` and `viewChange`.
// The suite sends each route with the owner's or operator's credential and its own values, and decides nothing from the
// route's reply except whether the product refused it (a refusal is the product's answer, `routeRefusal`). What a change did
// is read afterwards through Core: for a withdrawal, here, from the owner's roster; for a revision and a view change, by the
// case itself (the grant issued after the revision, the owner's stream metadata). A control that acknowledges and changes
// nothing leaves Core as it was, and the case stops or fails on what Core shows. Never on the acknowledgement.

import { stop } from "../case-stop.ts";
import { request } from "../http.ts";
import { baseValues, type KitRun, routeContext } from "../kit/kit-config.ts";
import { callRoute, type RouteContext } from "../kit/route-template.ts";
import { withSourceViews } from "../kit/source-views.ts";
import { routeRefusal } from "../seed/record-writes.ts";
import type { ResourceStreamSelection, ResourceTimeRevision, ResourcesFamily } from "./resources.ts";

type Json = Record<string, unknown>;

const object = (value: unknown): Json =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Json) : {};
const accepted = (status: number) => status >= 200 && status < 300;

/** The declaration the seed sent: the source, and each stream's description as the suite wrote it. */
export interface SentDeclaration<Stream extends { readonly name: string } = { readonly name: string }> {
  readonly source: { readonly id: string; readonly name: string; readonly version?: string };
  readonly streams: readonly Stream[];
  /** Selection presets the declaration publishes (`selection_presets`); absent when it publishes none. */
  readonly presets?: readonly unknown[];
}

/** A distinct version for each edit and restore of the same seeded declaration. */
export function freshDeclarationVersions() {
  let counter = 0;
  return <Stream extends { readonly name: string }>(sent: SentDeclaration<Stream>) => ({
    ...sent,
    source: { ...sent.source, version: `${sent.source.version ?? "1"}.${(counter += 1)}` },
  });
}

export interface DeclarationControls {
  /** Present only when the product declared a `viewChange` route. */
  readonly changeView?: (fields: readonly string[]) => Promise<void>;
  readonly publishTimeRevision?: (revision: ResourceTimeRevision) => Promise<void>;
  /**
   * Evolve one declared view of one stream by one more field, as a new revision of the suite's declaration (Core 946: a later
   * view change does not widen a grant issued before it). Returns the view's fields as the revision declares them, or null when
   * the suite declared no such view or field. Present whenever the product takes the suite's declaration.
   */
  readonly widenView?: (stream: string, view: string, addField: string) => Promise<readonly string[] | null>;
  /**
   * Publish a revision of the suite's declaration whose one preset (named `name`) resolves to these streams and fields, through the
   * declaration route (Core 1387: a grant issued from a preset keeps the fields it was issued with when the preset later changes).
   */
  readonly publishPreset?: (name: string, streams: readonly ResourceStreamSelection[]) => Promise<void>;
  /** Put the declaration back as the seed sent it, after a case changed it. A no-op when nothing was changed. */
  readonly restore: () => Promise<void>;
  /** Present only when the product declared a `declarationWithdraw` route. */
  readonly withdrawStream?: NonNullable<ResourcesFamily["withdrawStream"]>;
}

/** The revision of the suite's own declaration: a different version, and a different time field on the primary stream. */
export function revisedDeclaration(declaration: SentDeclaration, primary: string, { field, version }: ResourceTimeRevision): SentDeclaration {
  const previous = declaration.streams.map(object).find(({ name }) => name === primary);
  if (!(previous && field in object(previous.properties)) || version === declaration.source.version || previous.consentTimeField === field) {
    throw stop.suiteError("A revision needs a different version and a different declared time field of the primary stream.");
  }
  return {
    source: { ...declaration.source, version },
    streams: declaration.streams.map((original) => {
      const stream = object(original);
      if (stream !== previous) {
        return original;
      }
      const properties = object(stream.properties);
      return {
        ...stream,
        name: primary,
        cursorField: field,
        consentTimeField: field,
        properties: { ...properties, [field]: { ...object(properties[field]), format: "date-time" } },
      };
    }),
  };
}

export function declarationControlsFromRoutes(options: {
  readonly declaration: SentDeclaration;
  readonly ownerReadScope: Readonly<Record<string, string>>;
  readonly ownerToken: () => Promise<string>;
  readonly freshDeclaration?: ReturnType<typeof freshDeclarationVersions>;
  readonly primary: string;
  readonly queryBase: string;
  readonly run: KitRun;
  readonly session?: RouteContext["session"];
  readonly sourceAlias: string;
  /** The view the owner's reads name, and the stream that publishes it. */
  readonly view?: { readonly id: string; readonly stream: string };
}): DeclarationControls {
  const { declaration, freshDeclaration: fresh = freshDeclarationVersions(), ownerReadScope, ownerToken, primary, queryBase, run, session, sourceAlias, view } = options;
  const { declarationSubmit, declarationWithdraw, viewChange } = run.parameters.routes ?? {};
  const context = routeContext(run, session);
  const valuesFor = (sent: SentDeclaration) => ({
    ...baseValues(run),
    source: sent.source.id,
    sourceAlias,
    streams: sent.streams,
    declaration: withSourceViews(sent),
    ...(sent.source.version !== undefined && { version: sent.source.version }),
  });
  /** A route that writes the whole declaration (`$each` over `streams`) cannot also be given `stream`: the loop's own name. */
  const writesStreams = (route: { readonly body?: unknown }) => JSON.stringify(route.body ?? null).includes('"$each":"streams"');
  let changed = false;

  const ownerRead = async (path: string) => request(queryBase, `${queryBase}${path}`, { token: await ownerToken(), query: { ...ownerReadScope } });

  /** The stream names a route's reply says the product retains, where the kit maps them (`returns.streams`); else undefined. */
  const retainedBy = (sent: { readonly returned: Readonly<Record<string, unknown>> }): readonly string[] | undefined => {
    const names = sent.returned.streams;
    return Array.isArray(names) && names.every((name) => typeof name === "string") ? (names as string[]) : undefined;
  };

  async function submit(sent: SentDeclaration): Promise<readonly string[] | undefined> {
    if (!declarationSubmit) {
      throw stop.control("declarationSubmit", "A route that submits the suite's source declaration");
    }
    const reply = await callRoute(declarationSubmit, valuesFor(sent), context);
    if (!accepted(reply.reply.status)) {
      throw routeRefusal("declarationSubmit", "declaration route", reply.reply, declarationSubmit.as !== "none");
    }
    return retainedBy(reply);
  }

  /** The streams Core lists for the source now: the owner's roster read, not the route's reply. Null when Core will not say. */
  async function roster(): Promise<readonly string[] | null> {
    const reply = await ownerRead("/streams");
    if (reply.status === 404) {
      return [];
    }
    const { data } = object(reply.json);
    if (reply.status !== 200 || !Array.isArray(data)) {
      return null;
    }
    return data.map((entry) => object(entry).name).filter((name): name is string => typeof name === "string");
  }

  const publishTimeRevision: DeclarationControls["publishTimeRevision"] = declarationSubmit
    ? async (revision) => {
        const next = revisedDeclaration(declaration, primary, revision);
        changed = true;
        await submit(next);
        // What the revision did is read by the case through Core: the grant issued after it names the declaration version
        // it froze, and the stream metadata shows what the old grant still sees. Nothing here reads the route's reply.
      }
    : undefined;

  const withdrawStream: DeclarationControls["withdrawStream"] = declarationWithdraw
    ? async (stream, withdrawn) => {
        if (!withdrawn) {
          const retained = await submit(fresh(declaration));
          changed = false;
          return retained ?? roster();
        }
        changed = true;
        // The declaration the product is to hold afterwards, for a route that writes the whole declaration.
        const without = fresh({ ...declaration, streams: declaration.streams.filter((entry) => object(entry).name !== stream) });
        const values = { ...valuesFor(without), ...(!writesStreams(declarationWithdraw) && { stream }) };
        const sent = await callRoute(declarationWithdraw, values, context);
        if (!accepted(sent.reply.status)) {
          throw routeRefusal("declarationWithdraw", "declaration withdrawal route", sent.reply, declarationWithdraw.as !== "none");
        }
        // Core's owner roster lists the streams that hold records, so a product that keeps the records of a withdrawn stream
        // still lists it. A kit that maps `returns.streams` gives the names the product says it retains in its declaration; that
        // is the arrangement the case needs, and the case then reads the withdrawn stream through Core to see the effect.
        return retainedBy(sent) ?? roster();
      }
    : undefined;

  /** The declaration with one view's fields replaced, on the stream that publishes it. */
  const withViewFields = (base: SentDeclaration, target: { readonly id: string; readonly stream: string }, fields: readonly unknown[]): SentDeclaration =>
    fresh({
      ...base,
      streams: base.streams.map((entry) => {
        const stream = object(entry);
        if (stream.name !== target.stream) return entry;
        const views = (Array.isArray(stream.views) ? stream.views : []).map((raw) => (object(raw).id === target.id ? { ...object(raw), fields: [...fields] } : raw));
        return { ...stream, views } as unknown as (typeof base.streams)[number];
      }),
    });
  const viewValues = (sent: SentDeclaration, target: { readonly id: string; readonly stream: string }, fields: readonly unknown[]) => ({
    ...valuesFor(sent),
    view: target.id,
    fields: [...fields],
    ...(!writesStreams(viewChange ?? {}) && { stream: target.stream }),
  });

  const changeView: DeclarationControls["changeView"] =
    viewChange && view
      ? async (fields) => {
          changed = true;
          const sent = await callRoute(viewChange, viewValues(withViewFields(declaration, view, fields), view, fields), context);
          if (!accepted(sent.reply.status)) {
            throw routeRefusal("viewChange", "view change route", sent.reply, viewChange.as !== "none");
          }
        }
      : undefined;

  const widenView: DeclarationControls["widenView"] = declarationSubmit
    ? async (stream, id, addField) => {
        const target = declaration.streams.map(object).find(({ name }) => name === stream);
        const published = (Array.isArray(target?.views) ? target.views : []).map(object).find((entry) => entry.id === id);
        const fields = Array.isArray(published?.fields) ? (published.fields as unknown[]) : undefined;
        if (!(fields && target && addField in object(target.properties))) return null;
        if (fields.includes(addField)) return null;
        const widened = [...fields, addField];
        changed = true;
        await submit(withViewFields(declaration, { id, stream }, widened));
        return widened.map(String);
      }
    : undefined;

  const publishPreset: DeclarationControls["publishPreset"] = declarationSubmit
    ? async (name, streams) => {
        const preset = { id: name, name, label: name, streams: streams.map(({ name: stream, fields }) => ({ name: stream, fields: [...fields] })) };
        changed = true;
        await submit(fresh({ ...declaration, presets: [preset] }));
      }
    : undefined;

  return {
    ...(changeView && { changeView }),
    ...(widenView && { widenView }),
    ...(publishPreset && { publishPreset }),
    ...(publishTimeRevision && { publishTimeRevision }),
    ...(withdrawStream && { withdrawStream }),
    restore: async () => {
      if (!changed) {
        return;
      }
      changed = false;
      await submit(fresh(declaration));
      if (viewChange && view) {
        // The view goes back to the fields the seed declared for it.
        const first = declaration.streams.map(object).find(({ name }) => name === view.stream);
        const declared = (Array.isArray(first?.views) ? first.views : []).map(object).find(({ id }) => id === view.id);
        if (Array.isArray(declared?.fields)) {
          await callRoute(viewChange, viewValues(withViewFields(declaration, view, declared.fields), view, declared.fields), context);
        }
      }
    },
  };
}
