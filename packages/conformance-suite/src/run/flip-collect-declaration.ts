// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The published source declaration a collection run is judged against (contract sections 4.10 and 8.2). The suite fetches
// the subject itself under the intake fetch rules (section 7.2): https only, no credential or cookie, an address that
// resolves to a loopback, private or link-local network is refused (each redirect hop too, at most three), 10 s, 10 MiB.
// A registry that asks for a bearer token is answered with an anonymous one; the token is never sent to another host.
// The bytes must hash to the digest the kit names, or nothing is read from them.

import { createHash } from "node:crypto";
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { isNonPublicAddress } from "./flip-decl-anchors.ts";

type Json = Record<string, unknown>;
const obj = (value: unknown): Json => (value && typeof value === "object" && !Array.isArray(value) ? (value as Json) : {});
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

const LIMIT_BYTES = 10 * 1024 * 1024;
const TIMEOUT_MS = 10_000;

export interface DeclaredStream {
  readonly name: string;
  readonly primaryKey: readonly string[];
  /** The names under the stream schema's `properties`. */
  readonly properties: readonly string[];
}

export interface FetchedDeclaration {
  readonly bytes: Buffer;
  readonly streams: readonly DeclaredStream[];
}

async function guarded(url: string, headers: Record<string, string>, hops = 0): Promise<Response> {
  const parsed = new URL(url);
  if (parsed.protocol !== "https:" || parsed.username !== "" || parsed.password !== "") {
    throw new Error("not a plain https address");
  }
  const host = parsed.hostname.replace(/^\[|\]$/gu, "");
  const addresses = isIP(host) ? [{ address: host }] : await lookup(host, { all: true });
  if (addresses.length === 0 || addresses.some(({ address }) => isNonPublicAddress(address))) {
    throw new Error("the address is not public");
  }
  const reply = await fetch(url, { headers, redirect: "manual", credentials: "omit", signal: AbortSignal.timeout(TIMEOUT_MS) });
  const next = reply.headers.get("location");
  if (reply.status >= 300 && reply.status < 400 && next) {
    if (hops >= 3) {
      throw new Error("too many redirects");
    }
    const target = new URL(next, url);
    // A token for the registry goes nowhere else.
    const { authorization: _dropped, ...rest } = headers;
    return guarded(target.href, target.origin === parsed.origin ? headers : rest, hops + 1);
  }
  return reply;
}

async function readBody(reply: Response): Promise<Buffer> {
  const length = Number(reply.headers.get("content-length") ?? 0);
  if (length > LIMIT_BYTES) {
    throw new Error("the answer is too large");
  }
  const bytes = Buffer.from(await reply.arrayBuffer());
  if (bytes.length > LIMIT_BYTES) {
    throw new Error("the answer is too large");
  }
  return bytes;
}

async function fetchBytes(url: string): Promise<Buffer> {
  let reply = await guarded(url, {});
  if (reply.status === 401) {
    const challenge = /^Bearer\s+(.*)$/iu.exec(reply.headers.get("www-authenticate") ?? "")?.[1] ?? "";
    const field = (name: string) => new RegExp(`${name}="([^"]*)"`, "u").exec(challenge)?.[1];
    const realm = field("realm");
    if (realm === undefined) {
      throw new Error("the registry asked for a credential the suite does not hold");
    }
    const tokenUrl = new URL(realm);
    for (const key of ["service", "scope"] as const) {
      const value = field(key);
      if (value !== undefined) {
        tokenUrl.searchParams.set(key, value);
      }
    }
    const token = obj(await (await guarded(tokenUrl.href, {})).json().catch(() => undefined));
    const bearer = typeof token.token === "string" ? token.token : typeof token.access_token === "string" ? token.access_token : undefined;
    if (bearer === undefined) {
      throw new Error("the registry gave no anonymous token");
    }
    reply = await guarded(url, { authorization: `Bearer ${bearer}` });
  }
  if (reply.status !== 200) {
    throw new Error(`the address answered ${reply.status}`);
  }
  return readBody(reply);
}

/** The streams a SourceDeclaration (Core section 5) names, with each primary key and the properties of its schema. */
export function declaredStreams(declaration: unknown): DeclaredStream[] {
  return list(obj(declaration).streams)
    .map(obj)
    .flatMap((stream) =>
      typeof stream.name === "string"
        ? [
            {
              name: stream.name,
              primaryKey: list(stream.primary_key).filter((part): part is string => typeof part === "string"),
              properties: Object.keys(obj(obj(stream.schema).properties)),
            },
          ]
        : []
    );
}

/** Fetch one `source-declaration` subject and check its digest. Never throws: the answer is the declaration or a reason. */
export async function fetchSourceDeclaration(subject: Json): Promise<FetchedDeclaration | { readonly problem: string }> {
  const url = typeof subject.url === "string" ? subject.url : "";
  const wanted = typeof subject.digest === "string" ? subject.digest : "";
  try {
    const bytes = await fetchBytes(url);
    const got = `sha256:${createHash("sha256").update(bytes).digest("hex")}`;
    if (got !== wanted) {
      return { problem: `the declaration at ${url} hashes to ${got}, not the digest the kit names` };
    }
    const streams = declaredStreams(JSON.parse(bytes.toString("utf8")));
    return streams.length === 0 ? { problem: "the declaration names no stream" } : { bytes, streams };
  } catch (error) {
    return { problem: `the declaration could not be read: ${(error as Error).message}` };
  }
}
