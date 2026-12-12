// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { createHmac, generateKeyPairSync, randomBytes, randomUUID, sign, timingSafeEqual, verify } from "node:crypto";
import type { ServerResponse } from "node:http";
import type { ClientFixtureBlob, ClientFixtureRecord, FixtureResourceObserver } from "../client-resources.ts";
import { createFixtureResources, resourceError, resourcePath, selectResourceVersion } from "../client-resources.ts";
import type { ClientFixtureSource, FixtureGrant } from "../client-selection.ts";
import { DATA_ACCESS } from "../client-selection.ts";
import type { ResourceIntrospectionCall } from "../families/resources.ts";

export type SeparatedResourceFault =
  | "8.L1959c"
  | "8.L1960a"
  | "8.L1960b"
  | "8.4-4a"
  | "8.4-4b"
  | "RS-12a"
  | "accept-client-basic"
  | "accept-owner-basic"
  | "authenticate-protected-token"
  | "derive-kind-locally"
  | "enforce-issued-grant"
  | "ignore-client-binding"
  | "ignore-missing-client-binding"
  | "ignore-owner-binding"
  | "ignore-missing-owner-binding"
  | "ignore-unstored-client-binding"
  | "interpret-declaration-version"
  | "resolve-live-preset"
  | "interpret-unknown-extension"
  | "ignore-grant-version"
  | "ignore-http-version"
  | "accept-unknown-kind"
  | "omit-lookup"
  | "lookup-again"
  | "trust-jwt-after-revocation"
  | "use-expired-answer"
  | "age-answer-from-receipt"
  | "accept-late-held-answer-for-record"
  | "accept-late-held-answer-for-blob";

export type Bindings = NonNullable<ResourceIntrospectionCall["context"]>["bindings"];

export function separatedIssuer(options: { readonly omitExpiry?: boolean } = {}) {
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const header = Buffer.from(JSON.stringify({ alg: "EdDSA", typ: "at+jwt" })).toString("base64url");
  return {
    issue(grant: FixtureGrant, expires: number) {
      const claims = Buffer.from(
        JSON.stringify({ jti: randomUUID(), ...(!options.omitExpiry && { exp: Math.floor(expires / 1000) }), grant })
      );
      const payload = `${header}.${claims.toString("base64url")}`;
      return `${payload}.${sign(null, Buffer.from(payload), privateKey).toString("base64url")}`;
    },
    /** Only the JWT-only fault uses the signed claims to authorize a read. */
    verify(token: string, now: number) {
      const [kind, payload, signature, extra] = token.split(".");
      if (
        kind !== header ||
        !payload ||
        !signature ||
        extra !== undefined ||
        !verify(null, Buffer.from(`${kind}.${payload}`), publicKey, Buffer.from(signature, "base64url"))
      ) {
        return;
      }
      const { exp, grant } = JSON.parse(Buffer.from(payload, "base64url").toString()) as {
        readonly exp?: number;
        readonly grant: FixtureGrant;
      };
      return exp === undefined || now < exp
        ? {
            active: true,
            pdpp_token_kind: "client",
            ...(exp === undefined ? {} : { exp }),
            authorization_details: [{ type: DATA_ACCESS, grant }],
          }
        : undefined;
    },
  };
}

/** Expose the store under the handles the authenticated reply actually mapped. */
export function separatedClientReads(
  base: string,
  sources: () => readonly ClientFixtureSource[],
  records: () => readonly ClientFixtureRecord[],
  blob: ClientFixtureBlob,
  observer?: FixtureResourceObserver,
  fault?: SeparatedResourceFault
) {
  const readers = new Map<string, ReturnType<typeof createFixtureResources>>();
  return {
    reset() {
      readers.clear();
    },
    expireCheckpoint(checkpoint: string) {
      return [...readers.values()].some((reader) => reader.expireCheckpoint(checkpoint));
    },
    replaceSource(source: ClientFixtureSource) {
      for (const reader of readers.values()) {
        reader.replaceSource(source);
      }
    },
    serve(
      url: URL,
      method: string,
      version: string | undefined,
      grant: FixtureGrant,
      bindings: Bindings,
      response: ServerResponse,
      redirectBlob?: (blob: ClientFixtureBlob) => string
    ) {
      response.setHeader("Request-Id", randomUUID());
      if (!selectResourceVersion(version, response)) {
        return;
      }
      const path = resourcePath(base, url.pathname);
      if (!path || (method !== "GET" && !(method === "HEAD" && path.kind === "blob"))) {
        resourceError(response, 404, "not_found");
        return;
      }
      const preset =
        fault === "resolve-live-preset" && grant.selection_preset
          ? sources().find(({ id }) => id === grant.source.id)?.presets?.[grant.selection_preset]
          : undefined;
      const resolved = preset
        ? {
            ...grant,
            streams: grant.streams.map((stream) => {
              const fields = preset.find(({ name }) => name === stream.name)?.fields;
              return Array.isArray(fields) ? { ...stream, fields } : stream;
            }),
          }
        : grant;
      const key = JSON.stringify([grant.grant_id, bindings]);
      let reader = readers.get(key);
      if (!reader) {
        observer?.lookup?.("record");
        const mapped = bindings.filter(({ source_id }) => source_id === grant.source.id);
        const stored = records().flatMap((record) =>
          mapped.flatMap((binding) =>
            binding.stream === record.stream &&
            binding.rs_instance === record.instance_id &&
            binding.source_id === record.sourceId
              ? [{ ...record, instance_id: binding.instance_id }]
              : []
          )
        );
        const blobs = mapped.flatMap(({ source_id, rs_instance, instance_id }) =>
          source_id === blob.sourceId && rs_instance === blob.instanceId ? [{ ...blob, instanceId: instance_id }] : []
        );
        reader = createFixtureResources(base, sources(), stored, blobs, undefined, observer);
        readers.set(key, reader);
      }
      reader.serve(url, path, resolved, response, version, redirectBlob);
    },
  };
}

/** The signed delivery route receives only the capability URL. The protected blob read validates the grant first. */
export function signedBlobDelivery(blob: ClientFixtureBlob) {
  const key = randomBytes(32);
  const path = "/fixture-signed-blob";
  const signature = (expiry: string) => createHmac("sha256", key).update(blob.id).update(expiry).digest();
  return {
    location(origin: string, deadline: number) {
      const expiry = String(Math.floor(deadline * 1000));
      const url = new URL(path, origin);
      url.searchParams.set("until", expiry);
      url.searchParams.set("signature", signature(expiry).toString("base64url"));
      return url.href;
    },
    serve(url: URL, method: string, now: number, response: ServerResponse) {
      if (url.pathname !== path || method !== "GET") {
        return false;
      }
      const expiry = url.searchParams.get("until") ?? "";
      const supplied = Buffer.from(url.searchParams.get("signature") ?? "", "base64url");
      const expected = signature(expiry);
      if (
        supplied.length !== expected.length ||
        !timingSafeEqual(supplied, expected) ||
        !Number.isSafeInteger(Number(expiry)) ||
        Number(expiry) <= now * 1000
      ) {
        resourceError(response, 404, "not_found");
        return true;
      }
      response
        .writeHead(200, {
          "Content-Type": blob.contentType,
          "Content-Length": blob.bytes.byteLength,
          "Cache-Control": "private, no-store",
        })
        .end(blob.bytes);
      return true;
    },
  };
}
