// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The introspection facet for the resources family (lane b6). A cooperating authorization server would change what its
// introspection answers for one bearer. This server has no such control, but it does have the ordinary way a bearer
// becomes inactive: the client's own RFC 7009 revocation (POST /pdpp/v1/token/revoke). That route also answers 200
// for a token it did not revoke (unknown, or another client's), so its status proves nothing. `answer(token,
// "inactive")` therefore revokes and then reads the server's own introspection route (POST /pdpp/v1/introspect, owner
// bearer) and reports inactivity only when that answer is 200 with `active: false`. With no owner bearer, or an
// introspection answer that is not a decodable active/inactive result, nothing is revoked or the case is Not verified
// (`stop.control`); the kit never reports inactivity it did not observe.
//
// What a pass then shows: the co-located resource server, which reads live token state on every call (the
// `resolveToken` path in packages/core/src/ports/pdpp-auth.ts:171, used by packages/server/src/api-auth.ts:169),
// refuses a revoked bearer. It does not show how a separated resource server handles an `active: false` answer from
// a separate authorization server: that introspection is owner-token only, so the kit does not claim it.
//
// `advance(seconds)` waits that long in real time (at most REAL_WAIT_LIMIT_SECONDS); a longer advance stops. The
// product's clock is never set or moved.
// On the measured server `calls` and `requests` are not supplied: the resource server's lookups of the introspection
// route are not observable through its routes. Revoking ends the token's grant, so a case that calls `inactive` must
// treat it as its last step with that bearer.
//
// On a throwaway server (`observe`), the kit watches the server through the recording proxy that fronts it. That server
// resolves a bearer in its own process on every request (it keeps no cache), so it makes no introspection request to
// anyone: `calls` is empty because nothing but the kit's own requests reaches the introspection route. `requests` lists
// each protected read the proxy saw: when it arrived on the kit's clock, the path, and the status the server answered.
// Straight after the server answered, and before the proxy passes the answer on, the kit asks the server's own
// introspection route about that bearer, and records its answer as the local authorization of that request. The throwaway
// server is started with a 100 s access-token lifetime (the server's own setting, its smallest is 60 s), so:
//  - "exp-absent" is a premise the kit checks, not one it makes: the bearer must be active with an exp more than 65 s
//    away (or none), so that only the 60-second bound can decide;
//  - "exp-soon" is made by waiting, in real time, until the bearer's own exp is about 12 s away.
// Neither changes what the server answers.
//
// Stored-state answers (throwaway server only, isolated control). Core 1957, 2006 and 2010 let a co-located RS resolve the
// context through a local equivalent, and this server's local equivalent reads its own stored authorization state. The
// server's own AS never writes a context that breaks a Core rule, so for `kind-unknown`, `kind-case`, `floor-not-granted`, the four
// malformed or absent floors (`floor-not-array`, `floor-absent`, `floor-non-string`, `floor-duplicate`),
// `floor-emptied`, `declaration-revision` and `grant-major` the operator stops the throwaway server, changes the stored record of the grant the bearer was issued
// with (a token kind or a grant document of a writer this build does not know), reads the file back, and starts the
// server again. The grant and its bearer come from the ordinary routes; the kit never creates a grant, never edits a
// response and never judges the read that follows. Every other change still stops with a typed reason.

import type { PdppResponse, ResourceGrant, ResourceIntrospectionFacet, ResourceProtectedRequest, StoredChange } from "@pdpp/conformance-suite";
import { pdppRequest, stop } from "@pdpp/conformance-suite";
import type { DisposableHandle } from "./vana-ps-operator-log.ts";
import { editStoredGrant, readStoredGrantDocument, withVersion, type GrantDocumentEdit } from "./vana-ps-stored-grant.ts";
import { setStoredKindOfToken, setStoredTokenKind } from "./vana-ps-stored-token.ts";
import { digestOf } from "./vana-ps-token-storage.ts";

const FORM = { "content-type": "application/x-www-form-urlencoded" } as const;

/** The longest advance the kit waits out in real time. */
export const REAL_WAIT_LIMIT_SECONDS = 120;

/** An "exp-absent" bearer must expire later than this many seconds after the read, so the 60-second bound alone decides. */
const EXP_ABSENT_MIN_SECONDS = 65;
/** An "exp-soon" bearer is waited on until its exp is this many seconds away. */
const EXP_SOON_SECONDS = 12;

