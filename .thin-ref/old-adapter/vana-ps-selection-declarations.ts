// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { isDeepStrictEqual } from "node:util";
import type { AuthorizationControls, SelectionFixture } from "@pdpp/conformance-suite";
import { SELECTION_FIXTURE as FIXTURE, stop } from "@pdpp/conformance-suite";
import { freshVersion } from "./vana-ps-decl-ops.ts";
import { currentRevision, publishedDeclaration, rememberBoot, rememberPublished } from "./vana-ps-published-declarations.ts";
import { vanaSelectionDeclaration } from "./vana-ps-selection.ts";
import { changeFixtureDisplayValue, withPlainSourceName, type DeclarationDisplayValueChange } from "./vana-ps-declaration-display-change.ts";

type Json = Record<string, unknown>;

export interface SelectionDeclarationConfig {
  readonly baseUrl: string;
  readonly http: typeof fetch;
  /** The operator credential for POST /pdpp/declarations. Without it no revision can be published. */
  readonly operatorToken?: string;
}

/**
 * The states of the source's own declaration the private-selection cases ask for. `base` is the declaration that
 * supports the request; the others each lack one thing the request relies on.
 */
export type DeclarationState = "base" | "declaration-acceptance" | "temporal-capability" | "view-availability";

/** What each variant's declaration lacks, for the stop text a refused publish names. */
const PRIVATE_VARIANT_DECLARATIONS: Readonly<Record<DeclarationState, string>> = {
  base: "a source-level view",
  "declaration-acceptance": "the requested stream",
  "temporal-capability": "the consent-time field of the requested stream",
  "view-availability": "the declared view",
};

type Hooks = Pick<SelectionFixture, "publishNextDeclaration" | "declaredSourceKind">;
type Controls = Required<Pick<AuthorizationControls, "publishNextDeclaration" | "setDeclarationLabel" | "setLocalizedDeclarationName">>;

export interface DeclarationDisplayFixtureControl {
  /** Publication acknowledgment for a fixture input, never evidence of an approval or a rendered label. */
  readonly setDeclarationDisplayValue: (change: DeclarationDisplayValueChange) => Promise<{
    readonly version: string;
    readonly digest: string;
  }>;
}

const NEXT_FIELD = "next_revision_field";

function object(value: unknown): Json | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Json) : undefined;
}

/**
 * New declaration revisions for the selection fixture source, written through the product's own
 * admission route (POST /pdpp/declarations). The route has no read counterpart, so what comes back is
 * the product's 200 for the exact document sent: its version, digest and stream names.
 *
 * Each revision becomes the source's current one on the Authorization Server. The Resource Server's
 * stream registry is built at boot and does not change. Later cases in the same run see the newest
 * revision, so a case that publishes one must run after the cases that read the boot revision.
 */
