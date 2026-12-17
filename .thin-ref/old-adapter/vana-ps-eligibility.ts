// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The authorization family's `controls.setEligibility`, made from the owner's real connections.
//
// The server decides whether an owner has an instance to authorize from the connections registered for a
// source: `GET /pdpp/connections` lists them, `DELETE /pdpp/connections/{id}` removes one and erases its records,
// `PUT /pdpp/connections/{id}` registers one. This control only calls those owner routes, with the owner token
// scoped to the selection fixture's source. It never answers a case in the product's place.
//
//   eligible     the source has a live connection holding the seeded fixture. When the source has none, a new
//                connection is registered and the fixture is seeded again through the ordinary ingest route.
//   no-instance  every connection of the source is deleted. The server retires a deleted id for good, so this
//                state is left by registering a new connection, whose handle differs from the first one.
//
// The other states are not made here. The server lists one set of connections for the whole source
// (packages/server/src/pdpp/records-bootstrap.ts:543-546, `eligibleFor` ignores the stream), so no owner route
// makes one stream of a source ineligible while another stays eligible; and no owner route changes the
// declaration an owner has privately accepted. Those states stop the case naming the control, as before.

import type { AuthorizationControls } from "@pdpp/conformance-suite";
import { adapterStep, SELECTION_FIXTURE as FIXTURE, ProductAnswer, stop } from "@pdpp/conformance-suite";
import { connectorOf } from "./vana-ps-owner.ts";

type Fetch = typeof fetch;
type Json = Record<string, unknown>;

export interface EligibilityConfig {
  readonly baseUrl: string;
  readonly http: Fetch;
  /** The owner token for one source, minted fresh at each use: a token never outlives the connections it saw. */
  readonly ownerBearer: (source: string) => Promise<string>;
  /** Seed the fixture again in the source's one connection, through the ordinary routes. */
  readonly reseed: () => Promise<void>;
}

const object = (value: unknown): Json =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Json) : {};

const connectionId = (): string => `conn_${crypto.randomUUID()}`;

const NOT_MADE: Readonly<Record<string, string>> = {
  "optional-ineligible":
    "A per-stream eligibility change. The server lists the same connections for every stream of a source, so no owner route makes one stream ineligible while the others stay eligible",
  "declaration-acceptance":
    "A change to the declaration the owner privately accepted. No owner route changes it; the owner routes change connections only",
  "temporal-capability":
    "A change to the declaration the owner privately accepted. No owner route changes it; the owner routes change connections only",
  "view-availability":
    "A change to the declaration the owner privately accepted. No owner route changes it; the owner routes change connections only",
};

export function vanaEligibility(config: EligibilityConfig) {
  const base = config.baseUrl.replace(/\/$/u, "");
  const source = FIXTURE.source;

  const call = async (member: string, method: string, path: string, shown: string, body?: Json): Promise<Json> => {
    const owner = await config.ownerBearer(source);
    const url = `${base}${path}`;
    const request = { method, url: `${base}${shown}` };
    const response = await adapterStep(
      member,
      () =>
        config.http(url, {
          method,
          headers: { authorization: `Bearer ${owner}`, ...(body ? { "content-type": "application/json" } : {}) },
          ...(body ? { body: JSON.stringify(body) } : {}),
        }),
      { request }
    );
    const answer = object(await response.json().catch(() => undefined));
    if (!response.ok) {
      throw new ProductAnswer(member, { status: response.status, body: answer, request });
    }
    return answer;
  };

  const connections = async (): Promise<string[]> => {
    const query = `?source_id=${encodeURIComponent(source)}`;
    const listed = await call("eligibility.list", "GET", `/pdpp/connections${query}`, "/pdpp/connections");
    const rows = Array.isArray(listed.connections) ? listed.connections : [];
    return rows.flatMap((row) => {
      const id = object(row).connection_id;
      return typeof id === "string" ? [id] : [];
    });
  };

  // True from the first deletion until a connection holding the fixture is back.
  let removed = false;
  // The connection `setSecondInstance` registered, removed again before the next case.
  let second: string | undefined;

  /**
   * A second eligible instance of the fixture source: one more connection registered through the owner route. The server
   * lists every connection of a source as an eligible instance of each of its streams (records-bootstrap.ts
   * `connectionInventory`), so the owner then holds two. Answers the source's connection ids, read back from the owner's
   * own connection list, which is not the consent review.
   */
  const setSecondInstance = async (): Promise<readonly string[]> => {
    if (second === undefined) {
      const id = connectionId();
      await call("eligibility.register-second", "PUT", `/pdpp/connections/${id}`, "/pdpp/connections/{connection}", {
        source_id: source,
        method_id: connectorOf(source),
        label: "Second instance",
      });
      second = id;
    }
    return await connections();
  };

  const setEligibility: NonNullable<AuthorizationControls["setEligibility"]> = async (value) => {
    if (value === "eligible") {
      if ((await connections()).length > 0) {
        removed = false;
        return;
      }
      await call(
        "eligibility.register",
        "PUT",
        `/pdpp/connections/${connectionId()}`,
        "/pdpp/connections/{connection}",
        { source_id: source, method_id: connectorOf(source), label: "" }
      );
      await config.reseed();
      removed = false;
      return;
    }
    if (value === "no-instance") {
      removed = true;
      for (const id of await connections()) {
        // biome-ignore lint/performance/noAwaitInLoops: one deletion at a time keeps the store's order stable
        await call(
          "eligibility.delete",
          "DELETE",
          `/pdpp/connections/${encodeURIComponent(id)}`,
          "/pdpp/connections/{connection}"
        );
      }
      return;
    }
    throw stop.control(
      "controls.setEligibility",
      `${NOT_MADE[value] ?? `The owner eligibility state ${value}`} (${value})`
    );
  };

  return {
    controls: { setEligibility, setSecondInstance },
    /**
     * Bring back the eligible owner after a case left the source without a connection, and remove a second instance a
     * case registered; otherwise nothing is called.
     */
    restore: async () => {
      if (second !== undefined) {
        const id = second;
        second = undefined;
        if ((await connections()).includes(id)) {
          await call("eligibility.delete-second", "DELETE", `/pdpp/connections/${encodeURIComponent(id)}`, "/pdpp/connections/{connection}");
        }
      }
      if (removed) {
        await setEligibility("eligible");
      }
    },
  } as const;
}
