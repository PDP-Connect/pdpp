// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The part of a product's `parameters.json` (adapter contract `pdpp-conformance-controls/2`) that the seed and the
// authorization journey read, with the run's private values resolved. The suite sends every request, reads every
// answer and judges. Nothing here answers a question for the product.

import type { PageTask } from "../browser/owner-pages.ts";
import type { Actor, RouteContext, RouteTemplate } from "./route-template.ts";

export interface KitIdentity {
  /** A `${NAME}` reference to a bearer the suite sends. */
  readonly credential?: string;
  readonly login?: string;
  /** A `${NAME}` reference to the secret a `sign-in` page task types. */
  readonly secret?: string;
  readonly signIn?: "route" | "page";
}

export interface KitClient {
  readonly clientId?: string;
  readonly name: "client" | "client2";
  readonly redirectUris?: readonly string[];
  readonly registration: "preregistered" | "route" | "metadata-document";
}

export interface KitParameters {
  /** `authorizationServerDiscovery`, and `ownerSignIn`: where an owner starts signing in, when the product's owner routes need a signed-in session. */
  readonly addresses?: Readonly<Record<string, string>>;
  readonly authorizationEntry?: {
    readonly flow: "authorization-code" | "pushed-authorization-request" | "device";
    readonly parameters?: Readonly<Record<string, string>>;
    readonly pkce?: boolean;
  };
  readonly clients?: readonly KitClient[];
  readonly identities?: Readonly<Partial<Record<"owner" | "secondOwner" | "appUser" | "operator", KitIdentity>>>;
  readonly ownerReadScope?: Readonly<Record<string, string>>;
  readonly pages?: readonly PageTask[];
  readonly routes?: Readonly<Record<string, RouteTemplate>>;
  readonly sourceAliases?: Readonly<Record<string, string>>;
}

/** The parameters, the product's own base addresses, and the private values (`${NAME}` by name) of one run. */
export interface KitRun {
  /** `as`, `rs`: the product's own discovery bases, as the launcher reported them. */
  readonly bases: Readonly<Record<string, string>>;
  /** Whether the product stores more than one instance of a source (declaration item `multi-instance`). */
  readonly multiInstance: boolean;
  readonly parameters: KitParameters;
  readonly secrets: Readonly<Record<string, string>>;
}

const REFERENCE = /^\$\{([A-Z][A-Z0-9_]*)\}$/u;

/** Resolve a credential reference against the run's private values. */
export function secretOf(reference: string | undefined, secrets: Readonly<Record<string, string>>): string | undefined {
  const name = reference === undefined ? undefined : REFERENCE.exec(reference)?.[1];
  return name === undefined ? undefined : secrets[name];
}

/** The credential each actor sends on a route, from `identities`. */
export function routeContext(run: KitRun, session?: RouteContext["session"]): RouteContext {
  const credentials: Partial<Record<Actor, string>> = {};
  for (const [actor, identity] of Object.entries(run.parameters.identities ?? {})) {
    const value = secretOf(identity.credential, run.secrets);
    if (value !== undefined) {
      credentials[actor as Actor] = value;
    }
  }
  return { credentials, secrets: run.secrets, ...(session && { session }) };
}

/** The value of every route placeholder that is not about a case: the product's own base addresses. */
export function baseValues(run: KitRun): Readonly<Record<string, string>> {
  return { ...run.bases };
}
