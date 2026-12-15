// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Anchors and pins of a version 3 kit (contract section 6.7), checked by the suite itself.
//
// An anchor ties a pin to something outside the kit: a git tag in a public repository (resolves to the product commit)
// or an OCI reference (resolves to a component's digest). `resolveAnchors` reads each anchor of the kit once, before
// intake, and hands intake the synchronous lookup `IntakeWorld.resolveAnchor` takes. A kit with no anchor prints C2; a
// kit whose anchors all resolved prints no C2; an anchor that cannot be read is absent from the lookup, which intake
// reads as "does not resolve to the pin" and refuses (never as a pass).
//
// Every read follows the intake fetch rules (section 7.2): https only, no credential or cookie, an address that resolves
// to a loopback, private or link-local network is refused (each redirect hop too, at most three), 10 s, 10 MiB.
// `pinnedCheckout` is the other half: the checkout the run reads the product's files from is the commit the kit pins.

import { execFile } from "node:child_process";
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { promisify } from "node:util";

const run = promisify(execFile);
type Json = Record<string, unknown>;
const obj = (value: unknown): Json => (value && typeof value === "object" && !Array.isArray(value) ? (value as Json) : {});
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

const LIMIT_BYTES = 10 * 1024 * 1024;
const TIMEOUT_MS = 10_000;

/** True for an address no public service has: loopback, private, link-local, unspecified, unique-local, multicast. */
export function isNonPublicAddress(address: string): boolean {
  if (isIP(address) === 4) {
    const [a = 0, b = 0] = address.split(".").map(Number);
    return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
  }
  const text = address.toLowerCase();
  if (text.startsWith("::ffff:")) return isNonPublicAddress(text.slice(7));
  return text === "::" || text === "::1" || /^f[cd]/u.test(text) || /^fe[89ab]/u.test(text) || text.startsWith("ff");
}

async function guarded(url: string, init: RequestInit, hops = 0): Promise<Response> {
  const parsed = new URL(url);
  if (parsed.protocol !== "https:" || parsed.username !== "" || parsed.password !== "") throw new Error("not a plain https address");
  const host = parsed.hostname.replace(/^\[|\]$/gu, "");
  const addresses = isIP(host) ? [{ address: host }] : await lookup(host, { all: true });
  if (addresses.length === 0 || addresses.some(({ address }) => isNonPublicAddress(address))) throw new Error("address is not public");
  const reply = await fetch(url, { ...init, redirect: "manual", credentials: "omit", signal: AbortSignal.timeout(TIMEOUT_MS) });
  const next = reply.headers.get("location");
  if (reply.status >= 300 && reply.status < 400 && next) {
    if (hops >= 3) throw new Error("too many redirects");
    return guarded(new URL(next, url).href, init, hops + 1);
  }
  const length = Number(reply.headers.get("content-length") ?? 0);
  if (length > LIMIT_BYTES) throw new Error("answer is too large");
  return reply;
}

/** The commit a git tag names: a peeled tag answers with the commit, a lightweight tag with itself. */
async function gitTag(repository: string, tag: string): Promise<string | undefined> {
  const url = new URL(repository);
  if (url.protocol !== "https:" || url.username !== "" || url.password !== "") return undefined;
  const { stdout } = await run("git", ["-c", "protocol.allow=never", "-c", "protocol.https.allow=always", "ls-remote", "--tags", "--", url.href, `refs/tags/${tag}`, `refs/tags/${tag}^{}`], {
    env: { PATH: process.env.PATH ?? "", HOME: "/nonexistent", GIT_TERMINAL_PROMPT: "0", GIT_ASKPASS: "true" },
    maxBuffer: 1024 * 1024,
    timeout: TIMEOUT_MS,
  });
  const rows = stdout.split("\n").map((line) => line.split("\t") as [string, string]).filter(([, ref]) => ref !== undefined);
  return rows.find(([, ref]) => ref === `refs/tags/${tag}^{}`)?.[0] ?? rows.find(([, ref]) => ref === `refs/tags/${tag}`)?.[0];
}

