// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// An owner credential for one connection of a source other than the cast's, through the kit's routes only, for a
// product whose owner credentials are limited to one source (and connection). The order is the one such a product
// needs: the owner's own credential names the cast's source, so it can mint a credential for another source but not
// register a connection there. So the suite first mints a credential for the connection (`ownerTokenMint`, with the
// owner's credential), then registers the connection with that credential (`instanceRegister`). Writes and reads of
// that source then go under the minted credential.

import { callRoute, type RouteContext, type RouteTemplate, type TemplateValues } from "../kit/route-template.ts";

const accepted = (status: number) => status >= 200 && status < 300;

export type SourceCredential =
  | { readonly token: string }
  | {
      readonly refused: {
        readonly step: "mint" | "register";
        readonly status: number;
        readonly body: unknown;
        readonly method: string;
      };
    };

/**
 * Mint an owner credential for the connection named in `values` (`instance`, `instanceId`), then register that
 * connection with it. A registration the product answers 409 (the connection is there already) is accepted.
 */
export async function sourceCredential(
  routes: { readonly instanceRegister: RouteTemplate; readonly ownerTokenMint: RouteTemplate },
  values: TemplateValues,
  context: RouteContext
): Promise<SourceCredential> {
  const minted = await callRoute(routes.ownerTokenMint, values, context);
  const token = minted.returned.token;
  if (!(accepted(minted.reply.status) && typeof token === "string" && token !== "")) {
    return { refused: { step: "mint", status: minted.reply.status, body: minted.reply.json, method: routes.ownerTokenMint.method } };
  }
  const writer: RouteContext = { ...context, credentials: { ...context.credentials, owner: token } };
  const registered = await callRoute(routes.instanceRegister, values, writer);
  if (!accepted(registered.reply.status) && registered.reply.status !== 409) {
    return {
      refused: { step: "register", status: registered.reply.status, body: registered.reply.json, method: routes.instanceRegister.method },
    };
  }
  return { token };
}
