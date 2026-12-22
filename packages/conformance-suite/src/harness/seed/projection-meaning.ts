// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The record whose amount means something only with its unit (`projectionMeaningFixture`, Core 4.3-8), made by the suite from a
// kit's routes. The suite opens a fresh instance of its operator source, writes one record that holds an `amount` and the `unit`
// that gives it meaning, and has the owner approve two ordinary client grants over that instance on the product's own pages:
// one that names the amount and the unit, and one that names the amount and leaves the unit out. The amount and unit are the
// suite's own values, so what the record means is known without asking the product. Nothing here answers for the product.

import { randomUUID } from "node:crypto";
import type { DeclarationOutcome } from "../adapter.ts";
import { stop } from "../case-stop.ts";
import { plainObject } from "../kit/reply-reading.ts";
import type { ResourceGrant, ResourceStreamSelection } from "../families/resources.ts";
import type { FixtureSemantics, ProjectionMeaningFixture, RecordOperatorFixture } from "../record-operator-fixture.ts";
import { OPERATOR_SOURCE } from "./operator-fixture.ts";

export const MEANING_RECORD = { id: "meaning-1", amount: 12.5, unit: "USD" } as const;

export interface ProjectionMeaningParts {
  readonly open: (semantics: FixtureSemantics) => Promise<RecordOperatorFixture | null>;
  readonly grant: (selection: readonly ResourceStreamSelection[], options: { readonly sourceId: string }) => Promise<ResourceGrant>;
  /** The operator source's whole declaration as the kit retains it, and the route that publishes a revision of it. */
  readonly declaration?: {
    readonly document: Readonly<Record<string, unknown>>;
    readonly publish: (document: Readonly<Record<string, unknown>>) => Promise<DeclarationOutcome | null>;
  };
}

/** The document with one optional field taken off one stream's schema, or undefined when the stream declares no such field. */
export function withoutField(document: Readonly<Record<string, unknown>>, stream: string, field: string): Record<string, unknown> | undefined {
  const streams = Array.isArray(document.streams) ? document.streams.map(plainObject) : [];
  const target = streams.find(({ name }) => name === stream);
  const schema = plainObject(target?.schema);
  const { [field]: dropped, ...properties } = plainObject(schema.properties);
  if (dropped === undefined) return undefined;
  return { ...document, streams: streams.map((entry) => (entry === target ? { ...entry, schema: { ...schema, properties } } : entry)) };
}

export function kitProjectionMeaning(parts: ProjectionMeaningParts): () => Promise<ProjectionMeaningFixture | null> {
  return async () => {
    const fixture = await parts.open("append_only");
    if (!fixture) return null;
    const { id, amount, unit } = MEANING_RECORD;
    const at = "2026-01-01T00:00:00Z";
    const written = await fixture.write({
      stream: fixture.stream,
      key: id,
      emitted_at: at,
      data: { id, label: "Amount with its unit", event_at: at, amount, unit },
    });
    if (written !== "accepted") return null;
    const covered = (fields: readonly string[]): readonly ResourceStreamSelection[] => [{ name: fixture.stream, fields, instanceIds: [fixture.instanceId] }];
    const whole = await parts.grant(covered(["id", "amount", "unit"]), { sourceId: OPERATOR_SOURCE.id });
    const restricted = await parts.grant(covered(["id", "amount"]), { sourceId: OPERATOR_SOURCE.id });
    const named = (given: ResourceGrant) => ({ accessToken: given.token, instanceId: given.handles?.[fixture.instanceId] ?? fixture.instanceId });
    const { declaration } = parts;
    const undeclared = declaration && withoutField(declaration.document, fixture.stream, "unit");
    const stageUnit =
      declaration && undeclared
        ? async (declared: boolean) => {
            // Each revision has a version of its own: a product refuses a second document under a version it holds.
            const version = `unit-${declared ? "declared" : "undeclared"}-${randomUUID()}`;
            const sent = await declaration.publish({ ...(declared ? declaration.document : undeclared), declaration_version: version });
            if (!sent?.accepted) {
              throw stop.control("declare", `A published revision of the suite's operator source (the product answered ${sent?.status ?? "nothing"}).`);
            }
          }
        : undefined;
    return { recordId: id, restricted: named(restricted), stream: fixture.stream, whole: named(whole), ...(stageUnit && { stageUnit }) };
  };
}
