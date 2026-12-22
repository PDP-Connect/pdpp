// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Owner credentials a product mints per source and connection, for a product whose own owner credential is proof of
// the owner only and reads or writes no records (the kit declares `ownerTokenMint` and `instanceRegister`, adapter
// contract section 6.3). The suite's records of one source are then written under a credential minted for their
// connection, and read under one minted for the whole source. Minted credentials expire, so each is minted again once
// it is older than FRESH_MS. A kit without those routes gets none: the owner's own credential reads and writes.

import { kitFault, type RouteContext, type TemplateValues } from "../kit/route-template.ts";
import type { KitRun } from "../kit/kit-config.ts";
import { ProductAnswer } from "../product-answer.ts";
import { describeCredentialState, refreshRunSecrets } from "../kit/run-secrets-refresh.ts";
import { textClass } from "../published-failure.ts";
import { mintSourceCredential, type SourceCredential, sourceCredential } from "./source-connection.ts";

/** Minted again after this long: well inside the shortest owner credential lifetime seen (15 minutes). */
const FRESH_MS = 8 * 60 * 1000;

/** Counts the times the product started again: a credential minted before one is dead, whatever its age. */
let restarts = 0;
export const noteProductRestarted = (): void => {
  restarts += 1;
};

export interface MintedOwner {
  /**
   * A credential minted for the whole source, which reads every connection of it, where the kit's mint route can leave
   * the connection out (`{instanceId?}`); otherwise the owner's own credential.
   */
  reader(): Promise<string>;
  /** The credential minted for one connection, which reads that connection's records only. */
  instanceReader(instance: string): Promise<string>;
  /** The route context that writes one connection's records: the owner's context with that connection's credential. */
  writer(instance: string): Promise<RouteContext>;
  /** A credential to end an existing connection, without registering it first. */
  mintOnlyWriter(instance: string): Promise<RouteContext>;
  /** Register the connection again, even when a write credential was minted for it earlier. */
  registerWriter(instance: string): Promise<RouteContext>;
}

function refusal(step: "mint" | "register", status: number, body: unknown, method: string, url: string, held?: string): Error {
  const what = step === "mint" ? "owner credential mint route" : "instance registration route";
  if (status === 401 || status === 403) {
    return kitFault("identities", `credential or session was refused by the ${what} (HTTP ${status} to ${method} ${url}${typeof body === "string" ? ` with ${textClass("a response body", body)}` : ""}${held ? `; ${held}` : ""}), so the product was not asked the question.`);
  }
  return new ProductAnswer("seed", { status, body, request: { method, url } });
}

/**
 * Undefined when the kit declares no mint and registration routes. `values` are the source's case values (`source`,
 * `sourceAlias` and the base values); a connection's handle is added per writer.
 */
export function mintedOwner(
  run: KitRun,
  context: RouteContext,
  values: TemplateValues,
  now: () => number = Date.now,
  registrationValues?: (instanceId: string) => TemplateValues
): MintedOwner | undefined {
  const { instanceRegister, ownerTokenMint } = run.parameters.routes ?? {};
  if (!(instanceRegister && ownerTokenMint)) return undefined;
  // A minted credential gets no renew: a 401 on it must not re-sign the owner and retry with the same minted token.
  const { renew: _renew, ...unrenewed } = context;
  const kept = new Map<string, { readonly at: number; readonly restarts: number; readonly value: Promise<string> }>();
  const fresh = (key: string, mint: () => Promise<string>): Promise<string> => {
    const held = kept.get(key);
    if (held && held.restarts === restarts && now() - held.at < FRESH_MS) return held.value;
    const value = mint();
    kept.set(key, { at: now(), restarts, value });
    // A failed mint is not kept: the next caller asks again.
    value.catch(() => kept.delete(key));
    return value;
  };
  // A mint route that names the connection without `?` mints only per connection: reads stay under the owner's own.
  const template = JSON.stringify(ownerTokenMint);
  const perConnectionOnly = /\{instance(Id)?\}/u.test(template);
  const instanceValues = (instance: string) => ({ ...values, instance, instanceId: instance });
  const tokenOf = async (ask: () => Promise<SourceCredential>) => {
    let credential = await ask();
    // A product that started again holds a new owner credential, which the run wrote to its context file: a refusal
    // is asked once more with the current value, as the owner-token route of the kit does.
    if ("refused" in credential && credential.refused.status === 401 && refreshRunSecrets(run, process.env.PDPP_RUN_CONTEXT).length > 0) {
      credential = await ask();
    }
    if ("refused" in credential) {
      const { step, status, body, method, url } = credential.refused;
      throw refusal(step, status, body, method, url, status === 401 ? describeCredentialState(run, process.env.PDPP_RUN_CONTEXT) : undefined);
    }
    return credential.token;
  };
  const register = (instance: string) =>
    tokenOf(() => sourceCredential(
      { instanceRegister, ownerTokenMint },
      instanceValues(instance),
      context,
      run.parameters.connectionSetup,
      registrationValues?.(instance)
    ));
  const instanceToken = (instance: string) => fresh(instance, () => register(instance));
  const writerWith = (owner: string): RouteContext => ({ ...unrenewed, credentials: { ...context.credentials, owner } });
  return {
    reader: () =>
      perConnectionOnly ? Promise.resolve(context.credentials.owner ?? "") : fresh("\u0000source", () => tokenOf(() => mintSourceCredential(ownerTokenMint, values, context))),
    instanceReader: instanceToken,
    writer: async (instance) => writerWith(await instanceToken(instance)),
    mintOnlyWriter: async (instance) => writerWith(await tokenOf(() => mintSourceCredential(ownerTokenMint, instanceValues(instance), context))),
    registerWriter: async (instance) => writerWith(await register(instance)),
  };
}