const bearerOf = (raw: readonly string[]): string | undefined => {
  for (let i = 0; i + 1 < raw.length; i += 2) {
    if (raw[i]?.toLowerCase() === "authorization") {
      const value = raw[i + 1] ?? "";
      return value.toLowerCase().startsWith("bearer ") ? value.slice(7) : undefined;
    }
  }
  return undefined;
};

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

export function vanaResourceIntrospection(
  base: string,
  clientId: string,
  http: typeof fetch,
  /** An owner bearer for the introspection route, or undefined when the server gave none. */
  ownerBearer: () => Promise<string | undefined>,
  /** Set only on a throwaway server: the recording proxy in front of it. */
  observe?: Pick<DisposableHandle, "proxy" | "restart" | "outbound">
): ResourceIntrospectionFacet {
  const introspect = (token: string, owner: string): Promise<PdppResponse> =>
    pdppRequest(base, "/pdpp/v1/introspect", {
      method: "POST",
      token: owner,
      headers: FORM,
      body: new URLSearchParams({ token }).toString(),
      fetch: http,
    });
  const activeOf = (reply: PdppResponse): boolean | undefined => {
    const body = reply.json;
    const active = reply.status === 200 && typeof body === "object" && body !== null
      ? (body as Record<string, unknown>).active
      : undefined;
    return typeof active === "boolean" ? active : undefined;
  };
  /** The server's own introspection of `token`: whether it is active and how many seconds remain to its exp. */
  const resolve = async (token: string, owner: string): Promise<{ active: boolean | undefined; expiresIn?: number }> => {
    const reply = await introspect(token, owner);
    const exp = reply.status === 200 && typeof reply.json === "object" && reply.json !== null
      ? (reply.json as Record<string, unknown>).exp
      : undefined;
    return {
      active: activeOf(reply),
      ...(typeof exp === "number" && Number.isFinite(exp) ? { expiresIn: exp - Date.now() / 1000 } : {}),
    };
  };
  const revokeToken = async (token: string): Promise<void> => {
    const owner = await ownerBearer();
    // The bearer must be active before revocation, or a no-op revoke would look like a revocation.
    if (owner === undefined || (await resolve(token, owner)).active !== true) {
      throw stop.control(
        "resources.introspection.answer.inactive",
        "An owner bearer the server's introspection route accepts, and a token it reports active, to observe the answer after revocation"
      );
    }
    const reply: PdppResponse = await pdppRequest(base, "/pdpp/v1/token/revoke", {
      method: "POST",
      headers: FORM,
      body: new URLSearchParams({ token, token_type_hint: "access_token", client_id: clientId }).toString(),
      fetch: http,
    });
    if (reply.status !== 200) {
      throw stop.control(
        "resources.introspection.answer.inactive",
        `The server's token revocation answered HTTP ${reply.status}, so the grant was not made inactive`
      );
    }
    // A 200 from revocation is not proof (it answers 200 for a token it did not revoke): observe the server.
    if ((await resolve(token, owner)).active !== false) {
      throw stop.control(
        "resources.introspection.answer.inactive",
        "Revocation that makes the server's own introspection answer active:false for this token"
      );
    }
  };

  // Protected reads seen through the proxy, with what the server's introspection said of the bearer right after the
  // server answered. `requests()` arms the proxy for the next protected read, so a read's entry is complete before the
  // client sees its answer.
  const seen: ResourceProtectedRequest[] = [];
  let armed: { readonly disarm: () => void } | undefined;
  let next = 0;
  const arm = (): void => {
    if (!observe) return;
    armed?.disarm();
    let pending: { path: string; bearer: string; at: number } | undefined;
    armed = observe.proxy.afterNextAnswer(
      (request) => {
        const path = request.path.split("?", 1)[0] ?? "";
        const bearer = bearerOf(request.forwardedHeaders);
        const protectedRead = request.method === "GET" && path.startsWith("/v1/streams/") && bearer !== undefined;
        pending = protectedRead ? { path, bearer, at: Date.now() / 1000 } : undefined;
        return protectedRead;
      },
      async (answer) => {
        const read = pending;
        if (read) {
          const owner = await ownerBearer().catch(() => undefined);
          const local = owner === undefined ? undefined : await resolve(read.bearer, owner).catch(() => undefined);
          seen.push({
            at: read.at,
            inbound: (next += 1),
            path: read.path,
            status: answer.status,
            ...(local?.active === undefined
              ? {}
              : { localAuthorization: { active: local.active, ...(local.expiresIn === undefined ? {} : { expiresIn: local.expiresIn }) } }),
          });
        }
        return "relay";
      }
    );
  };

  /** The grant a bearer was issued with, as the server's own introspection names it. */
  const grantIdOf = async (token: string, change: string): Promise<string> => {
    const owner = await ownerBearer();
    const reply = owner === undefined ? undefined : await introspect(token, owner);
    const body = reply?.status === 200 && typeof reply.json === "object" && reply.json !== null ? (reply.json as Record<string, unknown>) : {};
    if (body.active !== true || body.pdpp_token_kind !== "client" || typeof body.grant_id !== "string") {
      throw stop.control(
        `resources.introspection.answer.${change}`,
        "A client bearer the server's own introspection reports active, with the grant it was issued under"
      );
    }
    return body.grant_id;
  };
  /** Change the stored record of the bearer's grant while the throwaway server is stopped; the file is read back. */
  const changeStored = async (token: string, change: string, whileStopped: (stateDir: string, grantId: string) => void): Promise<void> => {
    if (!observe) {
      throw stop.control(
        `resources.introspection.answer.${change}`,
        "A throwaway server whose stored authorization state the operator may change from outside while it is stopped"
      );
    }
    const grantId = await grantIdOf(token, change);
    await observe.restart(async (stateDir) => whileStopped(stateDir, grantId));
  };
  /** Returns the stored StreamGrants before and after the change, each read from the file. */
  const grantEdit = (change: string, edit: GrantDocumentEdit, readsBack: (grant: Record<string, unknown>) => boolean) =>
    async (token: string): Promise<StoredChange> => {
      let stored: StoredChange | undefined;
      await changeStored(token, change, (stateDir, grantId) => {
        const before = readStoredGrantDocument(stateDir, grantId).streams;
        editStoredGrant(stateDir, grantId, edit, "sealed");
        const document = readStoredGrantDocument(stateDir, grantId);
        if (!readsBack(document)) throw new Error("The stored grant did not read back as written");
        stored = { before, after: document.streams };
      });
      if (!stored) throw new Error("The stopped server's store was not changed");
      return stored;
    };
  /**
   * The kind the server's own introspection names for a bearer, with the grant when it has one: an owner bearer has none, and
   * is found in the stored tokens by its digest instead.
   */
  const introspectedKind = async (token: string, change: string): Promise<{ kind: "client" | "owner"; grantId?: string }> => {
    const owner = await ownerBearer();
    const reply = owner === undefined ? undefined : await introspect(token, owner);
    const body = reply?.status === 200 && typeof reply.json === "object" && reply.json !== null ? (reply.json as Record<string, unknown>) : {};
    if (body.active === true && body.pdpp_token_kind === "owner") return { kind: "owner" };
    if (body.active === true && body.pdpp_token_kind === "client" && typeof body.grant_id === "string") {
      return { kind: "client", grantId: body.grant_id };
    }
    throw stop.control(
      `resources.introspection.answer.${change}`,
      "A bearer the server's own introspection reports active as an owner token, or as a client token with the grant it was issued under"
    );
  };
  const tokenKind = (change: string, kind: string) => async (token: string) => {
    if (!observe) {
      throw stop.control(
        `resources.introspection.answer.${change}`,
        "A throwaway server whose stored authorization state the operator may change from outside while it is stopped"
      );
    }
    const named = await introspectedKind(token, change);
    await observe.restart(async (stateDir) => {
      if (named.grantId !== undefined) {
        const stored = setStoredTokenKind(stateDir, named.grantId, kind);
        if (stored.kinds.some((value) => value !== kind)) throw new Error("The stored token kind did not read back as written");
        return;
      }
      if (setStoredKindOfToken(stateDir, digestOf(token), kind) !== kind) {
        throw new Error("The stored token kind did not read back as written");
      }
    });
  };
  const UNGRANTED_FIELD = "fixture_field_the_grant_does_not_list";
  /** One malformed `required_fields` on the named StreamGrant (every StreamGrant when none is named), read back as written. */
  const floorEdit =
    (
      change: string,
      stream: string | undefined,
      floorOf: (floor: unknown[], fields: unknown[]) => unknown,
      readsBack: (value: unknown) => boolean
    ) =>
    (token: string) => {
      const affected = (entry: Record<string, unknown>) => stream === undefined || entry.name === stream;
      return grantEdit(
        change,
        (document) => ({
          ...document,
          streams: (document.streams as Record<string, unknown>[]).map((entry) => {
            if (!affected(entry)) return entry;
            const { required_fields: floor, ...rest } = entry;
            const next = floorOf(Array.isArray(floor) ? floor : [], Array.isArray(entry.fields) ? entry.fields : []);
            return next === undefined ? rest : { ...rest, required_fields: next };
          }),
        }),
        (document) => {
          const streams = (document.streams as Record<string, unknown>[]).filter(affected);
          return streams.length > 0 && streams.every((entry) => readsBack(entry.required_fields));
        }
      )(token);
    };
  const storedAnswers: Readonly<Record<string, (token: string, selector?: string) => Promise<void | StoredChange>>> = {
    "kind-unknown": tokenKind("kind-unknown", "https://fixture.invalid/unrecognized-kind"),
    "kind-case": tokenKind("kind-case", "Client"),
    // A grant whose frozen floor is an empty list (Core AS item 51: "an empty list for an empty floor") is a valid document. The
    // current declaration still names a floor, so only a resource server that takes the floor from the grant serves less than it.
    "floor-emptied": grantEdit(
      "floor-emptied",
      (document) => ({
        ...document,
        streams: (document.streams as Record<string, unknown>[]).map((stream) => ({ ...stream, required_fields: [] })),
      }),
      (document) =>
        (document.streams as Record<string, unknown>[]).every(
          (stream) => Array.isArray(stream.required_fields) && stream.required_fields.length === 0
        )
    ),
    "floor-not-granted": grantEdit(
      "floor-not-granted",
      (document) => ({
        ...document,
        streams: (document.streams as Record<string, unknown>[]).map((stream) => ({
          ...stream,
          required_fields: [...(Array.isArray(stream.required_fields) ? (stream.required_fields as unknown[]) : []), UNGRANTED_FIELD],
        })),
      }),
      (document) =>
        (document.streams as Record<string, unknown>[]).every(
          (stream) => Array.isArray(stream.required_fields) && stream.required_fields.includes(UNGRANTED_FIELD) && !(stream.fields as unknown[]).includes(UNGRANTED_FIELD)
        )
    ),
    // Core 2010-2012: a StreamGrant whose `required_fields` is not an array of unique strings, or is absent, is refused 403
    // `grant_invalid`. The product's own AS never writes one, so the stored grant is sealed as another writer would leave it.
    "floor-not-array": floorEdit("floor-not-array", undefined, (floor) => (floor[0] ?? "id"), (value) => typeof value === "string"),
    // With a named stream only that StreamGrant loses the member and the others keep theirs: a current-shape grant missing
    // required_fields (Core 2010-2012). With none, every StreamGrant loses it: the pre-lock shape (Core 1477, 8.L2419a).
    "floor-absent": (token, selector) =>
      floorEdit("floor-absent", selector, () => undefined, (value) => value === undefined)(token),
    "floor-non-string": (token, selector) =>
      floorEdit("floor-non-string", selector, (floor) => [...floor, 1], (value) => Array.isArray(value) && value.includes(1))(token),
    "floor-duplicate": (token, selector) =>
      floorEdit(
        "floor-duplicate",
        selector,
        (floor, fields) => [...floor, floor[0] ?? fields[0] ?? "id"],
        (value) => Array.isArray(value) && new Set(value).size < value.length
      )(token),
  };
  // The declaration revision the grant froze is opaque to the resource server (Core 1469): only the stored value changes.
  const declarationRevision = (token: string, selector?: string) => {
    const version = selector ?? "9000.1.0";
    return grantEdit(
      "declaration-revision",
      (document) => ({ ...document, source_declaration: { ...(document.source_declaration as Record<string, unknown>), version } }),
      (document) => (document.source_declaration as Record<string, unknown> | undefined)?.version === version
    )(token);
  };
  const grantMajor = (token: string, selector?: string) => {
    const version = selector ?? "9000.1.0";
    return grantEdit("grant-major", withVersion(version), (document) => document.version === version)(token);
  };

  return {
    // A throwaway server's answers are its own stored state, resolved in its process: there is no RS-to-AS call to capture.
    ...(observe ? { localEquivalent: true as const } : {}),
    ...(observe?.outbound ? { outbound: observe.outbound } : {}),
    // The kit never moves the product's clock. It lets the time pass instead: a short advance waits that many
    // seconds of real time, so the resource server's own clock has moved at least that far when it returns.
    advance: async (seconds) => {
      if (!(Number.isFinite(seconds) && seconds >= 0 && seconds <= REAL_WAIT_LIMIT_SECONDS)) {
        throw stop.control(
          "resources.introspection.advance",
          `A real-time wait of ${seconds} seconds; the kit waits at most ${REAL_WAIT_LIMIT_SECONDS} seconds and never moves the product's clock`,
        );
      }
      await new Promise((resolve) => setTimeout(resolve, Math.ceil(seconds * 1000)));
    },
    answer: async (token, change, selector) => {
      if (change === "exp-absent" || change === "exp-soon") {
        if (!observe) {
          throw stop.control(
            `resources.introspection.answer.${change}`,
            "A cooperating authorization server control for an introspection answer this server gives only for a token it holds"
          );
        }
        const owner = await ownerBearer();
        if (owner === undefined) {
          throw stop.control(`resources.introspection.answer.${change}`, "An owner bearer the server's introspection route accepts");
        }
        let now = await resolve(token, owner);
        if (now.active !== true) {
          throw stop.control(`resources.introspection.answer.${change}`, "A bearer the server's own introspection reports active");
        }
        if (change === "exp-absent") {
          if (now.expiresIn !== undefined && now.expiresIn <= EXP_ABSENT_MIN_SECONDS) {
            throw stop.control(
              "resources.introspection.answer.exp-absent",
              `A bearer with no exp, or one more than ${EXP_ABSENT_MIN_SECONDS} s away, so that only the 60-second bound decides`
            );
          }
          return undefined;
        }
        if (now.expiresIn === undefined) {
          throw stop.control("resources.introspection.answer.exp-soon", "A bearer whose introspection names an exp to wait for");
        }
        const wait = now.expiresIn - EXP_SOON_SECONDS;
        if (wait > REAL_WAIT_LIMIT_SECONDS) {
          throw stop.control(
            "resources.introspection.answer.exp-soon",
            `A bearer whose exp is at most ${REAL_WAIT_LIMIT_SECONDS + EXP_SOON_SECONDS} s away; the kit waits at most ${REAL_WAIT_LIMIT_SECONDS} s and never moves the product's clock`
          );
        }
        if (wait > 0) await sleep(Math.ceil(wait * 1000));
        now = await resolve(token, owner);
        if (now.active !== true || now.expiresIn === undefined || now.expiresIn <= 2 || now.expiresIn > EXP_SOON_SECONDS + 8) {
          throw stop.control(
            "resources.introspection.answer.exp-soon",
            "A bearer the server's own introspection still reports active with an exp a few seconds away"
          );
        }
        return undefined;
      }
      const stored =
        change === "grant-major" ? grantMajor : change === "declaration-revision" ? declarationRevision : storedAnswers[change];
      if (stored) return (await stored(token, selector)) ?? undefined;
      if (change !== "inactive") {
        throw stop.control(
          `resources.introspection.answer.${change}`,
          "A cooperating authorization server control for an introspection answer this server gives only for a token it holds"
        );
      }
      await revokeToken(token);
      return undefined;
    },
    // The ordinary RFC 7009 revocation, checked against the server's own introspection (see `answer`).
    revoke: (grant: ResourceGrant) => revokeToken(grant.token),
    calls: () => {
      if (observe) return [];
      throw stop.control(
        "resources.introspection.calls",
        "The resource server's lookups of the introspection route, which its routes do not expose"
      );
    },
    requests: () => {
      if (!observe) {
        throw stop.control(
          "resources.introspection.requests",
          "The protected requests the resource server served, which its routes do not expose"
        );
      }
      arm();
      return [...seen];
    },
  };
}
