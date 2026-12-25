// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Members of the authorization family the suite builds from a product's parameters alone: the clients the product
// registered in each requester identity state, and the owner's eligibility, made through the kit's own owner routes.
// Each is left out when the parameters declare nothing for it, so a case that needs it stops naming the member.

import { createHash, randomUUID } from "node:crypto";
import { stop } from "../case-stop.ts";
import { changeDisplayFixture, markDisplayFixture } from "../kit-display-observation.ts";
import { baseValues, connectionOf, type KitRun, routeContext } from "../kit/kit-config.ts";
import { callRoute, type RouteContext } from "../kit/route-template.ts";
import { mintedOwner } from "../seed/minted-owner.ts";
import { kitIntrospect } from "../seed/token-introspect.ts";
import { routeRefusal } from "../seed/record-writes.ts";
import { declarationDocumentMember } from "../seed/declaration-submit.ts";
import { connectSelectionInstance, SELECTION_CONNECTION, selectionDescriptors } from "../seed/selection-seed.ts";
import { SELECTION_FIXTURE } from "../selection-fixture.ts";
import type { SelectionFixture } from "../selection-fixture.ts";
import { source as SELECTION_SOURCE } from "../standins/authorization.ts";
import type { AuthorizationControls, AuthorizationFamily, OwnerEligibility } from "./authorization.ts";

export { identityClientMember } from "./identity-client.ts";

const accepted = (status: number) => status >= 200 && status < 300;

export interface EligibilityParts {
  readonly run: KitRun;
  readonly session?: RouteContext["session"];
}

export interface EligibilityMembers {
  readonly controls: Pick<AuthorizationControls, "setEligibility" | "setSecondInstance" | "dropSecondInstance">;
  /** Put the owner's connection back, with the cast's records, and remove a second one a case registered. */
  readonly restore: () => Promise<void>;
}

/** A handle for a connection in this run's fixture; a restorable first instance keeps its identity. */
export function selectionRegistrationHandle(run: KitRun, sourceId: string, first: string, fresh: string, second: boolean): string | undefined {
  if (second) return connectionOf(run, sourceId, fresh, "second");
  return run.parameters.instanceRemoval === "retires-handle" ? fresh : first;
}

/**
 * The owner's eligibility from the kit's owner routes: `eligible` is a connection of the fixture source holding the
 * suite's records, `no-instance` is none. A product that retires a removed connection's handle for good gets a new
 * handle for each connection the suite registers (the kit's `passive.instanceIdPrefix` and a fresh id). Any other
 * state is a change to what the owner privately accepted, which no owner route of the kit makes: the case stops naming
 * the state. Undefined when the kit lacks a route this needs.
 */
export function eligibilityFromKit(parts: EligibilityParts): EligibilityMembers | undefined {
  const { run, session } = parts;
  const { instanceDisconnect, instanceRegister, ingest } = run.parameters.routes ?? {};
  if (!(instanceDisconnect && instanceRegister && ingest)) return undefined;
  const first = connectionOf(run, SELECTION_SOURCE.id, SELECTION_CONNECTION);
  if (first === undefined) return undefined;
  const prefix = run.parameters.passive?.instanceIdPrefix ?? "";
  const present = new Set<string>([first]);
  let second: string | undefined;

  const disconnect = async (handle: string) => {
    const values = { ...baseValues(run), source: SELECTION_SOURCE.id, sourceAlias: run.parameters.sourceAliases?.[SELECTION_SOURCE.id] ?? SELECTION_SOURCE.id };
    const context = routeContext(run, session);
    // A product whose owner credential reaches no connection ends one under a credential minted for it.
    const minted = mintedOwner(run, context, values);
    const sent = await callRoute(instanceDisconnect, { ...values, instance: handle, instanceId: handle }, minted ? await minted.mintOnlyWriter(handle) : context);
    // A connection the product no longer holds is the state asked for.
    if (!accepted(sent.reply.status) && sent.reply.status !== 404) {
      throw routeRefusal("instanceDisconnect", "instance removal route", sent.reply, instanceDisconnect.as !== "none");
    }
    present.delete(handle);
  };

  const connect = async (registerOnly: boolean) => {
    const fresh = `${prefix}${randomUUID()}`;
    const handle = selectionRegistrationHandle(run, SELECTION_SOURCE.id, first, fresh, registerOnly);
    if (handle === undefined || present.has(handle)) {
      throw stop.control("seed", "A distinct, resolved connection handle for the suite's fixture source");
    }
    await connectSelectionInstance({ handle, registerOnly, run, ...(session && { session }) });
    present.add(handle);
    return handle;
  };

  const setEligibility = async (eligibility: OwnerEligibility): Promise<void> => {
    if (eligibility === "eligible") {
      if (present.size === 0) await connect(false);
      return;
    }
    if (eligibility === "no-instance") {
      for (const handle of [...present]) {
        await disconnect(handle);
      }
      second = undefined;
      return;
    }
    throw stop.control(
      "controls.setEligibility",
      `The owner eligibility state ${eligibility}: a change to what the owner privately accepted, which the kit's owner routes (instance registration and removal) do not make`
    );
  };

  // The handles of the owner's connections to the fixture source, as the owner registered them: the choices the owner's
  // review offers, which 7-1398-4 asks the owner to pick together.
  const setSecondInstance = async (): Promise<readonly string[]> => {
    if (present.size === 0) await connect(false);
    second ??= await connect(true);
    return [...present];
  };

  const dropSecondInstance = async (): Promise<void> => {
    if (second !== undefined) {
      const handle = second;
      second = undefined;
      if (present.has(handle)) await disconnect(handle);
    }
  };

  const restore = async (): Promise<void> => {
    await dropSecondInstance();
    if (present.size === 0) await connect(false);
  };

  return { controls: { setEligibility, setSecondInstance, dropSecondInstance }, restore };
}

