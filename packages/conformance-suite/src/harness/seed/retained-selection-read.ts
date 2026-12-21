// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { isDeepStrictEqual } from "node:util";
import { baseValues, type KitRun, routeContext } from "../kit/kit-config.ts";
import { callRoute, type RouteContext } from "../kit/route-template.ts";

function object(value: unknown): Readonly<Record<string, unknown>> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? value as Readonly<Record<string, unknown>>
    : undefined;
}

export async function bindRetainedSelectionRead(options: {
  readonly run: KitRun;
  readonly sourceId: string;
  readonly sourceAlias: string;
  readonly session: () => Promise<RouteContext["session"]>;
}): Promise<(() => Promise<Readonly<Record<string, unknown>> | null>) | undefined> {
  const { run, sourceId, sourceAlias, session } = options;
  const route = run.parameters.routes?.declarationRead;
  if (!route) return undefined;
  const read = async () => {
    try {
      const as = typeof run.bases.as === "string" ? URL.parse(run.bases.as) : null;
      if (!as) return null;
      const context = routeContext(run, route.as === "owner" ? await session() : undefined);
      const sent = await callRoute(route, { ...baseValues(run), source: sourceId, sourceAlias }, {
        ...context,
        origins: new Set([as.origin]),
      });
      const document = object(sent.returned.artifact);
      const version = document?.declaration_version;
      if (!(sent.reply.status === 200 && document && object(document.source)?.id === sourceId &&
        typeof version === "string" && version.trim() !== "" && Array.isArray(document.streams) &&
        document.streams.length > 0 && document.streams.every((value: unknown) => {
          const stream = object(value);
          return typeof stream?.name === "string" && object(object(stream.schema)?.properties) !== undefined &&
            (stream.views === undefined || Array.isArray(stream.views));
        }) && (document.selection_presets === undefined || Array.isArray(document.selection_presets)))) {
        return null;
      }
      return document;
    } catch {
      return null;
    }
  };
  // A request is judged against the declaration the product holds now, so a later revision (the suite publishes some
  // itself) is read as it stands. One version has one content: a version that comes back changed is refused.
  const contents = new Map<unknown, Readonly<Record<string, unknown>>>();
  const current = async () => {
    const held = await read();
    if (!held) return null;
    const known = contents.get(held.declaration_version) ?? held;
    contents.set(held.declaration_version, known);
    return isDeepStrictEqual(held, known) ? held : null;
  };
  await current();
  return current;
}
