// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { join } from "node:path";
import type { ExecContext, ExecResult, Executor } from "./executor.ts";

const COLLECTION = "collection-runtime";

function declarationContext(context: ExecContext): ExecContext {
  const roles = context.declaration?.roles;
  if (!context.declaration || !Array.isArray(roles)) throw new Error("mixed execution requires checked declaration roles");
  const { collect: _collect, ...parameters } = context.parameters;
  return {
    ...context,
    declaration: { ...context.declaration, roles: roles.filter((role) => role !== COLLECTION) },
    parameters,
    // The native suite assessment is the declaration phase's evidence, not a second full-run receipt.
    put: (name, text) => context.put(join("declarations", name), text),
  };
}

/** One run lifecycle, two sequential evidence producers, one authoritative set of role-qualified records. */
export function mixedCollectionExecutor(collect: Executor, declarations: Executor): Executor {
  return {
    name: "collection-and-declarations",
    ...(declarations.peers && { peers: declarations.peers }),
    ...(declarations.needsProduct === false && { needsProduct: false as const }),
    async run(context): Promise<ExecResult> {
      const runtime = await collect.run(context);
      context.signal.throwIfAborted();
      const documents = await declarations.run({
        ...declarationContext(context),
        ...(runtime.collectionRecordCounts && { collectionRecordCounts: runtime.collectionRecordCounts }),
      });
      const rows = [
        ...runtime.rows.filter((row) => row.role === COLLECTION),
        ...documents.rows.filter((row) => row.role !== COLLECTION),
      ];
      const keys = rows.map(({ role, id }) => JSON.stringify([role, id]));
      const duplicate = keys.length !== new Set(keys).size;
      const failed = [
        ...(runtime.failed ? ["collection: " + runtime.failed] : []),
        ...(documents.failed ? ["declarations: " + documents.failed] : []),
        ...(duplicate ? ["the owning executor returned duplicate role-qualified records"] : []),
      ].join("; ");
      return {
        exit: Math.max(runtime.exit, documents.exit, duplicate ? 70 : 0),
        rows: duplicate ? [] : rows,
        controls: [...(runtime.controls ?? []), ...(documents.controls ?? [])],
        decided: [...new Set([...(runtime.decided ?? []), ...(documents.decided ?? [])])],
        notes: [
          ...runtime.notes.map((note) => "collection: " + note),
          ...documents.notes.map((note) => "declarations: " + note),
          "The common records.json combines both phases; the declarations directory contains only the declaration-phase evidence.",
        ],
        verified: [...(runtime.verified ?? []), ...(documents.verified ?? [])],
        ...(failed && { failed }),
      };
    },
  };
}