/** The owner states that only a different declaration of the fixture source makes (what the owner privately accepted). */
export type DeclarationVariant = Extract<OwnerEligibility, "declaration-acceptance" | "temporal-capability" | "view-availability">;

export interface DeclarationRevisionMembers {
  readonly declarationSnapshot: () => object;
  readonly displayFixtureSnapshot: () => Record<string, unknown> | undefined;
  readonly controls: Pick<AuthorizationControls, "publishNextDeclaration" | "setDeclarationLabel" | "setLocalizedDeclarationName" | "setDeclarationDisplayValue"> & {
    /** The fixture stream's display label as a language map, with the declaration's default language (AS-34). */
    readonly setLocalizedStreamLabel: (values: Readonly<Record<string, string>>, defaultLanguage: string) => Promise<void>;
    /** The fixture stream's own description, as its declaration states it (the claims sink's page, AS-49/5.10-8). */
    readonly setStreamDescription: (description: string) => Promise<void>;
  };
  /**
   * The selection fixture's own revision hook (Core 1405: the floor an issued grant froze does not change): the fixture stream's
   * floor gains its removable field, published as the fixture's `nextRevision`. The same revision record serves the family's
   * controls, so `restore` puts the boot content back before the next case whichever of them changed it.
   */
  readonly selectionHooks: Pick<SelectionFixture, "publishNextDeclaration" | "recipientAuthority" | "declarationSnapshot">;
  /**
   * Publish the fixture source's declaration with one thing the private-selection request relies on left out: the requested
   * stream (`declaration-acceptance`), its consent-time field (`temporal-capability`), or its views and presets
   * (`view-availability`). Each is the suite's own document under a fresh version, sent through `declarationDocumentSubmit`;
   * `restore` sends the first content again.
   */
  readonly arrangeVariant: (variant: DeclarationVariant) => Promise<void>;
  /** Publish the fixture source's first content again, under a fresh version, when a case revised it. A no-op otherwise. */
  readonly restore: () => Promise<void>;
}

const NEXT_FIELD = "next_revision_field";
/** The version the selection cases name for the revision that changes the floor (Core 1405 case AS-51). */
const SELECTION_NEXT_VERSION = SELECTION_FIXTURE.nextRevision;
const object = (value: unknown): Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};

/**
 * New revisions of the suite's fixture source, sent whole through the kit's `declarationDocumentSubmit` route: the next
 * declaration (one more required field on the fixture stream) and a new display label. Each is the suite's own document under
 * a version no earlier send used; the product's answer is its own, and a refusal stops the case naming the route. A product
 * cannot be pointed back at an earlier revision, so `restore` sends the first content again under a fresh version before the
 * next case. Undefined when the kit declares no such route.
 */
