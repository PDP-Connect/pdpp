// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { generateKeyPairSync, sign } from "node:crypto";
import { createServer } from "node:http";
import { closeLoopback, listenLoopback } from "../loopback.ts";
import { signedStorageExpiry } from "../signed-resource-storage.ts";

export async function startSignedResourceStorage(
  bytes: Uint8Array,
  now: () => number,
  faults: { readonly unsignedLocation: boolean; readonly ageFromReceipt: boolean }
) {
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const authority = { url: "", publicKeyPem: publicKey.export({ type: "spki", format: "pem" }).toString() };
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? "/", authority.url);
    const expiry = signedStorageExpiry(url.href, authority);
    if (request.method !== "GET" || expiry === undefined || now() >= expiry) {
      response.writeHead(403).end();
      return;
    }
    response.writeHead(200, { "Content-Type": "application/octet-stream" }).end(bytes);
  });
  const address = await listenLoopback(server);
  authority.url = `http://127.0.0.1:${address.port}/fixture-blob`;
  let redirected = false;
  return {
    authority,
    redirect(lookup: { at: number; receivedAt: number; expiresAt: number }, expiresAt: string | undefined) {
      return () => {
        const first = !redirected;
        const delayed = lookup.receivedAt - lookup.at > 1;
        redirected = true;
        if (first && faults.unsignedLocation && !delayed) {
          return authority.url;
        }
        const start = faults.ageFromReceipt && delayed ? lookup.receivedAt : lookup.at;
        const grantExpiry = expiresAt ? Date.parse(expiresAt) / 1000 : Number.POSITIVE_INFINITY;
        const deadline = Math.min(start + 60, lookup.expiresAt, grantExpiry);
        const unsigned = `${authority.url}?expires=${Math.floor(deadline)}`;
        return `${unsigned}&signature=${sign(null, Buffer.from(unsigned), privateKey).toString("base64url")}`;
      };
    },
    close: () => closeLoopback(server),
  };
}
