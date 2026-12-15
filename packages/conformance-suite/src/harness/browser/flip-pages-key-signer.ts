// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The owner's signer built from a key the launcher writes to the run's env file (`identities.owner.signerKey`), for a run
// the suite starts itself, where no launcher code runs inside the suite's process to inject one. It signs the way an
// EIP-1193 wallet answers `personal_sign`: ECDSA on secp256k1 over keccak-256 of the EIP-191 prefixed message, returned as
// r || s || v (v = 27 or 28), low-s. The account is the last 20 bytes of keccak-256 of the uncompressed public key.
//
// The key is a test owner's key, private to the run like any other `${NAME}` value. It is never logged, kept in a record or
// shown to the page: the page sees only `OwnerSigner` through the suite's policy (owner-signer.ts). Whether the product
// accepts a signature is the product's answer, read by the sign-in that asked for it; nothing here claims a sign-in.

// biome-ignore-all lint/suspicious/noBitwiseOperators: curve arithmetic on bigints (shifts, parity bits) is bitwise by nature.

import { createECDH, createHash, getHashes, randomBytes } from "node:crypto";
import type { OwnerSigner } from "./owner-signer.ts";

/** The order of the secp256k1 group. */
const N = BigInt("0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141");
const HALF_N = N >> 1n;
const KEY = /^(?:0x)?([0-9a-fA-F]{64})$/u;

const toBig = (bytes: Uint8Array): bigint => BigInt(`0x${Buffer.from(bytes).toString("hex") || "0"}`);
const to32 = (value: bigint): Buffer => Buffer.from(value.toString(16).padStart(64, "0"), "hex");
const mod = (value: bigint): bigint => ((value % N) + N) % N;

function power(base: bigint, exponent: bigint): bigint {
  let result = 1n;
  let b = mod(base);
  let e = exponent;
  while (e > 0n) {
    if (e & 1n) result = mod(result * b);
    b = mod(b * b);
    e >>= 1n;
  }
  return result;
}

/** keccak-256, as the runtime's crypto library offers it. A runtime without it cannot sign, and says so. */
function keccak256(data: Uint8Array): Buffer {
  if (!getHashes().includes("keccak-256")) {
    throw new Error("This runtime's crypto library has no keccak-256, so the suite cannot sign as the owner's wallet.");
  }
  return createHash("keccak-256").update(data).digest();
}

/** The uncompressed public point of a scalar on secp256k1: 0x04 || x || y. */
function publicPoint(scalar: Buffer): Buffer {
  const ecdh = createECDH("secp256k1");
  ecdh.setPrivateKey(scalar);
  return ecdh.getPublicKey();
}

/** The wallet account a key stands for, checksummed as EIP-55 writes it. */
export function accountOf(privateKey: Buffer): string {
  const address = keccak256(publicPoint(privateKey).subarray(1)).subarray(12).toString("hex");
  const hash = keccak256(Buffer.from(address, "ascii")).toString("hex");
  return `0x${[...address].map((char, index) => (Number.parseInt(hash[index] as string, 16) >= 8 ? char.toUpperCase() : char)).join("")}`;
}

/** The digest `personal_sign` signs: keccak-256 of "\x19Ethereum Signed Message:\n" + byte length + the message. */
export function personalMessageDigest(message: string): Buffer {
  const bytes = Buffer.from(message, "utf8");
  return keccak256(Buffer.concat([Buffer.from(`\u0019Ethereum Signed Message:\n${bytes.length}`, "utf8"), bytes]));
}

/** Sign one digest with a fresh random nonce. The recovery bit comes from the nonce's own point, flipped with s to low-s. */
export function signDigest(digest: Buffer, privateKey: Buffer): string {
  const d = toBig(privateKey);
  const e = toBig(digest);
  for (;;) {
    const k = toBig(randomBytes(32));
    if (k === 0n || k >= N) continue;
    const point = publicPoint(to32(k));
    const r = mod(toBig(point.subarray(1, 33)));
    if (r === 0n) continue;
    let s = mod(power(k, N - 2n) * (e + r * d));
    if (s === 0n) continue;
    let odd = (point[64] as number) & 1;
    if (s > HALF_N) {
      s = N - s;
      odd ^= 1;
    }
    return `0x${to32(r).toString("hex")}${to32(s).toString("hex")}${(27 + odd).toString(16)}`;
  }
}

/** An `OwnerSigner` for one key. Refuses a value that is not a 32-byte hex key in range, naming no part of it. */
export function keySigner(key: string): OwnerSigner {
  const hex = KEY.exec(key.trim())?.[1];
  const scalar = hex === undefined ? 0n : BigInt(`0x${hex}`);
  if (hex === undefined || scalar === 0n || scalar >= N) {
    throw new Error("The owner's signer key is not a 32-byte hex key on secp256k1.");
  }
  const privateKey = to32(scalar);
  return {
    account: accountOf(privateKey),
    sign: (message: string) => Promise.resolve(signDigest(personalMessageDigest(message), privateKey)),
  };
}