export function declarationRevisionsFromKit(parts: EligibilityParts): DeclarationRevisionMembers | undefined {
  const submit = declarationDocumentMember({ run: parts.run, session: async () => parts.session });
  if (submit === undefined) return undefined;
  const first = selectionDescriptors().document;
  let current: Record<string, unknown> = first;
  let changed = false;
  let displayFixture = false;
  let sent = 0;
  const run = randomUUID().slice(0, 8);
  const nextVersion = (kind: string) => `${kind}-${run}-${(sent += 1)}`;

  const publish = async (control: string, document: Record<string, unknown>): Promise<void> => {
    const outcome = await submit(document);
    if (outcome === null || !outcome.accepted) {
      throw stop.control(control, `The kit's declarationDocumentSubmit route, which the product admits a revision of the fixture source through (it answered ${outcome?.status ?? "nothing"})`);
    }
    current = document;
  };

  /** The fixture stream's schema with `added` required, and `property` declared for the first when the schema lacks it. */
  const withRequired = (document: Record<string, unknown>, added: readonly string[], property?: Record<string, unknown>): Record<string, unknown> => ({
    ...document,
    streams: (Array.isArray(document.streams) ? document.streams : []).map((row) => {
      const stream = object(row);
      if (stream.name !== SELECTION_FIXTURE.stream) return row;
      const schema = object(stream.schema);
      const required = Array.isArray(schema.required) ? (schema.required as string[]) : [];
      return {
        ...stream,
        schema: {
          ...schema,
          properties: { ...object(schema.properties), ...(property && { [added[0] as string]: property }) },
          required: [...required, ...added.filter((field) => !required.includes(field))],
        },
      };
    }),
  });
  const withNextField = (document: Record<string, unknown>) => withRequired(document, [NEXT_FIELD], { type: "string" });

  /** `first` with one thing left out, for the owner state the case asks for. */
  const variantDocument = (variant: DeclarationVariant): Record<string, unknown> => {
    const streams = (Array.isArray(first.streams) ? first.streams : [])
      .filter((row) => !(variant === "declaration-acceptance" && object(row).name === SELECTION_FIXTURE.stream))
      .map((row) => {
        const stream = object(row);
        // The timed cases ask about every stream that has a consent-time field; the view cases, about every declared view.
        if (variant === "temporal-capability") return Object.fromEntries(Object.entries(stream).filter(([key]) => key !== "consent_time_field"));
        if (variant === "view-availability") return Object.fromEntries(Object.entries(stream).filter(([key]) => key !== "views"));
        return stream;
      });
    const { selection_presets: _presets, ...kept } = first;
    const withoutPresets = variant === "view-availability" || variant === "declaration-acceptance";
    return { ...(withoutPresets ? kept : first), declaration_version: nextVersion(`selection-${variant}`), streams };
  };

  return {
    declarationSnapshot: () => current,
    displayFixtureSnapshot: () => displayFixture ? current : undefined,
    arrangeVariant: async (variant) => {
      changed = true;
      await publish("controls.setEligibility", variantDocument(variant));
    },
    selectionHooks: {
      declarationSnapshot: () => current,
      // The terms the request itself carries: the product's id for them (the kit's `recipientTerms`) and the declaration revision
      // the suite last sent, which is the revision a request made now is reviewed against.
      ...(parts.run.parameters.recipientTerms && {
        recipientAuthority: () => {
          const version = current.declaration_version;
          return Promise.resolve(typeof version === "string" ? { id: parts.run.parameters.recipientTerms?.id ?? "", version } : null);
        },
      }),
      publishNextDeclaration: async () => {
        const required = [SELECTION_FIXTURE.floor, SELECTION_FIXTURE.removable];
        changed = true;
        await publish("selectionFixture.publishNextDeclaration", withRequired({ ...current, declaration_version: SELECTION_NEXT_VERSION }, required));
        return { required };
      },
    },
    controls: {
      publishNextDeclaration: async () => {
        const version = nextVersion("selection-next");
        changed = true;
        await publish("controls.publishNextDeclaration", { ...withNextField(current), declaration_version: version });
        return { addedField: NEXT_FIELD };
      },
      setDeclarationLabel: async (label) => {
        changed = true;
        // A language-tagged name: the owner's page marks the language of only a tagged declaration name.
        const display = { ...object(current.display), name: { en: label }, default_language: "en" };
        await publish("controls.setDeclarationLabel", { ...current, declaration_version: nextVersion("selection-label"), display });
      },
      // The source's name as a language map under a fresh version, with the language the publisher names as its default.
      setLocalizedDeclarationName: async (names, defaultLanguage) => {
        changed = true;
        const display = { ...object(current.display), name: { ...names }, default_language: defaultLanguage };
        await publish("controls.setLocalizedDeclarationName", { ...markDisplayFixture(current), declaration_version: nextVersion("selection-names"), display });
        displayFixture = true;
      },
      setDeclarationDisplayValue: async (change) => {
        const version = nextVersion("selection-display");
        const document = { ...changeDisplayFixture(current, change, SELECTION_FIXTURE.stream), declaration_version: version };
        changed = true;
        await publish("controls.setDeclarationDisplayValue", document);
        return { version, digest: createHash("sha256").update(JSON.stringify(document), "utf8").digest("hex") };
      },
      setLocalizedStreamLabel: async (values, defaultLanguage) => {
        changed = true;
        const display = { ...object(current.display), default_language: defaultLanguage };
        const streams = (Array.isArray(current.streams) ? current.streams : []).map((row) => {
          const stream = object(row);
          return stream.name === SELECTION_FIXTURE.stream
            ? { ...stream, display: { ...object(stream.display), label: { ...values } } }
            : row;
        });
        await publish("controls.setLocalizedStreamLabel", { ...current, declaration_version: nextVersion("selection-stream-label"), display, streams });
      },
      setStreamDescription: async (description) => {
        changed = true;
        const streams = (Array.isArray(current.streams) ? current.streams : []).map((row) => {
          const stream = object(row);
          return stream.name === SELECTION_FIXTURE.stream ? { ...stream, description } : row;
        });
        await publish("controls.setStreamDescription", { ...current, declaration_version: nextVersion("selection-stream-description"), streams });
      },
    },
    restore: async () => {
      if (!changed) return;
      await publish("controls.publishNextDeclaration", { ...first, declaration_version: nextVersion("selection-base") });
      changed = false;
      displayFixture = false;
    },
  };
}

