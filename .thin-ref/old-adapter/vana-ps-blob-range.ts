// Partial download of a stored file (Core 2364-2378, 8.L2370a). Three witnesses of the same file, none made by the
// product: the bytes this kit uploaded (`known`), an ordinary client read of the whole file, and the same read with a
// `Range` header. The two reads are real requests to the product with the client's own grant; this module records what
// came back (status, `Accept-Ranges`, `Content-Range`, the bytes) and never builds a reply itself. The suite judges the
// receipt (captured-blob-delivery.ts): a 206 whose bytes are the exact slice of the uploaded bytes, and an
// `Accept-Ranges: bytes` on the whole-file answer.

import { createHash } from "node:crypto";
import type { ResourcesFamily } from "@pdpp/conformance-suite";

type Fetch = typeof fetch;
export type BlobRangeCapture = NonNullable<NonNullable<ResourcesFamily["reviewReceipts"]>["blobRange"]>;

export interface BlobRangeContext {
  readonly base: string;
  readonly http: Fetch;
  /** A client bearer whose grant covers the blob reference of the record that holds the file. */
  readonly clientToken: string;
  /** The `fetch_url` of that record's `blob_ref`, as the product wrote it. */
  readonly fetchUrl: string;
  /** The bytes this kit uploaded, never read back from the product. */
  readonly knownBytes: Uint8Array;
  readonly buildCommit: string;
  /** The instance handle the client reads. */
  readonly instance: string;
  readonly blobId: string;
}

const sha = (text: string) => createHash("sha256").update(text, "utf8").digest("hex");
const hex = (bytes: Uint8Array) => Buffer.from(bytes).toString("hex");
const MAX_BYTES = 256;

async function read(context: BlobRangeContext, url: URL, range?: string) {
  const headers: Record<string, string> = { authorization: `Bearer ${context.clientToken}` };
  if (range !== undefined) headers.range = range;
  const response = await context.http(url, { headers });
  const body = new Uint8Array(await response.arrayBuffer());
  const acceptRanges = response.headers.get("accept-ranges");
  const contentRange = response.headers.get("content-range");
  return {
    status: response.status,
    bodyHex: hex(body),
    ...(acceptRanges === null ? {} : { acceptRanges }),
    ...(contentRange === null ? {} : { contentRange }),
    requestSha256: sha(JSON.stringify([url.pathname, url.search, range ?? null])),
  };
}

/**
 * Read the file whole and then a byte range of it. Returns undefined when the file is not a size a range can be taken
 * from or the url is not one on this server; a read the product answers any way it likes is recorded, never judged.
 */
export async function captureBlobRange(context: BlobRangeContext): Promise<BlobRangeCapture | undefined> {
  const length = context.knownBytes.length;
  if (length < 14 || length > MAX_BYTES) return undefined;
  const url = new URL(context.fetchUrl, `${context.base}/`);
  if (url.origin !== new URL(context.base).origin) return undefined;
  const first = 5;
  const last = 12;
  const full = await read(context, url);
  const ranged = await read(context, url, `bytes=${first}-${last}`);
  const scopeSha256 = sha(
    JSON.stringify([context.buildCommit, context.instance, context.blobId, sha(hex(context.knownBytes))])
  );
  const observer = (role: string) => sha(JSON.stringify(["blob-range", role, context.buildCommit]));
  return {
    namespace: "synthetic-disposable",
    provenance: "independent-authorized-capture",
    known: { bodyHex: hex(context.knownBytes), observerSha256: observer("uploaded-bytes"), scopeSha256 },
    full: { ...full, observerSha256: observer("whole-file-read"), scopeSha256 },
    range: { ...ranged, first, last, observerSha256: observer("range-read"), scopeSha256 },
  };
}
