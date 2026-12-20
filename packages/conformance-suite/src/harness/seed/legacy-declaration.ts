// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A change to one declared field of one stream, sent through the product's own declaration route, for the fixtures that
// need a current declaration that differs from the one an issued grant froze. The suite sends the revised declaration
// and reads what the product now serves as the stream's schema through Core; it never takes the route's reply for that.

import { stop } from "../case-stop.ts";
import { request } from "../http.ts";
import { baseValues, type KitRun, routeContext } from "../kit/kit-config.ts";
import { callRoute, type RouteContext } from "../kit/route-template.ts";
import type { SeededResources } from "./cast-seed.ts";
import { routeRefusal } from "./record-writes.ts";

const object = (value: unknown): Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};

export interface DeclaredFieldControl {
  /** Put the declaration back as the seed sent it. A no-op when nothing was changed. */
  readonly restore: () => Promise<void>;
  /**
   * Declare (`true`) or leave out (`false`) one field of one stream, and say which property names the product serves as
   * the stream's current schema afterwards; null when the product's owner stream metadata does not say.
   */
  readonly stage: (stream: string, field: string, declared: boolean) => Promise<readonly string[] | null>;
}

/** Undefined when the kit declares no declaration route. */
export function declaredFieldControl(options: {
  readonly ownerToken: () => Promise<string>;
  readonly queryBase: string;
  readonly run: KitRun;
  readonly seeded: Pick<SeededResources, "declaration" | "freshDeclaration" | "ownerReadScope">;
  readonly session?: RouteContext["session"];
  readonly sourceAlias: string;
}): DeclaredFieldControl | undefined {
  const { ownerToken, queryBase, run, seeded, session, sourceAlias } = options;
  const submitRoute = run.parameters.routes?.declarationSubmit;
  if (!submitRoute) return undefined;
  const context = routeContext(run, session);
  let changed = false;

  const send = async (original: SeededResources["declaration"]) => {
    const declaration = seeded.freshDeclaration(original);
    const values = { ...baseValues(run), source: declaration.source.id, sourceAlias, streams: declaration.streams, declaration, version: declaration.source.version };
    const sent = await callRoute(submitRoute, values, context);
    if (sent.reply.status < 200 || sent.reply.status >= 300) {
      throw routeRefusal("declarationSubmit", "declaration route", sent.reply, submitRoute.as !== "none");
    }
  };

  return {
    restore: async () => {
      if (!changed) return;
      changed = false;
      await send(seeded.declaration);
    },
    stage: async (stream, field, declared) => {
      const original = seeded.declaration.streams.find(({ name }) => name === stream);
      if (!(original && field in original.properties)) {
        throw stop.suiteError("A field to declare or leave out must be one the seed declared on that stream.");
      }
      const properties = declared
        ? original.properties
        : Object.fromEntries(Object.entries(original.properties).filter(([name]) => name !== field));
      changed = true;
      await send({
        ...seeded.declaration,
        streams: seeded.declaration.streams.map((candidate) => (candidate === original ? { ...candidate, properties } : candidate)),
      });
      const read = await request(queryBase, `${queryBase}/streams/${encodeURIComponent(stream)}`, { token: await ownerToken(), query: { ...seeded.ownerReadScope } });
      const body = object(read.json);
      const served = object(object(body.schema).properties);
      return read.status === 200 && body.object === "stream_metadata" ? Object.keys(served) : null;
    },
  };
}
