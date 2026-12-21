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
  // Capture only the real independently read base snapshot; a later response cannot invent it.
  const baseline = await read();
  return async () => {
    if (!baseline) return null;
    const current = await read();
    return current && current.declaration_version === baseline.declaration_version && isDeepStrictEqual(current, baseline)
      ? current
      : null;
  };
}
