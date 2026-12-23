// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The published documents the suite reads, fetched once before intake (contract sections 7.2 and 8.2) and handed to
// intake and the executor, so every reader sees the same bytes. The fetch rules: https only, no credential or cookie,
// an address that resolves to a loopback, private or link-local network is refused (each redirect hop too, at most
// three), 10 s, 10 MiB. A registry that asks for a bearer token is answered with an anonymous one; the token is never
// sent to another host. The bytes must hash to the digest the kit names, or nothing is read from them.
//
// Only the kinds a reader exists for are fetched: `source-declaration` (the collect executor, section 4.10) and
// `conformance-report` (intake, section 3.5). A `served` subject is read from a running instance, never here.

import { createHash } from "node:crypto";
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { isNonPublicAddress } from "./flip-decl-anchors.ts";

type Json = Record<string, unknown>;
const obj = (value: unknown): Json => (value && typeof value === "object" && !Array.isArray(value) ? (value as Json) : {});
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

const LIMIT_BYTES = 10 * 1024 * 1024;
const TIMEOUT_MS = 10_000;
const READ_KINDS = new Set(["source-declaration", "conformance-report"]);

/** One fetched subject: its digest-checked bytes, or why there are none. */
export type FetchedSubject = { readonly bytes: Buffer } | { readonly problem: string };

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

/** Fetch each published subject of a kind the suite reads and check its digest. Never throws: each answer is bytes or a reason. */
export async function fetchSubjects(parameters: unknown): Promise<ReadonlyMap<string, FetchedSubject>> {
  const fetched = new Map<string, FetchedSubject>();
  for (const subject of list(obj(parameters).subjects).map(obj)) {
    if (subject.origin !== "published" || !READ_KINDS.has(String(subject.kind)) || typeof subject.name !== "string") {
      continue;
    }
    const url = typeof subject.url === "string" ? subject.url : "";
    try {
      const bytes = await fetchBytes(url);
      const got = `sha256:${createHash("sha256").update(bytes).digest("hex")}`;
      fetched.set(subject.name, got === subject.digest ? { bytes } : { problem: `the document at ${url} hashes to ${got}, not the digest the kit names` });
    } catch (error) {
      fetched.set(subject.name, { problem: `the document at ${url} could not be read: ${(error as Error).message}` });
    }
  }
  return fetched;
}
