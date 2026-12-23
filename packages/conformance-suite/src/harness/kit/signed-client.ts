// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { generateKeyPairSync, type KeyObject, randomUUID, sign } from "node:crypto";
import type { ClientProof } from "./client-proof.ts";

const ASSERTION_TYPE = "urn:ietf:params:oauth:client-assertion-type:jwt-bearer";
const encode = (value: unknown) => Buffer.from(JSON.stringify(value), "utf8").toString("base64url");

/** Test-run identity. Only the public document data and the signing closures leave this function. */
export function createSignedClient(clientId: string) {
  const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const kid = randomUUID();
  const metadata = {
    token_endpoint_auth_method: "private_key_jwt",
    token_endpoint_auth_signing_alg: "RS256",
    grant_types: ["authorization_code", "refresh_token"],
    response_types: ["code"],
    jwks: { keys: [{ ...publicKey.export({ format: "jwk" }), kid, alg: "RS256", use: "sig" }] },
  };
  // A key of the suite's own that no document lists: what a client with the wrong key would send.
  const stranger = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey;
  const proofWith = (key: KeyObject, issuer: string): ClientProof => {
    const audience = URL.parse(issuer);
    if (!audience || !["https:", "http:"].includes(audience.protocol) || audience.username || audience.password || audience.hash || audience.search) {
      throw new Error("Signed client authentication requires the authorization server's issuer URI");
    }
    const now = Math.floor(Date.now() / 1000);
    const protectedHeader = encode({ alg: "RS256", kid, typ: "JWT" });
    const claims = encode({ iss: clientId, sub: clientId, aud: issuer, jti: randomUUID(), iat: now, exp: now + 60 });
    const input = `${protectedHeader}.${claims}`;
    const signature = sign("RSA-SHA256", Buffer.from(input), key).toString("base64url");
    return { fields: { client_id: clientId, client_assertion_type: ASSERTION_TYPE, client_assertion: `${input}.${signature}` } };
  };
  return {
    metadata,
    /** A proof for one request: its `jti` is never used again. */
    authenticate: (issuer: string): ClientProof => proofWith(privateKey, issuer),
    misauthenticate: (issuer: string): ClientProof => proofWith(stranger, issuer),
  };
}
