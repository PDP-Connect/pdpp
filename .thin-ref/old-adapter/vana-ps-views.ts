// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { readFileSync } from "node:fs";
import type { TargetAdapter } from "@pdpp/conformance-suite";
import { freshVersion } from "./vana-ps-decl-ops.ts";

type Json = Record<string, unknown>;

export interface ViewHooksConfig {
  readonly baseUrl: string;
  readonly http: typeof fetch;
  /** The product source's boot declaration, as the launcher wrote it. */
  readonly declarationPath: string | undefined;
  /** The operator credential for POST /pdpp/declarations. Without it a view cannot be evolved. */
  readonly operatorToken?: string;
}

type ViewHooks = Required<Pick<TargetAdapter, "declaredViews" | "widenView">>;

function object(value: unknown): Json | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Json) : undefined;
}

function strings(value: unknown): string[] | undefined {
  return Array.isArray(value) && value.every((item) => typeof item === "string") ? (value as string[]) : undefined;
}

/** The field names a declared stream's schema carries. */
function schemaFields(stream: Json | undefined): string[] {
  return Object.keys(object(object(stream?.schema)?.properties) ?? {});
}

/**
 * The views the product source's boot declaration defines (a top-level `views` list of `{ name, fields }`), each paired
 * with the first declared stream whose schema carries every field of the view, and the way to evolve one of them.
 *
 * Both hooks read the launcher-written declaration and the product answers every question about it: a selection naming
 * the view goes through the product's own review, and a widened view is published through the product's own operator
 * route (POST /pdpp/declarations) as a new revision of the same source. Nothing here decides an outcome.
 *
 * Publishing a revision makes it the source's current one on the Authorization Server for the rest of the run; grants
 * already issued keep the fields resolved at issuance, which is what the evolution case observes.
 */
export function vanaViewHooks(config: ViewHooksConfig): ViewHooks {
  let current: Json | undefined;

  const declaration = (): Json | undefined => {
    if (current) return current;
    if (!config.declarationPath) return undefined;
    try {
      current = object(JSON.parse(readFileSync(config.declarationPath, "utf8")));
    } catch {
      current = undefined;
    }
    return current;
  };

  const streamsOf = (doc: Json | undefined): Json[] =>
    (Array.isArray(doc?.streams) ? doc.streams : []).map(object).filter((row): row is Json => row !== undefined);

  const viewsOf = (doc: Json | undefined): Json[] =>
    (Array.isArray(doc?.views) ? doc.views : []).map(object).filter((row): row is Json => row !== undefined);

  return {
    declaredViews: async () => {
      const doc = declaration();
      const rows: { stream: string; view: string; fields: string[] }[] = [];
      for (const view of viewsOf(doc)) {
        const name = view.name;
        const fields = strings(view.fields);
        if (typeof name !== "string" || !fields || fields.length === 0) continue;
        const stream = streamsOf(doc).find((row) => {
          const declared = schemaFields(row);
          return typeof row.name === "string" && fields.every((field) => declared.includes(field));
        });
        if (stream && typeof stream.name === "string") rows.push({ stream: stream.name, view: name, fields: [...fields] });
      }
      return rows;
    },

    widenView: async (streamName, viewName, addField) => {
      const doc = declaration();
      if (!(doc && config.operatorToken)) return null;
      const stream = streamsOf(doc).find((row) => row.name === streamName);
      const view = viewsOf(doc).find((row) => row.name === viewName);
      const fields = strings(view?.fields);
      // A field the stream's schema does not declare would be refused for that reason, not for what the case asks.
      if (!(stream && view && fields) || !schemaFields(stream).includes(addField)) return null;
      const widened = fields.includes(addField) ? fields : [...fields, addField];
      const version = freshVersion(`${String(doc.declaration_version ?? "views")}-widened`);
      const next: Json = {
        ...doc,
        declaration_version: version,
        views: viewsOf(doc).map((row) => (row === view ? { ...row, fields: widened } : row)),
      };
      let response: Response;
      try {
        response = await config.http(`${config.baseUrl}/pdpp/declarations`, {
          method: "POST",
          headers: { authorization: `Bearer ${config.operatorToken}`, "content-type": "application/json" },
          body: JSON.stringify(next),
          redirect: "error",
        });
      } catch {
        return null;
      }
      if (response.status !== 200) return null;
      const accepted = object(await response.json().catch(() => undefined));
      // The product's 200 must name the revision just sent; otherwise the view did not evolve.
      if (accepted?.version !== version || typeof accepted.digest !== "string") return null;
      current = next;
      return [...widened];
    },
  };
}