export function vanaSelectionDeclarationHooks(config: SelectionDeclarationConfig): {
  readonly hooks: Hooks;
  readonly controls: Controls;
  /** The only entry to the AS-34c fixture publisher is the disposable owner-page lane. */
  readonly displayControls: (disposableOwnerPage: boolean) => Partial<DeclarationDisplayFixtureControl>;
  /** Republish the boot content under a fresh version when the current declaration is not it; a no-op otherwise. */
  readonly restore: () => Promise<void>;
  /**
   * Make the boot content current under a version the product acknowledged, when the boot revision is current and no
   * review names it (Account entry: the kit opens no owner session to read the version from). The route answers 200
   * with the new version, a digest and the stream names, and a new version becomes current; `restoredRevision` then
   * names the revision that holds the boot content. A no-op once the source's current declaration is not the boot revision.
   */
  readonly holdBootContent: () => Promise<void>;
  /** The declaration this source holds for one private selection variant (see `PRIVATE_VARIANT_DECLARATIONS`). */
  readonly arrangeVariant: (value: DeclarationState) => Promise<void>;
  /**
   * The version of the source's current declaration when it holds the boot content under a version other than the boot
   * one (after a restore); undefined while the boot revision is current or another revision is.
   */
  readonly restoredRevision: () => string | undefined;
} {
  // The server holds the boot declaration from its configuration, so publishing that version again moves nothing.
  rememberBoot(config.baseUrl, vanaSelectionDeclaration());
  // The source's current declaration is read from the shared record every publisher of this source writes to (the
  // page render hooks publish and restore it too), never kept here: a copy kept here missed their publishes.
  const latest = (): Json | undefined => {
    const version = currentRevision(config.baseUrl, FIXTURE.source);
    return version === undefined ? undefined : publishedDeclaration(config.baseUrl, FIXTURE.source, version);
  };
  const isBootContent = (document: Json): boolean =>
    isDeepStrictEqual({ ...document, declaration_version: null }, { ...vanaSelectionDeclaration(), declaration_version: null });
  /** The document later revisions build on: the current one, or the boot one while it is current. */
  const current = (): Json => latest() ?? vanaSelectionDeclaration();

  const post = async (document: Json): Promise<Json | undefined> => {
    if (!config.operatorToken) return undefined;
    try {
      const response = await config.http(`${config.baseUrl}/pdpp/declarations`, {
        method: "POST",
        headers: { authorization: `Bearer ${config.operatorToken}`, "content-type": "application/json" },
        body: JSON.stringify(document),
        redirect: "error",
      });
      if (response.status !== 200) return undefined;
      const answer = object(await response.json());
      if (answer?.version === document.declaration_version) rememberPublished(config.baseUrl, document);
      return answer;
    } catch {
      return undefined;
    }
  };

  const mainStream = (document: Json, change: (stream: Json) => Json): Json => ({
    ...document,
    streams: (Array.isArray(document.streams) ? document.streams : []).map((row) => {
      const stream = object(row);
      return stream?.name === FIXTURE.stream ? change(stream) : row;
    }),
  });

  const withRequired = (stream: Json, added: readonly string[], property?: Json): Json => {
    const schema = object(stream.schema) ?? {};
    const required = Array.isArray(schema.required) ? (schema.required as string[]) : [];
    const properties = object(schema.properties) ?? {};
    return {
      ...stream,
      schema: {
        ...schema,
        properties: property ? { ...properties, [NEXT_FIELD]: property } : properties,
        required: [...required, ...added.filter((field) => !required.includes(field))],
      },
    };
  };

  /** Publish `next` as a new revision; the shared record keeps it as the base of later ones once the product accepts it. */
  const publish = async (next: Json): Promise<Json | undefined> => {
    const accepted = await post(next);
    const streams = next.streams as unknown[];
    const names = streams.map((row) => object(row)?.name);
    const echoed = accepted?.streams;
    if (
      accepted !== undefined && accepted.version === next.declaration_version &&
      typeof accepted.digest === "string" &&
      Array.isArray(echoed) && names.every((name) => echoed.includes(name))
    ) {
      return accepted;
    }
    return undefined;
  };

  const nextVersion = freshVersion;

  // The route cannot re-point a source to an earlier revision, so a change would otherwise stay for every later case
  // (a floor that already holds the added field, a label already set). Whoever published it, the family restores the
  // source before the next case by publishing the boot content under a fresh version.
  const restore = async (): Promise<void> => {
    const now = latest();
    if (now === undefined || isBootContent(now)) {
      return;
    }
    const next = { ...vanaSelectionDeclaration(), declaration_version: nextVersion("selection-base") };
    if (!(await publish(next))) {
      throw stop.control(
        "controls.publishNextDeclaration",
        "An operator-token POST /pdpp/declarations that restores the boot content between cases"
      );
    }
  };

  const holdBootContent = async (): Promise<void> => {
    if (latest() !== undefined) {
      return;
    }
    const next = { ...vanaSelectionDeclaration(), declaration_version: nextVersion("selection-base") };
    if (!(await publish(next))) {
      throw stop.control(
        "controls.declareStatementDeclaration",
        "An operator-token POST /pdpp/declarations that the product answers 200 for the boot content under a new version"
      );
    }
  };

  /**
   * The selection source's declaration for one variant, with the view at source level, the one place the product reads
   * views from (packages/core/src/pdpp-http/stream-declarations.ts). The variants differ from `base` in one thing each:
   * no view, no consent-time field, or no declared stream. Each is an ordinary declaration published to the
   * disposable server the case runs on.
   */
  const variantDocument = (state: DeclarationState): Json => {
    const document = vanaSelectionDeclaration();
    const withoutPresets = state === "view-availability" || state === "declaration-acceptance";
    const streams = (Array.isArray(document.streams) ? document.streams : [])
      .filter((row) => !(state === "declaration-acceptance" && object(row)?.name === FIXTURE.stream))
      .map((row) => {
        const stream = object(row);
        if (stream?.name !== FIXTURE.stream) return row;
        const { views: _streamViews, ...rest } = stream;
        const { consent_time_field: _time, ...untimed } = rest;
        return state === "temporal-capability" ? untimed : rest;
      });
    const { selection_presets: _presets, ...kept } = document;
    return {
      ...(withoutPresets ? kept : document),
      declaration_version: nextVersion(`selection-${state}`),
      streams,
      ...(state === "view-availability" ? {} : { views: [{ name: "summary", label: "summary", fields: [FIXTURE.minimum] }] }),
    };
  };

  const arrangeVariant = async (state: DeclarationState): Promise<void> => {
    if (!(await publish(variantDocument(state)))) {
      throw stop.control(
        "controls.setEligibility",
        `An operator-token POST /pdpp/declarations on the disposable server that the product answers 200 for a declaration without ${PRIVATE_VARIANT_DECLARATIONS[state]}`
      );
    }
  };

  return {
    arrangeVariant,
    hooks: {
      publishNextDeclaration: async () => {
        const required = [FIXTURE.floor, FIXTURE.removable];
        const next = mainStream({ ...current(), declaration_version: "selection-v2" }, (stream) =>
          withRequired(stream, required));
        const accepted = await publish(next);
        if (!accepted) return null;
            return { version: "selection-v2", required };
      },
      declaredSourceKind: async () => {
        // Same document, same version: the registry answers with the retained revision's class.
        const answer = await post(vanaSelectionDeclaration());
        return typeof answer?.source_kind === "string" ? answer.source_kind : null;
      },
    },
    displayControls: (disposableOwnerPage) => disposableOwnerPage && config.operatorToken ? {
      setDeclarationDisplayValue: async (change: DeclarationDisplayValueChange) => {
        // The one-value comparison runs on a declaration with no language tags, so the value it changes has none either.
        const changed = changeFixtureDisplayValue(withPlainSourceName(current(), "Fixture library"), FIXTURE.source, FIXTURE.stream, change);
        if (!changed) {
          throw stop.control("controls.setDeclarationDisplayValue", "One changed label on the declared selection fixture stream or one of its fields");
        }
        const version = nextVersion("selection-display");
        const answer = await publish({ ...changed, declaration_version: version });
        if (typeof answer?.version !== "string" || typeof answer.digest !== "string" || answer.digest.length === 0) {
          throw stop.control("controls.setDeclarationDisplayValue", "An operator-token POST /pdpp/declarations acknowledged with the new version, digest and stream names");
        }
        return { version: answer.version, digest: answer.digest };
      },
    } : {},
    controls: {
      publishNextDeclaration: async () => {
        const version = nextVersion("selection-next");
        const next = mainStream({ ...current(), declaration_version: version }, (stream) =>
          withRequired(stream, [NEXT_FIELD], { type: "string" }));
        if (!(await publish(next))) {
          throw stop.control(
            "controls.publishNextDeclaration",
            "An operator-token POST /pdpp/declarations that the product answers 200 with the new version and a digest"
          );
        }
            return { version, addedField: NEXT_FIELD };
      },
      setLocalizedDeclarationName: async (names, defaultLanguage) => {
        const version = nextVersion("selection-names");
        const display = { ...(object(current().display) ?? {}), name: { ...names }, default_language: defaultLanguage };
        if (!(await publish({ ...current(), declaration_version: version, display }))) {
          throw stop.control(
            "controls.setLocalizedDeclarationName",
            "An operator-token POST /pdpp/declarations that the product answers 200 for a revision whose display.name is a language map"
          );
        }
          },
      setDeclarationLabel: async (text) => {
        const version = nextVersion("selection-label");
        // A language-tagged name: the owner's page marks only a tagged declaration name with its language, and
        // the label the case reads back is the one the page marks.
        const display = { ...(object(current().display) ?? {}), name: { en: text }, default_language: "en" };
        if (!(await publish({ ...current(), declaration_version: version, display }))) {
          throw stop.control(
            "controls.setDeclarationLabel",
            "An operator-token POST /pdpp/declarations that the product answers 200 for a revision with this label"
          );
        }
          },
    },
    restore,
    holdBootContent,
    restoredRevision: () => {
      const now = latest();
      return now !== undefined && isBootContent(now) ? String(now.declaration_version) : undefined;
    },
  };
}
