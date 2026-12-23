// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// An owner credential for one connection of a source other than the cast's, through the kit's routes only, for a
// product whose owner credentials are limited to one source (and connection). Which step goes first is the kit's
// declared choice (`connectionSetup`, adapter contract section 6.3), never trial: "register-first" (the default)
// registers the connection under the owner's credential, then mints a credential for it; "mint-first" mints first,
// then registers under the minted credential, for a product whose owner's credential names the cast's source so it
// can mint for another source but not register there. Writes and reads of that source then go under the minted
// credential.

import { sourceWideMint } from "../kit/kit-config.ts";
import { mappedText } from "../kit/reply-reading.ts";
import { callRoute, type RouteContext, type RouteTemplate, type TemplateValues } from "../kit/route-template.ts";

const accepted = (status: number) => status >= 200 && status < 300;

export type ConnectionSetup = "register-first" | "mint-first";

export type SourceCredential =
  | { readonly token: string }
  | {
      readonly refused: {
        readonly step: "mint" | "register";
        readonly status: number;
        readonly body: unknown;
        readonly method: string;
        /** The expanded route URL of the refused step. */
        readonly url: string;
      };
    };

/**
 * Register the connection named in `values` (`instance`, `instanceId`) and mint an owner credential for it, in the
 * order the kit declares. A registration the product answers 409 (the connection is there already) is accepted.
 * A mint the product answers 2xx with no usable token in the `returns` mapping is a kit fault, not a refusal.
 */
export async function sourceCredential(
  routes: { readonly instanceRegister: RouteTemplate; readonly ownerTokenMint: RouteTemplate },
  values: TemplateValues,
  context: RouteContext,
  setup: ConnectionSetup = "register-first",
  registrationValues: TemplateValues = values
): Promise<SourceCredential> {
  const register = async (writer: RouteContext) => {
    const registered = await callRoute(routes.instanceRegister, registrationValues, writer);
    return accepted(registered.reply.status) || registered.reply.status === 409
      ? undefined
      : {
          refused: {
            step: "register" as const,
            status: registered.reply.status,
            body: registered.reply.json,
            method: routes.instanceRegister.method,
            url: registered.url,
          },
        };
  };
  if (setup === "register-first") {
    const refused = await register(context);
    if (refused) return refused;
    return mintSourceCredential(routes.ownerTokenMint, values, context);
  }
  const minted = await mintSourceCredential(routes.ownerTokenMint, values, context);
  if ("refused" in minted) return minted;
  // No renew: a 401 on the minted token must not re-sign the owner and retry with the same minted token.
  const { renew: _renew, ...unrenewed } = context;
  const writer: RouteContext = { ...unrenewed, credentials: { ...context.credentials, owner: minted.token } };
  const refused = await register(writer);
  return refused ?? minted;
}

/**
 * The owner's credential for a source, for a step that names a grant or a token and needs no connection (an ending, a token
 * question). The mint that names the seeded connection is asked first when the values carry one; when the product refuses it
 * (the connection is not registered now), or the values name none, the mint for the source alone is asked.
 */
export async function mintSourceWideCredential(route: RouteTemplate, values: TemplateValues, context: RouteContext): Promise<SourceCredential> {
  const { instance, instanceId: _instanceId, ...sourceValues } = values;
  const first = instance === undefined ? undefined : await mintSourceCredential(route, values, context);
  return first && "token" in first ? first : mintSourceCredential(sourceWideMint(route), sourceValues, context);
}

/** Minting alone leaves the product's connection state unchanged. */
export async function mintSourceCredential(route: RouteTemplate, values: TemplateValues, context: RouteContext): Promise<SourceCredential> {
  const minted = await callRoute(route, values, context);
  if (!accepted(minted.reply.status)) {
    return {
      refused: { step: "mint", status: minted.reply.status, body: minted.reply.json, method: route.method, url: minted.url },
    };
  }
  return { token: mappedText(minted.returned, "token", "ownerTokenMint") };
}
