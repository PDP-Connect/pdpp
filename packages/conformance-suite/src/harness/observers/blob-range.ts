// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The ranged blob read, observed by the suite (adapter contract round 5, section 2.3). The bytes are the suite's own
// seed: it chose and uploaded them, and the cast-seed read-back already checked the product serves them under the
// name its upload route returned. Here the suite reads the whole blob and one byte range on its own HTTP client and
// puts each reply beside its own bytes. Identical corruption on both legs fails, because neither leg is the witness.

import type { AssertionOutcome } from "../../report/result.ts";
import { type BlobRangeReceipt, judgeBlobRange } from "../captured-blob-delivery.ts";
import { requestBytes } from "../http.ts";
import { protocolValue } from "../published-failure.ts";
import { type ObserverContext, observerIdentity, sha256, toHex } from "./context.ts";

/** The receipts this observer built: the suite's own reads, whose seeded bytes are the witness. */
const suiteObserved = new WeakSet<BlobRangeReceipt>();

/**
 * A receipt the suite observed itself is judged by the same rules, with one more. The seeded bytes are trusted, so a
 * direct 200 or a 206 that does not match them is the product's failure, where a receipt a person supplied could only be
 * unusable. A reply the suite could not read (a refusal, a redirect, a whole blob for a range) stays with the judge.
 */
export function judgeObservedBlobRange(receipt: BlobRangeReceipt | undefined): AssertionOutcome {
  if (receipt && suiteObserved.has(receipt)) {
    const { known, full, range } = receipt;
    const length = known.bodyHex.length / 2;
    const bad = (detail: string): AssertionOutcome => ({ outcome: "fail", detail, evidence: [{ source: "Suite's own blob reads", observation: detail }] });
    if (full.status === 200 && full.bodyHex !== known.bodyHex) {
      return bad("The direct blob read returned bytes that differ from the bytes the suite seeded.");
    }
    if (full.status === 200 && range.status === 206) {
      if (range.contentRange !== `bytes ${range.first}-${range.last}/${length}`) {
        return bad(`The 206 carried Content-Range ${range.contentRange === undefined || range.contentRange === null ? "(none)" : protocolValue(range.contentRange)}, not the range the suite asked for.`);
      }
      if (range.bodyHex !== known.bodyHex.slice(range.first * 2, (range.last + 1) * 2)) {
        return bad("The 206 returned bytes that differ from that slice of the seeded bytes.");
      }
    }
  }
  return judgeBlobRange(receipt);
}

/** Longest the judge accepts as hex (256 bytes). The seeded blob is shorter than this. */
const MAX_BYTES = 256;

/** `noByteRanges`: the kit's `absentCapabilities.byte-ranges`, the product's own statement that its file read serves no ranges. */
export async function observeBlobRange(ctx: ObserverContext & { readonly noByteRanges?: boolean }, run: string): Promise<BlobRangeReceipt | undefined> {
  const [blob] = ctx.fixture.blobs;
  if (!(blob?.bytes && (ctx.blobRead || ctx.ownerToken)) || blob.bytes.length < 4 || blob.bytes.length > MAX_BYTES) {
    return undefined;
  }
  const { bytes } = blob;
  const token = ctx.blobRead?.token ?? (ctx.ownerToken as string);
  // A range that starts inside the blob and stops before its end, so a product that ignores the offset or the end fails.
  const first = Math.min(2, bytes.length - 3);
  const last = bytes.length - 2;
  const scopeSha256 = sha256(
    JSON.stringify({ queryBase: ctx.queryBase, instance: blob.instanceId, blob: blob.id, bytes: sha256(bytes) })
  );
  const url = ctx.blobRead?.url ?? `${ctx.queryBase}/blobs/${encodeURIComponent(blob.id)}`;
  const query = ctx.blobRead?.query ?? { ...ctx.ownerReadScope, instance_id: blob.instanceId };
  const read = async (leg: "full" | "range") => {
    const reply = await requestBytes(ctx.queryBase, url, {
      token,
      query: { ...query },
      ...(leg === "range" && { headers: { Range: `bytes=${first}-${last}` } }),
    });
    return {
      observerSha256: observerIdentity(run, `blob-${leg}`),
      scopeSha256,
      requestSha256: sha256(`${run}\u0000${leg}\u0000${url}\u0000${leg === "range" ? `${first}-${last}` : ""}`),
      status: reply.status,
      bodyHex: toHex(reply.body),
      ...(reply.headers.get("accept-ranges") !== null && { acceptRanges: reply.headers.get("accept-ranges") as string }),
      ...(reply.headers.get("content-range") !== null && { contentRange: reply.headers.get("content-range") as string }),
    };
  };
  const full = await read("full");
  const range = { ...(await read("range")), first, last };
  // The statement is the separate configuration evidence; the range leg above still has to return the whole file.
  const document = JSON.stringify({ scopeSha256, byteRanges: false });
  const receipt: BlobRangeReceipt = {
    provenance: "independent-authorized-capture",
    namespace: "synthetic-disposable",
    known: { observerSha256: observerIdentity(run, "blob-seed"), scopeSha256, bodyHex: toHex(bytes) },
    full,
    range,
    ...(ctx.noByteRanges && {
      unsupported: { observerSha256: observerIdentity(run, "blob-serving-configuration"), document, documentSha256: sha256(document) },
    }),
  };
  suiteObserved.add(receipt);
  return receipt;
}