/** The parts of the kit's authorization family that come from the run's journey and the kit's own declarations. */
export async function authorizationKitMembers(
  journey: {
    readonly otherClient: () => { readonly id: string; readonly redirectUri: string } | undefined;
    readonly hostedIdentities: () => NonNullable<AuthorizationFamily["hostedClients"]> | undefined;
    readonly ownerSession: () => Promise<RouteContext["session"]>;
  },
  run: KitRun | undefined,
  seeded: boolean
) {
  const otherClient = journey.otherClient();
  const hostedClients = journey.hostedIdentities();
  const session = run && seeded ? await journey.ownerSession() : undefined;
  const revisions = run && seeded ? declarationRevisionsFromKit({ run, session }) : undefined;
  const ordinary = run && seeded ? eligibilityFromKit({ run, session }) : undefined;
  let variantHeld = false;
  // The states that only a different declaration makes go to the declaration route; connections stay with the owner routes.
  const eligibility =
    ordinary && revisions
      ? {
          ...ordinary,
          controls: {
            ...ordinary.controls,
            setEligibility: async (state: OwnerEligibility) => {
              if (state === "declaration-acceptance" || state === "temporal-capability" || state === "view-availability") {
                await ordinary.controls.setEligibility("eligible");
                variantHeld = true;
                return revisions.arrangeVariant(state);
              }
              // Leaving a declaration variant puts the fixture source's own declaration back.
              if (variantHeld) {
                variantHeld = false;
                await revisions.restore();
              }
              return ordinary.controls.setEligibility(state);
            },
          },
        }
      : ordinary;
  // The grants the cases issue are the selection source's, held on its first connection: the question is asked under a credential minted for that scope.
  const first = run && seeded ? connectionOf(run, SELECTION_SOURCE.id, SELECTION_CONNECTION) : undefined;
  const introspect =
    run && seeded
      ? kitIntrospect(run, () =>
          Promise.resolve({
            source: SELECTION_SOURCE.id,
            sourceAlias: run.parameters.sourceAliases?.[SELECTION_SOURCE.id] ?? SELECTION_SOURCE.id,
            ...(first !== undefined && { instance: first, instanceId: first }),
          })
        )
      : undefined;
  return {
    ...(otherClient && { otherClient }),
    ...(hostedClients && { hostedClients }),
    ...(eligibility && { eligibility }),
    ...(introspect && { introspect }),
    ...(revisions && { revisions }),
  };
}