const MANIFEST_TYPES = ["application/vnd.oci.image.index.v1+json", "application/vnd.oci.image.manifest.v1+json", "application/vnd.docker.distribution.manifest.list.v2+json", "application/vnd.docker.distribution.manifest.v2+json"].join(", ");

/** The digest a registry gives a reference, by an anonymous read (a bearer challenge is answered without a credential). */
async function ociDigest(reference: string): Promise<string | undefined> {
  const split = reference.lastIndexOf(":");
  const name = reference.slice(0, split);
  const tag = reference.slice(split + 1);
  const slash = name.indexOf("/");
  const registry = name.slice(0, slash);
  const repository = name.slice(slash + 1);
  const url = `https://${registry}/v2/${repository}/manifests/${tag}`;
  const headers: Record<string, string> = { accept: MANIFEST_TYPES };
  let reply = await guarded(url, { method: "HEAD", headers });
  if (reply.status === 401) {
    const challenge = /^Bearer\s+(.*)$/iu.exec(reply.headers.get("www-authenticate") ?? "")?.[1] ?? "";
    const field = (name: string) => new RegExp(`${name}="([^"]*)"`, "u").exec(challenge)?.[1];
    const realm = field("realm");
    if (realm === undefined) return undefined;
    const tokenUrl = new URL(realm);
    for (const key of ["service", "scope"] as const) {
      const value = field(key);
      if (value !== undefined) tokenUrl.searchParams.set(key, value);
    }
    const token = obj(await (await guarded(tokenUrl.href, { method: "GET" })).json().catch(() => undefined));
    const bearer = typeof token.token === "string" ? token.token : typeof token.access_token === "string" ? token.access_token : undefined;
    if (bearer === undefined) return undefined;
    reply = await guarded(url, { method: "HEAD", headers: { ...headers, authorization: `Bearer ${bearer}` } });
  }
  const digest = reply.headers.get("docker-content-digest");
  return reply.status === 200 && digest !== null && /^sha256:[0-9a-f]{64}$/u.test(digest) ? digest : undefined;
}

/**
 * Resolve every anchor of the kit. The keys are the ones intake builds (`git-tag <repository> <tag>`, `oci <reference>`).
 * An anchor that cannot be read leaves no entry. Returns undefined when the kit has no anchor, so intake prints C2.
 */
export async function resolveAnchors(parameters: unknown): Promise<((key: string) => string | undefined) | undefined> {
  const anchors = list(obj(obj(obj(parameters).subject).pins).anchors).map(obj);
  if (anchors.length === 0) return undefined;
  const found = new Map<string, string>();
  await Promise.all(
    anchors.map(async (anchor) => {
      const key = anchor.kind === "git-tag" ? `git-tag ${String(anchor.repository)} ${String(anchor.tag)}` : `oci ${String(anchor.reference)}`;
      try {
        const value = anchor.kind === "git-tag" ? await gitTag(String(anchor.repository), String(anchor.tag)) : await ociDigest(String(anchor.reference));
        if (value !== undefined) found.set(key, value);
      } catch {
        // Not read: no entry, which intake refuses.
      }
    })
  );
  return (key) => found.get(key);
}

/** The commit a checkout is at, or undefined when the directory is not a git work tree. */
export async function checkoutCommit(root: string): Promise<string | undefined> {
  try {
    const { stdout } = await run("git", ["-C", root, "rev-parse", "HEAD"], { timeout: TIMEOUT_MS, maxBuffer: 1024 });
    return stdout.trim() || undefined;
  } catch {
    return undefined;
  }
}

/** Why the product checkout is not the commit the kit pins, or undefined when it is. The run reads cited lines from it. */
export async function pinnedCheckoutProblem(root: string, pin: string): Promise<string | undefined> {
  const at = await checkoutCommit(root);
  if (at === undefined) return "the product checkout is not a git work tree, so its commit cannot be compared with the pin";
  return at === pin ? undefined : `the product checkout is at ${at.slice(0, 12)}, not the pinned commit ${pin.slice(0, 12)}`;
}
